import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintNodeSummary, connectBlueprintPins } from '../src/core/blueprint';
import { blueprintCardSummary } from '../src/core/blueprint-card-summary';
import { captureBlueprintFragment, parseBlueprintFragment, serializeBlueprintFragment } from '../src/core/blueprint-clipboard';
import { reviewBlueprintFragmentPaste } from '../src/core/blueprint-clipboard-mapping';
import { validateBlueprints } from '../src/core/blueprint-validation';
import { planExtension } from '../src/core/extensions';
import { createProject, projectSchema } from '../src/core/model';
import { createUiEventGraph } from '../src/core/ui-logic';
import { builtinUiAnimationPresets, sampleUiAnimationPreset } from '../src/core/ui-animation-presets';
import { addUiPresetKey, addUiPresetTrack, newUiAnimationPresetDraft, removeUiAnimationPreset, resizeUiPresetDuration, saveUiAnimationPresetDraft } from '../src/core/ui-animation-preset-authoring';
import { expectCandidate, install, packageSource } from './helpers/extension-packages';

function fixture() {
  const project = createProject();
  project.ui.components.push({ id: 'pilot', name: '试验对象', kind: 'button', page: 'main', text: '确认', x: .1, y: .1, width: .2, height: .1 });
  const graph = createUiEventGraph(project, 'ui:main', '动画试验'), node = blueprintNodeDefaults('playUiAnimationPreset');
  node.properties.componentId = 'pilot'; graph.nodes.push(node);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', node.id, 'exec_in'), undefined);
  return { project, graph, node };
}

test('浏览和制作草稿保持旧格式及官方曲线不变；显式保存升版，重命名、删除不降版', () => {
  const project = createProject(), before = structuredClone(project), source = builtinUiAnimationPresets[0], initial = structuredClone(source);
  const draft = newUiAnimationPresetDraft(project, source);
  draft.tracks[0].keys[0].value = .4;
  assert.deepEqual(project, before); assert.deepEqual(source, initial);
  const saved = saveUiAnimationPresetDraft(project, draft);
  assert.equal(project.schemaVersion, 24); assert.deepEqual(projectSchema.parse(project).ui.animationPresets, [saved]);
  const rename = structuredClone(saved); rename.name = '  新标题  ';
  assert.equal(saveUiAnimationPresetDraft(project, rename, saved).name, '新标题');
  assert.throws(() => saveUiAnimationPresetDraft(project, rename, saved), /其他操作/);
  assert.throws(() => removeUiAnimationPreset(project, saved), /变化/);
  removeUiAnimationPreset(project, project.ui.animationPresets![0]);
  assert.equal(project.ui.animationPresets, undefined); assert.equal(project.schemaVersion, 24);
});

test('草稿拒绝覆盖官方、同名及错误时间；无一次失败会改写工程', () => {
  const project = createProject(), draft = newUiAnimationPresetDraft(project);
  const before = structuredClone(project);
  assert.throws(() => saveUiAnimationPresetDraft(project, structuredClone(builtinUiAnimationPresets[0])), /官方/);
  assert.throws(() => saveUiAnimationPresetDraft(project, { ...draft, name: builtinUiAnimationPresets[0].name }), /同名/);
  draft.tracks[0].keys[1].time = draft.tracks[0].keys[0].time;
  assert.throws(() => saveUiAnimationPresetDraft(project, draft), /递增/);
  assert.deepEqual(project, before);
});

test('新增轨道从中性值开始，插入关键帧保持当时相对采样，缩放时长保持比例', () => {
  const draft = newUiAnimationPresetDraft(createProject());
  assert.ok(addUiPresetTrack(draft, 'x')); assert.ok(!addUiPresetTrack(draft, 'x'));
  assert.ok(addUiPresetTrack(draft, 'scaleY'));
  assert.deepEqual(draft.tracks[1].keys.map(key => key.value), [0, 0]);
  assert.deepEqual(draft.tracks[2].keys.map(key => key.value), [1, 1]);
  const middle = draft.duration / 2, value = sampleUiAnimationPreset(draft, middle).opacity;
  assert.ok(addUiPresetKey(draft, 'opacity', middle)); assert.equal(draft.tracks[0].keys[1].value, value);
  assert.equal(addUiPresetKey(draft, 'opacity', middle), false); assert.equal(addUiPresetKey(draft, 'opacity', Infinity), false);
  const original = structuredClone(draft); assert.throws(() => resizeUiPresetDuration(draft, 0), /同一时刻/); assert.deepEqual(draft, original);
  resizeUiPresetDuration(draft, 2); assert.deepEqual(draft.tracks[0].keys.map(key => key.time), [0, 1, 2]);
});

