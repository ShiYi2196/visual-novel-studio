import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { storyObjectsFixture } from '../scripts/lib/story-objects-fixture';
import { createBlueprintGraph } from '../src/core/blueprint';
import { advanceComponentRuntimeTimers, componentRuntimeLease, finishComponentRuntimeTimer, type ComponentRuntimeSnapshot } from '../src/core/component-v2-state';
import { linePreviewSnapshot, storyObjectTrace } from '../src/core/line-preview';
import { createProject, projectSchema } from '../src/core/model';
import { createRuntimeComponentExecutor } from '../src/core/runtime-component-transaction';
import { attachStoryObjectBlueprint, removeStoryObjectComponent, retargetStoryObject } from '../src/core/story-object-authoring';
import { createStoryObjectLink, storyObjectLinks, storyObjectLinkVariables, type StoryObjectLinkRequest } from '../src/core/story-object-link';
import { storyObjectKey } from '../src/core/story-object-schema';
import { StoryObjectTraceRecorder } from '../src/core/story-object-trace';
import { validateProject } from '../src/core/validate';
import { createVisualObject } from '../src/core/visual-object';
import { parseProject } from '../src/desktop/project-store';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { compileGodotStory } from '../src/runtime/godot-story';

function fixture() {
  const project = createProject('对象联动');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const paper = createVisualObject('text');
  paper.persistent = true;
  paper.text = '请收好这封信';
  passage.lines = [
    { id: 'first', text: '收到信件', actions: [paper, { kind: 'pause', seconds: 1.25 }] },
    { id: 'last', text: '收起信纸', actions: [{ kind: 'hideVisual', instanceId: paper.instanceId }] },
  ];
  const request: StoryObjectLinkRequest = {
    sender: { kind: 'visual', instanceId: paper.instanceId }, receiver: { kind: 'scene', sceneId: passage.sceneId },
    event: 'show', operation: 'increment', name: '信件:到达',
  };
  return { project, passage, request };
}

test('一次创建双向可定位的两张普通蓝图，保存恢复和撤销重做均完整', () => {
  const { project, request, passage } = fixture();
  const before = structuredClone(project);
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  history.commit('创建对象联动', draft => { createStoryObjectLink(draft, request); }, { separate: true });
  const saved = parseProject(JSON.parse(JSON.stringify(history.project))).project;
  assert.equal(saved.blueprints.length, 2);
  assert.equal(saved.variables.length, 1);
  assert.equal(saved.storyObjects?.length, 2);
  const [outgoing] = storyObjectLinks(saved, request.sender), [incoming] = storyObjectLinks(saved, request.receiver);
  assert.equal(outgoing.name, request.name);
  assert.equal(outgoing.direction, 'send');
  assert.equal(incoming.direction, 'receive');
  assert.equal(incoming.peers[0].mountId, outgoing.mountId);
  assert.equal(outgoing.peers[0].mountId, incoming.mountId);
  assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(compileGodotStory(saved, {}, 'links').diagnostics, []);
  const selection = { nodeId: passage.id, lineId: 'last' };
  const trace = storyObjectTrace(saved, selection, outgoing.peers[0].objectId)!;
  assert.equal(trace.incomplete, false);
  assert.equal(trace.records.length, 1);
  assert.equal(trace.records[0].sourceHostId, incoming.peers[0].objectId);
  assert.equal(trace.records[0].changes[0].after, '1');
  history.undo();
  assert.deepEqual(history.project, before);
  history.redo();
  assert.deepEqual(history.project.storyObjects, saved.storyObjects);
  assert.equal(history.project.blueprints.length, 2);
});

