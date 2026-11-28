import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type Project } from '../src/core/model';
import { adoptLegacyUiPageMedia } from '../src/core/ui-page-media-authoring';
import { dialogueIndicatorSetting, pageAudioSetting } from '../src/core/ui-page-media';
import { insertUiObject } from '../src/core/ui-objects';

function fixture() {
  const project = createProject('页面媒体兼容转入');
  project.ui.components = [];
  project.ui.pages = { say: { layout: 'custom' } };
  Object.assign(project.ui, { menuMusicId: 'base_song', menuMusicFade: .7, continueIndicatorId: 'base_icon', continueIndicatorWidth: 19 });
  project.assets = [
    { id: 'base_song', name: '基础曲', kind: 'audio', path: 'assets/base.wav' },
    { id: 'other_song', name: '派生曲', kind: 'audio', path: 'assets/other.wav' },
    { id: 'base_icon', name: '基础提示', kind: 'image', path: 'assets/base.png' },
    { id: 'other_icon', name: '派生提示', kind: 'image', path: 'assets/other.png' },
  ];
  const mainWords = insertUiObject(project, 'ui:say', 'text', { name: '主要台词' });
  const otherWords = insertUiObject(project, 'ui:say', 'text', { name: '另一处台词' });
  const mainText = project.ui.components.find(item => item.objectId === mainWords.id);
  const otherText = project.ui.components.find(item => item.objectId === otherWords.id);
  assert.ok(mainText && otherText);
  const controller = insertUiObject(project, 'ui:say', undefined, { name: '对白逻辑' });
  controller.controller = { version: 1, routes: [{ kind: 'text', binding: 'dialogue', targetId: mainText.id }] };
  project.schemaVersion = 14;
  return { project, mainWords, mainText, otherText, controller };
}

const scheme = (project: Project, id: string): Project => ({ ...project, ui: { ...project.ui, activeInstanceId: id } });

test('基础方案不能用自己的曲目或图标遮盖派生方案的旧值，失败原子保留完整工程', () => {
  const { project } = fixture();
  project.ui.instances = [{ id: 'night', name: '夜间界面', components: [], parameters: { menuMusicId: 'other_song', continueIndicatorId: 'other_icon' } }];
  const before = structuredClone(project);
  assert.throws(() => adoptLegacyUiPageMedia(project, 'audio'), /夜间界面.*标题音乐/);
  assert.deepEqual(project, before);
  assert.throws(() => adoptLegacyUiPageMedia(project, 'indicator'), /夜间界面.*对白继续提示/);
  assert.deepEqual(project, before);
  assert.equal(pageAudioSetting(scheme(project, 'night'), 'ui:main')?.setting.assetId, 'other_song');
  assert.equal(dialogueIndicatorSetting(scheme(project, 'night')).assetId, 'other_icon');
});

test('不同方案的有效值与台词目标均相同时，可以转入并继续原样继承', () => {
  const { project, mainText } = fixture();
  project.ui.instances = [
    { id: 'night', name: '夜间界面', components: [], parameters: { menuMusicId: 'base_song', continueIndicatorId: 'base_icon' } },
    { id: 'winter', name: '冬季界面', baseUiId: 'night', components: [] },
  ];
  const before = structuredClone(project.ui.instances);
  const audio = adoptLegacyUiPageMedia(project, 'audio');
  const cue = adoptLegacyUiPageMedia(project, 'indicator');
  assert.equal(project.schemaVersion, 20);
  assert.deepEqual(project.ui.instances, before);
  const winter = scheme(project, 'winter');
  const playback = pageAudioSetting(winter, 'ui:main');
  assert.ok(playback);
  assert.equal(playback.componentId, audio);
  assert.equal(playback.setting.assetId, 'base_song');
  assert.equal(playback.setting.fadeIn, .7);
  assert.equal(project.ui.components.find(item => item.id === cue)?.dialogueIndicator?.targetId, mainText.id);
  assert.deepEqual(dialogueIndicatorSetting(winter, mainText.id), { version: 1, targetId: mainText.id, assetId: 'base_icon', width: 19 });
});

test('派生方案用相同旧图片但另接台词时，拒绝继承上游目标', () => {
  const { project, controller, otherText } = fixture();
  project.ui.instances = [{ id: 'night', name: '另接台词', components: [{ ...controller, controller: { version: 1, routes: [{ kind: 'text', binding: 'dialogue', targetId: otherText.id }] } }] }];
  const before = structuredClone(project);
  assert.equal(dialogueIndicatorSetting(scheme(project, 'night'), otherText.id).assetId, 'base_icon');
  assert.throws(() => adoptLegacyUiPageMedia(project, 'indicator'), /另接台词.*对白继续提示/);
  assert.deepEqual(project, before);
});

test('派生方案不显示旧提示并隐藏台词对象时，仍拒绝引入无效的组件引用', () => {
  const { project, mainWords } = fixture();
  project.ui.instances = [{ id: 'night', name: '隐藏旧台词', components: [], hiddenComponentIds: [mainWords.id], parameters: { continueIndicatorId: '' } }];
  const before = structuredClone(project);
  assert.throws(() => adoptLegacyUiPageMedia(project, 'indicator'), /隐藏旧台词.*对白继续提示/);
  assert.deepEqual(project, before);
});

test('派生方案转入只检查它的后代，深层方案原有的静音不被改写', () => {
  const { project } = fixture();
  project.ui.instances = [
    { id: 'night', name: '夜间界面', components: [] },
    { id: 'winter', name: '冬季界面', baseUiId: 'night', components: [] },
    { id: 'snow', name: '无配乐的雪夜', baseUiId: 'winter', components: [], parameters: { menuMusicId: '' } },
    { id: 'summer', name: '夏季界面', components: [], parameters: { menuMusicId: 'other_song' } },
  ];
  project.ui.activeInstanceId = 'night';
  const before = structuredClone(project);
  assert.throws(() => adoptLegacyUiPageMedia(project, 'audio'), /无配乐的雪夜.*标题音乐/);
  assert.deepEqual(project, before);
  project.ui.instances[2].parameters = undefined;
  const audio = adoptLegacyUiPageMedia(project, 'audio');
  assert.equal(pageAudioSetting(scheme(project, 'snow'), 'ui:main')?.componentId, audio);
  const summer = pageAudioSetting(scheme(project, 'summer'), 'ui:main');
  assert.equal(summer?.componentId, undefined);
  assert.equal(summer?.setting.assetId, 'other_song');
  assert.equal(pageAudioSetting({ ...project, ui: { ...project.ui, activeInstanceId: undefined } }, 'ui:main')?.componentId, undefined);
});
