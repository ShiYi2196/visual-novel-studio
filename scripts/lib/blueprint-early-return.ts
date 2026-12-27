import assert from 'node:assert/strict';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createBlueprintInputReader } from '../../src/core/blueprint-input-reader';
import { blueprintOutputSources, promoteBlueprintOutput } from '../../src/core/blueprint-promote-output';
import { createProject, type BlueprintNode } from '../../src/core/model';

export function createBlueprintEarlyReturnFixture() {
  const project = createProject('循环提前返回验收');
  const graph = createBlueprintGraph('function', '查找指定计数');
  graph.id = 'bp_early_return';
  const state = { scope: 'call', variableId: 'current_index' };
  graph.localVariables = [{ id: state.variableId, name: '本次计数', type: 'number', initial: 0 }];
  const count = blueprintPin('count', '循环次数', 'input', 'number', 4);
  const target = blueprintPin('target', '查找值', 'input', 'number', 2);
  graph.exposedInputs.push(count, target);
  const limit = createBlueprintInputReader(count), wanted = createBlueprintInputReader(target);
  const entry = graph.nodes[0], sequence = blueprintNodeDefaults('sequence'), loop = blueprintNodeDefaults('forLoop');
  const remember = blueprintNodeDefaults('setVariable'), read = blueprintNodeDefaults('getVariable');
  const compare = blueprintNodeDefaults('compare'), branch = blueprintNodeDefaults('branch'), exit = blueprintNodeDefaults('return');
  const tail = blueprintNodeDefaults('setVariable');
  loop.properties.firstIndex = 1;
  remember.properties = { ...state };
  read.properties = { ...state };
  compare.properties.operator = 'eq';
  tail.properties = { ...state, value: -1 };
  graph.nodes.push(sequence, limit, loop, remember, read, wanted, compare, branch, exit, tail);
  project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
  const wire = (from: BlueprintNode, output: string, to: BlueprintNode, input = 'exec_in') => {
    assert.equal(connectBlueprintPins(graph, from.id, output, to.id, input), undefined);
  };
  wire(entry, 'exec', sequence);
  wire(sequence, 'then_0', loop);
  wire(limit, 'value', loop, 'last_index');
  wire(loop, 'loop_body', remember);
  wire(loop, 'index', remember, 'value');
  wire(remember, 'exec_out', branch);
  wire(read, 'value', compare, 'a');
  wire(wanted, 'value', compare, 'b');
  wire(compare, 'result', branch, 'condition');
  wire(branch, 'true', exit);
  wire(sequence, 'then_1', tail);

  const source = blueprintOutputSources(project, graph, read).find(item => item.pinId === 'value');
  assert.ok(source);
  const output = promoteBlueprintOutput(project, source, '查找结果');
  assert.equal(output.writers.length, 2);
  assert.equal(output.writer.id, output.writers[0].id);
  const writerAfter = (node: BlueprintNode, pinId: string) => {
    const link = graph.links.find(item => item.fromNodeId === node.id && item.fromPinId === pinId);
    const writer = output.writers.find(item => item.id === link?.toNodeId);
    assert.ok(writer && writer.type === 'setOutput' && writer.properties.outputId === output.pin.id);
    return writer;
  };
  const earlyWriter = writerAfter(branch, 'true'), tailWriter = writerAfter(tail, 'exec_out');
  assert.notEqual(earlyWriter.id, tailWriter.id);
  assert.ok(graph.links.some(link => link.fromNodeId === earlyWriter.id && link.toNodeId === exit.id));
  const cases = [
    { id: 'hit', inputs: { count: 4, target: 2 }, visits: [1, 2], returned: true, expected: 2 },
    { id: 'miss', inputs: { count: 3, target: 4 }, visits: [1, 2, 3], returned: false, expected: -1 },
    { id: 'empty', inputs: { count: 0, target: 2 }, visits: [], returned: false, expected: -1 },
  ] as const;
  return { graph, entry, sequence, loop, remember, branch, exit, tail, output, earlyWriter, tailWriter, cases };
}
