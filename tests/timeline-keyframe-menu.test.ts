import assert from 'node:assert/strict';
import test from 'node:test';
import { animationEasingIds } from '../src/core/animation-easing';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs, rawSavedBlueprintAction } from '../src/core/blueprint-authoring';
import { compositionObject } from '../src/core/composition-timeline';
import { createProject, type StageAction } from '../src/core/model';
import { moveOffsetTimelineFrames, nodeAfterOffsets, nodeMoveOffsets, setAfterOffsetCurve, setMoveOffsetTimelineFrames } from '../src/core/move-offsets';
import { editCurveKeyframe, editPoseKeyframe, keyframeCopyTime, movedFrameLast, poseKeyframeTimes, type CurveFrames } from '../src/core/timeline-keyframe-edit';
import { createVisualObject } from '../src/core/visual-object';
import { editPerformanceKey, performanceKeyframeGroups } from '../src/renderer/performance-keyframe-authoring';

const curve = (at: number, value: number): CurveFrames[number] => ({ at, value, easing: 'outquad' });
const pose = createVisualObject('solid').keyframes[0];
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);

test('curve menu edits only the indicated occurrence, including simultaneous discontinuities and legacy easing', () => {
  const original = [curve(0, 1), curve(.5, 2), curve(.5, 3), curve(1, 4)];
  for (const easing of animationEasingIds) {
    const edited = editCurveKeyframe(original, 2, { kind: 'easing', easing })!;
    assert.equal(edited.frames[2].easing, easing);
    assert.deepEqual(edited.frames.filter((_, index) => index !== 2), [original[0], original[1], original[3]]);
    assert.deepEqual(original.map(frame => frame.easing), Array(4).fill('outquad'));
  }
  const copy = editCurveKeyframe(original, 2, { kind: 'duplicate' }, 1)!;
  assert.deepEqual(copy.frames[3], curve(.6, 3));
  assert.deepEqual(editCurveKeyframe(copy.frames, 3, { kind: 'delete' })!.frames, original);
  const deleted = editCurveKeyframe(original, 1, { kind: 'delete' })!;
  assert.deepEqual(deleted.frames, [original[0], original[2], original[3]]);
});

test('legal copy time stays inside finite ranges without colliding or rounding away a close neighbour', () => {
  assert.equal(keyframeCopyTime([0], 0, 0), undefined);
  assert.equal(keyframeCopyTime([.1, 1], 1, 1), .9);
  assert.equal(keyframeCopyTime([0, 100], 1, 100, 1), 99);
  const subframe = keyframeCopyTime([.5, .50001], 0, 1)!;
  assert.ok(subframe > .5 && subframe < .50001);
  assert.equal(keyframeCopyTime([NaN], 0), undefined);
  assert.equal(keyframeCopyTime([1], 0, NaN), undefined);
  const large = keyframeCopyTime([1e20], 0, 1e20)!; assert.ok(large > 0 && large < 1e20);
  assert.equal(editCurveKeyframe(Array.from({ length: 64 }, (_, at) => curve(at, 1)), 0, { kind: 'duplicate' }), undefined);
  assert.equal(editPoseKeyframe(Array.from({ length: 32 }, () => pose), 0, { kind: 'duplicate' }), undefined);
  assert.equal(editPoseKeyframe([pose], 0, { kind: 'delete' }), undefined);
});

test('duplicating or deleting cumulative poses keeps other authored arrivals stable, including zero-duration frames at one instant', () => {
  const frames = [0, 1, 0, 1].map((duration, index) => ({ ...pose, duration, x: index, easing: 'easein' as const }));
  const copy = editPoseKeyframe(frames, 2, { kind: 'duplicate' }, 2)!;
  assert.equal(copy.frames[3].x, 2); assert.equal(copy.frames[3].easing, 'easein');
  assert.deepEqual(poseKeyframeTimes(copy.frames), [0, 1, 1, 1.1, 2]);
  const restored = editPoseKeyframe(copy.frames, 3, { kind: 'delete' })!;
  assert.deepEqual(poseKeyframeTimes(restored.frames), [0, 1, 1, 2]);
  const removed = editPoseKeyframe(frames, 1, { kind: 'delete' })!;
  assert.deepEqual(removed.frames.map(frame => [frame.x, frame.duration]), [[0, 0], [2, 1], [3, 1]]);
  const atEnd = editPoseKeyframe(frames, 3, { kind: 'duplicate' }, 2)!;
  near(atEnd.focusAt, 1.9); near(poseKeyframeTimes(atEnd.frames).at(-1)!, 2);
});

test('summary never substitutes a synthetic zero frame and offers each same-time source separately', () => {
  const object = createVisualObject('solid'); object.duration = 2;
  object.keyframes = [{ ...pose, duration: .5 }, { ...pose, duration: 0, x: .3 }];
  object.curves = { opacity: [curve(.5, .9), curve(.5, .3)], x: [curve(2.5, .8)] };
  const groups = performanceKeyframeGroups(object);
  assert.deepEqual(groups.map(([at]) => at), [.5]);
  assert.deepEqual(groups[0][1].map(key => [key.source.kind, key.index]), [['pose', 0], ['pose', 1], ['curve', 0], ['curve', 1]]);
});

