import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect } from '@playwright/test';
import { PNG } from 'pngjs';
import { newStartupPage } from '../src/core/game-flow';
import { addGameFlowStep } from '../src/core/game-flow-graph';
import { createAuthoringProject } from '../src/core/model';
import { createItemTableResource } from '../src/core/content-browser';
import { insertUiObject } from '../src/core/ui-objects';
import { uiProperties } from '../src/core/ui-properties';
import { writeUiVideoFixtureAssets } from './lib/ui-video-fixture';
import { spineFixtureAssets, writeUiSpineFixtureAssets } from './lib/ui-spine-fixture';
import { observeEmbeddedStory } from './lib/godot-embedded-acceptance';
import type { DesktopAcceptanceFixture } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { uiGodotCanvas } from './lib/ui-godot-canvas';

const first = 'canvas_first', second = 'canvas_second';
const width = 1280, height = 720;
const video = { x: .73, y: .08, width: .22, height: .24 };
const spine = { x: .73, y: .39, width: .22, height: .3 };
const row = { x: .15, y: .64, width: .44, height: .07 };
const gap = 8;
const icons = [
  { id: 'canvas_bread', name: '面包', color: [32, 201, 90] },
  { id: 'canvas_key', name: '铜钥匙', color: [242, 142, 46] },
  { id: 'canvas_potion', name: '药水', color: [191, 52, 232] },
];
const poster = { id: 'canvas_poster', name: '视频封面', color: [13, 155, 211] };
let heading: string, caption: string;

function fixture() {
  const project = createAuthoringProject('引擎画布');
  project.width = width;
  project.height = height;
  project.ui.customPages.push(
    { id: first, name: '航行手册', modal: true, background: '#14283c', components: [] },
    { id: second, name: '航行日志', modal: true, background: '#29352d', components: [] },
  );
  heading = insertUiObject(project, first, 'text', { name: '标题', text: '黄昏航线', x: .15, y: .19, width: .56, height: .16,
    style: { textColor: '#ffce77', fontSize: 64 } }).id;
  caption = insertUiObject(project, first, 'text', { name: '说明', text: '从南岸出发，沿灯塔的方向前行。', x: .15, y: .52, width: .68, height: .1,
    style: { textColor: '#d5eaff', fontSize: 32 } }).id;
  insertUiObject(project, first, 'button', { name: '返回', text: '返回港口', action: 'return', x: .15, y: .88, width: .22, height: .1,
    style: { background: '#196d6a', textColor: '#ffffff', radius: 12, fontSize: 30 } });
  insertUiObject(project, second, 'text', { name: '日期', text: '第七日 · 抵达', x: .2, y: .33, width: .65, height: .17,
    style: { textColor: '#ffffff', fontSize: 48 } });
  project.assets.push({ id: 'canvas_movie', name: '画布视频', kind: 'video', path: 'assets/movie-a.webm' });
  project.assets.push(structuredClone(spineFixtureAssets[0]));
  for (const { id, name } of [...icons, poster]) project.assets.push({ id, name, kind: 'image', path: 'assets/' + id + '.png' });
  for (const [id, loop] of [[first, true], [second, false]] as const) {
    insertUiObject(project, id, 'video', { name: '视频素材', assetId: 'canvas_movie', posterId: poster.id, loop, ...video });
    insertUiObject(project, id, 'spine', { name: '骨骼素材', assetId: 'rig_a', spine: { animation: 'swing', loop: true, autoplay: loop }, ...spine });
  }
  const tableId = createItemTableResource(project);
  const table = project.dataTables!.find(item => item.id === tableId)!;
  table.name = '画布重复行';
  for (const [index, icon] of icons.entries()) table.rows[index].cells.icon = icon.id;
  table.rows[1].enabled = false;
  const item = insertUiObject(project, first, undefined, { name: '物品行', ...row });
  item.tableRepeat = { tableId, gap };
  insertUiObject(project, first, 'image', { parentId: item.id, name: '物品图标', imageMode: 'image', tableFieldId: 'icon',
    x: 0, y: 0, width: .07, height: 1 });
  insertUiObject(project, first, 'text', { parentId: item.id, name: '物品名', text: '模板文字', tableFieldId: 'title',
    x: .1, y: 0, width: .8, height: 1, style: { textColor: '#a5f3d5', fontSize: 26 } });
  addGameFlowStep(project, 'beforeTitle', newStartupPage(project, first));
  return project;
}

