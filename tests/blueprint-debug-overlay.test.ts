import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintNodeDefaults } from '../src/core/blueprint';
import { blueprintGraphSchema, type BlueprintGraph, type BlueprintNode } from '../src/core/model';
import { mergeBlueprintDebugPacket, parseBlueprintDebugPacket, type BlueprintDebugPacket, type BlueprintDebugSnapshot } from '../src/core/blueprint-debug';
import type { BlueprintTraceEntry } from '../src/core/blueprint-trace';
import { blueprintGraphSemanticsEqual, projectBlueprintDebugOverlay } from '../src/core/blueprint-debug-overlay';

function node(id: string, type: BlueprintNode['type'] = 'delay'): BlueprintNode { return { ...blueprintNodeDefaults(type), id }; }
function fixture(): BlueprintGraph {
  return blueprintGraphSchema.parse({ id: 'debug_graph', name: '调试投影', kind: 'function',
    nodes: [node('a'), node('b'), node('c', 'return'), node('data', 'literal')],
    links: [
      { id: 'ab', fromNodeId: 'a', fromPinId: 'exec_out', toNodeId: 'b', toPinId: 'exec_in' },
      { id: 'bc', fromNodeId: 'b', fromPinId: 'exec_out', toNodeId: 'c', toPinId: 'exec_in' },
      { id: 'data_b', fromNodeId: 'data', fromPinId: 'value', toNodeId: 'b', toPinId: 'seconds' },
    ], exposedInputs: [], exposedOutputs: [],
  });
}
function entry(sequence: number, kind: BlueprintTraceEntry['kind'], nodeId?: string, extra: Partial<BlueprintTraceEntry> = {}): BlueprintTraceEntry {
  return { sequence, kind, nodeId, graphId: 'debug_graph', invocationId: 1, time: sequence / 10, stack: [{ id: 1, graphId: 'debug_graph' }], ...extra };
}
function snapshot(entries: BlueprintTraceEntry[] = [], patch: Partial<BlueprintDebugPacket> = {}): BlueprintDebugSnapshot {
  const packet: BlueprintDebugPacket = { version: 1, sessionId: 'session', generation: 0, revision: 1, acknowledgement: 0,
    phase: 'running', reason: 'running', entries, dropped: 0, invocations: 1, breakpoints: [], ...patch };
  const parsed = parseBlueprintDebugPacket(packet, packet.sessionId); assert.ok(parsed, 'fixture must satisfy real debug packet guards');
  return mergeBlueprintDebugPacket(undefined, parsed);
}
const hits = () => [entry(1, 'node', 'a', { reason: 'exec_in' }), entry(2, 'branch', 'a', { pinId: 'exec_out' }), entry(3, 'node', 'b', { reason: 'exec_in' })];

function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); Object.values(value).forEach(freeze); }
  return value;
}

test('semantic identity ignores only node geometry and parameter collapse', () => {
  const original = fixture(), current = structuredClone(original);
  current.nodes[0].x += 400; current.nodes[0].y -= 31; current.nodes[0].collapsed = !current.nodes[0].collapsed;
  assert.equal(blueprintGraphSemanticsEqual(current, original), true);
  assert.equal(blueprintGraphSemanticsEqual(current), false);
});

