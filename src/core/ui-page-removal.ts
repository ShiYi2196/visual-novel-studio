import { cloneData } from './project-mutation';
import type { Project } from './model';
import { builtinUiPages, isOptionalUiPanel, uiActionPages, uiPageHiddenByDefault, type BuiltinUiPage } from './ui-page-catalog';
import { uiClickPlanRows } from './ui-click-plan-structure';
import { splitUiPageDocuments } from './ui-page-asset-document';
import { projectIdentities, projectReferences, referenceKindNames } from './project-references';
import { uiPageUsages } from './ui-page-usages';
import { uiMenuShortcut } from './ui-availability';
import { systemLibraryPrefab, systemUiPrefabSource } from './ui-system-prefabs';
import { uiAuthoringPages } from './ui-page-authoring-visibility';

export function unusedBuiltinUiPages(project: Project) {
  return uiAuthoringPages(project).filter(page => isOptionalUiPanel(page.kind) || page.kind === 'keyboard');
}

export function canRemoveBuiltinUiPage(project: Project, pageId: string) {
  const page = pageId.slice(3) as BuiltinUiPage;
  return pageId.startsWith('ui:') && Object.hasOwn(builtinUiPages, page)
    && (uiPageHiddenByDefault(page) || !!project.ui.disabledPages?.includes(page));
}

function removalCandidate(project: Project, pageId: string): Project {
  if (!canRemoveBuiltinUiPage(project, pageId)) throw Error('仅可删除按需创建的系统页面、已停用页面或旧版布局。');
  const page = pageId.slice(3) as BuiltinUiPage;
  if (project.extensions?.adoptions.some(adoption => adoption.slot === page)) throw Error('此页面仍由扩展管理，请先解除页面与扩展的关联。');
  if ([project.ui, ...(project.ui.instances ?? [])].some(theme => theme.components.some(component => component.page === page && component.editor?.locked))) throw Error('此页面包含锁定对象，请先解锁再删除。');
  const document = splitUiPageDocuments(project).pages.find(item => item.pageId === pageId);
  const next = cloneData(project);
  const components = new Set([...(document?.base?.components ?? []), ...(document?.schemes ?? []).flatMap(scheme => scheme.components ?? [])].map(component => component.id));
  const graphs = new Set([...(document?.blueprints ?? []), ...(document?.timelinePresets ?? [])].map(graph => graph.id));
  const plans = new Set(document?.clickPlans?.map(plan => plan.id));
  for (const theme of [next.ui, ...(next.ui.instances ?? [])]) {
    theme.components = theme.components.filter(component => component.page !== page);
    if (theme.pages) delete theme.pages[page];
    if ('hiddenComponentIds' in theme) theme.hiddenComponentIds = theme.hiddenComponentIds?.filter(id => !components.has(id));
  }
  for (const key of ['pageInterfaces', 'pageVariables'] as const) if (next.ui[key]) delete next.ui[key][pageId];
  if (next.ui.systemPageNames) delete next.ui.systemPageNames[page];
  if (next.ui.systemPageDefaults) delete next.ui.systemPageDefaults[page];
  next.blueprints = next.blueprints.filter(graph => !graphs.has(graph.id));
  if (next.timelinePresets) next.timelinePresets = next.timelinePresets.filter(graph => !graphs.has(graph.id));
  if (next.ui.animations) next.ui.animations = next.ui.animations.filter(animation => animation.pageId !== pageId);
  if (next.ui.prefabInstances) next.ui.prefabInstances = next.ui.prefabInstances.filter(instance => instance.pageId !== pageId);
  if (next.ui.clickPlans) next.ui.clickPlans = next.ui.clickPlans.filter(plan => !plans.has(plan.id));
  const usedPrefabs = new Set(projectReferences(next).filter(reference => reference.kind === 'uiPrefab' && reference.role === 'use').map(reference => reference.id));
  if (next.ui.prefabs) next.ui.prefabs = next.ui.prefabs.filter(prefab => {
    const source = systemLibraryPrefab(prefab.id);
    return source?.page !== page || usedPrefabs.has(prefab.id) || source.id === 'messageBox'
      || JSON.stringify(prefab) !== JSON.stringify(systemUiPrefabSource(project, source.id, pageId));
  });
  next.ui.disabledPages = [...new Set([...(next.ui.disabledPages ?? []), page])];
  if (next.ui.menuShortcutPage === page) next.ui.menuShortcutPage = uiMenuShortcut(next.ui);
  if (next.contentBrowser) {
    delete next.contentBrowser.assignments['ui-page:' + pageId];
    next.contentBrowser.favorites = next.contentBrowser.favorites.filter(key => key !== 'ui-page:' + pageId);
  }
  return next;
}

