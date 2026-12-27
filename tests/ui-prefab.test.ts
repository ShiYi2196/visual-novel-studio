import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type Project, type UiPrefabInstance } from '../src/core/model';
import { createUiPrefab, detachUiPrefabInstance, instantiateUiPrefab, removeUiPrefab } from '../src/core/ui-prefab';
import { planUiPrefabUpdate, restoreUiPrefabField, setUiPrefabExposedField, setUiPrefabInstanceField, uiPrefabFieldValue, uiPrefabOverrides, updateUiPrefabFromInstance, updateUiPrefabInstance } from '../src/core/ui-prefab-update';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { addUiAnimationTrack, createUiAnimationClip } from '../src/core/ui-animation-clips';
import { buildExtension, draftExtension } from '../src/core/extension-authoring';
import { packageContents, placePackage } from '../src/core/extension-package';
import { checkProjectFormatError, UnsupportedProjectFormatError } from '../src/core/project-format';
import { removeUiObject } from '../src/core/ui-hierarchy-edit';
import { behaviorScriptPins, compileBehaviorScript, defaultUiBehaviorScript } from '../src/core/behavior-script';
import { keepPageVariation, visiblePage } from '../src/core/extension-pages';
import { parameterUsages } from '../src/core/parameter-usages';
import { addUiObjectComponent, addUiObjectPageMedia, insertUiObject } from '../src/core/ui-objects';
import { dialogueIndicatorSetting } from '../src/core/ui-page-media';
import { addUiAudioSource } from '../src/core/ui-audio-source';
import { createUiPageParameter } from '../src/core/ui-page-interface';
import { uiPrefabFieldChoices } from '../src/core/ui-prefab-fields';
import { placeUiPrefab } from '../src/core/ui-prefab-placement';
import { mutateProject } from '../src/core/project-mutation';

function fixture() {
  const project = createProject('预制体测试');
  const rect = { x: .1, y: .1, width: .3, height: .2 };
  project.ui.pages = { main: { layout: 'custom' } };
  const root = insertUiObject(project, 'ui:main', undefined, { ...rect, name: '卡片' });
  const heading = insertUiObject(project, 'ui:main', undefined, { ...rect, parentId: root.id, name: '标题' });
  const title = addUiObjectComponent(project, 'ui:main', heading.id, 'text', { text: '来源标题', style: { fontSize: 24, textColor: '#ffffff' } });
  const action = insertUiObject(project, 'ui:main', undefined, { ...rect, parentId: root.id, name: '点我' });
  const button = addUiObjectComponent(project, 'ui:main', action.id, 'button');
  project.variables = [{ id: 'score', name: '分数', type: 'number', initial: 0, persistent: false }, { id: 'other_score', name: '另一个分数', type: 'number', initial: 0, persistent: false }];
  const graph = createBlueprintGraph('ui', '点击卡片'); graph.uiPageId = 'ui:main'; graph.uiInstanceId = 'base'; graph.callName = '点卡';
  const event = blueprintNodeDefaults('eventClick'), write = blueprintNodeDefaults('setVariable');
  event.properties.componentId = button.id; event.properties.uiInstanceId = 'base';
  write.properties = { variableId: 'score', value: 3, scope: 'project' };
  graph.nodes.push(event, write); connectBlueprintPins(graph, event.id, 'exec', write.id, 'exec_in'); project.blueprints.push(graph);
  const animation = createUiAnimationClip(project, 'ui:main'); addUiAnimationTrack(animation, title, 'opacity');
  const prefab = createUiPrefab(project, 'ui:main', [root.id], '通用卡片');
  const first = instantiateUiPrefab(project, prefab.id, 'ui:main', { score: 'score' });
  const second = instantiateUiPrefab(project, prefab.id, 'ui:main', { score: 'other_score' });
  const instance = project.ui.prefabInstances!.find(instance => instance.rootId === first)!;
  const other = project.ui.prefabInstances!.find(instance => instance.rootId === second)!;
  const titleTemplate = prefab.components.find(component => component.text === '来源标题')!;
  return { project, root, title, button, prefab, first, second, instance, other, titleTemplate };
}

test('制作时公开原对象上的字段，放入后保留空文字、零和关闭，更新及恢复使用独立基线', () => {
  const { project, root, title } = fixture();
  const prefab = createUiPrefab(project, 'ui:main', [root.id], '积分卡', [
    { componentId: title.id, path: 'text', name: '卡片文字' },
    { componentId: root.id, path: 'style.opacity', name: '整体不透明度' },
    { componentId: root.id, path: 'visible', name: '初始显示' },
  ]);
  const [heading, opacity, visible] = prefab.exposed;
  assert.notEqual(heading.componentId, title.id);
  assert.equal(visible.componentId, prefab.rootId);
  assert.equal(prefab.revision, 1);
  const initial = structuredClone(project);
  let rootId = '';
  const placed = mutateProject(project, draft => {
    rootId = placeUiPrefab(draft, prefab.id, 'ui:main', {
      bindings: {}, create: { score: '第二张卡分数' }, fields: { [heading.id]: '', [opacity.id]: 0, [visible.id]: false },
    });
  });
  assert.deepEqual(project, initial);
  const instance = placed.ui.prefabInstances!.find(item => item.rootId === rootId)!;
  const parameter = placed.variables.find(item => item.id === instance.bindings.score)!;
  assert.equal(parameter.name, '第二张卡分数');
  assert.equal(parameter.initial, 0);
  assert.equal(parameter.persistent, false);
  const rootCopy = placed.ui.components.find(item => item.id === rootId)!;
  assert.equal(rootCopy.visible, false);
  assert.equal(rootCopy.style?.opacity, 0);
  const textId = instance.ids[heading.componentId];
  assert.equal(placed.ui.components.find(item => item.id === textId)!.text, '');
  const graph = placed.blueprints.find(item => item.id === instance.ids[prefab.graphs[0].id])!;
  assert.equal(graph.nodes.find(node => node.type === 'setVariable')!.properties.variableId, parameter.id);
  assert.equal(instance.baseline.components.find(item => item.id === heading.componentId)!.text, '来源标题');
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(placed)));
  setUiPrefabExposedField(reopened, prefab.id, heading.componentId, 'style.fontSize', '字号');
  updateUiPrefabInstance(reopened, instance.id);
  assert.equal(reopened.ui.components.find(item => item.id === textId)!.text, '');
  restoreUiPrefabField(reopened, instance.id, textId, 'text');
  assert.equal(reopened.ui.components.find(item => item.id === textId)!.text, '来源标题');
});

