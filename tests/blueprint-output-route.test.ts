import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintEarlyReturnFixture } from '../scripts/lib/blueprint-early-return';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { blueprintOutputCoverage } from '../src/core/blueprint-output-route';
import { blueprintOutputRepair, blueprintOutputSources, promoteBlueprintOutput, repairBlueprintOutput } from '../src/core/blueprint-promote-output';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { createBlueprintIrVm } from '../src/core/blueprints/ir-vm';
import { lowerBlueprintGraph } from '../src/core/blueprints/lowering';
import { linePreviewSnapshot } from '../src/core/line-preview';
import { createProject, maxBlueprintOutputs, projectSchema, type BlueprintGraph, type BlueprintNode } from '../src/core/model';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { runGodotBlueprintLine } from './fixtures/godot-blueprint-line';

function wire(graph: BlueprintGraph, from: BlueprintNode, pin: string, to: BlueprintNode, input = 'exec_in') {
  assert.equal(connectBlueprintPins(graph, from.id, pin, to.id, input), undefined);
}

function fixture() {
  const project = createProject('输出位置'), graph = createBlueprintGraph('macro', '取得分数');
  const add = (type: BlueprintNode['type'], properties: BlueprintNode['properties'] = {}) => {
    const node = blueprintNodeDefaults(type, graph.nodes.length);
    Object.assign(node.properties, properties); graph.nodes.push(node);
    return node;
  };
  const entry = graph.nodes[0], value = add('math', { a: 2, b: 3 });
  project.blueprints = [graph];
  const source = (node = value) => blueprintOutputSources(project, graph, node)[0];
  return { project, graph, entry, value, add, source };
}

function removeNode(graph: BlueprintGraph, id: string) {
  graph.nodes = graph.nodes.filter(node => node.id !== id);
  graph.links = graph.links.filter(link => link.fromNodeId !== id && link.toNodeId !== id);
}

test('依次执行中直接返回或循环体必定返回时，保留返回入线标识，不改不可达的后续步骤', () => {
  for (const type of ['sequence', 'forLoop'] as const) {
    const { project, graph, entry, add, source } = fixture();
    const control = add(type), exit = add('return'), dead = add('delay');
    wire(graph, entry, 'exec', control);
    wire(graph, control, type === 'sequence' ? 'then_0' : 'loop_body', exit);
    wire(graph, control, type === 'sequence' ? 'then_1' : 'completed', dead);
    const original = structuredClone(graph.links), selected = source();
    assert.equal(selected.plan?.hasEarlyReturn, true);
    const { pin, writers, writer } = promoteBlueprintOutput(project, selected, '结果');
    assert.equal(writers.length, 1); assert.deepEqual(graph.links[1], { ...original[1], toNodeId: writer.id });
    assert.ok(graph.links.some(link => link.fromNodeId === writer.id && link.toNodeId === exit.id));
    assert.deepEqual(graph.links.find(link => link.toNodeId === dead.id), original[2]);
    assert.ok(!graph.links.some(link => link.fromNodeId === dead.id));
    const result = createBlueprintIrVm(lowerBlueprintGraph(project, graph)).start(graph.id);
    assert.equal(result.status, 'completed', result.error?.message); assert.equal(result.outputs[pin.id], 5);
    assert.equal(result.debugPacket.entries.some(item => item.nodeId === dead.id), false);
  }
});

test('在嵌套流程中找到目标立即返回，未命中或零次循环执行尾部，三种运行配置只写一次', () => {
  const { graph, output, cases, tail, remember, exit, earlyWriter, tailWriter } = createBlueprintEarlyReturnFixture();
  const project = createProject('嵌套提前返回'); project.blueprints = [graph];
  assert.deepEqual(validateBlueprints(project).filter(issue => issue.severity === 'error'), []);
  for (const profile of ['preview-flow', 'godot-flow'] as const) {
    const program = lowerBlueprintGraph(project, graph, { profile }); assert.deepEqual(program.diagnostics, []);
    for (const { inputs, returned, visits, expected } of cases) {
      const result = createBlueprintIrVm(program).start(graph.id, inputs);
      assert.equal(result.status, 'completed', result.error?.message); assert.equal(result.outputs[output.pin.id], expected);
      const steps = result.debugPacket.entries.filter(item => item.kind === 'node').map(item => item.nodeId);
      assert.equal(steps.filter(id => id === remember.id).length, visits.length);
      assert.deepEqual(steps.filter(id => [tail.id, earlyWriter.id, tailWriter.id, exit.id].includes(id!)),
        returned ? [earlyWriter.id, exit.id] : [tail.id, tailWriter.id]);
    }
  }
});

