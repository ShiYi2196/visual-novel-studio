import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { directGameDataFixture, directGameDataPage } from './lib/direct-game-data-fixture';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeOutput, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

process.env.VNS_ARTIFACT_ROOT = path.resolve('artifacts/direct-game-data-2026-12-07/runtime');
const output = flowRuntimeOutput('game-data'), source = path.join(output, 'source'), game = path.join(output, 'game');
const sdk = 'E:/Tools/renpy-8.5.3-sdk', previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', output, sdk };
let failure: unknown;
try {
  const project = directGameDataFixture();
  const tests = `
init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True

testsuite global:
    before testcase:
        $ _test.timeout = 20
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.fullscreen = False
    teardown:
        exit

testcase direct_data_updates_and_load_restores:
    pause until screen "main_menu"
    assert eval vn_game_data("dialogue") == "" and not vn_game_data("hasSpeaker")
    click id "vn_main_start" pos (.5,.5)
    pause until "直接读取第一句。"
    assert eval vn_game_data("speaker") == "小舟" and vn_game_data("dialogue") == "直接读取第一句。"
    run Function(vn_ui_open_page, "${directGameDataPage}")
    pause until eval "${directGameDataPage}" in vn_ui_open_pages
    assert eval vn_ui_get("qa_words", "text") == "直接读取第一句。" and vn_ui_get("qa_who", "visible")
    run Function(vn_run_blueprint, "qa_read_game_data")
    assert eval vn_var_qa_read_result == "直接读取第一句。"
    screenshot "01-direct-data.png"
    run Function(vn_ui_close_page, "${directGameDataPage}")
    run FileSave("direct-data", confirm=False, slot=True)
    advance until "旁白的第二句。"
    assert eval vn_game_data("speaker") == "" and not vn_game_data("hasSpeaker") and vn_game_data("dialogue") == "旁白的第二句。"
    run Function(vn_run_blueprint, "qa_read_game_data")
    assert eval vn_var_qa_read_result == "旁白的第二句。"
    screenshot "02-narration.png"
    run FileLoad("direct-data", confirm=False, slot=True)
    pause until "直接读取第一句。"
    assert eval vn_game_data("speaker") == "小舟" and vn_game_data("dialogue") == "直接读取第一句。" and vn_var_qa_read_result == "直接读取第一句。"
    screenshot "03-loaded-data.png"
`;
  await fs.mkdir(source, { recursive: true }); await isolateRenpySaves(output);
  await fs.writeFile(path.join(output, 'project.json'), JSON.stringify(project, null, 2));
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics));
  assert.ok(built.ok, built.log); assert.deepEqual(built.diagnostics.filter(issue => issue.severity === 'error'), []);
  await fs.writeFile(path.join(game, 'game/zz_direct_data.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 120000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' }, onData: text => process.stdout.write(text) });
  await fs.writeFile(path.join(output, 'native.log'), result.log);
  recordFlowNativeResult(report, tests, result, 1); report.status = 'passed';
} catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
finally { const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves); failure ??= cleanup; }
if (failure) throw failure;