test('制作时只列出当前组件可改的字段，拒绝错误目标、重复字段和同名项', () => {
  const { project, root, title, button } = fixture();
  const text = { componentId: title.id, path: 'text', name: '标题' };
  const initial = structuredClone(project);
  assert.ok(uiPrefabFieldChoices(title).some(field => field.path === 'text'));
  assert.ok(!uiPrefabFieldChoices(title).some(field => field.path === 'width'));
  assert.ok(!uiPrefabFieldChoices(button).some(field => field.path === 'text'));
  assert.ok(!uiPrefabFieldChoices({ ...title, propertyControls: { text: { mode: 'follow', parameterId: 'label' } } }).some(field => field.path === 'text'));
  for (const invalid of [
    { ...text, path: 'width' }, { ...text, componentId: root.id }, { ...text, path: 'objectId' },
    { ...text, componentId: 'missing' }, { ...text, path: 'style.fontSize' }, { ...text, name: '重复' },
  ]) assert.throws(() => createUiPrefab(project, 'ui:main', [root.id], '错误模板', [text, invalid]), /属性|重名/);
  assert.deepEqual(project, initial);
});

test('放置时任一字段或参数无效，整次操作回退，重试只创建一个参数', () => {
  const { project, root, title } = fixture();
  const prefab = createUiPrefab(project, 'ui:main', [root.id], '卡片', [
    { componentId: title.id, path: 'text', name: '文字' },
    { componentId: title.id, path: 'style.fontSize', name: '字号' },
  ]);
  const initial = structuredClone(project);
  const request = { bindings: {}, create: { score: '独立分数' }, fields: { [prefab.exposed[0].id]: '新卡片' } };
  assert.throws(() => placeUiPrefab(project, prefab.id, 'ui:main', { ...request, create: { score: '分数' } }), /同名/);
  assert.throws(() => placeUiPrefab(project, prefab.id, 'ui:main', { ...request, bindings: { score: 'score' } }), /已有参数/);
  assert.throws(() => placeUiPrefab(project, prefab.id, 'ui:main', { ...request, fields: { ...request.fields, gone: '' } }), /公开字段/);
  assert.throws(() => placeUiPrefab(project, prefab.id, 'ui:main', { ...request, fields: { ...request.fields, [prefab.exposed[1].id]: -2 } }), /值无效/);
  assert.deepEqual(project, initial);
  const first = placeUiPrefab(project, prefab.id, 'ui:main', request);
  const second = placeUiPrefab(project, prefab.id, 'ui:main', { bindings: { score: 'score' } });
  assert.equal(project.variables.length, initial.variables.length + 1);
  const position = (id: string) => { const object = project.ui.components.find(item => item.id === id)!; return [object.x, object.y]; };
  assert.notDeepEqual(position(first), position(second));
});

test('图片字段使用素材类型校验，可显式清空和恢复图片', () => {
  const { project, root } = fixture();
  project.assets.push({ id: 'cover', kind: 'image', name: '封面', path: 'cover.png' }, { id: 'music', kind: 'audio', name: '音乐', path: 'bg.ogg' });
  const cover = addUiObjectComponent(project, 'ui:main', root.id, 'image', { assetId: 'cover', imageMode: 'image' });
  const prefab = createUiPrefab(project, 'ui:main', [root.id], '带封面的卡片', [{ componentId: cover.id, path: 'assetId', name: '封面' }]);
  const [field] = prefab.exposed;
  const place = (value: string) => placeUiPrefab(project, prefab.id, 'ui:main', { bindings: { score: 'score' }, fields: { [field.id]: value } });
  const before = structuredClone(project);
  assert.throws(() => place('music'), /素材/);
  assert.throws(() => place('gone'), /素材/);
  assert.deepEqual(project, before);
  const placed = place('');
  const instance = project.ui.prefabInstances!.find(item => item.rootId === placed)!;
  const localId = instance.ids[field.componentId];
  const current = () => project.ui.components.find(item => item.id === localId)!.assetId;
  assert.equal(current(), undefined);
  restoreUiPrefabField(project, instance.id, localId, 'assetId');
  assert.equal(current(), 'cover');
});

function copyInstancePage(project: Project, instance: UiPrefabInstance) {
  const visible = visiblePage(project, 'base', 'main');
  const instanceItems = new Set(Object.values(instance.ids));
  const content = { ...visible, components: visible.components.filter(control => instanceItems.has(control.id)), prefabInstances: [instance], logic: {
    ...visible.logic!, graphs: visible.logic!.graphs.filter(graph => instanceItems.has(graph.id)), animations: visible.logic!.animations.filter(clip => instanceItems.has(clip.id)),
  } };
  let nextId = 0;
  return keepPageVariation(project, '独立页面', 'kept_page', 'base', 'main', content, () => `copied_${++nextId}`);
}

