import { uiPrefabInternalIds, type Project, type UiComponent, type UiPrefab, type UiTheme } from './model';
import { buildManagedUiList, defaultManagedItems } from './ui-managed-list-build';
import { dialogueDisplayDefinition, dialogueDisplayMount, withDialogueDisplayDefinition } from './ui-dialogue-display';
import { playerPreferenceOptions, playerPreferences, type PlayerPreference } from './preferences';
import { pageAndBindingFormat } from './project-format';
import { buildUiConfirmationLayout } from './ui-confirmation-layout';
import { defaultConfirmationPageId } from './ui-confirmation-schema';
import { builtinUiPages, uiMainButtons, uiPageHiddenByDefault, uiPauseWidgetButtons, uiQuickButtons, type BuiltinUiPage } from './ui-page-catalog';
import { gameRuntimeSlots } from './game-runtime';
import { editableConfirmationInterface } from './ui-dialog-contract';

type Rect = readonly [x: number, y: number, width: number, height: number];
type Colors = Pick<UiTheme, 'background' | 'accent'>;
type NewId = (prefix: string) => string;
type Action = NonNullable<UiComponent['action']>;
type View = Extract<UiComponent['kind'], 'choiceList' | 'saveSlots' | 'historyList' | 'galleryGrid' | 'musicTrackList' | 'voiceCollection' | 'chapterList' | 'flowchart' | 'chapterTitle' | 'staffRoll' | 'keyboard'>;
export type SystemPrefabId = BuiltinUiPage | 'quickMenu' | 'navigationButton';
export type SystemPrefabPart = Exclude<SystemPrefabId, 'messageBox'> | 'confirmationMask' | 'confirmationWindow';
export interface SystemPrefabDefinition { id: SystemPrefabId; name: string; description: string; page?: BuiltinUiPage }

const summaries: Record<BuiltinUiPage, string> = {
  main: '作品名称、开始游戏、读档、设置、画廊、音乐和退出按钮。',
  say: '演出显示、发言人、当前对白和七个独立的底部快捷按钮。',
  choice: '读取剧情当前提供的选项，按选择进入对应分支。',
  save: '按存档或读档上下文显示标题，包含存档缩略图、翻页和删除。',
  preferences: '文字、声音、显示与跳过设置，以及角色音量和恢复初始设置。',
  history: '读取本次剧情的历史对白，可回听有配音的记录。',
  messageBox: '全屏遮罩、弹窗窗口、提示文字和确定／取消按钮。',
  gallery: '按作品中解锁的图片浏览画廊。', musicRoom: '曲目列表和可单独调整的播放、切歌按钮。',
  voiceCollection: '查看和重播已收藏的语音。', flowchart: '显示玩家已探索的剧情与分支。',
  pause: '继续游戏、存读档、设置和返回标题。', chapterSelect: '显示作品章节及可进入的起始段落。',
  voiceSettings: '角色音量滑条及返回设置按钮。', staff: '可编辑的制作人员文字与返回按钮。',
  keyboard: '在系统文字输入区域上方显示虚拟键盘。', gameOver: '结束提示、重新开始与返回标题按钮。',
  chapterTitle: '读取章节标题和副标题，由章节演出提供内容。',
};

const allSystemUiPrefabs: readonly SystemPrefabDefinition[] = [
  { id: 'quickMenu', name: '对白快捷菜单', description: '回退、历史、跳过、自动、存档、读档、设置；每一项都是独立的按钮对象。', page: 'say' },
  { id: 'navigationButton', name: '普通导航按钮', description: '可修改文字、图像和点击操作。默认打开设置。' },
  ...(Object.keys(builtinUiPages) as BuiltinUiPage[]).map(page => ({ id: page, name: `${builtinUiPages[page].name}布局`, description: summaries[page], page })),
];
export const systemUiPrefabs = allSystemUiPrefabs.filter(item => !item.page || !uiPageHiddenByDefault(item.page));

const full: Rect = [0, 0, 1, 1];
const rect = ([x, y, width, height]: Rect) => ({ x, y, width, height });
const clear = '#00000000';
const quiet = '#2b3435';
const buttonSkin = { background: clear, hoverBackground: clear, pressedBackground: clear, selectedBackground: clear, disabledBackground: clear, borderWidth: 0 };

