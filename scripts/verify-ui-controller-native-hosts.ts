import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createProject, type UiComponent } from '../src/core/model';
import type { UiControllerRoute } from '../src/core/ui-controller-schema';
import { buildProject, runRenpy } from '../src/runtime/service';
import { recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { preserveRenpyScreenshots } from './lib/text-typography';
import { createUiPageControllerRunDirectory } from './lib/ui-page-controller-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch } = await createUiPageControllerRunDirectory('native-hosts');
const game = path.join(scratch, 'game'), saves = path.join(scratch, 'saves');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const report: Record<string, unknown> = { status: 'running' };
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const part = (id: string, page: UiComponent['page'], kind: UiComponent['kind'], fields: Partial<UiComponent> = {}): UiComponent =>
  ({ id, page, kind, text: '', x: .05, y: .12, width: .5, height: .18, ...fields });
const route = (page: UiComponent['page'], ...routes: UiControllerRoute[]) =>
  part('router_' + page.toLowerCase(), page, 'panel', { objectRoot: true, controller: { version: 1, routes } });

const project = createProject('确认、键盘与章节接管'); project.schemaVersion = 14;
project.width = 1280; project.height = 720;
project.ui.components = [
  part('prompt', 'messageBox', 'text'), part('accept', 'messageBox', 'button', { text: '采用这项', y: .68 }),
  route('messageBox', { kind: 'text', targetId: 'prompt', binding: 'confirmation' }, { kind: 'action', targetId: 'accept', action: 'confirmYes' }),
  part('keys', 'keyboard', 'panel', { width: .65, height: .52 }), route('keyboard', { kind: 'view', targetId: 'keys', view: 'keyboard' }),
  part('chapter_words', 'chapterTitle', 'panel', { width: .68, height: .5 }), route('chapterTitle', { kind: 'view', targetId: 'chapter_words', view: 'chapterTitle' }),
  part('region', 'say', 'panel', { objectRoot: true, x: .125, y: .0625, width: .5, height: .5 }), route('say', { kind: 'stage', targetId: 'region' }),
];

const probe = `${renderedScreenTextHelper}
label qa_controller_native_hosts:
    call screen confirm("接管后的提示", Return(True), Return(False))
    $ qa_accepted = _return
    call screen confirm("保留原生取消", Return(True), Return(False))
    $ qa_cancelled = _return
    call screen confirm("按键取消", Return(True), Return(False))
    $ qa_escaped = _return
    $ qa_old_answer = vn_minigame_answer
    $ qa_input_result = renpy.input("输入两次字母", default="a", allow="ab", exclude="b", length=3)
    call screen vn_chapter_title("控制器章节", "副标题只显示一次", effect="none", duration=4.0)
    "已回到剧情。"
    return

testsuite global:
    before testcase:
        $ _test.timeout = 20
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.transitions = 0
    teardown:
        exit

testcase routed_native_hosts_preserve_the_engine_context:
    pause until screen "main_menu"
    run Start()
    pause until screen "say"
    assert eval (vn_stage_viewport_active() and [vn_ui_layout_observe("region", field) for field in ("screenX", "screenY", "screenWidth", "screenHeight")] == [160, 45, 640, 360])
    run Jump("qa_controller_native_hosts")
    pause until screen "confirm"
    assert eval (vns_test_rendered_texts("confirm").count("接管后的提示") == 1 and renpy.get_widget("confirm", "vn_component_prompt_text") is not None)
    assert eval (renpy.get_widget("confirm", "vn_confirm_yes") is None and renpy.get_widget("confirm", "vn_confirm_no") is not None)
    screenshot "01-confirm.png"
    click id "vn_component_accept" pos (0.5, 0.5)
    pause until eval (renpy.get_screen("confirm") and renpy.get_screen("confirm").scope["message"] == "保留原生取消")
    assert eval (qa_accepted is True)
    click id "vn_confirm_no" pos (0.5, 0.5)
    pause until eval (renpy.get_screen("confirm") and renpy.get_screen("confirm").scope["message"] == "按键取消")
    assert eval (qa_cancelled is False)
    keysym "K_ESCAPE"
    pause until screen "input"
    assert eval (qa_escaped is False and renpy.get_widget("input", "input").content == "a" and renpy.get_widget("input", "vn_minigame_input") is None)
    click "b"
    assert eval (renpy.get_widget("input", "input").content == "a")
    click "a"
    click "a"
    click "a"
    assert eval (renpy.get_widget("input", "input").content == "aaa")
    click "退格"
    assert eval (renpy.get_widget("input", "input").content == "aa" and vn_minigame_answer == qa_old_answer)
    screenshot "02-keyboard.png"
    keysym "K_RETURN"
    pause until screen "vn_chapter_title"
    assert eval (qa_input_result == "aa")
    assert eval (vns_test_rendered_texts("vn_chapter_title").count("控制器章节") == 1 and vns_test_rendered_texts("vn_chapter_title").count("副标题只显示一次") == 1)
    screenshot "03-chapter.png"
    pause until "已回到剧情。"
    assert eval (not renpy.get_screen("vn_chapter_title"))
`;

let failure: unknown;
try {
  await isolateRenpySaves(scratch);
  await fs.writeFile(path.join(output, 'project.vns.json'), JSON.stringify(project, null, 2));
  const built = await buildProject({ project, projectDir: scratch, outputDir: game, sdkRoot: sdk, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics));
  assert.ok(built.ok, JSON.stringify(built.diagnostics) + '\n' + built.log);
  await fs.writeFile(path.join(output, 'testcases.rpy'), probe);
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), probe);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 100000 });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  recordFlowNativeResult(report, probe, result, 1);
} catch (error) { failure = error; }
finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  try {
    await preserveRenpyScreenshots(game, path.join(output, 'screenshots'));
    const cleanup = await cleanVerificationDirectories(output, ['scratch']); report.cleanup = cleanup;
    assert.deepEqual(cleanup.errors, []);
  } catch (error) { failure ??= error; }
  report.status = failure ? 'failed' : 'passed';
  if (failure) report.error = String(failure);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
if (failure) throw failure;
