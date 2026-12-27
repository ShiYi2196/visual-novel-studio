import { validateProject } from '../src/core/validate';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBlueprintDebugPacket, checkedBlueprintDebugRequest, mergeBlueprintDebugPacket, blueprintDebugBreakpointProblem, type BlueprintDebugPacket } from '../src/core/blueprint-debug';
import { createBlueprintDebugFixture } from '../scripts/lib/blueprint-debug-fixture';
import { createBlueprintIrVm } from '../src/core/blueprints/ir-vm';
import { compileGodotStory } from '../src/runtime/godot-story';

const packet = (patch: Partial<BlueprintDebugPacket> = {}): BlueprintDebugPacket => ({ version: 1, sessionId: 'session', generation: 0, revision: 1, acknowledgement: 0, phase: 'running', reason: 'running', entries: [], dropped: 0, invocations: 0, breakpoints: [], ...patch });
const record = (sequence: number, value: string | boolean | number = 0) => ({ sequence, time: 0, kind: 'input' as const, graphId: 'graph', nodeId: 'node', pinId: 'value', value, available: true, invocationId: 1, stack: [{ id: 1, graphId: 'graph', pageId: 'page', pageInstance: 2 }] });

test('debug packets preserve explicit zero/false/empty values, task ownership and frozen stack copies', () => {
  const raw = packet({ entries: [record(1), record(2, false), { ...record(3, ''), taskHandle: 'task:one' }], invocations: 1 });
  const parsed = parseBlueprintDebugPacket(raw, 'session')!;
  assert.deepEqual(parsed.entries.map(entry => entry.value), [0, false, '']);
  raw.entries[0].stack[0].pageInstance = 99;
  assert.equal(parsed.entries[0].stack[0].pageInstance, 2);
  assert.equal(parsed.entries[2].taskHandle, 'task:one');
});

test('对象事件来源只随根帧传递，暂停点与轨迹都只保留原指令坐标', () => {
  const objectEvent = { nodeId: 'opening', lineId: 'seven', actionIndex: 0, name: '忽略游戏侧的标签', inputs: { amount: 3 } };
  const root = { id: 1, graphId: 'graph', objectEvent };
  const child = { id: 2, parentId: 1, graphId: 'nested' };
  const stack = [root, child];
  const raw = packet({ phase: 'paused', site: { graphId: 'nested', nodeId: 'mark', invocationId: 2, stack, entry: 'exec_in' }, entries: [{ ...record(1), stack }] });
  const parsed = parseBlueprintDebugPacket(raw)!;
  const expected = { nodeId: 'opening', lineId: 'seven', actionIndex: 0 };
  objectEvent.actionIndex = 4;
  assert.deepEqual(parsed.site?.stack[0].objectEvent, expected);
  assert.deepEqual(parsed.entries[0].stack[0].objectEvent, expected);
  for (const invalid of [null, { ...expected, actionIndex: -1 }, { ...expected, lineId: '' }, { ...expected, actionIndex: .1 }, { ...expected, nodeId: 'a'.repeat(65) }]) {
    assert.equal(parseBlueprintDebugPacket({ ...raw, site: { ...raw.site, stack: [{ ...root, objectEvent: invalid }] } }), undefined);
  }
  assert.equal(parseBlueprintDebugPacket({ ...raw, entries: [{ ...record(1), stack: [child, root] }] }), undefined);
});

test('untrusted packet fields are allowlisted and schema/size/finite-value limits fail closed', () => {
  const raw = { ...packet({ entries: [record(1)] }), run: { command: 'do not execute' } };
  const parsed = parseBlueprintDebugPacket(raw)!;
  assert.equal(Object.hasOwn(parsed, 'run'), false);
  for (const patch of [ { version: 2 }, { phase: 'execute' }, { entries: [record(1, Infinity)] }, { entries: [record(1, 'x'.repeat(4001))] }, { entries: Array.from({ length: 129 }, (_, i) => record(i)) }, { entries: [{ ...record(1), sequence: -1 }] }, { entries: [{ ...record(1), stack: Array.from({ length: 33 }, (_, id) => ({ id, graphId: 'g' })) }] }, { site: { graphId: 'g', nodeId: 'n', stack: [], invocationId: -1, entry: 'exec_in' } } ]) assert.equal(parseBlueprintDebugPacket({ ...raw, ...patch }), undefined);
  assert.equal(parseBlueprintDebugPacket(raw, 'stale-session'), undefined);
});

