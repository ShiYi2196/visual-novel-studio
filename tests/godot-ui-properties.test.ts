import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { setBlueprintUiPropertyRows } from '../src/core/blueprint-ui-property-batch';
import { lowerBlueprintGraph } from '../src/core/blueprints/lowering';
import { createProject, type BlueprintGraph, type BlueprintNode } from '../src/core/model';
import { createUiEventGraph, createUiParameterBinding } from '../src/core/ui-logic';
import { insertUiObject } from '../src/core/ui-objects';
import { compileGodotStory } from '../src/runtime/godot-story';
import { godotUiEvents } from '../src/runtime/godot-ui-events';

function setup() {
  const project = createProject('值班室');
  project.ui.pages = { say: { layout: 'custom' } };
  project.variables.push({ id: 'message', name: '广播', type: 'string', initial: '请稍候', persistent: false });
  insertUiObject(project, 'ui:say', 'text', { text: '', binding: 'dialogue', x: .1, y: .72, width: .8, height: .2 });
  const root = insertUiObject(project, 'ui:say', 'text', { text: '设计文字', x: .2, y: .1, width: .6, height: .15 });
  const member = project.ui.components.find(component => component.objectId === root.id)!;
  const graph = createUiEventGraph(project, 'ui:say', '显示广播');
  return { project, root, member, graph };
}

function add(graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties']) {
  const node = blueprintNodeDefaults(type, graph.nodes.length);
  node.properties = properties;
  graph.nodes.push(node);
  return node;
}

function chain(graph: BlueprintGraph, ...nodes: BlueprintNode[]) {
  let previous = graph.nodes[0];
  for (const node of nodes) {
    assert.equal(connectBlueprintPins(graph, previous.id, previous.type === 'event' ? 'exec' : 'exec_out', node.id, 'exec_in'), undefined);
    previous = node;
  }
}

test('编辑器生成的界面参数联动可直接编译为显示、循环更新两个入口，原工程保持不变', () => {
  const { project, member } = setup();
  const binding = createUiParameterBinding(project, member.id, 'text', 'message', 'ui:say');
  const original = structuredClone(project);
  const { book, warnings, diagnostics } = compileGodotStory(project, {}, 'property');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const page = book.ui.dialogue!;
  assert.equal(page.onShow?.length, 1);
  assert.equal(page.timers?.length, 1);
  assert.equal(page.timers?.[0].interval, .05);
  assert.equal(page.timers?.[0].repeat, true);
  assert.equal(page.pageProperties?.[`text:${member.id}`].initial, '设计文字');
  assert.deepEqual(book.uiEvents!.entries.map(entry => entry.graphId), [binding.id, binding.id]);
  assert.deepEqual(project, original);
});

test('同一组件的成组属性在一条指令中求值，按对象和组件接线也能读取、单项重置', () => {
  const { project, graph, member, root } = setup();
  const getRoot = add(graph, 'getUiObject', { pageId: 'ui:say', objectId: root.id });
  const getMember = add(graph, 'getUiObjectComponent', { pageId: 'ui:say', memberId: member.id, memberKind: 'text' });
  const write = add(graph, 'setUiProperty', { property: 'text', value: '已到港', value_color: '#ddee33', value_size: 30 });
  setBlueprintUiPropertyRows(write, [{ id: 'value', property: 'text', writeMode: 'override' },
    { id: 'value_color', property: 'textColor', writeMode: 'override' }, { id: 'value_size', property: 'fontSize', writeMode: 'override' }]);
  const read = add(graph, 'getUiProperty', { property: 'text', componentId: member.id });
  const store = add(graph, 'setVariable', { variableId: 'message', value: '' });
  const reset = add(graph, 'resetUiProperty', { property: 'textColor', componentId: member.id });
  const initial = add(graph, 'getUiDefault', { property: 'text', componentId: member.id });
  const another = add(graph, 'setUiProperty', { property: 'text', componentId: member.id });
  chain(graph, write, store, reset, another);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, getRoot.id, 'object', getMember.id, 'object'), undefined);
  assert.equal(connectBlueprintPins(graph, getMember.id, 'component', write.id, 'componentId'), undefined);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', store.id, 'value'), undefined);
  assert.equal(connectBlueprintPins(graph, initial.id, 'value', another.id, 'value'), undefined);
  const events = godotUiEvents(project);
  events.bind('ui:say', [{ graphId: graph.id }]);
  const effects = events.data()!.entries[0].blocks.flatMap(block => block.statements).filter(statement => statement.kind === 'effect');
  const writes = effects.filter(effect => effect.effectId === 'writeUiProperties');
  assert.equal(writes.length, 3);
  const batch = writes[0].args[1];
  assert.ok(batch.kind === 'makeRecord');
  assert.deepEqual(Object.keys(batch.fields), ['text', 'textColor', 'fontSize'].map(property => `${property}:${member.id}`));
  assert.deepEqual(writes[1].args[1], { kind: 'const', dataType: 'string', value: `textColor:${member.id}` });
  assert.match(JSON.stringify(writes[2]), /设计文字/);
  assert.match(JSON.stringify(effects.find(effect => effect.effectId === 'setVariable')), /uiProperty/);
  assert.ok(lowerBlueprintGraph(project, graph, { profile: 'godot-flow' }).diagnostics.length);
  getRoot.properties.pageId = 'ui:main';
  assert.throws(() => godotUiEvents(project).bind('ui:say', [{ graphId: graph.id }]), /本页/);
});

