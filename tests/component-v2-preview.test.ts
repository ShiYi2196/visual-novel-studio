import assert from 'node:assert/strict';
import test from 'node:test';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, type BlueprintGraph, type UiComponent } from '../src/core/model';
import { componentRuntimeKey } from '../src/core/component-v2-state';
import { uiBehaviorPageDispatch } from '../src/core/ui-behavior-dispatch';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';

const pageId = 'component_demo';
const part = (id: string, kind: UiComponent['kind'], patch: Partial<UiComponent> = {}): UiComponent => ({ id, kind, page: 'custom', text: id, x: .1, y: .1, width: .2, height: .1, ...patch });
const script = (id: string, source: string): BlueprintGraph => ({ ...createBlueprintGraph('function', id), id, nodes: [], script: { version: 2, language: 'vns-ts', source }, ...behaviorScriptPins(compileBehaviorScript(source, { version: 2 })) });
const value = (result: ReturnType<typeof previewUiLogic>, hostId: string, field: string) => Object.values(result.componentRuntime.instances).find(instance => instance.identity.hostId === hostId)?.state[field];
const shownText = (result: ReturnType<typeof previewUiLogic>, id: string) => result.layers.flatMap(layer => layer.components).find(row => row.component.id === id)?.component.text;

function counterFixture() {
  const project = createProject('组件计时隔离');
  const counter = script('counter', 'function start(target: component, seconds: number, count: number): void { setState("remaining", seconds); setText(target, String(seconds)); }\nfunction tick(target: component, seconds: number, count: number): void { const previous = getStateNumber("remaining"); const remaining = max(0, seconds - count); setState("remaining", remaining); setText(target, String(remaining)); if (previous > 0 && remaining === 0) { emitMessage("finished", 1); } }');
  counter.exposedInputs.find(pin => pin.id === 'count')!.required = false;
  counter.componentDefinition = { version: 2, fields: { target: { type: 'component', targetKind: 'text' }, seconds: { type: 'number', defaultValue: 5 }, count: { type: 'number', defaultValue: 0 } }, state: [{ id: 'remaining', name: '剩余', type: 'number', initial: 0 }], events: [{ id: 'start', event: 'show', scriptFunction: 'start' }, { id: 'tick', event: 'timer', intervalSeconds: 1, scriptFunction: 'tick' }], messages: [{ name: 'finished', payloadType: 'number' }], capabilities: { objects: [{ fieldId: 'target', access: 'write' }], emits: ['finished'] } };
  const observer = script('observer', 'function observe(target: component, increment: number): void { const total = getStateNumber("total") + increment; setState("total", total); setText(target, String(total)); }');
  observer.exposedInputs.find(pin => pin.id === 'increment')!.required = false;
  observer.componentDefinition = { version: 2, fields: { target: { type: 'component', targetKind: 'text' }, increment: { type: 'number', defaultValue: 0 } }, events: [{ id: 'receive', event: 'message', scriptFunction: 'observe', message: 'finished' }], state: [{ id: 'total', name: '完成数', type: 'number', initial: 0 }], messages: [{ name: 'finished', payloadType: 'number' }], capabilities: { objects: [{ fieldId: 'target', access: 'write' }], receives: ['finished'] } };
  const left = part('left', 'text'), right = part('right', 'text', { x: .4 }), log = part('log', 'text', { y: .3 });
  for (const [host, seconds] of [[left, 2], [right, 4]] as const) host.scriptBehaviors = [{ id: 'counter_mount', definition: true, version: 2, graphId: counter.id, event: 'show', inputs: { target: { source: 'self' }, seconds: { source: 'constant', value: seconds }, count: { source: 'count' } } }];
  log.scriptBehaviors = [{ id: 'observer_mount', definition: true, version: 2, graphId: observer.id, event: 'message', inputs: { target: { source: 'self' }, increment: { source: 'message' } } }];
  const close = part('close', 'button', { action: 'return', y: .7 });
  const peers = [left, right, log, close];
  project.blueprints = [counter, observer];
  project.ui.customPages = [{ id: pageId, name: '组件页', modal: true, components: peers }];
  const preview = (events: UiPreviewEvent[] = []) => previewUiLogic(project, peers, pageId, {}, events, { timed: true, trace: true, host: 'story' });
  return { project, counter, observer, left, right, log, peers, preview };
}