test('定时发送、进入打开、离开关闭可以在同一对宿主分别工作，名字不串用', () => {
  const { project, passage, request } = fixture();
  delete request.name;
  const first = createStoryObjectLink(project, request);
  const again = createStoryObjectLink(project, request);
  const pulse = createStoryObjectLink(project, { ...request, event: 'timer', intervalSeconds: .5 });
  const flag = createStoryObjectLink(project, { ...request, operation: 'enable' });
  const exit = createStoryObjectLink(project, { ...request, operation: 'disable', event: 'hide', variableId: flag.variableId });
  assert.equal(new Set([first, again, pulse, flag, exit].map(link => link.name)).size, 5);
  assert.equal(project.variables.length, 4);
  const preview = (lineId: string) => linePreviewSnapshot(project, { nodeId: passage.id, lineId }).context;
  const start = preview('first'), end = preview('last');
  assert.equal(start.incomplete, false);
  assert.equal(end.incomplete, false);
  assert.deepEqual([first, again, pulse, flag].map(link => start.variables[link.variableId]), [1, 1, 2, true]);
  assert.deepEqual([first, again, pulse, flag].map(link => end.variables[link.variableId]), [1, 1, 2, false]);
  assert.equal(storyObjectLinks(project, request.sender).length, 5);
  assert.ok(storyObjectLinks(project, request.receiver).every(link => link.peers.length === 1));
  removeStoryObjectComponent(project, exit.receiver.object.id, exit.receiver.behavior.id);
  assert.deepEqual(storyObjectLinks(project, request.sender).find(link => link.name === exit.name)?.peers, []);
  assert.equal(project.blueprints.length, 10);
});

test('更换已删除的发送目标保留授权、参数、双向定位和接收动作', () => {
  const { project, passage, request } = fixture();
  const link = createStoryObjectLink(project, request);
  const prior = structuredClone(link.sender.object.components);
  const replacement = createVisualObject('text');
  replacement.text = '补发的信';
  passage.lines[0].actions = [replacement];
  passage.lines[1].actions = [];
  assert.ok(validateProject(project).some(issue => issue.storyObjectId === link.sender.object.id));
  const before = structuredClone(project);
  assert.throws(() => retargetStoryObject(project, link.sender.object.id, request.receiver), /已有在场组件/);
  assert.deepEqual(project, before);
  const target = { kind: 'visual', instanceId: replacement.instanceId } as const;
  retargetStoryObject(project, link.sender.object.id, target);
  const saved = parseProject(JSON.parse(JSON.stringify(project))).project;
  const moved = saved.storyObjects!.find(object => storyObjectKey(object.target) === storyObjectKey(target))!;
  assert.deepEqual(moved.components, prior);
  assert.deepEqual(storyObjectLinks(saved, request.sender), []);
  assert.equal(storyObjectLinks(saved, target)[0].peers[0].mountId, link.receiver.behavior.id);
  assert.equal(storyObjectLinks(saved, request.receiver)[0].peers[0].objectId, moved.id);
  assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
  assert.equal(linePreviewSnapshot(saved, { nodeId: passage.id, lineId: 'first' }).context.variables[link.variableId], 1);
});

test('拒绝错误时机、参数、同名消息、失效接收方和超限挂载，未留下半套组件', () => {
  const { project, request } = fixture();
  const link = createStoryObjectLink(project, request);
  project.variables.push({ id: 'local', name: '本机', type: 'number', persistent: true, initial: 0 });
  assert.deepEqual(storyObjectLinkVariables(project, 'increment').map(variable => variable.id), [link.variableId]);
  const reject = (changes: Partial<StoryObjectLinkRequest>, problem: RegExp) => {
    const before = structuredClone(project);
    assert.throws(() => createStoryObjectLink(project, { ...request, name: undefined, ...changes }), problem);
    assert.deepEqual(project, before);
  };
  reject({ receiver: request.sender }, /另一个对象/);
  reject({ receiver: { kind: 'visual', instanceId: 'removed' } }, /不存在/);
  reject({ event: 'timer', intervalSeconds: Number.NaN }, /定时间隔/);
  reject({ event: 'timer', intervalSeconds: 0 }, /定时间隔/);
  reject({ name: link.name }, /已经使用/);
  reject({ name: '错误 消息' }, /消息名/);
  reject({ variableId: 'local' }, /普通剧情参数/);
  reject({ variableId: link.variableId, operation: 'enable' }, /类型不匹配/);
  for (let count = 1; count < 32; count++) attachStoryObjectBlueprint(project, request.receiver, link.receiver.graph.id);
  reject({}, /数量已达上限/);
  while (project.blueprints.length < 255) project.blueprints.push(createBlueprintGraph('function', `逻辑${project.blueprints.length}`));
  reject({}, /两张蓝图/);
});

class SnapshotRecorder extends StoryObjectTraceRecorder {
  snapshot?: ComponentRuntimeSnapshot;

  override finish(snapshot: ComponentRuntimeSnapshot | undefined, incomplete: boolean, routeNote: string) {
    this.snapshot = snapshot;
    return super.finish(snapshot, incomplete, routeNote);
  }
}

