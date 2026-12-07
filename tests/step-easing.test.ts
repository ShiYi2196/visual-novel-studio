import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { sampleActorAnimation } from '../src/core/actor-animation';
import { animationProgress } from '../src/core/animation-easing';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { captureBlueprintFragment, parseBlueprintFragment, serializeBlueprintFragment } from '../src/core/blueprint-clipboard';
import { sampleCamera, type CameraAction } from '../src/core/camera-animation';
import { initialPreviewStage } from '../src/core/line-preview';
import { actionSchema, createProject, projectSchema, textEasings, uiPrefabInternalIds, type StageAction, type UiAnimationClip, type UiAnimationPreset, type UiPrefab } from '../src/core/model';
import { applyAfterOffsets, applyMoveOffsets } from '../src/core/move-offsets';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { createStageObjectPreview } from '../src/core/stage-object-preview';
import { defaultStageObjectHotspot, stageObjectId } from '../src/core/stage-object-schema';
import { storedTextUsesStepEasing, usesStepEasing } from '../src/core/step-easing-format';
import { applyEasing } from '../src/core/text-animation';
import { actionText, textCommandAction } from '../src/core/text-script';
import { sampleUiAnimationTrack, uiAnimationPlaybackTime } from '../src/core/ui-animation-clips';
import { uiAnimationValue } from '../src/core/ui-animation-easing';
import { sampleUiAnimationPreset } from '../src/core/ui-animation-presets';
import { createVisualObject, syncVisualPins, visualCurve, visualInputFields, visualPose } from '../src/core/visual-object';
import { compileProject } from '../src/runtime/compiler';
import { createUiAnimationRuntime } from '../src/runtime/ui-animation-runtime';
import { visualObjectRuntime } from '../src/runtime/visual-objects';

const initial = { x: .25, y: 0, scale: 1, rotation: 0, opacity: 1 };
const curve = [{ at: 0, value: 2, easing: 'linear' }, { at: .5, value: 8, easing: 'step' }, { at: 1, value: 10, easing: 'linear' }] as const;
const track: UiAnimationClip['tracks'][number] = { id: 'track', componentId: 'target', property: 'x', keys: curve.map(({ at, value, easing }, index) => ({ id: 'key_' + index, time: at, value, easing })) };
const clip: UiAnimationClip = { id: 'timeline', name: '页面时间轴', pageId: 'ui:main', duration: 1, tracks: [track] };
const preset: UiAnimationPreset = { id: 'jump', name: '瞬切', duration: 1, tracks: [{ property: 'x', keys: track.keys.map(({ time, value, easing }) => ({ time, value, easing })) }] };
const camera: CameraAction = { kind: 'camera', x: .75, y: 0, zoom: 1, rotation: 0, duration: 1, easing: 'step', wait: true };

test('瞬切属于到达帧：中段、精确端点、端点之后与倒放在同一套值上取样', () => {
  const times = [0, .25, .5 - Number.EPSILON, .5, .75, 1, 2], expected = [2, 2, 2, 8, 9, 10, 10];
  assert.deepEqual(times.map(time => sampleUiAnimationTrack(track, time, 0)), expected);
  assert.deepEqual(times.map(time => sampleUiAnimationPreset(preset, time).x), expected);
  assert.deepEqual(times.map(time => visualCurve({ curves: { x: [...curve] } }, 'x', time, 0)), expected);
  const reversed = { mode: 'reverse' as const, loops: 1, speed: 1, offset: 0, clipDuration: 1 };
  assert.deepEqual([0, .25, .5, .5 + Number.EPSILON, 1].map(time => sampleUiAnimationTrack(track, uiAnimationPlaybackTime(reversed, time), 0)), [10, 9, 8, 2, 2]);
  assert.equal(uiAnimationValue(-1e308, 1e308, .99999, 'step'), -1e308);
  assert.equal(uiAnimationValue(-1e308, 1e308, 1, 'step'), 1e308);
  assert.equal(animationProgress('easein', .5), 1 - Math.cos(Math.PI / 4));
  assert.equal(animationProgress('easeout', .5), Math.sin(Math.PI / 4));
  assert.equal(animationProgress('outquad', .5), .75);
});

