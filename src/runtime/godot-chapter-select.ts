import type { Diagnostic, Project, UiComponent, VariableValue } from '../core/model';
import { musicCollectionLayout } from '../core/music-preview';
import { storyMenuEntries } from '../core/story-menu';
import { uiStateColor } from '../core/ui';
import { collectionComponentAtSize } from '../core/ui-collection-layout';
import { collectionTextStyle } from '../core/ui-collection-text';
import { uiPageControllerProjection } from '../core/ui-logic';
import { uiPageInputValues } from '../core/ui-page-interface';
import { uiPageTheme } from '../core/ui-page-settings';
import { presentedUiPageId, uiPage } from '../core/ui-pages';
import { systemUiPrefabSource } from '../core/ui-system-prefabs';
import { prepareGodotNavigationPanel, type GodotPanelEvents } from './godot-panel';
import { compiledButtonUses } from './godot-ui-click-plan';
import type { godotConfirmations } from './godot-ui-confirmation';
import { visibleFrame, type Frame } from './godot-ui-frame';
import { godotPanelBackground, godotUiSkin, projectGodotPage, type GodotUiAction, type GodotUiLayer } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

export function chapterEntries(project: Project) {
  const entries = storyMenuEntries(project, 'chapterList').map(({ id, name, nodeId }) => ({
    id, name, ...(nodeId ? { nodeId } : {}), members: [] as string[],
  }));
  const chapters = new Map(entries.map(entry => [entry.id, entry.members]));
  const scenes = new Map(project.scenes.map(scene => [scene.id, chapters.get(scene.chapterId)]));
  for (const node of project.nodes) scenes.get(node.sceneId)?.push(node.id);
  return entries;
}

export function chapterList(project: Project, original: UiComponent, frame: Frame, view: ReturnType<typeof projectGodotPage>, collect: GodotMediaRequest) {
  const component = collectionComponentAtSize(project, original, frame);
  const { id, list = {}, style = {}, skin } = component;
  const layout = musicCollectionLayout({ ...project, ui: view.theme }, component);
  const { columns, rows, gapX, gapY, cellW: width, cellH: height } = layout;
  if (columns * rows > 2048 || (columns - 1) * (width + gapX) >= frame.width || rows && (rows - 1) * (height + gapY) >= layout.viewH) {
    throw new Error('章节条目超出列表，请检查行列数、间距和分页位置');
  }
  const { enabled, selected, text, tooltip, ...bindings } = view.visualBindings(component);
  const caption = collectionTextStyle(project, component, 'caption', { align: style.align ?? 'center' });
  if (caption.fontAssetId) collect(caption.fontAssetId, 'font');
  const sounds = view.sounds(component);
  const color = (state: Parameters<typeof uiStateColor>[1]) => skin?.idle ? undefined : uiStateColor(component, state, view.theme.accent);
  const item: GodotUiLayer = {
    id: id + '/activate', kind: 'button', opacity: [], fitCaption: true, inset: { x: 8, y: 4 },
    frame: { width, height, matrix: [1, 0, 0, 1, 0, 0], clip: { x: 0, y: 0, width, height } },
    style: { ...style, ...caption, opacity: 1, imageFit: skin?.fit ?? 'stretch', background: color('idle'),
      hoverBackground: color('hover'), pressedBackground: color('pressed'), selectedBackground: color('selected'), disabledBackground: color('disabled') },
    bindings: Object.keys(bindings).length ? bindings : undefined,
    states: godotUiSkin(skin, collect, bindings), borders: skin?.borders, brightness: skin?.brightness,
    button: { action: 'recordRow', disabled: false, tooltip: '', hideText: skin?.hideText, ...sounds },
  };
  const pageSkin = rows ? list.pageSkin : undefined;
  const pageText = collectionTextStyle(project, component, 'navigation', { fontAssetId: list.pageFontAssetId, fontSize: list.pageFontSize });
  if (rows && pageText.fontAssetId) collect(pageText.fontAssetId, 'font');
  const navigation = { rect: layout.navigation, text: pageText, skin: pageSkin && { ...pageSkin, ...godotUiSkin(pageSkin, collect, {}) },
    selectedColor: list.pageSelectedTextColor, bold: list.pageBold, gap: list.pageGap ?? 8, width: list.pageButtonWidth,
    height: list.pageButtonHeight, limit: 9, arrows: !list.navigationRect, background: style.background };
  const collection = { kind: component.kind, columns, gapX, gapY, top: 0, viewHeight: layout.viewH, caption, navigation, sounds };
  return { row: { id, frame, width, height, item, scrollbar: !rows, collection }, pageSize: rows ? columns * rows : undefined,
    bindings: enabled ? { enabled } : undefined };
}

