import { validateProject } from '../src/core/validate';
import assert from 'node:assert/strict';
import test from 'node:test';
import { godotComponentsFixture } from '../scripts/lib/godot-components-fixture';
import { blueprintNodeDefaults } from '../src/core/blueprint';
import { createProject } from '../src/core/model';
import { createParameterProgress } from '../src/core/parameter-hud';
import { attachStoryObjectBlueprint, createStoryObjectBlueprint } from '../src/core/story-object-authoring';
import { createStoryObjectLink } from '../src/core/story-object-link';
import { storyObjectBehaviorDispatch } from '../src/core/story-objects';
import { createVisualObject } from '../src/core/visual-object';

function fixture() {
  const project = godotComponentsFixture();
  const stage = project.scenes[0];
  const note = createVisualObject('text');
  note.instanceId = 'story_note';
  stage.entryActions = [note];
  const counter = project.gameRuntime!.objects.find(host => host.id === 'host_a')!.components[0].behavior!;
  const receiver = project.gameRuntime!.objects.find(host => host.id === 'host_listener')!.components[0].behavior!;
  const scene = attachStoryObjectBlueprint(project, { kind: 'scene', sceneId: stage.id }, receiver.graphId);
  scene.behavior.inputs = structuredClone(receiver.inputs);
  scene.object.id = 'hall';
  const prop = attachStoryObjectBlueprint(project, { kind: 'visual', instanceId: note.instanceId }, counter.graphId);
  prop.object.id = 'note';
  prop.behavior.id = 'note_counter';
  prop.behavior.inputs = structuredClone(counter.inputs);
  const local = attachStoryObjectBlueprint(project, prop.object.target, receiver.graphId);
  local.behavior.inputs = structuredClone(receiver.inputs);
  return project;
}

test('在场校验允许同一蓝图可同时挂到常驻和在场对象', () => {
  const project = fixture();
  assert.deepEqual(storyObjectBehaviorDispatch(project).problems, []);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
});

test('在场计时器不依赖常驻宿主，无挂载工程省略剧情运行文件', () => {
  const project = createProject();
  const timer = createStoryObjectBlueprint(project, { kind: 'scene', sceneId: project.scenes[0].id }, 'timer');
  const disabled = attachStoryObjectBlueprint(project, timer.object.target, timer.graph.id);
  disabled.behavior.enabled = false;
  disabled.behavior.inputs = structuredClone(timer.behavior.inputs);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
});

test('庭院在场开关按挂载 ID 绑定同一参数的进入和离开事件', () => {
  const project = createProject();
  const gate = createStoryObjectBlueprint(project, { kind: 'scene', sceneId: project.scenes[0].id }, 'presence');
  assert.ok(gate.variableId);
  const entries = [...storyObjectBehaviorDispatch(project).entries.values()].flat().filter(entry => entry.behavior.id === gate.behavior.id);
  assert.deepEqual(entries.map(entry => entry.behavior.event).sort(), ['hide', 'show']);
});

test('在场联动将进入、定时和离开编译为无载荷消息，接收场景只写授权参数', () => {
  const project = fixture();
  const sender = project.storyObjects!.find(object => object.id === 'note')!.target;
  const receiver = project.storyObjects!.find(object => object.id === 'hall')!.target;
  const arrival = createStoryObjectLink(project, { sender, receiver, event: 'show', operation: 'increment' });
  const pulse = createStoryObjectLink(project, { sender, receiver, event: 'timer', intervalSeconds: .25, operation: 'enable' });
  const departure = createStoryObjectLink(project, { sender, receiver, event: 'hide', operation: 'disable', variableId: pulse.variableId });
  assert.equal(departure.variableId, pulse.variableId);
  assert.equal(new Set([arrival.name, pulse.name, departure.name]).size, 3);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const bindings = [...storyObjectBehaviorDispatch(project).entries.values()].flat();
  for (const [event, link] of [['show', arrival], ['timer', pulse], ['hide', departure]] as const) {
    const sent = bindings.find(binding => binding.host.id === 'note' && binding.behavior.id === link.sender.behavior.id);
    const received = bindings.find(binding => binding.host.id === 'hall' && binding.behavior.id === link.receiver.behavior.id);
    assert.ok(sent && received, link.name);
    assert.equal(sent.behavior.event, event);
    if (event === 'timer') assert.equal(sent.intervalSeconds, .25);
    assert.equal(received.behavior.event, 'message');
    assert.equal(received.message, link.name);
    for (const { graph } of [sent, received]) {
      assert.ok(graph.componentDefinition?.messages?.some(message => message.name === link.name && message.payloadType === undefined), graph.name);
    }
    const parameter = project.variables.find(variable => variable.id === link.variableId);
    assert.ok(parameter && !parameter.source && !parameter.persistent);
    assert.equal(parameter.type, event === 'show' ? 'number' : 'boolean');
    const grants = received.graph.componentDefinition?.capabilities?.variables;
    assert.ok(grants && grants.length === 1 && grants[0].access === 'readWrite');
    const field = grants[0].fieldId;
    assert.deepEqual(received.behavior.inputs[field], { source: 'variable', variableId: link.variableId, access: 'readWrite' });
  }
});

test('生成前拒绝点击、页面和小游戏操作', () => {
  for (const kind of ['click', 'showUiPage', 'getCurrentStageObject'] as const) {
    const project = createProject();
    const { graph } = createStoryObjectBlueprint(project, { kind: 'scene', sceneId: project.scenes[0].id }, 'blueprint');
    if (kind === 'click') graph.componentDefinition = { version: 2, events: [{ event: 'click', id: 'tap', entryNodeId: graph.nodes[0].id }] };
    else graph.nodes.push(blueprintNodeDefaults(kind));
    assert.ok(validateProject(project).some(issue => issue.code === 'storyObject.component'), kind);
  }
});

test('常驻进度条单向跟随在场参数，按范围限幅、减去下限并归一化', () => {
  const project = fixture();
  const counter = project.storyObjects!.find(object => object.id === 'note')!.components.find(mount => mount.id === 'note_counter')!;
  counter.inputs.seed = { source: 'constant', value: 1 };
  const progress = createParameterProgress(project, 'value_a', { min: 0, max: 2 });
  const shifted = createParameterProgress(project, 'value_b', { min: 8, max: 12 });
  assert.equal(shifted.pageId, progress.pageId);
});
