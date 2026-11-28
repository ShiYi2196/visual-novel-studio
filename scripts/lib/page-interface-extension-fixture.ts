import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, newNode, type BlueprintGraph, type BlueprintNode, type Project, type UiComponent, type UiPageInterface } from '../../src/core/model';
import { createUiEventGraph, ensureUiClickEvent } from '../../src/core/ui-logic';

export const pageId = 'ui:preferences';
export const requestText = '把渡口的船票交给阿青。';
export const defaultAnswer = '未选择';
export const afterPage = '页面已返回，接下来由本作品决定。';
export const branches = { completed: '阿青收下船票，登上渡船。', cancelled: '阿青留在渡口，没有收下船票。' };
export const pageContract: UiPageInterface = {
  version: 1,
  inputs: [{ id: 'request', direction: 'input', name: '交给页面的文字', dataType: 'string', required: false, defaultValue: '尚未收到委托' }],
  outputs: [{ id: 'answer', direction: 'output', name: '交回作品的选择', dataType: 'string', required: false, defaultValue: defaultAnswer }],
};

function addNode(graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties']) {
  const node = blueprintNodeDefaults(type, graph.nodes.length);
  Object.assign(node.properties, properties);
  graph.nodes.push(node);
  return node;
}

function connect(graph: BlueprintGraph, source: BlueprintNode, target: BlueprintNode, from = source.type.startsWith('event') ? 'exec' : 'exec_out', to = 'exec_in') {
  assert.equal(connectBlueprintPins(graph, source.id, from, target.id, to), undefined, `${source.name}.${from} → ${target.name}.${to}`);
}

export function createPageAuthor() {
  const project = createProject('页面扩展作者的作品');
  project.ui.pages = { preferences: { layout: 'custom' } };
  project.ui.pageInterfaces = { [pageId]: structuredClone(pageContract) };
  const control = (id: string, kind: UiComponent['kind'], text: string, x: number, y: number, width: number): UiComponent => ({
    id, page: 'preferences', kind, name: text, text, x, y, width, height: .12,
  });
  project.ui.components.push(control('request_caption', 'text', '页面收到的委托', .12, .25, .76),
    control('stage', 'button', '暂存', .12, .54, .2), control('complete', 'button', '完成', .4, .54, .2), control('cancel', 'button', '取消', .68, .54, .2));
  const graph = createUiEventGraph(project, pageId, '处理委托');
  const read = addNode(graph, 'getPageInput', { pageId, parameterId: 'request' });
  const display = addNode(graph, 'setUiProperty', { componentId: 'request_caption', property: 'text' });
  const stage = ensureUiClickEvent(project, graph, 'stage', pageId), write = addNode(graph, 'setPageOutput', { pageId, parameterId: 'answer' });
  const complete = ensureUiClickEvent(project, graph, 'complete', pageId), accept = addNode(graph, 'closeUiPage', { pageId, reason: 'completed' });
  const cancel = ensureUiClickEvent(project, graph, 'cancel', pageId), discard = addNode(graph, 'closeUiPage', { pageId, reason: 'cancelled' });
  synchronizeBlueprintSignatures(project);
  connect(graph, graph.nodes[0], display); connect(graph, read, display, 'value', 'value');
  connect(graph, stage, write); connect(graph, read, write, 'value', 'value');
  connect(graph, complete, accept); connect(graph, cancel, discard);
  return project;
}

export function createPageRecipient() {
  const project = createProject('接收页面的独立作品');
  project.ui.pages = { preferences: { layout: 'custom' } };
  project.ui.components.push({ id: 'original_caption', kind: 'text', page: 'preferences', text: '本作品原有的设置页', x: .12, y: .2, width: .7, height: .14 });
  project.variables.push(
    { id: 'work_request', name: '本作的委托', type: 'string', initial: requestText, persistent: false },
    { id: 'work_answer', name: '本作收到的选择', type: 'string', initial: '', persistent: false },
    { id: 'work_reason', name: '本作收到的关闭原因', type: 'string', initial: '', persistent: false },
  );
  return project;
}

export function addRecipientStory(project: Project) {
  const graph = createBlueprintGraph('function', '交出委托并等待页面');
  project.blueprints.push(graph);
  const read = addNode(graph, 'getVariable', { variableId: 'work_request' });
  const open = addNode(graph, 'showUiPage', { pageId, wait: true });
  const answer = addNode(graph, 'setVariable', { variableId: 'work_answer' });
  const reason = addNode(graph, 'setVariable', { variableId: 'work_reason' });
  synchronizeBlueprintSignatures(project);
  connect(graph, graph.nodes[0], open); connect(graph, read, open, 'value', 'arg_request');
  connect(graph, open, answer); connect(graph, open, answer, 'out_answer', 'value');
  connect(graph, answer, reason); connect(graph, open, reason, 'reason', 'value');

  const scene = project.scenes[0].id, passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  const split = newNode('condition', scene), completed = newNode('passage', scene), cancelled = newNode('passage', scene);
  assert.ok(split.kind === 'condition' && completed.kind === 'passage' && cancelled.kind === 'passage');
  split.condition = { kind: 'compare', variableId: 'work_answer', operator: 'eq', value: requestText };
  split.yes = completed.id; split.no = cancelled.id;
  completed.lines[0].text = branches.completed; cancelled.lines[0].text = branches.cancelled;
  completed.next = cancelled.next = passage.next;
  passage.lines[0].actions = [{ kind: 'blueprint', blueprintId: graph.id }];
  passage.lines[0].text = afterPage; passage.next = split.id;
  project.nodes.push(split, completed, cancelled);
  return { completed: completed.id, cancelled: cancelled.id };
}
