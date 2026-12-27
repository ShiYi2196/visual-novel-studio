import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintIrVm, type IrCallFrameEvent } from '../src/core/blueprints/ir-vm';
import type { IrBasicBlock, IrExpr, IrStmt, IrValue, LoweredBlueprintGraph } from '../src/core/blueprints/ir';
import { numericNodeDefinition } from '../src/core/blueprints/numeric-registry';
import { evaluateBlueprintNumeric } from '../src/core/blueprint-numeric';
import { numericCases } from '../scripts/lib/blueprint-numeric-fixture';
import { parseBlueprintDebugPacket, mergeBlueprintDebugPacket, type BlueprintDebugPacket, type BlueprintDebugSnapshot } from '../src/core/blueprint-debug';
import { projectBlueprintDebugOverlay } from '../src/core/blueprint-debug-overlay';
import { createBlueprintGraph, blueprintNodeDefaults, blueprintPin, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, type BlueprintGraph, type BlueprintNode } from '../src/core/model';
import { lowerBlueprintGraph } from '../src/core/blueprints/lowering';

const c = (value: IrValue): IrExpr => ({ kind: 'const', value, dataType: typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : typeof value === 'string' ? 'string' : 'any' });
const local = (slot: string): IrExpr => ({ kind: 'readLocal', slot });
const arg = (inputId: string): IrExpr => ({ kind: 'readArg', inputId });
const state = (key: string, scope: 'call' | 'project' = 'project'): IrExpr => ({ kind: 'readState', key, scope });
const binary = (op: string, left: IrExpr, right: IrExpr): IrExpr => ({ kind: 'binary', op, left, right });
const write = (key: string, expr: IrExpr, scope = 'project'): IrStmt => ({ kind: 'effect', effectId: 'setVariable', capabilityScope: scope, args: [c(key), expr] });
const checkpoint = (originId: string): IrStmt => ({ kind: 'checkpoint', originId, execPinId: 'exec_in' });
function graph(graphId: string, blocks: readonly IrBasicBlock[]): LoweredBlueprintGraph {
  const byInstruction: LoweredBlueprintGraph['originMap']['byInstruction'] = Object.fromEntries(blocks.flatMap(b => b.statements.filter(s => s.kind === 'checkpoint').map(s => [s.originId, { authoringNodeId: s.originId, authoringNodeType: 'setVariable', enteredExecPinId: 'exec_in', traversedLinkIds: [] }])));
  return { irVersion: 1, graphId, semanticVersion: { numeric: { id: 'core.numeric.strict', version: 1 } }, entries: [{ id: 'entry', graphId, blockId: blocks[0].id }], blocks, originMap: { graphId, graphSemanticHash: graphId, byInstruction, byDataEdge: {} }, diagnostics: [] };
}
const pure = (expr: IrExpr, extra: readonly IrStmt[] = []) => graph('pure', [{ id: 'entry', statements: [{ kind: 'evalToLocal', slot: 'result', expr }, ...extra, { kind: 'return', outputs: { result: local('result') } }] }]);
function numeric(type: string, values: Record<string, IrValue>, mode = 'nearest'): IrExpr {
  const d = numericNodeDefinition(type)!;
  return { kind: 'callPureOp', opId: d.id, semanticVersion: d.semanticVersion, args: d.pins.filter(p => p.direction === 'input').map(p => c(values[p.id] ?? p.defaultValue!)), config: { mode } };
}
const hostState = (values: Record<string, IrValue> = {}) => ({ values, writes: [] as string[], readState: (_scope: string, key: string) => values[key], writeState: (_scope: string, key: string, value: IrValue) => { values[key] = value; } });