function writer(project: Project, page: UiComponent['page'], colors: Colors, makeId: NewId) {
  const components: UiComponent[] = [];
  const object = (name: string, area: Rect, parent?: UiComponent) => {
    const item: UiComponent = { id: makeId('ui'), kind: 'panel', page, objectRoot: true, name, text: '', ...rect(area), ...(parent ? { parentId: parent.id } : {}) };
    components.push(item); return item;
  };
  const attach = (owner: UiComponent, kind: UiComponent['kind'], name: string, options: Partial<UiComponent> = {}) => {
    const item: UiComponent = { id: makeId('ui'), kind, page, objectId: owner.id, name, text: '', ...rect(full), ...options };
    components.push(item); return item;
  };
  const image = (owner: UiComponent, background: string, style?: UiComponent['style']) => attach(owner, 'image', '图像', { imageMode: 'color', style: { background, ...style } });
  const text = (name: string, content: string, area: Rect, size: number, parent?: UiComponent, binding?: NonNullable<UiComponent['binding']>) => {
    const owner = object(name, area, parent);
    const label = attach(owner, 'text', '文字', { text: content, style: { fontSize: size } });
    if (binding === 'title' || binding === 'tooltip') label.propertyControls = { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'content', binding } } } };
    else if (binding) owner.controller = { version: 1, routes: [{ kind: 'text', binding, targetId: label.id }] };
    return owner;
  };
  const button = (label: string, action: Action, area: Rect, parent?: UiComponent, primary = false, size = 20) => {
    const owner = object(`${label}按钮`, area, parent);
    image(owner, primary ? colors.accent : quiet, { hoverBackground: primary ? '#249b89' : '#405052', pressedBackground: '#174f49', selectedBackground: '#24675e', disabledBackground: '#292f30', borderColor: '#ffffff24', borderWidth: 1, radius: 5 });
    attach(owner, 'text', '文字', { text: label, style: { fontSize: size, align: 'center', textBox: 'caption', textColor: '#f5f7f7', disabledTextColor: '#a3acac' } });
    attach(owner, 'button', '点击交互', { action, skin: { hideText: true }, style: { ...buttonSkin } });
    return owner;
  };
  const view = (kind: View, name: string, area: Rect, options: Partial<UiComponent> = {}, parent?: UiComponent) => {
    const owner = object(name, area, parent);
    attach(owner, kind, name, { style: { fontSize: 22, background: quiet }, ...options });
    return owner;
  };
  const quick = (parent?: UiComponent) => {
    const group = object('底部快捷菜单', [0, .919, 1, .081], parent);
    image(group, '#182122');
    uiQuickButtons.forEach(([action, label], index) => button(label, action, [.16 + index * .098, .1, .089, .8], group, false, 17));
    return group;
  };
  const heading = (owner: UiComponent, title: string, back: Action = 'return') => {
    text('页面标题', title, [.06, .055, .65, .085], 34, owner);
    button(back === 'preferences' ? '返回设置' : '返回', back, [.81, .05, .13, .068], owner);
  };
  const pref = (owner: UiComponent, key: PlayerPreference, area: Rect, caption?: string, characterId?: string) => {
    const info = playerPreferences[key], label = caption ?? info.name;
    const row = object(label, area, owner);
    const slider = info.type === 'number';
    const control = attach(row, slider ? 'preference' : 'preferenceChoice', slider ? '设置滑条' : '设置下拉菜单', { text: label,
      ...(slider ? { slider: { showLabel: true, showPercentage: info.display === 'percent', trackHeight: 7 } } : { selector: { options: playerPreferenceOptions(key) } }),
      style: { fontSize: 17, background: quiet } });
    const source = gameRuntimeSlots(project).find(slot => slot.key === key && slot.characterId === characterId)?.binding;
    if (source?.source === 'parameter') {
      control.parameterId = source.parameterId;
      if (control.selector) control.selector.optionsSource = 'component';
    } else {
      control.preference = key;
      if (characterId) control.preferenceCharacterId = characterId;
    }
    if (slider && info.unit) {
      const readout = object(`${label}读数`, [.52, 0, .48, .42], row);
      attach(readout, 'text', '文字', { style: { fontSize: 17, align: 'right', textBox: 'caption' }, propertyControls: { text: { mode: 'follow', ...(source?.source === 'parameter' ? { parameterId: source.parameterId } : { preference: key }),
        format: { version: 1, number: 'decimal', suffix: ` ${info.unit}`, ...(key === 'textSpeed' ? { zeroText: '立即显示' } : {}) } } } });
    }
  };
  return { components, object, attach, image, text, button, view, quick, heading, pref };
}

