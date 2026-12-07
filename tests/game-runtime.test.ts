import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createExtensionEditGuard, extensionEditImpacts } from '../src/core/extension-edit-guard';
import { addGameRuntimeBuiltin, addGameRuntimeObject, convertPlayerSettingsToGameRuntime, gameRuntimeBindingValue, gameRuntimeProblems, gameRuntimeSlots } from '../src/core/game-runtime';
import { gameRuntimeResourceId, type GameRuntime } from '../src/core/game-runtime-schema';
import { createAuthoringProject, createProject, projectSchema, type UiComponent } from '../src/core/model';
import { gameParametersId, moveParameter, parameterResetsWithSettings, storyParametersId } from '../src/core/parameter-sets';
import { renameParameter } from '../src/core/parameter-usages';
import { replacesPreferenceSlider, replacesVoiceSlider } from '../src/core/preferences';
import { audioSourceProjectFormat, gameRuntimeProjectFormat, pageAndBindingFormat, withAuthorWorkflowFormat } from '../src/core/project-format';
import { mutateProject } from '../src/core/project-mutation';
import { joinResourceAssetDocuments, splitResourceAssetDocuments } from '../src/core/resource-asset-document';
import { mergeResourceShare, planResourceShare } from '../src/core/resource-share';
import { uiControlDefinition, uiControlUserValue } from '../src/core/ui-control-properties';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { createScreens } from '../src/runtime/screens';
import { adopt, control, expectCandidate, install, packageSource, pageProject } from './helpers/extension-packages';

const runtimeKey = `gameRuntime:${gameRuntimeResourceId}`;
const volumeId = 'qa_volume';
const imageId = 'qa_badge';
const actorId = 'qa_guide';
const graphId = 'qa_startup';
const makeFixtureId = () => {
  let index = 0;
  return (prefix: string) => `qa_${prefix}_${++index}`;
};

function shareFixture() {
  const project = createProject('分享来源'), makeId = makeFixtureId();
  project.assets.push({ id: imageId, name: '开场徽记', kind: 'image', path: 'assets/badge.png' }, { id: 'qa_unused_image', name: '无关图片', kind: 'image', path: 'assets/unused.png' });
  project.characters.push({ id: actorId, name: '引路人', color: '#ABCDEF', expressions: [] });
  project.variables.push({ id: volumeId, name: '音乐响度', type: 'number', initial: .64, persistent: true, resetWithSettings: false, parameterSetId: gameParametersId },
    { id: 'qa_unused_parameter', name: '无关参数', type: 'number', initial: 12, persistent: false, parameterSetId: gameParametersId });
  const graph = { ...createBlueprintGraph('function', '开场服务'), id: graphId };
  graph.exposedInputs = [
    { id: 'badge', name: '徽记', direction: 'input', dataType: 'asset', required: true },
    { id: 'loudness', name: '响度', direction: 'input', dataType: 'number', required: true },
  ];
  const definition = { version: 2 as const, fields: { badge: { type: 'asset' as const, assetKind: 'image' as const }, loudness: { type: 'number' as const } }, events: [{ id: 'start', event: 'show' as const, entryNodeId: graph.nodes[0].id }] };
  project.blueprints.push({ ...graph, componentDefinition: definition });
  const object = addGameRuntimeObject(project, '开场服务对象', makeId);
  const audio = addGameRuntimeBuiltin(project, object.id, 'audioSettings', makeId);
  audio.builtin!.fields = { musicVolume: { source: 'parameter', parameterId: volumeId } };
  const character = addGameRuntimeBuiltin(project, object.id, 'characterVolume', makeId);
  character.builtin!.fields = { characterVolume: { source: 'constant', value: .31 } };
  const customId = makeId('gamecomponent');
  object.components.push({ id: customId, behavior: { id: customId, graphId, version: 2, definition: true, event: 'show', inputs: {
    badge: { source: 'asset', assetId: imageId }, loudness: { source: 'parameter', parameterId: volumeId },
  } } });
  synchronizeBlueprintSignatures(project);
  return { project, object, audio, character, customId };
}

