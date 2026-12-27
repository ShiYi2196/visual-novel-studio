import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintPin, createBlueprintGraph } from '../src/core/blueprint';
import { createProject, makeId, projectSchema, type Project } from '../src/core/model';
import {
  addParameter, addParameterSet, addStoryParameter, copyParameter, gameParametersId, moveParameter,
  pasteParameter, removeParameterSet, storyParametersId,
} from '../src/core/parameter-sets';
import {
  changeParameterKind, changeParameterStorage, parameterReplacements, parameterUsages, removeParameter, renameParameter,
} from '../src/core/parameter-usages';
import { mutateProject } from '../src/core/project-mutation';
import { scopedReferenceUses } from '../src/core/project-references';
import { addProjectGraphs } from '../src/core/project-resources';
import {
  addSceneObject, addScenePrefab, defaultSceneTraits, resolveSceneObjects, sceneTriggerProtection, updateSceneObject,
  updateScenePrefab, type SceneTraits,
} from '../src/core/scene-world';
import { currentScriptText } from '../src/core/script-text';
import { validateProject } from '../src/core/validate';

function trigger(triggerVariableId: string): Partial<SceneTraits> {
  return { collision: 'trigger', triggerVariableId };
}

function fixture() {
  const source = createProject('调查机关');
  const sourceId = addStoryParameter(source, '入口开关', 'boolean');
  const occupiedId = addStoryParameter(source, '院内开关', 'boolean');
  const freeId = addStoryParameter(source, '楼上开关', 'boolean');
  const settingsId = addParameter(source, gameParametersId, 'boolean');
  const readOnlyId = makeId('var');
  source.variables.push({ id: readOnlyId, name: '快进中', source: 'skipping', type: 'boolean', initial: false, persistent: false });
  const first = source.scenes[0].id;
  const second = makeId('scene');
  const third = makeId('scene');
  const fourth = makeId('scene');
  const chapterId = source.chapters[0].id;
  source.scenes.push({ id: second, name: '庭院', chapterId }, { id: third, name: '楼梯', chapterId }, { id: fourth, name: '阁楼', chapterId });
  const prefabId = makeId('sceneprefab');
  const inheritedId = makeId('sceneobject');
  const overrideId = makeId('sceneobject');
  const directId = makeId('sceneobject');
  const disabledId = makeId('sceneobject');
  let project = addScenePrefab(source, {
    id: prefabId, name: '入口区域', traits: { ...defaultSceneTraits(), collision: 'trigger', triggerVariableId: sourceId },
  });
  project = addSceneObject(project, first, { id: inheritedId, name: '正门', prefabId });
  project = addSceneObject(project, second, { id: overrideId, name: '侧门', prefabId, overrides: { triggerVariableId: sourceId, width: 44 } });
  project = addSceneObject(project, second, { id: makeId('sceneobject'), name: '水井', overrides: trigger(occupiedId) });
  project = addSceneObject(project, third, { id: directId, name: '台阶', overrides: trigger(sourceId) });
  project = addSceneObject(project, fourth, { id: disabledId, name: '关闭的门', prefabId, overrides: { collision: 'none' } });
  project = addSceneObject(project, fourth, { id: makeId('sceneobject'), name: '窗户', overrides: trigger(freeId) });
  return { project, sourceId, occupiedId, freeId, settingsId, readOnlyId, first, second, third, fourth, prefabId, inheritedId, overrideId, directId, disabledId };
}

function candidates(project: Project, id: string) {
  return parameterReplacements(project, project.variables.find(variable => variable.id === id)!).map(variable => variable.id);
}

