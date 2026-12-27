import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { exportSettings, windowsReleaseFormat } from '../src/core/export-settings';
import { godotVersion } from '../src/desktop/godot-player';
import { checkGodotRelease, exportGodotRelease } from '../src/desktop/godot-release';
import { compareDialogue, coverage, createReleaseProject, inspectReleaseIcon, releaseIconAppearance, scenes } from './lib/godot-release-fixture';
import { runReleaseWindow } from './lib/godot-release-window';
import { releaseFixtureResources, viewportProbe } from './lib/godot-release-probe';

assert.equal(process.platform, 'win32', 'Godot 正式包实机验收需要可交互的 Windows 桌面');
const root = await fs.realpath('.');
const resources = path.join(root, 'resources');
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const artifact = await fs.mkdtemp(path.join(artifacts, 'godot-release-'));
const screenshots = path.join(artifact, 'screenshots');
const scratch = path.join(artifact, 'scratch');
const renderOnly = process.argv.includes('--render-only');
const build = path.join(scratch, 'build');
const events: unknown[] = [];
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');

async function profile(home: string) {
  const roaming = path.join(home, 'AppData', 'Roaming'), local = path.join(home, 'AppData', 'Local');
  const temp = path.join(local, 'Temp');
  await fs.mkdir(roaming, { recursive: true });
  await fs.mkdir(temp, { recursive: true });
  return { APPDATA: roaming, LOCALAPPDATA: local, USERPROFILE: home, HOME: home, HOMEDRIVE: home.slice(0, 2), HOMEPATH: home.slice(2),
    TEMP: temp, TMP: temp, TMPDIR: temp, XDG_CONFIG_HOME: roaming, XDG_DATA_HOME: roaming, XDG_CACHE_HOME: local };
}

async function removeOwned(parent: string, directory: string) {
  assert.equal(path.dirname(directory), parent);
  assert.equal(await fs.realpath(parent), parent);
  assert.equal(await fs.realpath(directory), directory);
  await fs.rm(directory, { recursive: true, maxRetries: 8, retryDelay: 250 });
}

async function exportFixture() {
  const isolated = await profile(path.join(build, 'exporter'));
  const original = Object.keys(isolated).map(key => [key, process.env[key]] as const);
  try {
    Object.assign(process.env, isolated);
    assert.equal(await fs.realpath(os.tmpdir()), isolated.TEMP);
    const projectDir = path.join(build, 'source'), outputDir = path.join(build, 'output');
    const project = await createReleaseProject(projectDir, outputDir, true);
    const settings = exportSettings(project);
    assert.equal(settings.platform, 'windows');
    assert.equal(settings.windows.engine, 'godot');
    assert.equal(windowsReleaseFormat(settings), 'pck');
    const check = await checkGodotRelease(project, { resources, projectDir });
    events.push({ action: 'check', projectId: project.id, check });
    assert.equal(check.platform, 'windows');
    assert.equal(check.engine, 'godot');
    assert.ok(check.ready, JSON.stringify(check.diagnostics));
    assert.equal(check.checks.find(item => item.id === 'godot')?.detail, godotVersion + ' · Windows x64');
    const options = { resources: await releaseFixtureResources(resources, build), projectDir, outputDir };
    const result = await exportGodotRelease({ project, ...options });
    events.push({ action: 'export', projectId: project.id, settings, result });
    assert.ok(result.ok && result.outputPath, result.log || JSON.stringify(result.diagnostics));
    assert.deepEqual(result.diagnostics.filter(item => item.severity === 'error'), []);
    assert.equal(result.outputPath, path.join(outputDir, settings.fileName));
    const singleName = settings.fileName + '_单文件';
    const singleProject = { ...project, exportSettings: { ...settings, fileName: singleName, iconAssetId: 'dusk',
      windows: { ...settings.windows, ...releaseIconAppearance, format: 'exe' as const } } };
    const singleCheck = await checkGodotRelease(singleProject, options);
    assert.ok(singleCheck.ready, JSON.stringify(singleCheck.diagnostics));
    assert.equal(singleCheck.checks.find(item => item.id === 'godotIcon')?.status, 'ready');
    const single = await exportGodotRelease({ project: singleProject, ...options });
    assert.ok(single.ok && single.outputPath, single.log || JSON.stringify(single.diagnostics));
    assert.equal(single.outputPath, path.join(outputDir, singleName));
    const icon = await inspectReleaseIcon(single.outputPath, singleName, 'exe');
    events.push({ action: 'single', check: singleCheck, result: single, icon });
    return { directory: result.outputPath, fileName: settings.fileName, title: project.name, projectId: project.id,
      singleDirectory: single.outputPath, singleName };
  } finally {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function packageFiles(directory: string, fileName: string, format: 'exe' | 'pck' = 'pck') {
  assert.equal(await fs.realpath(directory), directory);
  const names = format === 'exe' ? [fileName + '.exe'] : [fileName + '.exe', fileName + '.pck'];
  assert.deepEqual((await fs.readdir(directory)).sort(), names, '成品目录必须与用户选择的打包格式一致');
  return Promise.all(names.map(async name => {
    const file = path.join(directory, name);
    const stat = await fs.lstat(file);
    assert.ok(stat.isFile() && stat.size > 0, `缺少独立文件 ${name}`);
    return { name, size: stat.size, sha256: sha256(await fs.readFile(file)) };
  }));
}

async function relocate(source: string, destination: string) {
  assert.equal(path.dirname(destination), scratch);
  assert.ok(source.startsWith(scratch + path.sep));
  for (let attempt = 0; ; attempt++) {
    assert.equal(await fs.realpath(scratch), scratch);
    assert.equal(await fs.realpath(source), source);
    await assert.rejects(fs.lstat(destination), { code: 'ENOENT' });
    try {
      await fs.rename(source, destination);
      break;
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException).code;
      if (attempt >= 8 || (code !== 'EPERM' && code !== 'EBUSY')) throw cause;
      events.push({ action: 'moveRetry', code, attempt: attempt + 1 });
      await delay(100 * (attempt + 1));
    }
  }
  await assert.rejects(fs.lstat(source), { code: 'ENOENT' });
  assert.equal(await fs.realpath(destination), destination);
  events.push({ action: 'move', source, destination });
}

async function quickSaves(directory: string): Promise<string[]> {
  assert.equal(await fs.realpath(directory), directory);
  const files: string[] = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await quickSaves(file));
    else if (entry.name === 'progress.vnsq') {
      assert.ok(entry.isFile());
      files.push(file);
    }
  }
  return files;
}

