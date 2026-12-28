import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { uiAnimationInitial } from '../src/core/ui-animation-clips';
import { prepareUiPageMotion } from '../src/core/ui-animation-page-sampler';
import { applyUiPresetSample } from '../src/core/ui-animation-preset-geometry';
import { builtinUiAnimationPresets, customUiAnimationPresetSchema, sampleUiAnimationPreset, type UiAnimationPreset } from '../src/core/ui-animation-presets';
import { resolveUiHierarchy } from '../src/core/ui-hierarchy';
import { checkUiPresetCanvasGeometry, recordUiPresetCanvasPose, uiPresetCanvasEdits, uiPresetOpeningTime, uiPresetPreviewClip, uiPresetPreviewPage } from '../src/renderer/ui-preset-page-preview';

const widget = (id: string, patch: Partial<UiComponent> = {}): UiComponent => ({ id, page: 'custom', kind: 'text', text: id, x: .25, y: .125, width: .35, height: .2, ...patch });
const fade = (): UiAnimationPreset => ({ ...structuredClone(builtinUiAnimationPresets[0]), id: 'page_preview_fade' });
const close = (actual: number | undefined, expected: number) => assert.ok(actual !== undefined && Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`);

test('仅编辑器的初始播放头避开淡入透明首帧，真实零秒、常规预设和全透明预设均不改写', () => {
  const entering = fade(), original = structuredClone(entering), frames = entering.tracks[0].keys;
  assert.equal(uiPresetOpeningTime(entering), frames[1].time);
  assert.equal(sampleUiAnimationPreset(entering, 0).opacity, 0);
  assert.deepEqual(entering, original);
  for (const preset of builtinUiAnimationPresets) {
    if (sampleUiAnimationPreset(preset, 0).opacity === 0) assert.ok((sampleUiAnimationPreset(preset, uiPresetOpeningTime(preset)).opacity ?? 0) > 0);
    else assert.equal(uiPresetOpeningTime(preset), 0);
  }
  frames[1].value = 0;
  assert.equal(uiPresetOpeningTime(entering), 0);
  frames[0].time = .05; frames[1].value = 1;
  assert.equal(uiPresetOpeningTime(entering), 0);
});

test('预设保持当前方案与页面，附着文字选所属对象，隐藏或纯逻辑对象不挤占默认预览', () => {
  const project = createProject(), base = widget('base', { page: 'main' }), variant = widget('variant', { page: 'main' });
  project.ui.components = [base]; project.ui.instances = [{ id: 'alternate', name: '另一方案', components: [variant], hiddenComponentIds: [base.id] }]; project.ui.activeInstanceId = 'alternate';
  const root = widget('window', { kind: 'panel', objectRoot: true }), label = widget('label', { objectId: root.id }), nested = widget('nested', { parentId: root.id });
  const logic = widget('logic', { kind: 'panel', objectRoot: true, controller: { version: 1, routes: [] } }), hidden = widget('hidden', { editor: { hidden: true } });
  const transparent = widget('transparent', { style: { opacity: 0 } }), outside = widget('outside', { x: 2 });
  project.ui.customPages.push({ id: 'page_preview', name: '真实页面', modal: false, components: [logic, hidden, transparent, outside, root, label, nested] });
  const before = structuredClone(project), custom = uiPresetPreviewPage(project, 'page_preview'), main = uiPresetPreviewPage(project, 'ui:main');
  assert.equal(custom.targetFor()?.id, root.id); assert.equal(custom.targetFor(label.id)?.id, root.id); assert.equal(custom.targetFor(nested.id)?.id, nested.id);
  assert.deepEqual(custom.targets.map(target => target.id), [transparent.id, outside.id, root.id, nested.id]); assert.equal(custom.targetFor(variant.id)?.id, root.id);
  assert.equal(custom.targetFor(transparent.id)?.id, transparent.id); assert.equal(custom.targetFor(outside.id)?.id, outside.id);
  assert.deepEqual(main.source.map(component => component.id), [variant.id]); assert.equal(main.targetFor()?.id, variant.id);
  assert.equal(uiPresetPreviewClip('ui:main', fade(), main.targetFor(), main.uiInstanceId).uiInstanceId, 'alternate');
  assert.deepEqual(project, before);
});

test('相对曲线叠加在绑定后的局部底值，六属性、瞬切、留尾和同页未选兄弟与共同渲染器一致', () => {
  const project = createProject(), root = widget('animated', { objectRoot: true, kind: 'panel', layout: { version: 1, rotation: 15, scaleX: -2, scaleY: .5 }, style: { opacity: .8 }, propertyControls: { x: { mode: 'follow', parameterId: 'base_x' } } });
  project.variables.push({ id: 'base_x', type: 'number', name: '实际横向底值', initial: .4, persistent: false });
  const child = widget('caption', { objectId: root.id }), other = widget('other');
  project.ui.customPages.push({ id: 'preview', name: '预演', modal: false, components: [root, child, other] });
  const projectBefore = structuredClone(project), scene = uiPresetPreviewPage(project, 'preview'), target = scene.targetFor(child.id)!;
  assert.equal(target.x, .4); assert.equal(scene.source[0].x, .25);
  const preset: UiAnimationPreset = { id: 'relative', name: '相对曲线', duration: 2, tracks: [
    { property: 'x', keys: [{ time: .5, value: .125, easing: 'easein' }] },
    { property: 'y', keys: [{ time: 0, value: 0, easing: 'linear' }, { time: 1, value: -.05, easing: 'easeout' }] },
    { property: 'scaleX', keys: [{ time: 0, value: .75, easing: 'linear' }, { time: 1, value: 1.25, easing: 'step' }] },
    { property: 'scaleY', keys: [{ time: 1, value: .5, easing: 'ease' }] },
    { property: 'layoutRotation', keys: [{ time: 1, value: 30, easing: 'linear' }] },
    { property: 'opacity', keys: [{ time: 0, value: 0, easing: 'linear' }, { time: 1, value: .5, easing: 'easeout' }] },
  ] };
  const before = structuredClone(preset), clip = uiPresetPreviewClip('preview', preset, target), options = { viewport: project, design: true };
  const page = prepareUiPageMotion(scene.components, clip.tracks, options);
  for (const time of [0, .25, .5, .9999, 1, 1.75, 2, .9999, .25, 0]) {
    const expected = applyUiPresetSample(target, sampleUiAnimationPreset(preset, time)), pose = page.localPose(target.id, time);
    const { rows: display, motion } = page.sampleFrame(time);
    assert.deepEqual(motion.map(item => item.componentId), [target.id]);
    for (const { property } of preset.tracks) {
      close(pose[property], uiAnimationInitial(expected, property));
      close(motion[0].values[property], uiAnimationInitial(expected, property));
    }
    const reference = resolveUiHierarchy(scene.components.map(item => item.id === target.id ? expected : item), options);
    for (const component of [child, other]) {
      const actual = display.find(row => row.component.id === component.id)!, wanted = reference.find(row => row.component.id === component.id)!;
      actual.geometry!.matrix.forEach((value, index) => close(value, wanted.geometry!.matrix[index])); close(actual.component.style?.opacity, wanted.component.style!.opacity!);
    }
  }
  assert.deepEqual(preset, before); assert.deepEqual(project, projectBefore);
});

test('一次画布手势按当前目标反推相对值：合并多轴、保留原帧缓动且不写宽高或目标标识', () => {
  const target = widget('current_target', { layout: { version: 1, rotation: 10, scaleX: -2, scaleY: .5 } });
  const draft = fade(), before = structuredClone(draft), at = .12;
  const pose = { x: .5, y: .25, scaleX: -1, scaleY: 1, layoutRotation: 40, width: .99, height: .01 };
  const recorded = recordUiPresetCanvasPose(draft, target, pose, at);
  assert.equal(recorded.length, 5); assert.ok(recorded.every(edit => edit.time === at));
  assert.deepEqual(Object.fromEntries(draft.tracks.slice(1).map(track => [track.property, track.keys.find(key => key.time === at)!.value])), { x: .25, y: .125, scaleX: .5, scaleY: 2, layoutRotation: 30 });
  assert.deepEqual(draft.tracks[0], before.tracks[0]); assert.deepEqual(uiPresetCanvasEdits(draft, target, pose, at), []);
  const horizontal = draft.tracks.find(track => track.property === 'x')!, existing = horizontal.keys.find(key => key.time === at)!; existing.easing = 'step';
  assert.deepEqual(recordUiPresetCanvasPose(draft, target, { x: .375 }, at), [{ property: 'x', time: at }]);
  assert.equal(existing.easing, 'step'); assert.equal(existing.value, .125); assert.equal(horizontal.keys.length, 3);
  assert.equal(JSON.stringify(draft).includes('current_target'), false); assert.deepEqual(customUiAnimationPresetSchema.parse(draft), draft);
  const other = widget('different', { x: .6, layout: { version: 1, scaleX: 4 } });
  const rebound = uiPresetPreviewClip('other_page', draft, other); close(rebound.tracks.find(track => track.property === 'x')!.keys[1].value, .725); close(rebound.tracks.find(track => track.property === 'scaleX')!.keys[1].value, 2);
});

test('倍率底值为零时显示仍为零，无法逆算就不提交任何轴；加法底值为零可正常编辑', () => {
  const target = widget('zero', { x: 0, style: { opacity: 0 }, layout: { version: 1, scaleX: 0, scaleY: 2 } });
  const draft = fade(); draft.tracks.push({ property: 'scaleX', keys: [{ time: 0, value: 7, easing: 'linear' }] });
  const before = structuredClone(draft), clip = uiPresetPreviewClip('zero_page', draft, target);
  assert.ok(clip.tracks.every(track => track.keys.every(key => key.value === 0)));
  assert.throws(() => recordUiPresetCanvasPose(draft, target, { x: .12, scaleX: .5 }, .12), /设计缩放为 0/); assert.deepEqual(draft, before);
  assert.deepEqual(recordUiPresetCanvasPose(draft, target, { scaleX: 0, width: 9, opacity: .9 }, .12), []);
  assert.deepEqual(recordUiPresetCanvasPose(draft, target, { x: .12, scaleY: 1 }, .12).map(edit => edit.property), ['x', 'scaleY']);
  assert.deepEqual(draft.tracks[1], before.tracks[1]);
});

test('画布拒绝数值溢出以及满轨道的多轴写入，不留下半次手势', () => {
  const target = widget('large', { layout: { version: 1, scaleX: 2 } }), huge = fade();
  huge.tracks = [{ property: 'scaleX', keys: [{ time: 0, value: Number.MAX_VALUE, easing: 'linear' }] }];
  assert.throws(() => uiPresetPreviewClip('large_page', huge, target), /布局范围/);
  huge.tracks[0].property = 'x'; assert.throws(() => checkUiPresetCanvasGeometry(huge, target, [target], { width: 1280, height: 720 }), /布局范围/);
  const full = fade(); full.duration = 2; full.tracks.push({ property: 'y', keys: Array.from({ length: 1024 }, (_, index) => ({ time: index / 1024, value: 0, easing: 'linear' })) });
  const before = structuredClone(full); assert.throws(() => recordUiPresetCanvasPose(full, target, { x: .3, y: .3 }, 1), /1024/); assert.deepEqual(full, before);
});
