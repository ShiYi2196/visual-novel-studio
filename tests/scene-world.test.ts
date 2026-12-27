import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, effectiveScene, makeId, projectSchema, type Project } from '../src/core/model';
import { addStoryParameter } from '../src/core/parameter-sets';
import { sceneWorldFormat } from '../src/core/project-format';
import {
  addSceneObject, addScenePrefab, createScenePrefabFromObject, defaultSceneTraits, detachSceneObjectPrefab,
  previewSceneObjects, removeSceneObject, removeScenePrefab, reparentSceneObject, resetSceneObjectOverrides,
  resolveSceneObjects, sceneSpawnProblem, sceneWorldLimits, sceneWorldProblems, updateSceneObject, updateScenePrefab,
  type SceneEntity, type ScenePrefab, type SceneTraits,
} from '../src/core/scene-world';
import { validateProject } from '../src/core/validate';

function entity(overrides: Partial<SceneTraits> = {}): SceneEntity {
  return { id: makeId('sceneobject'), name: '物件', x: 100, y: 80, overrides };
}

function world(...objects: SceneEntity[]): Project {
  const project = createProject('测试场景');
  project.scenes[0].objects = objects;
  project.schemaVersion = sceneWorldFormat(project);
  return project;
}

function resolve(project: Project) {
  return resolveSceneObjects(project, project.scenes[0]);
}

test('空场景与基础场景独立，根对象从画布中心开始，子对象从局部原点开始', () => {
  const source = createProject();
  const sceneId = source.scenes[0].id;
  source.width = 1001;
  source.height = 701;
  source.scenes.push({ id: makeId('scene'), chapterId: source.chapters[0].id, name: '派生场景', baseSceneId: sceneId });
  const rootId = makeId('sceneobject');
  const first = addSceneObject(source, sceneId, { id: rootId });
  const second = addSceneObject(first, sceneId, { id: makeId('sceneobject'), parentId: rootId });
  assert.equal(source.scenes[0].objects, undefined);
  assert.equal(first.scenes[0].objects?.length, 1);
  assert.equal(second.scenes[1], source.scenes[1]);
  assert.equal(second.ui, source.ui);
  const [root, child] = resolve(second);
  assert.deepEqual([root.x, root.y, child.x, child.y], [500.5, 350.5, 0, 0]);
  assert.deepEqual([child.worldX, child.worldY], [500.5, 350.5]);
  assert.notEqual(root.name, child.name);
  assert.deepEqual(resolveSceneObjects(second, effectiveScene(second, source.scenes[1].id)!), []);
  assert.deepEqual(resolve(source), []);
});

test('父项允许排在子项后面，图层互不继承，换父级、回到根和删除中间层保留整棵子树的位置', () => {
  const root = { ...entity({ layer: 10 }), x: 320, y: 180 };
  const branch = { ...entity({ layer: -5 }), parentId: root.id, x: -20, y: 40 };
  const leaf = { ...entity(), parentId: branch.id, x: 12.5, y: -11 };
  const target = { ...entity(), x: 50, y: 20 };
  const before = world(leaf, target, branch, root);
  const sceneId = before.scenes[0].id;
  const original = structuredClone(before);
  const rows = resolve(before);
  assert.deepEqual(rows.map(item => item.id), [leaf.id, target.id, branch.id, root.id]);
  assert.deepEqual(rows.map(item => item.layer), [0, 0, -5, 10]);
  assert.equal('overrides' in rows[0], false);
  assert.deepEqual([rows[0].worldX, rows[0].worldY], [312.5, 209]);
  const moved = updateSceneObject(before, sceneId, root.id, { x: 370, y: 160 });
  const point = (project: Project) => resolve(project).map(item => [item.worldX, item.worldY]);
  assert.deepEqual(point(moved)[0], [362.5, 189]);
  const changed = reparentSceneObject(moved, sceneId, branch.id, target.id);
  assert.deepEqual(point(changed), point(moved));
  assert.deepEqual([resolve(changed)[2].x, resolve(changed)[2].y], [300, 180]);
  const lifted = reparentSceneObject(changed, sceneId, branch.id);
  assert.deepEqual(point(lifted), point(moved));
  assert.equal(resolve(lifted)[2].parentId, undefined);
  const removed = removeSceneObject(changed, sceneId, branch.id);
  assert.equal(resolve(removed)[0].parentId, target.id);
  assert.deepEqual(point(removed)[0], point(moved)[0]);
  const orphan = removeSceneObject(removed, sceneId, target.id);
  assert.equal(resolve(orphan)[0].parentId, undefined);
  assert.deepEqual(point(orphan)[0], point(moved)[0]);
  assert.throws(() => reparentSceneObject(before, sceneId, root.id, leaf.id), /循环/);
  assert.throws(() => reparentSceneObject(before, sceneId, root.id, makeId('sceneobject')), /同一场景/);
  assert.deepEqual(before, original);
});

