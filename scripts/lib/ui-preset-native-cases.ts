import assert from 'node:assert/strict';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createAuthoringProject, type BlueprintGraph, type BlueprintNode, type UiComponent } from '../../src/core/model';
import { createUiEventGraph, ensureUiPageEvent } from '../../src/core/ui-logic';
import { insertUiObjectRecipe } from '../../src/core/ui-object-recipes';
import { uiPageOpeningPresets } from '../../src/core/ui-page-opening';
import type { UiAnimationPreset } from '../../src/core/ui-animation-presets';
import { pythonLiteral as py } from '../../src/runtime/literals';
import { confirmationParts, createConfirmationFixture, guardedMessage, openingLine, routeMessages } from './confirmation-pages-fixture';
import { flowRuntimeTraceSource } from './flow-runtime-verification';
import { renderedScreenTextHelper } from './renpy-screen-test';

export const measuredPreset: UiAnimationPreset = {
  id: 'harbour_arrival', name: '抵达港口', duration: .9, tracks: [
    { property: 'opacity', keys: [{ time: 0, value: .08, easing: 'linear' }, { time: .48, value: .72, easing: 'easeout' }, { time: .9, value: 1, easing: 'ease' }] },
    { property: 'scaleX', keys: [{ time: 0, value: .72, easing: 'linear' }, { time: .58, value: 1.06, easing: 'easeout' }, { time: .9, value: 1, easing: 'easein' }] },
    { property: 'scaleY', keys: [{ time: 0, value: .76, easing: 'linear' }, { time: .75, value: 1, easing: 'easeout' }] },
    { property: 'x', keys: [{ time: .31, value: -.034, easing: 'linear' }, { time: .9, value: 0, easing: 'ease' }] },
    { property: 'y', keys: [{ time: 0, value: .072, easing: 'linear' }, { time: .9, value: 0, easing: 'easeout' }] },
    { property: 'layoutRotation', keys: [{ time: 0, value: -8, easing: 'linear' }, { time: .54, value: 2, easing: 'easeout' }, { time: .9, value: 0, easing: 'easein' }] },
  ],
};

const suite = (cases: [string, string[]][], header: string) => ({ count: cases.length, source: header + '\n' + cases.map(([name, lines]) => `testcase ${name}:\n${lines.map(line => '    ' + line).join('\n')}\n`).join('\n') });
const click = (id: string) => `click id ${py(id)} pos (.5, .5)`;
const widget = (id: string) => `click pos (qa_widget_position(${py('vn_component_' + id)}))`;

export { suite as nativeSuite, widget as nativeWidget, header as nativeHeader };

function header(root: string, extra = '') {
  return `init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(root)}
${renderedScreenTextHelper}
init python:
    def qa_widget_position(identity):
        for screen in reversed(vn_input_screens()):
            button = screen.base_widgets.get(identity)
            if button is not None and isinstance(button, qa_engine.display.behavior.Button) and button.is_sensitive():
                where = qa_engine.test.testfocus.find_position(button, (.5, .5))
                region = qa_engine.display.render.focus_at_point(*where)
                if region and region.widget is button: return where
        raise AssertionError((identity, "visible sensitive button center not found"))
${extra}
testsuite global:
    before testcase:
        $ _test.timeout = 25
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        move pos (8, 8)
    after testcase:
        if eval not main_menu:
            run MainMenu(confirm=False)
        pause until screen "main_menu"
    teardown:
        exit
`;
}

