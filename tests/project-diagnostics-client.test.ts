import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { ProjectDiagnosticsRequest, ProjectDiagnosticsResponse } from '../src/core/editor-diagnostics';
import { createProject, type Diagnostic } from '../src/core/model';
import { ProjectDiagnosticsClient, type ProjectDiagnosticsState, type ProjectDiagnosticsWorker } from '../src/renderer/project-diagnostics-client';

class FakeWorker implements ProjectDiagnosticsWorker {
  onmessage: ProjectDiagnosticsWorker['onmessage'] = null;
  onerror: ProjectDiagnosticsWorker['onerror'] = null;
  onmessageerror: ProjectDiagnosticsWorker['onmessageerror'] = null;
  readonly requests: ProjectDiagnosticsRequest[] = [];
  terminated = false;

  postMessage(request: ProjectDiagnosticsRequest) { this.requests.push(structuredClone(request)); }
  terminate() { this.terminated = true; }
  emit(response: ProjectDiagnosticsResponse) { this.onmessage?.({ data: response } as MessageEvent<ProjectDiagnosticsResponse>); }
  issues(index: number, ...issues: Diagnostic[]) { this.emit({ kind: 'checked', revision: this.requests[index].revision, issues }); }
}

const issue: Diagnostic = { severity: 'warning', message: '仍保留的问题' };

function fixture(context: TestContext, createWorker = () => new FakeWorker()) {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const base = createProject(), states: ProjectDiagnosticsState[] = [], workers: FakeWorker[] = [];
  const client = new ProjectDiagnosticsClient(base, () => {
    const worker = createWorker();
    workers.push(worker);
    return worker;
  }, state => states.push(state));
  context.after(() => client.dispose());
  return { base, client, states, workers, tick: (milliseconds = 150) => context.mock.timers.tick(milliseconds) };
}

test('debouncing coalesces edits, discards the stale result, and sends a single latest patch', context => {
  const { base, client, states, workers, tick } = fixture(context);
  client.update(base, false); tick(); assert.equal(workers.length, 0);
  client.update(base, true); tick(149); assert.equal(workers.length, 0);
  tick(1);
  const [worker] = workers;
  assert.equal(worker.requests[0].kind, 'reset');
  const first = { ...base, name: '第一种编辑' }, latest = { ...base, name: '最终编辑' };
  client.update(first, true); tick(149); client.update(latest, true); tick(150);
  assert.equal(worker.requests.length, 1);
  worker.issues(0, { severity: 'error', message: '旧结果' });
  assert.equal(states.length, 0);
  assert.deepEqual(worker.requests[1], { kind: 'update', baseRevision: worker.requests[0].revision,
    revision: worker.requests[0].revision + 2, verifiedText: false, update: { kind: 'patch', fields: [['name', { kind: 'replace', value: latest.name }]] } });
  worker.issues(0, { severity: 'error', message: '旧结果重复发送' });
  assert.equal(states.length, 0);
  worker.issues(1, issue);
  assert.equal(states.at(-1)?.source, latest);
  assert.deepEqual(states.at(-1)?.issues, [issue]);
  assert.equal(workers.length, 1);
});

test('undoing to the exact same object sends a new revision even if the patch is empty', context => {
  const { base, client, states, workers, tick } = fixture(context);
  client.update(base, true); tick();
  const [worker] = workers;
  client.update({ ...base, name: '撤销前' }, true);
  client.update(base, true);
  worker.issues(0, { severity: 'error', message: '撤销前的旧修订' });
  assert.equal(states.length, 0);
  tick();
  const undo = worker.requests[1];
  assert.ok(undo.kind === 'update');
  assert.equal(undo.update, undefined);
  assert.notEqual(undo.revision, worker.requests[0].revision);
  worker.issues(1, issue);
  assert.equal(states.at(-1)?.source, base);
  const firstIssues = states.at(-1)?.issues;
  client.update({ ...base, name: '下一步' }, true); tick(); worker.issues(2, issue);
  assert.equal(states.at(-1)?.issues, firstIssues);
});

