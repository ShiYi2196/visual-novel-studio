import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { editableDialogFixture, editableDialogIds as ids } from '../scripts/lib/editable-dialog-fixture';
import { createUiConfirmPreviewFixture } from '../scripts/lib/ui-confirm-preview-fixture';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { previewActionContext, previewActionRunner } from '../src/core/preview-actions';
import { editableDialogProjectFormat } from '../src/core/project-format';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { uiPageNodePins } from '../src/core/ui-page-interface';
import { evaluateUiValueStack, uiValueSourceDesignContext } from '../src/core/ui-value-source';
import { blueprintConfirmationCall } from '../src/runtime/blueprint-confirmation';
import { blueprintInvocationRuntime } from '../src/runtime/blueprint-invocation-runtime';
import { createUiClickStepsRuntime } from '../src/runtime/ui-click-steps-runtime';
import { createUiConfirmationRuntime } from '../src/runtime/ui-confirmation-runtime';
import { createUiDataDialogRuntime } from '../src/runtime/ui-data-dialog-runtime';
import { createUiPageInterfaceRuntime } from '../src/runtime/ui-page-interface-runtime';
import { createUiValueStackRuntime } from '../src/runtime/ui-value-stack-runtime';

const click = (componentId: string, pageInstance?: number): UiPreviewEvent => ({ kind: 'click', componentId, pageInstance });
const tick = (seconds: number): UiPreviewEvent => ({ kind: 'advance', seconds });
const previewStops = (result: ReturnType<typeof previewUiLogic>) => result.trace?.entries.filter(entry => entry.kind === 'stop').map(entry => [entry.componentId, entry.reason].filter(Boolean).join(': ')).join('\n');

function fixture() {
  const setup = editableDialogFixture();
  const view = (events: UiPreviewEvent[] = []) => previewUiLogic(setup.project, setup.hub.components, ids.hub, {}, events, { timed: true, trace: true });
  return { ...setup, view };
}

test('旧确认调用将 message 引脚映射到作者输入，兼容结果不覆盖同名普通文字', () => {
  const { project, binaryGraph, accept, cancel, view } = fixture();
  const run = previewActionRunner(project, [{ kind: 'blueprint', blueprintId: binaryGraph.id }], previewActionContext(project));
  assert.deepEqual(run.iterator.next().value, { kind: 'confirm', pageId: ids.dialog, message: '旧确认调用映射到说明文字', inputs: { prompt: '旧确认调用映射到说明文字', amount: 9, [ids.slotText]: '' } });
  run.iterator.return();
  const events = [click(ids.binary)], opened = view(events);
  assert.equal(opened.incomplete, false, previewStops(opened)); assert.equal(opened.layers.at(-1)?.message, '旧确认调用映射到说明文字');
  assert.equal(Object.hasOwn(opened.layers.at(-1)!.inputs, 'message'), false);
  const accepted = view([...events, click(accept.id), tick(.7)]), cancelled = view([...events, click(cancel.id), tick(.7)]);
  assert.equal(accepted.incomplete, false, previewStops(accepted)); assert.equal(accepted.variables.dialog_binary, 'yes');
  assert.deepEqual(accepted.pageResults.at(-1)?.outputs, { receipt: '已办理', accepted: true, confirmed: '作者的普通文字' });
  assert.equal(cancelled.variables.dialog_binary, 'no');
  assert.deepEqual(cancelled.pageResults.at(-1)?.outputs, { receipt: '未交付', accepted: false, confirmed: '普通文字默认' });
});

test('数据弹窗三个结果保留纯数据，closeRequested 播放完才恢复一次调用', () => {
  const { project, accept, later, cancel, view } = fixture(), before = structuredClone(project);
  for (const [button, actionId, receipt, confirmed, reason] of [[accept, 'accept', '已办理', '作者的普通文字', 'completed'], [later, 'later', '已预约', '作者的普通文字', 'completed'], [cancel, 'cancel', '未交付', '普通文字默认', 'cancelled']] as const) {
    const opened = [click(ids.open)], token = view(opened).layers.at(-1)!.instance;
    const waiting = [...opened, click(button.id, token), tick(.2)], preview = view(waiting);
    assert.equal(preview.variables.dialog_returns, 0); assert.equal(preview.layers.at(-1)?.closeRequested, true);
    assert.equal(preview.layers.at(-1)?.interactive, false); assert.deepEqual(preview.pageResults, []);
    const restored: UiPreviewEvent[] = JSON.parse(JSON.stringify(waiting));
    const result = view([...restored, { kind: 'confirm', requestId: token, value: true }, tick(.5), click(button.id, token)]);
    assert.equal(result.incomplete, false, previewStops(result)); assert.equal(result.variables.dialog_returns, 1);
    assert.equal(result.variables.dialog_choice, actionId); assert.equal(result.variables.dialog_confirmed_text, confirmed);
    assert.deepEqual(result.pageResults.map(row => [row.actionId, row.reason, row.outputs]), [[actionId, reason, { receipt, accepted: false, confirmed }]]);
  }
  assert.deepEqual(project, before);
});

