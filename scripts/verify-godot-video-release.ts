import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportSettings } from '../src/core/export-settings';
import { checkGodotRelease, exportGodotRelease } from '../src/desktop/godot-release';
import { compareDialogue, coverage } from './lib/godot-release-fixture';
import { runReleaseWindow } from './lib/godot-release-window';
import { releaseFixtureResources, viewportProbe } from './lib/godot-release-probe';
import { createVideoReleaseProject, inspectPackedVideo, videoFrame } from './lib/godot-video-release-fixture';
import { verifyInstanceExport } from './lib/verify-instance-export';
import { verificationEnvironment } from './verify-installed';

assert.equal(process.platform, 'win32', 'Godot 视频正式包实机验收需要可交互的 Windows 桌面');
const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const artifact = await fs.mkdtemp(path.join(artifacts, 'godot-video-release-'));
const screenshots = path.join(artifact, 'screenshots');
const scratch = path.join(artifact, 'scratch');
const build = path.join(scratch, 'build');
const directory = path.join(scratch, '玩家 有声视频');
const events: unknown[] = [];
const renderOnly = process.argv.includes('--render-only');

async function removeOwned(parent: string, child: string) {
  assert.equal(path.dirname(child), parent);
  assert.equal(await fs.realpath(parent), parent);
  assert.equal(await fs.realpath(child), child);
  await fs.rm(child, { recursive: true, maxRetries: 8, retryDelay: 250 });
}

