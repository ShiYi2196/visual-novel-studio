import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createGodotSession, godotExecutable } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';
import { recordMediaProject } from '../tests/fixtures/godot-record-media-acceptance';
import { authorPlaybackProject } from './lib/author-playback-project';
import { writeTestTone } from './lib/test-tone';
import { uiImageFixturePng } from './lib/ui-image-fixture';
import { writeUiSpineFixtureAssets } from './lib/ui-spine-fixture';

const execute = promisify(execFile);
const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const executable = await godotExecutable(resources, true);
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-record-media-'));
const keepShots = process.argv.includes('--keep-screenshots');
const scratch = keepShots ? path.join(output, 'scratch') : output;
const directory = path.join(scratch, 'project');
const profile = path.join(scratch, 'profile');
const isolated = { TEMP: scratch, TMP: scratch, TMPDIR: scratch, APPDATA: profile, LOCALAPPDATA: profile, HOME: profile,
  USERPROFILE: profile, XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile,
  ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}) };
const previous = Object.keys(isolated).map(key => [key, process.env[key]] as const);

async function prepareMedia() {
  await writeUiSpineFixtureAssets(directory);
  const assets = path.join(directory, 'assets');
  await fs.writeFile(path.join(assets, 'harbor.png'), uiImageFixturePng());
  await fs.writeFile(path.join(assets, 'bay.png'), uiImageFixturePng(true));
  await writeTestTone(path.join(assets, 'theme.wav'), 3, 330);
  await writeTestTone(path.join(assets, 'reading.wav'), 1, 550);
  const colors = ['color=c=red:s=96x96:r=12:d=3', "drawbox=c=lime:t=fill:enable='gte(t,1)'",
    "drawbox=c=blue:t=fill:enable='gte(t,2)'"].join(',');
  await execute(process.env.VNS_FFMPEG?.trim() || 'ffmpeg', ['-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i', colors,
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3', '-c:v', 'libvpx', '-pix_fmt', 'yuv420p',
    '-c:a', 'libvorbis', 'assets/signal.webm'], { cwd: directory, windowsHide: true, timeout: 30000 });
}

async function verify() {
  const project = authorPlaybackProject(recordMediaProject());
  const story = compileGodotStory(project, { flowStart: 'title' }, randomUUID());
  assert.deepEqual([...story.diagnostics, ...story.warnings], []);
  for (const key of ['history', 'save', 'load', 'gallery', 'music', 'voiceCollection'] as const) {
    const page = story.book.recordPages?.[key];
    assert.ok(page, '缺少记录页面 ' + key);
    const layers = [...page.before, ...page.after];
    assert.equal(layers.filter(layer => layer.kind === 'video').length, 1, key + ' 缺少独立视频');
    assert.equal(layers.filter(layer => layer.kind === 'spine').length, 1, key + ' 缺少独立骨骼');
    assert.ok(!page.row.layers.some(layer => layer.kind === 'video' || layer.kind === 'spine'), key + ' 媒体误入重复行');
  }
  await prepareMedia();
  const session = await createGodotSession(profile);
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), scratch);
    assert.deepEqual(await session.prepare(resources, project, directory, story, new AbortController().signal), []);
    assert.deepEqual(story.warnings, []);
    const book = JSON.parse(await fs.readFile(session.book, 'utf8'));
    assert.equal(path.dirname(path.resolve(book.quickSave.file)), path.join(profile, 'godot-preview-saves'));
    assert.ok(book.assets.signal?.video?.audio?.size > 0, '静音验收需要带音轨的视频');
    const script = 'record_media_acceptance.gd';
    for (const file of ['panel_media_acceptance.gd', script]) {
      await fs.copyFile(path.join(root, 'tests/godot', file), path.join(session.player, file), constants.COPYFILE_EXCL);
    }
    const args = ['--path', session.player, '--fixed-fps', '30', '--log-file', path.join(session.root, 'godot.log'),
      '--script', 'res://' + script, '--', session.book];
    const { stdout, stderr } = await execute(executable, args, { cwd: session.root, timeout: 90000, maxBuffer: 4000000 });
    assert.doesNotMatch(stdout + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
    assert.match(stdout, /VNS_RECORD_MEDIA_ACCEPTED/);
  } finally {
    try {
      if (keepShots) for (const file of await fs.readdir(session.root)) {
        if (!/^panel-[a-zA-Z-]+\.png$/.test(file)) continue;
        await fs.copyFile(path.join(session.root, file), path.join(output, file.replace(/^panel-/, 'record-')), constants.COPYFILE_EXCL);
      }
    } finally { await session.dispose(); }
  }
}

try {
  if (keepShots) console.log('验收截图：' + output);
  await fs.mkdir(profile, { recursive: true });
  Object.assign(process.env, isolated);
  await verify();
  console.log('Godot 回顾、存读档、画廊、音乐和语音收藏通过页面媒体、事件、翻页、遮挡续播与剧情隔离验收。');
} finally {
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  assert.equal(await fs.realpath(scratch), scratch);
  await fs.rm(scratch, { recursive: true, maxRetries: 6, retryDelay: 100 });
}