test('零长帧同刻按顺序生效；无起始帧的角色、镜头、页面和预设沿用各自基准', () => {
  const actor: Extract<StageAction, { kind: 'animate' }> = { kind: 'animate', characterId: 'actor', repeat: false, wait: false, keyframes: [
    { ...initial, x: 5, duration: 1, easing: 'step' }, { ...initial, x: 6, duration: 0, easing: 'step' }, { ...initial, x: 10, duration: 1, easing: 'linear' },
  ] };
  const times = [0, .5, 1, 1.5, 2];
  assert.deepEqual(times.map(time => sampleActorAnimation(actor, time, initial).x), [.25, .25, 6, 8, 10]);
  const visual = createVisualObject('solid'); visual.keyframes = [{ ...initial, duration: 0, easing: 'linear' }, ...actor.keyframes];
  assert.deepEqual(times.map(time => visualPose(visual, time).x), [.25, .25, 6, 8, 10]);
  assert.deepEqual(times.map(time => sampleCamera(initialPreviewStage().camera, camera, time).x), [0, 0, .75, .75, .75]);
  assert.equal(sampleCamera(initialPreviewStage().camera, { ...camera, duration: 0 }, 0).x, .75);
  const singleKey = { id: 'only', time: 1, value: .1, easing: 'step' as const };
  assert.equal(sampleUiAnimationTrack({ ...track, keys: [singleKey] }, .5, .7), .7);
  assert.equal(sampleUiAnimationPreset({ ...preset, tracks: [{ property: 'scaleY', keys: [singleKey] }] }, .5).scaleY, 1);
  assert.equal(sampleUiAnimationTrack({ ...track, keys: [{ ...singleKey, time: 0 }] }, 0, .7), .1);
  assert.equal(sampleUiAnimationPreset({ ...preset, duration: 0, tracks: [{ property: 'scaleY', keys: [{ ...singleKey, time: 0 }] }] }, 0).scaleY, .1);
});

test('入场及入场后相对偏移、舞台对象和逐字动画都在到点时切换', () => {
  const show: Extract<StageAction, { kind: 'show' }> = { kind: 'show', characterId: '', expressionId: '', ...initial, layer: 10, transition: 'move', moveOffsets: { x: [...curve] }, afterOffsets: { x: [...curve] } };
  for (const sample of [applyMoveOffsets, applyAfterOffsets]) assert.deepEqual([.25, .5, .75].map(time => sample(initial, show, time).x), [2.25, 8.25, 9.25]);
  assert.equal(textEasings.indexOf('elastic'), 6); assert.equal(textEasings.indexOf('step'), 7);
  assert.deepEqual([0, .5, 1].map(time => applyEasing('step', time)), [0, 0, 1]);
  const stage = initialPreviewStage(), visual = createVisualObject('solid'), target = { kind: 'visual' as const, instanceId: visual.instanceId }, id = stageObjectId(target);
  stage.visuals.set(visual.instanceId, { object: visual, elapsed: 0 });
  let time = 0;
  const preview = createStageObjectPreview(createProject(), { id: 'test', name: '试验', mode: 'blueprint', uiPageId: 'pilot', stageObjects: [{ target, hotspot: defaultStageObjectHotspot, components: [] }] }, () => stage, () => time);
  const host = preview.host(() => id);
  host.animate(id, 'rotation', 60, .0005, 'step');
  time = .0004; assert.equal(host.read(id, 'rotation'), 0);
  time = .0005; assert.equal(host.read(id, 'rotation'), 60);
  host.animate(id, 'rotation', 90, 0, 'step'); assert.equal(host.read(id, 'rotation'), 90);
});

