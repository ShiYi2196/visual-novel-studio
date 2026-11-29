import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { uiScriptInputSchema, uiScriptBehaviorSchema, type UiBehaviorDefinitionV2, type UiScriptBehavior } from '../src/core/behavior-script-schema';
import { componentFieldPinType, componentInitialState, uiComponentArguments } from '../src/core/component-v2-contract';
import { componentInputsProblem } from '../src/core/component-v2-execution';
import type { ComponentField, ComponentValue } from '../src/core/component-v2-schema';
import { createProject, type UiComponent } from '../src/core/model';
import { inspectUiBehaviorBindings, uiScriptArguments, uiScriptBehaviorProblems, uiScriptEventNames } from '../src/core/ui-script-behaviors';
import { mutateProject } from '../src/core/project-mutation';

function fixture() {
  const project = createProject('组件事件输入');
  const graph = createBlueprintGraph('function', '多事件组件');
  graph.id = 'event_inputs';
  const root = graph.nodes.find(node => node.type === 'event')!;
  const events = ['show', 'valueChanged', 'textCommitted', 'timer', 'message'] as const;
  graph.nodes = events.map((_event, index) => ({ ...structuredClone(root), id: `entry_${index}` }));
  graph.links = [];
  graph.exposedInputs = [];
  const definition: UiBehaviorDefinitionV2 = {
    version: 2, fields: {},
    events: events.map((event, index) => ({ id: `event_${index}`, event, entryNodeId: `entry_${index}`, ...(event === 'timer' ? { intervalSeconds: 1 } : {}), ...(event === 'message' ? { message: 'signal' } : {}) })),
    messages: [{ name: 'signal', payloadType: 'number' }],
    capabilities: { receives: ['signal'] },
  };
  graph.componentDefinition = definition;
  const behavior: UiScriptBehavior = { id: 'mount', graphId: graph.id, version: 2, definition: true, event: 'show', inputs: {}, eventSources: { event_1: 'number_control', event_2: 'text_control' } };
  const owner: UiComponent = { id: 'owner', page: 'say', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1, scriptBehaviors: [behavior] };
  const numeric: UiComponent = { id: 'number_control', page: 'say', kind: 'preference', text: '', x: 0, y: 0, width: 1, height: 1, parameterId: 'numeric_value' };
  const text: UiComponent = { ...numeric, id: 'text_control', parameterId: 'text_value' };
  project.variables = [{ id: 'numeric_value', name: '数值', type: 'number', initial: 0, persistent: false }, { id: 'text_value', name: '文字', type: 'string', initial: '', persistent: false }];
  project.blueprints = [graph];
  project.ui.components = [owner, numeric, text];
  const field = (id: string, value: ComponentField, source: UiScriptBehavior['inputs'][string], required = false) => {
    graph.exposedInputs.push({ id, name: id, direction: 'input', dataType: componentFieldPinType(value), required });
    definition.fields![id] = value;
    behavior.inputs[id] = source;
  };
  const onlyEvents = (...kinds: UiScriptBehavior['event'][]) => {
    definition.events = definition.events!.filter(event => kinds.includes(event.event));
    behavior.eventSources = Object.fromEntries(Object.entries(behavior.eventSources ?? {}).filter(([id]) => definition.events!.some(event => event.id === id)));
  };
  const inspect = () => inspectUiBehaviorBindings(project, project.ui.components);
  const args = (payload: Record<string, ComponentValue> = {}) => uiComponentArguments(graph, behavior, owner.id, payload, { parameter: () => undefined });
  return { project, graph, definition, behavior, owner, field, onlyEvents, inspect, args };
}

test('timer input sources persist count and elapsed without changing legacy source names', () => {
  for (const source of ['count', 'elapsed', 'value', 'previous', 'message', 'self', 'source', 'messageName'] as const) assert.deepEqual(uiScriptInputSchema.parse({ source }), { source });
  const { behavior } = fixture();
  behavior.inputs = { ticks: { source: 'count' }, seconds: { source: 'elapsed' } };
  assert.deepEqual(uiScriptBehaviorSchema.parse(behavior).inputs, behavior.inputs);
  assert.equal(uiScriptEventNames.show, '页面显示');
  assert.equal(uiScriptEventNames.hide, '页面关闭');
});

