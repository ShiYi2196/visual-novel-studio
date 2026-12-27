import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import type { UiScriptBehavior } from '../../src/core/behavior-script-schema';
import { addGameRuntimeObject } from '../../src/core/game-runtime';
import type { GameRuntimeComponent } from '../../src/core/game-runtime-schema';
import { ensureGameRuntimeUiObject } from '../../src/core/game-runtime-ui';
import { createProject, type BlueprintGraph, type BlueprintNode, type Project } from '../../src/core/model';
import { attachStoryObjectBlueprint } from '../../src/core/story-object-authoring';

const readyMessage = 'counter.ready';
const numberField = { type: 'variable', variableType: 'number', access: 'readWrite' } as const;

function addNode(graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties'] = {}) {
  const node = blueprintNodeDefaults(type, graph.nodes.length);
  Object.assign(node.properties, properties);
  if (type === 'literal') node.pins[0].dataType = 'number';
  graph.nodes.push(node);
  return node;
}

function wire(graph: BlueprintGraph, source: BlueprintNode, target: BlueprintNode, output = 'value', input = 'value') {
  const problem = connectBlueprintPins(graph, source.id, output, target.id, input);
  if (problem) throw new Error(`${graph.name} ${source.type}.${output} → ${target.type}.${input}：${problem}`);
}

function chain(graph: BlueprintGraph, entry: BlueprintNode, ...steps: BlueprintNode[]) {
  let previous = entry;
  for (const step of steps) {
    wire(graph, previous, step, previous === entry ? 'exec' : 'exec_out', 'exec_in');
    previous = step;
  }
}

function variableBinding(variableId: string) {
  return { source: 'variable', variableId, access: 'readWrite' } as const;
}

function counterMount(graphId: string, suffix: 'a' | 'b', seed: number): GameRuntimeComponent {
  const id = `counter_${suffix}`;
  return {
    id,
    behavior: {
      id, graphId, version: 2, definition: true, event: 'show',
      inputs: {
        seed: { source: 'constant', value: seed },
        current: variableBinding(`value_${suffix}`),
        exits: variableBinding(`exits_${suffix}`),
      },
    },
  };
}

