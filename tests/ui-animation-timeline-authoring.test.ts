import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiAnimationTrack, type UiComponent } from '../src/core/model';
import { addUiAnimationTrack, applyUiAnimationTrackSnapshot, createUiAnimationClip, sampleUiAnimationTrack, uiAnimationClipProblems } from '../src/core/ui-animation-clips';
import { builtinUiAnimationPresets, sampleUiAnimationPreset, uiAnimationPresetNeutral } from '../src/core/ui-animation-presets';
import { newUiAnimationPresetDraft, saveUiAnimationPresetDraft } from '../src/core/ui-animation-preset-authoring';
import { creatorWorkflowProjectFormat } from '../src/core/project-format';
import { animationEditTime, duplicateUiMotionKey, editUiMotionKey, prepareUiMotionSampler, recordUiPageKey, recordUiPresetKey } from '../src/core/ui-animation-timeline';
import { prepareUiPageMotion } from '../src/core/ui-animation-page-sampler';
import { resolveUiHierarchy } from '../src/core/ui-hierarchy';

const element = (id: string, x: number): UiComponent => ({ id, kind: 'text', page: 'main', text: id, x, y: .2, width: .25, height: .1 });
const curve = (): UiAnimationTrack => ({ id: 'track', property: 'opacity', componentId: 'lamp', keys: [{ id: 'start', time: 0, value: 1, easing: 'linear' }, { id: 'end', time: 1, value: 0, easing: 'easeout' }] });

test('播放头录制只更新所选对象的属性轨道，同一时刻改数值保留帧 ID 和缓动', () => {
  const project = createProject(), lamp = element('lamp', .1), ship = element('ship', .6);
  project.ui.components.push(lamp, ship);
  const originals = structuredClone(project.ui.components);
  const clip = createUiAnimationClip(project, 'ui:main'), motion = addUiAnimationTrack(clip, lamp, 'x'), other = addUiAnimationTrack(clip, ship, 'y');
  motion.keys[1].value = .7;
  const otherBefore = structuredClone(other), middle = recordUiPageKey(motion, .5, 1, lamp.x);
  assert.ok(Math.abs(middle.value - .4) < 1e-12); editUiMotionKey(motion.keys, middle, { easing: 'easein' }, 1);
  assert.equal(recordUiPageKey(motion, .5, 1, lamp.x, .55), middle);
  assert.deepEqual(motion.keys.map(key => [key.time, key.value, key.easing]), [[0, .1, 'linear'], [.5, .55, 'easein'], [1, .7, 'linear']]);
  assert.deepEqual(other, otherBefore); assert.deepEqual(project.ui.components, originals); assert.deepEqual(uiAnimationClipProblems(project, clip), []);
});

test('移动或复制关键帧不挤走相邻帧；碰撞、无效数值、越界和过期选择不产生部分写入', () => {
  const track = curve(), middle = recordUiPageKey(track, .5, 1, 1, .2); middle.easing = 'step';
  const duplicate = duplicateUiMotionKey(track.keys, 1, 1);
  assert.notEqual(duplicate.id, middle.id); assert.deepEqual([duplicate.time, duplicate.value, duplicate.easing], [.6, .2, 'step']);
  editUiMotionKey(track.keys, middle, { time: .7 }, 1);
  assert.deepEqual(track.keys.map(key => key.id), ['start', duplicate.id, middle.id, 'end']);
  const before = structuredClone(track);
  for (const patch of [{ time: .6 }, { time: 1.1 }, { value: NaN }]) assert.throws(() => editUiMotionKey(track.keys, middle, patch, 1));
  assert.throws(() => editUiMotionKey(track.keys, undefined, { value: .2 }, 1));
  assert.throws(() => recordUiPageKey(track, 0, 1, 1, 2)); assert.throws(() => recordUiPageKey(track, NaN, 1, 1));
  assert.deepEqual(track, before);
});

test('毫秒捕捉不挪动高精度的原关键帧或结尾；满轨允许改帧但不能加帧', () => {
  const track = curve(), end = 1 / 3; track.keys[1].time = end;
  editUiMotionKey(track.keys, track.keys[0], { time: .01711 }, end);
  assert.equal(recordUiPageKey(track, .01711, end, 1, .7).id, 'start');
  assert.equal(recordUiPageKey(track, end, end, 1).id, 'end');
  assert.equal(animationEditTime(100, end), end); assert.equal(animationEditTime(-1, end), 0); assert.equal(animationEditTime(.05351, end), .054);
  track.keys = Array.from({ length: 1024 }, (_, index) => ({ id: `frame_${index}`, time: index, value: 0, easing: 'linear' }));
  assert.equal(recordUiPageKey(track, 9, 1024, 0, .6).value, .6);
  assert.throws(() => recordUiPageKey(track, 9.5, 1024, 0)); assert.throws(() => duplicateUiMotionKey(track.keys, 9, 1024));
  assert.equal(track.keys.length, 1024);
});