test('游戏运行实际保存才升格式，旧工程普通编辑仍保留原版本', () => {
  const legacy = createProject();
  const plain = mutateProject(legacy, draft => { draft.name = '旧作品改名'; });
  assert.equal(plain.schemaVersion, legacy.schemaVersion);
  assert.equal(plain.gameRuntime, undefined);
  assert.ok(pageAndBindingFormat(plain) < gameRuntimeProjectFormat);
  const authored = createAuthoringProject('新作品');
  assert.equal(authored.schemaVersion, audioSourceProjectFormat);
  assert.ok(authored.gameRuntime?.objects.length);
  assert.deepEqual(gameRuntimeProblems(authored), []);
  const resource: GameRuntime = { version: 1, id: gameRuntimeResourceId, name: '游戏运行', objects: [] };
  const withRuntime = { ...plain, gameRuntime: resource };
  assert.equal(pageAndBindingFormat(withRuntime), gameRuntimeProjectFormat);
  assert.equal(withAuthorWorkflowFormat(withRuntime, plain).schemaVersion, gameRuntimeProjectFormat);
  assert.equal(projectSchema.safeParse({ ...authored, schemaVersion: gameRuntimeProjectFormat - 1 }).success, false);
});

test('旧设置转换保留初值和既有接线，一次撤销恢复原工程与旧格式', () => {
  const project = createProject('旧设置');
  project.playerDefaults = { musicVolume: .61 };
  project.playerPreferenceSettings = { musicVolume: { name: '背景音乐等级', min: .1, max: .9, step: .05, visible: false, display: 'percent' } };
  const slider: UiComponent = { id: 'music_slider', page: 'preferences', kind: 'preference', text: '音量', preference: 'musicVolume', nativeSlot: 'extra', x: .1, y: .1, width: .6, height: .1 };
  const routed = { ...slider, id: 'routed_slider', objectId: 'route_owner', x: 0, y: 0, width: 1, height: 1, nativeSlot: undefined, preference: undefined };
  project.ui.pages = { preferences: { layout: 'custom' } };
  project.ui.components.push(slider, routed, { id: 'settings_controller', page: 'preferences', kind: 'panel', text: '', objectRoot: true, x: 0, y: 0, width: 0, height: 0,
    controller: { version: 1, routes: [{ kind: 'preference', preference: 'musicVolume', targetId: routed.id }], openSlots: [{ kind: 'preference', preference: 'soundVolume' }] } });
  project.ui.components.push({ id: 'route_owner', page: 'preferences', kind: 'panel', objectRoot: true, text: '', x: .1, y: .3, width: .6, height: .1 });
  project.ui.customPages.push({ id: 'qa_legacy_panel', name: '旧附加界面', modal: false, components: [{ id: 'legacy_reader', page: 'custom', kind: 'image', text: '', x: 0, y: 0, width: 1, height: 1,
    propertyControls: { opacity: { mode: 'follow', preference: 'musicVolume' } } }] });
  project.schemaVersion = pageAndBindingFormat(project);
  const before = structuredClone(project), history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  const initialRoute = resolveUiControllerPage(project, project.ui.components, 'ui:preferences');
  assert.deepEqual(initialRoute.problems, []);
  history.commit('转换游戏设置', draft => { convertPlayerSettingsToGameRuntime(draft, makeFixtureId()); }, { separate: true });
  const converted = history.getProject(), slot = gameRuntimeSlots(converted).find(slot => slot.key === 'musicVolume');
  assert.ok(slot?.binding.source === 'parameter' && slot.binding.inheritPlayerValue);
  const { parameterId } = slot.binding;
  const parameter = converted.variables.find(variable => variable.id === parameterId);
  assert.equal(parameter?.name, '背景音乐等级');
  assert.equal(parameter?.initial, .61);
  assert.equal(parameter?.persistent, true);
  assert.equal(parameter?.resetWithSettings, true);
  assert.deepEqual(parameter?.setting, { visible: false, min: .1, max: .9, step: .05, display: 'percent', unit: undefined });
  const convertedSlider = converted.ui.components.find(item => item.id === slider.id)!;
  assert.equal(convertedSlider.parameterId, parameterId);
  const convertedController = converted.ui.components.find(item => item.id === 'settings_controller')?.controller;
  assert.deepEqual(convertedController?.routes, [{ kind: 'input', parameterId, targetId: routed.id }]);
  const soundBinding = gameRuntimeSlots(converted).find(slot => slot.key === 'soundVolume')?.binding;
  assert.ok(soundBinding?.source === 'parameter');
  assert.deepEqual(convertedController?.openSlots, [{ kind: 'input', parameterId: soundBinding.parameterId }]);
  assert.deepEqual(converted.ui.customPages[0].components[0].propertyControls?.opacity, { mode: 'follow', parameterId });
  const resolved = resolveUiControllerPage(converted, converted.ui.components, 'ui:preferences');
  assert.deepEqual(resolved.problems, []);
  const routedSlider = resolved.components.find(item => item.id === routed.id)!;
  assert.equal(uiControlDefinition(converted, routedSlider)?.initial, .61);
  assert.equal(routedSlider.parameterId, parameterId);
  assert.equal(projectSchema.parse(JSON.parse(JSON.stringify(converted))).schemaVersion, gameRuntimeProjectFormat);
  assert.deepEqual(gameRuntimeProblems(converted), []);
  assert.deepEqual(project, before);
  history.undo();
  assert.equal(history.getProject(), project);
  assert.equal(history.canUndo, false);
  history.redo();
  assert.equal(history.getProject(), converted);
  const repeated = mutateProject(converted, draft => { convertPlayerSettingsToGameRuntime(draft, () => { throw new Error('重复转换生成了新标识'); }); });
  assert.equal(repeated, converted);
});