test('timer payloads preserve cumulative values and use optional defaults in other events', () => {
  const { field, inspect, args } = fixture();
  field('ticks', { type: 'number', defaultValue: 0 }, { source: 'count' });
  field('seconds', { type: 'number', defaultValue: 0 }, { source: 'elapsed' });
  field('sample', { type: 'number' }, { source: 'count' });
  const result = inspect();
  assert.deepEqual(result.problems, []);
  assert.equal(result.bindings.length, 5);
  assert.deepEqual(args(), { ticks: 0, seconds: 0, sample: 0 });
  assert.deepEqual(args({ count: 4, elapsed: 4.25 }), { ticks: 4, seconds: 4.25, sample: 4 });
  assert.deepEqual(args({ count: '不适用', elapsed: false }), { ticks: 0, seconds: 0, sample: 0 });
});

test('numeric and text event bindings coexist and only matching fields consume the payload', () => {
  const { field, inspect, args } = fixture();
  field('numeric', { type: 'number', defaultValue: 5 }, { source: 'value' });
  field('text', { type: 'string', defaultValue: '待填写' }, { source: 'value' });
  field('optional', { type: 'boolean' }, { source: 'value' });
  assert.deepEqual(inspect().problems, []);
  assert.deepEqual(args({ value: 7 }), { numeric: 7, text: '待填写', optional: false });
  assert.deepEqual(args({ value: '新内容' }), { numeric: 5, text: '新内容', optional: false });
});

test('zero false and empty text are compatible event values rather than missing input', () => {
  const { field, args } = fixture();
  field('numeric', { type: 'number', defaultValue: 5 }, { source: 'value' });
  field('flag', { type: 'boolean', defaultValue: true }, { source: 'value' });
  field('text', { type: 'string', defaultValue: '默认' }, { source: 'value' });
  assert.deepEqual(args({ value: 0 }), { numeric: 0, flag: true, text: '默认' });
  assert.deepEqual(args({ value: false }), { numeric: 5, flag: false, text: '默认' });
  assert.deepEqual(args({ value: '' }), { numeric: 5, flag: true, text: '' });
});

test('previous is available on value changes but not text submissions', () => {
  const { field, onlyEvents, inspect, args, graph, definition } = fixture();
  field('previous_text', { type: 'string', defaultValue: '默认' }, { source: 'previous' });
  onlyEvents('textCommitted');
  assert.deepEqual(inspect().problems, []);
  assert.deepEqual(args({ value: '新内容' }), { previous_text: '默认' });
  graph.exposedInputs[0].required = true;
  assert.match(inspect().problems.map(problem => problem.message).join('；'), /当前事件不提供此类型的值/);
  definition.events![0].event = 'valueChanged';
  assert.deepEqual(inspect().problems, []);
  assert.deepEqual(args({ previous: '旧内容' }), { previous_text: '旧内容' });
});

test('message fields tolerate different message payload types only when optional', () => {
  const { field, onlyEvents, inspect, args, graph, definition } = fixture();
  onlyEvents('message');
  definition.messages!.push({ name: 'text_signal', payloadType: 'string' });
  definition.capabilities!.receives!.push('text_signal');
  definition.events!.push({ ...definition.events![0], id: 'text_message', message: 'text_signal' });
  field('numeric', { type: 'number', defaultValue: 5 }, { source: 'message' });
  field('text', { type: 'string', defaultValue: '等待消息' }, { source: 'message' });
  assert.deepEqual(inspect().problems, []);
  assert.deepEqual(args({ message: 3 }), { numeric: 3, text: '等待消息' });
  assert.deepEqual(args({ message: '完成' }), { numeric: 5, text: '完成' });
  graph.exposedInputs[0].required = true;
  assert.match(inspect().problems.map(problem => problem.message).join('；'), /消息载荷与字段类型不符/);
});

test('message events also expose the runtime value payload alias', () => {
  const { field, onlyEvents, inspect, args } = fixture();
  onlyEvents('message');
  field('numeric', { type: 'number', defaultValue: 5 }, { source: 'value' }, true);
  assert.deepEqual(inspect().problems, []);
  assert.deepEqual(args({ message: 3, value: 3 }), { numeric: 3 });
});

test('required timer sources reject incompatible types and events even with defaults', () => {
  for (const source of ['count', 'elapsed'] as const) {
    const { field, onlyEvents, inspect } = fixture();
    field('required_value', { type: 'number', defaultValue: 0 }, { source }, true);
    assert.match(inspect().problems.map(problem => problem.message).join('；'), /当前事件不提供此类型的值/);
    onlyEvents('timer');
    assert.deepEqual(inspect().problems, []);
  }
  const { field, onlyEvents, inspect } = fixture();
  onlyEvents('timer');
  field('required_text', { type: 'string', defaultValue: '默认' }, { source: 'count' }, true);
  assert.match(inspect().problems.map(problem => problem.message).join('；'), /当前事件不提供此类型的值/);
});

