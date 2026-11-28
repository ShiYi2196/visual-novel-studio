import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, callablePins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { pasteBlueprintFragment, type BlueprintFragment } from '../src/core/blueprint-clipboard';
import { assertBlueprintFragmentCalls, assertBlueprintFragmentIntact } from '../src/core/blueprint-clipboard-integrity';
import { createProject, type BlueprintGraph, type BlueprintLink, type BlueprintNode, type Project } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';

function fragment(nodes: BlueprintNode[], links: BlueprintLink[] = []): BlueprintFragment {
  return { format: 'vns.blueprint-fragment', version: 1, source: { projectId: 'source', graphId: 'source_graph' }, nodes, links, boundaryLinks: 0, omittedEntry: false };
}

function apply(project: Project, target: BlueprintGraph, snippet: BlueprintFragment) {
  return mutateProject(project, draft => {
    const destination = draft.blueprints.find(graph => graph.id === target.id)!;
    const inserted = pasteBlueprintFragment(destination, snippet, { x: 25, y: 60 });
    synchronizeBlueprintSignatures(draft, project);
    assertBlueprintFragmentIntact(target, destination, snippet, inserted);
  });
}

function callerFixture() {
  const project = createProject(), destination = createBlueprintGraph('function', '目标图'), callee = createBlueprintGraph('function', '共用模块');
  callee.exposedInputs = [blueprintPin('amount', '数量', 'input', 'number', 1)];
  project.blueprints = [destination, callee]; project.timelinePresets = [];
  const call = blueprintNodeDefaults('callFunction'), literal = blueprintNodeDefaults('literal');
  call.pins = callablePins(callee); call.properties = { graphId: callee.id, arg_amount: 7 };
  literal.pins[0].dataType = 'number'; literal.properties.value = 5;
  const snippet = fragment([literal, call], [{ id: 'wire', fromNodeId: literal.id, fromPinId: 'value', toNodeId: call.id, toPinId: 'arg_amount' }]);
  return { project, destination, callee, call, snippet };
}

test('target pin labels and inherited defaults can refresh without losing a named override or internal wire', () => {
  const { project, destination, callee, snippet } = callerFixture();
  Object.assign(callee.exposedInputs[0], { name: '新数量', defaultValue: 3 });
  const result = apply(project, destination, snippet).blueprints[0], copy = result.nodes.at(-1)!;
  assert.equal(copy.properties.arg_amount, 7);
  assert.equal(copy.pins.find(pin => pin.id === 'arg_amount')?.name, '新数量');
  assert.equal(result.links[0].toNodeId, copy.id);
  assert.equal(result.links[0].toPinId, 'arg_amount');
  assert.equal(destination.links.length, 0);
});

test('a stale input pruned during normal signature sync rejects the paste transaction', () => {
  const { project, destination, callee, snippet } = callerFixture();
  callee.exposedInputs = [];
  const snapshot = structuredClone(project);
  assert.throws(() => apply(project, destination, snippet), /未粘贴/);
  assert.deepEqual(project, snapshot);
});

test('a stable ID that now takes a different type is not a compatible import', () => {
  const { project, destination, callee, snippet } = callerFixture();
  Object.assign(callee.exposedInputs[0], { dataType: 'string', defaultValue: '一' });
  assert.throws(() => apply(project, destination, snippet), /数量.*类型不同/);
});

test('saved actions accept JSON reformatting and defaults but not removal of authored nested arguments', () => {
  const { project, destination, callee } = callerFixture(), saved = blueprintNodeDefaults('savedAction');
  saved.properties.action = '{"kind": "music", "assetId": "music_asset"}';
  const result = apply(project, destination, fragment([saved]));
  assert.deepEqual(JSON.parse(String(result.blueprints[0].nodes.at(-1)?.properties.action)), { kind: 'music', assetId: 'music_asset', loop: true, fade: 0 });
  saved.properties.action = JSON.stringify({ kind: 'blueprint', blueprintId: callee.id, inputs: { amount: 5, removed: 1 } });
  assert.throws(() => apply(project, destination, fragment([saved])), /参数.*改写/);
});

test('host nodes, links, interface, and pasted wire endpoints cannot be silently rewritten', () => {
  const { destination, snippet } = callerFixture();
  const after = structuredClone(destination), inserted = pasteBlueprintFragment(after, snippet, { x: 10, y: 25 });
  const verify = (candidate: BlueprintGraph) => assertBlueprintFragmentIntact(destination, candidate, snippet, inserted);
  assert.doesNotThrow(() => verify(after));
  const changedHost = structuredClone(after); changedHost.nodes[0].name = '意外改名';
  assert.throws(() => verify(changedHost), /原有/);
  const changedInterface = structuredClone(after); changedInterface.exposedInputs.push(blueprintPin('new_input', '多出的输入', 'input', 'number', 2));
  assert.throws(() => verify(changedInterface), /原有/);
  const changedWire = structuredClone(after); changedWire.links[0].toPinId = 'exec_in';
  assert.throws(() => verify(changedWire), /内部连线/);
});

test('checks direct and indirect recursion from the snippet, not unrelated existing cycles or output-only task references', () => {
  const { project, destination, callee, call, snippet } = callerFixture();
  const viaTask = blueprintNodeDefaults('startTask'); viaTask.properties.graphId = destination.id;
  callee.nodes.push(viaTask);
  assert.throws(() => assertBlueprintFragmentCalls(project, destination, snippet), /间接调用自身/);
  call.properties.graphId = destination.id;
  assert.throws(() => assertBlueprintFragmentCalls(project, destination, snippet), /调用自身/);
  const wait = blueprintNodeDefaults('waitTask'); wait.properties.graphId = destination.id;
  assert.doesNotThrow(() => assertBlueprintFragmentCalls(project, destination, fragment([wait])));
  viaTask.properties.graphId = callee.id; call.properties.graphId = callee.id;
  assert.doesNotThrow(() => assertBlueprintFragmentCalls(project, destination, snippet));
  const saved = blueprintNodeDefaults('savedAction'); saved.properties.action = JSON.stringify({ kind: 'blueprint', blueprintId: destination.id });
  assert.throws(() => assertBlueprintFragmentCalls(project, destination, fragment([saved])), /调用自身/);
});
