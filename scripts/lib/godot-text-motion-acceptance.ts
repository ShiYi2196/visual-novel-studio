import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { textOrders, type Project, type StoryLine, type TextPresentation } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { textRevealPlan } from '../../src/core/text-presentation';
import { validateProject } from '../../src/core/validate';
import { createGodotSession, godotExecutable } from '../../src/desktop/godot-session';
import { assetSourcePath } from '../../src/desktop/project-store';
import { compileGodotStory } from '../../src/runtime/godot-story';
import { saveAuthorUiFixture } from './author-ui-desktop-fixture';

const prefix = 'story-text-motion', reportName = `${prefix}-report.json`;
const fileName = (label: string) => `${prefix}-${label}.png`;
const width = 1280, height = 720, em = 64;
const words = '江上归舟', waves = '江上明月归舟';
const red = '#ff0000', green = '#00ff00', blue = '#0000ff';
const ordered = textOrders.map(order => ({ order, style: { speed: 'cps', cps: 4, entrance: 'fade', entranceTime: 1 / 64,
  entranceAnimation: { order } } } as const));
const poses = { flip: { entrance: 'flip' }, zoom: { entrance: 'zoom' }, rotate: { entrance: 'fade', rotation: 180 } } as const;

function buildStory(project: Project) {
  project.name = '江上归舟 · 文字动画';
  project.playerDefaults = { textSpeed: 0 };
  Object.assign(project.ui, { fontAssetId: 'song', fontSize: em, textColor: '#ffffff', background: '#002040', dialogueHeight: .35, dialogueOpacity: 1 });
  const speakerId = 'boatman';
  project.characters.push({ id: speakerId, name: '渡船人', color: '#ffdf70', expressions: [] });
  const plain = (id: string): StoryLine => ({ id, speakerId, text: words, actions: [] });
  const screen = (id: string, text: string, style: TextPresentation): StoryLine => ({ ...plain(id), text,
    textPresentation: { placement: 'screen', ...style } });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [
    { ...plain('before'), actions: [{ kind: 'background', assetId: 'solid', transition: 'none' }] },
    { ...plain('drift'), textPresentation: { speed: 'cps', cps: 2, entrance: 'fade', entranceTime: .5, entranceAnimation: { x: 48, y: 24 } } },
    { ...plain('breath'), textPresentation: { speed: 'instant', loop: 'pulse', loopStrength: 75, loopSpeed: 1 } },
    ...ordered.map(({ order, style }) => screen(order, words, style)),
    ...Object.entries(poses).map(([id, pose]) => screen(id, words, { speed: 'cps', cps: 4, entrance: pose.entrance, entranceTime: .25,
      entranceAnimation: { opacity: 1, rotation: 'rotation' in pose ? pose.rotation : 0 } })),
    screen('layers', '舟', { color: red, speed: 'cps', cps: 2, entrance: 'fade', entranceTime: .5, entranceAnimation: { x: 96, y: -80 },
      textEffects: { outlineWidth: 4, outlineColor: green, shadowX: 88, shadowY: 16, shadowColor: blue, shadowOpacity: 1 } }),
    { ...screen('rows', '江上\n归舟明月', { width: em * 2.5 / width, color: red, speed: 'cps', cps: 2, entrance: 'drop', entranceTime: .5 }),
      textPauses: [{ at: 3, seconds: .25 }], textSpans: [
        { start: 3, end: 4, style: { color: green, speed: 2, entrance: 'none' } },
        { start: 4, end: 5, style: { color: blue, entrance: 'rise', entranceTime: 1 } },
      ] },
    { ...screen('loops', waves, { color: red, speed: 'cps', cps: 4, entrance: 'fade', entranceTime: .25, loop: 'wave', loopStrength: 16, loopSpeed: 1 }),
      textSpans: [{ start: 1, end: 2, style: { loop: 'none' } },
        { start: 2, end: 3, style: { color: blue, loop: 'pulse', loopStrength: 75, loopSpeed: 1 } },
        { start: 3, end: 4, style: { color: green, loop: 'shake', loopStrength: 10 } }] },
    plain('after'),
    { ...screen('boat_title', '江　上　归　舟', { fontAssetId: 'brush', color: '#ffdf99', y: .18, speed: 'cps', cps: 4, entrance: 'rise', entranceTime: .5,
      loop: 'wave', loopStrength: 10, loopSpeed: 1, textEffects: { outlineWidth: 2, outlineColor: '#291812' } }),
      actions: [{ kind: 'background', assetId: 'boat', transition: 'none' }] },
  ];
  requireProjectFormat(project, pageAndBindingFormat(project));
}

