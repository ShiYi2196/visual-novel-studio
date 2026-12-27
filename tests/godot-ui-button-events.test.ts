import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { createProject, type BlueprintGraph, type BlueprintNode } from '../src/core/model';
import { createUiEventGraph, ensureUiButtonEvent, ensureUiClickEvent } from '../src/core/ui-logic';
import { insertUiObject, uiObjectMembers } from '../src/core/ui-objects';
import { compileGodotStory } from '../src/runtime/godot-story';
import { godotUiEvents } from '../src/runtime/godot-ui-events';

const pageId = 'ui:say';

function setup() {
  const project = createProject('按钮反馈');
  project.ui.pages = { say: { layout: 'custom' } };
  project.variables.push({ id: 'state', name: '按钮状态', type: 'string', initial: '', persistent: false });
  insertUiObject(project, pageId, 'text', { text: '', binding: 'dialogue', x: .1, y: .7, width: .8, height: .25 });
  const root = insertUiObject(project, pageId, 'button', { text: '记录状态', x: .3, y: .3, width: .4, height: .12 });
  const [button] = uiObjectMembers(project.ui.components, root.id);
  delete button.action;
  const graph = createUiEventGraph(project, pageId, '记录操作');
  return { project, button, graph };
}

function attach(graph: BlueprintGraph, entry: BlueprintNode, value: string, wait = false) {
  const action = blueprintNodeDefaults(wait ? 'delay' : 'setVariable', graph.nodes.length);
  action.properties = wait ? { seconds: .5 } : { variableId: 'state', value };
  graph.nodes.push(action);
  assert.equal(connectBlueprintPins(graph, entry.id, 'exec', action.id, 'exec_in'), undefined);
}

test('只有交互事件的按钮无需配置额外操作；同一触发在不同图中按声明顺序执行', () => {
  const { project, button, graph } = setup();
  for (const trigger of ['hover', 'unhover', 'press', 'release'] as const) {
    attach(graph, ensureUiButtonEvent(project, graph, button.id, pageId, trigger), trigger);
  }
  const second = createUiEventGraph(project, pageId, '再次记录');
  attach(second, ensureUiButtonEvent(project, second, button.id, pageId, 'press'), 'again');
  const original = structuredClone(project);
  const { book, warnings, diagnostics } = compileGodotStory(project, {}, 'states');
  assert.deepEqual([...warnings, ...diagnostics], []);
  const data = book.ui.dialogue!.layers.find(layer => layer.id === button.id)!.button!;
  assert.equal(data.action, 'blueprint');
  assert.equal(data.events, undefined);
  assert.equal(data.triggers?.pageId, pageId);
  assert.deepEqual(Object.keys(data.triggers!.handlers), ['hover', 'unhover', 'press', 'release']);
  assert.deepEqual(data.triggers!.handlers.press!.map(index => book.uiEvents!.entries[index].graphId), [graph.id, second.id]);
  assert.equal(book.uiEvents!.entries.length, 5);
  assert.deepEqual(project, original);
});

test('悬停事件中的等待只停用这一组，点击事件和其他状态仍然可用', () => {
  const { project, button, graph } = setup();
  attach(graph, ensureUiButtonEvent(project, graph, button.id, pageId, 'hover'), '先执行');
  attach(graph, ensureUiButtonEvent(project, graph, button.id, pageId, 'unhover'), '离开');
  attach(graph, ensureUiClickEvent(project, graph, button.id, pageId), '点击', true);
  const second = createUiEventGraph(project, pageId, '悬停等待');
  attach(second, ensureUiButtonEvent(project, second, button.id, pageId, 'hover'), '不会执行', true);
  const { book, warnings, diagnostics } = compileGodotStory(project, {}, 'states');
  assert.deepEqual(diagnostics, []);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].message, /悬停.*立即完成/);
  assert.equal(warnings[0].ui?.componentId, button.id);
  const data = book.ui.dialogue!.layers.find(layer => layer.id === button.id)!.button!;
  assert.deepEqual(Object.keys(data.triggers!.handlers), ['unhover']);
  assert.equal(data.events?.length, 1);
  assert.equal(book.uiEvents!.entries.length, 2);
});

test('按下和松开不共享入口，不接收其他页、未接线或未启用方案的回调', () => {
  const { project, button, graph } = setup();
  const press = ensureUiButtonEvent(project, graph, button.id, pageId, 'press');
  attach(graph, press, '按下');
  const hover = ensureUiButtonEvent(project, graph, button.id, pageId, 'hover');
  attach(graph, hover, '其他方案');
  hover.properties.uiInstanceId = 'not-active';
  ensureUiButtonEvent(project, graph, button.id, pageId, 'release');
  const events = godotUiEvents(project);
  assert.equal(events.buttonTriggers('ui:main', button.id, assert.fail), undefined);
  assert.deepEqual(events.buttonTriggers(pageId, button.id, assert.fail), { pageId, handlers: { press: [0] } });
  const source = [{ graphId: graph.id, nodeId: press.id }];
  for (const kind of ['release', 'click', 'key'] as const) assert.throws(() => events.bind(pageId, source, kind), /入口/);
  assert.equal(events.data()?.entries.length, 1);
});
