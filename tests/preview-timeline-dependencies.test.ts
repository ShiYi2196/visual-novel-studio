import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, callablePins, connectBlueprintPins } from '../src/core/blueprint';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs } from '../src/core/blueprint-authoring';
import { createLinePreviewReader } from '../src/core/line-preview-cache';
import { linePreviewSnapshot } from '../src/core/line-preview';
import { createProject, type BlueprintGraph, type Project, type StageAction } from '../src/core/model';
import { performanceTimeline, timelinePreviewLayout } from '../src/core/performance-timeline';
import { createPreviewActionExpander, expandPreviewActions, previewActionContext } from '../src/core/preview-actions';
import { addProjectGraphs } from '../src/core/project-resources';
import { createTimelinePlaybackScope } from '../src/core/timeline-playback-scope';
import { instantiateVisualComposition } from '../src/core/visual-composition';
import { createVisualObject } from '../src/core/visual-object';

function comparableSnapshot(snapshot: ReturnType<typeof linePreviewSnapshot>) {
  const keys = ['speaker', 'hasSpeaker', 'dialogue', 'scene', 'chapter', 'skipping', 'autoForward'] as const;
  return { ...snapshot, context: { ...snapshot.context,
    gameData: snapshot.context.gameData && Object.fromEntries(keys.map(key => [key, snapshot.context.gameData!(key)])),
  } };
}

function timeline(project: Project, actions: StageAction[], name: string) {
  const graph = blueprintFromPerformance(project, actions, name);
  const clips = graph.nodes.slice(1);
  for (const node of clips) if (node.type === 'callFunction') node.properties.wait = false;
  const tail = blueprintNodeDefaults('delay');
  const previous = graph.nodes.at(-1)!;
  graph.nodes.push(tail);
  assert.equal(connectBlueprintPins(graph, previous.id, previous.type === 'event' ? 'exec' : 'exec_out', tail.id, 'exec_in'), undefined);
  graph.timelineComponent = true;
  graph.timeline = {
    tailNodeId: tail.id,
    tracks: [{ id: 'track', name: '旧版共享轨道' }],
    clips: clips.map(node => ({ nodeId: node.id, trackId: 'track' })),
  };
  addProjectGraphs(project, graph);
  return graph;
}

function probeTrackReads(graph: BlueprintGraph) {
  const tracks = graph.timeline!.tracks;
  let reads = 0;
  Object.defineProperty(graph.timeline, 'tracks', { get() { reads++; return tracks; } });
  return () => reads;
}

const label = (text: string) => ({ ...createVisualObject('text'), text, duration: 2, wait: false });
const backdrop: StageAction = { kind: 'background', assetId: 'room', transition: 'none' };

function storyLine(project: Project, actions: StageAction[]) {
  const node = project.nodes.find(node => node.kind === 'passage')!;
  node.lines[0].actions = actions;
  return { nodeId: node.id, lineId: node.lines[0].id };
}

function bindEffectTarget(graph: BlueprintGraph, effectId: string) {
  const target = graph.nodes.find(node => node.type === 'effect')!;
  const effectPin = blueprintPin('effectId', '效果', 'input', 'string');
  target.pins.push(effectPin);
  const literal = blueprintNodeDefaults('literal');
  literal.pins[0].dataType = effectPin.dataType; literal.properties.value = effectId;
  graph.nodes.push(literal);
  assert.equal(connectBlueprintPins(graph, literal.id, 'value', target.id, effectPin.id), undefined);
}

test('切背景在台词预览首次读取和缓存未命中时均不准备全库时间轴', () => {
  const project = createProject(), selection = storyLine(project, [backdrop]);
  const expected = linePreviewSnapshot(project, selection);
  const unused = timeline(project, [label('不应准备的时间轴')], '无关演出');
  const reads = probeTrackReads(unused), read = createLinePreviewReader();
  const snapshot = read(project, selection);
  assert.equal(snapshot.after.backgroundId, 'room');
  assert.deepEqual(comparableSnapshot(snapshot), comparableSnapshot(expected));
  assert.equal(read(project, selection), snapshot);
  assert.deepEqual(comparableSnapshot(read(project, selection, 1)), comparableSnapshot(snapshot));
  assert.equal(reads(), 0);
});

