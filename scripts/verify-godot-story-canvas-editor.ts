import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { createProject, nodeSchema } from '../src/core/model';
import { insertTimelineAction } from '../src/core/performance-timeline';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { addProjectGraphs, projectGraphs } from '../src/core/project-resources';
import { createTimelinePreset } from '../src/core/timeline-component';
import { createVisualObject } from '../src/core/visual-object';
import { checkUiEventScrub, prepareUiEventScrub } from './lib/check-ui-event-scrub';
import { observeEmbeddedStory } from './lib/godot-embedded-acceptance';
import { closeLineSheet, lineSheetPreview, storySidePreview } from './lib/line-sheet-workspace';
import type { DesktopAcceptanceContext, DesktopAcceptanceFixture } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openStoryMode } from './lib/story-workspace';
import { expectWorkbenchSaved, workbenchSaveState } from './lib/ui-design-controls';

const backgrounds = { coast: [24, 64, 122], forest: [18, 91, 65] };
const lead = .5;
const presetName = '信号灯横移';
const button = (scope: Locator | Page, name: string) => scope.getByRole('button', { name, exact: true });
const field = (scope: Locator | Page, name: string) => scope.getByLabel(name, { exact: true });

function signal(moving: boolean) {
  const item = createVisualObject('solid');
  Object.assign(item, { name: '信号灯', width: .14, height: .16, color: '#f22c96', duration: moving ? 4 : 0 });
  Object.assign(item.keyframes[0], { x: moving ? .2 : .65, y: .34 });
  if (moving) {
    item.curves = { x: [0, 2, 4].map(at => ({ at, value: .2 + .15 * at, easing: 'linear' })) };
  } else item.persistent = true;
  return item;
}

async function fixture({ projectFile, name }: DesktopAcceptanceFixture) {
  const project = createProject(name);
  await fs.mkdir(path.join(path.dirname(projectFile), 'assets'));
  for (const [id, rgb] of Object.entries({ ...backgrounds, keeper: [255, 188, 24] })) {
    const png = new PNG({ width: 160, height: 90 });
    for (let i = 0; i < png.data.length; i += 4) png.data.set([...rgb, 255], i);
    const file = 'assets/' + id + '.png';
    await fs.writeFile(path.join(path.dirname(projectFile), file), PNG.sync.write(png), { flag: 'wx' });
    project.assets.push({ id, name: id, kind: 'image', path: file, width: png.width, height: png.height });
  }
  const background = (assetId: keyof typeof backgrounds) => ({ kind: 'background', assetId, transition: 'none' });
  project.characters.push({ id: 'pilot', name: '领航员', color: '#ffbc18',
    expressions: [{ id: 'idle', name: '平静', assetId: 'keeper' }] });
  const sheet = createLinePerformance('signal_sheet');
  putLineCue(sheet, addLineTrack(sheet, 'image').id, 0, signal(true));
  project.entryId = 'route';
  project.nodes = [
    { id: 'route', name: '岔路', kind: 'choice', prompt: '从哪里出发？', choices: [
      { id: 'sea', text: '海岸', target: 'sea_path' }, { id: 'woods', text: '树林', target: 'woods_path' },
    ] },
    { id: 'sea_path', name: '海岸', kind: 'passage', next: 'merge', lines: [
      { id: 'sea_line', text: '沿着海岸走。', actions: [background('coast')] },
    ] },
    { id: 'woods_path', name: '树林', kind: 'passage', next: 'merge', lines: [
      { id: 'woods_line', text: '穿过树林。', actions: [background('forest')] },
    ] },
    { id: 'merge', name: '汇合', kind: 'passage', next: 'harbor', lines: [
      { id: 'motion', text: '信号灯向右移动。', actions: [{ kind: 'pause', seconds: lead }, sheet] },
      { id: 'blue', text: '海岸。', actions: [background('coast')] },
      { id: 'green', text: '树林。', actions: [background('forest')] },
    ] },
    { id: 'harbor', name: '港口', kind: 'passage', next: 'inspect', lines: [
      { id: 'beacon', text: '信号灯停在港口上方。', actions: [background('coast'), signal(false)] },
    ] },
    { id: 'inspect', name: '灯塔', kind: 'interaction', prompt: '寻找领航员。', showHints: true, timeoutSeconds: 0,
      hotspots: [{ id: 'pier', name: '查看码头', x: .1, y: .35, width: .21, height: .19, target: 'reply' }], cancel: 'finish' },
    { id: 'reply', name: '领航员', kind: 'passage', next: 'finish', lines: [
      { id: 'pilot_line', text: '从树林旁出发。', textPresentation: { placement: 'screen', x: .5, y: .2, width: .5 },
        actions: [background('forest'), { kind: 'show', characterId: 'pilot', expressionId: 'idle', instanceId: '2',
          x: .25, y: .61, scale: 1, layer: 5, transition: 'none', lifetime: 'line' }] },
    ] },
    { id: 'finish', name: '结束', kind: 'end' },
    { id: 'island_path', name: '林间小径', kind: 'passage', next: 'island', lines: [
      { id: 'trail', text: '树梢传来鸟鸣。', actions: [background('forest')] },
    ] },
    { id: 'island', name: '孤岛', kind: 'interaction', prompt: '寻找小鸟。', showHints: true, timeoutSeconds: 0,
      hotspots: [{ id: 'bird', name: '查看树梢', x: .1, y: .15, width: .21, height: .19, target: 'finish' }], cancel: 'finish' },
  ].map((node, index) => nodeSchema.parse({ ...node, sceneId: project.scenes[0].id, x: 260 * index, y: 120 }));
  const graph = createTimelinePreset(project, presetName);
  addProjectGraphs(project, graph);
  insertTimelineAction(project, graph, signal(true), 0, 'track_performance');
  prepareUiEventScrub(project, graph);
  return withAuthorWorkflowFormat(project);
}