test('未选择确认映射时不注入 message 或确认布尔值，旧按钮确认只接受放行角色', () => {
  const { project, binaryPrompt, binaryGraph, later, accept, view } = fixture();
  project.ui.pageInterfaces![ids.dialog].confirmationAdapter = { version: 1 };
  synchronizeBlueprintSignatures(project);
  assert.ok(!binaryPrompt.pins.some(pin => pin.id === 'message'));
  const run = previewActionRunner(project, [{ kind: 'blueprint', blueprintId: binaryGraph.id }], previewActionContext(project));
  const request = run.iterator.next().value;
  assert.ok(request && request.kind === 'confirm');
  assert.deepEqual(request.inputs, { prompt: '默认说明', amount: 9, [ids.slotText]: '' }); run.iterator.return();
  const result = view([click(ids.binary), click(accept.id), tick(.7)]);
  assert.equal(result.incomplete, false, previewStops(result)); assert.equal(result.variables.dialog_binary, 'yes');
  assert.deepEqual(result.pageResults.at(-1)?.outputs, { receipt: '已办理', accepted: false, confirmed: '作者的普通文字' });
  project.ui.pageInterfaces![ids.dialog].confirmationAdapter = { version: 1, messageInputId: 'prompt', confirmedOutputId: 'accepted' };
  const denied = view([click(ids.guard), click(later.id), tick(.7)]), allowed = view([click(ids.guard), click(accept.id), tick(.7)]);
  assert.equal(denied.variables.dialog_guarded, 0); assert.equal(allowed.variables.dialog_guarded, 1);
  assert.equal(allowed.incomplete, false, previewStops(allowed));
});

test('默认系统路由未配置时仍可使用作者接口，动态提示读取当前映射输入', () => {
  const { project, defaultNo, view } = fixture(); assert.ok(defaultNo);
  const definition = project.ui.pageInterfaces!['ui:messageBox'];
  assert.ok(definition.confirmationAdapter); assert.deepEqual(definition.outputs, []);
  const opened = view([click(ids.default)]), page = opened.layers.at(-1)!;
  assert.equal(page.pageId, 'ui:messageBox'); assert.equal(page.message, '恢复全部初始设置吗？'); assert.equal(opened.incomplete, false);
  const result = view([click(ids.default), click(defaultNo)]);
  assert.equal(result.incomplete, false); assert.equal(result.pageResults.at(-1)?.reason, 'cancelled');
  assert.deepEqual(result.pageResults.at(-1)?.outputs ?? {}, {});
  const stack = { version: 1 as const, type: 'string' as const, base: { kind: 'content' as const, binding: 'confirmation' as const } };
  assert.equal(evaluateUiValueStack(project, stack, { page: { id: ids.dialog, instance: 17, inputs: { prompt: '映射内容', message: '无关字段' }, variables: {}, confirmation: true } }), '映射内容');
  assert.equal(evaluateUiValueStack(project, stack, uiValueSourceDesignContext(project, { pageId: ids.dialog, confirmation: true })), '默认说明');
});

