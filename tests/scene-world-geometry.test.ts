import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthoringProject, createProject, projectSchema, type Project } from '../src/core/model';
import { addStoryParameter } from '../src/core/parameter-sets';
import { sceneWorldFormat } from '../src/core/project-format';
import {
  addSceneObject, createScenePrefabFromObject, detachSceneObjectPrefab, previewSceneObjects, removeSceneObject, reparentSceneObject,
  resetSceneObjectOverrides, resolveSceneObjects, sceneLocalPoint, sceneSpawnProblem, sceneWorldLimits, sceneWorldProblems,
  updateSceneObject, updateScenePrefab, type ResolvedSceneEntity, type SceneEntity, type SceneTraits,
} from '../src/core/scene-world';
import { previewSceneTriggers } from '../src/core/scene-world-preview';
import { compileGodotStory } from '../src/runtime/godot-story';

function entity(id: string, horizontal: number, vertical: number, overrides: Partial<SceneTraits> = {}, parentId?: string): SceneEntity {
  return { id, name: id, x: horizontal, y: vertical, overrides, ...(parentId && { parentId }) };
}

function world(...objects: SceneEntity[]) {
  const project = createProject('场景几何');
  project.scenes[0].objects = objects;
  project.schemaVersion = sceneWorldFormat(project);
  return project;
}

function resolve(project: Project) {
  return resolveSceneObjects(project, project.scenes[0]);
}

function sameTransform(actual: ResolvedSceneEntity, expected: ResolvedSceneEntity) {
  assert.equal(actual.id, expected.id);
  assert.ok(Math.abs(actual.worldX - expected.worldX) < 1e-9);
  assert.ok(Math.abs(actual.worldY - expected.worldY) < 1e-9);
  assert.ok(Math.abs(actual.worldScale - expected.worldScale) < 1e-9);
  const turns = (actual.worldRotation - expected.worldRotation) / 360;
  assert.ok(Math.abs(turns - Math.round(turns)) < 1e-9);
}

test('父子按局部中心顺时针组合，任意角度换父、提升和删除中间层保留整个子树的世界变换', () => {
  const root = entity('root', 320, 180, { rotation: 90, scale: 2 });
  const branch = entity('branch', -20, 40, { rotation: -90, scale: 0.25, width: 24, height: 20 }, root.id);
  const leaf = entity('leaf', 12, -10, { rotation: 15, scale: 3 }, branch.id);
  const target = entity('target', 50, 30, { rotation: 37, scale: 0.8 });
  const source = world(leaf, branch, target, root);
  const sceneId = source.scenes[0].id;
  const project = createScenePrefabFromObject(source, sceneId, branch.id, 'branch_prefab');
  const original = structuredClone(project);
  const [tip, joint, destination, origin] = resolve(project);
  assert.deepEqual([joint.worldX, joint.worldY, joint.worldRotation, joint.worldScale], [240, 140, 0, 0.5]);
  assert.deepEqual([tip.worldX, tip.worldY, tip.worldRotation, tip.worldScale], [246, 135, 15, 1.5]);
  assert.deepEqual([joint.width, joint.height, joint.rotation, joint.scale], [24, 20, -90, 0.25]);
  assert.deepEqual(sceneLocalPoint(origin, joint.worldX, joint.worldY), { x: -20, y: 40 });
  assert.deepEqual(sceneLocalPoint(undefined, 91.5, 42), { x: 91.5, y: 42 });
  const moved = reparentSceneObject(project, sceneId, branch.id, destination.id);
  const [movedTip, movedJoint] = resolve(moved);
  sameTransform(movedTip, tip);
  sameTransform(movedJoint, joint);
  assert.deepEqual([movedJoint.rotation, movedJoint.scale], [-37, 0.625]);
  assert.deepEqual(moved.scenes[0].objects![1].overrides, { rotation: -37, scale: 0.625 });
  assert.deepEqual(sceneLocalPoint(destination, joint.worldX, joint.worldY), { x: movedJoint.x, y: movedJoint.y });
  const lifted = reparentSceneObject(moved, sceneId, branch.id);
  sameTransform(resolve(lifted)[0], tip);
  sameTransform(resolve(lifted)[1], joint);
  const removed = removeSceneObject(moved, sceneId, branch.id);
  assert.equal(resolve(removed)[0].parentId, destination.id);
  sameTransform(resolve(removed)[0], tip);
  const detached = detachSceneObjectPrefab(moved, sceneId, branch.id);
  sameTransform(resolve(detached)[1], joint);
  const changed = updateScenePrefab(moved, 'branch_prefab', { traits: { rotation: 25, scale: 3, width: 40 } });
  sameTransform(resolve(changed)[1], joint);
  assert.equal(resolve(changed)[1].width, 40);
  const reset = resetSceneObjectOverrides(changed, sceneId, branch.id);
  assert.equal(resolve(reset)[1].worldRotation, 62);
  assert.ok(Math.abs(resolve(reset)[1].worldScale - 2.4) < 1e-9);
  assert.deepEqual(project, original);
});

