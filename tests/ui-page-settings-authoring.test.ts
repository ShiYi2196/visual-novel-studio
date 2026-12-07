import assert from 'node:assert/strict';
import test from 'node:test';
import { createCustomUiPage, createConfirmationPage } from '../src/core/game-flow';
import { createAuthoringProject, createProject, uiComponentLimit, type UiComponent } from '../src/core/model';
import { addUiObjectComponent, addUiObjectPageMedia, insertUiObject } from '../src/core/ui-objects';
import { pageSoundSetting } from '../src/core/ui-page-media';
import { addUiPageFeature, clearUiLegacyPageSetting, uiLegacyPageSettings, uiPageFeatureAddProblem, uiPageFeatureComponents } from '../src/core/ui-page-settings-authoring';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';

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

test('页面显式静音与全局回退保留独立语义', () => {
  const project = createProject();
  project.ui.hoverSoundId = 'global_hover';
  project.ui.clickSoundId = 'global_click';
  project.ui.pages = { main: { layout: 'custom', appearance: { fontSize: 34, clickSoundId: '' } } };
  const before = structuredClone(project);
  assert.deepEqual(pageSoundSetting(project, 'ui:main'), { hoverSoundId: 'global_hover', clickSoundId: undefined });
  assert.deepEqual(project, before);
  project.ui.hoverSoundId = 'another_hover';
  assert.deepEqual(pageSoundSetting(project, 'ui:main'), { hoverSoundId: 'another_hover', clickSoundId: undefined });
});

test('派生方案音效查询不修改基础页面', () => {
  const project = createProject();
  project.ui.pages = { main: { appearance: { hoverSoundId: 'base_hover' } } };
  project.ui.instances = [{ id: 'derived', name: '派生', components: [], pages: { main: { appearance: { hoverSoundId: 'derived_hover' } } } }];
  const before = structuredClone(project);
  assert.equal(pageSoundSetting({ ...project, ui: { ...project.ui, activeInstanceId: 'derived' } }, 'ui:main').hoverSoundId, 'derived_hover');
  assert.deepEqual(project, before);
});

test('功能快捷添加返回实际组件，现有同对象组件保持各自定位身份', () => {
  const project = createProject();
  const media = addUiPageFeature(project, 'ui:main', 'dialogueIndicator');
  const object = project.ui.components.find(component => component.id === media.objectId);
  assert.ok(object?.objectRoot);
  const sound = addUiObjectComponent(project, 'ui:main', object.id, 'text');
  object.editor = { locked: true };
  assert.deepEqual(uiPageFeatureComponents(project.ui.components, 'dialogueIndicator').map(component => component.id), [media.id]);
  assert.notEqual(sound.id, media.id);
  assert.match(uiPageFeatureAddProblem(project, 'ui:main', 'dialogueIndicator') ?? '', /已有/);
  assert.equal(uiPageFeatureAddProblem(project, 'ui:main', 'stageDisplay'), undefined);
});

test('功能快捷添加在容量不足或与派生方案冲突时保持对象和格式原样', () => {
  const project = createProject();
  const component: UiComponent = { id: 'at_limit', page: 'main', kind: 'panel', text: '', x: 0, y: 0, width: 0, height: 0 };
  project.ui.components = Array.from({ length: uiComponentLimit - 1 }, (_, index) => ({ ...component, id: `at_limit_${index}` }));
  assert.match(uiPageFeatureAddProblem(project, 'ui:main', 'dialogueIndicator') ?? '', /达到上限/);
  assert.throws(() => addUiPageFeature(project, 'ui:main', 'dialogueIndicator'), /达到上限/);
  assert.equal(project.ui.components.length, uiComponentLimit - 1);
  assert.equal(project.schemaVersion, 1);

  project.ui.components = [];
  project.ui.instances = [{ id: 'derived', name: '派生方案', components: [] }];
  project.ui.activeInstanceId = 'derived';
  const inherited = addUiPageFeature(project, 'ui:main', 'dialogueIndicator');
  project.ui.activeInstanceId = undefined;
  project.schemaVersion = 13;
  const before = structuredClone(project);
  assert.throws(() => addUiPageFeature(project, 'ui:main', 'dialogueIndicator'), /派生方案/);
  assert.deepEqual(project, before);
  project.ui.activeInstanceId = 'derived';
  assert.equal(pageSoundSetting(project, 'ui:main').clickSoundId, undefined);
  assert.ok(project.ui.instances[0].components.some(item => item.id === inherited.id));
});

test('普通页面也可添加继续提示和演出显示，但添加操作不声明系统呈现用途', () => {
  const project = createProject('自定义对白功能');
  const normal = createCustomUiPage(project, '普通页');
  assert.equal(uiPageFeatureAddProblem(project, normal.id, 'dialogueIndicator'), undefined);
  assert.equal(uiPageFeatureAddProblem(project, normal.id, 'stageDisplay'), undefined);
  addUiPageFeature(project, normal.id, 'dialogueIndicator');
  addUiPageFeature(project, normal.id, 'stageDisplay');
  assert.ok(project.ui.customPages.find(page => page.id === normal.id)!.components.every(component => !component.scriptBehaviors?.some(mount => mount.builtin?.type === 'systemPresenter')));

  const page = createCustomUiPage(project, '自定义对白页');
  const host = insertUiObject(project, page.id, undefined, { name: '对白宿主', x: .05, y: .05, width: .9, height: .9 });
  addUiSystemPresenter(project, page.id, host.id, 'say', false);
  assert.equal(uiPageFeatureAddProblem(project, page.id, 'dialogueIndicator'), undefined);
  assert.equal(uiPageFeatureAddProblem(project, page.id, 'stageDisplay'), undefined);
  const indicator = addUiPageFeature(project, page.id, 'dialogueIndicator');
  const stage = addUiPageFeature(project, page.id, 'stageDisplay');
  assert.equal(indicator.page, 'custom');
  assert.equal(stage.stageDisplay?.version, 1);
  const pageComponents = project.ui.customPages.find(item => item.id === page.id)!.components;
  const updatedHost = pageComponents.find(component => component.id === host.id)!;
  assert.equal(stage.stageDisplay?.source, 'story');
  const display = updatedHost.scriptBehaviors!.find(instance => instance.definition)!;
  const unwired = resolveUiControllerPage(project, pageComponents, page.id);
  assert.deepEqual(unwired.problems.map(problem => [problem.behavior?.behaviorId, problem.behavior?.pinId]), [[display.id, 'body']]);
  const text = addUiObjectComponent(project, page.id, host.id, 'text');
  display.inputs.body = { source: 'component', componentId: text.id };
  const wired = resolveUiControllerPage(project, pageComponents, page.id);
  assert.deepEqual(wired.problems, []);
  assert.equal(wired.components.find(component => component.id === text.id)?.binding, 'dialogue');
  assert.equal(uiPageFeatureAddProblem(project, page.id, 'dialogueIndicator')?.includes('已有'), true);
});