test('预设节点提供目标、时长、倍速、等待及继续执行线；静态摘要能命名对象与预设', () => {
  const { project, graph, node } = fixture();
  assert.deepEqual(node.pins.map(pin => pin.id), ['exec_in', 'componentId', 'duration', 'speed', 'wait', 'exec_out']);
  assert.match(blueprintNodeSummary(project, graph, node), /淡入.*试验对象/);
  assert.match(blueprintCardSummary(project, graph, node)!, /淡入.*试验对象.*0.24 秒.*1 倍.*等待播完/);
  node.properties.wait = false; assert.match(blueprintCardSummary(project, graph, node)!, /立即继续/);
  node.properties.presetId = 'missing_preset'; assert.match(blueprintCardSummary(project, graph, node)!, /失效/);
});

test('静态校验拒绝错误倍速、非约定负时长、求值溢出、失效预设与其他页目标，允许零时长和动态覆盖', () => {
  const { project, graph, node } = fixture();
  const issues = () => validateBlueprints(project).filter(item => item.nodeId === node.id).map(item => item.message).join('\n');
  assert.equal(issues(), ''); node.properties.duration = 0; assert.equal(issues(), '');
  node.properties.duration = -.5; assert.match(issues(), /时长/);
  const duration = blueprintNodeDefaults('literal'); duration.properties.value = .5; duration.pins[0].dataType = 'number'; graph.nodes.push(duration);
  assert.equal(connectBlueprintPins(graph, duration.id, 'value', node.id, 'duration'), undefined);
  assert.equal(issues(), '');
  node.properties.speed = 0; assert.match(issues(), /正数/);
  graph.links = graph.links.filter(link => link.fromNodeId !== duration.id); node.properties.duration = 1; node.properties.speed = Number.MIN_VALUE;
  assert.match(issues(), /有效范围/); node.properties.speed = 1;
  node.properties.presetId = 'gone'; assert.match(issues(), /有效的界面动画预设/);
  node.properties.presetId = 'builtin_fade_out'; project.ui.components[0].page = 'say'; assert.match(issues(), /不在当前页面/);
});

test('已引用的作者预设不能删除；片段按实际曲线核对作者预设，官方预设不携带曲线', () => {
  const { project, graph, node } = fixture(), target = fixture();
  const source = saveUiAnimationPresetDraft(project, newUiAnimationPresetDraft(project)); node.properties.presetId = source.id;
  const before = structuredClone(project); assert.throws(() => removeUiAnimationPreset(project, source), /仍有.*处引用/); assert.deepEqual(project, before);
  const clip = () => parseBlueprintFragment(serializeBlueprintFragment(captureBlueprintFragment(project, graph, [node.id])));
  const fragment = clip(); assert.equal(fragment.referenceNames?.[node.id + ':uiPreset'], source.name);
  assert.equal(fragment.version, 6); assert.deepEqual(fragment.animationPresets, [source]);
  const foreign = newUiAnimationPresetDraft(target.project); foreign.name = source.name; saveUiAnimationPresetDraft(target.project, foreign);
  const review = (candidate = fragment) => reviewBlueprintFragmentPaste(target.project, target.graph, candidate, new Map());
  assert.match(review().warnings.join('\n'), /界面动画预设.*独立副本.*不覆盖/);
  target.project.ui.animationPresets = [structuredClone(source)]; assert.deepEqual(review().animationPresets, []);
  node.properties.presetId = 'builtin_fade_out';
  const builtin = clip(); assert.equal(builtin.version, 6); assert.deepEqual(builtin.animationPresets, []);
  const officialReview = review(builtin);
  assert.deepEqual(officialReview.animationPresets, []); assert.deepEqual(officialReview.conflicts, []);
  assert.equal(officialReview.fragment.nodes[0].properties.presetId, 'builtin_fade_out');
  assert.equal(officialReview.needsReview, true); assert.equal(officialReview.warnings.length, 1);
  assert.match(officialReview.warnings[0], /控件「试验对象」\(pilot\).*请确认/);
});

