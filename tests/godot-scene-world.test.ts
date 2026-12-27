import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthoringProject, projectSchema } from '../src/core/model';
import { addStoryParameter } from '../src/core/parameter-sets';
import { requireProjectFormat, sceneWorldProjectFormat } from '../src/core/project-format';
import { defaultSceneTraits, updateSceneMovement } from '../src/core/scene-world';
import { defaultMovement, movementHint, movementKeyboard, rebindMovementKey, sceneMovementSchema, type SceneMovement } from '../src/core/scene-movement';
import { previewSceneTriggers } from '../src/core/scene-world-preview';
import { createStoryObjectBlueprint } from '../src/core/story-object-authoring';
import { storyObjectKey } from '../src/core/story-object-schema';
import { storyObjectOptions } from '../src/core/story-objects';
import { rewriteScopedProjectIdentity } from '../src/core/project-references';
import { linePreviewSnapshot } from '../src/core/line-preview';
import { compileGodotStory } from '../src/runtime/godot-story';

function world() {
  const project = createAuthoringProject('港口场景');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const scene = project.scenes.find(item => item.id === passage.sceneId)!;
  const visited = addStoryParameter(project, '在码头', 'boolean');
  project.assets.push({ id: 'lantern', name: '灯笼', kind: 'image', path: 'art/lantern.png' });
  project.scenePrefabs = [{ id: 'light', name: '随身灯', traits: { ...defaultSceneTraits(), assetId: 'lantern', width: 32 } }];
  scene.objects = [
    { id: 'holder', name: '行人', x: 200, y: 240, overrides: { speed: 250 } },
    { id: 'lamp', name: '手中的灯', x: 60, y: -10, parentId: 'holder', prefabId: 'light', overrides: { height: 48 } },
    { id: 'dock', name: '码头', x: 290, y: 240, overrides: { collision: 'trigger', triggerVariableId: visited } },
  ];
  requireProjectFormat(project, sceneWorldProjectFormat);
  return { project, passage, scene, visited };
}

test('移动控制按场景独立保存，两个相同按键自动交换，恢复默认不写冗余配置', () => {
  const { project, scene, passage } = world();
  const custom = movementKeyboard(defaultMovement, 'custom');
  const swapped = rebindMovementKey(custom, 0, 'D');
  assert.deepEqual(swapped, { keyboard: 'custom', gamepad: true, pointer: 'auto', keys: ['D', 'A', 'W', 'S'] });
  assert.deepEqual(custom, { keyboard: 'custom', gamepad: true, pointer: 'auto', keys: ['A', 'D', 'W', 'S'] });
  assert.throws(() => rebindMovementKey(custom, 3, 'Space'));
  const chosen: SceneMovement = { ...rebindMovementKey(swapped, 3, 'K'), gamepad: false, pointer: 'always' };
  assert.equal(movementHint(chosen), 'D 向左、A 向右、W 向上、K 向下 · 屏幕摇杆');
  assert.deepEqual(movementKeyboard(chosen, 'arrows'), { keyboard: 'arrows', gamepad: false, pointer: 'always' });
  const edited = updateSceneMovement(project, scene.id, chosen);
  assert.equal(scene.movement, undefined);
  assert.deepEqual(projectSchema.parse(edited).scenes.find(item => item.id === scene.id)?.movement, chosen);
  const compile = (current: typeof project) => compileGodotStory(current, { entryId: passage.id }, 'input');
  assert.deepEqual(compile(edited).book.sceneInput, { [scene.id]: chosen });
  const reset = updateSceneMovement(edited, scene.id, defaultMovement);
  assert.equal(reset.scenes.find(item => item.id === scene.id)?.movement, undefined);
  assert.equal(compile(reset).book.sceneInput, undefined);
  assert.equal(compile(project).book.sceneInput, undefined);
  const stationary = structuredClone(edited);
  stationary.scenes.find(item => item.id === scene.id)!.objects![0].overrides.speed = 0;
  assert.equal(compile(stationary).book.sceneInput, undefined);
});