// 原生窗口可能有黑边。用作品坐标比较色块，不把两种窗口尺寸或 DPR 当作内容差异。
function pixels(png: Buffer) {
  const { data, width, height } = PNG.sync.read(png);
  const scale = Math.min(width / 1280, height / 720);
  const dx = (width - 1280 * scale) / 2, dy = (height - 720 * scale) / 2;
  const offset = 4 * (Math.floor(dy + 72 * scale) * width + Math.floor(dx + 64 * scale));
  const background = [...data.subarray(offset, offset + 3)];
  let left = 1280, right = 0, top = 720, bottom = 0, count = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] < 215 || data[i + 1] > 80 || data[i + 2] < 115 || data[i + 3] < 250) continue;
    const x = (i / 4 % width - dx) / scale, y = (Math.floor(i / 4 / width) - dy) / scale;
    if (y > 460) continue;
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y); count++;
  }
  const marker = { left, right, top, bottom };
  return { width, height, background, marker, count, rgba: createHash('sha256').update(data).digest('hex') };
}

type Pixels = ReturnType<typeof pixels>;
function checkBackground(image: Pixels, expected: keyof typeof backgrounds) {
  assert.ok(image.background.every((value, i) => Math.abs(value - backgrounds[expected][i]) <= 2),
    '预期背景 ' + expected + '，实际 ' + image.background.join(','));
}

function checkSignal(image: Pixels, x: number) {
  const { left, right, top, bottom } = image.marker;
  assert.ok(image.count > 100 && Math.abs(right - left - 1280 * .14) < 6 && Math.abs(bottom - top - 720 * .16) < 6,
    '画面没有完整信号灯 ' + JSON.stringify(image));
  assert.ok(Math.abs((left + right) / 2 - 1280 * x) < 5, '信号灯横坐标与曲线不一致 ' + JSON.stringify({ x, left, right }));
}

async function checkOverlay(stage: Locator) {
  // 同时检查真实窗口的合成结果。仅比较 canvas 像素无法发现重复绘制的对白或媒体。
  const viewport = stage.locator('.preview-stage-viewport');
  const screenshot = PNG.sync.read(await viewport.screenshot());
  const top = Math.floor(screenshot.height * .12);
  for (let y = 3; y < top; y++) {
    for (let x = 3; x < screenshot.width / 3; x++) {
      const i = (y * screenshot.width + x) * 4;
      assert.ok(screenshot.data[i] < 100 && screenshot.data[i + 1] < 125, '预览左上角重复显示了对白或其他内容');
    }
  }
}

