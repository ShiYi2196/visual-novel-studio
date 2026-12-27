import { effectiveUiTheme, type GameListKey, type Project, type UiComponent } from './model';
import { playerFlowAllEntries, playerFlowMode } from './player-flow-content';
import { replacesStandardPreferences } from './preferences';
import { uiComponentCatalog } from './ui-component-catalog';
import { resolveUiComponentStates } from './ui-component-state';
import { resolveUiHierarchy, uiAncestors, type UiHierarchyRow } from './ui-hierarchy';
import { uiClipPolygon, uiPolygonBounds, uiRectPolygon } from './ui-layout';
import { uiPageControllerProjection } from './ui-logic';
import { managedListIndex } from './ui-managed-list';
import { builtinUiPages, uiSystemPageRoles, type BuiltinUiPage } from './ui-page-catalog';
import { presentedUiPageId, uiGameOverEnabled } from './ui-pages';
import { uiRepeatProblem } from './ui-repeat';
import { assignedSystemRoles } from './ui-system-page-settings';

export type UiPlayerSurface = 'dialogue' | 'choice' | 'title' | 'narration' | 'ending' | 'confirmation'
  | 'flowchart' | 'records' | 'gamePage' | 'preferences' | 'voiceSettings' | 'pause' | 'staff' | 'hud';

const recordLists: Partial<Record<BuiltinUiPage, { kind: UiComponent['kind']; repeat?: GameListKey }>> = {
  history: { kind: 'historyList', repeat: 'history' },
  save: { kind: 'saveSlots', repeat: 'saveSlots' },
  gallery: { kind: 'galleryGrid', repeat: 'galleryEntries' },
  musicRoom: { kind: 'musicTrackList' },
  voiceCollection: { kind: 'voiceCollection' },
  chapterSelect: { kind: 'chapterList' },
};

const playbackHosts = {
  gamePage: { name: '普通游戏页' },
  title: { name: '标题页', role: 'main' },
  dialogue: { name: '对话页', role: 'say' },
  choice: { name: '选项页', role: 'choice' },
  ending: { name: '结束页', role: 'gameOver' },
  preferences: { name: '设置页', role: 'preferences' },
  voiceSettings: { name: '角色音量页', role: 'voiceSettings' },
  pause: { name: '暂停菜单', role: 'pause' },
  staff: { name: '制作人员页', role: 'staff' },
  records: { name: '记录页（对话历史回顾、存读档、画廊、音乐室、语音收藏）和自定义章节选择页（仅列表行外）' },
  flowchart: { name: '自定义剧情流程图（玩家剧情图选「分支图」）', role: 'flowchart' },
  hud: { name: '常驻画布' },
} as const satisfies Partial<Record<UiPlayerSurface, { name: string; role?: BuiltinUiPage }>>;

const hosts = Object.values(playbackHosts);
const playbackRoles = new Set<BuiltinUiPage>([
  ...hosts.flatMap(host => 'role' in host ? [host.role] : []),
  ...uiSystemPageRoles.filter(role => recordLists[role]),
]);
export const uiPlaybackLocations = hosts.map(host => host.name).join('、');
export const uiPlaybackGuidance = '可播放页面：' + uiPlaybackLocations;

export function uiSupportsPlayback(surface: UiPlayerSurface) {
  return Object.hasOwn(playbackHosts, surface);
}

export function uiPlaybackComponent(kind: UiComponent['kind']) {
  const route = uiComponentCatalog[kind].route;
  return route === 'video' || route === 'spine';
}

export function uiPlayerLayerSupported(kind: UiComponent['kind'], surface: UiPlayerSurface) {
  switch (uiComponentCatalog[kind].route) {
    case 'video': case 'spine': return uiSupportsPlayback(surface);
    case 'input': return surface === 'preferences' || surface === 'voiceSettings';
    case 'context': case 'collection': return false;
    default: return true;
  }
}

export function uiPlaybackRowProblem(project: Project, components: readonly UiComponent[], target: UiComponent) {
  if (!target.repeat && !target.parentId && !target.objectId) return;
  const problem = '重复行内无法播放，请移到行外';
  const lineage = [target, ...uiAncestors(components, target.id)];
  if (lineage.some(item => item.repeat)) return problem;
  if (!lineage.some(item => item.scriptBehaviors?.some(behavior => behavior.builtin?.list))) return;
  const { parts } = managedListIndex(project, components);
  for (const item of lineage) {
    const part = parts.get(item.id);
    if (part?.row || part?.role === 'template') return problem;
  }
}

const systemLayoutHint = '系统布局不显示额外控件，请使用自定义布局';

function visibleMenuControls(project: Project, components: readonly UiComponent[], kind: 'chapterList' | 'flowchart') {
  return resolveUiHierarchy(components, {
    viewport: project,
    visible: kind === 'flowchart' ? item => !item.disabled && !item.enabledWhen && !item.visibleWhen
      && !item.propertyControls?.active && !item.propertyControls?.enabled && !item.propertyControls?.visible && !item.propertyControls?.opacity : undefined,
  }).filter(({ component, visible }) => visible && component.kind === kind && !component.objectRoot && component.style?.opacity !== 0);
}

function menuControlHint(project: Project, components: readonly UiComponent[], row: UiHierarchyRow) {
  const { component } = row;
  const name = uiComponentCatalog[component.kind].name;
  if (uiPlaybackRowProblem(project, components, component)) return '请将「' + name + '」移到重复行外';
  if (row.state === 'disabled') return '请启用「' + name + '」及其上级对象';
}