type Step = { lineId: string; shot: string; key?: 'advance' | 'pause' | 'resume' | 'save' | 'load' | 'clean'; tick?: number;
  typing?: boolean; paused?: boolean; mask?: boolean[] };

function motionSteps(): Step[] {
  const next = (lineId: string, shot = lineId): Step => ({ lineId, shot, key: 'advance' });
  const sample = (lineId: string, shot: string, tick: number, typing = true): Step => ({ lineId, shot, tick, typing });
  const orders = ordered.flatMap(({ order, style }) => {
    const { starts, seconds } = textRevealPlan(style, words, 0);
    const times = [...new Set(starts)].sort((first, second) => first - second);
    let elapsed = 0;
    return times.map((start, index) => {
      const last = index === times.length - 1;
      const time = last ? seconds : (start + style.entranceTime + times[index + 1]) / 2;
      const step = sample(order, last ? order : `${order}-${index}`, time - elapsed, !last);
      if (!index) step.key = 'advance';
      elapsed = time;
      return { ...step, mask: starts.map(value => value <= time) };
    });
  });
  const loop = (shot: string, tick: number) => sample('loops', shot, tick, false);
  return [
    { lineId: 'before', key: 'clean', shot: 'before' }, { ...next('drift', 'empty'), typing: true }, sample('drift', 'dim', .625),
    { ...sample('drift', 'paused', 2), key: 'pause', paused: true }, { ...sample('drift', 'bright', .25), key: 'resume' },
    next('drift', 'completed'), next('breath'), ...[1, 2, 3].map(index => sample('breath', `breath-${index}`, .25, false)),
    ...orders,
    ...Object.keys(poses).flatMap(id => {
      const time = id === 'flip' ? .25 : .375;
      return [{ ...next(id), tick: time, typing: true }, sample(id, `${id}-full`, 1.25 - time, false)];
    }),
    { ...next('layers', 'layers-empty'), typing: true }, sample('layers', 'layers-moving', .75), sample('layers', 'layers', .25, false),
    { ...next('rows', 'first-row'), tick: 1.375, typing: true }, sample('rows', 'override', .25), sample('rows', 'rise', .625),
    sample('rows', 'wrap', .375), sample('rows', 'rows', .875, false),
    { ...next('loops', 'partial'), tick: .625, typing: true }, { lineId: 'loops', shot: 'saved', key: 'save', typing: true },
    next('loops', 'loop-0'), { ...loop('loop-paused', 1.375), key: 'pause', paused: true }, { ...loop('shake-1', .03125), key: 'resume' },
    loop('shake-2', .03125), loop('shake-3', .03125), loop('loop-1', .03125),
    ...[2, 3, 4, 5, 6, 7, 8].map(index => loop(`loop-${index}`, .125)),
    next('after'), sample('after', 'still', .625, false), { lineId: 'loops', shot: 'loaded', key: 'load' },
    loop('loaded-quarter', .25), loop('loaded-half', .25), next('after', 'after-load'),
    { ...next('boat_title', 'boat-empty'), typing: true }, sample('boat_title', 'boat-enter', .875), sample('boat_title', 'boat', 1.375, false),
    sample('boat_title', 'boat-wave', .375, false),
  ];
}

const frame = { left: 0, top: 0, right: width, bottom: height };
type Sample = { actual: { file: string; body: typeof frame } };
type Pictures = Record<string, PNG>;

