import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultDockLayout } from '../src/core/editor-layout';
import { uiDockGrid, type UiDockSlot } from '../src/renderer/ui-dock-layout';

function layoutAt(slot: UiDockSlot) {
  const layout = { ...defaultDockLayout('ui'), inspectorCollapsed: true };
  [layout.panels.right, layout.panels[slot]] = [layout.panels[slot], layout.panels.right];
  return layout;
}

test('收起属性跟随面板换位，保留原比例且只隐藏对应分隔器', () => {
  for (const slot of ['left', 'right', 'top', 'bottom'] as const) {
    const layout = layoutAt(slot), before = structuredClone(layout), grid = uiDockGrid(layout, { autoBottom: false });
    assert.equal(grid.collapsedSlot, slot);
    assert.deepEqual(layout, before);
    assert.equal(grid.dividerVisible(slot === 'bottom' ? 'top' : slot), false);
    if (slot === 'left') assert.equal(grid.style.gridTemplateColumns, '34px 0px 58fr 6px 24fr');
    if (slot === 'right') assert.equal(grid.style.gridTemplateColumns, '18fr 6px 58fr 0px 34px');
    if (slot === 'top') assert.equal(grid.style.gridTemplateRows, '34px 0px minmax(0,1fr)');
    if (slot === 'bottom') assert.equal(grid.style.gridTemplateRows, 'minmax(0,1fr) 0px 34px');
    const expanded = uiDockGrid({ ...layout, inspectorCollapsed: false }, { autoBottom: false });
    assert.equal(expanded.style.gridTemplateColumns, '18fr 6px 58fr 6px 24fr');
    assert.equal(expanded.style.gridTemplateRows, 'minmax(150px, 74fr) 6px minmax(120px, 26fr)');
    assert.equal(expanded.dividerVisible('top'), true);
  }
});

test('隐藏页面设置和收起属性同时生效，垂直换位仍保留34px展开入口', () => {
  for (const slot of ['top', 'bottom'] as const) {
    const grid = uiDockGrid(layoutAt(slot), { hiddenSlot: slot === 'top' ? 'bottom' : 'top', autoBottom: true, compactBottom: 76 });
    assert.equal(grid.style.gridTemplateRows, slot === 'top' ? '34px 0px minmax(0,1fr)' : 'minmax(0,1fr) 0px 34px');
    assert.equal(grid.dividerVisible('top'), false);
  }
  const grid = uiDockGrid(layoutAt('right'), { hiddenSlot: 'left', autoBottom: false });
  assert.equal(grid.style.gridTemplateColumns, '0px 0px 58fr 0px 34px');
  assert.equal(grid.dividerVisible('left'), false);
  assert.equal(grid.dividerVisible('right'), false);
});

test('未收起时继续采用现有页面设置的隐藏、自适应与紧凑布局', () => {
  const layout = defaultDockLayout('ui');
  assert.equal(uiDockGrid(layout, { autoBottom: true }).style.gridTemplateRows, 'minmax(150px, 1fr) 6px max-content');
  assert.equal(uiDockGrid(layout, { autoBottom: false, compactBottom: 32 }).style.gridTemplateRows, 'minmax(150px, 1fr) 6px 32px');
  assert.equal(uiDockGrid(layout, { autoBottom: false, hiddenSlot: 'bottom' }).style.gridTemplateRows, 'minmax(0,1fr) 0px 0px');
  assert.equal(uiDockGrid(layout, { autoBottom: false, hiddenSlot: 'top' }).style.gridTemplateRows, '0px 0px minmax(0,1fr)');
});
