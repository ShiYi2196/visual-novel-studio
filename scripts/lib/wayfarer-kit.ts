import { createProject, type Project, type StoryLine, type UiComponent, type UiPageSettings } from '../../src/core/model';
import type { ExtensionMetadata, ExtensionSelection } from '../../src/core/extension-authoring';
import { extensionPageSlots } from '../../src/core/extension-state';
import { builtinUiPages, uiQuickButtons } from '../../src/core/ui-page-catalog';
import { requireProjectFormat } from '../../src/core/project-format';
import { addWayfarerSettingsPrefab, wayfarerSettingsIds } from './wayfarer-settings';
import { bundledUiEditions } from './bundled-ui-editions';
import { migrateBundledUiObjects } from './bundled-ui-objects';
import { migrateBundledSettingsScripts } from './bundled-ui-scripts';

export const wayfarerKitMetadata: ExtensionMetadata = {
  id: 'studio.wayfarer-kit', name: '行旅手札 · 完整界面', version: bundledUiEditions['studio.wayfarer-kit'].version, author: '叙事工坊',
  description: '原创纸色与墨青布局，包含标题、对白、选项、存读档、设置、记录及收藏等系统页面。各页独立采用，可与其他界面混用。',
  license: '本包的原创布局、配色与示例文字以 CC0-1.0 提供，可使用、修改和分享。不包含任何第三方游戏的美术、音乐、字体或标识。',
};

export const wayfarerKitSelection: ExtensionSelection = { pages: [...extensionPageSlots], blueprints: [], prefabs: [wayfarerSettingsIds.prefab] };
export const wayfarerPalette = {
  background: '#172C2B', panel: '#203B38', elevated: '#2F4D45', paper: '#EDE4CF', ink: '#243B35', accent: '#D3B276',
  text: '#F4ECD9', muted: '#BCBDA9', hover: '#466352', border: '#829178',
};

type Page = UiComponent['page'];
type Action = NonNullable<UiComponent['action']>;

const pageId = (page: Page, suffix: string) => `wayfarer_${page.toLowerCase()}_${suffix}`;
export function wayfarerText(page: Page, suffix: string, text: string, x: number, y: number, width: number, height: number, size = 26): UiComponent {
  return { id: pageId(page, suffix), page, kind: 'text', name: text || suffix, text, x, y, width, height,
    style: { fontSize: size, textColor: wayfarerPalette.text } };
}

export function wayfarerButton(page: Page, suffix: string, action: Action, text: string, x: number, y: number, width: number, height: number): UiComponent {
  return { id: pageId(page, suffix), page, kind: 'button', name: text, text, action, x, y, width, height, hoverSoundId: null, clickSoundId: null,
    style: { fontSize: 23, textColor: wayfarerPalette.text, hoverTextColor: '#FFFFFF', selectedTextColor: '#FFFFFF',
      background: wayfarerPalette.panel, hoverBackground: wayfarerPalette.hover, pressedBackground: wayfarerPalette.elevated,
      selectedBackground: wayfarerPalette.hover, disabledBackground: '#283631', disabledTextColor: '#8D9987',
      borderColor: wayfarerPalette.border, borderWidth: 1, radius: 3, align: 'center' } };
}

export function wayfarerPanel(page: Page, suffix: string, x: number, y: number, width: number, height: number, color = wayfarerPalette.panel): UiComponent {
  return { id: pageId(page, suffix), page, kind: 'image', name: suffix, text: '', x, y, width, height, style: { background: color } };
}

function basePage(page: Page, title: string): UiComponent[] {
  return [wayfarerPanel(page, 'side', 0, 0, .235, 1, '#122321'),
    wayfarerText(page, 'eyebrow', '行 旅 手 札', .05, .075, .17, .045, 18),
    wayfarerText(page, 'heading', title, .05, .17, .17, .12, 36),
    wayfarerPanel(page, 'rule', .05, .33, .12, .004, wayfarerPalette.accent),
    wayfarerText(page, 'caption', '山川有程，故事未竟。', .05, .39, .15, .15, 18),
    wayfarerButton(page, 'back', 'return', '返回', .05, .86, .135, .07)];
}

