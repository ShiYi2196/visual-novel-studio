import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pythonLiteral as py } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { reviewAutoClose, reviewAutoOnly, reviewComponentsFixture, reviewDefaults, reviewInterval, reviewPage, reviewTexts, reviewWaitDuration, reviewWaitInterval, reviewWaitPage, reviewWaitingHosts } from '../tests/fixtures/review-component-semantics';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';

const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const output = path.resolve('artifacts/code-review-fixes-2026-11-29/runtime', `run-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
const source = path.join(output, 'source'), game = path.join(output, 'game'), saves = path.join(output, 'saves');
const isolated = { APPDATA: path.join(source, 'appdata'), LOCALAPPDATA: path.join(source, 'local'), TEMP: path.join(source, 'temp'), TMP: path.join(source, 'temp'), TMPDIR: path.join(source, 'temp'), RENPY_PATH_TO_SAVES: path.join(output, 'renpy-saves') };
const previous = Object.fromEntries(Object.keys(isolated).map(key => [key, process.env[key]]));
const report: Record<string, unknown> = { status: 'running', sdk, output, suite: 'review-component-semantics' };

function testSource(output: string, { button, yes, no, autoButton, waitButton, waitYes }: ReturnType<typeof reviewComponentsFixture>) {
  const begin = `    pause until screen "main_menu"
    click id "vn_main_start" pos (.5, .5)
    pause until ${py(reviewTexts[0])}
    pause until eval qa_review_record("review_defaults") is not None and qa_review_record("review_sender") is not None and qa_review_record("review_observer") is not None`;
  return `
init -999 python:
    import renpy as qa_review_engine
    qa_review_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
init python:
    def qa_review_record(host):
        return next((record for key, record in vn_component_instances.items() if key[1] == "ui:say" and key[-2:] == (host, "mount")), None)

    def qa_review_sample():
        sender, observer = qa_review_record("review_sender"), qa_review_record("review_observer")
        if not sender or not observer: return None
        return dict(trace=vn_parameter_get("review_trace"), ticks=sender["state"]["ticks"], seen=observer["state"]["seen"])

    def qa_review_keys():
        return sorted(list(key) for key in vn_component_instances if key[1] == "ui:say" and key[-2] in ("review_sender", "review_observer", "review_defaults"))

    def qa_review_pair():
        rows = []
        for key, record in vn_ui_interface_records.items():
            if key[1] != ${py(reviewPage)}: continue
            instance = vn_component_instances.get(key + ("review_owner", "mount"))
            rows.append(dict(kind=key[0], token=key[2], input=record["inputs"].get("marker"), output=record["outputs"].get("owner"), sent=instance is not None and instance["state"]["sent"]))
        return sorted(rows, key=lambda row: row["kind"] == "native")

    def qa_review_wait_rows():
        rows = []
        for key, record in vn_ui_interface_records.items():
            if key[1] != ${py(reviewWaitPage)}: continue
            state = vn_component_instances.get(key + ("review_wait_host", "mount"), {}).get("state", {})
            rows.append(dict(kind=key[0], input=record["inputs"].get("marker"), output=record["outputs"].get("owner"), started=state.get("started"), finished=state.get("finished")))
        return sorted(rows, key=lambda row: row["kind"] == "native")

    def qa_review_answer_position(widget_id):
        screen = renpy.get_screen("confirm")
        button = screen.base_widgets.get(widget_id) if screen is not None else None
        if not isinstance(button, qa_review_engine.display.behavior.Button) or not button.is_sensitive(): raise AssertionError((widget_id, "not a sensitive confirmation button", type(button).__name__))
        position = qa_review_engine.test.testfocus.find_position(button, (.5, .5))
        hit = qa_review_engine.display.render.focus_at_point(*position)
        if hit is None or hit.widget is not button: raise AssertionError((widget_id, "center does not hit the confirmation button", position, repr(hit)))
        return position

    def qa_review_arm_collision(page_id):
        global vn_ui_page_serial
        vn_ui_page_serial = max(vn_ui_page_serial, vn_ui_native_page_serial) + 32
        renpy.session["qa_review_collision"] = page_id

    def qa_review_observe_waits():
        if not renpy.session.get("qa_review_watch") or renpy.session.get("qa_review_concurrent"): return
        running = [vn_ui_interface_key(task) for task in vn_running_blueprint_events.values() if task.get("componentGraph") == "review_wait_callback" and vn_bp_task_alive(task)]
        rows = qa_review_wait_rows()
        sample = dict(keys=sorted(running), rows=rows)
        history = renpy.session.get("qa_review_wait_history", [])
        if (not history or sample != history[-1]) and len(history) < 30:
            renpy.session["qa_review_wait_history"] = history + [sample]
        if len(rows) == 2 and len(running) == 2 and set(key[0] for key in running) == {"page", "native"} and running[0][2] == running[1][2] and all(row["started"] and row["finished"] == "--" for row in rows):
            renpy.session["qa_review_concurrent"] = sample
    config.interact_callbacks.append(qa_review_observe_waits)

init 100 python:
    qa_review_product_prepare = vn_ui_confirmation_prepare
    def qa_review_prepare_with_collision(message, yes_action, no_action, page_id, inputs):
        global vn_ui_native_page_serial
        screen = renpy.current_screen()
        if renpy.session.get("qa_review_collision") == page_id and screen is not None and screen.screen_name[0] == "confirm" and renpy.get_screen("confirm") is screen:
            lower = vn_ui_page_sessions[page_id]["token"]
            if lower <= vn_ui_native_page_serial or lower in vn_ui_native_page_sessions: raise AssertionError(("fixture cannot reserve a fresh token", lower, vn_ui_native_page_serial))
            qa_trace("collision-" + page_id, lower=lower, nativeSerialBefore=vn_ui_native_page_serial)
            vn_ui_native_page_serial = lower - 1
            del renpy.session["qa_review_collision"]
        return qa_review_product_prepare(message, yes_action, no_action, page_id, inputs)
    vn_ui_confirmation_prepare = qa_review_prepare_with_collision

testsuite global:
    before testcase:
        $ _test.timeout = 25
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
    after testcase:
        if eval renpy.session.get("qa_review_watch"):
            $ qa_trace("wait-observations", samples=renpy.session.get("qa_review_wait_history", []))
        $ renpy.session["qa_review_watch"] = False
        $ renpy.session.pop("qa_review_collision", None)
        if eval not main_menu:
            run MainMenu(confirm=False)
        pause until screen "main_menu"
    teardown:
        exit

testcase cleared_defaults_and_same_batch_order:
${begin}
    assert eval tuple(qa_review_engine.version_tuple[:3]) == (8, 5, 3)
    assert eval qa_review_record("review_defaults")["state"] == ${py(reviewDefaults)}
    $ qa_trace("engine", version=qa_review_engine.version_only, savedir=config.savedir, appdata=qa_trace_os.environ["APPDATA"], temporary=qa_trace_os.environ["TEMP"])
    $ qa_trace("defaults", state=qa_review_record("review_defaults")["state"])
    pause until eval qa_review_sample()["ticks"] == 1
    assert eval qa_review_sample() == dict(ticks=1, trace="AMNB", seen=True)
    $ qa_trace("first-tick", **qa_review_sample())
    pause until eval qa_review_sample()["ticks"] == 2
    assert eval qa_review_sample() == dict(ticks=2, trace="AMNBAMNB", seen=True)
    $ qa_trace("second-tick", **qa_review_sample())
    screenshot "01-components-at-second-tick.png"

testcase overlay_and_confirmation_with_the_same_template:
${begin}
    click id ${py('vn_component_' + button)} pos (.5, .5)
    pause until screen "confirm"
    pause until eval len(qa_review_pair()) == 2 and all(row["sent"] for row in qa_review_pair())
    assert eval [(row["kind"], row["input"], row["output"]) for row in qa_review_pair()] == [("page", "lower", "lower"), ("native", "upper", "upper")]
    assert eval len(set((row["kind"], row["token"]) for row in qa_review_pair())) == 2
    $ renpy.session["qa_review_lower_key"] = qa_review_pair()[0]["token"]
    $ qa_trace("two-hosts", rows=qa_review_pair())
    screenshot "02-same-template-hosts.png"
    click pos (qa_review_answer_position(${py('vn_component_' + yes)}))
    $ qa_trace("upper-click", rows=qa_review_pair(), result=vn_parameter_get("review_return"), confirmation=renpy.get_screen("confirm") is not None)
    pause until eval vn_parameter_get("review_return") == "upper" and len(qa_review_pair()) == 1
    assert eval qa_review_pair()[0] == dict(kind="page", token=renpy.session["qa_review_lower_key"], input="lower", output="lower", sent=True)
    $ qa_trace("upper-return", value=vn_parameter_get("review_return"), rows=qa_review_pair())
    screenshot "03-surviving-lower-host.png"

testcase same_numeric_tokens_wait_and_auto_close_lower:
${begin}
    $ qa_review_arm_collision(${py(reviewWaitPage)})
    $ renpy.session["qa_review_watch"] = True
    $ renpy.session["qa_review_concurrent"] = None
    $ renpy.session["qa_review_wait_history"] = []
    click id ${py('vn_component_' + waitButton)} pos (.5, .5)
    pause until screen "confirm"
    pause until eval renpy.session.get("qa_review_concurrent") is not None
    assert eval len(set(key[2] for key in renpy.session["qa_review_concurrent"]["keys"])) == 1
    $ qa_trace("concurrent-callbacks", **renpy.session["qa_review_concurrent"])
    pause until eval len(qa_review_wait_rows()) == 2 and all(row["finished"] == row["output"] == row["input"] for row in qa_review_wait_rows())
    assert eval [row["output"] for row in qa_review_wait_rows()] == ["lower", "upper"]
    $ qa_trace("finished-callbacks", rows=qa_review_wait_rows())
    pause until eval len(qa_review_wait_rows()) == 1
    assert eval renpy.get_screen("confirm") is not None and vn_parameter_get("review_return") == ""
    assert eval qa_review_wait_rows() == [dict(kind="native", input="upper", output="upper", started=True, finished="upper")]
    $ qa_trace("lower-expired", rows=qa_review_wait_rows(), result=vn_parameter_get("review_return"))
    screenshot "06-upper-after-lower-auto-close.png"
    click pos (qa_review_answer_position(${py('vn_component_' + waitYes)}))
    pause until eval vn_parameter_get("review_return") == "upper" and not qa_review_wait_rows()
    assert eval renpy.get_screen("confirm") is None
    $ qa_trace("remaining-host-return", result=vn_parameter_get("review_return"))

testcase automatic_lower_close_without_a_waiting_callback:
${begin}
    $ qa_review_arm_collision(${py(reviewPage)})
    click id ${py('vn_component_' + autoButton)} pos (.5, .5)
    pause until screen "confirm"
    pause until eval len(qa_review_pair()) == 2
    assert eval qa_review_pair()[0]["token"] == qa_review_pair()[1]["token"]
    $ renpy.session["qa_review_auto_token"] = qa_review_pair()[1]["token"]
    $ qa_trace("auto-before", hosts=[(row["kind"], row["input"]) for row in qa_review_pair()])
    pause until eval len(qa_review_pair()) == 1
    assert eval qa_review_pair()[0]["kind"] == "native" and qa_review_pair()[0]["token"] == renpy.session["qa_review_auto_token"] and renpy.get_screen("confirm") is not None
    $ qa_trace("auto-survivor", hosts=[(row["kind"], row["input"]) for row in qa_review_pair()], result=vn_parameter_get("review_return"))
    screenshot "07-isolated-auto-close.png"
    click pos (qa_review_answer_position(${py('vn_component_' + no)}))
    pause until eval not qa_review_pair() and renpy.get_screen("confirm") is None
    $ qa_trace("auto-cancelled", hosts=qa_review_pair(), result=vn_parameter_get("review_return"))

testcase saved_batch_restores_private_state_and_owner:
${begin}
    pause until eval qa_review_sample()["ticks"] == 1
    $ renpy.session["qa_review_saved_keys"] = qa_review_keys()
    $ renpy.session["qa_review_saved_batch"] = qa_review_sample()
    run FileSave("qa_review_batch", confirm=False, slot=True)
    assert eval renpy.can_load("qa_review_batch")
    pause until eval qa_review_sample()["ticks"] >= 3
    assert eval qa_review_sample()["ticks"] == int(qa_review_sample()["ticks"]) and qa_review_sample()["trace"] == "AMNB" * int(qa_review_sample()["ticks"])
    run FileLoad("qa_review_batch", confirm=False, slot=True)
    pause until ${py(reviewTexts[0])}
    pause until eval qa_review_sample() and qa_review_sample()["ticks"] == 1
    assert eval qa_review_keys() == renpy.session["qa_review_saved_keys"] and qa_review_sample() == renpy.session["qa_review_saved_batch"]
    $ qa_trace("loaded", saved=renpy.session["qa_review_saved_batch"], restored=qa_review_sample(), keys=qa_review_keys())
    pause until eval qa_review_sample()["ticks"] == 2
    assert eval qa_review_sample()["trace"] == "AMNBAMNB" and qa_review_sample()["seen"]
    $ qa_trace("after-load-tick", **qa_review_sample())
    screenshot "04-loaded-batch.png"

testcase story_rollback_restores_timer_message_checkpoint:
${begin}
    pause until eval qa_review_sample()["ticks"] == 1
    $ renpy.session["qa_review_previous_keys"] = qa_review_keys()
    $ renpy.session["qa_review_previous_batch"] = qa_review_sample()
    keysym "dismiss"
    pause until ${py(reviewTexts[1])}
    pause until eval qa_review_sample() and qa_review_keys() != renpy.session["qa_review_previous_keys"]
    assert eval qa_review_sample()["ticks"] == 0 and qa_review_sample()["seen"] is False
    pause until eval qa_review_sample()["ticks"] == 1
    assert eval qa_review_sample()["trace"] == "AMNBAMNB" and qa_review_sample()["seen"]
    run Rollback()
    pause until ${py(reviewTexts[0])}
    pause until eval qa_review_keys() == renpy.session["qa_review_previous_keys"]
    assert eval qa_review_sample() == renpy.session["qa_review_previous_batch"]
    $ qa_trace("rolled-back", saved=renpy.session["qa_review_previous_batch"], restored=qa_review_sample(), keys=qa_review_keys())
    pause until eval qa_review_sample()["ticks"] == 2
    assert eval qa_review_sample()["trace"] == "AMNBAMNB" and qa_review_sample()["seen"]
    $ qa_trace("after-rollback-tick", **qa_review_sample())
    screenshot "05-restored-dialogue-checkpoint.png"
`;
}

function previewOracle(fixture: ReturnType<typeof reviewComponentsFixture>) {
  const { preview, button, yes } = fixture;
  const start = { kind: 'click' as const, componentId: button }, advance = { kind: 'advance' as const, seconds: reviewInterval };
  type View = ReturnType<typeof preview>;
  const state = (result: View, host: string) => Object.values(result.componentRuntime.instances).find(instance => instance.identity.hostId === host)?.state;
  const summary = (result: View) => ({ trace: result.variables.review_trace, ticks: state(result, 'review_sender')?.ticks, seen: state(result, 'review_observer')?.seen });
  const hosts = (result: View) => result.layers.filter(layer => layer.pageId === reviewPage).map(layer => ({ kind: layer.mode === 'shown' ? 'page' : layer.mode === 'confirm' ? 'native' : layer.mode, input: layer.inputs.marker, output: layer.outputs.owner,
    sent: Object.values(result.componentRuntime.instances).find(instance => instance.identity.hostId === 'review_owner' && instance.identity.pageToken === layer.instance)?.state.sent }));
  const initial = preview([]), first = preview([advance]), second = preview([advance, advance]), both = preview([start, advance]), returned = preview([start, advance, { kind: 'click', componentId: yes }]);
  for (const result of [initial, first, second, both, returned]) assert.equal(result.incomplete, false, JSON.stringify(result.trace));
  const openWait = { kind: 'click' as const, componentId: fixture.waitButton }, elapsed = (seconds: number) => ({ kind: 'advance' as const, seconds });
  const suspended = preview([openWait, elapsed(reviewWaitInterval + .05)]), finished = preview([openWait, elapsed(reviewWaitInterval + reviewWaitDuration + .1)]);
  const expired = preview([openWait, elapsed(reviewAutoClose + .1)]), completed = preview([openWait, elapsed(reviewAutoClose + .1), { kind: 'click', componentId: fixture.waitYes }]);
  const openAuto = { kind: 'click' as const, componentId: fixture.autoButton }, autoTime = elapsed(reviewAutoOnly + .1);
  const autoBefore = preview([openAuto]), autoSurvivor = preview([openAuto, autoTime]), autoCancelled = preview([openAuto, autoTime, { kind: 'click', componentId: fixture.no }]);
  const scopes = (result: View) => hosts(result).map(({ kind, input }) => [kind, input]);
  for (const result of [suspended, finished, expired, completed, autoBefore, autoSurvivor, autoCancelled]) assert.equal(result.incomplete, false, JSON.stringify(result.trace));
  const oracle = { defaults: state(initial, 'review_defaults'), first: summary(first), second: summary(second), hosts: hosts(both), remaining: hosts(returned), returned: returned.variables.review_return,
    concurrent: reviewWaitingHosts(suspended), finished: reviewWaitingHosts(finished), surviving: reviewWaitingHosts(expired), beforeAccept: expired.variables.review_return, afterAccept: completed.variables.review_return,
    autoBefore: { hosts: scopes(autoBefore) }, autoSurvivor: { hosts: scopes(autoSurvivor), result: autoSurvivor.variables.review_return }, autoCancelled: { hosts: scopes(autoCancelled), result: autoCancelled.variables.review_return } };
  assert.deepEqual(oracle.defaults, reviewDefaults);
  assert.deepEqual(oracle.first, { trace: 'AMNB', ticks: 1, seen: true }); assert.deepEqual(oracle.second, { trace: 'AMNBAMNB', ticks: 2, seen: true });
  assert.deepEqual(oracle.hosts, [{ kind: 'page', input: 'lower', output: 'lower', sent: true }, { kind: 'native', input: 'upper', output: 'upper', sent: true }]);
  assert.deepEqual(oracle.remaining, [oracle.hosts[0]]); assert.equal(oracle.returned, 'upper');
  assert.equal(suspended.stageWaiting, 2); assert.equal(oracle.concurrent.length, 2); assert.equal(oracle.finished.length, 2);
  assert.deepEqual(oracle.finished.map(row => row.finished), ['lower', 'upper']); assert.deepEqual(oracle.surviving, oracle.finished.slice(1));
  assert.equal(oracle.beforeAccept, ''); assert.equal(oracle.afterAccept, 'upper');
  assert.deepEqual(oracle.autoBefore, { hosts: [['page', 'lower'], ['native', 'upper']] });
  assert.deepEqual(oracle.autoSurvivor, { hosts: [['native', 'upper']], result: '' }); assert.deepEqual(oracle.autoCancelled, { hosts: [], result: '' });
  return oracle;
}

let failure: unknown;
try {
  await fs.mkdir(output, { recursive: true });
  for (const directory of new Set([...Object.values(isolated), saves])) await fs.mkdir(directory, { recursive: true });
  Object.assign(process.env, isolated);
  const fixture = reviewComponentsFixture();
  assert.equal(fixture.project.id, 'qa_review_components');
  await fs.writeFile(path.join(output, 'fixture.vns.json'), JSON.stringify(fixture.project, null, 2));
  const oracle = previewOracle(fixture);
  report.preview = oracle;
  const tests = testSource(output, fixture);
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  const built = await buildProject({ project: fixture.project, projectDir: source, sdkRoot: sdk, outputDir: game, development: false });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.equal(built.ok, true, built.log + '\n' + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 180000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' }, onData: text => process.stdout.write(text) });
  await fs.writeFile(path.join(output, 'run.log'), result.log);
  recordFlowNativeResult(report, tests, result, 6);
  const trace = async (name: string) => JSON.parse(await fs.readFile(path.join(output, 'traces', name + '.json'), 'utf8')).values;
  const engine = await trace('engine');
  assert.match(engine.version, /^8\.5\.3(?:\.|$)/);
  for (const [actual, expected] of [[engine.savedir, saves], [engine.appdata, isolated.APPDATA], [engine.temporary, isolated.TEMP]]) assert.equal(path.relative(expected, actual), '');
  const rows = (value: { kind: string; input: string; output: string; sent: boolean; token: number }[]) => value.map(({ kind, input, output, sent }) => ({ kind, input, output, sent }));
  assert.deepEqual((await trace('defaults')).state, oracle.defaults);
  assert.deepEqual(await trace('first-tick'), oracle.first);
  for (const name of ['second-tick', 'after-load-tick', 'after-rollback-tick']) assert.deepEqual(await trace(name), oracle.second);
  for (const name of ['loaded', 'rolled-back']) {
    const restored = await trace(name);
    assert.deepEqual(restored.saved, oracle.first); assert.deepEqual(restored.restored, oracle.first); assert.equal(restored.keys.length, 3);
  }
  assert.deepEqual(rows((await trace('two-hosts')).rows), oracle.hosts);
  const returned = await trace('upper-return');
  assert.deepEqual(rows(returned.rows), oracle.remaining); assert.equal(returned.value, oracle.returned);
  const concurrent = await trace('concurrent-callbacks');
  assert.deepEqual(concurrent.rows, oracle.concurrent); assert.notEqual(concurrent.keys[0][0], concurrent.keys[1][0]); assert.equal(concurrent.keys[0][2], concurrent.keys[1][2]);
  assert.deepEqual((await trace('finished-callbacks')).rows, oracle.finished);
  const expired = await trace('lower-expired'); assert.deepEqual(expired.rows, oracle.surviving); assert.equal(expired.result, oracle.beforeAccept);
  assert.equal((await trace('remaining-host-return')).result, oracle.afterAccept);
  assert.deepEqual(await trace('auto-before'), oracle.autoBefore); assert.deepEqual(await trace('auto-survivor'), oracle.autoSurvivor); assert.deepEqual(await trace('auto-cancelled'), oracle.autoCancelled);
  report.engine = engine; report.crossRuntimeMatch = true; report.status = 'passed';
} catch (error) {
  failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
} finally {
  for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  const cleanupError = await finishFlowNativeVerification(output, game, report, previous.RENPY_PATH_TO_SAVES);
  failure ??= cleanupError;
}
if (failure) throw failure;
