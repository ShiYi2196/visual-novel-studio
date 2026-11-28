import { pythonLiteral } from '../../src/runtime/literals';
import { flowRuntimeTraceSource } from './flow-runtime-verification';
import { renderedScreenTextHelper } from './renpy-screen-test';
import { confirmationAsset, graphMessage, guardedMessage, longConfirmation, openingLine, resumedLine, routeMessages, type ConfirmationFixture } from './confirmation-pages-fixture';
import type { ActivityFixture } from './confirmation-activity-fixture';

const quote = (text: string) => JSON.stringify(text);
const component = (id: string) => `click id ${quote('vn_component_' + id)} pos (.5, .5)`;
const click = (id: string) => `click id ${quote(id)} pos (.5, .5)`;
const script = (name: string, commands: string[]) => `testcase ${name}:\n${commands.map(command => '    ' + command).join('\n')}\n`;
const closed = 'pause until eval (renpy.get_screen("confirm") is None)';
const start = ['pause until screen "main_menu"', click('vn_main_start'), `pause until ${quote(openingLine)}`];
const finish = (pageId: string) => `assert eval (not qa_confirm_records(${quote(pageId)}) and not vn_ui_lifecycle_failures)`;
const trace = (name: string, values: string) => `$ qa_trace(${quote(name)}, ${values})`;

function helpers(output: string) {
  return `init -999 python:
    import renpy as qa_confirm_engine
    qa_confirm_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
${renderedScreenTextHelper}
default qa_confirm_answer = "untouched"
init python:
    import time as qa_confirm_clock
    def qa_confirm_records(page_id):
        return [record for record in vn_ui_interface_records.values() if record.get("page") == page_id and vn_bp_task_alive(record["task"])]
    def qa_confirm_is(page_id, message):
        records = qa_confirm_records(page_id)
        return renpy.get_screen("confirm") is not None and len(records) == 1 and records[0]["inputs"].get("message") == message
    def qa_confirm_has_origin(name):
        return renpy.get_screen(name) is not None or any(context.scene_lists.get_displayable_by_name("screens", (name,)) is not None for context in qa_confirm_engine.game.contexts)
    def qa_confirm_geometry(component_id):
        return list(vn_ui_layout_row(component_id)["bounds"])
    def qa_confirm_motion_start():
        renpy.session["qa_confirm_timer"] = qa_confirm_clock.monotonic()
    def qa_confirm_elapsed():
        return qa_confirm_clock.monotonic() - renpy.session["qa_confirm_timer"]
    def qa_confirm_action_count():
        return [vn_var_ticket_purchases, vn_var_ticket_callbacks]
    def qa_confirm_visible_widgets():
        screen = renpy.get_screen("confirm")
        return sorted(screen.widgets) if screen is not None else []
    def qa_confirm_button_position(widget_id):
        screen = renpy.get_screen("confirm")
        button = screen.base_widgets.get(widget_id) if screen is not None else None
        if not isinstance(button, qa_confirm_engine.display.behavior.Button) or not button.is_sensitive():
            raise AssertionError((widget_id, "expected a sensitive button", type(button).__name__))
        position = qa_confirm_engine.test.testfocus.find_position(button, (.5, .5))
        hit = qa_confirm_engine.display.render.focus_at_point(*position)
        if hit is None or hit.widget is not button:
            raise AssertionError((widget_id, "center does not hit the button", position))
        return position

testsuite global:
    before testcase:
        $ _test.timeout = 18.0
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ qa_confirm_answer = "untouched"
        move pos (8, 8)
    after testcase:
        if eval not main_menu:
            run MainMenu(confirm=False)
        pause until screen "main_menu"
    teardown:
        exit
`;
}

