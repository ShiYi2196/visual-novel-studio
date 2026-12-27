import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { projectSchema, type BlueprintGraph, type BlueprintNode, type Project } from '../src/core/model';
import { blueprintNodeDefaults, blueprintPin, callablePins, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins } from '../src/core/blueprint';
import { createBlueprintInputReader } from '../src/core/blueprint-input-reader';
import { blueprintInputSources, promoteBlueprintInput } from '../src/core/blueprint-promote-input';
import { blueprintOutputSources, promoteBlueprintOutput } from '../src/core/blueprint-promote-output';
import { BlueprintTraceRecorder, type BlueprintTraceEntry } from '../src/core/blueprint-trace';
import { blueprintWireInsertTarget, insertBlueprintNodeOnWire } from '../src/core/blueprint-wire-insert';
import { actionTiming } from '../src/core/performance-timing';
import { previewActionContext, previewActionRunner } from '../src/core/preview-actions';
import { readFlowStageCommand } from '../src/core/blueprints/flow-stage-effects';
import type { IrValue, LoweredBlueprintGraph } from '../src/core/blueprints/ir';
import { createBlueprintIrVm } from '../src/core/blueprints/ir-vm';
import { lowerBlueprintGraph } from '../src/core/blueprints/lowering';
import { isFlowStageNode } from '../src/core/blueprints/stage-flow-contracts';
import { createGodotSession, godotExecutable, type GodotSession } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';
import { createBlueprintEarlyReturnFixture } from './lib/blueprint-early-return';
import { addTrialRounds } from './lib/blueprint-trial-rounds';
import { prepareBlueprintTrial } from '../src/core/blueprint-trial-contract';
import { runBlueprintTrial } from '../src/core/blueprint-trial';

const template = path.resolve('resources/templates/aihong');
const calls = [
  { passage: 'opening', graphId: 'ai_bp_banquet' },
  { passage: 'ai_memory', graphId: 'ai_bp_memory' },
  { passage: 'ai_city', graphId: 'ai_bp_city' },
  { passage: 'ai_right_room', graphId: 'ai_bp_caution' },
  { passage: 'ai_bad_prelude', graphId: 'ai_bp_end' },
];
type Book = Pick<ReturnType<typeof compileGodotStory>['book'], 'programs' | 'variables'>;
type Segment = {
  nodes: string[];
  writes: IrValue[];
  branches: { nodeId: string; pinId: string; value: boolean }[];
  callReads: { nodeId: string; pinId: string; value: IrValue }[];
  outputs?: Readonly<Record<string, IrValue>>;
  effects: { id: string; args: readonly IrValue[]; scope: string }[];
  wait: { source: 'time' | 'showBackground'; seconds: number } | null;
};
type Runs = Record<string, Segment[]>;

function wire(graph: BlueprintGraph, from: BlueprintNode, output: string, to: BlueprintNode, input = 'exec_in') {
  assert.equal(connectBlueprintPins(graph, from.id, output, to.id, input), undefined);
}

function macroCall(target: BlueprintGraph) {
  const node = blueprintNodeDefaults('callMacro');
  node.properties.graphId = target.id;
  node.pins = callablePins(target);
  return node;
}

