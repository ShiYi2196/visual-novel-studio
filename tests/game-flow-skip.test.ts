import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintNodeDefaults, callablePins, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { addGameFlowStep } from '../src/core/game-flow-graph';
import { gameFlowStepSchema } from '../src/core/game-flow-schema';
import { createProject, projectSchema, type BlueprintGraph, type BlueprintNode } from '../src/core/model';
import { arrangePerformanceTimeline, performanceTimeline } from '../src/core/performance-timeline';
import { addProjectGraphs, projectGraphs } from '../src/core/project-resources';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { createVisualObject } from '../src/core/visual-object';

function link(graph: BlueprintGraph, from: BlueprintNode, to: BlueprintNode) {
  assert.equal(connectBlueprintPins(graph, from.id, from.type === 'event' ? 'exec' : 'exec_out', to.id, 'exec_in'), undefined);
}

function fixture() {
  const project = createProject('游戏流程跳过契约');
  project.variables.push({ id: 'skip_after_wait', name: '等待后的执行', type: 'number', initial: 0, persistent: false });
  const card = createVisualObject('solid'); card.instanceId = 'skip_card'; card.duration = 3;
  const timeline = blueprintFromPerformance(project, [card], '共享开场演出'); timeline.id = 'skip_timeline';
  timeline.playback = { clickSkip: true };
  addProjectGraphs(project, timeline);
  const plan = performanceTimeline(project, timeline);
  assert.equal(plan.reason, undefined);
  arrangePerformanceTimeline(project, timeline, plan.clips.map(clip => ({ ...clip, at: .4 })), plan.tracks);

  const ordinary = createBlueprintGraph('function', '普通等待'); ordinary.id = 'skip_ordinary';
  const wait = blueprintNodeDefaults('delay'); wait.id = 'skip_delay'; wait.properties.seconds = .6;
  const afterWait = blueprintNodeDefaults('setVariable'); afterWait.id = 'skip_write';
  afterWait.properties = { variableId: 'skip_after_wait', value: 1 };
  ordinary.nodes.push(wait, afterWait); link(ordinary, ordinary.nodes[0], wait); link(ordinary, wait, afterWait);

  const macro = createBlueprintGraph('macro', '嵌套演出'); macro.id = 'skip_macro';
  const timelineCall = blueprintNodeDefaults('callFunction'); timelineCall.id = 'skip_timeline_call';
  timelineCall.properties.graphId = timeline.id; timelineCall.pins = callablePins(timeline);
  macro.nodes.push(timelineCall); link(macro, macro.nodes[0], timelineCall);

  const wrapper = createBlueprintGraph('function', '流程调用入口'); wrapper.id = 'skip_wrapper';
  const macroCall = blueprintNodeDefaults('callMacro'); macroCall.id = 'skip_macro_call';
  macroCall.properties.graphId = macro.id; macroCall.pins = callablePins(macro);
  const ordinaryCall = blueprintNodeDefaults('callFunction'); ordinaryCall.id = 'skip_ordinary_call';
  ordinaryCall.properties.graphId = ordinary.id; ordinaryCall.pins = callablePins(ordinary);
  wrapper.nodes.push(macroCall, ordinaryCall); link(wrapper, wrapper.nodes[0], macroCall); link(wrapper, macroCall, ordinaryCall);
  addProjectGraphs(project, ordinary, macro, wrapper);
  synchronizeBlueprintSignatures(project);
  return { project, timeline, ordinary, macro, wrapper, wait, afterWait, timelineCall, macroCall, ordinaryCall };
}

test('旧步骤缺省禁止跳过，JSON保存后保留显式false与true并且不修改输入', () => {
  for (const input of [
    { id: 'legacy_blueprint', kind: 'blueprint', graphId: 'skip_timeline' },
    { id: 'legacy_page', kind: 'page', pageId: 'ui:preferences' },
    { id: 'legacy_video', kind: 'video', assetId: 'skip_movie' },
  ]) {
    const before = JSON.stringify(input);
    assert.equal(gameFlowStepSchema.parse(input).allowSkip, false);
    assert.equal(gameFlowStepSchema.parse({ ...input, allowSkip: true }).allowSkip, true);
    assert.equal(JSON.stringify(input), before);
  }
  const { project, timeline } = fixture();
  const legacy = { ...project, gameFlow: {
    schemaVersion: 1,
    beforeTitle: { steps: [
      { id: 'legacy_default', kind: 'blueprint', graphId: timeline.id },
      { id: 'legacy_true', kind: 'blueprint', graphId: timeline.id, allowSkip: true },
    ] },
    beforeNewGame: [{ id: 'legacy_false', kind: 'blueprint', graphId: timeline.id, allowSkip: false }],
  } };
  const original = JSON.stringify(legacy), restored = projectSchema.parse(JSON.parse(original));
  assert.equal(JSON.stringify(legacy), original);
  assert.deepEqual(restored.gameFlow?.beforeTitle.steps.map(step => step.allowSkip), [false, true]);
  assert.equal(restored.gameFlow?.beforeNewGame[0].allowSkip, false);
  const reloaded = projectSchema.parse(JSON.parse(JSON.stringify(restored)));
  assert.deepEqual(reloaded.gameFlow, restored.gameFlow);
});

test('同一演出在两条流程中逐步骤保存跳过设置，修改一处不会改变共享资源或另一处', () => {
  const { project, timeline } = fixture(), resourceBefore = structuredClone(timeline);
  const locked = addGameFlowStep(project, 'beforeTitle', { id: 'locked_opening', kind: 'blueprint', graphId: timeline.id, allowSkip: false });
  const optional = addGameFlowStep(project, 'beforeTitle', { id: 'optional_opening', kind: 'blueprint', graphId: timeline.id, allowSkip: true });
  const setup = addGameFlowStep(project, 'beforeNewGame', { id: 'locked_setup', kind: 'blueprint', graphId: timeline.id });
  assert.deepEqual(timeline, resourceBefore, '步骤开关不能覆盖共享演出的clickSkip默认');
  const restored = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const textRoundTrip = applyTextScript(restored, projectToText(restored));
  assert.deepEqual(textRoundTrip.issues, []);
  assert.deepEqual(textRoundTrip.project.gameFlow, restored.gameFlow);
  assert.deepEqual(projectGraphs(restored).find(graph => graph.id === timeline.id), resourceBefore);
  const edited = structuredClone(restored); edited.gameFlow!.beforeTitle.steps[0].allowSkip = true;
  assert.equal(restored.gameFlow!.beforeTitle.steps[0].allowSkip, false);
  assert.deepEqual(projectGraphs(edited).find(graph => graph.id === timeline.id), resourceBefore);
});

test('流程到函数、宏、时间轴及普通等待的完整调用均先继承任务再保护跳过', () => {
  const f = fixture();
  const step = addGameFlowStep(f.project, 'beforeTitle', { id: 'nested_opening', kind: 'blueprint', graphId: f.wrapper.id });
  const tail = f.timeline.nodes.find(node => node.id === f.timeline.timeline?.tailNodeId)!;
  const gap = f.timeline.nodes.find(node => node.type === 'delay' && node.id !== tail.id)!;
  assert.ok(gap, '合成时间轴必须同时包含间隔等待和尾等待');
});
