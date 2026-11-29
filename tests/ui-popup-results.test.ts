import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { createProject, projectSchema, type Project, type UiDialogAction, type UiPageParameter, type UiValueStack } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { confirmationPageInterface, dataDialogActions, dataDialogInterface, defaultConfirmationPageId, systemConfirmationNeedsDefault, updateSystemConfirmationRoute } from '../src/core/ui-confirmation';
import { prepareSystemConfirmation, systemConfirmationProblems, systemConfirmationRouteProblem } from '../src/core/ui-confirmation-validation';
import { changeUiPageParameter, removeUiPageParameter, uiPageInputValues, uiPageInterfaceUsages, uiPageNodePins } from '../src/core/ui-page-interface';
import { uiPageOpeningPresets } from '../src/core/ui-page-opening';
import { dataDialogCompletion, dataDialogPasses, dialogActionUsages, setDataDialogActions } from '../src/core/ui-popup-results';

const page = 'dock_options';
const actions: UiDialogAction[] = [{ id: 'substitute', label: '替换', role: 'accept' }, { id: 'duplicate', label: '另存副本', role: 'other' }, { id: 'back', label: '返回', role: 'cancel' }];
const arg = (id: string, dataType: UiPageParameter['dataType'], direction: UiPageParameter['direction'] = 'input'): UiPageParameter => ({ id, name: id, dataType, direction, required: false });
const value = (type: UiValueStack['type'], base: UiValueStack['base']): UiValueStack => ({ type, base, version: 1 });
function sample() {
  const project = createProject('码头');
  project.ui.customPages.push({ id: page, name: '选择槽位操作', modal: true, components: [], opening: { ...uiPageOpeningPresets.dialog.value } });
  return project;
}
function define(project: Project) {
  project.ui.pageInterfaces = { [page]: { version: 1, inputs: [{ ...arg('slot', 'number'), required: true }], outputs: [arg('copies', 'number', 'output'), arg('window', 'uiTransform', 'output')] } };
  setDataDialogActions(project, page, actions);
  return project;
}

test('普通弹窗不注入确认参数；旧快速确认保留原有接口、格式和节点连接点', () => {
  const project = sample(), snapshot = structuredClone(project), graph = createBlueprintGraph('effect', '分流'), legacy = blueprintNodeDefaults('confirmMessage');
  legacy.properties.pageId = page;
  assert.deepEqual(dataDialogInterface(project, page).inputs, []);
  assert.deepEqual(confirmationPageInterface(project, page).inputs.map(input => input.id), ['message']);
  assert.deepEqual(uiPageNodePins(project, graph, legacy)?.map(pin => pin.id), ['exec_in', 'message', 'yes', 'no']);
  assert.deepEqual(dataDialogActions(project, page).map(action => action.id), ['confirm', 'cancel']);
  assert.deepEqual(uiPageInputValues(project, page, {}, false, 'data'), {});
  assert.throws(() => uiPageInputValues(project, page, { message: '意外的实参' }, false, 'data'), /已不存在/);
  assert.deepEqual(project, snapshot);
  const projectWithActions = define(project);
  assert.equal(pageAndBindingFormat(projectWithActions), 25);
  assert.deepEqual(projectSchema.parse(JSON.parse(JSON.stringify(projectWithActions))).ui.pageInterfaces?.[page].dialogActions, actions);
  assert.deepEqual(dataDialogInterface(project, defaultConfirmationPageId).outputs.map(port => port.id), ['confirmed']);
  const open = blueprintNodeDefaults('openDataDialog'), finish = blueprintNodeDefaults('finishDataDialog');
  open.properties.pageId = finish.properties.pageId = page;
  assert.deepEqual(uiPageNodePins(project, graph, open)?.map(pin => pin.id), ['exec_in', 'arg_slot', 'exec_out', 'actionId', 'reason', 'out_copies', 'out_window']);
  assert.deepEqual(uiPageNodePins(project, graph, finish)?.map(pin => pin.id), ['exec_in', 'out_copies', 'out_window', 'exec_out']);
});