test('a menu edit to a retimed visual writes source-clock poses and curves without baking its duration input', () => {
  const project = createProject(), object = createVisualObject('solid'); object.duration = 2; object.retimeOnDuration = true;
  object.keyframes = [{ ...pose, duration: 0 }, { ...pose, duration: 1, y: .7 }]; object.curves = { rotation: [curve(1, 30)] };
  const graph = blueprintFromPerformance(project, [object]); project.blueprints.push(graph);
  const node = graph.nodes.find(item => item.type === 'savedAction')!;
  exposePerformanceInputs(graph, performanceInputs(graph).filter(field => field.nodeId === node.id && field.pinId === 'object_duration'));
  graph.exposedInputs[0].defaultValue = 4;
  const links = structuredClone(graph.links), read = () => compositionObject(project, graph, node.id, object.instanceId);
  const keys = performanceKeyframeGroups(read().action).find(([at]) => at === 2)![1];
  editPerformanceKey(project, graph, node, keys.find(key => key.source.kind === 'pose')!, { kind: 'easing', easing: 'step' }, 0);
  assert.deepEqual(read().object.keyframes, [object.keyframes[0], { ...object.keyframes[1], easing: 'step' }]);
  editPerformanceKey(project, graph, node, keys.find(key => key.source.kind === 'curve')!, { kind: 'duplicate' }, 0);
  const copy = read().object.curves!.rotation![1]; near(copy.at, 1.05); assert.equal(copy.value, 30); assert.equal(copy.easing, 'outquad');
  assert.equal(read().object.duration, 2); assert.equal(read().action.duration, 4); assert.deepEqual(graph.links, links);
});

test('same-time entrance end and after-entrance start edit different units and retain moved-frame collision precedence', () => {
  const project = createProject(), show: Extract<StageAction, { kind: 'show' }> = { kind: 'show', characterId: 'hero', expressionId: 'idle', x: .5, y: .8, scale: 1, layer: 0, transition: 'move', duration: 2, moveOffsets: { x: [curve(0, 0), curve(1, .2)] }, afterOffsets: { x: [curve(0, .3), curve(.5, .4)] } };
  const graph = blueprintFromPerformance(project, [show]), node = graph.nodes.find(item => item.type === 'showCharacter')!;
  const keys = performanceKeyframeGroups(show, 2).find(([at]) => at === 2)![1];
  assert.deepEqual(keys.map(key => key.source.kind), ['entrance', 'after']);
  near(editPerformanceKey(project, graph, node, keys[0], { kind: 'duplicate' }, 2)!, 1.9);
  const preserved = nodeMoveOffsets(node)!; near(preserved.x![1].at, .95); assert.equal(preserved.x![1].easing, 'outquad');
  editPerformanceKey(project, graph, node, keys[1], { kind: 'easing', easing: 'step' }, 2);
  assert.equal(nodeAfterOffsets(node)?.x?.[0].easing, 'step'); assert.deepEqual(nodeMoveOffsets(node), preserved);
  const seconds = moveOffsetTimelineFrames(node, 'x', 2)!; seconds[0] = { ...seconds[0], at: 2 };
  setMoveOffsetTimelineFrames(node, 'x', 2, seconds); assert.equal(nodeMoveOffsets(node)?.x?.at(-1)?.value, 0);
  const after = nodeAfterOffsets(node)!.x!; after[0].at = .5;
  setAfterOffsetCurve(node, 'x', movedFrameLast(after, { kind: 'move', index: 0 }));
  assert.deepEqual(nodeAfterOffsets(node)?.x, [{ ...curve(.5, .3), easing: 'step' }]);
});

test('actor and camera keys write their own node, not another clip sharing the instant', () => {
  const project = createProject(), camera: Extract<StageAction, { kind: 'camera' }> = { kind: 'camera', x: 0, y: 0, zoom: 1, rotation: 0, duration: 1, wait: false, easing: 'linear', curves: { zoom: [curve(.5, 1.3)] } };
  const actor: Extract<StageAction, { kind: 'animate' }> = { kind: 'animate', characterId: 'hero', wait: false, repeat: false, keyframes: [{ ...pose, duration: .5 }], curves: { scale: [curve(.5, .7)] } };
  const graph = blueprintFromPerformance(project, [actor, camera]); project.blueprints.push(graph);
  const [actorNode, cameraNode] = graph.nodes.filter(node => node.type === 'savedAction');
  const keys = performanceKeyframeGroups(actor)[0][1]; assert.equal(keys[0].canDelete, false);
  editPerformanceKey(project, graph, actorNode, keys[1], { kind: 'delete' }, 0);
  const savedActor = rawSavedBlueprintAction(actorNode); assert.ok(savedActor?.kind === 'animate'); assert.equal(savedActor.curves, undefined); assert.deepEqual(savedActor.keyframes, actor.keyframes);
  const key = performanceKeyframeGroups(camera)[0][1][0]; editPerformanceKey(project, graph, cameraNode, key, { kind: 'easing', easing: 'step' }, 0);
  const savedCamera = rawSavedBlueprintAction(cameraNode); assert.ok(savedCamera?.kind === 'camera'); assert.equal(savedCamera.curves!.zoom![0].easing, 'step'); assert.equal(savedCamera.easing, 'linear');
});
