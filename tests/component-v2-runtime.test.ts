import assert from 'node:assert/strict';
import test from 'node:test';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject, type BlueprintGraph, type Project } from '../src/core/model';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { uiScriptBehaviorProblems } from '../src/core/ui-script-behaviors';

const script = (id: string, source: string, version: 1 | 2 = 2): BlueprintGraph => ({ ...createBlueprintGraph('function', id), id, nodes: [], script: { version, language: 'vns-ts', source }, ...behaviorScriptPins(compileBehaviorScript(source, { version })) });

function fixture() {
  const project = createProject('组件运行时对照');
  const graph = script('counter', 'function entry(target: component, seconds: number, choice: string, color: string, items: list): void {}');
  graph.componentDefinition = {
    version: 2,
    fields: { target: { type: 'component', targetKind: 'text' }, seconds: { type: 'number', min: 0, max: 10, defaultValue: 5 }, choice: { type: 'enum', options: [{ value: 'a', label: '甲' }], defaultValue: 'a' }, color: { type: 'color', defaultValue: '#123456' }, items: { type: 'list', itemType: 'number', maxItems: 3, defaultValue: [] } },
    state: [{ id: 'remaining', name: '剩余', type: 'number', initial: 5 }],
    events: [{ id: 'start', event: 'show', scriptFunction: 'entry' }, { id: 'tick', event: 'timer', intervalSeconds: 1, scriptFunction: 'entry' }, { id: 'receive', event: 'message', message: 'done', scriptFunction: 'entry' }],
    messages: [{ name: 'done', payloadType: 'number' }],
    capabilities: { objects: [{ fieldId: 'target', access: 'read' }], emits: ['done'], receives: ['done'], functions: ['reader', 'writer'] },
  };
  project.blueprints = [graph, script('reader', 'function read(target: component): string { return getText(target); }', 1), script('writer', 'function write(target: component): void { setText(target, "changed"); }', 1)];
  project.ui.components = [];
  project.ui.customPages = [{ id: 'inventory', name: '组件页', modal: true, components: ['left', 'right', 'other'].map(id => ({ id, kind: 'text', page: 'custom', text: id, x: .1, y: .1, width: .2, height: .1, ...(id === 'left' ? { scriptBehaviors: [{ id: 'counter_mount', graphId: graph.id, definition: true, version: 2, event: 'show', inputs: { target: { source: 'self' } } }] } : {}) })) }];
  return { project, graph };
}

function lifecycleFixture() {
  const { project, graph } = fixture();
  if (graph.componentDefinition?.version !== 2) throw new Error('测试需要第二版组件');
  graph.componentDefinition.events = [...(graph.componentDefinition.events ?? []), { id: 'cleanup', event: 'hide', scriptFunction: 'entry' }];
  project.ui.customPages[0].opening = { presentation: 'overlay', wait: true, input: 'block' };
  project.ui.pageInterfaces = { inventory: { version: 1, inputs: [], outputs: [{ id: 'total', name: '合计', direction: 'output', dataType: 'number', required: false, defaultValue: -1 }, { id: 'confirmed', name: '是否确认', direction: 'output', dataType: 'boolean', required: false, defaultValue: false }] } };
  return project;
}

