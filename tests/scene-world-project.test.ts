import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { storyResultParameters } from '../src/core/blueprint-results';
import { removeContentSelection } from '../src/core/content-browser';
import { createProject, makeId, projectSchema, type Project } from '../src/core/model';
import { addParameter, addParameterSet, addStoryParameter, gameParametersId } from '../src/core/parameter-sets';
import {
  pageAndBindingFormat, projectContentVersionProblem, projectFormatVersion, sceneWorldProjectFormat,
  UnsupportedProjectFormatError, withAuthorWorkflowFormat,
} from '../src/core/project-format';
import { projectIdentities, rewriteScopedProjectIdentity, scopedReferenceUses } from '../src/core/project-references';
import { joinResourceAssetDocuments, splitResourceAssetDocuments } from '../src/core/resource-asset-document';
import {
  addSceneObject, addScenePrefab, defaultSceneTraits, removeSceneObject, resetSceneObjectOverrides, resolveSceneObjects,
  sceneTriggerProtection, sceneTriggerVariables, sceneWorldLimits, updateSceneObject, updateScenePrefab,
  type SceneEntity, type ScenePrefab, type SceneTraits,
} from '../src/core/scene-world';
import { attachStoryObjectBlueprint, createStoryObjectBlueprint, removeStoryObjectComponent } from '../src/core/story-object-authoring';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { parseProject } from '../src/desktop/project-store';

function prefab(traits: Partial<SceneTraits> = {}): ScenePrefab {
  return { id: makeId('sceneprefab'), name: '庭院门', traits: { ...defaultSceneTraits(), ...traits } };
}

function fixture() {
  const source = createProject('场景对象引用');
  const passage = source.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines[0].text = '走进庭院。';
  const sceneId = source.scenes[0].id;
  const variableId = addStoryParameter(source, '进入庭院', 'boolean');
  const imageId = makeId('asset');
  source.assets.push({ id: imageId, kind: 'image', name: '庭院入口', path: 'assets/gate.png' });
  const definition = prefab({ assetId: imageId, collision: 'trigger', triggerVariableId: variableId });
  const library = addScenePrefab(source, definition);
  const parentId = makeId('sceneobject');
  const parent = addSceneObject(library, sceneId, { id: parentId, name: '围栏', overrides: { assetId: imageId } });
  const objectId = makeId('sceneobject');
  const project = addSceneObject(parent, sceneId, { id: objectId, parentId, prefabId: definition.id, x: -10, y: 5 });
  return { project, sceneId, imageId, variableId, prefabId: definition.id, parentId, objectId };
}

function resolve(project: Project) {
  return resolveSceneObjects(project, project.scenes[0]);
}

test('仅有实际场景内容时启用格式 57，单独新增预制体也能触发增量升版', () => {
  const project = createProject();
  const empty: Project = { ...project, scenePrefabs: [], scenes: [{ ...project.scenes[0], objects: [] }] };
  assert.equal(sceneWorldProjectFormat, 57);
  assert.equal(projectFormatVersion.safeParse(57).success, true);
  assert.equal(pageAndBindingFormat(empty), pageAndBindingFormat(project));
  assert.equal(withAuthorWorkflowFormat(empty, project).schemaVersion, project.schemaVersion);
  assert.equal(projectSchema.safeParse(empty).success, true);
  const library = { ...project, scenePrefabs: [prefab()] };
  const instance = addSceneObject(project, project.scenes[0].id, { id: makeId('sceneobject') });
  assert.equal(instance.schemaVersion, 57);
  for (const source of [library, instance]) {
    assert.equal(pageAndBindingFormat(source), 57);
    const legacy: Project = { ...source, schemaVersion: 56 };
    assert.match(projectContentVersionProblem(legacy)!, /工程格式 57/);
    assert.equal(withAuthorWorkflowFormat(legacy, project).schemaVersion, 57);
    assert.throws(() => parseProject(legacy), /工程格式 57/);
    assert.throws(() => parseProject(legacy, 'recovery'), UnsupportedProjectFormatError);
  }
  assert.equal(project.schemaVersion, 1);
});

