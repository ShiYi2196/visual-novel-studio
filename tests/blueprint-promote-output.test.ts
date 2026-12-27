import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, callablePins, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { blueprintInputSources, promoteBlueprintInput } from '../src/core/blueprint-promote-input';
import { blueprintOutputSources, outputPromotionLimit, promoteBlueprintOutput } from '../src/core/blueprint-promote-output';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { createBlueprintIrVm } from '../src/core/blueprints/ir-vm';
import { lowerBlueprintGraph } from '../src/core/blueprints/lowering';
import { createProject, maxBlueprintOutputs, projectSchema, type BlueprintGraph, type BlueprintNode, type Project } from '../src/core/model';
import { expandPreviewActions, previewActionContext } from '../src/core/preview-actions';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { runGodotBlueprintLine } from './fixtures/godot-blueprint-line';

function fixture(kind: 'function' | 'macro' = 'function') {
  const project = createProject('蓝图输出复用'), graph = createBlueprintGraph(kind, '计算分数');
  const addition = blueprintNodeDefaults('math', 1);
  addition.properties.a = 3; addition.properties.b = 7;
  graph.nodes.push(addition); project.blueprints = [graph];
  return { project, graph, entry: graph.nodes[0], addition };
}

function wire(graph: BlueprintGraph, from: BlueprintNode, output: string, to: BlueprintNode, input = 'exec_in') {
  assert.equal(connectBlueprintPins(graph, from.id, output, to.id, input), undefined);
}

function source(project: Project, graph: BlueprintGraph, node: BlueprintNode, pinId = 'result') {
  const selection = blueprintOutputSources(project, graph, node).find(item => item.pinId === pinId);
  assert.ok(selection, `${node.type}.${pinId}`);
  return selection;
}

test('从空白流程公开计算结果，传零、负数和默认输入在三种执行配置下一致', () => {
  const { project, graph, entry, addition } = fixture();
  const input = promoteBlueprintInput(project, blueprintInputSources(project, graph, addition)[1], '加数');
  const before = structuredClone(graph), originalVersion = project.schemaVersion;
  const { pin, writer } = promoteBlueprintOutput(project, source(project, graph, addition), ' 总分 ');
  assert.deepEqual(pin, blueprintPin(pin.id, '总分', 'output', 'number', 0));
  assert.equal(writer.type, 'setOutput'); assert.equal(writer.properties.outputId, pin.id);
  assert.equal(writer.pins.find(item => item.id === 'value')?.dataType, 'number');
  assert.deepEqual(graph.nodes.slice(0, -1), before.nodes); assert.deepEqual(graph.links.slice(0, -2), before.links);
  assert.deepEqual(graph.links.slice(-2).map(link => [link.fromNodeId, link.fromPinId, link.toNodeId, link.toPinId]),
    [[entry.id, 'exec', writer.id, 'exec_in'], [addition.id, 'result', writer.id, 'value']]);
  assert.equal(project.schemaVersion, originalVersion);
  const parsed = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(validateBlueprints(parsed).filter(issue => issue.severity === 'error'), []);
  for (const profile of ['preview-flow', 'godot-flow'] as const) {
    const program = lowerBlueprintGraph(parsed, parsed.blueprints[0], { profile });
    assert.deepEqual(program.diagnostics, []);
    for (const [value, expected] of [[undefined, 10], [0, 3], [-3, 0]] as const) {
      const result = createBlueprintIrVm(program).start(graph.id, value === undefined ? {} : { [input.pin.id]: value });
      assert.equal(result.status, 'completed', result.error?.message); assert.equal(result.outputs[pin.id], expected);
    }
  }
});