test('参数使用位置包含预制体源、生效的继承实例、同值覆盖及独立对象，跳转只按稳定身份', () => {
  const { project, sourceId, first, second, third, prefabId, inheritedId, overrideId, directId } = fixture();
  const uses = parameterUsages(project, sourceId);
  assert.deepEqual(uses.map(use => use.location), [
    { kind: 'scenePrefab', prefabId },
    { kind: 'sceneObject', sceneId: first, objectId: inheritedId },
    { kind: 'sceneObject', sceneId: second, objectId: overrideId },
    { kind: 'sceneObject', sceneId: third, objectId: directId },
  ]);
  assert.equal(new Set(uses.map(use => use.key)).size, 4);
  assert.match(uses[0].label, /场景预制体.*入口区域/);
  assert.match(uses[1].label, /第一章.*开场.*正门.*继承/);
  assert.match(uses[2].label, /庭院.*侧门.*覆盖/);
  assert.match(uses[3].label, /楼梯.*台阶/);
  renameParameter(project, sourceId, '改名后的入口');
  assert.deepEqual(parameterUsages(project, sourceId), uses);
  const renamed = updateSceneObject(project, second, overrideId, { name: '西门' });
  const updated = parameterUsages(renamed, sourceId)[2];
  assert.deepEqual(updated.location, uses[2].location);
  assert.match(updated.label, /庭院.*西门/);
});

test('触发绑定保护改型、移组、剪切粘贴与直接删除，移动至其他故事组和更改保存方式仍可用', () => {
  const { project, sourceId, occupiedId } = fixture();
  const custom = addParameterSet(project, '机关');
  const settings = addParameterSet(project, '玩家偏好', 'settings');
  const original = structuredClone(project);
  for (const id of [sourceId, occupiedId]) {
    const clipboard = copyParameter(project, id, true);
    assert.throws(() => changeParameterKind(project, id, 'number'), /触发.*更改类型/);
    assert.throws(() => moveParameter(project, id, gameParametersId), /触发.*移出故事/);
    assert.throws(() => pasteParameter(project, clipboard, settings), /触发.*移出故事/);
    assert.throws(() => removeParameter(project, id), /触发.*替换/);
    assert.deepEqual(project, original);
  }
  const moved = mutateProject(project, draft => {
    moveParameter(draft, sourceId, custom);
    changeParameterStorage(draft, sourceId, true);
  });
  const variable = moved.variables.find(item => item.id === sourceId)!;
  assert.equal(variable.parameterSetId, custom);
  assert.equal(variable.persistent, true);
  assert.equal(projectSchema.safeParse(moved).success, true);
  removeParameterSet(moved, custom);
  assert.equal(variable.parameterSetId, storyParametersId);
  assert.equal(parameterUsages(moved, sourceId).length, 4);
  assert.deepEqual(project, original);
});

test('替换检查所有生效场景，排除同场景冲突、只读和设置开关，忽略关闭碰撞的实例', () => {
  const { project, sourceId, freeId, occupiedId, readOnlyId, settingsId, fourth, disabledId } = fixture();
  project.scriptText = currentScriptText(`@设置：入口开关【${sourceId}】=true`);
  const original = structuredClone(project);
  assert.deepEqual(candidates(project, sourceId), [freeId]);
  assert.deepEqual(candidates(project, occupiedId), [freeId]);
  for (const replacement of [occupiedId, readOnlyId, settingsId]) {
    assert.throws(() => removeParameter(project, sourceId, replacement), /可写的故事开关/);
    assert.deepEqual(project, original);
  }
  const enabled = updateSceneObject(project, fourth, disabledId, { overrides: { collision: 'trigger' } });
  assert.deepEqual(candidates(enabled, sourceId), []);
  assert.throws(() => removeParameter(enabled, sourceId, freeId), /同一场景/);
  assert.deepEqual(project, original);
});