test('Godot 场景投影按作品顺序保留预制体分组控制、碰撞形状、原始像素和子对象世界变换', () => {
  const source = createAuthoringProject('两名巡逻员');
  const sceneId = source.scenes[0].id;
  const actor = entity('runner', 200, 200, { speed: 80, width: 24, height: 10, shape: 'circle', control: 'arrows' });
  const placed = addSceneObject(source, sceneId, actor);
  const linked = createScenePrefabFromObject(placed, sceneId, actor.id, 'patrol');
  const light = addSceneObject(linked, sceneId, entity('lamp', 12, 0, { rotation: -45, scale: 0.5 }, actor.id));
  const pair = addSceneObject(light, sceneId, {
    id: 'guard', prefabId: 'patrol', x: 320, y: 200, overrides: { shape: 'box', control: 'wasd' },
  });
  const edited = updateScenePrefab(pair, 'patrol', { traits: { rotation: 90, scale: 2, control: 'ijkl' } });
  const { book, diagnostics } = compileGodotStory(edited, {}, 'scene-transforms');
  assert.deepEqual(diagnostics, []);
  const objects = book.sceneObjects![sceneId];
  assert.deepEqual(objects.map(item => item.id), ['runner', 'lamp', 'guard']);
  assert.deepEqual(objects.filter(item => item.speed > 0).map(item => [item.control, item.shape]), [['ijkl', 'circle'], ['wasd', 'box']]);
  assert.deepEqual([objects[0].width, objects[0].height, objects[0].worldScale, objects[0].worldRotation], [24, 10, 2, 90]);
  assert.deepEqual([objects[1].worldX, objects[1].worldY, objects[1].worldRotation, objects[1].worldScale], [200, 224, 45, 1]);
  const reset = resetSceneObjectOverrides(edited, sceneId, 'guard');
  const guard = resolve(reset)[2];
  assert.deepEqual([guard.control, guard.shape], ['ijkl', 'circle']);
});

test('换父跨整圈时保持方向，纯平移不引入变换覆盖', () => {
  const source = world(entity('child', 2, 3, { rotation: 70 }, 'first'),
    entity('first', 50, 60, { rotation: 340 }), entity('next', 70, 50, { rotation: -320 }));
  const moved = reparentSceneObject(source, source.scenes[0].id, 'child', 'next');
  sameTransform(resolve(moved)[0], resolve(source)[0]);
  assert.ok(Math.abs(resolve(moved)[0].rotation!) <= 360);
  const plain = world(entity('child', 5, 10, {}, 'first'), entity('first', 30, 40));
  const promoted = removeSceneObject(plain, plain.scenes[0].id, 'first');
  assert.equal(promoted.schemaVersion, 57);
  assert.deepEqual(promoted.scenes[0].objects![0].overrides, {});
  assert.deepEqual([resolve(promoted)[0].worldRotation, resolve(promoted)[0].worldScale], [0, 1]);
});

test('局部允许极限角度和倍率，换父或删父无法无损表示时拒绝整次编辑，拦截运行时浮点溢出', () => {
  for (const scale of [0.01, 100]) {
    const project = world(entity('base', 0, 0, { rotation: -360, scale }), entity('child', 0, 0, { rotation: 360, scale }, 'base'));
    const sceneId = project.scenes[0].id;
    const original = structuredClone(project);
    assert.equal(projectSchema.safeParse(project).success, true);
    assert.equal(resolve(project)[1].worldScale, scale * scale);
    assert.throws(() => reparentSceneObject(project, sceneId, 'child'), /缩放/);
    assert.throws(() => removeSceneObject(project, sceneId, 'base'), /缩放/);
    assert.deepEqual(project, original);
    const chain = Array.from({ length: sceneWorldLimits.depth }, (_unused, index) =>
      entity('layer_' + index, 0, 0, { scale }, index ? 'layer_' + (index - 1) : undefined));
    assert.throws(() => resolve(world(...chain)), /超出运行范围/);
  }
  const far = world(entity('base', 90000, 0, { scale: 2 }), entity('child', 6000, 0, {}, 'base'));
  assert.throws(() => removeSceneObject(far, far.scenes[0].id, 'base'), /横坐标/);
});