function menuBoundsHint(project: Project, { component, geometry }: UiHierarchyRow) {
  const viewport = uiRectPolygon({ x: 0, y: 0, width: project.width, height: project.height });
  const bounds = geometry?.visible && !geometry.clippedOut && uiPolygonBounds(uiClipPolygon(geometry.visiblePolygon, viewport));
  if (!bounds || !bounds.width || !bounds.height) return '请检查「' + uiComponentCatalog[component.kind].name + '」的尺寸、画布位置和裁切范围';
}

export function uiFlowchartLayout(project: Project, components: readonly UiComponent[]) {
  const controls = components.filter(item => item.kind === 'flowchart' && !item.objectRoot);
  if (!controls.length) return { hint: '请添加或启用「玩家剧情图」，并选择「分支图」' };
  const visible = visibleMenuControls(project, components, 'flowchart');
  if (visible.length > 1) return { problem: '页面中有多个玩家剧情图，请只保留一个可见的玩家剧情图' };
  const control = controls.find(item => item.id === visible[0]?.component.id);
  if (!control) return { problem: '玩家剧情图被隐藏或停用，请检查组件和上级对象的显示条件' };
  const hint = control.list?.layout === 'flow' ? menuControlHint(project, components, visible[0]) : '请将「玩家剧情图」的展示方式改为「分支图」';
  return { control, hint, boundsHint: menuBoundsHint(project, visible[0]) };
}

function playbackLayoutHint(project: Project, role: BuiltinUiPage, pageId: string) {
  if (pageId === 'ui:preferences' && effectiveUiTheme(project.ui).pages?.preferences?.layout !== 'custom'
    && !replacesStandardPreferences(uiPageControllerProjection(project, pageId).components, project)) return systemLayoutHint;

  const list = recordLists[role];
  if (!list && role !== 'flowchart') return;
  const assigned = project.ui.systemPageDefaults?.[role];
  if (assigned && assigned !== pageId) return '请检查替换页的呈现组件';
  const { components, problems } = uiPageControllerProjection(project, pageId);
  if (role === 'flowchart') {
    if (problems.length) return '请检查剧情流程图的控制器接线';
    const { control, problem, hint, boundsHint } = uiFlowchartLayout(project, components);
    if (!control || hint || boundsHint) return problem ?? hint ?? boundsHint;
    if (!playerFlowAllEntries(project, control).length) return playerFlowMode(control) === 'custom'
      ? '请在「玩家剧情图」中添加有效的剧情条目' : '请在剧本中选择要展示在「玩家剧情图」中的章节或段落';
    return;
  }
  if (role === 'chapterSelect') {
    if (problems.length) return '请检查章节选择的控制器接线';
    if (!components.length && pageId === 'ui:chapterSelect' && effectiveUiTheme(project.ui).pages?.chapterSelect?.layout !== 'custom') return systemLayoutHint;
    const visible = visibleMenuControls(project, components, 'chapterList');
    if (visible.length > 1) return '请只保留一个可见的「章节列表」';
    if (!visible.length) return '请添加或启用「章节列表」';
    if (!project.chapters.length) return '请在剧本中添加要展示的章节';
    return menuControlHint(project, components, visible[0]) ?? menuBoundsHint(project, visible[0]);
  }
  if (!list) return;
  const controls = components.filter(item => item.kind === list.kind && !item.objectRoot);
  const states = resolveUiComponentStates(components, { active: item => item.active !== false && !item.disabled });
  if (controls.some(item => states.get(item.id)?.paintable && !uiPlaybackRowProblem(project, components, item))) return;
  if (list.repeat && components.some(item => item.repeat?.source === list.repeat && states.get(item.id)?.paintable
    && !uiRepeatProblem(components, item))) return;

  if (role === 'musicRoom' || role === 'voiceCollection') {
    const music = role === 'musicRoom' ? [...managedListIndex(project, components).specs.values()].filter(spec => spec.list.kind === 'music') : [];
    if (music.some(spec => spec.enabled && states.get(spec.list.viewportId)?.paintable)) return;
    if (!controls.length && !music.length && pageId === 'ui:' + role && effectiveUiTheme(project.ui).pages?.[role]?.layout !== 'custom') return systemLayoutHint;
  }
  return '请添加或启用「' + uiComponentCatalog[list.kind].name + '」';
}

export function uiPlaybackSystemPages(project: Project) {
  const pages = new Set<string>();
  for (const role of playbackRoles) {
    if (project.ui.disabledPages?.includes(role) || role === 'gameOver' && !uiGameOverEnabled(project)) continue;
    const pageId = presentedUiPageId(project, 'ui:' + role);
    if (!playbackLayoutHint(project, role, pageId)) pages.add(pageId);
  }
  if (project.gameRuntime?.pageId) pages.add(project.gameRuntime.pageId);
  return pages;
}

export function uiPlaybackPlacementHint(project: Project, page: UiComponent['page'], pageId?: string) {
  if (page !== 'custom') {
    if (!playbackRoles.has(page)) return '此页暂不支持播放';
    if (project.ui.disabledPages?.includes(page)) return '页面已停用，启用后才能播放';
    const address = 'ui:' + page;
    if (presentedUiPageId(project, address) !== address) return '已改用其他页面，请在新页面添加媒体';
    return playbackLayoutHint(project, page, address);
  }
  if (!pageId) return;
  const hints = assignedSystemRoles(project, pageId).flatMap(role => {
    if (presentedUiPageId(project, 'ui:' + role) !== pageId) return [];
    const hint = playbackRoles.has(role) ? playbackLayoutHint(project, role, pageId) : '无法播放';
    return hint ? ['用作' + builtinUiPages[role].name + '时' + hint] : [];
  });
  if (hints.length > 1) return '用作部分系统页面时无法播放';
  return hints[0];
}
