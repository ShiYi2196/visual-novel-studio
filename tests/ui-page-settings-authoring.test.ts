import assert from 'node:assert/strict';
import test from 'node:test';
import { createCustomUiPage, createConfirmationPage } from '../src/core/game-flow';
import { createAuthoringProject, createProject, uiComponentLimit, type UiComponent } from '../src/core/model';
import { addUiObjectPageMedia, insertUiObject } from '../src/core/ui-objects';
import { pageAudioSetting, pageSoundSetting } from '../src/core/ui-page-media';
import { addUiPageFeature, clearUiLegacyPageSetting, moveLegacyUiPageSound, uiLegacyPageSettings, uiPageFeatureAddProblem, uiPageFeatureComponents } from '../src/core/ui-page-settings-authoring';

test('空白工程与新建页面不显示旧版兼容项，自定义对话页不由缺省快捷菜单标记', () => {
  const project = createAuthoringProject();
  for (const page of Object.keys(project.ui.pages ?? {})) assert.deepEqual(uiLegacyPageSettings(project, `ui:${page}`)?.items, [], page);
  const custom = createCustomUiPage(project, '打开日志'), confirmation = createConfirmationPage(project, '确认离开').page;
  for (const page of [custom, confirmation]) assert.deepEqual(uiLegacyPageSettings(project, page.id)?.items, []);
  delete project.ui.pages!.say!.showQuickMenu;
  assert.deepEqual(uiLegacyPageSettings(project, 'ui:say')?.items, []);
  project.ui.pages!.say!.showQuickMenu = true;
  assert.deepEqual(uiLegacyPageSettings(project, 'ui:say')?.items, ['quickMenu']);
});

test('省略布局的旧对白仍可分别停用原生内容和快捷菜单', () => {
  const project = createProject();
  assert.deepEqual(uiLegacyPageSettings(project, 'ui:say')?.items, ['native', 'quickMenu']);
  clearUiLegacyPageSetting(project, 'ui:say', 'native');
  assert.deepEqual(project.ui.pages?.say, { layout: 'custom', showQuickMenu: true });
  assert.deepEqual(uiLegacyPageSettings(project, 'ui:say')?.items, ['quickMenu']);
  clearUiLegacyPageSetting(project, 'ui:say', 'quickMenu');
  assert.deepEqual(uiLegacyPageSettings(project, 'ui:say')?.items, []);
  assert.equal(project.schemaVersion, 1);
});

test('清除只动当前方案的相应字段，继承配置原分支保留', () => {
  const project = createProject();
  project.ui.pages = { say: { layout: 'native', background: '#151515', appearance: { fontSize: 34, clickSoundId: '' } } };
  project.ui.instances = [{ id: 'derived', name: '派生', components: [], pages: { say: { appearance: { textColor: '#206070' }, dialogMotion: { preset: 'fade', duration: .2 } } } }];
  project.ui.activeInstanceId = 'derived';
  const base = structuredClone(project.ui.pages);
  assert.ok(uiLegacyPageSettings(project, 'ui:say')?.items.includes('background'));
  assert.ok(!uiLegacyPageSettings(project, 'ui:say')?.local.has('background'));
  clearUiLegacyPageSetting(project, 'ui:say', 'background');
  clearUiLegacyPageSetting(project, 'ui:say', 'appearance');
  assert.deepEqual(uiLegacyPageSettings(project, 'ui:say')?.appearance, base.say?.appearance);
  const afterClear = structuredClone(project);
  clearUiLegacyPageSetting(project, 'ui:say', 'appearance');
  assert.deepEqual(project, afterClear);
  clearUiLegacyPageSetting(project, 'ui:say', 'motion');
  assert.equal(project.ui.instances[0].pages, undefined);
  assert.deepEqual(project.ui.pages, base);
});

