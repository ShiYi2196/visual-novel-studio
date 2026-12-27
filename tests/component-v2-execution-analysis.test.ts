import assert from 'node:assert/strict';
import test from 'node:test';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import type { UiScriptBehavior } from '../src/core/behavior-script-schema';
import { blueprintNodeDefaults, blueprintPin, createBlueprintGraph } from '../src/core/blueprint';
import { callableBlueprintCapabilities, gameFlowPathDiagnostics, uiBlueprintPathDiagnostics } from '../src/core/blueprint-execution-analysis';
import type { ComponentEvent } from '../src/core/component-v2-schema';
import { addGameFlowStep } from '../src/core/game-flow';
import { createProject, type BlueprintGraph, type BlueprintNode, type CustomUiPage, type Project, type UiComponent } from '../src/core/model';
import { inspectUiBehaviorBindings } from '../src/core/ui-script-behaviors';

const part = (id: string, patch: Partial<UiComponent> = {}): UiComponent => ({ id, page: 'custom', kind: 'panel', text: id, x: 0, y: 0, width: .2, height: .1, ...patch });
const node = (graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties'] = {}) => {
  const item = blueprintNodeDefaults(type);
  Object.assign(item.properties, properties);
  graph.nodes.push(item);
  return item;
};
const wire = (graph: BlueprintGraph, from: BlueprintNode, to: BlueprintNode, output = from.type.startsWith('event') ? 'exec' : 'exec_out', input = 'exec_in') => {
  graph.links.push({ id: 'link_' + graph.links.length, fromNodeId: from.id, fromPinId: output, toNodeId: to.id, toPinId: input });
};
function fixture() {
  const project = createProject('组件路径分析');
  const page: CustomUiPage = { id: 'component_page', name: '组件页面', modal: true, components: [] };
  project.blueprints = [];
  project.ui.components = [];
  project.ui.customPages = [page];
  project.minigames = [];
  return { project, page };
}
function definition(project: Project, id: string, events: ComponentEvent['event'][]) {
  const graph = createBlueprintGraph('function', id);
  graph.id = id;
  graph.nodes = [];
  const roots = events.map(() => node(graph, 'event'));
  graph.componentDefinition = { version: 2, fields: {}, events: events.map((event, index) => ({ id: 'event_' + index, event, entryNodeId: roots[index].id,
    ...(event === 'timer' ? { intervalSeconds: 1 } : {}), ...(event === 'message' ? { message: 'ready' } : {}) })),
    ...(events.includes('message') ? { messages: [{ name: 'ready' }], capabilities: { receives: ['ready'] } } : {}) };
  project.blueprints.push(graph);
  return { graph, roots };
}
function mount(page: CustomUiPage, graph: BlueprintGraph, id = 'host', patch: Partial<UiComponent> = {}) {
  const behavior: UiScriptBehavior = { id: id + '_mount', graphId: graph.id, version: 2, definition: true, event: 'show', inputs: {} };
  const host = part(id, { scriptBehaviors: [behavior], ...patch });
  page.components.push(host);
  return { host, behavior };
}
function pageGraph(project: Project, page: CustomUiPage) {
  const graph = createBlueprintGraph('ui', '页面逻辑');
  graph.uiPageId = page.id;
  project.blueprints.push(graph);
  return graph;
}
function sender(project: Project, page: CustomUiPage, event: 'show' | 'timer' | 'click' = 'show', message = 'ready') {
  const { graph, roots } = definition(project, 'sender', [event]);
  graph.componentDefinition = { ...graph.componentDefinition!, version: 2, messages: [{ name: message }], capabilities: { emits: [message] } };
  const send = node(graph, 'sendComponentMessage', { message });
  wire(graph, roots[0], send);
  mount(page, graph, 'sender_host', event === 'click' ? { kind: 'button' } : {});
  return { graph, send, root: roots[0] };
}
const problems = (project: Project, page: CustomUiPage) => assert.deepEqual(inspectUiBehaviorBindings(project, page.components).problems, []);
const reports = (project: Project, target: BlueprintNode) => uiBlueprintPathDiagnostics(project).some(issue => issue.code === 'blueprint.path.capability' && issue.nodeId === target.id);