test('ui:messageBox 通过数据弹窗打开时不会因为 confirmed 名称覆写作者输出', () => {
  const setup = createUiConfirmPreviewFixture(), { project, add, addGraph, chain, link } = setup;
  project.schemaVersion = editableDialogProjectFormat;
  project.ui.pageInterfaces = { 'ui:messageBox': { version: 1, confirmationAdapter: { version: 1 }, inputs: [], outputs: [{ id: 'confirmed', name: '普通文字', direction: 'output', dataType: 'string', required: false, defaultValue: '普通默认' }] } };
  const caller = addGraph('通用接口调用'), open = add(caller, 'openDataDialog'), write = add(caller, 'setVariable', { variableId: 'result' });
  open.pins = uiPageNodePins(project, caller, open)!; chain(caller, caller.nodes[0], open, write); link(caller, open, 'out_confirmed', write, 'value');
  project.ui.components.find(component => component.id === 'ask')!.blueprintId = caller.id;
  const result = previewUiLogic(project, project.ui.components, 'ui:main', {}, [click('ask'), click('yes')]);
  assert.equal(result.incomplete, false); assert.equal(result.variables.result, '普通默认');
  assert.deepEqual(result.pageResults.at(-1)?.outputs, { confirmed: '普通默认' });
});

test('同页两个数据弹窗保持输入与关闭身份，过期响应不能关闭另一个实例', () => {
  const { project, dialog, dataGraph, accept, cancel, view } = fixture();
  const innerCall = structuredClone(dataGraph);
  innerCall.id = 'editable_nested_call';
  for (const node of innerCall.nodes) {
    node.id = 'nested_' + node.id;
    if (node.type === 'openDataDialog') node.properties.arg_prompt = '嵌套实例独立输入';
  }
  for (const link of innerCall.links) { link.id = 'nested_' + link.id; link.fromNodeId = 'nested_' + link.fromNodeId; link.toNodeId = 'nested_' + link.toNodeId; }
  project.blueprints.push(innerCall);
  dialog.components.push({ id: 'editable_nested', page: 'custom', kind: 'button', text: '再打开一次', x: .3, y: .88, width: .4, height: .09, action: 'blueprint', blueprintId: innerCall.id });
  const opened = [click(ids.open)], outer = view(opened).layers.at(-1)!.instance;
  const nested = [...opened, click('editable_nested')], both = view(nested), inner = both.layers.at(-1)!.instance;
  assert.notEqual(inner, outer, previewStops(both)); assert.deepEqual(both.layers.slice(-2).map(page => page.inputs.prompt), ['本次委托：纯数据输入', '嵌套实例独立输入']);
  const invalid = { kind: 'confirm' as const, requestId: outer, value: true };
  assert.equal(view([...nested, invalid]).pageResults.length, 0);
  const first = [...nested, invalid, click(cancel.id, inner), tick(.7)], resumed = view(first);
  assert.equal(resumed.layers.at(-1)?.instance, outer); assert.equal(resumed.variables.dialog_returns, 1);
  const stale = { kind: 'confirm' as const, requestId: inner, value: false };
  const final = view([...first, stale, click(accept.id, outer), tick(.7), stale]);
  assert.equal(final.incomplete, false, previewStops(final)); assert.equal(final.variables.dialog_returns, 2);
  assert.deepEqual(final.pageResults.map(page => [page.instance, page.reason]), [[inner, 'cancelled'], [outer, 'completed']]);
});

function pythonFunction(source: string, name: string) {
  const start = source.indexOf('    def ' + name + '('); assert.notEqual(start, -1, name);
  const remaining = source.slice(start), next = remaining.slice(1).search(/\n(?:    (?:def|class) |init |screen |label )/);
  const body = next < 0 ? remaining : remaining.slice(0, next + 1);
  return body.split('\n').map(line => line.startsWith('    ') ? line.slice(4) : line).join('\n');
}

function pythonConstants(source: string) {
  const start = source.indexOf('init python:\n') + 'init python:\n'.length, end = source.indexOf('    def ', start);
  return source.slice(start, end).split('\n').map(line => line.startsWith('    ') ? line.slice(4) : line).join('\n');
}