test('依次执行的最后一路在返回前写入，保留执行线标识和原有数据分流', () => {
  const { project, graph, entry, addition } = fixture('macro');
  const sequence = blueprintNodeDefaults('sequence'), write = blueprintNodeDefaults('setVariable'), end = blueprintNodeDefaults('return');
  project.variables.push({ id: 'score', name: '分数', type: 'number', initial: 0, persistent: false });
  write.properties.variableId = 'score'; graph.nodes.push(sequence, write, end); synchronizeBlueprintSignatures(project);
  wire(graph, entry, 'exec', sequence); wire(graph, sequence, 'then_0', write); wire(graph, addition, 'result', write, 'value'); wire(graph, sequence, 'then_1', end);
  const original = structuredClone(graph), last = original.links.at(-1)!;
  const { writer, pin } = promoteBlueprintOutput(project, source(project, graph, addition), '得分');
  assert.deepEqual(graph.nodes.slice(0, -1), original.nodes); assert.deepEqual(graph.links.slice(0, -3), original.links.slice(0, -1));
  assert.deepEqual(graph.links.at(-3), { ...last, toNodeId: writer.id });
  assert.equal(graph.links.at(-2)?.fromNodeId, writer.id); assert.equal(graph.links.at(-2)?.toNodeId, end.id);
  assert.equal(graph.links.filter(link => link.fromNodeId === addition.id).length, 2);
  const writes: unknown[] = [];
  const result = createBlueprintIrVm(lowerBlueprintGraph(project, graph), { writeState(scope, key, value) { writes.push([scope, key, value]); } }).start(graph.id);
  assert.equal(result.status, 'completed', result.error?.message); assert.deepEqual(writes, [['project', 'score', 10]]); assert.equal(result.outputs[pin.id], 10);
});

test('两个调用者的输入不变，用户节点输出可继续计算和再次公开，撤销重做同时恢复所有接口', () => {
  const { project, graph, addition } = fixture('macro');
  const input = promoteBlueprintInput(project, blueprintInputSources(project, graph, addition)[1], '加数');
  const caller = createBlueprintGraph('function', '合并得分'), first = blueprintNodeDefaults('callMacro'), second = blueprintNodeDefaults('callMacro');
  first.properties.graphId = graph.id; second.properties = { graphId: graph.id, [`arg_${input.pin.id}`]: 0 };
  caller.nodes.push(first, second); project.blueprints.push(caller); synchronizeBlueprintSignatures(project);
  wire(caller, caller.nodes[0], 'exec', first); wire(caller, first, 'exec_out', second);
  const choice = source(project, graph, addition);
  let permitted = false;
  const history = new ProjectEditHistory(project, { allow: () => permitted, reset() {} }, () => {});
  const create = () => history.commitUi('公开得分', draft => { assert.equal(promoteBlueprintOutput(draft, choice, '得分').callCount, 2); }, { separate: true });
  assert.equal(create(), false); assert.equal(history.canUndo, false);
  permitted = true; create();
  const saved = history.project;
  history.undo(); assert.deepEqual(history.project, project); assert.equal(history.canUndo, false);
  history.redo(); assert.deepEqual(history.project, saved);
  const loaded = projectSchema.parse(JSON.parse(JSON.stringify(history.project))), [child, outer] = loaded.blueprints;
  const [, left, right] = outer.nodes, resultPin = `out_${child.exposedOutputs[0].id}`;
  assert.deepEqual(left.pins, callablePins(child)); assert.deepEqual(right.pins, callablePins(child));
  assert.equal(right.properties[`arg_${input.pin.id}`], 0); assert.deepEqual(outer.links, caller.links);
  const sum = blueprintNodeDefaults('math'), write = blueprintNodeDefaults('setVariable');
  loaded.variables.push({ id: 'total', name: '合计', type: 'number', initial: 0, persistent: false });
  write.properties.variableId = 'total'; outer.nodes.push(sum, write); synchronizeBlueprintSignatures(loaded);
  wire(outer, right, 'exec_out', write); wire(outer, left, resultPin, sum, 'a'); wire(outer, right, resultPin, sum, 'b'); wire(outer, sum, 'result', write, 'value');
  const combined = promoteBlueprintOutput(loaded, source(loaded, outer, sum), '总分');
  const separate = promoteBlueprintOutput(loaded, source(loaded, outer, right, resultPin), '第二次');
  const context = previewActionContext(loaded);
  expandPreviewActions(loaded, [{ kind: 'blueprint', blueprintId: outer.id }], context);
  assert.equal(context.incomplete, false); assert.equal(context.variables.total, 13);
  const programs = loaded.blueprints.map(item => lowerBlueprintGraph(loaded, item, { profile: 'godot-flow' }));
  assert.deepEqual(programs.flatMap(program => program.diagnostics), []);
  const result = createBlueprintIrVm(programs, { writeState: () => true }).start(outer.id);
  assert.equal(result.status, 'completed', result.error?.message); assert.equal(result.outputs[combined.pin.id], 13); assert.equal(result.outputs[separate.pin.id], 3);
  const passage = loaded.nodes.find(node => node.kind === 'passage'); assert.ok(passage);
  passage.lines = [{ id: 'score_line', text: '已结算', actions: [{ kind: 'blueprint', blueprintId: outer.id }] }];
  const compiled = runGodotBlueprintLine(loaded, passage.id, 'score_line', outer.id);
  assert.equal(compiled.variables.total, 13);
  assert.deepEqual(compiled.outputs, { [combined.pin.id]: 13, [separate.pin.id]: 3 });
  const calls = compiled.entries.filter(item => item.kind === 'enter' && item.graphId === child.id);
  assert.deepEqual(calls.map(item => item.stack.at(-1)?.callNodeId), [left.id, right.id]);
});

