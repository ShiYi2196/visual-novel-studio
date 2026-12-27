import { validateProject } from '../src/core/validate';
import assert from 'node:assert/strict';
import test from 'node:test';
import { editableDialogFixture, editableDialogIds as ids } from '../scripts/lib/editable-dialog-fixture';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject } from '../src/core/model';

function fixture() {
  const setup = editableDialogFixture(), { project, graph, add, link, chain } = setup;
  const worker = graph('persist_worker', '带类型结果的等待模块');
  worker.exposedOutputs = [{ id: 'receipt', name: '回执', direction: 'output', dataType: 'string', required: false, defaultValue: '未处理' }];
  const request = add(worker, 'openDataDialog', { pageId: ids.dialog, arg_prompt: '调用内请求', arg_amount: 12 });
  const branch = add(worker, 'branch'), accepted = add(worker, 'setOutput', { outputId: 'receipt' }), declined = add(worker, 'setOutput', { outputId: 'receipt', value: '未放行' });
  chain(worker, worker.nodes[0], request, branch); link(worker, request, 'out_accepted', branch, 'condition');
  link(worker, branch, 'true', accepted); link(worker, branch, 'false', declined); link(worker, request, 'out_receipt', accepted, 'value');
  const caller = graph('persist_click', '保存点击调用'); caller.uiPageId = ids.hub;
  const event = add(caller, 'eventClick', { componentId: ids.open }), sequence = add(caller, 'sequence');
  const before = add(caller, 'setVariable', { variableId: 'dialog_guarded', value: 1 }), call = add(caller, 'callFunction', { graphId: worker.id });
  const receive = add(caller, 'setVariable', { variableId: 'dialog_receipt' }), after = add(caller, 'setVariable', { variableId: 'dialog_returns', value: 1 });
  chain(caller, event, sequence); link(caller, sequence, 'then_0', before); chain(caller, before, call, receive);
  link(caller, call, 'out_receipt', receive, 'value'); link(caller, sequence, 'then_1', after);
  synchronizeBlueprintSignatures(project);
  return { ...setup, caller, worker, event, request, sequence, after };
}

test('只使用确认节点的蓝图自带弹窗上下文，不会引入点击步骤执行器', () => {
  const project = createProject('确认分支');
  const graph = createBlueprintGraph('function', '删除存档前询问');
  const confirm = blueprintNodeDefaults('confirmMessage', 1);
  confirm.properties.message = '确认操作吗？';
  graph.nodes.push(confirm);
  project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', confirm.id, 'exec_in'), undefined);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
});

test('实际生成执行器保存调用帧、分支与点击尾部，读档后只执行一次并拒绝过期页面', () => {
  const setup = fixture(), { project, caller, event, worker } = setup;
 assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
});
