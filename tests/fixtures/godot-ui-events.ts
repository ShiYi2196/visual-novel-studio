import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, type BlueprintGraph, type BlueprintNode, type UiComponent } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { uiClickLiteral, updateUiButtonActionSlot } from '../../src/core/ui-click-steps-authoring';
import { defaultConfirmationPageId } from '../../src/core/ui-confirmation';
import { createUiEventGraph, ensureUiClickEvent } from '../../src/core/ui-logic';

function append(graph: BlueprintGraph, source: BlueprintNode, type: BlueprintNode['type'], properties: BlueprintNode['properties']) {
  const node = blueprintNodeDefaults(type, graph.nodes.length);
  Object.assign(node.properties, properties);
  graph.nodes.push(node);
  assert.equal(connectBlueprintPins(graph, source.id, source.type === 'event' || source.type === 'eventClick' || source.type === 'eventPage' ? 'exec' : 'exec_out', node.id, 'exec_in'), undefined);
  return node;
}

export function calculate(graph: BlueprintGraph, root: BlueprintNode, variableId: string, operation: string, amount: number, page = false) {
  const read = blueprintNodeDefaults('getVariable'), math = blueprintNodeDefaults('math');
  const target: BlueprintNode['properties'] = { variableId };
  if (page) Object.assign(target, { scope: 'page', pageId: graph.uiPageId });
  read.properties = target;
  math.properties = { operation, b: amount };
  graph.nodes.push(read, math);
  const write = append(graph, root, 'setVariable', { ...target, value: 0 });
  assert.equal(connectBlueprintPins(graph, read.id, 'value', math.id, 'a'), undefined);
  assert.equal(connectBlueprintPins(graph, math.id, 'result', write.id, 'value'), undefined);
  return write;
}

