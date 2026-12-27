import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { createMediaVisual } from '../src/core/media-command';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { createVisualObject } from '../src/core/visual-object';
import { createGodotSession, godotExecutable } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';
import { authorPlaybackProject } from './lib/author-playback-project';
import { saveAuthorUiFixture, type AuthorUiFixture } from './lib/author-ui-desktop-fixture';

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const executable = await godotExecutable(resources, true);
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-visual-text-'));
const scratch = path.join(output, 'scratch');
console.log(output);

const width = 1280, height = 720, em = 80;
const panel = (left: number, row: number) => ({ left, top: 80 + 136 * row, width: 384, height: 136 });
type Area = ReturnType<typeof panel>;
const timed = panel(32, 1), original = panel(448, 1), pulse = panel(864, 1);
const upright = panel(32, 2), cropped = panel(448, 2), small = panel(864, 2);
const reader = panel(32, 0), shadow = panel(448, 0);
const clip = { x: .25, y: .375, width: .5, height: .25 };
const exit = { exit: 'fade', exitTotal: 1.5, exitTime: .5, exitAnimation: { y: -40, easing: 'linear' } } as const;

function placement(area: Area) {
  return { x: (area.left + area.width / 2) / width, y: (area.top + area.height / 2) / height,
    width: area.width / width, height: area.height / height };
}

function createFixture() {
  return saveAuthorUiFixture(scratch, 'Godot 舞台文字动画', async ({ project }) => {
    project.playerDefaults = { textSpeed: 2 };
    const textPresentation = { speed: 'instant' } as const;
    const heading = createMediaVisual('text', '海上明月', { instanceId: 'heading', ...placement(timed), fontSize: em,
      duration: 5, textMotion: { speed: 'cps', cps: 2, entrance: 'fade', entranceTime: .5,
        entranceAnimation: { y: 40, easing: 'linear' }, ...exit } });
    const beacon = createMediaVisual('text', 'H', { instanceId: 'beacon', ...placement(pulse), fontSize: 96, textItalic: true,
      lifetime: 'persistent', textMotion: { speed: 'instant', loop: 'pulse', loopSpeed: 1, loopStrength: 75, ...exit } });
    const child = (instanceId: string, center: number) => ({
      ...createMediaVisual('text', '潮声渐远', { instanceId, y: center, width: 1, height: .5, fontSize: em,
        duration: 2.5, textMotion: { speed: 'duration', duration: .625 } }), startAt: 1,
    });
    const group = createVisualObject('group');
    group.instanceId = 'tide';
    group.width = original.width / width;
    group.height = 2 * original.height / height;
    group.keyframes[0].y = cropped.top / height;
    group.duration = 4;
    group.children = [child('original', .25), { ...child('cropped', .75), textClip: clip }];
    const passage = project.nodes.find(node => node.kind === 'passage')!;
    passage.lines = [
      { id: 'before', text: '海面一片漆黑。', textPresentation, actions: [] },
      { id: 'signal', text: '远处传来灯塔的信号。', textPresentation, actions: [heading, group, beacon,
        createMediaVisual('text', '半帆风雨', { instanceId: 'reader', ...placement(reader), fontSize: em,
          duration: 5, textMotion: { speed: 'player' } }),
        createMediaVisual('text', 'H', { instanceId: 'shadow', ...placement(shadow), fontSize: em, color: '#ff0000',
          textEffects: { shadowColor: '#00ff00', shadowOpacity: 1, shadowX: 80, shadowY: 5, shadowBlur: 4 },
          textMotion: { speed: 'instant', loop: 'wave', loopSpeed: 1, loopStrength: 24 } }),
        createMediaVisual('text', 'H', { instanceId: 'upright', ...placement(upright), fontSize: 96 }),
        createMediaVisual('text', 'H', { instanceId: 'small', ...placement(small), fontSize: 48, textItalic: true }),
      ] },
      { id: 'after', text: '船已驶远，灯还在闪。', textPresentation, actions: [] },
    ];
    requireProjectFormat(project, pageAndBindingFormat(project));
  });
}

const steps = {
  save: [
    { shot: 'start', keys: ['advance'] },
    { shot: 'entrance', seconds: .75 },
    { shot: 'partial', seconds: .625 },
    { shot: 'paused', keys: ['pause', 'advance'], seconds: 6, paused: true },
    { shot: 'saved', keys: ['resume', 'save'] },
    { shot: 'full', seconds: 1.125 },
  ],
  load: [
    { shot: 'loaded', keys: ['load'] },
    { shot: 'restored', seconds: 1.125 },
    { shot: 'hold', keys: ['advance'], line: 'after', seconds: 1 },
    { shot: 'leaving', line: 'after', seconds: 1 },
    { shot: 'last', line: 'after', seconds: .375 },
    { shot: 'expired', line: 'after', seconds: .125 },
    { shot: 'resident', line: 'after', seconds: 5.5 },
    { shot: 'back', keys: ['back'] },
    { shot: 'replayed', seconds: 1.125 },
    { shot: 'empty', keys: ['back'], line: 'before' },
  ],
} as const;
const shotFile = (shot: string) => 'visual-text-' + shot + '.png';