test('component v2 preview isolates two timers and deterministically dispatches completion messages', () => {
  const { project, peers, preview } = counterFixture();
  assert.deepEqual(uiBehaviorPageDispatch(project, peers).problems, []);
  const started = preview();
  assert.equal(started.incomplete, false);
  assert.equal(value(started, 'left', 'remaining'), 2);
  assert.equal(value(started, 'right', 'remaining'), 4);
  const middle = preview([{ kind: 'advance', seconds: 2.2 }]);
  assert.equal(middle.incomplete, false);
  assert.equal(value(middle, 'left', 'remaining'), 0);
  assert.equal(value(middle, 'right', 'remaining'), 2);
  assert.equal(value(middle, 'log', 'total'), 1);
  assert.equal(shownText(middle, 'right'), '2');
  const complete = preview([{ kind: 'advance', seconds: 4.1 }]);
  assert.equal(complete.incomplete, false);
  assert.equal(value(complete, 'log', 'total'), 2);
  assert.equal(complete.componentRuntime.messages.length, 0);
  assert.equal(value(started, 'right', 'remaining'), 4);
  const closed = preview([{ kind: 'advance', seconds: .5 }, { kind: 'click', componentId: 'close' }, { kind: 'advance', seconds: 5 }]);
  assert.equal(closed.closed, true);
  assert.deepEqual(closed.componentRuntime.instances, {});
});

test('hidden hosts continue pure logic while active false invalidates callbacks and pauses elapsed time', () => {
  const { project, left, peers, preview } = counterFixture();
  project.variables.push({ id: 'active', name: '启用', type: 'boolean', initial: true, persistent: false });
  left.visible = false;
  left.propertyControls = { active: { mode: 'follow', parameterId: 'active' } };
  assert.deepEqual(uiBehaviorPageDispatch(project, peers).problems, []);
  const hidden = preview([{ kind: 'advance', seconds: 1 }]);
  assert.equal(hidden.incomplete, false);
  assert.equal(value(hidden, 'left', 'remaining'), 1);
  const paused = preview([{ kind: 'advance', seconds: .6 }, { kind: 'parameter', id: 'active', value: false }, { kind: 'advance', seconds: 5 }, { kind: 'parameter', id: 'active', value: true }, { kind: 'advance', seconds: .4 }]);
  assert.equal(paused.incomplete, false);
  assert.equal(value(paused, 'left', 'remaining'), 1);
  const state = Object.values(paused.componentRuntime.instances).find(instance => instance.identity.hostId === 'left')!;
  assert.equal(state.timers.tick.count, 1);
  assert.ok(state.epoch > 1);
});

test('native menus pause timer sampling but an overlay keeps underlying component timers running', () => {
  const { project, peers, preview } = counterFixture();
  const menuCall = createBlueprintGraph('function', '打开设置菜单'), open = createBlueprintGraph('function', '打开叠加页');
  for (const [graph, target] of [[menuCall, 'ui:preferences'], [open, 'overlay_page']] as const) {
    const show = blueprintNodeDefaults('showUiPage'); show.properties.pageId = target;
    graph.nodes.push(show); connectBlueprintPins(graph, graph.nodes[0].id, 'exec', show.id, 'exec_in');
  }
  project.blueprints.push(menuCall, open);
  peers.push(part('menu', 'button', { action: 'blueprint', blueprintId: menuCall.id, x: .7 }), part('overlay', 'button', { action: 'blueprint', blueprintId: open.id, y: .5 }));
  project.ui.customPages.push({ id: 'overlay_page', name: '叠加页', modal: true, opening: { presentation: 'overlay', wait: true, input: 'block', closeOnEscape: true }, components: [part('overlay_close', 'button', { action: 'return' })] });
  const menu = preview([{ kind: 'advance', seconds: .5 }, { kind: 'click', componentId: 'menu' }, { kind: 'advance', seconds: 10 }, { kind: 'key', key: 'K_ESCAPE' }, { kind: 'advance', seconds: .5 }]);
  assert.equal(menu.incomplete, false);
  assert.equal(value(menu, 'left', 'remaining'), 1);
  const overlay = preview([{ kind: 'click', componentId: 'overlay' }, { kind: 'advance', seconds: 2 }, { kind: 'click', componentId: 'overlay_close' }]);
  assert.equal(overlay.incomplete, false);
  assert.equal(value(overlay, 'left', 'remaining'), 0);
});

