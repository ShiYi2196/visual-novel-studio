import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { projectSchema } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { releaseManifest } from '../src/desktop/godot-release-pack';
import { createGodotSession, godotExecutable } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';
import { videoSystemControls } from '../tests/fixtures/godot-ui-video-system';

const execute = promisify(execFile);
const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const executable = await godotExecutable(resources, true);
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-ui-page-video-'));
const scratch = path.join(output, 'scratch');
const profile = path.join(scratch, 'profile');
const directory = path.join(scratch, 'project');
const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
  ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}),
  XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile, TMP: scratch, TEMP: scratch, TMPDIR: scratch };

async function prepareMedia() {
  await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  const colors = ['color=c=red:s=96x96:r=12:d=3', "drawbox=c=lime:t=fill:enable='gte(t,1)'",
    "drawbox=c=blue:t=fill:enable='gte(t,2)'", 'drawbox=x=0:y=0:w=96:h=12:c=white:t=fill'].join(',');
  await execute(process.env.VNS_FFMPEG?.trim() || 'ffmpeg', ['-nostdin', '-v', 'error', '-n', '-f', 'lavfi', '-i', colors,
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3', '-c:v', 'libvpx', '-pix_fmt', 'yuv420p',
    '-c:a', 'libvorbis', 'assets/signal.webm'], { cwd: directory, env, windowsHide: true, timeout: 30000 });
  for (const file of ['signal-once.webm', 'title.webm', 'ending.webm', 'hud.webm', 'loop.webm']) {
    await fs.copyFile(path.join(directory, 'assets/signal.webm'), path.join(directory, 'assets', file), constants.COPYFILE_EXCL);
  }
  for (const [name, color] of Object.entries({ 'cover.png': 0xff00ffff, 'ending-cover.png': 0x00ffffff })) {
    const poster = new PNG({ width: 16, height: 16 });
    for (let offset = 0; offset < poster.data.length; offset += 4) poster.data.writeUInt32BE(color, offset);
    await fs.writeFile(path.join(directory, 'assets', name), PNG.sync.write(poster), { flag: 'wx' });
  }
  await fs.copyFile(path.join(directory, 'assets/cover.png'), path.join(directory, 'assets/system-cover.png'), constants.COPYFILE_EXCL);
}

const palette = {
  red: [255, 0, 0], green: [0, 255, 0], blue: [0, 0, 255], black: [0, 0, 0], white: [255, 255, 255],
  poster: [255, 0, 255], endingPoster: [0, 255, 255],
};
type Color = keyof typeof palette;
const shots: Record<string, [Color, Color, Color] | [Color, Color] | [Color] | Color> = {
  start: ['red', 'red', 'red'], paused: ['green', 'green', 'green'], hidden: ['black', 'green', 'green'],
  resized: ['green', 'green', 'green'], continued: ['blue', 'blue', 'blue'], ended: ['red', 'poster', 'red'],
  reopened: ['red', 'poster', 'red'], author_paused: 'green', restarted: 'red', stopped: 'poster', failed: 'poster', recovered: 'red',
  hud_restored: ['green'], hud_continued: ['blue'], hud_returned: ['poster'],
  title_returned: ['red', 'green'], title_returned_ended: ['poster', 'green'],
};
for (const scope of ['title', 'ending', 'hud']) {
  const poster = scope === 'ending' ? 'endingPoster' : 'poster';
  shots[scope + '_start'] = ['red', 'red'];
  shots[scope + '_paused'] = ['green', 'blue'];
  shots[scope + '_resumed'] = ['blue', 'red'];
  shots[scope + '_restarted'] = ['red'];
  shots[scope + '_stopped'] = [poster];
  shots[scope + '_failed'] = [poster];
  shots[scope + '_recovered'] = ['red'];
  shots[scope + '_ended'] = [poster];
}

