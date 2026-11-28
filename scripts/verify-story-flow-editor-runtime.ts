import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { projectSchema } from '../src/core/model';
import { buildProject, runRenpy } from '../src/runtime/service';
import { isolateRenpySaves } from './lib/renpy-saves';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { storyFlowVoicePath, storyFlowVoiceWav } from '../tests/fixtures/story-flow-editor';

const root = path.resolve('.');
const artifactRoot = path.join(root, 'artifacts/story-passage-cards-2026-11-27');
assert.ok(process.env.VNS_STORY_FLOW_PROJECT, '请指定本轮桌面验收的 saved-project.json。');
const input = await fs.realpath(path.resolve(process.env.VNS_STORY_FLOW_PROJECT!));
const allowed = await fs.realpath(path.join(artifactRoot, 'editor'));
const relative = path.relative(allowed, input);
assert.ok(relative && !path.isAbsolute(relative) && !relative.startsWith('..') && path.basename(input) === 'saved-project.json');
const bytes = await fs.readFile(input);
const project = projectSchema.parse(JSON.parse(bytes.toString('utf8')));
assert.equal(project.id, 'story_flow_editor_fixture');
const output = path.join(artifactRoot, 'runtime', `run-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
const source = path.join(output, 'source'), game = path.join(output, 'game'), sdk = path.join(root, 'resources/runtime');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const words = '灯还亮着，我们走近些。请沿右侧栏杆走。';
const report: Record<string, unknown> = { status: 'running', sourceProject: input, sourceSha256: createHash('sha256').update(bytes).digest('hex'), output };
let failure: unknown;
const tests = `
init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
init python:
    def qa_choose(index):
        button = renpy.get_widget("choice", "vn_native_choice_%d" % index)
        if button is None or renpy.test.testfocus.focus_from_displayable(button) is None:
            raise AssertionError("未找到真实选项按钮")
        center = renpy.test.testfocus.find_position(button, (0.5, 0.5))
        renpy.test.testmouse.click_mouse(1, *center)

testsuite global:
    before testcase:
        $ _test.timeout = 25
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
    teardown:
        exit

testcase edited_dialogue_and_reconnected_branch:
    pause until screen "main_menu"
    click id "vn_main_start" pos (.5, .5)
    pause until "潮声又近了。"
    assert eval vn_current_node == "arrival_open" and vn_current_line == "arrival_narration"
    advance until ${JSON.stringify(words)}
    assert eval vn_current_line == "arrival_voiced" and vn_current_speaker == "keeper"
    assert eval vn_current_voice_log["assetId"] == "harbor_voice"
    screenshot "01-edited-dialogue.png"
    advance until "灯还亮着。"
    assert eval vn_current_line == "arrival_repeat" and vn_current_voice_log is None
    advance until screen "choice"
    assert eval vn_current_node == "choose_route"
    run Function(qa_choose, 1, _update_screens=False)
    pause until "夜船从渡口慢慢驶离。"
    assert eval vn_current_node == "ferry_story" and vn_current_line == "ferry_words"
    run Function(qa_trace, "reconnected", node=vn_current_node, line=vn_current_line)
    screenshot "02-reconnected-branch.png"
    advance until screen "main_menu"

testcase preserved_branch_and_condition:
    pause until screen "main_menu"
    click id "vn_main_start" pos (.5, .5)
    advance until screen "choice"
    run Function(qa_choose, 0, _update_screens=False)
    pause until "屋檐还在滴水。"
    assert eval vn_current_node == "light_story"
    advance until "有人在码头系缆绳。"
    assert eval vn_current_node == "pier_story" and vn_var_tide_level == 7
    advance until "夜船从渡口慢慢驶离。"
    assert eval vn_current_node == "ferry_story"
    run Function(qa_trace, "preserved-branch", node=vn_current_node, tide=vn_var_tide_level)
    advance until screen "main_menu"

testcase preserved_condition_return_route:
    pause until screen "main_menu"
    click id "vn_main_start" pos (.5, .5)
    advance until screen "choice"
    run Function(qa_choose, 0, _update_screens=False)
    pause until "屋檐还在滴水。"
    advance until "有人在码头系缆绳。"
    $ vn_var_tide_level = 0
    advance until "屋檐还在滴水。"
    assert eval vn_current_node == "light_story" and vn_var_tide_level == 0
    run Function(qa_trace, "condition-return", node=vn_current_node, tide=vn_var_tide_level)
    $ vn_var_tide_level = 7
    advance until "夜船从渡口慢慢驶离。"
    assert eval vn_current_node == "ferry_story"
    advance until screen "main_menu"
`;

try {
  await fs.mkdir(path.join(source, path.dirname(storyFlowVoicePath)), { recursive: true });
  await fs.writeFile(path.join(source, storyFlowVoicePath), storyFlowVoiceWav());
  await fs.writeFile(path.join(output, 'fixture.vns.json'), bytes);
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  await isolateRenpySaves(output);
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk });
  await fs.writeFile(path.join(output, 'build.json'), JSON.stringify(built, null, 2));
  assert.equal(built.ok, true, JSON.stringify(built));
  await fs.copyFile(path.join(game, 'game/story.rpy'), path.join(output, 'generated-story.rpy'));
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(output, 'saves'), timeoutMs: 180000,
    env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' }, onData: text => process.stdout.write(text) });
  await fs.writeFile(path.join(output, 'run.log'), result.log);
  recordFlowNativeResult(report, tests, result, 3);
  report.status = 'passed';
} catch (error) {
  failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
} finally {
  const cleanupError = await finishFlowNativeVerification(output, game, report, previousSaves);
  failure ??= cleanupError;
}
if (failure) throw failure;
