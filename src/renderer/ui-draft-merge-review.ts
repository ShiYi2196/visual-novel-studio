import { effectiveUiComponents, type Project, type UiComponent } from '../core/model';
import { preferenceInfo } from '../core/preferences';
import { sameProjectValue } from '../core/project-history';
import { uiControllerActionLabel, uiControllerRouteKey } from '../core/ui-controller-routes';
import { uiControllerSlotSource, type UiController, type UiControllerRoute, type UiControllerSlotSource } from '../core/ui-controller-schema';
import type { UiDraftMergeConflict } from '../core/ui-draft';
import { bindingNames, componentName, componentNames, uiPageNames } from '../core/ui-names';
import { uiPageInterface } from '../core/ui-page-interface';
import { uiPage } from '../core/ui-pages';

type ConflictPath = UiDraftMergeConflict['path'];
type ReviewAction = '保存' | '关闭窗口' | '试玩' | '导出' | '继续操作';
type ReviewSlot = { source: UiControllerSlotSource; targetId?: string };
type ReviewSide = { name: string; state: string; routes: { source: string; target: string }[] };

export function isUiControllerConflict({ path }: UiDraftMergeConflict): boolean {
  return path.at(-3) === 'components' && path.at(-1) === 'controller'
    || path.at(-4) === 'components' && path.at(-2) === 'controller' && path.at(-1) === 'routes';
}

export function uiDraftConflictTitle(conflicts: readonly UiDraftMergeConflict[]): string {
  const hasController = conflicts.some(isUiControllerConflict);
  if (!hasController) return '界面文字分段冲突';
  return conflicts.every(isUiControllerConflict) ? '页面控制器冲突' : '页面控制器与界面文字分段冲突';
}

export function uiDraftConflictMessage(conflicts: readonly UiDraftMergeConflict[], action: ReviewAction): string {
  return `有${uiDraftConflictTitle(conflicts)}。请核对双方修改并应用选择，再${action}。`;
}

function pathValue(root: unknown, path: ConflictPath): unknown {
  return path.reduce<unknown>((value, key) => {
    if (Array.isArray(value)) return typeof key === 'number' ? value[key] : value.find(entry => entry?.id === key);
    return value && typeof value === 'object' && Object.hasOwn(value, key) ? (value as Record<string | number, unknown>)[key] : undefined;
  }, root);
}

function controllerScope(project: Project, path: ConflictPath) {
  const controllerIndex = path.lastIndexOf('controller'), componentIndex = controllerIndex - 2;
  const ownerId = path[controllerIndex - 1];
  const stored = path[componentIndex] === 'components' ? pathValue(project, path.slice(0, componentIndex + 1)) : undefined;
  const components = Array.isArray(stored) ? stored as UiComponent[] : [];
  const owner = components.find(component => component.id === ownerId);
  const scheme = path[1] === 'instances' ? project.ui.instances?.find(item => item.id === path[2]) : undefined;
  const page = path[1] === 'customPages' ? project.ui.customPages.find(item => item.id === path[2]) : undefined;
  const prefab = path[1] === 'prefabs' ? project.ui.prefabs?.find(item => item.id === path[2]) : undefined;
  const baseOrScheme = path[0] === 'ui' && (componentIndex === 1 || path[1] === 'instances' && componentIndex === 3);
  const peers = baseOrScheme ? effectiveUiComponents({ ...project.ui, activeInstanceId: scheme?.id }).filter(item => !owner || item.page === owner.page) : components;
  const container = prefab ? `预制体“${prefab.name}”` : page ? `页面“${page.name}”` : owner
    ? `${scheme ? `方案“${scheme.name}”` : baseOrScheme ? '基础方案' : '已存页面'} · ${uiPageNames[owner.page]}` : undefined;
  return { peers, owner, container };
}

const displayNames = { text: '文字', value: '数值', visible: '可见性', asset: '素材' };

