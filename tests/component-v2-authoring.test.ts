import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, type BlueprintGraph, type UiComponent } from '../src/core/model';
import { componentMessageRemovalProblem, inspectComponentFieldRemoval, removeComponentEvent, removeComponentField, removeComponentMessage, removeComponentState, renameComponentEventId, renameComponentMessage } from '../src/core/component-v2-authoring';
import { mutateProject } from '../src/core/project-mutation';

const component = (id: string, fields: Partial<UiComponent> = {}): UiComponent => ({ id, kind: 'panel', page: 'say', text: '', x: 0, y: 0, width: 1, height: 1, ...fields });

function definitionGraph(): BlueprintGraph {
  const graph = createBlueprintGraph('function', '倒计时组件');
  graph.id = 'countdown';
  graph.componentDefinition = {
    version: 2,
    events: [{ id: 'tick', event: 'timer', entryNodeId: graph.nodes[0].id, intervalSeconds: 1 }, { id: 'finished', event: 'message', entryNodeId: 'message_entry', message: 'finished' }],
    messages: [{ name: 'finished', payloadType: 'number' }],
    capabilities: { emits: ['finished'], receives: ['finished'] },
  };
  return graph;
}

function requireV2Definition(graph: BlueprintGraph) {
  const definition = graph.componentDefinition;
  if (definition?.version !== 2) throw new Error('Expected a second-version component definition.');
  return definition;
}

test('renaming a component event commits mounted source keys with the new identity', () => {
  const project = createProject('组件事件标识'), graph = definitionGraph();
  const host = component('host', { scriptBehaviors: [{ id: 'mount', graphId: graph.id, definition: true, version: 2, event: 'show', eventSources: { tick: 'button' }, inputs: {} }] });
  project.blueprints = [graph]; project.ui.components = [host];
  renameComponentEventId(project, graph.id, 'tick', 'pulse');
  assert.equal(graph.componentDefinition?.version, 2);
  assert.equal(graph.componentDefinition?.events?.[0].id, 'pulse');
  assert.deepEqual(host.scriptBehaviors?.[0].eventSources, { pulse: 'button' });
});

test('renaming a component message updates blueprint message references atomically', () => {
  const project = createProject('组件消息标识'), graph = definitionGraph();
  const definition = requireV2Definition(graph);
  const page = createBlueprintGraph('ui', '页面逻辑');
  page.id = 'page_logic'; page.uiPageId = 'ui:say';
  const send = blueprintNodeDefaults('sendComponentMessage'); send.properties.message = 'finished';
  const receive = blueprintNodeDefaults('eventComponentMessage'); receive.properties.message = 'finished';
  page.nodes.push(send, receive);
  project.blueprints = [graph, page];
  renameComponentMessage(project, graph.id, 'finished', 'timer_done');
  assert.equal(definition.messages?.[0].name, 'timer_done');
  assert.deepEqual(definition.capabilities?.emits, ['timer_done']);
  assert.deepEqual(definition.capabilities?.receives, ['timer_done']);
  assert.equal(definition.events?.[1].message, 'timer_done');
  assert.equal(send.properties.message, 'timer_done');
  assert.equal(receive.properties.message, 'timer_done');
});

test('message rename refuses a shared channel without mutating it', () => {
  const project = createProject('共享消息'), graph = definitionGraph(), other = definitionGraph();
  const definition = requireV2Definition(graph);
  other.id = 'other'; other.name = '其他组件';
  project.blueprints = [graph, other];
  assert.throws(() => renameComponentMessage(project, graph.id, 'finished', 'timer_done'), /其他组件定义中共用/);
  assert.equal(definition.messages?.[0].name, 'finished');
});

