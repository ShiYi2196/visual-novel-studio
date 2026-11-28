import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintNodeValuePins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, type BlueprintNode } from '../src/core/model';
import { createUiEventGraph, ensureUiButtonEvent, ensureUiClickEvent } from '../src/core/ui-logic';
import { validateProject } from '../src/core/validate';
import { saveProject } from '../src/desktop/project-store';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

const suiteRoot = path.resolve('artifacts/local-generalization-2026-11-26/focus-runtime');
await fs.mkdir(suiteRoot, { recursive: true });
const output = await fs.mkdtemp(path.join(suiteRoot, 'run-'));
const source = path.join(output, 'source'), game = path.join(output, 'game'), savedir = path.join(output, 'saves');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'resources/runtime');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', output };

function fixture() {
  const project = createProject('鼠标与键盘焦点验收');
  project.id = 'qa_pointer_focus';
  project.ui.menuShortcutPage = 'preferences';
  for (const [id, name] of [['click_count', '点击次数'], ['hover_count', '移入次数'], ['unhover_count', '移出次数']]) {
    project.variables.push({ id, name, type: 'number', initial: 0, persistent: false });
  }
  project.variables.push({ id: 'open_on_leave', name: '移出时打开页面', type: 'boolean', initial: false, persistent: false });
  project.ui.pages = { say: { layout: 'custom', showQuickMenu: false } };
  project.ui.components = [
    { id: 'focus_body', kind: 'text', page: 'say', binding: 'dialogue', text: '', x: .08, y: .72, width: .84, height: .2 },
    { id: 'focus_count', kind: 'button', page: 'say', text: '展开人物资料', x: .4, y: .1, width: .2, height: .1 },
  ];
  project.ui.customPages.push({ id: 'focus_modal', name: '人物资料', modal: true, background: '#172333', components: [
    { id: 'focus_modal_title', kind: 'text', page: 'custom', text: '人物资料打开时，当前台词应保持不变。', x: .15, y: .25, width: .7, height: .12 },
    { id: 'focus_modal_close', kind: 'button', page: 'custom', text: '关闭人物资料', x: .4, y: .65, width: .2, height: .1 },
  ] });
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines = Array.from({ length: 6 }, (_, index) => ({ id: 'focus_line_' + (index + 1), text: `第${index + 1}句：渡口的灯仍然亮着。`, actions: [] }));
  const graph = createUiEventGraph(project, 'ui:say', '资料按钮计数');
  const event = ensureUiClickEvent(project, graph, 'focus_count', 'ui:say');
  const count = (trigger: BlueprintNode, variableId: string) => {
    const read = blueprintNodeDefaults('getVariable'), increment = blueprintNodeDefaults('math'), write = blueprintNodeDefaults('setVariable');
    Object.assign(read.properties, { scope: 'project', variableId });
    increment.properties.b = 1;
    Object.assign(write.properties, { scope: 'project', variableId });
    graph.nodes.push(read, increment, write);
    synchronizeBlueprintNodeValuePins(project, graph, read);
    synchronizeBlueprintNodeValuePins(project, graph, write);
    assert.equal(connectBlueprintPins(graph, read.id, 'value', increment.id, 'a'), undefined);
    assert.equal(connectBlueprintPins(graph, increment.id, 'result', write.id, 'value'), undefined);
    assert.equal(connectBlueprintPins(graph, trigger.id, 'exec', write.id, 'exec_in'), undefined);
    return write;
  };
  count(event, 'click_count');
  count(ensureUiButtonEvent(project, graph, 'focus_count', 'ui:say', 'hover'), 'hover_count');
  const leave = count(ensureUiButtonEvent(project, graph, 'focus_count', 'ui:say', 'unhover'), 'unhover_count');
  const shouldOpen = blueprintNodeDefaults('getVariable'), condition = blueprintNodeDefaults('branch'), open = blueprintNodeDefaults('showUiPage');
  Object.assign(shouldOpen.properties, { scope: 'project', variableId: 'open_on_leave' });
  Object.assign(open.properties, { pageId: 'focus_modal', wait: false, modalMode: 'modal' });
  graph.nodes.push(shouldOpen, condition, open);
  synchronizeBlueprintNodeValuePins(project, graph, shouldOpen);
  assert.equal(connectBlueprintPins(graph, shouldOpen.id, 'value', condition.id, 'condition'), undefined);
  assert.equal(connectBlueprintPins(graph, leave.id, 'exec_out', condition.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, condition.id, 'true', open.id, 'exec_in'), undefined);
  const modalGraph = createUiEventGraph(project, 'focus_modal', '关闭人物资料');
  const closeEvent = ensureUiClickEvent(project, modalGraph, 'focus_modal_close', 'focus_modal'), close = blueprintNodeDefaults('closeUiPage');
  Object.assign(close.properties, { pageId: 'focus_modal', result: '完成', reason: 'completed' });
  modalGraph.nodes.push(close);
  assert.equal(connectBlueprintPins(modalGraph, closeEvent.id, 'exec', close.id, 'exec_in'), undefined);
  synchronizeBlueprintSignatures(project);
  assert.deepEqual(validateProject(project).filter(diagnostic => diagnostic.severity === 'error'), []);
  return project;
}