test('开关、文字和当前变量作为独立结果，保持假值、空文字和写入时的状态', () => {
  const { project, graph, entry } = fixture();
  const compare = blueprintNodeDefaults('compare'), text = blueprintNodeDefaults('literal'), read = blueprintNodeDefaults('getVariable'), write = blueprintNodeDefaults('setVariable');
  compare.properties = { a: 2, b: 3, operator: 'eq' };
  project.variables.push({ id: 'score', name: '分数', type: 'number', initial: 1, persistent: false });
  read.properties.variableId = 'score'; write.properties = { variableId: 'score', value: 12 };
  graph.nodes.push(compare, text, read, write); synchronizeBlueprintSignatures(project); wire(graph, entry, 'exec', write);
  const flag = promoteBlueprintOutput(project, source(project, graph, compare), '是否相等');
  const label = promoteBlueprintOutput(project, source(project, graph, text, 'value'), '说明');
  const score = promoteBlueprintOutput(project, source(project, graph, read, 'value'), '结算');
  let stored: unknown = 1;
  const result = createBlueprintIrVm(lowerBlueprintGraph(project, graph), { readState: () => Number(stored), writeState(scope, key, value) { stored = value; } }).start(graph.id);
  assert.equal(result.status, 'completed', result.error?.message);
  assert.deepEqual({ ...result.outputs }, { [flag.pin.id]: false, [label.pin.id]: '', [score.pin.id]: 12 });
});

