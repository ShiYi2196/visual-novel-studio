import assert from 'node:assert/strict';
import test from 'node:test';
import { explorationProject } from '../scripts/lib/godot-exploration-fixture';
import { createProject, projectSchema, targets } from '../src/core/model';
import { explorationProjectFormat } from '../src/core/project-format';
import { removeSceneObject } from '../src/core/scene-world';
import { copyStoryModule, createStoryModule, insertStoryModule, removeStoryModule } from '../src/core/story-modules';
import { createStoryNode } from '../src/core/story-node-creation';
import { removeNodes } from '../src/renderer/editor';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';

test('在模块上下插入、复制和删除时同时维护排列与剧情连接', () => {
  const project = createProject('模块');
  const anchor = project.nodes.find(node => node.kind === 'passage')!;
  const oldNext = 'next' in anchor ? anchor.next : undefined;
  const sceneId = anchor.sceneId;
  const after = createStoryModule('standalone', sceneId);
  insertStoryModule(project, after, sceneId, anchor.id, 'below');
  assert.equal(targets(project.nodes.find(node => node.id === anchor.id)!)[0].target, after.id);
  assert.equal(targets(project.nodes.find(node => node.id === after.id)!)[0].target, oldNext);
  const before = copyStoryModule(after);
  insertStoryModule(project, before, sceneId, after.id, 'above');
  assert.notEqual(before.id, after.id);
  assert.ok(before.kind === 'passage' && after.kind === 'passage');
  assert.notEqual(before.lines[0].id, after.lines[0].id);
  assert.equal(project.nodes[project.nodes.findIndex(node => node.id === after.id) - 1].id, before.id);
  assert.equal(targets(project.nodes.find(node => node.id === anchor.id)!)[0].target, before.id);
  removeStoryModule(project, before.id);
  assert.equal(targets(project.nodes.find(node => node.id === anchor.id)!)[0].target, after.id);
  removeStoryModule(project, after.id);
  assert.equal(targets(project.nodes.find(node => node.id === anchor.id)!)[0].target, oldNext);
});

test('空小节可添加模块，复制内容互不修改，入口删除不留下悬空连接', () => {
  const project = createProject('模块');
  const module = createStoryModule('dialogue', project.scenes[0].id);
  project.nodes = []; project.entryId = module.id;
  insertStoryModule(project, module, module.sceneId);
  const copied = copyStoryModule(module);
  assert.ok(copied.kind === 'passage' && module.kind === 'passage');
  copied.lines[0].text = '副本';
  assert.equal(module.lines[0].text, '');
  insertStoryModule(project, copied, module.sceneId, module.id);
  removeStoryModule(project, module.id);
  assert.equal(project.entryId, copied.id);
  assert.equal(project.nodes.length, 1);
});

test('流程图和剧本新增自由探索随编辑提交升级格式，保留原路线和场景，支持撤销重做', () => {
  const project = createProject('开场');
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  const node = createStoryNode(project, project.scenes[0].id, 'exploration');
  assert.ok(node.kind === 'exploration');
  assert.deepEqual(node.exits, []);
  assert.equal(project.schemaVersion, 1);
  history.commit('添加剧情节点', draft => { draft.nodes.push(node); }, { separate: true });
  const added = history.getProject();
  assert.equal(added.schemaVersion, explorationProjectFormat);
  assert.equal(added.entryId, project.entryId);
  assert.deepEqual(added.nodes, [...project.nodes, node]);
  assert.deepEqual(added.scenes, project.scenes);
  history.undo();
  assert.equal(history.getProject(), project);
  history.redo();
  const stored = projectSchema.parse(JSON.parse(JSON.stringify(history.getProject())));
  assert.deepEqual(stored.nodes, added.nodes);
  assert.equal(stored.schemaVersion, explorationProjectFormat);
});

test('粘贴持续探索或指向别处的探索时，保留原入口、前驱和副本的出口', () => {
  const project = explorationProject('linked');
  const [start, sail] = project.nodes;
  assert.ok(start.kind === 'start' && sail.kind === 'exploration');
  const original = structuredClone(project.nodes);
  const empty = createStoryNode(project, sail.sceneId, 'exploration');
  project.nodes.push(empty);
  const above = copyStoryModule(empty);
  insertStoryModule(project, above, sail.sceneId, start.id, 'above');
  assert.equal(project.entryId, start.id);
  assert.deepEqual(targets(above), []);
  for (const placement of ['above', 'below'] as const) {
    const copy = copyStoryModule(sail);
    insertStoryModule(project, copy, sail.sceneId, placement === 'above' ? sail.id : start.id, placement);
    const pasted = project.nodes.find(item => item.id === copy.id)!;
    assert.deepEqual(targets(pasted).map(exit => exit.target), targets(sail).map(exit => exit.target));
    assert.deepEqual(project.nodes.filter(item => original.some(node => node.id === item.id)), original);
  }
});

