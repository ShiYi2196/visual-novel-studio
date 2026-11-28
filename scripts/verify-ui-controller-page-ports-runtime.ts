import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { validateProject } from '../src/core/validate';
import { pythonLiteral as py } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';
import { createUiControllerPagePortsFixture, pagePortQa } from './lib/ui-controller-page-ports-fixture';

const evidenceRoot = path.resolve('artifacts/ui-controller-reuse-2026-11-26');
const output = path.join(evidenceRoot, 'page-ports-runtime-' + randomUUID().slice(0, 12));
const source = path.join(output, 'source'), game = path.join(output, 'game'), saves = path.join(output, 'saves');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const previousEnvironment = Object.fromEntries(['TEMP', 'TMP', 'RENPY_PATH_TO_SAVES'].map(key => [key, process.env[key]]));
const report: Record<string, unknown> = { status: 'running', sdk };
const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const screenshots = ['01-concurrent-same-ports.png', '02-reopened-after-completion.png', '03-reopened-after-cancel.png'];

function nativeSource(fixture: ReturnType<typeof createUiControllerPagePortsFixture>) {
  const { first, other } = fixture, { port, firstTitle, otherTitle, reopenTitle, lastTitle, finished, firstEdit, cancelledEdit } = pagePortQa;
  const firstPage = py(first.page.id), otherPage = py(other.page.id);
  const widget = (id: string, suffix = '') => py('vn_component_' + id + suffix);
  const edit = (id: string, value: string) => `    click id ${widget(id, '_edit')} pos (0.5, 0.5)
    type ${py(value)} id ${widget(id)}
    keysym "K_RETURN" id ${widget(id)}`;
  return `${flowRuntimeTraceSource(output)}
${renderedScreenTextHelper}
init -999 python:
    import renpy as qa_port_engine
    qa_port_engine.safe_mode_checked = True

default qa_first_key = None
default qa_other_key = None
default qa_cancel_key = None
default qa_last_key = None
default qa_first_value = None
default qa_port_cleanup = None

init python:
    def qa_port_record(page):
        return vn_ui_interface_records.get(vn_ui_controller_page_key(page)) or {}

    def qa_port_targets(page, title, progress, visible, words, fraction, enabled):
        record = qa_port_record(page)
        if record.get("inputs") != {${py(port.title)}: words, ${py(port.fraction)}: fraction, ${py(port.visibility)}: enabled}:
            return False
        rendered = vns_test_rendered_texts("vn_blueprint_pages")
        return (rendered.count(words) == 1 and "不应显示的标题占位" not in rendered and
                vn_ui_get(title, "text") == words and abs(vn_ui_get(progress, "value") - fraction) < .0001 and
                vn_ui_get(visible, "visible") is enabled)

    def qa_port_input_is_readonly(component, source):
        try:
            vn_ui_set(component, "text", "不能窜改", "source" if source else "override")
        except Exception as error:
            return "跟随本次打开的页面输入" in str(error) and "text" not in vn_ui_overrides.get(component, {})
        return False

    def qa_port_outputs(page):
        outputs = qa_port_record(page).get("outputs", {})
        return [outputs.get(name) for name in (${py(port.number)}, ${py(port.flag)}, ${py(port.text)})]

    def qa_port_cleanup_snapshot():
        pages = (${firstPage}, ${otherPage})
        closed = ((qa_first_key, ${py(first.ids.flag)}), (qa_other_key, ${py(other.ids.flag)}), (qa_cancel_key, ${py(first.ids.flag)}), (qa_last_key, ${py(first.ids.flag)}))
        keys = [key for key, _ in closed if key is not None]
        tokens = {key[2] for key in keys}
        owned = dict(
            open_pages=[page for page in vn_ui_open_pages if page in pages],
            ordered_pages=[page for page in vn_ui_page_order if page in pages],
            sessions=[page for page in vn_ui_page_sessions if page in pages],
            results=[page for page in vn_ui_page_results if page in pages],
            completions=[str(token) for token, result in vn_ui_page_completions.items() if token in tokens or result.get("page") in pages],
            interfaces=[str(key) for key, record in vn_ui_interface_records.items() if key in keys or record.get("page") in pages],
            recovery=[str(key) for key in vn_ui_interface_recovery if key[1] in pages],
            state=[str(key) for key, record in vn_ui_state_records.items() if key in keys or record.get("page") in pages],
            current_keys=[str(key) for page in pages if (key := vn_ui_controller_page_key(page)) is not None],
            accepted_callbacks=[str(key) for key, component in closed if vn_ui_control_output_current(component, key)],
        )
        return dict(owned=owned, closed_keys=[str(key) for key in keys], distinct_keys=len(set(keys)),
            remaining_sessions=list(vn_ui_page_sessions), remaining_interfaces=[str(key) for key in vn_ui_interface_records], failures=vn_ui_lifecycle_failures)

testsuite global:
    before testcase:
        $ _test.timeout = 22
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.transitions = 0
        $ preferences.afm_enable = False
        $ qa_trace("process", pid=qa_trace_os.getpid(), savedir=config.savedir, engine=renpy.version_string)
    teardown:
        exit

testcase controller_page_port_instances_and_lifetime:
    pause until screen "main_menu"
    assert eval (qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${py(saves)}))
    click id "vn_main_start" pos (0.5, 0.5)
    pause until eval (${firstPage} in vn_ui_open_pages and ${py(firstTitle)} in vns_test_rendered_texts("vn_blueprint_pages"))
    $ qa_first_key = vn_ui_controller_page_key(${firstPage})
    assert eval (qa_first_key is not None and qa_port_targets(${firstPage}, ${py(first.ids.title)}, ${py(first.ids.progress)}, ${py(first.ids.visible)}, ${py(firstTitle)}, .32, True))
    assert eval (vns_test_rendered_texts("vn_blueprint_pages").count(${py(pagePortQa.firstOnly)}) == 1)
    assert eval (qa_port_outputs(${firstPage}) == [.20, False, ""])
    assert eval (qa_port_input_is_readonly(${py(first.ids.title)}, False) and qa_port_input_is_readonly(${py(first.ids.title)}, True))
    assert eval (qa_port_targets(${firstPage}, ${py(first.ids.title)}, ${py(first.ids.progress)}, ${py(first.ids.visible)}, ${py(firstTitle)}, .32, True))
    click id ${widget(first.ids.number)} pos (0.72, 0.5)
    click id ${widget(first.ids.flag, '_toggle')} pos (0.5, 0.5)
${edit(first.ids.text, firstEdit)}
    $ qa_first_value = qa_port_outputs(${firstPage})[0]
    assert eval (.5 < qa_first_value < .9 and qa_port_outputs(${firstPage}) == [qa_first_value, True, ${py(firstEdit)}])
    assert eval (not vn_ui_get(${py(first.ids.text)}, "focused") and vn_parameter_get(${py(port.text)}) == ${py(pagePortQa.localValue)})
    click id ${widget(first.ids.other)} pos (0.5, 0.5)
    pause until eval (${otherPage} in vn_ui_open_pages and ${py(otherTitle)} in vns_test_rendered_texts("vn_blueprint_pages"))
    $ qa_other_key = vn_ui_controller_page_key(${otherPage})
    assert eval (vn_ui_controller_page_key(${firstPage}) == qa_first_key and qa_other_key not in (None, qa_first_key))
    assert eval (qa_port_targets(${firstPage}, ${py(first.ids.title)}, ${py(first.ids.progress)}, ${py(first.ids.visible)}, ${py(firstTitle)}, .32, True) and qa_port_targets(${otherPage}, ${py(other.ids.title)}, ${py(other.ids.progress)}, ${py(other.ids.visible)}, ${py(otherTitle)}, .71, False))
    assert eval (qa_port_outputs(${firstPage}) == [qa_first_value, True, ${py(firstEdit)}] and qa_port_outputs(${otherPage}) == [.43, True, "OTHER_DEFAULT"])
    click id ${widget(other.ids.flag, '_toggle')} pos (0.5, 0.5)
    assert eval (qa_port_outputs(${otherPage}) == [.43, False, "OTHER_DEFAULT"] and qa_port_outputs(${firstPage}) == [qa_first_value, True, ${py(firstEdit)}])
    $ qa_trace("concurrent", first_key=str(qa_first_key), other_key=str(vn_ui_controller_page_key(${otherPage})), first=qa_port_record(${firstPage})["inputs"], other=qa_port_record(${otherPage})["inputs"], first_outputs=qa_port_outputs(${firstPage}), other_outputs=qa_port_outputs(${otherPage}))
    screenshot ${py(screenshots[0])}
    click id ${widget(other.ids.complete)} pos (0.5, 0.5)
    pause until eval (${otherPage} not in vn_ui_open_pages and vn_var_other_reason == "completed")
    assert eval (vn_var_other_number == .43 and vn_var_other_flag is False and vn_var_other_text == "OTHER_DEFAULT")
    assert eval (qa_port_outputs(${firstPage}) == [qa_first_value, True, ${py(firstEdit)}] and not any(record["page"] == ${otherPage} for record in vn_ui_interface_records.values()))
    click id ${widget(first.ids.complete)} pos (0.5, 0.5)
    pause until eval (${py(reopenTitle)} in vns_test_rendered_texts("vn_blueprint_pages"))
    $ qa_cancel_key = vn_ui_controller_page_key(${firstPage})
    assert eval (qa_cancel_key not in (None, qa_first_key) and qa_first_key not in vn_ui_interface_records)
    assert eval (vn_var_first_reason == "completed" and vn_var_first_number == qa_first_value and vn_var_first_flag is True and vn_var_first_text == ${py(firstEdit)})
    assert eval (qa_port_targets(${firstPage}, ${py(first.ids.title)}, ${py(first.ids.progress)}, ${py(first.ids.visible)}, ${py(reopenTitle)}, .95, False) and qa_port_outputs(${firstPage}) == [.20, False, ""])
    assert eval (${py(pagePortQa.firstOnly)} not in vns_test_rendered_texts("vn_blueprint_pages"))
    run Function(vn_ui_control_set, ${py(first.ids.flag)}, True, qa_first_key)
    assert eval (qa_port_outputs(${firstPage}) == [.20, False, ""])
    screenshot ${py(screenshots[1])}
    click id ${widget(first.ids.flag, '_toggle')} pos (0.5, 0.5)
${edit(first.ids.text, cancelledEdit)}
    assert eval (qa_port_outputs(${firstPage}) == [.20, True, ${py(cancelledEdit)}])
    click id ${widget(first.ids.cancel)} pos (0.5, 0.5)
    pause until eval (${py(lastTitle)} in vns_test_rendered_texts("vn_blueprint_pages"))
    $ qa_last_key = vn_ui_controller_page_key(${firstPage})
    assert eval (qa_cancel_key not in vn_ui_interface_records and qa_last_key not in (None, qa_first_key, qa_cancel_key))
    assert eval (vn_var_cancel_reason == "cancelled" and vn_var_cancel_number == .20 and vn_var_cancel_flag is False and vn_var_cancel_text == "")
    run Function(vn_ui_control_set, ${py(first.ids.flag)}, True, qa_cancel_key)
    assert eval (qa_port_targets(${firstPage}, ${py(first.ids.title)}, ${py(first.ids.progress)}, ${py(first.ids.visible)}, ${py(lastTitle)}, 0, False) and qa_port_outputs(${firstPage}) == [.20, False, ""])
    assert eval (persistent.vn_var_${port.text} == ${py(pagePortQa.localValue)} and not any(key in persistent.__dict__ for key in (${py(port.number)}, ${py(port.flag)}, ${py(port.text)}, "vn_ui_interface_records")))
    screenshot ${py(screenshots[2])}
    click id ${widget(first.ids.complete)} pos (0.5, 0.5)
    pause until ${py(finished)}
    assert eval (vn_var_last_reason == "completed" and vn_var_last_number == .20 and vn_var_last_flag is False and vn_var_last_text == "")
    run Function(vn_ui_control_set, ${py(first.ids.flag)}, True, qa_last_key)
    run Function(vn_ui_control_set, ${py(other.ids.flag)}, True, qa_other_key)
    $ qa_port_cleanup = qa_port_cleanup_snapshot()
    $ qa_trace("completion", completed=[vn_var_first_number, vn_var_first_flag, vn_var_first_text], cancelled=[vn_var_cancel_number, vn_var_cancel_flag, vn_var_cancel_text], reopened=[vn_var_last_number, vn_var_last_flag, vn_var_last_text], player_value=vn_parameter_get(${py(port.text)}), cleanup=qa_port_cleanup)
    assert eval (qa_port_cleanup["distinct_keys"] == 4 and not any(qa_port_cleanup["owned"].values()) and not qa_port_cleanup["failures"])
`;
}