function routeSource(project: Project, route: UiControllerSlotSource): string {
  switch (route.kind) {
    case 'text': return bindingNames[route.binding];
    case 'action': return uiControllerActionLabel(project, route);
    case 'view': return componentNames[route.view];
    case 'stage': return '演出区域';
    case 'stageDisplay': return '演出显示';
    case 'input': case 'display': {
      const name = project.variables.find(item => item.id === route.parameterId)?.name || `参数已不存在（${route.parameterId}）`;
      return route.kind === 'input' ? `变量输入 · ${name}` : `变量显示 · ${name}（${displayNames[route.property]}）`;
    }
    case 'pageInput': case 'pageOutput': {
      const definition = uiPageInterface(project, route.pageId);
      const field = (route.kind === 'pageInput' ? definition?.inputs : definition?.outputs)?.find(item => item.id === route.parameterId);
      const page = uiPage(project, route.pageId)?.name ?? `页面已不存在（${route.pageId}）`;
      const name = field?.name ?? `接口参数已不存在（${route.parameterId}）`;
      return route.kind === 'pageInput' ? `页面输入 · ${page} / ${name}（${displayNames[route.property]}）` : `页面返回 · ${page} / ${name}`;
    }
    case 'preference': return `玩家设置 · ${preferenceInfo(project, route.preference).name}${route.characterId ? ` · ${project.characters.find(item => item.id === route.characterId)?.name ?? '角色已不存在'}` : route.preference === 'characterVolume' ? ' · 旁白及其他' : ''}`;
  }
}

function routeTarget(components: readonly UiComponent[]) {
  const byId = new Map(components.map(component => [component.id, component]));
  const labels = new Map(components.map(component => {
    const parent = byId.get(component.objectId ?? component.parentId ?? '');
    return [component.id, `${parent ? `${componentName(parent)} / ` : ''}${componentName(component)}`] as const;
  }));
  const counts = new Map<string, number>();
  for (const name of labels.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
  return (id: string) => {
    const name = labels.get(id);
    return name ? (counts.get(name) ?? 0) > 1 ? `${name}（${id}）` : name : `目标已不存在（${id}）`;
  };
}

function reviewSlots(controller?: UiController): ReviewSlot[] | undefined {
  return controller && [
    ...controller.routes.map(route => ({ source: uiControllerSlotSource(route), targetId: route.targetId })),
    ...(controller.openSlots ?? []).map(source => ({ source })),
  ];
}

function slotGroups(routes: readonly ReviewSlot[]) {
  const slots = new Map<string, Map<string | undefined, number>>();
  for (const { source, targetId } of routes) {
    const key = uiControllerRouteKey(source), targets = slots.get(key) ?? new Map();
    targets.set(targetId, (targets.get(targetId) ?? 0) + 1);
    slots.set(key, targets);
  }
  return slots;
}

function changesFromBase(base: ReviewSlot[] | undefined, side: ReviewSlot[] | undefined): string {
  if (sameProjectValue(base, side)) return '与基础版本一致';
  if (!base) return '新增控制器';
  if (!side) return '移除控制器';
  const before = slotGroups(base), after = slotGroups(side), changes: string[] = [];
  let added = 0, removed = 0, retargeted = 0, connected = 0, disconnected = 0;
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const previous = before.get(key), next = after.get(key);
    let lostOpen = 0, gainedOpen = 0, lostTargets = 0, gainedTargets = 0;
    for (const target of new Set([...(previous?.keys() ?? []), ...(next?.keys() ?? [])])) {
      const difference = (next?.get(target) ?? 0) - (previous?.get(target) ?? 0);
      if (target === undefined) { lostOpen = Math.max(0, -difference); gainedOpen = Math.max(0, difference); }
      else { lostTargets += Math.max(0, -difference); gainedTargets += Math.max(0, difference); }
    }
    const replacements = Math.min(lostTargets, gainedTargets);
    const newConnections = Math.min(lostOpen, gainedTargets - replacements);
    const lostConnections = Math.min(gainedOpen, lostTargets - replacements);
    retargeted += replacements; connected += newConnections; disconnected += lostConnections;
    added += gainedOpen + gainedTargets - replacements - newConnections - lostConnections;
    removed += lostOpen + lostTargets - replacements - newConnections - lostConnections;
  }
  if (added) changes.push(`新增 ${added} 项联动`);
  if (removed) changes.push(`移除 ${removed} 项联动`);
  if (retargeted) changes.push(`改换 ${retargeted} 项目标`);
  if (connected) changes.push(`连接 ${connected} 项联动`);
  if (disconnected) changes.push(`断开 ${disconnected} 项联动`);
  if (!changes.length && sameProjectValue([...base].sort(compareSlot), [...side].sort(compareSlot))) changes.push('调整联动顺序');
  return changes.join('、') || '调整联动内容或顺序';
}