test('audio prefabs support independent sources in the same page and descendant schemes', () => {
  const project = createProject('预制体页面音乐'), sourcePage = 'ui:main', targetPage = 'ui:preferences';
  const source = insertUiObject(project, sourcePage, undefined, { name: '音乐来源' });
  addUiAudioSource(project, sourcePage, source.id);
  const prefab = createUiPrefab(project, sourcePage, [source.id], '音乐预制体');
  project.ui.instances = [{ id: 'child_scheme', name: '派生方案', components: [] }];
  project.ui.activeInstanceId = 'child_scheme';
  const rootId = instantiateUiPrefab(project, prefab.id, targetPage, {});
  const placed = project.ui.instances[0].components.find(component => component.objectId === rootId)!;
  assert.ok(placed.audioSource);
  const second = instantiateUiPrefab(project, prefab.id, targetPage, {});
  assert.notEqual(second, rootId);
  project.ui.activeInstanceId = undefined;
  const baseRoot = instantiateUiPrefab(project, prefab.id, targetPage, {});
  assert.notEqual(baseRoot, second);
  assert.equal(project.ui.prefabInstances?.length, 3);
});

test('creating a cue prefab requires its target and placing it remaps the internal text and controller connections', () => {
  const project = createProject('预制体对白继续提示'), page = 'ui:say';
  project.assets = [{ id: 'cue', name: '继续', kind: 'image', path: 'assets/cue.png' }];
  project.ui.instances = [{ id: 'source_scheme', name: '来源方案', components: [] }, { id: 'target_scheme', name: '目标方案', components: [] }];
  project.ui.activeInstanceId = 'source_scheme';
  const root = insertUiObject(project, page, undefined, { name: '对白对象' });
  const words = insertUiObject(project, page, 'text', { name: '台词文字' });
  const text = project.ui.instances[0].components.find(component => component.objectId === words.id)!;
  const cue = addUiObjectPageMedia(project, page, root.id, 'indicator');
  Object.assign(cue.dialogueIndicator!, { targetId: text.id, assetId: 'cue' });
  const incomplete = structuredClone(project);
  assert.throws(() => createUiPrefab(project, page, [root.id], '缺少目标'), /台词目标不在预制体中.*纳入同一个预制体/);
  assert.deepEqual(project, incomplete);
  words.parentId = root.id;
  root.controller = { version: 1, routes: [{ kind: 'text', binding: 'dialogue', targetId: text.id }] };
  const prefab = createUiPrefab(project, page, [root.id], '完整提示');
  const textTemplate = prefab.components.find(component => component.kind === 'text')!;
  const cueTemplate = prefab.components.find(component => component.dialogueIndicator)!;
  assert.equal(cueTemplate.dialogueIndicator!.targetId, textTemplate.id);
  assert.notEqual(textTemplate.id, text.id);
  const ordinary = instantiateUiPrefab(project, prefab.id, 'ui:main', {});
  const ordinaryInstance = project.ui.prefabInstances!.find(instance => instance.rootId === ordinary)!;
  assert.equal(project.ui.instances[0].components.find(component => component.id === ordinaryInstance.ids[cueTemplate.id])?.dialogueIndicator?.targetId, ordinaryInstance.ids[textTemplate.id]);
  project.ui.activeInstanceId = 'target_scheme';
  const placed = instantiateUiPrefab(project, prefab.id, page, {});
  const instance = project.ui.prefabInstances!.find(item => item.rootId === placed)!;
  const peers = project.ui.instances[1].components;
  const liveTarget = instance.ids[textTemplate.id];
  assert.notEqual(liveTarget, textTemplate.id);
  assert.equal(peers.find(component => component.id === instance.ids[cueTemplate.id])?.dialogueIndicator?.targetId, liveTarget);
  assert.equal(peers.find(component => component.id === placed)?.controller?.routes[0]?.targetId, liveTarget);
  assert.equal(dialogueIndicatorSetting(project, liveTarget).assetId, 'cue');
  const wordsTemplate = prefab.components.find(component => component.id === textTemplate.objectId)!;
  prefab.components.push({ ...wordsTemplate, id: 'new_words' }, { ...textTemplate, id: 'new_words_text', objectId: 'new_words' });
  cueTemplate.dialogueIndicator!.targetId = 'new_words_text';
  prefab.components.find(component => component.id === prefab.rootId)!.controller!.routes[0].targetId = 'new_words_text';
  prefab.revision++;
  updateUiPrefabInstance(project, instance.id);
  const updated = project.ui.prefabInstances!.find(item => item.id === instance.id)!;
  const nextTarget = updated.ids.new_words_text;
  const nextPeers = project.ui.instances![1].components;
  assert.notEqual(nextTarget, 'new_words_text');
  assert.notEqual(nextTarget, liveTarget);
  assert.equal(nextPeers.find(component => component.id === updated.ids[cueTemplate.id])?.dialogueIndicator?.targetId, nextTarget);
  assert.equal(dialogueIndicatorSetting(project, nextTarget).assetId, 'cue');
});

test('audio prefab updates preserve independent local sources in descendant schemes', () => {
  const project = createProject('更新预制体页面音乐'), sourcePage = 'ui:main', targetPage = 'ui:preferences';
  const source = insertUiObject(project, sourcePage, undefined, { name: '空的来源对象' });
  const prefab = createUiPrefab(project, sourcePage, [source.id], '待添加音乐的预制体');
  const libraryRoot = instantiateUiPrefab(project, prefab.id, sourcePage, {});
  const targetRoot = instantiateUiPrefab(project, prefab.id, targetPage, {});
  const writing = project.ui.prefabInstances!.find(instance => instance.rootId === libraryRoot)!;
  const target = project.ui.prefabInstances!.find(instance => instance.rootId === targetRoot)!;
  const music = addUiAudioSource(project, sourcePage, libraryRoot);
  music.audioSource!.volume = .4;
  project.ui.instances = [{ id: 'child_scheme', name: '有本地音乐的方案', components: [] }];
  project.ui.activeInstanceId = 'child_scheme';
  const local = insertUiObject(project, targetPage, undefined, { name: '派生方案音乐' });
  const localMedia = addUiAudioSource(project, targetPage, local.id);
  const before = structuredClone(localMedia);
  updateUiPrefabFromInstance(project, writing.id);
  assert.deepEqual(planUiPrefabUpdate(project, target.id).problems, []);
  updateUiPrefabInstance(project, target.id);
  assert.deepEqual(project.ui.instances[0].components.find(component => component.id === localMedia.id), before);
  assert.equal(project.ui.components.find(component => component.objectId === targetRoot && component.audioSource)?.audioSource?.volume, .4);
});