export function authoredConfirmationCases(data: ConfirmationFixture, output: string) {
  const page = data.purchase, danger = data.danger, standard = data.standard;
  const stamp = (property: string) => `vn_ui_get(${quote(data.stamp.id)}, ${quote(property)})`;
  const toggleWidget = `vn_component_${data.remember.id}_toggle`, diagnostic = process.env.VNS_CONFIRMATION_OUTPUT_PROBE === '1';
  const clickToggle = `click pos (qa_confirm_button_position(${quote(toggleWidget)}))`;
  const toggleResult = (name: string) => diagnostic ? [`$ qa_output_snapshot(${quote(name)}, "before")`, clickToggle, `$ qa_output_snapshot(${quote(name)}, "after")`, `screenshot ${quote(name + '-after')}`] : [clickToggle];
  const outputProbe = diagnostic ? `init 100 python:
    qa_output_original_set = vn_ui_control_set
    def qa_output_read(read):
        try: return read()
        except Exception as error: return type(error).__name__ + ": " + str(error)[:300]
    def qa_output_task(task):
        return None if task is None else dict(page=task.get("page"), token=task.get("pageToken"), nativeToken=(task.get("native") or {}).get("token"), alive=vn_bp_task_alive(task))
    def qa_output_control():
        component_id, page_id = ${quote(data.remember.id)}, ${quote(page.id)}
        records = qa_confirm_records(page_id)
        return dict(currentKey=repr(vn_ui_controller_page_key(page_id)), eventKey=repr(vn_ui_control_event_key(component_id)),
            available=vn_ui_control_available(component_id), bindingActive=vn_ui_control_binding_active(component_id),
            source=vn_ui_control_source(component_id), value=vn_ui_control_get(component_id), outputs=[dict(record["outputs"]) for record in records])
    def qa_output_set(component_id, value, page_key=None):
        probe = renpy.session.get("qa_output_probe") if component_id == ${quote(data.remember.id)} else None
        if not probe: return qa_output_original_set(component_id, value, page_key)
        event = dict(value=value, capturedKey=repr(page_key), current=qa_output_read(lambda: vn_ui_control_output_current(component_id, page_key)), before=qa_output_read(qa_output_control))
        probe["setCalls"].append(event)
        try: return qa_output_original_set(component_id, value, page_key)
        finally:
            event["after"] = qa_output_read(qa_output_control)
            qa_trace(probe["name"], **probe["states"], setCalls=probe["setCalls"])
    vn_ui_control_set = qa_output_set
    def qa_output_snapshot(name, phase):
        component_id, page_id, window_id = ${quote(data.remember.id)}, ${quote(page.id)}, ${quote(page.window.id)}
        if phase == "before": renpy.session["qa_output_probe"] = dict(name=name, states={}, setCalls=[])
        probe = renpy.session["qa_output_probe"]
        screen = renpy.get_screen("confirm")
        button = screen.base_widgets.get(${quote(toggleWidget)}) if screen is not None else None
        label = renpy.get_displayable("confirm", ${quote(toggleWidget)}) if screen is not None else None
        region = qa_confirm_engine.test.testfocus.focus_from_displayable(button) if button is not None else None
        pointer = qa_confirm_engine.test.testmouse.mouse_pos
        def identify(widget):
            if widget is None: return None
            ids = [str(key) for key, value in screen.widgets.items() if value is widget] if screen is not None else []
            base_ids = [str(key) for key, value in screen.base_widgets.items() if value is widget] if screen is not None else []
            return dict(type=type(widget).__name__, ids=ids, baseIds=base_ids, target=widget is button)
        def hit(point):
            found = qa_confirm_engine.display.render.focus_at_point(*point)
            return identify(found.widget) if found is not None else None
        def geometry(identity):
            row = vn_ui_layout_row(identity)
            return dict(bounds=list(row["bounds"]), visible=row["visible"], clipped=row["clippedOut"], active=vn_ui_get(identity, "active"),
                enabled=vn_ui_get(identity, "enabled") if "enabled" in vn_ui_allowed_properties[identity] else None)
        target = qa_output_read(lambda: qa_confirm_engine.test.testfocus.find_position(button, (.5, .5))) if region is not None else None
        bounds = [region.x, region.y, region.w, region.h] if region is not None else None
        action = getattr(button, "action", None)
        state = dict(control=qa_output_read(qa_output_control), task=qa_output_read(lambda: qa_output_task(vn_bp_task)),
            createdTask=qa_output_read(lambda: qa_output_task(vn_bp_task_create(page_id, create_native=False))),
            window=qa_output_read(lambda: geometry(window_id)), receiver=qa_output_read(lambda: geometry(component_id)),
            virtualPointer=pointer, hardwarePointer=qa_output_read(renpy.get_mouse_pos), resolvedClick=target, widgetBounds=bounds,
            focused=qa_output_read(lambda: identify(qa_confirm_engine.display.focus.get_focused())),
            pointerHit=qa_output_read(lambda: hit(pointer)) if pointer is not None else None,
            targetHit=qa_output_read(lambda: hit(target)) if isinstance(target, (list, tuple)) else None,
            button=identify(button), label=identify(label), placement=qa_output_read(lambda: repr(button.get_placement())), sensitive=qa_output_read(lambda: button.is_sensitive()),
            actionSensitive=qa_output_read(lambda: renpy.is_sensitive(action)), action=repr(action)[:300], callable=getattr(getattr(action, "callable", None), "__name__", None),
            actionArgs=repr(getattr(action, "args", ()))[:800], lastCompletion=repr(getattr(store, "vn_ui_last_page_completion", None))[:400])
        probe["states"][phase] = state
        qa_trace(name, **probe["states"], setCalls=probe["setCalls"])
` : '';
  const host = (id: string, message: string, testName: string, under?: string) => [
    `pause until eval (qa_confirm_is(${quote(id)}, ${quote(message)}))`, `assert eval (renpy.get_screen("confirm").modal and renpy.get_screen("confirm").zorder == 200)`,
    ...(under ? [`assert eval qa_confirm_has_origin(${quote(under)})`] : []), 'pause .75', `screenshot ${quote(testName)}`,
    trace(testName, `page=${quote(id)}, inputs=dict(qa_confirm_records(${quote(id)})[0]["inputs"]), screens=list(renpy.get_showing_tags("screens"))`),
  ];
  const cases = [
    script('confirm_title_quit_custom_slide_and_default_escape', [
      'pause until screen "main_menu"', 'screenshot "01-title-before"', click('vn_main_quit'), `pause until eval qa_confirm_is(${quote(danger.id)}, ${quote(routeMessages.quit)})`,
      `pause until eval (1.02 < ${stamp('scaleX')} < 1.59 and .60 < ${stamp('scaleY')} < .99 and 1 < ${stamp('layoutRotation')} < 35)`,
      trace('onshow-interpolation', `scaleX=${stamp('scaleX')}, scaleY=${stamp('scaleY')}, rotation=${stamp('layoutRotation')}`), 'screenshot "22-onshow-interpolation"',
      `pause until eval (abs(${stamp('scaleX')} - 1.6) < .001 and abs(${stamp('scaleY')} - .6) < .001 and abs(${stamp('layoutRotation')} - 35) < .001)`,
      ...host(danger.id, routeMessages.quit, '02-title-danger', 'main_menu'),
      'keysym "K_ESCAPE"', closed, 'assert eval (main_menu and renpy.get_screen("main_menu") is not None)', finish(danger.id),
    ]),
    script('confirm_pause_to_title_and_originating_context', [
      ...start, 'keysym "K_ESCAPE"', 'pause until screen "pause_menu"', 'click "返回标题"', ...host(danger.id, routeMessages.mainMenu, '03-pause-danger', 'pause_menu'),
      'click button 3 pos (16, 20)', closed, 'assert eval (renpy.get_screen("pause_menu") is not None and not main_menu)',
      'click "返回标题"', `pause until eval (qa_confirm_is(${quote(danger.id)}, ${quote(routeMessages.mainMenu)}))`, 'pause .75', component(danger.yesClick.id), 'pause until screen "main_menu"',
      'assert eval (main_menu and renpy.get_screen("confirm") is None)', finish(danger.id),
    ]),
    script('confirm_slot_overwrite_and_delete_use_opposite_dialogs', [
      ...start, 'run FilePage("1")', 'run FileSave(1, confirm=False)', 'pause until eval FileLoadable(1)', 'run VnUiMenu("save")', 'pause until screen "save"', click('vn_file_slot_1'),
      ...host(page.id, routeMessages.overwriteSave, '04-save-ticket', 'save'), `assert eval (qa_confirm_records(${quote(page.id)})[0]["inputs"]["price"] == 7)`, component(page.noClick.id), closed,
      'assert eval (FileLoadable(1) and renpy.get_screen("save") is not None)', 'click "删除"', ...host(danger.id, routeMessages.deleteSave, '05-delete-danger', 'save'),
      component(danger.yesClick.id), 'pause until eval (not FileLoadable(1) and renpy.get_screen("confirm") is None)', 'assert eval (renpy.get_screen("save") is not None)', finish(danger.id),
    ]),
    script('confirm_load_snapshot_from_in_game_slot', [
      ...start, 'run FilePage("1")', '$ vn_var_ticket_purchases = 11', 'run FileSave(1, confirm=False)', 'pause until eval FileLoadable(1)', '$ vn_var_ticket_purchases = 29',
      'run VnUiMenu("load")', 'pause until screen "load"', click('vn_file_slot_1'), ...host(page.id, routeMessages.loadSave, '06-load-ticket', 'load'),
      'assert eval (vn_var_ticket_purchases == 29)', component(page.yesClick.id), `pause until ${quote(openingLine)}`, 'assert eval (vn_var_ticket_purchases == 11 and renpy.get_screen("confirm") is None)', finish(page.id),
      'run MainMenu(confirm=False)', 'pause until screen "main_menu"', click('vn_main_load'), 'pause until screen "load"', 'run FilePage("1")', click('vn_file_slot_1'),
      ...host(page.id, routeMessages.loadSave, '24-title-load-confirm', 'load'), component(page.noClick.id), closed,
      'assert eval (main_menu and FileLoadable(1) and renpy.get_screen("load") is not None)', 'keysym "K_ESCAPE"', 'pause until screen "main_menu"', finish(page.id),
    ]),
    script('confirm_reset_from_preferences_default_interface', [
      ...start, 'run VnUiMenu("preferences")', 'pause until screen "preferences"', '$ preferences.text_cps = 37', component(data.settings.click.id),
      ...host('ui:messageBox', routeMessages.resetPreferences, '07-settings-standard', 'preferences'), component(standard.noClick.id), closed,
      'assert eval (preferences.text_cps == 37 and renpy.get_screen("preferences") is not None)', component(data.settings.click.id),
      `pause until eval qa_confirm_is("ui:messageBox", ${quote(routeMessages.resetPreferences)})`, component(standard.yesClick.id), closed,
      'assert eval (preferences.text_cps != 37 and renpy.get_screen("preferences") is not None)', finish('ui:messageBox'),
    ]),
    script('confirm_guarded_action_position_data_and_exit_lock', [
      ...start, component(data.guarded.click.id), ...host(page.id, guardedMessage, '08-story-guard-ticket', 'say'),
      `assert eval (qa_confirm_records(${quote(page.id)})[0]["inputs"] == ${pythonLiteral({ cancel_caption: '取消', ...data.guarded.click.confirmBeforeClick!.inputs })})`,
      `assert eval (vn_ui_get(${quote(data.price.id)}, "text") == "12" and vn_ui_get(${quote(data.title.id)}, "text") == "售票窗口" and vn_ui_get(${quote(data.icon.id)}, "image") == ${quote(confirmationAsset)})`,
      `assert eval (abs(vn_ui_get(${quote(data.icon.id)}, "layoutRotation") - 12) < .001)`,
      `assert eval (abs(vn_ui_get(${quote(page.window.id)}, "x") + .14) < .0001 and abs(vn_ui_get(${quote(page.window.id)}, "width") - .43) < .0001 and abs(vn_ui_get(${quote(page.window.id)}, "height") - .4) < .0001)`,
      `assert eval (abs(qa_confirm_geometry(${quote(page.window.id)})[2] - 1280*.43*.95) < 2 and abs(qa_confirm_geometry(${quote(page.yesClick.id)})[2] - 1280*.43*.95*.3) < 2)`,
      'assert eval (qa_confirm_action_count() == [0, 0])', 'click pos (15, 15)', closed, 'assert eval (qa_confirm_action_count() == [0, 0] and renpy.get_screen("say") is not None)',
      component(data.guarded.click.id), `pause until eval (qa_confirm_is(${quote(page.id)}, ${quote(guardedMessage)}))`, 'pause .75',
      'run Function(qa_confirm_motion_start)', 'click pos (343, 446)', 'pause until eval qa_confirm_elapsed() >= .27', 'assert eval (renpy.get_screen("confirm") is not None and qa_confirm_action_count() == [0, 0])',
      'screenshot "09-exit-locked"', 'click pos (343, 446)', 'keysym "K_ESCAPE"', 'pause until eval (qa_confirm_action_count() == [1, 1])',
      'assert eval (qa_confirm_elapsed() >= .50 and renpy.get_screen("confirm") is None)', 'pause .18', 'assert eval (qa_confirm_action_count() == [1, 1])',
      trace('exit-lock', 'elapsedSeconds=qa_confirm_elapsed(), originalActions=qa_confirm_action_count()'), finish(page.id),
    ]),
    script('confirm_click_blueprint_dynamic_transform_and_output', [
      ...start, component(data.graphButton.click.id), ...host(page.id, graphMessage, '10-blueprint-ticket', 'say'),
      `assert eval (abs(qa_confirm_records(${quote(page.id)})[0]["inputs"]["window_transform"]["x"] + .13) < .00001 and qa_confirm_records(${quote(page.id)})[0]["inputs"]["window_transform"].get("width") is None)`,
      `assert eval (qa_confirm_records(${quote(page.id)})[0]["inputs"]["price"] == 0 and abs(vn_ui_get(${quote(page.window.id)}, "width") - .48) < .00001)`,
      ...toggleResult('click-output-probe'), `pause until eval (qa_confirm_records(${quote(page.id)})[0]["outputs"].get("remember") is True)`, component(page.yesClick.id),
      'pause until eval (vn_var_yes_path == 1)', 'assert eval (vn_var_no_path == 0 and vn_var_remembered is True and renpy.get_screen("confirm") is None)', finish(page.id),
    ]),
    script('confirm_story_blueprint_cancels_and_resumes', [
      ...start, 'click pos (100, 600)', ...host(page.id, graphMessage, '11-story-blueprint'),
      ...toggleResult('story-output-probe'), `pause until eval (qa_confirm_records(${quote(page.id)})[0]["outputs"].get("remember") is True)`, component(page.noClick.id),
      `pause until ${quote(resumedLine)}`, 'assert eval (vn_var_no_path == 1 and vn_var_yes_path == 0 and not vn_var_remembered)', finish(page.id),
    ]),
    script('confirm_single_action_long_text', [
      'pause until screen "main_menu"', `run Show("confirm", message=${quote(longConfirmation)}, yes_action=[Hide("confirm"), SetVariable("qa_confirm_answer", "yes")], no_action=None)`,
      `pause until eval qa_confirm_is("ui:messageBox", ${quote(longConfirmation)})`, 'pause .20', 'screenshot "12-one-long-message"',
      `assert eval (renpy.get_displayable("confirm", ${quote('vn_component_' + standard.noClick.id)}) is None and "vn_confirm_no" not in qa_confirm_visible_widgets())`,
      'assert eval (qa_confirm_answer == "untouched")', component(standard.yesClick.id), closed, 'assert eval (qa_confirm_answer == "yes" and main_menu)', finish('ui:messageBox'),
    ]),
    script('confirm_empty_cancel_label_hides_button_but_exposes_other_controls', [
      'pause until screen "main_menu"', `run Show("confirm", message="收据已打印。", yes_action=SetVariable("qa_confirm_answer", "yes"), no_action=SetVariable("qa_confirm_answer", "no"), page_id=${quote(page.id)}, inputs={"cancel_caption": ""})`,
      ...host(page.id, '收据已打印。', '23-empty-cancel-caption', 'main_menu'), `assert eval (vn_ui_get(${quote(page.noLabel.id)}, "text") == "" and renpy.get_displayable("confirm", ${quote('vn_component_' + page.noClick.id)}) is None)`,
      'click pos (780, 446)', 'pause .15', `assert eval (qa_confirm_answer == "untouched" and qa_confirm_is(${quote(page.id)}, "收据已打印。"))`,
      component(page.yesClick.id), closed, 'assert eval qa_confirm_answer == "yes"', finish(page.id),
    ]),
  ];
  return { count: cases.length, source: helpers(output) + '\n' + outputProbe + '\n' + cases.join('\n') };
}

