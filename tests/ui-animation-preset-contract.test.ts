import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { createAuthoringProject, createProject, projectSchema, uiPrefabInternalIds, type UiPrefab } from '../src/core/model';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { audioSourceProjectFormat, checkProjectFormatError, pageAndBindingFormat, projectContentVersionProblem, uiInteractionProjectFormat, UnsupportedProjectFormatError, withAuthorWorkflowFormat } from '../src/core/project-format';
import { collectReferences, projectReferences, projectShape, referenceContext, projectIdentities, rewriteReferences, uiAnimationPresetShape, undescribedIdentities } from '../src/core/project-references';
import { applyUiAnimationPresetValue, builtinUiAnimationPresets, builtinUiAnimationPresetIds, customUiAnimationPresetSchema, findUiAnimationPreset, sampleUiAnimationPreset, uiAnimationPresetLibrarySchema, uiAnimationPresetPlaybackDuration, uiAnimationPresetSchema, uiAnimationPresets, type UiAnimationPreset } from '../src/core/ui-animation-presets';
import { resolveUiPageCancellation } from '../src/core/ui-page-cancellation';
import { createBranchingProject } from '../src/core/project-templates';
import { importedTextProject, projectToText } from '../src/core/text-script';

const authored: UiAnimationPreset = { id: 'opening_motion', name: '我的入场', duration: 2, tracks: [
  { property: 'scaleY', keys: [{ time: 1, value: .4, easing: 'linear' }] },
  { property: 'x', keys: [{ time: 0, value: -.1, easing: 'linear' }, { time: 2, value: .1, easing: 'linear' }] },
] };
const closeTo = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} 应等于 ${expected}`);

test('空白创建采用可编辑系统布局；文本导入、分支示例和最小种子不被追溯升级', () => {
  const seed = createProject(), blank = createAuthoringProject('空白作品');
  assert.ok(blank.ui.components.some(component => component.page === 'main' && component.objectRoot));
  assert.equal(blank.ui.pages?.say?.layout, 'custom');
  assert.equal(blank.ui.pages?.messageBox?.dialogMotion, undefined);
  assert.ok(blank.ui.components.some(component => component.scriptBehaviors?.some(mount => mount.builtin?.list)));
  assert.equal(blank.schemaVersion, audioSourceProjectFormat);
  assert.ok(blank.gameRuntime);
  const imported = importedTextProject(projectToText(seed), '导入.txt').project;
  for (const nonblank of [imported, createBranchingProject('分支示例')]) {
    assert.deepEqual([...new Set(nonblank.ui.components.map(component => component.page))], ['messageBox']);
    assert.equal(nonblank.ui.pages?.main, undefined);
    assert.equal(nonblank.schemaVersion, uiInteractionProjectFormat);
    assert.ok(nonblank.ui.components.every(component => component.imageMode === undefined));
  }
  assert.equal(seed.schemaVersion, 1); assert.deepEqual(seed.ui.components, []);
});

test('七个官方曲线有稳定身份、不可原地修改；仅浏览不会给旧作品写入字段或升版', () => {
  const project = createProject(), original = structuredClone(project);
  assert.deepEqual(uiAnimationPresets(project.ui).map(entry => entry.id), builtinUiAnimationPresetIds);
  for (const entry of builtinUiAnimationPresets) {
    assert.equal(uiAnimationPresetSchema.safeParse(entry).success, true);
    assert.equal(customUiAnimationPresetSchema.safeParse(entry).success, false);
    assert.ok(Object.isFrozen(entry) && Object.isFrozen(entry.tracks[0].keys[0]));
    assert.equal(findUiAnimationPreset(project.ui, entry.id), entry);
  }
  assert.equal(pageAndBindingFormat(project), 1);
  assert.deepEqual(project, original);
});

test('相对轨道从中性值起步并保持末帧，按原数据每次合成，不动未声明的轴心或另一缩放轴', () => {
  const values = sampleUiAnimationPreset(authored, .5);
  closeTo(values.scaleY!, .7); closeTo(values.x!, -.05);
  closeTo(applyUiAnimationPresetValue('scaleY', -2, values.scaleY!), -1.4);
  closeTo(applyUiAnimationPresetValue('x', .47, values.x!), .42);
  assert.deepEqual(Object.keys(values).sort(), ['scaleY', 'x']);
  assert.equal(sampleUiAnimationPreset(authored, 10).scaleY, .4);
  assert.equal(applyUiAnimationPresetValue('layoutRotation', -30, 120), 90);
  const theme = createProject().ui, fadeOut = findUiAnimationPreset(theme, 'builtin_fade_out')!, fadeIn = findUiAnimationPreset(theme, 'builtin_fade_in')!;
  assert.equal(applyUiAnimationPresetValue('opacity', .45, sampleUiAnimationPreset(fadeOut, fadeOut.duration).opacity!), 0);
  assert.equal(applyUiAnimationPresetValue('opacity', .45, sampleUiAnimationPreset(fadeIn, fadeIn.duration).opacity!), .45);
  assert.equal(applyUiAnimationPresetValue('opacity', .8, sampleUiAnimationPreset(fadeIn, fadeIn.duration).opacity!), .8);
});

test('相对预设使用原曲线秒数；明确零时长可用，负值、无穷和错型不能启动无限等待', () => {
  assert.equal(uiAnimationPresetPlaybackDuration(authored), 2);
  assert.equal(uiAnimationPresetPlaybackDuration(authored, -1, 2), 1);
  assert.equal(uiAnimationPresetPlaybackDuration(authored, .3, .5), .6);
  assert.equal(uiAnimationPresetPlaybackDuration(authored, 0, 1), 0);
  for (const duration of [-2, -.1, NaN, Infinity, '1', null]) assert.throws(() => uiAnimationPresetPlaybackDuration(authored, duration));
  for (const speed of [0, -1, NaN, Infinity, '1', false, Number.MIN_VALUE]) assert.throws(() => uiAnimationPresetPlaybackDuration(authored, undefined, speed));
});

test('严格契约不保存目标：拒绝重复维度、越界或倒序关键帧、额外标识、重复库编号与官方编号占用', () => {
  const curve = authored.tracks[1], key = curve.keys[0];
  for (const value of [
    { ...authored, pageId: 'ui:main' }, { ...authored, componentId: 'external_object' }, { ...authored, tracks: [] },
    { ...authored, tracks: [curve, curve] }, { ...authored, tracks: [{ ...curve, componentId: 'slot' }] },
    { ...authored, tracks: [{ ...curve, keys: [...curve.keys].reverse() }] }, { ...authored, tracks: [{ ...curve, keys: [key, key] }] },
    { ...authored, tracks: [{ ...curve, keys: [{ ...key, time: authored.duration + .01 }] }] },
    { ...authored, tracks: [{ property: 'opacity', keys: [{ ...key, value: 1.01 }] }] },
    { ...authored, tracks: [{ property: 'pivotX', keys: [key] }] }, { ...authored, tracks: [{ ...curve, keys: [{ ...key, value: Infinity }] }] },
    { ...authored, id: 'constructor' }, { ...authored, id: 'prototype' },
  ]) assert.equal(uiAnimationPresetSchema.safeParse(value).success, false, JSON.stringify(value));
  assert.equal(uiAnimationPresetLibrarySchema.safeParse([authored, authored]).success, false);
  assert.equal(uiAnimationPresetLibrarySchema.safeParse([{ ...authored, id: 'builtin_unknown' }]).success, false);
  assert.deepEqual(undescribedIdentities(authored, uiAnimationPresetShape, new Set([authored.id, authored.name, 'scaleY', 'x', 'linear', 'value'])), []);
});

test('主工程及草稿只因实际新字段、播放节点或预制体图使用格式24，损坏的配置不能触发静默还原', () => {
  const project = createProject(), empty: typeof project = { ...project, ui: { ...project.ui, animationPresets: [], pages: { messageBox: { cancellation: {} } } } };
  assert.equal(withAuthorWorkflowFormat(empty, project).schemaVersion, 1);
  const officialCall = blueprintNodeDefaults('playUiAnimationPreset'), graph = createBlueprintGraph('ui', '弹窗事件');
  graph.nodes.push(officialCall);
  const prefab: UiPrefab = { version: 1, id: 'animated_item', name: '可动对象', revision: 1, rootId: 'item', components: [{ id: 'item', name: '对象', kind: 'panel', page: 'custom', objectRoot: true, x: 0, y: 0, width: 1, height: 1, text: '' }], graphs: [graph], animations: [], bindings: [], exposed: [] };
  const instance = { id: 'item_instance', prefabId: prefab.id, pageId: 'ui:main', rootId: prefab.rootId, ids: Object.fromEntries(uiPrefabInternalIds(prefab).map(id => [id, id])), bindings: {}, baseline: prefab };
  const variants = [
    { ...project, ui: { ...project.ui, animationPresets: [authored] } },
    { ...project, ui: { ...project.ui, pages: { messageBox: { cancellation: { backdrop: false } } } } },
    { ...project, ui: { ...project.ui, customPages: [{ id: 'dialog', name: '弹窗', modal: true, components: [], cancellation: { escape: true } }] } },
    { ...project, ui: { ...project.ui, instances: [{ id: 'variant', name: '方案', components: [], pages: { messageBox: { cancellation: { escape: false } } } }] } },
    { ...project, blueprints: [graph] }, { ...project, timelinePresets: [graph] },
    { ...project, ui: { ...project.ui, prefabs: [prefab] } }, { ...project, ui: { ...project.ui, prefabInstances: [instance] } },
  ];
  for (const variant of variants) {
    assert.equal(pageAndBindingFormat(variant), 24);
    assert.match(projectContentVersionProblem(variant)!, /格式 24/);
    const upgraded = withAuthorWorkflowFormat(variant, project);
    assert.equal(upgraded.schemaVersion, 24);
    for (const schema of [projectSchema, projectDraftSchema]) {
      assert.equal(schema.safeParse(variant).success, false);
      const stored = schema.parse(upgraded);
      assert.equal(stored.schemaVersion, 24);
      assert.deepEqual(stored.ui.animationPresets, upgraded.ui.animationPresets);
      assert.equal(pageAndBindingFormat(stored), 24);
    }
  }
  const broken = projectSchema.safeParse({ ...project, schemaVersion: 24, ui: { ...project.ui, animationPresets: [{ ...authored, targetId: 'foreign' }] } });
  assert.ok(!broken.success); assert.throws(() => checkProjectFormatError(broken.error), UnsupportedProjectFormatError);
  const legacy = { ...project, ui: { ...project.ui, pages: { messageBox: { layout: 'native' as const, dialogMotion: { preset: 'fade' as const, duration: .18 } } } } };
  assert.equal(withAuthorWorkflowFormat(legacy).schemaVersion, 22);
});

test('预设与组件同名时仍分别重映射；官方引用即使与预制体内部编号撞名也保持稳定', () => {
  const project = createProject(), graph = createBlueprintGraph('ui', '动画调用');
  project.blueprints.push(graph); project.ui.animationPresets = [structuredClone(authored)];
  const custom = blueprintNodeDefaults('playUiAnimationPreset'), official = blueprintNodeDefaults('playUiAnimationPreset');
  custom.properties = { presetId: authored.id, componentId: authored.id }; official.properties = { presetId: 'builtin_fade_in', componentId: 'builtin_fade_in' };
  graph.nodes.push(custom, official);
  const refs = projectReferences(project);
  assert.ok(refs.some(ref => ref.id === authored.id && ref.kind === 'uiAnimationPreset' && ref.role === 'define'));
  assert.ok(refs.some(ref => ref.id === authored.id && ref.kind === 'uiAnimationPreset' && ref.role === 'use'));
  assert.ok(refs.some(ref => ref.kind === 'builtinUiAnimationPreset' && ref.id === 'builtin_fade_in'));
  const renamed = rewriteReferences(project, projectShape, ref => ref.kind === 'uiAnimationPreset' ? 'new_preset' : ref.kind === 'component' || ref.kind === 'builtinUiAnimationPreset' ? 'new_component' : undefined);
  assert.equal(renamed.ui.animationPresets![0].id, 'new_preset');
  assert.deepEqual(renamed.blueprints[0].nodes.slice(-2).map(node => node.properties), [{ presetId: 'new_preset', componentId: 'new_component' }, { presetId: 'builtin_fade_in', componentId: 'new_component' }]);
  const copied = { ui: { animationPresets: [authored] }, extensions: { installed: [{ idMap: { external: authored.id }, resources: [{ kind: 'animationPreset', projectId: authored.id, baseline: authored }] }], credits: [{ resourceIds: [authored.id] }] } };
  const mapped = collectReferences(copied, projectShape, referenceContext(projectIdentities(copied))).filter(ref => ref.kind === 'uiAnimationPreset');
  assert.equal(mapped.filter(ref => ref.role === 'define').length, 1);
  assert.equal(mapped.filter(ref => ref.role === 'use').length, 4);
});

test('确认宿主使用旧全局和打开规则，普通弹窗维持原行为；显式取消覆盖及方案逐项继承优先', () => {
  const { ui } = createProject();
  ui.customPages = [{ id: 'purchase', name: '购买', modal: true, components: [], opening: { presentation: 'overlay', closeOnEscape: false } }];
  ui.confirmation = { cancelOnEscape: false, cancelOnBackdrop: true };
  assert.deepEqual(resolveUiPageCancellation(ui, 'ui:messageBox'), { escape: false, backdrop: true });
  assert.deepEqual(resolveUiPageCancellation(ui, 'purchase'), { escape: false, backdrop: false });
  assert.deepEqual(resolveUiPageCancellation(ui, 'purchase', { confirmation: true }), { escape: false, backdrop: true });
  assert.deepEqual(resolveUiPageCancellation(ui, 'purchase', { opening: { closeOnEscape: true } }), { escape: true, backdrop: false });
  ui.customPages[0].cancellation = { escape: true, backdrop: false };
  assert.deepEqual(resolveUiPageCancellation(ui, 'purchase', { confirmation: true }), { escape: true, backdrop: false });
  ui.pages = { messageBox: { cancellation: { escape: true, backdrop: false } } };
  ui.instances = [{ id: 'parent', name: '父', components: [], pages: { messageBox: { cancellation: { backdrop: true } } } }, { id: 'child', name: '子', baseUiId: 'parent', components: [], pages: { messageBox: { cancellation: { escape: false, backdrop: undefined } } } }];
  ui.activeInstanceId = 'child';
  assert.deepEqual(resolveUiPageCancellation(ui, 'ui:messageBox'), { escape: false, backdrop: true });
  delete ui.instances[1].pages!.messageBox!.cancellation;
  assert.deepEqual(resolveUiPageCancellation(ui, 'ui:messageBox'), { escape: true, backdrop: true });
  delete ui.pages.messageBox!.cancellation;
  assert.deepEqual(resolveUiPageCancellation(ui, 'ui:messageBox'), { escape: false, backdrop: true });
});
