import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, customUiPageSchema, projectSchema } from '../src/core/model';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { pageSupportsSystemRole } from '../src/core/ui-system-presenters';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { builtinUiPages, type BuiltinUiPage } from '../src/core/ui-page-catalog';
import { uiGameOverEnabled } from '../src/core/ui-pages';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { createScreens } from '../src/runtime/screens';
import { systemPresenterFixture } from './fixtures/system-presenter-hosts';

const body = (source: string, name: string) => source.split(`\nscreen ${name}(`)[1].split(/\n(?:screen |init |style |define |default )/)[0];

test('工程和恢复稿接受各用途的真实控件；默认用途声明仍校验挂载结构', () => {
  const project = systemPresenterFixture();
  assert.doesNotThrow(() => projectSchema.parse(project));
  assert.doesNotThrow(() => projectDraftSchema.parse(project));
  const mixed = project.ui.customPages.find(page => page.id === 'ordinary_settings_history')!;
  const owner = mixed.components[0];
  owner.scriptBehaviors![0].enabled = false;
  assert.ok(customUiPageSchema.safeParse(mixed).success);
  assert.equal(pageSupportsSystemRole(project, mixed.id, 'preferences'), false);
  assert.equal(pageSupportsSystemRole(project, mixed.id, 'history'), true);
  delete owner.objectRoot;
  assert.equal(customUiPageSchema.safeParse(mixed).success, false);
  delete owner.scriptBehaviors;
  assert.equal(customUiPageSchema.safeParse(mixed).success, true);
  assert.equal(pageSupportsSystemRole(project, mixed.id, 'preferences'), false);
});

test('跨页复制系统控件不改变目标的默认用途，也不修改来源', () => {
  const project = systemPresenterFixture();
  const clipboard = captureUiSelection(project, 'present_history', ['present_history_widget']);
  const ordinary = project.ui.customPages.find(page => page.id === 'present_main')!;
  const original = structuredClone(ordinary);
  const [copy] = pasteUiSelection(project, clipboard, ordinary.id);
  assert.ok(ordinary.components.some(component => component.id === copy && component.kind === 'historyList'));
  assert.deepEqual(ordinary.components.filter(component => component.id !== copy), original.components);
  assert.equal(pageSupportsSystemRole(project, ordinary.id, 'history'), false);
  const [inserted] = pasteUiSelection(project, clipboard, 'ordinary_settings_history');
  assert.ok(project.ui.customPages.find(page => page.id === 'ordinary_settings_history')!.components.some(component => component.id === inserted && component.kind === 'historyList'));
});

test('18 system purposes keep their Ren’Py host and transfer the actual request to the selected page', () => {
  const project = systemPresenterFixture(), screens = createScreens(project);
  assert.equal(Object.keys(builtinUiPages).length, 18);
  for (const role of Object.keys(builtinUiPages) as BuiltinUiPage[]) {
    const pageId = project.ui.systemPageDefaults![role]!;
    for (const host of builtinUiPages[role].hosts) {
      const source = body(screens, host);
      if (role === 'say') assert.match(source, /vn_system_presenter\(vn_system_page_target\("say"\), "say", dict\(who=who, what=what\)\)/);
      else if (role === 'messageBox') assert.ok(source.includes(`use vn_custom_page_body_${pageId}(_vn_session=_vn_confirm`));
      else assert.ok(source.includes(`use vn_system_presenter("${pageId}", "${role}"`), host);
    }
  }
  assert.match(body(screens,'input'), /input id "input"/);
  assert.match(body(screens,'vn_chapter_title'), /_vn_wait else Hide/);
  assert.equal(uiGameOverEnabled(project), true);
  const old = createProject();
  assert.equal(uiGameOverEnabled(old), false);
  assert.match(body(createScreens(old), 'main_menu'), /use vn_components_main/);
});

test('ordinary custom pages do not create the story or slot host; native save/load and choice preview use the assigned identity', () => {
  const project = systemPresenterFixture();
  for (const [role, kind] of [['choice','choiceList'], ['save','saveSlots'], ['keyboard','keyboard']] as const) {
    const page = project.ui.customPages.find(item => item.id === project.ui.systemPageDefaults![role])!;
    const ordinary = previewUiLogic(project, page.components, page.id);
    assert.equal(ordinary.layers[0].systemRole, undefined);
    assert.equal(ordinary.layers[0].components.find(row => row.component.kind === kind)?.visible, false);
    assert.equal(ordinary.storyPlayback, undefined);
    const system = previewUiLogic(project, [], `ui:${role}`);
    assert.equal(system.layers[0].pageId, page.id);
    assert.equal(system.layers[0].systemRole, role);
    assert.equal(system.layers[0].components.find(row => row.component.kind === kind)?.visible, true);
  }
});
