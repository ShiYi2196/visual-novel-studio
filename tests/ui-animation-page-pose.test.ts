import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiAnimationClip, type UiAnimationTrack, type UiComponent } from '../src/core/model';
import { sampleUiAnimationTrack, uiAnimationClipProblems, uiAnimationInitial } from '../src/core/ui-animation-clips';
import { previewUiPagePoseRetime, recordUiPagePose, uiPagePoseChanges, uiPagePoseFields } from '../src/core/ui-animation-page-pose';
import { withUiControllerPageInput } from '../src/core/ui-controller-page-ports';
import { resolveUiDesignControllerPage, uiDesignPageSnapshot } from '../src/core/ui-design-page-preview';

function fixture() {
  const project = createProject('姿态录制');
  const parent: UiComponent = { id: 'parent', kind: 'panel', objectRoot: true, page: 'custom', text: '', x: .1, y: .2, width: .8, height: .6 };
  const owner: UiComponent = { ...parent, id: 'gauge', parentId: parent.id, x: .05, width: .25 };
  const member: UiComponent = { ...parent, id: 'bar', kind: 'progress', objectRoot: undefined, objectId: owner.id, x: 0, y: 0, width: 1, height: 1, value: .15, style: { opacity: .9 } };
  const components = [parent, owner, member], pageId = 'qa_pose';
  project.ui.customPages.push({ id: pageId, name: '录帧页', modal: false, components });
  const clip: UiAnimationClip = { id: 'clip', name: '对象动画', pageId, duration: 2, tracks: [] };
  (project.ui.animations ??= []).push(clip);
  const fields = (selected = owner, current = clip, preview = components) => uiPagePoseFields(project, current, components, selected.id, preview);
  return { project, parent, owner, member, components, clip, fields };
}

test('视口首次在任意真实时间只录变化轴；起点用设计值，结尾保持最后姿态', () => {
  const { project, owner, components, clip, fields } = fixture(), before = structuredClone(components), at = 1 / 3;
  assert.deepEqual(uiPagePoseChanges(clip, fields(), at, { x: owner.x, y: owner.y }), []);
  const recorded = recordUiPagePose(clip, fields(), at, { x: .43, y: owner.y })!;
  assert.deepEqual(clip.tracks, []); assert.deepEqual(components, before);
  assert.equal(recorded.clip.tracks.length, 1); const [track] = recorded.clip.tracks;
  assert.deepEqual([track.componentId, track.property, track.keys.length, track.keys[0].time, track.keys[0].value], [owner.id, 'x', 1, at, .43]);
  const sample = (time: number) => sampleUiAnimationTrack(track, time, uiAnimationInitial(owner, 'x'));
  assert.equal(sample(0), owner.x); assert.ok(Math.abs(sample(at / 2) - .24) < 1e-12);
  assert.equal(sample(at), .43); assert.equal(sample(clip.duration), .43); assert.deepEqual(uiAnimationClipProblems(project, recorded.clip), []);
  assert.equal(recordUiPagePose(recorded.clip, fields(owner, recorded.clip), at, { x: sample(at) }), undefined);
});

test('一次录制可同时写所属对象空间轨及实挂成员自己的不透明度和进度，设计组件不变', () => {
  const { project, components, owner, member, clip, fields } = fixture(), before = structuredClone(components);
  const values = { x: .23, y: .48, width: .4, height: .2, scaleX: -1, scaleY: 1.5, layoutRotation: 25, opacity: .65, value: .8 };
  const written = recordUiPagePose(clip, fields(member), .7123456, values)!;
  assert.equal(written.keys.length, Object.keys(values).length);
  for (const track of written.clip.tracks) {
    assert.equal(track.componentId, track.property === 'opacity' || track.property === 'value' ? member.id : owner.id);
    assert.deepEqual(track.keys.map(key => [key.time, key.value]), [[.7123456, values[track.property]]]);
  }
  assert.equal(new Set(written.keys.flatMap(key => [key.trackId, key.keyId])).size, 18);
  assert.deepEqual(uiAnimationClipProblems(project, written.clip), []); assert.deepEqual(components, before);
  assert.ok(!fields(owner).some(field => field.property === 'value'));
});