test('component show, timer and hide dispatch their own entries without invoking the first stored event', () => {
  const { project, page } = fixture();
  const { graph, roots } = definition(project, 'multi_entry', ['show', 'timer', 'hide']);
  const unused = blueprintNodeDefaults('event');
  graph.nodes.unshift(unused);
  const unreachable = node(graph, 'startDialogue');
  wire(graph, unused, unreachable);
  const reached = roots.map(root => { const target = node(graph, 'startDialogue'); wire(graph, root, target); return target; });
  mount(page, graph);
  problems(project, page);
  const before = structuredClone(project), diagnostics = uiBlueprintPathDiagnostics(project);
  for (const target of reached) assert.ok(diagnostics.some(issue => issue.nodeId === target.id));
  assert.equal(diagnostics.some(issue => issue.nodeId === unreachable.id), false);
  assert.deepEqual(project, before);
});

test('timer-only definitions contribute declared capabilities on custom and native pages', () => {
  for (const native of [false, true]) {
    const { project, page } = fixture();
    const { graph } = definition(project, 'declared_timer', ['timer']);
    graph.requiredCapabilities = ['dialogue'];
    const { host } = mount(page, graph);
    if (native) { host.page = 'preferences'; project.ui.components = [host]; project.ui.customPages = []; }
    const diagnostics = uiBlueprintPathDiagnostics(project);
    assert.ok(diagnostics.some(issue => issue.code === 'blueprint.path.capability' && issue.message.includes(graph.name)));
  }
});

test('component click runs before legacy callbacks and page closure cancels the remaining click chain', () => {
  const { project, page } = fixture();
  const { graph, roots } = definition(project, 'click_close', ['click']);
  wire(graph, roots[0], node(graph, 'closeUiPage', { pageId: page.id }));
  const legacy = pageGraph(project, page), click = node(legacy, 'eventClick', { componentId: 'button' });
  const unreachable = node(legacy, 'startDialogue');
  wire(legacy, click, unreachable);
  const { host } = mount(page, graph, 'button', { kind: 'button' });
  problems(project, page);
  assert.equal(reports(project, unreachable), false);
  host.clickMode = 'replace';
  const { graph: hidden, roots: hiddenRoots } = definition(project, 'hidden_hook', ['hide']);
  const hideTarget = node(hidden, 'startDialogue');
  wire(hidden, hiddenRoots[0], hideTarget);
  mount(page, hidden, 'hide_host');
  assert.equal(reports(project, hideTarget), true);
  assert.equal(reports(project, unreachable), false);
});

test('value and text component events use their resolved input source and precede legacy events', () => {
  for (const event of ['valueChanged', 'textCommitted'] as const) {
    const { project, page } = fixture();
    project.variables.push({ id: 'control_value', name: '控件值', type: event === 'valueChanged' ? 'boolean' : 'string', initial: event === 'valueChanged' ? false : '', persistent: false });
    const control = part('input', { kind: 'preference', parameterId: 'control_value' });
    page.components.push(control);
    const { graph, roots } = definition(project, 'input_hook', [event]);
    const reached = node(graph, 'startDialogue'), close = node(graph, 'closeUiPage', { pageId: page.id });
    wire(graph, roots[0], reached); wire(graph, reached, close);
    const { behavior } = mount(page, graph);
    behavior.eventSources = { event_0: control.id };
    const legacy = pageGraph(project, page), entry = node(legacy, event === 'valueChanged' ? 'eventValueChanged' : 'eventTextCommitted', { componentId: control.id });
    const unreachable = node(legacy, 'startDialogue'); wire(legacy, entry, unreachable);
    problems(project, page);
    assert.equal(reports(project, reached), true, event);
    assert.equal(reports(project, unreachable), false, event);
  }
});

