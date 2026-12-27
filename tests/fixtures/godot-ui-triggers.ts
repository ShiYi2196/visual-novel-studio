import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, projectSchema, type BlueprintGraph, type BlueprintNode, type Project } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiEventGraph } from '../../src/core/ui-logic';
import { insertUiObject } from '../../src/core/ui-objects';
import { validateProject } from '../../src/core/validate';

type Trigger = { key: string } | { interval: number; repeat: boolean };

function trigger(graph: BlueprintGraph, source: Trigger) {
  const entry = blueprintNodeDefaults('key' in source ? 'eventKey' : 'eventTimer', graph.nodes.length);
  entry.properties = { pageId: graph.uiPageId!, uiInstanceId: graph.uiInstanceId!, ...source };
  graph.nodes.push(entry);
  return entry;
}

function change(graph: BlueprintGraph, source: BlueprintNode, variableId: 'ticks' | 'signals', operation: 'add' | 'multiply', amount: number) {
  const read = blueprintNodeDefaults('getVariable', graph.nodes.length);
  const math = blueprintNodeDefaults('math', graph.nodes.length + 1);
  const write = blueprintNodeDefaults('setVariable', graph.nodes.length + 2);
  read.properties = variableId === 'ticks' ? { variableId, scope: 'page', pageId: graph.uiPageId! } : { variableId };
  math.properties = { operation, b: amount };
  write.properties = { ...read.properties, value: 0 };
  graph.nodes.push(read, math, write);
  const output = source.type === 'delay' ? 'exec_out' : 'exec';
  assert.equal(connectBlueprintPins(graph, source.id, output, write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', math.id, 'a'), undefined);
  assert.equal(connectBlueprintPins(graph, math.id, 'result', write.id, 'value'), undefined);
}

function delayedSignal(graph: BlueprintGraph, source: BlueprintNode, amount: number) {
  const delay = blueprintNodeDefaults('delay', graph.nodes.length);
  delay.properties = { seconds: .5 };
  graph.nodes.push(delay);
  assert.equal(connectBlueprintPins(graph, source.id, 'exec', delay.id, 'exec_in'), undefined);
  change(graph, delay, 'signals', 'add', amount);
}

function addPage(project: Project, pageId: string, name: string, interval: number) {
  const graph = createUiEventGraph(project, pageId, name);
  (project.ui.pageVariables ??= {})[pageId] = [{ id: 'ticks', name: '本页计时', type: 'number', initial: 0 }];
  insertUiObject(project, pageId, 'text', {
    x: .05, y: .17, width: .9, height: .14, text: name,
    style: { align: 'center', fontSize: 38, textColor: '#ffdc93' },
    propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: {
      kind: 'template', parts: [name, ' · 计时 ', { kind: 'pageState', pageId, variableId: 'ticks' },
        ' · 信号 ', { kind: 'variable', variableId: 'signals' }],
    } } } },
  });
  change(graph, trigger(graph, { interval, repeat: true }), 'ticks', 'add', 1);
  return graph;
}

export function uiTriggersProject() {
  const project = createProject('雾港灯塔');
  project.ui.background = '#102337';
  project.ui.pages = {
    main: { layout: 'custom' }, say: { layout: 'custom' }, choice: { layout: 'custom' }, gameOver: { layout: 'custom' },
  };
  project.variables.push({ id: 'signals', name: '信号', type: 'number', initial: 0, persistent: false });
  const button = { x: .32, width: .36, height: .1, style: { fontSize: 30, background: '#20635e', textColor: '#ffffff' } };

  const main = addPage(project, 'ui:main', project.name, .25);
  const amplifier = createUiEventGraph(project, 'ui:main', '放大信号');
  main.id = 'signal_send';
  amplifier.id = 'signal_amplify';
  change(main, trigger(main, { interval: .5, repeat: false }), 'signals', 'add', 1);
  change(amplifier, trigger(amplifier, { interval: .5, repeat: false }), 'signals', 'multiply', 2);
  change(main, trigger(main, { key: 'K_SPACE' }), 'signals', 'add', 2);
  change(amplifier, trigger(amplifier, { key: 'K_SPACE' }), 'signals', 'multiply', 3);
  change(main, trigger(main, { key: 'K_j' }), 'signals', 'add', 100);
  insertUiObject(project, 'ui:main', 'button', { ...button, y: .43, text: '开始值守', action: 'start' });
  insertUiObject(project, 'ui:main', 'button', {
    ...button, y: .58, text: '读取记录  J', action: 'load', shortcut: 'K_j',
    confirmBeforeClick: { inputs: { message: '读取上次的值守记录吗？' } },
  });

  const dialogue = addPage(project, 'ui:say', '本句值守', .5);
  change(dialogue, trigger(dialogue, { interval: .5, repeat: false }), 'signals', 'add', 10);
  change(dialogue, trigger(dialogue, { key: 'K_j' }), 'signals', 'add', 100);
  delayedSignal(dialogue, trigger(dialogue, { key: 'K_SPACE' }), 2);
  const record = createBlueprintGraph('function', '等待后记录信号');
  delayedSignal(record, record.nodes[0], 1);
  project.blueprints.push(record);
  insertUiObject(project, 'ui:say', 'button', {
    ...button, y: .42, text: '记录信号  J', action: 'blueprint', blueprintId: record.id, shortcut: 'K_j',
  });
  insertUiObject(project, 'ui:say', 'text', {
    x: .1, y: .72, width: .8, height: .2, text: '', binding: 'dialogue', style: { fontSize: 34, align: 'center' },
  });

  const choice = addPage(project, 'ui:choice', '选择航线', .5);
  change(choice, trigger(choice, { key: 'K_e' }), 'signals', 'add', 4);
  insertUiObject(project, 'ui:choice', 'choiceList', { x: .25, y: .4, width: .5, height: .4 });
  const ending = addPage(project, 'ui:gameOver', '值守结束', .5);
  change(ending, trigger(ending, { key: 'K_e' }), 'signals', 'add', 5);
  insertUiObject(project, 'ui:gameOver', 'button', { ...button, y: .5, text: '返回标题', action: 'return' });

  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = ['海雾漫过防波堤。', '远处传来汽笛声。'].map((text, index) => ({
    id: `watch_${index}`, text, actions: [], textPresentation: { speed: 'instant' },
  }));
  project.nodes.push({
    id: 'route', kind: 'choice', sceneId: passage.sceneId, name: '航线', x: 500, y: 300, prompt: '',
    choices: [{ id: 'dock', text: '引船靠岸', target: passage.next }, { id: 'watch', text: '继续值守', target: passage.id }],
  });
  passage.next = 'route';
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return parsed;
}