for (const [label, edit] of [
  ['topology', (g: BlueprintGraph) => { g.links[0].toNodeId = 'c'; }],
  ['node identity', (g: BlueprintGraph) => { g.nodes[0].id = 'new_identity'; }],
  ['type', (g: BlueprintGraph) => { g.nodes[0].type = 'sequence'; }],
  ['name', (g: BlueprintGraph) => { g.nodes[0].name = '其他节点'; }],
  ['pin type', (g: BlueprintGraph) => { g.nodes[0].pins[1].dataType = 'string'; }],
  ['property', (g: BlueprintGraph) => { g.nodes[0].properties.seconds = 20; }],
  ['local variables', (g: BlueprintGraph) => { g.localVariables = [{ id: 'v', name: '变量', type: 'number', initial: 1 }]; }],
  ['page owner', (g: BlueprintGraph) => { g.uiPageId = 'other_page'; }],
  ['scheme owner', (g: BlueprintGraph) => { g.uiInstanceId = 'other_scheme'; }],
  ['interface', (g: BlueprintGraph) => { g.exposedInputs = [{ id: 'input', name: '输入', direction: 'input', dataType: 'number', required: false, defaultValue: 1 }]; }],
  ['native', (g: BlueprintGraph) => { g.native = { packageId: 'author.package', entryId: 'entry' }; }],
  ['kind', (g: BlueprintGraph) => { g.kind = 'macro'; }],
] as const) test('semantic change invalidates snapshot: ' + label, () => {
  const original = fixture(), current = structuredClone(original); edit(current);
  assert.equal(blueprintGraphSemanticsEqual(current, original), false);
});

test('breakpoints always project only existing nodes of this graph without a running snapshot', () => {
  const g = freeze(fixture());
  const overlay = projectBlueprintDebugOverlay(g, [{ graphId: g.id, nodeId: 'a' }, { graphId: g.id, nodeId: 'missing' }, { graphId: 'other', nodeId: 'b' }]);
  assert.equal(overlay.stale, false); assert.equal(overlay.nodes.get('a')!.hasBreakpoint, true);
  assert.equal(overlay.nodes.get('b')!.hasBreakpoint, false); assert.equal(overlay.nodes.has('missing'), false);
  assert.ok([...overlay.nodes.values()].every(value => value.phase === 'none')); assert.equal(overlay.executedLinkIds.size, 0);
});

test('missing compiled graph and same-session semantic edits retain only breakpoints', () => {
  const compiled = fixture(), current = structuredClone(compiled), state = snapshot(hits(), { phase: 'paused',
    site: { graphId: compiled.id, nodeId: 'b', invocationId: 1, entry: 'exec_in', stack: [{ id: 1, graphId: compiled.id }] } });
  current.links[0].toNodeId = 'c';
  for (const reference of [undefined, compiled]) {
    const overlay = projectBlueprintDebugOverlay(current, [{ graphId: current.id, nodeId: 'a' }], state, reference);
    assert.equal(overlay.stale, true); assert.match(overlay.staleReason!, /试玩快照/);
    assert.equal(overlay.nodes.get('a')!.hasBreakpoint, true); assert.equal(overlay.executedLinkIds.size, 0);
    assert.ok([...overlay.nodes.values()].every(value => value.phase === 'none'));
  }
});

test('a current paused site wins over executed state and coordinate-only edits remain live', () => {
  const compiled = fixture(), g = structuredClone(compiled); g.nodes[0].x += 50;
  const state = snapshot(hits(), { phase: 'paused', site: { graphId: g.id, nodeId: 'b', invocationId: 1, entry: 'exec_in', stack: [{ id: 1, graphId: g.id }] } });
  const before = structuredClone(state), overlay = projectBlueprintDebugOverlay(freeze(g), [], freeze(state), freeze(compiled));
  assert.equal(overlay.stale, false); assert.equal(overlay.nodes.get('b')!.phase, 'paused');
  assert.equal(overlay.nodes.get('a')!.phase, 'executed'); assert.deepEqual([...overlay.executedLinkIds], ['ab']);
  assert.deepEqual(state, before);
});