test('opening a different session with the same project id restarts from the correct snapshot', context => {
  const { base, client, states, workers, tick } = fixture(context);
  client.update(base, true, { sessionKey: 1 }); tick();
  const first = workers[0], late = first.onmessage!;
  const next = { ...structuredClone(base), entryId: 'missing_entry' };
  client.update(next, true, { sessionKey: 2 });
  assert.equal(first.terminated, true);
  assert.deepEqual(states.at(-1), { source: next, issues: [], initialized: false });
  tick();
  const second = workers[1], reset = second.requests[0];
  assert.ok(reset.kind === 'reset');
  assert.deepEqual(reset.project, next);
  late({ data: { kind: 'checked', revision: first.requests[0].revision, issues: [issue] } } as MessageEvent<ProjectDiagnosticsResponse>);
  assert.equal(states.at(-1)?.initialized, false);
  second.issues(0, issue);
  assert.equal(states.at(-1)?.source, next);
  client.update(base, true, { sessionKey: 3 }); client.dispose(); tick();
  assert.equal(second.terminated, true);
  assert.equal(workers.length, 2);
});

test('load and runtime failures preserve the last successful result and recover on retry or edit', context => {
  let failLoad = false;
  const { base, client, states, workers, tick } = fixture(context, () => {
    if (failLoad) throw new Error('加载失败');
    return new FakeWorker();
  });
  client.update(base, true); tick();
  const first = workers[0];
  first.issues(0, issue);
  const oldIssues = states.at(-1)?.issues;
  const broken = { ...base, name: '触发错误' };
  client.update(broken, true); tick();
  first.emit({ kind: 'error', revision: first.requests[1].revision, error: '检查失败' });
  assert.equal(first.terminated, true);
  assert.deepEqual(states.at(-1), { source: base, issues: [issue], initialized: true, error: '检查失败' });
  assert.equal(states.at(-1)?.issues, oldIssues);
  tick(60_000); assert.equal(workers.length, 1);
  failLoad = true;
  client.retry(); assert.equal(states.at(-1)?.error, '加载失败');
  assert.equal(states.at(-1)?.issues, oldIssues);
  failLoad = false;
  const fixed = { ...broken, name: '再次编辑' };
  client.update(fixed, true); tick();
  const recovered = workers[1];
  assert.equal(recovered.requests[0].kind, 'reset');
  recovered.issues(0);
  assert.deepEqual(states.at(-1), { source: fixed, issues: [], initialized: true });
});

test('no reply times out and a user retry starts another worker', context => {
  const { base, client, states, workers, tick } = fixture(context);
  client.update(base, true); tick();
  tick(59_999);
  assert.equal(states.length, 0);
  tick(1);
  assert.equal(workers[0].terminated, true);
  assert.match(states.at(-1)?.error ?? '', /超时/);
  client.retry();
  assert.equal(states.at(-1)?.error, undefined);
  assert.equal(states.at(-1)?.initialized, false);
  assert.equal(workers[1].requests[0].kind, 'reset');
  workers[1].issues(0);
  assert.equal(states.at(-1)?.initialized, true);
});

test('retrying a failed worker after a completed check remains pending until the new reply', context => {
  const { base, client, states, workers, tick } = fixture(context);
  client.update(base, true); tick();
  workers[0].issues(0, issue);
  workers[0].onmessageerror?.({} as MessageEvent);
  assert.ok(states.at(-1)?.error);
  client.retry();
  assert.equal(states.at(-1)?.error, undefined);
  assert.equal(states.at(-1)?.initialized, false);
  assert.deepEqual(states.at(-1)?.issues, [issue]);
  workers[1].issues(0, issue);
  assert.equal(states.at(-1)?.initialized, true);
});