export function prepareGodotChapterSelect(project: Project, values: Record<string, VariableValue>, requireMedia: GodotMediaRequest,
  warnings: Diagnostic[], restartPrompt: ReturnType<typeof godotConfirmations>['restartPrompt'], uiEvents?: GodotPanelEvents) {
  const pageId = presentedUiPageId(project, 'ui:chapterSelect');
  const page = uiPage(project, pageId);
  const assigned = project.ui.systemPageDefaults?.chapterSelect;
  const warn = (message: string, componentId?: string) => {
    if (warnings.length < 100) warnings.push({ code: 'preview.godot.chapterSelect', severity: 'warning', message,
      ui: { page: page?.kind ?? 'chapterSelect', componentId, ...(page && !page.template ? { customPageId: pageId } : {}) } });
  };
  if (!page || page.disabled || page.openProblem || assigned && assigned !== pageId) {
    warn('章节选择页面已停用或无法打开，请检查页面的系统用途和默认页面。');
    return;
  }
  const entries = chapterEntries(project);
  if (!entries.length) {
    warn('章节选择页面没有可显示的章节。');
    return;
  }
  const projection = uiPageControllerProjection(project, pageId);
  const problem = projection.problems[0];
  if (problem) {
    warn(`页面「${page.name}」的章节选择控制器配置有误，${problem.message}`, problem.ownerId);
    return;
  }
  const theme = uiPageTheme(project, pageId);
  const native = page.template && theme.pages?.chapterSelect?.layout !== 'custom' && !projection.components.length;
  const original = native ? systemUiPrefabSource(project, 'chapterSelect', pageId, { accent: theme.accent, background: '#00000000' }).components : projection.components;
  const events = native ? undefined : uiEvents;
  let listId: string | undefined;
  const prepare = (collect: GodotMediaRequest, components: UiComponent[]) => {
    const inputs = native ? undefined : uiPageInputValues(project, pageId, {}, true);
    const notices: Diagnostic[] = [];
    const view = projectGodotPage(project, pageId, 'records', collect, notices, values, events, { ...projection, components }, { inputs });
    const lists = view.rows.filter(row => row.component.kind === 'chapterList' && !row.component.objectRoot);
    const visible = lists.filter(row => row.visible && row.component.style?.opacity !== 0);
    if (visible.length !== 1) {
      warn(`页面「${page.name}」请保留一个可见的章节列表。`, (visible[1] ?? lists[0])?.component.id);
      return;
    }
    const area = visible[0];
    const { component } = area;
    listId = component.id;
    const position = view.placement(area);
    if (!position || area.state === 'disabled' || position.frame.layoutId && !visibleFrame(project, area)) {
      warn(`页面「${page.name}」的章节列表不可用，请检查启用状态、显示区域和上级对象。`, component.id);
      return;
    }
    const { row, pageSize, bindings } = chapterList(project, component, position.frame, view, collect);
    const index = view.rows.indexOf(area);
    const actions = new Set<GodotUiAction>(['return', 'close', 'previousPage', 'nextPage']);
    const before = view.layers(view.rows.slice(0, index), actions);
    const after = view.layers(view.rows.slice(index + 1), actions);
    const fields = view.fields();
    const onShow = native ? undefined : view.onShow();
    for (const notice of notices) warn(notice.message, notice.ui?.componentId);
    const buttons = [...before, ...after].flatMap(layer => layer.button ? [layer.button] : []);
    for (const button of buttons) if (button.action === 'unsupported') button.disabled = true;
    if (!buttons.some(button => !button.disabled && (compiledButtonUses(button, 'return') || compiledButtonUses(button, 'close')))) {
      warn(`页面「${page.name}」缺少可用的返回按钮，可按 Esc 返回。`, component.id);
    }
    const background = godotPanelBackground(project, pageId, 'chapterSelect', collect);
    const confirmJump = component.list?.confirmJump !== false;
    let confirmation;
    if (confirmJump && entries.some(entry => entry.nodeId)) {
      try { confirmation = restartPrompt(); }
      catch (error) {
        warn(`剧情中无法确认章节跳转，已保留当前进度：${error instanceof Error ? error.message : '确认页面不可用'}`, component.id);
      }
    }
    return { ...fields, onShow, inputs, width: project.width, height: project.height, layout: view.layout, ...background, before, after,
      list: { id: component.id, ...position, style: { opacity: component.style?.opacity ?? 1 }, bindings }, row, pageSize, entries,
      lockUnread: component.list?.lockUnread ?? false, showProgress: component.list?.showProgress ?? false, confirmJump, confirmation };
  };
  try {
    return prepareGodotNavigationPanel(project, pageId, original, requireMedia, events, prepare);
  } catch (error) {
    warn(`无法打开章节选择页面「${page.name}」，${error instanceof Error ? error.message : String(error)}`, listId);
  }
}
