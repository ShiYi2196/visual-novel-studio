import type { Project, UiComponent, UiSkin } from '../../src/core/model';
import type { PlayerPreference } from '../../src/core/preferences';
import { lambBounds, replaceLambPage } from './hungry-lamb-layout';
import type { HungryLambAssetLoader } from './hungry-lamb-source';

type Page = 'preferences' | 'history' | 'messageBox';
type Box = [left: number, top: number, width: number, height: number];
type Style = NonNullable<UiComponent['style']>;
type SliderKey = Extract<PlayerPreference, 'textSpeed' | 'autoForwardTime' | 'dialogueOpacity' | 'masterVolume' | 'musicVolume' | 'soundVolume' | 'ambientVolume' | 'voiceVolume'>;

const headings = [
  ['language', '语言设置', 225, 58], ['voice_language', '声音语言', 225, 178.6], ['display', '画面设置', 225, 297.5],
  ['skip', '选项设置', 225, 460], ['text_speed', '文字速度', 225, 575], ['auto_speed', '自动速度', 233, 726],
  ['opacity', '窗口透明度', 233, 876], ['master', '总音量', 980, 58], ['music', 'BGM音量', 980, 203],
  ['sound', 'SE音量', 980, 352], ['ambient', '环境音量', 980, 499], ['voice', '语音音量', 980, 644], ['sustain', '中断语音', 980, 791],
] as const;

const tracks = [
  ['text_speed', 'textSpeed', '文字速度', 362.5, 679.2, 666.3], ['auto_speed', 'autoForwardTime', '自动速度', 362.5, 829, 816.8],
  ['opacity', 'dialogueOpacity', '窗口透明度', 362.5, 979.2, 970.8], ['master', 'masterVolume', '总音量', 1109.5, 167, 156.8],
  ['music', 'musicVolume', 'BGM音量', 1109.5, 313, 301.8], ['sound', 'soundVolume', 'SE音量', 1109.5, 456, 443.8],
  ['ambient', 'ambientVolume', '环境音量', 1109.5, 604, 596.8], ['voice', 'voiceVolume', '语音音量', 1109.5, 751.8, 745.8],
] as const satisfies readonly (readonly [string, SliderKey, string, number, number, number])[];

function component(page: Page, id: string, kind: UiComponent['kind'], name: string, text: string, box: Box, details: Partial<UiComponent> = {}): UiComponent {
  return { id, page, kind, name, text, ...lambBounds(...box), ...details };
}

function picture(page: Page, id: string, name: string, text: string, box: Box, assetId: string, layer = 0) {
  return component(page, id, 'image', name, text, box, { assetId, layer, style: { imageFit: 'stretch' } });
}

function caption(page: Page, id: string, name: string, text: string, box: Box, style: Style) {
  return component(page, id, 'text', name, text, box, { layer: 1, style: { textBox: 'caption', align: 'left', textColor: '#ffffff', ...style } });
}

function button(page: Page, id: string, name: string, action: NonNullable<UiComponent['action']>, box: Box, skin: UiSkin, details: Partial<UiComponent> = {}) {
  return component(page, id, 'button', name, name, box, { action, layer: 2, tooltip: name, skin, ...details });
}