test('替换同步预制体和已保存的覆盖，保留继承、局部字段、目标配置与原始快照', () => {
  const { project, sourceId, freeId, prefabId, occupiedId } = fixture();
  const receiver = project.variables.find(variable => variable.id === freeId)!;
  receiver.initial = true;
  receiver.persistent = true;
  project.scriptText = currentScriptText(`@设置：入口开关【${sourceId}】=true\n旁白：入口开关`);
  const original = structuredClone(project);
  const next = mutateProject(project, draft => removeParameter(draft, sourceId, freeId));
  assert.deepEqual(project, original);
  assert.equal(next.variables.some(item => item.id === sourceId), false);
  assert.deepEqual(next.variables.find(item => item.id === freeId), receiver);
  assert.equal(next.scenePrefabs![0].traits.triggerVariableId, freeId);
  assert.equal(next.scenes[0], project.scenes[0]);
  assert.deepEqual(next.scenes[0].objects![0].overrides, {});
  assert.deepEqual(next.scenes[1].objects![0].overrides, { triggerVariableId: freeId, width: 44 });
  assert.equal(next.scenes[1].objects![1].overrides.triggerVariableId, occupiedId);
  assert.deepEqual(next.scenes[2].objects![0].overrides, trigger(freeId));
  assert.equal(next.scenes[3], project.scenes[3]);
  assert.equal(next.scriptText!.content, `@设置：楼上开关【${freeId}】=true\n旁白：入口开关`);
  assert.equal(sceneTriggerProtection(next, sourceId), undefined);
  assert.deepEqual(scopedReferenceUses(next, { kind: 'variable', id: sourceId }), []);
  assert.deepEqual(parameterUsages(next, sourceId), []);
  const stored = projectSchema.parse(JSON.parse(JSON.stringify(next)));
  assert.deepEqual(validateProject(stored).filter(issue => issue.severity === 'error'), []);
  const changed = updateScenePrefab(stored, prefabId, { traits: { triggerVariableId: occupiedId } });
  assert.equal(resolveSceneObjects(changed, changed.scenes[0])[0].triggerVariableId, occupiedId);
  assert.equal(resolveSceneObjects(changed, changed.scenes[1])[0].triggerVariableId, freeId);
});

test('实例另绑开关后，预制体改绑不会占用该实例的场景，未放置的定义也保护参数', () => {
  const { project, sourceId, freeId, occupiedId, first, inheritedId, second, overrideId } = fixture();
  const alternate = updateSceneObject(project, second, overrideId, { overrides: { triggerVariableId: freeId } });
  assert.ok(candidates(alternate, sourceId).includes(occupiedId));
  const replaced = mutateProject(alternate, draft => removeParameter(draft, sourceId, occupiedId));
  assert.equal(replaced.scenes[1].objects![0].overrides.triggerVariableId, freeId);
  assert.equal(replaced.scenePrefabs![0].traits.triggerVariableId, occupiedId);
  assert.equal(projectSchema.safeParse(replaced).success, true);
  const unused = updateSceneObject(alternate, first, inheritedId, { overrides: { collision: 'none' } });
  const detached = mutateProject(unused, draft => { for (const scene of draft.scenes) scene.objects = []; });
  assert.equal(parameterUsages(detached, sourceId).length, 1);
  assert.throws(() => removeParameter(detached, sourceId), /预制体/);
  removeParameter(detached, sourceId, freeId);
  assert.equal(detached.scenePrefabs![0].traits.triggerVariableId, freeId);
});

test('场景触发与蓝图接收同时存在时，候选排除两处冲突，执行替换前重新计算', () => {
  const { project, sourceId, freeId, occupiedId, first } = fixture();
  const otherId = addStoryParameter(project, '备用开关', 'boolean');
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  const graph = createBlueprintGraph('function', '检查通行条件');
  const enterPin = makeId('output');
  const exitPin = makeId('output');
  graph.exposedOutputs = [blueprintPin(enterPin, '允许进入', 'output', 'boolean', false), blueprintPin(exitPin, '允许离开', 'output', 'boolean', false)];
  addProjectGraphs(project, graph);
  passage.lines[0].actions = [{ kind: 'blueprint', blueprintId: graph.id, outputs: { [enterPin]: sourceId, [exitPin]: freeId } }];
  assert.deepEqual(candidates(project, sourceId), [otherId]);
  assert.throws(() => removeParameter(project, sourceId, freeId), /蓝图/);
  assert.throws(() => removeParameter(project, sourceId, occupiedId), /触发器/);
  const stale = addSceneObject(project, first, { id: makeId('sceneobject'), overrides: trigger(otherId) });
  const original = structuredClone(stale);
  assert.throws(() => removeParameter(stale, sourceId, otherId), /同一场景/);
  assert.deepEqual(stale, original);
  const valid = mutateProject(project, draft => removeParameter(draft, sourceId, otherId));
  assert.equal(valid.scenePrefabs![0].traits.triggerVariableId, otherId);
  const node = valid.nodes.find(item => item.kind === 'passage');
  assert.ok(node?.kind === 'passage');
  assert.deepEqual(node.lines[0].actions, [{ kind: 'blueprint', blueprintId: graph.id, outputs: { [enterPin]: otherId, [exitPin]: freeId } }]);
});