export function buildSystemUiPrefab(project: Project, id: SystemPrefabId | SystemPrefabPart, pageId: string, makeId: NewId, colors: Colors = project.ui, purpose: 'prefab' | 'optionalPage' = 'prefab'): UiComponent[] {
  if (id === 'messageBox' || id === 'confirmationMask' || id === 'confirmationWindow') {
    const { components, maskRootId } = buildUiConfirmationLayout({ pageId, colors, imageMode: 'color', makeId: () => makeId('ui') });
    return id === 'messageBox' ? components : components.filter(component => (component.id === maskRootId || component.objectId === maskRootId) === (id === 'confirmationMask'));
  }
  const page = pageId.startsWith('ui:') ? pageId.slice(3) as BuiltinUiPage : 'custom';
  const { components, object, attach, image, text, button, view, quick, heading, pref } = writer(project, page, colors, makeId);
  if (id === 'quickMenu') { quick(); return components; }
  if (id === 'navigationButton') { button('设置', 'preferences', [.4, .45, .2, .09]); return components; }
  const canvas = object(`${builtinUiPages[id].name}布局`, full);
  if (!builtinUiPages[id].overStage && id !== 'keyboard') image(canvas, colors.background);
  switch (id) {
    case 'main': {
      text('作品名称', '', [.09, .15, .8, .15], 54, canvas, 'title');
      const menu = object('标题菜单', [.09, .37, .53, .43], canvas);
      uiMainButtons.forEach(([action, label], index) => button(label, action, [index % 2 * .52, Math.floor(index / 2) * .34, .48, .25], menu, index === 0, 22));
      break;
    }
    case 'say': {
      const stage = object('剧情演出', full, canvas);
      attach(stage, 'panel', '演出显示', { stageDisplay: { version: 1, fit: 'contain', source: 'story' } });
      const dialogue = object('对白窗口', [0, .657, 1, .262], canvas);
      const background = image(dialogue, '#182122ee');
      const opacity = gameRuntimeSlots(project).find(slot => slot.key === 'dialogueOpacity')?.binding;
      if (opacity?.source === 'parameter') background.propertyControls = { opacity: { mode: 'follow', stack: { version: 1, type: 'number', base: { kind: 'variable', variableId: opacity.parameterId } } } };
      else background.style!.playerOpacity = true;
      const speaker = object('发言人', [.068, .065, .84, .22], dialogue);
      const nameText = attach(speaker, 'text', '文字', { style: { fontSize: 23 } });
      const body = object('对白正文', [.068, .31, .864, .64], dialogue);
      const bodyText = attach(body, 'text', '文字', { style: { fontSize: 26 } });
      dialogue.scriptBehaviors = [dialogueDisplayMount(dialogueDisplayDefinition(project).id, makeId('behavior'), bodyText.id, nameText.id)];
      if (page === 'custom') button('继续', 'advanceDialogue', [.86, .72, .09, .18], dialogue, true, 17);
      break;
    }
    case 'choice': view('choiceList', '可选分支', [.23, .19, .54, .6], { style: { fontSize: 23, background: quiet, align: 'center' } }, canvas); break;
    case 'save': {
      const header = text('存档标题', '存档', [.06, .055, .65, .085], 34, canvas); header.saveMode = 'save';
      const load = text('读档标题', '读档', [.06, .055, .65, .085], 34, canvas); load.saveMode = 'load';
      button('返回', 'return', [.81, .05, .13, .068], canvas);
      view('saveSlots', '存读档槽', [.055, .17, .89, .77], { list: { rows: 2, columns: 3, gapX: 12, gapY: 12, showDelete: true, showLabels: true } }, canvas); break;
    }
    case 'preferences': {
      heading(canvas, '设置');
      const sliders: PlayerPreference[] = ['textSpeed', 'autoForwardTime', 'dialogueOpacity', 'masterVolume', 'musicVolume', 'soundVolume', 'ambientVolume', 'voiceVolume'];
      sliders.forEach((key, index) => pref(canvas, key, [.06 + index % 2 * .455, .16 + Math.floor(index / 2) * .105, .42, .087]));
      (['fullscreen', 'skipAll', 'voiceSustain', 'windowSize'] as const).forEach((key, index) => {
        const left = .06 + index % 2 * .455, top = .615 + Math.floor(index / 2) * .09;
        text(`${playerPreferences[key].name}标题`, playerPreferences[key].name, [left, top + .011, .17, .06], 17, canvas);
        pref(canvas, key, [left + .18, top, .24, .064]);
      });
      button('静音', 'mute', [.285, .849, .15, .071], canvas);
      button('恢复初始设置', 'resetPreferences', [.685, .849, .25, .071], canvas); break;
    }
    case 'pause': {
      text('页面标题', '暂停', [.33, .13, .34, .1], 38, canvas);
      uiPauseWidgetButtons.forEach(([action, label], index) => button(label, action, [.33, .274 + index * .112, .34, .083], canvas, index === 0)); break;
    }
    case 'history': heading(canvas, '对话历史'); view('historyList', '历史记录', [.06, .17, .88, .75], { list: { historyLayout: 'columns', historyNameWidth: 155, showVoiceControls: true } }, canvas); break;
    case 'gallery': case 'musicRoom': case 'voiceSettings': {
      const kind = id === 'gallery' ? 'gallery' : id === 'musicRoom' ? 'music' : 'voice';
      heading(canvas, builtinUiPages[id].name, kind === 'voice' && purpose === 'prefab' ? 'preferences' : 'return');
      const area = object(kind === 'voice' ? '音量目录' : kind === 'music' ? '曲目列表' : '画廊目录', [.06, .17, .88, .76], canvas);
      components.push(...buildManagedUiList(project, area, kind, defaultManagedItems(project, kind), { makeId })); break;
    }
    case 'voiceCollection': heading(canvas, '语音收藏'); view('voiceCollection', '收藏列表', [.06, .17, .88, .75], { list: { favoritesOnly: true } }, canvas); break;
    case 'flowchart': heading(canvas, '剧情流程图'); view('flowchart', '剧情流程图', [.06, .17, .88, .75], { list: { layout: 'grid', showProgress: true, confirmJump: true } }, canvas); break;
    case 'chapterSelect': {
      heading(canvas, '章节选择');
      const options = purpose === 'optionalPage' ? { list: { columns: 1, rows: 6, lockUnread: false, showProgress: true, confirmJump: true } } : {};
      view('chapterList', '章节列表', [.06, .17, .88, .75], options, canvas);
      break;
    }
    case 'staff':
      heading(canvas, '制作人员');
      if (purpose === 'optionalPage') view('staffRoll', '制作名单', [.06, .17, .88, .76], { text: '策划与制作', style: { fontSize: 26, align: 'center' } }, canvas);
      else text('制作名单', '策划与制作', [.06, .23, .85, .5], 26, canvas);
      break;
    case 'keyboard': view('keyboard', '虚拟键盘', [.11, .17, .78, .49], {}, canvas); break;
    case 'gameOver':
      text('结束提示', '游戏结束', [.34, .28, .4, .13], 42, canvas);
      button('重新开始', 'start', [.24, .55, .24, .09], canvas, true); button('返回标题', 'return', [.52, .55, .24, .09], canvas); break;
    case 'chapterTitle': view('chapterTitle', '章节标题与副标题', [.1, .31, .8, .38], { style: { fontSize: 38, align: 'center' } }, canvas); break;
  }
  return components;
}