test('单移动对象仍用格式 57，第二个移动实例及独立新属性按需升级到格式 58', () => {
  const source = createProject();
  const sceneId = source.scenes[0].id;
  const definition = prefab({ speed: 32 });
  const library = addScenePrefab(source, definition);
  const single = addSceneObject(library, sceneId, { id: makeId('sceneobject'), prefabId: definition.id });
  const secondId = makeId('sceneobject');
  const stopped = addSceneObject(single, sceneId, { id: secondId, prefabId: definition.id, overrides: { speed: 0 } });
  assert.equal(single.schemaVersion, 57);
  assert.equal(stopped.schemaVersion, 57);
  const pair = resetSceneObjectOverrides(stopped, sceneId, secondId, 'speed');
  assert.equal(pair.schemaVersion, 58);
  assert.equal(pageAndBindingFormat(pair), 58);
  assert.throws(() => parseProject({ ...pair, schemaVersion: 57 }), /工程格式 58/);
  assert.deepEqual(resolve(parseProject(pair).project), resolve(pair));
  const changes: Partial<SceneTraits>[] = [{ rotation: 0 }, { scale: 1 }, { shape: 'circle' }, { control: 'ijkl' }];
  for (const traits of changes) {
    const edited = updateSceneObject(stopped, sceneId, secondId, { overrides: traits });
    const template = addScenePrefab(source, prefab(traits));
    for (const candidate of [edited, template]) {
      assert.equal(candidate.schemaVersion, 58);
      assert.equal(projectSchema.safeParse(candidate).success, true);
      const legacy: Project = { ...candidate, schemaVersion: 57 };
      assert.equal(withAuthorWorkflowFormat(legacy, source).schemaVersion, 58);
    }
  }
});

test('分文件工程、恢复稿和剧本重新应用均保留场景身份、预制体与覆盖', () => {
  const { project } = fixture();
  const before = structuredClone(project);
  const split = splitResourceAssetDocuments(project);
  const documents = [...split.entries.values()].map(entry => entry.document);
  const restored = joinResourceAssetDocuments({ ...split, documents });
  const stored = parseProject(JSON.parse(JSON.stringify(restored))).project;
  const recovery = parseProject(stored, 'recovery').project;
  const text = applyTextScript(stored, projectToText(stored));
  assert.deepEqual(text.issues, []);
  for (const candidate of [stored, recovery, text.project]) {
    assert.deepEqual(candidate.scenePrefabs, project.scenePrefabs);
    assert.deepEqual(candidate.scenes[0].objects, project.scenes[0].objects);
    assert.deepEqual(resolve(candidate), resolve(project));
    assert.deepEqual(validateProject(candidate).filter(issue => issue.severity === 'error'), []);
  }
  assert.deepEqual(project, before);
});

test('场景对象、预制体、图片及写入型触发参数全部登记引用，按身份重写并阻止误删', () => {
  const { project, sceneId, imageId, variableId, prefabId, parentId, objectId } = fixture();
  const identities = projectIdentities(project);
  assert.deepEqual(identities.get('sceneObject'), new Set([parentId, objectId]));
  assert.deepEqual(identities.get('scenePrefab'), new Set([prefabId]));
  assert.equal(scopedReferenceUses(project, { kind: 'asset', id: imageId }).length, 2);
  const writes = scopedReferenceUses(project, { kind: 'variable', id: variableId });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].writes, true);
  assert.match(sceneTriggerProtection(project, variableId)!, /预制体.*庭院门/);
  const copy = structuredClone(project);
  assert.throws(() => removeContentSelection(project, ['asset:' + imageId]), /引用/);
  assert.throws(() => rewriteScopedProjectIdentity(project, { kind: 'sceneObject', id: parentId }, prefabId), /独立的作品标识/);
  assert.throws(() => rewriteScopedProjectIdentity(project, { kind: 'asset', id: imageId }, objectId), /独立的作品标识/);
  const newPrefab = makeId('sceneprefab');
  const newParent = makeId('sceneobject');
  const newImage = makeId('asset');
  const newVariable = makeId('var');
  const linked = updateSceneObject(project, sceneId, objectId, { overrides: { triggerVariableId: variableId } });
  const renamed = rewriteScopedProjectIdentity(linked, { kind: 'scenePrefab', id: prefabId }, newPrefab);
  const reparented = rewriteScopedProjectIdentity(renamed, { kind: 'sceneObject', id: parentId }, newParent);
  const illustrated = rewriteScopedProjectIdentity(reparented, { kind: 'asset', id: imageId }, newImage);
  const rewritten = rewriteScopedProjectIdentity(illustrated, { kind: 'variable', id: variableId }, newVariable);
  const [parent, child] = resolve(rewritten);
  assert.deepEqual([parent.id, child.parentId, child.prefabId], [newParent, newParent, newPrefab]);
  assert.deepEqual([parent.assetId, child.assetId, child.triggerVariableId], [newImage, newImage, newVariable]);
  assert.equal(rewritten.scenePrefabs?.[0].traits.triggerVariableId, newVariable);
  assert.equal(rewritten.scenes[0].objects?.[1].overrides.triggerVariableId, newVariable);
  assert.equal(sceneTriggerProtection(rewritten, variableId), undefined);
  assert.equal(projectSchema.safeParse(rewritten).success, true);
  assert.deepEqual(project, copy);
});

