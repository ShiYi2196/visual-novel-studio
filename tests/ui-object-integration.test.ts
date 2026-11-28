import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type UiComponent } from '../src/core/model';
import { finalizeProjectEdits } from '../src/core/ai-project-edit';
import { applyUiDesignProperty, uiDesignPropertyApplies } from '../src/core/ui-design-properties';
import { uiPropertyApplies } from '../src/core/ui-properties';
import { uiCanvasPartScope } from '../src/core/ui-canvas-selection';
import { resolveUiHierarchy } from '../src/core/ui-hierarchy';
import { inspectorPreviewFrame, inspectorPreviewSubtree } from '../src/core/ui-inspector-preview';
import { removeUiObjects } from '../src/core/ui-hierarchy-edit';

const component = (id: string, patch: Partial<UiComponent> = {}): UiComponent => ({ id, page: 'main', kind: 'panel', text: '', x: 0, y: 0, width: 1, height: 1, ...patch });

test('AI project finalization accepts and upgrades object components without changing older projects', () => {
  const project = createProject('对象往返');
  const version = project.schemaVersion;
  assert.equal(finalizeProjectEdits(project).schemaVersion, version);
  project.ui.components = [component('root', { objectRoot: true }), component('text', { objectId: 'root', kind: 'text', text: '保留文字' })];
  const result = finalizeProjectEdits(project);
  assert.equal(result.schemaVersion, 13);
  assert.equal(project.schemaVersion, version);
  assert.deepEqual(projectSchema.parse(result).ui.components, result.ui.components);
  assert.equal(result.ui.components[1].parentId, undefined);
});

test('attached native components retain design-only styles while rejecting independent geometry', () => {
  const project = createProject('专用组件外观');
  const root = component('root', { page: 'save', objectRoot: true });
  const slots = component('slots', { page: 'save', kind: 'saveSlots', objectId: root.id });
  project.schemaVersion = 13;
  project.ui.components = [root, slots];
  assert.equal(uiDesignPropertyApplies(slots, 'fontSize', project), true);
  assert.equal(uiPropertyApplies(slots, 'fontSize', project), false);
  assert.equal(applyUiDesignProperty(project, slots, 'fontSize', 32), true);
  assert.equal(slots.style?.fontSize, 32);
  for (const property of ['x', 'y', 'width', 'height', 'layer', 'layoutRotation'] as const) {
    assert.equal(uiDesignPropertyApplies(slots, property, project), false);
    assert.throws(() => applyUiDesignProperty(project, slots, property, .5), /不适用/);
  }
  assert.equal(uiDesignPropertyApplies(root, 'background', project), false);
  assert.equal(uiDesignPropertyApplies(root, 'opacity', project), true);
});

test('canvas ownership keeps attachment selection on its object while double-click enters the component', () => {
  const components = [component('root', { objectRoot: true }), component('caption', { kind: 'text', objectId: 'root' }), component('child', { parentId: 'root', objectRoot: true }), component('child_caption', { kind: 'text', objectId: 'child' })];
  const scope = uiCanvasPartScope(components, 'caption');
  assert.equal(scope.parentId, 'root');
  assert.equal(scope.owners.get('caption'), 'root');
  assert.equal(scope.owners.get('child_caption'), 'child');
  assert.equal(scope.owners.has('child'), false);
  assert.equal(scope.enter(['caption', 'root']), 'caption');
  assert.equal(scope.enter(['child_caption', 'child', 'root']), 'child_caption');
});

test('hiding child objects in inspector preview retains components attached to the selected object', () => {
  const components = [component('root', { objectRoot: true }), component('button', { kind: 'button', objectId: 'root' }), component('caption', { kind: 'text', objectId: 'root' }), component('child', { parentId: 'root', objectRoot: true }), component('child_caption', { kind: 'text', objectId: 'child' })];
  const rows = resolveUiHierarchy(components, { viewport: { width: 1000, height: 500 } });
  const subtree = inspectorPreviewSubtree(rows, 'root');
  assert.deepEqual(inspectorPreviewFrame(subtree, 'root', false).rows.map(row => row.component.id), ['root', 'button', 'caption']);
  assert.equal(inspectorPreviewFrame(subtree, 'root', true).rows.length, 5);
});

test('deleting a base object protects an attachment moved outside it in a derived scheme', () => {
  const project = createProject('派生组件归属');
  const first = component('first', { objectRoot: true }), second = component('second', { objectRoot: true });
  const caption = component('caption', { kind: 'text', objectId: first.id });
  project.schemaVersion = 13;
  project.ui.components = [first, second, caption];
  project.ui.instances = [{ id: 'derived', name: '派生方案', components: [{ ...caption, objectId: second.id }] }];
  const before = structuredClone(project);
  assert.throws(() => removeUiObjects(project, [first.id]), /移到了.*外/);
  assert.deepEqual(project, before);
});