test('覆盖现有高精度帧保留 ID 与缓动；其他属性、其他帧和作者已设置的结尾不变', () => {
  const { owner, clip, fields } = fixture(), at = .3761369;
  const track: UiAnimationTrack = { id: 'rotation', componentId: owner.id, property: 'layoutRotation', keys: [{ id: 'middle', time: at, value: 20, easing: 'step' }, { id: 'return', time: 2, value: 0, easing: 'easein' }] };
  const other: UiAnimationTrack = { id: 'y', componentId: owner.id, property: 'y', keys: [{ id: 'y-mid', time: 1, value: .9, easing: 'linear' }] };
  clip.tracks.push(track, other);
  const change = recordUiPagePose(clip, fields(), at, { layoutRotation: -45, y: sampleUiAnimationTrack(other, at, owner.y) })!;
  assert.deepEqual(change.keys, [{ trackId: track.id, keyId: 'middle', property: 'layoutRotation' }]);
  assert.deepEqual(change.clip.tracks[0].keys[0], { id: 'middle', time: at, value: -45, easing: 'step' });
  assert.equal(change.clip.tracks[0].keys[1], track.keys[1]); assert.equal(change.clip.tracks[1], other); assert.equal(track.keys[0].value, 20);
});

test('每字段菱形可以明确记录不变的插值，重复按不复制；零时长只在零点录一帧', () => {
  const { owner, clip, fields } = fixture(); clip.duration = 0;
  assert.equal(recordUiPagePose(clip, fields(), 0, { width: owner.width }), undefined);
  const anchor = recordUiPagePose(clip, fields(), 0, { width: owner.width }, 'width')!;
  assert.deepEqual(anchor.clip.tracks[0].keys.map(key => [key.time, key.value]), [[0, owner.width]]);
  assert.equal(recordUiPagePose(anchor.clip, fields(owner, anchor.clip), 0, { width: owner.width }, 'width'), undefined);
  assert.throws(() => recordUiPagePose(clip, fields(), .01, { width: .4 }), /时间/);
});

test('对象、挂载和祖先任一锁定，或属性不适用、非有限、越界时，整批均不修改', () => {
  const { owner, parent, member, clip, fields } = fixture();
  for (const item of [parent, owner, member]) {
    item.editor = { locked: true }; assert.throws(() => recordUiPagePose(clip, fields(member), .5, { opacity: .5, x: .4 }), /锁定/); delete item.editor;
  }
  for (const invalid of [{ x: .2, value: .9 }, { y: .3, opacity: 1.02 }, { x: 1, height: -2 }, { x: .1, scaleX: NaN }]) {
    assert.throws(() => recordUiPagePose(clip, fields(), 1, invalid));
  }
  assert.throws(() => recordUiPagePose(clip, fields(), NaN, { y: .3 })); assert.deepEqual(clip.tracks, []);
  member.objectId = 'missing'; assert.ok(!fields(member).some(field => field.property === 'x'));
});

test('插值基准跟随预览的设计快照；单向参数或页面输入只读，不为未变化的只读轴建轨', () => {
  const { owner, member, components, clip, fields } = fixture(); owner.propertyControls = { x: { mode: 'follow', parameterId: 'absent' } };
  const preview = components.map(item => item.id === owner.id ? { ...item, x: .7 } : item.id === member.id ? withUiControllerPageInput({ ...item, value: .3 }, 'value', { pageId: clip.pageId, parameterId: 'progress', type: 'number', initial: .3 }) : item);
  const prepared = fields(member, clip, preview);
  assert.equal(prepared.find(field => field.property === 'x')?.sample(0), .7); assert.ok(prepared.find(field => field.property === 'x')?.blocked);
  assert.equal(prepared.find(field => field.property === 'value')?.sample(0), .3); assert.throws(() => recordUiPagePose(clip, prepared, .7, { value: .7 }), /页面输入/);
  assert.deepEqual(recordUiPagePose(clip, prepared, .7, { x: .7, y: .6 })?.keys.map(key => key.property), ['y']);
});