function canvasFor(scope: Locator, target: string, line: string) {
  return scope.locator('canvas.story-godot-canvas:visible[data-target-id="' + target + '"][data-line-id="' + line + '"]');
}

async function readFrame(canvas: Locator, time?: number, after = -1) {
  await expect(canvas).toBeVisible({ timeout: 25000 });
  const metadata = () => canvas.evaluate((element: HTMLCanvasElement) => ({
    time: Number(element.dataset.time), revision: Number(element.dataset.revision), pid: Number(element.dataset.processId),
  }));
  const matches = (frame: Awaited<ReturnType<typeof metadata>>) => frame.revision > after && Number.isFinite(frame.time)
    && (time === undefined || Math.abs(frame.time - time) < .0011);
  let frame = await metadata();
  if (!matches(frame)) {
    await expect.poll(async () => matches(frame = await metadata()), {
      timeout: 10000, intervals: [16, 25, 50], message: '等待绘制 ' + canvas + ' 时间 ' + time + '，上一版本 ' + after,
    }).toBe(true);
  }
  assert.ok(frame.pid > 0);
  const drawn = performance.now();
  const payload = await canvas.evaluate((element: HTMLCanvasElement) => ({
    data: element.toDataURL().split(',')[1], revision: Number(element.dataset.revision), time: Number(element.dataset.time),
    pid: Number(element.dataset.processId),
  }));
  assert.ok(matches(payload) && payload.pid === frame.pid, '读像素时画布被其他帧覆盖');
  const png = Buffer.from(payload.data, 'base64');
  return { png, drawn, pid: payload.pid, time: payload.time, revision: payload.revision, image: pixels(png) };
}

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  assert.ok(rect, '控件不可见 ' + locator);
  return rect;
}

async function checkKeeper(canvas: Locator, x: number, present: boolean) {
  const rgb = await canvas.evaluate((surface: HTMLCanvasElement, x) =>
    [...surface.getContext('2d')!.getImageData(x * surface.width, .55 * surface.height, 1, 1).data.slice(0, 3)], x);
  assert.deepEqual(rgb, present ? [255, 188, 24] : backgrounds.forest);
}

interface ScrubAxis {
  origin: number;
  y: number;
  zoom: number;
  localTime: () => Promise<number>;
  lead: number;
}

async function scrub(context: DesktopAcceptanceContext, name: string, canvas: Locator, axis: ScrubAxis) {
  const { page, evidence } = context;
  const samples: { pid: number; revision: number; time: number; image: Pixels; milliseconds: number }[] = [];
  evidence[name] = samples;
  const move = (seconds: number) => page.mouse.move(Math.round(axis.origin + axis.zoom * seconds), axis.y);
  const initial = await readFrame(canvas);
  await move(.35);
  const pressed = performance.now();
  await page.mouse.down();
  try {
    for (const local of [.35, .65, 1.55, .65]) {
      const started = samples.length ? performance.now() : pressed;
      if (samples.length) await move(local);
      let actual = await axis.localTime();
      const tolerance = .01 + 1.5 / axis.zoom;
      if (Math.abs(actual - local) > tolerance) {
        await expect.poll(async () => Math.abs((actual = await axis.localTime()) - local), { intervals: [16, 25, 50] }).toBeLessThanOrEqual(tolerance);
      }
      const frame = await readFrame(canvas, actual + axis.lead, samples.at(-1)?.revision ?? initial.revision);
      const { pid, revision, time, image } = frame;
      checkSignal(image, .2 + .15 * actual);
      assert.equal(pid, initial.pid, name + ' 拖动中重启了引擎');
      samples.push({ pid, revision, time, image, milliseconds: Math.round(frame.drawn - started) });
    }
    assert.ok(samples[2].image.marker.left > samples[1].image.marker.left + 100);
    assert.equal(samples[3].time, samples[1].time);
    assert.equal(samples[3].image.rgba, samples[1].image.rgba, name + ' 回拖到同刻的 RGBA 不同');
    await context.capture(name);
  } finally {
    await page.mouse.up();
  }
}