test('条件两路汇合后读取本次的变量，三种执行配置都只写一次，Godot 编译结果与预览一致', () => {
  const { project, graph, entry } = fixture('macro');
  const branch = blueprintNodeDefaults('branch'), yes = blueprintNodeDefaults('setVariable'), no = blueprintNodeDefaults('setVariable');
  const read = blueprintNodeDefaults('getVariable');
  graph.localVariables = [{ id: 'points', name: '得分', type: 'number', initial: 0 }];
  read.properties = { scope: 'call', variableId: 'points' };
  yes.properties = { ...read.properties, value: 15 }; no.properties = { ...read.properties, value: -5 };
  graph.nodes.push(branch, yes, no, read); synchronizeBlueprintSignatures(project);
  wire(graph, entry, 'exec', branch); wire(graph, branch, 'true', yes); wire(graph, branch, 'false', no);
  const flag = promoteBlueprintInput(project, blueprintInputSources(project, graph, branch)[0], '是否达标');
  const original = structuredClone(graph);
  const { pin, writer, writers } = promoteBlueprintOutput(project, source(project, graph, read, 'value'), '结算');
  assert.deepEqual(writers, [writer]); assert.deepEqual(graph.links.slice(0, -3), original.links);
  assert.deepEqual(graph.links.slice(-3).map(link => [link.fromNodeId, link.toNodeId, link.toPinId]),
    [[yes.id, writer.id, 'exec_in'], [no.id, writer.id, 'exec_in'], [read.id, writer.id, 'value']]);
  for (const profile of ['preview-flow', 'godot-flow'] as const) {
    const program = lowerBlueprintGraph(project, graph, { profile }); assert.deepEqual(program.diagnostics, []);
    for (const condition of [true, false]) {
      const result = createBlueprintIrVm(program).start(graph.id, { [flag.pin.id]: condition });
      assert.equal(result.status, 'completed', result.error?.message); assert.equal(result.outputs[pin.id], condition ? 15 : -5);
      assert.equal(result.debugPacket.entries.filter(item => item.kind === 'node' && item.nodeId === writer.id).length, 1);
    }
  }
  const caller = createBlueprintGraph('function', '结算调用'), call = blueprintNodeDefaults('callMacro'), record = blueprintNodeDefaults('setVariable');
  project.variables.push({ id: 'total', name: '合计', type: 'number', initial: 0, persistent: false });
  call.properties = { graphId: graph.id, [`arg_${flag.pin.id}`]: false }; record.properties.variableId = 'total';
  caller.nodes.push(call, record); project.blueprints.push(caller); synchronizeBlueprintSignatures(project);
  wire(caller, caller.nodes[0], 'exec', call); wire(caller, call, 'exec_out', record); wire(caller, call, `out_${pin.id}`, record, 'value');
  const passage = project.nodes.find(node => node.kind === 'passage'); assert.ok(passage);
  passage.lines = [{ id: 'result_line', text: '结算', actions: [{ kind: 'blueprint', blueprintId: caller.id }] }];
  const context = previewActionContext(project);
  expandPreviewActions(project, passage.lines[0].actions, context);
  assert.equal(context.incomplete, false); assert.equal(context.variables.total, -5);
  const compiled = runGodotBlueprintLine(project, passage.id, 'result_line', caller.id);
  assert.equal(compiled.variables.total, -5);
  assert.deepEqual(compiled.entries.filter(item => item.kind === 'write').map(item => [item.scope, item.variableId, item.value]),
    [['call', 'points', -5], ['project', 'total', -5]]);
});

test('多路分支的两个选项共用返回点，其他情况及另一返回点各写一次，撤销后恢复所有原线', () => {
  const { project, graph, entry, addition } = fixture();
  const branch = blueprintNodeDefaults('branch'), choice = blueprintNodeDefaults('switchValue');
  const first = blueprintNodeDefaults('return'), second = blueprintNodeDefaults('return');
  graph.nodes.push(branch, choice, first, second);
  wire(graph, entry, 'exec', branch); wire(graph, branch, 'true', choice); wire(graph, branch, 'false', first);
  wire(graph, choice, 'case_a', second); wire(graph, choice, 'case_b', second);
  const selected = source(project, graph, addition);
  assert.deepEqual(selected.plan?.groups.map(group => group.length), [2, 1, 1]);
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  history.commitUi('多路输出', draft => { promoteBlueprintOutput(draft, selected, '得分'); }, { separate: true });
  const saved = history.project;
  history.undo(); assert.deepEqual(history.project, project); assert.equal(history.canUndo, false);
  history.redo(); assert.deepEqual(history.project, saved);
  const loaded = projectSchema.parse(JSON.parse(JSON.stringify(saved))), current = loaded.blueprints[0];
  const writers = current.nodes.filter(node => node.type === 'setOutput'), outputId = current.exposedOutputs[0].id;
  assert.equal(writers.length, 3); assert.equal(current.links.length, graph.links.length + 6);
  assert.ok(writers.every(writer => writer.properties.outputId === outputId));
  for (const link of graph.links) {
    const after = current.links.find(item => item.id === link.id)!;
    if (![first.id, second.id].includes(link.toNodeId)) { assert.deepEqual(after, link); continue; }
    const writer = current.links.find(item => item.toNodeId === link.toNodeId)!.fromNodeId;
    assert.ok(writers.some(node => node.id === writer)); assert.deepEqual(after, { ...link, toNodeId: writer });
  }
  for (const [condition, key, target] of [[true, 'A', second], [true, 'B', second], [true, 'C', undefined], [false, 'A', first]] as const) {
    current.nodes.find(node => node.id === branch.id)!.properties.condition = condition;
    current.nodes.find(node => node.id === choice.id)!.properties.key = key;
    const program = lowerBlueprintGraph(loaded, current); assert.deepEqual(program.diagnostics, []);
    const result = createBlueprintIrVm(program).start(current.id);
    assert.equal(result.status, 'completed', result.error?.message); assert.equal(result.outputs[outputId], 10);
    const steps = result.debugPacket.entries.filter(item => item.kind === 'node');
    assert.equal(steps.filter(item => writers.some(node => node.id === item.nodeId)).length, 1);
    assert.deepEqual(steps.filter(item => item.nodeId === first.id || item.nodeId === second.id).map(item => item.nodeId), target ? [target.id] : []);
  }
});

