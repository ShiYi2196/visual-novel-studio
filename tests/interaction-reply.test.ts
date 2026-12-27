import assert from 'node:assert/strict';
import test from 'node:test';
import { insertCreatorInteraction } from '../src/core/creator-interaction';
import { insertInteractionBlueprint, separateInteractionBlueprint } from '../src/core/interaction-blueprint';
import { applyInteractionReply, readInteractionReply } from '../src/core/interaction-reply';
import { createProject, newNode, projectSchema, type Project } from '../src/core/model';
import { previewInteractionStart } from '../src/core/preview-origin';
import { createStoryGroup } from '../src/core/story-groups';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { compileGodotStory } from '../src/runtime/godot-story';

function fixture() {
  const project = createProject('书房');
  const opening = project.nodes.find(node => node.kind === 'passage')!;
  const interactionId = insertCreatorInteraction(project, opening.id);
  const inspect = project.nodes.find(node => node.id === interactionId);
  assert.ok(inspect?.kind === 'interaction');
  const [read, talk] = inspect.hotspots;
  const reply = project.nodes.find(node => node.id === read.target);
  assert.ok(reply?.kind === 'passage');
  project.characters.push({ id: 'guide', name: '引路人', color: '#72adbc', expressions: [] });
  const plan = (snapshot: Project = project) => {
    const result = readInteractionReply(snapshot, interactionId, read.id);
    assert.ok(typeof result !== 'string', String(result));
    return result;
  };
  return { project, inspect, opening, read, talk, reply, plan };
}

test('编辑现有点击回应保留身份和局部样式，可在返回调查与继续原剧情之间切换', () => {
  const { project, inspect, opening, read, reply, plan } = fixture();
  reply.lines[0].textSpans = [{ start: 0, end: 1, style: { bold: true } }];
  const lineId = reply.lines[0].id;
  const count = project.nodes.length;
  const target = read.target;
  assert.equal(plan().initial.route, 'continue');
  assert.equal(applyInteractionReply(project, plan(), { text: '我找到了。', speakerId: 'guide', route: 'return' }), target);
  assert.equal(read.target, target);
  assert.equal(reply.next, inspect.id);
  assert.equal(reply.lines[0].id, lineId);
  assert.equal(reply.lines[0].speakerId, 'guide');
  assert.equal(reply.lines[0].textSpans?.[0]?.style.bold, true);
  assert.equal(previewInteractionStart(project, inspect.id)?.start.entryId, opening.id);
  assert.equal(plan().initial.route, 'return');
  applyInteractionReply(project, plan(), { text: '信封没有署名。', route: 'continue' });
  assert.equal(reply.next, inspect.cancel);
  assert.equal(Object.hasOwn(reply.lines[0], 'speakerId'), false);
  assert.equal(project.nodes.length, count);
});

test('未连线区域添加回应继承剧情组、条件和过渡，保存与剧本文本往返后可撤销重做', () => {
  const { project, inspect, read, plan } = fixture();
  const group = createStoryGroup(project, { name: '书房调查', sceneId: inspect.sceneId, nodeIds: [inspect.id], groupIds: [] });
  delete read.target;
  read.name = '书柜，\n@#【】';
  read.characterId = 'guide';
  inspect.transitions = { [read.id]: { mode: 'dissolve', duration: .3 } };
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  let replyId = '';
  history.commit('添加点击回应', draft => {
    replyId = applyInteractionReply(draft, plan(), { text: '书柜里有封信。', speakerId: 'guide', route: 'return' });
  }, { separate: true });
  const changed = history.project;
  const edited = plan(changed);
  assert.equal(edited.reply?.id, replyId);
  assert.equal(edited.reply?.name, '书柜 · 点击回应');
  assert.equal(edited.reply?.next, inspect.id);
  assert.equal(edited.reply?.lines[0].text, '书柜里有封信。');
  assert.equal(edited.reply?.lines[0].speakerId, 'guide');
  assert.ok(changed.storyGroups?.find(item => item.id === group.id)?.nodeIds.includes(replyId));
  const source = changed.nodes.find(node => node.id === inspect.id);
  assert.ok(source?.kind === 'interaction');
  assert.deepEqual(source.transitions, inspect.transitions);
  assert.deepEqual(source.hotspots[0], { ...read, target: replyId });
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(changed)));
  const valid = saved.nodes.find(node => node.id === inspect.id);
  assert.ok(valid?.kind === 'interaction');
  valid.hotspots[0].name = '书柜';
  const parsed = applyTextScript(saved, projectToText(saved));
  assert.deepEqual(parsed.issues, []);
  assert.equal(plan(parsed.project).reply?.id, replyId);
  assert.equal(plan(parsed.project).reply?.next, inspect.id);
  history.undo();
  assert.equal(history.project, project);
  assert.equal(history.canUndo, false);
  history.redo();
  assert.equal(history.project, changed);
});