test('stream merge is bounded, deduplicated, session-aware and cannot roll back to an old generation', () => {
  let snapshot = mergeBlueprintDebugPacket(undefined, packet({ entries: [record(1)], invocations: 1 }));
  snapshot = mergeBlueprintDebugPacket(snapshot, packet({ revision: 2, entries: [record(1), record(2, false)] }));
  assert.deepEqual(snapshot.trace.entries.map(entry => entry.sequence), [1, 2]);
  for (let i = 3; i <= 1700; i += 100) snapshot = mergeBlueprintDebugPacket(snapshot, packet({ revision: i, entries: Array.from({ length: 100 }, (_, offset) => record(i + offset)) }));
  assert.equal(snapshot.trace.entries.length, 1600); assert.ok(snapshot.trace.dropped > 0);
  const next = mergeBlueprintDebugPacket(snapshot, packet({ generation: 1, revision: 1800, reason: 'loaded', entries: [record(1, '')] }));
  assert.deepEqual(next.trace.entries.map(entry => entry.value), ['']);
  assert.equal(mergeBlueprintDebugPacket(next, packet({ generation: 0, revision: 1801, entries: [record(1, 999)] })), next);
  assert.equal(mergeBlueprintDebugPacket(next, packet({ generation: 1, revision: 1799 })), next);
  const restarted = mergeBlueprintDebugPacket(next, packet({ sessionId: 'new-session' }));
  assert.equal(restarted.sessionId, 'new-session'); assert.equal(restarted.trace.entries.length, 0);
});

test('breakpoints refer to exact compiled graph/node identities and reject data-node execution stops', () => {
  const f = createBlueprintDebugFixture(), point = { graphId: f.rootGraph.id, nodeId: f.rootFirst.id };
  const request = checkedBlueprintDebugRequest(f.project, { sessionId: 'current', action: 'breakpoints', breakpoints: [point, point] }, 'current');
  assert.deepEqual(request.breakpoints, [point]);
  assert.throws(() => checkedBlueprintDebugRequest(f.project, { sessionId: 'old', action: 'continue' }, 'current'), /会话/);
  assert.throws(() => checkedBlueprintDebugRequest(f.project, { sessionId: 'current', action: 'evaluate', script: 'bad' }, 'current'), /命令/);
  assert.match(blueprintDebugBreakpointProblem(f.project, { graphId: f.rootGraph.id, nodeId: f.lazyRandom.id })!, /数据节点/);
  assert.throws(() => checkedBlueprintDebugRequest(f.project, { sessionId: 'current', action: 'breakpoints', breakpoints: [{ ...point, nodeId: 'deleted' }] }, 'current'), /不存在/);
});

test('Godot 试玩按会话传递调试开关和断点，执行在目标节点写入前暂停', () => {
  const { project, worker, workerFirst } = createBlueprintDebugFixture();
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.next = project.nodes.find(node => node.kind === 'end')!.id;
  passage.lines[0].actions = [{ kind: 'blueprint', blueprintId: worker.id }];
  const before = structuredClone(project);
  const point = { graphId: worker.id, nodeId: workerFirst.id };
  const enabled = compileGodotStory(project, { blueprintDebug: true, blueprintBreakpoints: [point] }, 'with-breakpoint');
  assert.deepEqual(enabled.diagnostics, []);
  assert.equal(enabled.book.debug, true);
  assert.deepEqual(enabled.book.breakpoints, [point]);
  const writes: unknown[] = [];
  const machine = createBlueprintIrVm(enabled.book.programs, {
    readState: (_scope, key) => enabled.book.variables[key],
    writeState(scope, key, value) { writes.push([scope, key, value]); },
  });
  const paused = machine.start(worker.id, {}, { sessionId: enabled.book.sessionId, breakpoints: enabled.book.breakpoints });
  assert.equal(paused.status, 'paused', paused.error?.message);
  assert.equal(paused.debugPacket.sessionId, 'with-breakpoint');
  assert.equal(paused.debugPacket.site?.graphId, worker.id);
  assert.equal(paused.debugPacket.site?.nodeId, workerFirst.id);
  assert.deepEqual(writes, []);
  const resumed = machine.stepDebug('continue');
  assert.equal(resumed.status, 'waiting', resumed.error?.message);
  assert.equal(resumed.continuation.waitingOn?.untilElapsed, .4);
  assert.deepEqual(writes, [['project', 'started', 1]]);
  const completed = machine.resume(resumed.continuation);
  assert.equal(completed.status, 'completed', completed.error?.message);
  assert.deepEqual(completed.outputs, { value_output: 0, false_output: false, empty_output: '' });
  assert.deepEqual(writes, [['project', 'started', 1], ['project', 'last_value', 0], ['project', 'finished', 1]]);
  for (const [options, expected] of [[{}, true], [{ blueprintDebug: false }, false]] as const) {
    const next = compileGodotStory(project, options, 'fresh-session');
    assert.deepEqual(next.diagnostics, []);
    assert.equal(next.book.debug, expected);
    assert.deepEqual(next.book.breakpoints, []);
  }
  assert.deepEqual(project, before);
});
