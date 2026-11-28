import test from 'node:test';
import assert from 'node:assert/strict';
import type { ExtensionWindowResult } from '../src/core/extension-window';
import { ExtensionWindowActions } from '../src/desktop/extension-window-actions';

test('cancelling before the main editor forwards a tool prevents execution and settles as cancelled', async context => {
  const actions = new ExtensionWindowActions();
  let requestId = 0;
  const result = new Promise<ExtensionWindowResult>(resolve => { requestId = actions.start('editor-plugin-run', resolve, 'first-run'); });
  let release!: () => void;
  const forwarding = new Promise<void>(resolve => { release = resolve; });
  const execute = context.mock.fn();
  const forwarded = forwarding.then(() => {
    actions.claimEditorPluginRun(requestId);
    execute();
  });
  const rejected = assert.rejects(forwarded, /工具运行已取消/);

  assert.equal(actions.cancelEditorPluginRun('first-run'), true);
  release();
  await rejected;
  actions.finish(requestId, { status: 'failed' });

  assert.equal(execute.mock.callCount(), 0);
  assert.equal((await result).status, 'cancelled');
  assert.equal(actions.pendingId, undefined);
});

test('a late forward, cancel or result cannot affect a later tool run', () => {
  const actions = new ExtensionWindowActions();
  const abandoned = actions.start('editor-plugin-run', () => undefined, 'abandoned-run');
  assert.equal(actions.cancelEditorPluginRun('abandoned-run'), true);
  actions.finish(abandoned, { status: 'cancelled' });

  const fresh = actions.start('editor-plugin-run', () => undefined, 'fresh-run');
  actions.finish(abandoned, { status: 'completed' });
  assert.equal(actions.pendingId, fresh);
  assert.equal(actions.cancelEditorPluginRun('abandoned-run'), false);
  assert.throws(() => actions.claimEditorPluginRun(abandoned), /已失效/);
  assert.doesNotThrow(() => actions.claimEditorPluginRun(fresh));
  assert.throws(() => actions.claimEditorPluginRun(fresh), /已失效/);
  assert.equal(actions.cancelEditorPluginRun('fresh-run'), true);
  assert.equal(actions.cancelEditorPluginRun('fresh-run'), false);
});

test('the tool cancellation and forwarding gate cannot act on a different extension operation', () => {
  const actions = new ExtensionWindowActions();
  const requestId = actions.start('editor-plugin-apply', () => undefined);
  assert.equal(actions.cancelEditorPluginRun('first-run'), false);
  assert.throws(() => actions.claimEditorPluginRun(requestId), /已失效/);
  assert.equal(actions.pendingId, requestId);
});