test('选项结果是独立纯数据快照；取消和父页销毁不泄露部分输出，也不能放行', () => {
  const project = define(sample()), window = { opacity: 0 };
  const copy = dataDialogCompletion(project, page, 'duplicate', 'completed', { copies: 3, window }, '另存一份');
  window.opacity = 1;
  assert.deepEqual(copy, { actionId: 'duplicate', reason: 'completed', result: '另存一份', outputs: { copies: 3, window: { opacity: 0 } } });
  assert.equal(dataDialogPasses(project, page, copy), false);
  assert.equal(dataDialogPasses(project, page, copy, 'duplicate'), true);
  for (const [actionId, reason] of [['back', 'completed'], ['duplicate', 'cancelled'], ['duplicate', 'parentClosed'], ['substitute', 'navigated']] as const) {
    const result = dataDialogCompletion(project, page, actionId, reason, { copies: 99 });
    assert.equal(dataDialogPasses(project, page, result, result.actionId), false);
    assert.deepEqual(result.outputs, { copies: 0, window: {} });
    assert.equal(result.actionId, reason === 'parentClosed' || reason === 'navigated' ? '' : 'back');
  }
  assert.throws(() => dataDialogCompletion(project, page, 'missing', 'completed'), /选项不存在/);
  assert.throws(() => dataDialogCompletion(project, page, 'duplicate', 'completed', { copies: '3' }), /类型不匹配/);
});

test('通用弹窗不保留旧 message/confirmed 的类型或默认写入；可正常返回自己声明的同名数据', () => {
  const project = sample();
  project.ui.pageInterfaces = { [page]: { version: 1,
    inputs: [{ ...arg('message', 'number'), defaultValue: 7 }], outputs: [{ ...arg('confirmed', 'string', 'output'), defaultValue: '原值' }] } };
  setDataDialogActions(project, page, actions);
  project.ui.confirmation = { routes: { quit: { pageId: page, acceptActionId: 'substitute' } } };
  assert.deepEqual(prepareSystemConfirmation(project, 'quit', '是否退出？'), { kind: 'prompt', pageId: page, message: '是否退出？', inputs: { message: 7 }, data: true, acceptActionId: 'substitute' });
  assert.deepEqual(dataDialogCompletion(project, page, 'duplicate', 'completed', { confirmed: '副本已写入' }).outputs, { confirmed: '副本已写入' });
  assert.deepEqual(dataDialogCompletion(project, page, 'back', 'cancelled', { confirmed: '不可外泄' }).outputs, { confirmed: '原值' });
});

test('系统使用完整页面契约并严格区分槽位、只读玩家偏好、原生规则和显式跳过', () => {
  const project = define(sample());
  project.ui.pageInterfaces![page].inputs.push(arg('caption', 'string'), arg('price', 'number'));
  project.variables.push({ id: 'ticket_price', name: '票价', type: 'number', initial: 9, persistent: false });
  project.ui.confirmation = updateSystemConfirmationRoute(undefined, 'overwriteSave', { pageId: page, message: '作者提示', acceptActionId: 'duplicate', inputs: {
    slot: value('number', { kind: 'system', field: 'slotIndex' }), caption: value('string', { kind: 'template', parts: ['存档 ', { kind: 'system', field: 'slotName' }, '：', { kind: 'system', field: 'slotTitle' }] }), price: value('number', { kind: 'variable', variableId: 'ticket_price' }),
  }, when: value('boolean', { kind: 'preference', key: 'fullscreen' }) });
  const snapshot = structuredClone(project), prefs = Object.freeze({ fullscreen: true });
  assert.deepEqual(systemConfirmationProblems(project), []);
  const slot = { slotIndex: 4, slotName: '04', slotTitle: '码头' };
  const result = prepareSystemConfirmation(project, 'overwriteSave', '系统原句', slot, { preferences: prefs, variables: { ticket_price: 0 } });
  assert.deepEqual(result, { kind: 'prompt', pageId: page, message: '作者提示', data: true, acceptActionId: 'duplicate', inputs: { slot: 4, caption: '存档 04：码头', price: 0 } });
  assert.deepEqual(prepareSystemConfirmation(project, 'overwriteSave', '', slot, { preferences: { fullscreen: false } }), { kind: 'proceed' });
  assert.equal(prepareSystemConfirmation(project, 'overwriteSave', '', {}, { preferences: prefs }).kind, 'blocked');
  assert.equal(prepareSystemConfirmation(project, 'overwriteSave', '', slot, { preferences: { fullscreen: 'false' } }).kind, 'blocked');
  assert.deepEqual(prepareSystemConfirmation(project, 'loadSave', ''), { kind: 'native' });
  assert.deepEqual(project, snapshot);
  assert.match(systemConfirmationRouteProblem(project, 'quit', project.ui.confirmation.routes!.overwriteSave)!, /上下文/);
  assert.match(systemConfirmationRouteProblem(project, 'overwriteSave', { ...project.ui.confirmation.routes!.overwriteSave, acceptActionId: 'back' })!, /取消/);
});