async function presetAxis(scope: Locator): Promise<ScrubAxis> {
  const surface = field(scope, '时间轴画布'), ruler = field(surface, '时间标尺');
  const head = ruler.getByRole('slider', { name: '时间轴播放头', exact: true });
  await field(scope, '时间轴吸附').uncheck();
  await field(scope, '轨道缩放').selectOption('100');
  await expect(surface).toHaveAttribute('data-zoom', '100');
  await head.press('Home');
  await expect(head).toHaveAttribute('aria-valuenow', '0');
  const heading = await box(ruler.locator(':scope > span'));
  const scroll = await surface.evaluate(element => element.scrollLeft);
  return { origin: heading.x + heading.width - scroll, y: heading.y + heading.height / 2, zoom: 100, lead: 0,
    localTime: async () => Number(await head.getAttribute('aria-valuenow')) };
}

async function checkPlayer(context: DesktopAcceptanceContext) {
  const { page, root, output, app, evidence } = context;
  await openStoryMode(page, 'script');
  await page.locator('#line-beacon .dialogue-input').click();
  const frame = await readFrame(canvasFor(storySidePreview(page), 'harbor', 'beacon'));
  checkBackground(frame.image, 'coast');
  checkSignal(frame.image, .65);
  await fs.writeFile(path.join(output, '07-canvas.png'), frame.png, { flag: 'wx' });
  const game = await observeEmbeddedStory(root, path.join(output, 'scratch', 'temp'), app, page);
  await button(page, '试玩本段').click();
  let session = await game.started();
  try {
    const atBeacon = () => expect.poll(() => game.position(session)).toMatchObject({ nodeId: 'harbor', lineId: 'beacon' });
    await atBeacon();
    await game.reading('快存').click();
    await expect.poll(() => game.flags(session)?.canLoad).toBe(true);
    const offset = game.events.length;
    await game.press(session, 'F5');
    session = await game.started(session, offset);
    await atBeacon();
    const png = await game.capture(session);
    await fs.writeFile(path.join(output, '08-f5.png'), png, { flag: 'wx' });
    const player = pixels(png);
    evidence.comparison = { canvas: frame.image, player };
    checkBackground(player, 'coast');
    checkSignal(player, .65);
    for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
      const delta = Math.abs(frame.image.marker[edge] - player.marker[edge]);
      assert.ok(delta <= 3, '画布与 F5 的信号灯 ' + edge + ' 相差 ' + delta + ' 像素');
    }
    assert.deepEqual(game.events.filter(event => event.phase === 'failed' || event.diagnostics?.some(item => item.severity === 'error')), []);
  } finally {
    await game.button('停止试玩（Shift+F5）').click();
    await game.closed(session);
  }
}

async function openPreset(page: Page, id: string) {
  await page.locator('[data-workspace-tab="assets"]').click();
  await field(page, '资源显示范围').selectOption('all');
  await field(page, '搜索资源和蓝图').fill(presetName);
  await page.locator('[data-content-key="timeline:' + id + '"]').dblclick();
  return page.getByRole('region', { name: '时间轴工作区', exact: true });
}

async function selectMiddleKeyframe(workspace: Locator) {
  await workspace.locator('.timeline-clip').click({ position: { x: 30, y: 18 } });
  await button(workspace, '下一帧：水平位置 %').click();
  return field(workspace, '水平位置 %');
}

