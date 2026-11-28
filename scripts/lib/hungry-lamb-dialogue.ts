import type { Project, UiComponent } from '../../src/core/model';
import type { HungryLambAssetLoader } from './hungry-lamb-source';

const buttons = [
  { action: 'flowchart', name: '思绪整理', sprite: 'flowchart' },
  { action: 'save', name: '存档', sprite: 'load' },
  { action: 'load', name: '读档', sprite: 'save' },
  { action: 'auto', name: '自动播放', sprite: 'automode' },
  { action: 'skip', name: '快进', sprite: 'skipmode' },
  { action: 'history', name: '台词记录', sprite: 'history' },
  { action: 'preferences', name: '设置', sprite: 'sys' },
  { action: 'hideInterface', name: '隐藏界面', sprite: 'closemenu' },
] as const;

function bounds(left: number, top: number, width: number, height: number) {
  return { x: left / 1920, y: top / 1080, width: width / 1920, height: height / 1080 };
}

export async function applyHungryLambDialogue(project: Project, load: HungryLambAssetLoader): Promise<void> {
  const sprite = (name: string) => load('sprite', `Assets/Sprite/${name}.asset`, 'ui');
  const backdrop = await sprite('dialog_bg');
  const choiceIdle = await sprite('dialog_select_button_bg_normal');
  const choiceHover = await sprite('dialog_select_button_bg_click');
  const next = await sprite('dialog_waitingicon');
  const bodyFont = await load('project', 'Assets/Font/SourceHanSerifCN-Bold.otf', 'font');
  const dialogueFont = await load('project', 'Assets/Font/SourceHanSerifSC-Medium_1.otf', 'font');
  const buttonClick = await load('project', 'Assets/AudioClip/点击1.ogg', 'sound');
  const buttonHover = await load('project', 'Assets/AudioClip/鼠标滑动.ogg', 'sound');
  const tooltipBackdrop = await load('sprites', 'PlotAndDialogue/dialog_menu_explaintext_bg.png', 'ui');
  const textStyle = { textColor: '#ffffff', outlineColor: '#241e1c', outlineWidth: 1 };
  const controls: UiComponent[] = [{
    id: 'hl_say_backdrop', page: 'say', kind: 'image', name: '对话底纹', text: '', assetId: backdrop.id,
    ...bounds(6.1035, 652, 1920, 428), style: { imageFit: 'stretch', playerOpacity: true },
  }, {
    id: 'hl_say_speaker', page: 'say', kind: 'text', name: '发言人', text: '', binding: 'speaker', layer: 1,
    ...bounds(201.59, 791.05, 311.22, 78.14), style: { ...textStyle, fontAssetId: bodyFont.id, fontSize: 45 },
  }, {
    id: 'hl_say_body', page: 'say', kind: 'text', name: '台词正文', text: '', binding: 'dialogue', layer: 1,
    ...bounds(201.59, 860.195, 1507.28, 219.805), style: { ...textStyle, fontAssetId: dialogueFont.id, fontSize: 32 },
  }, {
    id: 'hl_choice_list', page: 'choice', kind: 'choiceList', name: '剧情选项', text: '',
    ...bounds(481.5, 290, 957, 500), list: { gapY: 10, itemHeight: 108, caption: { x: 226.26705 / 957, y: 20.5743 / 108, width: 630.5819 / 957, height: 59.606 / 108 } },
    skin: { idle: choiceIdle.id, hover: choiceHover.id, pressed: choiceHover.id, selected: choiceHover.id, fit: 'stretch' },
    style: { ...textStyle, fontAssetId: bodyFont.id, fontSize: 36, align: 'center' },
  }];
  for (const [index, button] of buttons.entries()) {
    const stateImage = (state: 'normal' | 'confirm' | 'click') => load('sprites', `PlotAndDialogue/dialog_menu_button_${button.sprite}_${state}.png`, 'ui');
    const normal = await stateImage('normal');
    const selected = await stateImage('confirm');
    const pressed = await stateImage('click');
    for (const page of ['say', 'choice'] as const) controls.push({
      id: `hl_${page}_${button.action === 'hideInterface' ? 'hide' : button.action}`, page, kind: 'button', action: button.action, name: button.name, text: button.name, tooltip: button.name,
      ...bounds(1282 + index * 82, 1023, 64, 57), layer: 2,
      skin: { idle: normal.id, hover: button.action === 'hideInterface' ? pressed.id : selected.id, pressed: pressed.id, selected: selected.id, hideText: true, fit: 'stretch' },
      clickSoundId: buttonClick.id, hoverSoundId: buttonHover.id,
    });
  }
  for (const page of ['say', 'choice'] as const) {
    const tooltip = `hl_${page}_tooltip`;
    controls.push({
      id: tooltip, page, kind: 'text', binding: 'tooltip', name: '操作说明', text: '', layer: 3,
      ...bounds(974, 1034, 266, 40), style: { textColor: '#ffffff', fontAssetId: bodyFont.id, fontSize: 29, align: 'center' },
    }, {
      id: `${tooltip}_backdrop`, page, parentId: tooltip, childLayer: 'background', kind: 'image', name: '操作说明底纹', text: '',
      x: 0, y: -5.5 / 40, width: 1, height: 46 / 40, assetId: tooltipBackdrop.id, style: { imageFit: 'stretch' },
    });
  }
  const pages = project.ui.pages ??= {};
  pages.say = { ...pages.say, layout: 'custom', showQuickMenu: false };
  pages.choice = { ...pages.choice, layout: 'custom', backgroundOpacity: 0, appearance: { ...pages.choice?.appearance, clickSoundId: buttonClick.id, hoverSoundId: buttonHover.id } };
  project.ui.continueIndicatorId = next.id;
  project.ui.continueIndicatorWidth = 42;
  project.ui.components = [...project.ui.components.filter(component => component.page !== 'say' && component.page !== 'choice'), ...controls];
}