test('采用扩展设置页的作品转换时保留完整界面和蓝图，不触发扩展确认', () => {
  const packageId = 'fixture.runtime-settings', pageId = 'package_settings';
  const extensionProject = pageProject([control('package_music', 'preferences', 'preference', { name: '扩展音乐滑条', preference: 'musicVolume' })]);
  const source = packageSource(packageId, '1.0.0', extensionProject, [{ kind: 'page', slot: 'preferences', id: pageId, name: '扩展设置页' }]);
  const target = createProject('沿用扩展设置的作品');
  target.playerDefaults = { musicVolume: .57 };
  target.ui.components.push(control('own_opacity', 'say', 'text', { propertyControls: { opacity: { mode: 'follow', preference: 'dialogueOpacity' } } }));
  target.schemaVersion = pageAndBindingFormat(target);
  const adopted = adopt(expectCandidate(install(target, source)), packageId, pageId);
  const before = mutateProject(adopted, draft => {
    const graph = createBlueprintGraph('function', '本地共享音量接线');
    graph.exposedInputs = [{ id: 'slider', name: '滑条', direction: 'input', dataType: 'component', required: true }];
    graph.componentDefinition = { version: 2, routes: { slider: { kind: 'preference', preference: 'soundVolume' } } };
    draft.blueprints.push(graph);
    draft.schemaVersion = pageAndBindingFormat(draft);
  });
  assert.equal(before.gameRuntime, undefined);
  assert.ok(before.extensions?.adoptions.some(adoption => adoption.packageId === packageId && adoption.resourceId === pageId));
  assert.ok(before.ui.components.some(component => component.name === '扩展音乐滑条' && component.preference === 'musicVolume'));

  const snapshot = structuredClone(before);
  const guard = createExtensionEditGuard(() => assert.fail('转换不应请求修改扩展内容'));
  const history = new ProjectEditHistory(before, guard, () => {});
  history.commit('转换游戏设置', draft => { convertPlayerSettingsToGameRuntime(draft, makeFixtureId()); }, { separate: true });
  const converted = history.getProject();
  assert.equal(converted.ui, before.ui);
  assert.equal(converted.blueprints, before.blueprints);
  assert.deepEqual(converted.extensions, before.extensions);
  assert.deepEqual(extensionEditImpacts(before, converted), []);
  assert.deepEqual(before, snapshot);

  assert.equal(converted.schemaVersion, gameRuntimeProjectFormat);
  assert.equal(converted.gameRuntime?.id, gameRuntimeResourceId);
  const music = gameRuntimeSlots(converted).find(slot => slot.key === 'musicVolume');
  assert.ok(music?.binding.source === 'parameter' && music.binding.inheritPlayerValue);
  const parameterId = music.binding.parameterId;
  const parameter = converted.variables.find(variable => variable.id === parameterId);
  assert.deepEqual([parameter?.initial, parameter?.parameterSetId, parameter?.persistent, parameter?.resetWithSettings], [.57, gameParametersId, true, true]);
  assert.deepEqual(gameRuntimeProblems(converted), []);

  history.undo();
  assert.equal(history.getProject(), before);
  assert.equal(history.canUndo, false);
  history.redo();
  assert.equal(history.getProject(), converted);
});

