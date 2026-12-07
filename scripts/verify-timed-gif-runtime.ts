import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { buildProject, runRenpy } from '../src/runtime/service';
import { pythonLiteral } from '../src/runtime/literals';
import { recordFlowNativeResult, finishFlowNativeVerification } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { nativeHeader, nativeSuite } from './lib/ui-preset-native-cases';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';
import { signalColors, signalGif, timedGifFixture } from './lib/timed-gif-fixture';

const family = path.resolve(process.env.VNS_ARTIFACT_ROOT || 'artifacts/character-and-line-authoring-2026-12-01', 'timed-images/runtime'); await fs.mkdir(family, { recursive: true });
const output = await fs.mkdtemp(path.join(family, 'run-')), source = path.join(output, 'source'), game = path.join(output, 'game');
const sdk = 'E:/Tools/renpy-8.5.3-sdk', previous = process.env.RENPY_PATH_TO_SAVES;
const { project, relative, group } = timedGifFixture();
const checks = [[.65, 0], [1.1, 1], [1.8, 2], [2.1, 0], [3.9, 2], [1.1, 1]];
const cases: [string, string[]][] = [['compiled_clip_clock_and_gif_disposal', [
  'pause until screen "main_menu"', 'click id "vn_main_start" pos (.5, .5)', 'pause until screen "say"',
  `pause until eval renpy.showing("vn_visual_${group.instanceId}")`, 'assert eval tuple(qa_engine.version_tuple[:3]) == (8, 5, 3)',
  `pause until eval .83 < vn_visual_age(qa_signal_data(), True) < 1.5 or 2.33 < vn_visual_age(qa_signal_data(), True) < 3`,
  '$ qa_freeze_signal(vn_visual_age(qa_signal_data(), True))', 'screenshot "signal-live-green"', ...checks.flatMap(([time, index], row) => [
    `$ qa_freeze_signal(${time})`, 'pause 0.08', `assert eval vn_visual_image_path(qa_signal_data()["children"][0]["path"], ${time} - .5).endswith("/${index}.png")`, `screenshot "signal-${row}"`,
  ]),
]]];
const tests = nativeSuite(cases, nativeHeader(output, `    def qa_signal_data():
        return vn_visual_instances[${pythonLiteral('vn_visual_' + group.instanceId)}]["data"]
    def qa_freeze_signal(age):
        vn_visual_freeze_frame(qa_signal_data(), age)
        renpy.restart_interaction()
`));
const samples: unknown[] = [], report: Record<string, unknown> = { status: 'running', samples };
let failure: unknown;
try {
  await isolateRenpySaves(output); await fs.mkdir(path.join(source, 'assets'), { recursive: true }); await fs.writeFile(path.join(source, relative), signalGif);
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics)); assert.ok(built.ok, JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(game, 'game/zz_signal_qa.rpy'), tests.source);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 120000 });
  await fs.writeFile(path.join(output, 'renpy.log'), result.log); recordFlowNativeResult(report, tests.source, result, tests.count);
  await preserveRenpyScreenshots(game, path.join(output, 'screenshots'));
  for (const [name, index] of [['signal-live-green', 1], ...checks.map(([, index], row) => ['signal-' + row, index])] as [string, number][]) {
    const shot = await findScreenshot(path.join(output, 'screenshots'), name + '.png'); assert.ok(shot, name);
    const image = PNG.sync.read(await fs.readFile(shot)), offset = (Math.floor(image.height * .5) * image.width + Math.floor(image.width * .5)) * 4;
    const rgb = [...image.data.subarray(offset, offset + 3)]; assert.ok(rgb.every((value, channel) => Math.abs(value - signalColors[index][channel]) <= 4), `${name}: ${rgb}`);
    samples.push({ name, index, rgb });
  }
  assert.deepEqual(await fs.readFile(path.join(source, relative)), signalGif); report.status = 'passed';
} catch (error) { failure = error; report.status = 'failed'; report.error = String(error); }
finally { const cleanup = await finishFlowNativeVerification(output, game, report, previous); failure ??= cleanup; }
if (failure) throw failure;
