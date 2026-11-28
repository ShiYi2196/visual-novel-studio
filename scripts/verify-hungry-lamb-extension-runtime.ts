import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { extensionManifestFile } from '../src/desktop/extension-library';
import { parseProject, PROJECT_FILENAME } from '../src/desktop/project-store';
import { buildProject, runRenpy } from '../src/runtime/service';
import { recordFlowNativeResult } from './lib/flow-runtime-verification';
import { hungryLambNativeCases } from './lib/hungry-lamb-extension-runtime-cases';
import { prepareHungryLambInstalledWork } from './lib/hungry-lamb-installed-work';
import { isolateRenpySaves } from './lib/renpy-saves';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const evidence = path.resolve(root, process.env.VNS_HUNGRY_LAMB_EVIDENCE ?? 'artifacts/hungry-lamb-package-2026-11-27');
assert.ok(evidence.startsWith(path.join(root, 'artifacts') + path.sep), '证据必须位于工作区 artifacts 下的独立目录。');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const output = path.join(evidence, 'runtime', `run-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
const scratch = path.join(output, 'scratch'), game = path.join(scratch, 'game'), saves = path.join(scratch, 'saves');
const screenshots = path.join(output, 'screenshots');
const previous = Object.fromEntries(['TEMP', 'TMP', 'RENPY_PATH_TO_SAVES'].map(key => [key, process.env[key]]));
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const inside = (parent: string, child: string) => { const relative = path.relative(parent, child); return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative); };
const report: Record<string, unknown> = { status: 'running', sdk, output };
let failure: unknown, input: string | undefined, before: string | undefined, manifest: string | undefined, manifestBefore: string | undefined;
let requiredScreenshots: string[] = [];

async function capture(name: string) {
  const file = await findScreenshot(screenshots, name + '.png');
  assert.ok(file, '原生截图缺失：' + name);
  const bytes = await fs.readFile(file), image = PNG.sync.read(bytes);
  assert.ok(image.width >= 640 && image.height >= 360 && Math.abs(image.width / image.height - 16 / 9) < .015, '截图分辨率不正确：' + name);
  const colors = new Set<number>();
  for (let vertical = 0; vertical < image.height; vertical += 7) for (let horizontal = 0; horizontal < image.width; horizontal += 7) {
    const offset = (vertical * image.width + horizontal) * 4;
    if (image.data[offset + 3] > 224) colors.add((image.data[offset] >> 4) << 8 | (image.data[offset + 1] >> 4) << 4 | image.data[offset + 2] >> 4);
  }
  assert.ok(colors.size > (name === '15-staff' ? 4 : 12), `${name} 看起来是空画面（只找到 ${colors.size} 种量化颜色）`);
  return { file: path.relative(output, file), width: image.width, height: image.height, colors: colors.size, sha256: digest(bytes) };
}

async function pixelDifference(frames: readonly [string, string], threshold: number) {
  const images = await Promise.all(frames.map(async name => {
    const file = await findScreenshot(screenshots, name); assert.ok(file, name);
    return PNG.sync.read(await fs.readFile(file));
  }));
  const [first, second] = images;
  assert.deepEqual([first.width, first.height], [second.width, second.height]);
  return (left: number, top: number, right: number, bottom: number) => {
    const bounds = [left, top, right, bottom].map((value, index) => Math.floor(value * (index % 2 ? first.height / 1080 : first.width / 1920)));
    let changed = 0, sum = 0;
    for (let vertical = bounds[1]; vertical < bounds[3]; vertical++) for (let horizontal = bounds[0]; horizontal < bounds[2]; horizontal++) {
      const offset = (vertical * first.width + horizontal) * 4;
      const delta = Math.max(Math.abs(first.data[offset] - second.data[offset]), Math.abs(first.data[offset + 1] - second.data[offset + 1]), Math.abs(first.data[offset + 2] - second.data[offset + 2]));
      if (delta > threshold) changed++;
      sum += delta;
    }
    const total = (bounds[2] - bounds[0]) * (bounds[3] - bounds[1]);
    return { bounds, changed, total, ratio: changed / total, meanDifference: sum / total };
  };
}

async function compareTitleIdle() {
  const frames = ['01-title-idle-a.png', '02-title-idle-b.png'] as const, threshold = 10;
  const difference = await pixelDifference(frames, threshold);
  const actors = difference(690, 50, 1770, 970), buttons = difference(193, 576, 456, 764), title = difference(20, 25, 420, 525);
  assert.ok(actors.changed > 60 && actors.ratio > .00065 && actors.ratio > Math.max(buttons.ratio, title.ratio) * 2, '角色区域没有可区分于静态入口的待机动作：' + JSON.stringify({ actors, buttons, title }));
  assert.ok(buttons.ratio < .005 && title.ratio < .005, '未被人物衣带经过的前两个标题按钮及题字不应随动画抖动。');
  return { frames, threshold, actors, buttons, title };
}

async function compareDialogueOpacity() {
  const frames = ['17-dialogue-light.png', '18-dialogue-heavy.png'] as const, threshold = 4;
  const difference = await pixelDifference(frames, threshold);
  const backdrop = difference(160, 785, 1740, 1015), scene = difference(160, 80, 1740, 600);
  assert.ok(scene.ratio < .015 && backdrop.ratio > .035 && backdrop.ratio > scene.ratio * 4 && backdrop.meanDifference > 1, '同句对白的透明度应只明显改变底纹区域，不影响场景：' + JSON.stringify({ backdrop, scene }));
  return { frames, threshold, backdrop, scene };
}

function fail(error: unknown) { failure ??= error; }
async function preserveDiagnostics() {
  await preserveRenpyScreenshots(game, screenshots);
  for (const name of ['traceback.txt', 'errors.txt', 'log.txt', 'test-report.html', 'game/test-report.html']) {
    await fs.copyFile(path.join(game, name), path.join(output, 'renpy-' + name.replace('/', '-'))).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    });
  }
}

assert.equal(path.relative(root, await fs.realpath('.')), '', '请从 editor 目录运行，以使用受保护的清理边界。');
for (const directory of [path.dirname(evidence), evidence, path.dirname(output)]) {
  await fs.mkdir(directory).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
  assert.equal(path.relative(directory, await fs.realpath(directory)), '', '证据目录不得经链接离开本轮工作区。');
  assert.ok((await fs.lstat(directory)).isDirectory());
}
await fs.mkdir(output);
try {
  assert.ok(process.env.VNS_HUNGRY_LAMB_PROJECT && path.isAbsolute(process.env.VNS_HUNGRY_LAMB_PROJECT), '请将 VNS_HUNGRY_LAMB_PROJECT 指向本轮新样品 project.vns.json 的绝对路径。');
  assert.ok(process.env.VNS_HUNGRY_LAMB_EXTENSION && path.isAbsolute(process.env.VNS_HUNGRY_LAMB_EXTENSION), '请将 VNS_HUNGRY_LAMB_EXTENSION 指向实际本机原外观扩展目录的绝对路径。');
  const requested = path.resolve(process.env.VNS_HUNGRY_LAMB_PROJECT);
  const allowed = (file: string) => (!inside(root, file) || inside(evidence, file)) && path.basename(file) === PROJECT_FILENAME;
  assert.ok(allowed(requested), '如输入位于编辑器目录内，必须是本轮证据根内明确指定的工程。');
  input = await fs.realpath(requested);
  assert.ok(allowed(input), '拒绝指向其他证据目录的工程链接。');
  const bytes = await fs.readFile(input);
  before = digest(bytes);
  const sample = parseProject(JSON.parse(bytes.toString('utf8'))).project;
  Object.assign(report, { input, sampleId: sample.id, inputSha256: before });
  const extension = path.resolve(process.env.VNS_HUNGRY_LAMB_EXTENSION);
  assert.ok(path.relative(root, extension) && !inside(root, extension), '本机原外观包应位于编辑器目录外。');
  assert.equal(path.relative(extension, await fs.realpath(extension)), '');
  manifest = path.join(extension, extensionManifestFile);
  assert.ok((await fs.lstat(manifest)).isFile());
  manifestBefore = digest(await fs.readFile(manifest));
  Object.assign(report, { extension, manifestSha256: manifestBefore });
  const temp = path.join(scratch, 'temp');
  await fs.mkdir(temp, { recursive: true });
  await fs.mkdir(saves);
  process.env.TEMP = temp; process.env.TMP = temp;
  await isolateRenpySaves(scratch);
  const { project, directory } = await prepareHungryLambInstalledWork(sample, path.dirname(input), extension, scratch);
  assert.ok(inside(scratch, await fs.realpath(directory)), '接收作品必须隔离在本次运行目录。');
  assert.notEqual(project.id, sample.id);
  const extensions = project.extensions;
  assert.ok(extensions && extensions.installed.some(entry => entry.id === 'local.hungry-lamb-interface'));
  Object.assign(report, { mode: 'installed-recipient', recipientId: project.id, projectName: project.name,
    installed: extensions.installed.map(({ id, version }) => ({ id, version })), adoptions: extensions.adoptions.map(({ packageId, resourceId, schemeId, slot }) => ({ packageId, resourceId, schemeId, slot })) });
  const suite = hungryLambNativeCases(project, output);
  report.scope = suite.scope;
  requiredScreenshots = suite.shots;
  await fs.writeFile(path.join(output, 'testcases.rpy'), suite.source);
  const build = await buildProject({ project, projectDir: directory, sdkRoot: sdk, spineRuntimeDir: path.join(root, 'resources/spine'), outputDir: game, development: true });
  const buildLog = build.log + '\n' + JSON.stringify(build.diagnostics, null, 2);
  await fs.writeFile(path.join(output, 'build.log'), buildLog);
  assert.ok(build.ok, buildLog);
  await fs.writeFile(path.join(game, 'game', 'testcases.rpy'), suite.source);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 240_000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  recordFlowNativeResult(report, suite.source, result, suite.cases);
  const readTrace = async (name: string) => JSON.parse(await fs.readFile(path.join(output, 'traces', name + '.json'), 'utf8')).values;
  const session = await readTrace('engine') as { pid: number; version: string; savedir: string };
  assert.match(session.version, /\b8\.5\.3\b/);
  assert.equal(path.relative(saves, session.savedir), '');
  report.engine = session;
  report.observations = Object.fromEntries(await Promise.all(suite.traces.map(async name => [name, await readTrace(name)])));
  const manualSave = (await fs.readdir(saves)).find(file => /^2-1(?:[-.][\w-]+)?\.save$/.test(file));
  assert.ok(manualSave, '游戏操作未在专用存档目录留下 2-1 手动存档。');
  const saved = await fs.readFile(path.join(saves, manualSave));
  assert.ok(saved.length > 1024, '存档不能是空文件。');
  report.manualSave = { file: manualSave, bytes: saved.length, sha256: digest(saved) };
} catch (error) { fail(error); }
finally {
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try {
    await preserveDiagnostics();
    if (!failure) {
      report.screenshots = await Promise.all(requiredScreenshots.map(capture));
      report.idlePixels = await compareTitleIdle();
      report.opacityPixels = await compareDialogueOpacity();
    }
  } catch (error) { report.evidenceError = String(error); fail(error); }
  if (input && before) try {
    report.finalInputSha256 = digest(await fs.readFile(input));
    assert.equal(report.finalInputSha256, before, '原生验收不得改写输入工程。');
  } catch (error) { report.inputError = String(error); fail(error); }
  if (manifest && manifestBefore) try {
    report.finalManifestSha256 = digest(await fs.readFile(manifest));
    assert.equal(report.finalManifestSha256, manifestBefore, '原生验收不得改写输入扩展。');
  } catch (error) { report.manifestError = String(error); fail(error); }
  try {
    const cleanup = await cleanVerificationDirectories(output, ['scratch']); report.cleanup = cleanup;
    assert.deepEqual(cleanup.errors, []);
    assert.equal(await fs.lstat(scratch).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; }), false);
  } catch (error) { report.cleanupError = String(error); fail(error); }
  report.status = failure ? 'failed' : 'passed';
  if (failure) report.error = failure instanceof Error ? failure.stack ?? failure.message : String(failure);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
if (failure) throw failure;