export function lockedConfirmationCases(data: ConfirmationFixture, output: string) {
  const page = data.purchase;
  const cases = [script('confirm_disabled_route_and_blocked_dismiss', [
    ...start, 'run VnUiMenu("preferences")', 'pause until screen "preferences"', '$ preferences.text_cps = 37', component(data.settings.click.id),
    'pause until eval preferences.text_cps != 37', 'assert eval (renpy.get_screen("confirm") is None and renpy.get_screen("preferences") is not None)',
    'keysym "K_ESCAPE"', `pause until ${quote(openingLine)}`, component(data.guarded.click.id), `pause until eval (qa_confirm_is(${quote(page.id)}, ${quote(guardedMessage)}))`,
    'pause .75', 'keysym "K_ESCAPE"', 'click button 3 pos (10, 10)', 'click pos (10, 10)', 'pause .16',
    `assert eval (qa_confirm_is(${quote(page.id)}, ${quote(guardedMessage)}) and qa_confirm_action_count() == [0, 0])`, 'screenshot "13-cancel-switches-off"',
    component(page.noClick.id), closed, 'assert eval (qa_confirm_action_count() == [0, 0])', finish(page.id),
  ])];
  return { count: cases.length, source: helpers(output) + '\n' + cases.join('\n') };
}

