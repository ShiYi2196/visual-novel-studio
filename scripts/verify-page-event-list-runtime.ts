import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { buildProject, runRenpy } from '../src/runtime/service';
import { pageEventListFixture, pageEventListPage, writePageEventListAssets } from './lib/page-event-list-fixture';
import { finishFlowNativeVerification, flowRuntimeOutput, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

assert.ok(!process.env.VNS_INSTALLED_EXE);
process.env.VNS_ARTIFACT_ROOT = path.resolve('artifacts/page-event-list-2026-12-07/runtime');
const output = flowRuntimeOutput('page-event-list'), game = path.join(output, 'game'), source = path.join(output, 'source');
const sdk = 'E:/Tools/renpy-8.5.3-sdk', previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', output, sdk };
let failure: unknown;
try {
  const project = pageEventListFixture('页面事件列表原生验收');
  await isolateRenpySaves(output); await writePageEventListAssets(source, project);
  const testcases = `init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True

testsuite global:
    before testcase:
        $ _test.timeout = 22
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.fullscreen = False
    after testcase:
        if eval not main_menu:
            run MainMenu(confirm=False)
        pause until screen "main_menu"
    teardown:
        exit

testcase list_authored_audio_branch_and_closed_event:
    pause until screen "main_menu"
    run Start()
    pause until screen "say"
    run Function(vn_ui_open_page, "${pageEventListPage}")
    pause until eval vn_parameter_get("qa_event_count") == 11
    assert eval "${pageEventListPage}" in vn_ui_open_pages
    pause until eval renpy.music.get_playing(channel="music") is not None
    pause until eval (renpy.music.get_pos(channel="music") or 0) > 0
    assert eval renpy.music.get_pos(channel="music") > 0
    screenshot "01-page-show-audio.png"
    run Function(vn_ui_close_page, "${pageEventListPage}")
    pause until eval "${pageEventListPage}" not in vn_ui_open_pages
    assert eval vn_parameter_get("qa_event_count") == 99
    run Function(vn_parameter_set, "qa_event_allowed", False)
    run Function(vn_ui_open_page, "${pageEventListPage}")
    pause until eval vn_parameter_get("qa_event_count") == 22
    assert eval "${pageEventListPage}" in vn_ui_open_pages
    screenshot "02-false-branch.png"

testcase list_authored_events_restore_without_replaying_show:
    pause until screen "main_menu"
    run Start()
    pause until screen "say"
    run Function(vn_ui_open_page, "${pageEventListPage}")
    pause until eval vn_parameter_get("qa_event_count") == 11
    run Function(vn_parameter_set, "qa_event_count", 37)
    run FileSave("qa-events", confirm=False, slot=True)
    pause until eval renpy.can_load("qa-events")
    assert eval vn_parameter_get("qa_event_count") == 37
    run Function(vn_parameter_set, "qa_event_count", 44)
    run FileLoad("qa-events", confirm=False, slot=True)
    pause until eval vn_parameter_get("qa_event_count") == 37
    assert eval "${pageEventListPage}" in vn_ui_open_pages
    pause until eval renpy.music.get_playing(channel="music") is not None
    pause until eval (renpy.music.get_pos(channel="music") or 0) > 0
    assert eval vn_parameter_get("qa_event_count") == 37
    screenshot "03-loaded-page-events.png"
    run Function(vn_ui_close_page, "${pageEventListPage}")
    pause until eval vn_parameter_get("qa_event_count") == 99
    assert eval "${pageEventListPage}" not in vn_ui_open_pages
`;
  await fs.writeFile(path.join(output, 'project.json'), JSON.stringify(project, null, 2));
  await fs.writeFile(path.join(output, 'testcases.rpy'), testcases);
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log + '\n' + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(game, 'game/zz_page_event_list.rpy'), testcases);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 120000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' }, onData: text => process.stdout.write(text) });
  await fs.writeFile(path.join(output, 'native.log'), result.log);
  recordFlowNativeResult(report, testcases, result, 2);
  report.status = 'passed';
} catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
finally { const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves); failure ??= cleanup; }
if (failure) throw failure;
