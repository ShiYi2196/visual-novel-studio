import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import type { Project, StoryLine, TextPresentation } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { validateProject } from '../../src/core/validate';
import { createGodotSession, godotExecutable } from '../../src/desktop/godot-session';
import { assetSourcePath } from '../../src/desktop/project-store';
import { compileGodotStory } from '../../src/runtime/godot-story';
import { saveAuthorUiFixture } from './author-ui-desktop-fixture';

const prefix = 'story-screen-text';
const shot = (label: string) => `${prefix}-${label}.png`;
const rgb = (hex: string) => Buffer.from(hex.slice(1), 'hex');
const backdrop = rgb('#244d68'), paper = '#101828', speaker = '#ff9bdb';
const ivory = '#fff4de', gold = '#ffcf53', jade = '#56ffcd', outline = '#cc305c';
const fontSize = 40, words = '江上归舟';
const placements = {
  center: {},
  left: { align: 'left' },
  right: { align: 'right', x: .65, y: .61, width: .36 },
  title: { x: .43, y: .18, width: .65, color: gold, sizeScale: 1.6, textEffects: { outlineWidth: 4, outlineColor: outline } },
  subtitle: { x: .56, y: .86, width: .75, color: jade, sizeScale: .8, align: 'center' },
} as const;
const upper = '远山如黛水如烟', lower = '一叶归舟';
const couplet = { x: .625, y: .55 };
const paced = { x: .375, y: .52, width: .5, color: jade, speed: 'cps', cps: 4 } as const;
const firstRow = '江上风起\n', moon = firstRow + '明月';

function buildStory(project: Project) {
  project.name = '江上归舟 · 画面字幕';
  project.playerDefaults = { textSpeed: 0 };
  Object.assign(project.ui, { fontAssetId: 'song', fontSize, textColor: ivory, background: paper, dialogueHeight: .32, dialogueOpacity: 1 });
  const speakerId = 'boatman';
  project.characters.push({ id: speakerId, name: '渡船人', color: speaker, expressions: [] });
  const ordinary = (id: string): StoryLine => ({ id, speakerId, text: '日落前，我们就能到家。', actions: [] });
  const screen = (id: string, text: string, style: TextPresentation): StoryLine => ({ id, speakerId, text, actions: [],
    textPresentation: { placement: 'screen', speed: 'instant', ...style } });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [
    { ...ordinary('before'), actions: [{ kind: 'background', assetId: 'solid', transition: 'none' }] },
    ...Object.entries(placements).map(([id, style]) => screen(id, words, style)),
    screen('breaks', `${upper}\n${lower}`, { ...couplet, width: .5 }),
    screen('wrap', upper + lower, { ...couplet, width: 300 / 1280, speed: 'duration', duration: 2.75 }),
    { ...screen('paced', moon + '照归舟', paced), textPauses: [{ at: 5, seconds: .5 }],
      textSpans: [{ start: 5, end: 7, style: { color: gold, sizeScale: 1.5, speed: 2 } }] },
    ordinary('after'),
    { ...screen('boat_title', '江　上　归　舟', { x: .565, y: .12, width: .65, fontAssetId: 'brush', sizeScale: 1.6,
      color: '#ffdea0', textEffects: { outlineWidth: 2, outlineColor: '#291812' } }),
      actions: [{ kind: 'background', assetId: 'boat', transition: 'none' }] },
    { ...screen('boat_caption', '山回水转，故乡已在眼前。', { y: .875, sizeScale: .9, textEffects: { outlineWidth: 3, outlineColor: '#21171a' } }),
      textSpans: [{ start: 5, end: 7, style: { color: '#ffd077' } }] },
  ];
  requireProjectFormat(project, pageAndBindingFormat(project));
}

type Step = {
  lineId: string; key?: 'advance' | 'toggle' | 'clean' | 'pause' | 'resume' | 'save' | 'load'; click?: { x: number; y: number };
  width?: number; visible?: string; tick?: number; paused?: boolean; hidden?: boolean; shot?: string;
};

