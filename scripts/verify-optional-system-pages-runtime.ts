import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createAuthoringProject, projectSchema } from '../src/core/model';
import { addGameRuntimeBuiltin, addGameRuntimeObject } from '../src/core/game-runtime';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

const sdk = path.resolve('E:/Tools/renpy-8.5.3-sdk'), family = path.resolve('artifacts/optional-system-pages-2026-12-04/runtime');
await fs.mkdir(family, { recursive: true });
const output = await fs.mkdtemp(path.join(family, 'pages-'));
const game = path.join(output, 'game'), source = path.join(output, 'source'), previous = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', sdk, output };
let failure: unknown;
try {
  await fs.mkdir(source); await isolateRenpySaves(output);
  const project = createAuthoringProject('精简系统页面');
  project.characters.push({ id: 'qa_voice_actor', name: '阿岚', color: '#FFFFFF', expressions: [] });
  project.variables.push({ id: 'qa_voice_parameter', name: '阿岚配音音量', type: 'number', initial: .65, persistent: false });
  const voice = addGameRuntimeObject(project, '角色声音');
  addGameRuntimeBuiltin(project, voice.id, 'characterVolumeList').builtin!.entries!.push({ id: 'qa_voice_row', characterId: 'qa_voice_actor', binding: { source: 'parameter', parameterId: 'qa_voice_parameter' } });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [{ id: 'page_test', text: '清理后仍能正常使用菜单。', actions: [] }];
  const start = project.ui.components.find(component => component.page === 'main' && component.action === 'start')!;
  const character = project.characters[0]; assert.ok(character);
  const native = `
init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True

label qa_optional_input:
    $ qa_optional_answer = renpy.input("输入测试名字", default="", length=32)
    "输入完成。"
    return

testsuite global:
    before testcase:
        $ _test.timeout = 20
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.fullscreen = False
        $ preferences.text_cps = 0
    teardown:
        exit

testcase menus_and_voice_without_optional_pages:
    pause until screen "main_menu"
    assert eval not renpy.has_screen("pause_menu") and not renpy.has_screen("voice_settings") and not renpy.has_screen("staff_roll")
    assert eval renpy.has_screen("input")
    click id "vn_component_${start.id}" pos (.5,.5)
    pause until "清理后仍能正常使用菜单。"
    keysym "K_ESCAPE"
    pause until screen "save"
    assert eval renpy.get_screen("save") is not None
    screenshot "01-direct-save.png"
    keysym "K_ESCAPE"
    pause until "清理后仍能正常使用菜单。"
    run Function(vn_preference_set, "characterVolume", .42, "${character.id}")
    assert eval abs(GetCharacterVolume(vn_voice_tags["${character.id}"]) - .42) < .000001
    run ShowMenu("preferences")
    pause until screen "preferences"
    assert eval renpy.get_screen("preferences") is not None
    screenshot "02-settings.png"

testcase ordinary_keyboard_input_remains:
    run MainMenu(confirm=False)
    pause until screen "main_menu"
    run Start("qa_optional_input")
    pause until screen "input"
    type "hello" id "input"
    screenshot "03-keyboard-input.png"
    keysym "K_RETURN"
    pause until "输入完成。"
    assert eval qa_optional_answer == "hello"
`;
  await fs.writeFile(path.join(output, 'testcases.rpy'), native);
  const built = await buildProject({ project: projectSchema.parse(project), projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log);
  await fs.writeFile(path.join(game, 'game/zz_check_optional_pages.rpy'), native);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 120000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
  await fs.writeFile(path.join(output, 'native.log'), result.log);
  recordFlowNativeResult(report, native, result, 2); report.status = 'passed';
} catch (error) { failure = error; report.status = 'failed'; report.error = String(error); }
finally { const cleanup = await finishFlowNativeVerification(output, game, report, previous); failure ??= cleanup; }
console.log(JSON.stringify({ output, status: report.status }));
if (failure) throw failure;
