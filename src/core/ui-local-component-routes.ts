import type { Project, UiComponent } from './model';
import { assertUnlocked, templatePage } from './ui-component-templates';
import { resolveUiControllerPage } from './ui-controller-routes';
import { collectUiBehaviorRoutes } from './ui-behavior-routes';
import { uiBehaviorIsRouteOnly } from './ui-behavior-definition';
import { isDialogueDisplayDefinition } from './ui-dialogue-display';
import { uiComponentStateParentId } from './ui-component-state';
import { uiPrefabInstanceFor } from './ui-prefab';
import { uiButtonClickPlan } from './ui-click-steps';
import { projectGraphs } from './project-resources';
import { projectReferences } from './project-references';
import { cloneData } from './project-mutation';
import { pageAndBindingFormat } from './project-format';
import { extensionEditImpacts } from './extension-edit-guard';
import { uiPageInterface } from './ui-page-interface';
import { confirmationPageInterface } from './ui-confirmation';
import type { UiControllerRoute } from './ui-controller-schema';
import type { UiValueSource } from './ui-value-stack-schema';
import { confirmationSlot } from './ui-native-confirmation';

export interface LocalComponentRoutePlan {
  changes: { id: string; component: UiComponent }[];
  count: number;
  labels: string[];
}

function localSource(project: Project, pageId: string, ownerId: string, behaviorId?: string) {
  const page = templatePage(project, pageId), owner = page?.local.find(component => component.id === ownerId);
  if (!page || !owner || !page.components.includes(owner)) throw new Error('请在接线对象的原始页面整理，继承内容保持不变。');
  if (!owner.objectRoot) throw new Error('此接线不在对象根上，不能保证整理后的启停范围一致。');
  if (owner.page !== 'custom' && project.ui.instances?.length) throw new Error('此页面还由界面方案使用，请先在独立页面整理。');
  assertUnlocked(page, owner);
  const graphMap = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const behavior = behaviorId ? owner.scriptBehaviors?.find(instance => instance.id === behaviorId) : undefined;
  const graph = behavior && graphMap.get(behavior.graphId);
  let routes: UiControllerRoute[];
  if (behaviorId) {
    if (!behavior || !graph || !uiBehaviorIsRouteOnly(graph)) throw new Error('此组件包含执行逻辑，不能拆成独立属性和操作。');
    if (isDialogueDisplayDefinition(graph)) throw new Error('对白显示负责逐字显示和发言人，保留专用组件。');
    const definition = graph.componentDefinition!;
    if (behavior.enabled === false) throw new Error('组件已停用；整理会丢失独立启停开关，已保留原接线。');
    if (graph.exposedOutputs.length || graph.localVariables?.length || definition.version === 2 && (definition.events?.length || definition.state?.length || definition.messages?.length || definition.capabilities && Object.keys(definition.capabilities).length)) throw new Error('此组件还有事件、状态、输出或能力声明，不能拆开。');
    const declarations = Object.keys(definition.routes ?? {});
    if (graph.exposedInputs.length !== declarations.length || Object.keys(behavior.inputs).length !== declarations.length || declarations.some(id => behavior.inputs[id]?.source !== 'component')) throw new Error('组件还有未接字段或额外输入，已保留原样。');
    if (projectReferences(project).some(reference => reference.kind === 'uiScriptBehavior' && reference.id === behavior.id && reference.role === 'use')) throw new Error('其他逻辑仍引用此组件实例，不能移除挂载。');
    const collected = collectUiBehaviorRoutes(graphMap, owner, new Map(page.components.map(component => [component.id, component])));
    if (collected.problems.some(problem => problem.behaviorId === behaviorId)) throw new Error('组件的目标或定义无效，请先修复。');
    routes = collected.routes.filter(route => route.behaviorId === behaviorId).map(item => item.route);
  } else {
    if (!owner.controller?.routes.length || owner.controller.openSlots?.length) throw new Error('控制器没有完整的已接路线，未连接槽位保留原样。');
    if (owner.controller.enabled === false) throw new Error('控制器已停用；整理会丢失独立启停开关，已保留原接线。');
    routes = owner.controller.routes;
  }
  if (!routes.length || resolveUiControllerPage(project, page.components, pageId).problems.length) throw new Error('当前页面存在无效或冲突接线，请先修复。');
  return { page, owner, routes };
}

function descendant(peers: UiComponent[], ownerId: string, component: UiComponent) {
  const seen = new Set<string>();
  let cursor: UiComponent | undefined = component;
  while (cursor && !seen.has(cursor.id)) {
    if (cursor.repeat) return false;
    if (cursor.id === ownerId) return true;
    seen.add(cursor.id);
    const parentId = uiComponentStateParentId(cursor);
    cursor = parentId ? peers.find(item => item.id === parentId) : undefined;
  }
  return false;
}

