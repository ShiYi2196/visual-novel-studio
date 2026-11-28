import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createInteractiveListsFixture } from './lib/interactive-lists-fixture';
import { validateProject } from '../src/core/validate';
import { saveProject } from '../src/desktop/project-store';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

const suiteRoot = path.resolve('artifacts/local-generalization-2026-11-26/lists-runtime');
await fs.mkdir(suiteRoot, { recursive: true });
const output = await fs.mkdtemp(path.join(suiteRoot, 'run-'));
const source = path.join(output, 'source'), game = path.join(output, 'game'), savedir = path.join(output, 'saves');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'resources/runtime');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', output, scope: '交互重复列表、身份与状态隔离、滚动、非模态输入、真实存读档；文字显示格式由独立专项覆盖。' };

const cases = `${flowRuntimeTraceSource(output)}
init 1000 python:
    qa_list_runs = {}
    qa_list_original_begin = vn_ui_repeat_begin

    class QaListInteractionProbe:
        count = 0
        requested_at = -1

    def qa_list_skin(button):
        return str(getattr(button.style.background, "color", None))

    def qa_list_interaction():
        QaListInteractionProbe.count += 1

    config.interact_callbacks.append(qa_list_interaction)

    def qa_list_restart_held():
        QaListInteractionProbe.requested_at = QaListInteractionProbe.count
        renpy.restart_interaction()

    def qa_list_begin(spec, rows, scroll, items=None):
        result = qa_list_original_begin(spec, rows, scroll, items)
        qa_list_runs[spec["row"]] = result
        return result

    vn_ui_repeat_begin = qa_list_begin

    def qa_buttons():
        screen = renpy.get_screen("choice")
        result = []
        if screen is not None:
            screen.visit_all(lambda child: result.append(child) if isinstance(child, VnSkinButton) and isinstance(child.action, VnUiRecordAction) else None)
        return result

    def qa_record_button(index):
        records = vn_game_list("choices")
        return next((button for button in qa_buttons() if button.action.key == records[index]["_key"]), None)

    def qa_list_origin(screen, target):
        def walk(displayable, horizontal, vertical):
            if displayable is target:
                return (horizontal, vertical)
            children = getattr(displayable, "children", None)
            if not children:
                child = getattr(displayable, "child", None)
                children = [child] if child is not None else []
            offsets = getattr(displayable, "offsets", None) or []
            for index, child in enumerate(children):
                offset = offsets[index] if index < len(offsets) else (0, 0)
                found = walk(child, horizontal + offset[0], vertical + offset[1])
                if found is not None:
                    return found
            return None
        return walk(screen, 0, 0)

    def qa_list_state():
        return [{"key": button.action.key, "held": button.vn_held, "inside": button.vn_inside, "pointer": button.vn_pointer_inside, "prefix": button.style.prefix, "grab": renpy.display.focus.get_grab() is button, "focus": button.is_focused(), "sensitive": button.is_sensitive(), "width": button.vn_bounds[0], "skin": qa_list_skin(button)} for button in qa_buttons()]

    def qa_list_pixels():
        surface = renpy.display.draw.screenshot(renpy.game.interface.surftree)
        horizontal_scale = surface.get_width() / float(config.screen_width)
        vertical_scale = surface.get_height() / float(config.screen_height)
        def sample(horizontal, vertical):
            return list(surface.get_at((int(horizontal * horizontal_scale), int(vertical * vertical_scale))))[:3]
        return dict(background=[sample(200, vertical) for vertical in (184, 278)], decoration=[sample(130, vertical) for vertical in (184, 278)])

    def qa_list_bar_clear():
        screen = renpy.get_screen("choice")
        viewport = renpy.get_widget("choice", "vn_repeat_qa_choice_row")
        bars = []
        screen.visit_all(lambda child: bars.append(child) if isinstance(child, renpy.display.behavior.Bar) and child.adjustment is viewport.yadjustment else None)
        if len(bars) != 1:
            return False
        origin = qa_list_origin(screen, viewport)
        bar_origin = qa_list_origin(screen, bars[0])
        return origin is not None and bar_origin is not None and origin[0] + viewport.width <= bar_origin[0] + 1 and all(button.vn_bounds[0] <= viewport.width for button in qa_buttons())

    def qa_list_key(key):
        node = renpy.test.testexecution.node_executor.node
        renpy.test.testkey.queue_keysym(node, key)

    def qa_list_hold():
        renpy.test.testmouse.press_mouse(1)

    def qa_list_release():
        renpy.test.testmouse.release_mouse(1)

    def qa_list_fill(count):
        _history_list[:] = []
        for index in range(count):
            entry = renpy.character.HistoryEntry()
            entry.kind, entry.who, entry.what = "adv", None, "第 %d 条台词记录。" % (index + 1)
            entry.who_args, entry.what_args, entry.window_args, entry.show_args = {}, {}, {}, {}
            entry.image_tag, entry.voice, entry.rollback_identifier = None, None, None
            _history_list.append(entry)
        renpy.retain_after_load()

    def qa_history_view():
        return renpy.get_widget("vn_blueprint_pages", "vn_repeat_qa_history_row")

    def qa_history_scroll(value):
        qa_history_view().yadjustment.change(value)
        renpy.restart_interaction()

    def qa_history_snapshot():
        viewport = qa_history_view()
        run = qa_list_runs["qa_history_row"]
        return dict(value=viewport.yadjustment.value, maximum=viewport.yadjustment.range, count=run["count"], drawn=len(run["drawn"]), line=vn_current_line, clicks=vn_var_under_count)

    def qa_record_disable(index):
        screen = renpy.get_screen("choice")
        items = [item for item in screen.scope["items"] if getattr(item, "action", None) is not None]
        items[index].action.sensitive = False
        renpy.restart_interaction()

testsuite global:
    before testcase:
        $ _test.timeout = 30
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.transitions = 0
        pause until screen "main_menu"
        click id "vn_main_start"
        pause until screen "say"
        pause .3
    after testcase:
        run MainMenu(confirm=False)
        pause until screen "main_menu"
    teardown:
        exit

testcase real_same_caption_routes_and_expired_actions:
    advance until screen "choice"
    pause .5
    $ qa_trace("choice-before-click", state=qa_list_state(), choice_order=renpy.get_screen("choice").zorder, say_order=renpy.get_screen("say").zorder if renpy.get_screen("say") else None)
    screenshot "choice-before-click.png"
    assert eval renpy.get_screen("say") is None or renpy.get_screen("choice").zorder > renpy.get_screen("say").zorder
    assert eval len(vn_game_list("choices")) == 11
    assert eval vn_game_list("choices")[0]["choiceText"] == vn_game_list("choices")[1]["choiceText"] and vn_game_list("choices")[0]["_key"] != vn_game_list("choices")[1]["_key"]
    assert eval qa_record_button(0).vn_component_id is None and qa_record_button(1).vn_component_id is None
    assert eval qa_list_bar_clear()
    assert eval qa_list_runs["qa_choice_row"]["scroll"].value == 0 and qa_list_runs["qa_choice_row"]["gutter"] == 18
    $ renpy.test.testexecution.qa_old_record_action = qa_record_button(0).action
    click pos (500, 278)
    pause until eval vn_current_line == "qa_line_third"
    assert eval vn_var_under_count == 0
    assert eval not renpy.test.testexecution.qa_old_record_action.get_sensitive()
    move pos (20, 20)
    advance until screen "choice"
    pause .5
    assert eval not renpy.test.testexecution.qa_old_record_action.get_sensitive()
    assert eval renpy.test.testexecution.qa_old_record_action() is None
    click pos (500, 184)
    pause until eval vn_current_line == "qa_line_first"
    $ qa_trace("same-caption-routes", route=vn_current_line)
    screenshot "same-caption-route.png"

testcase isolated_hover_press_focus_and_native_keyboard:
    advance until screen "choice"
    pause .5
    move pos (500, 184)
    pause .2
    assert eval qa_record_button(0).is_focused() and not qa_record_button(1).is_focused()
    $ qa_trace("independent-hover", state=qa_list_state(), pixels=qa_list_pixels())
    assert eval qa_list_pixels()["background"] == [[56, 104, 74], [36, 54, 71]]
    assert eval qa_list_pixels()["decoration"] == [[0, 204, 102], [69, 103, 137]]
    run Function(qa_list_hold, _update_screens=False)
    pause .2
    $ qa_trace("independent-pressed", state=qa_list_state(), pixels=qa_list_pixels())
    assert eval qa_record_button(0).vn_held and not qa_record_button(1).vn_held
    assert eval qa_record_button(0).vn_inside and renpy.display.focus.get_grab() is qa_record_button(0)
    assert eval qa_record_button(0).style.prefix == "activate_" and qa_record_button(1).style.prefix == "idle_"
    assert eval qa_list_pixels()["background"] == [[155, 89, 61], [36, 54, 71]]
    assert eval qa_list_pixels()["decoration"] == [[255, 136, 68], [69, 103, 137]]
    screenshot "independent-pressed.png"
    run Function(qa_list_restart_held, _update_screens=False)
    pause .2
    $ qa_trace("independent-pressed-restarted", state=qa_list_state(), pixels=qa_list_pixels(), requested_at=QaListInteractionProbe.requested_at, interactions=QaListInteractionProbe.count)
    assert eval QaListInteractionProbe.count > QaListInteractionProbe.requested_at >= 0
    assert eval qa_record_button(0).vn_held and not qa_record_button(1).vn_held
    assert eval qa_record_button(0).vn_inside and renpy.display.focus.get_grab() is qa_record_button(0)
    assert eval qa_record_button(0).style.prefix == "activate_" and qa_record_button(1).style.prefix == "idle_"
    assert eval qa_list_pixels()["background"] == [[155, 89, 61], [36, 54, 71]]
    assert eval qa_list_pixels()["decoration"] == [[255, 136, 68], [69, 103, 137]]
    screenshot "independent-pressed-restarted.png"
    move pos (20, 20)
    run Function(qa_list_release, _update_screens=False)
    pause .2
    assert eval renpy.get_screen("choice") is not None and renpy.display.focus.get_grab() is None and all(not button.vn_held for button in qa_buttons())
    move pos (500, 184)
    run Function(qa_list_key, "K_DOWN", _update_screens=False)
    pause .15
    assert eval qa_record_button(1).is_focused() and not qa_record_button(0).is_focused()
    run Function(qa_list_key, "K_RETURN", _update_screens=False)
    pause until eval vn_current_line == "qa_line_third"
    assert eval vn_var_under_count == 0

testcase disabled_record_and_long_option_scroll:
    advance until screen "choice"
    pause .5
    run Function(qa_record_disable, 0)
    pause .2
    assert eval not qa_record_button(0).is_sensitive() and qa_record_button(1).is_sensitive()
    click pos (500, 184)
    pause .2
    assert eval renpy.get_screen("choice") is not None and vn_var_under_count == 0
    assert eval any(layout["qa_choice_button"]["height"] > 200 for key, record, top, layout in qa_list_runs["qa_choice_row"]["drawn"])
    drag pos (500, 320) to pos (500, 180)
    pause .2
    assert eval renpy.get_screen("choice") is not None and vn_var_under_count == 0 and all(not button.vn_held for button in qa_buttons())
    scroll amount 40 pos (640, 360)
    pause .5
    assert eval qa_list_runs["qa_choice_row"]["scroll"].value > 200
    assert eval qa_list_bar_clear()
    $ qa_trace("long-scroll", state=qa_list_state(), value=qa_list_runs["qa_choice_row"]["scroll"].value)
    screenshot "long-list-scrolled.png"

testcase choices_save_load_and_rollback_stay_selectable:
    advance until screen "choice"
    pause .5
    run FileSave("qa_choice_list", confirm=False, slot=True)
    assert eval renpy.can_load("qa_choice_list")
    click pos (500, 278)
    pause until eval vn_current_line == "qa_line_third"
    run FileLoad("qa_choice_list", confirm=False, slot=True)
    pause until screen "choice"
    pause .5
    assert eval qa_record_button(0).is_sensitive() and qa_record_button(1).is_sensitive()
    click pos (500, 184)
    pause until eval vn_current_line == "qa_line_first"
    run Rollback()
    pause until screen "choice"
    pause .5
    assert eval qa_record_button(1).is_sensitive()
    click pos (500, 278)
    pause until eval vn_current_line == "qa_line_third"
    $ qa_trace("save-load-rollback", route=vn_current_line)

testcase history_save_load_and_nonmodal_input:
    run Function(qa_list_fill, 250)
    run Function(vn_ui_open_page, "qa_history", modal=False, opening={"presentation": "overlay", "input": "controls"})
    pause until eval "qa_history" in vn_ui_open_pages
    pause .5
    assert eval qa_history_snapshot()["count"] == 250 and 3 < qa_history_snapshot()["drawn"] < 60
    assert eval qa_history_view().yadjustment.value == qa_history_view().yadjustment.range and qa_history_view().yadjustment.range > 1000
    run Function(qa_history_scroll, 120)
    pause .3
    click pos (500, 184)
    pause .2
    assert eval vn_var_under_count == 0 and vn_current_line == "qa_start_line"
    scroll amount -2 pos (640, 360)
    pause .3
    assert eval qa_history_view().yadjustment.value < 120 and vn_var_under_count == 0
    run Function(qa_history_scroll, 240)
    pause .3
    $ qa_trace("history-before-save", **qa_history_snapshot())
    run FileSave("qa_history_list", confirm=False, slot=True)
    assert eval renpy.can_load("qa_history_list")
    run Function(qa_history_scroll, 0)
    run Function(vn_ui_close_page, "qa_history")
    pause until eval "qa_history" not in vn_ui_open_pages
    click id "vn_component_qa_under"
    pause until eval vn_var_under_count == 1
    run FileLoad("qa_history_list", confirm=False, slot=True)
    pause until eval "qa_history" in vn_ui_open_pages
    pause .5
    $ qa_trace("history-after-load", **qa_history_snapshot())
    screenshot "history-after-load.png"
    assert eval qa_history_snapshot()["count"] == 250 and vn_var_under_count == 0
    assert eval abs(qa_history_view().yadjustment.value - 240) <= 1
    scroll amount 3 pos (640, 360)
    pause .3
    assert eval qa_history_view().yadjustment.value > 240 and vn_current_line == "qa_start_line"
    $ qa_trace("history-loaded", **qa_history_snapshot())
    screenshot "history-scrolled-after-load.png"
    run Function(vn_ui_close_page, "qa_history")
    pause until eval "qa_history" not in vn_ui_open_pages
    click id "vn_component_qa_under"
    pause until eval vn_var_under_count == 1
    assert eval vn_current_line == "qa_start_line"
`;

try {
  await isolateRenpySaves(output);
  const project = createInteractiveListsFixture();
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  await saveProject(path.join(source, 'project.vns.json'), project);
  const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(output, 'testcases.rpy'), cases);
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), cases);
  const native = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir, timeoutMs: 240_000 });
  await fs.writeFile(path.join(output, 'runtime.log'), native.log);
  recordFlowNativeResult(report, cases, native, 5);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = String(error); process.exitCode = 1;
  console.error(error);
} finally {
  const failure = await finishFlowNativeVerification(output, game, report, previousSaves);
  if (failure) process.exitCode = 1;
}
