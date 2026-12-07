import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type Project, type UiAnimationClip, type UiAnimationPreset, type UiComponent } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { sampleUiAnimationTrack, uiAnimationClipProblems, uiAnimationInitial, uiPageAnimations } from '../src/core/ui-animation-clips';
import { createPageClipFromPreset } from '../src/core/ui-animation-preset-to-clip';
import { applyUiAnimationPresetValue, findUiAnimationPreset, sampleUiAnimationPreset } from '../src/core/ui-animation-presets';
import { createUiParameterBinding } from '../src/core/ui-logic';

function control(id: string, page: UiComponent['page'], fields: Partial<UiComponent> = {}): UiComponent {
  return { id, page, kind: 'text', name: '同名对象', text: '画面', x: .125, y: .25, width: .5, height: .375, ...fields };
}

function fixture() {
  const project = createProject('本页动画'), pageId = 'gallery_card';
  const group = control('frame', 'custom', { kind: 'panel', objectRoot: true, layout: { version: 1, scaleX: .8, scaleY: 1.2, rotation: 25 }, style: { opacity: .6 } });
  const root = control('card', 'custom', { parentId: group.id, kind: 'panel', objectRoot: true, layout: { version: 1, scaleX: -2, rotation: -15 }, style: { opacity: .75 } });
  const member = control('icon', 'custom', { kind: 'image', objectId: root.id, x: 0, y: 0, width: 1, height: 1, style: { opacity: .2 } });
  const page = { id: pageId, name: '图册', modal: false, components: [group, root, member] };
  project.ui.customPages = [page];
  project.schemaVersion = 26;
  const preset: UiAnimationPreset = { id: 'entry_pose', name: '入场', duration: 2, tracks: [
    { property: 'x', keys: [{ time: .31234567, value: -.0625, easing: 'easein' }, { time: 1, value: .25, easing: 'step' }] },
    { property: 'y', keys: [{ time: 0, value: .25, easing: 'ease' }, { time: 2, value: 0, easing: 'linear' }] },
    { property: 'scaleX', keys: [{ time: 0, value: .5, easing: 'linear' }, { time: 1.5, value: -.25, easing: 'easeout' }] },
    { property: 'scaleY', keys: [{ time: 1, value: 0, easing: 'step' }] },
    { property: 'layoutRotation', keys: [{ time: .75, value: 120, easing: 'ease' }] },
    { property: 'opacity', keys: [{ time: 0, value: 0, easing: 'linear' }, { time: .625, value: .5, easing: 'easeout' }] },
  ] };
  project.ui.animationPresets = [preset];
  return { project, pageId, page, group, root, member, preset };
}

function ids(clip: UiAnimationClip) {
  return [clip.id, ...clip.tracks.flatMap(track => [track.id, ...track.keys.map(key => key.id)])];
}

function refuses(project: Project, action: () => void, problem: RegExp) {
  const before = structuredClone(project), animations = project.ui.animations;
  assert.throws(action, problem);
  assert.deepEqual(project, before);
  assert.equal(project.ui.animations, animations);
}

test('选择实挂成员时所有轨道归所属对象，按局部设计值固化六轴，补中性首帧并保留精确时刻、瞬切和尾部保持', () => {
  const { project, pageId, page, root, member, preset } = fixture(), original = structuredClone(page);
  const clip = createPageClipFromPreset(project, pageId, member.id, preset.id);
  assert.deepEqual([clip.name, clip.pageId, clip.uiInstanceId, clip.duration], [preset.name, pageId, undefined, 2]);
  assert.deepEqual(clip.tracks.map(track => track.property), preset.tracks.map(track => track.property));
  for (const [index, track] of clip.tracks.entries()) {
    const curve = preset.tracks[index], base = uiAnimationInitial(root, curve.property);
    assert.equal(track.componentId, root.id);
    const saved = track.keys.map(({ time, value, easing }) => [time, value, easing]);
    assert.deepEqual(saved, [...(curve.keys[0].time > 0 ? [[0, base, 'linear']] : []), ...curve.keys.map(key => [key.time, applyUiAnimationPresetValue(curve.property, base, key.value), key.easing])]);
    for (const time of [0, .12, .31234567, .62499, .625, .75, .99999, 1, 1.5, 2, 3]) {
      const relative = sampleUiAnimationPreset(preset, time)[curve.property]!;
      const actual = sampleUiAnimationTrack(track, time, 777), expected = applyUiAnimationPresetValue(curve.property, base, relative);
      assert.ok(Math.abs(actual - expected) < 1e-10, `${curve.property}@${time}: ${actual} ≠ ${expected}`);
    }
  }
  assert.deepEqual(uiAnimationClipProblems(project, clip), []);
  assert.deepEqual(projectSchema.parse(project).ui.animations, [clip]);
  assert.deepEqual(page, original);
});