test('旧页静音转为组件 null，其他外观与全局回退不被转入', () => {
  const project = createProject();
  project.ui.hoverSoundId = 'global_hover';
  project.ui.clickSoundId = 'global_click';
  project.ui.pages = { main: { layout: 'custom', appearance: { fontSize: 34, clickSoundId: '' } } };
  const sound = pageSoundSetting(project, 'ui:main'), memberId = moveLegacyUiPageSound(project, 'ui:main');
  const member = project.ui.components.find(component => component.id === memberId);
  assert.ok(member?.objectId);
  assert.deepEqual(member.pageSound, { version: 1, clickSoundId: null });
  assert.deepEqual(project.ui.pages?.main?.appearance, { fontSize: 34 });
  assert.deepEqual(pageSoundSetting(project, 'ui:main'), sound);
  project.ui.hoverSoundId = 'another_hover';
  assert.deepEqual(pageSoundSetting(project, 'ui:main'), { hoverSoundId: 'another_hover', clickSoundId: undefined });
});

test('转入会改变派生方案的有效音效时，拒绝且没有写入', () => {
  const project = createProject();
  project.ui.pages = { main: { appearance: { hoverSoundId: 'base_hover' } } };
  project.ui.instances = [{ id: 'derived', name: '派生', components: [], pages: { main: { appearance: { hoverSoundId: 'derived_hover' } } } }];
  const before = structuredClone(project);
  assert.throws(() => moveLegacyUiPageSound(project, 'ui:main'), /派生.*页面音效/);
  assert.deepEqual(project, before);
});

test('功能快捷添加返回实际组件，现有同对象组件保持各自定位身份', () => {
  const project = createProject();
  project.ui.menuMusicId = 'previous_music'; project.ui.menuMusicFade = .8;
  const media = addUiPageFeature(project, 'ui:main', 'pageAudio');
  const object = project.ui.components.find(component => component.id === media.objectId);
  assert.ok(object?.objectRoot);
  const sound = addUiObjectPageMedia(project, 'ui:main', object.id, 'sound');
  object.editor = { locked: true };
  assert.deepEqual(uiPageFeatureComponents(project.ui.components, 'pageAudio').map(component => component.id), [media.id]);
  assert.deepEqual(uiPageFeatureComponents(project.ui.components, 'pageSound').map(component => component.id), [sound.id]);
  assert.deepEqual(pageAudioSetting(project, 'ui:main')?.setting, { version: 1, assetId: 'previous_music', loop: true, volume: 1, fadeIn: .8, fadeOut: 0, onClose: 'keep' });
  assert.match(uiPageFeatureAddProblem(project, 'ui:main', 'pageAudio') ?? '', /已有页面音乐/);
  assert.match(uiPageFeatureAddProblem(project, 'ui:main', 'stageDisplay') ?? '', /只能添加到对话/);
});

test('功能快捷添加在容量不足或与派生方案冲突时保持对象和格式原样', () => {
  const project = createProject();
  const component: UiComponent = { id: 'at_limit', page: 'main', kind: 'panel', text: '', x: 0, y: 0, width: 0, height: 0 };
  project.ui.components = Array.from({ length: uiComponentLimit - 1 }, (_, index) => ({ ...component, id: `at_limit_${index}` }));
  assert.match(uiPageFeatureAddProblem(project, 'ui:main', 'pageSound') ?? '', /达到上限/);
  assert.throws(() => addUiPageFeature(project, 'ui:main', 'pageSound'), /达到上限/);
  assert.equal(project.ui.components.length, uiComponentLimit - 1);
  assert.equal(project.schemaVersion, 1);

  project.ui.components = [];
  project.ui.instances = [{ id: 'derived', name: '派生方案', components: [] }];
  project.ui.activeInstanceId = 'derived';
  const inherited = addUiPageFeature(project, 'ui:main', 'pageSound');
  project.ui.activeInstanceId = undefined;
  project.schemaVersion = 13;
  const before = structuredClone(project);
  assert.throws(() => addUiPageFeature(project, 'ui:main', 'pageSound'), /派生方案/);
  assert.deepEqual(project, before);
  project.ui.activeInstanceId = 'derived';
  assert.equal(pageSoundSetting(project, 'ui:main').clickSoundId, undefined);
  assert.ok(project.ui.instances[0].components.some(item => item.id === inherited.id));
});