function candidateProblem(project: Project, next: Project, pageId: string) {
  const page = pageId.slice(3), removed = projectIdentities(project), retained = projectIdentities(next);
  for (const [kind, ids] of removed) for (const id of [...ids]) if (retained.get(kind)?.has(id)) ids.delete(id);
  for (const reference of projectReferences(next)) {
    if (reference.role !== 'use' || reference.path[0] === 'contentBrowser') continue;
    if (reference.kind === 'builtinPage' && reference.id === page || removed.get(reference.kind)?.has(reference.id)) {
      return `${referenceKindNames[reference.kind]}仍被其他内容引用（${reference.path.join('.')}）。请先更换或清除引用。`;
    }
  }
  for (const plan of next.ui.clickPlans ?? []) {
    for (const step of uiClickPlanRows(plan)) {
      if (step.kind === 'builtin' && uiActionPages[step.action] === page) return '点击步骤「' + plan.name + '」仍引用该页面。请先更换或移除该操作。';
    }
  }
  for (const owner of [next.ui, ...(next.ui.instances ?? []), ...next.ui.customPages]) {
    for (const component of owner.components) {
      if (component.action && uiActionPages[component.action] === page) {
        return '按钮「' + (component.name || component.id) + '」仍引用该页面。请先更换或移除该操作。';
      }
      const controller = component.controller;
      if (controller && [...controller.routes, ...(controller.openSlots ?? [])].some(route => route.kind === 'action' && uiActionPages[route.action] === page)) {
        return '「' + (component.name || component.id) + '」的控制器仍引用该页面。请先更换或移除该操作。';
      }
    }
  }
  const used = uiPageUsages(next, pageId).find(use => use.dynamic || use.setting !== 'menuShortcut' && use.pageId !== pageId && !use.system);
  if (used) return `仍有调用或引用：${used.label}。请先更换或清除引用。`;
}

export function builtinUiPageRemovalProblem(project: Project, pageId: string): string | undefined {
  return builtinUiPagesRemovalProblems(project, [pageId])[0]?.message;
}

function removalBatch(project: Project, pageIds: readonly string[]) {
  let next = project;
  const problems: { pageId: string; message: string }[] = [];
  for (const pageId of new Set(pageIds)) {
    try { next = removalCandidate(next, pageId); }
    catch (error) { problems.push({ pageId, message: error instanceof Error ? error.message : String(error) }); }
  }
  for (const pageId of new Set(pageIds)) {
    if (problems.some(problem => problem.pageId === pageId)) continue;
    const message = candidateProblem(project, next, pageId);
    if (message) problems.push({ pageId, message });
  }
  return { next, problems };
}

export function builtinUiPagesRemovalProblems(project: Project, pageIds: readonly string[]) {
  return removalBatch(project, pageIds).problems;
}

export function removeBuiltinUiPages(project: Project, pageIds: readonly string[]) {
  if (!pageIds.length) return;
  const { next, problems } = removalBatch(project, pageIds);
  if (problems.length) throw Error(problems[0].message);
  project.ui = next.ui;
  project.blueprints = next.blueprints;
  if (next.timelinePresets) project.timelinePresets = next.timelinePresets;
  if (next.contentBrowser) project.contentBrowser = next.contentBrowser;
}

export function removeBuiltinUiPage(project: Project, pageId: string) {
  removeBuiltinUiPages(project, [pageId]);
}
