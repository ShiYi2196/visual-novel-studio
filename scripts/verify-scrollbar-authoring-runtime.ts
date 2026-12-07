import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { buildProject, runRenpy } from '../src/runtime/service';
import { preserveRenpyScreenshots } from './lib/text-typography';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { isolateRenpySaves } from './lib/renpy-saves';
import { scrollbarFixture, scrollbarIds } from './lib/scrollbar-authoring-fixture';

const output = path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/flow-and-investigation-2026-12-03', `scrollbar-native-${randomUUID()}`);
const source = path.join(output, 'source'), game = path.join(output, 'game');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const beforeSaves = process.env.RENPY_PATH_TO_SAVES;
const tests = `
init -999 python:
    import renpy as _engine
    _engine.safe_mode_checked = True

init python:
    def qa_scroll_viewport():
        return renpy.get_widget("flowchart", "vn_component_${scrollbarIds.flow}_viewport", base=True)

    def qa_scroll_bar(name):
        return renpy.get_widget("flowchart", "vn_builtin_qa_scroll_" + name, base=True)

testsuite global:
    before testcase:
        $ _test.timeout = 20.0
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.transitions = 0
    teardown:
        exit

testcase linked_scrollbars:
    pause until screen "main_menu"
    $ print("VNS_SCROLLBAR_RENPY_VERSION=" + ".".join(map(str, _engine.version_tuple[:3])), flush=True)
    assert eval tuple(_engine.version_tuple[:3]) == (8, 5, 3)
    run ShowMenu("flowchart")
    pause .5
    assert eval qa_scroll_bar("horizontal").adjustment is qa_scroll_viewport().xadjustment
    assert eval qa_scroll_bar("vertical").adjustment is qa_scroll_viewport().yadjustment
    $ print("VNS_SCROLLBAR_GEOMETRY=" + repr([(name, qa_scroll_bar(name).width, qa_scroll_bar(name).height, qa_scroll_bar(name).thumb_dim, qa_scroll_bar(name).adjustment.page, qa_scroll_bar(name).adjustment.range, qa_scroll_bar(name).style.fore_gutter, qa_scroll_bar(name).style.aft_gutter) for name in ("horizontal", "vertical", "empty")]), flush=True)
    screenshot "linked-scrollbars-initial.png"
    assert eval qa_scroll_bar("horizontal").thumb_dim == int(qa_scroll_bar("horizontal").width * qa_scroll_viewport().xadjustment.page // (qa_scroll_viewport().xadjustment.page + qa_scroll_viewport().xadjustment.range))
    assert eval qa_scroll_bar("vertical").thumb_dim == int(qa_scroll_bar("vertical").height * qa_scroll_viewport().yadjustment.page // (qa_scroll_viewport().yadjustment.page + qa_scroll_viewport().yadjustment.range))
    assert eval qa_scroll_bar("empty").thumb_dim == qa_scroll_bar("empty").width and not qa_scroll_bar("empty").focusable
    $ old_thumb = qa_scroll_bar("horizontal").thumb_dim
    $ vn_ui_set("${scrollbarIds.flow}", "width", .45)
    pause .2
    $ print("VNS_SCROLLBAR_RESIZED=" + repr((old_thumb, qa_scroll_bar("horizontal").thumb_dim, qa_scroll_viewport().xadjustment.page, qa_scroll_viewport().xadjustment.range, vn_ui_get("${scrollbarIds.flow}", "width"), qa_scroll_bar("horizontal").value.measurement, qa_scroll_bar("horizontal").adjustment is qa_scroll_viewport().xadjustment)), flush=True)
    screenshot "linked-scrollbars-resized.png"
    assert eval qa_scroll_bar("horizontal").thumb_dim < old_thumb and qa_scroll_bar("horizontal").thumb_dim == int(qa_scroll_bar("horizontal").width * qa_scroll_viewport().xadjustment.page // (qa_scroll_viewport().xadjustment.page + qa_scroll_viewport().xadjustment.range))
    assert eval qa_scroll_bar("horizontal").value.periodic(0) is None
    drag id "vn_builtin_qa_scroll_horizontal" pos (.05, .5) to id "vn_builtin_qa_scroll_horizontal" pos (.95, .5) steps 20
    assert eval qa_scroll_viewport().xadjustment.value >= qa_scroll_viewport().xadjustment.range * .8 > 0
    drag id "vn_builtin_qa_scroll_vertical" pos (.5, .05) to id "vn_builtin_qa_scroll_vertical" pos (.5, .95) steps 20
    assert eval qa_scroll_viewport().yadjustment.value >= qa_scroll_viewport().yadjustment.range * .8 > 0
    screenshot "linked-scrollbars-native.png"
    run Return()
`;

let failure: unknown;
const expectedAssertions = tests.split('\n').filter(line => /^\s+assert\s/.test(line)).length;
const report: Record<string, unknown> = { status: 'running', sdk, expectedAssertions };
try {
  await fs.mkdir(source, { recursive: true });
  const savedir = await isolateRenpySaves(output);
  const built = await buildProject({ project: scrollbarFixture('独立滚动条验收', true), projectDir: source, outputDir: game, sdkRoot: sdk });
  assert.ok(built.ok, JSON.stringify(built));
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir, timeoutMs: 90000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
  await fs.writeFile(path.join(output, 'run.log'), result.log);
  report.code = result.code;
  const version = result.log.match(/VNS_SCROLLBAR_RENPY_VERSION=(\d+\.\d+\.\d+)/)?.[1];
  const cases = result.log.match(/Test cases\s*:\s*(\d+)\s*\|\s*(\d+) passed/);
  const assertions = result.log.match(/Assertions\s*:\s*(\d+)/)?.[1];
  report.renpyVersion = version ?? null;
  report.cases = cases ? Number(cases[1]) : null;
  report.passedCases = cases ? Number(cases[2]) : null;
  report.assertions = assertions === undefined ? null : Number(assertions);
  assert.equal(result.code, 0, result.log.slice(-8000));
  assert.equal(report.renpyVersion, '8.5.3');
  assert.equal(report.cases, 1);
  assert.equal(report.passedCases, 1);
  assert.equal(report.assertions, expectedAssertions);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = String(error); failure = error;
} finally {
  try {
    await preserveRenpyScreenshots(game, path.join(output, 'screenshots'));
    for (const name of ['errors.txt', 'traceback.txt', 'log.txt']) {
      const file = path.join(game, name);
      if (await fs.stat(file).then(info => info.isFile()).catch(() => false)) await fs.copyFile(file, path.join(output, name));
    }
  } catch (error) { failure ??= error; report.status = 'failed'; report.preservationError = String(error); }
  if (beforeSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES;
  else process.env.RENPY_PATH_TO_SAVES = beforeSaves;
  try {
    const cleanup = await cleanVerificationDirectories(output, ['source', 'game', 'renpy-saves']);
    report.cleanup = cleanup;
    if (cleanup.errors.length) throw new Error('滚动条原生隔离目录未清理完成。');
  } catch (error) { failure ??= error; report.status = 'failed'; report.cleanupError = String(error); }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(output);
}
if (failure) throw failure;