test('初始隐藏对象通过本页绑定保留完整子树，换页后不能访问', () => {
  const { project, root, member, graph } = setup();
  root.visible = false;
  const show = add(graph, 'setUiProperty', { property: 'visible', componentId: root.id, value: true });
  chain(graph, show);
  const { book, diagnostics, warnings } = compileGodotStory(project, {}, 'hidden');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const page = book.ui.dialogue!;
  assert.equal(page.pageProperties?.[`visible:${root.id}`].initial, false);
  assert.ok(page.layers.find(layer => layer.id === member.id)?.gates?.length);
  assert.throws(() => godotUiEvents(project).bind('ui:choice', [{ graphId: graph.id }]), /当前页面/);
});

test('对象的位置、旋转和子组件区域接入同一个动态布局，设计值保留', () => {
  const { project, graph, root, member } = setup();
  const move = add(graph, 'setUiProperty', { componentId: root.id, property: 'x', value: .6 });
  const turn = add(graph, 'setUiProperty', { componentId: root.id, property: 'layoutRotation', value: 24 });
  const adjust = add(graph, 'setUiProperty', { componentId: member.id, property: 'regionWidth', value: .5 });
  chain(graph, move, turn, adjust);
  synchronizeBlueprintSignatures(project);
  const { book, diagnostics, warnings } = compileGodotStory(project, {}, 'layout');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const layout = book.ui.dialogue!.layout!;
  const parent = layout.nodes.find(node => node.id === `ui:say/${root.id}`)!;
  const child = layout.nodes.find(node => node.id === `ui:say/${member.id}`)!;
  assert.equal(parent.bindings?.x.initial, root.x);
  assert.equal(parent.bindings?.rotation.initial, 0);
  assert.equal(child.bindings?.width.initial, 1);
  assert.equal(child.parent, parent.id);
  assert.equal(book.ui.dialogue?.layers.find(layer => layer.id === member.id)?.frame.layoutId, child.id);
});

test('整组写入拒绝非法颜色、范围和只读关联，双向同步记录真实目标参数', () => {
  const { project, graph, member } = setup();
  const write = add(graph, 'setUiProperty', { property: 'text', componentId: member.id, value: '已到港', value_alpha: 1.5, value_color: 'blue' });
  setBlueprintUiPropertyRows(write, [{ id: 'value', property: 'text', writeMode: 'override' },
    { id: 'value_alpha', property: 'opacity', writeMode: 'override' }, { id: 'value_color', property: 'textColor', writeMode: 'override' }]);
  chain(graph, write);
  synchronizeBlueprintSignatures(project);
  const binding = () => {
    const events = godotUiEvents(project);
    events.bind('ui:say', [{ graphId: graph.id }]);
    return events;
  };
  assert.throws(binding, /范围/);
  write.properties.value_alpha = .65;
  assert.throws(binding, /颜色/);
  write.properties.value_color = '#baabac';
  member.propertyControls = { text: { mode: 'follow', parameterId: 'message' } };
  assert.throws(binding, /单向关联/);
  member.propertyControls.text!.mode = 'sync';
  assert.equal(binding().properties('ui:say').fields().pageProperties?.[`text:${member.id}`].parameterId, 'message');
});
