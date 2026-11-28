import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiButtonState } from '../src/core/model';
import { resolveUiHierarchy } from '../src/core/ui-hierarchy';
import { projectUiObjectComponents, uiObjectStateSources } from '../src/core/ui-object-projection';
import { insertUiObjectRecipe } from '../src/core/ui-object-recipes';
import { addUiObjectComponent } from '../src/core/ui-objects';
import { createScreens } from '../src/runtime/screens';

function fixture() {
  const project = createProject(), parts = project.ui.components;
  const owner = insertUiObjectRecipe(project, 'ui:main', 'imageButton', { name: '新游戏', action: 'start' });
  const child = parts.find(part => part.parentId === owner.id && part.objectRoot)!;
  const image = parts.find(part => part.objectId === child.id && part.kind === 'image')!;
  const click = parts.find(part => part.objectId === owner.id && part.kind === 'button')!;
  const resolve = (state: UiButtonState, hiddenClick = false) => resolveUiHierarchy(parts, { viewport: project, state: part => part.id === click.id ? state : 'idle', visible: part => !hiddenClick || part.id !== click.id });
  const row = (state: UiButtonState, hiddenClick = false) => resolve(state, hiddenClick).find(entry => entry.component.id === image.id)!;
  return { project, parts, owner, child, image, click, resolve, row };
}

test('独立摆放的装饰可借用点击状态，不搬动、不更改绘制层或作者数据', () => {
  const { parts, owner, child, image, click, resolve, row } = fixture();
  for (const placement of ['background', 'foreground'] as const) {
    child.childLayer = placement;
    const authored = structuredClone(parts), geometry = row('idle').geometry;
    for (const state of ['hover', 'pressed', 'selected', 'disabled'] as const) {
      assert.equal(row(state).state, state); assert.deepEqual(row(state).geometry, geometry);
      const order = resolve(state).map(entry => entry.component.id);
      assert.equal(order.indexOf(image.id) < order.indexOf(click.id), placement === 'background');
    }
    assert.equal(row('hover', true).state, 'idle');
    assert.deepEqual(parts, authored); assert.equal(child.parentId, owner.id); assert.equal(image.parentId, undefined);
  }
});

test('未开启跟随或拥有独立输入的子对象不借用父点击；无消费者时原生不分配状态', () => {
  const { project, parts, owner, child, click, row } = fixture();
  const source = () => uiObjectStateSources(projectUiObjectComponents(parts));
  assert.equal(source().get(child.id)?.id, click.id);
  const compiled = createScreens(project);
  const body = (id: string) => compiled.split(/\n(?=screen )/).find(block => block.startsWith(`screen vn_components_main_component_${id}(`))!;
  assert.match(body(owner.id), /default _vn_local_object_state = VnUiObjectState\(\)/);
  assert.match(body(click.id), /vn_skin_button:[\s\S]*vn_object_state _vn_object_state/);
  assert.match(body(child.id), /vn_state_frame:[\s\S]*vn_object_state _vn_object_state/);
  child.inheritState = false;
  assert.equal(row('hover').state, 'idle'); assert.equal(source().size, 0);
  assert.doesNotMatch(createScreens(project), /default _vn_local_object_state|_vn_active_object_state/);
  child.inheritState = true;
  const independent = addUiObjectComponent(project, 'ui:main', child.id, 'button', { name: '图标选项', action: 'preferences' });
  assert.equal(source().size, 0); assert.equal(row('pressed').state, 'idle');
  const result = resolveUiHierarchy(parts, { state: part => part.id === independent.id ? 'selected' : part.id === click.id ? 'pressed' : 'idle' });
  assert.equal(result.find(entry => entry.component.objectId === child.id && entry.component.kind === 'image')?.state, 'selected');
});
