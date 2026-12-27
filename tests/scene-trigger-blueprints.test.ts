import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { blueprintUsages } from '../src/core/blueprint-usages';
import { linePreviewSnapshot } from '../src/core/line-preview';
import { createAuthoringProject, projectSchema } from '../src/core/model';
import { addStoryParameter } from '../src/core/parameter-sets';
import { pageAndBindingFormat } from '../src/core/project-format';
import { rewriteScopedProjectIdentity, scopedReferenceUses } from '../src/core/project-references';
import { bindSceneTrigger, sceneEventChecker, sceneEventProblems } from '../src/core/scene-trigger-blueprints';
import { addSceneObject, createScenePrefabFromObject, resolveSceneObjects, updateSceneObject } from '../src/core/scene-world';
import { previewSceneTriggerSteps } from '../src/core/scene-world-preview';
import { compileGodotStory } from '../src/runtime/godot-story';

function fixture() {
  const original = createAuthoringProject('灯塔附近');
  const passage = original.nodes.find(node => node.kind === 'passage')!;
  const sceneId = passage.sceneId;
  const variable = addStoryParameter(original, '靠岸中', 'boolean');
  const boat = addSceneObject(original, sceneId, { id: 'boat', name: '渡船', x: 200, y: 200, overrides: { speed: 100 } });
  const project = addSceneObject(boat, sceneId, { id: 'pier', name: '码头', x: 240, y: 200,
    overrides: { collision: 'trigger', triggerVariableId: variable } });
  return { project, variable, sceneId, passage, target: { sceneId, objectId: 'pier' } };
}

test('计数示例同时生成普通蓝图和参数，预演只在初次进入时执行，调用可定位和重映射', () => {
  const { project, passage, target, sceneId } = fixture();
  const original = JSON.stringify(project);
  const compiled = compileGodotStory(project, {}, 'previous');
  assert.equal(Object.hasOwn(compiled.book.sceneObjects![sceneId][0], 'worldScale'), false);
  assert.equal(Object.hasOwn(compiled.book.sceneObjects![sceneId][0], 'worldRotation'), false);
  const updated = bindSceneTrigger(project, target, 'enterBlueprintId', undefined, { counter: true });
  assert.equal(JSON.stringify(project), original);
  assert.equal(pageAndBindingFormat(project), 57);
  assert.equal(updated.schemaVersion, 58);
  const graph = updated.blueprints.at(-1)!;
  const counter = updated.variables.at(-1)!;
  assert.equal(counter.name, '进入次数');
  assert.equal(updated.scenes[0].objects![1].overrides.enterBlueprintId, graph.id);
  assert.throws(() => bindSceneTrigger(updated, target, 'enterBlueprintId', undefined, { counter: true }), /已改变/);
  const loaded = projectSchema.parse(JSON.parse(JSON.stringify(updated)));
  const snapshot = linePreviewSnapshot(loaded, { nodeId: passage.id, lineId: passage.lines[0].id });
  assert.equal(snapshot.context.variables[counter.id], 1);
  const result = compileGodotStory(loaded, {}, 'updated');
  assert.deepEqual(result.diagnostics, []);
  assert.ok(Object.hasOwn(result.book.programs, graph.id));
  assert.equal(result.book.sceneObjects![sceneId][1].enterBlueprintId, graph.id);
  assert.deepEqual(blueprintUsages(loaded, graph.id).map(usage => usage.location), [{ kind: 'sceneTrigger', ...target }]);
  const renamed = rewriteScopedProjectIdentity(loaded, { kind: 'graph', id: graph.id }, 'new_counter');
  assert.equal(renamed.scenes[0].objects![1].overrides.enterBlueprintId, 'new_counter');
  assert.equal(scopedReferenceUses(renamed, { kind: 'graph', id: 'new_counter' }).length, 1);
});

