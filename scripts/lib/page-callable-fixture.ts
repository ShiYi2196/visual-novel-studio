import assert from 'node:assert/strict';
import { editableDialogFixture, editableDialogIds } from './editable-dialog-fixture';
import { createDataDialogPage } from '../../src/core/ui-data-dialog-template';
import { changeUiPageCallable } from '../../src/core/ui-page-callable';
import { createUiActionModule, updateUiActionModule } from '../../src/core/ui-action-module';
import { uiClickLiteral, updateUiButtonActionSlot } from '../../src/core/ui-click-steps-authoring';
import { synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { projectSchema } from '../../src/core/model';
import { validateProject } from '../../src/core/validate';

export function pageCallableFixture(name = '界面蓝图调用验收') {
  const base = editableDialogFixture(name), project = base.project, ids = editableDialogIds;
  const { pageId, windowRootId } = createDataDialogPage(project, '领取赠品');
  changeUiPageCallable(project, pageId, { category: '商店', description: '选择赠品并返回数量。' });
  const moduleId = createUiActionModule(project, 'blueprint');
  updateUiActionModule(project, moduleId, { category: '商店' });
  project.blueprints.find(graph => graph.id === moduleId)!.name = '核对库存';
  project.variables.push({ id: 'callable_quantity', name: '收到数量', type: 'number', initial: -1, persistent: false });
  const count = base.graph('callable_count', '记录调用完成');
  const read = base.add(count, 'getVariable', { variableId: 'dialog_returns' });
  const sum = base.add(count, 'math', { operation: 'add', b: 1 });
  const write = base.add(count, 'setVariable', { variableId: 'dialog_returns' });
  base.link(count, read, 'value', sum, 'a'); base.link(count, sum, 'result', write, 'value'); base.chain(count, count.nodes[0], write);
  for (const [buttonId, prompt] of [[ids.open, '入口甲：请选择赠品。'], [ids.binary, '入口乙：不同的调用输入。']]) {
    updateUiButtonActionSlot(project, ids.hub, buttonId, plan => { plan.steps = [
      { id: 'open_gift', kind: 'dialog', pageId, inputs: { prompt: uiClickLiteral('string', prompt) }, branches: ['one', 'two', 'cancel'].map(value => ({ value, steps: [
        { id: 'quantity_' + value, kind: 'setVariable', variableId: 'callable_quantity', value: { version: 1, type: 'number', base: { kind: 'stepOutput', stepId: 'open_gift', outputId: 'quantity' } } },
        { id: 'choice_' + value, kind: 'setVariable', variableId: 'dialog_choice', value: { version: 1, type: 'string', base: { kind: 'stepOutput', stepId: 'open_gift', outputId: 'actionId' } } },
        { id: 'count_' + value, kind: 'blueprint', graphId: count.id },
      ] })) },
    ]; });
  }
  const hub = project.ui.customPages.find(page => page.id === ids.hub)!;
  hub.components.find(component => component.id === ids.open)!.text = '入口甲 · 领取赠品';
  hub.components.find(component => component.id === ids.binary)!.text = '入口乙 · 领取赠品';
  hub.components.find(component => component.id === 'editable_status')!.propertyControls!.text.stack = { version: 1, type: 'string', base: { kind: 'template', parts: [
    '结果：', { kind: 'variable', variableId: 'dialog_choice' }, ' · 数量 ', { kind: 'variable', variableId: 'callable_quantity' }, '\n完成次数：', { kind: 'variable', variableId: 'dialog_returns' },
  ] } };
  synchronizeBlueprintSignatures(project);
  projectSchema.parse(project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const page = project.ui.customPages.find(page => page.id === pageId)!;
  const graph = project.blueprints.find(graph => graph.uiPageId === pageId)!;
  const result = (actionId: string) => graph.nodes.find(node => node.type === 'finishDataDialog' && node.properties.actionId === actionId)!;
  const button = (actionId: string) => {
    const eventId = graph.links.find(link => link.toNodeId === result(actionId).id)!.fromNodeId;
    return page.components.find(component => component.id === graph.nodes.find(node => node.id === eventId)!.properties.componentId)!;
  };
  return { project, pageId, windowRootId, graphId: graph.id, one: button('one'), two: button('two'), cancel: button('cancel'), resultId: result('one').id, moduleId };
}
