import assert from 'node:assert/strict';
import test from 'node:test';
import { moveWorkspaceTab, visibleWorkspaceOrder } from '../src/renderer/workspace-tab-order';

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
