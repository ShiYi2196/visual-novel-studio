import assert from 'node:assert/strict';
import { behaviorScriptPins, compileBehaviorScript } from '../../src/core/behavior-script';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, type BlueprintGraph, type BlueprintNode, type CustomUiPage, type Project, type UiComponent, type UiPageParameter } from '../../src/core/model';
import { managedUiListFormat, pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiActionModule, uiActionModuleProblem, updateUiActionModule } from '../../src/core/ui-action-module';
import { uiClickLiteral } from '../../src/core/ui-click-steps-authoring';
import type { UiClickPlan, UiClickStep } from '../../src/core/ui-interaction-stack-schema';
import { ensureUiPageEvent } from '../../src/core/ui-logic';
import { insertUiObjectRecipe } from '../../src/core/ui-object-recipes';
import { insertUiObject } from '../../src/core/ui-objects';
import { uiPageOpeningPresets } from '../../src/core/ui-page-opening';
import type { UiValueModifier, UiValueSource, UiValueStack } from '../../src/core/ui-value-stack-schema';

export const counterId = 'harbour_counter', offerId = 'harbour_form', deletionId = 'harbour_deletion';
export const ledgerLines = ['港务处尚未开账。', '现在可以登记船货。', '今天的记录已经归档。'];
const stack = (type: UiValueStack['type'], base: UiValueSource, modifiers?: UiValueModifier[]): UiValueStack => ({ version: 1, type, base, ...(modifiers ? { modifiers } : {}) });
const fixed = (value: string | number | boolean) => stack(typeof value === 'string' ? 'string' : typeof value === 'number' ? 'number' : 'boolean', { kind: 'literal', value });
const read = (variableId: string, type: UiValueStack['type'] = 'number', modifiers?: UiValueModifier[]) => stack(type, { kind: 'variable', variableId }, modifiers);
const alter = (id: string, operation: 'add' | 'multiply', value: number): UiValueModifier => ({ id, kind: 'number', operation, value });
const result = (stepId: string, outputId: string, type: UiValueStack['type']) => stack(type, { kind: 'stepOutput', stepId, outputId });
const fromPage = (parameterId: string) => stack('number', { kind: 'pageInput', pageId: offerId, parameterId });
const set = (id: string, variableId: string, value: UiValueStack): UiClickStep => ({ id, kind: 'setVariable', variableId, value });
const plan = (id: string, name: string, steps: UiClickStep[]): UiClickPlan => ({ version: 1, id, name, steps });
const names = { buy: '立即提货', reserve: '寄存货物', leave: '取消登记' };

function mount(button: UiComponent, definition: UiClickPlan, project: Project) {
  (project.ui.clickPlans ??= []).push(definition);
  button.scriptBehaviors = [{ id: 'mount_' + definition.id, graphId: '', event: 'click', inputs: {}, builtin: { type: 'clickSteps', version: 1, fields: { plan: definition.id } } }];
}

function frameDialog(page: CustomUiPage, frameId: string, bounds: Pick<UiComponent, 'x' | 'y' | 'width' | 'height'>) {
  const full = { x: 0, y: 0, width: 1, height: 1 };
  const maskId = frameId + '_mask';
  const image = (objectId: string, style: NonNullable<UiComponent['style']>): UiComponent => ({
    id: objectId + '_image', page: 'custom', kind: 'image', imageMode: 'color', objectId, name: '图像', text: '', ...full, childLayer: 'background', style,
  });
  for (const content of page.components.filter(item => !item.objectId && !item.parentId)) {
    Object.assign(content, { parentId: frameId, childLayer: 'foreground', x: (content.x - bounds.x) / bounds.width, y: (content.y - bounds.y) / bounds.height,
      width: content.width / bounds.width, height: content.height / bounds.height });
  }
  page.components.unshift(
    { id: maskId, page: 'custom', kind: 'panel', objectRoot: true, name: '全屏遮罩', text: '', ...full, layer: -2 },
    image(maskId, { background: '#000000a6' }),
    { id: frameId, page: 'custom', kind: 'panel', objectRoot: true, name: '弹窗窗口', text: '', ...bounds, layer: -1 },
    image(frameId, { background: '#163b48', borderColor: '#72909a', borderWidth: 1, radius: 8 }),
  );
}