test('live parameter and page input bindings stay unknown while explicit false constants prune a branch', () => {
  for (const source of ['constant', 'parameter', 'pageInput'] as const) {
    const { project, page } = fixture();
    project.variables.push({ id: 'flag', name: '开关', type: 'boolean', initial: false, persistent: false });
    project.ui.pageInterfaces = { [page.id]: { version: 1, inputs: [{ id: 'flag', name: '开关', direction: 'input', dataType: 'boolean', required: false, defaultValue: false }], outputs: [] } };
    const { graph, roots } = definition(project, 'dynamic_input', ['show']);
    graph.exposedInputs = [blueprintPin('flag', '开关', 'input', 'boolean', false)];
    const read = node(graph, 'getInput', { inputId: 'flag' }), branch = node(graph, 'branch'), target = node(graph, 'startDialogue');
    wire(graph, roots[0], branch); wire(graph, read, branch, 'value', 'condition'); wire(graph, branch, target, 'true');
    const { behavior } = mount(page, graph);
    behavior.inputs.flag = source === 'constant' ? { source, value: false } : source === 'parameter' ? { source, parameterId: 'flag' } : { source, pageId: page.id, parameterId: 'flag' };
    problems(project, page);
    assert.equal(reports(project, target), source !== 'constant', source);
  }
});

test('event payload inputs never fall back to a false field default during analysis', () => {
  for (const source of ['value', 'previous', 'message'] as const) {
    const { project, page } = fixture();
    project.variables.push({ id: 'control_value', name: '控件值', type: 'boolean', initial: false, persistent: false });
    const { graph, roots } = definition(project, 'payload_input', [source === 'message' ? 'message' : 'valueChanged']);
    graph.exposedInputs = [blueprintPin('flag', '开关', 'input', 'boolean', false)];
    if (source === 'message') {
      graph.componentDefinition = { ...graph.componentDefinition!, version: 2, messages: [{ name: 'ready', payloadType: 'boolean' }] };
      const sent = sender(project, page);
      sent.graph.componentDefinition = { ...sent.graph.componentDefinition!, version: 2, messages: [{ name: 'ready', payloadType: 'boolean' }] };
      sent.send.pins.splice(1, 0, blueprintPin('value', '消息内容', 'input', 'boolean', false));
    }
    const read = node(graph, 'getInput', { inputId: 'flag' }), branch = node(graph, 'branch'), target = node(graph, 'startDialogue');
    wire(graph, roots[0], branch); wire(graph, read, branch, 'value', 'condition'); wire(graph, branch, target, 'true');
    const { behavior } = mount(page, graph, 'host', source === 'message' ? {} : { kind: 'preference', parameterId: 'control_value' });
    behavior.inputs.flag = { source };
    problems(project, page);
    assert.equal(reports(project, target), true, source);
  }
});

test('two mounts of the same graph retain independent arguments and v2 field defaults', () => {
  const { project, page } = fixture();
  const { graph, roots } = definition(project, 'different_arguments', ['show']);
  graph.exposedInputs = [blueprintPin('flag', '开关', 'input', 'boolean', false)];
  graph.componentDefinition = { ...graph.componentDefinition!, version: 2, fields: { flag: { type: 'boolean', defaultValue: true } } };
  const read = node(graph, 'getInput', { inputId: 'flag' }), branch = node(graph, 'branch'), target = node(graph, 'startDialogue');
  wire(graph, roots[0], branch); wire(graph, read, branch, 'value', 'condition'); wire(graph, branch, target, 'true');
  mount(page, graph, 'left').behavior.inputs.flag = { source: 'constant', value: false };
  mount(page, graph, 'right');
  problems(project, page);
  assert.equal(reports(project, target), true);
  page.components.pop();
  assert.equal(reports(project, target), false);
});

test('rich list defaults remain unknown without widening static blueprint values', () => {
  const { project, page } = fixture();
  const { graph, roots } = definition(project, 'list_default', ['show']);
  graph.exposedInputs = [blueprintPin('items', '列表', 'input', 'list')];
  graph.componentDefinition = { ...graph.componentDefinition!, version: 2, fields: { items: { type: 'list', itemType: 'number', defaultValue: [] } } };
  const read = node(graph, 'getInput', { inputId: 'items' }), branch = node(graph, 'branch'), target = node(graph, 'startDialogue');
  wire(graph, roots[0], branch); wire(graph, read, branch, 'value', 'condition'); wire(graph, branch, target, 'true');
  mount(page, graph);
  problems(project, page);
  assert.equal(reports(project, target), true);
});

