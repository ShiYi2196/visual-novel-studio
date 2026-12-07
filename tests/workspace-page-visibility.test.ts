import assert from 'node:assert/strict';
import test from 'node:test';
import { readClosedWorkspaces, storeClosedWorkspaces } from '../src/renderer/workspace-page-visibility';

test('关闭工作区的偏好按作品隔离，拒绝未知值并兼容损坏的本机偏好', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } });
  try {
    storeClosedWorkspaces('first', ['assets', 'ui', 'assets', 'invalid']);
    storeClosedWorkspaces('second', ['blueprint']);
    assert.deepEqual(readClosedWorkspaces('first'), ['assets', 'ui']);
    assert.deepEqual(readClosedWorkspaces('second'), ['blueprint']);
    assert.deepEqual(readClosedWorkspaces('third'), []);
    values.set('vns-closed-workspaces:first', '{');
    assert.deepEqual(readClosedWorkspaces('first'), []);
    values.set('vns-closed-workspaces:first', JSON.stringify([false, null, {}, 'variables']));
    assert.deepEqual(readClosedWorkspaces('first'), ['variables']);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
