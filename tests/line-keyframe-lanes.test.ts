import assert from 'node:assert/strict';
import test from 'node:test';
import { lineCueKeyframeLanes, editLineObjectFrames } from '../src/core/line-keyframe-lanes';
import { createProject, type LinePerformanceCue } from '../src/core/model';
import { createMediaVisual } from '../src/core/media-command';
import { editCurveKeyframe, poseKeyframeTimes } from '../src/core/timeline-keyframe-edit';
import { sampleActorMotion, resolveActorClip } from '../src/core/actor-motion';

test('object lanes contain only authored keys and resolve preset timing without changing references', () => {
  const project = createProject('轨道');
  project.characters = [{ id: 'actor', name: '角色', color: '#fff', expressions: [], actorMotions: [{ id: 'motion', name: '摇摆', phase: 'any', duration: 2, amount: 1, curves: { rotation: [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: 20, easing: 'step' }] } }] }];
  const cue: LinePerformanceCue = { id: 'cue', trackId: 'track', at: 5, action: { kind: 'playActorMotion', characterId: 'actor', motion: { source: 'preset', id: 'motion', duration: 4 }, wait: false } };
  const before = structuredClone(cue);
  const lanes = lineCueKeyframeLanes(project, cue);
  assert.deepEqual(lanes.map(lane => [lane.key, lane.readOnly, lane.frames.map(frame => frame.at)]), [['rotation', true, [0, 4]]]);
  assert.deepEqual(cue, before);
  if (cue.action.kind !== 'playActorMotion') throw Error('Unexpected fixture');
  const pose = { x: .5, y: 1, scale: 1, rotation: 0, opacity: 1 };
  assert.equal(sampleActorMotion(pose, resolveActorClip(project, cue.action), .5).rotation, 0);
  assert.equal(sampleActorMotion(pose, resolveActorClip(project, cue.action), 1).rotation, 20);
  cue.action.motion = { source: 'inline', duration: 3, curves: { x: [{ at: .5, value: .3, easing: 'linear' }] } };
  assert.deepEqual(lineCueKeyframeLanes(project, cue).map(lane => [lane.key, lane.readOnly, lane.frames[0].at]), [['x', false, 1.5]]);
});

test('static images and sound do not produce empty property rows', () => {
  const project = createProject('空子轨');
  for (const action of [createMediaVisual('image', 'image'), { kind: 'sound' as const, assetId: 'sound' }]) {
    assert.deepEqual(lineCueKeyframeLanes(project, { id: 'cue', trackId: 'track', at: 2, action }), []);
  }
  const missing: LinePerformanceCue = { id: 'cue', trackId: 'track', at: 0, action: { kind: 'playActorMotion', characterId: 'missing', motion: { source: 'preset', id: 'missing' }, wait: false } };
  assert.deepEqual(lineCueKeyframeLanes(project, missing), []);
});

test('image curve editing preserves the object pose and neighbors, and refuses overlapping frame times', () => {
  const project = createProject('图片');
  const action = createMediaVisual('image', 'image', { duration: 3 });
  action.curves = { opacity: [{ at: 0, value: 0, easing: 'linear' }, { at: 2, value: 1, easing: 'ease' }], x: [{ at: 0, value: .5, easing: 'linear' }] };
  const cue: LinePerformanceCue = { id: 'cue', trackId: 'track', at: 5, action };
  const pose = structuredClone(action.keyframes), horizontal = structuredClone(action.curves.x);
  const lane = lineCueKeyframeLanes(project, cue).find(item => item.key === 'opacity')!;
  const copied = editCurveKeyframe(lane.frames, 1, { kind: 'duplicate' }, 3)!;
  assert.ok(editLineObjectFrames(cue, lane, copied.frames, { kind: 'duplicate' }, 1));
  assert.equal(action.curves.opacity?.length, 3);
  assert.deepEqual(action.keyframes, pose); assert.deepEqual(action.curves.x, horizontal);
  const before = structuredClone(cue);
  assert.equal(editLineObjectFrames(cue, lane, [{ ...lane.frames[0] }, { ...lane.frames[1], at: 0 }], { kind: 'move', index: 1 }, 1), false);
  assert.deepEqual(cue, before);
  assert.ok(editLineObjectFrames(cue, lane, [], { kind: 'delete' }, 0));
  assert.deepEqual(lineCueKeyframeLanes(project, cue).map(item => item.key), ['x']);
});

test('pose frame movement retains following absolute times and refuses crossing another frame', () => {
  const project = createProject('整体帧'), action = createMediaVisual('image', 'image', { duration: 4 });
  action.keyframes = [action.keyframes[0], { ...action.keyframes[0], duration: 1, x: .7 }, { ...action.keyframes[0], duration: 2, x: .9 }];
  const cue: LinePerformanceCue = { id: 'cue', trackId: 'track', at: 0, action };
  const lane = lineCueKeyframeLanes(project, cue)[0]; assert.equal(lane.key, 'pose');
  assert.ok(editLineObjectFrames(cue, lane, lane.frames.map((frame, index) => index === 1 ? { ...frame, at: 2 } : frame), { kind: 'move', index: 1 }, 1));
  assert.deepEqual(poseKeyframeTimes(action.keyframes), [0, 2, 3]);
  const before = structuredClone(cue);
  assert.equal(editLineObjectFrames(cue, lane, lane.frames.map((frame, index) => index === 1 ? { ...frame, at: 3.5 } : frame), { kind: 'move', index: 1 }, 1), false);
  assert.deepEqual(cue, before);
});

test('camera zoom is a keyed property of its command and read-only sources cannot be changed', () => {
  const project = createProject('镜头');
  const cue: LinePerformanceCue = { id: 'cue', trackId: 'track', at: 0, action: { kind: 'camera', x: 0, y: 0, zoom: 1, rotation: 0, duration: 2, easing: 'linear', wait: false, curves: { zoom: [{ at: 0, value: 1, easing: 'linear' }, { at: 2, value: 2, easing: 'ease' }] } } };
  const lane = lineCueKeyframeLanes(project, cue)[0]; assert.equal(lane.label, '镜头缩放');
  const before = structuredClone(cue);
  assert.equal(editLineObjectFrames(cue, { ...lane, readOnly: true }, [], { kind: 'delete' }, 0), false);
  assert.deepEqual(cue, before);
  assert.ok(editLineObjectFrames(cue, lane, [], { kind: 'delete' }, 0));
  assert.deepEqual(lineCueKeyframeLanes(project, cue), []);
});