test('callNodeId belongs to its caller frame and cannot mark a same-named child node', () => {
  const g = fixture(); g.nodes[0].type = 'callFunction';
  const state = snapshot([], { phase: 'paused', site: { graphId: 'child', nodeId: 'b', invocationId: 2, entry: 'exec_in', stack: [
    { id: 1, graphId: g.id }, { id: 2, graphId: 'child', parentId: 1, callNodeId: 'a' },
  ] } });
  const overlay = projectBlueprintDebugOverlay(g, [], state, g);
  assert.equal(overlay.nodes.get('a')!.phase, 'callStack'); assert.equal(overlay.nodes.get('a')!.invocationId, 1);
  assert.equal(overlay.nodes.get('b')!.phase, 'none');
  const child = { ...g, id: 'child' }, other = projectBlueprintDebugOverlay(child, [], state, child);
  assert.equal(other.nodes.get('a')!.phase, 'none'); assert.equal(other.nodes.get('b')!.phase, 'paused');
});

test('running site is not shown as paused and old invocation records cannot bleed into the latest one', () => {
  const g = fixture(), state = snapshot([...hits(), entry(4, 'node', 'c', { invocationId: 2 })], {
    site: { graphId: g.id, nodeId: 'b', invocationId: 1, entry: 'exec_in', stack: [] },
  });
  const overlay = projectBlueprintDebugOverlay(g, [], state, g);
  assert.equal(overlay.nodes.get('c')!.phase, 'executed'); assert.equal(overlay.nodes.get('b')!.phase, 'none'); assert.equal(overlay.executedLinkIds.size, 0);
});

test('single-output checkpoint evidence still requires a real downstream node checkpoint', () => {
  const g = fixture();
  const waiting = snapshot([entry(1, 'node', 'a'), entry(2, 'branch', 'a', { pinId: 'exec_out' }), entry(3, 'wait', 'a', { reason: 'time' })]);
  assert.equal(projectBlueprintDebugOverlay(g, [], waiting, g).executedLinkIds.size, 0);
  const arrived = snapshot([entry(1, 'node', 'a'), entry(2, 'node', 'b')]);
  assert.deepEqual([...projectBlueprintDebugOverlay(g, [], arrived, g).executedLinkIds], ['ab']);
});

for (const barrier of [entry(4, 'stop', 'a', { reason: 'cancelled' }), entry(4, 'return', undefined, { reason: '调用帧结束' }), entry(4, 'resume', 'a', { reason: 'cancelled' })]) {
  test('wait cancellation/termination discards pending edge: ' + barrier.kind, () => {
    const g = fixture(), state = snapshot([entry(1, 'node', 'a'), entry(2, 'branch', 'a', { pinId: 'exec_out' }), entry(3, 'wait', 'a', { reason: 'time' }), barrier, entry(5, 'node', 'b')]);
    assert.equal(projectBlueprintDebugOverlay(g, [], state, g).executedLinkIds.size, 0);
  });
}

test('a paused downstream site is not an executed node checkpoint', () => {
  const g = fixture(), state = snapshot([entry(1, 'node', 'a'), entry(2, 'branch', 'a', { pinId: 'exec_out' })], {
    phase: 'paused', site: { graphId: g.id, nodeId: 'b', invocationId: 1, entry: 'exec_in', stack: [] },
  });
  const result = projectBlueprintDebugOverlay(g, [], state, g);
  assert.equal(result.nodes.get('b')!.phase, 'paused'); assert.equal(result.executedLinkIds.size, 0);
});

test('interleaved tasks neither splice edges nor replace the paused invocation', () => {
  const g = fixture(), trace = [entry(1, 'node', 'a', { taskHandle: 'task_one' }),
    entry(2, 'branch', 'a', { pinId: 'exec_out', taskHandle: 'task_one' }), entry(3, 'node', 'b', { taskHandle: 'task_two' })];
  assert.equal(projectBlueprintDebugOverlay(g, [], snapshot(trace), g).executedLinkIds.size, 0);
  const state = snapshot([...trace, entry(4, 'node', 'b', { taskHandle: 'task_one' }), entry(5, 'node', 'c', { taskHandle: 'task_two' })], {
    phase: 'paused', site: { graphId: g.id, nodeId: 'b', invocationId: 1, taskHandle: 'task_one', entry: 'exec_in', stack: [] },
  });
  const result = projectBlueprintDebugOverlay(g, [], state, g);
  assert.deepEqual([...result.executedLinkIds], ['ab']); assert.equal(result.nodes.get('c')!.phase, 'none');
});

