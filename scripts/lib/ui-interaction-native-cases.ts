import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { previewUiLogic, type UiPreviewEvent } from '../../src/core/ui-logic-preview';
import { pythonLiteral as py } from '../../src/runtime/literals';
import { counterId, deletionId, interactionNativeFixture, ledgerLines, offerId, type InteractionNativeFixture } from './ui-interaction-native-fixture';
import { nativeHeader, nativeSuite, nativeWidget } from './ui-preset-native-cases';

const watched = ['phase', 'branch', 'picked', 'why', 'charge', 'count', 'tails', 'taps', 'legacy', 'hits', 'price', 'position'];
const clickEvent = (componentId: string): UiPreviewEvent => ({ kind: 'click', componentId });
const changeEvent = (id: string, value: number | boolean): UiPreviewEvent => ({ kind: 'parameter', id, value });
const clock = (seconds: number): UiPreviewEvent => ({ kind: 'advance', seconds });

function interactionCases(fixture: InteractionNativeFixture) {
  const { order, enter, change, first, second, buy, reserve, leave, graphButton, receipt, erase, keep } = fixture;
  const press = (button: typeof order) => nativeWidget(button.receiver.id);
  const start = ['pause until screen "main_menu"', 'click id "vn_main_start" pos (.5, .5)', `pause until ${py(ledgerLines[0])}`];
  const open = [press(enter), `pause until eval vn_ui_page_interactive(${py(counterId)})`];
  const shop = [...start, ...open], request = ['$ qa_previous_taps = vn_var_taps', press(order), 'pause until eval qa_registration_dialog(qa_previous_taps)'];
  const settled = 'pause until eval not qa_form() and not vn_ui_click_active()';
  const trace = (name: string) => `$ qa_trace(${py(name)}, **qa_status())`;
  const picture = (name: string) => `screenshot ${py(name)}`;
  const cases: [string, string[]][] = [
    ['typed_form_three_actions_branch_outputs_and_escape', [...shop, ...request,
      'assert eval qa_form()["inputs"] == {"quote":15,"units":3,"note":"现场登记"}', 'pause until eval qa_painted("现场登记 · 单价 15 · 件数 3")',
      'assert eval (vn_var_taps, vn_var_legacy, vn_var_tails) == (1,0,0)', picture('18-three-data-actions'),
      press(buy), 'pause until eval qa_closing()', 'assert eval vn_var_picked == "" and vn_var_tails == 0', 'keysym "K_ESCAPE"', settled,
      'assert eval (vn_var_picked,vn_var_why,vn_var_charge,vn_var_count,vn_var_branch,vn_var_tails) == ("buy","completed",15,3,"出货",1)', trace('data-buy'),
      ...request, press(reserve), settled, 'assert eval (vn_var_picked,vn_var_why,vn_var_charge,vn_var_count,vn_var_branch,vn_var_tails) == ("reserve","completed",0,3,"保留",2)', trace('data-reserve'),
      ...request, press(leave), settled, 'assert eval (vn_var_picked,vn_var_why,vn_var_charge,vn_var_count,vn_var_branch,vn_var_tails) == ("leave","cancelled",0,0,"撤单",3)', trace('data-leave'),
      ...request, 'keysym "K_ESCAPE"', settled, 'assert eval (vn_var_picked,vn_var_why,vn_var_tails,vn_var_legacy) == ("leave","cancelled",4,0)', trace('data-escape'),
    ]],
    ['action_module_and_condition_stop_before_side_effects', [...shop,
      '$ vn_var_gate = False', press(order), 'pause until eval vn_var_taps == 1 and not vn_ui_click_active()', 'assert eval not qa_form() and vn_var_phase == "" and vn_var_tails == 0', trace('condition-stopped'),
      '$ vn_var_gate, vn_var_module_gate = True, False', press(order), 'pause until eval vn_var_phase == "蓝图准入" and not vn_ui_click_active()', 'assert eval not qa_form() and vn_var_legacy == 0', trace('blueprint-module-stopped'),
      '$ vn_var_module_gate, vn_var_script_gate = True, False', press(order), 'pause until eval vn_var_phase == "脚本准入" and not vn_ui_click_active()', 'assert eval not qa_form() and vn_var_tails == 0', trace('script-module-stopped'),
      '$ vn_var_script_gate = True', ...request, press(buy), settled, 'assert eval vn_var_tails == 1 and vn_var_charge == 15 and vn_var_legacy == 0', trace('modules-allowed'),
      'pause until eval qa_painted("回单未登记")', press(receipt), 'pause until eval bool(qa_receipt_outcome()) and not vn_ui_click_active()', '$ qa_receipt_trace("module-output-invalid")',
      'assert eval qa_receipt_outcome()["status"] == "failed" and qa_receipt_outcome()["outputs"] == {} and all(word in qa_receipt_outcome()["reason"] for word in ("动作模块结果", "类型不符"))',
      'assert eval qa_painted("回单未登记") and (vn_var_receipt_writes, vn_var_receipt_tails) == (0, 0)',
      '$ renpy.session["previous_receipt_serial"] = qa_receipt_outcome()["serial"]', '$ vn_var_receipt_index = 1', press(receipt),
      'pause until eval qa_receipt_outcome().get("serial", 0) > renpy.session["previous_receipt_serial"] and not vn_ui_click_active()', '$ qa_receipt_trace("module-output-valid")',
      'assert eval qa_receipt_outcome()["status"] == "completed" and qa_receipt_outcome()["outputs"] == {"result":""}',
      'pause until eval qa_painted("回单已登记")', 'assert eval (vn_var_receipt_writes, vn_var_receipt_tails) == (1, 1)',
      '$ qa_expired_receipt = qa_expire_before_receipt_commit()',
      'assert eval qa_expired_receipt["prepared"] == [2] and qa_expired_receipt["run"]["reason"] == "ownerClosed" and qa_expired_receipt["child"]["status"] in ("failed", "cancelled") and qa_expired_receipt["child"]["outputs"] == {}',
      'assert eval (vn_var_receipt_writes, vn_var_receipt_tails) == (1, 1) and not vn_ui_click_active()',
    ]],
    ['blueprint_plan_dialog_and_finish_pins_return_non_boolean_result', [...shop, press(graphButton), 'pause until eval bool(qa_form())', 'assert eval qa_form()["inputs"] == {"quote":22,"units":4,"note":"蓝图登记"}',
      'pause until eval qa_painted("蓝图登记 · 单价 22 · 件数 4")', picture('19-blueprint-data-pins'), press(reserve), 'pause until eval vn_var_picked == "reserve"',
      'assert eval (vn_var_why,vn_var_charge,vn_var_count,vn_var_tails) == ("completed",0,4,0)', trace('blueprint-result'),
    ]],
    ['property_modifier_order_changes_painted_text_and_hit_region', [...shop,
      'pause until eval qa_painted("报价 15.0 银币")', '$ qa_geometry("geometry-before")',
      `assert eval qa_at(${py(first.receiver.id)}, .475, .53) and qa_at(${py(second.receiver.id)}, .395, .69)`, picture('20-binding-before'), press(first), press(second), 'pause until eval vn_var_hits == 11',
      press(change), 'pause until eval qa_painted("报价 20.0 银币")', '$ qa_geometry("geometry-after")',
      `assert eval not qa_at(${py(first.receiver.id)}, .475, .53) and not qa_at(${py(second.receiver.id)}, .395, .69)`, `assert eval qa_at(${py(first.receiver.id)}, .295, .53) and qa_at(${py(second.receiver.id)}, .215, .69)`,
      'click pos (.475, .53)', 'assert eval vn_var_hits == 11', 'click pos (.295, .53)', 'pause until eval vn_var_hits == 12', picture('21-binding-moved'), trace('property-after'),
    ]],
    ['slot_context_accepts_configured_action_only_and_missing_source_fails_closed', [...start,
      'run FilePage("1")', '$ save_name = "货运原件"', 'run FileSave(2, confirm=False)', 'pause until eval FileSaveName(2) == "货运原件"', '$ save_name = "货运新件"', 'run VnUiMenu("save")', 'pause until screen "save"',
      'click id "vn_file_slot_2" pos (.5,.5)', 'pause until eval bool(qa_form())', 'assert eval qa_form()["inputs"] == {"quote":12,"units":2,"note":"overwriteSave 1/2 货运原件"}', 'pause until eval qa_painted("overwriteSave 1/2 货运原件 · 单价 12 · 件数 2")', picture('22-system-slot-context'),
      press(buy), 'pause until eval not qa_form()', 'assert eval FileSaveName(2) == "货运原件" and renpy.get_screen("save") is not None',
      'click id "vn_file_slot_2" pos (.5,.5)', 'pause until eval bool(qa_form())', press(leave), 'pause until eval not qa_form()', 'assert eval FileSaveName(2) == "货运原件"',
      'click id "vn_file_slot_2" pos (.5,.5)', 'pause until eval bool(qa_form())', press(reserve), 'pause until eval FileSaveName(2) == "货运新件"', 'assert eval not qa_form()',
      '$ save_name, vn_var_ask = "无须询问", False', 'click id "vn_file_slot_2" pos (.5,.5)', 'pause until eval FileSaveName(2) == "无须询问"', 'assert eval not qa_form()',
      '$ save_name, vn_var_ask = "保留原始存档", True', 'run FileSave("ledger", confirm=False, slot=True)', 'pause until eval FileSaveName("ledger", slot=True) == "保留原始存档"', '$ save_name = "不能发布"', 'run FileSave("ledger", slot=True)', 'pause .2', 'assert eval not qa_form() and FileSaveName("ledger", slot=True) == "保留原始存档"',
      'run FileDelete(2)', `pause until eval bool(qa_form(${py(deletionId)}))`, `assert eval qa_form(${py(deletionId)})["inputs"] == qa_attached_inputs(${py(deletionId)}) == {"message":37}`,
      'pause until eval qa_painted("注销核验编号 37")', picture('26-numeric-message-default'), press(keep), `pause until eval not qa_form(${py(deletionId)})`, 'assert eval FileSaveName(2) == "无须询问" and renpy.get_screen("save") is not None',
      'run FileDelete(2)', `pause until eval bool(qa_form(${py(deletionId)}))`, press(erase), 'pause until eval not FileLoadable(2)', `assert eval not qa_form(${py(deletionId)}) and renpy.get_screen("save") is not None`,
    ]],
    ['waiting_data_and_exit_load_original_step_snapshot_once', [...shop, ...request,
      '$ renpy.session["ledger_snapshot"] = qa_snapshot()', 'assert eval set(renpy.session["ledger_snapshot"]) == {"request","run","token","parent"}', 'run FileSave("ledger_wait", confirm=False, slot=True)', 'pause until eval renpy.can_load("ledger_wait")',
      press(reserve), settled, 'assert eval vn_var_picked == "reserve" and vn_var_tails == 1', 'run FileLoad("ledger_wait", confirm=False, slot=True)', 'pause until eval bool(qa_form())', 'assert eval qa_snapshot() == renpy.session["ledger_snapshot"] and vn_var_picked == "" and vn_var_tails == 0',
      press(buy), 'pause until eval qa_closing()', 'run FileSave("ledger_exit", confirm=False, slot=True)', 'pause until eval renpy.can_load("ledger_exit")', settled, 'assert eval vn_var_picked == "buy" and vn_var_tails == 1',
      'run FileLoad("ledger_exit", confirm=False, slot=True)', 'pause until eval qa_closing()', 'assert eval qa_snapshot() == renpy.session["ledger_snapshot"] and vn_var_tails == 0', picture('23-restored-data-exit'), settled,
      'assert eval (vn_var_picked,vn_var_charge,vn_var_count,vn_var_tails) == ("buy",15,3,1)', trace('loaded-plan-result'),
    ]],
    ['other_instance_and_reopened_parent_cannot_consume_or_resume_old_result', [...start,
      `$ vn_ui_open_page(${py(offerId)}, False, {"quote":77,"units":8,"note":"底层报价"}, {"presentation":"overlay","input":"none","wait":False,"closeOnEscape":False})`, `pause until eval vn_ui_page_token(${py(offerId)}) is not None`,
      ...open, ...request, '$ renpy.session["expired_snapshot"] = qa_snapshot()', 'assert eval qa_owner_quotes() == {"page":77,"native":15}', picture('24-same-template-separate-owners'),
      `$ vn_ui_close_page(${py(counterId)}, "", "navigated", force=True)`, 'pause until eval not qa_form() and not vn_ui_click_active()', 'assert eval (vn_var_picked,vn_var_tails) == ("",0) and qa_owner_quotes() == {"page":77}',
      `$ vn_ui_close_page(${py(offerId)}, "", "navigated", force=True)`, ...open, ...request, 'assert eval all(qa_snapshot()[field] != renpy.session["expired_snapshot"][field] for field in ("request","run","token","parent"))',
      press(reserve), settled, 'assert eval (vn_var_picked,vn_var_tails) == ("reserve",1)', trace('reopened-result'),
    ]],
    ['rollback_during_return_animation_abandons_pending_result', [...start, 'click pos (96, 390)', `pause until ${py(ledgerLines[1])}`, ...open, ...request, press(buy), 'pause until eval qa_closing()',
      'assert eval vn_var_tails == 0', 'run Rollback()', `pause until ${py(ledgerLines[0])}`, `assert eval not qa_form() and not vn_ui_click_active() and ${py(counterId)} not in vn_ui_open_pages and vn_var_tails == 0 and vn_var_picked == ""`, picture('25-rolled-back-data-flow'),
    ]],
  ];
  return cases;
}