function addMacroExample(project: Project, graph: BlueprintGraph) {
  const shift = createBlueprintGraph('macro', '谨慎等级偏移'), delta = createBlueprintGraph('macro', '谨慎等级差值');
  shift.id = 'ai_bp_shift';
  delta.id = 'ai_bp_delta';
  const addition = blueprintNodeDefaults('math');
  Object.assign(addition.properties, { a: 2, b: 4 });
  shift.nodes.push(addition);
  const level = blueprintPin('level', '谨慎等级', 'input', 'number', 2);
  delta.exposedInputs.push(level);
  const reader = createBlueprintInputReader(level), first = macroCall(shift), second = macroCall(shift);
  const subtract = blueprintNodeDefaults('math');
  subtract.id = 'ai_bp_delta_subtract';
  subtract.properties.operation = 'subtract';
  delta.nodes.push(reader, first, second, subtract);
  project.blueprints.push(shift, delta);
  wire(delta, delta.nodes[0], 'exec', first, 'exec_in');
  wire(delta, first, 'exec_out', second, 'exec_in');

  const source = blueprintOutputSources(project, shift, addition).find(item => item.pinId === 'result');
  assert.ok(source);
  const shifted = promoteBlueprintOutput(project, source, '偏移后等级');
  assert.equal(shifted.callCount, 2);
  const input = blueprintInputSources(project, shift, addition).find(item => item.pinId === 'a');
  assert.ok(input);
  const amount = promoteBlueprintInput(project, input, '原始等级');
  assert.equal(amount.callCount, 2);
  wire(delta, reader, 'value', first, `arg_${amount.pin.id}`);
  second.properties[`arg_${amount.pin.id}`] = -.5;
  wire(delta, first, `out_${shifted.pin.id}`, subtract, 'a');
  wire(delta, second, `out_${shifted.pin.id}`, subtract, 'b');

  const entry = graph.links.find(link => link.fromNodeId === 'ai_bp_wire_entry' && link.fromPinId === 'exec');
  const rounded = graph.nodes.find(node => node.type === 'round');
  const compare = graph.nodes.find(node => node.id === 'ai_bp_wire_compare');
  assert.ok(entry && rounded && compare);
  const { node: call } = insertBlueprintNodeOnWire(project, graph, blueprintWireInsertTarget(graph, entry), macroCall(delta));
  wire(graph, rounded, 'result', call, `arg_${level.id}`);
  const difference = blueprintOutputSources(project, delta, subtract).find(item => item.pinId === 'result');
  assert.ok(difference);
  const result = promoteBlueprintOutput(project, difference, '等级差值');
  assert.equal(result.callCount, 1);
  wire(graph, call, `out_${result.pin.id}`, compare, 'a');

  const fast = graph.nodes.find(node => node.id === 'ai_bp_wire_fast');
  const fastReturn = blueprintNodeDefaults('return');
  assert.ok(fast);
  graph.nodes.push(fastReturn);
  wire(graph, fast, 'exec_out', fastReturn);
  const returned = blueprintOutputSources(project, graph, call).find(item => item.pinId === `out_${result.pin.id}`);
  assert.ok(returned);
  const resumed = promoteBlueprintOutput(project, returned, '停顿后的等级差值');
  assert.equal(resumed.writers.length, 2);
  assert.equal(resumed.writer.id, resumed.writers[0].id);
  return { shiftId: shift.id, deltaId: delta.id, shifted, result, resumed, fastReturnId: fastReturn.id };
}

function addWireExample(project: Project) {
  const original = project.blueprints.find(graph => graph.id === 'ai_bp_caution');
  assert.ok(original);
  const graph = structuredClone(original);
  const renamed = (id: string) => id.replace('ai_bp_caution', 'ai_bp_wire');
  graph.id = renamed(graph.id);
  graph.name = '数据线运算验收';
  for (const node of graph.nodes) node.id = renamed(node.id);
  for (const link of graph.links) {
    link.id = renamed(link.id);
    link.fromNodeId = renamed(link.fromNodeId);
    link.toNodeId = renamed(link.toNodeId);
  }
  project.blueprints.push(graph);
  for (const type of ['math', 'round'] as const) {
    const link = graph.links.find(item => item.toNodeId === 'ai_bp_wire_compare' && item.toPinId === 'a');
    assert.ok(link);
    const node = blueprintNodeDefaults(type);
    if (type === 'math') node.properties.b = .6;
    insertBlueprintNodeOnWire(project, graph, blueprintWireInsertTarget(graph, link), node);
  }
  const addition = graph.nodes.find(node => node.type === 'math');
  assert.ok(addition);
  const source = blueprintInputSources(project, graph, addition).find(item => item.pinId === 'b');
  assert.ok(source);
  const { pin } = promoteBlueprintInput(project, source, '谨慎值加成');
  assert.equal(pin.defaultValue, .6);
  return { graphId: graph.id, inputId: pin.id, ...addMacroExample(project, graph) };
}