test('a v2 journal failing a later target leaves private state, variables, messages and earlier targets unchanged', () => {
  const project = createProject('事务失败');
  project.variables.push({ id: 'credits', name: '数量', type: 'number', initial: 10, persistent: false });
  const graph = script('atomic', 'function write(first: component, last: component, balance: string): void { setText(first, "不应写入"); setNumber(last, 99); setVariable("balance", 0); setState("changed", true); emitMessage("committed"); }');
  graph.componentDefinition = { version: 2, fields: { first: { type: 'component', targetKind: 'text' }, last: { type: 'component', targetKind: 'preference' }, balance: { type: 'variable', variableType: 'number', access: 'readWrite' } }, events: [{ id: 'write', event: 'show' }], state: [{ id: 'changed', name: '已修改', type: 'boolean', initial: false }], messages: [{ name: 'committed' }], capabilities: { objects: [{ fieldId: 'first', access: 'write' }, { fieldId: 'last', access: 'write' }], variables: [{ fieldId: 'balance', access: 'readWrite' }], emits: ['committed'] } };
  const first = part('first', 'text'), last = part('last', 'preference', { parameterId: 'credits', propertyControls: { numberValue: { mode: 'follow', parameterId: 'credits' } } }), host = part('host', 'panel', { objectRoot: true });
  host.scriptBehaviors = [{ id: 'atomic_mount', graphId: graph.id, definition: true, version: 2, event: 'show', inputs: { first: { source: 'component', componentId: first.id }, last: { source: 'component', componentId: last.id }, balance: { source: 'variable', variableId: 'credits', access: 'readWrite' } } }];
  const peers = [first, last, host]; project.blueprints = [graph]; project.ui.customPages = [{ id: pageId, name: '测试页', modal: true, components: peers }];
  const result = previewUiLogic(project, peers, pageId, {}, [], { timed: true });
  assert.equal(result.incomplete, true);
  assert.equal(shownText(result, 'first'), 'first');
  assert.equal(result.variables.credits, 10);
  assert.equal(value(result, 'host', 'changed'), false);
  assert.deepEqual(result.componentRuntime.messages, []);
});

test('list fields traverse component blueprint getInput and private state without widening ordinary values', () => {
  const project = createProject('列表组件'), graph = createBlueprintGraph('function', '列表复制');
  graph.id = 'list_component';
  graph.exposedInputs = [blueprintPin('items', '列表', 'input', 'list')];
  const input = blueprintNodeDefaults('getInput'), state = blueprintNodeDefaults('setComponentState');
  input.properties.inputId = 'items'; state.properties.stateId = 'items';
  graph.nodes.push(input, state);
  graph.componentDefinition = { version: 2, fields: { items: { type: 'list', itemType: 'number' } }, state: [{ id: 'items', name: '列表', type: 'list', itemType: 'number', initial: [] }], events: [{ id: 'show', event: 'show', entryNodeId: graph.nodes[0].id }] };
  project.blueprints = [graph]; synchronizeBlueprintSignatures(project);
  connectBlueprintPins(graph, graph.nodes[0].id, 'exec', state.id, 'exec_in');
  connectBlueprintPins(graph, input.id, 'value', state.id, 'value');
  const host = part('host', 'panel', { objectRoot: true, scriptBehaviors: [{ id: 'list_mount', graphId: graph.id, definition: true, version: 2, event: 'show', inputs: { items: { source: 'list', itemType: 'number', values: [2, 4, 8] } } }] });
  project.ui.customPages = [{ id: pageId, name: '列表', modal: true, components: [host] }];
  const result = previewUiLogic(project, [host], pageId, {}, [], { timed: true });
  assert.equal(result.incomplete, false);
  assert.deepEqual(value(result, host.id, 'items'), [2, 4, 8]);
  assert.equal(Object.keys(result.componentRuntime.instances)[0], componentRuntimeKey({ pageId, pageToken: 1, hostId: host.id, mountId: 'list_mount' }));
});