export function blankPresetNativeCases(root: string, content: boolean) {
  const project = createAuthoringProject('空白界面试玩');
  assert.equal(project.assets.length, 0);
  const button = (page: UiComponent['page'], action: UiComponent['action']) => {
    const component = project.ui.components.find(item => item.page === page && item.kind === 'button' && item.action === action);
    assert.ok(component?.objectId, `${page} 没有可编辑的 ${action} 按钮`); return widget(component.id);
  };
  const answers = confirmationParts(project.ui.components.filter(item => item.page === 'messageBox'));
  const cases: [string, string[]][] = [];
  if (!content) cases.push(['blank_unmodified_launch', ['pause until screen "main_menu"', 'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)', 'screenshot "01-blank-title"', button('main', 'preferences'), 'pause until screen "preferences"', 'screenshot "02-blank-settings"', button('preferences', 'resetPreferences'), 'pause until screen "confirm"', 'screenshot "03-blank-confirmation"', widget(answers.noClick.id), 'pause until eval renpy.get_screen("confirm") is None', 'assert screen "preferences"', button('preferences', 'return'), 'pause until screen "main_menu"', button('main', 'start'), 'pause until screen "say"', 'assert eval not main_menu', 'screenshot "04-unmodified-first-dialogue"']]);
  else {
    const passage = project.nodes.find(item => item.kind === 'passage'); assert.ok(passage?.kind === 'passage');
    passage.lines[0].text = '收起航线图，准备出发。';
    passage.lines.push({ id: 'blank_second_line', text: '海边只剩一班船。', actions: [] });
    project.nodes.push({ id: 'blank_decision', sceneId: passage.sceneId, kind: 'choice', x: 510, y: 160, name: '去处', prompt: '请选择', choices: [{ id: 'pier', text: '前往码头', target: 'blank_arrived' }, { id: 'wait', text: '原地等候', target: 'blank_arrived' }] }, { ...passage, id: 'blank_arrived', lines: [{ id: 'blank_last_line', text: '抵达码头。', actions: [] }] });
    passage.next = 'blank_decision'; project.ui.menuShortcutPage = 'pause';
    cases.push(['blank_authored_story_all_system_pages', [
      'pause until screen "main_menu"', button('main', 'start'), 'pause until "收起航线图，准备出发。"', 'click pos (190, 525)', 'pause until "海边只剩一班船。"',
      button('say', 'history'), 'pause until screen "history"', 'assert eval any("收起航线图" in text for text in vns_test_rendered_texts("history"))', 'screenshot "05-history"', button('history', 'return'),
      'pause until screen "say"', button('say', 'save'), 'pause until screen "save"', 'run FilePage("1")', click('vn_file_slot_1'), 'pause until eval FileLoadable(1)', 'screenshot "06-save-slot"', button('save', 'return'),
      'pause until screen "say"', button('say', 'load'), 'pause until screen "load"', 'assert eval FileLoadable(1)', click('vn_file_slot_1'), 'pause until screen "confirm"', widget(answers.yesClick.id), 'pause until "海边只剩一班船。"', 'keysym "K_ESCAPE"', 'pause until screen "pause_menu"', 'screenshot "07-pause"', button('pause', 'return'),
      'pause until screen "say"', 'click pos (190, 525)', 'pause until screen "choice"', 'screenshot "08-choice"', 'click "前往码头"', 'pause until "抵达码头。"', 'assert eval not main_menu',
    ]]);
  }
  return { project, ...suite(cases, header(root)) };
}