function addPatrolExample(project: Project) {
  const graph = createBlueprintGraph('function', '按谨慎值巡查计分');
  graph.id = 'ai_bp_patrol';
  graph.localVariables = [{ id: 'patrol_score', name: '本次巡查分数', type: 'number', initial: 0 }];
  const entry = graph.nodes[0], caution = blueprintNodeDefaults('getVariable'), loop = blueprintNodeDefaults('forLoop');
  caution.properties.variableId = 'ai_caution';
  loop.properties.firstIndex = 1;
  const read = blueprintNodeDefaults('getVariable'), add = blueprintNodeDefaults('math'), accumulate = blueprintNodeDefaults('setVariable');
  const compare = blueprintNodeDefaults('compare'), branch = blueprintNodeDefaults('branch'), bonus = blueprintNodeDefaults('math');
  const award = blueprintNodeDefaults('setVariable'), empty = blueprintNodeDefaults('setVariable');
  compare.properties = { operator: 'gt', b: 0 };
  bonus.properties.b = 10;
  empty.properties.value = -1;
  for (const node of [read, accumulate, award, empty]) Object.assign(node.properties, { scope: 'call', variableId: 'patrol_score' });
  graph.nodes.push(caution, loop, read, add, accumulate, compare, branch, bonus, award, empty);
  project.blueprints.push(graph);
  for (const node of [caution, read, accumulate, award, empty]) synchronizeBlueprintNodeValuePins(project, graph, node);
  wire(graph, entry, 'exec', loop);
  wire(graph, caution, 'value', loop, 'last_index');
  wire(graph, loop, 'loop_body', accumulate);
  wire(graph, read, 'value', add, 'a');
  wire(graph, loop, 'index', add, 'b');
  wire(graph, add, 'result', accumulate, 'value');
  wire(graph, loop, 'completed', branch);
  wire(graph, read, 'value', compare, 'a');
  wire(graph, compare, 'result', branch, 'condition');
  wire(graph, branch, 'true', award);
  wire(graph, read, 'value', bonus, 'a');
  wire(graph, bonus, 'result', award, 'value');
  wire(graph, branch, 'false', empty);
  const source = blueprintOutputSources(project, graph, read).find(item => item.pinId === 'value');
  assert.ok(source);
  const score = promoteBlueprintOutput(project, source, '巡查得分');
  assert.deepEqual(score.writers.map(node => node.id), [score.writer.id]);
  return { graphId: graph.id, entry, loop, accumulate, branch, award, empty, score };
}

async function prepareStory(session: GodotSession) {
  const copy = path.join(session.root, 'project.vns.json');
  await fs.copyFile(path.join(template, 'project.vns.json'), copy, constants.COPYFILE_EXCL);
  const source = projectSchema.parse(JSON.parse(await fs.readFile(copy, 'utf8')));
  assert.equal(source.id, 'project_aihong_ui_template');
  const nodes = calls.map(({ passage, graphId }, index) => {
    const node = source.nodes.find(item => item.id === passage);
    assert.ok(node?.kind === 'passage', `找不到剧情段落 ${passage}`);
    const line = node.lines[0];
    assert.ok(line?.actions.some(action => action.kind === 'blueprint' && action.blueprintId === graphId), `${passage} 首句缺少 ${graphId}`);
    return { ...node, lines: [line], next: calls[index + 1]?.passage };
  });
  const project: Project = { ...source, entryId: nodes[0].id, nodes };
  const example = addWireExample(project);
  const patrol = addPatrolExample(project);
  const early = createBlueprintEarlyReturnFixture();
  project.blueprints.push(early.graph);
  const trial = addTrialRounds(project, true);
  const { graphId: exampleId, inputId, shiftId, deltaId } = example;
  nodes[0].lines[0].actions.push({ kind: 'blueprint', blueprintId: exampleId });
  nodes[1].lines[0].actions.push({ kind: 'blueprint', blueprintId: exampleId, inputs: { [inputId]: 0 } });
  nodes[2].lines[0].actions.push({ kind: 'blueprint', blueprintId: patrol.graphId });
  for (const { inputs } of early.cases) {
    nodes[3].lines[0].actions.push({ kind: 'blueprint', blueprintId: early.graph.id, inputs });
  }
  nodes[3].lines[0].actions.push({ kind: 'blueprint', blueprintId: trial.rounds.id });
  const graphIds = [...calls.map(call => call.graphId), exampleId, shiftId, deltaId, patrol.graphId, early.graph.id, trial.rounds.id, trial.check.id];
  const expected = referenceRuns(project, graphIds, example, patrol, early);
  const story = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  assert.deepEqual(await session.prepare(path.resolve('resources'), project, template, story, new AbortController().signal), []);
  const book: Book = JSON.parse(await fs.readFile(session.book, 'utf8'));
  assert.deepEqual(Object.keys(book.programs).sort(), graphIds.sort());
  assert.equal(book.variables.ai_caution, 0);
  assert.deepEqual(book.programs[exampleId].inputDefaults, { [inputId]: .6 });
  return { project, expected, example, patrol, early, trial };
}