test('实例可分别关闭预制体进出事件，恢复继承后按最新源执行，非触发器无残留', () => {
  const { project, sceneId, target } = fixture();
  const first = bindSceneTrigger(project, target, 'enterBlueprintId', undefined, { counter: true });
  const both = bindSceneTrigger(first, target, 'leaveBlueprintId', undefined, { counter: true });
  const prefab = createScenePrefabFromObject(both, sceneId, target.objectId, 'harbor');
  const { enterBlueprintId, leaveBlueprintId } = prefab.scenePrefabs![0].traits;
  assert.ok(enterBlueprintId && leaveBlueprintId && enterBlueprintId !== leaveBlueprintId);
  assert.deepEqual(blueprintUsages(prefab, enterBlueprintId)[0].location, { kind: 'sceneTrigger', prefabId: 'harbor' });
  const disabled = bindSceneTrigger(prefab, target, 'enterBlueprintId', enterBlueprintId, { graphId: '' });
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(disabled)));
  const instance = resolveSceneObjects(saved, saved.scenes[0])[1];
  assert.equal(instance.enterBlueprintId, '');
  assert.equal(instance.leaveBlueprintId, leaveBlueprintId);
  const restored = bindSceneTrigger(saved, target, 'enterBlueprintId', '', { inherit: true });
  assert.deepEqual(restored.scenes[0].objects![1].overrides, {});
  assert.equal(resolveSceneObjects(restored, restored.scenes[0])[1].enterBlueprintId, enterBlueprintId);
  const wall = updateSceneObject(restored, sceneId, target.objectId, { overrides: { collision: 'solid' }, x: 700 });
  const solid = resolveSceneObjects(wall, wall.scenes[0])[1];
  assert.equal(solid.leaveBlueprintId, undefined);
  assert.equal(solid.enterBlueprintId, undefined);
});

test('预演切换场景先执行离开再进入，复用同一开关也不漏掉任一事件', () => {
  const { project, sceneId, target, variable } = fixture();
  const withLeave = bindSceneTrigger(project, target, 'leaveBlueprintId', undefined, { counter: true });
  const both = bindSceneTrigger(withLeave, target, 'enterBlueprintId', undefined, { counter: true });
  const [leaving, entering] = both.blueprints.slice(-2);
  const source = both.scenes[0];
  const other = { ...source, id: 'other', objects: source.objects!.map(item => ({ ...item, id: 'second_' + item.id })) };
  const linked = { ...both, scenes: [...both.scenes, other] };
  assert.deepEqual(previewSceneTriggerSteps(linked, sceneId, sceneId), []);
  assert.deepEqual(previewSceneTriggerSteps(linked, sceneId, other.id), [
    { changes: { [variable]: false }, actions: [{ kind: 'blueprint', blueprintId: leaving.id }] },
    { changes: { [variable]: true }, actions: [{ kind: 'blueprint', blueprintId: entering.id }] },
  ]);
});

test('异步节点、嵌套等待、失效蓝图和反写触发开关在编辑时拦截，编译提示具体场景与物体', () => {
  const { project, variable, target, passage } = fixture();
  const waiting = blueprintFromPerformance(project, [{ kind: 'pause', seconds: 1 }], '等待一秒');
  project.blueprints.push(waiting);
  const caller = blueprintFromPerformance(project, [{ kind: 'blueprint', blueprintId: waiting.id }], '调用等待');
  project.blueprints.push(caller);
  assert.throws(() => bindSceneTrigger(project, target, 'leaveBlueprintId', undefined, { graphId: caller.id }), /等待/);
  const broken = bindSceneTrigger(project, target, 'enterBlueprintId', undefined, { counter: true });
  const graph = broken.blueprints.at(-1)!;
  graph.nodes.find(node => node.type === 'setVariable')!.properties.variableId = variable;
  assert.match(sceneEventChecker(broken)(graph.id)!, /自动更新/);
  broken.scenes[0].objects![1].overrides.enterBlueprintId = 'removed';
  assert.match(sceneEventProblems(broken)[0], /码头.*进入事件.*不存在/);
  const result = compileGodotStory(broken, { entryId: passage.id }, 'broken');
  assert.ok(result.diagnostics.some(issue => issue.nodeId === passage.id && /码头.*进入事件.*不存在/.test(issue.message)));
});

test('触发器播放音效使用主蓝图资源收集，未绑定的图不进入运行包', () => {
  const { project, target } = fixture();
  project.assets.push({ id: 'bell', kind: 'audio', name: '铃声', path: 'assets/bell.ogg' });
  const sound = blueprintFromPerformance(project, [{ kind: 'sound', assetId: 'bell' }], '靠岸铃声');
  project.blueprints.push(sound);
  const withSound = bindSceneTrigger(project, target, 'enterBlueprintId', undefined, { graphId: sound.id });
  const result = compileGodotStory(withSound, {}, 'sound');
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.media.has('bell'));
  const removed = bindSceneTrigger(withSound, target, 'enterBlueprintId', sound.id, { graphId: '' });
  assert.equal(compileGodotStory(removed, {}, 'no-sound').media.has('bell'), false);
});