test('迁移保留旧设置滑条占用的系统位置，避免原生设置页重复显示音量行', () => {
  const project = createProject();
  const slider: UiComponent = { id: 'replace_music', page: 'preferences', kind: 'preference', text: '音乐', preference: 'musicVolume', x: .1, y: .1, width: .6, height: .1 };
  project.ui.components.push(slider);
  assert.equal(replacesPreferenceSlider(slider, 'musicVolume'), true);
  const converted = mutateProject(project, draft => { convertPlayerSettingsToGameRuntime(draft, makeFixtureId()); });
  const migrated = converted.ui.components.find(component => component.id === slider.id)!;
  assert.ok(migrated.parameterId);
  assert.equal(replacesPreferenceSlider(migrated, 'musicVolume', converted), true);
});

test('迁移保留字符音量行、文字立即显示终点和下拉选项文字', () => {
  const project = createProject();
  project.characters.push({ id: actorId, name: '引路人', color: '#FFFFFF', expressions: [] });
  const base = { text: '', x: 0, y: 0, width: .3, height: .1 };
  project.ui.components.push(
    { ...base, id: 'voice_slider', page: 'voiceSettings', kind: 'preference', preference: 'characterVolume', preferenceCharacterId: actorId },
    { ...base, id: 'speed_slider', page: 'preferences', kind: 'preference', preference: 'textSpeed' },
    { ...base, id: 'window_choice', page: 'preferences', kind: 'preferenceChoice', preference: 'windowSize' },
    { ...base, id: 'fullscreen_choice', page: 'preferences', kind: 'preferenceChoice', preference: 'fullscreen', selector: { options: [{ label: '全屏模式', value: true }, { label: '窗口模式', value: false }] } },
  );
  const originals = project.ui.components.slice(-4).map(component => uiControlDefinition(project, component));
  convertPlayerSettingsToGameRuntime(project, makeFixtureId());
  const [voice, speed, size, fullscreen] = project.ui.components.slice(-4);
  assert.equal(replacesVoiceSlider(voice, actorId, project), true);
  assert.equal(replacesVoiceSlider(voice, undefined, project), false);
  assert.equal(uiControlUserValue(uiControlDefinition(project, speed)!, 1), 0);
  for (const [index, component] of [[2, size], [3, fullscreen]] as const) {
    const control = uiControlDefinition(project, component)!;
    assert.equal(control.choice, true);
    assert.deepEqual(control.options, originals[index]?.options);
    const screen = createScreens(project).split(`screen vn_components_${component.page}_component_${component.id}(`)[1]?.split('\nscreen ')[0];
    assert.ok(screen?.includes('use vn_preference_choice(None,'));
    assert.ok(!screen.includes('use vn_parameter_control('));
  }
  const audio = gameRuntimeSlots(project).find(slot => slot.key === 'characterVolume')!.object;
  audio.enabled = false;
  assert.equal(replacesVoiceSlider(voice, actorId, project), false);
  assert.deepEqual(gameRuntimeProblems(project), []);
});