export function godotComponentsFixture(): Project {
  const project = createProject('常驻蓝图实例隔离');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [
    { id: 'component_line_1', text: '两座钟塔同时报时。', actions: [] },
    { id: 'component_line_2', text: '河对岸的钟声停了一拍。', actions: [] },
    { id: 'component_line_3', text: '两道钟声又交错着响起来。', actions: [] },
  ];
  project.variables = [
    { id: 'value_a', name: '甲当前值', type: 'number', initial: 0, persistent: false },
    { id: 'value_b', name: '乙当前值', type: 'number', initial: 0, persistent: false },
    { id: 'exits_a', name: '甲退出次数', type: 'number', initial: 0, persistent: false },
    { id: 'exits_b', name: '乙退出次数', type: 'number', initial: 0, persistent: false },
    { id: 'message_sum', name: '启动消息总和', type: 'number', initial: 0, persistent: false },
    { id: 'message_last', name: '最后一条启动消息', type: 'number', initial: 0, persistent: false },
    { id: 'active_b', name: '启用乙', type: 'boolean', initial: true, persistent: false },
  ];

  const counter = createBlueprintGraph('function', '常驻计数器');
  counter.id = 'runtime_counter';
  counter.exposedInputs = [
    blueprintPin('seed', '起始值', 'input', 'number'),
    blueprintPin('current', '当前值参数', 'input', 'string'),
    blueprintPin('exits', '退出次数参数', 'input', 'string'),
  ];
  const show = counter.nodes[0];
  const timer = addNode(counter, 'event');
  const hide = addNode(counter, 'event');
  show.id = 'counter_show';
  timer.id = 'counter_timer';
  hide.id = 'counter_hide';
  counter.componentDefinition = {
    version: 2,
    fields: { seed: { type: 'number' }, current: { ...numberField }, exits: { ...numberField } },
    state: [
      { id: 'base', name: '起始值', type: 'number', initial: 0 },
      { id: 'count', name: '累计次数', type: 'number', initial: 0 },
      { id: 'elapsed', name: '上次触发时的累计秒数', type: 'number', initial: 0 },
    ],
    events: [
      { id: 'show', event: 'show', entryNodeId: show.id },
      { id: 'tick', event: 'timer', entryNodeId: timer.id, intervalSeconds: .5 },
      { id: 'hide', event: 'hide', entryNodeId: hide.id },
    ],
    messages: [{ name: readyMessage, payloadType: 'number' }],
    capabilities: {
      variables: [{ fieldId: 'current', access: 'readWrite' }, { fieldId: 'exits', access: 'readWrite' }],
      emits: [readyMessage],
    },
  };
  const seed = addNode(counter, 'getInput', { inputId: 'seed' });
  const saveBase = addNode(counter, 'setComponentState', { stateId: 'base' });
  const base = addNode(counter, 'getComponentState', { stateId: 'base' });
  const initialize = addNode(counter, 'setComponentVariable', { fieldId: 'current' });
  const current = addNode(counter, 'getComponentVariable', { fieldId: 'current' });
  const send = addNode(counter, 'sendComponentMessage', { message: readyMessage });

  const count = addNode(counter, 'getComponentEventValue', { key: 'count' });
  const elapsed = addNode(counter, 'getComponentEventValue', { key: 'elapsed' });
  const saveCount = addNode(counter, 'setComponentState', { stateId: 'count' });
  const saveElapsed = addNode(counter, 'setComponentState', { stateId: 'elapsed' });
  const total = addNode(counter, 'math', { operation: 'add' });
  const update = addNode(counter, 'setComponentVariable', { fieldId: 'current' });

  const exits = addNode(counter, 'getComponentVariable', { fieldId: 'exits' });
  const one = addNode(counter, 'literal', { value: 1 });
  const increment = addNode(counter, 'math', { operation: 'add' });
  const recordExit = addNode(counter, 'setComponentVariable', { fieldId: 'exits' });
  const zero = addNode(counter, 'literal', { value: 0 });
  const clear = addNode(counter, 'setComponentVariable', { fieldId: 'current' });

  const listener = createBlueprintGraph('function', '常驻启动消息记录');
  listener.id = 'runtime_listener';
  listener.exposedInputs = [blueprintPin('sum', '总和参数', 'input', 'string'), blueprintPin('last', '末值参数', 'input', 'string')];
  const receive = listener.nodes[0];
  receive.id = 'listener_message';
  listener.componentDefinition = {
    version: 2,
    fields: { sum: { ...numberField }, last: { ...numberField } },
    events: [{ id: 'receive', event: 'message', entryNodeId: receive.id, message: readyMessage }],
    messages: [{ name: readyMessage, payloadType: 'number' }],
    capabilities: {
      variables: [{ fieldId: 'sum', access: 'readWrite' }, { fieldId: 'last', access: 'readWrite' }],
      receives: [readyMessage],
    },
  };
  const payload = addNode(listener, 'getComponentEventValue', { key: 'message' });
  const sum = addNode(listener, 'getComponentVariable', { fieldId: 'sum' });
  const accumulate = addNode(listener, 'math', { operation: 'add' });
  const saveSum = addNode(listener, 'setComponentVariable', { fieldId: 'sum' });
  const saveLast = addNode(listener, 'setComponentVariable', { fieldId: 'last' });

  project.blueprints.push(counter, listener);
  const first = addGameRuntimeObject(project, '甲钟塔', () => 'host_a');
  const second = addGameRuntimeObject(project, '乙钟塔', () => 'host_b');
  const recorder = addGameRuntimeObject(project, '报时记录', () => 'host_listener');
  first.components.push(counterMount(counter.id, 'a', 10));
  second.components.push(counterMount(counter.id, 'b', 20));
  ensureGameRuntimeUiObject(project, second.id).propertyControls = { active: { mode: 'follow', parameterId: 'active_b' } };
  recorder.components.push({
    id: 'listener',
    behavior: {
      id: 'listener', graphId: listener.id, version: 2, definition: true, event: 'message',
      inputs: { sum: variableBinding('message_sum'), last: variableBinding('message_last') },
    },
  });

  synchronizeBlueprintSignatures(project);
  chain(counter, show, saveBase, initialize, send);
  wire(counter, seed, saveBase);
  wire(counter, base, initialize);
  wire(counter, current, send);

  chain(counter, timer, saveCount, saveElapsed, update);
  wire(counter, count, saveCount);
  wire(counter, elapsed, saveElapsed);
  wire(counter, base, total, 'value', 'a');
  wire(counter, count, total, 'value', 'b');
  wire(counter, total, update, 'result');

  chain(counter, hide, recordExit, clear);
  wire(counter, exits, increment, 'value', 'a');
  wire(counter, one, increment, 'value', 'b');
  wire(counter, increment, recordExit, 'result');
  wire(counter, zero, clear);

  chain(listener, receive, saveSum, saveLast);
  wire(listener, sum, accumulate, 'value', 'a');
  wire(listener, payload, accumulate, 'value', 'b');
  wire(listener, accumulate, saveSum, 'result');
  wire(listener, payload, saveLast);
  return project;
}