function helpers(fixture: InteractionNativeFixture) {
  return `init python:
    def qa_form(page=${py(offerId)}):
        matches = [row for row in vn_ui_dialog_requests.values() if row["page"] == page and row.get("token") is not None and "completion" not in row and vn_ui_dialog_screen(row) is not None]
        return max(matches, key=lambda row: row["depth"]) if matches else None
    def qa_registration_dialog(previous_taps):
        if qa_form(): return True
        if vn_var_taps > previous_taps and not vn_ui_click_active():
            outcomes = [{key: row.get(key) for key in ("graph", "status", "reason", "outputs")} for row in vn_bp_async_tasks.values()]
            qa_trace("registration-aborted-" + str(vn_var_taps), phase=vn_var_phase, tasks=outcomes)
            raise AssertionError(("登记流程在弹窗前中止", vn_var_phase, outcomes))
        return False
    def qa_attached_inputs(page):
        return vn_ui_interface_records[("native",page,qa_form(page)["token"])]["inputs"]
    def qa_receipt_outcome():
        return max((job for job in vn_bp_async_tasks.values() if job["graph"] == ${py(fixture.receiptModuleId)} and job["status"] in ("completed", "failed", "cancelled")), key=lambda job: job["serial"], default={})
    def qa_receipt_trace(name):
        job = qa_receipt_outcome()
        qa_trace(name, observed=dict(failed=job["status"] == "failed", text=vn_ui_get(${py(fixture.receiptCaption.id)}, "text"), writes=vn_var_receipt_writes, tails=vn_var_receipt_tails), task={key:job[key] for key in ("status", "reason", "outputs")})
    def qa_expire_before_receipt_commit():
        global vn_ui_property_groups_prepare
        page = ${py(counterId)}
        source = vn_ui_interface_records[("page", page, vn_ui_page_token(page))]["task"]
        run = vn_ui_click_plan_begin("ledger_receipt_check", task=source, component_id=${py(fixture.receipt.receiver.id)})
        child = vn_ui_click_runs[run]["wait"]["handle"]
        original, prepared = vn_ui_property_groups_prepare, []
        def close_after_prepare(groups, parameters):
            batch = original(groups, parameters)
            if not prepared and "receipt_writes" in parameters:
                prepared.append(parameters["receipt_writes"])
                vn_ui_close_page(page, "", "navigated", force=True, page_task=source)
            return batch
        vn_ui_property_groups_prepare = close_after_prepare
        try: vn_bp_async_step(child, vn_bp_time_now())
        finally: vn_ui_property_groups_prepare = original
        outcome = dict(prepared=prepared, run=vn_ui_click_plan_result(run, True), child=vn_bp_async_result(child), writes=vn_var_receipt_writes, tails=vn_var_receipt_tails)
        qa_trace("module-owner-closed-before-commit", **outcome)
        return outcome
    def qa_closing():
        entry = qa_form()
        return bool(entry and vn_ui_preset_close_blocked(("native", entry["page"], entry["token"])))
    def qa_status():
        return {name: vn_parameter_get(name) for name in ${py(watched)}}
    def qa_painted(text):
        def collect(item):
            if isinstance(item, qa_engine.text.text.Text) and item.get_all_text() == text:
                place = qa_engine.test.testfocus.focus_from_displayable(item)
                if place and place.w > 0 and place.h > 0: found.append(True)
        found = []
        for screen in vn_input_screens(): screen.visit_all(collect)
        return bool(found)
    def qa_at(identity, x, y):
        hit = qa_engine.display.render.focus_at_point(round(x * config.screen_width), round(y * config.screen_height))
        return bool(hit and any(screen.base_widgets.get("vn_component_" + identity) is hit.widget for screen in vn_input_screens()))
    def qa_geometry(name):
        targets = ${py([fixture.first.root.id, fixture.second.root.id])}
        qa_trace(name, xpos=[vn_ui_get(target, "x") for target in targets], bounds=[list(vn_ui_layout_row(target)["bounds"]) for target in targets], text=vn_ui_get(${py(fixture.priceText.id)}, "text"))
    def qa_snapshot():
        import json
        form = qa_form()
        handle, run = next((handle, run) for handle, run in vn_ui_click_runs.items() if run.get("button") == ${py(fixture.order.receiver.id)} and "result" not in run)
        json.dumps([form, run], allow_nan=False)
        return dict(request=form["handle"], token=form["token"], run=handle, parent=tuple(run["lease"]["key"]))
    def qa_owner_quotes():
        return {key[0]:record["inputs"]["quote"] for key,record in vn_ui_interface_records.items() if record["page"] == ${py(offerId)} and vn_bp_task_alive(record["task"])}
`;
}