test('移动设置拒绝冲突或损坏的按键，预检定位本场景，不在未使用场景下发输入', () => {
  const { project, scene, passage } = world();
  const invalid: SceneMovement = { keyboard: 'custom', keys: ['A', 'A', 'W', 'S'], pointer: 'off', gamepad: false };
  assert.throws(() => updateSceneMovement(project, scene.id, invalid), /不同的字母/);
  for (const value of [invalid, { ...invalid, keyboard: 'arrows' }, { ...invalid, keys: ['A', 'B', 'C'] },
    { ...defaultMovement, gamepad: 'off' }, { ...defaultMovement, pointer: 'broken' }]) {
    assert.equal(sceneMovementSchema.safeParse(value).success, false);
  }
  scene.movement = invalid;
  assert.equal(projectSchema.safeParse(project).success, false);
  const blocked = compileGodotStory(project, { entryId: passage.id }, 'broken');
  assert.ok(blocked.diagnostics.some(issue => issue.nodeId === passage.id && issue.message.includes('移动按键')));
  scene.movement = movementKeyboard(defaultMovement, 'arrows');
  project.scenes.push({ ...scene, id: 'notVisited' });
  delete scene.objects;
  delete scene.movement;
  assert.equal(compileGodotStory(project, {}, 'skipped').book.sceneInput, undefined);
});

test('剧情场景对象投影到 Godot，保留父级局部坐标、图片依赖和实例覆盖', () => {
  const { project, scene, passage } = world();
  const { book, diagnostics, media } = compileGodotStory(project, {}, 'world');
  assert.deepEqual(diagnostics, []);
  const lamp = book.sceneObjects![scene.id].find(item => item.id === 'lamp')!;
  assert.deepEqual([lamp.worldX, lamp.worldY, lamp.x, lamp.y, lamp.width, lamp.height], [260, 230, 60, -10, 32, 48]);
  assert.equal(lamp.assetId, 'lantern');
  assert.ok(media.has('lantern'));
  assert.equal(Reflect.get(book.nodes[passage.id]!, 'sceneId'), scene.id);
  assert.equal(Reflect.get(book.nodes[project.entryId]!, 'sceneId'), scene.id);
  assert.equal(Object.hasOwn(lamp, 'overrides'), false);
});

test('剧情预览的初始触发区与离开场景采用严格矩形相交，接触边界不触发', () => {
  const { project, scene, passage, visited } = world();
  const snapshot = linePreviewSnapshot(project, { nodeId: passage.id, lineId: passage.lines[0].id });
  assert.equal(snapshot.context.variables[visited], true);
  assert.deepEqual(previewSceneTriggers(project, scene.id, 'empty'), { [visited]: false });
  scene.objects![2].x = 300;
  assert.deepEqual(previewSceneTriggers(project, undefined, scene.id), { [visited]: false });
  scene.objects![0].overrides.speed = 0;
  scene.objects![2].x = 200;
  assert.deepEqual(previewSceneTriggers(project, undefined, scene.id), { [visited]: false });
});

test('无效出生点阻止试玩并提供具体位置，未使用的对象不进入运行包', () => {
  const { project, scene, passage } = world();
  scene.objects![2].overrides = { collision: 'solid' };
  const broken = compileGodotStory(project, { entryId: passage.id }, 'blocked');
  assert.ok(broken.diagnostics.some(issue => issue.nodeId === passage.id && issue.message.includes('码头') && issue.message.includes('重叠')));
  project.scenes.push({ ...scene, id: 'unreachable', name: '未连接场景' });
  delete scene.objects;
  const unreachable = compileGodotStory(project, {}, 'skipped');
  assert.deepEqual(unreachable.diagnostics, []);
  assert.equal(unreachable.media.has('lantern'), false);
  assert.equal(unreachable.book.sceneObjects, undefined);
});

test('同场景的多个布置对象有独立在场组件，稳定标识改名同步引用', () => {
  const { project, scene, passage } = world();
  const flags = ['holder', 'lamp'].map(entityId => {
    const target = { kind: 'scene' as const, sceneId: scene.id, entityId };
    assert.ok(storyObjectOptions(project).some(option => storyObjectKey(option.target) === storyObjectKey(target)));
    return createStoryObjectBlueprint(project, target, 'presence');
  });
  const snapshot = linePreviewSnapshot(project, { nodeId: passage.id, lineId: passage.lines[0].id });
  assert.deepEqual(flags.map(flag => snapshot.context.variables[flag.variableId!]), [true, true]);
  const renamed = rewriteScopedProjectIdentity(project, { kind: 'sceneObject', id: 'lamp' }, 'new_lamp');
  const { book, diagnostics } = compileGodotStory(renamed, {}, 'world-component');
  assert.deepEqual(diagnostics, []);
  const owners = book.componentHost!.instances.map(owner => owner.target).filter(target => target?.kind === 'scene');
  assert.deepEqual(owners.map(target => target?.entityId), ['holder', 'new_lamp']);
});