export function addGodotComponentLists(project: Project) {
  project.variables.push(
    { id: 'list_spare', name: '备用计数', type: 'number', initial: 0, persistent: false },
    { id: 'list_starts', name: '列表启动次数', type: 'number', initial: 0, persistent: false },
  );
  const messages = () => [
    { name: 'parcel.rows', payloadType: 'list' as const },
    { name: 'parcel.host', payloadType: 'component' as const },
  ];
  const sender = createBlueprintGraph('function', '递送清单');
  sender.id = 'parcel_sender';
  sender.exposedInputs = [
    blueprintPin('rows', '清单', 'input', 'list'), blueprintPin('next_rows', '下一份清单', 'input', 'list'),
    blueprintPin('empty_rows', '空清单', 'input', 'list'), blueprintPin('poses', '摆放位置', 'input', 'list'),
    blueprintPin('counters', '计数参数', 'input', 'list'),
  ];
  const shown = sender.nodes[0];
  const tick = addNode(sender, 'event');
  const reset = addNode(sender, 'event');
  sender.componentDefinition = {
    version: 2,
    fields: {
      rows: { type: 'list', itemType: 'number', min: 0, max: 100, maxItems: 3, defaultValue: [3] },
      next_rows: { type: 'list', itemType: 'number', defaultValue: [4, 5] },
      empty_rows: { type: 'list', itemType: 'number', maxItems: 0 },
      poses: { type: 'list', itemType: 'uiTransform', defaultValue: [{ x: .25, opacity: .5 }] },
      counters: { type: 'list', itemType: 'variable', variableType: 'number', access: 'readWrite' },
    },
    state: [
      { id: 'rows', name: '本次清单', type: 'list', itemType: 'number', initial: [-1] },
      { id: 'poses', name: '位置记录', type: 'list', itemType: 'uiTransform', initial: [{ x: 0 }] },
    ],
    events: [
      { id: 'show', event: 'show', entryNodeId: shown.id },
      { id: 'tick', event: 'timer', entryNodeId: tick.id, intervalSeconds: 1 },
      { id: 'reset', event: 'timer', entryNodeId: reset.id, intervalSeconds: 2 },
    ],
    messages: messages(),
    capabilities: { emits: ['parcel.rows', 'parcel.host'], variables: [{ fieldId: 'counters', access: 'readWrite' }] },
  };
  const rows = addNode(sender, 'getInput', { inputId: 'rows' });
  const saveRows = addNode(sender, 'setComponentState', { stateId: 'rows' });
  const starts = addNode(sender, 'getVariable', { variableId: 'list_starts' });
  const increment = addNode(sender, 'math', { operation: 'add', b: 1 });
  const saveStarts = addNode(sender, 'setVariable', { variableId: 'list_starts' });
  const current = addNode(sender, 'getComponentState', { stateId: 'rows' });
  const publish = addNode(sender, 'sendComponentMessage', { message: 'parcel.rows' });
  const poses = addNode(sender, 'getInput', { inputId: 'poses' });
  const savePoses = addNode(sender, 'setComponentState', { stateId: 'poses' });
  const publishHost = addNode(sender, 'sendComponentMessage', { message: 'parcel.host' });
  const nextRows = addNode(sender, 'getInput', { inputId: 'next_rows' });
  const update = addNode(sender, 'setComponentState', { stateId: 'rows' });
  const emptyRows = addNode(sender, 'getInput', { inputId: 'empty_rows' });
  const clear = addNode(sender, 'setComponentState', { stateId: 'rows' });

  const listener = createBlueprintGraph('function', '接收清单');
  listener.id = 'parcel_listener';
  listener.exposedInputs = [blueprintPin('incoming', '来件', 'input', 'list')];
  const receiveRows = listener.nodes[0];
  const receiveHost = addNode(listener, 'event');
  listener.componentDefinition = {
    version: 2,
    fields: { incoming: { type: 'list', itemType: 'number', min: 0, max: 100, maxItems: 3, defaultValue: [9] } },
    state: [
      { id: 'rows', name: '收到的清单', type: 'list', itemType: 'number', initial: [] },
      { id: 'direct', name: '消息引脚', type: 'list', itemType: 'number', initial: [] },
      { id: 'fallback', name: '其他事件默认值', type: 'list', itemType: 'number', initial: [] },
      { id: 'source', name: '发送对象', type: 'string', initial: '' },
      { id: 'reference', name: '消息引用', type: 'string', initial: '' },
    ],
    events: [
      { id: 'rows', event: 'message', entryNodeId: receiveRows.id, message: 'parcel.rows' },
      { id: 'host', event: 'message', entryNodeId: receiveHost.id, message: 'parcel.host' },
    ],
    messages: messages(), capabilities: { receives: ['parcel.rows', 'parcel.host'] },
  };
  const incoming = addNode(listener, 'getInput', { inputId: 'incoming' });
  const storeRows = addNode(listener, 'setComponentState', { stateId: 'rows' });
  const storeDirect = addNode(listener, 'setComponentState', { stateId: 'direct' });
  const source = addNode(listener, 'getComponentEventValue', { key: 'source' });
  const sourceText = addNode(listener, 'formatText');
  const storeSource = addNode(listener, 'setComponentState', { stateId: 'source' });
  const referenceText = addNode(listener, 'formatText');
  const storeReference = addNode(listener, 'setComponentState', { stateId: 'reference' });
  const storeFallback = addNode(listener, 'setComponentState', { stateId: 'fallback' });

  project.blueprints.push(sender, listener);
  synchronizeBlueprintSignatures(project);
  chain(sender, shown, saveRows, saveStarts, publish, savePoses, publishHost);
  wire(sender, rows, saveRows);
  wire(sender, starts, increment, 'value', 'a');
  wire(sender, increment, saveStarts, 'result');
  wire(sender, current, publish);
  wire(sender, poses, savePoses);
  wire(sender, shown, publishHost, 'self');
  chain(sender, tick, update);
  wire(sender, nextRows, update);
  chain(sender, reset, clear);
  wire(sender, emptyRows, clear);
  chain(listener, receiveRows, storeRows, storeDirect, storeSource);
  wire(listener, incoming, storeRows);
  wire(listener, receiveRows, storeDirect, 'message');
  wire(listener, source, sourceText);
  wire(listener, sourceText, storeSource, 'text');
  chain(listener, receiveHost, storeReference, storeFallback);
  wire(listener, receiveHost, referenceText, 'message');
  wire(listener, referenceText, storeReference, 'text');
  wire(listener, incoming, storeFallback);

  const counters = (): UiScriptBehavior['inputs'] => ({
    counters: { source: 'list', itemType: 'variable', values: ['list_spare', 'list_starts'], access: 'readWrite' },
  });
  function mount(hostId: string, name: string, id: string, graph: BlueprintGraph, inputs: UiScriptBehavior['inputs']) {
    const host = addGameRuntimeObject(project, name, () => hostId);
    host.components.push({ id, behavior: { id, version: 2, definition: true, graphId: graph.id, event: graph === sender ? 'show' : 'message', inputs } });
  }
  mount('post_a', '甲信使', 'parcel_a', sender, { ...counters(), rows: { source: 'list', itemType: 'number', values: [1, 2] } });
  mount('post_b', '乙信使', 'parcel_b', sender, { ...counters(), rows: { source: 'constant', value: [10] } });
  mount('post_box', '常驻收件箱', 'parcel_box', listener, { incoming: { source: 'message' } });
  const target = { kind: 'scene', sceneId: project.scenes[0].id } as const;
  const scene = attachStoryObjectBlueprint(project, target, sender.id);
  scene.object.id = 'scene_post';
  scene.behavior.id = 'scene_parcel';
  scene.behavior.inputs = counters();
  const box = attachStoryObjectBlueprint(project, target, listener.id).behavior;
  box.id = 'scene_box';
  box.inputs.incoming = { source: 'value' };
}