test('restoring an audio prefab field preserves another source without overwriting its settings', () => {
  const project = createProject('恢复预制体页面音乐'), sourcePage = 'ui:main', targetPage = 'ui:preferences';
  const source = insertUiObject(project, sourcePage, undefined, { name: '声音对象' });
  addUiAudioSource(project, sourcePage, source.id);
  const prefab = createUiPrefab(project, sourcePage, [source.id], '声音预制体');
  const rootId = instantiateUiPrefab(project, prefab.id, targetPage, {});
  const instance = project.ui.prefabInstances!.find(item => item.rootId === rootId)!;
  const placed = project.ui.components.find(component => component.objectId === rootId)!;
  delete placed.audioSource;
  const other = insertUiObject(project, targetPage, undefined, { name: '新音乐对象' });
  const independent = addUiAudioSource(project, targetPage, other.id);
  independent.audioSource!.volume = .25;
  restoreUiPrefabField(project, instance.id, placed.id, 'audioSource');
  assert.ok(project.ui.components.find(component => component.id === placed.id)?.audioSource);
  assert.equal(project.ui.components.find(component => component.id === independent.id)?.audioSource?.volume, .25);
});

test('prefab writeback tries both same-page siblings together without publishing their updates', () => {
  const project = createProject('同页实例批量试算'), sourcePage = 'ui:main', targetPage = 'ui:preferences';
  const source = insertUiObject(project, sourcePage, undefined, { name: '原始对象' });
  const prefab = createUiPrefab(project, sourcePage, [source.id], '共享对象');
  const writingRoot = instantiateUiPrefab(project, prefab.id, sourcePage, {});
  const firstRoot = instantiateUiPrefab(project, prefab.id, targetPage, {});
  const secondRoot = instantiateUiPrefab(project, prefab.id, targetPage, {});
  const [writing, first, second] = project.ui.prefabInstances!;
  assert.deepEqual([writing.rootId, first.rootId, second.rootId], [writingRoot, firstRoot, secondRoot]);
  const music = addUiAudioSource(project, sourcePage, writingRoot);
  music.audioSource!.volume = .65;
  const before = structuredClone(project);
  updateUiPrefabFromInstance(project, writing.id);
  assert.ok(!project.ui.components.some(component => component.page === 'preferences' && component.audioSource));
  assert.equal(project.ui.prefabInstances!.find(instance => instance.id === first.id)?.baseline.revision, before.ui.prefabInstances![1].baseline.revision);
  updateUiPrefabInstance(project, first.id);
  assert.equal(project.ui.components.find(component => component.objectId === firstRoot && component.audioSource)?.audioSource?.volume, .65);
  assert.ok(!project.ui.components.some(component => component.objectId === secondRoot && component.audioSource));
});

test('prefab instances have independent controls, event nodes, animations and explicit variable bindings', () => {
  const { project, instance, other } = fixture();
  assert.equal(project.schemaVersion, 13);
  assert.ok(Object.values(instance.ids).every(id => !Object.values(other.ids).includes(id)));
  const first = project.blueprints.find(graph => graph.id === instance.ids[instance.baseline.graphs[0].id])!;
  const second = project.blueprints.find(graph => graph.id === other.ids[other.baseline.graphs[0].id])!;
  assert.equal(first.callName, undefined); assert.equal(second.callName, undefined);
  assert.equal(first.nodes.find(node => node.type === 'setVariable')!.properties.variableId, 'score');
  assert.equal(second.nodes.find(node => node.type === 'setVariable')!.properties.variableId, 'other_score');
  projectSchema.parse(project);
});

test('keeping a page as a variation copies a live prefab without sharing its controls, graphs or animation', () => {
  const { project, instance, titleTemplate } = fixture();
  const before = structuredClone(instance);
  const instanceItems = new Set(Object.values(instance.ids));
  const kept = copyInstancePage(project, instance);
  const copy = kept.prefabInstances![0];
  assert.notEqual(instance.id, copy.id);
  assert.ok(Object.values(copy.ids).every(id => !instanceItems.has(id)));
  assert.equal(copy.prefabId, instance.prefabId);
  assert.deepEqual(copy.bindings, instance.bindings);
  const title = kept.components.find(control => control.id === copy.ids[titleTemplate.id])!;
  assert.equal(title.objectId, copy.ids[titleTemplate.objectId!]);
  assert.equal(kept.components.find(control => control.id === title.objectId)?.parentId, copy.rootId);
  const graph = project.blueprints.find(graph => graph.id === copy.ids[instance.baseline.graphs[0].id]);
  const button = instance.baseline.components.find(control => control.kind === 'button')!;
  assert.equal(graph?.uiInstanceId, 'kept_page');
  assert.equal(graph?.nodes.find(node => node.type === 'eventClick')?.properties.componentId, copy.ids[button.id]);
  assert.ok(project.blueprints.some(graph => graph.id === instance.ids[instance.baseline.graphs[0].id]));
  const clip = project.ui.animations?.find(clip => clip.id === copy.ids[instance.baseline.animations[0].id]);
  assert.equal(clip?.uiInstanceId, 'kept_page');
  assert.equal(clip?.tracks[0].componentId, title.id);
  assert.deepEqual(instance, before);
  projectSchema.parse(project);
});