test('静态闭包保留参数传递、嵌套组合、旧版轨道和来处，不准备无关轨道', () => {
  const project = createProject();
  const inner = timeline(project, [{ ...createVisualObject('group'), children: [label('嵌套内容')], duration: 2, wait: false }], '内层组合');
  inner.visualComposition = true;
  const outer = timeline(project, [{ ...createVisualObject('group'), children: [instantiateVisualComposition(project, inner.id, 'inner_composition')], duration: 2, wait: false }], '外层组合');
  outer.visualComposition = true;
  const leaf = timeline(project, [label('默认文字'), instantiateVisualComposition(project, outer.id, 'outer_composition')], '带参数的演出');
  const caption = performanceInputs(leaf).find(input => input.pinId === 'object_text')!;
  exposePerformanceInputs(leaf, [{ ...caption, name: '标题' }]);
  const inputId = leaf.exposedInputs[0].id;
  const wrapper = blueprintFromPerformance(project, [{ kind: 'blueprint', blueprintId: leaf.id, inputs: { [inputId]: '第一处调用' } }], '调用模块');
  const call = wrapper.nodes.find(node => node.type === 'callFunction')!;
  call.properties.wait = false;
  addProjectGraphs(project, wrapper);
  const other = timeline(project, [label('第二处调用')], '稍后使用的演出');
  const unused = timeline(project, [label('不相关')], '无关资源');
  const otherReads = probeTrackReads(other), unusedReads = probeTrackReads(unused);
  const expand = createPreviewActionExpander(project), scope = createTimelinePlaybackScope(project);
  const source = [{ kind: 'blueprint' as const, blueprintId: wrapper.id }];
  assert.deepEqual(scope(source), new Set([wrapper.id, leaf.id]));
  const context = previewActionContext(project); context.actionOrigins = new Map();
  const origin = { nodeId: 'passage', lineId: 'first', actionIndex: 0 };
  const result = expand(source, context, [origin]).filter(action => action.kind === 'visual');
  assert.equal(context.incomplete, false);
  assert.equal(result.length, 2);
  assert.equal(result[0].text, '第一处调用');
  assert.equal(result[1].children?.[0].children?.[0].children?.[0].children?.[0].text, '嵌套内容');
  assert.ok(result[0].layer > result[1].layer);
  assert.equal(context.actionOrigins.get(result[0])?.blueprintId, leaf.id);
  assert.equal(otherReads(), 0);
  assert.equal(unusedReads(), 0);

  const second = expand([{ kind: 'blueprint', blueprintId: other.id }], context, [{ ...origin, lineId: 'second' }]);
  assert.equal(second.find(action => action.kind === 'visual')?.text, '第二处调用');
  assert.ok(otherReads() > 0);
  assert.equal(unusedReads(), 0);
});

test('静态效果可限定范围，接入数据线后回退全库并保留动态目标的轨道', () => {
  const project = createProject();
  const first = timeline(project, [label('默认效果')], '固定资源');
  const effectTimeline = timeline(project, [label('动态上层'), label('动态下层')], '动态资源');
  const unused = timeline(project, [label('无关轨道')], '探针资源');
  project.effects.push(
    { id: 'fixed', name: '默认效果', commands: [], actions: [{ kind: 'blueprint', blueprintId: first.id }] },
    { id: 'dynamic', name: '动态效果', commands: [], actions: [{ kind: 'blueprint', blueprintId: effectTimeline.id }] },
  );
  const wrapper = blueprintFromPerformance(project, [{ kind: 'effect', effectId: 'fixed' }], '效果调用');
  addProjectGraphs(project, wrapper);
  const reads = probeTrackReads(unused), authored = [{ kind: 'blueprint' as const, blueprintId: wrapper.id }];
  const visuals = (actions: StageAction[]) => actions.filter(action => action.kind === 'visual');
  assert.deepEqual(createTimelinePlaybackScope(project)(authored), new Set([wrapper.id, first.id]));
  assert.deepEqual(visuals(expandPreviewActions(project, authored, previewActionContext(project))).map(action => action.text), ['默认效果']);
  assert.equal(reads(), 0);

  bindEffectTarget(wrapper, 'dynamic');
  assert.equal(createTimelinePlaybackScope(project)(authored), undefined);
  const context = previewActionContext(project);
  const result = visuals(expandPreviewActions(project, authored, context));
  assert.equal(context.incomplete, false);
  assert.deepEqual(result.map(action => action.text), ['动态上层', '动态下层']);
  assert.ok(result[0].layer > result[1].layer);
  assert.ok(reads() > 0);
});