test('点击蓝图后显示回应再返回调查，保留开关和原后文，Godot 从开场还原', () => {
  const { project, inspect, opening, read, reply, plan } = fixture();
  const created = insertInteractionBlueprint(project, { nodeId: inspect.id, hotspotId: read.id, expectedTarget: read.target,
    starter: { kind: 'flag', name: '已读', value: true }, once: {} });
  const original = structuredClone(read);
  assert.equal(plan().call?.id, created.nodeId);
  applyInteractionReply(project, plan(), { text: '纸上只有四个字。', route: 'return' });
  assert.deepEqual(read, original);
  assert.equal(plan().call?.next, reply.id);
  const restored = applyTextScript(project, projectToText(project));
  assert.deepEqual(restored.issues, []);
  assert.deepEqual(validateProject(restored.project).filter(issue => issue.severity === 'error'), []);
  const start = previewInteractionStart(restored.project, inspect.id)!.start;
  assert.equal(start.entryId, opening.id);
  const { book, diagnostics } = compileGodotStory(restored.project, start, 'reply-test');
  assert.deepEqual(diagnostics, []);
  assert.equal(book.nodes[created.nodeId]?.next, reply.id);
  assert.equal(book.nodes[reply.id]?.next, inspect.id);
  assert.equal(book.nodes[inspect.id]?.cancel, inspect.cancel);
});

test('多入口共用回应只在本区域前插入一句，不覆盖原剧情，也不能跳过原后文', () => {
  const { project, inspect, read, talk, reply, plan } = fixture();
  talk.target = reply.id;
  const original = structuredClone(reply);
  assert.equal(plan().reply, undefined);
  assert.equal(plan().canReturn, false);
  assert.throws(() => applyInteractionReply(project, plan(), { text: '再看看。', route: 'return' }), /去向/);
  const id = applyInteractionReply(project, plan(), { text: '我想起一件事。', route: 'continue' });
  assert.equal(read.target, id);
  assert.equal(plan().reply?.next, original.id);
  assert.deepEqual(reply, original);
  assert.equal(talk.target, reply.id);
  assert.equal(plan().canReturn, false);
  assert.equal(inspect.cancel, reply.next);
});

test('共用蓝图先分离，复杂原段落与蓝图资源不被改写', () => {
  const { project, inspect, read, talk, reply, plan } = fixture();
  reply.lines[0].actions.push({ kind: 'pause', seconds: 1 });
  const request = { nodeId: inspect.id, hotspotId: read.id, expectedTarget: read.target };
  const created = insertInteractionBlueprint(project, request);
  const call = plan().call!;
  const original = structuredClone(call);
  talk.target = created.nodeId;
  assert.match(String(readInteractionReply(project, inspect.id, read.id)), /单独设置/);
  const copyId = separateInteractionBlueprint(project, { ...request, expectedTarget: call.id, expected: call });
  assert.equal(plan().reply, undefined);
  const added = applyInteractionReply(project, plan(), { text: '先听听。', route: 'continue' });
  assert.equal(read.target, copyId);
  assert.equal(plan().call?.next, added);
  assert.equal(plan().reply?.next, reply.id);
  assert.equal(talk.target, original.id);
  assert.deepEqual(call, original);
  assert.equal(project.blueprints.length, 1);
});

test('过期草稿、不可用说话人、非法文字、改变的取消出口和控制范围不会改动项目', () => {
  const { project, inspect, read, reply, plan } = fixture();
  const before = plan();
  const valid = { text: '回应。', route: 'continue' } as const;
  reply.lines[0].text = '先前修改。';
  const latest = plan();
  const unchanged = structuredClone(project);
  assert.throws(() => applyInteractionReply(project, before, valid), /已改变/);
  for (const text of ['', ' ', '跨\n行', '\0']) assert.throws(() => applyInteractionReply(project, latest, { ...valid, text }), /一句/);
  assert.throws(() => applyInteractionReply(project, latest, { ...valid, speakerId: 'missing' }), /说话人/);
  assert.deepEqual(project, unchanged);
  delete inspect.cancel;
  assert.throws(() => applyInteractionReply(project, latest, valid), /已改变/);
  delete read.target;
  assert.equal(plan().initial.route, 'return');
  assert.equal(plan().continuation, undefined);
  assert.throws(() => applyInteractionReply(project, plan(), valid), /去向/);
  const condition = newNode('condition', inspect.sceneId);
  assert.ok(condition.kind === 'condition');
  condition.textBlock = { kind: 'if', syntax: 'chinese', endId: reply.id, branches: [{ entryId: inspect.id, tailId: inspect.id }] };
  project.nodes.unshift(condition);
  assert.match(String(readInteractionReply(project, inspect.id, read.id)), /控制块/);
});