function screenSteps(): Step[] {
  const next = (lineId: string, label = lineId): Step => ({ lineId, key: 'advance', shot: label });
  const reveal = (visible: string, tick: number, label?: string): Step => ({ lineId: 'paced', visible, tick, shot: label });
  const partial: Step = { lineId: 'paced', visible: moon };
  const click = { x: paced.x - .05, y: paced.y + .05 };
  return [
    { lineId: 'before', width: 1280, shot: 'before' }, next('center', 'center-tools'),
    { lineId: 'center', key: 'toggle', hidden: true, shot: 'tools-only' }, { lineId: 'center', key: 'toggle' },
    { lineId: 'center', key: 'clean', shot: 'center' }, { lineId: 'center', key: 'toggle', hidden: true, shot: 'hidden' },
    { lineId: 'center', key: 'toggle', shot: 'restored' }, next('left'), next('right'), next('title'),
    { lineId: 'title', width: 960, shot: 'title-small' }, { ...next('subtitle'), width: 1280 }, next('breaks'),
    { ...next('wrap', 'wrap-empty'), visible: '' }, { lineId: 'wrap', tick: 1.75, visible: upper, shot: 'wrap-first' },
    { lineId: 'wrap', tick: .9375, visible: upper + '一叶归' }, { lineId: 'wrap', tick: .0625, shot: 'wrap' },
    { lineId: 'wrap', width: 960, shot: 'wrap-small' },
    { ...next('paced', 'empty'), visible: '', width: 1280 }, reveal('', .1875), reveal('江', .0625, 'first'),
    reveal(firstRow, .75, 'wait'), reveal(firstRow, .5625, 'hold'), reveal(firstRow + '明', .0625, 'moon'),
    reveal(moon, .125, 'partial'), { ...partial, key: 'clean', shot: 'typing-tools' },
    { ...partial, key: 'pause', tick: 3, paused: true, shot: 'paused' }, { ...partial, click, tick: 1, paused: true, shot: 'blocked' },
    { ...partial, key: 'resume', tick: .1875, shot: 'resumed' }, { ...partial, key: 'clean' },
    { ...partial, key: 'save', shot: 'saved' }, { ...partial, key: 'toggle', hidden: true, shot: 'partial-hidden' },
    { ...partial, click: { x: .85, y: .7 }, shot: 'partial-restored' }, { ...partial, width: 960, shot: 'partial-small' },
    reveal(moon + '照', .0625, 'continued-small'), { lineId: 'paced', click, shot: 'completed-small' },
    { lineId: 'paced', width: 1280, shot: 'completed' }, { lineId: 'paced', tick: 4, shot: 'stable' },
    { lineId: 'paced', key: 'clean' }, next('after'), { lineId: 'paced', key: 'load', shot: 'loaded' },
    next('after', 'after-load'), { lineId: 'after', key: 'clean', shot: 'after-clean' }, next('boat_title', 'boatTitle'),
    { lineId: 'boat_title', key: 'toggle', hidden: true, shot: 'boat' }, { lineId: 'boat_title', key: 'toggle', shot: 'boat-restored' },
    next('boat_caption', 'boatCaption'),
  ];
}

function distance(data: Buffer, index: number, target: Buffer, offset = 0) {
  return Math.max(Math.abs(data[index] - target[offset]), Math.abs(data[index + 1] - target[offset + 1]), Math.abs(data[index + 2] - target[offset + 2]));
}

function pixels(image: PNG, color?: string, start = 0, end = image.height, background?: PNG) {
  const target = color ? rgb(color) : undefined;
  const colorTolerance = color === ivory && image.width < 1280 ? 64 : 32;
  let left = image.width, top = image.height, right = -1, bottom = -1, count = 0;
  for (let row = start; row < end; row++) {
    for (let column = 0; column < image.width; column++) {
      const index = (row * image.width + column) * 4;
      if (target) {
        if (distance(image.data, index, target) > colorTolerance) continue;
      } else if (distance(image.data, index, background?.data ?? backdrop, background ? index : 0) <= 6) continue;
      count++;
      left = Math.min(left, column); right = Math.max(right, column);
      top = Math.min(top, row); bottom = Math.max(bottom, row);
    }
  }
  return { count, left, right, top, bottom, width: right - left + 1, height: bottom - top + 1,
    centerX: (left + right + 1) / 2, centerY: (top + bottom + 1) / 2 };
}

type Ink = ReturnType<typeof pixels>;