function settingsComponents(): UiComponent[] {
  const page: Page = 'preferences';
  const result = basePage(page, '设置');
  const rows: [NonNullable<UiComponent['preference']>, string][] = [
    ['musicVolume', '音乐'], ['soundVolume', '音效'], ['voiceVolume', '语音'], ['textSpeed', '文字速度'], ['autoForwardTime', '自动等待'],
  ];
  for (const [index, [preference, title]] of rows.entries()) {
    const top = .16 + index * .135;
    result.push(wayfarerText(page, `title_${index}`, title, .30, top, .16, .05, 24),
      { id: pageId(page, `slider_${index}`), page, kind: 'preference', name: title, text: '', preference,
        x: .48, y: top, width: index < 3 ? .43 : .32, height: .055, slider: { showLabel: false, showPercentage: index < 3,
          trackColor: '#455A50', fillColor: wayfarerPalette.accent, thumbColor: wayfarerPalette.paper, trackHeight: 6, thumbWidth: 18, thumbHeight: 28 },
        style: { fontSize: 19, textColor: wayfarerPalette.text } });
  }
  result.push(wayfarerButton(page, 'skip_seen', 'skipSeen', '快进已读', .30, .79, .18, .055),
    wayfarerButton(page, 'skip_all', 'skipAll', '快进全部', .51, .79, .18, .055),
    wayfarerButton(page, 'transitions', 'transitions', '过渡动画', .72, .79, .18, .055));
  result.push(wayfarerButton(page, 'window', 'window', '窗口模式', .30, .87, .18, .06),
    wayfarerButton(page, 'fullscreen', 'fullscreen', '全屏模式', .51, .87, .18, .06),
    wayfarerButton(page, 'reset', 'resetPreferences', '恢复默认', .72, .87, .18, .06));
  return result;
}

function systemComponents(): UiComponent[] {
  const listStyle: UiComponent['style'] = { fontSize: 23, textColor: wayfarerPalette.text, background: wayfarerPalette.panel,
    hoverBackground: wayfarerPalette.hover, selectedBackground: wayfarerPalette.elevated, disabledTextColor: '#8D9987', align: 'left' };
  const collection = (page: Page, kind: UiComponent['kind'], name: string, list?: UiComponent['list']): UiComponent[] => [
    ...basePage(page, name), { id: pageId(page, 'content'), page, kind, name, text: '', x: .28, y: .10, width: .66, height: .78,
      style: { ...listStyle }, ...(list ? { list } : {}) },
  ];
  const result: UiComponent[] = [
    ...collection('save', 'saveSlots', '存读档', { columns: 2, rows: 2, itemHeight: 200, gapX: 20, gapY: 20, pageCount: 9,
      navigation: 'bottom', showDelete: true, captionMode: 'time', thumbnailFit: 'cover' }),
    ...settingsComponents(),
    ...collection('history', 'historyList', '对话记录', { historyLayout: 'stacked', historyNameFontSize: 23, historyPaddingY: 14,
      textStyles: { historyName: { textColor: wayfarerPalette.accent, fontSize: 23 }, historyText: { textColor: wayfarerPalette.text, fontSize: 26 } } }),
    ...collection('gallery', 'galleryGrid', '画廊', { columns: 3, rows: 2, itemHeight: 190, gapX: 16, gapY: 16, showLabels: true }),
    ...collection('musicRoom', 'musicTrackList', '音乐室', { itemHeight: 64, gapY: 10 }),
    ...collection('voiceCollection', 'voiceCollection', '语音收藏', { itemHeight: 90, gapY: 12, showVoiceControls: true }),
    ...collection('flowchart', 'flowchart', '剧情脉络', { itemHeight: 66, itemWidth: 180, gapX: 42, gapY: 30,
      flowLineColor: wayfarerPalette.accent, flowLineWidth: 2, flowShowControls: true }),
    ...collection('chapterSelect', 'chapterList', '章节', { itemHeight: 80, gapY: 14, showProgress: true }),
    ...collection('staff', 'staffRoll', '制作人员'),
    ...basePage('pause', '旅途小憩'),
    ...(['return', 'save', 'load', 'preferences', 'mainMenu'] as const).map((action, index) =>
      wayfarerButton('pause', `action_${action.toLowerCase()}`, action, ['继续旅程', '保存进度', '读取存档', '设置', '返回标题'][index], .41, .15 + index * .145, .35, .10)),
    ...basePage('voiceSettings', '声音'),
    { id: pageId('voiceSettings', 'all_voices'), page: 'voiceSettings', kind: 'preference', name: '语音音量', text: '语音音量', preference: 'voiceVolume',
      x: .30, y: .30, width: .55, height: .12, slider: { showLabel: true, showPercentage: true }, style: { ...listStyle } },
    wayfarerButton('voiceSettings', 'all_mute', 'mute', '切换静音', .30, .50, .30, .10),
    wayfarerPanel('messageBox', 'surface', .20, .30, .60, .38),
    { ...wayfarerText('messageBox', 'message', '', .25, .34, .50, .18, 27), binding: 'confirmation', name: '确认内容', style: { fontSize: 27, textColor: wayfarerPalette.text, align: 'center' } },
    wayfarerButton('messageBox', 'yes', 'confirmYes', '确定', .28, .56, .19, .075),
    wayfarerButton('messageBox', 'no', 'confirmNo', '取消', .53, .56, .19, .075),
    { id: pageId('keyboard', 'keys'), page: 'keyboard', kind: 'keyboard', name: '虚拟键盘', text: '', x: .10, y: .18, width: .80, height: .68, style: { ...listStyle } },
    { id: pageId('gameOver', 'ending'), page: 'gameOver', kind: 'gameOver', name: '旅程终点', text: '', x: .26, y: .27, width: .48, height: .46, style: { ...listStyle, align: 'center' } },
  ];
  return result;
}

