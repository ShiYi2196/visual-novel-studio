import assert from 'node:assert/strict';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import type { BlueprintGraph, Project, UiClickPlan, UiComponent, UiValueStack } from '../../src/core/model';
import { buildUiConfirmationLayout } from '../../src/core/ui-confirmation-layout';
import { confirmationMessageParameter } from '../../src/core/ui-confirmation';
import { ensureUiClickEvent } from '../../src/core/ui-logic';
import { uiPageOpeningPresets } from '../../src/core/ui-page-opening';

const result = (stepId: string, outputId: string, type: UiValueStack['type'] = 'number'): UiValueStack =>
  ({ version: 1, type, base: { kind: 'stepOutput', stepId, outputId } });

export function addClickOutputCases(project: Project, main: BlueprintGraph, broken: BlueprintGraph) {
  project.variables.push(
    { id: 'click_amount', name: '本次回执', type: 'number', initial: -1, persistent: false },
    { id: 'click_reason', name: '关闭原因', type: 'string', initial: '', persistent: false },
    { id: 'click_empty', name: '空结果', type: 'boolean', initial: true, persistent: false },
    { id: 'click_zero', name: '零结果', type: 'number', initial: -1, persistent: false },
    { id: 'graph_amount', name: '蓝图回执', type: 'number', initial: -1, persistent: false },
  );
  function button(id: string, page: 'main' | 'say', text: string, left: number, top: number) {
    const objectId = id + '_owner';
    const control: UiComponent = { id, objectId, page, text, kind: 'button', x: 0, y: 0, width: 1, height: 1,
      style: { background: '#24606b', fontSize: 26, textColor: '#ffffff' } };
    project.ui.components.push({ id: objectId, page, text: '', name: text, kind: 'panel', objectRoot: true,
      x: left, y: top, width: .21, height: .095 }, control);
    return control;
  }
  function mount(control: UiComponent, plan: UiClickPlan) {
    (project.ui.clickPlans ??= []).push(plan);
    control.scriptBehaviors = [{ id: 'mount_' + plan.id, event: 'click', graphId: '', inputs: {},
      builtin: { type: 'clickSteps', version: 1, fields: { plan: plan.id } } }];
  }
  const dialogId = 'receipt_dialog';
  const layout = buildUiConfirmationLayout({ pageId: dialogId, colors: project.ui, imageMode: 'color', makeId: role => 'receipt_' + role });
  project.ui.customPages.push({ id: dialogId, name: '领取回执', modal: true, opening: uiPageOpeningPresets.dialog.value, components: layout.components });
  (project.ui.pageInterfaces ??= {})[dialogId] = { version: 1, inputs: [confirmationMessageParameter(),
    { id: 'amount', name: '原始值', direction: 'input', dataType: 'number', required: true }],
    outputs: [{ id: 'quantity', name: '选中值', direction: 'output', dataType: 'number', required: false, defaultValue: -5 }] };
  const accept = layout.components.find(item => item.id === layout.buttonIds.confirmYes)!;
  delete accept.action;
  mount(accept, { version: 1, id: 'give_receipt', name: '提交回执', steps: [
    { kind: 'finishDialog', id: 'answer', actionId: 'confirm', outputs: { quantity: { version: 1, type: 'number',
      base: { kind: 'pageInput', pageId: dialogId, parameterId: 'amount' }, modifiers: [{ id: 'fee', kind: 'number', operation: 'add', value: 1 }] } } },
  ] });

  const producer = createBlueprintGraph('function', '延迟生成回执');
  producer.exposedInputs = [blueprintPin('count', '数量', 'input', 'number', 0)];
  producer.exposedOutputs = [blueprintPin('amount', '实际数量', 'output', 'number', -7), blueprintPin('empty', '空值', 'output', 'boolean', true),
    blueprintPin('zero', '剩余', 'output', 'number', -9)];
  const delay = blueprintNodeDefaults('delay');
  delay.properties.seconds = .25;
  const input = blueprintNodeDefaults('getInput');
  input.properties.inputId = 'count';
  const writes = producer.exposedOutputs.map(pin => {
    const write = blueprintNodeDefaults('setOutput');
    write.properties = { outputId: pin.id, value: pin.id === 'empty' ? false : 0 };
    return write;
  });
  producer.nodes.push(input, delay, ...writes);
  project.blueprints.push(producer);
  const reusable: UiClickPlan = {
    version: 1, id: 'late_receipt', name: '核对回执', reusable: true,
    inputs: [{ id: 'count', name: '数量', type: 'number' }, { id: 'allow', name: '放行', type: 'boolean', defaultValue: true }],
    steps: [
      { kind: 'condition', id: 'check', condition: { version: 1, type: 'boolean', base: { kind: 'planInput', inputId: 'allow' } } },
      { kind: 'blueprint', id: 'answer', graphId: producer.id, inputs: { count: { version: 1, type: 'number',
        base: { kind: 'planInput', inputId: 'count' }, modifiers: [{ id: 'bonus', kind: 'number', operation: 'add', value: 3 }] } } },
    ],
    outputs: [
      { id: 'total', name: '合计', type: 'number', value: result('answer', 'amount') },
      { id: 'empty', name: '空值', type: 'boolean', value: result('answer', 'empty', 'boolean') },
      { id: 'zero', name: '剩余', type: 'number', value: result('answer', 'zero') },
    ],
  };
  project.ui.clickPlans!.push(reusable);
  for (const page of ['main', 'say'] as const) {
    const control = button('receipt_' + page, page, '领取回执', page === 'main' ? .73 : .08, page === 'main' ? .42 : .1);
    mount(control, { version: 1, id: 'receive_' + page, name: '本页回执',
      inputs: [{ id: 'prompt', name: '提示', type: 'string', defaultValue: '领取本页回执吗？' }],
      steps: [
        { kind: 'dialog', id: 'answer', pageId: dialogId, inputs: {
          message: { version: 1, type: 'string', base: { kind: 'planInput', inputId: 'prompt' } },
          amount: { version: 1, type: 'number', base: { kind: 'pageState', pageId: 'ui:' + page, variableId: 'counter' } },
        }, branches: [{ value: 'confirm', steps: [] }, { value: 'cancel', steps: [
          { kind: 'setVariable', id: 'cancelled', variableId: 'click_reason', value: result('answer', 'reason', 'string') },
          { kind: 'setVariable', id: 'fallback', variableId: 'click_zero', value: result('answer', 'quantity') },
          { kind: 'stop', id: 'abort' },
        ] }] },
        { kind: 'plan', id: 'receipt', planId: reusable.id, inputs: { count: result('answer', 'quantity') } },
        { kind: 'setVariable', id: 'assign', variableId: 'click_amount', value: result('receipt', 'total') },
        { kind: 'setVariable', id: 'empty', variableId: 'click_empty', value: result('receipt', 'empty', 'boolean') },
        { kind: 'setVariable', id: 'zero', variableId: 'click_zero', value: result('receipt', 'zero') },
        { kind: 'setVariable', id: 'reason', variableId: 'click_reason', value: result('answer', 'reason', 'string') },
      ], outputs: [{ id: 'total', name: '本次合计', type: 'number', value: result('assign', 'value') }],
    });
  }
  broken.exposedOutputs = [blueprintPin('failed', '未提交的结果', 'output', 'number', -100)];
  mount(button('receipt_failed', 'main', '异常回执', .73, .66), { version: 1, id: 'failed_receipt', name: '异常回执', steps: [
    { kind: 'blueprint', id: 'attempt', graphId: broken.id },
    { kind: 'setVariable', id: 'unexpected', variableId: 'click_amount', value: result('attempt', 'failed') },
  ] });
  const caller = button('receipt_caller', 'main', '核对回执', .73, .54);
  const entry = ensureUiClickEvent(project, main, caller.id, 'ui:main');
  const call = blueprintNodeDefaults('runClickPlan');
  call.properties.planId = reusable.id;
  const read = blueprintNodeDefaults('getVariable');
  read.properties = { variableId: 'click_amount' };
  const allowed = blueprintNodeDefaults('not');
  const empty = blueprintNodeDefaults('getVariable');
  empty.properties = { variableId: 'click_empty' };
  const completed = blueprintNodeDefaults('setVariable'), aborted = blueprintNodeDefaults('setVariable');
  completed.properties = { variableId: 'graph_amount', value: 0 };
  aborted.properties = { variableId: 'graph_amount', value: -2 };
  main.nodes.push(call, read, allowed, empty, completed, aborted);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(producer, producer.nodes[0].id, 'exec', delay.id, 'exec_in'), undefined);
  for (const [index, write] of writes.entries()) {
    const previous = index ? writes[index - 1] : delay;
    assert.equal(connectBlueprintPins(producer, previous.id, 'exec_out', write.id, 'exec_in'), undefined);
  }
  assert.equal(connectBlueprintPins(producer, input.id, 'value', writes[0].id, 'value'), undefined);
  assert.equal(connectBlueprintPins(main, entry.id, 'exec', call.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(main, read.id, 'value', call.id, 'arg_count'), undefined);
  assert.equal(connectBlueprintPins(main, empty.id, 'value', allowed.id, 'a'), undefined);
  assert.equal(connectBlueprintPins(main, allowed.id, 'result', call.id, 'arg_allow'), undefined);
  assert.equal(connectBlueprintPins(main, call.id, 'exec_out', completed.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(main, call.id, 'out_total', completed.id, 'value'), undefined);
  assert.equal(connectBlueprintPins(main, call.id, 'aborted', aborted.id, 'exec_in'), undefined);
}
