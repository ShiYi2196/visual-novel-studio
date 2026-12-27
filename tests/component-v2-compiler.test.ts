import { validateProject } from '../src/core/validate';
import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintNodeDefaults, callablePins, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, effectiveCharacter, type BlueprintGraph, type Project } from '../src/core/model';
import { componentV2ProjectFormat, gameRuntimeProjectFormat, requireProjectFormat } from '../src/core/project-format';
import { blueprintTaskPins, validBlueprintTaskValue } from '../src/core/blueprint-tasks';
import { defaultShowCharacter } from '../src/core/character-presets';
import { createBlueprintIrVm } from '../src/core/blueprints/ir-vm';
import { uiComponentArguments } from '../src/core/component-v2-contract';
import { compileRuntimeGraph } from '../src/core/runtime-component-transaction';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { compileGodotStory } from '../src/runtime/godot-story';

function mountRuntimeComponent(project: Project, graph: BlueprintGraph) {
  requireProjectFormat(project, gameRuntimeProjectFormat);
  project.gameRuntime = { version: 1, id: 'game_runtime', name: '常驻组件', objects: [
    { id: 'session', name: '会话', components: [{ id: 'mount', behavior: {
      id: 'mount', version: 2, definition: true, graphId: graph.id, event: 'show', inputs: {},
    } }] },
  ] };
}

function previewComponent(project: Project) {
  const page = project.ui.customPages[0];
  return previewUiLogic(project, page.components, page.id, {}, [], { timed: true, trace: true });
}

function mountPageComponent(project: Project, graph: BlueprintGraph) {
  project.ui.customPages = [{ id: 'panel', name: '组件页', modal: true, components: [{
    id: 'host', page: 'custom', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1,
    scriptBehaviors: [{ id: 'mount', graphId: graph.id, definition: true, version: 2, event: 'show', inputs: {} }],
  }] }];
}

test('Godot 常驻实例的显示、计时和关闭事件分别指向可执行的稳定入口', () => {
  const project = createProject('组件多入口');
  const graph = createBlueprintGraph('function', '多入口组件');
  const shown = graph.nodes[0], timer = blueprintNodeDefaults('event'), hidden = blueprintNodeDefaults('event');
  graph.nodes.push(timer, hidden);
  graph.componentDefinition = { version: 2, events: [
    { id: 'shown', event: 'show', entryNodeId: shown.id },
    { id: 'timer', event: 'timer', entryNodeId: timer.id, intervalSeconds: 1 },
    { id: 'hidden', event: 'hide', entryNodeId: hidden.id },
  ] };
  project.blueprints.push(graph); requireProjectFormat(project, componentV2ProjectFormat);
  synchronizeBlueprintSignatures(project);
  mountRuntimeComponent(project, graph);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const { book, diagnostics } = compileGodotStory(project, {}, 'component-events');
  assert.deepEqual(diagnostics, []);
  const host = book.componentHost;
  assert.ok(host);
  assert.equal(host.instances.length, 1);
  const [instance] = host.instances;
  assert.equal(instance.graphId, graph.id);
  assert.deepEqual(instance.events.map(event => [event.id, event.event, event.entry, event.interval]), [
    ['shown', 'show', shown.id, undefined], ['timer', 'timer', timer.id, 1], ['hidden', 'hide', hidden.id, undefined],
  ]);
  for (const event of instance.events) {
    const result = createBlueprintIrVm(host.programs).start(instance.graphId, {}, { entryId: 'entry:' + event.entry });
    assert.equal(result.status, 'completed', result.error?.message);
    assert.deepEqual(result.debugPacket.entries.filter(item => item.kind === 'event').map(item => item.nodeId), [event.entry]);
  }
});