async function run(mode: keyof typeof steps, { project, fixtureDirectory, profile }: AuthorUiFixture) {
  const story = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  const session = await createGodotSession(profile);
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), scratch, '试玩会话应位于本轮临时目录');
    assert.deepEqual(await session.prepare(resources, project, fixtureDirectory, story, new AbortController().signal), []);
    const { quickSave } = JSON.parse(await fs.readFile(session.book, 'utf8'));
    const saveFile = path.resolve(quickSave.file);
    assert.equal(path.dirname(saveFile), path.join(profile, 'godot-preview-saves'));
    assert.match(path.basename(saveFile), /^[0-9a-f]{64}\.vnsq$/);
    const script = 'visual_text_acceptance.gd';
    await fs.copyFile(path.join(root, 'tests/godot', script), path.join(session.player, script), constants.COPYFILE_EXCL);
    await fs.writeFile(path.join(session.root, 'visual-text-plan.json'), JSON.stringify({ mode, steps: steps[mode] }), { flag: 'wx' });
    const args = ['--path', session.player, '--max-fps', '60', '--log-file', path.join(session.root, 'godot.log'),
      '--script', 'res://' + script, '--', session.book];
    const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
      ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}),
      XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile };
    const { stdout, stderr } = await promisify(execFile)(executable, args, {
      cwd: session.root, env, timeout: 30000, maxBuffer: 4000000, windowsHide: false,
    }).finally(async () => {
      const files = await fs.readdir(session.root);
      for (const { shot } of steps[mode]) {
        const name = shotFile(shot);
        if (files.includes(name)) await fs.copyFile(path.join(session.root, name), path.join(output, name), constants.COPYFILE_EXCL);
      }
    });
    const log = stdout + '\n' + stderr;
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
    assert.ok(stdout.includes('VNS_VISUAL_TEXT_ACCEPTED ' + mode), '舞台文字验收未完成 ' + mode + '\n' + log);
    assert.ok((await fs.stat(saveFile)).size > 0, '快存未写入隔离目录');
    return saveFile;
  } finally {
    await session.dispose();
  }
}

function ink(image: PNG, area: Area, channel = 0) {
  let count = 0, peak = 0, left = width, top = height, bottom = -1;
  for (let row = area.top; row < area.top + area.height; row++) {
    for (let column = area.left; column < area.left + area.width; column++) {
      const level = image.data[(row * width + column) * 4 + channel];
      if (level < 16) continue;
      count++;
      peak = Math.max(peak, level);
      left = Math.min(left, column);
      top = Math.min(top, row);
      bottom = Math.max(bottom, row);
    }
  }
  return { count, peak, left, top, height: bottom - top + 1 };
}

function near(actual: number, expected: number, tolerance: number, label: string) {
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ' 应为 ' + expected + ' ± ' + tolerance + '，实际 ' + actual);
}

function checkFonts(image: PNG) {
  function glyph(area: Area) {
    const body = ink(image, area);
    assert.ok(body.count > 80, '字号对照区缺少字形');
    const band = Math.floor(body.height / 4);
    const upper = ink(image, { ...area, top: body.top, height: band });
    const lower = ink(image, { ...area, top: body.top + body.height - band, height: band });
    return { height: body.height, tilt: upper.left - lower.left };
  }
  const normal = glyph(upright), animated = glyph(pulse), reference = glyph(small);
  near(normal.height, 72, 10, '96 像素正体 H 高度');
  near(animated.height, normal.height, 3, '动画文字字号');
  near(animated.height, reference.height * 2, 4, '96 与 48 像素斜体高度比例');
  near(normal.tilt, 0, 1, '正体上下笔画偏移');
  assert.ok(reference.tilt >= 3, '静态斜体上端应向右倾斜');
  near(animated.tilt, reference.tilt * 2, 3, '动画斜体上下笔画偏移');
}

function checkClip(image: PNG, shot: string) {
  const bounds = { left: original.width * clip.x, top: original.height * clip.y,
    width: original.width * clip.width, height: original.height * clip.height };
  let kept = 0, removed = 0, differences = 0;
  for (let row = 0; row < original.height; row++) {
    for (let column = 0; column < original.width; column++) {
      const inside = column >= bounds.left && column < bounds.left + bounds.width && row >= bounds.top && row < bounds.top + bounds.height;
      const source = image.data[((original.top + row) * width + original.left + column) * 4];
      const target = image.data[((cropped.top + row) * width + cropped.left + column) * 4];
      if (source > 32) {
        if (inside) kept++;
        else removed++;
      }
      if (Math.abs(target - (inside ? source : 0)) > 12) differences++;
    }
  }
  assert.ok(kept > 200 && removed > 200, shot + ' 组合文字未覆盖裁切边界内外');
  near(differences, 0, 10, shot + ' textClip 与原图按矩形裁切后的差异像素数');
}