test('剧情预览和 Godot 编译的蓝图按调用顺序保存提前返回、未命中和零次循环的结果', () => {
  const { graph, output, cases } = createBlueprintEarlyReturnFixture();
  const project = createProject('蓝图查找'), caller = createBlueprintGraph('function', '收集结果');
  project.blueprints = [graph, caller];
  let last = caller.nodes[0];
  for (const { id, inputs } of cases) {
    project.variables.push({ id, type: 'number', name: id, initial: -999, persistent: false });
    const call = blueprintNodeDefaults('callFunction'), save = blueprintNodeDefaults('setVariable');
    call.properties = { graphId: graph.id, arg_count: inputs.count, arg_target: inputs.target }; save.properties.variableId = id;
    caller.nodes.push(call, save); synchronizeBlueprintSignatures(project);
    wire(caller, last, last.type === 'event' ? 'exec' : 'exec_out', call);
    wire(caller, call, 'exec_out', save); wire(caller, call, `out_${output.pin.id}`, save, 'value'); last = save;
  }
  const passage = project.nodes.find(node => node.kind === 'passage'); assert.ok(passage);
  passage.lines = [{ id: 'lookup', text: '查找结束', actions: [{ kind: 'blueprint', blueprintId: caller.id }] }];
  const { line, context } = linePreviewSnapshot(project, { nodeId: passage.id, lineId: 'lookup' });
  assert.equal(line?.id, 'lookup');
  assert.equal(context.incomplete, false);
  const { variables, entries } = runGodotBlueprintLine(project, passage.id, 'lookup', caller.id);
  const writes = entries.filter(item => item.kind === 'write' && item.graphId === caller.id);
  assert.deepEqual(writes.map(item => [item.scope, item.variableId, item.value]), cases.map(({ id, expected }) => ['project', id, expected]));
  for (const { id, expected } of cases) {
    assert.equal(context.variables[id], expected);
    assert.equal(variables[id], expected);
  }
});

test('提前返回与正常结束共用返回点，后续输出按实际返回点继续串接', () => {
  const { project, graph, entry, add, source } = fixture();
  const sequence = add('sequence'), branch = add('switchValue'), exit = add('return');
  wire(graph, entry, 'exec', sequence); wire(graph, sequence, 'then_0', branch);
  wire(graph, branch, 'case_a', exit); wire(graph, branch, 'case_b', exit); wire(graph, sequence, 'then_1', exit);
  const original = structuredClone(graph.links.filter(link => link.toNodeId === exit.id));
  const first = promoteBlueprintOutput(project, source(), '第一个'); assert.equal(first.writers.length, 1);
  for (const link of original) assert.deepEqual(graph.links.find(item => item.id === link.id), { ...link, toNodeId: first.writer.id });
  const second = promoteBlueprintOutput(project, source(), '第二个'); assert.equal(second.writers.length, 1);
  assert.equal(graph.links.find(link => link.fromNodeId === first.writer.id)?.toNodeId, second.writer.id);
  for (const key of ['A', 'B', '未知']) {
    branch.properties.key = key;
    const result = createBlueprintIrVm(lowerBlueprintGraph(project, graph)).start(graph.id);
    assert.equal(result.status, 'completed', result.error?.message);
    assert.deepEqual({ ...result.outputs }, { [first.pin.id]: 5, [second.pin.id]: 5 });
  }
});

test('必经调用分别证明提前返回与继续路线，不能把后续调用结果拿给提前返回', () => {
  const { project, graph, entry, add, source, value } = fixture();
  const target = createBlueprintGraph('function', '基础分'); project.blueprints.push(target);
  target.exposedOutputs.push(blueprintPin('base', '基础分', 'output', 'number', 8));
  const sequence = add('sequence'), branch = add('branch'), exit = add('return'), call = add('callFunction', { graphId: target.id });
  synchronizeBlueprintSignatures(project);
  wire(graph, entry, 'exec', sequence); wire(graph, sequence, 'then_0', branch); wire(graph, branch, 'true', exit);
  wire(graph, sequence, 'then_1', call); wire(graph, call, 'out_base', value, 'a');
  assert.match(source().problem!, /提前返回/); assert.match(source(call).problem!, /基础分/);
  graph.links = graph.links.filter(link => link.toNodeId !== call.id);
  wire(graph, entry, 'exec', call); wire(graph, call, 'exec_out', sequence);
  assert.equal(source().problem, undefined);
  const { pin, writers } = promoteBlueprintOutput(project, source(), '总分'); assert.equal(writers.length, 2);
  for (const condition of [true, false]) {
    branch.properties.condition = condition;
    const result = createBlueprintIrVm(project.blueprints.map(item => lowerBlueprintGraph(project, item))).start(graph.id);
    assert.equal(result.status, 'completed', result.error?.message); assert.equal(result.outputs[pin.id], 11);
  }
});

