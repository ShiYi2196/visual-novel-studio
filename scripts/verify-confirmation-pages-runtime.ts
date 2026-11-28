import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { type Project } from '../src/core/model';
import { buildProject, runRenpy } from '../src/runtime/service';
import { createConfirmationFixture, createLegacyConfirmationFixture, writeConfirmationFixture } from './lib/confirmation-pages-fixture';
import { activityCases, authoredConfirmationCases, legacyConfirmationCases, lockedConfirmationCases } from './lib/confirmation-native-cases';
import { activityBackground, activitySurface, addActivityFixture } from './lib/confirmation-activity-fixture';
import { finishFlowNativeVerification, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { preserveRenpyScreenshots } from './lib/text-typography';

if (process.env.VNS_INSTALLED_EXE) throw new Error('本次验收仅使用隔离的开发工程。');
const editor = fileURLToPath(new URL('..', import.meta.url)), family = path.join(editor, 'artifacts/confirmation-pages-2026-11-28/runtime');
assert.equal(path.resolve('.').toLowerCase(), path.resolve(editor).toLowerCase());
const modes = ['authored', 'locked', 'legacy', 'activity'] as const;
const filter = process.argv.slice(2);
if (filter.length > 1 || filter.some(mode => !modes.some(name => name === mode))) throw new Error('可选参数：authored、locked、legacy 或 activity。默认执行全部。');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk');
await fs.mkdir(family, { recursive: true });
assert.equal((await fs.realpath(family)).toLowerCase(), path.resolve(family).toLowerCase());
const output = await fs.mkdtemp(path.join(family, 'run-'));
const runs: Record<string, unknown>[] = [];
const summary: Record<string, unknown> = { status: 'running', sdk, scope: filter[0] ?? 'all', runs };
const message = (error: unknown) => error instanceof Error ? error.stack ?? error.message : String(error);

async function inspectPixels(directory: string, activity = false) {
  const files = await fs.readdir(directory), pixels: Record<string, unknown>[] = [];
  const sample = async (name: string, x: number, y: number) => {
    const file = files.find(file => file.endsWith(name + '.png')); assert.ok(file, `没有截图 ${name}`);
    const png = PNG.sync.read(await fs.readFile(path.join(directory, file)));
    const offset = (Math.floor(y * png.height / 720) * png.width + Math.floor(x * png.width / 1280)) * 4;
    const rgb = [...png.data.subarray(offset, offset + 3)]; pixels.push({ file, x, y, rgb, width: png.width, height: png.height }); return rgb;
  };
  const near = (actual: number[], expected: number[], label: string, tolerance = 7) => assert.ok(actual.every((value, index) => Math.abs(value - expected[index]) <= tolerance), `${label}: ${actual} ≠ ${expected}`);
  if (activity) {
    const rgb = (hex: string) => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
    for (const [name, fill] of [['15-station-active', activitySurface], ['16-station-image-off', activityBackground], ['17-station-hidden', activityBackground], ['18-station-inactive', activityBackground], ['19-station-reenabled', activitySurface], ['20-station-loaded-inactive', activityBackground], ['21-station-click-off', activitySurface]]) {
      near(await sample(name, 142, 168), rgb(fill), name);
    }
    for (const [name, visible] of [['16-station-image-off', true], ['17-station-hidden', false], ['18-station-inactive', false], ['21-station-click-off', true]] as const) {
      const image = PNG.sync.read(await fs.readFile(path.join(directory, name + '.png')));
      let green = 0;
      for (let row = Math.floor(.29 * image.height); row < .44 * image.height; row++) for (let column = Math.floor(.11 * image.width); column < .42 * image.width; column++) {
        const index = 4 * (row * image.width + column), [red, channel, blue] = image.data.subarray(index, index + 3);
        if (channel > 160 && channel - blue > 33 && channel - red > 16) green++;
      }
      assert.ok(visible ? green > 24 : green === 0, `${name}: 站台开门的独立文字像素 ${green}`); pixels.push({ file: name, textInk: green });
    }
    return pixels;
  }
  const title = await sample('01-title-before', 38, 80), overlay = await sample('02-title-danger', 38, 80);
  assert.ok(title.some(channel => channel > 42), '底层颜色必须可见才能测试透明度');
  near(overlay, title.map(value => value * (1 - 166 / 255)), '遮罩保留真实标题画面像素');
  near(await sample('02-title-danger', 406, 403), [133, 62, 80], '危险操作弹窗');
  near(await sample('04-save-ticket', 406, 403), [39, 91, 83], '存档场景的购票皮肤');
  near(await sample('08-story-guard-ticket', 257, 400), [39, 91, 83], '传入变换后，原设计范围外的窗口可见');
  const oldEdge = await sample('08-story-guard-ticket', 875, 398);
  assert.ok(oldEdge.some((value, index) => Math.abs(value - [39, 91, 83][index]) > 12), '旧窗口位置不得残留');
  const settled = await sample('08-story-guard-ticket', 202, 400), leaving = await sample('09-exit-locked', 202, 400);
  assert.ok(settled.some((value, index) => Math.abs(value - leaving[index]) > 3), `退场当帧应与静态弹框不同：${settled} / ${leaving}`);
  return pixels;
}

for (const mode of modes.filter(name => !filter.length || name === filter[0])) {
  const run = path.join(output, mode), source = path.join(run, 'source'), game = path.join(run, 'game');
  const report: Record<string, unknown> = { mode, status: 'running', evidence: path.relative(output, path.join(run, 'report.json')) };
  runs.push(report);
  await fs.mkdir(run);
  const previousSaves = process.env.RENPY_PATH_TO_SAVES;
  const isolation = Object.fromEntries(['APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP'].map(key => [key, path.join(source, 'private-' + key.toLowerCase())]));
  const previous = Object.fromEntries(Object.keys(isolation).map(key => [key, process.env[key]]));
  let scope = '创建隔离工程';
  try {
    await isolateRenpySaves(run);
    for (const [key, target] of Object.entries(isolation)) { await fs.mkdir(target, { recursive: true }); process.env[key] = target; }
    let project: Project, tests: { count: number; source: string };
    if (mode === 'legacy') { project = createLegacyConfirmationFixture(); tests = legacyConfirmationCases(run); }
    else {
      const data = createConfirmationFixture(); project = data.project;
      if (mode === 'locked') {
        const settings = project.ui.confirmation!; settings.cancelOnBackdrop = false; settings.cancelOnEscape = false;
        settings.routes!.resetPreferences = { ...settings.routes!.resetPreferences, enabled: false };
      }
      tests = mode === 'locked' ? lockedConfirmationCases(data, run) : mode === 'activity' ? activityCases(addActivityFixture(project), run) : authoredConfirmationCases(data, run);
    }
    const file = await writeConfirmationFixture(source, project);
    await fs.copyFile(file, path.join(run, 'fixture.project.json'));
    await fs.writeFile(path.join(run, 'testcases.rpy'), tests.source);
    scope = '编译开发游戏';
    const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
    await fs.writeFile(path.join(run, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
    assert.ok(built.ok, '编译失败：' + built.log.slice(-3000) + JSON.stringify(built.diagnostics));
    await fs.writeFile(path.join(game, 'game/zz_confirmation_acceptance.rpy'), tests.source);
    const options = { savedir: path.join(run, 'saves'), timeoutMs: 300_000, env: { RENPY_RENDERER: 'gl2' } };
    scope = 'Ren’Py lint';
    const lint = await runRenpy(sdk, game, ['lint'], options);
    await fs.writeFile(path.join(run, 'lint.log'), lint.log); assert.equal(lint.code, 0, lint.log.slice(-5000));
    scope = 'Ren’Py 真机用例';
    const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { ...options, onData: (text: string) => process.stdout.write(text) });
    await fs.writeFile(path.join(run, 'native.log'), result.log); recordFlowNativeResult(report, tests.source, result, tests.count);
    scope = '保全并核对截图';
    await preserveRenpyScreenshots(game, path.join(run, 'screenshots'));
    const images = await fs.readdir(path.join(run, 'screenshots'));
    for (const command of tests.source.matchAll(/^\s*screenshot "([^"\n]+)"/gm)) assert.ok(images.some(name => name.endsWith(command[1] + '.png')), `缺少实机截图：${command[1]}`);
    const nativeInfo = await fs.readFile(path.join(game, 'log.txt'), 'utf8');
    const runtimeVersion = nativeInfo.match(/Ren'Py 8\.5\.3[^\r\n]*/); assert.ok(runtimeVersion, '未检测到 Ren’Py 8.5.3 版本记录'); report.engine = runtimeVersion[0];
    if (mode === 'authored' || mode === 'activity') report.pixelSamples = await inspectPixels(path.join(run, 'screenshots'), mode === 'activity');
    report.status = 'passed';
  } catch (error) { report.status = 'failed'; report.failureStage = scope; report.error = message(error); console.error(error); process.exitCode = 1; }
  finally {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    const cleanupFailure = await finishFlowNativeVerification(run, game, report, previousSaves);
    if (cleanupFailure) { process.exitCode = 1; console.error(cleanupFailure); }
  }
}
summary.status = runs.length && runs.every(run => run.status === 'passed') ? 'passed' : 'failed';
summary.cases = runs.reduce((total, run) => total + Number(run.passedCases ?? 0), 0);
summary.assertions = runs.reduce((total, run) => total + Number(run.passedAssertions ?? 0), 0);
await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(summary, null, 2)); console.log(path.join(output, 'report.json'));