test('required incompatible payloads remain errors instead of silently taking defaults', () => {
  for (const source of ['value', 'previous', 'message', 'count', 'elapsed'] as const) {
    const { field, graph, args } = fixture();
    field('required_value', { type: 'number', defaultValue: 5 }, { source }, true);
    const inputs = args({ [source]: '类型不符' });
    assert.equal(inputs.required_value, '类型不符');
    assert.match(componentInputsProblem(graph, inputs)!, /需要数值/);
  }
});

test('rich optional defaults are cloned and matching list item or range errors are not hidden', () => {
  const { field, graph, args } = fixture();
  const items = [1, 2], motion = { x: .2, scaleX: 1 };
  field('items', { type: 'list', itemType: 'number', defaultValue: items }, { source: 'message' });
  field('motion', { type: 'uiTransform', defaultValue: motion }, { source: 'message' });
  field('bounded', { type: 'number', min: 0, max: 10, defaultValue: 5 }, { source: 'value' });
  const inputs = args({ message: '不适用' });
  assert.deepEqual(inputs, { items, motion, bounded: 5 });
  assert.notEqual(inputs.items, items);
  assert.notEqual(inputs.motion, motion);
  (inputs.items as number[]).push(99);
  assert.deepEqual(args().items, [1, 2]);
  const rangeError = args({ value: 11 });
  assert.equal(rangeError.bounded, 11);
  assert.match(componentInputsProblem(graph, rangeError)!, /不能大于 10/);
  const itemError = args({ message: ['错误项'] });
  assert.deepEqual(itemError.items, ['错误项']);
  assert.match(componentInputsProblem(graph, itemError)!, /第 1 项/);
  assert.deepEqual(args({ message: { x: .5 } }).motion, { x: .5 });
});

test('optional payload fallback validates referenced defaults and accepts an empty optional reference', () => {
  const { field, definition, inspect } = fixture();
  field('icon', { type: 'asset', defaultValue: 'missing_asset' }, { source: 'count' });
  assert.match(inspect().problems.map(problem => problem.message).join('；'), /素材不存在或类型不匹配/);
  definition.fields!.icon.defaultValue = '';
  assert.deepEqual(inspect().problems, []);
});

test('non-event sources retain their validation errors instead of using optional defaults', () => {
  const { field, graph, behavior, owner, args } = fixture();
  field('numeric', { type: 'number', defaultValue: 5 }, { source: 'constant', value: '类型不符' });
  assert.equal(args().numeric, '类型不符');
  assert.match(componentInputsProblem(graph, args())!, /需要数值/);
  behavior.inputs.numeric = { source: 'parameter', parameterId: 'text_value' };
  const values = uiComponentArguments(graph, behavior, owner.id, {}, { parameter: () => '类型不符' });
  assert.equal(values.numeric, '类型不符');
  assert.match(componentInputsProblem(graph, values)!, /需要数值/);
});

test('rich component arguments validate inside project drafts and detach from pending values', () => {
  const { project, field, owner } = fixture();
  field('items', { type: 'list', itemType: 'number' }, { source: 'constant', value: [3, 4] });
  field('motion', { type: 'uiTransform' }, { source: 'constant', value: { x: .5 } });
  field('fallback_items', { type: 'list', itemType: 'number', defaultValue: [1, 2] }, { source: 'message' });
  field('fallback_motion', { type: 'uiTransform', defaultValue: { opacity: .8 } }, { source: 'count' });
  assert.deepEqual(uiScriptBehaviorProblems(project, owner, project.ui.components), []);
  let captured: Record<string, ComponentValue> = {};
  const next = mutateProject(project, draft => {
    const draftOwner = draft.ui.components[0], behavior = draftOwner.scriptBehaviors![0];
    const items = behavior.inputs.items, motion = behavior.inputs.motion;
    assert.ok(items.source === 'constant' && Array.isArray(items.value));
    assert.ok(motion.source === 'constant' && typeof motion.value === 'object' && !Array.isArray(motion.value));
    items.value[0] = 13;
    motion.value.x = .7;
    assert.deepEqual(uiScriptBehaviorProblems(draft, draftOwner, draft.ui.components), []);
    captured = uiComponentArguments(draft.blueprints[0], behavior, draftOwner.id, {}, { parameter: () => undefined });
  });
  assert.deepEqual(captured, { items: [13, 4], motion: { x: .7 }, fallback_items: [1, 2], fallback_motion: { opacity: .8 } });
  assert.deepEqual(uiScriptBehaviorProblems(next, next.ui.components[0], next.ui.components), []);
  (captured.items as number[]).push(99);
  assert.deepEqual(next.ui.components[0].scriptBehaviors![0].inputs.items, { source: 'constant', value: [13, 4] });
  assert.deepEqual(project.ui.components[0].scriptBehaviors![0].inputs.items, { source: 'constant', value: [3, 4] });
  let draftProblems: string[] = [];
  const invalid = mutateProject(next, draft => {
    const items = draft.ui.components[0].scriptBehaviors![0].inputs.items;
    assert.ok(items.source === 'constant' && Array.isArray(items.value));
    items.value[0] = '类型不符';
    draftProblems = uiScriptBehaviorProblems(draft, draft.ui.components[0], draft.ui.components);
  });
  assert.match(draftProblems.join('；'), /第 1 项/);
  assert.deepEqual(draftProblems, uiScriptBehaviorProblems(invalid, invalid.ui.components[0], invalid.ui.components));
});