async function checkPictures() {
  const pictures: Record<string, PNG> = {};
  for (const { shot } of [...steps.save, ...steps.load]) {
    const image = PNG.sync.read(await fs.readFile(path.join(output, shotFile(shot))));
    assert.deepEqual([image.width, image.height], [width, height], shot + ' 窗口尺寸错误');
    pictures[shot] = image;
  }
  const stage = (shot: string) => pictures[shot].data.subarray(reader.top * width * 4, (upright.top + upright.height) * width * 4);
  for (const shot of ['paused', 'saved', 'loaded', 'back']) {
    assert.ok(stage(shot).equals(stage('partial')), shot + ' 未保留 1.375 秒的舞台画面');
  }
  for (const shot of ['restored', 'replayed']) {
    assert.ok(stage(shot).equals(stage('full')), shot + ' 续播到 2.5 秒的画面不一致');
  }
  function letters(shot: string, area: Area, peaks: number[], offsets: number[] = []) {
    peaks.forEach((peak, index) => {
      const cell = { ...area, left: area.left + area.width / 2 + (index - 2) * em + 4, width: em - 8 };
      const actual = ink(pictures[shot], cell);
      const label = shot + (area === timed ? ' 标题' : ' 组合子层') + '第 ' + (index + 1) + ' 字';
      near(actual.peak, peak, 14, label + '亮度');
      if (peak) {
        assert.ok(actual.count > 100, label + '笔画像素不足');
        near(actual.top - ink(pictures.full, cell).top, offsets[index] ?? 0, 3, label + '纵向位移');
      }
    });
  }
  for (const shot of ['start', 'expired', 'resident']) assert.equal(ink(pictures[shot], timed).count, 0, shot + ' 定时文字残留');
  letters('entrance', timed, [128, 0, 0, 0], [20]);
  letters('partial', timed, [255, 191, 0, 0], [0, 10]);
  letters('full', timed, [255, 255, 255, 255]);
  letters('hold', timed, [255, 255, 255, 255]);
  letters('leaving', timed, [0, 0, 128, 255], [0, 0, -20]);
  letters('last', timed, [0, 0, 0, 64], [0, 0, 0, -30]);
  for (const shot of ['entrance', 'hold', 'expired']) {
    assert.equal(ink(pictures[shot], original).count + ink(pictures[shot], cropped).count, 0, shot + ' 组合子层时段错误');
  }
  letters('partial', original, [255, 255, 0, 0]);
  letters('full', original, [255, 255, 255, 255]);
  letters('start', reader, [0, 0, 0, 0]);
  letters('entrance', reader, [255, 0, 0, 0]);
  letters('partial', reader, [255, 255, 0, 0]);
  letters('full', reader, [255, 255, 255, 255]);
  for (const shot of ['start', 'entrance', 'partial', 'full', 'loaded', 'replayed', 'resident']) {
    const body = ink(pictures[shot], shadow), cast = ink(pictures[shot], shadow, 1);
    assert.ok(body.count > 100 && cast.count > 100, shot + ' 漂浮文字缺少正文或阴影');
    near(cast.top + cast.height / 2 - body.top - body.height / 2, 5, 2, shot + ' 动画阴影的纵向偏移');
    near(cast.left - body.left, 80, 5, shot + ' 动画阴影的横向偏移');
  }
  near(ink(pictures.start, shadow).top - ink(pictures.full, shadow).top, 48, 2, '漂浮文字上下边界');
  for (const shot of ['partial', 'full']) checkClip(pictures[shot], shot);
  checkFonts(pictures.start);
  for (const [shot, peak] of Object.entries({ start: 255, entrance: 159, full: 64, leaving: 64, expired: 255, resident: 64 })) {
    near(ink(pictures[shot], pulse).peak, peak, 14, shot + ' 常驻文字呼吸亮度');
  }
  assert.equal(ink(pictures.empty, { left: 0, top: reader.top, width, height: reader.height * 3 }).count, 0, '回退至首句后舞台文字残留');
}

const temporaryPaths = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
await fs.mkdir(scratch);
try {
  Object.assign(process.env, { TEMP: scratch, TMP: scratch, TMPDIR: scratch });
  const fixture = await createFixture();
  fixture.project = authorPlaybackProject(fixture.project);
  assert.deepEqual(validateProject(fixture.project).filter(issue => issue.severity === 'error'), []);
  const saved = await run('save', fixture);
  assert.equal(await run('load', fixture), saved);
  await checkPictures();
  console.log('Godot 舞台文字通过，覆盖逐字、入场、持续、定时退场、常驻、字号斜体、组合裁切、暂停、跨进程读档与回退。');
} finally {
  for (const [key, value] of Object.entries(temporaryPaths)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  assert.equal(await fs.realpath(scratch), scratch);
  await fs.rm(scratch, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
}