test('only emitted messages reach component subscribers and page message roots', () => {
  for (const emitted of [false, true]) {
    const { project, page } = fixture();
    const { graph, roots } = definition(project, 'receiver', ['message']);
    const received = node(graph, 'startDialogue'); wire(graph, roots[0], received); mount(page, graph);
    const legacy = pageGraph(project, page), entry = node(legacy, 'eventComponentMessage', { pageId: page.id, message: 'ready' });
    const pageReceived = node(legacy, 'startDialogue'); wire(legacy, entry, pageReceived);
    const other = node(legacy, 'eventComponentMessage', { pageId: page.id, message: 'other' });
    const unreachable = node(legacy, 'startDialogue'); wire(legacy, other, unreachable);
    if (emitted) sender(project, page, 'timer');
    problems(project, page);
    assert.equal(reports(project, received), emitted);
    assert.equal(reports(project, pageReceived), emitted);
    assert.equal(reports(project, unreachable), false);
  }
});

test('a message component that closes its page prevents later page message subscribers', () => {
  const { project, page } = fixture();
  const { graph, roots } = definition(project, 'receiver', ['message']);
  wire(graph, roots[0], node(graph, 'closeUiPage', { pageId: page.id })); mount(page, graph);
  const legacy = pageGraph(project, page), entry = node(legacy, 'eventComponentMessage', { pageId: page.id, message: 'ready' });
  const unreachable = node(legacy, 'startDialogue'); wire(legacy, entry, unreachable);
  sender(project, page);
  problems(project, page);
  assert.equal(reports(project, unreachable), false);
});

test('native menu messages drain after timer delivery and before page closure', () => {
  const { project, page } = fixture();
  sender(project, page, 'timer');
  const { graph, roots } = definition(project, 'receiver', ['message']);
  const target = node(graph, 'startDialogue'); wire(graph, roots[0], target); mount(page, graph);
  project.ui.components = page.components.map(component => ({ ...component, page: 'preferences' }));
  project.ui.customPages = [];
  assert.equal(reports(project, target), true);
});

test('message cycles are bounded and unrelated names remain unreachable', () => {
  const { project, page } = fixture();
  const sent = sender(project, page);
  const { graph, roots } = definition(project, 'receiver', ['message']);
  graph.componentDefinition = { ...graph.componentDefinition!, version: 2, capabilities: { emits: ['ready'], receives: ['ready'] } };
  wire(graph, roots[0], node(graph, 'sendComponentMessage', { message: 'ready' })); mount(page, graph);
  const legacy = pageGraph(project, page), entry = node(legacy, 'eventComponentMessage', { pageId: page.id, message: 'other' });
  wire(legacy, entry, node(legacy, 'startDialogue'));
  const caller = createBlueprintGraph('function', '打开页面'); project.blueprints.push(caller);
  wire(caller, caller.nodes[0], node(caller, 'showUiPage', { pageId: page.id }));
  problems(project, page);
  const summary = callableBlueprintCapabilities(project, caller);
  assert.equal(summary.incomplete, false);
  assert.equal(summary.required.includes('dialogue'), false);
  assert.ok(summary.required.includes('page'));
  sent.graph.requiredCapabilities = ['dialogue'];
  assert.equal(callableBlueprintCapabilities(project, caller).required.includes('dialogue'), true);
});

test('inactive hosts and ancestors stop component logic while hidden pure logic remains reachable', () => {
  for (const disabled of ['mount', 'host', 'ancestor', 'hidden'] as const) {
    const { project, page } = fixture();
    const { graph, roots } = definition(project, 'activity', ['timer']);
    const target = node(graph, 'startDialogue'); wire(graph, roots[0], target);
    const { host, behavior } = mount(page, graph);
    if (disabled === 'mount') behavior.enabled = false;
    if (disabled === 'host') host.active = false;
    if (disabled === 'hidden') host.visible = false;
    if (disabled === 'ancestor') { page.components.push(part('root', { objectRoot: true, active: false })); host.objectId = 'root'; }
    problems(project, page);
    assert.equal(reports(project, target), disabled === 'hidden', disabled);
  }
});