test('工程、恢复草稿、蓝图分享与剧本镜头保留瞬切；旧曲线和同名字面值不升版', () => {
  const old = createProject('step'), source = structuredClone(old), graph = createBlueprintGraph('ui', '页面事件'), node = blueprintNodeDefaults('playUiAnimationPreset');
  graph.uiPageId = 'ui:main'; graph.uiInstanceId = 'base'; Object.assign(node.properties, { presetId: preset.id, componentId: 'target' });
  graph.nodes.push(node); source.blueprints.push(graph);
  source.ui.components.push({ id: 'target', page: 'main', kind: 'panel', objectRoot: true, x: 0, y: 0, width: 1, height: 1, text: '' });
  source.ui.animationPresets = [preset]; source.ui.animations = [clip];
  const modern = withAuthorWorkflowFormat(source, old);
  assert.equal(modern.schemaVersion, 26);
  for (const schema of [projectSchema, projectDraftSchema]) {
    assert.equal(schema.safeParse({ ...modern, schemaVersion: 25 }).success, false);
    const loaded = schema.parse(JSON.parse(JSON.stringify(modern)));
    assert.deepEqual(loaded.ui.animationPresets, [preset]); assert.deepEqual(loaded.ui.animations?.[0].tracks[0].keys, track.keys);
    assert.equal(schema.parse(old).schemaVersion, old.schemaVersion);
  }
  const fragment = parseBlueprintFragment(serializeBlueprintFragment(captureBlueprintFragment(modern, graph, [node.id])));
  assert.ok('animationPresets' in fragment); assert.deepEqual(fragment.animationPresets, [preset]);
  assert.deepEqual(textCommandAction(old, actionText(old, camera), true), camera);
  assert.equal(storedTextUsesStepEasing('对白：step\n@显示文字："入场曲线=瞬切"\n@文字演出：预设="瞬切"'), false);
  assert.equal(storedTextUsesStepEasing('@动作：镜头：缓动="step"'), true);
  assert.equal(storedTextUsesStepEasing('@文字演出：退场曲线=瞬切'), true);
  old.ui.components.push({ id: 'target', page: 'main', kind: 'panel', text: '', x: 0, y: 0, width: 1, height: 1 });
  old.ui.animations = [{ ...clip, tracks: [{ ...track, keys: track.keys.map(key => ({ ...key, easing: 'easeout' })) }] }];
  assert.equal(usesStepEasing(old), false); assert.deepEqual(projectSchema.parse(old).ui.animations, old.ui.animations);
});

test('仅有预制体、扩展恢复基线或蓝图内部演出使用瞬切时也检测到，未使用的不误升', () => {
  const old = createProject(), graph = createBlueprintGraph('function', '原样保留的演出'), saved = blueprintNodeDefaults('savedAction');
  const particles = createVisualObject('particles'); particles.particles!.lifeCurves = { speed: [...curve] };
  const visual = { ...createVisualObject('group'), children: [particles] }; saved.properties.action = JSON.stringify(visual); graph.nodes.push(saved);
  const prefab: UiPrefab = { version: 1, id: 'door', name: '门', revision: 1, rootId: 'target', components: [{ id: 'target', page: 'main', kind: 'panel', text: '', objectRoot: true, x: 0, y: 0, width: 1, height: 1 }], animations: [clip], graphs: [], bindings: [], exposed: [] };
  const instance = { id: 'instance', prefabId: prefab.id, pageId: 'ui:main', rootId: prefab.rootId, ids: Object.fromEntries(uiPrefabInternalIds(prefab).map(id => [id, id])), baseline: prefab, bindings: {} };
  const extensions = { formatVersion: 2 as const, installed: [], adoptions: [{ packageId: 'test.base', resourceId: 'door', schemeId: 'base', slot: 'main' as const, previous: { components: [], positions: [], maskedIds: [], effective: { settings: {}, components: [], prefabInstances: [instance] } } }] };
  for (const source of [{ ui: { prefabs: [prefab] } }, { ui: { prefabInstances: [instance] } }, { extensions }, { timelinePresets: [graph] }, { blueprints: [graph] }, { textPresets: [{ id: 'words', name: '台词', style: { exitAnimation: { easing: 'step' as const } } }] }]) assert.equal(usesStepEasing(source), true);
  const rawOnly = { ...old, scriptText: { format: 'vns-text-1' as const, content: '@镜头：缓动=瞬切' } };
  assert.equal(usesStepEasing(rawOnly, old), false); assert.equal(storedTextUsesStepEasing(rawOnly.scriptText.content), true);
  saved.properties.action = '{"kind":"pause","seconds":0,"name":"step"}'; assert.equal(usesStepEasing({ blueprints: [graph] }), false);
  assert.equal(actionSchema.parse(JSON.parse(JSON.stringify(visual))).kind, 'visual');
});