test('剪切再粘贴探索时接回唯一后续，自身回路和过渡跟随副本端口', () => {
  const project = explorationProject('linked');
  const [start, sail] = project.nodes;
  assert.ok(start.kind === 'start' && sail.kind === 'exploration');
  sail.exits[0].target = sail.id;
  sail.transitions = { [sail.exits[0].id]: { mode: 'dissolve', duration: 0.3 } };
  const removed = removeStoryModule(project, sail.id);
  assert.equal(removed, true);
  assert.equal(targets(project.nodes[0])[0].target, 'walk');
  const copy = copyStoryModule(sail);
  assert.ok(copy.kind === 'exploration');
  insertStoryModule(project, copy, sail.sceneId, start.id, 'below');
  const stored = projectSchema.parse(project);
  assert.equal(targets(stored.nodes[0])[0].target, copy.id);
  assert.deepEqual(targets(stored.nodes[1]).map(exit => exit.target), [copy.id, 'walk']);
  assert.notEqual(copy.exits[0].id, sail.exits[0].id);
  assert.deepEqual(stored.nodes[1].transitions, { [copy.exits[0].id]: sail.transitions[sail.exits[0].id] });
});

test('带出口的探索跨小章节粘贴时先提示，避免把后续改接到失效触发区', () => {
  const project = explorationProject('linked');
  const before = structuredClone(project);
  const copy = copyStoryModule(project.nodes[1]);
  assert.throws(() => insertStoryModule(project, copy, 'island', 'walk', 'above'), /原小章节的触发区/);
  assert.deepEqual(project, before);
  assert.equal(copy.sceneId, 'bay');
});

test('剪切后移除触发区，再粘贴时保留剪切后接回的剧情', () => {
  const project = explorationProject('linked');
  const [start, sail] = project.nodes;
  assert.ok(sail.kind === 'exploration');
  sail.exits = sail.exits.slice(0, 1);
  const removed = removeStoryModule(project, sail.id);
  assert.equal(removed, true);
  const edited = removeSceneObject(project, sail.sceneId, sail.exits[0].objectId);
  const before = structuredClone(edited);
  const copy = copyStoryModule(sail);
  assert.throws(() => insertStoryModule(edited, copy, sail.sceneId, start.id), /直达码头.*触发区/);
  assert.deepEqual(edited, before);
  assert.equal(targets(edited.nodes[0])[0].target, 'legacy');
});

test('剧本和流程图删除有分歧的探索时保留全部接线，多个出口汇合后可以删除', () => {
  const project = explorationProject('linked');
  const before = structuredClone(project);
  assert.throws(() => removeStoryModule(project, 'sail'), /多个后续去向/);
  assert.throws(() => removeNodes(project, ['sail']), /多个后续去向/);
  assert.deepEqual(project, before);

  const sail = project.nodes[1];
  assert.ok(sail.kind === 'exploration');
  sail.exits[0].target = 'walk';
  const script = structuredClone(project);
  script.entryId = sail.id;
  const removed = removeStoryModule(script, sail.id);
  assert.equal(removed, true);
  assert.equal(script.entryId, 'walk');
  removeNodes(project, [sail.id]);
  assert.equal(targets(project.nodes[0])[0].target, 'walk');
  assert.deepEqual(script.nodes, project.nodes);
});

test('流程图批量删除连续探索按保留的剧情判断汇合，接回每个前驱的原端口', () => {
  const project = explorationProject('linked');
  const walk = project.nodes.find(node => node.id === 'walk');
  assert.ok(walk?.kind === 'exploration');
  walk.exits[0].target = 'legacy';
  removeNodes(project, ['sail', 'walk']);
  const stored = projectSchema.parse(project);
  assert.deepEqual(targets(stored.nodes[0]), [{ port: 'next', target: 'legacy' }]);
  assert.deepEqual(targets(stored.nodes.find(node => node.id === 'arrival')!), [{ port: 'next', target: 'legacy' }]);
});