test('计数循环嵌套依次执行，只在全部完成后读取一次，零次循环返回初始值', () => {
  const { project, graph, entry } = fixture();
  const sequence = blueprintNodeDefaults('sequence'), loop = blueprintNodeDefaults('forLoop'), start = blueprintNodeDefaults('setVariable');
  const read = blueprintNodeDefaults('getVariable'), write = blueprintNodeDefaults('setVariable');
  graph.localVariables = [{ id: 'last', name: '最终数值', type: 'number', initial: 0 }];
  read.properties = { variableId: 'last', scope: 'call' }; start.properties = { ...read.properties, value: -1 }; write.properties = { ...read.properties };
  graph.nodes.push(sequence, loop, read, start, write); synchronizeBlueprintSignatures(project);
  wire(graph, entry, 'exec', sequence); wire(graph, sequence, 'then_0', start); wire(graph, sequence, 'then_1', loop);
  wire(graph, loop, 'loop_body', write); wire(graph, loop, 'index', write, 'value');
  const range = promoteBlueprintInput(project, blueprintInputSources(project, graph, loop).find(item => item.pinId === 'last_index')!, '结束数');
  const selected = source(project, graph, read, 'value'); assert.equal(selected.plan?.hasLoop, true);
  const { pin, writer } = promoteBlueprintOutput(project, selected, '最终值');
  assert.deepEqual(graph.links.filter(link => link.toNodeId === writer.id).map(link => link.fromPinId), ['completed', 'value']);
  const program = lowerBlueprintGraph(project, graph); assert.deepEqual(program.diagnostics, []);
  for (const last of [-1, 0, 4]) {
    const result = createBlueprintIrVm(program).start(graph.id, { [range.pin.id]: last });
    assert.equal(result.status, 'completed', result.error?.message); assert.equal(result.outputs[pin.id], last);
    const steps = result.debugPacket.entries.filter(item => item.kind === 'node');
    assert.equal(steps.filter(item => item.nodeId === write.id).length, last + 1);
    assert.equal(steps.filter(item => item.nodeId === writer.id).length, 1);
  }
});

test('只接受每条路线必经的调用，分支共享下游时保留单一出口，拒绝间接读取遗漏的调用', () => {
  const { project, graph, entry, addition } = fixture();
  const target = createBlueprintGraph('macro', '基础分'), call = blueprintNodeDefaults('callMacro');
  target.exposedOutputs.push(blueprintPin('score', '分数', 'output', 'number', 20));
  call.properties.graphId = target.id;
  const branch = blueprintNodeDefaults('branch'), choice = blueprintNodeDefaults('switchValue');
  project.blueprints.push(target); graph.nodes.push(branch, choice, call); synchronizeBlueprintSignatures(project);
  wire(graph, entry, 'exec', branch); wire(graph, branch, 'true', choice); wire(graph, branch, 'false', call);
  wire(graph, choice, 'case_a', call); wire(graph, choice, 'case_b', call); wire(graph, call, 'out_score', addition, 'a');
  for (const selected of [source(project, graph, call, 'out_score'), source(project, graph, addition)]) {
    assert.match(selected.problem!, /每条路线/); assert.throws(() => promoteBlueprintOutput(project, selected, '结算'), /每条路线/);
  }
  wire(graph, choice, 'default', call);
  const { pin, writer } = promoteBlueprintOutput(project, source(project, graph, addition), '结算');
  assert.equal(graph.links.filter(link => link.toNodeId === writer.id && link.toPinId === 'exec_in').length, 1);
  const result = createBlueprintIrVm(project.blueprints.map(item => lowerBlueprintGraph(project, item))).start(graph.id);
  assert.equal(result.status, 'completed', result.error?.message); assert.equal(result.outputs[pin.id], 27);
});

