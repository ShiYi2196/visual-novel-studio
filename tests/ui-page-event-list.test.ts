import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema } from '../src/core/model';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createUiEventGraph, ensureUiPageEvent } from '../src/core/ui-logic';
import { uiPageEventEntries, uiPageEventList } from '../src/core/ui-page-event-list';
import { appendUiPageEventOperation, duplicateUiPageEventOperation, moveUiPageEventOperation, removeUiPageEventOperation, setUiPageEventValueSource, updateUiPageEventNode } from '../src/core/ui-page-event-authoring';
import { pageAndBindingFormat } from '../src/core/project-format';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';

function fixture() {
  const project = createProject('页面操作列表');
  project.ui.customPages.push({ id: 'event_page', name: '事件页', modal: false, components: [] });
  project.variables.push({ id: 'event_enabled', name: '允许播放', type: 'boolean', initial: true, persistent: false }, { id: 'event_count', name: '计数', type: 'number', initial: 0, persistent: false }, { id: 'event_local', name: '本机开关', type: 'boolean', initial: true, persistent: true });
  project.ui.pageInterfaces = { ...project.ui.pageInterfaces, event_page: { version: 1, inputs: [{ id: 'enabled', name: '允许', direction: 'input', dataType: 'boolean', required: false, defaultValue: true }], outputs: [] } };
  project.schemaVersion = pageAndBindingFormat(project);
  return project;
}

function sequence() {
  const project = fixture();
  const first = appendUiPageEventOperation(project, 'event_page', 'show', 'delay');
  const second = appendUiPageEventOperation(project, 'event_page', 'show', 'setVariable', { ...first, port: { nodeId: first.nodeId, pinId: 'exec_out' } });
  updateUiPageEventNode(project, first, second.nodeId, node => { node.properties = { variableId: 'event_count', value: 7 }; });
  return { project, first, second };
}

test('reading empty page events is pure; first operation and event are one undoable edit', () => {
  const project = fixture(), before = structuredClone(project);
  assert.deepEqual(uiPageEventEntries(project, 'event_page', 'show'), []);
  assert.deepEqual(project, before);
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  history.commitUi('添加操作', draft => { appendUiPageEventOperation(draft, 'event_page', 'show', 'delay'); });
  assert.equal(history.project.blueprints.length, project.blueprints.length + 1);
  const graph = uiPageEventEntries(history.project, 'event_page', 'show')[0].graph;
  assert.equal(graph.links.length, 1);
  history.undo(); assert.deepEqual(history.project, before);
  history.redo(); assert.equal(uiPageEventEntries(history.project, 'event_page', 'show')[0].graph.id, graph.id);
});

test('list follows execution connections rather than positions and preserves IDs on edits', () => {
  const { project, first, second } = sequence();
  const graph = project.blueprints.find(graph => graph.id === first.graphId)!;
  graph.nodes.reverse(); graph.nodes.find(node => node.id === second.nodeId)!.x = -1000;
  const beforeLinks = structuredClone(graph.links);
  assert.deepEqual(uiPageEventList(graph, first.entryId).rows.map(row => row.node.id), [first.nodeId, second.nodeId]);
  updateUiPageEventNode(project, first, first.nodeId, node => { node.properties.seconds = .2; });
  const edited = project.blueprints.find(graph => graph.id === first.graphId)!;
  assert.deepEqual(edited.links, beforeLinks);
  assert.equal(edited.nodes.find(node => node.id === first.nodeId)!.properties.seconds, .2);
  assert.ok(projectSchema.safeParse(project).success);
});

test('move, duplicate and remove preserve the following execution and data sources', () => {
  const { project, first, second } = sequence();
  moveUiPageEventOperation(project, first, first.nodeId, second.nodeId);
  let graph = project.blueprints.find(graph => graph.id === first.graphId)!;
  assert.deepEqual(uiPageEventList(graph, first.entryId).rows.map(row => row.node.id), [second.nodeId, first.nodeId]);
  duplicateUiPageEventOperation(project, first, second.nodeId);
  graph = project.blueprints.find(graph => graph.id === first.graphId)!;
  let rows = uiPageEventList(graph, first.entryId).rows;
  assert.equal(rows.length, 3); assert.notEqual(rows[0].node.id, rows[1].node.id);
  assert.deepEqual(rows[0].node.properties, rows[1].node.properties);
  removeUiPageEventOperation(project, first, rows[1].node.id);
  graph = project.blueprints.find(graph => graph.id === first.graphId)!;
  rows = uiPageEventList(graph, first.entryId).rows;
  assert.deepEqual(rows.map(row => row.node.id), [second.nodeId, first.nodeId]);
  assert.equal(previewUiLogic(project, [], 'event_page', {}, [{ kind: 'advance', seconds: 2 }]).variables.event_count, 7);
});