test('IR VM：停止时同时记录执行节点与最内层数据源，下一次运行不沿用旧来源', () => {
  const divide: IrExpr = { ...binary('divide', c(1), arg('count')), dataOrigin: {
    sourceGraphId: 'score', sourceNodeId: 'divide', sourcePinId: 'result', nodeId: 'add', pinId: 'a',
  } };
  const add: IrExpr = { ...binary('add', divide, c(4)), dataOrigin: {
    sourceGraphId: 'score', sourceNodeId: 'add', sourcePinId: 'result', nodeId: 'write', pinId: 'value',
  } };
  const vm = createBlueprintIrVm(graph('score', [{ id: 'start', statements: [checkpoint('write'), write('points', add)] }]));
  const failed = vm.start('score', { count: 0 });
  const stop = parseBlueprintDebugPacket(failed.debugPacket)?.entries.at(-1);
  assert.equal(stop?.kind, 'stop');
  assert.equal(stop.nodeId, 'write');
  assert.deepEqual([stop.sourceGraphId, stop.sourceNodeId, stop.sourcePinId], ['score', 'divide', 'result']);
  assert.match(failed.error!.message, /除数不能为零/);
  const rejected = vm.start('score', { count: 2 });
  const nextStop = parseBlueprintDebugPacket(rejected.debugPacket)?.entries.at(-1);
  assert.equal(nextStop?.kind, 'stop');
  assert.equal(nextStop.nodeId, 'write');
  assert.equal(nextStop.sourceNodeId, undefined);
  assert.match(rejected.error!.message, /拒绝状态写入/);
});

test('IR VM：30 项共享数值向量逐项与统一 evaluator 同值同类型', async t => {
  assert.equal(numericCases.length, 30);
  for (const entry of numericCases) await t.test(entry.id, () => {
    const d = numericNodeDefinition(entry.type)!;
    const inputs = Object.fromEntries(d.pins.filter(p => p.direction === 'input').map(p => [p.id, entry.inputs[p.id] ?? p.defaultValue]));
    const expected = evaluateBlueprintNumeric(entry.type, pin => inputs[pin], entry.mode);
    assert.equal(expected.ok, true);
    const result = createBlueprintIrVm(pure(numeric(entry.type, entry.inputs, entry.mode))).start('pure');
    assert.equal(result.status, 'completed', result.error?.message);
    assert.equal(typeof result.outputs.result, typeof entry.expected);
    assert.equal(result.outputs.result, entry.expected);
    if (expected.ok) assert.equal(result.outputs.result, expected.value);
    const project = createProject('数值 IR 差分'), authored = createBlueprintGraph('function', entry.id);
    project.blueprints.push(authored);
    const calc = blueprintNodeDefaults(entry.type), output = blueprintNodeDefaults('setOutput');
    Object.assign(calc.properties, entry.inputs, entry.mode ? { mode: entry.mode } : {});
    output.properties.outputId = 'result';
    authored.exposedOutputs = [blueprintPin('result', '结果', 'output', typeof entry.expected === 'boolean' ? 'boolean' : 'number', entry.expected)];
    authored.nodes.push(calc, output);
    assert.equal(connectBlueprintPins(authored, authored.nodes[0].id, 'exec', output.id, 'exec_in'), undefined);
    assert.equal(connectBlueprintPins(authored, calc.id, 'result', output.id, 'value'), undefined);
    const lowered = lowerBlueprintGraph(project, authored);
    assert.deepEqual(lowered.diagnostics, []);
    const loweredResult = createBlueprintIrVm(lowered).start(authored.id);
    assert.equal(loweredResult.status, 'completed', loweredResult.error?.message);
    assert.equal(loweredResult.outputs.result, entry.expected);
    assert.equal(typeof loweredResult.outputs.result, typeof entry.expected);
  });
});

test('IR VM：validated 数值绑定先核验语义版本、输入逐次有序只读且错误即停', () => {
  const read: string[] = [];
  const base = numeric('clamp', { value: 0, min: 0, max: 1 });
  assert.equal(base.kind, 'callPureOp');
  if (base.kind !== 'callPureOp') return;
  const expr: IrExpr = { ...base, args: ['value', 'min', 'max'].map(key => state(key)) };
  const vm = createBlueprintIrVm(pure(expr, [write('forbidden', c(1))]), { readState: (_s, key) => { read.push(key); return key === 'value' ? true : 0; }, writeState: () => { throw new Error('不应写入'); } });
  const result = vm.start('pure'); assert.equal(result.status, 'failed'); assert.deepEqual(read, ['value']);
  read.length = 0;
  const badVersion: IrExpr = { ...expr, semanticVersion: { id: 'core.numeric.other', version: 2 } };
  assert.equal(createBlueprintIrVm(pure(badVersion), { readState: (_s, key) => { read.push(key); return 0; } }).start('pure').status, 'failed');
  assert.deepEqual(read, []);
});