export async function applyHungryLambSettings(project: Project, load: HungryLambAssetLoader): Promise<void> {
  const sprite = async (relative: string) => (await load('sprites', relative + '.png', 'ui')).id;
  const settings = (name: string) => sprite('Settings/' + name);
  const plot = (name: string) => sprite('PlotAndDialogue/' + name);
  const font = async (name: string) => (await load('project', `Assets/Font/${name}.otf`, 'font')).id;
  const bold = await font('SourceHanSerifCN-Bold'), regular = await font('SourceHanSerifCN-Regular'), semibold = await font('SourceHanSerifSC-SemiBold_1');
  const background = await settings('sys_bg'), stripe = await plot('flowchart_data_bg_L'), languageField = await settings('sys_language_bg');
  const hoverSoundId = (await load('project', 'Assets/AudioClip/鼠标滑动.ogg', 'sound')).id;
  const clickSoundId = (await load('project', 'Assets/AudioClip/点击1.ogg', 'sound')).id;
  const appearance = { fontAssetId: bold, textColor: '#ffffff', hoverSoundId, clickSoundId };
  const skin = (idle: string, hover: string, pressed = hover, hideText = true): UiSkin => ({ idle, hover, pressed, selected: pressed, fit: 'stretch', hideText });
  const track = await settings('sys_progressbar_bg'), thumb = await settings('sys_progressbar_button_normal'), thumbActive = await settings('sys_progressbar_button_click');
  const slider: NonNullable<UiComponent['slider']> = { trackId: track, thumb: skin(thumb, thumbActive), trackHeight: 12, thumbWidth: 29, thumbHeight: 26, showLabel: false, showPercentage: false };
  const labelStyle: Style = { fontAssetId: bold, fontSize: 33, shadowX: 1.5, shadowY: 1.5, shadowColor: '#000000', shadowOpacity: .55 };
  const fieldStyle: Style = { fontAssetId: semibold, fontSize: 28, textColor: '#202020', align: 'center', outlineWidth: 1, outlineColor: '#eeeeee' };
  const textSkin = skin(await plot('dialog_menu_explaintext_bg'), await plot('dialog_menu_explaintext_highlight'), undefined, false);
  const preferences = 'preferences' as const;
  const controls: UiComponent[] = [picture(preferences, 'hl_settings_title', '系统设定题字', '系统设定', [0, 0, 313.2, 344.4], await settings('sys_title_1'))];

  for (const [key, text, left, top] of headings) {
    controls.push(picture(preferences, `hl_settings_ink_${key}`, `${text}标题墨纹`, '', [left, top, 548, 132], stripe),
      caption(preferences, `hl_settings_label_${key}`, `${text}标题`, text, [left + 64.9, top + 22.2, 429.7, 51.4], labelStyle));
  }
  for (const [key, name, text, top] of [['language', '当前界面语言', '简体中文', 145.4], ['voice_language', '本作声音语言', '作品原声', 267.2]] as const) {
    controls.push(picture(preferences, `hl_settings_${key}_field`, `${name}底纹`, '', [375.5, top, 478, 41], languageField),
      caption(preferences, `hl_settings_${key}_value`, name, text, [375.5, top, 478, 41], fieldStyle));
  }
  for (const [key, preference, name, left, top, signTop] of tracks) {
    const speed = preference === 'textSpeed' || preference === 'autoForwardTime', onLeft = left < 960;
    controls.push(component(preferences, `hl_settings_${key}`, 'preference', name, name, [left, top, 477, 26], {
      preference, layer: 2, slider: { ...slider, reverse: preference === 'autoForwardTime' || preference === 'dialogueOpacity' },
    }), caption(preferences, `hl_settings_${key}_low`, `${name}左端`, speed ? '慢' : '低', [onLeft ? 220.9 : 977.1, signTop, 123.9, 44.4], { ...labelStyle, align: 'right', fontSize: 25 }),
    caption(preferences, `hl_settings_${key}_high`, `${name}右端`, speed ? '快' : '高', [onLeft ? 858.2 : 1606.2, signTop, 101.7, 44.4], { ...labelStyle, fontSize: 25 }));
  }
  for (const [key, text, stem, preference, value, left, top] of [
    ['fullscreen', '全屏模式', 'fullscreen', 'fullscreen', true, 357, 392.9], ['window', '窗口模式', 'windows', 'fullscreen', false, 621, 392.9],
    ['skip_read', '跳过已读', 'skipread', 'skipAll', false, 357, 548.6], ['skip_all', '跳过全部', 'skipall', 'skipAll', true, 621, 548.6],
    ['click_stop', '点击后中断', 'clickstop', 'voiceSustain', false, 1104, 880.5], ['next_stop', '播放下句时中断', 'nextstop', 'voiceSustain', true, 1368, 880.5],
  ] as const) {
    const prefix = `sys_button_${stem}_`, idleSuffix = stem === 'nextstop' ? 'normal' : 'normal_1';
    controls.push(button(preferences, 'hl_settings_' + key, text, 'setPlayerPreference', [left, top, 224, 41],
      skin(await settings(prefix + idleSuffix), await settings(prefix + 'confirm_1'), await settings(prefix + 'click_1')), { preference, preferenceValue: value }));
  }
  controls.push(component(preferences, 'hl_settings_resolution', 'preferenceChoice', '窗口分辨率', '窗口分辨率', [643.5, 445.9, 179, 36], {
    layer: 2, preference: 'windowSize', style: { fontAssetId: semibold, fontSize: 22, textColor: '#202020', background: '#e8e8e8' },
    skin: skin(await settings('sys_resolution_button_normal'), await settings('sys_resolution_button_confirm'), await settings('sys_resolution_button_click'), false),
    selector: { options: ['1920x1080', '1600x900', '1280x720', '640x360'].map(value => ({ value, label: value.replace('x', ' × ') })), itemHeight: 36,
      popupBackgroundId: await settings('sys_resolution_bg'), itemSkin: { idle: await settings('sys_resolution_list_button_normal'), fit: 'stretch' } },
  }), button(preferences, 'hl_settings_characters', '角色音量设定', 'voiceSettings', [1482.2, 671.5, 266, 46], textSkin, { style: { fontSize: 21, fontAssetId: bold, textColor: '#ffffff' } }));
  for (const [key, text, stem, action, left, top] of [
    ['reset', '重置选项', 'reset', 'resetPreferences', 1694.7, 24.4], ['quit', '结束游戏', 'exit', 'quit', 1709.9, 839.2],
    ['title', '回到标题', 'title', 'mainMenu', 1709.9, 908.9], ['return', '返回', 'back', 'return', 1709.9, 978.6],
  ] as const) {
    const prefix = `sys_button_${stem}_`;
    controls.push(button(preferences, `hl_settings_nav_${key}`, text, action, [left, top, 171.7, 69.7], skin(await settings(prefix + 'normal_1'), await settings(prefix + 'click_1'))));
  }

  const history = 'history' as const;
  const scrollbar = await plot('history_progressbar_button_normal'), scrollbarActive = await plot('history_progressbar_button_click');
  const historyControls = [picture(history, 'hl_history_title', '旅途履历题字', '旅途履历', [0, 0, 270, 287], await plot('history_title_1')),
    component(history, 'hl_history_items', 'historyList', '台词记录列表', '', [183.25, 50, 1544, 980], {
      layer: 1, style: { fontAssetId: regular, fontSize: 30, background: '#00000000', textColor: '#ffffff' },
      list: { historyLayout: 'columns', historyNameWidth: 165, historyNameFontSize: 32, historyBold: true, historyRowHeight: 35, historyPaddingY: 0,
        gapX: 25, gapY: 50, voiceButtonSize: 35, voiceReplaySkin: skin(await plot('history_button_replayvoice_normal'), await plot('history_button_replayvoice_click')),
        historyScrollbar: { rect: { x: (1794.5 - 183.25) / 1544, y: (37 - 50) / 980, width: 31 / 1544, height: 706 / 980 },
          trackWidth: 5, trackId: await plot('history_progressbar_bg'), thumb: { idle: scrollbar, hover: scrollbarActive, pressed: scrollbarActive, fit: 'nineSlice', borders: { left: 0, top: 16, right: 0, bottom: 16 } } } },
    }), button(history, 'hl_history_return', '返回', 'return', [1722.9, 944.2, 201, 73], skin(await sprite('Gallery/extra_button_back_normal_1'), await sprite('Gallery/extra_button_back_click_1')))];

  const message = 'messageBox' as const;
  const prompt = caption(message, 'hl_confirm_prompt', '确认内容', '', [573.51, 408.43, 743.35, 66.48], { fontAssetId: semibold, fontSize: 38, align: 'center' });
  prompt.binding = 'confirmation';
  const confirmations = [picture(message, 'hl_confirm_backdrop', '确认框底图', '', [0, 0, 1920, 1080], (await load('project', 'Assets/Texture2D/smallwindow_b_bg.png', 'ui')).id), prompt];
  for (const [stem, name, action, left] of [['sure', '确定', 'confirmYes', 627.18], ['cancel', '取消', 'confirmNo', 965.18]] as const) {
    const state = async (variant: string) => (await load('sprite', `Assets/Sprite/smallwindow_button_${stem}_${variant}_1.asset`, 'ui')).id;
    confirmations.push(button(message, `hl_confirm_${stem}`, name, action, [left, 540, 298, 68], skin(await state('normal'), await state('click'))));
  }

  replaceLambPage(project, preferences, { backgroundId: background, appearance }, controls);
  replaceLambPage(project, history, { background: '#000000', backgroundOpacity: 143 / 255, appearance }, historyControls);
  replaceLambPage(project, message, { backgroundOpacity: 0, appearance }, confirmations);
  (project.ui.pages ??= {}).voiceSettings = { layout: 'native', backgroundId: background, background: '#292725', appearance: { ...appearance } };
  project.ui.components = project.ui.components.filter(part => part.page !== 'voiceSettings');
}