test('condition branches are separate routes and read the actual linked parameter', () => {
  const project = fixture(), branch = appendUiPageEventOperation(project, 'event_page', 'show', 'branch');
  setUiPageEventValueSource(project, branch, branch.nodeId, 'condition', { kind: 'parameter', id: 'event_enabled' });
  for (const [pinId, value] of [['true', 11], ['false', 22]] as const) {
    const result = appendUiPageEventOperation(project, 'event_page', 'show', 'setVariable', { ...branch, port: { nodeId: branch.nodeId, pinId } });
    updateUiPageEventNode(project, branch, result.nodeId, node => { node.properties = { variableId: 'event_count', value }; });
  }
  const graph = project.blueprints.find(graph => graph.id === branch.graphId)!;
  assert.equal(uiPageEventList(graph, branch.entryId).rows[0].branches.length, 2);
  assert.equal(previewUiLogic(project, [], 'event_page').variables.event_count, 11);
  project.variables.find(variable => variable.id === 'event_enabled')!.initial = false;
  assert.equal(previewUiLogic(project, [], 'event_page').variables.event_count, 22);
  const before = structuredClone(project);
  assert.throws(() => removeUiPageEventOperation(project, branch, branch.nodeId), /分支/);
  assert.deepEqual(project, before);
});

test('value sources preserve persistent scope and page input IDs; incompatible writes are atomic', () => {
  const project = fixture(), branch = appendUiPageEventOperation(project, 'event_page', 'show', 'branch');
  setUiPageEventValueSource(project, branch, branch.nodeId, 'condition', { kind: 'parameter', id: 'event_local' });
  let graph = project.blueprints.find(graph => graph.id === branch.graphId)!;
  assert.equal(graph.nodes.find(node => node.type === 'getVariable')!.properties.scope, 'player');
  setUiPageEventValueSource(project, branch, branch.nodeId, 'condition', { kind: 'pageInput', id: 'enabled' });
  graph = project.blueprints.find(graph => graph.id === branch.graphId)!;
  assert.equal(graph.nodes.find(node => node.type === 'getPageInput')!.properties.parameterId, 'enabled');
  const before = structuredClone(project);
  assert.throws(() => setUiPageEventValueSource(project, branch, branch.nodeId, 'condition', { kind: 'parameter', id: 'event_count' }), /无法连接：数值不能传给开关。/);
  assert.deepEqual(project, before);
  setUiPageEventValueSource(project, branch, branch.nodeId, 'condition', undefined);
  assert.equal(project.blueprints.find(graph => graph.id === branch.graphId)!.links.filter(link => link.toPinId === 'condition').length, 0);
});

test('merged branches and cyclic or multiple-entry graphs stop at explicit references', () => {
  const project = fixture(), branch = appendUiPageEventOperation(project, 'event_page', 'show', 'branch');
  const next = appendUiPageEventOperation(project, 'event_page', 'show', 'delay', { ...branch, port: { nodeId: branch.nodeId, pinId: 'true' } });
  const graph = project.blueprints.find(graph => graph.id === branch.graphId)!;
  assert.equal(connectBlueprintPins(graph, branch.nodeId, 'false', next.nodeId, 'exec_in'), undefined);
  const before = structuredClone(project), row = uiPageEventList(graph, branch.entryId).rows[0];
  assert.deepEqual(row.branches.map(branch => branch.list.rows[0].reference), ['多条路线汇合', '多条路线汇合']);
  assert.throws(() => updateUiPageEventNode(project, branch, next.nodeId, node => { node.properties.seconds = 3; }), /独立编辑/);
  assert.deepEqual(project, before);
  graph.links = graph.links.filter(link => link.fromPinId !== 'false');
  graph.links.push({ id: 'bad_cycle', fromNodeId: next.nodeId, fromPinId: 'exec_out', toNodeId: branch.nodeId, toPinId: 'exec_in' });
  assert.equal(uiPageEventList(graph, branch.entryId).rows[0].reference, '多条路线汇合');
});