test('固定零次循环省略不可达写入，改动范围后定位新增缺口，旧的补齐请求不能覆盖新数据', () => {
  const { project, graph, entry, add, source, value } = fixture();
  const loop = add('forLoop', { firstIndex: 1, lastIndex: 0 }), branch = add('branch'), exit = add('return');
  wire(graph, entry, 'exec', loop); wire(graph, loop, 'loop_body', branch); wire(graph, branch, 'true', exit);
  const original = structuredClone(graph.links.at(-1)!);
  const { pin, writer } = promoteBlueprintOutput(project, source(), '得分');
  assert.equal(graph.links.find(link => link.toNodeId === writer.id && link.toPinId === 'exec_in')?.fromPinId, 'completed');
  assert.equal(blueprintOutputCoverage(graph, pin.id).gap, undefined);
  loop.properties.lastIndex = 2;
  const coverage = blueprintOutputCoverage(graph, pin.id); assert.equal(coverage.gap?.nodeId, branch.id); assert.equal(coverage.gap?.beforeReturn?.id, original.id);
  const repair = blueprintOutputRepair(project, graph, pin.id); assert.ok(repair);
  value.properties.b = 9;
  const snapshot = structuredClone(project);
  assert.throws(() => repairBlueprintOutput(project, repair), /变化/); assert.deepEqual(project, snapshot);
  const latest = blueprintOutputRepair(project, graph, pin.id); assert.ok(latest);
  const repaired = repairBlueprintOutput(project, latest); assert.equal(repaired.writers.length, 1);
  assert.deepEqual(graph.links.find(link => link.id === original.id), { ...original, toNodeId: repaired.writers[0].id });
  assert.equal(blueprintOutputCoverage(graph, pin.id).gap, undefined);
  assert.equal(blueprintOutputRepair(project, graph, pin.id), undefined);
});

test('同一节点的两个未写入出口可分别定位，共用的结束位置不会重复列出', () => {
  const { project, graph, entry, add, source } = fixture();
  const branch = add('branch'); wire(graph, entry, 'exec', branch);
  const { pin, writer } = promoteBlueprintOutput(project, source(), '分数');
  assert.deepEqual(blueprintOutputCoverage(graph, pin.id).gaps, []);
  removeNode(graph, writer.id);
  const missing = blueprintOutputCoverage(graph, pin.id);
  assert.deepEqual(missing.gaps.map(item => [item.nodeId, item.pinId]), [[branch.id, 'true'], [branch.id, 'false']]);
  assert.equal(missing.repairPlan, undefined);
  const common = add('delay'); wire(graph, branch, 'true', common); wire(graph, branch, 'false', common);
  const shared = blueprintOutputCoverage(graph, pin.id);
  assert.deepEqual(shared.gaps.map(item => item.nodeId), [common.id]);
});

test('补齐多个缺口使用同一接口并可一步撤销，保留调用者、旧输出和已有连线', () => {
  const { project, graph, entry, add, source } = fixture();
  const branch = add('switchValue'), exit = add('return');
  wire(graph, entry, 'exec', branch); wire(graph, branch, 'case_a', exit);
  const { pin, writers } = promoteBlueprintOutput(project, source(), '计算结果');
  removeNode(graph, writers[1].id);
  const other = add('return'); wire(graph, branch, 'case_b', other);
  const caller = createBlueprintGraph('function', '使用结果'), call = blueprintNodeDefaults('callMacro');
  call.properties.graphId = graph.id; caller.nodes.push(call); project.blueprints.push(caller);
  while (graph.exposedOutputs.length < maxBlueprintOutputs) {
    const id = `output_${graph.exposedOutputs.length}`; graph.exposedOutputs.push(blueprintPin(id, id, 'output', 'number', 0));
  }
  synchronizeBlueprintSignatures(project); wire(caller, caller.nodes[0], 'exec', call);
  const request = blueprintOutputRepair(project, graph, pin.id); assert.ok(request); assert.equal(request.plan.groups.length, 2);
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  let notice: ReturnType<typeof repairBlueprintOutput> | undefined;
  history.commitUi('补齐输出', draft => { notice = repairBlueprintOutput(draft, request); }, { separate: true });
  assert.ok(notice); assert.equal(notice.writers.length, 2); assert.equal(notice.pin.id, pin.id);
  const updated = history.project, repaired = updated.blueprints[0];
  assert.deepEqual(updated.blueprints[1], caller); assert.deepEqual(repaired.exposedOutputs, graph.exposedOutputs);
  assert.deepEqual(repaired.nodes.slice(0, graph.nodes.length), graph.nodes);
  assert.deepEqual(repaired.links.slice(0, -5), graph.links.slice(0, -1));
  assert.equal(blueprintOutputCoverage(repaired, pin.id).gap, undefined);
  history.undo(); assert.deepEqual(history.project, project); assert.equal(history.canUndo, false);
  history.redo(); assert.deepEqual(history.project, updated);
  const loaded = projectSchema.parse(JSON.parse(JSON.stringify(updated)));
  assert.equal(blueprintOutputCoverage(loaded.blueprints[0], pin.id).gap, undefined);
});