test('instance state created from a draft captures pending lists and transforms without retaining proxies', () => {
  const { project, definition } = fixture();
  definition.state = [{ id: 'items', name: '队列', type: 'list', itemType: 'number', initial: [1] },
    { id: 'motion', name: '变换', type: 'uiTransform', initial: { x: .2 } }];
  let first: Record<string, ComponentValue> = {}, second: Record<string, ComponentValue> = {};
  const next = mutateProject(project, draft => {
    const graph = draft.blueprints[0];
    assert.ok(graph.componentDefinition?.version === 2);
    const items = graph.componentDefinition.state![0].initial, motion = graph.componentDefinition.state![1].initial;
    assert.ok(Array.isArray(items));
    assert.ok(typeof motion === 'object' && !Array.isArray(motion));
    items.push(2);
    motion.x = .6;
    first = componentInitialState(graph);
    second = componentInitialState(graph);
  });
  assert.deepEqual(first, { items: [1, 2], motion: { x: .6 } });
  (first.items as number[]).push(3);
  (first.motion as { x: number }).x = .9;
  assert.deepEqual(second, { items: [1, 2], motion: { x: .6 } });
  assert.deepEqual(componentInitialState(next.blueprints[0]), second);
  assert.deepEqual(componentInitialState(project.blueprints[0]), { items: [1], motion: { x: .2 } });
});

test('event source fields resolve the actual same-page triggering component instead of the mounting root', () => {
  const { field, onlyEvents, inspect, args, owner } = fixture();
  onlyEvents('valueChanged', 'textCommitted');
  field('trigger', { type: 'component', targetKind: 'preference' }, { source: 'source' }, true);
  assert.deepEqual(inspect().problems, []);
  assert.deepEqual(inspect().bindings.map(binding => binding.source.id), ['number_control', 'text_control']);
  assert.deepEqual(args({ source: 'number_control' }), { trigger: 'number_control' });
  assert.notEqual(args({ source: 'number_control' }).trigger, owner.id);
});

test('lifecycle source fields reference the mounting object and preserve object versus component constraints', () => {
  const { field, onlyEvents, definition, graph, owner, inspect, args } = fixture();
  onlyEvents('show', 'timer', 'message');
  field('trigger', { type: 'object' }, { source: 'source' }, true);
  assert.deepEqual(inspect().problems, []);
  assert.deepEqual(args({ source: owner.id }), { trigger: owner.id });
  definition.fields!.trigger = { type: 'component' };
  assert.match(inspect().problems.map(problem => problem.message).join('；'), /需要对象上的组件/);
  definition.fields!.trigger = { type: 'string' };
  graph.exposedInputs[0].dataType = 'string';
  assert.match(inspect().problems.map(problem => problem.message).join('；'), /触发对象来源只用于对象或组件字段/);
});