test('生成的 Python 接口解释器区分映射确认与普通数据，并保持可保存结果', () => {
  const { project } = fixture(), confirmation = createUiConfirmationRuntime(project, project.ui.components), interfaces = createUiPageInterfaceRuntime(project), dialogs = createUiDataDialogRuntime(project);
  const functions = [
    ...['vn_ui_confirmation_message_input', 'vn_ui_confirmation_result_output', 'vn_ui_confirmation_supplied'].map(name => pythonFunction(confirmation, name)),
    ...['vn_ui_interface_definition', 'vn_ui_interface_finite', 'vn_ui_transform_valid', 'vn_ui_interface_valid', 'vn_ui_interface_copy', 'vn_ui_interface_copy_values', 'vn_ui_interface_inputs', 'vn_ui_interface_completion'].map(name => pythonFunction(interfaces, name)),
    ...['vn_ui_dialog_role', 'vn_ui_dialog_declared'].map(name => pythonFunction(dialogs, name)), pythonFunction(blueprintInvocationRuntime, 'vn_bp_confirmation_result'),
  ];
  const source = `import json
${pythonConstants(confirmation)}
${pythonConstants(interfaces)}
${pythonConstants(dialogs)}
${functions.join('\n')}
page = "editable_dialog"
supplied = vn_ui_confirmation_supplied(page, "旧提示", {"amount": 7})
assert supplied == {"prompt":"旧提示", "amount":7}
assert vn_ui_confirmation_supplied(page, "旧提示", {"prompt":"显式覆盖"}) == {"prompt":"显式覆盖"}
assert vn_ui_interface_inputs(page, supplied, confirmation=True) == {"prompt":"旧提示", "amount":7, "slot_text":""}
first = dict(page=page, key=("native", page, 1), confirmation=True, outputs={"receipt":"第一份", "accepted":False, "confirmed":"普通文字"})
second = dict(first, key=("native", page, 2), dataDialog=True, outputs={"receipt":"第二份", "accepted":False, "confirmed":"第二份文字"})
binary = vn_ui_interface_completion(page, reason="completed", record=first)
assert binary["confirmationOutput"] == "accepted" and binary["outputs"] == {"receipt":"第一份", "accepted":True, "confirmed":"普通文字"}
wrapped = vn_bp_confirmation_result(binary)
assert wrapped["confirmed"] is True and wrapped["outputs"]["confirmed"] == "普通文字"
ordinary = vn_ui_interface_completion(page, reason="completed", record=second)
assert ordinary["instanceKey"] == ("native", page, 2) and ordinary["outputs"] == second["outputs"] and ordinary["confirmationOutput"] is None
assert first["outputs"]["accepted"] is False and first["outputs"]["receipt"] == "第一份"
cancelled = vn_ui_interface_completion(page, reason="cancelled", record=first)
assert cancelled["outputs"] == {"receipt":"未交付", "accepted":False, "confirmed":"普通文字默认"}
assert json.loads(json.dumps(ordinary, ensure_ascii=False))["outputs"] == ordinary["outputs"]
vn_ui_confirmation_contracts[page] = {"version":1}
assert vn_ui_confirmation_supplied(page, "无映射") == {}
unmapped = vn_bp_confirmation_result(vn_ui_interface_completion(page, reason="completed", record=first))
assert unmapped["outputs"]["confirmed"] == "普通文字" and unmapped["outputs"]["accepted"] is False
legacy = vn_ui_interface_completion("legacy_dialog", reason="completed", supplied={"confirmed":True})
assert vn_bp_confirmation_result(legacy)["outputs"] == {"confirmed":True}
try:
    vn_ui_interface_inputs(page, {"message":"未知字段"}, confirmation=True)
except Exception as error:
    assert "输入定义" in str(error)
else:
    raise AssertionError("没有拒绝旧固定名称的未知实参")
`;
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { input: source, encoding: 'utf8', windowsHide: true, timeout: 12000 });
  assert.equal(result.error, undefined); assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('仅实际作者接口启用新运行路径，旧确认生成与引脚实参形式保持兼容', () => {
  const old = createUiConfirmPreviewFixture(), legacy = createUiConfirmationRuntime(old.project, old.project.ui.components);
  assert.doesNotMatch(legacy, /vn_ui_confirmation_contracts|confirmationOutput/);
  assert.equal(blueprintConfirmationCall(old.prompt, pin => pin === 'message' ? '"旧消息"' : undefined), '"旧消息", "ui:messageBox", {}');
  const { project } = fixture();
  for (const definition of Object.values(project.ui.pageInterfaces ?? {})) delete definition.dialogActions;
  delete project.ui.clickPlans; delete project.ui.confirmation; project.blueprints = [];
  assert.match(createUiClickStepsRuntime(project), /def vn_ui_dialog_begin/);
  assert.match(createUiValueStackRuntime(project), /vn_ui_confirmation_message_input\(record\["page"\]\)/);
  const modern = createUiConfirmationRuntime(project, project.ui.components);
  assert.match(modern, /key is not None and vn_ui_confirmation_target\(route\.get\("pageId"\)\) in vn_ui_confirmation_contracts/);
});