test('在场组件按场景和对象身份拦截删除，场景级挂载与子级挂载互相独立', () => {
  const { project, sceneId, parentId, objectId } = fixture();
  const sceneMount = createStoryObjectBlueprint(project, { kind: 'scene', sceneId }, 'blueprint');
  const childMount = attachStoryObjectBlueprint(project, { kind: 'scene', sceneId, entityId: objectId }, sceneMount.graph.id);
  const original = structuredClone(project);
  assert.equal(projectSchema.safeParse(project).success, true);
  const invalid = structuredClone(project);
  const otherScene = { ...invalid.scenes[0], id: makeId('scene'), objects: [] };
  invalid.scenes.push(otherScene);
  invalid.storyObjects![1].target = { kind: 'scene', sceneId: otherScene.id, entityId: objectId };
  assert.equal(projectSchema.safeParse(invalid).success, false);
  assert.throws(() => parseProject(invalid, 'recovery'), UnsupportedProjectFormatError);
  assert.throws(() => removeSceneObject(project, sceneId, objectId), /庭院门.*在场组件/);
  assert.deepEqual(project, original);
  const lifted = removeSceneObject(project, sceneId, parentId);
  assert.equal(resolve(lifted)[0].id, objectId);
  assert.equal(resolve(lifted)[0].parentId, undefined);
  assert.throws(() => removeSceneObject(lifted, sceneId, objectId), /在场组件/);
  const nextId = makeId('sceneobject');
  const renamed = rewriteScopedProjectIdentity(lifted, { kind: 'sceneObject', id: objectId }, nextId);
  assert.equal(scopedReferenceUses(renamed, { kind: 'sceneObject', id: nextId }).length, 1);
  assert.throws(() => removeSceneObject(renamed, sceneId, nextId), /在场组件/);
  removeStoryObjectComponent(renamed, childMount.object.id, childMount.behavior.id);
  const cleared = removeSceneObject(renamed, sceneId, nextId);
  assert.deepEqual(resolve(cleared), []);
  assert.deepEqual(cleared.storyObjects?.map(item => item.target), [{ kind: 'scene', sceneId }]);
});

test('可写开关过滤与蓝图结果一致，失效引用在预制体和实例上都被拒绝', () => {
  const { project, sceneId, imageId, variableId, objectId, prefabId } = fixture();
  const custom = addParameterSet(project, '关卡状态');
  const writable = addParameter(project, custom, 'boolean');
  const settings = addParameter(project, gameParametersId, 'boolean');
  const number = addStoryParameter(project, '计分', 'number');
  const source = makeId('var');
  project.variables.push({ id: source, name: '存在说话人', type: 'boolean', initial: false, source: 'hasSpeaker', persistent: false });
  const missingGroup = makeId('var');
  project.variables.push({ id: missingGroup, name: '已失去分组', type: 'boolean', initial: false, parameterSetId: makeId('parameters'), persistent: false });
  assert.deepEqual(sceneTriggerVariables(project), storyResultParameters(project).filter(variable => variable.type === 'boolean'));
  assert.deepEqual(sceneTriggerVariables(project).map(item => item.id), [variableId, writable]);
  const alternate = updateSceneObject(project, sceneId, objectId, { overrides: { triggerVariableId: writable } });
  assert.match(sceneTriggerProtection(alternate, writable)!, /对象.*庭院门/);
  assert.equal(resolve(alternate)[1].triggerVariableId, writable);
  for (const triggerVariableId of [settings, number, source, missingGroup, makeId('var')]) {
    assert.throws(() => updateScenePrefab(project, prefabId, { traits: { triggerVariableId } }), /可写.*故事参数/);
    assert.throws(() => updateSceneObject(project, sceneId, objectId, { overrides: { triggerVariableId } }), /可写.*故事参数/);
  }
  const audioId = makeId('asset');
  project.assets.push({ id: audioId, name: '脚步', kind: 'audio', path: 'assets/steps.wav' });
  for (const assetId of [audioId, makeId('asset')]) {
    assert.throws(() => updateScenePrefab(project, prefabId, { traits: { assetId } }), /图片素材/);
    assert.throws(() => updateSceneObject(project, sceneId, objectId, { overrides: { assetId } }), /图片素材/);
  }
  assert.throws(() => addSceneObject(project, sceneId, { id: imageId }), /标识.*重复/);
  assert.throws(() => addScenePrefab(project, prefab({ assetId: audioId })), /图片素材/);
});

