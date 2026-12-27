import assert from 'node:assert/strict';
import test from 'node:test';
import { addStageHotspot, connectStageHotspot, hotspotLimit, removeStageHotspot, renameStageHotspot, type InteractionNode } from '../src/core/interaction-stage-edit';
import { createProject, newNode, type Project } from '../src/core/model';
import { currentScriptText } from '../src/core/script-text';
import { stageEditedProject } from '../src/core/stage-edit';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { drawnHotspotRect, sameHotspotRect, transformHotspot } from '../src/renderer/interaction-stage-geometry';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';

const rect = { x: .25, y: .125, width: .25, height: .5 };

function fixture() {
  const project = createProject('互动舞台');
  const passage = project.nodes.find(item => item.kind === 'passage');
  const ending = project.nodes.find(item => item.kind === 'end');
  assert.ok(passage && ending);
  const node = newNode('interaction', passage.sceneId);
  assert.ok(node.kind === 'interaction');
  node.id = 'inspect_room';
  node.name = '查看房间';
  passage.lines[0].text = '门外有声音。';
  passage.next = node.id;
  project.characters.push({ id: 'lin', name: '阿林', color: '#123456', expressions: [] });
  node.hotspots = [
    { ...rect, id: 'door', name: '木门', characterId: 'lin', condition: { kind: 'all', conditions: [] }, target: ending.id },
    { ...rect, x: .625, id: 'book', name: '书架', target: passage.id },
  ];
  node.cancel = ending.id;
  node.transitions = { door: { mode: 'dissolve', duration: .4 }, book: { mode: 'none' }, cancel: { mode: 'none' } };
  project.nodes.splice(project.nodes.indexOf(ending), 0, node);
  project.scriptText = currentScriptText(projectToText(project));
  return { project, node, passage, ending };
}

function interaction(project: Project) {
  const node = project.nodes.find(item => item.kind === 'interaction');
  assert.ok(node);
  return node;
}

function stageEdit(project: Project, edit: (draft: Project, node: InteractionNode) => void) {
  const result = stageEditedProject(project, draft => edit(draft, interaction(draft)));
  assert.ok(result, '舞台改动应通过文本剧本回读');
  return result.project;
}

test('画布按实际演出区域归一化，反向拖框和拖出画面均限制在区域内', () => {
  const bounds = { width: 400, height: 200 };
  const start = { x: 100, y: 25 };
  const end = { x: 200, y: 125 };
  assert.deepEqual(drawnHotspotRect(start, end, bounds), rect);
  assert.deepEqual(drawnHotspotRect(end, start, bounds), rect);
  assert.deepEqual(drawnHotspotRect(start, { x: -70, y: 900 }, bounds), { x: 0, y: .125, width: .25, height: .875 });
  assert.deepEqual(drawnHotspotRect(end, { x: 700, y: -50 }, bounds), { x: .5, y: 0, width: .5, height: .625 });
});

test('单击、手抖、过细或不可见的框不创建区域', () => {
  const bounds = { width: 1000, height: 200 };
  const start = { x: 100, y: 20 };
  for (const end of [start, { x: 109, y: 160 }, { x: 350, y: 23 }, { x: 150, y: Number.NaN }]) {
    assert.equal(drawnHotspotRect(start, end, bounds), undefined);
  }
  assert.equal(drawnHotspotRect(start, { x: 150, y: 50 }, { ...bounds, height: 0 }), undefined);
  assert.deepEqual(drawnHotspotRect(start, { x: 110, y: 24 }, bounds), { x: .1, y: .1, width: .01, height: .02 });
});

test('移动和缩放共用边界约束，预览不改写原区域', () => {
  const { node } = fixture();
  const original = node.hotspots[0];
  assert.ok(sameHotspotRect(original, transformHotspot(original, 'move', 0, 0)));
  assert.deepEqual(transformHotspot(original, 'move', 1, -1), { ...rect, x: .75, y: 0 });
  assert.deepEqual(transformHotspot(original, 'resize', 1, -1), { ...rect, width: .75, height: .01 });
  assert.ok(sameHotspotRect(original, rect));
});

test('新增热点使用独立 ID，重名时顺延，达到上限或只剩一个时保护原有数据', () => {
  const { project, node } = fixture();
  node.hotspots[1].name = '互动区域 3';
  addStageHotspot(node, 'letter', rect);
  assert.deepEqual(node.hotspots.at(-1), { ...rect, id: 'letter', name: '互动区域 4' });
  addStageHotspot(node, 'letter', rect);
  assert.equal(node.hotspots.length, 3);
  for (let index = 3; index <= hotspotLimit; index++) addStageHotspot(node, `extra_${index}`, rect);
  assert.equal(node.hotspots.length, hotspotLimit);
  node.hotspots.length = 1;
  const before = structuredClone(node);
  removeStageHotspot(project, node, 'door');
  assert.deepEqual(node, before);
});