let failure: unknown;
await fs.mkdir(evidenceRoot, { recursive: true });
await fs.mkdir(output);
try {
  for (const directory of [source, saves]) await fs.mkdir(directory);
  process.env.TEMP = source; process.env.TMP = source;
  await isolateRenpySaves(output);
  const fixture = createUiControllerPagePortsFixture(), project = fixture.project;
  const baseline = structuredClone(project);
  const projectText = JSON.stringify(project, null, 2);
  await fs.writeFile(path.join(source, 'project.vns.json'), projectText);
  await fs.writeFile(path.join(output, 'fixture.project.json'), projectText);
  report.fixture = { sha256: digest(projectText), version: project.schemaVersion, first: fixture.first.page.id, other: fixture.other.page.id };
  const errors = validateProject(project).filter(issue => issue.severity === 'error');
  assert.deepEqual(errors, []);
  const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  const tests = nativeSource(fixture);
  await fs.writeFile(path.join(game, 'game', 'testcases.rpy'), tests);
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  const native = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 150_000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'runtime.log'), native.log);
  recordFlowNativeResult(report, tests, native, 1);
  const trace = async (name: string) => JSON.parse(await fs.readFile(path.join(output, 'traces', name + '.json'), 'utf8')).values;
  const processTrace = await trace('process') as { pid: number; savedir: string; engine: string };
  assert.ok(Number.isSafeInteger(processTrace.pid) && processTrace.pid > 0);
  assert.match(processTrace.engine, /8\.5\.3/);
  assert.equal(path.relative(saves, processTrace.savedir), '');
  report.process = processTrace;
  report.concurrent = await trace('concurrent');
  report.completion = await trace('completion');
  const pictures = path.join(output, 'screenshots');
  await preserveRenpyScreenshots(game, pictures);
  report.screenshotHashes = await Promise.all(screenshots.map(async name => {
    const file = await findScreenshot(pictures, name);
    assert.ok(file, `未生成原生截图：${name}`);
    return { path: path.relative(output, file), sha256: digest(await fs.readFile(file)) };
  }));
  assert.deepEqual(project, baseline);
  assert.equal(digest(await fs.readFile(path.join(source, 'project.vns.json'))), digest(projectText));
  report.status = 'passed';
} catch (error) {
  failure = error;
  report.status = 'failed';
  report.error = error instanceof Error ? error.stack : String(error);
} finally {
  for (const [key, value] of Object.entries(previousEnvironment)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  const finishFailure = await finishFlowNativeVerification(output, game, report, previousEnvironment.RENPY_PATH_TO_SAVES);
  failure ??= finishFailure;
}
if (failure) throw failure;