function dialogueFixture() {
  const project = lifecycleFixture();
  const graph = script('counter', 'function show(target: component, shown: string, hidden: string, seconds: number, count: number): void { setVariable("shown", getVariableNumber("shown") + 1); setState("remaining", seconds); setText(target, String(seconds)); }\nfunction hide(target: component): void { setVariable("hidden", getVariableNumber("hidden") + 1); setText(target, "closed"); }\nfunction tick(target: component, seconds: number, count: number): void { const remaining = max(0, seconds - count); setState("remaining", remaining); setText(target, String(remaining)); }');
  graph.componentDefinition = {
    version: 2,
    fields: { target: { type: 'component', targetKind: 'text' }, shown: { type: 'variable', variableType: 'number', access: 'readWrite' }, hidden: { type: 'variable', variableType: 'number', access: 'readWrite' }, seconds: { type: 'number', defaultValue: 4 }, count: { type: 'number', defaultValue: 0 } },
    state: [{ id: 'remaining', name: '剩余', type: 'number', initial: 0 }, { id: 'poses', name: '变换', type: 'list', itemType: 'uiTransform', initial: [{ x: .2 }] }],
    events: [{ id: 'start', event: 'show', scriptFunction: 'show' }, { id: 'cleanup', event: 'hide', scriptFunction: 'hide' }, { id: 'tick', event: 'timer', intervalSeconds: 1, scriptFunction: 'tick' }],
    capabilities: { objects: [{ fieldId: 'target', access: 'write' }], variables: [{ fieldId: 'shown', access: 'readWrite' }, { fieldId: 'hidden', access: 'readWrite' }] },
  };
  graph.exposedInputs = graph.exposedInputs.map(pin => pin.id === 'count' ? { ...pin, required: false } : pin);
  project.blueprints = [graph];
  project.variables.push(...['show_count', 'hide_count'].map(id => ({ id, name: id, type: 'number' as const, initial: 0, persistent: false })));
  for (const component of project.ui.customPages[0].components.filter(component => component.id !== 'other')) {
    component.scriptBehaviors = [{ id: component.id + '_mount', graphId: graph.id, definition: true, version: 2, event: 'show', inputs: { target: { source: 'self' }, shown: { source: 'variable', variableId: 'show_count', access: 'readWrite' }, hidden: { source: 'variable', variableId: 'hide_count', access: 'readWrite' }, seconds: { source: 'constant', value: component.id === 'left' ? 4 : 7 }, count: { source: 'count' } } }];
    assert.deepEqual(uiScriptBehaviorProblems(project, component), []);
  }
  return project;
}

function preview(project: Project, events: UiPreviewEvent[] = []) {
  const page = project.ui.customPages[0];
  return previewUiLogic(project, page.components, page.id, {}, events, { timed: true, host: 'story' });
}

test('显示时写入组件文本和状态，关闭时执行一次隐藏事件并释放实例', () => {
  const project = lifecycleFixture();
  const graph = script('counter', 'function show(target: component, shown: string, hidden: string): void { setVariable("shown", getVariableNumber("shown") + 1); setState("remaining", 5); setText(target, "shown"); }\nfunction hide(target: component): void { setVariable("hidden", getVariableNumber("hidden") + 1); setState("remaining", 0); setText(target, getText(target) + " closed"); }');
  graph.componentDefinition = { version: 2, fields: { target: { type: 'component', targetKind: 'text' }, shown: { type: 'variable', variableType: 'number', access: 'readWrite' }, hidden: { type: 'variable', variableType: 'number', access: 'readWrite' } }, state: [{ id: 'remaining', name: '剩余', type: 'number', initial: 0 }], events: [{ id: 'start', event: 'show', scriptFunction: 'show' }, { id: 'cleanup', event: 'hide', scriptFunction: 'hide' }], capabilities: { objects: [{ fieldId: 'target', access: 'write' }], variables: [{ fieldId: 'shown', access: 'readWrite' }, { fieldId: 'hidden', access: 'readWrite' }] } };
  project.blueprints = [graph];
  project.variables.push(...['show_count', 'hide_count'].map(id => ({ id, name: id, type: 'number' as const, initial: 0, persistent: false })));
  Object.assign(project.ui.customPages[0].components[0].scriptBehaviors![0].inputs, {
    shown: { source: 'variable', variableId: 'show_count', access: 'readWrite' }, hidden: { source: 'variable', variableId: 'hide_count', access: 'readWrite' },
  });
  assert.deepEqual(uiScriptBehaviorProblems(project, project.ui.customPages[0].components[0]), []);
  project.ui.customPages[0].components.push({ id: 'close', page: 'custom', kind: 'button', action: 'return', text: '返回', x: .1, y: .7, width: .2, height: .1 });
  const before = structuredClone(project);
  const opened = preview(project);
  assert.equal(opened.incomplete, false);
  assert.deepEqual([opened.variables.show_count, opened.variables.hide_count], [1, 0]);
  assert.equal(opened.components.find(row => row.component.id === 'left')?.component.text, 'shown');
  assert.equal(opened.components.find(row => row.component.id === 'right')?.component.text, 'right');
  const closed = preview(project, [{ kind: 'click', componentId: 'close' }]);
  assert.equal(closed.incomplete, false);
  assert.equal(closed.closed, true);
  assert.deepEqual([closed.variables.show_count, closed.variables.hide_count], [1, 1]);
  assert.deepEqual(closed.componentRuntime.instances, {});
  assert.deepEqual(Object.values(opened.componentRuntime.instances).map(instance => [instance.identity.mountId, instance.state.remaining]), [['counter_mount', 5]]);
  assert.deepEqual(project, before);
});

