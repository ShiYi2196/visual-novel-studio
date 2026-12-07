import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleActorMotion, type ResolvedActorMotion } from '../src/core/actor-motion';
import { characterStationPose, importActorKeyframeStation, recordActorMotionStation } from '../src/core/character-station-import';
import { sampleActorAnimation, type ActorAnimation } from '../src/core/actor-animation';
import { createProject } from '../src/core/model';
import { putLineActorKeys } from '../src/core/line-actor-keys';

const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} ≠ ${expected}`);
const fixture = () => {
  const project = createProject(); project.width = 1000; project.height = 1000;
  project.assets = [{ id: 'portrait', kind: 'image', name: '偏心透明立绘', path: 'portrait.png', width: 600, height: 1000, visibleBounds: { x: 50, y: 100, width: 300, height: 700 } }];
  project.characters = [{ id: 'actor', name: '角色', color: '#ffffff', expressions: [{ id: 'normal', name: '通常', assetId: 'portrait' }], defaultFramingId: 'full', defaultDisplayPresetId: 'mark', displayPresets: [{ id: 'mark', name: '目标', x: .7, y: 1.2, scale: 9, useDefaultFraming: true }, { id: 'legacy', name: '旧手动', x: .2, y: .8, scale: 5, useDefaultFraming: false }] }];
  return project;
};
const base = { x: .4, y: .9, scale: .7, rotation: 12, opacity: .6 };
const motion = (): ResolvedActorMotion => ({ id: 'motion', duration: 2, amount: 2, curves: { x: [{ at: .5, value: .6, mode: 'fixed', easing: 'step' }], rotation: [{ at: 1, value: 30, mode: 'add', easing: 'ease' }] } });

test('站位导入保留现有缩放并按真实不透明边界对齐所选构图', () => {
  const project = fixture();
  const target = characterStationPose(project, 'actor', 'mark', .5, 'normal', 'full');
  near(target.x - .1 * .5, .7);
  near(target.y - .9 * .5, .06 + .2);
  assert.deepEqual(Object.keys(target), ['x', 'y']);
  const mirrored = characterStationPose(project, 'actor', 'mark', -.5, 'normal', 'full');
  near(mirrored.x, .65); near(mirrored.y, -.19);
});

test('角色默认与继承站位解析为当前角色，旧手动站位不带入旧缩放', () => {
  const project = fixture();
  project.characters.push({ id: 'child', name: '派生', color: '#ffffff', baseCharacterId: 'actor', expressions: [] });
  assert.deepEqual(characterStationPose(project, 'child', 'default', 1, 'normal', 'full'), characterStationPose(project, 'actor', 'mark', 1, 'normal', 'full'));
  assert.deepEqual(characterStationPose(project, 'child', 'legacy', .03), { x: .2, y: .8 });
  assert.throws(() => characterStationPose(project, 'actor', 'gone', 1), /已不存在/);
});

test('同一播放头一次替换两个位置帧，保留原帧模式曲线和其余轨道', () => {
  const original = motion(), snapshot = structuredClone(original);
  const curves = recordActorMotionStation(original, .5, base, { x: .2, y: .8 }, 'add');
  assert.deepEqual(original, snapshot);
  assert.equal(curves.x?.length, 1); assert.equal(curves.x?.[0].easing, 'step'); assert.equal(curves.x?.[0].mode, 'fixed');
  assert.equal(curves.y?.length, 2); assert.equal(curves.y?.[1].mode, 'add'); near(curves.y![1].value, -.05);
  assert.equal(curves.rotation, original.curves.rotation); assert.equal(curves.scale, undefined); assert.equal(curves.opacity, undefined);
  const sampled = sampleActorMotion(base, { ...original, curves }, .5);
  near(sampled.x, .2); near(sampled.y, .8); near(sampled.scale, base.scale); near(sampled.opacity, base.opacity);
  assert.deepEqual(recordActorMotionStation({ ...original, curves }, .5, base, { x: .2, y: .8 }, 'fixed'), curves);
});

test('任一位置轨超限或叠加幅度为零，整次导入拒绝且不改原数据', () => {
  const full = motion(); full.curves.y = Array.from({ length: 64 }, (_, index) => ({ at: index / 63, value: 0, easing: 'linear' }));
  const before = structuredClone(full);
  assert.throws(() => recordActorMotionStation(full, .5, base, { x: .2, y: .8 }, 'add'), /64/); assert.deepEqual(full, before);
  const zero = { ...motion(), amount: 0 };
  assert.throws(() => recordActorMotionStation(zero, .5, base, { x: .2, y: .8 }, 'add'), /幅度为 0/);
  const fixed = recordActorMotionStation(zero, .5, base, { x: .2, y: .8 }, 'fixed'); near(sampleActorMotion(base, { ...zero, curves: fixed }, .5).y, .8);
});

test('写入本句演出使用实际实例和本句时刻，后续采样停留在导入的位置', () => {
  const sheet = { kind: 'linePerformance' as const, id: 'sheet', name: '本句', tracks: [], cues: [], waitForEnd: true };
  const target = characterStationPose(fixture(), 'actor', 'legacy', base.scale);
  const cue = putLineActorKeys(sheet, { characterId: 'actor', instanceId: '2' }, '角色2', 1.75, base, target, 'add');
  assert.ok(cue?.action.kind === 'playActorMotion' && cue.action.motion.source === 'inline');
  assert.equal(cue.at, 1.75); assert.equal(cue.action.instanceId, '2');
  const sampled = sampleActorMotion(base, { id: '', ...cue.action.motion, amount: 1 }, 1);
  near(sampled.x, .2); near(sampled.y, .8); near(sampled.rotation, 12); near(sampled.scale, .7);
});

test('旧姿态帧具有独立位置曲线时，导入同步到生效的曲线且不改其他时刻', () => {
  const action: ActorAnimation = { kind: 'animate', characterId: 'actor', wait: true, repeat: false, keyframes: [{ ...base, duration: .5, easing: 'ease' }, { ...base, x: .6, duration: .5, easing: 'linear' }], curves: { x: [{ at: 0, value: .4, easing: 'linear' }, { at: 1, value: .6, easing: 'ease' }] } };
  const before = structuredClone(action), result = importActorKeyframeStation(action, 0, { x: .2, y: .8 });
  assert.deepEqual(action, before); assert.equal(result.curves?.x?.length, 3); assert.equal(result.curves?.y, undefined);
  const pose = sampleActorAnimation(result, .5, base); near(pose.x, .2); near(pose.y, .8); near(pose.scale, base.scale);
  assert.deepEqual(result.keyframes[1], action.keyframes[1]); assert.deepEqual(result.curves?.x?.at(-1), action.curves?.x?.at(-1));
  const loop = importActorKeyframeStation({ ...action, repeat: true }, 1, { x: .9, y: .8 });
  assert.equal(loop.repeat, true); assert.equal(loop.curves?.x?.[0].value, .4); assert.equal(loop.curves?.x?.at(-1)?.value, .9);
});