test('系统功能和参数的双向所有权只由启用组件占用，错误类型仍有定位', () => {
  const { project, object, audio } = shareFixture();
  const other = addGameRuntimeObject(project, '另一套声音');
  const duplicate = addGameRuntimeBuiltin(project, other.id, 'audioSettings');
  assert.equal(duplicate.builtin!.fields.musicVolume, undefined);
  duplicate.builtin!.fields.musicVolume = { source: 'constant', value: .5 };
  duplicate.builtin!.fields.soundVolume = { source: 'parameter', parameterId: volumeId };
  const problems = gameRuntimeProblems(project);
  assert.equal(problems.length, 2);
  assert.ok(problems.every(problem => problem.objectId === other.id && problem.componentId === duplicate.id));
  assert.match(problems.map(problem => problem.message).join('\n'), /音乐音量.*开场服务对象/);
  assert.match(problems.map(problem => problem.message).join('\n'), /音乐响度.*两个不同设置/);
  duplicate.enabled = false;
  assert.deepEqual(gameRuntimeProblems(project), []);
  assert.equal(gameRuntimeSlots(project).filter(slot => slot.component.id === duplicate.id).length, 0);
  assert.ok(gameRuntimeSlots(project, true).some(slot => slot.component.id === duplicate.id));
  delete duplicate.enabled;
  other.enabled = false;
  assert.deepEqual(gameRuntimeProblems(project), []);
  project.variables.find(variable => variable.id === volumeId)!.type = 'boolean';
  assert.ok(gameRuntimeProblems(project).some(problem => problem.objectId === object.id && problem.componentId === audio.id && /同类型.*普通参数/.test(problem.message)));
});

test('普通参数改名及移组保留系统字段身份、取值和独立保存策略', () => {
  const { project, audio } = shareFixture(), binding = audio.builtin!.fields.musicVolume!;
  const changed = mutateProject(project, draft => {
    renameParameter(draft, volumeId, '故事里的背景音乐');
    moveParameter(draft, volumeId, storyParametersId);
  });
  const variable = changed.variables.find(variable => variable.id === volumeId)!;
  assert.equal(variable.name, '故事里的背景音乐');
  assert.equal(variable.parameterSetId, storyParametersId);
  assert.equal(variable.persistent, true);
  assert.equal(parameterResetsWithSettings(changed, variable), false);
  assert.deepEqual(gameRuntimeSlots(changed).find(slot => slot.key === 'musicVolume')?.binding, binding);
  assert.equal(gameRuntimeBindingValue(changed, binding), .64);
  assert.equal(gameRuntimeBindingValue(changed, binding, { [volumeId]: 0 }), 0);
  assert.deepEqual(gameRuntimeProblems(changed), []);
});

test('游戏运行单独拆成资产正文，索引还原所有对象、字段和依赖身份', () => {
  const { project } = shareFixture();
  const source = projectSchema.parse(project);
  source.contentBrowser = { folders: [{ id: 'qa_resources', name: '脚本资源' }], assignments: { [runtimeKey]: 'qa_resources' }, favorites: [runtimeKey] };
  const split = splitResourceAssetDocuments(source), entry = split.entries.get(runtimeKey);
  assert.ok(entry);
  assert.equal(split.project.gameRuntime, undefined);
  assert.equal(split.order.gameRuntime, runtimeKey);
  assert.equal(entry.document.type, 'gameRuntime');
  assert.equal(entry.folderId, 'qa_resources');
  assert.deepEqual(entry.document.data, source.gameRuntime);
  const documents = [...split.entries.values()].map(result => JSON.parse(JSON.stringify(result.document)));
  const input = { project: JSON.parse(JSON.stringify(split.project)), documents, order: split.order, pageOrder: split.pageOrder };
  assert.deepEqual(projectSchema.parse(joinResourceAssetDocuments(input)), projectSchema.parse(JSON.parse(JSON.stringify(source))));
  assert.throws(() => joinResourceAssetDocuments({ ...input, documents: documents.filter(document => document.key !== runtimeKey) }), /缺少资源.*gameRuntime:game_runtime/);
});

