import { blueprintInputValue } from '../core/blueprint';
import { resolveGallerySource } from '../core/ui-menu-content';
import { effectiveUiTheme, type Diagnostic, type Project } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { uiPageShowGraphIds } from '../core/ui-logic';
import { presentedUiPageId, uiGameOverEnabled, uiPage } from '../core/ui-pages';
import { projectGodotPage, type GodotUiAction, type GodotUiLayer } from './godot-ui-page';
import { buttonMayUseAction, compiledButtonUses } from './godot-ui-click-plan';
import { missingUiCapability, type GodotUiEvents } from './godot-ui-events';
import type { GodotMediaRequest } from './godot-visuals';
import { prepareGodotFlowchart } from './godot-flowchart';
import type { GodotNewGame } from './godot-new-game';

export interface GodotTitleItem extends GodotUiLayer {
  x: number; y: number; width: number; height: number;
  tooltip?: string; hideText?: boolean; action?: GodotUiAction; newGame?: number;
  hoverId?: string; pressedId?: string; stateSource?: string;
  clickSoundId?: string; hoverSoundId?: string;
}

function titleEvents(project: Project, pageId: string, requireMedia: GodotMediaRequest, problem: (message: string) => void, events?: GodotUiEvents):
  { musicId?: string; loop?: boolean; fade?: number; onShow?: number[] } | undefined {
  const graphs = projectGraphs(project);
  const handlers: { graphId: string }[] = [];
  let music: { musicId: string; loop: boolean; fade: number } | undefined;
  for (const id of uiPageShowGraphIds(project, pageId)) {
    const graph = graphs.find(item => item.id === id)!;
    if (missingUiCapability(graph)) { handlers.push({ graphId: id }); continue; }
    const entries = graph.nodes.filter(node => node.type === 'event');
    const outgoing = graph.links.filter(link => entries.some(entry => entry.id === link.fromNodeId));
    if (entries.length === 1 && !outgoing.length && !graph.native && !graph.script) continue;
    const target = graph.nodes.find(node => node.id === outgoing[0]?.toNodeId);
    if (entries.length !== 1 || outgoing.length !== 1 || target?.type !== 'playMusic' || graph.script || graph.native
      || graph.links.some(link => link.fromNodeId === target.id || link.toNodeId === target.id && link !== outgoing[0])) {
      handlers.push({ graphId: id });
      continue;
    }
    const assetId = blueprintInputValue(target, 'assetId');
    if (typeof assetId !== 'string' || !assetId) { problem(`标题音乐「${graph.name}」缺少素材。`); continue; }
    requireMedia(assetId, 'audio');
    music = { musicId: assetId, loop: blueprintInputValue(target, 'loop') !== false, fade: Number(blueprintInputValue(target, 'fade') ?? 0) };
  }
  if (handlers.length) {
    try {
      if (!events) throw new Error('当前没有可用的界面事件执行器');
      return { ...music, onShow: events.bind(pageId, handlers) };
    } catch (error) { problem(`标题显示蓝图无法执行，${error instanceof Error ? error.message : String(error)}`); }
  }
  return music;
}

function endingPage(project: Project, requireMedia: GodotMediaRequest, problem: (message: string) => void, warnings: Diagnostic[], newGames: GodotNewGame[], events?: GodotUiEvents) {
  if (!uiGameOverEnabled(project)) return;
  const pageId = presentedUiPageId(project, 'ui:gameOver');
  const projection = projectGodotPage(project, pageId, 'ending', requireMedia, warnings, {}, events, undefined, { newGames });
  for (const issue of projection.problems) problem(`结束页控制器配置有误，${issue.message}`);
  const items = projection.layers(projection.rows, new Set(['start', 'return', 'mainMenu', 'quit']));
  if (!items.some(item => item.button && !item.button.disabled && ['start', 'return', 'mainMenu', 'quit'].includes(item.button.action))) {
    problem('当前结束页没有可用的退出操作，请添加重新开始、返回标题或退出游戏按钮。');
  }
  return { ...projection.fields(), layout: projection.layout, background: projection.theme.background, items, onShow: projection.onShow() };
}

export function prepareGodotTitle(project: Project, requireMedia: GodotMediaRequest,
  problem: (message: string) => void, warnings: Diagnostic[], hasFlowchart = () => !!prepareGodotFlowchart(project), events?: GodotUiEvents,
  startupGallery?: ReturnType<typeof resolveGallerySource>['groups']) {
  const newGames: GodotNewGame[] = [];
  const ending = endingPage(project, requireMedia, problem, warnings, newGames, events);
  const pageId = presentedUiPageId(project, 'ui:main');
  const page = uiPage(project, pageId);
  if (!page || page.disabled) problem('找不到可用的标题页面，请检查标题的系统用途。');
  const show = titleEvents(project, pageId, requireMedia, problem, events);
  const projection = projectGodotPage(project, pageId, 'title', requireMedia, warnings, {}, events, undefined, { newGames });
  const { rows, problems, theme } = projection;
  for (const issue of problems) problem(`标题控制器配置有误，${issue.message}`);
  const gallery = startupGallery ?? (rows.some(row => row.visible && buttonMayUseAction(project, row.component, 'gallery')) ? resolveGallerySource(project).groups : undefined);
  const actions = new Set<GodotUiAction>(['start', 'load', 'quit', 'music', 'voiceCollection', 'voiceSettings', 'staff', 'chapterSelect']);
  if (!uiPage(project, presentedUiPageId(project, 'ui:preferences'))?.disabled) actions.add('preferences');
  if (rows.some(row => buttonMayUseAction(project, row.component, 'flowchart')) && hasFlowchart()) actions.add('flowchart');
  if (gallery) actions.add('gallery');
  const bounds = new Map(rows.map(row => [row.component.id, row.geometry?.bounds]));
  const items: GodotTitleItem[] = projection.layers(rows, actions).map(layer => {
    const box = bounds.get(layer.id)!;
    return { ...layer, ...layer.button, x: box.x / project.width, y: box.y / project.height,
      width: box.width / project.width, height: box.height / project.height, stateSource: layer.owner,
      hoverId: layer.states?.hover, pressedId: layer.states?.pressed };
  });
  const custom = !page?.template || effectiveUiTheme(project.ui).pages?.[page.kind]?.layout === 'custom';
  if ((custom || items.some(item => item.kind === 'button')) && !items.some(item => compiledButtonUses(item.button, 'start') && !item.button?.disabled)) {
    problem('当前标题没有可用的开始游戏按钮。请检查按钮操作、控制器或页面蓝图。');
  }
  const newGameDefaults = newGames.length ? Object.fromEntries(project.variables.filter(variable => !variable.persistent && !variable.source)
    .map(variable => [variable.id, variable.initial])) : undefined;
  return { ...projection.fields(), layout: projection.layout, background: theme.background, items, ...show, ...(ending ? { ending } : {}),
    ...(newGames.length && { newGames, newGameDefaults }),
    ...(startupGallery || items.some(item => !item.button?.disabled && compiledButtonUses(item.button, 'gallery')) ? { gallery } : {}) };
}