test('twelve mounted inventory cells keep their private counts and FIFO click payloads independent', () => {
  const project = createProject('十二格背包');
  const graph = script('inventory_cell', 'function initialize(target: component, amount: number): void { setState("amount", amount); setText(target, String(amount)); }\nfunction select(): void { emitMessage("selected", getStateNumber("amount")); }');
  graph.componentDefinition = { version: 2, fields: { target: { type: 'component', targetKind: 'text' }, amount: { type: 'number' } }, events: [{ id: 'initialize', event: 'show', scriptFunction: 'initialize' }, { id: 'select', event: 'click', scriptFunction: 'select' }], state: [{ id: 'amount', name: '数量', type: 'number', initial: 0 }], messages: [{ name: 'selected', payloadType: 'number' }], capabilities: { objects: [{ fieldId: 'target', access: 'write' }], emits: ['selected'] } };
  const peers = Array.from({ length: 12 }, (_, index) => {
    const host = part('cell_' + index, 'panel', { objectRoot: true }), button = part('button_' + index, 'button', { objectId: host.id }), label = part('label_' + index, 'text', { objectId: host.id });
    host.scriptBehaviors = [{ id: 'inventory', definition: true, version: 2, graphId: graph.id, event: 'show', eventSources: { select: button.id }, inputs: { target: { source: 'component', componentId: label.id }, amount: { source: 'constant', value: index + 1 } } }];
    return [host, button, label];
  }).flat();
  project.blueprints = [graph]; project.ui.customPages = [{ id: pageId, name: '背包', modal: true, components: peers }];
  assert.deepEqual(uiBehaviorPageDispatch(project, peers).problems, []);
  const result = previewUiLogic(project, peers, pageId, {}, [{ kind: 'click', componentId: 'button_2' }, { kind: 'click', componentId: 'button_11' }], { timed: true });
  assert.equal(result.incomplete, false);
  assert.deepEqual(Object.values(result.componentRuntime.instances).map(instance => instance.state.amount), Array.from({ length: 12 }, (_, index) => index + 1));
  assert.equal(result.componentRuntime.messageSerial, 2);
});

