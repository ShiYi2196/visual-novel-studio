import assert from 'node:assert/strict';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createBlueprintInputReader } from '../../src/core/blueprint-input-reader';
import type { BlueprintNode, Project } from '../../src/core/model';

export const shareGraphId = 'bp_trial_share';

export function addTrialShareGraph(project: Project) {
  const graph = createBlueprintGraph('macro', '按剩余人数分配积分');
  graph.id = shareGraphId;
  const countPin = blueprintPin('people', '初始人数', 'input', 'number', 4);
  const pointsPin = blueprintPin('points', '本轮积分', 'input', 'number', 120);
  const output = blueprintPin('share', '人均积分', 'output', 'number', 0);
  graph.exposedInputs.push(countPin, pointsPin);
  graph.exposedOutputs.push(output);
  const count = createBlueprintInputReader(countPin), points = createBlueprintInputReader(pointsPin);
  const loop = blueprintNodeDefaults('forLoop'), remaining = blueprintNodeDefaults('math'), divide = blueprintNodeDefaults('math');
  const round = blueprintNodeDefaults('round'), write = blueprintNodeDefaults('setOutput'), wait = blueprintNodeDefaults('delay');
  loop.properties = { firstIndex: 1, lastIndex: 3 };
  remaining.name = '计算剩余人数';
  remaining.properties.operation = 'subtract';
  divide.name = '平分积分';
  divide.properties.operation = 'divide';
  write.name = '写入人均积分';
  write.properties.outputId = output.id;
  wait.properties.seconds = 0.25;
  graph.nodes.push(count, points, loop, remaining, divide, round, write, wait);
  project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
  const wire = (from: BlueprintNode, outputId: string, to: BlueprintNode, inputId = 'exec_in') => {
    assert.equal(connectBlueprintPins(graph, from.id, outputId, to.id, inputId), undefined);
  };
  wire(graph.nodes[0], 'exec', loop);
  wire(loop, 'loop_body', write);
  wire(write, 'exec_out', wait);
  wire(count, 'value', remaining, 'a');
  wire(loop, 'index', remaining, 'b');
  wire(points, 'value', divide, 'a');
  wire(remaining, 'result', divide, 'b');
  wire(divide, 'result', round, 'value');
  wire(round, 'result', write, 'value');
  return { graph, loop, remaining, divide, round, write, wait, countPin, pointsPin, output };
}
