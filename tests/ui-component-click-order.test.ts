import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, type UiComponent } from '../src/core/model';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { createUiEventGraph, ensureUiClickEvent } from '../src/core/ui-logic';
import { uiClickExecutionSteps } from '../src/core/ui-component-click-order';

const object = (id: string, fields: Partial<UiComponent> = {}): UiComponent => ({ id, kind: 'panel', objectRoot: true, page: 'main', text: '', x: 0, y: 0, width: 1, height: 1, ...fields });

test('click order includes other objects component instances before page hooks and primary action', () => {
  const project = createProject('完整点击顺序');
  const owner = object('owner'), button = object('click', { kind: 'button', objectRoot: undefined, objectId: owner.id, action: 'start' });
  const logic = object('logic', { name: '页面逻辑' });
  const definition = createBlueprintGraph('function', '计数器'); definition.componentDefinition = { version: 2 };
  logic.scriptBehaviors = [{ version: 2 as const, id: 'count', graphId: definition.id, definition: true, event: 'click', sourceId: owner.id, inputs: {} }];
  project.ui.components = [owner, button, logic]; project.blueprints.push(definition);
  const before = createBlueprintGraph('ui', '接入'), callback = createBlueprintGraph('ui', '完成');
  project.blueprints.push(before, callback); button.events = { beforeClick: before.id, onClick: callback.id };
  const graph = createUiEventGraph(project, 'ui:main', '点击'); ensureUiClickEvent(project, graph, button.id, 'ui:main');
  const snapshot = JSON.stringify(project), steps = uiClickExecutionSteps(project, 'ui:main', button.id);
  assert.deepEqual(steps.map(step => step.source), ['component', 'beforeClick', 'event', 'callback', 'action']);
  assert.equal(steps[0].ownerId, logic.id); assert.equal(steps[0].instanceId, 'count'); assert.equal(steps[0].graphId, definition.id);
  assert.equal(JSON.stringify(project), snapshot);
  button.clickMode = 'replace';
  assert.deepEqual(uiClickExecutionSteps(project, 'ui:main', button.id).map(step => step.source), ['component', 'beforeClick', 'action']);
});

test('route-owned primary action links to page logic and reports authored fallback when inactive', () => {
  const project = createProject('页面操作');
  const button = object('button', { kind: 'button', objectRoot: undefined, action: 'start' });
  const controller = object('controller', { name: '标题逻辑', controller: { version: 1, routes: [{ kind: 'action', action: 'quit', targetId: button.id }] } });
  project.ui.components = [button, controller];
  let steps = uiClickExecutionSteps(project, 'ui:main', button.id);
  assert.equal(steps.length, 1); assert.equal(steps[0].source, 'pageLogic'); assert.equal(steps[0].ownerId, controller.id);
  assert.match(steps[0].label, /退出/);
  controller.controller!.enabled = false;
  steps = uiClickExecutionSteps(project, 'ui:main', button.id);
  assert.match(steps[0].inactive!, /停用/); assert.match(steps[0].fallback!, /开始/);
});

test('disabled, wrong-page and wrong-scheme component bindings never become active steps', () => {
  const project = createProject('限定范围');
  const button = object('button', { kind: 'button', objectRoot: undefined });
  const definition = createBlueprintGraph('function', '点击定义'); definition.componentDefinition = { version: 2 };
  button.scriptBehaviors = [{ version: 2 as const, id: 'local', graphId: definition.id, definition: true, event: 'click', inputs: {} }];
  project.blueprints.push(definition); project.ui.components = [button];
  assert.equal(uiClickExecutionSteps(project, 'ui:main', button.id).length, 1);
  button.scriptBehaviors[0].enabled = false;
  assert.deepEqual(uiClickExecutionSteps(project, 'ui:main', button.id), []);
  assert.deepEqual(uiClickExecutionSteps(project, 'ui:preferences', button.id), []);
});

test('multiple click entries on one component remain ordered and open their own entry', () => {
  const project = createProject('多事件点击顺序');
  const button = object('button', { kind: 'button', objectRoot: undefined, name: '确定' });
  const logic = object('logic');
  const definition = createBlueprintGraph('function', '点击流程');
  const first = definition.nodes[0], second = blueprintNodeDefaults('event'), shown = blueprintNodeDefaults('event');
  first.name = '记录点击'; second.name = '更新提示';
  definition.nodes.push(second, shown);
  definition.componentDefinition = { version: 2, events: [
    { id: 'record', event: 'click', entryNodeId: first.id },
    { id: 'shown', event: 'show', entryNodeId: shown.id },
    { id: 'update', event: 'click', entryNodeId: second.id },
  ] };
  logic.scriptBehaviors = [{ id: 'instance', version: 2, definition: true, graphId: definition.id, event: 'show', inputs: {}, eventSources: { record: button.id, update: button.id } }];
  project.blueprints.push(definition); project.ui.components = [button, logic];
  const steps = uiClickExecutionSteps(project, 'ui:main', button.id);
  assert.deepEqual(steps.map(step => step.nodeId), [first.id, second.id]);
  assert.match(steps[0].label, /记录点击/); assert.match(steps[1].label, /更新提示/);
  assert.notEqual(steps[0].id, steps[1].id);
  assert.deepEqual(steps.map(step => step.instanceId), ['instance', 'instance']);
});