const cases = `${flowRuntimeTraceSource(output)}
init 1000 python:
    import sys as qa_focus_sys
    class QaPointerProbe:
        event_get = staticmethod(renpy.display.core.pygame.event.get)
        mouse_handler = staticmethod(renpy.display.focus.mouse_handler)
        say_event = staticmethod(renpy.display.behavior.SayBehavior.event)
        monitor_event = staticmethod(VnPointerFocusMonitor.event)
        afm_callback = staticmethod(config.afm_callback)
        restart_armed = False
        restart_queued = False
        restart_drained = 0
        restart_after_click = None
        restart_mouse_up = False
        first_pass_exits = 0
        first_pass_queued = False
        afm_sample = None
        afm_armed = False
        afm_due = False
        afm_elapsed = None
        afm_event = None
        afm_leaked = False
        afm_intercepted = False

    def qa_focus_identity():
        focused = renpy.display.focus.get_focused()
        return getattr(focused, "vn_component_id", None)

    def qa_press(key):
        node = renpy.test.testexecution.node_executor.node
        renpy.test.testkey.queue_keysym(node, key)

    def qa_snapshot(name):
        focused = renpy.display.focus.get_focused()
        probe = QaPointerProbe
        qa_trace(name, line=vn_current_line, count=vn_var_click_count, focus=qa_focus_identity(),
            focusKind=type(focused).__name__, mode=renpy.display.focus.pending_focus_type,
            grabbed=renpy.display.focus.get_grab() is not None, pointer=renpy.test.testmouse.mouse_pos,
            queued=probe.restart_queued, drained=probe.restart_drained, mouseUp=probe.restart_mouse_up,
            hover=vn_var_hover_count, unhover=vn_var_unhover_count,
            firstPassExits=probe.first_pass_exits, firstPassExitQueued=probe.first_pass_queued,
            autoForwardDue=probe.afm_due, autoForwardElapsed=probe.afm_elapsed,
            timerIntercepted=probe.afm_intercepted, timerLeaked=probe.afm_leaked)

    def qa_queue_restart_move():
        probe = QaPointerProbe
        if probe.restart_armed and (probe.restart_after_click is None or vn_var_click_count >= probe.restart_after_click):
            probe.restart_armed = False
            probe.restart_queued = True
            event = renpy.display.interface.last_event
            probe.restart_mouse_up = event is not None and event.type == renpy.display.core.pygame.MOUSEBUTTONUP
            renpy.test.testmouse.move_mouse(640, 400)

    def qa_arm_restart_move(after_click=False):
        probe = QaPointerProbe
        probe.restart_armed, probe.restart_queued, probe.restart_drained = True, False, 0
        probe.restart_after_click = vn_var_click_count + 1 if after_click else None
        probe.restart_mouse_up, probe.first_pass_exits, probe.first_pass_queued = False, 0, False
        def tracked_get(*args, **kwargs):
            events = probe.event_get(*args, **kwargs)
            caller = qa_focus_sys._getframe(1)
            if caller.f_code.co_name == "interact_core":
                probe.restart_drained += sum(1 for event in events if event.type == renpy.display.core.pygame.MOUSEMOTION and getattr(event, "test", False) and event.pos == (640, 400))
            return events
        renpy.display.core.pygame.event.get = tracked_get
        def tracked_mouse_handler(event, horizontal, vertical, default=False):
            previous = renpy.display.focus.get_focused()
            first_pass = event is None and probe.restart_queued and qa_focus_sys._getframe(1).f_code.co_name == "interact_core"
            result = probe.mouse_handler(event, horizontal, vertical, default=default)
            if first_pass and getattr(previous, "vn_component_id", None) == "focus_count" and renpy.display.focus.get_focused() is not previous:
                probe.first_pass_exits += 1
                probe.first_pass_queued = any(entry[0] is previous.vn_pointer_state for entry in VnPointerFocusMonitor.pending)
            return result
        renpy.display.focus.mouse_handler = tracked_mouse_handler
        if not after_click:
            renpy.restart_interaction()

    def qa_prepare_afm_probe():
        probe = QaPointerProbe
        probe.afm_sample, probe.afm_event, probe.afm_elapsed = None, None, None
        probe.afm_armed, probe.afm_due, probe.afm_leaked, probe.afm_intercepted = False, False, False, False
        def sampled_say_event(behavior, event, horizontal, vertical, elapsed):
            if behavior.afm_length:
                probe.afm_sample = (behavior, renpy.display.interface.event_time, horizontal, vertical, elapsed)
            if event is probe.afm_event:
                probe.afm_leaked = True
            return probe.say_event(behavior, event, horizontal, vertical, elapsed)
        def probed_monitor_event(monitor, event, horizontal, vertical, elapsed):
            probing = probe.afm_armed and probe.restart_queued and probe.restart_drained >= 1 and event.type == renpy.display.core.TIMEEVENT
            if not probing:
                probe.afm_event = None
            if probing:
                probe.afm_armed = False
                if probe.afm_sample is None or qa_focus_identity() != "focus_count":
                    raise Exception("Automatic-forward probe did not retain the original button and dialogue.")
                behavior, sampled_at, say_horizontal, say_vertical, say_elapsed = probe.afm_sample
                frame = qa_focus_sys._getframe(1)
                while frame is not None and frame.f_code.co_name != "interact_core":
                    frame = frame.f_back
                active = []
                if frame is not None:
                    frame.f_locals["root_widget"].visit_all(lambda widget: active.append(widget) if widget is behavior else None)
                if not active:
                    raise Exception("Automatic-forward probe sampled a replaced dialogue.")
                preferences.afm_time, preferences.afm_enable = .0001, True
                config.afm_callback = lambda: True
                probe.afm_elapsed = say_elapsed + renpy.display.interface.event_time - sampled_at
                probe.afm_due = probe.say_event(behavior, event, say_horizontal, say_vertical, probe.afm_elapsed) is True
                if not probe.afm_due:
                    raise Exception("The native dialogue was not yet due for automatic advance.")
                probe.afm_event = event
            try:
                return probe.monitor_event(monitor, event, horizontal, vertical, elapsed)
            except renpy.IgnoreEvent:
                if probing:
                    probe.afm_intercepted = "focus_modal" in vn_ui_open_pages
                    probe.afm_event = None
                raise
        renpy.display.behavior.SayBehavior.event = sampled_say_event
        VnPointerFocusMonitor.event = probed_monitor_event

    def qa_arm_afm_restart_move():
        global vn_var_open_on_leave
        QaPointerProbe.afm_armed, vn_var_open_on_leave = True, True
        qa_arm_restart_move()

    def qa_stop_trace():
        probe = QaPointerProbe
        renpy.display.core.pygame.event.get = probe.event_get
        renpy.display.focus.mouse_handler = probe.mouse_handler
        renpy.display.behavior.SayBehavior.event = probe.say_event
        VnPointerFocusMonitor.event = probe.monitor_event
        config.afm_callback = probe.afm_callback
        preferences.afm_enable = False
        probe.afm_armed, probe.afm_event = False, None
        probe.restart_armed = False

    config.interact_callbacks.append(qa_queue_restart_move)

testsuite global:
    before testcase:
        $ qa_stop_trace()
        $ _test.timeout = 20
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.transitions = 0
        $ preferences.afm_enable = False
        pause until screen "main_menu"
        click id "vn_main_start" pos (.5, .5)
        pause until screen "say"
        pause .25
    after testcase:
        $ qa_stop_trace()
        run MainMenu(confirm=False)
        pause until screen "main_menu"
    teardown:
        exit

testcase quick_exit_return_and_space:
    click id "vn_component_focus_count" pos (.5, .5)
    pause until eval vn_var_click_count == 1
    move pos (640, 400)
    run Function(qa_press, "K_RETURN", _update_screens=False)
    pause until eval vn_current_line == "focus_line_2"
    assert eval vn_var_click_count == 1 and renpy.display.focus.get_grab() is None
    click id "vn_component_focus_count" pos (.5, .5)
    pause until eval vn_var_click_count == 2
    move pos (641, 401)
    run Function(qa_press, "K_SPACE", _update_screens=False)
    pause until eval vn_current_line == "focus_line_3"
    assert eval vn_var_click_count == 2 and renpy.display.focus.get_grab() is None
    click id "vn_component_focus_count" pos (.5, .5)
    pause until eval vn_var_click_count == 3
    move pos (642, 402)
    run Function(qa_press, "K_RETURN", _update_screens=False)
    pause until eval vn_current_line == "focus_line_4"
    assert eval vn_var_click_count == 3
    $ qa_snapshot("quick-exit")
    screenshot "quick-exit.png"

testcase keyboard_selection_survives_stationary_pointer:
    move pos (640, 400)
    pause .1
    run Function(qa_press, "K_UP", _update_screens=False)
    pause until eval qa_focus_identity() == "focus_count"
    assert eval renpy.display.focus.pending_focus_type == "keyboard"
    run Function(qa_press, "K_RETURN", _update_screens=False)
    pause until eval vn_var_click_count == 1
    assert eval vn_current_line == "focus_line_1" and qa_focus_identity() == "focus_count"
    pause .3
    run Function(qa_press, "K_RETURN", _update_screens=False)
    pause until eval vn_var_click_count == 2
    assert eval vn_current_line == "focus_line_1" and renpy.display.focus.pending_focus_type == "keyboard"
    $ qa_snapshot("keyboard-navigation")
    move pos (643, 403)
    run Function(qa_press, "K_RETURN", _update_screens=False)
    pause until eval vn_current_line == "focus_line_2"
    assert eval vn_var_click_count == 2

testcase controller_navigation_uses_keyboard_focus:
    move pos (640, 400)
    pause .1
    run Function(qa_press, "pad_dpup_press", _update_screens=False)
    pause until eval qa_focus_identity() == "focus_count"
    assert eval renpy.display.focus.pending_focus_type == "keyboard"
    run Function(qa_press, "pad_a_press", _update_screens=False)
    pause until eval vn_var_click_count == 1
    assert eval vn_current_line == "focus_line_1" and qa_focus_identity() == "focus_count"
    $ qa_snapshot("controller-navigation")
    move pos (644, 404)
    run Function(qa_press, "pad_a_press", _update_screens=False)
    pause until eval vn_current_line == "focus_line_2"
    assert eval vn_var_click_count == 1

testcase pointer_remaining_over_button_keeps_confirmation:
    click id "vn_component_focus_count" pos (.5, .5)
    pause until eval vn_var_click_count == 1
    run Function(qa_press, "K_RETURN", _update_screens=False)
    pause until eval vn_var_click_count == 2
    assert eval vn_current_line == "focus_line_1" and qa_focus_identity() == "focus_count"
    assert eval vn_var_hover_count == 1 and vn_var_unhover_count == 0
    $ qa_snapshot("pointer-remains")
    screenshot "pointer-remains.png"

testcase drag_out_cancels_without_grabbing_confirmation:
    drag id "vn_component_focus_count" pos (.5, .5) to pos (640, 400)
    pause .2
    assert eval vn_var_click_count == 0 and vn_current_line == "focus_line_1" and renpy.display.focus.get_grab() is None
    run Function(qa_press, "K_RETURN", _update_screens=False)
    pause until eval vn_current_line == "focus_line_2"
    assert eval vn_var_click_count == 0
    $ qa_snapshot("drag-cancel")

testcase motion_consumed_during_restart_still_releases_focus:
    click id "vn_component_focus_count" pos (.5, .5)
    pause until eval vn_var_click_count == 1
    run Function(qa_press, "K_LSHIFT", _update_screens=False)
    pause .1
    run Function(qa_arm_restart_move, _update_screens=False)
    pause .3
    assert eval QaPointerProbe.restart_queued and QaPointerProbe.restart_drained >= 1
    assert eval renpy.test.testmouse.mouse_pos == (640, 400) and renpy.display.focus.get_grab() is None
    run Function(qa_press, "K_RETURN", _update_screens=False)
    pause until eval vn_current_line == "focus_line_2"
    assert eval vn_var_click_count == 1
    $ qa_snapshot("restart-consumed-motion")
    screenshot "restart-consumed-motion.png"

testcase mouse_up_restart_preserves_unhover_and_reentry:
    move id "vn_component_focus_count" pos (.5, .5)
    pause until eval vn_var_hover_count == 1
    run Function(qa_arm_restart_move, after_click=True, _update_screens=False)
    click id "vn_component_focus_count" pos (.5, .5)
    pause until eval vn_var_click_count == 1 and vn_var_unhover_count == 1
    assert eval QaPointerProbe.restart_queued and QaPointerProbe.restart_drained >= 1 and QaPointerProbe.restart_mouse_up
    assert eval QaPointerProbe.first_pass_exits == 1 and QaPointerProbe.first_pass_queued
    assert eval vn_var_hover_count == 1 and vn_var_unhover_count == 1 and vn_current_line == "focus_line_1"
    move id "vn_component_focus_count" pos (.5, .5)
    pause until eval vn_var_hover_count == 2
    assert eval vn_var_unhover_count == 1 and qa_focus_identity() == "focus_count"
    move pos (641, 401)
    pause until eval vn_var_unhover_count == 2
    assert eval vn_var_hover_count == 2 and vn_var_click_count == 1
    run Function(qa_press, "K_RETURN", _update_screens=False)
    pause until eval vn_current_line == "focus_line_2"
    assert eval vn_var_click_count == 1
    $ qa_snapshot("mouse-up-first-pass-reentry")
    screenshot "mouse-up-first-pass-reentry.png"

testcase unhover_modal_intercepts_overdue_auto_forward_timer:
    click id "vn_component_focus_count" pos (.5, .5)
    pause until eval vn_var_click_count == 1
    run Function(qa_prepare_afm_probe, _update_screens=False)
    run Function(qa_press, "K_LSHIFT", _update_screens=False)
    pause .2
    run Function(qa_arm_afm_restart_move, _update_screens=False)
    pause until eval "focus_modal" in vn_ui_open_pages
    pause .2
    assert eval QaPointerProbe.restart_queued and QaPointerProbe.restart_drained >= 1 and not QaPointerProbe.restart_mouse_up and QaPointerProbe.first_pass_exits == 0
    assert eval QaPointerProbe.afm_due and QaPointerProbe.afm_intercepted and not QaPointerProbe.afm_leaked
    assert eval vn_current_line == "focus_line_1" and vn_var_click_count == 1 and vn_var_unhover_count == 1
    $ qa_snapshot("timer-modal-auto-forward")
    screenshot "timer-modal-auto-forward.png"
    $ preferences.afm_enable = False
    $ vn_var_open_on_leave = False
    click id "vn_component_focus_modal_close" pos (.5, .5)
    pause until eval "focus_modal" not in vn_ui_open_pages
    move pos (646, 406)
    run Function(qa_press, "K_RETURN", _update_screens=False)
    pause until eval vn_current_line == "focus_line_2"
    assert eval vn_var_click_count == 1

testcase system_menu_does_not_receive_background_confirmation:
    click id "vn_component_focus_count" pos (.5, .5)
    pause until eval vn_var_click_count == 1
    move pos (640, 400)
    run Function(qa_press, "K_ESCAPE", _update_screens=False)
    pause until screen "preferences"
    move pos (20, 20)
    run Function(qa_press, "K_RETURN", _update_screens=False)
    pause .3
    assert eval renpy.get_screen("preferences") is not None and vn_current_line == "focus_line_1" and vn_var_click_count == 1
    run Function(qa_press, "K_ESCAPE", _update_screens=False)
    pause until screen "say"
    move pos (645, 405)
    run Function(qa_press, "K_RETURN", _update_screens=False)
    pause until eval vn_current_line == "focus_line_2"
    assert eval vn_var_click_count == 1
    $ qa_snapshot("menu-isolation")
`;

try {
  await isolateRenpySaves(output);
  const project = fixture();
  await saveProject(path.join(source, 'project.vns.json'), project);
  const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(output, 'testcases.rpy'), cases);
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), cases);
  const native = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir, timeoutMs: 180_000 });
  await fs.writeFile(path.join(output, 'runtime.log'), native.log);
  recordFlowNativeResult(report, cases, native, 9);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = String(error); process.exitCode = 1;
  console.error(error);
} finally {
  const failure = await finishFlowNativeVerification(output, game, report, previousSaves);
  if (failure) process.exitCode = 1;
}
