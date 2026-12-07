import type { Project, UiComponent } from '../../src/core/model';
import type { HungryLambAssetLoader } from './hungry-lamb-source';
import { hungryLambCoverFile, hungryLambCoverPlacement } from './hungry-lamb-cover';
import { configureSampleBackgroundMusic } from './sample-audio-source';

const buttons = [
  { action: 'start', name: '从头开始', sprite: 'start', suffix: '_1', rect: [193, 576, 263, 94] },
  { action: 'load', name: '继续旅途', sprite: 'continue', suffix: '', rect: [193, 670, 263, 94] },
  { action: 'flowchart', name: '思绪整理', sprite: 'load', suffix: '_1', rect: [193, 764, 263, 94] },
  { action: 'gallery', name: '驻足回想', sprite: 'extra', suffix: '_1', rect: [193, 858, 263, 94] },
  { action: 'preferences', name: '设置', sprite: 'sys', suffix: '', rect: [1706, 994, 86, 86] },
  { action: 'quit', name: '退出', sprite: 'exit', suffix: '', rect: [1811, 994, 86, 86] },
] as const;

function bounds(left: number, top: number, width: number, height: number) {
  return { x: left / 1920, y: top / 1080, width: width / 1920, height: height / 1080 };
}

export async function applyHungryLambTitle(project: Project, load: HungryLambAssetLoader): Promise<void> {
  const sprite = (name: string) => load('sprites', `Title/${name}.png`, 'ui');
  const town = await sprite('封面');
  const actors = await load('cover', hungryLambCoverFile, 'spine');
  if (actors.kind !== 'spine' || !actors.spine?.animations.some(animation => animation.name === 'idle' && animation.duration > 0)) throw new Error('原版标题人物缺少可播放的 idle 骨骼动画。');
  const logo = await sprite('title_logo');
  const click = await load('project', 'Assets/AudioClip/Click_New.ogg', 'sound');
  const hover = await load('project', 'Assets/AudioClip/Highlight_New.ogg', 'sound');
  const music = await load('project', 'Assets/AudioClip/明末千里行.ogg', 'bgm');
  const font = await load('project', 'Assets/Font/ChillKai_Big5.ttf', 'font');
  const controls: UiComponent[] = [{
    id: 'hl_title_town', page: 'main', name: '城镇 · 标题底图', text: '', ...bounds(-120, 0, 2160, 1080),
    kind: 'image', assetId: town.id, style: { imageFit: 'stretch' },
  }, {
    id: 'hl_title_actors', page: 'main', name: '良与穗 · 原作待机', ...bounds(0, 0, 1920, 1080),
    kind: 'spine', text: '', assetId: actors.id,
    spine: { ...hungryLambCoverPlacement, animation: 'idle', autoplay: true, loop: true, speed: 1 },
  }, {
    id: 'hl_title_logo', page: 'main', name: '标题书法', ...bounds(0, 0, 443, 544),
    kind: 'image', text: '', assetId: logo.id, style: { imageFit: 'stretch' },
  }];
  for (const { action, name, sprite: group, suffix, rect } of buttons) {
    const normal = await sprite(`title_button_${group}_normal${suffix}`);
    const highlighted = await sprite(`title_button_${group}_click${suffix}`);
    controls.push({
      id: `hl_title_${action}`, kind: 'button', page: 'main', name, text: name, action,
      ...bounds(rect[0], rect[1], rect[2], rect[3]),
      skin: { idle: normal.id, hover: highlighted.id, pressed: highlighted.id, selected: highlighted.id, fit: 'stretch', hideText: true },
      clickSoundId: click.id, hoverSoundId: hover.id,
    });
  }
  controls.push({
    id: 'hl_title_version', kind: 'text', page: 'main', name: '作品版本', text: `Version: ${project.version}`,
    ...bounds(1695.79, 0, 206.69, 50), style: { fontAssetId: font.id, fontSize: 36, textColor: '#ffffff', align: 'left' },
  });
  (project.ui.pages ??= {}).main = { layout: 'custom', background: '#000000', backgroundOpacity: 1 };
  project.ui.components = [...project.ui.components.filter(component => component.page !== 'main'), ...controls];
  configureSampleBackgroundMusic(project, 'ui:main', music.id);
}