test('component blueprint calls keep object and variable capabilities through nested legacy script functions', () => {
  for (const allowed of [false, true]) {
    const project = createProject('能力闭包'), graph = createBlueprintGraph('function', '组件调用');
    const source = 'function write(target: component): void { setText(target, "已写入"); }';
    const legacy: BlueprintGraph = { ...createBlueprintGraph('function', '旧版函数'), id: 'legacy', nodes: [], script: { version: 1, language: 'vns-ts', source }, ...behaviorScriptPins(compileBehaviorScript(source, { version: 1 })) };
    const call = blueprintNodeDefaults('callFunction'); call.properties.graphId = legacy.id;
    const input = blueprintNodeDefaults('getInput'); input.properties.inputId = 'target';
    graph.nodes.push(call, input); graph.exposedInputs = [blueprintPin('target', '目标', 'input', 'component')];
    graph.componentDefinition = { version: 2, fields: { target: { type: 'component', targetKind: 'text' } }, events: [{ id: 'start', event: 'show', entryNodeId: graph.nodes[0].id }], capabilities: { objects: [{ fieldId: 'target', access: allowed ? 'write' : 'read' }], functions: ['legacy'] } };
    project.blueprints = [graph, legacy]; synchronizeBlueprintSignatures(project);
    connectBlueprintPins(graph, graph.nodes[0].id, 'exec', call.id, 'exec_in');
    connectBlueprintPins(graph, input.id, 'value', call.id, 'arg_target');
    const target = part('target', 'text'), host = part('host', 'panel', { objectRoot: true, scriptBehaviors: [{ id: 'mount', graphId: graph.id, version: 2, definition: true, event: 'show', inputs: { target: { source: 'component', componentId: target.id } } }] });
    project.ui.customPages = [{ id: pageId, name: '能力测试', modal: true, components: [target, host] }];
    const result = previewUiLogic(project, [target, host], pageId, {}, [], { timed: true });
    assert.equal(result.incomplete, !allowed);
    assert.equal(shownText(result, target.id), allowed ? '已写入' : 'target');
  }
});

test('component blueprint refuses a mixed animation atomically when one track target is undeclared', () => {
  const project = createProject('整段能力'), graph = createBlueprintGraph('function', '动画组件');
  const play = blueprintNodeDefaults('playUiAnimation'); play.properties.animationId = 'mixed';
  graph.nodes.push(play); graph.exposedInputs = [blueprintPin('target', '目标', 'input', 'component')];
  graph.componentDefinition = { version: 2, fields: { target: { type: 'component', targetKind: 'text' } }, events: [{ id: 'show', event: 'show', entryNodeId: graph.nodes[0].id }], capabilities: { objects: [{ fieldId: 'target', access: 'write' }] } };
  project.blueprints = [graph]; synchronizeBlueprintSignatures(project);
  connectBlueprintPins(graph, graph.nodes[0].id, 'exec', play.id, 'exec_in');
  project.ui.animations = [{ id: 'mixed', name: '混合目标', pageId, duration: 1, tracks: ['target', 'other'].map(componentId => ({ id: 'track_' + componentId, componentId, property: 'opacity', keys: [{ id: 'key_' + componentId, time: 1, value: 0, easing: 'linear' }] })) }];
  const peers = [part('target', 'text'), part('other', 'text'), part('host', 'panel', { objectRoot: true, scriptBehaviors: [{ id: 'mount', graphId: graph.id, definition: true, version: 2, event: 'show', inputs: { target: { source: 'component', componentId: 'target' } } }] })];
  project.ui.customPages = [{ id: pageId, name: '能力测试', modal: true, components: peers }];
  const result = previewUiLogic(project, peers, pageId, {}, [{ kind: 'advance', seconds: 2 }], { timed: true });
  assert.equal(result.incomplete, true);
  for (const identity of ['target', 'other']) assert.equal(result.components.find(row => row.component.id === identity)?.component.style?.opacity ?? 1, 1);
});