test('on removing an event and unused field, authored instances and callers are repaired in one draft', () => {
  const project = createProject('删除影响'), graph = definitionGraph();
  const definition = graph.componentDefinition;
  assert.equal(definition?.version, 2);
  const obsolete = blueprintNodeDefaults('event'); obsolete.id = 'message_entry'; graph.nodes.push(obsolete);
  graph.exposedInputs.push(blueprintPin('original', '旧字段', 'input', 'boolean'), blueprintPin('conditional', '条件字段', 'input', 'string'));
  definition.fields = { original: { type: 'boolean' }, conditional: { type: 'string', visibleWhen: { fieldId: 'original', equals: true } } };
  const caller = createBlueprintGraph('function', '兼容旧调用');
  const call = blueprintNodeDefaults('callFunction'), literal = blueprintNodeDefaults('literal');
  call.properties.graphId = graph.id; call.properties.arg_original = true;
  caller.nodes.push(call, literal);
  project.blueprints = [graph, caller];
  const host = component('host', { scriptBehaviors: [{ id: 'mounted', graphId: graph.id, definition: true, version: 2, event: 'show', eventSources: { finished: 'button' }, inputs: { original: { source: 'constant', value: true } } }] });
  const detached = component('prefab_root', { objectRoot: true, scriptBehaviors: [{ ...host.scriptBehaviors![0], id: 'prefab_mount', eventSources: { finished: 'prefab_root' }, inputs: { original: { source: 'constant', value: false } } }] });
  project.ui.components = [host];
  project.ui.prefabs = [{ version: 1, id: 'saved_prefab', name: '实例预制体', revision: 1, rootId: detached.id, components: [detached], graphs: [], animations: [], bindings: [], exposed: [] }];
  synchronizeBlueprintSignatures(project);
  caller.links.push({ id: 'old_wire', fromNodeId: literal.id, fromPinId: 'value', toNodeId: call.id, toPinId: 'arg_original' });
  const plan = inspectComponentFieldRemoval(project, graph.id, 'original');
  assert.equal(plan.mounts.length, 2);
  assert.ok(plan.calls.impacts.some(impact => impact.linkId === 'old_wire' && impact.kind === 'removedLink'));
  assert.throws(() => mutateProject(project, draft => removeComponentField(draft, graph.id, 'original', 'stale')), /用法已变化/);
  const next = mutateProject(project, draft => removeComponentField(draft, graph.id, 'original', plan.confirmationKey));
  const result = mutateProject(next, draft => removeComponentEvent(draft, graph.id, 'finished'));
  const edited = result.blueprints[0].componentDefinition;
  assert.equal(edited?.version, 2);
  assert.equal(edited.fields?.conditional.visibleWhen, undefined);
  assert.deepEqual(edited.events?.map(event => event.id), ['tick']);
  assert.equal(result.blueprints[0].nodes.some(node => node.id === obsolete.id), false);
  assert.equal(result.blueprints[1].nodes.find(node => node.id === call.id)?.properties.arg_original, undefined);
  assert.equal(result.blueprints[1].links.length, 0);
  for (const item of [result.ui.components[0], result.ui.prefabs![0].components[0]]) {
    assert.deepEqual(item.scriptBehaviors?.[0].inputs, {});
    assert.equal(item.scriptBehaviors?.[0].eventSources, undefined);
  }
  assert.equal(host.scriptBehaviors?.[0].eventSources?.finished, 'button');
});

test('script message and state changes never rewrite source or strand bound calls', () => {
  const project = createProject('脚本消息与状态'), graph = definitionGraph();
  const definition = graph.componentDefinition;
  assert.equal(definition?.version, 2);
  definition.events = [{ id: 'show', event: 'show', scriptFunction: 'run' }];
  definition.state = [{ name: '剩余时间', id: 'remaining', type: 'number', initial: 0 }];
  graph.nodes = [];
  graph.script = { language: 'vns-ts', version: 2, source: 'function run(): void { setState("remaining", 1); emitMessage("finished", 2); }' };
  project.blueprints = [graph];
  const before = structuredClone(project);
  assert.throws(() => renameComponentMessage(project, graph.id, 'finished', 'complete'), /仍在引用此消息/);
  assert.match(componentMessageRemovalProblem(project, graph.id, 'finished') ?? '', /仍在引用此消息/);
  assert.throws(() => removeComponentState(project, graph.id, 'remaining'), /仍在引用此状态/);
  assert.deepEqual(project, before);
  graph.script.source = 'function run(): void { const copy = "finished"; }';
  renameComponentMessage(project, graph.id, 'finished', 'complete');
  assert.match(graph.script.source, /"finished"/);
  removeComponentMessage(project, graph.id, 'complete');
  assert.equal(definition.messages, undefined);
  assert.deepEqual(definition.capabilities?.emits, []);
});
