import { effectiveUiComponents, inheritanceReaches, uiComponentLimit, uiPrefabInternalIds, type Project, type UiComponent } from './model';
import { mutateProject, projectReadSnapshot } from './project-mutation';
import { pageAndBindingFormat, requireProjectFormat } from './project-format';
import { uiActionAvailable } from './ui-availability';
import { withDialogueDisplayDefinition } from './ui-dialogue-display';
import { assertUnlocked, templatePage } from './ui-component-templates';
import { confirmationPageInterface, confirmationPageProblem, isConfirmationPage } from './ui-confirmation';
import { editableConfirmationInterface } from './ui-dialog-contract';
import { resolveUiControllerPage } from './ui-controller-routes';
import { uiAncestors, uiHierarchyProblems, uiSubtreeIds } from './ui-hierarchy';
import { resolveUiLayout } from './ui-layout';
import { uiPageTheme } from './ui-page-settings';
import { detachUiPrefabInstance, instantiateUiPrefab, materializeUiPrefab, uiPrefabInstanceFor } from './ui-prefab';
import { systemLibraryPrefab, systemPrefabParts, systemPrefabSourceId, systemUiPrefabs, systemUiPrefabSource, type SystemPrefabId } from './ui-system-prefabs';

const compact = (id: SystemPrefabId) => id === 'quickMenu' || id === 'navigationButton';
export const isOfficialSystemPrefab = (id: string) => !!systemLibraryPrefab(id);

function systemBindings(project: Project, source: ReturnType<typeof systemUiPrefabSource>) {
  return Object.fromEntries(source.bindings.map(binding => {
    const variable = project.variables.find(variable => variable.id === binding.id);
    if (!variable || variable.source || variable.type !== binding.type) throw new Error('来源的参数不在当前作品，请在「我的预制体」中选择并填写绑定。');
    return [binding.id, binding.id];
  }));
}

function placeRoots(components: UiComponent[], parentId: string | undefined, fit: boolean) {
  if (!parentId) return;
  for (const root of components.filter(component => !component.parentId && !component.objectId)) {
    root.parentId = parentId;
    if (fit) Object.assign(root, { x: 0, y: 0, width: 1, height: 1 });
  }
}

function targetProblem(project: Project, id: SystemPrefabId, pageId: string, parentId: string | undefined, peers: UiComponent[], incoming: UiComponent[]) {
  const parent = parentId && peers.find(component => component.id === parentId);
  if (parentId && !parent) return '选中的目标对象不在此页面。';
  if (parent) {
    if (!parent.objectRoot || parent.objectId) return '请选择一个对象，而非其上的组件。';
    try { assertUnlocked({ page: parent.page, components: peers, local: [] }, parent); } catch (error) { return (error as Error).message; }
    if ([parent, ...uiAncestors(peers, parent.id)].some(component => component.repeat)) return '系统预制体不能放入按数据重复的列表行。';
    const box = resolveUiLayout(peers, project).get(parent.id);
    const [minWidth, minHeight] = id === 'navigationButton' ? [62, 28] : id === 'quickMenu' ? [560, 36] : [540, 310];
    if (!box?.inverse || box.content.width < minWidth || box.content.height < minHeight) return `目标对象的内容区域至少需要 ${minWidth} × ${minHeight} 像素。`;
    if (uiPrefabInstanceFor(project, parent.id, pageId)) return '目标对象仍属于关联的预制体。请先解除其关联，或选择独立的对象。';
  }
  if (!compact(id)) {
    const occupied = peers.some(component => parent ? component.parentId === parent.id || component.objectId === parent.id : !component.objectRoot || component.controller || component.scriptBehaviors?.length || component.repeat);
    if (occupied) return parent ? '整页布局需要空对象；请改选没有组件和子对象的目标。' : '当前页已有内容。请选择一个空对象，或先移除不需要的对象；不会覆盖现有布局。';
  }
  const unavailable = incoming.find(component => component.action && !uiActionAvailable(project.ui, component.action));
  if (unavailable) return `“${unavailable.name}”需要的系统页面已停用，请先启用该页面。`;
  const next = [...peers, ...incoming];
  const hierarchy = uiHierarchyProblems(next).find(problem => incoming.some(component => component.id === problem.id));
  if (hierarchy) return hierarchy.message;
  const before = resolveUiControllerPage(project, peers, pageId), after = resolveUiControllerPage(project, next, pageId);
  const known = new Set(before.problems.map(problem => JSON.stringify(problem)));
  const conflict = after.problems.find(problem => !known.has(JSON.stringify(problem)));
  if (conflict) return conflict.message;
  const roles = new Set(incoming.filter(component => component.kind !== 'text' && component.kind !== 'button' && component.kind !== 'image' && component.kind !== 'panel' && !component.kind.startsWith('preference')).map(component => component.kind));
  const duplicate = before.components.find(component => roles.has(component.kind));
  if (duplicate) return `已有同类系统组件“${duplicate.name || duplicate.kind}”，请先移除或决定保留哪一套。`;
  const displaced = new Map(after.components.map(component => [component.id, component]));
  if (before.components.some(component => component.binding && displaced.get(component.id)?.binding !== component.binding)) return '已有对象接收同一系统文字。请先解除现有绑定。';
  if (id === 'messageBox' && before.components.some(component => component.action === 'confirmYes' || component.action === 'confirmNo')) return '已有确定或取消按钮，请先解除现有确认框布局。';
}