test('page message subscribers await the preceding payload before accepting the next one', () => {
  const project = createProject('消息顺序'), publisher = script('publisher', 'function publish(): void { emitMessage("number", 1); emitMessage("number", 2); }');
  publisher.componentDefinition = { version: 2, events: [{ id: 'show', event: 'show' }], messages: [{ name: 'number', payloadType: 'number' }], capabilities: { emits: ['number'] } };
  const handler = createBlueprintGraph('ui', '页面订阅'); handler.uiPageId = pageId; handler.nodes = [];
  const received = blueprintNodeDefaults('eventComponentMessage'), wait = blueprintNodeDefaults('delay'), write = blueprintNodeDefaults('setVariable');
  received.properties = { pageId, message: 'number' }; wait.properties.seconds = .1; write.properties = { scope: 'project', variableId: 'last' };
  handler.nodes.push(received, wait, write);
  project.variables.push({ id: 'last', name: '最新消息', type: 'number', initial: 0, persistent: false });
  project.blueprints = [publisher, handler];
  const host = part('host', 'panel', { objectRoot: true, scriptBehaviors: [{ id: 'mount', graphId: publisher.id, definition: true, version: 2, event: 'show', inputs: {} }] });
  project.ui.customPages = [{ id: pageId, name: '订阅页', modal: true, components: [host] }];
  synchronizeBlueprintSignatures(project);
  connectBlueprintPins(handler, received.id, 'exec', wait.id, 'exec_in'); connectBlueprintPins(handler, wait.id, 'exec_out', write.id, 'exec_in'); connectBlueprintPins(handler, received.id, 'value', write.id, 'value');
  const halfway = previewUiLogic(project, [host], pageId, {}, [{ kind: 'advance', seconds: .15 }], { timed: true });
  assert.equal(halfway.incomplete, false);
  assert.equal(halfway.variables.last, 1);
  const complete = previewUiLogic(project, [host], pageId, {}, [{ kind: 'advance', seconds: .25 }], { timed: true });
  assert.equal(complete.incomplete, false);
  assert.equal(complete.variables.last, 2);
});

test('ordinary calls cannot create private state for an unmounted second-version component', () => {
  const project = createProject('组件入口约束'), graph = createBlueprintGraph('function', '有状态组件');
  const state = blueprintNodeDefaults('setComponentState'); state.properties = { stateId: 'used', value: true };
  graph.nodes.push(state);
  graph.componentDefinition = { version: 2, events: [{ id: 'show', event: 'show', entryNodeId: graph.nodes[0].id }], state: [{ id: 'used', name: '已调用', type: 'boolean', initial: false }] };
  connectBlueprintPins(graph, graph.nodes[0].id, 'exec', state.id, 'exec_in');
  const button = part('call', 'button', { action: 'blueprint', blueprintId: graph.id });
  project.blueprints = [graph]; project.ui.customPages = [{ id: pageId, name: '入口', modal: true, components: [button] }];
  const result = previewUiLogic(project, [button], pageId, {}, [{ kind: 'click', componentId: button.id }], { timed: true, trace: true });
  assert.equal(result.incomplete, true);
  assert.deepEqual(result.componentRuntime.instances, {});
});

test('component writes through synchronized UI properties cannot modify undeclared project variables', () => {
  for (const implementation of ['script', 'blueprint'] as const) {
    const project = createProject('同步变量能力');
    project.variables.push({ id: 'secret', name: '未声明的变量', type: 'string', initial: '原值', persistent: false });
    const graph = implementation === 'script' ? script('sync_component', 'function write(target: component): void { setText(target, "越权"); setState("changed", true); }') : createBlueprintGraph('function', '同步写入');
    graph.exposedInputs = [blueprintPin('target', '目标', 'input', 'component')];
    graph.componentDefinition = { version: 2, fields: { target: { type: 'component', targetKind: 'text' } }, state: [{ id: 'changed', name: '已修改', type: 'boolean', initial: false }], events: [{ id: 'show', event: 'show', ...(implementation === 'blueprint' ? { entryNodeId: graph.nodes[0].id } : {}) }], capabilities: { objects: [{ fieldId: 'target', access: 'write' }] } };
    if (implementation === 'blueprint') {
      const input = blueprintNodeDefaults('getInput'), write = blueprintNodeDefaults('setUiProperty');
      input.properties.inputId = 'target'; write.properties = { componentId: 'target', property: 'text', value: '越权', writeMode: 'override' };
      graph.nodes.push(input, write); connectBlueprintPins(graph, graph.nodes[0].id, 'exec', write.id, 'exec_in'); connectBlueprintPins(graph, input.id, 'value', write.id, 'componentId');
    }
    const target = part('target', 'text', { propertyControls: { text: { mode: 'sync', parameterId: 'secret' } } });
    const host = part('host', 'panel', { objectRoot: true, scriptBehaviors: [{ id: 'mount', graphId: graph.id, definition: true, version: 2, event: 'show', inputs: { target: { source: 'component', componentId: target.id } } }] });
    project.blueprints = [graph]; project.ui.customPages = [{ id: pageId, name: '同步变量', modal: true, components: [target, host] }];
    synchronizeBlueprintSignatures(project);
    const result = previewUiLogic(project, [target, host], pageId, {}, [], { timed: true });
    assert.equal(result.incomplete, true, implementation);
    assert.equal(result.variables.secret, '原值', implementation);
    assert.equal(shownText(result, target.id), '原值', implementation);
    assert.equal(value(result, host.id, 'changed'), false, implementation);
  }
});