test('删除、改型、变更分组或来源后拒绝失效引用，未放置的预制体也受保护', () => {
  const { project, variableId } = fixture();
  const variable = project.variables[0];
  const standalone = { ...project, scenes: [{ ...project.scenes[0], objects: [] }] };
  const invalid: Project[] = [
    { ...standalone, assets: [] },
    { ...standalone, variables: [] },
    { ...project, scenePrefabs: [] },
    { ...project, variables: [{ ...variable, type: 'number', initial: 0 }] },
    { ...project, variables: [{ ...variable, source: 'hasSpeaker' }] },
    { ...project, variables: [{ ...variable, parameterSetId: gameParametersId }] },
    { ...project, variables: [{ ...variable, initial: 'false' }] },
    { ...project, variables: [variable, { ...variable, id: variableId }] },
    { ...project, assets: [{ ...project.assets[0], kind: 'audio' }] },
  ];
  for (const broken of invalid) {
    assert.equal(projectSchema.safeParse(broken).success, false);
    assert.throws(() => parseProject(broken, 'recovery'), UnsupportedProjectFormatError);
    assert.ok(validateProject(broken).some(issue => issue.code === 'sceneWorld' && issue.severity === 'error'));
  }
});

test('同场景禁止触发器共用参数，跨场景允许，关闭碰撞会清除本地绑定并可恢复继承', () => {
  const { project, sceneId, objectId, prefabId, variableId } = fixture();
  const otherId = makeId('scene');
  project.scenes.push({ id: otherId, chapterId: project.chapters[0].id, name: '第二道门' });
  const other = addSceneObject(project, otherId, { id: makeId('sceneobject'), prefabId });
  assert.equal(resolveSceneObjects(other, other.scenes[1])[0].triggerVariableId, variableId);
  assert.throws(() => addSceneObject(other, sceneId, { id: makeId('sceneobject'), prefabId }), /重复绑定/);
  const local = updateSceneObject(other, sceneId, objectId, { overrides: { triggerVariableId: variableId } });
  const disabled = updateSceneObject(local, sceneId, objectId, { overrides: { collision: 'none' } });
  assert.equal(resolve(disabled)[1].triggerVariableId, undefined);
  assert.deepEqual(disabled.scenes[0].objects?.[1].overrides, { collision: 'none' });
  const restored = resetSceneObjectOverrides(disabled, sceneId, objectId, 'collision');
  assert.equal(resolve(restored)[1].triggerVariableId, variableId);
  const updated = updateScenePrefab(restored, prefabId, { traits: { collision: 'solid' } });
  assert.equal(sceneTriggerProtection(updated, variableId), undefined);
  assert.equal(resolve(updated)[1].collision, 'solid');
  assert.equal(resolve(updated)[1].triggerVariableId, undefined);
});

