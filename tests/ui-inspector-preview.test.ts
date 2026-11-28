import assert from 'node:assert/strict';
import test from 'node:test';
import type { UiComponent } from '../src/core/model';
import { resolveUiHierarchy } from '../src/core/ui-hierarchy';
import { hasInspectorSample, inspectorPreviewFrame, inspectorPreviewSubtree, uiDesignPreviewState } from '../src/core/ui-inspector-preview';

const item = (id: string, extra: Partial<UiComponent> = {}): UiComponent => ({ id, kind: 'panel', page: 'main', text: '', x: 0, y: 0, width: 1, height: 1, ...extra });
const viewport = { width: 1000, height: 500 };

test('only visible members of the selected subtree are painted in canvas order', () => {
  const objects = [item('other'), item('root', { x: .1, width: .4, height: .2 }), item('back', { parentId: 'root', childLayer: 'background' }), item('front', { parentId: 'root', x: .9, width: .4 }), item('nested', { parentId: 'front' }), item('hidden', { parentId: 'root', editor: { hidden: true } })];
  const rows = resolveUiHierarchy(objects, { viewport, design: true });
  const subtree = inspectorPreviewSubtree(rows, 'root');
  const whole = inspectorPreviewFrame(subtree, 'root', true), single = inspectorPreviewFrame(subtree, 'root', false);
  assert.deepEqual(whole.rows.map(row => row.component.id), ['back', 'root', 'front', 'nested']);
  assert.deepEqual(whole.bounds, { x: 100, y: 0, width: 520, height: 100 });
  assert.deepEqual(single.rows.map(row => row.component.id), ['root']);
  assert.deepEqual(single.bounds, { x: 100, y: 0, width: 400, height: 100 });
  assert.deepEqual(inspectorPreviewSubtree(rows, 'front').map(row => row.component.id), ['front', 'nested']);
});

test('a clipped or hidden ancestor limits the thumbnail even when only a child is selected', () => {
  const host = item('host', { x: .25, width: .5, height: .2, layout: { version: 1, clip: true } });
  const child = item('child', { parentId: 'host', x: .8, width: .8 });
  const objects = [host, child, item('outside', { parentId: 'child', x: .8 })];
  const subtree = inspectorPreviewSubtree(resolveUiHierarchy(objects, { viewport }), 'child');
  const sample = inspectorPreviewFrame(subtree, 'child', true);
  assert.deepEqual(sample.bounds, { x: 650, y: 0, width: 100, height: 100 });
  assert.deepEqual(sample.rows.map(row => row.component.id), ['child']);
  const hidden = resolveUiHierarchy(objects, { viewport, visible: component => component.id !== 'host' });
  assert.equal(inspectorPreviewFrame(inspectorPreviewSubtree(hidden, 'child'), 'child', true).rows.length, 0);
});

test('media and collections are canvas-only, even as descendants; volume sliders use the passive renderer', () => {
  const objects = [item('root'), ...(['video', 'spine', 'flowchart', 'saveSlots', 'preference'] as const).map(kind => item(kind, { kind, parentId: 'root' }))];
  const subtree = inspectorPreviewSubtree(resolveUiHierarchy(objects, { viewport }), 'root');
  assert.deepEqual(objects.map(hasInspectorSample), [true, false, false, false, false, true]);
  assert.equal(inspectorPreviewFrame(subtree, 'root', true).omitted, 4);
  assert.equal(inspectorPreviewFrame(subtree, 'root', false).omitted, 0);
});

test('preview state respects availability and both true and false parameter overrides', () => {
  const button = item('button', { kind: 'button' });
  assert.equal(uiDesignPreviewState('hover', button, {}, true), 'hover');
  assert.equal(uiDesignPreviewState('hover', button, { enabled: false }, true), 'disabled');
  assert.equal(uiDesignPreviewState('disabled', button, { enabled: true }, true), 'idle');
  assert.equal(uiDesignPreviewState('selected', button, { selected: false }, true), 'idle');
  assert.equal(uiDesignPreviewState('pressed', button, { selected: true }, true), 'selected');
  assert.equal(uiDesignPreviewState('disabled', button, { selected: true }, true), 'disabled');
  assert.equal(uiDesignPreviewState('hover', button, { enabled: true, selected: true }, false), 'disabled');
});
