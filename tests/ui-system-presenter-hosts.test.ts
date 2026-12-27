import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, customUiPageSchema, projectSchema, type UiComponent } from '../src/core/model';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { pageSupportsSystemRole } from '../src/core/ui-system-presenters';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { builtinUiPages } from '../src/core/ui-page-catalog';
import { uiGameOverEnabled } from '../src/core/ui-pages';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { systemPresenterFixture as createPresenterFixture } from './fixtures/system-presenter-hosts';

function systemPresenterFixture() {
  const project = createPresenterFixture();
  for (const page of project.ui.customPages) {
    page.components = page.components.flatMap((component): UiComponent[] => {
      if (component.objectRoot || component.objectId) return [component];
      const { id, x, y, width, height } = component;
      const root: UiComponent = { id: `${id}_object`, kind: 'panel', objectRoot: true, page: 'custom', text: '', x, y, width, height };
      return [root, { ...component, objectId: root.id, x: 0, y: 0, width: 1, height: 1 }];
    });
  }
  return project;
}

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
  const source = project.ui.customPages.find(page => page.id === 'present_history')!;
  const before = structuredClone(source);
  const widget = source.components.find(component => component.id === 'present_history_widget')!;
  const clipboard = captureUiSelection(project, source.id, [widget.id]);
  assert.deepEqual(clipboard.roots, [widget.objectId]);
  const ordinary = project.ui.customPages.find(page => page.id === 'present_main')!;
  const original = structuredClone(ordinary);
  const [copy] = pasteUiSelection(project, clipboard, ordinary.id);
  assert.ok(ordinary.components.some(component => component.id === copy && component.objectRoot));
  assert.deepEqual(ordinary.components.filter(component => component.objectId === copy).map(component => component.kind), ['historyList']);
  assert.deepEqual(ordinary.components.filter(component => component.id !== copy && component.objectId !== copy), original.components);
  assert.equal(pageSupportsSystemRole(project, ordinary.id, 'history'), false);
  const mixed = project.ui.customPages.find(page => page.id === 'ordinary_settings_history')!;
  const [inserted] = pasteUiSelection(project, clipboard, mixed.id);
  assert.ok(mixed.components.some(component => component.id === inserted && component.objectRoot));
  assert.deepEqual(mixed.components.filter(component => component.objectId === inserted).map(component => component.kind), ['historyList']);
  assert.deepEqual(source, before);
});

test('18 system purposes keep their page host and transfer the actual request to the selected page', () => {
  assert.equal(Object.keys(builtinUiPages).length, 18);
  const old = createProject();
  assert.equal(uiGameOverEnabled(old), false);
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