test('a kept prefab accepts source event removal after automatic renaming without changing original instances', () => {
  const { project, prefab, instance, other } = fixture();
  const originalGraphs = structuredClone(project.blueprints), originalInstance = structuredClone(instance), otherInstance = structuredClone(other);
  const graphTemplateId = prefab.graphs[0].id;
  const kept = copyInstancePage(project, instance), copy = kept.prefabInstances![0];
  const copiedGraph = project.blueprints.find(graph => graph.id === copy.ids[graphTemplateId])!;
  const originalGraph = project.blueprints.find(graph => graph.id === instance.ids[graphTemplateId])!;
  assert.notEqual(copiedGraph.name, originalGraph.name);
  assert.equal(copy.baseline.graphs[0].name, copiedGraph.name);
  assert.equal(project.ui.prefabInstances!.find(item => item.id === copy.id)!.baseline.graphs[0].name, copiedGraph.name);
  prefab.graphs = []; prefab.revision++;
  const before = structuredClone(project), plan = planUiPrefabUpdate(project, copy.id);
  assert.deepEqual(plan.problems, []); assert.ok(plan.candidate); assert.deepEqual(project, before);
  updateUiPrefabInstance(project, copy.id);
  assert.ok(!project.blueprints.some(graph => graph.id === copiedGraph.id));
  assert.deepEqual(project.blueprints, originalGraphs);
  assert.deepEqual(project.ui.prefabInstances!.find(item => item.id === instance.id), originalInstance);
  assert.deepEqual(project.ui.prefabInstances!.find(item => item.id === other.id), otherInstance);
  assert.deepEqual(project.ui.prefabInstances!.find(item => item.id === copy.id)!.baseline.graphs, []);
  projectSchema.parse(project);
});

for (const timing of ['before', 'after'] as const) test(`a kept prefab preserves a manual event rename ${timing} copying when the source removes that event`, () => {
  const { project, prefab, instance } = fixture();
  const graphTemplateId = prefab.graphs[0].id, baselineName = instance.baseline.graphs[0].name;
  const originalGraph = project.blueprints.find(graph => graph.id === instance.ids[graphTemplateId])!;
  if (timing === 'before') originalGraph.name = '手动调整的卡片事件';
  const kept = copyInstancePage(project, instance), copy = kept.prefabInstances![0];
  const copiedGraph = project.blueprints.find(graph => graph.id === copy.ids[graphTemplateId])!;
  if (timing === 'after') copiedGraph.name = '复制后手动调整的卡片事件';
  else assert.equal(copy.baseline.graphs[0].name, baselineName);
  assert.notEqual(copy.baseline.graphs[0].name, copiedGraph.name);
  prefab.graphs = []; prefab.revision++;
  const before = structuredClone(project), plan = planUiPrefabUpdate(project, copy.id);
  assert.equal(plan.candidate, undefined); assert.match(plan.problems.join('\n'), /来源删除了已在实例中修改的蓝图/);
  assert.throws(() => updateUiPrefabInstance(project, copy.id), /来源删除了已在实例中修改的蓝图/);
  assert.deepEqual(project, before);
});

test('parameter usages locate the prefab definition and concrete instance bindings independently', () => {
  const { project, prefab, other } = fixture();
  const definition = parameterUsages(project, 'score').find(use => use.key === 'prefab:' + prefab.id);
  assert.deepEqual(definition?.location, { kind: 'prefab', prefabId: prefab.id });
  const instance = parameterUsages(project, 'other_score').find(use => use.key === 'prefab-instance:' + other.id);
  assert.deepEqual(instance?.location, { kind: 'ui', target: { page: 'main', componentId: other.rootId } });
});

test('template updates preserve independent titles and explicit clears, then restore one field', () => {
  const { project, prefab, instance, other, titleTemplate } = fixture();
  const title = project.ui.components.find(component => component.id === instance.ids[titleTemplate.id])!;
  title.text = '本地标题'; delete title.style!.textColor;
  const otherTitle = project.ui.components.find(component => component.id === other.ids[titleTemplate.id])!; otherTitle.text = '另一个标题';
  titleTemplate.text = '新版标题'; titleTemplate.style!.textColor = '#00ff00'; titleTemplate.style!.fontSize = 36; prefab.revision++;
  updateUiPrefabInstance(project, instance.id);
  const updated = project.ui.components.find(component => component.id === title.id)!;
  assert.equal(updated.text, '本地标题'); assert.equal(updated.style?.textColor, undefined); assert.equal(updated.style?.fontSize, 36);
  assert.equal(project.ui.components.find(component => component.id === otherTitle.id)!.text, '另一个标题');
  assert.ok(uiPrefabOverrides(project, instance.id).some(item => item.path === 'style.textColor'));
  restoreUiPrefabField(project, instance.id, title.id, 'text'); assert.equal(project.ui.components.find(component => component.id === title.id)!.text, '新版标题');
});

test('writing back keeps identities, exposed fields and sibling overrides', () => {
  const { project, prefab, instance, other, titleTemplate } = fixture();
  setUiPrefabExposedField(project, prefab.id, titleTemplate.id, 'text', '卡片标题');
  updateUiPrefabInstance(project, instance.id); updateUiPrefabInstance(project, other.id);
  project.ui.components.find(component => component.id === instance.ids[titleTemplate.id])!.text = '新默认标题';
  project.ui.components.find(component => component.id === other.ids[titleTemplate.id])!.text = '另一实例标题';
  updateUiPrefabFromInstance(project, instance.id); updateUiPrefabInstance(project, other.id);
  assert.equal(project.ui.prefabs![0].components.find(component => component.id === titleTemplate.id)!.text, '新默认标题');
  assert.equal(project.ui.components.find(component => component.id === other.ids[titleTemplate.id])!.text, '另一实例标题');
});