test('event source fields reject wrong component kinds foreign pages missing sources and repeated rows', () => {
  const { project, behavior, field, onlyEvents, definition, inspect } = fixture();
  onlyEvents('valueChanged');
  field('trigger', { type: 'component', targetKind: 'text' }, { source: 'source' });
  assert.match(inspect().problems.map(problem => problem.message).join('；'), /目标组件类型不匹配/);
  definition.fields!.trigger.targetKind = 'preference';
  project.ui.components[1].page = 'main';
  assert.match(inspect().problems.map(problem => problem.message).join('；'), /当前页面/);
  project.ui.components[1].page = 'say';
  behavior.eventSources!.event_1 = 'missing';
  assert.match(inspect().problems.map(problem => problem.message).join('；'), /当前页面/);
  behavior.eventSources!.event_1 = 'number_control';
  project.ui.components[1].repeat = { source: 'history' };
  assert.match(inspect().problems.map(problem => problem.message).join('；'), /同页支持/);
});

test('event source references cannot cross custom pages even when a caller supplies peers from both pages', () => {
  const { project, owner, field, onlyEvents } = fixture();
  onlyEvents('valueChanged');
  field('trigger', { type: 'component' }, { source: 'source' });
  project.ui.components.forEach(component => { component.page = 'custom'; });
  const numeric = project.ui.components[1];
  project.ui.customPages = [{ id: 'owner_page', name: '组件所在页', modal: true, components: [owner] },
    { id: 'foreign_page', name: '其他页', modal: true, components: [numeric] }];
  assert.match(inspectUiBehaviorBindings(project, [owner, numeric], [owner]).problems.map(problem => problem.message).join('；'), /触发对象必须属于当前页面/);
});

test('message names use the subscribed channel independent of payload type and only message events supply them', () => {
  const { field, graph, onlyEvents, definition, inspect, args } = fixture();
  field('channel', { type: 'string', defaultValue: '尚无消息' }, { source: 'messageName' });
  field('optional_channel', { type: 'string' }, { source: 'messageName' });
  assert.deepEqual(inspect().problems, []);
  assert.deepEqual(args(), { channel: '尚无消息', optional_channel: '' });
  assert.deepEqual(args({ messageName: 'signal', message: 5 }), { channel: 'signal', optional_channel: 'signal' });
  graph.exposedInputs[0].required = true;
  assert.match(inspect().problems.map(problem => problem.message).join('；'), /消息名称仅由收到消息事件提供/);
  onlyEvents('message');
  delete definition.messages![0].payloadType;
  assert.deepEqual(inspect().problems, []);
  assert.deepEqual(args({ messageName: 'signal' }), { channel: 'signal', optional_channel: 'signal' });
});

test('message name fields validate type enum choices and reject variable-reference aliases', () => {
  const { field, onlyEvents, graph, definition, inspect, args } = fixture();
  onlyEvents('message');
  field('channel', { type: 'number', defaultValue: 7 }, { source: 'messageName' }, true);
  assert.match(inspect().problems.map(problem => problem.message).join('；'), /类型为文字/);
  graph.exposedInputs[0].required = false;
  assert.deepEqual(inspect().problems, []);
  assert.deepEqual(args({ messageName: 'signal' }), { channel: 7 });
  graph.exposedInputs[0].dataType = 'string';
  definition.fields!.channel = { type: 'enum', options: [{ value: 'signal', label: '信号' }] };
  assert.deepEqual(inspect().problems, []);
  definition.fields!.channel.options = [{ value: 'other', label: '其他' }];
  assert.match(inspect().problems.map(problem => problem.message).join('；'), /不在已声明的选项/);
  definition.fields!.channel = { type: 'variable', access: 'read' };
  assert.match(inspect().problems.map(problem => problem.message).join('；'), /消息名称是文字.*作品变量引用/);
});

test('v1 bindings reject the new sources and keep their legacy argument behavior', () => {
  const { project, graph, behavior, owner, field, inspect } = fixture();
  field('trigger', { type: 'component' }, { source: 'source' });
  field('channel', { type: 'string' }, { source: 'messageName' });
  graph.componentDefinition = { version: 1 };
  graph.nodes = [graph.nodes[0]];
  delete behavior.version;
  delete behavior.eventSources;
  const problems = inspect().problems;
  assert.equal(problems.filter(problem => /仅用于第二版组件/.test(problem.message)).length, 2);
  assert.deepEqual(uiScriptArguments(graph, behavior, owner.id, { source: 'number_control', messageName: 'signal' }, () => undefined), {});
  behavior.inputs = { trigger: { source: 'component', componentId: 'number_control' }, channel: { source: 'constant', value: '旧名称' } };
  assert.deepEqual(inspectUiBehaviorBindings(project, project.ui.components).problems, []);
  assert.deepEqual(uiScriptArguments(graph, behavior, owner.id, {}, () => undefined), { trigger: 'number_control', channel: '旧名称' });
});