test('提取预制体、定义同步、同值覆盖、逐项和整体恢复、解除关联及删除均为原子编辑', () => {
  const imageId = makeId('asset');
  const object = entity({ width: 64, height: 40, color: '#abcDEF', assetId: imageId });
  const source = world(object);
  source.assets.push({ id: imageId, name: '木箱', kind: 'image', path: 'assets/box.png' });
  const sceneId = source.scenes[0].id;
  const prefabId = makeId('sceneprefab');
  const first = createScenePrefabFromObject(source, sceneId, object.id, prefabId, ' 箱子 ');
  assert.equal(first.scenePrefabs?.[0].name, '箱子');
  assert.deepEqual(first.scenes[0].objects?.[0].overrides, {});
  assert.equal(first.scenes[0].objects?.[0].prefabId, prefabId);
  assert.equal(source.scenePrefabs, undefined);
  const secondId = makeId('sceneobject');
  const pair = addSceneObject(first, sceneId, { id: secondId, prefabId, overrides: { width: 64 } });
  const local = updateSceneObject(pair, sceneId, secondId, { overrides: { color: '#000000' } });
  const changed = updateScenePrefab(local, prefabId, { traits: { width: 128, height: 86, color: '#FFFFFF' } });
  assert.deepEqual(resolve(changed).map(item => [item.width, item.height, item.color]), [[128, 86, '#FFFFFF'], [64, 86, '#000000']]);
  assert.equal(changed.scenes, local.scenes);
  assert.equal(resolve(local)[0].width, 64);
  const width = resetSceneObjectOverrides(changed, sceneId, secondId, 'width');
  assert.deepEqual([resolve(width)[1].width, resolve(width)[1].color], [128, '#000000']);
  const reset = resetSceneObjectOverrides(width, sceneId, secondId);
  assert.deepEqual(reset.scenes[0].objects?.[1].overrides, {});
  assert.equal(resolve(reset)[1].color, '#FFFFFF');
  const detached = detachSceneObjectPrefab(changed, sceneId, secondId);
  const updated = updateScenePrefab(detached, prefabId, { traits: { height: 17, assetId: undefined } });
  assert.deepEqual(resolve(updated).map(item => [item.prefabId, item.height, item.assetId]), [[prefabId, 17, undefined], [undefined, 86, imageId]]);
  const cleared = updateSceneObject(updated, sceneId, secondId, { overrides: { assetId: undefined } });
  assert.equal(resolve(cleared)[1].assetId, undefined);
  assert.throws(() => removeScenePrefab(cleared, prefabId), /仍在使用/);
  const unlinked = detachSceneObjectPrefab(cleared, sceneId, object.id);
  const removed = removeScenePrefab(unlinked, prefabId);
  assert.equal(removed.scenePrefabs?.length, 0);
  assert.deepEqual(resolve(removed), resolve(unlinked));
  assert.equal(projectSchema.safeParse(removed).success, true);
});

test('预制体修改须同时满足每个场景的作者约束，失败保留原定义与实例', () => {
  const project = createProject();
  const prefab: ScenePrefab = { id: makeId('sceneprefab'), name: '箱子', traits: defaultSceneTraits() };
  const other = { ...entity(), prefabId: prefab.id };
  const movers = Array.from({ length: sceneWorldLimits.movers }, () => entity({ speed: 20 }));
  project.scenes.push({ id: makeId('scene'), chapterId: project.chapters[0].id, name: '另一场景', objects: [other, ...movers] });
  const linked = addScenePrefab(project, prefab);
  const source = addSceneObject(linked, project.scenes[0].id, { id: makeId('sceneobject'), prefabId: prefab.id });
  const before = structuredClone(source);
  assert.throws(() => updateScenePrefab(source, prefab.id, { traits: { speed: 100 } }), /另一场景.*16 个可移动对象/);
  assert.throws(() => addScenePrefab(source, prefab), /标识.*重复/);
  assert.deepEqual(source, before);
});