test('IR VM：所有数值域／类型／溢出失败均阻断后续写入', () => {
  const bad: IrExpr[] = [
    numeric('clamp', { value: 1, min: 2, max: 0 }), numeric('abs', { value: true }),
    numeric('round', { value: 1 }, 'invalid'), numeric('inRange', { value: 1, includeMin: 1 }),
    numeric('nearlyEqual', { a: 0, b: 0, tolerance: -1 }), numeric('mapRange', { inputMin: 0, inputMax: 0 }),
    numeric('lerp', { a: Number.MAX_VALUE, b: Number.MAX_VALUE, alpha: 2, clampAlpha: false }),
    binary('divide', c(1), c(0)), binary('multiply', c(Number.MAX_VALUE), c(2)),
  ];
  for (const expr of bad) {
    let writes = 0;
    const result = createBlueprintIrVm(pure(expr, [write('forbidden', c(1))]), { writeState: () => { writes++; } }).start('pure');
    assert.equal(result.status, 'failed'); assert.equal(writes, 0);
  }
});

test('IR VM：and/or/select/selectByKey 明确保留短路，不读未命中的非法值', () => {
  const divide = binary('divide', c(1), c(0));
  const choices: IrExpr[] = [
    { kind: 'lazyBranch', condExpr: c(false), thenExpr: divide, elseExpr: c(false) },
    { kind: 'lazyBranch', condExpr: c(true), thenExpr: c(true), elseExpr: divide },
    { kind: 'lazyBranch', condExpr: c(true), thenExpr: c(9), elseExpr: numeric('abs', { value: true }) },
    { kind: 'selectByKey', keyExpr: c('A'), cases: { '"A"': c(7), '"B"': divide }, defaultExpr: divide },
    { kind: 'selectByKey', keyExpr: c(1), cases: { '1': c(8), '"1"': divide }, defaultExpr: divide },
  ];
  for (const [i, expr] of choices.entries()) {
    const result = createBlueprintIrVm(pure(expr)).start('pure'); assert.equal(result.status, 'completed'); assert.equal(result.outputs.result, [false, true, 9, 7, 8][i]);
  }
});

test('IR VM：sequence + branch + switch + loop + 嵌套调用保持独立调用局部状态', () => {
  const helper = graph('helper', [{ id: 'entry', statements: [write('private', arg('value'), 'call'), { kind: 'return', outputs: { result: state('private', 'call') } }] }]);
  const main = graph('main', [
    { id: 'entry', statements: [write('private', c(100), 'call'), { kind: 'pushSuccessors', targets: ['init', 'loop', 'finish'] }] },
    { id: 'init', statements: [{ kind: 'branch', cond: c(true), trueTarget: 'chosen', falseTarget: 'forbidden' }] },
    { id: 'chosen', statements: [write('sum', c(0))] }, { id: 'forbidden', statements: [{ kind: 'fail', code: 'wrongBranch', message: '不应到达' }] },
    { id: 'loop', statements: [{ kind: 'evalToLocal', slot: 'i', expr: { kind: 'unary', op: 'integer', operand: c(1) } }, { kind: 'jump', target: 'test' }] },
    { id: 'test', statements: [{ kind: 'branch', cond: binary('lte', local('i'), c(3)), trueTarget: 'body', falseTarget: 'done' }] },
    { id: 'body', statements: [{ kind: 'callGraph', graphId: 'helper', args: { value: local('i') }, resultSlots: { result: 'child' }, nextTarget: 'increment' }] },
    { id: 'increment', statements: [write('sum', binary('add', state('sum'), local('child'))), { kind: 'evalToLocal', slot: 'i', expr: binary('add', local('i'), c(1)) }, { kind: 'jump', target: 'test' }] },
    { id: 'done', statements: [] },
    { id: 'finish', statements: [{ kind: 'switch', key: state('sum'), table: { '6': 'return' }, defaultTarget: 'forbidden' }] },
    { id: 'return', statements: [{ kind: 'return', outputs: { result: state('sum'), callerLocal: state('private', 'call') } }] },
  ]);
  const host = hostState(); const result = createBlueprintIrVm([main, helper], host).start('main');
  assert.equal(result.status, 'completed', result.error?.message); assert.deepEqual(result.outputs, { result: 6, callerLocal: 100 }); assert.equal(host.values.sum, 6);
});