async function checkPictures() {
  for (const [shot, centers] of Object.entries(shots)) {
    const picture = PNG.sync.read(await fs.readFile(path.join(output, shot + '.png')));
    assert.deepEqual([picture.width, picture.height], [1280, 720]);
    function pixel(column: number, row: number, color: Color) {
      const offset = (row * picture.width + column) * 4;
      const actual = picture.data.subarray(offset, offset + 3);
      assert.ok(palette[color].every((level, channel) => Math.abs(level - actual[channel]) <= 24),
        shot + ' 像素 (' + column + ', ' + row + ') 期望 ' + palette[color] + '，实际 ' + actual.join(','));
    }
    if (typeof centers === 'string') {
      pixel(640, 360, centers);
      continue;
    }
    if (centers.length !== 3) {
      centers.forEach((color, index) => pixel([400, 880][index], 360, color));
      if (shot.endsWith('_start')) {
        pixel(400, 280, 'white');
        pixel(880, 280, 'white');
      }
      continue;
    }
    centers.forEach((color, index) => pixel([240, 640, 960][index], 360, color));
    if (shot === 'start') {
      pixel(100, 360, 'red');
      pixel(240, 280, 'white');
      pixel(500, 360, 'black');
      pixel(640, 280, 'white');
      pixel(1040, 280, 'red');
    }
    pixel(1120, 360, shot === 'resized' ? 'black' : centers[2]);
  }
}

function checkControls(book: ReturnType<typeof compileGodotStory>['book'], plan: ReturnType<typeof videoSystemControls>['plan']) {
  const call = book.nodes[plan.callId];
  const { title, hud, uiEvents } = book;
  assert.ok(call?.kind === 'gamePage' && title && hud && uiEvents);
  assert.ok(title.ending, '缺少剧情结束页');
  const handlers = new Set<number>();
  const pages = [
    [call.page, call.page.layers, plan],
    [title, title.items, plan.title],
    [title.ending, title.ending.items, plan.ending],
    [hud, hud.layers, plan.hud],
  ] as const;
  for (const [page, layers, controls] of pages) {
    assert.equal(page.pageId, controls.pageId);
    assert.ok('videoControls' in page && page.videoControls, controls.pageId + ' 缺少视频蓝图控制表');
    const commands = Object.values(page.videoControls);
    assert.deepEqual(commands.map(command => command.operation).sort(), ['pause', 'play', 'stop']);
    assert.ok(commands.every(command => command.componentId === controls.componentId));
    const videos = layers.filter(layer => layer.kind === 'video');
    const target = videos.find(layer => layer.id === controls.componentId);
    assert.ok(target && target.loop === false);
    if ('mirrorId' in controls) {
      assert.equal(videos.length, 2);
      assert.equal(target.assetId, controls.assetId);
      assert.equal(target.posterId, controls.posterId);
      const mirror = videos.find(layer => layer.id === controls.mirrorId);
      assert.ok(mirror?.loop && mirror.assetId === 'system_loop');
      assert.equal(mirror.videoEvents?.ended?.length, 1);
      assert.equal(mirror.videoEvents?.failed?.length, 1);
    }
    for (const trigger of ['ended', 'failed'] as const) {
      const entries: number[] | undefined = target.videoEvents?.[trigger];
      assert.ok(entries && entries.length === 1, controls.pageId + ' 缺少视频事件 ' + trigger);
      handlers.add(entries[0]);
      assert.deepEqual(uiEvents.entries[entries[0]].inputTypes, {
        'video:assetId': 'asset', 'video:position': 'number', 'video:duration': 'number',
        'video:durationKnown': 'boolean', 'video:error': 'string',
      });
    }
  }
  assert.equal(handlers.size, pages.length * 2, '普通页、标题、结束页和常驻画布必须分别绑定结束与失败事件');
}