test('《哀鸿》同一条消息由两个场景分别订阅，仅在场的场景计数，组件快照恢复后不重发', () => {
  const template = readFileSync(new URL('../resources/templates/aihong/project.vns.json', import.meta.url), 'utf8');
  const project = storyObjectsFixture(projectSchema.parse(JSON.parse(template)));
  const sender = { kind: 'actor', characterId: 'ai_voice_wangsheng' } as const;
  const link = createStoryObjectLink(project, { sender, receiver: { kind: 'scene', sceneId: project.scenes[0].id }, event: 'show', operation: 'increment' });
  project.variables.push({ id: 'visits', name: '庭院来访', type: 'number', initial: 0, persistent: false });
  const other = attachStoryObjectBlueprint(project, { kind: 'scene', sceneId: 'courtyard' }, link.receiver.graph.id);
  other.behavior.inputs.result = { source: 'variable', variableId: 'visits', access: 'readWrite' };
  assert.equal(storyObjectLinks(project, sender).find(item => item.name === link.name)?.peers.length, 2);
  const { book, diagnostics } = compileGodotStory(project, {}, 'scene-links');
  assert.deepEqual(diagnostics, []);
  const receivers = book.componentHost?.instances.filter(instance => instance.graphId === link.receiver.graph.id);
  assert.deepEqual(receivers?.map(instance => [instance.target, instance.fields.result.id, instance.events.map(event => event.message)]), [
    [link.receiver.object.target, link.variableId, [link.name]],
    [other.object.target, 'visits', [link.name]],
  ]);

  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const recorder = new SnapshotRecorder(project, link.receiver.object);
  const { context, routeNote } = linePreviewSnapshot(project, { nodeId: passage.id, lineId: 'banquet' }, undefined, false, recorder);
  const trace = context.storyObjects?.traceResult(context.incomplete, routeNote);
  assert.ok(trace && !trace.incomplete && recorder.snapshot);
  const received = trace.records.filter(record => record.mountId === link.receiver.behavior.id);
  assert.deepEqual(received.map(record => [record.message, record.sourceHostId]), [[link.name, link.sender.object.id]]);
  assert.deepEqual([context.variables[link.variableId], context.variables.visits], [1, 0]);

  const saved = { snapshot: recorder.snapshot, variables: context.variables };
  const restored: typeof saved = JSON.parse(JSON.stringify(saved));
  const active = Object.values(restored.snapshot.instances).filter(instance => instance.active).map(instance => instance.identity.mountId);
  assert.ok(active.includes(link.sender.behavior.id));
  assert.ok(active.includes(link.receiver.behavior.id));
  assert.ok(!active.includes(other.behavior.id));
  assert.deepEqual(restored.snapshot.messages, []);
  const executor = createRuntimeComponentExecutor(project);
  assert.deepEqual(executor.problems, []);
  const tick = advanceComponentRuntimeTimers(restored.snapshot, .5, () => true);
  let snapshot = tick.snapshot;
  for (const { identity, eventId, count, elapsed } of tick.deliveries) {
    const lease = componentRuntimeLease(snapshot, identity);
    assert.ok(lease);
    const result = executor.execute({ snapshot, lease, eventId, payload: { count, elapsed }, getVariable: id => restored.variables[id] });
    Object.assign(restored.variables, result.variables);
    snapshot = finishComponentRuntimeTimer(result.snapshot, lease, eventId);
  }
  assert.equal(restored.variables.current_first, Number(saved.variables.current_first) + 1);
  assert.equal(snapshot.messageSerial, saved.snapshot.messageSerial);
  assert.deepEqual(snapshot.messages, []);
  assert.deepEqual([restored.variables[link.variableId], restored.variables.visits], [1, 0]);

  for (const [nodeId, lineId, banquet, courtyard] of [
    [passage.id, 'reflection', 1, 0], [passage.id, 'return_once', 2, 0],
    ['after_banquet', 'courtyard_first', 2, 0], ['after_banquet', 'courtyard_last', 2, 1],
  ] as const) {
    const preview = linePreviewSnapshot(project, { nodeId, lineId });
    assert.equal(preview.line?.id, lineId);
    assert.equal(preview.context.incomplete, false, lineId);
    assert.deepEqual([preview.context.variables[link.variableId], preview.context.variables.visits], [banquet, courtyard], lineId);
  }
});