test('component events from an inactive scheme are excluded but inherited mounts remain reachable', () => {
  const { project, page } = fixture();
  const { graph, roots } = definition(project, 'scheme_hook', ['timer']);
  const target = node(graph, 'startDialogue'); wire(graph, roots[0], target);
  const { host } = mount(page, graph); host.page = 'preferences';
  project.ui.instances = [{ id: 'selected', name: '当前', components: [] }, { id: 'other', name: '备用', components: [host] }];
  project.ui.activeInstanceId = 'selected'; project.ui.customPages = [];
  assert.equal(reports(project, target), false);
  project.ui.instances[0].baseUiId = 'other';
  assert.equal(reports(project, target), true);
});

test('dynamic component activity retains both dispatched and skipped show paths', () => {
  const { project, page } = fixture();
  project.variables.push({ id: 'active', name: '启用', type: 'boolean', initial: true, persistent: false });
  const { graph, roots } = definition(project, 'maybe_close', ['show']);
  wire(graph, roots[0], node(graph, 'closeUiPage', { pageId: page.id }));
  mount(page, graph, 'host', { propertyControls: { active: { mode: 'follow', parameterId: 'active' } } });
  const legacy = pageGraph(project, page), target = node(legacy, 'startDialogue'); wire(legacy, legacy.nodes[0], target);
  problems(project, page);
  assert.equal(reports(project, target), true);
});

test('hide hooks diagnose forbidden closing work once and obey close prevention', () => {
  const { project, page } = fixture();
  const { graph, roots } = definition(project, 'hide_once', ['hide']);
  const closeAgain = node(graph, 'closeUiPage', { pageId: page.id }), unreachable = node(graph, 'startDialogue');
  wire(graph, roots[0], closeAgain); wire(graph, closeAgain, unreachable); mount(page, graph);
  problems(project, page);
  const diagnostics = uiBlueprintPathDiagnostics(project);
  assert.equal(diagnostics.filter(issue => issue.nodeId === closeAgain.id && issue.code === 'blueprint.path.componentLifecycle').length, 1);
  assert.equal(diagnostics.some(issue => issue.nodeId === unreachable.id), false);
  const legacy = pageGraph(project, page), requested = node(legacy, 'eventPage', { pageId: page.id, phase: 'closeRequested' });
  wire(legacy, requested, node(legacy, 'preventPageClose', { pageId: page.id }));
  assert.equal(uiBlueprintPathDiagnostics(project).some(issue => issue.nodeId === closeAgain.id), false);
});

test('a page synchronously closed before its first display does not invent show or hide events', () => {
  const { project, page } = fixture();
  page.opening = { presentation: 'overlay' };
  const { graph, roots } = definition(project, 'unshown', ['show', 'hide']);
  for (const root of roots) wire(graph, root, node(graph, 'startDialogue'));
  mount(page, graph);
  const caller = createBlueprintGraph('function', '同步开关'); project.blueprints.push(caller);
  const open = node(caller, 'showUiPage', { pageId: page.id, wait: false }), close = node(caller, 'closeUiPage', { pageId: page.id });
  wire(caller, caller.nodes[0], open);
  assert.equal(callableBlueprintCapabilities(project, caller).required.includes('dialogue'), true);
  wire(caller, open, close);
  assert.equal(callableBlueprintCapabilities(project, caller).required.includes('dialogue'), false);
});

test('script event selection follows the declared function and discovers its blueprint callees', () => {
  const { project, page } = fixture();
  const unsafe = createBlueprintGraph('function', 'unsafe'); unsafe.id = 'unsafe';
  const target = node(unsafe, 'startDialogue'); wire(unsafe, unsafe.nodes[0], target); project.blueprints.push(unsafe);
  const source = 'function dormant(): void { callBlueprint("unsafe"); }\nfunction shown(): void {}\nfunction tick(): void { callBlueprint("unsafe"); }';
  const program = compileBehaviorScript(source, { version: 2 });
  const graph: BlueprintGraph = { ...createBlueprintGraph('function', 'script'), id: 'script', nodes: [], script: { version: 2, language: 'vns-ts', source }, ...behaviorScriptPins(program),
    componentDefinition: { version: 2, fields: {}, events: [{ id: 'shown', event: 'show', scriptFunction: 'shown' }], capabilities: { functions: ['unsafe'] } } };
  project.blueprints.push(graph); mount(page, graph); problems(project, page);
  assert.equal(reports(project, target), false);
  if (graph.componentDefinition?.version !== 2) assert.fail('v2 fixture');
  graph.componentDefinition.events!.push({ id: 'tick', event: 'timer', intervalSeconds: 1, scriptFunction: 'tick' });
  problems(project, page);
  assert.equal(reports(project, target), true);
});