test('循环体中的调用需要确定至少执行一次，循环范围变更时旧选择失效', () => {
  const { project, graph, entry } = fixture('macro');
  const target = createBlueprintGraph('function', '取值'), call = blueprintNodeDefaults('callFunction'), loop = blueprintNodeDefaults('forLoop');
  target.exposedOutputs.push(blueprintPin('answer', '答案', 'output', 'number', 6));
  call.properties.graphId = target.id; graph.nodes.push(loop, call); project.blueprints.push(target); synchronizeBlueprintSignatures(project);
  wire(graph, entry, 'exec', loop); wire(graph, loop, 'loop_body', call);
  const original = source(project, graph, call, 'out_answer'); assert.equal(original.problem, undefined);
  loop.properties.lastIndex = 1; assert.throws(() => promoteBlueprintOutput(project, original, '结果'), /变化/);
  loop.properties.lastIndex = -1; assert.match(source(project, graph, call, 'out_answer').problem!, /每条路线/);
  loop.properties.lastIndex = 0;
  const saved = structuredClone(project), copy = saved.blueprints[0];
  const { pin } = promoteBlueprintOutput(saved, source(saved, copy, copy.nodes.find(item => item.id === call.id)!, 'out_answer'), '结果');
  const result = createBlueprintIrVm(saved.blueprints.map(item => lowerBlueprintGraph(saved, item))).start(copy.id);
  assert.equal(result.status, 'completed', result.error?.message); assert.equal(result.outputs[pin.id], 6);
  promoteBlueprintInput(project, blueprintInputSources(project, graph, loop)[0], '起始数');
  assert.match(source(project, graph, call, 'out_answer').problem!, /每条路线/);
});

test('中间步骤共用尾端、失效控制节点和执行环不会留下部分改动', () => {
  for (const type of ['sequence', 'forLoop', 'branch', 'switchValue', 'cycle', 'gate'] as const) {
    const { project, graph, entry, addition } = fixture();
    const step = blueprintNodeDefaults(type === 'cycle' ? 'branch' : type);
    const tail = blueprintNodeDefaults('delay');
    graph.nodes.push(step, tail); wire(graph, entry, 'exec', step);
    if (type === 'sequence') { wire(graph, step, 'then_0', tail); wire(graph, step, 'then_1', tail); }
    if (type === 'forLoop') { wire(graph, step, 'loop_body', tail); wire(graph, step, 'completed', tail); }
    if (type === 'branch') step.pins = step.pins.filter(pin => pin.id !== 'false');
    if (type === 'switchValue') step.properties.cases = '失效';
    if (type === 'cycle') {
      wire(graph, step, 'true', tail);
      graph.links.push({ id: 'back', fromNodeId: tail.id, fromPinId: 'exec_out', toNodeId: step.id, toPinId: 'exec_in' });
    }
    const before = structuredClone(project), selected = source(project, graph, addition);
    assert.ok(selected.problem, type); assert.throws(() => promoteBlueprintOutput(project, selected, '结果')); assert.deepEqual(project, before);
  }
});