export function systemPrefabParts(id: SystemPrefabId): SystemPrefabPart[] {
  return id === 'say' ? ['say', 'quickMenu'] : id === 'messageBox' ? ['confirmationMask', 'confirmationWindow'] : [id];
}

export const systemPrefabSourceId = (id: SystemPrefabId | SystemPrefabPart) => `studio_system_${id.toLowerCase()}`;

const librarySources = new Map<string, SystemPrefabDefinition>();
for (const item of allSystemUiPrefabs) for (const part of systemPrefabParts(item.id)) if (!librarySources.has(systemPrefabSourceId(part))) librarySources.set(systemPrefabSourceId(part), item);
export function systemLibraryPrefab(id: string) { return librarySources.get(id); }

const confirmationWidthField = 'studio_confirmation_window_width';
export function isSystemConfirmationWindow(source: UiPrefab) {
  return source.id === systemPrefabSourceId('confirmationWindow') || source.components.some(component => component.id === source.rootId && component.page === 'messageBox')
    && source.exposed.some(field => field.id === confirmationWidthField && field.componentId === source.rootId && field.path === 'width');
}

export function adaptSystemConfirmationPrefab(source: UiPrefab, components: UiComponent[], pageId: string, direction: 'source' | 'instance', pageInput: boolean | string = true) {
  if (!isSystemConfirmationWindow(source)) return;
  const parameterId = typeof pageInput === 'string' ? pageInput : 'message';
  for (const component of components) {
    if (direction === 'source') component.page = 'messageBox';
    const control = component.propertyControls?.text;
    const base = control?.stack?.base;
    if (control?.stack && base) {
      if (direction === 'source' && base.kind === 'pageInput' && base.pageId === pageId && base.parameterId === parameterId) control.stack.base = { kind: 'content', binding: 'confirmation' };
      if (direction === 'instance' && pageInput && base.kind === 'content' && base.binding === 'confirmation') control.stack.base = { kind: 'pageInput', pageId, parameterId };
    }
    if (component.controller) component.controller.routes = component.controller.routes.map(route => {
      if (direction === 'instance' && pageInput && route.kind === 'text' && route.binding === 'confirmation') return { kind: 'pageInput', pageId, parameterId, property: 'text', targetId: route.targetId };
      if (direction === 'source' && route.kind === 'pageInput' && route.pageId === pageId && route.parameterId === parameterId && route.property === 'text') return { kind: 'text', binding: 'confirmation', targetId: route.targetId };
      return route;
    });
  }
}