async function run(context: DesktopAcceptanceContext) {
  const { page, check, capture, setTheme, evidence } = context;
  const graph = projectGraphs(await context.read()).find(item => item.name === presetName);
  assert.ok(graph);
  const stage = storySidePreview(page);
  const motion = canvasFor(stage, 'merge', 'motion');
  const focus = (id: string) => page.locator('#line-' + id + ' .dialogue-input').focus();
  await check('汇合段落切换预览分支，同一句正确继承两条路径的背景', async () => {
    await setTheme('codexDark');
    await openStoryMode(page, 'script');
    const started = performance.now();
    await focus('motion');
    const first = await readFrame(motion);
    evidence.firstFrameMs = Math.round(first.drawn - started);
    checkBackground(first.image, 'coast');
    await button(stage, '预览分支').click();
    const route = field(page, '预览分支 1：岔路');
    await route.selectOption('woods');
    const other = await readFrame(motion, first.time, first.revision);
    checkBackground(other.image, 'forest');
    evidence.routes = { auto: first.image, selected: other.image };
    await capture('01-route-dark');
    await button(page, '恢复自动预览路径').click();
    checkBackground((await readFrame(motion, first.time, other.revision)).image, 'coast');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '预览分支', exact: true })).toBeHidden();
  });
  await check('剧情舞台按住进度条往返拖动，同刻画面一致', async () => {
    const slider = field(stage, '演出预览进度');
    const lane = await box(stage.locator('.story-scrub-lane'));
    const zoom = lane.width / Number(await slider.getAttribute('max'));
    await scrub(context, '02-story-dark', motion, { origin: lane.x + lead * zoom, y: lane.y + lane.height / 2, zoom, lead,
      localTime: async () => Number(await slider.inputValue()) - lead });
    await checkOverlay(stage);
  });
  await check('快速连续换句后保持最后一句的画面，旧帧不会回写', async () => {
    for (const line of ['green', 'blue', 'green', 'motion', 'blue', 'green']) await focus(line);
    const last = canvasFor(stage, 'merge', 'green');
    checkBackground((await readFrame(last)).image, 'forest');
    await capture('03-switch-dark');
    checkBackground((await readFrame(last)).image, 'forest');
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
  });
  await check('舞台选框对准 Godot 画面，鼠标拖动后重绘，撤销还原位置', async () => {
    await focus('beacon');
    const beacon = canvasFor(stage, 'harbor', 'beacon');
    const before = await readFrame(beacon);
    checkSignal(before.image, .65);
    await expect(stage.locator('.text-stage [data-visual-instance], .ui-dialogue-preview .styled-char-loop')).toHaveCount(0);
    const edit = button(stage, '编辑舞台');
    await edit.click();
    const handle = button(stage, '选择对象 信号灯');
    await expect(handle).toBeVisible();
    await expect(stage.locator('.text-stage image, .text-stage img')).toHaveCount(0);
    const area = await box(beacon), rect = await box(handle);
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    assert.ok(Math.abs(x - area.x - area.width * .65) < 2 && Math.abs(y - area.y - area.height * .34) < 2);
    await page.mouse.move(x, y);
    await page.mouse.down();
    let drag;
    try {
      await page.mouse.move(x - area.width * .2, y);
      drag = await readFrame(beacon, before.time, before.revision);
      assert.equal(drag.pid, before.pid);
      checkSignal(drag.image, .45);
      await expect(page.locator('.dirty-dot')).toHaveCount(0);
      await capture('03a-object-preview-dark');
    } finally { await page.mouse.up(); }
    const changed = await readFrame(beacon, before.time, drag.revision);
    checkSignal(changed.image, .45);
    await capture('03a-object-drag-dark');
    await button(page, '撤销').click();
    const undo = await readFrame(beacon, before.time, changed.revision);
    assert.equal(undo.image.rgba, before.image.rgba);
    evidence.stageDrag = { before: before.image, drag: drag.image, changed: changed.image, undo: undo.image };
    if (await edit.getAttribute('aria-pressed') === 'true') await edit.click();
  });
  await check('互动参考可选回复段和无参考，回到自动时恢复原画面，仅本句角色不带入互动', async () => {
    await button(page.locator('.script-scroll'), '在舞台编辑 查看码头').click();
    const reference = field(stage, '参考演出');
    const canvas = canvasFor(stage, 'inspect', '');
    const auto = await readFrame(canvas);
    checkBackground(auto.image, 'coast');
    await reference.selectOption('reply');
    const manual = await readFrame(canvas, undefined, auto.revision);
    checkBackground(manual.image, 'forest');
    await checkKeeper(canvas, .25, false);
    const inside = await canvas.evaluate((surface: HTMLCanvasElement) =>
      [...surface.getContext('2d')!.getImageData(.12 * surface.width, .37 * surface.height, 1, 1).data.slice(0, 3)]);
    assert.deepEqual(inside, backgrounds.forest, '编辑器热区下方不应重复绘制玩家热区');
    await capture('03b-interaction-reference');
    await reference.selectOption('');
    const blank = await readFrame(canvas, undefined, manual.revision);
    assert.notDeepEqual(blank.image.background, manual.image.background);
    assert.notDeepEqual(blank.image.background, auto.image.background);
    await reference.selectOption(':automatic');
    const restored = await readFrame(canvas, undefined, blank.revision);
    assert.equal(restored.image.rgba, auto.image.rgba);
    assert.ok([manual, blank, restored].every(frame => frame.pid === auto.pid));
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    evidence.references = { auto: auto.image, manual: manual.image, blank: blank.image, restored: restored.image };
    await button(stage, '编辑舞台').click();
  });
  await check('未连到故事入口的互动自动补上前一段的演出', async () => {
    await button(page.locator('.script-scroll'), '在舞台编辑 查看树梢').click();
    await expect(field(stage, '参考演出')).toHaveValue(':automatic');
    const frame = await readFrame(canvasFor(stage, 'island', ''));
    checkBackground(frame.image, 'forest');
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    evidence.automaticReference = frame.image;
    await capture('03b-automatic-reference');
    await button(stage, '编辑舞台').click();
  });
  await check('松手前检查编号角色和画面文字的 Godot 画面，按 Esc 取消逐像素恢复', async () => {
    await focus('pilot_line');
    const canvas = canvasFor(stage, 'reply', 'pilot_line');
    const before = await readFrame(canvas);
    await checkKeeper(canvas, .25, true);
    const edit = button(stage, '编辑舞台');
    if (await edit.getAttribute('aria-pressed') !== 'true') await edit.click();
    await expect(stage.locator('.text-stage-actor img, .text-stage-actor .character-actor-filter')).toHaveCount(0);
    for (const [name, handle] of [['actor', stage.locator('[data-character-id="pilot"][data-instance-id="2"]')],
      ['text', stage.locator('[data-text-placement="screen"]')]] as const) {
      const area = await box(canvas), rect = await box(handle);
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      const initial = await readFrame(canvas);
      await page.mouse.move(x, y);
      await page.mouse.down();
      try {
        await page.mouse.move(x + area.width * .2, y);
        const moved = await readFrame(canvas, undefined, initial.revision);
        assert.equal(moved.pid, before.pid);
        assert.notEqual(moved.image.rgba, before.image.rgba);
        if (name === 'actor') {
          await checkKeeper(canvas, .25, false);
          await checkKeeper(canvas, .45, true);
        }
        await capture('03c-' + name + '-preview');
        await page.keyboard.press('Escape');
        const restored = await readFrame(canvas, undefined, moved.revision);
        assert.equal(restored.image.rgba, initial.image.rgba);
        evidence[name + 'Cancel'] = { initial: initial.image, draft: moved.image, restored: restored.image };
      } finally { await page.mouse.up(); }
    }
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    if (await edit.getAttribute('aria-pressed') === 'true') await edit.click();
  });
  await check('本句演出标尺往返拖动，在原句时域计入前置停顿', async () => {
    await setTheme('codexLight');
    await focus('motion');
    const row = page.locator('#line-motion');
    await row.locator('.line-effect-chip[data-action-kind="linePerformance"]').click();
    await button(row, '打开本句时间轴').click();
    const sheet = lineSheetPreview(page);
    await expect(field(sheet, '选择本句演出')).toHaveValue('signal_sheet');
    const ruler = sheet.locator('.line-sheet-ruler');
    await ruler.scrollIntoViewIfNeeded();
    const grid = await box(sheet.locator('.line-sheet-grid')), heading = await box(ruler.locator('b'));
    const zoom = Number(await field(sheet, '本句时间轴缩放').inputValue());
    await scrub(context, '04-sheet-light', canvasFor(sheet, 'merge', 'motion'), {
      origin: grid.x + heading.width + 8, y: heading.y + heading.height / 2, zoom, lead,
      localTime: async () => Number(await field(sheet, '本句播放头（秒）').inputValue()),
    });
    await closeLineSheet(page);
  });
  const standalone = page.getByRole('region', { name: '时间轴工作区', exact: true });
  const canvas = canvasFor(standalone, 'performance_preview', 'performance_preview_line');
  await check('资源管理器打开独立演出，往返拖动播放头', async () => {
    await openPreset(page, graph.id);
    await scrub(context, '05-standalone-light', canvas, await presetAxis(standalone));
  });
  await check('独立演出直接拖动对象，按住时同步画布，取消后逐像素恢复', async () => {
    const handle = button(standalone, '选择对象 信号灯');
    await handle.click();
    const before = await readFrame(canvas);
    const area = await box(canvas), rect = await box(handle);
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    try {
      await page.mouse.move(x + area.width * .2, y);
      const moved = await readFrame(canvas, before.time, before.revision);
      assert.equal(moved.pid, before.pid);
      checkSignal(moved.image, .4 + .15 * before.time);
      await capture('05a-standalone-drag-light');
      await page.keyboard.press('Escape');
      const restored = await readFrame(canvas, before.time, moved.revision);
      assert.equal(restored.image.rgba, before.image.rgba);
      evidence.timelineCancel = { before: before.image, moved: moved.image, restored: restored.image };
    } finally { await page.mouse.up(); }
    await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
  });
  await check('修改两秒处的水平位置关键帧，同刻重绘并一次撤销还原像素', async () => {
    const input = await selectMiddleKeyframe(standalone);
    await expect(input).toHaveValue('50');
    const before = await readFrame(canvas, 2);
    checkSignal(before.image, .5);
    await input.fill('72');
    await input.blur();
    const changed = await readFrame(canvas, 2, before.revision);
    checkSignal(changed.image, .72);
    await capture('05a-keyframe-light');
    await button(page, '撤销').click();
    await expect(input).toHaveValue('50');
    const restored = await readFrame(canvas, 2, changed.revision);
    assert.equal(restored.image.rgba, before.image.rgba);
    evidence.keyframe = { before: before.image, changed: changed.image, restored: restored.image };
  });
  await check('从界面事件图进入演出时间轴，往返拖动播放头', async () => {
    await checkUiEventScrub(page, graph);
    const timeline = page.getByRole('region', { name: '界面事件的演出时间轴', exact: true });
    const canvas = canvasFor(timeline, 'ui_timeline_preview', 'ui_timeline_preview_line');
    await scrub(context, '06-event-light', canvas, await presetAxis(timeline));
  });
  await check('从本段试玩并在原生窗按 F5，对照背景与信号灯四边', () => checkPlayer(context));
  await check('编辑关键帧后按 Ctrl+S，关闭并重开工程后在同一时刻核对画面', async () => {
    await openPreset(page, graph.id);
    await presetAxis(standalone);
    const input = await selectMiddleKeyframe(standalone);
    await expect(input).toHaveValue('50');
    const original = await readFrame(canvas, 2);
    await input.fill('68');
    await input.blur();
    const edited = await readFrame(canvas, 2, original.revision);
    checkSignal(edited.image, .68);
    await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
    await page.keyboard.press('Control+s');
    await expectWorkbenchSaved(page);
    await context.reopen();
    const reopened = await openPreset(context.page, graph.id);
    await presetAxis(reopened);
    await expect(await selectMiddleKeyframe(reopened)).toHaveValue('68');
    const restored = await readFrame(canvasFor(reopened, 'performance_preview', 'performance_preview_line'), 2);
    assert.equal(restored.image.rgba, edited.image.rgba);
    evidence.savedKeyframe = { edited: edited.image, reopened: restored.image };
    await capture('09-reopened');
  });
}

await runDesktopAcceptance({ artifactFolder: 'godot-story-canvas', label: '剧情画布', modules: { story: { fixture, run } } });
