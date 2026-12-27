import assert from 'node:assert/strict';
import test from 'node:test';
import { setStoryTransition } from '../src/core/flow-transitions';
import { createProject, newNode, projectSchema, targets, type Project } from '../src/core/model';
import { addStoryParameter } from '../src/core/parameter-sets';
import {
  checkProjectFormatError, explorationProjectFormat, pageAndBindingFormat, projectContentVersionProblem,
  projectFormatVersion, withAuthorWorkflowFormat,
} from '../src/core/project-format';
import { projectIdentities, rewriteScopedProjectIdentity, scopedReferenceUses } from '../src/core/project-references';
import { explorationProblems } from '../src/core/scene-exploration';
import {
  addSceneObject, addScenePrefab, createScenePrefabFromObject, defaultSceneTraits, detachSceneObjectPrefab,
  removeSceneObject, resetSceneObjectOverrides, updateSceneObject, updateScenePrefab,
} from '../src/core/scene-world';
import { copyStoryModule, insertStoryModule, removeStoryModule } from '../src/core/story-modules';
import { validateProject } from '../src/core/validate';

function exploration(sceneId: string) {
  const node = newNode('exploration', sceneId);
  assert.ok(node.kind === 'exploration');
  return node;
}

function fixture() {
  const source = createProject('庭院探索');
  const sceneId = source.scenes[0].id;
  const passage = source.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines[0].text = '你走出了庭院。';
  const triggerVariableId = addStoryParameter(source, '站在门口', 'boolean');
  const library = addScenePrefab(source, {
    id: 'gate_prefab', name: '院门', traits: { ...defaultSceneTraits(), collision: 'trigger', triggerVariableId },
  });
  const moving = addSceneObject(library, sceneId, { id: 'hero', name: '主角', overrides: { speed: 200 } });
  const project = addSceneObject(moving, sceneId, { id: 'gate', prefabId: 'gate_prefab' });
  const entrance = exploration(sceneId);
  entrance.exits.push({ id: 'leave', name: '走出庭院', objectId: 'gate', target: passage.id });
  const nodeId = insertStoryModule(project, entrance, sceneId, passage.id, 'above');
  const node = project.nodes.find(item => item.id === nodeId);
  assert.ok(node?.kind === 'exploration');
  return { project, node, sceneId, passage, triggerVariableId };
}

test('自由探索按需升级到格式 59，只有移动对象也可以持续探索', () => {
  const source = createProject();
  const sceneId = source.scenes[0].id;
  const world = addSceneObject(source, sceneId, { id: 'hero', overrides: { speed: 200, control: 'wasd' } });
  const node = exploration(sceneId);
  assert.equal(node.name, '自由探索');
  assert.deepEqual(node.exits, []);
  assert.deepEqual(targets(node), []);
  assert.equal(pageAndBindingFormat(world), 58);
  const legacy: Project = { ...world, nodes: [node], entryId: node.id };
  assert.equal(explorationProjectFormat, 59);
  assert.equal(projectFormatVersion.safeParse(59).success, true);
  assert.equal(pageAndBindingFormat(legacy), 59);
  assert.match(projectContentVersionProblem(legacy)!, /自由探索.*工程格式 59/);
  assert.equal(projectSchema.safeParse(legacy).success, false);
  const updated = withAuthorWorkflowFormat(legacy, world);
  assert.equal(updated.schemaVersion, 59);
  const stored = projectSchema.parse(updated);
  assert.deepEqual(stored.nodes, [node]);
  assert.deepEqual(explorationProblems(stored, node), []);
  assert.deepEqual(validateProject(stored).filter(issue => issue.severity === 'error'), []);
});