test('顺序流程、循环和共用下游中已有写入和缺口可能抵达同一出口时，不自动覆盖', () => {
  for (const kind of ['sequence', 'forLoop', 'shared'] as const) {
    const { project, graph, entry, add, value } = fixture();
    const pin = blueprintPin('answer', '答案', 'output', 'number', 0); graph.exposedOutputs.push(pin);
    const branch = add('branch'), writer = add('setOutput', { outputId: pin.id }), tail = add('delay');
    synchronizeBlueprintSignatures(project); wire(graph, value, 'result', writer, 'value'); wire(graph, branch, 'true', writer);
    if (kind === 'shared') {
      wire(graph, entry, 'exec', branch); wire(graph, branch, 'false', tail); wire(graph, writer, 'exec_out', tail);
    } else {
      const control = add(kind); wire(graph, entry, 'exec', control);
      wire(graph, control, kind === 'sequence' ? 'then_0' : 'loop_body', branch);
      wire(graph, control, kind === 'sequence' ? 'then_1' : 'completed', tail);
    }
    const coverage = blueprintOutputCoverage(graph, pin.id);
    assert.equal(coverage.gap?.nodeId, tail.id); assert.equal(coverage.repairPlan, undefined);
    assert.equal(blueprintOutputRepair(project, graph, pin.id), undefined);
  }
});

test('循环第一轮可以早退，后续轮次可能已有写入时，不替换提前返回前的结果', () => {
  const { project, graph, entry, add, value } = fixture();
  const pin = blueprintPin('answer', '答案', 'output', 'number', 0); graph.exposedOutputs.push(pin);
  const loop = add('forLoop', { firstIndex: 1, lastIndex: 2 }), branch = add('branch'), exit = add('return');
  const writer = add('setOutput', { outputId: pin.id }); synchronizeBlueprintSignatures(project);
  wire(graph, entry, 'exec', loop); wire(graph, loop, 'loop_body', branch); wire(graph, branch, 'true', exit);
  wire(graph, branch, 'false', writer); wire(graph, value, 'result', writer, 'value');
  assert.equal(blueprintOutputCoverage(graph, pin.id).gap?.nodeId, branch.id);
  assert.equal(blueprintOutputRepair(project, graph, pin.id), undefined);
  loop.properties.lastIndex = 1;
  assert.equal(blueprintOutputRepair(project, graph, pin.id)?.plan.groups.length, 1);
});

test('已有写入来源分歧、未接线或不属于入口时仅报告缺口，不能猜测要沿用的值', () => {
  const { project, graph, entry, add, value } = fixture();
  const pin = blueprintPin('answer', '答案', 'output', 'number', 0); graph.exposedOutputs.push(pin);
  const branch = add('switchValue'), left = add('setOutput', { outputId: pin.id }), right = add('setOutput', { outputId: pin.id });
  const other = add('math'); synchronizeBlueprintSignatures(project); wire(graph, entry, 'exec', branch);
  wire(graph, branch, 'case_a', left); wire(graph, value, 'result', left, 'value');
  assert.equal(blueprintOutputRepair(project, graph, pin.id), undefined);
  wire(graph, branch, 'case_b', right); assert.equal(blueprintOutputRepair(project, graph, pin.id), undefined);
  wire(graph, other, 'result', right, 'value'); assert.equal(blueprintOutputRepair(project, graph, pin.id), undefined);
  assert.equal(blueprintOutputCoverage(graph, pin.id).gap?.pinId, 'default');
  wire(graph, value, 'result', right, 'value'); assert.ok(blueprintOutputRepair(project, graph, pin.id));
});