function waitingProgram() {
  const inner = graph('inner', [{ id: 'entry', statements: [write('n', arg('n'), 'call'), { kind: 'suspend', suspendKind: 'time', payload: c(2), resumeTarget: 'after' }] }, { id: 'after', statements: [{ kind: 'return', outputs: { result: binary('add', state('n', 'call'), c(1)) } }] }]);
  const child = graph('child', [{ id: 'entry', statements: [{ kind: 'pushSuccessors', targets: ['call', 'finish'] }] }, { id: 'call', statements: [{ kind: 'callGraph', graphId: 'inner', args: { n: arg('n') }, resultSlots: { result: 'innerResult' } }] }, { id: 'finish', statements: [{ kind: 'return', outputs: { result: binary('multiply', local('innerResult'), c(2)) } }] }]);
  const main = graph('main', [{ id: 'entry', statements: [write('before', c(1)), { kind: 'pushSuccessors', targets: ['call', 'after'] }] }, { id: 'call', statements: [{ kind: 'callGraph', graphId: 'child', args: { n: c(4) }, resultSlots: { result: 'childResult' } }] }, { id: 'after', statements: [write('after', local('childResult')), { kind: 'return', outputs: { result: local('childResult') } }] }]);
  return [main, child, inner];
}

test('IR VM：嵌套 call+sequence+delay JSON存档冷启动后输出与状态完全等价', () => {
  const program = waitingProgram(), continuousHost = hostState(), vm = createBlueprintIrVm(program, continuousHost);
  const waiting = vm.start('main'); assert.equal(waiting.status, 'waiting'); assert.equal(waiting.continuation.frames.length, 3);
  assert.equal(waiting.continuation.waitingOn?.untilElapsed, 2); assert.equal(continuousHost.values.after, undefined);
  const json = JSON.stringify(waiting.continuation), parsed = JSON.parse(json); assert.deepEqual(parsed, waiting.continuation);
  const finished = vm.resume(waiting.continuation); assert.equal(finished.status, 'completed');
  const coldHost = hostState({ before: 1 }), coldVm = createBlueprintIrVm(program, coldHost);
  const partial = coldVm.resume(parsed, { elapsed: .5 }); assert.equal(partial.status, 'waiting'); assert.equal(partial.continuation.waitingOn?.untilElapsed, 1.5);
  const cold = createBlueprintIrVm(program, coldHost).resume(JSON.parse(JSON.stringify(partial.continuation)));
  assert.equal(cold.status, 'completed', cold.error?.message); assert.deepEqual(cold.outputs, finished.outputs); assert.deepEqual(coldHost.values, continuousHost.values);
});