test('dropped and sequence-gap traces never infer execution edges', () => {
  const g = fixture();
  assert.equal(projectBlueprintDebugOverlay(g, [], snapshot(hits(), { dropped: 1 }), g).executedLinkIds.size, 0);
  assert.equal(projectBlueprintDebugOverlay(g, [], snapshot([entry(1, 'node', 'a'), entry(3, 'node', 'b')]), g).executedLinkIds.size, 0);
});

test('branch selection is exact and multi-input checkpoints must name the entered pin', () => {
  const g = fixture(), branch = node('a', 'branch'), gate = node('b', 'gate');
  g.nodes = [branch, gate, node('c')];
  g.links = [{ id: 'to_open', fromNodeId: 'a', fromPinId: 'true', toNodeId: 'b', toPinId: 'open' }];
  for (const reason of ['exec_in', undefined]) {
    const state = snapshot([entry(1, 'node', 'a'), entry(2, 'branch', 'a', { pinId: 'true' }), entry(3, 'node', 'b', { reason })]);
    assert.equal(projectBlueprintDebugOverlay(g, [], state, g).executedLinkIds.size, 0);
  }
  const valid = snapshot([entry(1, 'node', 'a'), entry(2, 'branch', 'a', { pinId: 'true' }), entry(3, 'node', 'b', { reason: 'open' })]);
  assert.deepEqual([...projectBlueprintDebugOverlay(g, [], valid, g).executedLinkIds], ['to_open']);
  const wrong = snapshot([entry(1, 'node', 'a'), entry(2, 'branch', 'a', { pinId: 'false' }), entry(3, 'node', 'b', { reason: 'open' })]);
  assert.equal(projectBlueprintDebugOverlay(g, [], wrong, g).executedLinkIds.size, 0);
});

test('data edges require an exact input observation including graph identity, even after truncation', () => {
  const g = fixture(), read = entry(1, 'input', 'b', { pinId: 'seconds', sourceGraphId: g.id, sourceNodeId: 'data', sourcePinId: 'value', value: 2, available: true });
  assert.deepEqual([...projectBlueprintDebugOverlay(g, [], snapshot([read], { dropped: 4 }), g).executedLinkIds], ['data_b']);
  for (const patch of [{ sourceGraphId: 'other' }, { sourceGraphId: undefined }, { sourceNodeId: 'a' }, { sourcePinId: 'wrong' }, { pinId: 'wrong' }, { kind: 'output' as const }]) {
    assert.equal(projectBlueprintDebugOverlay(g, [], snapshot([{ ...read, ...patch }]), g).executedLinkIds.size, 0);
  }
});

test('unrelated checkpoints and ownerless termination cannot bridge pending candidates', () => {
  const g = fixture();
  for (const middle of [entry(3, 'node', 'c'), entry(3, 'stop', undefined, { invocationId: undefined, reason: '取消' })]) {
    const state = snapshot([entry(1, 'node', 'a'), entry(2, 'branch', 'a', { pinId: 'exec_out' }), middle, entry(4, 'node', 'b')]);
    assert.equal(projectBlueprintDebugOverlay(g, [], state, g).executedLinkIds.has('ab'), false);
  }
});

test('new sessions and generations cannot retain old edges because projection has no hidden state', () => {
  const g = fixture();
  assert.equal(projectBlueprintDebugOverlay(g, [], snapshot(hits()), g).executedLinkIds.has('ab'), true);
  for (const patch of [{ sessionId: 'new_session' }, { generation: 2, reason: 'loaded' }]) {
    assert.equal(projectBlueprintDebugOverlay(g, [], snapshot([], patch), g).executedLinkIds.size, 0);
  }
});