test('script-emitted messages reach the same page subscribers as blueprint messages', () => {
  const { project, page } = fixture();
  const { graph: receiver, roots } = definition(project, 'receiver', ['message']);
  const target = node(receiver, 'startDialogue'); wire(receiver, roots[0], target); mount(page, receiver);
  const source = 'function shown(): void { emitMessage("ready"); }';
  const graph: BlueprintGraph = { ...createBlueprintGraph('function', 'script'), id: 'script', nodes: [], script: { version: 2, language: 'vns-ts', source }, ...behaviorScriptPins(compileBehaviorScript(source, { version: 2 })),
    componentDefinition: { version: 2, fields: {}, events: [{ id: 'shown', event: 'show', scriptFunction: 'shown' }], messages: [{ name: 'ready' }], capabilities: { emits: ['ready'] } } };
  project.blueprints.push(graph); mount(page, graph, 'script_host'); problems(project, page);
  assert.equal(reports(project, target), true);
});

test('background component message reachability does not claim synchronous task writes', () => {
  const { project, page } = fixture();
  const sent = sender(project, page);
  const { graph, roots } = definition(project, 'receiver', ['message']);
  const target = node(graph, 'startDialogue'); wire(graph, roots[0], target); mount(page, graph);
  page.components = page.components.filter(component => component.id !== 'sender_host');
  const { graph: launcher, roots: launched } = definition(project, 'launcher', ['show']);
  launcher.componentDefinition = { ...launcher.componentDefinition!, version: 2, messages: [{ name: 'ready' }], capabilities: { emits: ['ready'] } };
  const launch = node(launcher, 'startTask', { graphId: sent.graph.id, scope: 'page', pageId: page.id });
  wire(launcher, launched[0], launch); mount(page, launcher, 'launcher_host');
  problems(project, page);
  assert.equal(reports(project, target), true);
});

test('hide lifecycle restrictions propagate through called modules and skip unreachable entries', () => {
  const { project, page } = fixture();
  const inner = createBlueprintGraph('function', '关闭收尾'); inner.id = 'closing_work'; project.blueprints.push(inner);
  const delay = node(inner, 'delay', { seconds: 1 }); wire(inner, inner.nodes[0], delay);
  const { graph, roots } = definition(project, 'hide_dispatch', ['show', 'hide']);
  wire(graph, roots[0], node(graph, 'delay', { seconds: 0 }));
  wire(graph, roots[1], node(graph, 'callFunction', { graphId: inner.id })); mount(page, graph);
  problems(project, page);
  const diagnostics = uiBlueprintPathDiagnostics(project);
  assert.equal(diagnostics.filter(issue => issue.code === 'blueprint.path.componentLifecycle').length, 1);
  assert.ok(diagnostics.some(issue => issue.nodeId === delay.id && issue.code === 'blueprint.path.componentLifecycle'));
});

function stageFixture(event: 'show' | 'click' = 'show') {
  const { project, page } = fixture();
  project.characters.push({ id: 'hero', name: '角色', color: '#ffffff', expressions: [] });
  const staging = createBlueprintGraph('function', '演出引用'); project.blueprints.push(staging);
  node(staging, 'showCharacter', { characterId: 'hero' });
  const { graph, roots } = definition(project, 'stage_hook', ['show', 'click']);
  const targets = roots.map(root => { const target = node(graph, 'startDialogue'); wire(graph, root, target); return target; });
  project.minigames.push({ id: 'pilot', name: '舞台试点', uiPageId: page.id, mode: 'blueprint', blueprintId: staging.id,
    stageObjects: [{ target: { kind: 'actor', characterId: 'hero' }, hotspot: { x: 0, y: 0, width: .2, height: .2 },
      components: [{ id: 'stage_mount', graphId: graph.id, version: 2, definition: true, event, inputs: {} }] }] });
  return { project, page, graph, targets, game: project.minigames[0] };
}