test('legacy system-text prefab fields remain readable but cannot change a component binding', () => {
  const { project, prefab, instance, titleTemplate } = fixture();
  const oldField = { id: 'old_source', name: '旧标题来源', componentId: titleTemplate.id, path: 'binding' };
  setUiPrefabExposedField(project, prefab.id, titleTemplate.id, 'text', '卡片标题');
  const textField = prefab.exposed.find(field => field.path === 'text')!;
  prefab.exposed.push(oldField);
  prefab.components.find(component => component.id === titleTemplate.id)!.binding = 'title'; prefab.revision++;
  updateUiPrefabInstance(project, instance.id);

  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const title = () => reopened.ui.components.find(component => component.id === instance.ids[titleTemplate.id])!;
  const before = structuredClone(reopened);
  assert.equal(title().binding, 'title');
  assert.deepEqual(reopened.ui.prefabInstances!.find(item => item.id === instance.id)!.baseline.exposed.find(field => field.id === oldField.id), oldField);
  assert.throws(() => setUiPrefabInstanceField(reopened, instance.id, oldField.id, 'tooltip'), /旧系统文字绑定只读/);
  assert.throws(() => setUiPrefabExposedField(reopened, prefab.id, titleTemplate.id, 'binding', '新来源'), /页面控制器中接线/);
  assert.deepEqual(reopened, before);

  delete title().binding;
  setUiPrefabInstanceField(reopened, instance.id, textField.id, '本地标题');
  assert.equal(title().text, '本地标题');
  assert.equal(title().binding, undefined);
  assert.equal(reopened.ui.prefabs!.find(item => item.id === prefab.id)!.components.find(component => component.id === titleTemplate.id)!.binding, 'title');
  assert.equal(reopened.schemaVersion, before.schemaVersion);
});

test('copying a full instance remaps ownership and deletion requires detaching and releasing its references', () => {
  const { project, instance, first, prefab } = fixture();
  const original = structuredClone(project);
  const [copy] = pasteUiSelection(project, captureUiSelection(project, 'ui:main', [first]), 'ui:main');
  const copied = project.ui.prefabInstances!.find(item => item.rootId === copy)!;
  assert.ok(copied); assert.notEqual(copied.id, instance.id);
  assert.ok(Object.values(copied.ids).every(id => !Object.values(instance.ids).includes(id)));
  const rejectRemoval = (reason: RegExp) => {
    const before = structuredClone(project);
    assert.throws(() => removeUiObject(project, copy), reason);
    assert.deepEqual(project, before);
  };
  rejectRemoval(/属于关联的预制体实例.*先解除关联/);
  detachUiPrefabInstance(project, copied.id);
  assert.deepEqual(project.ui.prefabInstances, original.ui.prefabInstances);
  const graphId = copied.ids[prefab.graphs[0].id], clipId = copied.ids[prefab.animations[0].id];
  assert.ok(project.blueprints.some(graph => graph.id === graphId));
  assert.ok(project.ui.animations!.some(clip => clip.id === clipId));
  rejectRemoval(/蓝图.*仍引用/);
  project.blueprints = project.blueprints.filter(graph => graph.id !== graphId);
  rejectRemoval(/界面动画.*仍引用/);
  project.ui.animations = project.ui.animations!.filter(clip => clip.id !== clipId);
  removeUiObject(project, copy);
  assert.deepEqual(project.ui.components, original.ui.components);
  assert.deepEqual(project.ui.prefabInstances, original.ui.prefabInstances);
  assert.deepEqual(project.blueprints, original.blueprints);
  assert.deepEqual(project.ui.animations, original.ui.animations);
  assert.throws(() => removeUiPrefab(project, prefab.id), /实例/);
  for (const item of [...project.ui.prefabInstances!]) detachUiPrefabInstance(project, item.id);
  removeUiPrefab(project, prefab.id); assert.equal(project.ui.prefabs!.length, 0);
});

test('three way parent edits reject a cyclic hierarchy atomically', () => {
  const { project, prefab, instance, titleTemplate } = fixture();
  const buttonOwnerId = prefab.components.find(component => component.kind === 'button')!.objectId!;
  const headingId = titleTemplate.objectId!;
  project.ui.components.find(component => component.id === instance.ids[headingId])!.parentId = instance.ids[buttonOwnerId];
  prefab.components.find(component => component.id === buttonOwnerId)!.parentId = headingId;
  prefab.revision++;
  projectSchema.parse(project);
  const before = structuredClone(project), plan = planUiPrefabUpdate(project, instance.id);
  assert.match(plan.problems.join('\n'), /层级不能循环/);
  assert.equal(plan.candidate, undefined);
  assert.throws(() => updateUiPrefabInstance(project, instance.id), /层级不能循环/);
  assert.deepEqual(project, before);
});

test('prefab-only package closes dependencies and remaps template bindings', () => {
  const { project, prefab } = fixture(), selection = { pages: [], blueprints: [], prefabs: [prefab.id] };
  const metadata = { id: 'test.prefabs', name: '卡片包', version: '1.0.0', author: '作者', license: 'MIT' };
  const draft = draftExtension(project, selection, metadata); assert.deepEqual(draft.problems, []);
  assert.deepEqual(draft.manifest!.bindings.map(binding => binding.id), ['score']);
  const built = buildExtension(project, selection, metadata, {}); assert.deepEqual(built.problems, []);
  const source = { project: built.project!, manifest: { ...built.manifest!, project: '1'.repeat(64) } };
  const contents = packageContents(source); assert.deepEqual(contents.problems, []);
  const ids = new Map<string, string>(), idFor = (key: string) => { if (!ids.has(key)) ids.set(key, `imported_${ids.size}`); return ids.get(key)!; };
  const placed = placePackage(source, contents, { idFor, variables: new Map([['score', { id: 'target_score', persistent: false }]]) });
  const value = placed.find(resource => resource.kind === 'prefab'); assert.equal(value?.kind, 'prefab');
  if (value?.kind === 'prefab') { assert.equal(value.baseline.bindings[0].id, 'target_score'); assert.notEqual(value.baseline.rootId, prefab.rootId); }
});