test('单独安装的动画预设解除关联后可删除，只移除它自己的署名目标', () => {
  const source = createProject(), authored = saveUiAnimationPresetDraft(source, newUiAnimationPresetDraft(source));
  const extension = packageSource('studio.motion-tests', '1.0.0', source, [{ kind: 'animationPreset', id: authored.id, name: authored.name }]);
  const installed = expectCandidate(install(createProject(), extension));
  const imported = installed.ui.animationPresets![0];
  assert.throws(() => removeUiAnimationPreset(installed, imported), /仍有.*处引用/);
  const detached = expectCandidate(planExtension(installed, { kind: 'detach', packageId: extension.manifest.id }));
  const credit = detached.extensions!.credits![0]; assert.deepEqual(credit.resourceIds, [imported.id]);
  const solelyCredited = structuredClone(detached);
  removeUiAnimationPreset(solelyCredited, imported);
  assert.equal(solelyCredited.ui.animationPresets, undefined); assert.equal(solelyCredited.extensions, undefined);

  const other = saveUiAnimationPresetDraft(detached, newUiAnimationPresetDraft(detached));
  credit.resourceIds.push(other.id); credit.pages = [{ schemeId: 'base', slot: 'main' }]; credit.themes = ['dialogueOpacity'];
  detached.extensions!.credits!.push({ ...credit, version: '2.0.0', resourceIds: [imported.id], pages: [], themes: [] });
  const expectedCredit = { ...structuredClone(credit), resourceIds: [other.id] };
  removeUiAnimationPreset(detached, imported);
  assert.deepEqual(detached.extensions!.credits, [expectedCredit]); assert.deepEqual(detached.ui.animationPresets, [other]);
  assert.deepEqual(projectSchema.parse(detached).extensions?.credits, [expectedCredit]);
});

test('只有预制体、预制体还原基线或扩展还原快照中的调用也阻止删除，并保留署名', () => {
  const { project, graph, node } = fixture();
  const preset = saveUiAnimationPresetDraft(project, newUiAnimationPresetDraft(project)); node.properties.presetId = preset.id;
  const root = project.ui.components.find(item => item.id === 'pilot')!;
  const prefab = { version: 1 as const, revision: 1, id: 'card_prefab', name: '动效卡片', rootId: root.id, components: [root], graphs: [graph], animations: [], bindings: [], exposed: [] };
  project.blueprints = project.blueprints.filter(item => item.id !== graph.id);
  project.extensions = { formatVersion: 2, installed: [], adoptions: [], credits: [{ id: 'studio.motion-tests', name: '动作', author: '作者', version: '1.0.0', license: 'CC0', resourceIds: [preset.id] }] };
  const blocked = () => { const before = structuredClone(project); assert.throws(() => removeUiAnimationPreset(project, preset), /仍有 1 处引用/); assert.deepEqual(project, before); };
  project.ui.prefabs = [prefab]; blocked(); project.ui.prefabs = [{ ...prefab, graphs: [] }];
  const ids = Object.fromEntries([root.id, graph.id, ...graph.nodes.map(item => item.id), ...graph.links.map(item => item.id)].map(id => [id, `live_${id}`]));
  project.ui.prefabInstances = [{ id: 'card_instance', prefabId: prefab.id, pageId: 'ui:main', rootId: ids[root.id], ids, bindings: {}, baseline: prefab }];
  blocked(); delete project.ui.prefabInstances;
  project.extensions.adoptions.push({ packageId: 'studio.motion-tests', resourceId: 'main_page', schemeId: 'base', slot: 'main', previous: { components: [], maskedIds: [], positions: [], logic: { graphs: [graph], graphPositions: [0], variables: [], animations: [], animationPositions: [] } } });
  blocked();
});