test('出口引用按场景对象、后续剧情和过渡端口分别重写，保留同名显示文字', () => {
  const { project, node, passage } = fixture();
  node.exits[0].name = 'gate';
  setStoryTransition(project, node.id, 'leave', { mode: 'dissolve', duration: 0.4 });
  const index = project.nodes.indexOf(node);
  const before = structuredClone(project);
  assert.equal(project.schemaVersion, 59);
  assert.ok(projectIdentities(project).get('port')?.has('leave'));
  assert.deepEqual(scopedReferenceUses(project, { kind: 'sceneObject', id: 'gate' }).map(item => item.path),
    [['nodes', index, 'exits', 0, 'objectId']]);
  assert.deepEqual(scopedReferenceUses(project, { kind: 'node', id: passage.id }).map(item => item.path),
    [['nodes', index, 'exits', 0, 'target']]);
  const renamed = rewriteScopedProjectIdentity(project, { kind: 'sceneObject', id: 'gate' }, 'front_gate');
  const linked = rewriteScopedProjectIdentity(renamed, { kind: 'node', id: passage.id }, 'outside');
  const rewritten = rewriteScopedProjectIdentity(linked, { kind: 'port', id: 'leave' }, 'walk_out');
  const stored = projectSchema.parse(rewritten).nodes[index];
  assert.ok(stored.kind === 'exploration');
  assert.deepEqual(stored.exits, [{ id: 'walk_out', name: 'gate', objectId: 'front_gate', target: 'outside' }]);
  assert.deepEqual(stored.transitions, { walk_out: { mode: 'dissolve', duration: 0.4 } });
  assert.deepEqual(explorationProblems(rewritten, stored), []);
  assert.deepEqual(project, before);
});

test('复制探索节点时过渡跟随新端口，两个节点可以共用同一触发区并接回删除段落的后续', () => {
  const { project, node, passage } = fixture();
  setStoryTransition(project, node.id, 'leave', { mode: 'dissolve', duration: 0.6 });
  const copy = copyStoryModule(node);
  assert.ok(copy.kind === 'exploration');
  const port = copy.exits[0].id;
  assert.notEqual(copy.id, node.id);
  assert.notEqual(port, 'leave');
  assert.deepEqual(copy.exits, [{ ...node.exits[0], id: port }]);
  assert.deepEqual(copy.transitions, { [port]: { mode: 'dissolve', duration: 0.6 } });
  copy.exits[0].name = '再次出门';
  assert.equal(node.exits[0].name, '走出庭院');
  project.nodes.push(copy);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const removed = removeStoryModule(project, passage.id);
  assert.equal(removed, true);
  for (const current of [node, copy]) {
    const stored = project.nodes.find(item => item.id === current.id)!;
    assert.deepEqual(targets(stored), [{ port: current.exits[0].id, target: passage.next }]);
  }
});

test('插入探索模块时保留标识为 next 的出口去向', () => {
  const { project, node, sceneId, passage } = fixture();
  const inserted = exploration(sceneId);
  inserted.exits.push({ ...node.exits[0], id: 'next' });
  insertStoryModule(project, inserted, sceneId, node.id);
  const stored = project.nodes.find(item => item.id === inserted.id)!;
  assert.deepEqual(targets(stored), [{ port: 'next', target: passage.id }]);
});

test('两个场景可通过各自的触发区往返，探索等待打断即时循环', () => {
  const { project, node, sceneId } = fixture();
  project.scenes.push({ id: 'street', name: '街道', chapterId: project.chapters[0].id });
  const library = createScenePrefabFromObject(project, sceneId, 'hero', 'hero_prefab');
  const moving = addSceneObject(library, 'street', { id: 'street_hero', prefabId: 'hero_prefab' });
  const maps = addSceneObject(moving, 'street', { id: 'street_gate', prefabId: 'gate_prefab' });
  const street = exploration('street');
  street.exits.push({ id: 'back', name: '回庭院', objectId: 'street_gate', target: node.id });
  node.exits[0].target = street.id;
  maps.nodes = [node, street];
  maps.entryId = node.id;
  const stored = projectSchema.parse(maps);
  assert.deepEqual(validateProject(stored).filter(issue => issue.severity === 'error' || issue.code === 'unreachable-node'), []);
  const stopped = updateSceneObject(maps, 'street', 'street_hero', { overrides: { speed: 0 } });
  assert.match(explorationProblems(stopped, street).join(' '), /可移动的根对象/);
});

