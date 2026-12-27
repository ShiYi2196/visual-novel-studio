import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createGodotSession, godotExecutable } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';
import { navigationMediaProject } from '../tests/fixtures/godot-navigation-media-acceptance';
import { authorPlaybackProject } from './lib/author-playback-project';
import { writeUiSpineFixtureAssets } from './lib/ui-spine-fixture';

const execute = promisify(execFile);
const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const executable = await godotExecutable(resources, true);
const project = authorPlaybackProject(navigationMediaProject());
const story = compileGodotStory(project, {}, randomUUID());
assert.deepEqual([...story.diagnostics, ...story.warnings], []);
const { chapterSelectPage: chapters, flowchart: chart } = story.book;
assert.ok(chapters?.confirmation && chapters.lockUnread && chapters.pageSize === 1, '缺少带翻页、锁定和确认的章节选择页');
assert.deepEqual(chapters.entries.map(entry => entry.nodeId), [project.entryId, 'offshore']);
assert.ok(chart && 'page' in chart && chart.confirmation, '缺少带重玩确认的自定义剧情流程图');
assert.ok(chart.page.layers.some(layer => 'graph' in layer && layer.graph?.views.length === 2), '剧情图缺少分组');
assert.deepEqual([chapters.pageId, chart.page.pageId], ['ui:chapterSelect', 'ui:flowchart']);
for (const page of [chapters, chart.page]) {
  const layers = 'layers' in page ? page.layers : [...page.before, ...page.after];
  assert.equal(layers.filter(layer => layer.kind === 'video').length, 1, page.pageId + ' 缺少视频');
  assert.equal(layers.filter(layer => layer.kind === 'spine').length, 1, page.pageId + ' 缺少骨骼');
  assert.ok(page.onShow?.length && page.timers?.length === 1 && page.keys?.K && page.keys.RIGHT && page.keys.X && page.keys.ESCAPE
    && page.pageDefaults && page.pageProperties && page.videoControls && page.spineControls, page.pageId + ' 缺少本页事件、属性或媒体控制');
}

const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-navigation-media-'));
const keepShots = process.argv.includes('--keep-screenshots');
const scratch = keepShots ? path.join(output, 'scratch') : output;
const directory = path.join(scratch, 'project');

function isolatedEnvironment(folder: string) {
  const profile = path.join(folder, 'profile');
  return { TEMP: folder, TMP: folder, TMPDIR: folder, APPDATA: profile, LOCALAPPDATA: profile, HOME: profile,
    USERPROFILE: profile, XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile,
    ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}) };
}

async function prepareMedia() {
  await writeUiSpineFixtureAssets(directory);
  const colors = ['color=c=red:s=96x96:r=12:d=3', "drawbox=c=lime:t=fill:enable='gte(t,1)'",
    "drawbox=c=blue:t=fill:enable='gte(t,2)'"].join(',');
  await execute(process.env.VNS_FFMPEG?.trim() || 'ffmpeg', ['-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i', colors,
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3', '-c:v', 'libvpx', '-pix_fmt', 'yuv420p',
    '-c:a', 'libvorbis', 'assets/signal.webm'], { cwd: directory, windowsHide: true, timeout: 30000 });
}

async function run(scenario: 'chapterSelect' | 'flowchart' | 'missing') {
  const folder = path.join(scratch, scenario);
  const isolated = isolatedEnvironment(folder);
  await fs.mkdir(isolated.APPDATA, { recursive: true });
  Object.assign(process.env, isolated);
  const session = await createGodotSession(isolated.APPDATA);
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), folder);
    assert.deepEqual(await session.prepare(resources, project, directory, story, new AbortController().signal), []);
    assert.deepEqual(story.warnings, []);
    const book = JSON.parse(await fs.readFile(session.book, 'utf8'));
    assert.equal(path.dirname(path.resolve(book.quickSave.file)), path.join(isolated.APPDATA, 'godot-preview-saves'));
    assert.ok(book.assets.signal?.video?.audio?.size > 0, '静音验收需要带音轨的视频');
    if (scenario === 'missing') {
      const video = await fs.realpath(book.assets.signal.path);
      assert.equal(path.dirname(video), session.root);
      assert.match(path.basename(video), /^media-\d+\.vnv$/);
      await fs.rename(video, video + '.missing');
    }
    const script = 'navigation_media_acceptance.gd';
    for (const file of ['panel_media_acceptance.gd', script]) {
      await fs.copyFile(path.join(root, 'tests/godot', file), path.join(session.player, file), constants.COPYFILE_EXCL);
    }
    const args = ['--path', session.player, '--fixed-fps', '30', '--log-file', path.join(session.root, 'godot.log'),
      '--script', 'res://' + script, '--', session.book];
    const env = { ...process.env, VNS_NAVIGATION_MEDIA_CASE: scenario };
    const { stdout, stderr } = await execute(executable, args, { cwd: session.root, env, windowsHide: false, timeout: 60000, maxBuffer: 4000000 });
    assert.doesNotMatch(stdout + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
    assert.ok(stdout.includes('VNS_NAVIGATION_MEDIA_ACCEPTED ' + scenario), scenario + ' 未完成验收');
  } finally {
    try {
      if (keepShots) for (const file of await fs.readdir(session.root)) {
        if (!/^panel-[a-zA-Z-]+\.png$/.test(file)) continue;
        const name = file === 'panel-failure.png' ? scenario + '-failure.png' : file.slice('panel-'.length);
        await fs.copyFile(path.join(session.root, file), path.join(output, 'navigation-' + name), constants.COPYFILE_EXCL);
      }
    } finally { await session.dispose(); }
  }
}

const initial = isolatedEnvironment(scratch);
const previous = Object.keys(initial).map(key => [key, process.env[key]] as const);
try {
  if (keepShots) console.log('验收截图：' + output);
  await fs.mkdir(initial.APPDATA, { recursive: true });
  Object.assign(process.env, initial);
  await prepareMedia();
  await run('chapterSelect');
  await run('flowchart');
  await run('missing');
  console.log('Godot 章节选择与剧情流程图通过页面事件、媒体播放和失败、导航、重玩确认、返回续播及存读档隔离验收。');
} finally {
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  assert.equal(await fs.realpath(scratch), scratch);
  await fs.rm(scratch, { recursive: true, maxRetries: 6, retryDelay: 100 });
}