async function compareInteractionTraces(directory: string, fixture: InteractionNativeFixture) {
  const { counter, order, first, second, change, graphButton, buy, reserve, leave } = fixture;
  const check = async (name: string, events: UiPreviewEvent[], geometry = false) => {
    const preview = previewUiLogic(fixture.project, counter.components, counter.id, {}, events, { host: 'story', timed: true, trace: true });
    assert.equal(preview.incomplete, false, `TS 预演未完成：${name}`);
    const { values: native } = JSON.parse(await fs.readFile(path.join(directory, 'traces', name + '.json'), 'utf8'));
    if (geometry) {
      const items = preview.layers.at(-1)!.components;
      const rows = [first.root, second.root].map(root => { const row = items.find(item => item.component.id === root.id); assert.ok(row?.geometry); return { x: row.component.x, rect: row.geometry.bounds }; });
      const editor = { xpos: rows.map(row => row.x), bounds: rows.map(({ rect }) => [rect.x, rect.y, rect.width, rect.height]), text: items.find(item => item.component.id === fixture.priceText.id)?.component.text };
      assert.equal(native.text, editor.text, name);
      const error = Math.max(...editor.xpos.map((value, index) => Math.abs(value - native.xpos[index])), ...editor.bounds.flatMap((bounds, index) => bounds.map((value, field) => Math.abs(value - native.bounds[index][field]))));
      assert.ok(error < 1e-7, `${name}: TS 与 Ren’Py 的实际布局相差 ${error}`);
      return { name, native, editor, maximum: error };
    }
    const editor = Object.fromEntries(watched.map(id => [id, preview.variables[id]]));
    assert.deepEqual(native, editor, name); return { name, native, editor };
  };
  const press = (item: typeof order) => clickEvent(item.receiver.id);
  const registration = (answer: UiPreviewEvent) => [press(order), clock(.4), answer, clock(2)];
  const bought = registration(press(buy)), reserved = [...bought, ...registration(press(reserve))], left = [...reserved, ...registration(press(leave))];
  const checks = [await check('data-buy', bought), await check('data-reserve', reserved), await check('data-leave', left), await check('data-escape', [...left, ...registration({ kind: 'key', key: 'K_ESCAPE' })])];
  const denied = [changeEvent('gate', false), press(order), clock(.4)];
  const blueprintStop = [...denied, changeEvent('gate', true), changeEvent('module_gate', false), press(order), clock(.4)];
  const scriptStop = [...blueprintStop, changeEvent('module_gate', true), changeEvent('script_gate', false), press(order), clock(.4)];
  checks.push(await check('condition-stopped', denied), await check('blueprint-module-stopped', blueprintStop), await check('script-module-stopped', scriptStop), await check('modules-allowed', [...scriptStop, changeEvent('script_gate', true), ...bought]));
  checks.push(await check('blueprint-result', [press(graphButton), clock(.4), press(reserve), clock(2)]));
  const moved = [press(first), press(second), press(change), clock(.4)];
  checks.push(await check('geometry-before', [], true), await check('geometry-after', moved, true), await check('property-after', [...moved, press(first), clock(.4)]));
  checks.push(await check('loaded-plan-result', bought), await check('reopened-result', registration(press(reserve))));
  const checkReceipt = async (name: string, index: number) => {
    const events = [changeEvent('receipt_index', index), press(fixture.receipt), clock(.4)];
    const preview = previewUiLogic(fixture.project, counter.components, counter.id, {}, events, { host: 'story', timed: true, trace: true });
    const caption = preview.components.find(row => row.component.id === fixture.receiptCaption.id); assert.ok(caption, name);
    const editor = { failed: preview.incomplete, text: caption.component.text, writes: preview.variables.receipt_writes, tails: preview.variables.receipt_tails };
    const diagnostics = preview.trace?.entries.filter(entry => entry.kind === 'stop' && entry.graphId === fixture.receiptModuleId).map(entry => entry.reason) ?? [];
    if (index === 0) assert.ok(diagnostics.some(reason => reason?.includes('动作模块结果') && reason.includes('类型不符')), `${name}: ${JSON.stringify(diagnostics)}`);
    const { values: native } = JSON.parse(await fs.readFile(path.join(directory, 'traces', name + '.json'), 'utf8'));
    assert.deepEqual(editor, index === 0 ? { failed: true, text: '回单未登记', writes: 0, tails: 0 } : { failed: false, text: '回单已登记', writes: 1, tails: 1 }, name);
    assert.deepEqual(native.observed, editor, name); return { name, native, editor, diagnostics };
  };
  const all = [...checks, await checkReceipt('module-output-invalid', 0), await checkReceipt('module-output-valid', 1)];
  await fs.writeFile(path.join(directory, 'interaction-comparison.json'), JSON.stringify(all, null, 2));
  return all.length;
}

export function authoredInteractionNativeCases(directory: string) {
  const fixture = interactionNativeFixture();
  const header = `define config.log = ${py(path.join(directory, 'runtime-messages.log').replaceAll('\\', '/'))}\n` + nativeHeader(directory, helpers(fixture));
  return { project: fixture.project, ...nativeSuite(interactionCases(fixture), header), compare: () => compareInteractionTraces(directory, fixture) };
}