export function presetNativeFixture() {
  const fixture = createConfirmationFixture(), { project, purchase, ordinary } = fixture;
  delete purchase.page.dialogMotion;
  purchase.page.cancellation = { escape: true, backdrop: false };
  ordinary.opening = { ...uiPageOpeningPresets.dialog.value };
  ordinary.cancellation = { escape: false, backdrop: true };
  project.ui.animationPresets = [structuredClone(measuredPreset)];
  project.variables.push({ id: 'stop_close', name: '本次不要关闭', type: 'boolean', initial: false, persistent: false }, { id: 'finished_exits', name: '退场执行次数', type: 'number', initial: 0, persistent: false });
  const node = (graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties']) => {
    const entry = blueprintNodeDefaults(type, graph.nodes.length); Object.assign(entry.properties, properties); graph.nodes.push(entry); return entry;
  };
  const link = (graph: BlueprintGraph, start: BlueprintNode, output: string, end: BlueprintNode, input = 'exec_in') => {
    synchronizeBlueprintSignatures(project); assert.equal(connectBlueprintPins(graph, start.id, output, end.id, input), undefined, `${start.type}.${output} → ${end.type}.${input}`);
  };
  const enter = createUiEventGraph(project, purchase.id, '复制的窗口入场'), show = node(enter, 'playUiAnimationPreset', { componentId: purchase.window.id, presetId: measuredPreset.id, duration: 1.8, speed: 1.5, wait: false });
  link(enter, enter.nodes[0], 'exec', show);
  const close = ensureUiPageEvent(project, purchase.id, purchase.name, 'closeRequested');
  const exit = node(close.graph, 'playUiAnimationPreset', { componentId: purchase.window.id, presetId: 'builtin_scale_out', duration: 1.9, wait: true });
  const read = node(close.graph, 'getVariable', { variableId: 'finished_exits' }), add = node(close.graph, 'math', { b: 1 }), write = node(close.graph, 'setVariable', { variableId: 'finished_exits' });
  const stop = node(close.graph, 'getVariable', { variableId: 'stop_close' }), branch = node(close.graph, 'branch', {}), prevent = node(close.graph, 'preventPageClose', { pageId: purchase.id });
  link(close.graph, close.node, 'exec', exit); link(close.graph, exit, 'exec_out', write); link(close.graph, read, 'value', add, 'a'); link(close.graph, add, 'result', write, 'value');
  link(close.graph, write, 'exec_out', branch); link(close.graph, stop, 'value', branch, 'condition'); link(close.graph, branch, 'true', prevent);
  const badge = insertUiObjectRecipe(project, ordinary.id, 'button', { name: '示范轻抖', text: '示范轻抖', action: undefined, x: .36, y: .42, width: .28, height: .14 });
  const receiver = ordinary.components.find(item => item.objectId === badge.id && item.kind === 'button')!;
  const blink = createBlueprintGraph('function', '点击按钮后轻抖'), inputId = 'play_target';
  blink.exposedInputs = [blueprintPin(inputId, '目标对象', 'input', 'component')];
  blink.componentDefinition = { version: 2, fields: { [inputId]: { type: 'object' } }, events: [{ id: 'click', event: 'click', entryNodeId: blink.nodes[0].id }], capabilities: { objects: [{ fieldId: inputId, access: 'write' }] } };
  project.blueprints.push(blink);
  const input = node(blink, 'getInput', { inputId }), play = node(blink, 'playUiAnimationPreset', { presetId: 'builtin_shake', duration: 1.5, wait: false });
  link(blink, blink.nodes[0], 'exec', play); link(blink, input, 'value', play, 'componentId');
  receiver.scriptBehaviors = [{ version: 2, definition: true, event: 'click', graphId: blink.id, id: 'qa_animator', inputs: { [inputId]: { source: 'object', objectId: badge.id } } }];
  const passage = project.nodes.find(item => item.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines.push({ id: 'qa_after_saved_dialogue', actions: [], text: '已经收起船票。' });
  return { ...fixture, badge, receiver };
}

export function authoredPresetNativeCases(root: string) {
  const fixture = presetNativeFixture(), { project, purchase, guarded, danger, ordinary, badge, receiver } = fixture;
  const page = py(purchase.id), target = py(purchase.window.id), yes = widget(purchase.yesClick.id), no = widget(purchase.noClick.id);
  const overlay = py(ordinary.id), shake = py(badge.id);
  const overlayDrawn = `vn_ui_page_interactive(${overlay}) and "示范轻抖" in vns_test_rendered_texts("vn_blueprint_pages")`;
  const before = ['pause until screen "main_menu"', click('vn_main_start'), `pause until ${py(openingLine)}`];
  const helpers = `    def qa_state(kind="native"):
        return next((state for (owner, identity), state in vn_ui_preset_playbacks.items() if owner[0] == kind and identity == ${target}), {})
    def qa_token(kind="native"):
        return next((key for key in vn_ui_interface_records if key[0] == kind and key[1] == ${page}), None)
    def qa_pose(name, kind):
        key = qa_token(kind)
        state = vn_ui_preset_playbacks[(key, ${target})]
        properties = state["values"].keys()
        qa_trace(name, token=state["token"], pageKey=list(key), preset=state["preset"], elapsed=state["elapsed"], duration=state["duration"], relative=dict(state["values"]),
            base={prop: vn_ui_get(${target}, prop, owner=key) for prop in properties}, observed={prop: vn_ui_preset_display(${target}, prop, owner=key) for prop in properties})
    def qa_start_replace(preset_id, seconds=-1):
        return vn_ui_play_animation_preset(${target}, preset_id, seconds)
    def qa_blocked():
        key = qa_token()
        return key and vn_ui_preset_close_blocked(key)
    def qa_open_native():
        layout.yesno_screen("测试保存中的退场", yes=SetVariable("qa_answer", "yes"), no=SetVariable("qa_answer", "no"), page_id=${page}, inputs={"message": "测试保存中的退场"})
default qa_answer = "none"
`;
  const ready = 'pause until eval qa_state().get("done")';
  const opened = [...before, widget(guarded.click.id), 'pause until screen "confirm"'];
  const cases: [string, string[]][] = [
    ['curves_and_real_confirm_wait', [...opened, 'pause until eval .12 < qa_state().get("elapsed", 0) < .93', '$ qa_pose("curve-entry", "native")', 'screenshot "09-moving-entry"', ready, '$ qa_pose("curve-finished", "native")',
      `assert eval abs(vn_ui_preset_display(${target}, "x") + .14) < .0001`, `assert eval ${py(guardedMessage)} in vns_test_rendered_texts("confirm")`, 'click pos (13, 13)', 'assert screen "confirm"', yes,
      'pause until eval qa_blocked() and .1 < qa_state().get("elapsed", 0) < 1.65 and qa_state().get("preset") == "builtin_scale_out"', 'assert eval (vn_var_finished_exits, vn_var_ticket_purchases, vn_var_ticket_callbacks) == (0, 0, 0)',
      '$ qa_pose("curve-exit", "native")', 'screenshot "10-exit-before-commit"', 'keysym "K_ESCAPE"', 'click pos (13, 13)', 'assert eval qa_blocked()', 'pause until eval renpy.get_screen("confirm") is None', 'assert eval (vn_var_finished_exits, vn_var_ticket_purchases, vn_var_ticket_callbacks) == (1, 1, 1)', 'assert eval not qa_state()']],
    ['prevented_close_discards_only_its_own_modifier', [...opened, ready, '$ vn_var_stop_close = True', no, 'pause until eval qa_blocked()', 'pause until eval not qa_blocked()', 'assert screen "confirm"', `assert eval (vn_var_finished_exits, vn_var_ticket_purchases) == (1, 0) and not qa_state() and vn_ui_preset_display(${target}, "opacity") == vn_ui_get(${target}, "opacity")`,
      'keysym "K_ESCAPE"', 'pause until eval qa_state().get("preset") == "builtin_scale_out"', '$ qa_start_replace("builtin_shake", 0)', 'pause until eval not qa_blocked()', 'assert eval qa_state().get("preset") == "builtin_shake" and vn_var_finished_exits == 2', 'screenshot "11-prevented-still-visible"',
      '$ vn_var_stop_close = False', 'keysym "K_ESCAPE"', 'pause until eval renpy.get_screen("confirm") is None', 'assert eval (vn_var_finished_exits, vn_var_ticket_purchases, vn_var_ticket_callbacks) == (3, 0, 0)']],
    ['saved_guarded_button_exit_resumes_once', [...opened, ready, yes, 'pause until eval qa_blocked() and qa_state().get("preset") == "builtin_scale_out" and .18 < qa_state()["elapsed"] < 1.4',
      'assert eval (vn_var_ticket_purchases, vn_var_ticket_callbacks, vn_var_finished_exits) == (0, 0, 0)', '$ renpy.session["preset_saved"] = (qa_token(), qa_state()["token"], qa_state()["elapsed"])', 'run FileSave("preset_exit", confirm=False, slot=True)', 'assert eval renpy.can_load("preset_exit")', 'pause until eval vn_var_ticket_callbacks == 1', 'assert eval (vn_var_ticket_purchases, vn_var_finished_exits) == (1, 1)',
      'run FileLoad("preset_exit", confirm=False, slot=True)', 'pause until eval qa_blocked() and qa_state().get("preset") == "builtin_scale_out"', 'assert eval (vn_var_ticket_purchases, vn_var_ticket_callbacks, vn_var_finished_exits) == (0, 0, 0)', 'assert eval qa_token() == renpy.session["preset_saved"][0] and qa_state()["token"] == renpy.session["preset_saved"][1] and abs(qa_state()["elapsed"] - renpy.session["preset_saved"][2]) < .35',
      '$ qa_pose("curve-restored", "native")', 'screenshot "12-restored-exit"', 'pause until eval vn_var_ticket_callbacks == 1', 'assert eval (vn_var_ticket_purchases, vn_var_finished_exits) == (1, 1) and renpy.get_screen("confirm") is None']],
    ['separate_overlay_and_confirmation_same_template', [...before, `$ vn_ui_open_page(${page}, False, {"message":"普通叠加", "window_transform":{"x":.12,"opacity":.58}}, {"presentation":"overlay", "wait":False, "input":"controls"})`, 'pause until eval qa_state("page").get("done")', '$ qa_pose("curve-overlay", "page")', '$ qa_open_native()', 'pause until screen "confirm"', ready, '$ qa_pose("curve-top-host", "native")',
      `assert eval abs(vn_ui_preset_display(${target}, "opacity", owner=qa_token("page")) - .58) < .001 and abs(vn_ui_preset_display(${target}, "opacity", owner=qa_token()) - 1) < .001`, 'assert eval qa_state("page")["token"] != qa_state()["token"]', 'screenshot "13-two-page-instances"',
      'keysym "K_ESCAPE"', 'pause until eval renpy.get_screen("confirm") is None', 'assert eval qa_answer == "no" and not qa_state() and qa_state("page").get("done")', `$ vn_ui_close_page(${page}, "", "navigated", force=True)`, 'assert eval not qa_state("page")']],
    ['replacement_releases_wait_hidden_inactive_targets_and_rollback', [...before, `$ vn_ui_open_page(${page}, False, {"message":"检查回退"}, {"presentation":"overlay", "wait":False, "input":"controls"})`, 'pause until eval qa_state("page").get("done")', '$ renpy.session["first_preset"] = qa_start_replace("builtin_fade_out", 0)', `assert eval vn_ui_preset_display(${target}, "opacity") == 0 and vn_ui_get(${target}, "opacity") == 1`,
      '$ renpy.session["replace_token"] = qa_start_replace("builtin_fade_in", 1.3)', '$ qa_start_replace("builtin_fade_in", 0)', `assert eval not vn_ui_animation_active(renpy.session["replace_token"]) and vn_ui_preset_display(${target}, "opacity") == 1`,
      '$ qa_start_replace("builtin_slide_up", 8)', `$ vn_ui_set(${target}, "visible", False)`, 'pause until eval not qa_state("page")', `$ vn_ui_set(${target}, "visible", True)`, '$ qa_start_replace("builtin_slide_up", 8)', `$ vn_ui_set(${target}, "active", False)`, 'pause until eval not qa_state("page")', `$ vn_ui_set(${target}, "active", True)`, `$ vn_ui_close_page(${page}, "", "navigated", force=True)`,
      'click pos (110, 420)', 'pause until screen "confirm"', ready, 'keysym "K_ESCAPE"', 'pause until "确认结束，回到同一段剧情。"', 'assert eval vn_var_no_path == 1 and vn_var_finished_exits == 1',
      'run Rollback()', 'pause until screen "confirm"', 'assert eval vn_var_no_path == 0 and vn_var_finished_exits == 0', `run Rollback() until ${py(openingLine)}`,
      'assert eval renpy.get_screen("confirm") is None and not qa_state() and not qa_state("page") and vn_var_no_path == 0 and vn_var_finished_exits == 0', 'screenshot "14-rolled-back-before-confirm"']],
    ['component_blueprint_ordinary_overlay_cancellation', [...before, `$ vn_ui_open_page(${overlay}, True)`, `pause until eval ${overlayDrawn}`,
      'keysym "K_ESCAPE"', `assert eval renpy.get_screen("pause_menu") is None and ${overlayDrawn}`, 'click button 3 pos (13, 13)', `assert eval renpy.get_screen("pause_menu") is None and ${overlayDrawn}`,
      `$ renpy.session["shake_owner"] = ("page", ${overlay}, vn_ui_page_token(${overlay}))`, widget(receiver.id), `pause until eval 0 < vn_ui_preset_playbacks.get((renpy.session["shake_owner"], ${shake}), {}).get("elapsed", 0) < 1.4`,
      `assert eval vn_ui_preset_display(${shake}, "x", owner=renpy.session["shake_owner"]) != vn_ui_get(${shake}, "x", owner=renpy.session["shake_owner"])`, 'screenshot "16-component-shake"',
      'click pos (13, 13)', `pause until eval ${overlay} not in vn_ui_open_pages`, `assert eval all(key[1] != ${shake} for key in vn_ui_preset_playbacks)`]],
    ['forced_overlay_close_and_rollback_pending_confirmation', [...before, `$ vn_ui_open_page(${page}, True, {"message":"销毁等待中的页面"})`, 'pause until eval qa_state("page").get("done")', `$ vn_ui_cancel_page(${page}, vn_ui_page_token(${page}))`, 'pause until eval qa_state("page").get("preset") == "builtin_scale_out" and qa_state("page")["elapsed"] > 0', '$ renpy.session["forced_handle"] = vn_ui_interface_records[qa_token("page")]["presetClose"]["handle"]', `$ vn_ui_close_page(${page}, "", "navigated", force=True)`, 'assert eval vn_bp_async_result(renpy.session["forced_handle"])["status"] == "cancelled" and not qa_state("page") and vn_var_finished_exits == 0',
      'click pos (110, 420)', 'pause until screen "confirm"', ready, 'keysym "K_ESCAPE"', 'pause until "确认结束，回到同一段剧情。"', 'click pos (110, 420)', 'pause until "已经收起船票。"', '$ qa_open_native()', 'pause until screen "confirm"', ready, yes, 'pause until eval qa_blocked() and qa_state().get("preset") == "builtin_scale_out" and qa_state()["elapsed"] > .1', 'run Rollback()', 'pause until "确认结束，回到同一段剧情。"', 'assert eval not qa_state() and qa_answer == "none" and vn_var_finished_exits == 1 and renpy.get_screen("confirm") is None', 'screenshot "17-rollback-during-exit"']],
    ['legacy_dialog_motion_and_native_title', ['pause until screen "main_menu"', click('vn_main_quit'), 'pause until screen "confirm"', `pause until eval vn_ui_confirmation_current() and vn_ui_confirmation_current()["page"] == ${py(danger.id)}`, `assert eval vn_ui_confirmation_current()["motion"]["preset"] == "slide" and vn_ui_confirmation_current()["message"] == ${py(routeMessages.quit)}`, 'pause .75', widget(danger.noClick.id), 'pause until eval bool((vn_ui_confirmation_current() or {}).get("confirmationPending"))', 'assert screen "confirm"', 'screenshot "15-legacy-slide-exit"', 'pause until eval renpy.get_screen("confirm") is None', 'assert screen "main_menu"']],
  ];
  return { project, ...suite(cases, header(root, helpers)) };
}