test('同次遍历从局部转入全量回退再回局部时复用布局并保持层序、来源和输出', () => {
  const project = createProject();
  const active = timeline(project, [label('上层'), label('下层')], '共享旧版轨道');
  const unused = timeline(project, [label('无关')], '全量回退探针');
  project.effects.push({ id: 'dynamic', name: '动态调用', commands: [], actions: [{ kind: 'blueprint', blueprintId: active.id }] });
  const dynamic = blueprintFromPerformance(project, [{ kind: 'effect', effectId: 'dynamic' }], '通过连线选择效果');
  bindEffectTarget(dynamic, 'dynamic');
  const producer = blueprintFromPerformance(project, [], '返回值');
  producer.exposedOutputs.push(blueprintPin('value', '结果', 'output', 'string', '确认输出'));
  addProjectGraphs(project, dynamic, producer);
  const consumer = blueprintFromPerformance(project, [{ kind: 'blueprint', blueprintId: producer.id }], '读取结果');
  const call = consumer.nodes[1], write = blueprintNodeDefaults('setVariable');
  project.variables.push({ id: 'preview_result', name: '预演结果', type: 'string', initial: '', persistent: false });
  write.properties.variableId = 'preview_result';
  consumer.nodes.push(write);
  assert.equal(connectBlueprintPins(consumer, call.id, 'exec_out', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(consumer, call.id, 'out_value', write.id, 'value'), undefined);
  addProjectGraphs(project, consumer);
  const reference = structuredClone(project), activeReads = probeTrackReads(active), unusedReads = probeTrackReads(unused);
  const expand = createPreviewActionExpander(project);
  const shared = previewActionContext(project), independent = previewActionContext(reference);
  shared.actionOrigins = new Map(); independent.actionOrigins = new Map();
  const render = (source: StageAction[], lineId: string) => {
    const origins = source.map((_, actionIndex) => ({ nodeId: 'passage', lineId, actionIndex }));
    const result = (actions: StageAction[], context: typeof shared) => ({ actions, origins: actions.map(action => context.actionOrigins?.get(action)), variables: { ...context.variables }, incomplete: context.incomplete });
    const actual = result(expand(source, shared, origins), shared);
    assert.deepEqual(actual, result(expandPreviewActions(reference, source, independent, origins), independent));
    assert.equal(actual.incomplete, false);
    const visuals = actual.actions.filter(action => action.kind === 'visual');
    assert.deepEqual(visuals.map(action => action.text), ['上层', '下层']);
    assert.ok(visuals[0].layer > visuals[1].layer);
    assert.deepEqual(visuals.map(action => shared.actionOrigins?.get(action)?.blueprintId), [active.id, active.id]);
    assert.ok(visuals.every(action => shared.actionOrigins?.get(action)?.lineId === lineId));
    return actual;
  };
  const direct: StageAction = { kind: 'blueprint', blueprintId: active.id };
  const local = render([direct], 'local');
  const sharedLayoutReads = activeReads();
  assert.ok(sharedLayoutReads > 0);
  assert.equal(unusedReads(), 0);
  assert.deepEqual(render([{ kind: 'blueprint', blueprintId: dynamic.id }], 'fallback').actions, local.actions);
  const fullLibraryReads = unusedReads();
  assert.ok(fullLibraryReads > 0);
  const restored = render([direct, { kind: 'blueprint', blueprintId: consumer.id }], 'local_again');
  assert.deepEqual(restored.actions, local.actions);
  assert.equal(restored.variables.preview_result, '确认输出');
  assert.equal(activeReads(), sharedLayoutReads);
  assert.equal(unusedReads(), fullLibraryReads);
});

test('时间轴预览快照在参数或被调资源版本变化时重新布局', () => {
  const project = createProject(), leaf = timeline(project, [label('子图默认'), label('另一层')], '子时间轴');
  const input = performanceInputs(leaf).find(value => value.pinId === 'object_text')!;
  exposePerformanceInputs(leaf, [{ ...input, name: '标题' }]);
  const inputId = leaf.exposedInputs[0].id;
  const caller = timeline(project, [{ kind: 'blueprint', blueprintId: leaf.id }], '父时间轴');
  const call = caller.nodes.find(node => node.type === 'callFunction')!;
  call.pins = callablePins(leaf);
  const selection = storyLine(project, [{ kind: 'blueprint', blueprintId: caller.id }]);
  const read = createLinePreviewReader();
  const text = (snapshot: ReturnType<typeof read>) => snapshot.actions.find(action => action.kind === 'visual')?.text;
  const displayed = timelinePreviewLayout(project, caller, performanceTimeline(project, caller));
  assert.equal(text(read(displayed, selection)), '子图默认');
  const next = { ...displayed, timelinePresets: displayed.timelinePresets!.map(graph => graph.id === caller.id ? {
    ...graph, nodes: graph.nodes.map(node => node.id === call.id ? { ...node, properties: { ...node.properties, ['arg_' + inputId]: '参数新版本' } } : node),
  } : graph) };
  assert.equal(text(read(next, selection)), '参数新版本');
  assert.deepEqual(comparableSnapshot(read(next, selection)), comparableSnapshot(linePreviewSnapshot(next, selection)));
  const changed = { ...next, timelinePresets: next.timelinePresets!.map(graph => graph.id === leaf.id ? {
    ...graph, nodes: graph.nodes.map(node => node.id === input.nodeId ? { ...node, properties: { ...node.properties, object_duration: 3 } } : node),
  } : graph) };
  assert.equal(read(changed, selection).actions.find(action => action.kind === 'visual')?.duration, 3);
  assert.deepEqual(comparableSnapshot(read(changed, selection)), comparableSnapshot(linePreviewSnapshot(changed, selection)));
  assert.equal(text(read(displayed, selection)), '子图默认');
});