function segment(): Segment {
  return { nodes: [], writes: [], branches: [], callReads: [], effects: [], wait: null };
}

function recordTrace(current: Segment, { kind, nodeId, pinId, sourcePinId, value }: BlueprintTraceEntry) {
  if (kind === 'event' || kind === 'node') {
    assert.ok(nodeId);
    current.nodes.push(nodeId);
  } else if (kind === 'write') {
    assert.ok(value !== undefined);
    current.writes.push(value);
  } else if (kind === 'branch') {
    assert.ok(nodeId && pinId && typeof value === 'boolean');
    current.branches.push({ nodeId, pinId, value });
  } else if (kind === 'input' && sourcePinId?.startsWith('out_')) {
    assert.ok(nodeId && pinId && value !== undefined);
    current.callReads.push({ nodeId, pinId, value });
  }
}

function runStageReference(project: Project, graphId: string) {
  const context = previewActionContext(project);
  const trace = new BlueprintTraceRecorder();
  context.trace = trace;
  context.yieldStageActions = true;
  const runner = previewActionRunner(project, [{ kind: 'blueprint', blueprintId: graphId }], context);
  const segments: Segment[] = [];
  let current = segment(), recorded = 0;
  for (let turn = 0; turn < 32; turn++) {
    const request = runner.iterator.next();
    const { entries, dropped } = trace.snapshot();
    assert.equal(dropped, 0, `${graphId} 预演轨迹不完整`);
    for (const entry of entries.slice(recorded)) recordTrace(current, entry);
    recorded = entries.length;
    assert.ok(!runner.failed() && !context.incomplete, `${graphId} 预演失败 ${runner.failureReason()}`);
    if (request.done) {
      current.outputs = runner.outputs(graphId);
      return [...segments, current];
    }
    assert.ok(request.value.kind === 'stage');
    const { action } = request.value;
    const { duration, wait } = actionTiming(action);
    if (action.kind === 'background') {
      current.effects.push({ id: 'showBackground', args: [action.assetId, action.duration ?? duration, wait], scope: action.transition });
    } else if (action.kind === 'music' || action.kind === 'stopMusic') {
      const scope = (action.track ?? 1) === 1 ? 'music' : `music:${action.track}`;
      current.effects.push(action.kind === 'music' ? { id: 'playMusic', args: [action.assetId, action.loop, action.fade], scope }
        : { id: 'stopMusic', args: [action.fade], scope });
    } else assert.equal(action.kind, 'pause', `${graphId} 出现未覆盖的舞台动作`);
    if (wait && duration > 0) {
      current.wait = { source: action.kind === 'background' ? 'showBackground' : 'time', seconds: duration };
      segments.push(current);
      current = segment();
    }
  }
  assert.fail(`${graphId} 舞台交接次数超限`);
}

function runTypeScript(project: Project, programs: LoweredBlueprintGraph[], graphId: string, caution: number, inputs: Record<string, IrValue> = {}) {
  const { variables } = previewActionContext(project);
  variables.ai_caution = caution;
  const segments: Segment[] = [];
  let current = segment();
  const machine = createBlueprintIrVm(programs, {
    readState(scope, key) {
      assert.ok(scope === 'project' || scope === 'player');
      return variables[key];
    },
    onDebugPacket(packet) {
      for (const entry of packet.entries) recordTrace(current, entry);
    },
  });
  let result = machine.start(graphId, inputs);
  while (segments.length < 32) {
    segments.push(current);
    if (result.status === 'completed') {
      current.outputs = result.outputs;
      return segments;
    }
    assert.equal(result.status, 'waiting', `${graphId} 执行异常 ${result.error?.message ?? result.status}`);
    const wait = result.continuation.waitingOn;
    assert.ok(wait?.kind === 'time' && typeof wait.untilElapsed === 'number');
    current.wait = { source: 'time', seconds: wait.untilElapsed };
    current = segment();
    result = machine.resume(result.continuation);
  }
  assert.fail(`${graphId} 等待次数超限`);
}