test('两次复制生成全新编号和同页唯一名称；编辑任一副本或删除源预设不影响另一副本和原件', () => {
  const { project, pageId, root, preset } = fixture(), before = structuredClone(project);
  preset.name = '景' + '𠮷'.repeat(59) + '段';
  const created = mutateProject(project, draft => { createPageClipFromPreset(draft, pageId, root.id, preset.id); });
  const first = created.ui.animations![0], firstSnapshot = structuredClone(first);
  assert.equal(project.ui.animations, undefined);
  assert.equal(created.ui.customPages, project.ui.customPages);
  assert.equal(created.ui.animationPresets, project.ui.animationPresets);
  const second = createPageClipFromPreset(created, pageId, root.id, preset.id), allIds = [...ids(first), ...ids(second)];
  assert.equal(first.name, preset.name); assert.equal(second.name, '景' + '𠮷'.repeat(58) + ' 2');
  assert.equal(new Set(allIds).size, allIds.length); assert.ok(!allIds.includes(preset.id));
  second.tracks[0].keys[1].value = .91; second.tracks[2].keys.pop();
  assert.deepEqual(first, firstSnapshot); assert.deepEqual(preset.tracks, before.ui.animationPresets![0].tracks);
  delete created.ui.animationPresets;
  assert.deepEqual(uiAnimationClipProblems(created, first), []); assert.equal(project.ui.animationPresets![0], preset);
});

test('系统页取当前继承方案的真实对象，隐藏或跨页目标不回退；自定义页独立于界面方案', () => {
  const project = createProject(), base = control('old_label', 'main', { style: { opacity: .4 } });
  project.ui.components = [base, control('other', 'say')];
  project.ui.instances = [{ id: 'alternate', name: '另一套', components: [{ ...base, style: { opacity: .9 } }] }, { id: 'child_scheme', name: '继承', baseUiId: 'alternate', components: [] }];
  project.ui.customPages = [{ id: 'overlay', name: '弹窗', modal: true, components: [control('custom_label', 'custom')] }];
  const official = findUiAnimationPreset(project.ui, 'builtin_fade_in')!, original = structuredClone(official);
  const copy = (pageId: string, id: string) => createPageClipFromPreset(project, pageId, id, official.id);
  const first = copy('ui:main', base.id); assert.equal(first.uiInstanceId, 'base'); assert.equal(first.tracks[0].keys.at(-1)?.value, .4);
  project.ui.activeInstanceId = 'child_scheme';
  const second = copy('ui:main', base.id); assert.equal(second.uiInstanceId, 'child_scheme'); assert.equal(second.tracks[0].keys.at(-1)?.value, .9);
  assert.deepEqual(uiPageAnimations(project, 'ui:main'), [second]); assert.equal(first.name, second.name);
  assert.equal(project.ui.instances[1].components.length, 0);
  const custom = copy('overlay', 'custom_label'); assert.ok(!Object.hasOwn(custom, 'uiInstanceId'));
  assert.equal(custom.tracks[0].keys.at(-1)?.value, 1);
  assert.equal(project.schemaVersion, 1);
  for (const [page, target] of [['ui:main', 'other'], ['overlay', base.id], ['ui:missing', base.id], ['ui:main', 'gone']]) refuses(project, () => copy(page, target), /页面|方案/);
  project.ui.instances[1].hiddenComponentIds = [base.id]; refuses(project, () => copy('ui:main', base.id), /页面|方案/);
  project.ui.activeInstanceId = 'gone'; refuses(project, () => copy('ui:main', base.id), /方案/);
  assert.deepEqual(project.ui.components[0], base); assert.deepEqual(official, original);
});

