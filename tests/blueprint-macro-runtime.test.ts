import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, callablePins, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { createBlueprintIrVm } from '../src/core/blueprints/ir-vm';
import { lowerBlueprintGraph, type AuthoringGraph } from '../src/core/blueprints/lowering';
import { componentBlueprintTransactionProblem } from '../src/core/component-transaction-blueprint';
import { createProject, projectSchema, type BlueprintGraph, type BlueprintNode } from '../src/core/model';
import { compileGodotStory } from '../src/runtime/godot-story';

function add(graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties'] = {}) {
  const node = blueprintNodeDefaults(type);
  Object.assign(node.properties, properties);
  graph.nodes.push(node);
  return node;
}

function wire(graph: BlueprintGraph, source: BlueprintNode, output: string, target: BlueprintNode, input: string) {
  assert.equal(connectBlueprintPins(graph, source.id, output, target.id, input), undefined);
}

function fixture() {
  const project = createProject('用户节点运行链');
  const caller = createBlueprintGraph('function', '调用入口'), macro = createBlueprintGraph('macro', '用户运算');
  macro.exposedInputs = [blueprintPin('amount_in', '数量', 'input', 'number', 5)];
  macro.exposedOutputs = [blueprintPin('amount_out', '结果', 'output', 'number', -1)];
  const call = add(caller, 'callMacro', { graphId: macro.id });
  call.pins = callablePins(macro);
  wire(caller, caller.nodes[0], 'exec', call, 'exec_in');
  project.blueprints.push(caller, macro);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].actions.push({ kind: 'blueprint', blueprintId: caller.id });
  return { project, caller, macro, call, passage };
}

test('Godot 剧情收集嵌套用户节点，重复调用跨两次等待仍按调用点读取各自的结果', () => {
  const { project, caller, macro, call } = fixture();
  const inner = createBlueprintGraph('macro', '等待后翻倍');
  inner.exposedInputs = [blueprintPin('value_in', '原值', 'input', 'number', 7)];
  inner.exposedOutputs = [blueprintPin('value_out', '两倍', 'output', 'number', -2)];
  project.blueprints.push(inner, createBlueprintGraph('macro', '不应被收集'));
  const input = add(inner, 'getInput', { inputId: 'value_in' }), twice = add(inner, 'math', { operation: 'multiply', b: 2 });
  const wait = add(inner, 'delay', { seconds: .25 }), write = add(inner, 'setOutput', { outputId: 'value_out' });
  const finish = add(inner, 'return');
  const first = add(macro, 'callMacro', { graphId: inner.id }), second = add(macro, 'callMacro', { graphId: inner.id });
  const amount = add(macro, 'getInput', { inputId: 'amount_in' }), difference = add(macro, 'math', { operation: 'subtract' });
  const result = add(macro, 'setOutput', { outputId: 'amount_out' });
  caller.exposedOutputs = [blueprintPin('answer', '差值', 'output', 'number', -3)];
  const answer = add(caller, 'setOutput', { outputId: 'answer' });
  call.properties.arg_amount_in = 0;
  synchronizeBlueprintSignatures(project);
  wire(inner, inner.nodes[0], 'exec', wait, 'exec_in');
  wire(inner, wait, 'exec_out', write, 'exec_in');
  wire(inner, write, 'exec_out', finish, 'exec_in');
  wire(inner, input, 'value', twice, 'a');
  wire(inner, twice, 'result', write, 'value');
  wire(macro, macro.nodes[0], 'exec', first, 'exec_in');
  wire(macro, first, 'exec_out', second, 'exec_in');
  wire(macro, amount, 'value', second, 'arg_value_in');
  wire(macro, second, 'exec_out', result, 'exec_in');
  wire(macro, first, 'out_value_out', difference, 'a');
  wire(macro, second, 'out_value_out', difference, 'b');
  wire(macro, difference, 'result', result, 'value');
  wire(caller, call, 'exec_out', answer, 'exec_in');
  wire(caller, call, 'out_amount_out', answer, 'value');

  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(validateBlueprints(saved).filter(issue => issue.severity === 'error'), []);
  const { book, diagnostics } = compileGodotStory(saved, {}, randomUUID());
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(Object.keys(book.programs).sort(), [caller.id, macro.id, inner.id].sort());
  const program = book.programs[macro.id];
  assert.equal(program.originMap.byInstruction[`origin:${first.id}`].authoringNodeType, 'callMacro');
  const calls = program.blocks.flatMap(block => block.statements).filter(statement => statement.kind === 'callGraph');
  assert.deepEqual(calls.map(statement => statement.resultSlots), [first, second].map(node => ({ value_out: `call:${node.id}:value_out` })));
  const start = createBlueprintIrVm(book.programs).start(caller.id);
  assert.equal(start.status, 'waiting', start.error?.message);
  assert.deepEqual(start.continuation.frames.map(frame => frame.graphId), [caller.id, macro.id, inner.id]);
  assert.equal(start.continuation.frames[2].callNodeId, first.id);
  assert.deepEqual(start.continuation.frames[2].args, { value_in: 7 });
  const next = createBlueprintIrVm(book.programs).resume(JSON.parse(JSON.stringify(start.continuation)));
  assert.equal(next.status, 'waiting', next.error?.message);
  assert.equal(next.continuation.frames[2].callNodeId, second.id);
  assert.deepEqual(next.continuation.frames[2].args, { value_in: 0 });
  assert.deepEqual(next.continuation.frames[1].locals, { [`call:${first.id}:value_out`]: 14 });
  const done = createBlueprintIrVm(book.programs).resume(JSON.parse(JSON.stringify(next.continuation)));
  assert.equal(done.status, 'completed', done.error?.message);
  assert.deepEqual(done.outputs, { answer: 14 });
  assert.deepEqual(done.debugPacket.entries.filter(entry => entry.kind === 'output' && entry.pinId === 'out_value_out')
    .map(entry => [entry.nodeId, entry.value]), [[first.id, 14], [second.id, 0]]);
});

