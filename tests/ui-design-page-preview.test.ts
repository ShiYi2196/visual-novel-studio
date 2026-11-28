import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { withUiControllerPageInput } from '../src/core/ui-controller-page-ports';
import { resolveUiDesignControllerPage, uiDesignPageSnapshot } from '../src/core/ui-design-page-preview';
import { isUiStageDisplayActive, withUiStageDisplayActive } from '../src/core/ui-stage-display';

const component = (kind: UiComponent['kind'], fields: Partial<UiComponent> = {}): UiComponent => ({ id: 'preview_target', page: 'messageBox', kind, text: '设计文字', x: .1, y: .2, width: .5, height: .2, ...fields });

test('design page inputs preserve explicit empty, false and zero without mutating authored data', () => {
  const project = createProject();
  const text = withUiControllerPageInput(component('text'), 'text', { pageId: 'ui:messageBox', parameterId: 'message', type: 'string', initial: '接口默认提示' });
  const visible = withUiControllerPageInput(text, 'visible', { pageId: 'ui:messageBox', parameterId: 'show', type: 'boolean', initial: true });
  const progress = withUiControllerPageInput(component('progress', { value: .8 }), 'value', { pageId: 'ui:messageBox', parameterId: 'progress', type: 'number', initial: .7 });
  const before = structuredClone([project, visible, progress]);
  const empty = uiDesignPageSnapshot(project, visible, { message: '', show: false });
  assert.equal(empty.component.text, '');
  assert.equal(empty.values.visible, false);
  assert.equal(uiDesignPageSnapshot(project, progress, { progress: 0 }).component.value, 0);
  assert.equal(uiDesignPageSnapshot(project, text).component.text, '接口默认提示');
  assert.deepEqual([project, visible, progress], before);
});

test('preview message samples reach page-linked text while unrelated fixed text stays authored', () => {
  const project = createProject();
  const target = withUiControllerPageInput(component('text'), 'text', { pageId: 'ui:messageBox', parameterId: 'message', type: 'string', initial: '' });
  const sample = '第一行提示。\n\n更多说明。';
  assert.equal(uiDesignPageSnapshot(project, target, { message: sample }).component.text, sample);
  assert.equal(uiDesignPageSnapshot(project, component('text'), { message: sample }).component.text, '设计文字');
});

test('page image samples reject wrong-kind resources and preserve the design fallback', () => {
  const project = createProject();
  project.assets.push({ id: 'preview_image', kind: 'image', name: '图片', path: 'assets/image.png' }, { id: 'preview_audio', kind: 'audio', name: '音频', path: 'assets/audio.ogg' });
  const target = withUiControllerPageInput(component('image', { assetId: 'preview_image' }), 'image', { pageId: 'ui:messageBox', parameterId: 'icon', type: 'asset', initial: 'preview_image' });
  assert.equal(uiDesignPageSnapshot(project, target, { icon: 'preview_audio' }).component.assetId, 'preview_image');
  assert.equal(uiDesignPageSnapshot(project, target, { icon: '' }).component.assetId, '');
});

test('explicit field controls keep priority over transform defaults in a design snapshot', () => {
  const project = createProject();
  project.variables.push({ id: 'window_x', name: '窗口位置', type: 'number', initial: .37, persistent: false });
  project.ui.pageInterfaces = { 'ui:messageBox': { version: 1, inputs: [{ id: 'window', name: '窗口变换', dataType: 'uiTransform', direction: 'input', required: false, defaultValue: { x: .12, scaleX: .8 } }], outputs: [] } };
  const target = component('panel', { objectRoot: true, transformInput: { pageId: 'ui:messageBox', parameterId: 'window' }, propertyControls: { x: { mode: 'follow', parameterId: 'window_x' } } });
  const before = structuredClone(target);
  const result = uiDesignPageSnapshot(project, target);
  assert.equal(result.component.x, .37);
  assert.equal(result.component.layout?.scaleX, .8);
  assert.equal(result.component.y, .2);
  assert.deepEqual(target, before);
});

test('design inputs preserve the connected stage marker and keep display separate from activity', () => {
  const project = createProject();
  const stage = withUiStageDisplayActive(component('panel', { stageDisplay: { version: 1, fit: 'contain' } }));
  const target = withUiControllerPageInput(stage, 'visible', { pageId: 'ui:messageBox', parameterId: 'show', type: 'boolean', initial: false });
  const result = uiDesignPageSnapshot(project, target);
  assert.equal(isUiStageDisplayActive(result.component), true);
  assert.equal(result.component.visible, false);
  assert.notEqual(result.component.active, false);
  assert.equal(target.visible, undefined);
});

test('an activity parameter does not replace the authored display or player-operation settings', () => {
  const project = createProject();
  project.variables.push({ id: 'available', name: '是否开启', type: 'boolean', initial: false, persistent: false });
  const target = component('button', { visible: true, disabled: false, propertyControls: { active: { mode: 'follow', parameterId: 'available' } } });
  const result = uiDesignPageSnapshot(project, target);
  assert.equal(result.component.active, false);
  assert.equal(result.component.visible, true);
  assert.equal(result.component.disabled, false);
  assert.equal(target.active, undefined);
});

test('controller activity initial values apply before projecting routes to external targets', () => {
  const project = createProject();
  project.variables.push({ id: 'logic_enabled', name: '逻辑启用', type: 'boolean', initial: false, persistent: false });
  const logic = component('panel', { id: 'logic', objectRoot: true, propertyControls: { active: { mode: 'follow', parameterId: 'logic_enabled' } }, controller: { version: 1, routes: [{ kind: 'text', binding: 'confirmation', targetId: 'message' }] } });
  const message = component('text', { id: 'message' });
  assert.equal(resolveUiDesignControllerPage(project, [logic, message], 'ui:messageBox').components.find(target => target.id === message.id)?.binding, undefined);
  project.variables[0].initial = true;
  assert.equal(resolveUiDesignControllerPage(project, [logic, message], 'ui:messageBox').components.find(target => target.id === message.id)?.binding, 'confirmation');
  logic.visible = false;
  assert.equal(resolveUiDesignControllerPage(project, [logic, message], 'ui:messageBox').components.find(target => target.id === message.id)?.binding, 'confirmation');
});