export function interactionNativeFixture() {
  const project = createProject('港务处登记簿'); project.id = 'qa_interaction_stack';
  const passage = project.nodes.find(item => item.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines = ledgerLines.map((text, index) => ({ id: 'ledger_line_' + index, text, actions: [] }));
  const initial = { price: 12, pieces: 3, position: .12, gate: true, module_gate: true, script_gate: true, ask: true, phase: '', branch: '', picked: '', why: '', charge: 0, count: 0, tails: 0, taps: 0, legacy: 0, hits: 0, receipt_index: 0, receipt_writes: 0, receipt_tails: 0 };
  for (const [id, value] of Object.entries(initial)) project.variables.push({ id, name: id, initial: value, type: typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'string', persistent: false });
  const counter: CustomUiPage = { id: counterId, name: '港务处登记台', modal: true, opening: { ...uiPageOpeningPresets.page.value }, background: '#243e49', components: [] };
  const offer: CustomUiPage = { id: offerId, name: '船货登记', modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, components: [] };
  const deletion: CustomUiPage = { id: deletionId, name: '注销登记', modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, components: [] };
  project.ui.customPages.push(counter, offer, deletion);
  const port = (id: string, direction: 'input' | 'output', value: number | string): UiPageParameter => ({ id, name: id, direction, dataType: typeof value === 'number' ? 'number' : 'string', defaultValue: value, required: false });
  project.ui.pageInterfaces = { [offerId]: { version: 1, inputs: [port('quote', 'input', 7), port('units', 'input', 1), port('note', 'input', '日常委托')], outputs: [port('charge', 'output', 0), port('quantity', 'output', 0)], dialogActions: [{ id: 'buy', label: names.buy, role: 'accept' }, { id: 'reserve', label: names.reserve, role: 'other' }, { id: 'leave', label: names.leave, role: 'cancel' }] } };
  project.ui.pageInterfaces[deletionId] = { version: 1, inputs: [{ ...port('message', 'input', 37), required: true }], outputs: [], dialogActions: [{ id: 'erase', label: '删除存档', role: 'accept' }, { id: 'keep', label: '保留存档', role: 'cancel' }] };
  const button = (owner: CustomUiPage | 'say', label: string, x: number, y: number, width = .19) => {
    const root = insertUiObjectRecipe(project, owner === 'say' ? 'ui:say' : owner.id, 'button', { name: label, text: label, x, y, width, height: .083, style: { background: '#385e70', textColor: '#ffffff', fontSize: 22, align: 'center' } });
    const members = owner === 'say' ? project.ui.components : owner.components;
    const receiver = members.find(item => item.objectId === root.id && item.kind === 'button'); assert.ok(receiver);
    return { root, receiver };
  };
  const label = (owner: CustomUiPage, id: string, value: string, x: number, y: number, width: number, binding?: UiValueStack): UiComponent => {
    const root = insertUiObject(project, owner.id, 'text', { name: value, text: value, x, y, width, height: .08, style: { textColor: '#f6f7ef', align: 'center', fontSize: 23 }, ...(binding ? { propertyControls: { text: { mode: 'follow', stack: binding } } } : {}) });
    const component = owner.components.find(member => member.objectId === root.id && member.kind === 'text');
    assert.ok(component, id);
    component.id = id;
    return component;
  };
  label(offer, 'ledger_caption', '船货登记', .19, .24, .62);
  const description = label(offer, 'ledger_offer_note', '登记摘要', .16, .36, .68, stack('string', { kind: 'template', parts: [{ kind: 'pageInput', pageId: offerId, parameterId: 'note' }, ' · 单价 ', { kind: 'pageInput', pageId: offerId, parameterId: 'quote' }, ' · 件数 ', { kind: 'pageInput', pageId: offerId, parameterId: 'units' }] }));
  const buy = button(offer, names.buy, .17, .57), reserve = button(offer, names.reserve, .405, .57), leave = button(offer, names.leave, .64, .57);
  frameDialog(offer, 'ledger_frame', { x: .12, y: .19, width: .76, height: .59 });
  label(deletion, 'ledger_delete_caption', '注销登记', .26, .37, .48, stack('string', { kind: 'template', parts: ['注销核验编号 ', { kind: 'pageInput', pageId: deletionId, parameterId: 'message' }] }));
  const erase = button(deletion, '删除存档', .27, .53), keep = button(deletion, '保留存档', .54, .53);
  frameDialog(deletion, 'ledger_delete_frame', { x: .22, y: .28, width: .56, height: .42 });
  label(counter, 'ledger_heading', '港务处登记簿', .22, .055, .56);
  const priceText = label(counter, 'ledger_unit_price', '未报价', .22, .15, .56, read('price', 'string', [alter('tax', 'add', 3), { id: 'digits', kind: 'format', format: { version: 1, decimals: 1, trimZeros: false } }, { id: 'unit', kind: 'affix', prefix: '报价 ', suffix: ' 银币' }]));
  const enter = button('say', '进入登记台', .74, .1), order = button(counter, '登记船货', .07, .28), change = button(counter, '货位调整', .31, .28), graphButton = button(counter, '蓝图登记', .55, .28);
  const receipt = button(counter, '核验回单', .77, .28, .16), receiptCaption = label(counter, 'ledger_receipt', '回单未登记', .59, .81, .32);
  const first = button(counter, '先加再乘', .04, .49, .15), second = button(counter, '先乘再加', .04, .65, .15);
  const nudge = alter('move', 'add', .08), double = alter('double', 'multiply', 2), limit: UiValueModifier = { kind: 'clamp', id: 'usable', min: .02, max: .8 };
  first.root.propertyControls = { x: { mode: 'follow', stack: read('position', 'number', [nudge, double, limit]) } };
  second.root.propertyControls = { x: { mode: 'follow', stack: read('position', 'number', [double, nudge, limit]) } };
  const graph = (name: string) => { const created = createBlueprintGraph('function', name); project.blueprints.push(created); return created; };
  const node = (owner: BlueprintGraph, type: BlueprintNode['type'], fields: BlueprintNode['properties']) => { const entry = blueprintNodeDefaults(type, owner.nodes.length); Object.assign(entry.properties, fields); owner.nodes.push(entry); return entry; };
  const wire = (owner: BlueprintGraph, from: BlueprintNode, to: BlueprintNode, output = 'exec_out', input = 'exec_in') => {
    synchronizeBlueprintSignatures(project); assert.equal(connectBlueprintPins(owner, from.id, output, to.id, input), undefined, `${from.type}.${output} → ${to.type}.${input}`);
  };
  const bump = (name: string, variableId: string, value: number) => { const created = graph(name); wire(created, created.nodes[0], node(created, 'setVariable', { variableId, value }), 'exec'); return created.id; };
  const opening = graph('进入登记台'); wire(opening, opening.nodes[0], node(opening, 'showUiPage', { pageId: counterId, wait: false, modalMode: 'modal' }), 'exec');
  Object.assign(enter.receiver, { action: 'blueprint', blueprintId: opening.id });
  Object.assign(order.receiver, { action: 'blueprint', blueprintId: bump('不应执行的旧主动作', 'legacy', 99), events: { onClick: bump('登记点击事件', 'taps', 1) } });
  const gateId = createUiActionModule(project, 'blueprint'), gateModule = project.blueprints.find(item => item.id === gateId)!;
  gateModule.exposedInputs = [blueprintPin('permit', '允许办理', 'input', 'boolean', false)];
  assert.ok(gateModule.componentDefinition?.version === 2); gateModule.componentDefinition.fields = { permit: { type: 'boolean', defaultValue: false } };
  const allowedReturn = gateModule.nodes.find(item => item.type === 'setOutput')!;
  wire(gateModule, node(gateModule, 'getInput', { inputId: 'permit' }), allowedReturn, 'value', 'value');
  const scriptId = createUiActionModule(project, 'script'), scriptModule = project.blueprints.find(item => item.id === scriptId)!;
  const source = 'function on_click(permit: boolean): boolean {\n  return permit;\n}';
  scriptModule.script = { language: 'vns-ts', version: 2, source };
  Object.assign(scriptModule, behaviorScriptPins(compileBehaviorScript(source, { version: 2 })));
  const passOutput = scriptModule.exposedOutputs.find(pin => pin.id === scriptModule.actionModule?.passOutputId);
  assert.ok(passOutput); delete passOutput.defaultValue;
  assert.ok(scriptModule.componentDefinition?.version === 2); scriptModule.componentDefinition.fields = { permit: { type: 'boolean', defaultValue: false } };
  const receiptModuleId = createUiActionModule(project, 'script'), receiptModule = project.blueprints.find(item => item.id === receiptModuleId)!;
  updateUiActionModule(project, receiptModuleId, { passOutputId: undefined });
  const receiptSource = `function on_click(caption: component, counter: string, index: number): asset {
    setText(caption, "回单已登记");
    setVariable("counter", getVariableNumber("counter") + 1);
    return listAsset(getStateList("candidates"), index);
  }`;
  receiptModule.script = { language: 'vns-ts', version: 2, source: receiptSource };
  Object.assign(receiptModule, behaviorScriptPins(compileBehaviorScript(receiptSource, { version: 2 })));
  const counterPin = receiptModule.exposedInputs.find(pin => pin.id === 'counter')!;
  counterPin.required = true; delete counterPin.defaultValue;
  receiptModule.exposedOutputs[0].required = true; delete receiptModule.exposedOutputs[0].defaultValue;
  assert.ok(receiptModule.componentDefinition?.version === 2);
  receiptModule.componentDefinition.fields = { caption: { type: 'component', targetKind: 'text' }, counter: { type: 'variable', variableType: 'number', access: 'readWrite' }, index: { type: 'number', min: 0, max: 1 } };
  receiptModule.componentDefinition.state = [{ id: 'candidates', name: '回单素材候选编号', type: 'list', itemType: 'string', initial: ['constructor', ''] }];
  receiptModule.componentDefinition.capabilities = { objects: [{ fieldId: 'caption', access: 'write' }], variables: [{ fieldId: 'counter', access: 'readWrite' }] };
  const fee = plan('ledger_quote', '港务计价', []); fee.reusable = true;
  fee.inputs = [{ id: 'cost', name: '原价', type: 'number', defaultValue: 0 }];
  fee.outputs = [{ id: 'quoted', name: '含手续费', type: 'number', value: stack('number', { kind: 'planInput', inputId: 'cost' }, [alter('fee', 'add', 3)]) }];
  project.ui.clickPlans = [fee];
  mount(receipt.receiver, plan('ledger_receipt_check', '核验回单', [
    { id: 'check', kind: 'module', graphId: receiptModuleId, inputs: { caption: uiClickLiteral('component', receiptCaption.id), counter: uiClickLiteral('variable', 'receipt_writes'), index: read('receipt_index') } },
    set('after_receipt', 'receipt_tails', read('receipt_tails', 'number', [alter('once', 'add', 1)])),
  ]), project);
  mount(erase.receiver, plan('ledger_erase', '删除存档', [{ id: 'submit', kind: 'finishDialog', actionId: 'erase' }]), project);
  mount(keep.receiver, plan('ledger_keep', '保留存档', [{ id: 'dismiss', kind: 'finishDialog', actionId: 'keep' }]), project);
  const purchase = plan('ledger_register', '分步登记', [
    { id: 'stock', kind: 'condition', condition: read('gate', 'boolean') }, set('before_blueprint', 'phase', fixed('蓝图准入')),
    { id: 'check_blueprint', kind: 'module', graphId: gateModule.id, inputs: { permit: read('module_gate', 'boolean') } }, set('before_script', 'phase', fixed('脚本准入')),
    { id: 'check_script', kind: 'module', graphId: scriptId, inputs: { permit: read('script_gate', 'boolean') } },
    { id: 'quote', kind: 'plan', planId: fee.id, inputs: { cost: read('price') } }, set('checked', 'phase', fixed('等候回执')),
    { id: 'ask', kind: 'dialog', pageId: offerId, inputs: { quote: result('quote', 'quoted', 'number'), units: read('pieces'), note: fixed('现场登记') }, branches: [
      { value: 'buy', steps: [set('ship', 'branch', fixed('出货'))] }, { value: 'reserve', steps: [set('hold', 'branch', fixed('保留'))] }, { value: 'leave', steps: [set('cancel', 'branch', fixed('撤单'))] },
    ] }, set('result_id', 'picked', result('ask', 'actionId', 'string')), set('result_reason', 'why', result('ask', 'reason', 'string')), set('price_back', 'charge', result('ask', 'charge', 'number')), set('units_back', 'count', result('ask', 'quantity', 'number')),
    { ...set('skip', 'legacy', fixed(42)), enabled: false }, set('continue', 'tails', read('tails', 'number', [alter('one', 'add', 1)])),
  ]);
  mount(order.receiver, purchase, project);
  mount(change.receiver, plan('ledger_move', '调低基数', [set('position', 'position', fixed(.03)), set('reprice', 'price', fixed(17))]), project);
  for (const [item, id, by] of [[first, 'ledger_first', 1], [second, 'ledger_second', 10]] as const) mount(item.receiver, plan(id, item.root.name!, [set('count', 'hits', read('hits', 'number', [alter('increment', 'add', by)]))]), project);
  mount(buy.receiver, plan('ledger_finish', '结算', [{ id: 'submit', kind: 'finishDialog', actionId: 'buy', outputs: { charge: fromPage('quote'), quantity: fromPage('units') } }]), project);
  mount(leave.receiver, plan('ledger_cancel', '取消发货', [{ id: 'dismiss', kind: 'finishDialog', actionId: 'leave', outputs: { charge: fixed(999), quantity: fixed(999) } }]), project);
  const reserveGraph = graph('蓝图提交寄存结果');
  const submit = node(reserveGraph, 'finishDataDialog', { pageId: offerId, actionId: 'reserve', out_charge: 0 });
  wire(reserveGraph, reserveGraph.nodes[0], submit, 'exec'); wire(reserveGraph, node(reserveGraph, 'getPageInput', { pageId: offerId, parameterId: 'units' }), submit, 'value', 'out_quantity');
  Object.assign(reserve.receiver, { action: 'blueprint', blueprintId: reserveGraph.id });
  const exit = ensureUiPageEvent(project, offerId, offer.name, 'closeRequested');
  wire(exit.graph, exit.node, node(exit.graph, 'playUiAnimationPreset', { componentId: 'ledger_frame', presetId: 'builtin_fade_out', duration: 1.3, wait: true }), 'exec');
  const direct = graph('蓝图回执');
  const compute = node(direct, 'runClickPlan', { planId: fee.id, arg_cost: 19 }), dialog = node(direct, 'openDataDialog', { pageId: offerId, arg_units: 4, arg_note: '蓝图登记' });
  wire(direct, direct.nodes[0], compute, 'exec'); wire(direct, compute, dialog); wire(direct, compute, dialog, 'out_quoted', 'arg_quote');
  let previous = dialog;
  for (const [pin, variableId] of [['actionId', 'picked'], ['reason', 'why'], ['out_charge', 'charge'], ['out_quantity', 'count']]) {
    const write = node(direct, 'setVariable', { variableId }); wire(direct, previous, write); wire(direct, dialog, write, pin, 'value'); previous = write;
  }
  Object.assign(graphButton.receiver, { action: 'blueprint', blueprintId: direct.id });
  project.ui.confirmation = { routes: { overwriteSave: { enabled: true, pageId: offerId, acceptActionId: 'reserve', when: read('ask', 'boolean'), inputs: {
    quote: read('price'), units: stack('number', { kind: 'system', field: 'slotIndex' }), note: stack('string', { kind: 'template', parts: [{ kind: 'system', field: 'operation' }, ' ', { kind: 'system', field: 'slotPage' }, '/', { kind: 'system', field: 'slotName' }, ' ', { kind: 'system', field: 'slotTitle' }] }),
  } }, deleteSave: { enabled: true, pageId: deletionId, acceptActionId: 'erase' } } };
  synchronizeBlueprintSignatures(project);
  const synchronizedPass = scriptModule.exposedOutputs.find(pin => pin.id === scriptModule.actionModule?.passOutputId);
  assert.ok(synchronizedPass?.dataType === 'boolean' && synchronizedPass.defaultValue === undefined, '同步引脚后放行仍须明确返回，不能带有默认值。');
  for (const module of [gateModule, scriptModule, receiptModule]) assert.equal(uiActionModuleProblem(module), undefined, module.name);
  requireProjectFormat(project, pageAndBindingFormat(project)); assert.equal(project.schemaVersion, managedUiListFormat);
  return { project, counter, offer, description, priceText, enter, order, change, graphButton, first, second, buy, reserve, leave, receipt, receiptCaption, receiptModuleId, erase, keep };
}

export type InteractionNativeFixture = ReturnType<typeof interactionNativeFixture>;