test('两个方向的错图种均拒绝生成 IR，剧情诊断定位到原调用行', () => {
  for (const type of ['callMacro', 'callFunction'] as const) {
    const { project, caller, macro, call, passage } = fixture();
    call.type = type;
    if (type === 'callMacro') macro.kind = 'function';
    const program = lowerBlueprintGraph(project, caller, { profile: 'godot-flow' });
    assert.ok(program.diagnostics.some(issue => issue.code === 'unsupportedCallTarget' && issue.nodeId === call.id));
    assert.deepEqual(program.entries, []);
    assert.deepEqual(program.blocks, []);
    const { book, diagnostics } = compileGodotStory(project, {}, randomUUID());
    assert.ok(diagnostics.some(issue => issue.nodeId === passage.id && issue.lineId === passage.lines[0].id && issue.message.includes('用户节点')));
    assert.deepEqual(book.programs, {});
  }
});

test('用户节点拒绝缺失、非普通目标和过期调用引脚', () => {
  const { caller, macro, call } = fixture();
  const lower = (...targets: AuthoringGraph[]) => lowerBlueprintGraph({ blueprints: targets }, caller, { profile: 'godot-flow' });
  for (const targets of [[], [{ ...macro, native: {} }], [{ ...macro, script: {} }], [{ ...macro, componentDefinition: {} }],
    [{ ...macro, uiPageId: 'ui:main' }], [{ ...macro, timelineComponent: true }], [{ ...macro, visualComposition: true }]]) {
    const rejected = lower(...targets);
    assert.ok(rejected.diagnostics.some(issue => issue.code === 'unsupportedCallTarget' && issue.nodeId === call.id));
    assert.deepEqual(rejected.blocks, []);
  }
  call.pins.find(pin => pin.id === 'arg_amount_in')!.dataType = 'string';
  call.pins.find(pin => pin.id === 'out_amount_out')!.id = 'out_removed';
  const rejected = lower(macro);
  assert.ok(rejected.diagnostics.some(issue => issue.code === 'pinContractMismatch' && issue.pinId === 'arg_amount_in'));
  assert.ok(rejected.diagnostics.some(issue => issue.code === 'pinContractMismatch' && issue.pinId === 'out_removed'));
  assert.ok(rejected.diagnostics.some(issue => issue.code === 'missingPin' && issue.pinId === 'out_amount_out'));
  assert.deepEqual(rejected.blocks, []);
});

test('callFunction 保留已有的演出图调用方式', () => {
  const { project, caller, macro, call } = fixture();
  macro.kind = 'effect';
  call.type = 'callFunction';
  const { book, diagnostics } = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(Object.keys(book.programs).sort(), [caller.id, macro.id].sort());
  assert.equal(createBlueprintIrVm(book.programs).start(caller.id).status, 'completed');
});