function referenceRuns(project: Project, graphIds: string[], example: ReturnType<typeof addWireExample>,
  patrol: ReturnType<typeof addPatrolExample>, early: ReturnType<typeof createBlueprintEarlyReturnFixture>) {
  const expected: Runs = {};
  const programs: LoweredBlueprintGraph[] = [];
  for (const graphId of graphIds) {
    const graph = project.blueprints.find(item => item.id === graphId);
    assert.ok(graph, `缺少参考蓝图 ${graphId}`);
    if (graph.nodes.some(node => isFlowStageNode(node.type))) {
      expected[`${graphId}/0`] = runStageReference(project, graphId);
      continue;
    }
    const program = lowerBlueprintGraph(project, graph, { profile: 'preview-flow', includeDebugMetadata: true });
    assert.deepEqual(program.diagnostics, []);
    programs.push(program);
  }
  for (const { graphId } of programs) {
    if (graphId === early.graph.id) {
      for (const { inputs } of early.cases) {
        expected[`${graphId}/${inputs.count}-${inputs.target}`] = runTypeScript(project, programs, graphId, 0, inputs);
      }
      continue;
    }
    const conditions = graphId === patrol.graphId ? [0, 1, 3] : graphId === 'ai_bp_caution' ? [0, 1] : [0];
    for (const caution of conditions) expected[`${graphId}/${caution}`] = runTypeScript(project, programs, graphId, caution);
  }
  expected['ai_bp_wire/zero'] = runTypeScript(project, programs, example.graphId, 0, { [example.inputId]: 0 });
  assert.ok(Object.keys(expected).length >= 18, '蓝图对照应覆盖至少 18 组执行轨迹');
  return expected;
}