test('按实际出口和返回点预留节点及连线，任一位置超出画布时取消整次接线', () => {
  const { project, graph, entry, addition } = fixture();
  const branch = blueprintNodeDefaults('branch'), end = blueprintNodeDefaults('return');
  graph.nodes.push(branch, end); wire(graph, entry, 'exec', branch);
  const merged = source(project, graph, addition);
  assert.match(outputPromotionLimit({ ...graph, links: Array(2046).fill(graph.links[0]) }, merged)!, /2048/);
  assert.equal(outputPromotionLimit({ ...graph, links: Array(2045).fill(graph.links[0]) }, merged), undefined);
  wire(graph, branch, 'true', end);
  const split = source(project, graph, addition);
  assert.match(outputPromotionLimit({ ...graph, nodes: Array(511).fill(entry) }, split)!, /512/);
  assert.match(outputPromotionLimit({ ...graph, links: Array(2045).fill(graph.links[0]) }, split)!, /2048/);
  addition.x = Number.MAX_SAFE_INTEGER;
  const before = structuredClone(project);
  assert.throws(() => promoteBlueprintOutput(project, split, '得分'), /画布/); assert.deepEqual(project, before);
});

test('多入口和失效接线均不猜测写入位置', () => {
  for (const type of ['event', 'broken'] as const) {
    const { project, graph, entry, addition } = fixture();
    const step = blueprintNodeDefaults(type === 'broken' ? 'delay' : type); graph.nodes.push(step);
    if (type !== 'event') wire(graph, entry, 'exec', step);
    if (type === 'broken') graph.links[0].toNodeId = 'missing';
    const before = structuredClone(project), choice = source(project, graph, addition);
    assert.ok(choice.problem); assert.throws(() => promoteBlueprintOutput(project, choice, '结果')); assert.deepEqual(project, before);
  }
});

test('拒绝重新抽取随机数、未执行的调用、引用类型和特殊图', () => {
  const { project, graph, addition } = fixture();
  const random = blueprintNodeDefaults('random'), fixed = blueprintNodeDefaults('literal'), call = blueprintNodeDefaults('callFunction');
  const target = createBlueprintGraph('function', '另一个函数'); target.exposedOutputs.push(blueprintPin('score', '分数', 'output', 'number', 0));
  project.blueprints.push(target); call.properties.graphId = target.id;
  graph.nodes.push(random, fixed, call); synchronizeBlueprintSignatures(project);
  for (const type of ['asset', 'component', 'stageObject', 'uiObject', 'scene', 'story', 'character'] as const) {
    fixed.pins[0].dataType = type; assert.deepEqual(blueprintOutputSources(project, graph, fixed), []);
  }
  for (const other of [{ ...graph, kind: 'ui' as const }, { ...graph, uiPageId: 'main' }, { ...graph, timelineComponent: true }, { ...graph, visualComposition: true }]) {
    assert.deepEqual(blueprintOutputSources(project, other, addition), []);
  }
  assert.deepEqual(blueprintOutputSources(project, graph, random), []);
  for (const [node, output] of [[random, 'value'], [call, 'out_score']] as const) {
    wire(graph, node, output, addition, 'a');
    const before = structuredClone(project);
    assert.throws(() => promoteBlueprintOutput(project, source(project, graph, addition), '结果'), /无法确认/);
    assert.deepEqual(project, before);
  }
});

test('过期的来源和执行线、无效名称、容量上限均在改写工程前拦截', () => {
  const { project, graph, entry, addition } = fixture();
  graph.exposedOutputs.push(blueprintPin('old', '总分', 'output', 'number', 0));
  const original = source(project, graph, addition);
  const unchanged = (name: string, choice = original) => {
    const before = structuredClone(project);
    assert.throws(() => promoteBlueprintOutput(project, choice, name)); assert.deepEqual(project, before);
  };
  for (const name of [' ', ' 总分 ', '字'.repeat(121)]) unchanged(name);
  addition.properties.b = 0; unchanged('新结果'); addition.properties.b = 7;
  const end = blueprintNodeDefaults('return'); graph.nodes.push(end); wire(graph, entry, 'exec', end); unchanged('新结果');
  const latest = source(project, graph, addition);
  assert.match(outputPromotionLimit({ ...graph, links: Array(2047).fill(graph.links[0]) }, latest)!, /2048/);
  graph.exposedOutputs = Array.from({ length: maxBlueprintOutputs }, (_, index) => blueprintPin(`out_${index}`, `结果${index}`, 'output', 'string', ''));
  unchanged('新结果', latest);
});