test('停用的系统实参仍保留引用；默认三参调用不能依赖某一条路由来补齐必填值', () => {
  const project = define(sample());
  project.ui.confirmation = { routes: { overwriteSave: { pageId: page, inputs: { slot: value('number', { kind: 'system', field: 'slotIndex' }) } } } };
  assert.equal(systemConfirmationNeedsDefault(project, page, 'slot', 'number'), false);
  assert.ok(uiPageInterfaceUsages(project, page, 'inputs', 'slot').some(use => use.kind === 'system' && use.supplied));
  const original = project.ui.pageInterfaces![page].inputs[0];
  changeUiPageParameter(project, page, 'inputs', { ...original, name: '槽位序号', required: true });
  project.ui.confirmation.routes!.overwriteSave!.enabled = false;
  const snapshot = structuredClone(project);
  assert.throws(() => removeUiPageParameter(project, page, 'inputs', 'slot'), /系统确认/);
  assert.deepEqual(project, snapshot);
  assert.throws(() => changeUiPageParameter(project, defaultConfirmationPageId, 'inputs', { ...arg('slot', 'number'), required: true }, true), /系统打开需要/);
  const invalid = updateSystemConfirmationRoute(project.ui.confirmation, 'overwriteSave', { inputs: { removed: value('number', { kind: 'literal', value: 0 }) } });
  project.ui.confirmation = invalid;
  assert.ok(systemConfirmationProblems(project).some(issue => issue.severity === 'warning' && issue.message.includes('removed')));
});

test('系统路由和分支按页面和选项身份保护；改名不改放行，移除或改为取消失败时不写入', () => {
  const project = define(sample());
  project.ui.clickPlans = [{ version: 1, id: 'checkout', name: '复制存档', steps: [{ id: 'pick', kind: 'dialog', pageId: page, inputs: { slot: value('number', { kind: 'literal', value: 1 }) }, branches: [{ value: 'duplicate', steps: [] }] }], outputs: [{ id: 'count', name: '份数', type: 'number', value: value('number', { kind: 'stepOutput', stepId: 'pick', outputId: 'copies' }) }] }];
  project.ui.confirmation = { routes: { deleteSave: { pageId: page, acceptActionId: 'duplicate', enabled: false } } };
  assert.equal(dialogActionUsages(project, page, 'duplicate').length, 2);
  setDataDialogActions(project, page, actions.map(action => action.id === 'duplicate' ? { ...action, label: '再存一份' } : action));
  const before = structuredClone(project);
  assert.throws(() => setDataDialogActions(project, page, actions.filter(action => action.id !== 'duplicate')), /仍使用/);
  assert.throws(() => setDataDialogActions(project, page, actions.map(action => ({ ...action, role: action.id === 'duplicate' ? 'cancel' : 'other' }))), /仍使用/);
  assert.throws(() => removeUiPageParameter(project, page, 'outputs', 'copies'), /按钮步骤/);
  assert.throws(() => removeUiPageParameter(project, page, 'inputs', 'slot'), /按钮步骤/);
  assert.deepEqual(project, before);
});
