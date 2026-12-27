import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, type BlueprintGraph, type BlueprintNode } from '../src/core/model';
import { createUiEventGraph } from '../src/core/ui-logic';
import { compileGodotStory } from '../src/runtime/godot-story';
import { godotPageKey, godotUiEvents } from '../src/runtime/godot-ui-events';
import { uiTriggersProject } from './fixtures/godot-ui-triggers';

function trigger(graph: BlueprintGraph, key?: string) {
  const entry = blueprintNodeDefaults(key ? 'eventKey' : 'eventTimer', graph.nodes.length);
  entry.properties = { pageId: graph.uiPageId!, ...(key ? { key } : { interval: .5, repeat: false }) };
  graph.nodes.push(entry);
  return entry;
}

function append(graph: BlueprintGraph, entry: BlueprintNode, type: 'delay' | 'setVariable' | 'callFunction' = 'setVariable') {
  const target = blueprintNodeDefaults(type, graph.nodes.length);
  if (type === 'delay') target.properties = { seconds: .5 };
  if (type === 'setVariable') target.properties = { variableId: 'watch', value: 4 };
  graph.nodes.push(target);
  assert.equal(connectBlueprintPins(graph, entry.id, 'exec', target.id, 'exec_in'), undefined);
  return target;
}

function setup() {
  const project = createProject('页内值守');
  project.variables.push({ id: 'watch', type: 'number', initial: 0, name: '值守次数', persistent: false });
  const graph = createUiEventGraph(project, 'ui:say', '对白快捷操作');
  return { project, graph };
}

test('按页面编译标题、对白、选择和结束事件，同键保留各图的先后顺序', () => {
  const project = uiTriggersProject();
  const original = structuredClone(project);
  const { book, diagnostics, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'triggers');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const title = book.title!;
  const sourceGraphs = (ids: number[]) => ids.map(id => book.uiEvents!.entries[id].graphId);
  assert.deepEqual(sourceGraphs(title.keys!.SPACE), ['signal_send', 'signal_amplify']);
  assert.deepEqual(sourceGraphs(title.timers!.map(timer => timer.entry)), ['signal_send', 'signal_send', 'signal_amplify']);
  assert.deepEqual(title.timers!.map(timer => [timer.interval, timer.repeat]), [[.25, true], [.5, false], [.5, false]]);
  assert.equal(book.ui.dialogue?.timers?.length, 2);
  assert.equal(book.ui.dialogue?.keys?.SPACE.length, 1);
  assert.notDeepEqual(book.ui.choice?.keys?.E, title.ending?.keys?.E);
  assert.equal(title.ending?.timers?.length, 1);
  assert.equal(book.ui.choice?.timers?.length, 1);
  assert.equal(book.ui.dialogueEvents, undefined);
  assert.equal(book.ui.choiceEvents, undefined);
  assert.deepEqual(project, original);
});

test('模板对白和选项仅下发事件，空白页、未连接入口和其他方案不增加事件', () => {
  const { project, graph } = setup();
  trigger(graph, 'K_j');
  const inactive = trigger(graph, 'K_k');
  inactive.properties.uiInstanceId = 'inactive';
  append(graph, inactive);
  const empty = compileGodotStory(project, {}, 'empty');
  assert.equal(empty.book.ui.dialogueEvents, undefined);
  assert.equal(empty.book.uiEvents, undefined);
  append(graph, trigger(graph));
  append(graph, trigger(graph, 'K_RETURN'));
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  project.nodes.push({ id: 'route', kind: 'choice', sceneId: passage.sceneId, name: '航线', x: 500, y: 300, prompt: '',
    choices: [{ id: 'dock', text: '靠岸', target: passage.next }, { id: 'wait', text: '值守', target: passage.id }] });
  passage.next = 'route';
  const choice = createUiEventGraph(project, 'ui:choice', '选项快捷操作');
  append(choice, trigger(choice, 'K_LEFT'));
  const { book, diagnostics, warnings } = compileGodotStory(project, {}, 'default');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.equal(book.ui.dialogue, undefined);
  assert.equal(book.ui.choice, undefined);
  assert.deepEqual(Object.keys(book.ui.dialogueEvents!.keys!), ['RETURN']);
  assert.equal(book.ui.dialogueEvents?.timers?.length, 1);
  assert.deepEqual(Object.keys(book.ui.choiceEvents!.keys!), ['LEFT']);
  assert.equal(book.uiEvents?.entries.length, 3);
});