test('共享定义的两个挂载分别读取计时输入，后续预演保留初始快照', () => {
  const project = dialogueFixture();
  const opened = preview(project);
  const ticked = preview(project, [{ kind: 'advance', seconds: 2.1 }]);
  const remaining = (view: ReturnType<typeof preview>) => Object.fromEntries(Object.values(view.componentRuntime.instances)
    .map(instance => [instance.identity.hostId, instance.state.remaining]));
  assert.equal(ticked.incomplete, false);
  assert.equal(ticked.variables.show_count, 2);
  assert.deepEqual(remaining(ticked), { left: 2, right: 5 });
  assert.deepEqual(remaining(opened), { left: 4, right: 7 });
});

test('两个挂载逐条解析消息指定的可写变量，保留只读和未选变量', () => {
  const project = lifecycleFixture();
  const graph = script('counter', 'function show(target: component, chosen: string, reference: string): void {}\nfunction receive(): void { setVariable("chosen", getVariableNumber("chosen") + 1); }');
  graph.exposedInputs = graph.exposedInputs.map(pin => pin.id === 'chosen' ? { ...pin, required: false } : pin);
  graph.componentDefinition = {
    version: 2,
    fields: { target: { type: 'component', targetKind: 'text' }, chosen: { type: 'variable', variableType: 'number', access: 'readWrite' }, reference: { type: 'variable', variableType: 'number', access: 'read' } },
    events: [{ id: 'show', event: 'show', scriptFunction: 'show' }, { id: 'receive', event: 'message', message: 'select', scriptFunction: 'receive' }],
    messages: [{ name: 'select', payloadType: 'string' }],
    capabilities: { variables: [{ fieldId: 'chosen', access: 'readWrite' }, { fieldId: 'reference', access: 'read' }], receives: ['select'] },
  };
  project.blueprints = [graph];
  project.variables.push(...['dynamic_one', 'dynamic_two', 'dynamic_three', 'persistent_value', 'read_only', 'unrelated'].map(id => ({ id, name: id, type: 'number' as const, initial: 0, persistent: id === 'persistent_value' })));
  for (const component of project.ui.customPages[0].components.filter(component => component.id !== 'other')) {
    component.scriptBehaviors = [{ id: component.id + '_mount', graphId: graph.id, definition: true, version: 2, event: 'show', inputs: { target: { source: 'self' }, chosen: { source: 'message' }, reference: { source: 'variable', variableId: 'read_only', access: 'read' } } }];
    assert.deepEqual(uiScriptBehaviorProblems(project, component), []);
  }
  const publisher = script('publisher', 'function publish(): void { emitMessage("select", "dynamic_one"); emitMessage("select", "dynamic_two"); emitMessage("select", "dynamic_one"); emitMessage("select", "persistent_value"); }');
  publisher.componentDefinition = {
    version: 2, events: [{ id: 'publish', event: 'show', scriptFunction: 'publish' }],
    messages: [{ name: 'select', payloadType: 'string' }], capabilities: { emits: ['select'] },
  };
  project.blueprints.push(publisher);
  const sender = project.ui.customPages[0].components.find(component => component.id === 'other')!;
  sender.scriptBehaviors = [{ id: 'sender_mount', graphId: publisher.id, definition: true, version: 2, event: 'show', inputs: {} }];
  const result = preview(project);
  assert.equal(result.incomplete, false);
  assert.deepEqual(result.componentRuntime.messages, []);
  assert.deepEqual(result.variables, { dynamic_one: 4, dynamic_two: 2, dynamic_three: 0, persistent_value: 2, read_only: 0, unrelated: 0 });
});