async function run() {
  const fixture = videoSystemControls();
  const { plan } = fixture;
  const project = projectSchema.parse(fixture.project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const story = compileGodotStory(project, { flowStart: 'title' }, randomUUID());
  assert.deepEqual([...story.diagnostics, ...story.warnings], []);
  checkControls(story.book, plan);
  const session = await createGodotSession(profile);
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), scratch);
    assert.deepEqual(await session.prepare(resources, project, directory, story, new AbortController().signal), []);
    assert.deepEqual(story.warnings, []);
    const book = JSON.parse(await fs.readFile(session.book, 'utf8'));
    const posters = ['cover_art', 'system_cover', plan.ending.posterId];
    for (const assetId of posters) assert.equal(book.assets[assetId]?.kind, 'image', assetId);
    const videos = ['signal', 'signal_once', plan.title.assetId, plan.ending.assetId, plan.hud.assetId, 'system_loop'];
    for (const assetId of videos) {
      const entry = book.assets[assetId];
      assert.ok(entry?.kind === 'video' && entry.video.audio && entry.video.frames.length > 40 && Math.abs(entry.video.duration - 3) < .1, assetId);
    }
    assert.equal(new Set(videos.map(assetId => book.assets[assetId].path)).size, videos.length);
    assert.equal((await fs.readdir(session.root)).filter(file => file.endsWith('.vnv')).length, videos.length);
    const script = 'ui_page_video_acceptance.gd';
    await fs.writeFile(path.join(session.root, 'video-controls.json'), JSON.stringify(plan), { flag: 'wx' });
    await fs.copyFile(path.join(root, 'tests/godot', script), path.join(session.player, script), constants.COPYFILE_EXCL);
    const args = ['--path', session.player, '--fixed-fps', '30', '--log-file', path.join(session.root, 'godot.log'),
      '--script', 'res://' + script, '--', session.book];
    const { stdout, stderr } = await execute(executable, args, { cwd: session.root, env, timeout: 60000, maxBuffer: 4000000 })
      .finally(async () => {
        const files = await fs.readdir(session.root);
        for (const shot of Object.keys(shots)) {
          const file = shot + '.png';
          if (files.includes(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file), constants.COPYFILE_EXCL);
        }
      });
    assert.doesNotMatch(stdout + '\n' + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
    assert.match(stdout, /VNS_UI_PAGE_VIDEO_ACCEPTED/);
    await checkPictures();
    await fs.unlink(path.join(session.player, script));
    const { manifest } = await releaseManifest(session, project);
    const files = JSON.parse(await fs.readFile(manifest, 'utf8'));
    const packed = JSON.parse(await fs.readFile(files['res://story.json'], 'utf8'));
    assert.deepEqual(packed.title, book.title);
    assert.deepEqual(packed.hud, book.hud);
    assert.deepEqual(packed.nodes[plan.callId].page, book.nodes[plan.callId].page);
    assert.deepEqual(packed.uiEvents, book.uiEvents);
    for (const assetId of [...videos, ...posters]) {
      const entry = packed.assets[assetId];
      assert.ok(entry.path.startsWith('res://media/') && entry.path.endsWith(videos.includes(assetId) ? '.vnv' : '.png'));
      assert.deepEqual(entry, { ...book.assets[assetId], path: entry.path });
      assert.equal(files[entry.path], book.assets[assetId].path);
      assert.ok((await fs.stat(files[entry.path])).size > 0, assetId + ' 发布资源为空');
    }
  } finally {
    await session.dispose();
  }
}

console.log(output);
const previous = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
await fs.mkdir(scratch);
try {
  await fs.mkdir(profile);
  Object.assign(process.env, { TEMP: scratch, TMP: scratch, TMPDIR: scratch });
  await prepareMedia();
  await run();
  console.log('普通游戏页、标题、结束页和常驻画布视频验收通过，覆盖同源多实例、静音、缩放、显隐、鼠标蓝图控制、暂停续播、停止重播、循环、失败重试、事件快照、回标题隔离和发布清单。');
} finally {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  assert.equal(await fs.realpath(scratch), scratch);
  await fs.rm(scratch, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
}