test('one stage mount shares every declared show and click entry inside its owning minigame scope', () => {
  for (const event of ['show', 'click'] as const) {
    const { project, page, targets, game } = stageFixture(event);
    const before = structuredClone(project);
    const diagnostics = uiBlueprintPathDiagnostics(project);
    for (const target of targets) assert.ok(diagnostics.some(issue => issue.nodeId === target.id), event);
    assert.equal(game.stageObjects![0].components.length, 1);
    assert.deepEqual(project, before);
    addGameFlowStep(project, 'beforeTitle', { kind: 'page', pageId: page.id });
    const startup = gameFlowPathDiagnostics(project);
    assert.equal(startup.some(issue => targets.some(target => target.id === issue.nodeId)), false);
  }
});

test('stage click requires a hotspot and enabled mount but never assumes live actor visibility', () => {
  const { project, targets, game } = stageFixture('click');
  assert.equal(reports(project, targets[1]), true);
  assert.equal(reports(project, targets[0]), true);
  const stage = game.stageObjects![0];
  stage.components[0].enabled = false;
  assert.equal(reports(project, targets[1]), false);
  assert.equal(reports(project, targets[0]), false);
  stage.components[0].enabled = true;
  stage.hotspot = undefined;
  assert.equal(reports(project, targets[1]), false);
  assert.equal(reports(project, targets[0]), true);
  stage.hotspot = { x: 0, y: 0, width: .2, height: .2 };
  stage.target = { kind: 'actor', characterId: 'missing' };
  assert.equal(reports(project, targets[1]), false);
});

test('stage analysis includes all declared show and click roots but excludes unsupported pilot events', () => {
  const { project, graph, game } = stageFixture();
  if (graph.componentDefinition?.version !== 2) assert.fail('v2 fixture');
  graph.componentDefinition.messages = [{ name: 'ready' }];
  graph.componentDefinition.capabilities = { receives: ['ready'] };
  const supported: BlueprintNode[] = [], unsupported: BlueprintNode[] = [];
  for (const event of ['show', 'click', 'hide', 'timer', 'message', 'valueChanged', 'textCommitted'] as const) {
    const root = node(graph, 'event'), target = node(graph, 'startDialogue');
    wire(graph, root, target);
    graph.componentDefinition.events!.push({ id: 'extra_' + event.toLowerCase(), event, entryNodeId: root.id,
      ...(event === 'timer' ? { intervalSeconds: 1 } : {}), ...(event === 'message' ? { message: 'ready' } : {}) });
    (event === 'show' || event === 'click' ? supported : unsupported).push(target);
  }
  game.stageObjects![0].components[0].event = 'timer';
  const diagnostics = uiBlueprintPathDiagnostics(project);
  for (const target of supported) assert.ok(diagnostics.some(issue => issue.nodeId === target.id));
  for (const target of unsupported) assert.equal(diagnostics.some(issue => issue.nodeId === target.id), false);
});

test('stage dispatch excludes legacy or non-definition mounts just like the runtime', () => {
  const { project, targets, game } = stageFixture();
  const behavior = game.stageObjects![0].components[0];
  behavior.version = undefined;
  assert.equal(uiBlueprintPathDiagnostics(project).some(issue => targets.some(target => target.id === issue.nodeId)), false);
  behavior.version = 2;
  behavior.definition = undefined;
  assert.equal(uiBlueprintPathDiagnostics(project).some(issue => targets.some(target => target.id === issue.nodeId)), false);
});

test('finishing a minigame invokes page component hide hooks', () => {
  const { project, page } = fixture();
  const { graph, roots } = definition(project, 'finish', ['show', 'hide']);
  wire(graph, roots[0], node(graph, 'finishMinigame'));
  const target = node(graph, 'startDialogue'); wire(graph, roots[1], target); mount(page, graph);
  project.minigames.push({ id: 'pilot', name: '小游戏', mode: 'blueprint', blueprintId: graph.id, uiPageId: page.id });
  problems(project, page);
  assert.equal(reports(project, target), true);
});
