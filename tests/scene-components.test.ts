import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, newNode, projectSchema, type Project, type SceneTraits } from '../src/core/model';
import { addStoryParameter } from '../src/core/parameter-sets';
import {
  applySceneComponentToPrefab, copySceneComponent, pasteSceneComponent, resetSceneComponent, sceneComponentFields,
} from '../src/core/scene-components';
import { bindSceneTrigger } from '../src/core/scene-trigger-blueprints';
import {
  addSceneObject, addScenePrefab, defaultSceneTraits, resolveSceneObjects, updateSceneObject, updateScenePrefab,
} from '../src/core/scene-world';
import { compileGodotStory } from '../src/runtime/godot-story';

function fixture(traits: Partial<SceneTraits> = {}) {
  const project = createProject('港口');
  const sceneId = project.scenes[0].id;
  project.scenes.push({ id: 'market', name: '集市', chapterId: project.chapters[0].id });
  const source = addScenePrefab(project, { id: 'crate', name: '木箱', traits: { ...defaultSceneTraits(), ...traits } });
  const first = addSceneObject(source, sceneId, { id: 'first', prefabId: 'crate', x: 150, y: 160 });
  const pair = addSceneObject(first, sceneId, { id: 'other', prefabId: 'crate', x: 370, y: 160, overrides: { color: '#00DD77' } });
  const linked = addSceneObject(pair, 'market', { id: 'remote', prefabId: 'crate', x: 100, y: 150 });
  return { linked, sceneId, target: { sceneId, objectId: 'first' } };
}

function objects(project: Project) {
  return resolveSceneObjects(project, project.scenes[0]);
}

test('跨场景回写只同步所选组件，保留同值覆盖、其他组件、在场对象身份和位置', () => {
  const { linked, sceneId, target } = fixture();
  const local = updateSceneObject(linked, sceneId, 'first', { overrides: { layer: 3, color: '#FFBB55', speed: 225, control: 'ijkl' } });
  const second = updateSceneObject(local, sceneId, 'other', { overrides: { layer: 0 } });
  const original = structuredClone(second);
  const applied = applySceneComponentToPrefab(second, target, 'appearance');
  assert.deepEqual(second, original);
  assert.deepEqual(applied.scenes[0].objects![0].overrides, { speed: 225, control: 'ijkl' });
  assert.equal(applied.scenes[0].objects![1], second.scenes[0].objects![1]);
  assert.deepEqual(objects(applied).map(row => [row.id, row.x, row.y, row.layer, row.color, row.speed]), [
    ['first', 150, 160, 3, '#FFBB55', 225], ['other', 370, 160, 0, '#00DD77', 0],
  ]);
  const remote = resolveSceneObjects(applied, applied.scenes[1])[0];
  assert.deepEqual([remote.layer, remote.color, remote.speed], [3, '#FFBB55', 0]);
  const stored = projectSchema.parse(JSON.parse(JSON.stringify(applied)));
  assert.deepEqual(objects(stored), objects(applied));
  const reverted = resetSceneComponent(stored, target, 'movement');
  assert.equal(objects(reverted)[0].speed, 0);
  assert.equal(objects(reverted)[0].color, '#FFBB55');
  assert.equal(resetSceneComponent(reverted, target, 'movement'), reverted);
  assert.equal(applySceneComponentToPrefab(reverted, target, 'movement'), reverted);
});

test('复制有效值而非局部差异，粘贴后保留父级、坐标和无关字段，缺省值可覆盖非默认源', () => {
  const { linked, sceneId, target } = fixture({ rotation: 33, scale: 1.5, control: 'wasd', shape: 'circle' });
  const plain = addSceneObject(linked, sceneId, { id: 'plain', parentId: 'first', x: 50, y: -20, overrides: { width: 51, layer: 4 } });
  const clip = copySceneComponent(plain, objects(plain)[2], 'transform');
  const changed = updateSceneObject(plain, sceneId, 'plain', { overrides: { width: 75 } });
  const pasted = pasteSceneComponent(changed, target, clip);
  assert.deepEqual(pasted.scenes[0].objects![0].overrides, { width: 51, rotation: 0, scale: 1 });
  assert.deepEqual(objects(pasted).map(row => [row.parentId, row.worldX, row.worldY, row.width, row.layer]), [
    [undefined, 150, 160, 51, 0], [undefined, 370, 160, 100, 0], ['first', 200, 140, 75, 4],
  ]);
  const collision = pasteSceneComponent(pasted, target, copySceneComponent(plain, objects(plain)[2], 'collision'));
  const movement = pasteSceneComponent(collision, target, copySceneComponent(plain, objects(plain)[2], 'movement'));
  assert.deepEqual(movement.scenes[0].objects![0].overrides, { width: 51, rotation: 0, scale: 1, shape: 'box', control: 'scene' });
  const reset = resetSceneComponent(movement, target, 'transform');
  assert.deepEqual(reset.scenes[0].objects![0].overrides, { shape: 'box', control: 'scene' });
  const intoSource = pasteSceneComponent(plain, { prefabId: 'crate' }, clip);
  assert.equal(objects(intoSource)[1].worldRotation, 0);
  assert.equal(objects(intoSource)[1].width, 51);
  assert.equal(objects(intoSource)[1].color, '#00DD77');
  assert.throws(() => pasteSceneComponent(createProject(), target, clip), /原工程/);
  const keys = Object.values(sceneComponentFields).flat();
  assert.equal(new Set(keys).size, keys.length);
});