function checkStory(runs: Runs, example: ReturnType<typeof addWireExample>) {
  const banquet = runs['ai_bp_banquet/0'];
  assert.deepEqual(banquet.map(part => part.wait), [{ source: 'time', seconds: .2 }, null]);
  assert.deepEqual(banquet[0].effects, [{ id: 'playMusic', args: ['ai_story_music_wine', true, .6], scope: 'music' }]);
  for (const [graphId, scope, asset, seconds, music, fade] of [
    ['ai_bp_memory', 'dissolve', 'ai_story_memory', .5, 'ai_story_music_memory', .8],
    ['ai_bp_city', 'fade', 'ai_story_gate', 1, 'ai_story_music_city', .5],
  ] as const) {
    const parts = runs[`${graphId}/0`];
    assert.deepEqual(parts.map(part => part.wait), [{ source: 'showBackground', seconds }, null]);
    assert.deepEqual(parts[0].effects, [{ id: 'showBackground', args: [asset, seconds, true], scope }]);
    assert.deepEqual(parts[1].effects, [{ id: 'playMusic', args: [music, true, fade], scope: 'music' }]);
    assert.deepEqual(parts.map(part => part.nodes), [[`${graphId}_entry`, `${graphId}_n1`], [`${graphId}_n2`, `${graphId}_n3`]]);
  }
  for (const [caution, value, node, seconds] of [[0, false, 'fast', .05], [1, true, 'slow', .35]] as const) {
    const parts = runs[`ai_bp_caution/${caution}`];
    assert.deepEqual(parts.map(part => part.wait), [{ source: 'time', seconds }, null]);
    assert.deepEqual(parts[0].branches, [{ nodeId: 'ai_bp_caution_branch', pinId: String(value), value }]);
    assert.deepEqual(parts[0].nodes, ['ai_bp_caution_entry', 'ai_bp_caution_branch', `ai_bp_caution_${node}`]);
    assert.deepEqual(parts[1].nodes, ['ai_bp_caution_return']);
  }
  const end = runs['ai_bp_end/0'];
  const inserted = runs['ai_bp_wire/0'];
  assert.deepEqual(inserted[0].branches, [{ nodeId: 'ai_bp_wire_branch', pinId: 'true', value: true }]);
  assert.deepEqual(inserted.map(part => part.wait), [{ source: 'time', seconds: .35 }, null]);
  const overridden = runs['ai_bp_wire/zero'];
  assert.deepEqual(overridden[0].branches, [{ nodeId: 'ai_bp_wire_branch', pinId: 'false', value: false }]);
  assert.deepEqual(overridden.map(part => part.wait), [{ source: 'time', seconds: .05 }, null]);
  const { shiftId, deltaId, shifted, result, resumed, fastReturnId } = example;
  assert.deepEqual(runs[`${shiftId}/0`][0].outputs, { [shifted.pin.id]: 6 });
  assert.deepEqual(runs[`${deltaId}/0`][0].outputs, { [result.pin.id]: 2.5 });
  const executedWriters = new Set<string>();
  for (const [parts, level, returnId] of [[inserted, 1, 'ai_bp_wire_return'], [overridden, 0, fastReturnId]] as const) {
    assert.deepEqual(parts[0].nodes.filter(id => id === shifted.writer.id || id === result.writer.id),
      [shifted.writer.id, shifted.writer.id, result.writer.id]);
    assert.deepEqual(parts[0].callReads, [
      { nodeId: 'ai_bp_delta_subtract', pinId: 'a', value: level + 4 },
      { nodeId: 'ai_bp_delta_subtract', pinId: 'b', value: 3.5 },
      { nodeId: 'ai_bp_wire_compare', pinId: 'a', value: level + .5 },
    ]);
    const [writerId] = parts[1].nodes;
    executedWriters.add(writerId);
    assert.deepEqual(parts[1].nodes, [writerId, returnId]);
    assert.deepEqual(parts[1].callReads, [{ nodeId: writerId, pinId: 'value', value: level + .5 }]);
    assert.deepEqual(parts[1].outputs, { [resumed.pin.id]: level + .5 });
  }
  assert.equal(executedWriters.size, 2);
  assert.deepEqual(executedWriters, new Set(resumed.writers.map(node => node.id)));
  assert.deepEqual(end.map(part => part.wait), [null]);
  assert.deepEqual(end[0].effects, [{ id: 'stopMusic', args: [1], scope: 'music' }]);
}

function checkLoopBranches(part: Segment, loopId: string, count: number, returned: boolean) {
  assert.deepEqual(part.branches.filter(item => item.pinId === 'loop_body' || item.pinId === 'completed'), [
    ...Array.from({ length: count }, () => ({ nodeId: loopId, pinId: 'loop_body', value: true })),
    ...returned ? [] : [{ nodeId: loopId, pinId: 'completed', value: false }],
  ]);
}

function checkTrial(runs: Runs, project: Project, { rounds, check, call, loop }: ReturnType<typeof addTrialRounds>) {
  const trial = runBlueprintTrial(prepareBlueprintTrial(project, rounds.id, {}));
  const calls = trial.steps.filter(step => step.nodeId === call.id).map(step => step.call);
  const values = calls.map(item => item?.outputs?.[check.exposedOutputs[0].id].value);
  assert.deepEqual(calls.map(item => item?.inputs[check.exposedInputs[0].id].value), [49, 50, 51]);
  assert.deepEqual(values, [false, true, true]);
  const [part] = runs[`${rounds.id}/0`];
  assert.deepEqual(part.callReads.map(item => item.value), values);
  assert.deepEqual(part.writes, values);
  checkLoopBranches(part, loop.id, 3, false);
  assert.deepEqual(runs[`${check.id}/0`][0].outputs, { [check.exposedOutputs[0].id]: false });
}

function checkPatrol(runs: Runs, patrol: ReturnType<typeof addPatrolExample>) {
  const { graphId, entry, loop, accumulate, branch, award, empty, score } = patrol;
  for (const [caution, visited, expected] of [[0, false, -1], [1, true, 11], [3, true, 16]] as const) {
    const parts = runs[`${graphId}/${caution}`];
    assert.deepEqual(parts.map(part => part.wait), [null]);
    assert.deepEqual(parts[0].nodes, [entry.id, loop.id, ...Array(caution).fill(accumulate.id), branch.id, visited ? award.id : empty.id, score.writer.id]);
    checkLoopBranches(parts[0], loop.id, caution, false);
    assert.deepEqual(parts[0].branches.at(-1), { nodeId: branch.id, pinId: String(visited), value: visited });
    assert.deepEqual(parts[0].outputs, { [score.pin.id]: expected });
  }
}