test('移动仅限无碰撞的根对象，禁止任一移动对象的所有后代附带碰撞或触发器', () => {
  const player = entity({ speed: 80 });
  const follower = { ...entity(), parentId: player.id };
  const nested = { ...entity(), parentId: follower.id };
  const project = world(nested, follower, entity({ speed: 10 }), player);
  const variableId = addStoryParameter(project, '踩中机关', 'boolean');
  const sceneId = project.scenes[0].id;
  assert.equal(resolve(project).length, 4);
  assert.throws(() => updateSceneObject(project, sceneId, player.id, { overrides: { collision: 'solid' } }), /碰撞方式/);
  assert.throws(() => updateSceneObject(project, sceneId, follower.id, { overrides: { speed: 3 } }), /根对象/);
  assert.throws(() => updateSceneObject(project, sceneId, nested.id, { overrides: { collision: 'solid' } }), /跟随可移动对象/);
  assert.throws(() => updateSceneObject(project, sceneId, nested.id, { overrides: { collision: 'trigger', triggerVariableId: variableId } }), /跟随可移动对象/);
  const stopped = updateSceneObject(project, sceneId, player.id, { overrides: { speed: 0 } });
  const solid = updateSceneObject(stopped, sceneId, nested.id, { overrides: { collision: 'solid' } });
  assert.equal(resolve(solid)[0].collision, 'solid');
});

test('每个场景可同时移动 16 个对象，共用控制和重叠出生均允许，超额编辑原子失败', () => {
  const controls = ['scene', 'arrows', 'wasd', 'ijkl'] as const;
  const movers = Array.from({ length: 16 }, (_unused, index) => entity({ speed: index + 1, control: controls[index % controls.length] }));
  const source = world(...movers.slice(0, 15));
  const sceneId = source.scenes[0].id;
  const full = addSceneObject(source, sceneId, movers[15]);
  assert.equal(sceneWorldLimits.movers, 16);
  assert.deepEqual(resolve(full).map(item => [item.id, item.control]), movers.map(item => [item.id, item.overrides.control]));
  assert.equal(projectSchema.safeParse(full).success, true);
  const extra = entity({ speed: 1 });
  assert.throws(() => addSceneObject(full, sceneId, extra), /16 个可移动对象/);
  assert.equal(full.scenes[0].objects?.length, 16);
  const stopped = updateSceneObject(full, sceneId, movers[0].id, { overrides: { speed: 0 } });
  const replaced = addSceneObject(stopped, sceneId, extra);
  assert.equal(resolve(replaced).filter(item => item.speed > 0).length, 16);
  assert.throws(() => updateSceneObject(replaced, sceneId, movers[0].id, { overrides: { speed: 1 } }), /16 个可移动对象/);
});

test('出生点须完整位于画布内，允许贴边，摆放过程可修复越界对象', () => {
  const player = { ...entity({ width: 40, height: 20, speed: 100 }), x: 20, y: 10 };
  const project = world(player);
  const sceneId = project.scenes[0].id;
  const right = project.width - 20;
  const bottom = project.height - 10;
  assert.equal(resolve(project).length, 1);
  const corner = updateSceneObject(project, sceneId, player.id, { x: right, y: bottom });
  assert.equal(resolve(corner).length, 1);
  for (const position of [{ x: 19.99 }, { y: 9.99 }, { x: right + 0.01 }, { y: bottom + 0.01 }]) {
    const edited = updateSceneObject(project, sceneId, player.id, position);
    const preview = previewSceneObjects(edited, edited.scenes[0]);
    assert.match(sceneSpawnProblem(edited, preview)!, /超出画布/);
    assert.equal(projectSchema.safeParse(edited).success, true);
    assert.throws(() => resolve(edited), /出生位置超出画布/);
    assert.ok(validateProject(edited).some(issue => issue.severity === 'error' && issue.message.includes('超出画布')));
    const corrected = updateSceneObject(edited, sceneId, player.id, { x: 20, y: 10 });
    assert.equal(resolve(corrected).length, 1);
  }
  const oversized = updateSceneObject(project, sceneId, player.id, { x: project.width / 2, overrides: { width: project.width + 1 } });
  assert.throws(() => resolve(oversized), /超出画布/);
});