test('invalid prefab mappings and unknown versions never select an older recovery copy', () => {
  const { project } = fixture();
  project.ui.prefabInstances![0].ids = {};
  const broken = projectSchema.safeParse(project); assert.equal(broken.success, false);
  if (!broken.success) assert.throws(() => checkProjectFormatError(broken.error), UnsupportedProjectFormatError);
  const unknown = fixture().project; (unknown.ui.prefabs![0] as unknown as { version: number }).version = 2;
  const unsupported = projectSchema.safeParse(unknown); assert.equal(unsupported.success, false);
  if (!unsupported.success) assert.throws(() => checkProjectFormatError(unsupported.error), UnsupportedProjectFormatError);
});

test('exposed fields validate edits atomically and keep the other instance unchanged', () => {
  const { project, prefab, instance, other, titleTemplate } = fixture();
  setUiPrefabExposedField(project, prefab.id, titleTemplate.id, 'style.fontSize', '标题字号');
  updateUiPrefabInstance(project, instance.id);
  const field = project.ui.prefabInstances!.find(item => item.id === instance.id)!.baseline.exposed[0];
  const before = structuredClone(project);
  assert.throws(() => setUiPrefabInstanceField(project, instance.id, field.id, -1), /值无效/);
  assert.deepEqual(project, before);
  setUiPrefabInstanceField(project, instance.id, field.id, 40);
  assert.equal(project.ui.components.find(component => component.id === instance.ids[titleTemplate.id])!.style!.fontSize, 40);
  assert.equal(project.ui.components.find(component => component.id === other.ids[titleTemplate.id])!.style!.fontSize, 24);
});

test('确认输入的下划线标识可逐项比较、合并和恢复，变换内的零值不丢失', () => {
  const { project, instance, prefab } = fixture(), pageId = 'ui:messageBox';
  const caption = createUiPageParameter(project, pageId, 'inputs', '提醒标题', 'string');
  const transform = createUiPageParameter(project, pageId, 'inputs', '窗口', 'uiTransform');
  assert.match(transform.id, /^pageparam_/);
  const template = prefab.components.find(item => item.kind === 'button')!, componentId = instance.ids[template.id];
  const button = () => project.ui.components.find(item => item.id === componentId)!;
  template.confirmBeforeClick = { pageId, inputs: { [caption.id]: '来源标题', [transform.id]: { x: .2, opacity: .6 } } }; prefab.revision++;
  updateUiPrefabInstance(project, instance.id);
  button().confirmBeforeClick!.inputs = { [caption.id]: '本地标题', [transform.id]: { x: 0, opacity: .6 } };
  const captionPath = `confirmBeforeClick.inputs.${caption.id}`, xPath = `confirmBeforeClick.inputs.${transform.id}.x`;
  const overrides = uiPrefabOverrides(project, instance.id).filter(item => item.componentId === componentId);
  assert.deepEqual(overrides.map(({ path, baseline, current }) => [path, baseline, current]).sort(), [[captionPath, '来源标题', '本地标题'], [xPath, .2, 0]].sort());
  const source = project.ui.prefabs!.find(item => item.id === prefab.id)!, incoming = source.components.find(item => item.id === template.id)!;
  incoming.confirmBeforeClick!.inputs = { [caption.id]: '新版标题', [transform.id]: { x: .5, opacity: 0 } }; source.revision++;
  const before = structuredClone(project);
  const plan = planUiPrefabUpdate(project, instance.id);
  assert.deepEqual(plan.problems, []); assert.ok(plan.candidate); assert.deepEqual(project, before);
  updateUiPrefabInstance(project, instance.id);
  assert.deepEqual(button().confirmBeforeClick?.inputs, { [caption.id]: '本地标题', [transform.id]: { x: 0, opacity: 0 } });
  restoreUiPrefabField(project, instance.id, componentId, xPath);
  assert.deepEqual(button().confirmBeforeClick?.inputs, { [caption.id]: '本地标题', [transform.id]: { x: .5, opacity: 0 } });
  restoreUiPrefabField(project, instance.id, componentId, captionPath);
  assert.equal(button().confirmBeforeClick?.inputs?.[caption.id], '新版标题');
  assert.ok(!uiPrefabOverrides(project, instance.id).some(item => item.componentId === componentId));
  setUiPrefabExposedField(project, prefab.id, template.id, captionPath, '公开提醒标题');
  updateUiPrefabInstance(project, instance.id);
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const published = reopened.ui.prefabInstances!.find(item => item.id === instance.id)!.baseline.exposed.find(field => field.path === captionPath)!;
  setUiPrefabInstanceField(reopened, instance.id, published.id, '重新打开后的标题');
  assert.equal(reopened.ui.components.find(item => item.id === componentId)!.confirmBeforeClick?.inputs?.[caption.id], '重新打开后的标题');
});

test('恢复实例最后一个自定义确认输入时移除原来不存在的父记录，不留下空确认框', () => {
  const { project, instance, prefab } = fixture(), parameter = createUiPageParameter(project, 'ui:messageBox', 'inputs', '标题', 'string');
  const buttonId = instance.ids[prefab.components.find(item => item.kind === 'button')!.id];
  const button = project.ui.components.find(item => item.id === buttonId)!;
  button.confirmBeforeClick = { inputs: { [parameter.id]: '临时' } };
  const [override] = uiPrefabOverrides(project, instance.id).filter(item => item.componentId === buttonId);
  assert.equal(override.path, `confirmBeforeClick.inputs.${parameter.id}`);
  restoreUiPrefabField(project, instance.id, buttonId, override.path);
  assert.equal(Object.hasOwn(button, 'confirmBeforeClick'), false);
  assert.ok(!uiPrefabOverrides(project, instance.id).some(item => item.componentId === buttonId));
});

