import assert from 'node:assert/strict';
import test from 'node:test';
import { changeWorkspaceNavigation, fallbackEditorPageId, initialWorkspaceNavigation } from '../src/renderer/workspace-navigation-state';

test('workspace closure and reopening do not drop unrelated tabs or mutate previous state', () => {
  const before = initialWorkspaceNavigation('first', ['page_a'], ['variables']);
  const opened = changeWorkspaceNavigation(before, { kind: 'editor', id: 'page_b', presetId: 'preset_b' });
  const twice = changeWorkspaceNavigation(opened, { kind: 'editor', id: 'page_b' });
  assert.deepEqual(twice.editorPageTabs, ['page_a', 'page_b']); assert.equal(twice.editorPageFocus?.request, 2);
  const closed = changeWorkspaceNavigation(twice, { kind: 'close', id: 'editor-page:page_b', empty: false });
  assert.deepEqual(closed.editorPageTabs, ['page_a']); assert.deepEqual(closed.closedWorkspaces, ['variables']);
  const revealed = changeWorkspaceNavigation(closed, { kind: 'reveal', id: 'variables' });
  assert.deepEqual(revealed.closedWorkspaces, []); assert.deepEqual(before.editorPageTabs, ['page_a']); assert.deepEqual(before.closedWorkspaces, ['variables']);
});

test('closing the last tab keeps an explicit empty workspace until another entry opens', () => {
  const before = initialWorkspaceNavigation('first', [], []);
  const runtime = changeWorkspaceNavigation(before, { kind: 'runtime' });
  const closed = changeWorkspaceNavigation(runtime, { kind: 'close', id: 'gameRuntime', empty: true });
  assert.equal(closed.workspaceEmpty, true); assert.equal(closed.runtimeWorkspaceOpen, false);
  assert.deepEqual(closed.closedWorkspaces, []);
  const opened = changeWorkspaceNavigation(closed, { kind: 'editor', id: 'page_a' });
  assert.equal(opened.workspaceEmpty, false); assert.equal(opened.editorPageId, 'page_a');
});

test('a new project restores only its own persisted tabs and clears transient navigation', () => {
  const previous = changeWorkspaceNavigation(initialWorkspaceNavigation('first', ['page_a'], []), { kind: 'create', open: true });
  const next = initialWorkspaceNavigation('second', ['page_b'], ['ui']);
  assert.equal(previous.editorPageCreate, true); assert.equal(next.editorPageCreate, false);
  assert.equal(next.editorPageId, fallbackEditorPageId); assert.equal(next.editorPageFocus, undefined);
  assert.deepEqual(next.editorPageTabs, ['page_b']); assert.deepEqual(next.closedWorkspaces, ['ui']);
});