async function exportFixture() {
  const home = path.join(build, 'exporter');
  const { APPDATA, LOCALAPPDATA, USERPROFILE, HOME, HOMEDRIVE, HOMEPATH, TEMP, TMP, TMPDIR } = await verificationEnvironment(home);
  const isolated = { APPDATA, LOCALAPPDATA, USERPROFILE, HOME, HOMEDRIVE, HOMEPATH, TEMP, TMP, TMPDIR,
    XDG_CONFIG_HOME: APPDATA, XDG_DATA_HOME: APPDATA, XDG_CACHE_HOME: LOCALAPPDATA };
  const original = Object.keys(isolated).map(key => [key, process.env[key]] as const);
  try {
    Object.assign(process.env, isolated);
    assert.equal(await fs.realpath(os.tmpdir()), TEMP);
    const projectDir = path.join(build, 'source');
    const outputDir = path.join(build, 'output');
    const { project, videoId } = await createVideoReleaseProject(projectDir, outputDir);
    const settings = exportSettings(project);
    assert.equal(settings.platform, 'windows');
    assert.equal(settings.windows.engine, 'godot');
    const check = await checkGodotRelease(project, { resources, projectDir });
    events.push({ action: 'check', projectId: project.id, check });
    assert.equal(check.platform, 'windows');
    assert.equal(check.engine, 'godot');
    assert.ok(check.ready, JSON.stringify(check.diagnostics));
    const result = await exportGodotRelease({ project, resources: await releaseFixtureResources(resources, build), projectDir, outputDir });
    events.push({ action: 'export', settings, result });
    assert.ok(result.ok && result.outputPath, result.log || JSON.stringify(result.diagnostics));
    assert.deepEqual(result.diagnostics.filter(item => item.severity === 'error'), []);
    assert.equal(result.outputPath, path.join(outputDir, settings.fileName));
    assert.equal(await fs.realpath(scratch), scratch);
    assert.equal(path.dirname(directory), scratch);
    assert.equal(await fs.realpath(result.outputPath), result.outputPath);
    await assert.rejects(fs.lstat(directory), { code: 'ENOENT' });
    await fs.rename(result.outputPath, directory);
    await assert.rejects(fs.lstat(result.outputPath), { code: 'ENOENT' });
    assert.equal(await fs.realpath(directory), directory);
    const game = await verifyInstanceExport(directory, scratch, project.id);
    assert.equal(game.executable, path.join(directory, settings.fileName + '.exe'));
    events.push({ action: 'package', directory, files: game.files });
    const video = await inspectPackedVideo(game.pack, videoId, build);
    events.push({ action: 'video', ...video });
    return { game, title: project.name };
  } finally {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function playerEnvironment() {
  const env: NodeJS.ProcessEnv = await verificationEnvironment(path.join(scratch, 'player'));
  for (const key of Object.keys(env)) {
    if (/^(?:FFMPEG|FFPROBE|FFREPORT|XDG_)/i.test(key)) delete env[key];
  }
  assert.ok(env.SystemRoot);
  env.XDG_CONFIG_HOME = env.APPDATA;
  env.XDG_DATA_HOME = env.APPDATA;
  env.XDG_CACHE_HOME = env.LOCALAPPDATA;
  const where = path.join(env.SystemRoot, 'System32', 'where.exe');
  const programs = ['ffmpeg', 'ffprobe'];
  for (const program of programs) {
    const search = spawnSync(where, [program], { cwd: directory, env, windowsHide: true, timeout: 5000, encoding: 'utf8' });
    if (search.error) throw search.error;
    assert.equal(search.status, 1, `游戏目录和 PATH 中应找不到 ${program}。${search.stdout}${search.stderr}`);
  }
  events.push({ action: 'isolation', cwd: directory, path: env.PATH, absent: programs });
  return env;
}

async function verifyRelease() {
  const { game, title } = await exportFixture();
  await removeOwned(scratch, build);
  const env = await playerEnvironment();
  await runReleaseWindow({ executable: game.executable, title, env, scratch, screenshots, events, renderOnly }, async ({ capture, press }) => {
    await capture('00-load', frame => {
      const heading = coverage(frame, [.03, .03, .34, .24], '#f2f6ff', 34);
      const rows = coverage(frame, [.3, .25, .7, .78], '#1d2a40', 2);
      return { heading, rows, matches: heading > .001 && rows > .2 };
    });
    await press('Escape');
    await capture('01-title', 'title');
    await press('Enter');
    await capture('01-settings', frame => {
      const panel = coverage(frame, [.15, .25, .85, .75], '#131d30', 3);
      const labels = coverage(frame, [.15, .25, .85, .75], '#f2f6ff', 34);
      return { panel, labels, matches: panel > .45 && labels > .001 };
    });
    await press('Escape');
    await capture('01-opening', frame => {
      const center = coverage(frame, [.15, .2, .85, .8], '#00ff00', 32);
      return { center, matches: center > .98 };
    });
    await press('Space');
    const welcome = (name: string, logRead: boolean) => capture(name, frame => {
      const paper = coverage(frame, [.1, .1, .9, .3], '#164653');
      const receipt = coverage(frame, [.15, .3, .85, .4], '#99ffcc');
      const text = coverage(frame, [.15, .4, .85, .6], '#ffdf96');
      const confirm = coverage(frame, [.87, .89, .97, .96], '#f2f6ff');
      return { paper, receipt, text, confirm, matches: paper > .98 && text > .002 && confirm > .002 && (logRead ? receipt > .001 : receipt === 0) };
    });
    await welcome('01-welcome', false);
    await press('Space');
    await capture('01-log', 'dawn');
    await press('Space');
    await welcome('01-return', true);
    await press('Enter');
    await capture('02-start', 'dusk');
    await press('Space');
    const first = await capture('03-video-red', videoFrame('red'));
    await capture('04-video-green', videoFrame('green'));
    await capture('05-video-blue', videoFrame('blue'));
    const loop = await capture('06-video-loop-red', videoFrame('red'));
    events.push({ action: 'loopDialogue', ...compareDialogue(first, loop) });
    await press('Space');
    await capture('07-after-video', videoFrame('dawn'));
    await press('Space');
    await capture('08-ending', 'ending');
  });
  const after = await verifyInstanceExport(directory, scratch, game.projectId);
  assert.deepEqual(after.files, game.files, '运行后正式程序或资源包发生变化');
  events.push({ action: 'afterExit', files: after.files });
}

let failure: string | undefined;
console.log(`Godot 有声视频正式包${renderOnly ? '绘制验收，跳过前台检查' : '实机验收，请保持游戏窗口可见'}。证据目录 ${artifact}`);
try {
  await fs.mkdir(screenshots);
  await fs.mkdir(scratch);
  try { await verifyRelease(); }
  finally { await removeOwned(artifact, scratch); }
} catch (error) {
  failure = error instanceof Error ? error.stack || error.message : String(error);
  throw error;
} finally {
  await fs.writeFile(path.join(artifact, 'result.json'), JSON.stringify({ ok: failure === undefined, failure, renderOnly, viewportProbe, events }, null, 2));
}
console.log(`Godot Windows 有声视频${viewportProbe ? '测试包内部画面' : '正式包画面'}、循环播放和剧情推进通过，截图与窗口记录保存在 ${artifact}`);
