import assert from 'node:assert/strict';
import { blueprintNodeDefaults, callablePins, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins } from '../../src/core/blueprint';
import { createBlueprintTrialExample } from '../../src/core/blueprint-examples';
import type { Project } from '../../src/core/model';

export const roundsId = 'bp_trial_rounds';

export function addTrialRounds(project: Project, captureOutput: boolean) {
  const check = createBlueprintTrialExample(project);
  const rounds = createBlueprintGraph('function', '逐轮检查积分');
  rounds.id = roundsId;
  const loop = blueprintNodeDefaults('forLoop'), call = blueprintNodeDefaults('callFunction');
  loop.properties = { firstIndex: 49, lastIndex: 51 };
  call.name = '检查本轮积分';
  call.properties.graphId = check.id;
  call.pins = callablePins(check);
  rounds.nodes.push(loop, call);
  project.blueprints.push(rounds, check);
  assert.equal(connectBlueprintPins(rounds, rounds.nodes[0].id, 'exec', loop.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(rounds, loop.id, 'loop_body', call.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(rounds, loop.id, 'index', call.id, `arg_${check.exposedInputs[0].id}`), undefined);
  if (captureOutput) {
    const store = blueprintNodeDefaults('setVariable');
    const variableId = 'trial_round_passed';
    rounds.localVariables = [{ id: variableId, name: '本轮是否达标', type: 'boolean', initial: true }];
    store.properties = { scope: 'call', variableId };
    rounds.nodes.push(store);
    synchronizeBlueprintNodeValuePins(project, rounds, store);
    assert.equal(connectBlueprintPins(rounds, call.id, 'exec_out', store.id, 'exec_in'), undefined);
    assert.equal(connectBlueprintPins(rounds, call.id, `out_${check.exposedOutputs[0].id}`, store.id, 'value'), undefined);
  }
  return { rounds, check, loop, call };
}
