import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, callablePins, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { createProject, type BlueprintGraph, type BlueprintNode } from '../src/core/model';
import { assertTimelineParticleDefault } from '../src/core/particle-variable-values';
import { previewActionContext, previewActionRunner } from '../src/core/preview-actions';
import { addProjectGraphs } from '../src/core/project-resources';
import { interleaveTimeline } from '../src/core/timeline-interleave';
import { compositionResourceRoot } from '../src/core/visual-composition';
import { createVisualObject } from '../src/core/visual-object';

function timeline(name: string, operation: BlueprintNode) {
  const graph = createBlueprintGraph('effect', name), tail = blueprintNodeDefaults('delay');
  graph.nodes.push(operation, tail);
  connectBlueprintPins(graph, graph.nodes[0].id, 'exec', operation.id, 'exec_in');
  connectBlueprintPins(graph, operation.id, 'exec_out', tail.id, 'exec_in');
  graph.timeline = { tracks: [], clips: [], tailNodeId: tail.id };
  return graph;
}

test('交错时间轴分别快照变换的调用值、引脚默认值和空覆盖', () => {
  const project = createProject(), child = timeline('子时间轴', blueprintNodeDefaults('startDialogue'));
  const defaultValue = { scaleX: 0, y: 12 }, override = { opacity: 0 };
  child.exposedInputs.push(blueprintPin('override', '覆盖', 'input', 'uiTransform', defaultValue), blueprintPin('fallback', '默认', 'input', 'uiTransform', defaultValue), blueprintPin('empty', '不覆盖', 'input', 'uiTransform'));
  const call = blueprintNodeDefaults('callFunction');
  call.properties = { graphId: child.id, wait: false, arg_override: override }; call.pins = callablePins(child);
  const parent = timeline('父时间轴', call), helpers: BlueprintGraph[] = [];
  addProjectGraphs(project, child, parent);
  const flat = interleaveTimeline(project, parent, helpers);
  assert.ok(flat);
  const literals = flat.nodes.filter(node => node.type === 'literal');
  assert.deepEqual(literals.map(node => node.properties.value), [override, defaultValue, {}]);
  assert.notEqual(literals[0].properties.value, override); assert.notEqual(literals[1].properties.value, defaultValue);
  assert.ok(literals.every(node => node.pins[0].dataType === 'uiTransform'));
  assert.equal(helpers.length, 1);
  assert.ok(helpers[0].nodes.filter(node => node.type === 'getInput' || node.type === 'setOutput').every(node => node.pins.find(pin => pin.id === 'value')?.dataType === 'uiTransform'));
});

test('视觉组合与粒子目标拒绝结构值，不影响无视觉目标的时间轴参数', () => {
  const project = createProject(), graph = blueprintFromPerformance(project, [createVisualObject('group')], '组合');
  graph.visualComposition = true; addProjectGraphs(project, graph);
  const visual = graph.nodes[1]; visual.properties.object_width = { x: 0 };
  assert.throws(() => compositionResourceRoot(project, graph.id), /宽度.*界面变换/);
  const input = blueprintPin('slot', '参数', 'input', 'any'), reader = blueprintNodeDefaults('getInput');
  reader.properties.inputId = input.id; graph.exposedInputs.push(input); graph.nodes.push(reader);
  assert.doesNotThrow(() => assertTimelineParticleDefault(graph, input.id, { opacity: 0 }));
  connectBlueprintPins(graph, reader.id, 'value', visual.id, 'object_width');
  assert.throws(() => assertTimelineParticleDefault(graph, input.id, { opacity: 0 }), /宽度.*界面变换/);
  assert.doesNotThrow(() => assertTimelineParticleDefault(graph, input.id, .5));
});

test('动画播放方向未填时正放，无效方向不启动片段或执行后续节点', () => {
  const project = createProject(), graph = createBlueprintGraph('effect', '动画'), play = blueprintNodeDefaults('playUiAnimation'), after = blueprintNodeDefaults('startDialogue');
  graph.nodes.push(play, after); addProjectGraphs(project, graph);
  connectBlueprintPins(graph, graph.nodes[0].id, 'exec', play.id, 'exec_in'); connectBlueprintPins(graph, play.id, 'exec_out', after.id, 'exec_in');
  const run = () => {
    const context = previewActionContext(project), runner = previewActionRunner(project, [{ kind: 'blueprint', blueprintId: graph.id }], context);
    return { step: runner.iterator.next(), context, actions: runner.actions };
  };
  delete play.properties.playMode;
  const { step } = run(); assert.ok(!step.done && step.value.kind === 'playUiClip'); assert.equal(step.value.playMode, 'forward');
  for (const invalid of ['unknown', { rotation: 0 }]) {
    play.properties.playMode = invalid;
    const result = run(); assert.equal(result.step.done, true); assert.equal(result.context.incomplete, true); assert.deepEqual(result.actions, []);
  }
});