async function inspectQuickSave(roaming: string) {
  const deadline = Date.now() + 8000;
  let files = await quickSaves(roaming);
  while (!files.length && Date.now() < deadline) {
    await delay(80);
    files = await quickSaves(roaming);
  }
  assert.equal(files.length, 1, `隔离 APPDATA 内应有一个 progress.vnsq，实际为 ${JSON.stringify(files)}`);
  const [file] = files;
  assert.equal(await fs.realpath(file), file);
  const stat = await fs.lstat(file);
  assert.ok(stat.isFile() && stat.size > 73 && stat.size <= 69 + 16 * 1024 * 1024);
  const data = await fs.readFile(file);
  assert.equal(data.subarray(0, 5).toString(), 'VNSQ1');
  const signature = data.subarray(5, 37), checksum = data.subarray(37, 69), payload = data.subarray(69);
  assert.deepEqual(createHash('sha256').update(signature).update(payload).digest(), checksum, '快存校验和错误');
  let offset = 0;
  const records = [scenes.night.id, scenes.dusk.id];
  for (const lineId of records) {
    const length = payload.readUInt32LE(offset);
    offset += 4;
    assert.ok(length > 0 && length <= payload.length - offset);
    assert.ok(payload.subarray(offset, offset + length).includes(lineId), `快存中未找到预期的回退点 ${lineId}`);
    offset += length;
  }
  assert.equal(offset, payload.length);
  const digest = sha256(data);
  events.push({ action: 'quickSave', file, records, size: data.length, sha256: digest });
  return { file, digest };
}