test('出生点使用实体的父级世界坐标与预制尺寸，边线接触和触发区重叠均允许', () => {
  const player = { ...entity({ speed: 50, width: 40, height: 20 }), x: 100, y: 100 };
  const anchor = { ...entity(), x: 130, y: 85 };
  const wall = { ...entity({ collision: 'solid', width: 30, height: 10 }), parentId: anchor.id, name: '围墙', x: 5, y: 15 };
  const project = world(player, wall, anchor);
  const sceneId = project.scenes[0].id;
  const triggerVariableId = addStoryParameter(project, '在门口', 'boolean');
  const overlappingTrigger = addSceneObject(project, sceneId, { ...entity({ collision: 'trigger', triggerVariableId }), x: 100, y: 100 });
  assert.equal(resolve(overlappingTrigger).length, 4);
  const prefabId = makeId('sceneprefab');
  const linked = createScenePrefabFromObject(overlappingTrigger, sceneId, wall.id, prefabId);
  const wider = updateScenePrefab(linked, prefabId, { traits: { width: 30.02 } });
  assert.throws(() => resolve(wider), /围墙.*重叠/);
  assert.ok(validateProject(wider).some(issue => issue.severity === 'error' && issue.message.includes('重叠')));
  const touching = updateSceneObject(wider, sceneId, anchor.id, { x: 95, y: 100 });
  assert.equal(resolve(touching).length, 4);
  const overlap = updateSceneObject(touching, sceneId, anchor.id, { y: 99.99 });
  assert.throws(() => resolve(overlap), /围墙.*重叠/);
  const lifted = reparentSceneObject(overlap, sceneId, wall.id);
  assert.throws(() => resolve(lifted), /重叠/);
  assert.equal(resolve(removeSceneObject(lifted, sceneId, wall.id)).length, 3);
});

test('限制对象数、预制体数、祖先层数和作品总量，拒绝重复身份与失效父级', () => {
  const chain = [entity()];
  for (let depth = 1; depth < sceneWorldLimits.depth; depth++) chain.push({ ...entity(), parentId: chain[depth - 1].id });
  assert.equal(resolve(world(...chain)).length, sceneWorldLimits.depth);
  assert.throws(() => resolve(world(...chain, { ...entity(), parentId: chain.at(-1)!.id })), /层级不能超过/);
  assert.throws(() => resolve(world(chain[1])), /父对象不存在/);
  assert.throws(() => resolve(world(chain[0], chain[0])), /标识.*重复/);
  const duplicate = world(chain[0]);
  duplicate.scenes.push({ ...duplicate.scenes[0], id: makeId('scene') });
  assert.throws(() => resolve(duplicate), /标识.*重复/);
  assert.equal(projectSchema.safeParse(duplicate).success, false);
  const oversized = world(...Array.from({ length: sceneWorldLimits.objects + 1 }, () => entity()));
  assert.throws(() => resolve(oversized), /最多/);
  assert.equal(projectSchema.safeParse(oversized).success, false);
  const library = world();
  library.scenePrefabs = Array.from({ length: sceneWorldLimits.prefabs + 1 }, () => ({ id: makeId('sceneprefab'), name: '造型', traits: defaultSceneTraits() }));
  assert.match(sceneWorldProblems(library)[0].message, /预制体/);
  assert.equal(projectSchema.safeParse(library).success, false);
  const many = world();
  for (let remaining = sceneWorldLimits.totalObjects; remaining > 0; remaining -= sceneWorldLimits.objects) {
    const count = Math.min(remaining, sceneWorldLimits.objects);
    many.scenes.push({ ...many.scenes[0], id: makeId('scene'), objects: Array.from({ length: count }, () => entity()) });
  }
  assert.deepEqual(sceneWorldProblems(many), []);
  assert.throws(() => addSceneObject(many, many.scenes[0].id, entity()), /每个作品最多/);
});