function narrativeComponents(): UiComponent[] {
  const result = [
    wayfarerPanel('main', 'paper', .06, .08, .50, .84, wayfarerPalette.paper),
    { ...wayfarerText('main', 'title', '', .105, .22, .40, .23, 50), binding: 'title' as const, name: '作品标题',
      style: { fontSize: 50, textColor: wayfarerPalette.ink } },
    { ...wayfarerText('main', 'subtitle', '翻过山口，前面仍有灯火。', .105, .62, .36, .11, 23), style: { fontSize: 23, textColor: wayfarerPalette.ink } },
    ...(['start', 'load', 'preferences', 'gallery', 'music', 'staff', 'quit'] as const).map((action, index) =>
      wayfarerButton('main', `action_${action.toLowerCase()}`, action, ['开始旅程', '续写手札', '设置', '画廊', '音乐室', '制作人员', '退出'][index], .65, .15 + index * .10, .25, .073)),
    wayfarerPanel('say', 'paper', .045, .715, .91, .215, wayfarerPalette.paper),
    wayfarerPanel('say', 'nameplate', .045, .653, .19, .062, wayfarerPalette.panel),
    { ...wayfarerText('say', 'speaker', '', .06, .661, .16, .045, 24), name: '发言人', binding: 'speaker' as const },
    { ...wayfarerText('say', 'dialogue', '', .075, .745, .85, .15, 29), name: '台词', binding: 'dialogue' as const,
      style: { fontSize: 29, textColor: wayfarerPalette.ink } },
    ...uiQuickButtons.map(([action, text], index) => ({ ...wayfarerButton('say', `quick_${action.toLowerCase()}`, action, text, .35 + index * .086, .945, .078, .037),
      style: { fontSize: 16, textColor: wayfarerPalette.text, hoverTextColor: wayfarerPalette.accent, background: '#00000000' } })),
    wayfarerPanel('choice', 'paper', .295, .29, .41, .42, wayfarerPalette.background),
    { id: pageId('choice', 'options'), page: 'choice' as const, kind: 'choiceList' as const, name: '剧情选项', text: '',
      x: .32, y: .33, width: .36, height: .34, list: { itemHeight: 64, gapY: 16 }, hoverSoundId: null, clickSoundId: null,
      style: { fontSize: 26, textColor: wayfarerPalette.text, background: wayfarerPalette.panel,
        hoverBackground: wayfarerPalette.hover, selectedBackground: wayfarerPalette.elevated, align: 'center' as const } },
  ];
  return result;
}

