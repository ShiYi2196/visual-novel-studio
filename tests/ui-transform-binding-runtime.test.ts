import { usesUiValueStackRuntime } from '../src/core/ui-repeat-spec';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { uiPropertyControlDesignSnapshot, uiPropertyControlSnapshot } from '../src/core/ui-property-control-snapshot';
import { uiPropertyApplies, uiPropertyDefault } from '../src/core/ui-properties';

function fixture() {
  const project = createProject('确认框的局部变换');
  project.width = 1000; project.height = 500;
  const window: UiComponent = { id: 'window', kind: 'panel', page: 'custom', objectRoot: true, text: '', x: .1, y: .2, width: .4, height: .3,
    layout: { version: 1, anchorX: .5, anchorY: .5, pivotX: .5, pivotY: .5 }, style: { opacity: .6 }, transformInput: { pageId: 'dialog', parameterId: 'placement' } };
  const caption: UiComponent = { id: 'caption', kind: 'text', page: 'custom', text: '是否继续？', x: 0, y: 0, width: .5, height: .5, parentId: window.id };
  const button: UiComponent = { id: 'answer', kind: 'button', page: 'custom', text: '确定', x: .5, y: .5, width: .5, height: .5, parentId: window.id };
  const components = [window, caption, button];
  project.ui.components = []; project.ui.instances = [];
  project.ui.customPages = [{ id: 'dialog', name: '确认框', modal: true, opening: { presentation: 'overlay', wait: true, input: 'block' }, components }];
  project.ui.pageInterfaces = { dialog: { version: 1, inputs: [{ id: 'placement', name: '窗口变换', direction: 'input', dataType: 'uiTransform', required: false, defaultValue: { x: .3, rotation: -15, opacity: 0 } }], outputs: [
    { id: 'result', name: '结果变换', direction: 'output', dataType: 'uiTransform', required: false, defaultValue: { y: 0 } },
  ] } };
  return { project, components, window, button };
}

test('整卡绑定保留未填的设计值，单字段控制优先；当前状态快照不会修改设计', () => {
  const { project, window, button } = fixture();
  project.variables = [{ id: 'position', name: '位置', type: 'number', initial: .7, persistent: false }, { id: 'switch', name: '组件开关', type: 'boolean', initial: true, persistent: false }];
  window.propertyControls = { x: { mode: 'follow', parameterId: 'position' }, active: { mode: 'follow', parameterId: 'switch' } };
  const before = structuredClone(project), design = uiPropertyControlDesignSnapshot(project, window);
  assert.equal(design.component.x, .7); assert.equal(design.component.height, .3); assert.equal(design.component.style?.opacity, 0);
  assert.deepEqual(design.component.layout, { ...window.layout, rotation: -15 });
  const live = uiPropertyControlSnapshot(project, window, { position: 0, switch: false });
  assert.equal(live.component.x, 0); assert.equal(live.component.active, false); assert.equal(live.component.style?.opacity, 0);
  assert.equal(uiPropertyDefault(project, window, 'active'), true); assert.equal(uiPropertyDefault(project, window, 'visible'), true);
  assert.equal(uiPropertyDefault(project, button, 'enabled'), true); assert.equal(uiPropertyApplies(window, 'enabled'), false);
  const wrongPage = { ...window, transformInput: { pageId: 'other', parameterId: 'placement' } };
  assert.equal(uiPropertyControlDesignSnapshot(project, wrongPage).component.style?.opacity, .6);
  assert.deepEqual(project, before);
});

test('整卡来源独立启用实例绘制，布局和子按钮命中使用同一实例，预设叠加到有效底值', () => {
  const { project, components, window } = fixture();
  project.variables = [{ id: 'follow', name: '采用传入位置', type: 'boolean', initial: true, persistent: false }, { id: 'vertical', name: '独立纵向位置', type: 'number', initial: .125, persistent: false }];
  window.transformInput = { stack: { version: 1, type: 'uiTransform', base: {
    kind: 'select', condition: { kind: 'variable', variableId: 'follow' }, whenTrue: { kind: 'pageInput', pageId: 'dialog', parameterId: 'placement' }, whenFalse: { kind: 'design' },
  }, modifiers: [
    { id: 'shift', kind: 'transform', operation: 'offset', value: { x: .125 } },
    { id: 'opacity', kind: 'transform', operation: 'scale', value: { opacity: 2 } },
    { id: 'disabled', kind: 'transform', operation: 'override', value: { y: 99 }, enabled: false },
  ] } };
  window.style!.opacity = .4;
  window.propertyControls = { y: { mode: 'follow', parameterId: 'vertical' } };
  project.ui.animationPresets = undefined;
  assert.equal(usesUiValueStackRuntime(project), true);
  project.ui.animationPresets = [{ id: 'shift_window', name: '移动窗口', duration: 1, tracks: [
    { property: 'x', keys: [{ time: 0, value: .125, easing: 'linear' }, { time: 1, value: .25, easing: 'linear' }] },
    { property: 'scaleX', keys: [{ time: 0, value: .5, easing: 'linear' }, { time: 1, value: 1, easing: 'linear' }] },
  ] }];
});