export function uiEventProject() {
  const project = createProject('灯塔值守');
  project.ui.background = '#13263d';
  project.ui.disabledPages = [];
  project.ui.pages = { main: { layout: 'custom' }, say: { layout: 'custom' }, gameOver: { layout: 'custom' } };
  project.variables = ['counter', 'dialogs', 'visits'].map(id => ({ id, name: id, type: 'number', initial: 0, persistent: id === 'visits' }));
  const before = createBlueprintGraph('function', '准备数字');
  const callback = createBlueprintGraph('function', '读取当前值');
  const primary = createBlueprintGraph('function', '确认记录');
  const helper = createBlueprintGraph('macro', '累加一次');
  const broken = createBlueprintGraph('function', '计算失败');
  const entry = createBlueprintGraph('function', '进入航线');
  project.blueprints.push(before, callback, primary, helper, broken, entry);
  const face = { background: '#22655e', fontSize: 34, textColor: '#ffffff' };
  const caption = { fontSize: 44, textColor: '#f9d58c', align: 'center' as const };
  const elements: UiComponent[] = [
    { id: 'name', kind: 'text', page: 'main', text: '灯塔值守', x: .2, y: .1, width: .6, height: .14, style: { ...caption, fontSize: 72 } },
    { id: 'status', kind: 'text', page: 'main', text: '', x: .2, y: .28, width: .6, height: .1, style: caption,
      propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'template', parts: ['灯塔信号  ', { kind: 'variable', variableId: 'counter' }] } } } } },
    { id: 'signal', kind: 'button', page: 'main', text: '发送信号   J', shortcut: 'K_j', x: .31, y: .42, width: .38, height: .095,
      confirmBeforeClick: { inputs: { message: '发送这次信号吗？' } },
      style: face, events: { beforeClick: before.id, onClick: callback.id }, action: 'blueprint', blueprintId: primary.id },
    { id: 'invalid', kind: 'button', page: 'main', text: '异常测试', x: .31, y: .54, width: .38, height: .095,
      style: { ...face, background: '#534360' }, events: { beforeClick: broken.id }, action: 'load' },
    { id: 'depart', kind: 'button', page: 'main', text: '启程', x: .31, y: .66, width: .38, height: .095, style: face,
      events: { onClick: entry.id }, action: 'start' },
    { id: 'exit', kind: 'button', page: 'main', text: '退出', x: .31, y: .78, width: .38, height: .095, style: face, action: 'quit' },
    { id: 'words', kind: 'text', page: 'say', binding: 'dialogue', x: .1, y: .73, width: .8, height: .2, text: '', style: caption },
    { id: 'tally', kind: 'button', page: 'say', text: '记录一次', x: .69, y: .1, width: .22, height: .09,
      confirmBeforeClick: { inputs: { message: '记录这次值守吗？' } }, style: face, action: 'blueprint', blueprintId: primary.id },
    { id: 'home', kind: 'button', page: 'gameOver', text: '返回标题', x: .3, y: .5, width: .4, height: .12, style: face, action: 'return' },
  ];
  project.ui.components = elements.flatMap((element): UiComponent[] => {
    const { id, page, x, y, width, height } = element, objectId = `${id}_owner`;
    return [
      { id: objectId, name: element.text || id, page, x, y, width, height, kind: 'panel', objectRoot: true, text: '' },
      { ...element, objectId, x: 0, y: 0, width: 1, height: 1 },
    ];
  });
  const main = createUiEventGraph(project, 'ui:main', '灯塔');
  const dialogue = createUiEventGraph(project, 'ui:say', '正文');
  const ending = createUiEventGraph(project, 'ui:gameOver', '完成');
  append(main, main.nodes[0], 'setVariable', { variableId: 'counter', value: 1 });
  calculate(before, before.nodes[0], 'counter', 'multiply', 10);
  const click = ensureUiClickEvent(project, main, 'signal', 'ui:main');
  calculate(main, click, 'counter', 'add', 2);
  calculate(callback, callback.nodes[0], 'counter', 'multiply', 3);
  append(primary, primary.nodes[0], 'callMacro', { graphId: helper.id, wait: true });
  calculate(helper, helper.nodes[0], 'counter', 'add', 1);
  const write = append(broken, broken.nodes[0], 'setVariable', { variableId: 'counter', value: 999 });
  calculate(broken, write, 'counter', 'divide', 0);
  calculate(entry, entry.nodes[0], 'visits', 'add', 1);
  calculate(dialogue, dialogue.nodes[0], 'dialogs', 'add', 1);
  calculate(ending, ending.nodes[0], 'visits', 'add', 10);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = ['远方传来第一声汽笛。', '海雾散去，船只靠岸。'].map((text, index) => ({ id: `beacon_${index}`, text, actions: [], textPresentation: { speed: 'instant' } }));
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  return { project, main, before, callback, primary, helper, broken, dialogue, click };
}

export function uiActionSlotProject() {
  const fixture = uiEventProject();
  const { project, primary } = fixture;
  delete project.ui.components.find(item => item.id === 'tally')!.confirmBeforeClick;
  updateUiButtonActionSlot(project, 'ui:say', 'tally', plan => {
    plan.steps = [{ id: 'guard_tally', kind: 'dialog', pageId: defaultConfirmationPageId,
      inputs: { message: uiClickLiteral('string', '记录这次值守吗？') }, branches: [
        { value: 'confirm', steps: [{ id: 'count', kind: 'blueprint', graphId: primary.id }] },
        { value: 'cancel', steps: [{ id: 'abort', kind: 'stop' }] },
      ] }];
  });
  updateUiButtonActionSlot(project, 'ui:main', 'depart', plan => {
    plan.steps = [{ id: 'launch', kind: 'sequence', steps: [
      { id: 'guard_depart', kind: 'dialog', pageId: defaultConfirmationPageId, inputs: { message: uiClickLiteral('string', '准备启程吗？') } },
      ...plan.steps,
    ] }];
  });
  return fixture;
}
