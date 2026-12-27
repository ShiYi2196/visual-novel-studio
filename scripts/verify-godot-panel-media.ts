import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createGodotSession, godotExecutable } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';
import { panelMediaProject } from '../tests/fixtures/godot-panel-media-acceptance';
import { authorPlaybackProject } from './lib/author-playback-project';
import { writeUiSpineFixtureAssets } from './lib/ui-spine-fixture';

const execute = promisify(execFile);
const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const executable = await godotExecutable(resources, true);
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-panel-media-'));
const keepShots = process.argv.includes('--keep-screenshots');
const scratch = path.join(output, 'scratch');
const profile = path.join(scratch, 'profile');
const directory = path.join(scratch, 'project');
const isolated = { TEMP: scratch, TMP: scratch, TMPDIR: scratch, APPDATA: profile, LOCALAPPDATA: profile, HOME: profile,
  USERPROFILE: profile, XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile,
  ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}) };
const previous = Object.keys(isolated).map(key => [key, process.env[key]] as const);

async function verify() {
  const project = authorPlaybackProject(panelMediaProject());
  const story = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual([...story.diagnostics, ...story.warnings], []);
  assert.equal(story.book.menuShortcut, 'pause');
  await writeUiSpineFixtureAssets(directory);
  const colors = ['color=c=red:s=96x96:r=12:d=3', "drawbox=c=lime:t=fill:enable='gte(t,1)'",
    "drawbox=c=blue:t=fill:enable='gte(t,2)'"].join(',');
  await execute(process.env.VNS_FFMPEG?.trim() || 'ffmpeg', ['-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i', colors,
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3', '-c:v', 'libvpx', '-pix_fmt', 'yuv420p',
    '-c:a', 'libvorbis', 'assets/signal.webm'], { cwd: directory, windowsHide: true, timeout: 30000 });

  const session = await createGodotSession(profile);
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), scratch);
    assert.deepEqual(await session.prepare(resources, project, directory, story, new AbortController().signal), []);
    assert.deepEqual(story.warnings, []);
    const { assets } = JSON.parse(await fs.readFile(session.book, 'utf8'));
    assert.ok(assets.signal?.video?.audio?.size > 0, '静音验收需要实际带音轨的视频');
    const video = await fs.realpath(assets.signal.path);
    assert.equal(path.dirname(video), session.root);
    assert.match(path.basename(video), /^media-\d+\.vnv$/);
    const script = 'panel_media_acceptance.gd';
    await fs.copyFile(path.join(root, 'tests/godot', script), path.join(session.player, script), constants.COPYFILE_EXCL);
    for (const missing of [false, true]) {
      if (missing) await fs.rename(video, video + '.missing');
      const env = { ...process.env, VNS_PANEL_MEDIA_MISSING: missing ? '1' : '0' };
      const args = ['--path', session.player, '--fixed-fps', '30', '--log-file', path.join(session.root, missing ? 'missing.log' : 'godot.log'),
        '--script', 'res://' + script, '--', session.book];
      const { stdout, stderr } = await execute(executable, args, { cwd: session.root, env, timeout: 60000, maxBuffer: 4000000 });
      assert.doesNotMatch(stdout + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
      assert.match(stdout, missing ? /VNS_PANEL_MEDIA_FAILURES_ACCEPTED/ : /VNS_PANEL_MEDIA_ACCEPTED/);
    }
  } finally {
    try {
      if (keepShots) for (const file of await fs.readdir(session.root)) {
        if (/^panel-[a-zA-Z-]+\.png$/.test(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file), constants.COPYFILE_EXCL);
      }
    } finally { await session.dispose(); }
  }
}

try {
  if (keepShots) console.log('验收截图：' + output);
  await fs.mkdir(profile, { recursive: true });
  Object.assign(process.env, isolated);
  await verify();
  console.log('Godot 暂停、设置、角色音量和制作人员页通过静音视频、骨骼、事件、逐层续播与剧情隔离验收。');
} finally {
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  const cleanup = keepShots ? scratch : output;
  assert.equal(await fs.realpath(cleanup), cleanup);
  await fs.rm(cleanup, { recursive: true, maxRetries: 6, retryDelay: 100 });
}
