import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createGodotSession, godotExecutable } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';
import { readingMediaProject } from '../tests/fixtures/godot-reading-media-acceptance';
import { authorPlaybackProject } from './lib/author-playback-project';
import { writeUiSpineFixtureAssets } from './lib/ui-spine-fixture';

const execute = promisify(execFile);
const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const executable = await godotExecutable(resources, true);
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-reading-media-'));
const keepShots = process.argv.includes('--keep-screenshots');
const scratch = keepShots ? path.join(output, 'scratch') : output;
const previous = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };

async function run(assigned: boolean) {
  const variant = assigned ? 'routed' : 'builtin';
  const folder = path.join(scratch, variant);
  const profile = path.join(folder, 'profile');
  const directory = path.join(folder, 'project');
  await fs.mkdir(profile, { recursive: true });
  Object.assign(process.env, { TEMP: folder, TMP: folder, TMPDIR: folder });
  const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
    ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}),
    XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile };
  const project = authorPlaybackProject(readingMediaProject(assigned));
  const story = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual([...story.diagnostics, ...story.warnings], []);
  await writeUiSpineFixtureAssets(directory);
  const colors = ['color=c=red:s=96x96:r=12:d=3', "drawbox=c=lime:t=fill:enable='gte(t,1)'",
    "drawbox=c=blue:t=fill:enable='gte(t,2)'"].join(',');
  await execute(process.env.VNS_FFMPEG?.trim() || 'ffmpeg', ['-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i', colors,
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3', '-c:v', 'libvpx', '-pix_fmt', 'yuv420p',
    '-c:a', 'libvorbis', 'assets/signal.webm'], { cwd: directory, env, windowsHide: true, timeout: 30000 });

  const session = await createGodotSession(profile);
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), folder);
    assert.deepEqual(await session.prepare(resources, project, directory, story, new AbortController().signal), []);
    assert.deepEqual(story.warnings, []);
    const book = JSON.parse(await fs.readFile(session.book, 'utf8'));
    assert.ok(book.assets.signal?.video?.audio?.size > 0, '静音验收需要实际带音轨的视频');
    const script = 'reading_media_acceptance.gd';
    await fs.copyFile(path.join(root, 'tests/godot', script), path.join(session.player, script), constants.COPYFILE_EXCL);
    const args = ['--path', session.player, '--fixed-fps', '30', '--log-file', path.join(session.root, 'godot.log'),
      '--script', 'res://' + script, '--', session.book];
    const { stdout, stderr } = await execute(executable, args, { cwd: session.root, env, timeout: 60000, maxBuffer: 4000000 })
      .finally(async () => {
        if (!keepShots) return;
        for (const file of await fs.readdir(session.root)) {
          if (file.startsWith('reading-') && file.endsWith('.png')) {
            await fs.copyFile(path.join(session.root, file), path.join(output, variant + '-' + file), constants.COPYFILE_EXCL);
          }
        }
      });
    assert.doesNotMatch(stdout + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
    assert.match(stdout, /VNS_READING_MEDIA_ACCEPTED/);
  } finally {
    await session.dispose();
  }
}

if (keepShots) console.log('验收截图：' + output);
await fs.mkdir(scratch, { recursive: true });
try {
  await run(false);
  await run(true);
  console.log('内置和自定义对话页、选项页通过静音、换句续播、条件选项刷新、按钮归属、同帧换句、延迟回调、隐藏、回退和快存快读验收。');
} finally {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  assert.equal(await fs.realpath(scratch), scratch);
  await fs.rm(scratch, { recursive: true, maxRetries: 6, retryDelay: 100 });
}
