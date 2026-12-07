import type { Project, UiComponent } from '../../src/core/model';
import { managedUiListFormat, requireProjectFormat } from '../../src/core/project-format';
import { buildTemplateVoiceRows, templateBounds as bounds, templateVoiceRowArt, type TemplateRect as Rect } from './template-voice-list';

export const aihongVoiceSettingsGeometry = {
  source: 'Canvas-AdvUI/Config/CharacterVolume',
  viewport: [1920, 1080],
  open: [1482.2, 671.528, 266, 46],
  close: [1438.541, 988.3, 266, 46],
  heading: [312.541, 79, 548, 100],
  rowSize: templateVoiceRowArt.size,
  rows: [
    ['ai_voice_sulianyan_1', 312.541, 179], ['ai_voice_fangzhiyou', 1020.541, 179],
    ['ai_voice_sulianyan_2', 312.541, 340], ['char_yu', 1020.541, 340],
    ['ai_voice_linpianpian', 312.541, 494], ['ai_voice_liang', 1020.541, 494],
    ['char_xia', 312.541, 652], ['ai_voice_wangsheng', 1020.541, 652],
    [null, 702.541, 813],
  ],
} as const;

export function addAihongVoiceSettings(project: Project) {
  if (project.ui.components.some(part => part.page === 'voiceSettings') || project.ui.pages?.voiceSettings) return [];
  const part = (id: string) => project.ui.components.find(component => component.id === id && component.page === 'preferences');
  const background = part('ai_settings_background'), systemTitle = part('ai_settings_title');
  const ink = part('ai_settings_heading_voice_volume_background'), title = part('ai_settings_heading_voice_volume'), slider = part('ai_settings_voicevolume');
  if (!background?.assetId || !systemTitle?.assetId || !ink?.assetId || !title?.style || !slider?.slider) return [];

  const newParts: UiComponent[] = [];
  const makeObject = (id: string, name: string, page: UiComponent['page'], { x, y, width, height }: Pick<UiComponent, 'x' | 'y' | 'width' | 'height'>, members: Partial<UiComponent>[]) => {
    newParts.push({ id, name, kind: 'panel', page, objectRoot: true, text: '', x, y, width, height });
    for (const member of members) newParts.push({ id: `${id}_${member.kind}`, kind: 'text', text: '', ...member, page, objectId: id, x: 0, y: 0, width: 1, height: 1 });
  };
  const backgroundOwner = part(background.objectId ?? ''), titleOwner = part(systemTitle.objectId ?? '');
  if (!backgroundOwner || !titleOwner) return [];
  makeObject('ai_voice_background', '角色音量背景', 'voiceSettings', backgroundOwner, [{ kind: 'image', imageMode: 'image', name: '图像', assetId: background.assetId, style: structuredClone(background.style) }]);
  makeObject('ai_voice_system_title', '设置页标题', 'voiceSettings', titleOwner, [{ kind: 'image', imageMode: 'image', name: '图像', assetId: systemTitle.assetId, style: structuredClone(systemTitle.style) }]);
  makeObject('ai_voice_title', '角色音量标题', 'voiceSettings', bounds(aihongVoiceSettingsGeometry.heading), [
    { kind: 'text', name: '文字', text: '角色音量', style: { ...title.style, fontSize: 38 } },
  ]);

  const buttonBackground = project.assets.find(asset => asset.id === 'ai_ui_01f374d37905bead' && asset.kind === 'image');
  const addButton = (id: string, text: string, page: UiComponent['page'], rect: Rect, action: 'voiceSettings' | 'return') => {
    const members: Partial<UiComponent>[] = [
      { kind: 'text', name: '文字', text, style: { fontAssetId: title.style?.fontAssetId, fontSize: 22, textColor: '#ffffff', align: 'center', textBox: 'caption' } },
      { kind: 'button', name: '点击交互', action, skin: { hideText: true }, style: { background: '#00000000', hoverBackground: '#00000000', pressedBackground: '#00000000', selectedBackground: '#00000000', disabledBackground: '#00000000', borderWidth: 0 } },
    ];
    if (buttonBackground) members.unshift({ kind: 'image', imageMode: 'image', name: '图像', assetId: buttonBackground.id, style: { imageFit: 'stretch' }, childLayer: 'background' });
    makeObject(id, text, page, bounds(rect), members);
  };
  if (!part('ai_settings_characters')) addButton('ai_settings_characters', '角色音量设定', 'preferences', aihongVoiceSettingsGeometry.open, 'voiceSettings');
  addButton('ai_voice_close', '退出音量设定', 'voiceSettings', aihongVoiceSettingsGeometry.close, 'return');

  const geometry = aihongVoiceSettingsGeometry;
  const viewport: Rect = [312.541, 179, 1256, 766];
  const host: UiComponent = { id: 'ai_voice_list', name: '角色音量列表', kind: 'panel', page: 'voiceSettings', objectRoot: true, text: '', ...bounds(viewport) };
  const configuredRows = geometry.rows.filter(([characterId]) => !characterId || project.characters.some(character => character.id === characterId));
  const rows = configuredRows.map(([characterId, left, top]) => ({ characterId: characterId ?? undefined, left, top }));
  newParts.push(host, ...buildTemplateVoiceRows(project, host, viewport, rows, { ink: ink.assetId, label: title.style, slider: slider.slider, gridRows: 5, gapY: 26 }));
  const duplicate = newParts.find(component => project.ui.components.some(existing => existing.id === component.id));
  if (duplicate) throw new Error(`角色音量模板对象标识已占用：${duplicate.id}`);
  project.ui.components.push(...newParts);
  (project.ui.pages ??= {}).voiceSettings = { layout: 'custom' };
  project.ui.disabledPages = project.ui.disabledPages?.filter(page => page !== 'voiceSettings');
  requireProjectFormat(project, managedUiListFormat);
  return newParts.map(component => component.id);
}