test('复制碰撞与触发时可同时新建独立开关，按稳定标识复用蓝图，失效引用和冲突不落盘', () => {
  const { linked, sceneId, target } = fixture();
  const flag = addStoryParameter(linked, '靠岸', 'boolean');
  const source = addSceneObject(linked, sceneId, { id: 'pier', x: 500, y: 200, overrides: { collision: 'trigger', triggerVariableId: flag, shape: 'circle' } });
  const connected = bindSceneTrigger(source, { sceneId, objectId: 'pier' }, 'enterBlueprintId', undefined, { counter: true });
  const clip = copySceneComponent(connected, objects(connected)[2], 'collision');
  const original = structuredClone(connected);
  assert.throws(() => pasteSceneComponent(connected, target, clip), /重复绑定/);
  assert.throws(() => pasteSceneComponent(source, target, clip, ':new'), /蓝图已不存在/);
  const pasted = pasteSceneComponent(connected, target, clip, ':new');
  assert.deepEqual(connected, original);
  assert.equal(pasted.variables.length, connected.variables.length + 1);
  const [first, , pier] = objects(pasted);
  assert.equal(first.triggerVariableId, pasted.variables.at(-1)!.id);
  assert.notEqual(first.triggerVariableId, flag);
  assert.equal(first.enterBlueprintId, pier.enterBlueprintId);
  assert.equal(first.shape, 'circle');
  const compiled = compileGodotStory(projectSchema.parse(JSON.parse(JSON.stringify(pasted))), {}, 'test');
  assert.deepEqual(compiled.diagnostics, []);
  assert.equal(compiled.book.sceneObjects![sceneId][0].enterBlueprintId, pier.enterBlueprintId);
  assert.throws(() => applySceneComponentToPrefab(pasted, target, 'collision'), /重复绑定/);
  assert.equal(objects(resetSceneComponent(pasted, target, 'collision'))[0].enterBlueprintId, undefined);
  const noTrigger = copySceneComponent(pasted, objects(pasted)[1], 'collision');
  const removed = pasteSceneComponent(pasted, target, noTrigger);
  assert.deepEqual(removed.scenes[0].objects![0].overrides, {});
});

test('回写碰撞组件保护其他场景独立绑定，回写移动检查远端出生点和层级', () => {
  const { linked, sceneId, target } = fixture();
  const flag = addStoryParameter(linked, '入口', 'boolean');
  const secondFlag = addStoryParameter(linked, '集市入口', 'boolean');
  const separated = updateSceneObject(linked, sceneId, 'other', { overrides: { collision: 'none' } });
  const gates = updateScenePrefab(separated, 'crate', { traits: { collision: 'trigger', triggerVariableId: flag } });
  const local = updateSceneObject(gates, 'market', 'remote', { overrides: { triggerVariableId: secondFlag } });
  const solid = updateSceneObject(local, sceneId, 'first', { overrides: { collision: 'solid' } });
  assert.throws(() => applySceneComponentToPrefab(solid, target, 'collision'), /集市.*独立的触发绑定/);
  assert.equal(resolveSceneObjects(solid, solid.scenes[1])[0].triggerVariableId, secondFlag);
  const edge = updateSceneObject(linked, 'market', 'remote', { x: 1 });
  const player = updateSceneObject(edge, sceneId, 'first', { overrides: { speed: 125 } });
  assert.throws(() => applySceneComponentToPrefab(player, target, 'movement'), /集市.*超出画布/);
  const nested = addSceneObject(player, sceneId, { id: 'child', parentId: 'other' });
  const movement = copySceneComponent(nested, objects(nested)[0], 'movement');
  assert.throws(() => pasteSceneComponent(nested, { sceneId, objectId: 'child' }, movement), /仅根对象/);
  const exploration = { ...player, nodes: [...player.nodes, newNode('exploration', sceneId)] };
  assert.throws(() => resetSceneComponent(exploration, target, 'movement'), /可移动的根对象/);
  assert.equal(objects(nested)[0].speed, 125);
});

test('粘贴图片只携带素材引用，删除后拒绝，纯色不能静默继承旧图片', () => {
  const { linked, sceneId, target } = fixture();
  const assets = { ...linked, assets: [...linked.assets, { id: 'photo', kind: 'image' as const, name: '图', path: 'assets/photo.png' }] };
  const source = updateSceneObject(assets, sceneId, 'other', { overrides: { assetId: 'photo' } });
  const clip = copySceneComponent(source, objects(source)[1], 'appearance');
  assert.throws(() => pasteSceneComponent(linked, target, clip), /图片素材/);
  const next = pasteSceneComponent(source, target, clip);
  assert.equal(objects(next)[0].assetId, 'photo');
  const applied = applySceneComponentToPrefab(next, target, 'appearance');
  const plain = copySceneComponent(linked, objects(linked)[0], 'appearance');
  assert.throws(() => pasteSceneComponent(applied, target, plain), /纯色外观/);
  assert.equal(objects(pasteSceneComponent(applied, { prefabId: 'crate' }, plain))[0].assetId, undefined);
});