test('普通旧控件可用官方预设；只按生成片段本身所需格式升版，不把官方曲线存进作品', () => {
  const project = createProject(), legacy = control('old_button', 'main', { kind: 'button' });
  project.ui.components = [legacy];
  const fade = createPageClipFromPreset(project, 'ui:main', legacy.id, 'builtin_fade_out');
  assert.equal(project.schemaVersion, 1); assert.equal(fade.tracks[0].componentId, legacy.id);
  createPageClipFromPreset(project, 'ui:main', legacy.id, 'builtin_scale_in');
  assert.equal(project.schemaVersion, 22); assert.equal(project.ui.animationPresets, undefined);
  assert.equal(projectSchema.parse(project).schemaVersion, 22);
});

test('同方案重复对象、断开的继承链和重复页面编号不能静默匹配到第一个对象', () => {
  const project = createProject(), legacy = control('label', 'main');
  project.ui.components = [legacy, { ...legacy, x: .9 }];
  const copy = () => createPageClipFromPreset(project, 'ui:main', legacy.id, 'builtin_fade_in');
  refuses(project, copy, /重复/); project.ui.components.pop();
  project.ui.instances = [{ id: 'branch', name: '派生', baseUiId: 'gone', components: [] }];
  project.ui.activeInstanceId = 'branch'; refuses(project, copy, /继承/);
  project.ui.instances[0].baseUiId = 'branch'; refuses(project, copy, /继承/);
  const page = { id: 'popup', name: '弹窗', modal: true, components: [control('custom_label', 'custom')] };
  project.ui.customPages = [page, { ...page, components: [] }];
  refuses(project, () => createPageClipFromPreset(project, page.id, 'custom_label', 'builtin_fade_in'), /页面编号重复/);
});

test('零时长、零设计缩放和镜像有效，零倍率不产生无法按 JSON 原样往返的负零', () => {
  const { project, pageId, root, preset } = fixture();
  root.layout = { version: 1, scaleX: 0, scaleY: -2 }; root.style = { opacity: 0 };
  preset.duration = 0;
  preset.tracks = [{ property: 'scaleX', keys: [{ time: 0, value: -8, easing: 'easein' }] }, { property: 'scaleY', keys: [{ time: 0, value: 0, easing: 'step' }] }, { property: 'opacity', keys: [{ time: 0, value: .5, easing: 'linear' }] }];
  const clip = createPageClipFromPreset(project, pageId, root.id, preset.id);
  assert.equal(clip.duration, 0); assert.deepEqual(clip.tracks.map(track => track.keys.map(key => key.value)), [[0], [0], [0]]);
  assert.deepEqual(JSON.parse(JSON.stringify(clip)), clip);
});

test('选中成员、对象根或祖先锁定均整笔拒绝；只检查本次轨道受控项，不写回参数或整组来源', () => {
  const { project, pageId, group, root, member, preset } = fixture(), copy = () => createPageClipFromPreset(project, pageId, member.id, preset.id);
  for (const part of [member, root, group]) { part.editor = { locked: true }; refuses(project, copy, /解锁|锁定/); delete part.editor; }
  project.variables.push({ id: 'alpha', name: '透明度', type: 'number', initial: .4, persistent: false });
  for (const mode of ['follow', 'sync'] as const) {
    root.propertyControls = { opacity: { mode, parameterId: 'alpha' } }; refuses(project, copy, /不透明度.*关联/);
  }
  root.propertyControls = { visible: { mode: 'follow', parameterId: 'missing' } };
  root.transformInput = { pageId, parameterId: 'pose' };
  project.ui.pageInterfaces = { [pageId]: { version: 1, inputs: [{ id: 'pose', name: '姿态', direction: 'input', dataType: 'uiTransform', required: false, defaultValue: {} }], outputs: [] } };
  refuses(project, copy, /整组变换/); delete root.transformInput;
  member.propertyControls = { opacity: { mode: 'follow', parameterId: 'alpha' } };
  assert.ok(copy().tracks.every(track => track.componentId === root.id));
  assert.equal(project.variables.at(-1)?.initial, .4); assert.equal(member.propertyControls.opacity.parameterId, 'alpha');
});