test('蓝图常量、公开输入与嵌套组合变量，仅实际接到缓动字段才需要格式 26', () => {
  const graph = createBlueprintGraph('function', '按实际引脚检测'), literal = blueprintNodeDefaults('literal'), stage = blueprintNodeDefaults('animateStageObject');
  literal.properties.value = 'step'; graph.nodes.push(literal, stage);
  const project = { blueprints: [graph] }, link = { id: 'link_step', fromNodeId: literal.id, fromPinId: 'value', toNodeId: stage.id, toPinId: 'easing' };
  assert.equal(usesStepEasing(project), false); graph.links.push(link); assert.equal(usesStepEasing(project), true);
  const reader = blueprintNodeDefaults('getInput'); reader.properties.inputId = 'curve'; graph.nodes.push(reader);
  graph.exposedInputs.push({ id: 'curve', direction: 'input', name: '曲线', dataType: 'string', required: false, defaultValue: 'step' });
  link.fromNodeId = reader.id; assert.equal(usesStepEasing(project), true);
  const text = createVisualObject('text'), group = createVisualObject('group'), saved = blueprintNodeDefaults('savedAction');
  text.textMotion = { entrance: 'fade' }; text.variableFields = ['textMotion_entranceAnimation_easing']; group.children = [text];
  group.parameters = [{ id: 'curve', name: '曲线', dataType: 'string', defaultValue: 'linear', targets: [{ instanceId: text.instanceId, path: ['textMotion', 'entranceAnimation', 'easing'] }] }];
  saved.properties.action = JSON.stringify(group); syncVisualPins(saved, group); graph.nodes.push(saved);
  link.toNodeId = saved.id; link.toPinId = 'object_parameter_curve'; assert.equal(usesStepEasing(project), true);
  const childFields = visualInputFields(group).filter(field => field.path[0] === 'children');
  link.toPinId = 'object_' + childFields.find(field => field.path.at(-1) === 'text')!.key; assert.equal(usesStepEasing(project), false);
  group.parameters = []; saved.properties.action = JSON.stringify(group); syncVisualPins(saved, group);
  link.toPinId = 'object_' + childFields.find(field => field.path.at(-1) === 'easing')!.key; assert.equal(usesStepEasing(project), true);
  graph.links = []; group.parameters = [{ id: 'words', name: '文字', dataType: 'string', defaultValue: 'step', targets: [{ instanceId: text.instanceId, path: ['text'] }] }];
  saved.properties.action = JSON.stringify(group); assert.equal(usesStepEasing(project), false);
  group.parameters[0].targets[0].path = ['textMotion', 'entranceAnimation', 'easing']; saved.properties.action = JSON.stringify(group); assert.equal(usesStepEasing(project), true);
});

test('生成的原生页面和视觉采样在跳变点与 TS 一致，ATL 用 pause 而非 instant', () => {
  const project = createProject(), passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].actions = [camera, { ...camera, duration: 0 }, { ...camera, curves: { rotation: [...curve] } }];
  const compiled = compileProject(withAuthorWorkflowFormat(project));
  assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  assert.match(compiled.files['game/story.rpy'], /warp _warper\.pause 1 xoffset/);
  assert.match(compiled.files['game/story.rpy'], /warp _warper\.pause 0 xoffset/);
  assert.match(compiled.files['game/story.rpy'], /warp _warper\.pause 0\.5 rotate 8/);
  const definition = (source: string, name: string) => {
    const body = source.match(new RegExp(`^    def ${name}\\([^\\n]+(?:\\n(?:        [^\\n]*|(?=\\n)))*`, 'm'));
    assert.ok(body, name); return body[0].replace(/^    /gm, '');
  };
  const runtime = createUiAnimationRuntime(project);
  const python = [definition(runtime, 'vn_ui_animation_value'), definition(runtime, 'vn_ui_track_value'), definition(visualObjectRuntime, 'vn_visual_curve'),
    'import json, math as vn_visual_math', `keys = ${JSON.stringify(track.keys)}`, `curves = {"curves": {"x": ${JSON.stringify(curve)}}}`,
    'print(json.dumps([[vn_ui_track_value(keys, time, 0), vn_visual_curve(curves, "x", time, 0)] for time in (0, .499999, .5, .75, 1)]))'].join('\n');
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(executable, ['-I', '-B', '-'], { input: python, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [0, .499999, .5, .75, 1].map(time => [sampleUiAnimationTrack(track, time, 0), sampleUiAnimationPreset(preset, time).x]));
});