export function wayfarerKitProject(customize?: (project: Project) => void): Project {
  const project = createProject(wayfarerKitMetadata.name);
  project.id = 'studio_wayfarer_kit';
  project.width = 1600; project.height = 900;
  project.entryId = 'wayfarer_start';
  project.chapters = [{ id: 'wayfarer_chapter', name: '山口驿站' }];
  project.scenes = [{ id: 'wayfarer_scene', chapterId: 'wayfarer_chapter', name: '黄昏' }];
  project.nodes = [
    { kind: 'start', id: 'wayfarer_start', name: '开始', sceneId: 'wayfarer_scene', x: 40, y: 100, next: 'wayfarer_blank' },
    { kind: 'passage', id: 'wayfarer_blank', name: '空白试装', sceneId: 'wayfarer_scene', x: 320, y: 100,
      lines: [{ id: 'wayfarer_empty_line', text: '', actions: [] }], next: 'wayfarer_end' },
    { kind: 'end', id: 'wayfarer_end', name: '结束', sceneId: 'wayfarer_scene', x: 620, y: 100 },
  ];
  const page = (slot: Page): UiPageSettings => ({ layout: 'custom',
    appearance: { accent: wayfarerPalette.accent, textColor: wayfarerPalette.text, fontSize: 27, fontAssetId: '', hoverSoundId: '', clickSoundId: '' },
    ...(['say', 'choice', 'messageBox'].includes(slot) ? {} : { background: wayfarerPalette.background, backgroundOpacity: 1 }),
    ...(slot === 'say' ? { showQuickMenu: false } : {}) });
  project.ui = { accent: wayfarerPalette.accent, background: wayfarerPalette.background, textColor: wayfarerPalette.text,
    fontSize: 27, dialogueHeight: .27, dialogueOpacity: 1, menuShortcutPage: 'pause', components: [...narrativeComponents(), ...systemComponents()], customPages: [],
    pages: Object.fromEntries(extensionPageSlots.map(slot => [slot, page(slot)])) };
  requireProjectFormat(project, 2);
  addWayfarerSettingsPrefab(project, wayfarerPalette);
  customize?.(project);
  const migrated = migrateBundledUiObjects(project);
  migrateBundledSettingsScripts(migrated);
  return migrated;
}

export function wayfarerStarterProject(): Project {
  const project = wayfarerKitProject();
  project.id = 'studio_wayfarer_starter'; project.name = '行旅入门 · 山口的两封信';
  project.characters = [{ id: 'wayfarer_courier', name: '驿使', color: wayfarerPalette.accent, expressions: [] }];
  const line = (id: string, text: string, speakerId?: string): StoryLine => ({ id, text, ...(speakerId ? { speakerId } : {}), actions: [] });
  const sceneId = 'wayfarer_scene';
  project.nodes = [
    { kind: 'start', id: 'wayfarer_start', name: '开始', sceneId, x: 40, y: 240, next: 'wayfarer_arrival' },
    { kind: 'passage', id: 'wayfarer_arrival', name: '到达驿站', sceneId, x: 320, y: 240,
      lines: [line('wayfarer_line_arrival', '山口起雾了。驿站里只剩一盏油灯，两封没有署名的信压在茶碗下面。'),
        line('wayfarer_line_question', '一封寄往山里，一封寄往渡口。你明早走哪条路？', 'wayfarer_courier')], next: 'wayfarer_routes' },
    { kind: 'choice', id: 'wayfarer_routes', name: '选择去向', sceneId, x: 620, y: 240, prompt: '',
      choices: [{ id: 'wayfarer_route_mountain', text: '走山路，送到旧书院', target: 'wayfarer_mountain' },
        { id: 'wayfarer_route_ferry', text: '去渡口，赶上早班船', target: 'wayfarer_ferry' }] },
    { kind: 'passage', id: 'wayfarer_mountain', name: '山路', sceneId, x: 920, y: 100,
      lines: [line('wayfarer_line_mountain', '我收好寄往书院的信。天亮后，山路上的脚印会比落叶更早醒来。')], next: 'wayfarer_farewell' },
    { kind: 'passage', id: 'wayfarer_ferry', name: '渡口', sceneId, x: 920, y: 380,
      lines: [line('wayfarer_line_ferry', '我把渡口的信贴身收好。河雾散去时，总有人会等到一声招呼。')], next: 'wayfarer_farewell' },
    { kind: 'passage', id: 'wayfarer_farewell', name: '灯火', sceneId, x: 1220, y: 240,
      lines: [line('wayfarer_line_farewell', '驿使添了半盏灯油。明天的路很长，今晚的故事可以慢慢说。')], next: 'wayfarer_end' },
    { kind: 'end', id: 'wayfarer_end', name: '返回标题', sceneId, x: 1520, y: 240 },
  ];
  return project;
}

export const wayfarerPageNames = wayfarerKitSelection.pages.map(slot => builtinUiPages[slot].name);