test('无效按键与计时配置逐条说明，系统快捷键不会被事件或快捷按钮抢占', () => {
  for (const key of ['K_F2', 'K_F3', 'K_F4', 'K_F5', 'K_F6', 'K_F8', 'F8', 'K_BACKSPACE', 'K_F17', null]) {
    assert.equal(godotPageKey(key), undefined);
  }
  assert.deepEqual(['K_SPACE', 'Enter', 'K_0', 'K_j', 'F1', 'K_F7', 'K_F9', 'K_F12', 'ArrowDown', 'Escape'].map(godotPageKey),
    ['SPACE', 'RETURN', '0', 'J', 'F1', 'F7', 'F9', 'F12', 'DOWN', 'ESCAPE']);
  const { project, graph } = setup();
  for (const interval of [Number.NaN, Number.POSITIVE_INFINITY, 0, -1]) {
    const timer = trigger(graph);
    timer.properties.interval = interval;
    append(graph, timer);
  }
  append(graph, trigger(graph, 'K_F3'));
  const events = godotUiEvents(project);
  const warnings: string[] = [];
  assert.deepEqual(events.pageTriggers('ui:say', message => warnings.push(message)), {});
  assert.equal(warnings.filter(message => message.includes('大于零')).length, 4);
  assert.equal(warnings.filter(message => message.includes('快捷键')).length, 1);
  assert.equal(events.data(), undefined);
});

test('同键回调按组提交，失效组不影响其他键或定时事件，跨页和错用入口均拒绝', () => {
  const { project, graph } = setup();
  const first = trigger(graph, 'K_a');
  append(graph, first);
  append(graph, trigger(graph, 'K_a')).properties.variableId = 'missing';
  append(graph, trigger(graph, 'K_b'));
  append(graph, trigger(graph));
  const events = godotUiEvents(project);
  const warnings: string[] = [];
  const bound = events.pageTriggers('ui:say', message => warnings.push(message));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /按键 A.*失效/);
  assert.deepEqual(bound.keys, { B: [1] });
  assert.equal(events.data()?.entries.length, 2);
  const source = [{ graphId: graph.id, nodeId: first.id }];
  assert.throws(() => events.bind('ui:choice', source, 'key'), /当前页面/);
  for (const kind of ['timer', 'click'] as const) assert.throws(() => events.bind('ui:say', source, kind), /入口/);
});

test('按键可以等待，定时触发直接等待或复用已缓存的等待函数都被拒绝', () => {
  const { project, graph } = setup();
  const helper = createBlueprintGraph('function', '等待半秒');
  append(helper, helper.nodes[0], 'delay');
  project.blueprints.push(helper);
  const key = trigger(graph, 'K_SPACE');
  append(graph, key, 'callFunction').properties.graphId = helper.id;
  append(graph, trigger(graph), 'callFunction').properties.graphId = helper.id;
  append(graph, trigger(graph), 'delay');
  synchronizeBlueprintSignatures(project);
  const events = godotUiEvents(project);
  assert.deepEqual(events.bind('ui:say', [{ graphId: graph.id, nodeId: key.id }], 'key'), [0]);
  const warnings: string[] = [];
  assert.deepEqual(events.pageTriggers('ui:say', message => warnings.push(message)), { keys: { SPACE: [0] } });
  assert.equal(warnings.filter(message => message.includes('定时触发需要立即完成')).length, 2);
  assert.equal(events.data()?.entries.length, 1);
});
