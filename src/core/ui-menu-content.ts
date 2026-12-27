import { conditionParameterIds, galleryEntries, galleryUnlockCondition } from './gallery';
import type { StartupMenu } from './game-flow';
import { effectiveUiTheme, type Project } from './model';
import { playerFlowAllEntries, playerFlowGroups, playerFlowMode } from './player-flow-content';
import { projectPlayerFlow } from './player-flow-projection';
import { storyNodeReturnsTitle } from './story-graph';
import { storyMenuEntries } from './story-menu';
import { resolveUiComponentStates } from './ui-component-state';
import { uiPageControllerProjection, uiPageShowGraphIds } from './ui-logic';
import { managedCollectionItems } from './ui-managed-collection-data';
import { presentedUiPageId, uiPage } from './ui-pages';
import { uiFlowchartLayout } from './ui-player-capabilities';

export function resolveGallerySource(project: Project) {
  const pageId = presentedUiPageId(project, 'ui:gallery');
  const page = uiPage(project, pageId);
  if (!page || page.disabled) return { problem: '画廊页面不可用，请检查默认页面和启用状态。' };
  const { components, problems } = uiPageControllerProjection(project, pageId);
  if (problems.length) return { problem: '画廊控制器配置有误，' + problems[0].message };
  const states = resolveUiComponentStates(components);
  const repeats = components.filter(item => item.repeat?.source === 'galleryEntries');
  const grids = repeats.length ? repeats : components.filter(item => states.get(item.id)?.paintable && !item.objectRoot && item.kind === 'galleryGrid');
  if (!grids.length) return { problem: '画廊没有可显示的内容，请添加或显示「画廊网格」。' };
  if (grids.length > 1) return { problem: '画廊中有多个图片列表，请只保留一个可见列表。' };
  const grid = grids[0];
  if (grid.visibleWhen) return { problem: '画廊列表需要始终显示，请移除列表上的显示条件。' };
  if (!repeats.length && !grid.list?.galleryGroups && !grid.list?.assetIds && !managedCollectionItems(project, grid, components)) {
    return { problem: '画廊没有可显示的内容，请在画廊网格中选择图片。' };
  }
  const available = new Set(project.variables.filter(item => !item.source).map(item => item.id));
  const groups = galleryEntries(project, grid, components).map(group => ({
    name: group.name,
    thumbnailAssetId: group.thumbnailAssetId,
    variants: group.assetIds.map(id => ({ id, condition: galleryUnlockCondition(grid, group, id) })),
  }));
  if (!groups.some(group => group.variants.length)) return { problem: '画廊没有可显示的图片，请为分组添加有效的图片素材。' };
  const invalid = groups.find(group => group.variants.some(({ condition }) => condition && conditionParameterIds(condition).some(id => !available.has(id))));
  if (invalid) return { problem: '画廊中「' + invalid.name + '」的解锁条件使用了不可用的参数，请重新选择。' };
  return { groups };
}

export function resolveFlowchartSource(project: Project) {
  const pageId = presentedUiPageId(project, 'ui:flowchart');
  const page = uiPage(project, pageId);
  if (!page || page.disabled) return { problem: '剧情流程图页面不可用，请检查默认页面和启用状态。' };
  const projection = uiPageControllerProjection(project, pageId);
  const { components, problems } = projection;
  if (problems.length) return { problem: '剧情流程图控制器配置有误，' + problems[0].message };
  const { control, problem, hint } = uiFlowchartLayout(project, components);
  if (problem) return { problem: problem + '。' };
  if (!control && (!page.template || effectiveUiTheme(project.ui).pages?.flowchart?.layout === 'custom'
    || components.some(item => item.controller?.routes.some(route => route.kind === 'view' && route.view === 'flowchart')))) {
    return { problem: '剧情流程图没有可显示的内容，请在页面中添加「玩家剧情图」。' };
  }
  if (hint && uiPageShowGraphIds(project, pageId).length) return { problem: '要使用页面显示蓝图，' + hint + '。' };
  const entries = control ? playerFlowAllEntries(project, control) : storyMenuEntries(project, 'flowchart');
  const empty = control && playerFlowMode(control) === 'custom'
    ? '剧情流程图没有可显示的节点，请在玩家剧情图中添加有效的剧情条目。'
    : '剧情流程图没有可显示的节点，请在剧本中选择要展示的章节或段落。';
  if (!entries.length) return { problem: empty };
  const story = project.nodes.map(node => {
    if (node.kind === 'interaction' && !node.timeoutSeconds && node.timeout) return { ...node, timeout: undefined };
    if (node.kind === 'passage' && node.next && storyNodeReturnsTitle(node, project)) return { ...node, next: undefined };
    return node;
  });
  const playable = { ...project, nodes: story };
  const graph = projectPlayerFlow(playable, entries, control ? playerFlowGroups(control) : []);
  if (![graph.root, ...graph.views.values()].some(view => view.kind !== 'group' && view.entries.length)) return { problem: empty };
  return { pageId, projection, control, entries, playable, graph };
}

export function startupMenuContentProblem(project: Project, menu: StartupMenu) {
  if (menu === 'gallery') return resolveGallerySource(project).problem;
  if (menu === 'flowchart') return resolveFlowchartSource(project).problem;
}
