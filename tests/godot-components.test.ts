import assert from 'node:assert/strict';
import test from 'node:test';
import { godotComponentsFixture } from '../scripts/lib/godot-components-fixture';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createBlueprintIrVm } from '../src/core/blueprints/ir-vm';
import type { IrValue } from '../src/core/blueprints/ir';
import { lowerBlueprintGraph } from '../src/core/blueprints/lowering';
import { compileGodotStory } from '../src/runtime/godot-story';

test('常驻蓝图程序按定义复用，事件入口、挂载值和私有状态各自独立', () => {
  const project = godotComponentsFixture();
  const before = structuredClone(project);
  const { book, diagnostics } = compileGodotStory(project, {}, 'components');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(project, before);
  const host = book.componentHost!;
  assert.deepEqual(Object.keys(book.programs), []);
  assert.deepEqual(Object.keys(host.programs), ['runtime_counter', 'runtime_listener']);
  assert.deepEqual(host.instances.map(owner => owner.id), ['counter_a', 'counter_b', 'listener']);
  const [first, second, listener] = host.instances;
  assert.notEqual(first.state, second.state);
  assert.equal(second.activeId, 'active_b');
  assert.equal(first.fields.current.id, 'value_a');
  assert.equal(second.fields.current.id, 'value_b');
  assert.equal(listener.events[0].message, 'counter.ready');
  assert.deepEqual(host.programs.runtime_counter.entries.map(entry => entry.id), ['entry:counter_show', 'entry:counter_timer', 'entry:counter_hide']);
  const writes = new Map<string, IrValue>();
  const messages: (readonly IrValue[])[] = [];
  const vm = createBlueprintIrVm(host.programs, {
    readState: (scope, key) => scope === 'component' ? writes.get(key) : undefined,
    writeState(scope, key, value) { assert.equal(scope, 'component'); writes.set(key, value); },
    effect(effect, args, scope) { assert.equal(effect, 'sendComponentMessage'); assert.equal(scope, 'component'); messages.push(args); },
  });
  const start = vm.start(first.graphId, first.inputs, { entryId: 'entry:counter_show' });
  assert.equal(start.status, 'completed', start.error?.message);
  assert.deepEqual(messages, [['counter.ready', 10]]);
  const tick = vm.start(first.graphId, { ...first.inputs, 'event:count': 2, 'event:elapsed': 1 }, { entryId: 'entry:counter_timer' });
  assert.equal(tick.status, 'completed', tick.error?.message);
  assert.equal(writes.get('state:count'), 2);
  assert.equal(writes.get('variable:current'), 12);
  assert.equal(messages.length, 1);
  assert.equal(createBlueprintIrVm(host.programs).start(first.graphId, first.inputs).status, 'failed');
  assert.equal(vm.start(first.graphId, first.inputs, { entryId: 'entry:unknown' }).status, 'failed');
});

test('组件事件引脚、普通参数来源和声明的同步辅助函数使用同一份编译规则', () => {
  const project = godotComponentsFixture();
  const counter = project.blueprints[0];
  const timer = counter.nodes.find(node => node.id === 'counter_timer')!;
  const count = counter.nodes.find(node => node.type === 'getComponentEventValue' && node.properties.key === 'count')!;
  for (const link of counter.links.filter(link => link.fromNodeId === count.id)) {
    link.fromNodeId = timer.id;
    link.fromPinId = 'count';
  }
  project.gameRuntime!.objects[0].components[0].behavior!.inputs.seed = { source: 'parameter', parameterId: 'message_sum' };
  const helper = createBlueprintGraph('function', '同步辅助函数');
  const call = blueprintNodeDefaults('callFunction');
  call.properties = { graphId: helper.id };
  counter.nodes.push(call);
  project.blueprints.push(helper);
  synchronizeBlueprintSignatures(project);
  const last = counter.nodes.find(node => node.type === 'sendComponentMessage')!;
  assert.equal(connectBlueprintPins(counter, last.id, 'exec_out', call.id, 'exec_in'), undefined);
  assert.match(compileGodotStory(project, {}, 'test').diagnostics.map(issue => issue.message).join(' '), /函数没有在组件能力中声明/);
  const definition = counter.componentDefinition!;
  assert.ok(definition.version === 2);
  definition.capabilities!.functions = [helper.id];
  const { book, diagnostics } = compileGodotStory(project, {}, 'test');
  assert.deepEqual(diagnostics, []);
  assert.ok(book.componentHost!.programs[helper.id]);
  assert.equal(book.componentHost!.instances[0].sources.seed.parameter, 'message_sum');
  assert.match(JSON.stringify(book.componentHost!.programs.runtime_counter.blocks), /event:counter_timer:count/);
  helper.nodes.push(blueprintNodeDefaults('delay'));
  assert.match(compileGodotStory(project, {}, 'test').diagnostics.map(issue => issue.message).join(' '), /常驻组件不能/);
});

test('编译拒绝未授权访问、冲突的消息和跨宿主调用，停用的挂载不参与', () => {
  const project = godotComponentsFixture();
  const [counter, listener] = project.blueprints;
  const diagnostics = () => compileGodotStory(project, {}, 'test').diagnostics.map(item => item.message).join(' ');
  const binding = project.gameRuntime!.objects[0].components[0].behavior!;
  binding.inputs.current = { source: 'variable', variableId: 'value_a', access: 'read' };
  assert.match(diagnostics(), /甲钟塔.*允许修改/);
  binding.enabled = false;
  assert.equal(diagnostics(), '');
  const read = blueprintNodeDefaults('getVariable');
  read.properties = { variableId: 'message_sum' };
  counter.nodes.push(read);
  assert.match(diagnostics(), /乙钟塔.*未获得.*读取权限/);
  counter.nodes.pop();
  const definition = listener.componentDefinition!;
  assert.ok(definition.version === 2);
  definition.messages![0].payloadType = 'string';
  assert.match(diagnostics(), /载荷类型与其他常驻组件不一致/);
  definition.messages![0].payloadType = 'number';
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].actions = [{ kind: 'blueprint', blueprintId: counter.id }];
  assert.match(diagnostics(), /组件定义|挂载实例/);
  assert.equal(lowerBlueprintGraph(project, counter, { profile: 'godot-flow', componentSlots: new Map() }).blocks.length, 0);
  assert.equal(lowerBlueprintGraph(project, counter, { profile: 'godot-component-transaction' }).blocks.length, 0);
});