export function legacyConfirmationCases(output: string) {
  const cases = [script('legacy_three_native_arguments_standard_fallback', [
    'pause until screen "main_menu"', 'run Confirm("旧工程原生三参确认", SetVariable("qa_confirm_answer", "yes"), SetVariable("qa_confirm_answer", "no"))',
    'pause until screen "confirm"', 'pause until eval ("旧工程原生三参确认" in vns_test_rendered_texts("confirm"))', 'screenshot "14-legacy-fallback"', 'assert eval (qa_confirm_answer == "untouched")',
    click('vn_confirm_no'), closed, 'assert eval (qa_confirm_answer == "no" and main_menu)',
    'run Confirm("旧工程第二次确认", SetVariable("qa_confirm_answer", "yes"), SetVariable("qa_confirm_answer", "no"))', 'pause until eval ("旧工程第二次确认" in vns_test_rendered_texts("confirm"))',
    click('vn_confirm_yes'), closed, 'assert eval (qa_confirm_answer == "yes" and main_menu)',
  ])];
  return { count: cases.length, source: helpers(output) + '\n' + cases.join('\n') };
}

export function activityCases(data: ActivityFixture, output: string) {
  const value = (id: string, property: string) => `vn_ui_get(${quote(id)}, ${quote(property)})`;
  const audio = 'qa_station_file() == "assets/activity.wav"', rootActive = value(data.root.id, 'active'), rootVisible = value(data.root.id, 'visible');
  const live = value(data.liveProbe.id, 'text'), inactive = value(data.inactiveProbe.id, 'text'), spare = value(data.spareProbe.id, 'text');
  const stationText = `pause until eval any("站台开门" in vns_test_rendered_texts(screen_name) for screen_name in ("vn_blueprint_pages", ${quote('vn_custom_page_' + data.page.id)}))`;
  const enterWith = (open: string) => [...start, '$ preferences.set_mute("music", False)', open, `pause until eval vn_ui_page_sessions.get(${quote(data.page.id)}, {}).get("didShow")`, `pause until eval (${audio} and renpy.music.get_pos(channel="music") is not None)`, stationText];
  const enter = enterWith(component(data.portal.id));
  const inputAtStation = 'click pos (247, 188)', inputAtChild = 'click pos (442, 327)';
  if (!data.portal.blueprintId) throw new Error('站房入口缺少供剧情存读档用例调用的开页蓝图。');
  const nativeAudio = `init python:
    def qa_station_file():
        audio = renpy.audio.audio
        with audio.lock:
            channel = audio.get_channel("music")
            playing = audio.renpysound.playing_name(channel._number) if audio.pcm_ok and channel._number is not None else None
            return playing.split(">", 1)[-1] if playing else None

label qa_station_snapshot_story:
    call vn_blueprint_${data.portal.blueprintId} from qa_station_snapshot_return
    return
`;
  const cases = [
    script('image_activity_does_not_disable_text_clicks_or_other_instances', [
      ...enter, 'screenshot "15-station-active"', component(data.imageOff.id), `pause until eval (${value(data.image.id, 'active')} is False)`, stationText,
      `assert eval (${rootActive} and ${value(data.text.id, 'active')} and ${value(data.click.id, 'active')} and ${audio})`,
      inputAtStation, 'pause until eval vn_var_qa_live_hits == 1', component(data.source.id), `pause until eval (${live} == "设备日志!" and vn_var_qa_controller_calls == 1)`,
      `assert eval (${inactive} == "停用日志" and ${spare} == "备用日志")`, component(data.disabledSource.id), `pause until eval (${spare} == "备用日志!")`,
      `assert eval (vn_var_qa_disabled_calls == 0 and ${inactive} == "停用日志")`, 'screenshot "16-station-image-off"',
      component(data.noInput.id), inputAtStation, `assert eval (vn_var_qa_live_hits == 1 and ${value(data.click.id, 'active')} and ${value(data.click.id, 'enabled')} is False)`,
      component(data.allowInput.id), component(data.imageOn.id), inputAtStation, 'pause until eval vn_var_qa_live_hits == 2', trace('activity-independent-components', `live=${live}, disabled=${inactive}, independent=${spare}, controller=vn_var_qa_controller_calls, disabledController=vn_var_qa_disabled_calls`),
    ]),
    script('click_component_off_keeps_sibling_visuals_logic_audio_and_child_hit', [
      ...enter, inputAtStation, 'pause until eval vn_var_qa_live_hits == 1', component(data.clickOff.id), `pause until eval (${value(data.click.id, 'active')} is False)`,
      stationText, `assert eval (${rootActive} and ${value(data.image.id, 'active')} and ${value(data.text.id, 'active')} and ${audio})`,
      inputAtStation, inputAtChild, 'pause until eval vn_var_qa_child_hits == 1', 'assert eval vn_var_qa_live_hits == 1', component(data.source.id),
      `pause until eval (${live} == "设备日志!" and vn_var_qa_controller_calls == 1)`, 'screenshot "21-station-click-off"',
      component(data.deactivate.id), `pause until eval (${rootActive} is False and qa_station_file() is None)`, component(data.activate.id), `pause until eval (${rootActive} and ${audio})`,
      `assert eval (${value(data.click.id, 'active')} is False and ${value(data.image.id, 'active')} and ${value(data.text.id, 'active')})`, inputAtStation, 'assert eval vn_var_qa_live_hits == 1',
      component(data.clickOn.id), inputAtStation, 'pause until eval vn_var_qa_live_hits == 2', trace('activity-restored-click', `clicks=vn_var_qa_live_hits, child=vn_var_qa_child_hits, controller=vn_var_qa_controller_calls, log=${live}, file=qa_station_file()`),
    ]),
    script('hidden_tree_loses_hit_regions_but_keeps_logic_and_page_music', [
      ...enter, inputAtChild, 'pause until eval vn_var_qa_child_hits == 1', component(data.hide.id), `pause until eval (${rootVisible} is False)`,
      `assert eval (${rootActive} and vn_var_qa_root_active and ${audio})`, '$ renpy.session["qa_station_music_serial"] = vn_ui_page_audio_serial()',
      inputAtStation, inputAtChild, 'pause .15', 'assert eval (vn_var_qa_live_hits == 0 and vn_var_qa_child_hits == 1)',
      component(data.source.id), `pause until eval (${live} == "设备日志!" and vn_var_qa_controller_calls == 1)`, component(data.delayedSource.id), 'pause until eval vn_var_qa_delayed_done == 1',
      `assert eval (${audio} and vn_ui_page_audio_serial() == renpy.session["qa_station_music_serial"] and vn_var_qa_delayed_started == 1)`, 'screenshot "17-station-hidden"',
      component(data.show.id), stationText, inputAtStation, 'pause until eval vn_var_qa_live_hits == 1', trace('activity-hidden-logic-audio', `file=qa_station_file(), completed=vn_var_qa_delayed_done, log=${live}, childClicks=vn_var_qa_child_hits`),
    ]),
    script('deactivation_stops_descendants_music_and_old_async_never_returns', [
      ...enter, component(data.delayedSource.id), 'pause until eval vn_var_qa_delayed_started == 1', 'assert eval vn_var_qa_delayed_done == 0',
      component(data.deactivate.id), `pause until eval (${rootActive} is False and vn_var_qa_root_active is False and qa_station_file() is None)`,
      `assert eval (${rootVisible} and ${value(data.child.id, 'active')} and ${value(data.image.id, 'active')})`, inputAtStation, inputAtChild, component(data.source.id), component(data.delayedSource.id),
      'pause .12', `assert eval (vn_var_qa_live_hits == 0 and vn_var_qa_child_hits == 0 and vn_var_qa_controller_calls == 0 and ${live} == "设备日志" and vn_var_qa_delayed_started == 1)`, 'screenshot "18-station-inactive"',
      component(data.activate.id), `pause until eval (${rootActive} and vn_var_qa_root_active and ${audio})`, 'pause 2.25',
      'assert eval (vn_var_qa_delayed_started == 1 and vn_var_qa_delayed_done == 0)', inputAtChild, 'pause until eval vn_var_qa_child_hits == 1',
      component(data.delayedSource.id), 'pause until eval vn_var_qa_delayed_done == 1', 'assert eval vn_var_qa_delayed_started == 2', 'screenshot "19-station-reenabled"',
      trace('activity-new-generation', 'started=vn_var_qa_delayed_started, completed=vn_var_qa_delayed_done, file=qa_station_file(), childClicks=vn_var_qa_child_hits'),
    ]),
    script('synced_activity_parameter_round_trips_through_native_save_load', [
      ...enterWith('run Jump("qa_station_snapshot_story")'), `assert eval (renpy.context_nesting_level() == 0 and vn_ui_page_sessions[${quote(data.page.id)}]["depth"] == 1)`,
      `$ renpy.session["qa_station_saved_token"] = vn_ui_page_token(${quote(data.page.id)})`, component(data.imageOff.id), component(data.deactivate.id), `pause until eval (${rootActive} is False and not vn_var_qa_root_active and qa_station_file() is None)`,
      'run FileSave("activity_snapshot", confirm=False, slot=True)', 'pause until eval FileLoadable("activity_snapshot", slot=True)',
      component(data.activate.id), component(data.imageOn.id), inputAtStation, `pause until eval (vn_var_qa_live_hits == 1 and ${value(data.image.id, 'active')} and ${rootActive})`,
      'run FileLoad("activity_snapshot", confirm=False, slot=True)', `pause until eval (vn_ui_page_sessions.get(${quote(data.page.id)}, {}).get("didShow") and ${rootActive} is False and not vn_var_qa_root_active)`,
      `assert eval (renpy.context_nesting_level() == 0 and vn_ui_page_token(${quote(data.page.id)}) == renpy.session["qa_station_saved_token"])`,
      `assert eval (${rootVisible} and ${value(data.image.id, 'active')} is False and vn_var_qa_live_hits == 0 and qa_station_file() is None)`,
      inputAtStation, inputAtChild, 'assert eval (vn_var_qa_live_hits == 0 and vn_var_qa_child_hits == 0)', 'screenshot "20-station-loaded-inactive"',
      component(data.activate.id), stationText, `assert eval (${rootActive} and ${value(data.image.id, 'active')} is False and not vn_ui_lifecycle_failures)`,
      trace('activity-load', `restoredOwnImage=${value(data.image.id, 'active')}, rootAfterReenable=${rootActive}, hidden=${rootVisible} is False`),
    ]),
  ];
  return { count: cases.length, source: helpers(output) + '\n' + nativeAudio + '\n' + cases.join('\n') };
}