test('无可见功能的纯逻辑对象、无效成员归属、未知布局与不可旋转的重复行不产生片段', () => {
  const { project, pageId, page, root, member, preset } = fixture();
  const copy = (id: string) => createPageClipFromPreset(project, pageId, id, preset.id);
  const logic = control('logic', 'custom', { kind: 'panel', objectRoot: true, controller: { version: 1, routes: [] } });
  page.components.push(logic);
  refuses(project, () => copy(logic.id), /可动画外观/);
  member.objectId = 'removed'; refuses(project, () => copy(member.id), /父级|对象/); member.objectId = root.id;
  root.layout = { version: 3 }; refuses(project, () => copy(root.id), /布局版本/); root.layout = { version: 1 };
  root.repeat = { source: 'history' }; refuses(project, () => copy(root.id), /重复列表/);
});

test('旧定时联动持续写入的属性不可制成绝对轨，其他不相关的属性仍可复制', () => {
  const { project, pageId, root, preset } = fixture();
  project.variables.push({ id: 'offset', name: '位置', type: 'number', initial: .35, persistent: false });
  const binding = createUiParameterBinding(project, root.id, 'x', 'offset', pageId), original = structuredClone(binding);
  refuses(project, () => createPageClipFromPreset(project, pageId, root.id, preset.id), /横向位置.*关联/);
  const fade = createPageClipFromPreset(project, pageId, root.id, 'builtin_fade_in');
  assert.deepEqual(fade.tracks.map(track => track.property), ['opacity']);
  assert.deepEqual(binding, original); assert.equal(project.variables.at(-1)?.initial, .35);
});

test('失效或冲突预设、坏值、重复帧与超限拒绝，已有片段、原预设和版本保持不动', () => {
  const { project, pageId, root, preset } = fixture(), copy = () => createPageClipFromPreset(project, pageId, root.id, preset.id);
  refuses(project, () => createPageClipFromPreset(project, pageId, root.id, 'missing'), /预设/);
  project.ui.animationPresets!.push(structuredClone(preset)); refuses(project, copy, /重复/); project.ui.animationPresets!.pop();
  const key = { time: .5, value: 1, easing: 'linear' as const };
  for (const keys of [[{ ...key, value: 1.1 }], [{ ...key, value: NaN }], [key, { ...key }], [{ ...key, time: 3 }]]) {
    preset.tracks = [{ property: 'opacity', keys }]; refuses(project, copy, /预设/);
  }
  const keys = Array.from({ length: 1024 }, (_, index) => ({ ...key, time: (index + 1) / 1024 }));
  preset.tracks = [{ property: 'opacity', keys }]; refuses(project, copy, /1024/);
  keys[0].time = 0; assert.equal(copy().tracks[0].keys.length, 1024);
  project.ui.animations = Array.from({ length: 256 }, (_, index) => ({ id: `clip_${index}`, pageId, name: `片段 ${index}`, duration: 0, tracks: [] }));
  refuses(project, copy, /256/);
});

test('相对值有限但绝对乘积、插值差或祖先子树的屏幕几何溢出时不留下任何轨道', () => {
  const { project, pageId, group, root, preset } = fixture(), copy = () => createPageClipFromPreset(project, pageId, root.id, preset.id);
  for (const property of ['scaleX', 'x', 'layoutRotation'] as const) {
    preset.tracks = [{ property: 'opacity', keys: [{ time: 0, value: .2, easing: 'linear' }] }, { property, keys: [{ time: .5, value: 1e308, easing: 'ease' }] }];
    refuses(project, copy, /布局范围/);
  }
  root.layout = { version: 1, scaleX: 1.5 };
  preset.tracks = [{ property: 'scaleX', keys: [{ time: 0, value: -8e307, easing: 'linear' }, { time: 1, value: 8e307, easing: 'linear' }] }];
  refuses(project, copy, /布局范围/);
  group.layout = { version: 1, scaleX: 1e150 };
  preset.tracks = [{ property: 'scaleX', keys: [{ time: .5, value: 1e160, easing: 'linear' }] }];
  refuses(project, copy, /布局范围/);
});