test('预制体属性只读取自身字段，拒绝保留键及非法层级，失败时不改工程', () => {
  const { project, instance, first } = fixture(), before = structuredClone(project);
  for (const path of ['confirmBeforeClick.inputs.__proto__.x', 'confirmBeforeClick.inputs.prototype', 'layout.constructor', 'style.font_size', 'text.0']) {
    assert.throws(() => uiPrefabFieldValue({}, path), /属性路径无效/);
    assert.throws(() => restoreUiPrefabField(project, instance.id, first, path), /属性路径无效/);
  }
  assert.equal(uiPrefabFieldValue({}, 'toString'), undefined);
  assert.deepEqual(project, before);
});

test('根快捷字段与单项恢复检查目标、所属对象和继承方案祖先的锁，解锁后只改本实例', () => {
  const project = createProject('锁定真正接收端'), page = 'ui:main';
  const wrapper = insertUiObject(project, page, undefined, { name: '继承的外层' });
  const root = insertUiObject(project, page, undefined, { name: '模板根' });
  const child = insertUiObject(project, page, 'text', { parentId: root.id, name: '子对象' });
  const definition = createUiPrefab(project, page, [root.id], '字段锁');
  const originalMember = definition.components.find(item => item.kind === 'text')!;
  setUiPrefabExposedField(project, definition.id, originalMember.objectId!, 'width', '子对象宽度');
  setUiPrefabExposedField(project, definition.id, originalMember.id, 'text', '子对象标题');
  project.ui.instances = [{ id: 'test_scheme', name: '派生方案', components: [] }]; project.ui.activeInstanceId = 'test_scheme';
  const rootId = instantiateUiPrefab(project, definition.id, page, {}), placed = project.ui.prefabInstances![0];
  const peers = project.ui.instances[0].components, localChild = peers.find(item => item.id === placed.ids[originalMember.objectId!])!, member = peers.find(item => item.id === placed.ids[originalMember.id])!;
  peers.find(item => item.id === rootId)!.parentId = wrapper.id;
  const [width, text] = definition.exposed;
  delete project.ui.activeInstanceId;
  setUiPrefabInstanceField(project, placed.id, width.id, .42);
  setUiPrefabInstanceField(project, placed.id, text.id, '本地标题');
  for (const lock of [member, localChild, wrapper]) {
    lock.editor = { locked: true };
    if (lock === member) {
      setUiPrefabInstanceField(project, placed.id, width.id, .55);
      assert.equal(localChild.width, .55);
    }
    const before = structuredClone(project);
    if (lock !== member) assert.throws(() => setUiPrefabInstanceField(project, placed.id, width.id, .8), /先解锁/);
    assert.throws(() => setUiPrefabInstanceField(project, placed.id, text.id, '不应写入'), /先解锁/);
    assert.throws(() => restoreUiPrefabField(project, placed.id, member.id, 'text'), /先解锁/);
    assert.deepEqual(project, before);
    delete lock.editor;
  }
  setUiPrefabInstanceField(project, placed.id, width.id, .65);
  assert.equal(localChild.width, .65); assert.notEqual(child.width, .65);
  restoreUiPrefabField(project, placed.id, member.id, 'text');
  assert.equal(member.text, originalMember.text);
});

test('copying an outer container retains its nested prefab metadata', () => {
  const { project, first, instance } = fixture();
  const wrapper = insertUiObject(project, 'ui:main', undefined, { name: '外层容器', x: 0, y: 0, width: 1, height: 1 });
  project.ui.components.find(component => component.id === first)!.parentId = wrapper.id;
  const clipboard = captureUiSelection(project, 'ui:main', [wrapper.id]);
  assert.equal(clipboard.prefabInstances?.[0].id, instance.id);
  const [copy] = pasteUiSelection(project, clipboard, 'ui:main');
  const child = project.ui.components.find(component => component.parentId === copy)!;
  const copied = project.ui.prefabInstances!.find(item => item.rootId === child.id)!;
  assert.ok(copied); assert.notEqual(copied.id, instance.id); projectSchema.parse(project);
});

test('script behaviors inside prefabs keep independent identifiers and component targets', () => {
  const { project, root, button, title } = fixture();
  const graph = createBlueprintGraph('function', '文字函数');
  graph.nodes = []; graph.links = []; graph.script = { language: 'vns-ts', version: 2, source: defaultUiBehaviorScript };
  graph.componentDefinition = { version: 2, fields: { target: { type: 'component', targetKind: 'text' } }, capabilities: { objects: [{ fieldId: 'target', access: 'write' }] } };
  Object.assign(graph, behaviorScriptPins(compileBehaviorScript(defaultUiBehaviorScript, { version: 2 }))); project.blueprints.push(graph);
  button.scriptBehaviors = [{ id: 'card_behavior', graphId: graph.id, definition: true, version: 2, event: 'click', inputs: {
    value: { source: 'constant', value: .5 }, target: { source: 'component', componentId: title.id },
  } }];
  const prefab = createUiPrefab(project, 'ui:main', [root.id], '带文本行为卡片');
  const placed = instantiateUiPrefab(project, prefab.id, 'ui:main', { score: 'score' });
  const instance = project.ui.prefabInstances!.find(item => item.rootId === placed)!;
  const original = prefab.components.find(component => component.scriptBehaviors?.length)!;
  const behavior = project.ui.components.find(component => component.id === instance.ids[original.id])!.scriptBehaviors![0];
  assert.notEqual(behavior.id, original.scriptBehaviors![0].id);
  assert.equal(behavior.id, instance.ids[original.scriptBehaviors![0].id]);
  assert.equal(behavior.graphId, original.scriptBehaviors![0].graphId);
  assert.equal(project.blueprints.filter(item => item.id === behavior.graphId).length, 1);
  const target = original.scriptBehaviors![0].inputs.target;
  assert.ok(target.source === 'component');
  assert.deepEqual(behavior.inputs.target, { source: 'component', componentId: instance.ids[target.componentId] });
  projectSchema.parse(project);
});