test('页面控制器的输入或变量显示路由即使未写在目标上也作为动画面板的设计基准', () => {
  const { project, owner, member, components, clip, fields } = fixture();
  (project.ui.pageInterfaces ??= {})[clip.pageId] = { version: 1, inputs: [{ id: 'progress', name: '进度', dataType: 'number', direction: 'input', required: false, defaultValue: .61 }], outputs: [] };
  project.variables.push({ id: 'gaugeLevel', name: '当前进度', type: 'number', initial: .74, persistent: false });
  for (const [route, expected] of [[{ kind: 'pageInput', pageId: clip.pageId, parameterId: 'progress', property: 'value', targetId: member.id }, .61],
    [{ kind: 'display', parameterId: 'gaugeLevel', property: 'value', targetId: member.id }, .74]] as const) {
    owner.controller = { version: 1, routes: [route] };
    const projection = resolveUiDesignControllerPage(project, components, clip.pageId);
    assert.deepEqual(projection.problems, []);
    const preview = projection.components.map(item => uiDesignPageSnapshot(project, item).component);
    const progress = fields(member, clip, preview).find(field => field.property === 'value')!;
    assert.equal(progress.sample(.4), expected); assert.ok(progress.blocked); assert.equal(member.value, .15); assert.equal(member.propertyControls, undefined);
  }
});

test('按住菱形时按临时重定时曲线和投影后的设计值采样，碰撞与取消都不改原帧', () => {
  const { owner, components, clip, fields } = fixture();
  const track: UiAnimationTrack = { id: 'pos', componentId: owner.id, property: 'x', keys: [{ id: 'move', time: 1, value: .8, easing: 'linear' }, { id: 'hold', time: 2, value: .4, easing: 'step' }] };
  clip.tracks.push(track);
  const prepared = fields(owner, clip, components.map(item => item.id === owner.id ? { ...item, x: .6 } : item));
  const drag = { trackId: track.id, keyId: 'move', originalTime: 1, previewTime: .5 }, moved = previewUiPagePoseRetime(prepared, drag)!;
  assert.equal(moved.sample(0), .6); assert.equal(moved.sample(.25), .7); assert.equal(moved.sample(.5), .8); assert.equal(moved.sample(1.95), .8);
  assert.deepEqual(moved.keys.map(key => key.time), [.5, 2]); assert.deepEqual(track.keys.map(key => key.time), [1, 2]);
  assert.equal(previewUiPagePoseRetime(prepared, { ...drag, previewTime: 2 }), undefined); assert.equal(previewUiPagePoseRetime(prepared), undefined);
  assert.equal(moved.field.sample(.5), .7);
});

test('轨道数与单轨帧数按整个手势预检；满额仍能覆盖原帧，但另一轴失败不留下半次修改', () => {
  const { owner, clip, fields } = fixture();
  const full: UiAnimationTrack = { id: 'full', componentId: owner.id, property: 'x', keys: Array.from({ length: 1024 }, (_, index) => ({ id: `key_${index}`, time: index / 1024, value: .2, easing: 'linear' })) };
  clip.tracks.push(full); const original = structuredClone(clip);
  assert.throws(() => recordUiPagePose(clip, fields(), 1.2345, { y: .3, x: .4 }), /1024/);
  assert.deepEqual(clip, original); assert.equal(recordUiPagePose(clip, fields(), .5, { x: .4 })?.keys[0].keyId, 'key_512');
  clip.tracks.push(...Array.from({ length: 126 }, (_, index): UiAnimationTrack => ({ ...full, id: `row_${index}`, componentId: `other_${index}`, keys: [full.keys[0]] })));
  assert.throws(() => recordUiPagePose(clip, fields(), 0, { scaleX: 2, scaleY: 2 }), /128/);
  assert.equal(clip.tracks.length, 127); const atLimit = recordUiPagePose(clip, fields(), 0, { scaleX: 2 })!.clip;
  assert.equal(atLimit.tracks.length, 128); assert.throws(() => recordUiPagePose(atLimit, fields(owner, atLimit), .5, { x: .4, scaleY: 2 }), /128/);
  assert.equal(full.keys[512].value, .2);
});
