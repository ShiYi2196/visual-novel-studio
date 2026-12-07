import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { readOfficialBasePackage } from '../src/desktop/official-base-package';
import { loadProject, saveProject, PROJECT_FILENAME } from '../src/desktop/project-store';
import { buildProject, runRenpy } from '../src/runtime/service';
import { pythonLiteral as py } from '../src/runtime/literals';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { officialBaseFixture, officialCounterPreview, officialTestPage } from './lib/official-base-acceptance-fixture';
import { finishFlowNativeVerification, flowRuntimeOutput, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { nativeHeader, nativeSuite, nativeWidget } from './lib/ui-preset-native-cases';

const evidence = path.resolve('artifacts/official-base-package-2026-12-05');
process.env.VNS_ARTIFACT_ROOT = path.join(evidence, 'runtime');
if (process.env.VNS_INSTALLED_EXE) throw new Error('只允许当前开发版。');
const output = flowRuntimeOutput('official-base'), sourceDirectory = path.join(output, 'source'), game = path.join(output, 'game');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
const report: Record<string, unknown> = { status: 'running', sdk, output };
let failure: unknown;
try {
  await isolateRenpySaves(output);
  await fs.mkdir(sourceDirectory, { recursive: true });
  const source = (await readOfficialBasePackage(path.resolve('resources'))).source;
  const fixture = officialBaseFixture(source), ids = fixture.identities;
  const expected = officialCounterPreview(fixture.project, ids.firstClick, [ids.firstLabel, ids.secondLabel]);
  assert.deepEqual(expected, ['2', '0']);
  await fs.writeFile(path.join(output, 'ts-preview.json'), JSON.stringify({ expected, ids }, null, 2));
  const file = path.join(sourceDirectory, PROJECT_FILENAME);
  await saveProject(file, fixture.project, sourceDirectory, undefined, null);
  const saved = (await loadProject(file)).project;
  const confirmation = resolveUiControllerPage(saved, saved.ui.components.filter(item => item.page === 'messageBox'), 'ui:messageBox');
  assert.deepEqual(confirmation.problems, []);
  const cancel = confirmation.components.find(item => item.action === 'confirmNo')!.id;
  const text = (id: string) => `vn_ui_get(${py(id)}, "text")`;
  const line = py('官方基础包的对白组件正在显示这句台词。');
  const open = [`run Function(vn_ui_open_page, ${py(officialTestPage)}, False, {})`, `pause until eval ${py(officialTestPage)} in vn_ui_open_pages`];
  const enter = ['pause until screen "main_menu"', nativeWidget(fixture.titleButtons.start), `pause until ${line}`];
  const native = nativeSuite([
    ['official_title_confirmation_dialogue', ['pause until screen "main_menu"', 'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)', 'screenshot "01-title.png"',
      nativeWidget(fixture.titleButtons.quit), 'pause until screen "confirm"', 'assert eval bool(vn_ui_confirmation_current())', 'screenshot "02-confirmation.png"', nativeWidget(cancel), 'pause until eval renpy.get_screen("confirm") is None', 'assert screen "main_menu"',
      nativeWidget(fixture.titleButtons.start), `pause until ${line}`, 'assert screen "say"', `assert eval any(${line} in value for value in vns_test_rendered_texts("say"))`, 'screenshot "03-dialogue.png"']],
    ['customized_counter_and_saved_private_state', [...enter, ...open,
      `assert eval ${text(ids.firstLabel)} == "0" and ${text(ids.secondLabel)} == "0"`, nativeWidget(ids.firstClick), `assert eval ${text(ids.firstLabel)} == "2" and ${text(ids.secondLabel)} == "0"`,
      `$ qa_trace("counter", first=${text(ids.firstLabel)}, second=${text(ids.secondLabel)})`, 'screenshot "04-copied-custom-script.png"',
      nativeWidget(ids.firstClick), `assert eval ${text(ids.firstLabel)} == "4"`, 'run FileSave("official-counter", confirm=False, slot=True)', 'assert eval renpy.can_load("official-counter")',
      nativeWidget(ids.firstClick), `assert eval ${text(ids.firstLabel)} == "6"`, 'run FileLoad("official-counter", confirm=False, slot=True)', `pause until eval ${text(ids.firstLabel)} == "4"`, `assert eval ${text(ids.secondLabel)} == "0"`, 'screenshot "05-restored-counter.png"']],
    ['countdown_finishes_and_close_reopen_resets', [...enter, ...open, `pause until eval ${text(ids.countdownLabel)} == "0"`, `assert eval ${text(ids.firstLabel)} == "0" and ${text(ids.secondLabel)} == "0"`, 'pause 1.1', `assert eval ${text(ids.countdownLabel)} == "0"`, 'screenshot "06-countdown.png"',
      `run Function(vn_ui_close_page, ${py(officialTestPage)})`, `pause until eval ${py(officialTestPage)} not in vn_ui_open_pages`, ...open, `assert eval ${text(ids.countdownLabel)} in ("2", "1") and ${text(ids.firstLabel)} == "0"`]],
  ], nativeHeader(output));
  await fs.writeFile(path.join(output, 'testcases.rpy'), native.source);
  const built = await buildProject({ project: saved, projectDir: sourceDirectory, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(game, 'game/zz_official_base_test.rpy'), native.source);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 150000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
  await fs.writeFile(path.join(output, 'native.log'), result.log);
  recordFlowNativeResult(report, native.source, result, native.count);
  const actual = JSON.parse(await fs.readFile(path.join(output, 'traces/counter.json'), 'utf8'));
  assert.deepEqual([actual.values.first, actual.values.second], expected);
  report.crossRuntime = { expected, actual: actual.values, match: true };
  report.status = 'passed';
} catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
finally { const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves); failure ??= cleanup; }
if (failure) throw failure;