export function systemUiPrefabSource(project: Project, id: SystemPrefabPart, pageId: string, colors: Colors = project.ui): UiPrefab {
  const confirmation = id === 'confirmationMask' || id === 'confirmationWindow';
  const name = confirmation ? id === 'confirmationMask' ? '确认框全屏遮罩' : '确认框窗口' : allSystemUiPrefabs.find(item => item.id === id)!.name;
  let index = 0;
  const components = buildSystemUiPrefab(project, id, confirmation ? defaultConfirmationPageId : pageId, () => `studio_${id.toLowerCase()}_part_${++index}`, colors);
  const rootId = components[0].id;
  const source: UiPrefab = { version: 1, revision: 1, id: systemPrefabSourceId(id), name, rootId, components, graphs: [], animations: [], bindings: [],
    exposed: id === 'confirmationWindow' ? [{ id: confirmationWidthField, name: '窗口宽度', componentId: rootId, path: 'width' }] : [] };
  adaptSystemConfirmationPrefab(source, components, defaultConfirmationPageId, 'source');
  const parameterIds = new Set(components.flatMap(component => [component.parameterId, ...Object.values(component.propertyControls ?? {}).map(control => control.parameterId ?? (control.stack?.base.kind === 'variable' ? control.stack.base.variableId : undefined))]).filter((id): id is string => !!id));
  source.bindings = [...parameterIds].map(id => {
    const variable = project.variables.find(variable => variable.id === id)!;
    return { id, name: variable.name, type: variable.type === 'asset' ? variable.assetKind ?? 'image' : variable.type, access: 'readWrite' as const };
  });
  return source;
}

export function applyBlankSystemPrefabs(project: Project, makeId: NewId): Project {
  if (project.ui.components.length || project.ui.pages || project.ui.prefabs?.length || project.ui.prefabInstances?.length) throw new Error('官方空白布局只能用于新建作品，不能覆盖已有界面。');
  project.blueprints = withDialogueDisplayDefinition(project).blueprints;
  for (const page of Object.keys(builtinUiPages) as BuiltinUiPage[]) {
    if (uiPageHiddenByDefault(page)) {
      (project.ui.disabledPages ??= []).push(page);
      continue;
    }
    (project.ui.pages ??= {})[page] = { layout: 'custom', ...(page === 'say' ? { showQuickMenu: false } : {}) };
    const pageId = `ui:${page}`;
    for (const part of systemPrefabParts(page)) {
      const source = systemUiPrefabSource(project, part, pageId);
      const components = buildSystemUiPrefab(project, part, pageId, makeId);
      const liveIds = uiPrefabInternalIds({ ...source, components });
      const ids = Object.fromEntries(uiPrefabInternalIds(source).map((id, index) => [id, liveIds[index]]));
      project.ui.components.push(...components);
      (project.ui.prefabs ??= []).push(source);
      (project.ui.prefabInstances ??= []).push({ id: makeId('prefab_instance'), prefabId: source.id, pageId, uiInstanceId: 'base', rootId: ids[source.rootId], ids, bindings: Object.fromEntries(source.bindings.map(binding => [binding.id, binding.id])), baseline: structuredClone(source) });
    }
  }
  (project.ui.pageInterfaces ??= {})[defaultConfirmationPageId] = editableConfirmationInterface();
  project.schemaVersion = pageAndBindingFormat(project);
  return project;
}
