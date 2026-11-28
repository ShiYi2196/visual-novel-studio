import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { uiOverlayReferenceScene } from '../src/core/ui-overlay-reference-scene';
import { uiTitleBackgroundSlot } from '../src/core/ui-page-media';
import { uiComponentTheme } from '../src/core/ui-page-settings';

function part(id: string, page: UiComponent['page'], fields: Partial<UiComponent> = {}): UiComponent {
  return { id, page, kind: 'panel', text: '', x: 0, y: 0, width: 1, height: 1, ...fields };
}

test('a hidden stage target keeps its connection without drawing the story at full screen', () => {
  const project = createProject(), frame = part('frame', 'say', { objectRoot: true, visible: false });
  const display = part('display', 'say', { objectId: frame.id, stageDisplay: { version: 1, fit: 'contain' } });
  const controller = part('controller', 'say', { objectRoot: true, controller: { version: 1, routes: [{ kind: 'stageDisplay', targetId: display.id }] } });
  project.ui.components = [frame, display, controller];
  const hidden = uiOverlayReferenceScene(project, 'say');
  assert.ok(hidden.stage); assert.equal(hidden.stageTarget, display.id);
  assert.equal(hidden.rows.some(row => row.component.id === display.id), false);
  frame.visible = true;
  const shown = uiOverlayReferenceScene(project, 'say');
  assert.equal(shown.stageTarget, display.id);
  assert.ok(shown.rows.some(row => row.component.id === display.id));
  controller.active = false;
  assert.equal(uiOverlayReferenceScene(project, 'say').stageTarget, undefined);
});

test('controller activity follows its initial parameter, while a hidden controller can still populate a separate title', () => {
  const project = createProject();
  project.variables = [{ id: 'on', name: '联动开启', type: 'boolean', initial: false, persistent: false }];
  const controller = part('logic', 'main', { objectRoot: true, visible: false, propertyControls: { active: { mode: 'follow', parameterId: 'on' } }, controller: { version: 1, routes: [{ kind: 'text', binding: 'title', targetId: 'caption' }] } });
  project.ui.components = [controller, part('caption', 'main', { kind: 'text', text: '自定文字' })];
  const off = uiOverlayReferenceScene(project, 'main');
  assert.equal(off.rowsById.get('caption')?.component.binding, undefined);
  assert.ok(off.nativeRows.some(row => row.component.binding === 'title'));
  project.variables[0].initial = true;
  const on = uiOverlayReferenceScene(project, 'main');
  assert.equal(on.rowsById.get('caption')?.component.binding, 'title');
  assert.equal(on.rows.some(row => row.component.id === controller.id), false);
  assert.equal(on.nativeRows.some(row => row.component.binding === 'title'), false);
});

test('only a usable load repeat replaces native load slots; every record paints its own parts without a stray template', () => {
  const project = createProject();
  const area = part('area', 'save', { saveMode: 'save' });
  const row = part('row', 'save', { parentId: area.id, height: .2, repeat: { source: 'saveSlots', pageSize: 3 } });
  const button = part('open_slot', 'save', { parentId: row.id, kind: 'button', recordAction: 'activate' });
  project.ui.components = [area, row, button, part('outside', 'save')];
  const saveOnly = uiOverlayReferenceScene(project, 'save');
  assert.ok(saveOnly.nativeRows.some(item => item.component.kind === 'saveSlots'));
  assert.equal(saveOnly.rows.some(item => item.component.id === row.id), false);
  area.saveMode = 'load';
  const load = uiOverlayReferenceScene(project, 'save');
  assert.equal(load.nativeRows.some(item => item.component.kind === 'saveSlots'), false);
  assert.ok(load.rows.some(item => item.component.id === row.id));
  assert.equal(load.rows.some(item => item.component.id === button.id), false);
  assert.deepEqual(load.repeats.get(row.id)?.components.map(item => item.id), [area.id, row.id, button.id]);
  assert.deepEqual(load.repeats.get(row.id)?.records.map(record => [record.key, record.enabled]), [['load:0:1', true], ['load:0:2', false], ['load:0:3', false]]);
  delete button.recordAction;
  assert.ok(uiOverlayReferenceScene(project, 'save').nativeRows.some(item => item.component.kind === 'saveSlots'));
});

test('native title backgrounds paint their complete subtree beneath the native shade, leaving authored foreground independent', () => {
  const project = createProject();
  const backdrop = part('backdrop', 'main', { objectRoot: true, layer: 90 });
  const image = part('title_art', 'main', { kind: 'image', objectId: backdrop.id, nativeSlot: uiTitleBackgroundSlot });
  const child = part('child', 'main', { parentId: backdrop.id }), front = part('front', 'main', { layer: -80 });
  project.ui.components = [front, backdrop, image, child];
  project.ui.menuBackgroundId = 'legacy_art';
  project.ui.pages = { main: { layout: 'native' } };
  const native = uiOverlayReferenceScene(project, 'main');
  assert.equal(native.background.shade, true); assert.equal(native.background.imageId, undefined);
  assert.deepEqual(new Set(native.backgroundRows.map(row => row.component.id)), new Set([backdrop.id, image.id, child.id]));
  assert.deepEqual(native.rows.map(row => row.component.id), [front.id]);
  project.ui.pages.main = { layout: 'custom', background: '#123456', backgroundId: 'custom_art', backgroundOpacity: .25 };
  const custom = uiOverlayReferenceScene(project, 'main');
  assert.deepEqual(custom.background, { color: '#123456', opacity: .25, imageId: 'custom_art', shade: false });
  assert.equal(custom.backgroundRows.length, 0); assert.equal(custom.nativeRows.length, 0);
  assert.equal(custom.rows.length, 4);
});

test('reading reference layers honors a transparent page and conditional visibility without changing project data', () => {
  const project = createProject();
  project.ui.pages = { save: { layout: 'custom', background: '#123456', backgroundOpacity: 0 } };
  project.variables = [{ id: 'visible', name: '显示', type: 'boolean', initial: false, persistent: false }];
  const parent = part('parent', 'save', { visibleWhen: { kind: 'compare', variableId: 'visible', operator: 'eq', value: true } });
  project.ui.components = [parent, part('child', 'save', { parentId: parent.id }), part('author', 'save')];
  const before = structuredClone(project);
  const scene = uiOverlayReferenceScene(project, 'save');
  assert.equal(scene.background.opacity, 0); assert.equal(scene.background.shade, false);
  assert.deepEqual(scene.rows.map(row => row.component.id), ['author']);
  assert.deepEqual(project, before);
});

test('nested reference widgets reuse the prepared theme only for their own page and never for mutable project data', () => {
  const project = createProject();
  project.ui.pages = { main: { appearance: { textColor: '#abcdef' } }, say: { appearance: { textColor: '#abcdef' } } };
  const { pageProject } = uiOverlayReferenceScene(project, 'main'), image = part('image', 'main', { kind: 'image' });
  assert.equal(uiComponentTheme(pageProject, image), pageProject.ui);
  assert.equal(uiComponentTheme({ ...pageProject }, image), pageProject.ui);
  assert.notEqual(uiComponentTheme(project, image), project.ui);
  assert.notEqual(uiComponentTheme(pageProject, { ...image, page: 'say' }), pageProject.ui);
  project.ui.pages.main!.appearance!.textColor = '#654321';
  assert.equal(uiComponentTheme(project, image).textColor, '#654321');
  assert.equal(uiComponentTheme(pageProject, image).textColor, '#abcdef');
});