test('预览索引按到达帧缓动，与绝对动画、官方相对预设和瞬切边界逐点一致', () => {
  const track = curve(); track.keys[0].time = .25; track.keys[0].value = .8; track.keys[1].easing = 'step'; track.keys.reverse();
  const sample = prepareUiMotionSampler(track.keys, .2);
  for (const time of [0, .1, .25, .5, 1 - 1e-8, 1, 1.7]) assert.equal(sample(time), sampleUiAnimationTrack(track, time, .2));
  assert.equal(sample(1 - 1e-8), .8); assert.equal(sample(1), 0); assert.equal(track.keys[0].id, 'end');
  for (const preset of builtinUiAnimationPresets) for (const row of preset.tracks) {
    const sample = prepareUiMotionSampler(row.keys, uiAnimationPresetNeutral(row.property));
    for (const time of [0, .03, .1234, ...row.keys.map(key => key.time), preset.duration]) assert.equal(sample(time), sampleUiAnimationPreset(preset, time)[row.property]);
  }
});

test('相对预设录制与复制不引入页面、对象或帧 ID；仅保存瞬切草稿时才升级格式', () => {
  const project = createProject(), source = builtinUiAnimationPresets[2], copy = newUiAnimationPresetDraft(project, source), version = project.schemaVersion;
  const row = copy.tracks.find(track => track.property === 'scaleX')!, before = structuredClone(copy.tracks.filter(track => track !== row));
  const expected = sampleUiAnimationPreset(source, .08).scaleX, key = recordUiPresetKey(copy, 'scaleX', .08);
  assert.equal(key.value, expected); editUiMotionKey(row.keys, key, { easing: 'step' }, copy.duration);
  const duplicate = duplicateUiMotionKey(row.keys, row.keys.indexOf(key), copy.duration);
  assert.deepEqual(Object.keys(duplicate).sort(), ['easing', 'time', 'value']); assert.equal(duplicate.easing, 'step');
  assert.deepEqual(copy.tracks.filter(track => track !== row), before); assert.equal(source.tracks[0].keys.length, 3);
  assert.equal(project.schemaVersion, version); assert.ok(!project.ui.animationPresets?.length);
  const saved = saveUiAnimationPresetDraft(project, copy); assert.equal(project.schemaVersion, creatorWorkflowProjectFormat);
  assert.deepEqual(Object.keys(saved).sort(), ['duration', 'id', 'name', 'tracks']); assert.deepEqual(saved.tracks[0].keys, row.keys);
});

test('连续预览重用静止树和瞬切保持段，移动父对象后多个子组件与完整布局逐项一致', () => {
  const lamp = { ...element('lamp', .15), kind: 'panel', objectRoot: true } satisfies UiComponent;
  const child = { ...element('lamp_label', 0), objectId: lamp.id }, sibling = { ...element('lamp_plate', .1), parentId: lamp.id };
  const wall = element('wall', .03), cliff = { ...element('cliff', .8), layer: 8 };
  const components = [cliff, lamp, wall, child, sibling], original = structuredClone(components), hierarchy = { viewport: { width: 1280, height: 720 }, design: true };
  const motion = curve(), opacity = curve(); motion.property = 'x'; motion.keys[0].value = .15; motion.keys[1].value = .6; motion.keys[1].easing = 'step';
  opacity.componentId = sibling.id; opacity.keys[1].easing = 'step';
  const plan = prepareUiPageMotion(components, [motion, opacity], hierarchy), start = plan.sample(0);
  assert.equal(plan.sample(.8), start);
  const end = plan.sample(1);
  assert.notEqual(start, end); assert.equal(start.find(row => row.component.id === wall.id), end.find(row => row.component.id === wall.id));
  const expected = structuredClone(components); applyUiAnimationTrackSnapshot(expected[1], motion, 1); applyUiAnimationTrackSnapshot(expected[4], opacity, 1);
  assert.deepEqual(end, resolveUiHierarchy(expected, hierarchy)); assert.deepEqual(components, original);
  assert.equal(plan.sample(3), end); assert.deepEqual(plan.sample(0), start);
});