function checkEarlyReturn(runs: Runs, early: ReturnType<typeof createBlueprintEarlyReturnFixture>) {
  const { graph, entry, sequence, loop, remember, branch, exit, tail, output, earlyWriter, tailWriter } = early;
  for (const { inputs, visits, returned, expected } of early.cases) {
    const parts = runs[`${graph.id}/${inputs.count}-${inputs.target}`];
    assert.deepEqual(parts.map(part => part.wait), [null]);
    const [part] = parts;
    assert.deepEqual(part.nodes, [entry.id, sequence.id, loop.id, ...visits.flatMap(() => [remember.id, branch.id]),
      ...(returned ? [earlyWriter.id, exit.id] : [tail.id, tailWriter.id])]);
    assert.deepEqual(part.writes, returned ? visits : [...visits, expected]);
    checkLoopBranches(part, loop.id, visits.length, returned);
    assert.deepEqual(part.outputs, { [output.pin.id]: expected });
  }
}

async function runGodot(executable: string, session: GodotSession): Promise<Runs> {
  assert.equal(await fs.realpath(session.player), path.join(session.root, 'player'));
  const script = 'blueprint_parity.gd';
  await fs.copyFile(path.resolve('tests/godot', script), path.join(session.player, script), constants.COPYFILE_EXCL);
  const profile = path.join(session.root, 'profile');
  await fs.mkdir(profile);
  const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
    XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile, TEMP: profile, TMP: profile, TMPDIR: profile };
  const { stdout, stderr } = await promisify(execFile)(executable, [
    '--headless', '--path', session.player, '--log-file', path.join(session.root, 'godot.log'), '--script', `res://${script}`, '--', session.book,
  ], { cwd: session.root, env, timeout: 30000, windowsHide: true, maxBuffer: 4000000, encoding: 'utf8' });
  assert.doesNotMatch(stdout + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
  const prefix = 'VNS_BLUEPRINT_PARITY ';
  const lines = stdout.split(/\r?\n/).filter(line => line.startsWith(prefix));
  assert.equal(lines.length, 1, `Godot 需要返回一份蓝图结果\n${stdout}\n${stderr}`);
  return JSON.parse(lines[0].slice(prefix.length));
}

const executable = await godotExecutable(path.resolve('resources'), true);
const parent = await fs.realpath(os.tmpdir());
for (const directory of [path.resolve('.'), path.dirname(executable), process.env.APPDATA]) {
  if (!directory) continue;
  const relative = path.relative(await fs.realpath(directory), parent);
  assert.ok(path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep), `临时目录位于受保护目录内 ${directory}`);
}
const session = await createGodotSession();
try {
  assert.equal(path.dirname(session.root), parent);
  assert.match(path.basename(session.root), /^vns-godot-[\da-zA-Z]{6}$/);
  assert.equal(await fs.realpath(session.root), session.root);
  assert.equal((await fs.lstat(session.root)).isSymbolicLink(), false);
  const { project, expected, example, patrol, early, trial } = await prepareStory(session);
  const actual = await runGodot(executable, session);
  assert.deepEqual(actual, expected);
  checkStory(actual, example);
  checkPatrol(actual, patrol);
  checkEarlyReturn(actual, early);
  checkTrial(actual, project, trial);
  for (const [name, parts] of Object.entries(actual)) {
    for (const { id, args, scope } of parts.flatMap(part => part.effects)) {
      assert.ok(isFlowStageNode(id) && scope, `意外的舞台效果 ${id}`);
      readFlowStageCommand(project, id, scope, args);
    }
    console.log(name, '通过', parts.flatMap(part => part.nodes).join(' → '), parts.flatMap(part => part.wait ? [part.wait] : []));
  }
} finally {
  await session.dispose();
  await assert.rejects(fs.lstat(session.root), { code: 'ENOENT' });
}
