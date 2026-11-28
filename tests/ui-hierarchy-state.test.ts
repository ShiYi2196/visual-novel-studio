import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { resolveUiDesignControllerPage, uiDesignPageSnapshot } from '../src/core/ui-design-page-preview';
import { uiHierarchyStateIndex } from '../src/renderer/ui-hierarchy-state';

function object(id: string, properties: Partial<UiComponent> = {}): UiComponent {
  return { id, name: id, page: 'main', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1, ...properties };
}

test('层级开关只显示自身设置；上级停用、隐藏和画布眼睛不会回写子对象', () => {
  const project = createProject(), root = object('root', { name: '上级', active: false, visible: false, editor: { hidden: true } });
  const child = object('child', { name: '子对象', parentId: root.id });
  project.ui.components = [root, child];
  const before = structuredClone(project), states = uiHierarchyStateIndex(project, 'ui:main', project.ui.components);
  assert.equal(states.field(root, 'active').own, false);
  assert.equal(states.field(root, 'visible').own, false);
  assert.equal(states.field(child, 'active').own, true);
  assert.equal(states.field(child, 'visible').own, true);
  assert.match(states.field(child, 'active').title, /上级对象已停用/);
  assert.deepEqual(states.effective.get(child.id), { active: false, visible: false, paintable: false });
  assert.deepEqual(project, before);
  delete root.active; delete root.visible;
  assert.equal(uiHierarchyStateIndex(project, 'ui:main', project.ui.components).effective.get(child.id)?.paintable, true);
});

test('层级的参数勾选使用绑定初值；可见性接线在控制器已停用时仍受保护', () => {
  const project = createProject(), target = object('sign', { name: '显示牌' });
  const logic = object('logic', { name: '控制器对象', controller: { version: 1, routes: [{ kind: 'display', targetId: target.id, property: 'visible', parameterId: 'flag' }] } });
  const linked = object('linked', { name: '关联状态', propertyControls: { active: { mode: 'sync', parameterId: 'flag' } } });
  project.variables = [{ id: 'flag', name: '营业中', type: 'boolean', persistent: false, initial: false }];
  project.ui.components = [target, logic, linked];
  const read = () => {
    const projection = resolveUiDesignControllerPage(project, project.ui.components, 'ui:main');
    return uiHierarchyStateIndex(project, 'ui:main', project.ui.components, projection.components.map(component => uiDesignPageSnapshot(project, component).component), projection);
  };
  let index = read();
  assert.equal(index.offersDisplay(logic), false); assert.equal(index.offersDisplay(target), true);
  assert.equal(index.field(linked, 'active').own, false); assert.match(index.field(linked, 'active').source!, /营业中/);
  assert.equal(index.field(target, 'visible').own, false); assert.match(index.field(target, 'visible').source!, /控制器.*营业中/);
  assert.equal(index.field(target, 'active').source, undefined);
  logic.controller!.enabled = false; index = read();
  assert.equal(index.field(target, 'visible').own, true); assert.match(index.field(target, 'visible').source!, /已暂停/);
  assert.equal(target.visible, undefined); assert.equal(linked.active, undefined);
});