test('Godot 对用户节点内部的页面状态写入仍报告剧情调用行', () => {
  const { project, macro, passage } = fixture();
  project.ui.customPages.push({ id: 'room', name: '房间', components: [], modal: true });
  project.ui.pageVariables = { room: [{ id: 'count', name: '计数', type: 'number', initial: 0 }] };
  const write = add(macro, 'setVariable', { scope: 'page', pageId: 'room', variableId: 'count', value: 5 });
  wire(macro, macro.nodes[0], 'exec', write, 'exec_in');
  synchronizeBlueprintSignatures(project);
  const { diagnostics } = compileGodotStory(project, {}, randomUUID());
  assert.ok(diagnostics.some(issue => issue.nodeId === passage.id && issue.lineId === passage.lines[0].id
    && issue.message.includes(macro.name) && issue.message.includes('暂不支持写入页面或组件状态')));
});

test('普通流程允许调用用户节点，同步组件事务拒绝调用和直接执行用户节点图', () => {
  const { project, caller, macro, call } = fixture();
  for (const profile of [undefined, 'preview-flow', 'godot-flow'] as const) {
    const program = lowerBlueprintGraph(project, caller, { profile });
    assert.deepEqual(program.diagnostics, []);
    assert.ok(program.blocks.some(block => block.statements.some(statement => statement.kind === 'callGraph' && statement.graphId === macro.id)));
  }
  for (const profile of ['preview-component-transaction', 'godot-component-transaction'] as const) {
    const rejected = lowerBlueprintGraph(project, caller, { profile });
    assert.ok(rejected.diagnostics.some(issue => issue.code === 'unsupportedProfileNode' && issue.nodeId === call.id));
    assert.deepEqual(rejected.blocks, []);
    const direct = lowerBlueprintGraph(project, macro, { profile });
    assert.ok(direct.diagnostics.some(issue => issue.code === 'unsupportedGraph'));
    assert.deepEqual(direct.entries, []);
  }
});

test('剧情和标题显示可同步调用嵌套用户节点，组件事务仍受限，标题拒绝间接等待', () => {
  const { project, caller, macro, passage } = fixture();
  const show = createBlueprintGraph('function', '页面显示');
  const nested = add(show, 'callFunction', { graphId: caller.id });
  nested.pins = callablePins(caller);
  wire(show, show.nodes[0], 'exec', nested, 'exec_in');
  project.blueprints.push(show);
  passage.lines[0].actions = [{ kind: 'blueprint', blueprintId: show.id }];
  project.ui.components.push({ id: 'start', page: 'main', name: '开始游戏', kind: 'button', action: 'start',
    text: '开始游戏', x: .1, y: .1, width: .3, height: .1, events: { onShow: show.id } });

  const { book, diagnostics } = compileGodotStory(project, { entryId: passage.id }, randomUUID());
  assert.deepEqual(diagnostics, []);
  const result = createBlueprintIrVm(book.programs).start(show.id);
  assert.equal(result.status, 'completed', result.error?.message);
  assert.deepEqual(result.debugPacket.entries.filter(entry => entry.kind === 'event').map(entry => entry.graphId),
    [show.id, caller.id, macro.id]);

  const problem = componentBlueprintTransactionProblem(project, show.id);
  assert.equal(problem?.nodeId, nested.id);
  assert.ok(problem?.message.includes(caller.name) && problem.message.includes('callMacro'));
  const title = compileGodotStory(project, { flowStart: 'title' }, randomUUID());
  assert.deepEqual(title.diagnostics, []);
  const events = title.book.uiEvents!;
  const entry = events.entries[title.book.title!.onShow![0]];
  assert.equal(entry.graphId, show.id);
  assert.deepEqual(Object.keys(events.helpers).sort(), [caller.id, macro.id].sort());
  const run = createBlueprintIrVm({ ...events.helpers, [show.id]: entry }).start(show.id);
  assert.equal(run.status, 'completed', run.error?.message);
  assert.deepEqual(run.debugPacket.entries.filter(item => item.kind === 'event').map(item => item.graphId),
    [show.id, caller.id, macro.id]);

  const wait = add(macro, 'delay', { seconds: .5 });
  wire(macro, macro.nodes[0], 'exec', wait, 'exec_in');
  const rejected = compileGodotStory(project, { flowStart: 'title' }, randomUUID());
  assert.ok(rejected.diagnostics.some(issue => issue.code === 'preview.godot.startup'
    && issue.message.includes(show.name) && issue.message.includes('等待')));
  assert.equal(rejected.book.title?.onShow, undefined);
});