export function systemPrefabPlacementProblem(project: Project, id: SystemPrefabId, pageId: string, parentId?: string): string | undefined {
  const page = templatePage(project, pageId), definition = systemUiPrefabs.find(item => item.id === id);
  if (!page || !definition) return '页面、界面方案或官方预制体已不存在。';
  if (page.page !== 'custom' && project.ui.disabledPages?.includes(page.page)) return '请先启用目标页面。';
  if (id === 'messageBox' && isConfirmationPage(project, pageId)) { const problem = confirmationPageProblem(project, pageId); if (problem) return problem; }
  const used = new Set(page.components.map(component => component.id));
  let index = 0;
  const probe = () => { let id: string; do { id = `system_prefab_probe_${++index}`; } while (used.has(id)); return id; };
  let incoming: UiComponent[];
  try {
    if (id === 'say' && !project.ui.prefabs?.some(source => source.id === systemPrefabSourceId('say'))) project = withDialogueDisplayDefinition(project);
    incoming = systemPrefabParts(id).flatMap(part => {
      const source = project.ui.prefabs?.find(item => item.id === systemPrefabSourceId(part)) ?? systemUiPrefabSource(project, part, pageId);
      const ids = Object.fromEntries(uiPrefabInternalIds(source).map(id => [id, probe()]));
      const rows = materializeUiPrefab(project, source, { pageId, ids, bindings: systemBindings(project, source) }).components;
      placeRoots(rows, parentId, compact(id)); return rows;
    });
  } catch (error) { return error instanceof Error ? error.message : String(error); }
  if (page.local.length + incoming.length > uiComponentLimit) return `当前方案放入后会超过 ${uiComponentLimit} 个组件。`;
  const problem = targetProblem(project, id, pageId, parentId, page.components, incoming);
  if (problem || page.page === 'custom') return problem;
  const active = project.ui.activeInstanceId, instances = project.ui.instances ?? [];
  for (const scheme of instances) {
    if (scheme.id === active || active && !inheritanceReaches(instances, scheme.id, active, item => item.baseUiId)) continue;
    const scoped = { ...project, ui: { ...project.ui, activeInstanceId: scheme.id } };
    const peers = effectiveUiComponents(scoped.ui).filter(component => component.page === page.page);
    if (parentId && !peers.some(component => component.id === parentId)) continue;
    const issue = targetProblem(scoped, id, pageId, parentId, peers, incoming);
    if (issue) return `派生方案“${scheme.name}”：${issue}`;
  }
}

export function placeSystemUiPrefab(project: Project, id: SystemPrefabId, pageId: string, options: { parentId?: string; linked?: boolean } = {}): string {
  const problem = systemPrefabPlacementProblem(project, id, pageId, options.parentId);
  if (problem) throw new Error(problem);
  let selected = '';
  const updated = mutateProject(projectReadSnapshot(project), draft => {
    const page = templatePage(draft, pageId)!;
    const theme = uiPageTheme(draft, pageId);
    if (id === 'messageBox' && isConfirmationPage(draft, pageId)) (draft.ui.pageInterfaces ??= {})[pageId] = draft.ui.pageInterfaces?.[pageId] ? confirmationPageInterface(draft, pageId) : editableConfirmationInterface();
    for (const part of systemPrefabParts(id)) {
      const stored = draft.ui.prefabs?.find(source => source.id === systemPrefabSourceId(part));
      if (part === 'say' && !stored) draft.blueprints = withDialogueDisplayDefinition(draft).blueprints;
      const source = stored ?? systemUiPrefabSource(draft, part, pageId, theme);
      if (!stored) {
        if ((draft.ui.prefabs?.length ?? 0) >= 256) throw new Error('预制体数量已达到 256 个。');
        (draft.ui.prefabs ??= []).push(source);
      }
      const rootId = instantiateUiPrefab(draft, source.id, pageId, systemBindings(draft, source));
      const root = page.local.find(component => component.id === rootId)!;
      const origin = source.components.find(component => component.id === source.rootId)!; Object.assign(root, { x: origin.x, y: origin.y });
      placeRoots([root], options.parentId, compact(id));
      if (!selected || part === 'confirmationWindow') selected = root.id;
      if (options.linked === false) detachUiPrefabInstance(draft, draft.ui.prefabInstances!.find(instance => instance.rootId === rootId)!.id);
    }
    if (page.page !== 'custom' && id !== 'navigationButton') {
      const owner = draft.ui.instances?.find(instance => instance.id === draft.ui.activeInstanceId) ?? draft.ui;
      const settings = ((owner.pages ??= {})[page.page] ??= {});
      if (!compact(id)) settings.layout = 'custom';
      if (id === 'quickMenu' || id === 'say') settings.showQuickMenu = false;
    }
    requireProjectFormat(draft, pageAndBindingFormat(draft));
  });
  project.ui = updated.ui; project.schemaVersion = updated.schemaVersion; project.blueprints = updated.blueprints;
  if (updated.extensions) project.extensions = updated.extensions;
  return selected;
}

export function systemInstancesToUnpack(project: Project, pageId: string, components: readonly UiComponent[], selectedIds: readonly string[]) {
  const subtree = uiSubtreeIds(components, selectedIds);
  return (project.ui.prefabInstances ?? []).filter(instance => instance.pageId === pageId && isOfficialSystemPrefab(instance.prefabId)
    && (!instance.uiInstanceId || instance.uiInstanceId === (project.ui.activeInstanceId ?? 'base')) && Object.values(instance.ids).some(id => subtree.has(id)));
}