test('IR VM：调用观察按实际入栈与返回排序，值为独立副本，跨等待恢复不重复传参', () => {
  const program = waitingProgram(), events: IrCallFrameEvent[] = [];
  const observe = (event: IrCallFrameEvent) => {
    events.push(structuredClone(event));
    Object.assign(event.values, { n: 999, result: 999 });
  };
  const host = { ...hostState(), onCallFrame: observe };
  const pause = createBlueprintIrVm(program, host).start('main');
  assert.equal(pause.status, 'waiting');
  assert.equal(events.length, 2);
  const done = createBlueprintIrVm(program, host).resume(structuredClone(pause.continuation));
  assert.equal(done.status, 'completed');
  assert.deepEqual(done.outputs, { result: 10 });
  assert.deepEqual(events, [
    { phase: 'enter', invocationId: 2, graphId: 'child', values: { n: 4 } },
    { phase: 'enter', invocationId: 3, graphId: 'inner', values: { n: 4 } },
    { phase: 'return', invocationId: 3, graphId: 'inner', values: { result: 5 } },
    { phase: 'return', invocationId: 2, graphId: 'child', values: { result: 10 } },
  ]);
  const plain = createBlueprintIrVm(program, hostState()).start('main');
  assert.deepEqual(pause.continuation, plain.continuation);
  assert.deepEqual(pause.debugPacket, plain.debugPacket);
});

test('IR VM：取消等待绝不产生下游写入，已结束任务不可再次恢复', () => {
  const host = hostState(), vm = createBlueprintIrVm(waitingProgram(), host);
  const waiting = vm.start('main'), cancelled = vm.resume(waiting.continuation, { cancelled: true });
  assert.equal(cancelled.status, 'cancelled'); assert.deepEqual(host.values, { before: 1 });
  assert.equal(vm.resume(cancelled.continuation).status, 'failed'); assert.deepEqual(host.values, { before: 1 });
});

test('IR VM：步骤与递归深度预算明确失败且冷启动不会重置预算', () => {
  const loop = graph('loop', [{ id: 'entry', statements: [{ kind: 'jump', target: 'entry' }] }]);
  assert.equal(createBlueprintIrVm(loop).start('loop', {}, { maxSteps: 10 }).status, 'failed');
  const recursive = graph('recursive', [{ id: 'entry', statements: [{ kind: 'callGraph', graphId: 'recursive', args: {} }] }]);
  const r = createBlueprintIrVm(recursive, { maxCallDepth: 3 }).start('recursive'); assert.equal(r.status, 'failed'); assert.match(r.error!.message, /栈深度/);
  const waitLoop = graph('waitLoop', [{ id: 'entry', statements: [{ kind: 'suspend', suspendKind: 'time', payload: c(0), resumeTarget: 'entry' }] }]);
  let waiting = createBlueprintIrVm(waitLoop).start('waitLoop', {}, { maxSteps: 8 });
  for (let i = 0; i < 8 && waiting.status === 'waiting'; i++) waiting = createBlueprintIrVm(waitLoop).resume(JSON.parse(JSON.stringify(waiting.continuation)));
  assert.equal(waiting.status, 'failed'); assert.match(waiting.error!.message, /步骤预算/);
});