test('触发蓝图的空串单独停用继承，删除覆盖恢复继承，切换碰撞同步清理触发绑定', () => {
  const { project, sceneId, objectId, prefabId, variableId } = fixture();
  const enter = createBlueprintGraph('function', '进入庭院');
  const leave = createBlueprintGraph('function', '离开庭院');
  project.blueprints.push(enter, leave);
  const bindings = { enterBlueprintId: enter.id, leaveBlueprintId: leave.id };
  const linked = updateScenePrefab(project, prefabId, { traits: bindings });
  const events = (candidate: Project) => {
    const trigger = resolve(candidate)[1];
    return [trigger.enterBlueprintId, trigger.leaveBlueprintId, trigger.triggerVariableId];
  };
  assert.equal(linked.schemaVersion, 58);
  assert.deepEqual(events(linked), [enter.id, leave.id, variableId]);
  const muted = updateSceneObject(linked, sceneId, objectId, { overrides: { enterBlueprintId: '' } });
  const restored = parseProject(JSON.parse(JSON.stringify(muted))).project;
  assert.deepEqual(events(restored), ['', leave.id, variableId]);
  const both = updateSceneObject(restored, sceneId, objectId, { overrides: { leaveBlueprintId: '', triggerVariableId: variableId } });
  assert.deepEqual(events(both), ['', '', variableId]);
  const first = resetSceneObjectOverrides(both, sceneId, objectId, 'enterBlueprintId');
  assert.deepEqual(events(first), [enter.id, '', variableId]);
  const second = updateSceneObject(first, sceneId, objectId, { overrides: { leaveBlueprintId: undefined } });
  assert.deepEqual(events(second), [enter.id, leave.id, variableId]);
  const local = updateSceneObject(both, sceneId, objectId, { overrides: { collision: 'none' } });
  assert.deepEqual(local.scenes[0].objects![1].overrides, { collision: 'none' });
  assert.deepEqual(events(local), [undefined, undefined, undefined]);
  assert.deepEqual(events(resetSceneObjectOverrides(local, sceneId, objectId, 'collision')), [enter.id, leave.id, variableId]);
  const disabled = updateScenePrefab(both, prefabId, { traits: { collision: 'solid' } });
  assert.deepEqual(events(disabled), [undefined, undefined, undefined]);
  assert.deepEqual(disabled.scenes[0].objects![1].overrides, {});
  assert.equal(disabled.scenePrefabs![0].traits.enterBlueprintId, undefined);
  assert.equal(disabled.scenePrefabs![0].traits.leaveBlueprintId, undefined);
  const independent = updateSceneObject(disabled, sceneId, objectId, {
    overrides: { collision: 'trigger', triggerVariableId: variableId, ...bindings },
  });
  assert.deepEqual(resetSceneObjectOverrides(independent, sceneId, objectId, 'collision').scenes[0].objects![1].overrides, {});
  assert.deepEqual(events(both), ['', '', variableId]);
});

test('持久数据只接受受支持的字段、有限坐标、合法尺寸、图层、速度、颜色及引用', () => {
  const { project } = fixture();
  project.schemaVersion = 58;
  const object = project.scenes[0].objects![0];
  const invalid = [
    { id: 'constructor' }, { name: '   ' }, { name: '门\n口' }, { name: '长'.repeat(sceneWorldLimits.name + 1) },
    { worldX: 1 }, { worldRotation: 0 }, { worldScale: 1 }, { scale: 2 },
    { parentId: makeId('sceneobject') }, { parentId: object.id }, { prefabId: makeId('sceneprefab') },
    { x: Number.NaN }, { y: Infinity }, { x: -sceneWorldLimits.coordinate - 1 }, { y: sceneWorldLimits.coordinate + 1 },
    { overrides: null }, { overrides: { color: '#fff' } }, { overrides: { color: '#FFFFFF80' } },
    { overrides: { rotation: -360.01 } }, { overrides: { rotation: 360.01 } }, { overrides: { rotation: Infinity } },
    { overrides: { scale: 0.0099 } }, { overrides: { scale: 100.01 } }, { overrides: { scale: Number.NaN } },
    { overrides: { shape: 'oval' } }, { overrides: { control: 'keys' } }, { overrides: { enterBlueprintId: 'constructor' } },
    { overrides: { leaveBlueprintId: 'bad id' } }, { overrides: { enterBlueprintId: makeId('blueprint') } },
    { overrides: { collision: 'trigger', enterBlueprintId: makeId('blueprint') } },
    { overrides: { width: 0 } }, { overrides: { height: sceneWorldLimits.size + 1 } }, { overrides: { speed: -1 } },
    { overrides: { speed: sceneWorldLimits.speed + 1 } }, { overrides: { layer: 0.5 } }, { overrides: { layer: -sceneWorldLimits.layer - 1 } },
    { overrides: { collision: 'unknown' } }, { overrides: { collision: 'trigger' } }, { overrides: { assetId: '' } },
    { overrides: { collision: 'solid', triggerVariableId: project.variables[0].id } },
  ];
  for (const patch of invalid) {
    const bad = { ...object, ...patch } as SceneEntity;
    const broken = { ...project, scenes: [{ ...project.scenes[0], objects: [bad] }] };
    assert.throws(() => resolve(broken), /场景/);
    assert.equal(projectSchema.safeParse(broken).success, false);
    assert.throws(() => parseProject(broken), UnsupportedProjectFormatError);
  }
  const original = project.scenePrefabs![0];
  for (const bad of [{ ...original, scale: 1 }, { ...original, traits: { width: 30 } }, { ...original, traits: { ...original.traits, rotation: 361 } }]) {
    assert.equal(projectSchema.safeParse({ ...project, scenePrefabs: [bad] }).success, false);
  }
});