test('逐个检查移动对象的旋转缩放边界，圆形取短边，画布外的出生位置仍可编辑', () => {
  const halfWidth = 10 * Math.sqrt(3) + 5;
  const halfHeight = 10 + 5 * Math.sqrt(3);
  const first = entity('first', 10, 10, { speed: 1, width: 80, height: 10, scale: 2, shape: 'circle', rotation: 45 });
  const second = entity('second', halfWidth, halfHeight, { speed: 2, width: 20, height: 10, rotation: 30, scale: 2 });
  const project = world(first, second);
  const sceneId = project.scenes[0].id;
  assert.equal(resolve(project).length, 2);
  const corner = updateSceneObject(project, sceneId, second.id, { x: project.width - halfWidth, y: project.height - halfHeight });
  assert.equal(resolve(corner).length, 2);
  const outside = updateSceneObject(corner, sceneId, second.id, { y: project.height - halfHeight + 0.01 });
  assert.deepEqual(sceneWorldProblems(outside), []);
  assert.match(sceneWorldProblems(outside, { checkSpawn: true })[0].message, /second.*超出画布/);
  assert.throws(() => resolve(outside), /second.*超出画布/);
  const circle = updateSceneObject(project, sceneId, first.id, { x: 9.99 });
  assert.throws(() => resolve(circle), /first.*超出画布/);
});

function checkContact(mover: SceneEntity, target: SceneEntity, overlap: boolean, ...parents: SceneEntity[]) {
  const player = { ...mover, overrides: { ...mover.overrides, speed: 20 } };
  const solid = { ...target, overrides: { ...target.overrides, collision: 'solid' as const } };
  const project = world(entity('distant', 600, 400, { speed: 10 }), solid, player, ...parents);
  const scene = project.scenes[0];
  const triggerVariableId = addStoryParameter(project, '踩中机关', 'boolean');
  const problem = sceneSpawnProblem(project, previewSceneObjects(project, scene));
  if (overlap) {
    assert.ok(problem?.includes(mover.name) && problem.includes(target.name));
    assert.throws(() => resolve(project), /重叠/);
  } else {
    assert.equal(problem, undefined);
    assert.equal(resolve(project).length, 3 + parents.length);
  }
  const trigger = updateSceneObject(project, scene.id, target.id, { overrides: { collision: 'trigger', triggerVariableId } });
  assert.deepEqual(previewSceneTriggers(trigger, undefined, scene.id), { [triggerVariableId]: overlap });
  assert.deepEqual(previewSceneTriggers(trigger, scene.id, 'empty'), overlap ? { [triggerVariableId]: false } : {});
}

test('旋转矩形用双方的分离轴，外接矩形重叠或仅角点接触均不触发', () => {
  const square = entity('square', 200, 200, { width: 20, height: 20 });
  const boundary = 210 + 7 / Math.SQRT2;
  for (const offset of [1, 0, -0.01]) {
    const diamond = entity('diamond', boundary + offset, boundary + offset, { width: 14, height: 14, rotation: 45 });
    checkContact(square, diamond, offset < 0);
    checkContact(diamond, square, offset < 0);
  }
});

test('圆与旋转矩形按最近角点判交，圆与圆按两半径之和判交', () => {
  const box = entity('box', 200, 200, { width: 20, height: 16, rotation: 45 });
  const small = entity('small', 200, 200, { width: 3, height: 24, scale: 2, shape: 'circle' });
  for (const offset of [0.01, 0, -0.01]) {
    const circle = entity('circle', 200 + (1 + offset) / Math.SQRT2, 200 + (25 + offset) / Math.SQRT2,
      { width: 80, height: 10, rotation: 90, shape: 'circle' });
    checkContact(circle, box, offset < 0);
    checkContact(box, circle, offset < 0);
    const large = entity('large', 206 + offset, 208, { width: 56, height: 28, scale: 0.5, shape: 'circle' });
    checkContact(small, large, offset < 0);
  }
});

test('子级阻挡与触发共用父级世界变换，移动对象在作品中的次序不影响开关', () => {
  const parent = entity('anchor', 300, 220, { rotation: 90, scale: 2 });
  const wall = entity('wall', 0, 40, { width: 8, height: 10 }, parent.id);
  const mover = entity('walker', 190, 220, { width: 40, height: 24 });
  checkContact(mover, wall, false, parent);
  checkContact({ ...mover, x: 190.01 }, wall, true, parent);
});

test('两个移动对象共用触发区，最后一个离开后开关才关闭', () => {
  const source = world(entity('first', 200, 200, { speed: 20 }), entity('second', 200, 200, { speed: 30 }));
  const sceneId = source.scenes[0].id;
  const triggerVariableId = addStoryParameter(source, '靠近车站', 'boolean');
  const both = addSceneObject(source, sceneId, entity('station', 200, 200, { collision: 'trigger', triggerVariableId }));
  const second = updateSceneObject(both, sceneId, 'first', { x: 400 });
  const none = updateSceneObject(second, sceneId, 'second', { x: 400 });
  assert.deepEqual(previewSceneTriggers(both, undefined, sceneId), { [triggerVariableId]: true });
  assert.deepEqual(previewSceneTriggers(second, undefined, sceneId), { [triggerVariableId]: true });
  assert.deepEqual(previewSceneTriggers(none, undefined, sceneId), { [triggerVariableId]: false });
});