test('断开、重选和直接替换只修改指定热点的目标，保留过渡和周围剧本', () => {
  const { project, node, passage, ending } = fixture();
  const original = node.hotspots[0];
  const detached = stageEdit(project, (draft, target) => connectStageHotspot(draft, target, original));
  const disconnected = interaction(detached).hotspots[0];
  assert.equal(disconnected.target, undefined);
  assert.deepEqual({ ...disconnected, target: ending.id }, original);
  const reconnected = stageEdit(detached, (draft, target) => connectStageHotspot(draft, target, disconnected, passage.id));
  const updated = interaction(reconnected).hotspots[0];
  assert.deepEqual(updated, { ...original, target: passage.id });
  const restored = stageEdit(reconnected, (draft, target) => connectStageHotspot(draft, target, updated, ending.id));
  assert.deepEqual(interaction(restored).hotspots[0], original);
  for (const edited of [detached, reconnected, restored]) {
    assert.deepEqual(interaction(edited).transitions, node.transitions);
    assert.deepEqual(interaction(edited).hotspots[1], node.hotspots[1]);
    assert.equal(edited.scriptText?.content, project.scriptText?.content);
  }
});

test('改名按稳定出口更新文本引用，处理手写名称、参数别名、标点和注释', () => {
  const { project, node } = fixture();
  project.scriptText!.content = project.scriptText!.content.replace(/^@连线过渡：.*【door】.*$/m, '@连线过渡：端口=木门，来源=查看房间，方式=叠化，时长=0.4 // 保留我的说明');
  const renamed = stageEdit(project, (draft, target) => renameStageHotspot(draft, target, node.hotspots[0], '  门，左侧  '));
  assert.deepEqual(interaction(renamed).hotspots[0], { ...node.hotspots[0], name: '门，左侧' });
  assert.deepEqual(interaction(renamed).transitions, node.transitions);
  assert.match(renamed.scriptText!.content, /端口="门，左侧【door】"，来源=查看房间，方式=叠化，时长=0\.4 \/\/ 保留我的说明/);
  assert.ok(renamed.scriptText!.content.includes('书架【book】'));
});

test('删除只清理被删出口的过渡及指令，单次撤销恢复热点、过渡和源文本', () => {
  const { project, node } = fixture();
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  history.commitPrepared('添加互动区域', before => stageEdit(before, (_draft, target) => addStageHotspot(target, 'letter', rect)), { separate: true });
  const added = history.project;
  assert.equal(interaction(added).hotspots.length, 3);
  history.commitPrepared('删除互动区域', before => stageEdit(before, (draft, target) => removeStageHotspot(draft, target, 'door')), { separate: true });
  const removed = history.project;
  assert.deepEqual(interaction(removed).hotspots.map(item => item.id), ['book', 'letter']);
  assert.deepEqual(interaction(removed).transitions, { book: node.transitions!.book, cancel: node.transitions!.cancel });
  assert.doesNotMatch(removed.scriptText!.content, /【door】/);
  const parsed = applyTextScript(removed, removed.scriptText!.content);
  assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(interaction(parsed.project).transitions, interaction(removed).transitions);
  history.undo();
  assert.equal(history.project, added);
  assert.deepEqual(interaction(history.project).transitions, node.transitions);
  history.undo();
  assert.equal(history.project, project);
  assert.equal(history.canUndo, false);
  history.redo();
  assert.equal(history.project, added);
});

test('空白名称、失效目标和过期编辑不覆盖当前值，也不影响同名区域', () => {
  const { project, node, passage } = fixture();
  const before = { ...node.hotspots[0] };
  node.hotspots[1].name = before.name;
  renameStageHotspot(project, node, before, '   ');
  connectStageHotspot(project, node, before, 'missing');
  assert.deepEqual(node.hotspots[0], before);
  node.hotspots[0].name = '新名称';
  node.hotspots[0].target = passage.id;
  const latest = structuredClone(project);
  renameStageHotspot(project, node, before, '过期名称');
  connectStageHotspot(project, node, before);
  removeStageHotspot(project, node, 'missing');
  assert.deepEqual(project, latest);
});