function near(actual: number, expected: number, tolerance: number, label: string) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label} 应为 ${expected} ± ${tolerance} 像素，实际 ${actual}`);
}

function onlyText(image: PNG, label: string, ...layers: Ink[]) {
  const all = pixels(image);
  assert.ok(layers.every(layer => layer.count > 24), `${label} 缺少正文像素：${JSON.stringify(layers)}`);
  assert.ok(all.left >= Math.min(...layers.map(layer => layer.left)) - 6 && all.right <= Math.max(...layers.map(layer => layer.right)) + 6
    && all.top >= Math.min(...layers.map(layer => layer.top)) - 6 && all.bottom <= Math.max(...layers.map(layer => layer.bottom)) + 6,
    `${label} 正文外出现了对白框、说话人、提示或残留像素：${JSON.stringify(all)}`);
}

function checkLine(image: PNG, label: string, style: TextPresentation) {
  const ink = pixels(image, style.color ?? ivory);
  const em = fontSize * (style.sizeScale ?? 1) * image.width / 1280;
  const anchor = style.align === 'left' ? ink.left : style.align === 'right' ? ink.right + 1 : ink.centerX;
  const offset = style.align === 'left' ? -.5 : style.align === 'right' ? .5 : 0;
  near(anchor, ((style.x ?? .5) + offset * (style.width ?? .8)) * image.width, em * .28, `${label} 横向对齐点`);
  near(ink.centerY, (style.y ?? .5) * image.height, em * .32, `${label} 字形纵向中心`);
  near(ink.width, words.length * em, em * .32, `${label} 整句宽度`);
  near(ink.height, em, em * .28, `${label} 字形高度`);
  if (style.textEffects?.outlineWidth) {
    const stroke = pixels(image, outline);
    assert.ok(stroke.count > 100 && stroke.left < ink.left && stroke.right > ink.right && stroke.top < ink.top && stroke.bottom > ink.bottom,
      `${label} 缺少包围字形的彩色描边`);
    const extra = style.textEffects.outlineWidth * 2 * image.width / 1280;
    near(stroke.width - ink.width, extra, 4, `${label} 描边增加的宽度`);
    near(stroke.height - ink.height, extra, 4, `${label} 描边增加的高度`);
    onlyText(image, label, ink, stroke);
  } else onlyText(image, label, ink);
}

function checkRows(image: PNG, label: string) {
  const middle = Math.round(image.height * couplet.y), em = fontSize * image.width / 1280;
  const first = pixels(image, ivory, 0, middle), second = pixels(image, ivory, middle);
  onlyText(image, label, first, second);
  for (const [index, row] of [first, second].entries()) {
    near(row.width, (index ? lower : upper).length * em, em * .32, `${label} 第 ${index + 1} 行宽度`);
    near(row.height, em, em * .28, `${label} 第 ${index + 1} 行高度`);
    near(row.centerX, couplet.x * image.width, em * .25, `${label} 第 ${index + 1} 行中心`);
  }
  assert.ok(second.top > first.bottom + 1, `${label} 两行文字重叠`);
  near((first.top + second.bottom + 1) / 2, middle, em * .32, `${label} 两行整体纵向中心`);
}

function checkPrefix(partial: PNG, full: PNG, label: string) {
  assert.deepEqual([partial.width, partial.height], [full.width, full.height]);
  let drawn = 0, moved = 0;
  for (let index = 0; index < partial.data.length; index += 4) {
    if (distance(partial.data, index, backdrop) <= 8) continue;
    drawn++;
    if (distance(partial.data, index, full.data, index) > 6) moved++;
  }
  assert.ok(drawn > 24 && moved < drawn * .01, `${label} 已显示的字形在后续逐字或补全时发生位移：${moved}/${drawn}`);
}

function checkPaced(pictures: Record<string, PNG>, suffix: string) {
  const partial = pictures['partial' + suffix], full = pictures['completed' + suffix];
  const em = fontSize * full.width / 1280, center = paced.x * full.width;
  const first = pixels(partial, jade), focus = pixels(partial, gold), tail = pixels(full, jade, first.bottom + 1);
  onlyText(partial, 'partial' + suffix, first, focus);
  onlyText(full, 'completed' + suffix, first, focus, tail);
  near(first.width, 4 * em, .32 * em, '逐字第一行宽度');
  near(first.centerX, center, .25 * em, '逐字第一行中心');
  near(focus.width, 3 * em, .5 * em, '局部两字放大宽度');
  near(focus.height, 1.5 * em, .2 * em, '局部放大字号');
  near(tail.width, 3 * em, .35 * em, '局部之后还原字号');
  assert.ok(focus.top > first.bottom && focus.right < tail.left && focus.height > first.height * 1.25, '局部颜色、字号或换行位置错误');
  near((focus.left + tail.right + 1) / 2, center, .25 * em, '逐字第二行中心');
  near((first.top + Math.max(focus.bottom, tail.bottom) + 1) / 2, paced.y * full.height, .45 * em, '逐字整体纵向中心');
  checkPrefix(partial, full, 'partial' + suffix);
}

function checkBoat(pictures: Record<string, PNG>, original: PNG) {
  const background = pictures.boat;
  let samples = 0, matched = 0;
  for (let row = 12; row < background.height; row += 24) for (let column = 12; column < background.width; column += 24) {
    const sourceRow = Math.floor((row + .5) * original.height / background.height);
    const sourceColumn = Math.floor((column + .5) * original.width / background.width);
    if (distance(background.data, (row * background.width + column) * 4, original.data, (sourceRow * original.width + sourceColumn) * 4) < 28) matched++;
    samples++;
  }
  assert.ok(matched > samples * .92, '隐藏字幕后没有显示哀鸿渡船背景');
  for (const [label, horizontal, vertical] of [['boatTitle', .565, .12], ['boatCaption', .5, .875]] as const) {
    const changed = pixels(pictures[label], undefined, 0, background.height, background);
    assert.ok(changed.count > 500 && changed.height < background.height * .14, `${label} 字幕为空或出现多余界面`);
    near(changed.centerX, horizontal * background.width, 28, `${label} 横向中心`);
    near(changed.centerY, vertical * background.height, 22, `${label} 纵向中心`);
  }
}

async function verifyPictures(directory: string, steps: Step[], original: PNG) {
  const pictures: Record<string, PNG> = {};
  let width = 1280;
  for (const step of steps) {
    width = step.width ?? width;
    if (!step.shot) continue;
    const image = PNG.sync.read(await fs.readFile(path.join(directory, shot(step.shot))));
    assert.deepEqual([image.width, image.height], [width, width * 9 / 16], `${step.shot} 与目标窗口尺寸不符`);
    pictures[step.shot] = image;
  }
  const same = (name: string, reference: string, belowToolbar = false) => {
    const image = pictures[name], other = pictures[reference];
    const start = belowToolbar ? Math.floor(image.height * .25) * image.width * 4 : 0;
    assert.ok(image.data.subarray(start).equals(other.data.subarray(start)), `${name} 与 ${reference} 的舞台像素不一致`);
  };
  const normal = pictures.before, bottom = normal.height / 2;
  assert.ok(pixels(normal, paper, bottom).count > normal.width * normal.height * .18, '普通对白对照帧缺少对白框');
  const name = pixels(normal, speaker, bottom), body = pixels(normal, ivory, bottom);
  assert.ok(name.count > 40 && body.count > 150 && name.bottom < body.top && body.left < normal.width * .15, '普通对白缺少说话人或左对齐正文');
  same('after', 'before', true);
  same('after-load', 'before', true);
  const hint = pixels(pictures['after-load'], undefined, bottom, normal.height, pictures['after-clean']);
  assert.ok(hint.count > 50 && hint.left > normal.width / 2 && hint.bottom < body.top, '读档后切回普通对白没有恢复右侧输入提示');
  for (const label of ['hidden', 'wrap-empty', 'empty', 'partial-hidden']) {
    assert.equal(pixels(pictures[label]).count, 0, `${label} 纯色舞台上仍有可见内容`);
  }
  for (const [label, style] of Object.entries(placements)) checkLine(pictures[label], label, style);
  checkLine(pictures['title-small'], 'title-small', placements.title);
  const toolbar = pictures['tools-only'], chrome = pixels(toolbar);
  assert.ok(chrome.count > 500 && chrome.bottom < toolbar.height * .25, '隐藏字幕后应只剩顶部工具栏');
  const header = Math.floor(toolbar.height * .25) * toolbar.width * 4;
  assert.ok(pictures['center-tools'].data.subarray(0, header).equals(toolbar.data.subarray(0, header)), '居中字幕在工具栏附近出现了多余内容');
  same('center-tools', 'center', true);
  same('restored', 'center');
  for (const label of ['breaks', 'wrap', 'wrap-small']) checkRows(pictures[label], label);
  const wrapped = pictures['wrap-first'];
  const firstLine = pixels(wrapped, ivory);
  near(firstLine.width, upper.length * fontSize, 12, '自动换行首行可见宽度');
  near(firstLine.height, fontSize, 12, '自动换行首行可见高度');
  onlyText(wrapped, 'wrap-first', firstLine);
  checkPrefix(wrapped, pictures.wrap, 'wrap-first');
  checkPaced(pictures, '');
  checkPaced(pictures, '-small');
  near(pixels(pictures.first, jade).width, fontSize, 12, '首字宽度');
  near(pixels(pictures.wait, jade).width, 4 * fontSize, 12, '停顿前第一行宽度');
  assert.equal(pixels(pictures.wait, gold).count, 0, '停顿期间提前画出第二行');
  near(pixels(pictures.moon, gold).width, 1.5 * fontSize, 15, '局部变速首字宽度');
  for (const label of ['first', 'wait', 'moon']) checkPrefix(pictures[label], pictures.partial, label);
  const tailStart = pixels(pictures['partial-small'], jade).bottom + 1;
  near(pixels(pictures['continued-small'], jade, tailStart).width, fontSize * .75, 9, '缩放后续写的首字宽度');
  checkPrefix(pictures['continued-small'], pictures['completed-small'], 'continued-small');
  same('hold', 'wait');
  for (const label of ['typing-tools', 'paused', 'blocked', 'resumed']) same(label, 'partial', true);
  same('saved', 'partial');
  same('partial-restored', 'partial');
  same('stable', 'completed');
  same('loaded', 'completed', true);
  same('boat-restored', 'boatTitle');
  checkBoat(pictures, original);
}

export async function checkGodotScreenText({ root, resources, scratch, output }: { root: string; resources: string; scratch: string; output: string }) {
  const executable = await godotExecutable(resources, true);
  const isolated = await fs.realpath(scratch);
  const temp = path.relative(isolated, await fs.realpath(os.tmpdir()));
  assert.ok(!path.isAbsolute(temp) && !temp.startsWith('..'), '画面字幕验收临时目录必须位于本次隔离目录内');
  const session = await createGodotSession();
  try {
    const relative = path.relative(isolated, await fs.realpath(session.root));
    assert.ok(relative && !path.isAbsolute(relative) && !relative.startsWith('..'), '画面字幕验收会话不在隔离目录内');
    const fixture = await saveAuthorUiFixture(session.root, 'Godot 画面字幕', async ({ project, fixtureDirectory }) => {
      await fs.mkdir(path.join(fixtureDirectory, 'assets'));
      const solid = new PNG({ width: 160, height: 90 });
      solid.data.fill(Buffer.from([...backdrop, 255]));
      await fs.writeFile(path.join(fixtureDirectory, 'assets/solid.png'), PNG.sync.write(solid), { flag: 'wx' });
      project.assets.push({ id: 'solid', name: '青蓝底', kind: 'image', category: 'scene', path: 'assets/solid.png' });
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
    const steps = screenSteps();
    const shots = steps.flatMap(step => step.shot ? [shot(step.shot)] : []);
    assert.equal(new Set(shots).size, shots.length, '画面字幕截图名称重复');
    await fs.writeFile(path.join(session.root, `${prefix}-plan.json`), JSON.stringify({ nodeId: passage.id, lines, steps }), { flag: 'wx' });
    const script = 'story_screen_text_acceptance.gd';
    await fs.copyFile(path.join(root, 'tests', 'godot', script), path.join(session.player, script));
    const args = ['--path', session.player, '--max-fps', '60', '--log-file', path.join(session.root, 'godot.log'), '--script', `res://${script}`, '--', session.book];
    const profile = fixture.profile, temporary = path.join(profile, 'temp');
    const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
      TEMP: temporary, TMP: temporary, TMPDIR: temporary };
    const reportName = `${prefix}-report.json`;
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, env, windowsHide: true, timeout: 40000, maxBuffer: 4000000 })
      .finally(async () => {
        for (const file of await fs.readdir(session.root)) {
          if (file === reportName || shots.includes(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file));
        }
      });
    const log = (stdout + '\n' + stderr).split(/\r?\n/).filter(line => !line.startsWith('VNS_GODOT:')).join('\n');
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
    assert.match(log, /VNS_STORY_SCREEN_TEXT_ACCEPTED/);
    const report = JSON.parse(await fs.readFile(path.join(session.root, reportName), 'utf8'));
    assert.deepEqual(report.errors, []);
    assert.equal(report.samples.length, steps.length);
    const boat = fixture.project.assets.find(asset => asset.id === 'boat')!;
    await verifyPictures(session.root, steps, PNG.sync.read(await fs.readFile(assetSourcePath(fixture.fixtureDirectory, boat))));
    console.log(`Godot 画面字幕 ${steps.length} 个采样点、${shots.length} 张截图通过：字形定位、对齐、描边与局部字号、换行、逐字、缩放、隐藏恢复、暂停读档与切回对白。`);
  } finally { await session.dispose(); }
}
