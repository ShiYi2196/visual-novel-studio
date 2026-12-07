import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { buildProject, runRenpy } from '../src/runtime/service';
import { lineStoryFixture } from '../tests/fixtures/line-story-cue';
import { isolateRenpySaves } from './lib/renpy-saves';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const sdk = process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk';
const root = path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/creator-backlog-2026-12-01', 'line-story-cue', randomUUID());
const source = path.join(root, 'source'), game = path.join(root, 'game');
const { project } = lineStoryFixture();
const saved = process.env.RENPY_PATH_TO_SAVES;
const screenshot = (name: string) => JSON.stringify(path.join(root, name + '.png').replaceAll('\\', '/'));
const cases = `testsuite global:
    before testcase:
        $ _test.timeout = 15.0
        $ preferences.text_cps = 0
    after testcase:
        if eval not main_menu:
            run MainMenu(confirm=False)
        pause until screen "main_menu"
    teardown:
        exit

testcase story_cue_condition_choice_game:
    pause until screen "main_menu"
    click id "vn_main_start" pos (0.5, 0.5)
    pause until screen "choice"
    assert eval (vn_current_node == "pick" and vn_current_line is None and vn_line_dialogue is None)
    assert eval (vn_parameter_get("score") == 7)
    pause 0.35
    assert eval (vn_current_node == "pick" and vn_parameter_get("score") == 7)
    $ renpy.screenshot(${screenshot('01-choice')})
    click id "vn_native_choice_1" pos (0.5, 0.5)
    pause until screen "vn_minigame_timed_clicks"
    assert eval (vn_current_node == "game" and vn_minigame_clicks == 0)
    $ renpy.screenshot(${screenshot('02-game')})
    click id "vn_minigame_click" pos (0.5, 0.5)
    pause until "Archive reached."
    assert eval (vn_current_node == "archive" and vn_parameter_get("score") == 7)
`;
const report: Record<string, unknown> = { sdk, root };
try {
  await fs.mkdir(source, { recursive: true }); await isolateRenpySaves(root);
  const build = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true });
  await fs.writeFile(path.join(root, 'build.log'), build.log + '\n' + JSON.stringify(build.diagnostics)); assert.ok(build.ok, build.log + JSON.stringify(build.diagnostics));
  await fs.writeFile(path.join(root, 'testcases.rpy'), cases); await fs.writeFile(path.join(game, 'game/testcases.rpy'), cases);
  const native = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(root, 'saves'), timeoutMs: 120000 });
  await fs.writeFile(path.join(root, 'renpy.log'), native.log);
  assert.equal(native.code, 0, native.log.slice(-3500)); assert.match(native.log, /Assertions\s*:\s*5\s*\|\s*5 passed/);
  report.status = 'passed'; report.assertions = 5;
} catch (error) { report.status = 'failed'; report.error = String(error); throw error; }
finally {
  if (saved === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = saved;
  const cleanup = await cleanVerificationDirectories(root, ['source', 'game', 'saves', 'renpy-saves']); report.cleanup = cleanup;
  await fs.writeFile(path.join(root, 'report.json'), JSON.stringify(report, null, 2)); console.log(root); assert.deepEqual(cleanup.errors, []);
}