test('explicit checks flush the debounce, share in-flight work, and report the published diagnostics', async context => {
  const { base, client, states, workers, tick } = fixture(context);
  client.update(base, true, { sessionKey: 1, verifiedText: true });
  const first = client.checkNow(base, 1);
  assert.equal(client.checkNow(base, 1), first);
  const [worker] = workers;
  assert.equal(worker.requests[0].verifiedText, true);
  tick(); assert.equal(worker.requests.length, 1);
  worker.issues(0, issue);
  assert.deepEqual(await first, { kind: 'checked', issues: [issue] });
  assert.equal(states.at(-1)?.source, base);
  const next = client.checkNow(base, 1);
  assert.equal(states.at(-1)?.initialized, false);
  assert.equal(workers.length, 1);
  assert.deepEqual(worker.requests[1], { kind: 'update', revision: worker.requests[0].revision + 1,
    baseRevision: worker.requests[0].revision, verifiedText: true, update: undefined });
  worker.issues(1, issue);
  assert.deepEqual(await next, { kind: 'checked', issues: [issue] });
});

test('explicit waits cancel after an edit, a same-id session switch, or disposal', async context => {
  const { base, client, states, workers } = fixture(context);
  client.update(base, true, { sessionKey: 1 });
  const first = client.checkNow(base, 1), [oldWorker] = workers;
  const next = { ...base, name: '编辑后的工程' };
  client.update(next, true, { sessionKey: 1 });
  assert.deepEqual(await first, { kind: 'cancelled' });
  assert.deepEqual(await client.checkNow(base, 1), { kind: 'cancelled' });
  const afterEdit = client.checkNow(next, 1);
  oldWorker.issues(0, { severity: 'error', message: '上一修订结果' });
  assert.equal(states.length, 0);
  assert.equal(oldWorker.requests.length, 2);
  client.update(next, true, { sessionKey: 2 });
  assert.deepEqual(await afterEdit, { kind: 'cancelled' });
  assert.deepEqual(await client.checkNow(next, 1), { kind: 'cancelled' });
  assert.equal(oldWorker.terminated, true);
  const afterSwitch = client.checkNow(next, 2);
  client.dispose();
  assert.deepEqual(await afterSwitch, { kind: 'cancelled' });
  assert.equal(workers[1].terminated, true);
});

test('an explicit check after undo ignores the old in-flight reply for the same snapshot object', async context => {
  const { base, client, states, workers } = fixture(context);
  client.update(base, true);
  const first = client.checkNow(base), [worker] = workers;
  client.update({ ...base, name: '撤销前的修改' }, true);
  client.update(base, true);
  const current = client.checkNow(base);
  assert.deepEqual(await first, { kind: 'cancelled' });
  let settled = false;
  void current.then(() => { settled = true; });
  worker.issues(0, { severity: 'error', message: '同一对象的旧修订' });
  await Promise.resolve();
  assert.equal(settled, false);
  assert.equal(states.length, 0);
  assert.deepEqual(worker.requests[1], { kind: 'update', baseRevision: worker.requests[0].revision,
    revision: worker.requests[0].revision + 2, verifiedText: false, update: undefined });
  worker.issues(1, issue);
  assert.deepEqual(await current, { kind: 'checked', issues: [issue] });
  assert.equal(states.at(-1)?.source, base);
});

test('explicit waits settle independently on failure and after restarting the worker', async context => {
  const { base, client, states, workers, tick } = fixture(context);
  client.update(base, true);
  const pending = client.checkNow(base);
  tick(60_000);
  const failure = await pending;
  assert.ok(failure.kind === 'error');
  assert.match(failure.error, /超时/);
  assert.equal(states.at(-1)?.error, failure.error);
  const restarted = client.checkNow(base);
  assert.equal(workers[1].requests[0].kind, 'reset');
  workers[1].issues(0);
  assert.deepEqual(await restarted, { kind: 'checked', issues: [] });
  assert.equal(states.at(-1)?.error, undefined);
});