test('组件列表默认值按实例复制，Godot 常驻实例保留列表输入', () => {
  const project = createProject('组件列表默认值');
  const graph = createBlueprintGraph('function', '列表组件');
  graph.exposedInputs = [{ id: 'items', name: '项目', direction: 'input', dataType: 'list', required: false }];
  graph.componentDefinition = { version: 2, fields: { items: { type: 'list', itemType: 'number', defaultValue: [1, 2, 3] } },
    events: [{ id: 'show', event: 'show', entryNodeId: graph.nodes[0].id }] };
  project.blueprints.push(graph); requireProjectFormat(project, componentV2ProjectFormat);
  synchronizeBlueprintSignatures(project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  assert.equal(graph.exposedInputs[0].defaultValue, undefined);
  mountRuntimeComponent(project, graph);
  const behavior = project.gameRuntime!.objects[0].components[0].behavior!;
  const resolve = () => uiComponentArguments(graph, behavior, 'session', {}, { parameter: () => undefined });
  const first = resolve();
  assert.deepEqual(first.items, [1, 2, 3]);
  assert.ok(Array.isArray(first.items));
  first.items.pop();
  assert.deepEqual(resolve().items, [1, 2, 3]);
  const { book, diagnostics } = compileGodotStory(project, {}, 'component-list');
  assert.deepEqual(diagnostics.filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(book.componentHost?.instances[0].inputs.items, [1, 2, 3]);
});

test('剧情直接调用组件时定位到具体台词，改为普通函数后两句独立保留', () => {
  const project = createProject('逐句组件回退');
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines[0].text = '首次访问。';
  passage.lines.push({ id: 'another_line', text: '第二次独立访问。', actions: [] });
  const graph = createBlueprintGraph('function', '对白组件');
  graph.componentDefinition = { version: 2, events: [{ id: 'shown', event: 'show', entryNodeId: graph.nodes[0].id }] };
  project.blueprints.push(graph);
  requireProjectFormat(project, componentV2ProjectFormat);
  synchronizeBlueprintSignatures(project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  passage.lines[1].actions.push({ kind: 'blueprint', blueprintId: graph.id });
  const rejected = compileGodotStory(project, {}, 'direct-component');
  assert.ok(rejected.diagnostics.some(issue => issue.severity === 'error' && issue.nodeId === passage.id
    && issue.lineId === 'another_line' && issue.message.includes('挂载实例')));
  assert.equal(Object.hasOwn(rejected.book.programs, graph.id), false);
  delete graph.componentDefinition;
  graph.nodes[0].pins = blueprintNodeDefaults('event').pins;
  const { book, diagnostics } = compileGodotStory(project, {}, 'ordinary-function');
  assert.deepEqual(diagnostics, []);
  assert.equal(book.programs[graph.id].graphId, graph.id);
  const data = book.nodes[passage.id];
  assert.ok(data && 'lines' in data && data.lines);
  assert.deepEqual(data.lines.map(line => [line.id, line.text, line.actions.map(action => action.kind)]), [
    [passage.lines[0].id, '首次访问。', []], ['another_line', '第二次独立访问。', ['blueprint']],
  ]);
});

test('组件任务接受有限列表和舞台对象引用，拒绝嵌套、非有限和任意对象值', () => {
  assert.ok(validBlueprintTaskValue('list', [1, '两项', false, { x: .5 }]));
  assert.equal(validBlueprintTaskValue('list', [[1]]), false);
  assert.equal(validBlueprintTaskValue('list', [Infinity]), false);
  assert.equal(validBlueprintTaskValue('list', [{ arbitrary: '对象' }]), false);
  assert.equal(validBlueprintTaskValue('any', [1]), false);
  assert.ok(validBlueprintTaskValue('stageObject', 'actor:character'));
});

test('组件检查同步调用链每一级的授权，同步事务拒绝启动后台任务', () => {
  const project = createProject('组件调用能力');
  const parent = createBlueprintGraph('function', '组件入口');
  const helper = createBlueprintGraph('function', '后台工作');
  const leaf = createBlueprintGraph('function', '叶子函数');
  const synchronous = blueprintNodeDefaults('callFunction');
  synchronous.properties.graphId = helper.id;
  synchronous.pins = callablePins(helper);
  const task = blueprintNodeDefaults('startTask');
  task.properties.graphId = helper.id;
  task.pins = blueprintTaskPins(task, helper);
  parent.nodes.push(synchronous, task);
  assert.equal(connectBlueprintPins(parent, parent.nodes[0].id, 'exec', synchronous.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(parent, synchronous.id, 'exec_out', task.id, 'exec_in'), undefined);
  const nested = blueprintNodeDefaults('callFunction');
  nested.properties.graphId = leaf.id;
  nested.pins = callablePins(leaf);
  helper.nodes.push(nested);
  assert.equal(connectBlueprintPins(helper, helper.nodes[0].id, 'exec', nested.id, 'exec_in'), undefined);
  parent.componentDefinition = { version: 2, events: [{ id: 'shown', event: 'show', entryNodeId: parent.nodes[0].id }], capabilities: { functions: [helper.id, leaf.id] } };
  project.blueprints.push(parent, helper, leaf);
  requireProjectFormat(project, componentV2ProjectFormat);
  synchronizeBlueprintSignatures(project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const graphs = new Map(project.blueprints.map(graph => [graph.id, graph]));
  const compile = () => compileRuntimeGraph(project, parent, graphs);
  assert.throws(compile, /startTask/);
  parent.nodes = parent.nodes.filter(node => node.id !== task.id);
  parent.links = parent.links.filter(link => link.toNodeId !== task.id);
  const programs = compile();
  const result = createBlueprintIrVm(programs).start(parent.id);
  assert.equal(result.status, 'completed', result.error?.message);
  assert.deepEqual(result.debugPacket.entries.filter(entry => entry.kind === 'enter').map(entry => entry.graphId), [helper.id, leaf.id]);
  parent.componentDefinition.capabilities = { functions: [helper.id] };
  assert.throws(compile, /请先授权「叶子函数」/);
  parent.componentDefinition.capabilities = { functions: [leaf.id] };
  assert.throws(compile, /请先授权「后台工作」/);
  assert.ok(validateProject(project).some(issue => issue.severity === 'error' && issue.nodeId === synchronous.id && issue.message.includes('组件能力')));
});

test('组件预演展开效果时只进入已授权的函数，撤销授权会在调用前停止', () => {
  const project = createProject('组件效果调用');
  const parent = createBlueprintGraph('function', '组件入口');
  const helper = createBlueprintGraph('function', '效果中的函数');
  const effect = blueprintNodeDefaults('effect');
  effect.properties.effectId = 'nested_effect';
  project.effects.push({ id: 'nested_effect', name: '复用效果', commands: [], actions: [{ kind: 'blueprint', blueprintId: helper.id }] });
  parent.nodes.push(effect);
  assert.equal(connectBlueprintPins(parent, parent.nodes[0].id, 'exec', effect.id, 'exec_in'), undefined);
  parent.componentDefinition = { version: 2, events: [{ id: 'shown', event: 'show', entryNodeId: parent.nodes[0].id }], capabilities: { functions: [helper.id] } };
  project.blueprints.push(parent, helper);
  requireProjectFormat(project, componentV2ProjectFormat);
  synchronizeBlueprintSignatures(project);
  mountPageComponent(project, parent);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const allowed = previewComponent(project);
  assert.equal(allowed.incomplete, false);
  assert.ok(allowed.trace?.entries.some(item => item.kind === 'enter' && item.graphId === helper.id));
  parent.componentDefinition.capabilities = { functions: [] };
  const rejected = previewComponent(project);
  assert.equal(rejected.incomplete, true);
  assert.ok(rejected.trace?.entries.some(item => item.kind === 'stop' && item.reason?.includes('函数调用能力')));
  assert.equal(rejected.trace?.entries.some(item => item.kind === 'enter' && item.graphId === helper.id), false);
});

test('派生角色继承回调和立绘，普通函数中的保存演出编译为指定角色的显示动作', () => {
  const project = createProject('角色回调能力');
  const parent = createBlueprintGraph('function', '组件入口');
  const callback = createBlueprintGraph('function', '角色显示后');
  project.assets.push({ id: 'portrait', name: '立绘', kind: 'image', path: 'portrait.png', width: 100, height: 200 });
  project.characters.push(
    { id: 'base_actor', name: '原角色', color: '#ffffff', expressions: [{ id: 'normal', name: '正面', assetId: 'portrait' }], blueprintId: callback.id },
    { id: 'derived_actor', name: '派生角色', color: '#ffffff', expressions: [], baseCharacterId: 'base_actor' },
  );
  const show = blueprintNodeDefaults('savedAction');
  show.properties.action = JSON.stringify(defaultShowCharacter({ characterId: 'derived_actor', expressionId: 'normal' }));
  parent.nodes.push(show);
  assert.equal(connectBlueprintPins(parent, parent.nodes[0].id, 'exec', show.id, 'exec_in'), undefined);
  parent.componentDefinition = { version: 2, events: [{ id: 'shown', event: 'show', entryNodeId: parent.nodes[0].id }], capabilities: { functions: [callback.id] } };
  project.blueprints.push(parent, callback);
  requireProjectFormat(project, componentV2ProjectFormat);
  synchronizeBlueprintSignatures(project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  assert.equal(effectiveCharacter(project, 'derived_actor')?.blueprintId, callback.id);
  delete parent.componentDefinition;
  parent.nodes[0].pins = blueprintNodeDefaults('event').pins;
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].actions.push({ kind: 'blueprint', blueprintId: parent.id });
  assert.equal(project.blueprints.some(graph => graph.componentDefinition?.version === 2), false);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const { book, diagnostics, media } = compileGodotStory(project, {}, 'saved-character');
  assert.deepEqual(diagnostics, []);
  const actions = Object.values(book.stageActions).flat().map(variant => variant.action);
  assert.equal(actions.length, 1);
  const [action] = actions;
  assert.ok(action.kind === 'show');
  assert.equal(action.actor.characterId, 'derived_actor');
  assert.equal(action.actor.assetId, 'portrait');
  assert.deepEqual(media.get('portrait')?.location, { nodeId: passage.id, lineId: passage.lines[0].id });
});