function cell(index: number, count = words.length) {
  const left = width / 2 + (index - count / 2) * em;
  return { ...frame, left, right: left + em };
}

function ink(image: PNG, area = frame, channel = 0, background?: PNG) {
  let left = width, right = -1, top = height, bottom = -1, count = 0, peak = 0;
  for (let row = area.top; row < area.bottom; row++) for (let column = area.left; column < area.right; column++) {
    const offset = (row * width + column) * 4 + channel;
    const value = background ? Math.abs(image.data[offset] - background.data[offset]) : image.data[offset];
    if (value < 24) continue;
    peak = Math.max(peak, value);
    count++;
    left = Math.min(left, column); right = Math.max(right, column);
    top = Math.min(top, row); bottom = Math.max(bottom, row);
  }
  return { count, peak, left, right, top, bottom, width: right - left + 1, height: bottom - top + 1,
    centerX: (left + right + 1) / 2, centerY: (top + bottom + 1) / 2 };
}

type Ink = ReturnType<typeof ink>;
const spread = (values: number[]) => Math.max(...values) - Math.min(...values);

function near(actual: number, expected: number, tolerance: number, label: string) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label} 应为 ${expected} ± ${tolerance}，实际 ${actual}`);
}

function moved(label: string, current: Ink, rest: Ink, horizontal: number, vertical: number, tolerance = 3) {
  assert.ok(current.count > 40 && rest.count > 40, `${label} 字形像素不足`);
  near(current.centerX - rest.centerX, horizontal, tolerance, `${label} 横移`);
  near(current.centerY - rest.centerY, vertical, tolerance, `${label} 纵移`);
}

function checkPose(name: string, image: PNG, full: PNG) {
  const source = ink(full, cell(0)), target = ink(image);
  moved(name, target, source, 0, 0, 5);
  if (name === 'zoom') {
    near(target.width, source.width / 2, 3, '半程缩放宽度');
    near(target.height, source.height / 2, 3, '半程缩放高度');
    return;
  }
  let best = 0;
  for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) {
    let common = 0;
    for (let row = 0; row < source.height; row++) for (let column = 0; column < source.width; column++) {
      if (full.data[((source.top + row) * width + source.left + column) * 4] < 24) continue;
      const horizontal = target.left + dx + (name === 'flip' ? source.width - 1 - column : source.height - 1 - row);
      const vertical = target.top + dy + (name === 'flip' ? row : column);
      if (image.data[(vertical * width + horizontal) * 4] >= 24) common++;
    }
    best = Math.max(best, 2 * common / (target.count + source.count));
  }
  assert.ok(best > .72, `${name} 与原字水平镜像或顺时针旋转 90 度的笔画相似度仅 ${best}`);
}

function checkLayers(pictures: Pictures) {
  const [fill, outline, shadow] = [0, 1, 2].map(channel => {
    const label = ['填充', '描边', '投影'][channel];
    assert.equal(ink(pictures['layers-empty'], frame, channel).count, 0, `入场前泄漏${label}`);
    const moving = ink(pictures['layers-moving'], frame, channel), full = ink(pictures.layers, frame, channel);
    moved(label, moving, full, 48, -40);
    near(moving.peak, 128, 24, `${label}半程亮度`);
    near(full.peak, 255, 8, `${label}完成亮度`);
    return full;
  });
  assert.ok(outline.left < fill.left && outline.right > fill.right && outline.top < fill.top && outline.bottom > fill.bottom, '描边未包围正文');
  moved('独立投影', shadow, fill, 88, 16);
}

function checkRows(pictures: Pictures) {
  const greenInk = (shot: string) => ink(pictures[shot], frame, 1);
  const blueInk = (shot: string) => ink(pictures[shot], frame, 2);
  const first = ink(pictures['first-row']), middle = greenInk('rows'), second = blueInk('rows');
  near(first.width, 2 * em, 14, '首行宽度');
  near(first.height, em, 14, '首行高度');
  assert.equal(greenInk('first-row').count + blueInk('first-row').count, 0, '换行和停顿后提前出字');
  moved('局部取消入场', greenInk('override'), middle, 0, 0, 1);
  near(greenInk('override').peak, 255, 5, '局部取消入场亮度');
  assert.equal(blueInk('override').count, 0, '局部变速后续字提前出现');
  moved('局部升起', blueInk('rise'), second, 0, 20.25);
  near(blueInk('rise').peak, 112, 20, '局部升起亮度');
  const bottom = { ...frame, top: middle.bottom + 1 };
  const last = ink(pictures.rows, bottom), entering = ink(pictures.wrap, bottom);
  assert.equal(ink(pictures.rise, bottom).count, 0, '自动折行提前出字');
  moved('折行后恢复整句落下', entering, ink(pictures.rows, { ...bottom, right: width / 2 }), 0, -20.25);
  near(entering.peak, 112, 20, '折行后亮度');
  near(last.width, 2 * em, em * .28, '末行宽度');
  assert.ok(first.bottom < middle.top && middle.right < second.left && second.bottom < last.top, '显式换行、自动折行或局部范围错位');
}

function checkLoops(pictures: Pictures, body: typeof frame) {
  const breathing = ['breath', 'breath-1', 'breath-2', 'breath-3'].map(name => ink(pictures[name], body));
  const pulse = (label: string, samples: Ink[]) => {
    for (const current of samples) moved(label, current, samples[0], 0, 0, 2);
    near(spread(samples.map(sample => sample.peak)), 255 * .75, 20, `${label} 明暗变化`);
  };
  pulse('对白呼吸', breathing);
  const visible = (name: string) => Array.from(waves, (_, index) =>
    ink(pictures[name], cell(index, waves.length), [0, 0, 2, 1, 0, 0][index]).count > 50);
  assert.deepEqual(visible('partial'), [true, true, false, false, false, false], '持续动画绕过逐字入场');
  const cycle = Array.from({ length: 9 }, (_, index) => `loop-${index}`);
  const loaded = ['loaded', 'loaded-quarter', 'loaded-half'];
  for (const name of [...cycle, ...loaded]) assert.ok(visible(name).every(Boolean), `${name} 补全或读档后漏字`);
  const wave = (name: string, index: number) => ink(pictures[name], cell(index, waves.length));
  const first = cycle.map(name => wave(name, 0)), last = cycle.map(name => wave(name, 5));
  for (const samples of [first, last]) {
    near(spread(samples.map(sample => sample.centerY)), 32, 5, '波浪峰谷差');
    near(spread(samples.map(sample => sample.centerX)), 0, 1, '波浪横向漂移');
    moved('一秒波浪周期', samples[8], samples[0], 0, 0, 1);
  }
  assert.ok(spread(first.map((sample, index) => sample.centerY - last[index].centerY)) > 12, '波浪缺少字间相位差');
  assert.ok(spread(loaded.map(name => wave(name, 0).centerY)) > 7, '读档后波浪停止');
  const fixed = wave('loop-0', 1);
  for (const name of cycle) assert.deepEqual(wave(name, 1), fixed, `${name} 局部无动画仍在移动`);
  pulse('局部呼吸', cycle.map(name => ink(pictures[name], frame, 2)));
  const shake = ['loop-0', 'shake-1', 'shake-2', 'shake-3'].map(name => ink(pictures[name], frame, 1));
  assert.ok(shake.every(sample => sample.count > 100), '抖动时字形消失');
  for (const axis of ['centerX', 'centerY'] as const) {
    const range = spread(shake.map(sample => sample[axis]));
    assert.ok(range > 2 && range <= 22, `抖动 ${axis} 变化范围异常：${range}`);
  }
}

function checkBoat(pictures: Pictures, original: PNG) {
  const background = pictures['boat-empty'];
  let matched = 0, total = 0;
  for (let row = 12; row < height; row += 24) for (let column = 12; column < width; column += 24) {
    const source = (Math.floor((row + .5) * original.height / height) * original.width + Math.floor((column + .5) * original.width / width)) * 4;
    const offset = (row * width + column) * 4;
    if ([0, 1, 2].every(channel => Math.abs(original.data[source + channel] - background.data[offset + channel]) < 28)) matched++;
    total++;
  }
  assert.ok(matched > total * .92, '未显示哀鸿渡船背景副本');
  const partial = ink(pictures['boat-enter'], frame, 0, background), full = ink(pictures.boat, frame, 0, background);
  assert.ok(partial.count > 100 && partial.right < width / 2 && full.count > partial.count * 1.5, '渡船示例字幕未逐字出现');
  near(full.centerX, width / 2, 24, '渡船字幕横向中心');
  near(full.centerY, height * .18, 24, '渡船字幕纵向中心');
  const change = ink(pictures['boat-wave'], frame, 0, pictures.boat);
  assert.ok(change.count > 200 && change.bottom < height * .35, '渡船示例波浪未持续或字幕外画面变化');
}

async function verifyPictures(directory: string, steps: Step[], samples: Sample[], boat: PNG) {
  const pictures: Pictures = {};
  for (const [index, { shot }] of steps.entries()) {
    const file = fileName(shot);
    assert.equal(samples[index].actual.file, file);
    const image = PNG.sync.read(await fs.readFile(path.join(directory, file)));
    assert.deepEqual([image.width, image.height], [width, height], `${file} 与窗口尺寸不符`);
    pictures[shot] = image;
  }
  const same = (name: string, reference: string) => assert.ok(pictures[name].data.equals(pictures[reference].data), `${name} 与 ${reference} 像素不一致`);
  const body = samples[0].actual.body;
  assert.ok(body.top > height / 2 && body.left < width * .15 && body.bottom <= height && body.right <= width, '普通对白正文区位置异常');
  const plain = ink(pictures.before, body);
  near(plain.width, words.length * em, 16, '普通对白宽度');
  assert.equal(ink(pictures.empty, body).count, 0, '首字入场前已有墨迹');
  const first = ink(pictures.before, { ...body, right: body.left + em });
  for (const [name, progress] of [['dim', .25], ['bright', .75]] as const) {
    const moving = ink(pictures[name], body);
    moved(name, moving, first, 48 * (1 - progress), 24 * (1 - progress));
    near(moving.peak, 255 * progress, 18, `${name} 淡入亮度`);
    near(moving.width, first.width, 4, `${name} 首字宽度`);
  }
  same('paused', 'dim');
  same('saved', 'partial');
  same('loop-paused', 'loop-0');
  same('loaded', 'loop-0');
  same('loaded-quarter', 'loop-2');
  same('loaded-half', 'loop-4');
  for (const name of ['completed', 'after', 'still', 'after-load']) same(name, 'before');
  const reference = Array.from(words, (_, index) => ink(pictures.forward, cell(index)));
  for (const { shot, mask } of steps) if (mask) {
    mask.forEach((shown, index) => {
      const count = ink(pictures[shot], cell(index)).count;
      assert.ok(reference[index].count > 100 && (shown ? Math.abs(count - reference[index].count) < 15 : count < 5),
        `${shot} 第 ${index + 1} 字「${words[index]}」应${shown ? '显示' : '隐藏'}，实际 ${count} 像素`);
    });
  }
  for (const name of Object.keys(poses)) {
    same(`${name}-full`, 'forward');
    checkPose(name, pictures[name], pictures.forward);
  }
  checkLayers(pictures);
  checkRows(pictures);
  checkLoops(pictures, body);
  checkBoat(pictures, boat);
}

export async function checkGodotTextMotion({ root, resources, scratch, output }: { root: string; resources: string; scratch: string; output: string }) {
  const executable = await godotExecutable(resources, true);
  const isolated = await fs.realpath(scratch);
  const inScratch = (directory: string) => {
    const relative = path.relative(isolated, directory);
    return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`);
  };
  assert.ok(inScratch(await fs.realpath(os.tmpdir())), '文字动画验收临时目录必须位于本次隔离目录内');
  await fs.mkdir(output, { recursive: true });
  assert.ok(!inScratch(await fs.realpath(output)), '文字动画证据目录不能位于临时目录内');
  const session = await createGodotSession();
  try {
    assert.ok(inScratch(await fs.realpath(session.root)), '文字动画会话不在隔离目录内');
    const fixture = await saveAuthorUiFixture(session.root, 'Godot 文字动画', async ({ project, fixtureDirectory }) => {
      await fs.mkdir(path.join(fixtureDirectory, 'assets'));
      const solid = new PNG({ width: 160, height: 90 });
      solid.data.fill(Buffer.from([0, 0, 0, 255]));
      await fs.writeFile(path.join(fixtureDirectory, 'assets/solid.png'), PNG.sync.write(solid), { flag: 'wx' });
      project.assets.push({ id: 'solid', name: '纯黑底', kind: 'image', category: 'scene', path: 'assets/solid.png' });
      for (const [id, name, source] of [['song', '思源宋体半粗', 'ai_ui_19cf6f5f583a75ec.otf'], ['brush', '喜鹊燕书体', 'ai_ui_3510f58115c3cc3c.ttf'],
        ['boat', '渡船', 'ai_story_boat.png']] as const) {
        const file = `assets/${source}`;
        await fs.copyFile(path.join(resources, 'templates', 'aihong', file), path.join(fixtureDirectory, file));
        project.assets.push({ id, name, path: file, kind: id === 'boat' ? 'image' : 'font', category: id === 'boat' ? 'scene' : 'font' });
      }
      buildStory(project);
    });
    assert.deepEqual(validateProject(fixture.project).filter(issue => issue.severity === 'error'), []);
    const story = compileGodotStory(fixture.project, {}, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    assert.deepEqual(await session.prepare(resources, fixture.project, fixture.fixtureDirectory, story, new AbortController().signal), []);
    const passage = fixture.project.nodes.find(node => node.kind === 'passage')!;
    const lines = Object.fromEntries(passage.lines.map(line => [line.id, line.text]));
    const steps = motionSteps(), shots = new Set(steps.map(step => fileName(step.shot)));
    assert.equal(shots.size, steps.length, '文字动画截图重名');
    await fs.writeFile(path.join(session.root, `${prefix}-plan.json`), JSON.stringify({ nodeId: passage.id, lines, steps }), { flag: 'wx' });
    const script = 'story_text_motion_acceptance.gd';
    await fs.copyFile(path.join(root, 'tests', 'godot', script), path.join(session.player, script));
    const args = ['--path', session.player, '--max-fps', '60', '--log-file', path.join(session.root, 'godot.log'), '--script', `res://${script}`, '--', session.book];
    const profile = fixture.profile, temporary = path.join(profile, 'temp');
    const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
      TEMP: temporary, TMP: temporary, TMPDIR: temporary };
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, env, windowsHide: true, timeout: 40000, maxBuffer: 4000000 })
      .finally(async () => {
        for (const file of await fs.readdir(session.root)) {
          if (file === reportName || shots.has(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file));
        }
      });
    const log = (stdout + '\n' + stderr).split(/\r?\n/).filter(line => !line.startsWith('VNS_GODOT:')).join('\n');
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
    assert.match(log, /VNS_STORY_TEXT_MOTION_ACCEPTED/);
    const report = JSON.parse(await fs.readFile(path.join(session.root, reportName), 'utf8'));
    assert.deepEqual(report.errors, []);
    assert.equal(report.samples.length, steps.length);
    const boat = fixture.project.assets.find(asset => asset.id === 'boat')!;
    await verifyPictures(session.root, steps, report.samples, PNG.sync.read(await fs.readFile(assetSourcePath(fixture.fixtureDirectory, boat))));
    console.log(`Godot 文字动画 ${shots.size} 帧通过：逐字顺序、淡入位移、字心变换、描边投影、局部与换行、持续动画、暂停补全和读档切句。`);
  } finally { await session.dispose(); }
}