test('IR VM：真实lowering断点→标准packet→merge→overlay暂停/真执行边/真数据边/过期闭环', () => {
  const project = createProject('IR调试'), authored = createBlueprintGraph('function', 'IR调试'); project.blueprints.push(authored);
  authored.id = 'debugGraph'; authored.nodes[0].id = 'event';
  project.variables.push({ id: 'value', name: '调试值', type: 'number', initial: 0, persistent: false });
  const first = blueprintNodeDefaults('setVariable'), pause = blueprintNodeDefaults('delay'), after = blueprintNodeDefaults('setVariable'), literal = blueprintNodeDefaults('literal');
  first.id = 'first'; first.properties = { variableId: 'value', value: 4, scope: 'project' };
  pause.id = 'pause'; pause.properties.seconds = 1;
  after.id = 'after'; after.properties = { variableId: 'value', scope: 'project' }; after.pins.find(p => p.id === 'value')!.dataType = 'number';
  literal.id = 'literal'; literal.properties.value = 9; literal.pins[0].dataType = 'number';
  authored.nodes.push(first, pause, after, literal);
  assert.equal(connectBlueprintPins(authored, 'event', 'exec', 'first', 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(authored, 'first', 'exec_out', 'pause', 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(authored, 'pause', 'exec_out', 'after', 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(authored, 'literal', 'value', 'after', 'value'), undefined);
  const compiled = structuredClone(authored), points = [{ graphId: authored.id, nodeId: 'pause' }], lowered = lowerBlueprintGraph(project, authored, { includeDebugMetadata: true });
  assert.deepEqual(lowered.diagnostics, []);
  const host = hostState(), vm = createBlueprintIrVm(lowered, host), paused = vm.start(authored.id, {}, { sessionId: 'debug', breakpoints: points });
  assert.equal(paused.status, 'paused', paused.error?.message); assert.equal(host.values.value, 4);
  const parsed = parseBlueprintDebugPacket(paused.debugPacket, 'debug'); assert.ok(parsed);
  let snapshot = mergeBlueprintDebugPacket(undefined, parsed), overlay = projectBlueprintDebugOverlay(authored, points, snapshot, compiled);
  assert.equal(overlay.nodes.get('pause')?.phase, 'paused'); assert.equal(overlay.nodes.get('after')?.phase, 'none');
  assert.ok(overlay.executedLinkIds.has(authored.links[0].id)); assert.ok(!overlay.executedLinkIds.has(authored.links[1].id)); assert.ok(!overlay.executedLinkIds.has(authored.links[2].id));
  const waiting = vm.stepDebug('continue'); assert.equal(waiting.status, 'waiting'); assert.equal(host.values.value, 4);
  const cancelled = vm.resume(waiting.continuation, { cancelled: true });
  const cancelParsed = parseBlueprintDebugPacket(cancelled.debugPacket, 'debug'); assert.ok(cancelParsed); snapshot = mergeBlueprintDebugPacket(snapshot, cancelParsed);
  overlay = projectBlueprintDebugOverlay(authored, points, snapshot, compiled); assert.ok(!overlay.executedLinkIds.has(authored.links[2].id));
  const vm2 = createBlueprintIrVm(lowered, host), w2 = vm2.start(authored.id), done = vm2.resume(w2.continuation);
  const p2 = parseBlueprintDebugPacket(done.debugPacket); assert.ok(p2);
  overlay = projectBlueprintDebugOverlay(authored, [], mergeBlueprintDebugPacket(undefined, p2), compiled);
  assert.ok(overlay.executedLinkIds.has(authored.links[3].id));
  const changed = structuredClone(authored); changed.nodes.find(n => n.id === 'first')!.properties.value = 12;
  assert.equal(projectBlueprintDebugOverlay(changed, points, snapshot, compiled).stale, true);
});

test('IR VM：stepInto/stepOver/stepOut 在执行节点前暂停且跳过原断点一次', () => {
  const child = graph('child', [{ id: 'entry', statements: [checkpoint('childStart'), { kind: 'jump', target: 'end' }] }, { id: 'end', statements: [checkpoint('childEnd'), { kind: 'return' }] }]);
  const parent = graph('parent', [{ id: 'entry', statements: [checkpoint('call'), { kind: 'callGraph', graphId: 'child', args: {}, nextTarget: 'after' }] }, { id: 'after', statements: [checkpoint('after'), { kind: 'return' }] }]);
  const options = { sessionId: 'step', breakpoints: [{ graphId: 'parent', nodeId: 'call' }] };
  const vm = createBlueprintIrVm([parent, child]); assert.equal(vm.start('parent', {}, options).debugPacket.site?.nodeId, 'call');
  const inside = vm.stepDebug('stepInto'); assert.equal(inside.status, 'paused'); assert.equal(inside.debugPacket.site?.nodeId, 'childStart');
  const outside = vm.stepDebug('stepOut'); assert.equal(outside.status, 'paused'); assert.equal(outside.debugPacket.site?.nodeId, 'after');
  assert.equal(vm.stepDebug('continue').status, 'completed');
  const vm2 = createBlueprintIrVm([parent, child]); vm2.start('parent', {}, options);
  assert.equal(vm2.stepDebug('stepOver').debugPacket.site?.nodeId, 'after'); assert.equal(vm2.stepDebug('continue').status, 'completed');
});


test('IR VM：长轨迹分包每包严格通过 v1 parser，merge保留连续真证', () => {
  const statements: IrStmt[] = Array.from({ length: 300 }, (_, i) => checkpoint(`node${i}`));
  statements.push({ kind: 'return' });
  const program = graph('stream', [{ id: 'entry', statements }]), packets: BlueprintDebugPacket[] = [];
  const done = createBlueprintIrVm(program, { onDebugPacket: packet => packets.push(packet) }).start('stream', {}, { sessionId: 'stream' });
  assert.equal(done.status, 'completed'); assert.ok(packets.length >= 3);
  let snapshot: BlueprintDebugSnapshot | undefined;
  for (const packet of packets) { const parsed = parseBlueprintDebugPacket(packet, 'stream'); assert.ok(parsed); assert.ok(parsed.entries.length <= 128); snapshot = mergeBlueprintDebugPacket(snapshot, parsed); }
  assert.equal(snapshot!.trace.entries.length, 301); assert.equal(snapshot!.trace.dropped, 0);
});

test('IR VM：拒绝损坏续执行帧／等待／预算，宿主写入零调用', () => {
  const waiting = createBlueprintIrVm(waitingProgram()).start('main');
  // A host is required for the pre-wait project write; use a real isolated host for the base continuation.
  assert.equal(waiting.status, 'failed');
  const base = createBlueprintIrVm(waitingProgram(), hostState()).start('main').continuation;
  for (const mutate of [
    (c: any) => { c.maxSteps = 0; }, (c: any) => { c.sequence = -1; },
    (c: any) => { c.frames[0].pc = -1; }, (c: any) => { c.frames[0].blockId = 'missing'; },
    (c: any) => { c.waitingOn.untilElapsed = -1; }, (c: any) => { c.frames[0].state = null; },
  ]) {
    const broken = JSON.parse(JSON.stringify(base)); mutate(broken); let writes = 0;
    const result = createBlueprintIrVm(waitingProgram(), { writeState: () => { writes++; } }).resume(broken);
    assert.equal(result.status, 'failed'); assert.equal(result.error?.code, 'invalidContinuation'); assert.equal(writes, 0);
  }
});


test('IR VM：真实作者图 lower→sequence+forLoop+两层调用+delay→每次挂起JSON冷恢复', () => {
  const project = createProject('作者流程集成');
  project.variables.push({ id: 'sum', name: '累计', type: 'number', initial: 0, persistent: false });
  const inner = createBlueprintGraph('function', '内部等待'), child = createBlueprintGraph('function', '第二层'), main = createBlueprintGraph('function', '循环入口');
  project.blueprints.push(inner, child, main);
  for (const graph of [inner, child]) {
    graph.exposedInputs = [blueprintPin('n', '数值', 'input', 'number', 0)];
    graph.exposedOutputs = [blueprintPin('result', '结果', 'output', 'number', 0)];
  }
  main.exposedOutputs = [blueprintPin('result', '累计结果', 'output', 'number', 0)];
  inner.localVariables = [{ id: 'private', name: '调用局部', type: 'number', initial: 0 }];
  const add = (g: BlueprintGraph, type: BlueprintNode['type'], props: Record<string, string | number | boolean> = {}) => { const node = blueprintNodeDefaults(type); Object.assign(node.properties, props); g.nodes.push(node); return node; };
  const input = add(inner, 'getInput', { inputId: 'n' }), setPrivate = add(inner, 'setVariable', { scope: 'call', variableId: 'private' });
  const wait = add(inner, 'delay', { seconds: .25 }), getPrivate = add(inner, 'getVariable', { scope: 'call', variableId: 'private' });
  const increment = add(inner, 'math', { operation: 'add', b: 1 }), innerOutput = add(inner, 'setOutput', { outputId: 'result' });
  const callInner = add(child, 'callFunction', { graphId: inner.id }), childInput = add(child, 'getInput', { inputId: 'n' });
  const twice = add(child, 'math', { operation: 'multiply', b: 2 }), childOutput = add(child, 'setOutput', { outputId: 'result' });
  const sequence = add(main, 'sequence'), initialize = add(main, 'setVariable', { variableId: 'sum', value: 0 }), loop = add(main, 'forLoop', { firstIndex: 1, lastIndex: 3 });
  const callChild = add(main, 'callFunction', { graphId: child.id }), getSum = add(main, 'getVariable', { variableId: 'sum' });
  const sum = add(main, 'math', { operation: 'add' }), setSum = add(main, 'setVariable', { variableId: 'sum' }), output = add(main, 'setOutput', { outputId: 'result' });
  synchronizeBlueprintSignatures(project);
  const wire = (g: BlueprintGraph, a: BlueprintNode, out: string, b: BlueprintNode, pin: string) => assert.equal(connectBlueprintPins(g, a.id, out, b.id, pin), undefined);
  wire(inner, inner.nodes[0], 'exec', setPrivate, 'exec_in'); wire(inner, input, 'value', setPrivate, 'value'); wire(inner, setPrivate, 'exec_out', wait, 'exec_in');
  wire(inner, wait, 'exec_out', innerOutput, 'exec_in'); wire(inner, getPrivate, 'value', increment, 'a'); wire(inner, increment, 'result', innerOutput, 'value');
  wire(child, child.nodes[0], 'exec', callInner, 'exec_in'); wire(child, childInput, 'value', callInner, 'arg_n'); wire(child, callInner, 'exec_out', childOutput, 'exec_in');
  wire(child, callInner, 'out_result', twice, 'a'); wire(child, twice, 'result', childOutput, 'value');
  wire(main, main.nodes[0], 'exec', sequence, 'exec_in'); wire(main, sequence, 'then_0', initialize, 'exec_in'); wire(main, sequence, 'then_1', loop, 'exec_in');
  wire(main, loop, 'loop_body', callChild, 'exec_in'); wire(main, loop, 'index', callChild, 'arg_n'); wire(main, callChild, 'exec_out', setSum, 'exec_in');
  wire(main, getSum, 'value', sum, 'a'); wire(main, callChild, 'out_result', sum, 'b'); wire(main, sum, 'result', setSum, 'value');
  wire(main, loop, 'completed', output, 'exec_in'); wire(main, getSum, 'value', output, 'value');
  const programs = [main, child, inner].map(g => lowerBlueprintGraph(project, g, { includeDebugMetadata: true }));
  for (const p of programs) assert.deepEqual(p.diagnostics, [], p.graphId);
  const h1 = hostState(), continuous = createBlueprintIrVm(programs, h1); let expected = continuous.start(main.id), waits = 0;
  while (expected.status === 'waiting' && waits++ < 10) expected = continuous.resume(expected.continuation);
  assert.equal(waits, 3); assert.equal(expected.status, 'completed', expected.error?.message); assert.equal(expected.outputs.result, 18); assert.equal(h1.values.sum, 18);
  const h2 = hostState(); let cold = createBlueprintIrVm(programs, h2).start(main.id), coldWaits = 0;
  while (cold.status === 'waiting' && coldWaits++ < 10) cold = createBlueprintIrVm(programs, h2).resume(JSON.parse(JSON.stringify(cold.continuation)));
  assert.equal(coldWaits, 3); assert.equal(cold.status, 'completed', cold.error?.message); assert.deepEqual(cold.outputs, expected.outputs); assert.deepEqual(h2.values, h1.values);
});

test('IR VM：冷恢复校验已保存的全部图语义指纹，坐标不相关但语义变更拒绝', () => {
  const original = waitingProgram(), host = hostState(), waiting = createBlueprintIrVm(original, host).start('main');
  const changed = structuredClone(original); changed[2] = { ...changed[2], originMap: { ...changed[2].originMap, graphSemanticHash: 'changed' } };
  const result = createBlueprintIrVm(changed, host).resume(JSON.parse(JSON.stringify(waiting.continuation)));
  assert.equal(result.status, 'failed'); assert.match(result.error!.message, /语义已变化/); assert.equal(host.values.after, undefined);
});