test('inherited and shared entries cannot be edited as local events', () => {
  const project = fixture(), graph = createUiEventGraph(project, 'event_page', '共享');
  delete graph.uiPageId;
  project.ui.customPages.find(page => page.id === 'event_page')!.onShowBlueprintId = graph.id;
  assert.equal(uiPageEventEntries(project, 'event_page', 'show')[0].editable, false);
  const before = structuredClone(project);
  assert.throws(() => appendUiPageEventOperation(project, 'event_page', 'show', 'delay', { pageId: 'event_page', graphId: graph.id, entryId: graph.nodes[0].id, port: { nodeId: graph.nodes[0].id, pinId: 'exec' } }), /继承或共用/);
  assert.deepEqual(project, before);
  appendUiPageEventOperation(project, 'event_page', 'show', 'delay');
  assert.equal(uiPageEventEntries(project, 'event_page', 'show').length, 2);
  assert.deepEqual(project.blueprints.find(item => item.id === graph.id), before.blueprints.find(item => item.id === graph.id));
});

test('page and lifecycle roots remain separate and parameter edits cannot delete connected outputs', () => {
  const { project, first, second } = sequence();
  appendUiPageEventOperation(project, 'event_page', 'closed', 'setVariable');
  assert.equal(uiPageEventEntries(project, 'event_page', 'closed').length, 1);
  const graph = project.blueprints.find(graph => graph.id === first.graphId)!;
  const before = structuredClone(project);
  assert.throws(() => updateUiPageEventNode(project, { ...first, pageId: 'ui:main' }, second.nodeId, node => { node.properties.value = 9; }), /继承或共用/);
  assert.throws(() => updateUiPageEventNode(project, first, first.nodeId, node => { node.pins = []; }), /连线/);
  assert.deepEqual(project, before);
  assert.equal(uiPageEventList(graph, first.entryId).rows.length, 2);
});

test('function inputs and outputs remain the same typed blueprint pins after list editing', () => {
  const project = fixture(), called = createBlueprintGraph('function', '自定义功能');
  called.exposedInputs = [{ id: 'amount', name: '数额', direction: 'input', dataType: 'number', defaultValue: 5, required: false }];
  project.blueprints.push(called);
  const call = appendUiPageEventOperation(project, 'event_page', 'show', 'callFunction');
  updateUiPageEventNode(project, call, call.nodeId, node => { node.properties.graphId = called.id; });
  const graph = project.blueprints.find(graph => graph.id === call.graphId)!;
  assert.equal(graph.nodes.find(node => node.id === call.nodeId)!.pins.find(pin => pin.id === 'arg_amount')?.dataType, 'number');
  const parsed = projectSchema.parse(project);
  assert.deepEqual(uiPageEventList(parsed.blueprints.find(graph => graph.id === call.graphId)!, call.entryId), uiPageEventList(graph, call.entryId));
});

test('data-dependent actions cannot be reordered or deleted silently', () => {
  const project = fixture(), start = ensureUiPageEvent(project, 'event_page', '页', 'show');
  const dialog = blueprintNodeDefaults('confirmMessage'), setter = blueprintNodeDefaults('setVariable');
  setter.properties = { variableId: 'event_enabled' };
  start.graph.nodes.push(dialog, setter); synchronizeBlueprintSignatures(project);
  connectBlueprintPins(start.graph, start.node.id, 'exec', dialog.id, 'exec_in');
  connectBlueprintPins(start.graph, dialog.id, 'yes', setter.id, 'exec_in');
  connectBlueprintPins(start.graph, dialog.id, 'out_confirmed', setter.id, 'value');
  const before = structuredClone(project), target = { pageId: 'event_page', graphId: start.graph.id, entryId: start.node.id };
  assert.throws(() => removeUiPageEventOperation(project, target, dialog.id), /输出仍被使用/);
  assert.throws(() => moveUiPageEventOperation(project, target, dialog.id, setter.id), /顺序操作/);
  assert.deepEqual(project, before);
});
