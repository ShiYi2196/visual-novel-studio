import test from 'node:test';
import assert from 'node:assert/strict';
import { CloseRequest } from '../src/desktop/close-request';

test('an unanswered close request reaches the fallback and can wait again', context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const calls: string[] = [], close = new CloseRequest(id => calls.push(id));
  const id = close.begin();
  assert.equal(close.begin(), id);
  context.mock.timers.tick(7999);
  assert.deepEqual(calls, []);
  context.mock.timers.tick(1);
  assert.deepEqual(calls, [id]);
  close.wait();
  context.mock.timers.tick(8000);
  assert.deepEqual(calls, [id, id]);
  close.cancel();
});

test('a renderer response cancels the timeout and is accepted only once', context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const close = new CloseRequest(() => assert.fail('responded close must not time out'));
  const id = close.begin();
  assert.equal(close.responded, false);
  assert.equal(close.accept('unknown'), false);
  assert.equal(close.accept(id), true);
  assert.equal(close.responded, true);
  assert.equal(close.accept(id), false);
  assert.equal(close.matches(id), true);
  assert.equal(close.waiting, false);
  context.mock.timers.tick(20000);
  close.cancel();
});

test('cancelled and stale renderer responses cannot affect a new request', context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const calls: string[] = [], close = new CloseRequest(id => calls.push(id));
  const previous = close.begin();
  assert.equal(close.cancel(), previous);
  const current = close.begin();
  assert.notEqual(current, previous);
  assert.equal(close.accept(previous), false);
  assert.equal(close.waiting, true);
  context.mock.timers.tick(8000);
  assert.deepEqual(calls, [current]);
  close.cancel();
  context.mock.timers.tick(20000);
  assert.deepEqual(calls, [current]);
});

test('an unavailable final snapshot resumes only its original request', context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const calls: string[] = [], close = new CloseRequest(id => calls.push(id));
  const id = close.begin();
  assert.equal(close.accept(id), true);
  assert.equal(close.resume(id), true);
  assert.equal(close.waiting, true);
  context.mock.timers.tick(8000);
  assert.deepEqual(calls, [id]);
  close.cancel();
  const next = close.begin();
  assert.equal(close.resume(id), false);
  assert.equal(close.id, next);
  close.cancel();
});