function compareSlot(left: ReviewSlot, right: ReviewSlot) {
  return uiControllerRouteKey(left.source).localeCompare(uiControllerRouteKey(right.source)) || (left.targetId ?? '').localeCompare(right.targetId ?? '');
}

export function describeUiControllerConflict(conflict: UiDraftMergeConflict, projects: { base: Project; current: Project; draft: Project }) {
  const wholeController = conflict.path.at(-1) === 'controller';
  const readController = (value: unknown, openSlots: UiController['openSlots'], enabled?: boolean): UiController | undefined => {
    if (wholeController) return value as UiController | undefined;
    return { version: 1, routes: value as UiControllerRoute[], openSlots, enabled };
  };
  const open = conflict.controllerOpenSlots, locked = conflict.controllerLock, enabled = conflict.controllerEnabled;
  const sources = [
    { name: '基础版本', project: projects.base, controller: readController(conflict.base, open?.base, enabled?.base), locked: locked?.base },
    { name: '工程当前', project: projects.current, controller: readController(conflict.current, open?.current, enabled?.current), locked: locked?.current },
    { name: '界面草稿', project: projects.draft, controller: readController(conflict.value, open?.value, enabled?.value), locked: locked?.value },
  ].map(side => ({ ...side, routes: reviewSlots(side.controller) }));
  const scopes = sources.map(side => controllerScope(side.project, conflict.path));
  const scope = scopes[1].owner ? scopes[1] : scopes[2].owner ? scopes[2] : scopes[0];
  const owner = scope.owner ? `对象“${componentName(scope.owner)}”` : '控制器所在对象';
  const sides: ReviewSide[] = sources.map((side, index) => {
    const targetName = routeTarget(scopes[index].peers);
    const slotState = index === 0 ? '双方修改前的版本' : changesFromBase(sources[0].routes, side.routes);
    const lockState = side.locked === undefined ? undefined : `对象${side.locked ? '已锁定' : '未锁定'}`;
    const activityState = side.controller && `控制器${side.controller.enabled === false ? '已停用' : '已启用'}`;
    return { name: side.name, state: [slotState === '与基础版本一致' ? undefined : slotState, activityState, lockState].filter(Boolean).join(' · '),
      routes: (side.routes ?? []).map(route => ({ source: routeSource(side.project, route.source), target: route.targetId ? targetName(route.targetId) : '未连接' })) };
  });
  const additionOrRemoval = wholeController && sources.some(side => !side.routes);
  const choiceScope = locked ? '控制器与锁定状态' : additionOrRemoval ? '控制器' : '联动';
  const outcome = enabled && enabled.current !== enabled.value ? `（合并后控制器${enabled.merged ? '启用' : '停用'}）` : '';
  return {
    title: [scope.container, owner, locked ? '控制器与对象锁定状态的冲突' : additionOrRemoval ? '控制器组件的增删冲突' : '控制器联动列表的冲突'].filter(Boolean).join(' · '),
    empty: sources.map(side => side.routes ? '未配置联动' : '没有页面控制器'),
    sides,
    currentChoice: `保留工程当前${choiceScope}${outcome}`,
    draftChoice: `采用界面草稿${choiceScope}${outcome}`,
  };
}