async function prepare(fixture: DesktopAcceptanceFixture) {
  const projectDirectory = path.dirname(fixture.projectFile);
  await writeUiVideoFixtureAssets(projectDirectory);
  await writeUiSpineFixtureAssets(projectDirectory);
  for (const { id, color } of [...icons, poster]) {
    const image = new PNG({ width: 16, height: 16 });
    for (let index = 0; index < image.data.length; index += 4) image.data.set([...color, 255], index);
    await fs.writeFile(path.join(projectDirectory, 'assets', id + '.png'), PNG.sync.write(image));
  }
}

// 两个窗口的 DPI 和实际视口大小不同，先扣除黑边，再换算回作品坐标。
type Region = typeof row;
type PixelMatch = (r: number, g: number, b: number) => boolean;

function scan(image: PNG, region: Region, match: PixelMatch) {
  const scale = Math.min(image.width / width, image.height / height);
  const dx = (image.width - width * scale) / 2, dy = (image.height - height * scale) / 2;
  const bound = { left: width, top: height, right: 0, bottom: 0 };
  let count = 0, fingerprint = 2166136261;
  const xEnd = Math.floor(dx + (region.x + region.width) * width * scale);
  const yEnd = Math.floor(dy + (region.y + region.height) * height * scale);
  for (let y = Math.ceil(dy + region.y * height * scale); y < yEnd; y++) {
    for (let x = Math.ceil(dx + region.x * width * scale); x < xEnd; x++) {
      const index = (y * image.width + x) * 4;
      const r = image.data[index], g = image.data[index + 1], b = image.data[index + 2];
      fingerprint = Math.imul(fingerprint ^ (r << 16 | g << 8 | b), 16777619);
      if (!match(r, g, b)) continue;
      const px = Math.round((x - dx) / scale), py = Math.round((y - dy) / scale);
      bound.left = Math.min(bound.left, px);
      bound.top = Math.min(bound.top, py);
      bound.right = Math.max(bound.right, px);
      bound.bottom = Math.max(bound.bottom, py);
      count++;
    }
  }
  return { bound, count, fingerprint: fingerprint >>> 0 };
}

const color = ([red, green, blue]: number[]): PixelMatch => (r, g, b) => Math.abs(r - red) <= 2 && Math.abs(g - green) <= 2 && Math.abs(b - blue) <= 2;
const videoPixels = (image: PNG) => scan(image, video, (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b) > 55);
const spinePixels = (image: PNG) => scan(image, spine, (r, g, b) => r > 170 && g < 160 && b < 120);
const posterPixels = (image: PNG) => scan(image, video, color(poster.color)).count;

function pageGeometry(image: PNG) {
  const title = scan(image, { x: .12, y: .18, width: .58, height: .19 }, (r, g, b) => r >= 220 && g >= 160 && b <= 160).bound;
  const caption = scan(image, { x: .12, y: .51, width: .55, height: .12 }, (r, g, b) => r > 165 && g > 195 && b > 210).bound;
  const button = scan(image, { x: .14, y: .87, width: .25, height: .12 }, color([25, 109, 106])).bound;
  const rows = icons.map((_, index) => {
    const slot = { ...row, y: row.y + index * (row.height + gap / height) };
    const text = scan(image, { ...slot, x: slot.x + slot.width * .08, width: slot.width * .82 },
      (r, g, b) => g > 185 && b > 155 && g > r * 1.15);
    const icon = icons.map(({ color: rgb }) => scan(image, { ...slot, width: slot.width * .08 }, color(rgb)).count);
    return { text: text.bound, glyphs: text.count, icons: icon };
  });
  for (const [slot, expected] of [[0, 0], [1, 2]] as const) {
    assert.ok(rows[slot].glyphs > 40 && rows[slot].icons[expected] > 100,
      '重复行缺少「' + icons[expected].name + '」的文字或图标。' + JSON.stringify(rows[slot]));
    assert.equal(rows[slot].icons.filter(total => total > 0).length, 1);
  }
  assert.equal(rows[2].glyphs + rows[2].icons.reduce((sum, count) => sum + count, 0), 0, '第三行应为空。');
  return { title, caption, button, bread: rows[0].text, potion: rows[1].text, rows };
}