function writeLocalRoute(project: Project, pageId: string, route: UiControllerRoute, target: UiComponent) {
  const textSource = (base: UiValueSource) => {
    if (target.kind !== 'text' || target.binding || target.propertyControls?.text) throw new Error('目标文字已有来源，不能覆盖。');
    (target.propertyControls ??= {}).text = { mode: 'follow', stack: { version: 1, type: 'string', base } };
  };
  switch (route.kind) {
    case 'text':
      if (!['title', 'tooltip', 'confirmation'].includes(route.binding)) throw new Error('此文字来源需要专用运行组件，保留原接线。');
      textSource({ kind: 'content', binding: route.binding as 'title' | 'tooltip' | 'confirmation' });
      break;
    case 'pageInput': {
      const field = (uiPageInterface(project, pageId) ?? confirmationPageInterface(project, pageId))?.inputs.find(field => field.id === route.parameterId);
      if (route.pageId !== pageId || route.property !== 'text' || field?.dataType !== 'string') throw new Error('当前仅整理同页文字输入，其他页面输入保留原接线。');
      textSource({ kind: 'pageInput', pageId, parameterId: route.parameterId });
      break;
    }
    case 'display': {
      const variable = project.variables.find(variable => variable.id === route.parameterId);
      if (route.property !== 'text' || variable?.type !== 'string') throw new Error('此参数显示涉及类型转换，保留原接线。');
      textSource({ kind: 'variable', variableId: route.parameterId });
      break;
    }
    case 'action':
      if (target.kind !== 'button' || target.action || target.blueprintId || target.preference || target.parameterId || target.recordAction || uiButtonClickPlan(project.ui, target)) throw new Error('目标按钮已有点击操作，不能覆盖。');
      if (route.action === 'setPlayerPreference') throw new Error('此按钮需要先关联普通游戏参数，未转换。');
      target.action = route.action;
      if (pageId === 'ui:messageBox' && (route.action === 'confirmYes' || route.action === 'confirmNo')) target.nativeSlot = confirmationSlot[route.action];
      if (route.action === 'blueprint') target.blueprintId = route.blueprintId;
      break;
    case 'input':
      if (!['preference', 'preferenceChoice'].includes(target.kind) || target.preference || target.parameterId || target.propertyControls && Object.keys(target.propertyControls).some(key => ['numberValue', 'stringValue', 'booleanValue', 'optionIndex', 'normalizedValue'].includes(key))) throw new Error('输入组件已有数值来源，不能覆盖。');
      target.parameterId = route.parameterId;
      delete target.preference;
      delete target.preferenceCharacterId;
      delete target.preferenceValue;
      delete target.nativeSlot;
      if (project.variables.find(variable => variable.id === route.parameterId)?.type !== 'number') delete target.controlRange;
      break;
    case 'stageDisplay':
      if (!target.stageDisplay || target.stageDisplay.source) throw new Error('演出显示已有来源，不能覆盖。');
      target.stageDisplay.source = 'story';
      break;
    default: throw new Error('此接线仍需要专用运行或设置转换，已保留原样。');
  }
}

export function planLocalComponentRoutes(project: Project, pageId: string, ownerId: string, behaviorId?: string): LocalComponentRoutePlan {
  const { page, owner, routes } = localSource(project, pageId, ownerId, behaviorId);
  const changes = new Map<string, UiComponent>(), labels: string[] = [];
  for (const original of [owner, ...routes.map(route => page.components.find(component => component.id === route.targetId)!)]) {
    if (!original || !page.local.includes(original) || !descendant(page.components, owner.id, original)) throw new Error('目标不在接线对象的子树内，整理会改变启停范围，已保留原样。');
    assertUnlocked(page, original);
    if (uiPrefabInstanceFor(project, original.id, pageId)) throw new Error('对象属于预制体实例，请先解除关联，或在预制体来源中修改。');
    if (original.id === owner.id && original.repeat) throw new Error('重复列表里的接线不能独立整理。');
    changes.set(original.id, cloneData(original));
  }
  for (const route of routes) {
    const target = changes.get(route.targetId)!;
    if (route.kind === 'text' && page.components.some(component => component.id !== target.id && component.binding === route.binding)) throw new Error('同页还存在相同系统文字来源，不能改变旧接线的覆盖规则。');
    writeLocalRoute(project, pageId, route, target);
    labels.push(target.name || target.text || target.id);
  }
  const nextOwner = changes.get(owner.id)!;
  if (behaviorId) {
    nextOwner.scriptBehaviors = nextOwner.scriptBehaviors?.filter(behavior => behavior.id !== behaviorId);
    if (!nextOwner.scriptBehaviors?.length) delete nextOwner.scriptBehaviors;
  } else delete nextOwner.controller;
  const candidate = cloneData(project), candidatePage = templatePage(candidate, pageId)!;
  for (const [id, component] of changes) candidatePage.local[candidatePage.local.findIndex(item => item.id === id)] = component;
  if (extensionEditImpacts(project, candidate).length) throw new Error('对象来自扩展，请先复制到本项目或解除扩展管理，再整理。');
  if (resolveUiControllerPage(candidate, templatePage(candidate, pageId)!.components, pageId).problems.length) throw new Error('整理后存在来源冲突，工程保持不变。');
  return { changes: [...changes].map(([id, component]) => ({ id, component })), count: routes.length, labels };
}

export function localComponentRoutesProblem(project: Project, pageId: string, ownerId: string, behaviorId?: string) {
  try { planLocalComponentRoutes(project, pageId, ownerId, behaviorId); }
  catch (error) { return error instanceof Error ? error.message : String(error); }
}

export function moveRoutesToComponents(project: Project, pageId: string, ownerId: string, behaviorId?: string) {
  const plan = planLocalComponentRoutes(project, pageId, ownerId, behaviorId);
  const page = templatePage(project, pageId)!;
  for (const change of plan.changes) page.local[page.local.findIndex(component => component.id === change.id)] = change.component;
  project.schemaVersion = pageAndBindingFormat(project);
  return plan.count;
}