test('closing component outputs are returned after synchronous hide and stale timers are discarded', () => {
  const project = createProject('关闭回传'), graph = createBlueprintGraph('function', '关闭组件');
  const output = blueprintNodeDefaults('setPageOutput'); output.properties = { pageId, parameterId: 'count', value: 9 };
  graph.nodes.push(output); graph.componentDefinition = { version: 2, events: [{ id: 'hide', event: 'hide', entryNodeId: graph.nodes[0].id }] };
  project.blueprints = [graph]; project.ui.pageInterfaces = { [pageId]: { version: 1, inputs: [], outputs: [{ id: 'count', name: '数量', direction: 'output', required: false, dataType: 'number', defaultValue: 0 }] } };
  const host = part('host', 'panel', { objectRoot: true, scriptBehaviors: [{ id: 'mount', graphId: graph.id, definition: true, version: 2, event: 'hide', inputs: {} }] }), close = part('close', 'button', { action: 'return' });
  project.ui.customPages = [{ id: pageId, name: '关闭页', modal: true, components: [host, close] }];
  synchronizeBlueprintSignatures(project); connectBlueprintPins(graph, graph.nodes[0].id, 'exec', output.id, 'exec_in');
  const result = previewUiLogic(project, [host, close], pageId, {}, [{ kind: 'click', componentId: close.id }], { timed: true });
  assert.equal(result.incomplete, false);
  assert.equal(result.pageResults[0]?.outputs?.count, 9);
  assert.deepEqual(result.componentRuntime.instances, {});
});

test('approved nested functions cannot write shared page variables on behalf of a component', () => {
  const project = createProject('共享页面变量隔离'), graph = createBlueprintGraph('function', '挂载组件'), helper = createBlueprintGraph('function', '获准函数');
  const call = blueprintNodeDefaults('callFunction'), write = blueprintNodeDefaults('setVariable');
  call.properties.graphId = helper.id; write.properties = { scope: 'page', pageId, variableId: 'shared', value: 7 };
  graph.nodes.push(call); helper.nodes.push(write);
  graph.componentDefinition = { version: 2, events: [{ id: 'show', event: 'show', entryNodeId: graph.nodes[0].id }], capabilities: { functions: [helper.id] } };
  const host = part('host', 'panel', { objectRoot: true, scriptBehaviors: [{ id: 'mount', graphId: graph.id, definition: true, version: 2, event: 'show', inputs: {} }] });
  project.blueprints = [graph, helper]; project.ui.customPages = [{ id: pageId, name: '页面', modal: true, components: [host] }];
  project.ui.pageVariables = { [pageId]: [{ id: 'shared', name: '共享', type: 'number', initial: 3 }] };
  synchronizeBlueprintSignatures(project); connectBlueprintPins(graph, graph.nodes[0].id, 'exec', call.id, 'exec_in'); connectBlueprintPins(helper, helper.nodes[0].id, 'exec', write.id, 'exec_in');
  const result = previewUiLogic(project, [host], pageId, {}, [], { timed: true, trace: true });
  assert.equal(result.incomplete, true);
});