async function playingMedia(read: () => Promise<Buffer>) {
  const videoFrames = new Set<number>(), spineFrames = new Set<number>();
  let first: Buffer | undefined;
  await expect.poll(async () => {
    const buffer = await read(), image = PNG.sync.read(buffer);
    const video = videoPixels(image), spine = spinePixels(image);
    if (video.count > 150 && spine.count > 150 && posterPixels(image) < 100) {
      first ??= buffer;
      videoFrames.add(video.fingerprint);
      spineFrames.add(spine.fingerprint);
    }
    return Math.min(videoFrames.size, spineFrames.size);
  }, { timeout: 20000, intervals: [120, 160, 200, 250] }).toBeGreaterThanOrEqual(3);
  return { frame: first!, video: [...videoFrames], spine: [...spineFrames] };
}

await runDesktopAcceptance({ artifactFolder: 'godot-canvas', label: '引擎画布', modules: {
  page: { fixture, prepare, async run({ page, check, design, selectObject, save, capture, evidence, app, root, output, fixtureDirectory }) {
    const { surface, retry, toggle, expectPage } = uiGodotCanvas(page);
    const choice = page.getByLabel('设计页面', { exact: true });
    const field = page.locator('.ui-inspector input[aria-label="文字"]');
    const transform = page.locator('[data-transform-id="' + heading + '"]');
    const undo = page.getByRole('button', { name: '撤销', exact: true });
    const revision = async () => Number(await surface.getAttribute('data-revision'));
    const readCanvas = async () => {
      const image = await surface.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
      return Buffer.from(image.split(',')[1], 'base64');
    };
    const pixels = () => surface.evaluate((canvas: HTMLCanvasElement) => {
      const { width, height } = canvas;
      const bytes = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
      let left = width, right = 0, top = height, bottom = 0, count = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < Math.floor(width * .72); x++) {
          const i = (y * width + x) * 4;
          if (bytes[i] < 220 || bytes[i + 1] < 160 || bytes[i + 2] > 160) continue;
          left = Math.min(x, left); top = Math.min(y, top);
          right = Math.max(x, right); bottom = Math.max(y, bottom); count++;
        }
      }
      return { background: Array.from(bytes.slice(0, 3)), left, top, right, bottom, count };
    });
    let pid = 0;
    let waitForGameClose: () => Promise<void>;
    const alive = () => {
      try { process.kill(pid, 0); return true; }
      catch { return false; }
    };
    async function leaveDesign() {
      await page.locator('[data-workspace-tab="assets"]').click();
      await expect(surface).toHaveCount(0);
      await expect.poll(alive, { timeout: 10_000 }).toBe(false);
    }
    await check('从设计入口默认显示 Godot 自定义页，首帧含背景和标题', async () => {
      const started = performance.now();
      await design(first);
      await expectPage(first);
      evidence.startupMs = Math.round(performance.now() - started);
      pid = Number(await surface.getAttribute('data-process-id'));
      assert.ok(pid > 0 && alive());
      evidence.processId = pid;
      const image = await pixels();
      assert.deepEqual(image.background, [20, 40, 60]);
      assert.ok(image.count > 500);
      await expect(page.locator('.ui-canvas .ui-text-content')).toHaveCount(0);
      await capture('01-page');
    });
    await check('Godot 实际绘制重复行、视频和骨骼并持续刷新动画帧', async () => {
      const media = await playingMedia(readCanvas);
      await expect(surface).toHaveAttribute('data-animated', 'true');
      await expect(surface).toHaveAttribute('data-mounted', 'false');
      evidence.designMedia = { video: media.video, spine: media.spine, geometry: pageGeometry(PNG.sync.read(media.frame)) };
      await capture('01a-media');
    });
    await check('改字增量出帧，原控件和进程继续使用', async () => {
      await selectObject(heading);
      await openDisclosureAncestors(field);
      const before = await pixels();
      const started = performance.now();
      await field.fill('黄昏航线 · 南岸');
      await field.press('Tab');
      await expect.poll(async () => (await pixels()).right, { intervals: [30, 45, 60] }).toBeGreaterThan(before.right + 70);
      evidence.textMs = Math.round(performance.now() - started);
      await expect(surface).toHaveAttribute('data-mounted', 'false');
      await expect(surface).toHaveAttribute('data-process-id', String(pid));
      await capture('02-text');
    });
    await check('真实拖动时松手前更新，撤销一步还原', async () => {
      await expect(transform).toBeVisible();
      const box = (await transform.locator('.ui-transform-handles').boundingBox())!;
      const x = box.x + box.width / 3, y = box.y + box.height / 2;
      const before = await pixels();
      await page.mouse.move(x, y);
      await page.mouse.down();
      const samples = [];
      let left = before.left;
      for (let i = 1; i <= 6; i++) {
        const started = performance.now();
        await page.mouse.move(x + i * 10, y + i * 3);
        await expect.poll(async () => (await pixels()).left, { intervals: [30, 45, 60] }).toBeGreaterThan(left + 2);
        samples.push(Math.round(performance.now() - started));
        left = (await pixels()).left;
      }
      evidence.dragMs = samples;
      const moved = await pixels();
      assert.ok(moved.left > before.left + 45 && moved.top > before.top + 10);
      await expect(surface).toHaveAttribute('data-mounted', 'false');
      await capture('03-drag');
      await page.mouse.up();
      await page.keyboard.press('Control+z');
      await expect.poll(pixels).toEqual(before);
      await expect(surface).toHaveAttribute('data-process-id', String(pid));
      await capture('04-undo');
    });
    await check('缩放手柄与旋转属性实时绘制，撤销后恢复原像素', async () => {
      const before = await pixels();
      const handle = transform.locator('[data-resize-handle="w"]');
      await handle.hover();
      const box = (await handle.boundingBox())!;
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 38, box.y + box.height / 2);
      await expect.poll(async () => (await pixels()).left).toBeGreaterThan(before.left + 12);
      await expect(surface).toHaveAttribute('data-mounted', 'false');
      await capture('04a-resize');
      await page.mouse.up();
      await undo.click();
      await expect.poll(pixels).toEqual(before);

      const inspector = page.locator('.ui-inspector .ui-inspector-view:not([hidden])');
      for (const id of ['layout', 'layout-transform']) {
        const group = inspector.locator('details[data-ui-inspector-group="' + id + '"]');
        if (await group.getAttribute('open') === null) await group.locator(':scope > summary').click();
      }
      const rotation = inspector.getByRole('spinbutton', { name: uiProperties.layoutRotation.name, exact: true });
      await rotation.fill('15');
      await rotation.press('Tab');
      await expect.poll(async () => {
        const current = await pixels();
        return current.bottom - current.top;
      }).toBeGreaterThan(before.bottom - before.top + 35);
      await expect(surface).toHaveAttribute('data-mounted', 'false');
      await capture('04b-rotate');
      await undo.click();
      await expect.poll(pixels).toEqual(before);
    });
    await check('智能吸附到画面中心，框选两项后整体移动并一步撤销', async () => {
      const before = await pixels();
      const canvas = (await surface.boundingBox())!;
      const moveTo = (x: number, y: number) => page.mouse.move(canvas.x + x * canvas.width, canvas.y + y * canvas.height);
      await moveTo(.28, .27);
      await page.mouse.down();
      await moveTo(.35 + 2 / canvas.width, .27);
      await expect(page.locator('[data-snap-axis="x"][data-snap-target="canvas"]')).toHaveAttribute('data-snap-position', '640');
      await expect.poll(async () => Math.abs((await pixels()).left - before.left - .07 * 1280)).toBeLessThan(2);
      await capture('04c-snap');
      await page.mouse.up();
      await undo.click();
      await expect.poll(pixels).toEqual(before);

      await moveTo(.08, .1);
      await page.mouse.down();
      await moveTo(.86, .63);
      await expect(page.locator('[data-ui-marquee]')).toBeVisible();
      await page.mouse.up();
      await expect(page.locator('[data-ui-selection-count]')).toHaveAttribute('data-ui-selection-count', '2');
      await moveTo(.28, .27);
      await page.mouse.down();
      await moveTo(.33, .31);
      await expect.poll(async () => (await pixels()).left).toBeGreaterThan(before.left + 40);
      await capture('04d-multiple');
      await page.mouse.up();
      const moved = (await save()).ui.customPages.find(item => item.id === first)!.components;
      const positions = [heading, caption].map(id => moved.find(item => item.id === id)!);
      assert.ok(positions[0].x > .18 && Math.abs(positions[0].x - positions[1].x) < .001);
      assert.ok(Math.abs(positions[1].y - positions[0].y - .33) < .001);
      await undo.click();
      await expect.poll(pixels).toEqual(before);
      await expect(surface).toHaveAttribute('data-process-id', String(pid));
    });
    await check('快速切页后重新播放，视频结束显示封面，未自动播放的骨骼保持静止', async () => {
      await choice.selectOption(second);
      await choice.selectOption(first);
      await choice.selectOption(second);
      await expectPage(second);
      assert.deepEqual((await pixels()).background, [41, 53, 45]);
      await expect(surface).toHaveAttribute('data-process-id', String(pid));
      await expect(surface).toHaveAttribute('data-animated', 'true');
      const playing = PNG.sync.read(await readCanvas());
      assert.ok(videoPixels(playing).count > 150 && posterPixels(playing) < 100);
      assert.ok(spinePixels(playing).count > 150);
      await fs.writeFile(path.join(output, '05a-once-playing.png'), PNG.sync.write(playing));
      await expect(surface).toHaveAttribute('data-animated', 'false', { timeout: 10000 });
      const endedRevision = await revision();
      const ended = PNG.sync.read(await readCanvas());
      assert.ok(posterPixels(ended) > 5000, '视频播放结束后应显示封面。');
      assert.deepEqual(spinePixels(ended), spinePixels(playing));
      await delay(400);
      assert.equal(await revision(), endedRevision, '静止画面应停止请求续帧。');
      evidence.once = { posterPixels: posterPixels(ended), spine: spinePixels(ended).fingerprint, endedRevision };
      await capture('05b-page-ended');
      await choice.selectOption(first);
      await expectPage(first);
      await expect(surface).toHaveAttribute('data-animated', 'true');
      const saved = await save();
      const components = saved.ui.customPages.find(item => item.id === first)!.components;
      assert.equal(components.find(item => item.objectId === heading)!.text, '黄昏航线 · 南岸');
      assert.equal(components.find(item => item.id === heading)!.x, .15);
      assert.equal(components.find(item => item.id === caption)!.y, .52);
    });
    await check('F5 从启动流程进入同一页，对照静态像素与独立播放的媒体', async () => {
      const game = await observeEmbeddedStory(root, path.join(output, 'scratch', 'temp'), app, page);
      const designMedia = await playingMedia(readCanvas);
      await fs.writeFile(path.join(output, '06-design.png'), designMedia.frame);
      await page.keyboard.press('F5');
      const session = await game.started();
      waitForGameClose = () => game.closed(session);
      await expect.poll(() => game.flags(session)?.menu).toBe('startupPage');
      assert.notEqual(session.pid, pid);
      const playerMedia = await playingMedia(() => game.capture(session));
      await fs.writeFile(path.join(output, '07-f5.png'), playerMedia.frame);
      const design = pageGeometry(PNG.sync.read(designMedia.frame)), player = pageGeometry(PNG.sync.read(playerMedia.frame));
      const differences: Record<string, number> = {};
      evidence.comparison = { design, player, differences, designPid: pid, playerPid: session.pid,
        designVideo: designMedia.video, designSpine: designMedia.spine, playerVideo: playerMedia.video, playerSpine: playerMedia.spine };
      for (const name of ['title', 'caption', 'button', 'bread', 'potion'] as const) {
        assert.ok(design[name].right - design[name].left > 30, '画布缺少 ' + name);
        for (const edge of ['left', 'top', 'right', 'bottom'] as const) {
          const delta = Math.abs(player[name][edge] - design[name][edge]);
          differences[name + '.' + edge] = delta;
          assert.ok(delta <= 3, name + '.' + edge + ' 在作品坐标中相差 ' + delta + ' px');
        }
      }
      assert.ok(alive());
    });
    await check('停止 F5 后保留原画布，离开界面设计时回收画布进程', async () => {
      const play = page.locator('.play-workspace');
      await page.keyboard.press('Shift+F5');
      await expect(play.locator('.play-stop')).toHaveCount(0, { timeout: 12000 });
      await waitForGameClose();
      if (await play.isVisible()) await play.getByRole('button', { name: '返回编辑' }).click();
      await expectPage(first);
      await expect(surface).toHaveAttribute('data-process-id', String(pid));
      await leaveDesign();
    });

    const fallback = page.locator('.ui-canvas .ui-text-content').filter({ hasText: '黄昏航线 · 南岸' });
    async function expectFallback(reason: RegExp, name: string) {
      await expect(retry).toBeVisible({ timeout: 25_000 });
      await expect(toggle).toHaveCount(0);
      await expect(retry).toHaveAttribute('title', reason);
      await expect(surface).toBeHidden();
      await expect(fallback).toBeVisible();
      await selectObject(heading);
      await openDisclosureAncestors(field);
      await expect(field).toBeEditable();
      await expect(field).toHaveValue('黄昏航线 · 南岸');
      await capture(name);
    }
    async function recover(name: string) {
      await retry.click();
      await expectPage(first);
      pid = Number(await surface.getAttribute('data-process-id'));
      assert.ok(pid > 0 && alive());
      await expect(fallback).toHaveCount(0);
      const image = await pixels();
      assert.deepEqual(image.background, [20, 40, 60]);
      assert.ok(image.count > 500);
      await expect(surface).toHaveAttribute('data-animated', 'true');
      const firstFrame = await revision();
      await expect.poll(revision, { timeout: 10_000 }).toBeGreaterThan(firstFrame);
      evidence[name] = { pid, image };
      await capture(name);
    }
    await check('引擎启动失败显示可编辑的页面，恢复路径后原位重试', async () => {
      const previous = await app.evaluate(() => process.env.VNS_GODOT_EXE);
      await app.evaluate((_, file) => { process.env.VNS_GODOT_EXE = file; }, path.join(fixtureDirectory, 'missing.exe'));
      try {
        await design(first);
        await expectFallback(/未找到 Godot/, '08-start-fallback');
      } finally {
        await app.evaluate((_, value) => {
          if (value === undefined) delete process.env.VNS_GODOT_EXE;
          else process.env.VNS_GODOT_EXE = value;
        }, previous);
      }
      await recover('09-start-recovered');
    });
    await check('媒体续帧绘制失败时释放旧进程，重试后恢复当前页', async () => {
      // 只让本次画布下一帧的写入失败，重试仍使用真实引擎和原生绘制接口。
      await surface.evaluate((canvas: HTMLCanvasElement) => {
        const context = canvas.getContext('2d')!;
        Object.defineProperty(context, 'putImageData', { configurable: true, value() {
          Reflect.deleteProperty(context, 'putImageData');
          throw new Error('模拟画布写入失败');
        } });
      });
      await expectFallback(/模拟画布写入失败/, '10-frame-fallback');
      await expect.poll(alive, { timeout: 10_000 }).toBe(false);
      await recover('11-frame-recovered');
      await leaveDesign();
    });
  } },
} });