test('分享游戏运行收齐所需参数、角色、组件定义和素材并跨作品重映射', () => {
  const { project, object, audio, character, customId } = shareFixture();
  const plan = planResourceShare(project, [runtimeKey]);
  assert.deepEqual(plan.problems, []);
  assert.ok(plan.data);
  const pack = plan.data;
  assert.deepEqual(pack.roots, [runtimeKey]);
  assert.deepEqual(pack.body.variables?.map(variable => variable.id), [volumeId]);
  assert.deepEqual(pack.body.assets?.map(asset => asset.id), [imageId]);
  assert.deepEqual(pack.body.characters?.map(actor => actor.id), [actorId]);
  assert.deepEqual(pack.body.blueprints?.map(graph => graph.id), [graphId]);
  const target = createProject('收件作品');
  target.variables.push({ id: volumeId, name: '目标作品音量', type: 'number', initial: .12, persistent: false });
  target.assets.push({ id: imageId, name: '目标作品素材', kind: 'image', path: 'assets/own.png' });
  target.characters.push({ id: actorId, name: '目标作品角色', color: '#FFFFFF', expressions: [] });
  const before = structuredClone(target), imported = mergeResourceShare(target, pack);
  assert.deepEqual(target, before);
  assert.deepEqual(imported.keys, [runtimeKey]);
  const runtime = imported.project.gameRuntime!;
  assert.equal(runtime.id, gameRuntimeResourceId);
  const copied = runtime.objects[0], [copiedAudio, copiedActor, copiedBehavior] = copied.components;
  assert.notEqual(copied.id, object.id);
  assert.notEqual(copiedAudio.id, audio.id);
  assert.notEqual(copiedActor.id, character.id);
  assert.notEqual(copiedBehavior.id, customId);
  const [variable, actor, asset, graph] = [imported.project.variables[1], imported.project.characters[1], imported.project.assets[1], imported.project.blueprints[0]];
  assert.notEqual(variable.id, volumeId);
  assert.notEqual(actor.id, actorId);
  assert.notEqual(asset.id, imageId);
  assert.notEqual(graph.id, graphId);
  assert.equal(copiedActor.builtin?.characterId, actor.id);
  assert.ok(copiedBehavior.behavior);
  assert.equal(copiedBehavior.behavior.id, copiedBehavior.id);
  assert.equal(copiedBehavior.behavior.graphId, graph.id);
  assert.deepEqual(copiedBehavior.behavior.inputs, { badge: { source: 'asset', assetId: asset.id }, loudness: { source: 'parameter', parameterId: variable.id } });
  assert.deepEqual(copiedAudio.builtin?.fields.musicVolume, { source: 'parameter', parameterId: variable.id });
  assert.equal(imported.project.schemaVersion, gameRuntimeProjectFormat);
  assert.deepEqual(gameRuntimeProblems(imported.project), []);
  const withoutAssets = planResourceShare(project, [runtimeKey], false);
  assert.deepEqual(withoutAssets.problems, []);
  assert.ok(withoutAssets.data);
  assert.deepEqual(withoutAssets.data.missingAssets.map(asset => asset.id), [imageId]);
  assert.throws(() => mergeResourceShare(target, withoutAssets.data!), /明确选择同类型素材/);
  const linked = mergeResourceShare(target, withoutAssets.data, { assetMappings: { [imageId]: imageId } }).project;
  assert.deepEqual(linked.gameRuntime?.objects[0].components[2].behavior?.inputs.badge, { source: 'asset', assetId: imageId });
});

test('导入存在系统功能所有权冲突时整批拒绝，保留目标作品与原包', () => {
  const { project } = shareFixture();
  const { data } = planResourceShare(project, [runtimeKey]);
  assert.ok(data);
  const target = createProject('已有音频控制的作品'), makeId = makeFixtureId();
  const owner = addGameRuntimeObject(target, '本作音频', makeId);
  addGameRuntimeBuiltin(target, owner.id, 'audioSettings', makeId);
  const before = structuredClone(target), originalPack = structuredClone(data);
  assert.throws(() => mergeResourceShare(target, data), /游戏运行时常驻对象不能导入.*音乐音量.*本作音频/);
  assert.deepEqual(target, before);
  assert.deepEqual(data, originalPack);
});
