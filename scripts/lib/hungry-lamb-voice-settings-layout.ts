import type { Project, UiComponent } from '../../src/core/model';
import { managedUiListFormat, requireProjectFormat } from '../../src/core/project-format';
import { buildTemplateVoiceRows, templateBounds, type TemplateRect } from './template-voice-list';

export const hungryLambVoiceSettingsGeometry = {
  source: 'Canvas-AdvUI/Config/CharacterVolume',
  heading: [312.541, 79, 548, 100], close: [1438.541, 988.3, 266, 46],
  names: ['穗', '舌头', '红儿', '闯王', '翠儿', '豚妖', '琼华', '其他'],
} as const;

export function addHungryLambVoiceSettings(project: Project) {
  if (project.ui.components.some(part => part.page === 'voiceSettings') || project.ui.pages?.voiceSettings?.layout === 'custom') return [];
  const part = (id: string) => project.ui.components.find(component => component.id === id && component.page === 'preferences');
  const background = project.ui.pages?.preferences?.backgroundId;
  const title = part('hl_settings_title'), titleOwner = part(title?.objectId ?? ''), label = part('hl_settings_label_voice');
  const ink = part('hl_settings_ink_voice'), slider = part('hl_settings_voice'), closeArt = part('hl_settings_characters_image');
  const closeLabel = part('hl_settings_characters_text')?.style;
  if (!background || !title?.assetId || !titleOwner || !label?.style || !ink?.assetId || !slider?.slider || !closeArt?.assetId) {
    throw new Error('饿殍素材包缺少角色音量页所需的既有背景、标题、滑条或按钮贴图。');
  }
  const page = 'voiceSettings';
  const objects: UiComponent[] = [];
  const full = templateBounds([0, 0, 1920, 1080]);
  const root = (id: string, name: string, geometry: Pick<UiComponent, 'x' | 'y' | 'width' | 'height'>) => {
    const { x, y, width, height } = geometry;
    const component: UiComponent = { id, kind: 'panel', objectRoot: true, page, name, text: '', x, y, width, height };
    objects.push(component); return component;
  };
  const image = (owner: UiComponent, assetId: string, skin?: UiComponent['skin']) => objects.push({ id: owner.id + '_image', kind: 'image', imageMode: 'image', objectId: owner.id, page, name: '图像', text: '', assetId, skin, style: { imageFit: 'stretch' }, ...full });
  image(root('hl_voice_background', '设置背景', full), background);
  image(root('hl_voice_system_title', '系统设定题字', titleOwner), title.assetId);
  const geometry = hungryLambVoiceSettingsGeometry;
  const heading = root('hl_voice_title', '角色音量标题', templateBounds(geometry.heading));
  objects.push({ id: heading.id + '_text', kind: 'text', objectId: heading.id, page, name: '文字', text: '角色音量', style: { ...label.style, fontSize: 38 }, ...full });
  const back = root('hl_voice_close', '退出音量设定', templateBounds(geometry.close));
  image(back, closeArt.assetId, closeArt.skin);
  objects.at(-1)!.childLayer = 'background';
  objects.push(
    { id: back.id + '_text', kind: 'text', objectId: back.id, page, name: '文字', text: '退出音量设定', style: { ...closeLabel, fontSize: 22, textColor: '#ffffff', align: 'center', textBox: 'caption' }, ...full },
    { id: back.id + '_button', kind: 'button', objectId: back.id, page, name: '点击交互', text: '', action: 'return', skin: { hideText: true }, style: { background: '#00000000', hoverBackground: '#00000000', pressedBackground: '#00000000', selectedBackground: '#00000000', disabledBackground: '#00000000', borderWidth: 0 }, ...full },
  );

  const viewport: TemplateRect = [312.541, 179, 1256, 732];
  const host = root('hl_voice_list', '角色音量列表', templateBounds(viewport));
  const characters = [...project.characters];
  const positions = geometry.names.map((_name, index) => ({ left: index % 2 ? 1020.541 : 312.541, top: 179 + Math.floor(index / 2) * 200 }));
  const selected = geometry.names.slice(0, -1).flatMap((name, index) => {
    const found = characters.findIndex(character => character.name === name || name === '穗' && character.name === '满穗');
    if (found < 0) return [];
    const [character] = characters.splice(found, 1);
    return [{ ...positions[index], characterId: character.id, label: name }];
  });
  const unoccupied = positions.slice(0, -1).filter(position => !selected.some(row => row.left === position.left && row.top === position.top));
  const rows = [...selected, ...characters.map((character, index) => ({ characterId: character.id, ...(unoccupied[index] ?? { left: (index - unoccupied.length) % 2 ? 1020.541 : 312.541, top: 979 + Math.floor((index - unoccupied.length) / 2) * 200 }) })), { ...positions.at(-1)!, label: '其他' }];
  rows.sort((left, right) => left.top - right.top || left.left - right.left);
  objects.push(...buildTemplateVoiceRows(project, host, viewport, rows, { ink: ink.assetId, label: label.style, slider: slider.slider, gridRows: 4, gapY: 68 }));
  const duplicate = objects.find(component => project.ui.components.some(existing => existing.id === component.id));
  if (duplicate) throw new Error(`角色音量模板对象标识已占用：${duplicate.id}`);
  project.ui.components.push(...objects);
  (project.ui.pages ??= {}).voiceSettings = { layout: 'custom', appearance: project.ui.pages?.preferences?.appearance };
  project.ui.disabledPages = project.ui.disabledPages?.filter(slot => slot !== page);
  requireProjectFormat(project, managedUiListFormat);
  return objects.map(component => component.id);
}