async function verifyRelease() {
  const { directory, fileName, title, projectId, singleDirectory, singleName } = await exportFixture();
  const files = await packageFiles(directory, fileName);
  const singleFiles = await packageFiles(singleDirectory, singleName, 'exe');
  events.push({ action: 'package', files, singleFiles });
  const first = path.join(scratch, '玩家 首次运行'), second = path.join(scratch, '玩家 再次启动');
  const standalone = path.join(scratch, '单文件 异地运行');
  await relocate(directory, first);
  await relocate(singleDirectory, standalone);
  await removeOwned(scratch, build);
  const player = await profile(path.join(scratch, 'player'));
  const system = process.env.SystemRoot;
  assert.ok(system);
  const inherited = Object.entries(process.env).filter(([key]) => !Object.hasOwn(player, key.toUpperCase())
    && !/^(?:VNS_|GODOT_|ELECTRON_|NODE_|PATH$|PSModulePath$|SystemRoot$)/i.test(key));
  const env = { ...Object.fromEntries(inherited), ...player, SystemRoot: system, PATH: `${system}\\System32;${system}` };
  const options = (location: string, name = fileName) => ({ executable: path.join(location, name + '.exe'), title, env, scratch, screenshots, events, renderOnly });
  const { pid: firstPid, result } = await runReleaseWindow(options(first), async ({ capture, press }) => {
    await capture('01-title', 'title');
    await press('V');
    await capture('01a-voice-settings', frame => {
      const narrator = coverage(frame, [.06, .17, .30, .30], '#ffffff', 54);
      const captain = coverage(frame, [.06, .30, .30, .44], '#ffffff', 54);
      return { narrator, captain, matches: narrator > .001 && captain > .001 };
    });
    await press('Escape');
    await capture('01b-back', 'title');
    await press('C');
    await capture('01c-staff', frame => {
      const credits = coverage(frame, [.15, .17, .85, .85], '#ffe2a5', 35);
      return { credits, matches: credits > .002 };
    });
    await press('Escape');
    await capture('01d-back', 'title');
    await press('J');
    await capture('01e-chapters', frame => {
      const heading = coverage(frame, [.03, .02, .90, .17], '#83f9dc', 40);
      const chapter = coverage(frame, [.06, .17, .94, .46], '#ffffff', 55);
      return { heading, chapter, matches: heading > .0005 && chapter > .0003 };
    });
    await press('Escape');
    await capture('01f-back', 'title');
    await press('Enter');
    await capture('02-start', 'dusk');
    await press('Escape');
    await capture('02a-pause', frame => {
      const heading = coverage(frame, [.3, .10, .7, .26], '#ffdc85', 36);
      const buttons = coverage(frame, [.3, .26, .7, .88], '#ffdc85', 36);
      return { heading, buttons, matches: heading > .001 && buttons > .001 };
    });
    await press('Escape');
    await capture('02b-resumed', 'dusk');
    await press('Space');
    const saved = await capture('03-before-save', 'night');
    assert.deepEqual(await quickSaves(player.APPDATA), []);
    await press('F2');
    const quickSave = await inspectQuickSave(player.APPDATA);
    const gameId = sha256(Buffer.from(projectId)).slice(0, 32);
    assert.equal(quickSave.file, path.join(player.APPDATA, 'VisualNovelStudio', 'Games', gameId, 'progress.vnsq'));
    const after = await capture('04-quick-save', 'night');
    events.push({ action: 'savedDialogue', ...compareDialogue(saved, after) });
    await press('Space');
    const continued = await capture('05-after-advance', 'dawn');
    return { saved, continued, quickSave };
  });
  const { file, digest } = result.quickSave;
  assert.equal(sha256(await fs.readFile(file)), digest, '退出时快存被改写');
  assert.deepEqual(await packageFiles(first, fileName), files);
  await relocate(first, second);
  const { pid: secondPid } = await runReleaseWindow(options(second), async ({ capture, press }) => {
    await capture('06-reopened-title', 'title');
    await press('F3');
    const restored = await capture('07-restored', 'night');
    events.push({ action: 'restoredDialogue', ...compareDialogue(result.saved, restored) });
    await press('Space');
    const next = await capture('08-continued', 'dawn');
    events.push({ action: 'continuedDialogue', ...compareDialogue(result.continued, next) });
    await press('Space');
    await capture('09-ending', 'ending');
    await press('Escape');
    await capture('10-back-to-title', 'title');
    await press('F3');
    await capture('11-load-again', 'night');
    await press('Space');
    await capture('12-last-line', 'dawn');
    await press('Space');
    await capture('13-finish-again', 'ending');
    await press('Enter');
    await capture('14-new-game', 'dusk');
  });
  assert.notEqual(secondPid, firstPid, '重开游戏需要新进程');
  assert.deepEqual(await quickSaves(player.APPDATA), [file]);
  assert.equal(sha256(await fs.readFile(file)), digest, '读取后快存被改写');
  assert.deepEqual(await packageFiles(second, fileName), files);
  await removeOwned(scratch, second);
  await runReleaseWindow(options(standalone, singleName), async ({ capture, press }) => {
    await capture('15-single-title', 'title');
    await press('F3');
    const restored = await capture('16-single-restored', 'night');
    events.push({ action: 'singleRestored', ...compareDialogue(result.saved, restored) });
    await press('Space');
    const next = await capture('17-single-continued', 'dawn');
    events.push({ action: 'singleContinued', ...compareDialogue(result.continued, next) });
    await press('Space');
    await capture('18-single-ending', 'ending');
  });
  assert.deepEqual(await packageFiles(standalone, singleName, 'exe'), singleFiles);
  assert.deepEqual(await quickSaves(player.APPDATA), [file]);
  assert.equal(sha256(await fs.readFile(file)), digest, '单文件版读档改写了快存');
}

let failure: string | undefined;
console.log(`Godot 正式包${renderOnly ? '绘制验收，跳过前台检查' : '实机验收，请保持游戏窗口可见'}。证据目录 ${artifact}`);
try {
  await fs.mkdir(screenshots);
  await fs.mkdir(scratch);
  try { await verifyRelease(); }
  finally { await removeOwned(artifact, scratch); }
} catch (error) {
  failure = error instanceof Error ? error.stack || error.message : String(error);
  throw error;
} finally {
  await fs.writeFile(path.join(artifact, 'result.json'), JSON.stringify({ ok: !failure, failure, renderOnly, viewportProbe, scenes, events }, null, 2));
}
const captureSource = viewportProbe ? '测试包内部采样' : renderOnly ? '正式包窗口绘制采样' : '正式包桌面采样';
console.log(`Godot Windows ${captureSource}通过，已检查双文件和单文件异地启动、图标、快存及跨格式读档续玩，证据目录 ${artifact}`);