test('effect-expanded blueprint calls retain component function capabilities', () => {
  const project = createProject('效果间接调用'), graph = createBlueprintGraph('function', '挂载组件'), hidden = createBlueprintGraph('function', '未声明函数');
  const effect = blueprintNodeDefaults('effect'), write = blueprintNodeDefaults('setComponentState');
  effect.properties.effectId = 'wrapped'; write.properties = { stateId: 'changed', value: true };
  graph.nodes.push(effect); hidden.nodes.push(write);
  graph.componentDefinition = { version: 2, events: [{ id: 'show', event: 'show', entryNodeId: graph.nodes[0].id }], state: [{ id: 'changed', name: '已修改', type: 'boolean', initial: false }] };
  project.effects = [{ id: 'wrapped', name: '包装效果', commands: [], actions: [{ kind: 'blueprint', blueprintId: hidden.id }] }];
  const host = part('host', 'panel', { objectRoot: true, scriptBehaviors: [{ id: 'mount', graphId: graph.id, definition: true, version: 2, event: 'show', inputs: {} }] });
  project.blueprints = [graph, hidden]; project.ui.customPages = [{ id: pageId, name: '页面', modal: true, components: [host] }];
  synchronizeBlueprintSignatures(project); connectBlueprintPins(graph, graph.nodes[0].id, 'exec', effect.id, 'exec_in'); connectBlueprintPins(hidden, hidden.nodes[0].id, 'exec', write.id, 'exec_in');
  const result = previewUiLogic(project, [host], pageId, {}, [], { timed: true });
  assert.equal(result.incomplete, true);
  assert.equal(value(result, host.id, 'changed'), false);
});

test('component page-close events synchronously return outputs and reject waiting without leaking instances', () => {
  for (const cancelled of [false, true]) {
    const project = createProject('组件关闭结果'), cleanup = createBlueprintGraph('function', '关闭收尾'), blocked = createBlueprintGraph('function', '禁止关闭等待');
    const output = blueprintNodeDefaults('setPageOutput'), wait = blueprintNodeDefaults('delay');
    output.properties = { ...output.properties, pageId, parameterId: 'total', value: 9 };
    cleanup.nodes.push(output); blocked.nodes.push(wait);
    cleanup.componentDefinition = { version: 2, events: [{ id: 'hide', event: 'hide', entryNodeId: cleanup.nodes[0].id }] };
    blocked.componentDefinition = { version: 2, events: [{ id: 'hide', event: 'hide', entryNodeId: blocked.nodes[0].id }] };
    const host = part('host', 'panel', { objectRoot: true, scriptBehaviors: [blocked, cleanup].map(graph => ({ id: graph.id + '_mount', graphId: graph.id, definition: true, version: 2 as const, event: 'hide' as const, inputs: {} })) });
    const close = part('close', 'button', { action: 'return' }), peers = [host, close];
    project.blueprints = [cleanup, blocked];
    project.ui.customPages = [{ id: pageId, name: '关闭页面', modal: true, components: peers }];
    project.ui.pageInterfaces = { [pageId]: { version: 1, inputs: [], outputs: [{ id: 'total', name: '合计', direction: 'output', dataType: 'number', required: false, defaultValue: -1 }] } };
    synchronizeBlueprintSignatures(project);
    connectBlueprintPins(cleanup, cleanup.nodes[0].id, 'exec', output.id, 'exec_in');
    connectBlueprintPins(blocked, blocked.nodes[0].id, 'exec', wait.id, 'exec_in');
    assert.deepEqual(uiBehaviorPageDispatch(project, peers).problems, []);
    const events: UiPreviewEvent[] = [cancelled ? { kind: 'key', key: 'K_ESCAPE' } : { kind: 'click', componentId: close.id }];
    const result = previewUiLogic(project, peers, pageId, {}, events, { timed: true, trace: true, host: 'story' });
    assert.equal(result.closed, true);
    assert.equal(result.incomplete, true);
    assert.equal(result.stageWaiting, 0);
    assert.equal(result.pageResults.at(-1)?.outputs?.total, cancelled ? -1 : 9);
    assert.deepEqual(result.componentRuntime.instances, {});
    assert.deepEqual(result.componentRuntime.messages, []);
  }
});
