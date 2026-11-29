import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { inspectBehaviorScriptInterface } from '../src/core/behavior-script-interface';
import { componentV2DefinitionProblem } from '../src/core/component-v2-contract';
import { createProject } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { removeStaleComponentInputValues } from '../src/core/component-v2-authoring';

test('script interface keeps compatible v2 metadata and its list defaults without mutating the definition', () => {
  const graph = createBlueprintGraph('function', '组件接口');
  const program = compileBehaviorScript('function render(tint: string, items: list): void {}', { version: 2 });
  Object.assign(graph, behaviorScriptPins(program));
  graph.exposedInputs[0].name = '图标颜色';
  graph.componentDefinition = { version: 2, fields: { tint: { type: 'color', defaultValue: '#aabbcc', group: '外观' }, items: { type: 'list', itemType: 'number', defaultValue: [1, 2] } } };
  const before = structuredClone(graph), plan = inspectBehaviorScriptInterface(graph, program);
  assert.equal(plan.exposedInputs[0].name, '图标颜色');
  assert.deepEqual(plan.componentDefinition, graph.componentDefinition);
  assert.deepEqual(plan.impacts, []);
  assert.deepEqual(graph, before);
});

test('removed and changed script fields require visible metadata impacts and revoke only obsolete capabilities', () => {
  const graph = createBlueprintGraph('function', '组件接口');
  Object.assign(graph, behaviorScriptPins(compileBehaviorScript('function render(target: component, count: string, enabled: boolean, title: string): void {}', { version: 2 })));
  graph.componentDefinition = { version: 2, fields: {
    target: { type: 'component', targetKind: 'text' }, count: { type: 'variable', variableType: 'number', access: 'readWrite' },
    enabled: { type: 'boolean', defaultValue: true }, title: { type: 'string', defaultValue: '标题', visibleWhen: { fieldId: 'enabled', equals: true } },
  }, targets: { target: 'text' }, routes: { target: { kind: 'text', binding: 'dialogue' } }, capabilities: {
    variables: [{ fieldId: 'count', access: 'readWrite' }], objects: [{ fieldId: 'target', access: 'write' }], emits: ['finished'],
  }, messages: [{ name: 'finished' }] };
  const before = structuredClone(graph), program = compileBehaviorScript('function render(target: number, title: string, items: list): void {}', { version: 2 });
  const plan = inspectBehaviorScriptInterface(graph, program);
  assert.deepEqual(graph, before);
  assert.equal(plan.componentDefinition?.version, 2);
  if (plan.componentDefinition?.version !== 2) throw new Error('应保留第二版定义。');
  assert.ok(plan.impacts.some(message => message.includes('访问能力')));
  assert.ok(plan.impacts.some(message => message.includes('显示条件')));
  assert.deepEqual(plan.componentDefinition?.fields, { title: { type: 'string', defaultValue: '标题' }, items: { type: 'list', itemType: 'string', defaultValue: [] } });
  assert.deepEqual(plan.componentDefinition?.capabilities, { variables: [], objects: [], emits: ['finished'] });
  assert.equal(plan.componentDefinition?.routes, undefined);
  assert.equal(plan.componentDefinition?.targets, undefined);
  assert.equal(componentV2DefinitionProblem({ ...graph, ...plan }), undefined);
});

test('v1 script interface preserves its prior metadata and does not introduce new component capabilities', () => {
  const graph = createBlueprintGraph('function', '旧组件');
  Object.assign(graph, behaviorScriptPins(compileBehaviorScript('function render(target: component): void {}')));
  graph.componentDefinition = { version: 1, targets: { target: 'text' } };
  const plan = inspectBehaviorScriptInterface(graph, compileBehaviorScript('function render(): void {}'));
  assert.deepEqual(plan.componentDefinition, graph.componentDefinition);
  assert.deepEqual(plan.impacts, []);
});

test('script interface applies inside an editor transaction and leaves the undo snapshot intact', () => {
  const project = createProject('脚本接口事务');
  const graph = createBlueprintGraph('function', '可编辑接口');
  Object.assign(graph, behaviorScriptPins(compileBehaviorScript('function render(title: string, count: number): void {}', { version: 2 })));
  graph.componentDefinition = { version: 2, fields: { title: { type: 'string', defaultValue: '原文' }, count: { type: 'number', defaultValue: 2 } } };
  project.blueprints.push(graph);
  project.ui.components.push({ id: 'script_host', page: 'say', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1,
    scriptBehaviors: [{ id: 'script_mount', version: 2, definition: true, graphId: graph.id, event: 'show', inputs: { title: { source: 'constant', value: '实例文字' }, count: { source: 'constant', value: 5 } } }] });
  const before = structuredClone(project);
  const program = compileBehaviorScript('function render(title: string): void {}', { version: 2 });
  const updated = mutateProject(project, draft => {
    const target = draft.blueprints.find(item => item.id === graph.id)!;
    const plan = inspectBehaviorScriptInterface(target, program);
    target.exposedInputs = plan.exposedInputs;
    target.exposedOutputs = plan.exposedOutputs;
    target.componentDefinition = plan.componentDefinition;
    removeStaleComponentInputValues(draft, target.id, plan.exposedInputs.map(pin => pin.id));
  });
  assert.deepEqual(project, before);
  assert.deepEqual(updated.blueprints.at(-1)?.componentDefinition, { version: 2, fields: { title: { type: 'string', defaultValue: '原文' } } });
  assert.deepEqual(updated.blueprints.at(-1)?.exposedInputs.map(pin => pin.id), ['title']);
  assert.deepEqual(updated.ui.components.at(-1)?.scriptBehaviors?.[0].inputs, { title: { source: 'constant', value: '实例文字' } });
});
