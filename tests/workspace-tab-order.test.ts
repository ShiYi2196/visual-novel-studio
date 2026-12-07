import assert from 'node:assert/strict';
import test from 'node:test';
import { moveWorkspaceTab, visibleWorkspaceOrder, workspaceCloseNeighbor } from '../src/renderer/workspace-tab-order';
import { moveOrderedItem } from '../src/renderer/preferred-item-order';

test('标签偏好只排列存在的工作区，保留新增工作区且不重复', () => {
  const available = ['story', 'assets', 'settings'];
  assert.deepEqual(visibleWorkspaceOrder(available, ['assets', 'unknown', 'assets', null]), ['assets', 'story', 'settings']);
  assert.deepEqual(visibleWorkspaceOrder(available, { assets: true }), available);
});

test('移动标签不会改变原顺序，无效目标保持原引用', () => {
  const original = ['story', 'ui', 'assets', 'preview'];
  assert.deepEqual(moveWorkspaceTab(original, 'story', 'assets'), ['ui', 'assets', 'story', 'preview']);
  assert.deepEqual(moveWorkspaceTab(original, 'preview', 'ui'), ['story', 'preview', 'ui', 'assets']);
  assert.equal(moveWorkspaceTab(original, 'ui', 'ui'), original);
  assert.equal(moveWorkspaceTab(original, 'missing', 'ui'), original);
  assert.equal(moveWorkspaceTab(original, 'ui', 'missing'), original);
  assert.deepEqual(original, ['story', 'ui', 'assets', 'preview']);
});

test('面板组件按目标前后插入，相邻的原位放下保持原顺序引用', () => {
  const order = ['图像', '文字', '点击交互', '开始游戏'];
  assert.deepEqual(moveOrderedItem(order, '图像', '点击交互', 'before'), ['文字', '图像', '点击交互', '开始游戏']);
  assert.deepEqual(moveOrderedItem(order, '图像', '开始游戏', 'after'), ['文字', '点击交互', '开始游戏', '图像']);
  assert.deepEqual(moveOrderedItem(order, '开始游戏', '图像', 'before'), ['开始游戏', '图像', '文字', '点击交互']);
  assert.deepEqual(moveOrderedItem(order, '开始游戏', '图像', 'after'), ['图像', '开始游戏', '文字', '点击交互']);
  assert.equal(moveOrderedItem(order, '文字', '图像', 'after'), order);
  assert.equal(moveOrderedItem(order, '文字', '点击交互', 'before'), order);
  assert.equal(moveOrderedItem(order, '另一对象', '文字', 'after'), order);
});

test('关闭工作区选择当前可见顺序中的相邻页，最后一页没有隐式重开目标', () => {
  const available = ['script', 'ui', 'assets', 'variables'];
  const arranged = visibleWorkspaceOrder(available, ['assets', 'script', 'variables', 'ui']);
  assert.equal(workspaceCloseNeighbor(arranged, 'script'), 'variables');
  assert.equal(workspaceCloseNeighbor(arranged, 'ui'), 'variables');
  assert.equal(workspaceCloseNeighbor(['script'], 'script'), undefined);
  assert.equal(workspaceCloseNeighbor(arranged, 'deleted'), undefined);
});
