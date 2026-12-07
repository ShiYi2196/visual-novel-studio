import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { projectSchema } from '../src/core/model';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { buildProject, runRenpy } from '../src/runtime/service';
import { pythonLiteral as py } from '../src/runtime/literals';
import { editableDialogFixture, editableDialogIds as ids, editableDialogLines } from './lib/editable-dialog-fixture';
import { nativeHeader, nativeSuite, nativeWidget } from './lib/ui-preset-native-cases';
import { finishFlowNativeVerification, flowRuntimeOutput, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

assert.ok(!process.env.VNS_INSTALLED_EXE);
process.env.VNS_ARTIFACT_ROOT = path.resolve('artifacts/editable-dialog-contracts-2026-12-06/runtime');
const output = flowRuntimeOutput('editable-dialog'), source = path.join(output, 'source'), game = path.join(output, 'game');
const sdk = path.resolve('E:/Tools/renpy-8.5.3-sdk'), previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', output, sdk };
let failure: unknown;
try {
  await fs.mkdir(output, { recursive: true });
  const fixture = editableDialogFixture(), multiButton = 'qa_dialog_multi';
  for (const id of ['dialog_multi_event', 'dialog_multi_second', 'dialog_multi_primary']) fixture.project.variables.push({ id, name: id, initial: 0, type: 'number', persistent: false });
  const increment = (owner: ReturnType<typeof fixture.graph>, start: ReturnType<typeof fixture.add>, variableId: string) => {
    const read = fixture.add(owner, 'getVariable', { variableId }), sum = fixture.add(owner, 'math', { operation: 'add', b: 1 }), write = fixture.add(owner, 'setVariable', { variableId });
    fixture.link(owner, read, 'value', sum, 'a'); fixture.link(owner, sum, 'result', write, 'value'); fixture.chain(owner, start, write);
  };
  const firstEvent = fixture.graph('editable_multi_event', '等待弹窗的点击事件'), firstEntry = fixture.add(firstEvent, 'eventClick', { componentId: multiButton }), invoke = fixture.add(firstEvent, 'callFunction', { graphId: fixture.dataGraph.id });
  firstEvent.uiPageId = ids.hub; fixture.chain(firstEvent, firstEntry, invoke); increment(firstEvent, invoke, 'dialog_multi_event');
  const secondEvent = fixture.graph('editable_multi_second', '后续点击事件'), secondEntry = fixture.add(secondEvent, 'eventClick', { componentId: multiButton });
  secondEvent.uiPageId = ids.hub; increment(secondEvent, secondEntry, 'dialog_multi_second');
  const primary = fixture.graph('editable_multi_primary', '后续按钮主动作'); increment(primary, primary.nodes[0], 'dialog_multi_primary');
  fixture.hub.components.push({ ...fixture.hub.components.find(component => component.id === ids.open)!, id: multiButton, name: '多执行源保存顺序', text: '多执行源保存顺序', x: .12, y: .65, width: .76, height: .06, blueprintId: primary.id });
  fixture.hub.components.find(component => component.id === 'editable_status')!.y = .76;
  synchronizeBlueprintSignatures(fixture.project);
  const project = projectSchema.parse(fixture.project);
  assert.ok(fixture.defaultYes && fixture.defaultNo, '新空白布局必须提供可以实际点击的确认／取消对象。');
  const start = ['pause until screen "main_menu"', nativeWidget(ids.start), `pause until ${py(editableDialogLines[0])}`];
  const hub = [nativeWidget(ids.launch), `pause until eval vn_ui_page_interactive(${py(ids.hub)})`];
  const settled = 'pause until eval not qa_dialog_record() and not vn_ui_click_active()';
  const dataOpen = [nativeWidget(ids.open), 'pause until eval bool(qa_dialog_record())'];
  const helpers = `
init python:
    def qa_dialog_session(page=${py(ids.dialog)}):
        session = vn_ui_confirmation_current(page)
        return session if session and session.get("didShow") else None

    def qa_dialog_record(page=${py(ids.dialog)}):
        session = qa_dialog_session(page)
        return vn_ui_interface_records.get(("native", page, session["token"])) if session else None

    def qa_dialog_closing():
        record = qa_dialog_record()
        return bool(record and record.get("presetClose") and vn_ui_preset_close_blocked(record["key"]))

    def qa_dialog_snapshot():
        record = qa_dialog_record()
        session = qa_dialog_session()
        return dict(key=record["key"], inputs=dict(record["inputs"]), request=session.get("dialogTicket"), parent=vn_ui_page_token(${py(ids.hub)}))

    def qa_dialog_nested():
        record = qa_dialog_record()
        return vn_ui_dialog_begin(${py(ids.dialog)}, {"prompt":"第二个独立实例", "amount":11}, record["task"])

    def qa_dialog_trace(name):
        qa_trace(name, returned=vn_var_dialog_returns, choice=vn_var_dialog_choice, receipt=vn_var_dialog_receipt,
            ordinaryConfirmed=vn_var_dialog_confirmed_text, allowed=vn_var_dialog_allowed, completion=dict(vn_ui_last_page_completion))

    def qa_dialog_task_trace(task):
        task = task or {}
        return dict(key=vn_ui_interface_key(task) if task.get("page") else None, button=task.get("buttonId"), asynchronous=task.get("async"), alive=vn_bp_task_alive(task))

    def qa_dialog_owner_trace(name):
        session = qa_dialog_session()
        qa_trace(name, nesting=renpy.context_nesting_level(), contexts=[dict(depth=index, owner=getattr(context.info, "vn_interaction_owner", None)) for index, context in enumerate(renpy.game.contexts)],
            nativeOwner=next((index for index, context in enumerate(renpy.game.contexts) if session and context.info is session.get("owner")), None),
            requests=[dict(handle=handle, owner=record.get("owner"), page=record.get("page"), token=record.get("token"), lease=record.get("lease"), completion=record.get("completion")) for handle, record in vn_ui_dialog_requests.items()],
            tasks=[dict(handle=handle, graph=record.get("graph"), status=record.get("status"), owner=record.get("uiOwner"), task=qa_dialog_task_trace(record.get("task")), wait=record.get("wait"), stack=[dict(graph=frame["graph"], todo=frame.get("todo")) for frame in record.get("stack", ())]) for handle, record in vn_bp_async_tasks.items()],
            callbacks=[dict(handle=handle, owner=record["owner"], key=record["key"], task=qa_dialog_task_trace(record["task"]), tails=[len(segment["actions"]) for segment in record["tails"]]) for handle, record in globals().get("vn_ui_blueprint_callbacks", {}).items()],
            returned=vn_var_dialog_returns, multiple=[vn_var_dialog_multi_event, vn_var_dialog_multi_second, vn_var_dialog_multi_primary])
`;
  const cases: [string, string[]][] = [
    ['default_authored_confirmation_without_boolean_output', [...start, ...hub,
      'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)',
      'assert eval "confirmed" not in vn_ui_interface_definition("ui:messageBox")["outputs"] and "ui:messageBox" in vn_ui_confirmation_contracts',
      nativeWidget(ids.default), 'pause until eval bool(qa_dialog_record("ui:messageBox"))',
      'assert eval set(qa_dialog_record("ui:messageBox")["inputs"]) == {"message"} and qa_dialog_session("ui:messageBox")["message"] == "恢复全部初始设置吗？"',
      'screenshot "01-default-editable-interface.png"', nativeWidget(fixture.defaultNo),
      'pause until eval qa_dialog_record("ui:messageBox") is None',
      'assert eval vn_ui_last_page_completion["reason"] == "cancelled" and vn_ui_last_page_completion["outputs"] == {}',
      nativeWidget(ids.default), 'pause until eval bool(qa_dialog_record("ui:messageBox"))', nativeWidget(fixture.defaultYes),
      'pause until eval qa_dialog_record("ui:messageBox") is None',
      'assert eval vn_ui_last_page_completion["reason"] == "completed" and vn_ui_last_page_completion["outputs"] == {}',
      '$ qa_dialog_trace("default-no-fixed-result")',
    ]],
    ['data_results_keep_ordinary_confirmed_and_wait_for_exit', [...start, ...hub, ...dataOpen,
      'assert eval qa_dialog_record()["inputs"] == {"prompt":"本次委托：纯数据输入", "amount":7, "slot_text":""}',
      'pause until eval "本次委托：纯数据输入" in vns_test_rendered_texts(qa_dialog_session()["dialogTicket"])',
      'screenshot "02-arbitrary-inputs-and-three-results.png"', nativeWidget(fixture.accept.id), 'pause until eval qa_dialog_closing()',
      'assert eval vn_var_dialog_returns == 0 and not vn_ui_confirmation_interactive(qa_dialog_session())',
      'screenshot "03-exit-awaits-completion.png"', 'keysym "K_ESCAPE"', settled,
      'assert eval (vn_var_dialog_choice, vn_var_dialog_receipt, vn_var_dialog_confirmed_text, vn_var_dialog_allowed, vn_var_dialog_returns) == ("accept","已办理","作者的普通文字",False,1)',
      '$ qa_dialog_trace("data-accepted")', ...dataOpen, nativeWidget(fixture.later.id), settled,
      'assert eval (vn_var_dialog_choice, vn_var_dialog_receipt, vn_var_dialog_confirmed_text, vn_var_dialog_allowed, vn_var_dialog_returns) == ("later","已预约","作者的普通文字",False,2)',
      ...dataOpen, nativeWidget(fixture.cancel.id), settled,
      'assert eval (vn_var_dialog_choice, vn_var_dialog_receipt, vn_var_dialog_confirmed_text, vn_var_dialog_allowed, vn_var_dialog_returns) == ("cancel","未交付","普通文字默认",False,3)',
      '$ qa_dialog_trace("data-cancelled")',
    ]],
    ['system_route_maps_slot_context_and_selected_action', [...start,
      'run FilePage("1")', '$ save_name = "接口原件"', 'run FileSave(2, confirm=False)', 'pause until eval FileSaveName(2) == "接口原件"',
      '$ save_name = "接口新件"', 'run VnUiMenu("save")', 'pause until screen "save"',
      'click id "vn_file_slot_2" pos (.5,.5)', 'pause until eval bool(qa_dialog_record())',
      'assert eval set(qa_dialog_record()["inputs"]) == {"prompt","amount","slot_text"} and qa_dialog_record()["inputs"]["amount"] == 2',
      'assert eval qa_dialog_record()["inputs"]["slot_text"] == "overwriteSave 1/2 接口原件" and qa_dialog_record()["inputs"]["prompt"] == qa_dialog_session()["message"]',
      'screenshot "04-system-slot-mapping.png"', nativeWidget(fixture.accept.id), settled,
      'assert eval FileSaveName(2) == "接口原件" and renpy.get_screen("save") is not None',
      'click id "vn_file_slot_2" pos (.5,.5)', 'pause until eval bool(qa_dialog_record())', nativeWidget(fixture.cancel.id), settled,
      'assert eval FileSaveName(2) == "接口原件"',
      'click id "vn_file_slot_2" pos (.5,.5)', 'pause until eval bool(qa_dialog_record())', nativeWidget(fixture.later.id),
      'pause until eval FileSaveName(2) == "接口新件"', 'assert eval qa_dialog_record() is None', '$ qa_dialog_trace("system-configured-accept")',
    ]],
    ['legacy_binary_call_and_button_guard_map_authored_parameters', [...start, ...hub,
      nativeWidget(ids.binary), 'pause until eval bool(qa_dialog_record())',
      'assert eval qa_dialog_record()["inputs"] == {"prompt":"旧确认调用映射到说明文字", "amount":9, "slot_text":""}',
      nativeWidget(fixture.accept.id), 'pause until eval vn_var_dialog_binary == "yes"',
      'assert eval vn_ui_last_page_completion["outputs"]["accepted"] is True and vn_ui_last_page_completion["outputs"]["confirmed"] == "作者的普通文字"',
      nativeWidget(ids.guard), 'pause until eval bool(qa_dialog_record())', 'assert eval qa_dialog_record()["inputs"]["prompt"] == "是否执行按钮原动作？"',
      nativeWidget(fixture.later.id), settled, 'assert eval vn_var_dialog_guarded == 0',
      nativeWidget(ids.guard), 'pause until eval bool(qa_dialog_record())', nativeWidget(fixture.accept.id), 'pause until eval vn_var_dialog_guarded == 1',
      nativeWidget(ids.legacyOpen), `pause until eval bool(qa_dialog_record(${py(ids.legacy)}))`,
      `assert eval qa_dialog_record(${py(ids.legacy)})["inputs"] == {"message":"旧接口仍接收 message 并返回 confirmed"}`,
      'screenshot "05-legacy-confirmation-compatible.png"', nativeWidget(fixture.legacyLayout.buttonIds.confirmYes!),
      'pause until eval vn_var_dialog_legacy == "yes"', 'assert eval vn_ui_last_page_completion["outputs"] == {"confirmed":True}', '$ qa_dialog_trace("binary-and-legacy")',
    ]],
    ['save_load_nested_instances_and_pending_exit_settle_once', [...start, ...hub, ...dataOpen,
      '$ qa_dialog_owner_trace("ordinary-before-save")',
      '$ renpy.session["editable_dialog_snapshot"] = qa_dialog_snapshot()', 'run FileSave("editable-wait", confirm=False, slot=True)', 'pause until eval renpy.can_load("editable-wait")',
      nativeWidget(fixture.later.id), 'pause until eval vn_var_dialog_returns == 1', 'run FileLoad("editable-wait", confirm=False, slot=True)', '$ qa_dialog_owner_trace("ordinary-immediately-after-load")', 'pause until eval bool(qa_dialog_record())',
      '$ qa_dialog_owner_trace("ordinary-restored-request")',
      'assert eval qa_dialog_snapshot() == renpy.session["editable_dialog_snapshot"] and vn_var_dialog_returns == 0',
      '$ renpy.session["editable_outer"] = qa_dialog_snapshot()', '$ renpy.session["editable_inner"] = qa_dialog_nested()',
      'pause until eval bool(qa_dialog_record()) and qa_dialog_record()["inputs"]["amount"] == 11',
      'assert eval qa_dialog_snapshot()["key"] != renpy.session["editable_outer"]["key"] and vn_var_dialog_returns == 0',
      'screenshot "06-independent-dialog-instances.png"', nativeWidget(fixture.cancel.id),
      'pause until eval vn_ui_dialog_result(renpy.session["editable_inner"]) is not None',
      '$ renpy.session["editable_inner_result"] = vn_ui_dialog_result(renpy.session["editable_inner"], True)',
      '$ qa_trace("nested-return", result=renpy.session["editable_inner_result"], current=qa_dialog_snapshot(), expected=renpy.session["editable_outer"])',
      'assert eval renpy.session["editable_inner_result"]["reason"] == "cancelled" and qa_dialog_snapshot() == renpy.session["editable_outer"]',
      nativeWidget(fixture.accept.id), 'pause until eval qa_dialog_closing()', '$ qa_dialog_owner_trace("ordinary-exit-before-save")', 'run FileSave("editable-exit", confirm=False, slot=True)',
      'pause until eval vn_var_dialog_returns == 1', 'run FileLoad("editable-exit", confirm=False, slot=True)',
      '$ qa_dialog_owner_trace("ordinary-exit-after-load")', 'pause until eval qa_dialog_closing()', 'assert eval vn_var_dialog_returns == 0', 'screenshot "07-restored-pending-exit.png"',
      'pause until eval vn_var_dialog_returns == 1',
      'assert eval (vn_var_dialog_choice, vn_var_dialog_receipt, vn_var_dialog_confirmed_text, vn_var_dialog_allowed) == ("accept","已办理","作者的普通文字",False)',
      '$ VnUiConfirmationAnswer(renpy.session["editable_outer"]["key"][2], True)()', 'pause .15',
      'assert eval vn_var_dialog_returns == 1 and qa_dialog_record() is None', '$ qa_dialog_trace("restored-instance-completed-once")',
    ]],
    ['rollback_abandons_exit_and_reopened_request_settles_once', [...start, `advance until ${py(editableDialogLines[1])}`, ...hub, ...dataOpen,
      '$ renpy.session["editable_rollback_expired"] = qa_dialog_snapshot()', nativeWidget(fixture.accept.id), 'pause until eval qa_dialog_closing()',
      'assert eval vn_var_dialog_returns == 0 and vn_var_dialog_choice == ""', 'run Rollback()', `pause until ${py(editableDialogLines[0])}`,
      `assert eval qa_dialog_record() is None and not vn_ui_click_active() and ${py(ids.hub)} not in vn_ui_open_pages and vn_var_dialog_returns == 0 and vn_var_dialog_choice == ""`,
      'assert eval renpy.session["editable_rollback_expired"]["request"] not in vn_ui_dialog_requests and not vn_ui_dialog_source_alive(renpy.session["editable_rollback_expired"]["request"])',
      'screenshot "08-rollback-abandons-old-request.png"', `advance until ${py(editableDialogLines[1])}`, ...hub, ...dataOpen,
      '$ renpy.session["editable_rollback_fresh"] = qa_dialog_snapshot()',
      'assert eval renpy.session["editable_rollback_fresh"]["request"] != renpy.session["editable_rollback_expired"]["request"] and vn_ui_dialog_source_alive(renpy.session["editable_rollback_fresh"]["request"])',
      '$ vn_ui_dialog_completed(dict(dialogTicket=renpy.session["editable_rollback_expired"]["request"], token=renpy.session["editable_rollback_expired"]["key"][2]), dict(actionId="accept", reason="completed", outputs={"receipt":"过期结果", "accepted":True, "confirmed":"过期文字"}))',
      '$ renpy.session["editable_expired_result"] = vn_ui_dialog_result(renpy.session["editable_rollback_expired"]["request"], True)',
      'assert eval renpy.session["editable_expired_result"] == {"actionId":"", "reason":"navigated", "outputs":{}}',
      'assert eval qa_dialog_snapshot() == renpy.session["editable_rollback_fresh"] and vn_var_dialog_returns == 0 and vn_var_dialog_receipt == ""',
      'screenshot "09-fresh-request-after-rollback.png"', nativeWidget(fixture.later.id), 'pause until eval qa_dialog_closing()',
      'assert eval vn_var_dialog_returns == 0', 'pause until eval vn_var_dialog_returns == 1',
      'assert eval qa_dialog_record() is None and (vn_var_dialog_choice, vn_var_dialog_receipt, vn_var_dialog_confirmed_text, vn_var_dialog_allowed) == ("later","已预约","作者的普通文字",False)',
      '$ vn_ui_dialog_completed(dict(dialogTicket=renpy.session["editable_rollback_expired"]["request"], token=renpy.session["editable_rollback_expired"]["key"][2]), dict(actionId="accept", reason="completed", outputs={"receipt":"过期结果"}))',
      'pause .15', 'assert eval vn_var_dialog_returns == 1 and vn_var_dialog_receipt == "已预约"',
      '$ qa_trace("rollback-reopened-request", expired=renpy.session["editable_rollback_expired"], fresh=renpy.session["editable_rollback_fresh"], returned=vn_var_dialog_returns, choice=vn_var_dialog_choice, receipt=vn_var_dialog_receipt)',
      'screenshot "10-rerun-after-rollback-settled.png"',
    ]],
    ['multiple_click_sources_resume_in_order_after_load_and_reject_expired_owner', [...start, ...hub,
      nativeWidget(multiButton), 'pause until eval bool(qa_dialog_record())',
      'assert eval (vn_var_dialog_multi_event, vn_var_dialog_multi_second, vn_var_dialog_multi_primary, vn_var_dialog_returns) == (0,0,0,0)',
      'assert eval any(record["tails"] for record in vn_ui_blueprint_callbacks.values())', '$ qa_dialog_owner_trace("multiple-sources-before-save")',
      'run FileSave("editable-multiple", confirm=False, slot=True)', 'pause until eval renpy.can_load("editable-multiple")',
      nativeWidget(fixture.accept.id), 'pause until eval vn_var_dialog_multi_primary == 1',
      'assert eval (vn_var_dialog_multi_event, vn_var_dialog_multi_second, vn_var_dialog_returns) == (1,1,1)',
      'run FileLoad("editable-multiple", confirm=False, slot=True)', 'pause until eval bool(qa_dialog_record())',
      'assert eval (vn_var_dialog_multi_event, vn_var_dialog_multi_second, vn_var_dialog_multi_primary, vn_var_dialog_returns) == (0,0,0,0)',
      '$ qa_dialog_owner_trace("multiple-sources-after-load")', nativeWidget(fixture.later.id), 'pause until eval qa_dialog_closing()',
      'assert eval (vn_var_dialog_multi_event, vn_var_dialog_multi_second, vn_var_dialog_multi_primary, vn_var_dialog_returns) == (0,0,0,0)',
      'pause until eval vn_var_dialog_multi_primary == 1', 'pause .15',
      'assert eval (vn_var_dialog_multi_event, vn_var_dialog_multi_second, vn_var_dialog_returns) == (1,1,1) and not vn_ui_blueprint_callbacks',
      nativeWidget(multiButton), 'pause until eval bool(qa_dialog_record())', '$ renpy.session["editable_expired_source"] = qa_dialog_snapshot()',
      `$ vn_ui_close_page(${py(ids.hub)}, reason="navigated", force=True)`, 'pause until eval qa_dialog_record() is None and not vn_ui_blueprint_callbacks',
      'assert eval (vn_var_dialog_multi_event, vn_var_dialog_multi_second, vn_var_dialog_multi_primary, vn_var_dialog_returns) == (1,1,1,1)',
      ...hub, nativeWidget(multiButton), 'pause until eval bool(qa_dialog_record())', '$ renpy.session["editable_fresh_source"] = qa_dialog_snapshot()',
      'assert eval renpy.session["editable_fresh_source"]["parent"] != renpy.session["editable_expired_source"]["parent"]',
      '$ VnUiConfirmationAnswer(renpy.session["editable_expired_source"]["key"][2], True)()', 'pause .15',
      'assert eval qa_dialog_snapshot() == renpy.session["editable_fresh_source"] and vn_var_dialog_multi_primary == 1',
      nativeWidget(fixture.accept.id), 'pause until eval vn_var_dialog_multi_primary == 2', 'pause .15',
      'assert eval (vn_var_dialog_multi_event, vn_var_dialog_multi_second, vn_var_dialog_returns) == (2,2,2) and not vn_ui_blueprint_callbacks',
      '$ qa_dialog_owner_trace("multiple-sources-once-and-owner-safe")',
    ]],
  ];
  const suite = nativeSuite(cases, nativeHeader(output, helpers));
  await fs.mkdir(source, { recursive: true }); await isolateRenpySaves(output);
  await fs.writeFile(path.join(source, 'project.vns.json'), JSON.stringify(project, null, 2));
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(output, 'testcases.rpy'), suite.source);
  await fs.writeFile(path.join(game, 'game/zz_editable_dialog_contracts.rpy'), suite.source);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 180000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
  await fs.writeFile(path.join(output, 'native.log'), result.log);
  recordFlowNativeResult(report, suite.source, result, suite.count);
  report.engine = (await fs.readFile(path.join(game, 'log.txt'), 'utf8')).match(/Ren'Py 8\.5\.3[^\r\n]*/)?.[0];
  assert.ok(report.engine); report.status = 'passed';
} catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
finally { const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves, { cleanupTargets: ['source', 'game', 'saves', 'renpy-saves'] }); failure ??= cleanup; }
console.log(JSON.stringify({ output, status: report.status }));
if (failure) throw failure;