test('严格诊断重复端口、重复触发区、跨场景引用、失效物体及未连接或失效的后续', () => {
  const { project, node } = fixture();
  project.scenes.push({ id: 'street', name: '街道', chapterId: project.chapters[0].id });
  const maps = addSceneObject(project, 'street', { id: 'street_gate', prefabId: 'gate_prefab' });
  const [exit] = node.exits;
  node.exits.push(
    { ...exit, name: '重复' },
    { ...exit, id: 'foreign', name: '异地', objectId: 'street_gate' },
    { id: 'lost', name: '废门', objectId: 'missing', target: 'deleted' },
    { id: 'unfinished', name: ' ', objectId: 'hero' },
  );
  const problems = explorationProblems(maps, node);
  const messages = problems.join(' ');
  for (const pattern of [/端口标识重复/, /重复使用了触发区/, /异地.*其他场景/, /废门.*不存在/, /未设为触发器/,
    /名称不能为空/, /尚未连接后续剧情/, /后续剧情节点已不存在/]) assert.match(messages, pattern);
  const diagnostics = validateProject(maps).filter(issue => issue.severity === 'error' && issue.nodeId === node.id);
  assert.deepEqual(diagnostics.map(issue => issue.message), problems);
  assert.match(explorationProblems(maps, { ...node, sceneId: 'missing' }).join(' '), /所属的场景已不存在/);
  const removed = removeSceneObject(maps, 'street', 'street_gate');
  assert.deepEqual(removed.scenes[1].objects, []);
});

test('无移动对象和未连接后续的草稿允许继续布置，出口物体及其继承的触发属性受保护', () => {
  const { project, node, sceneId, triggerVariableId } = fixture();
  delete node.exits[0].target;
  const empty = removeSceneObject(project, sceneId, 'hero');
  const draft = updateSceneObject(empty, sceneId, 'gate', { x: 200 });
  assert.equal(projectSchema.safeParse(draft).success, true);
  const problems = explorationProblems(draft, node).join(' ');
  assert.match(problems, /可移动的根对象/);
  assert.match(problems, /尚未连接后续剧情/);
  const before = structuredClone(draft);
  const protectedExit = /自由探索.*出口.*走出庭院/;
  assert.throws(() => removeSceneObject(draft, sceneId, 'gate'), protectedExit);
  assert.throws(() => updateSceneObject(draft, sceneId, 'gate', { overrides: { collision: 'none' } }), protectedExit);
  assert.throws(() => updateScenePrefab(draft, 'gate_prefab', { traits: { collision: 'solid' } }), protectedExit);
  const detached = detachSceneObjectPrefab(draft, sceneId, 'gate');
  assert.throws(() => resetSceneObjectOverrides(detached, sceneId, 'gate', 'collision'), protectedExit);
  assert.throws(() => resetSceneObjectOverrides(detached, sceneId, 'gate'), protectedExit);
  const local = updateSceneObject(draft, sceneId, 'gate', { overrides: { collision: 'trigger', triggerVariableId } });
  const independent = updateScenePrefab(local, 'gate_prefab', { traits: { collision: 'none' } });
  assert.throws(() => resetSceneObjectOverrides(independent, sceneId, 'gate'), protectedExit);
  assert.deepEqual(draft, before);
  node.exits = [];
  const removed = removeSceneObject(draft, sceneId, 'gate');
  assert.deepEqual(removed.scenes[0].objects, []);
});

test('超量出口与无效对象标识在格式读取时指向自由探索出口', () => {
  const { project, node } = fixture();
  const [exit] = node.exits;
  for (const exits of [[{ ...exit, objectId: 'bad id' }], Array.from({ length: 33 }, () => exit)]) {
    const parsed = projectSchema.safeParse({ ...project, nodes: [{ ...node, exits }] });
    assert.ok(!parsed.success);
    assert.throws(() => checkProjectFormatError(parsed.error), /自由探索出口/);
  }
});
