import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { PNG } from 'pngjs';
import { newStartupPage } from '../src/core/game-flow';
import { addGameFlowStep } from '../src/core/game-flow-graph';
import { createAuthoringProject } from '../src/core/model';
import { insertUiObject } from '../src/core/ui-objects';
import { uiProperties } from '../src/core/ui-properties';
import { observeEmbeddedStory } from './lib/godot-embedded-acceptance';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openDisclosureAncestors } from './lib/ui-disclosures';

const first = 'canvas_first', second = 'canvas_second';
let heading: string, caption: string;

function fixture() {
  const project = createAuthoringProject('引擎画布');
  project.width = 1280;
  project.height = 720;
  project.ui.customPages.push(
    { id: first, name: '航行手册', modal: true, background: '#14283c', components: [] },
    { id: second, name: '航行日志', modal: true, background: '#29352d', components: [] },
  );
  heading = insertUiObject(project, first, 'text', { name: '标题', text: '黄昏航线', x: .15, y: .19, width: .56, height: .16,
    style: { textColor: '#ffce77', fontSize: 64 } }).id;
  caption = insertUiObject(project, first, 'text', { name: '说明', text: '从南岸出发，沿灯塔的方向前行。', x: .15, y: .52, width: .68, height: .1,
    style: { textColor: '#d5eaff', fontSize: 32 } }).id;
  insertUiObject(project, first, 'button', { name: '返回', text: '返回港口', action: 'return', x: .15, y: .72, width: .22, height: .12,
    style: { background: '#196d6a', textColor: '#ffffff', radius: 12, fontSize: 30 } });
  insertUiObject(project, second, 'text', { name: '日期', text: '第七日 · 抵达', x: .2, y: .33, width: .65, height: .17,
    style: { textColor: '#ffffff', fontSize: 48 } });
  addGameFlowStep(project, 'beforeTitle', newStartupPage(project, first));
  return project;
}

// 两个窗口的 DPI 和实际视口大小不同，先扣除黑边，再换算回作品坐标。
function pageGeometry({ data, width, height }: PNG) {
  const scale = Math.min(width / 1280, height / 720);
  const dx = (width - 1280 * scale) / 2, dy = (height - 720 * scale) / 2;
  const box = () => ({ left: 1280, top: 720, right: 0, bottom: 0 });
  const title = box(), caption = box(), button = box();
  for (let index = 0; index < data.length; index += 4) {
    const r = data[index], g = data[index + 1], b = data[index + 2];
    const x = (index / 4 % width - dx) / scale, y = (Math.floor(index / 4 / width) - dy) / scale;
    let bounds;
    if (r >= 220 && g >= 160 && b <= 160) bounds = title;
    else if (r > 165 && g > 195 && b > 210 && y < 490) bounds = caption;
    else if (r === 25 && g === 109 && b === 106) bounds = button;
    else continue;
    bounds.left = Math.min(bounds.left, Math.round(x));
    bounds.top = Math.min(bounds.top, Math.round(y));
    bounds.right = Math.max(bounds.right, Math.round(x));
    bounds.bottom = Math.max(bounds.bottom, Math.round(y));
  }
  return { title, caption, button };
}

await runDesktopAcceptance({ artifactFolder: 'godot-canvas', label: '引擎画布', modules: {
  page: { fixture, async run({ page, check, design, selectObject, save, capture, evidence, app, root, output }) {
    const surface = page.locator('canvas.ui-godot-canvas');
    const toggle = page.getByRole('button', { name: 'Godot 画布', exact: true });
    const choice = page.getByLabel('设计页面', { exact: true });
    const field = page.locator('.ui-inspector input[aria-label="文字"]');
    const transform = page.locator('[data-transform-id="' + heading + '"]');
    const undo = page.getByRole('button', { name: '撤销', exact: true });
    const revision = async () => Number(await surface.getAttribute('data-revision'));
    const nextFrame = async (last: number) => {
      await page.waitForFunction(last => Number(document.querySelector<HTMLCanvasElement>('canvas.ui-godot-canvas')?.dataset.revision) > last, last, { timeout: 10000 });
    };
    const pixels = () => surface.evaluate((canvas: HTMLCanvasElement) => {
      const { width, height } = canvas;
      const bytes = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
      let left = width, right = 0, top = height, bottom = 0, count = 0;
      for (let i = 0; i < bytes.length; i += 4) {
        if (bytes[i] < 220 || bytes[i + 1] < 160 || bytes[i + 2] > 160) continue;
        const x = i / 4 % width, y = Math.floor(i / 4 / width);
        left = Math.min(x, left); top = Math.min(y, top);
        right = Math.max(x, right); bottom = Math.max(y, bottom); count++;
      }
      return { background: Array.from(bytes.slice(0, 3)), left, top, right, bottom, count };
    });
    let pid = 0;
    const alive = () => {
      try { process.kill(pid, 0); return true; }
      catch { return false; }
    };
    await check('从设计入口挂载普通自定义页，首帧含背景和标题', async () => {
      await design(first);
      const started = performance.now();
      await toggle.click();
      await expect(surface).toBeVisible({ timeout: 25000 });
      evidence.startupMs = Math.round(performance.now() - started);
      await expect(surface).toHaveAttribute('data-page-id', first);
      pid = Number(await surface.getAttribute('data-process-id'));
      assert.ok(pid > 0 && alive());
      evidence.processId = pid;
      const image = await pixels();
      assert.deepEqual(image.background, [20, 40, 60]);
      assert.ok(image.count > 500);
      await expect(page.locator('.ui-canvas .ui-text-content')).toHaveCount(0);
      await capture('01-page');
    });
    await check('改字增量出帧，原控件和进程继续使用', async () => {
      await selectObject(heading);
      await openDisclosureAncestors(field);
      const last = await revision(), before = await pixels();
      const started = performance.now();
      await field.fill('黄昏航线 · 南岸');
      await field.press('Tab');
      await nextFrame(last);
      evidence.textMs = Math.round(performance.now() - started);
      await expect.poll(async () => (await pixels()).right).toBeGreaterThan(before.right + 70);
      await expect(surface).toHaveAttribute('data-mounted', 'false');
      await expect(surface).toHaveAttribute('data-updated', '1');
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
      for (let i = 1; i <= 6; i++) {
        const last = await revision();
        const started = performance.now();
        await page.mouse.move(x + i * 10, y + i * 3);
        await nextFrame(last);
        samples.push(Math.round(performance.now() - started));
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
      await moveTo(.89, .67);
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
    await check('快速切页与返回，旧画面不能覆盖新页', async () => {
      await choice.selectOption(second);
      await choice.selectOption(first);
      await choice.selectOption(second);
      await expect(surface).toBeVisible();
      await expect(surface).toHaveAttribute('data-page-id', second);
      assert.deepEqual((await pixels()).background, [41, 53, 45]);
      await expect(surface).toHaveAttribute('data-process-id', String(pid));
      await capture('05-page-switch');
      await choice.selectOption(first);
      await expect(surface).toHaveAttribute('data-page-id', first);
      const saved = await save();
      const components = saved.ui.customPages.find(item => item.id === first)!.components;
      assert.equal(components.find(item => item.objectId === heading)!.text, '黄昏航线 · 南岸');
      assert.equal(components.find(item => item.id === heading)!.x, .15);
      assert.equal(components.find(item => item.id === caption)!.y, .52);
    });
    await check('F5 从启动流程进入同一页，对照标题、说明和按钮位置', async () => {
      const game = await observeEmbeddedStory(root, path.join(output, 'scratch', 'temp'), app, page);
      const url = await surface.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
      const designFrame = Buffer.from(url.split(',')[1], 'base64');
      await fs.writeFile(path.join(output, '06-design.png'), designFrame);
      await page.keyboard.press('F5');
      const session = await game.started();
      await expect.poll(() => game.flags(session)?.menu).toBe('startupPage');
      assert.notEqual(session.pid, pid);
      const playerFrame = await game.capture(session);
      await fs.writeFile(path.join(output, '07-f5.png'), playerFrame);
      const design = pageGeometry(PNG.sync.read(designFrame)), player = pageGeometry(PNG.sync.read(playerFrame));
      evidence.geometry = { design, player };
      for (const name of ['title', 'caption', 'button'] as const) {
        assert.ok(design[name].right - design[name].left > 100, '画布缺少 ' + name);
        for (const edge of ['left', 'top', 'right', 'bottom'] as const) {
          const delta = Math.abs(player[name][edge] - design[name][edge]);
          assert.ok(delta <= 3, name + '.' + edge + ' 在作品坐标中相差 ' + delta + ' px');
        }
      }
      assert.ok(alive());
    });
    await check('独立停止 F5 和画布，恢复设计视图并回收进程', async () => {
      const play = page.locator('.play-workspace');
      await page.keyboard.press('Shift+F5');
      await expect(play.locator('.play-stop')).toHaveCount(0, { timeout: 12000 });
      if (await play.isVisible()) await play.getByRole('button', { name: '返回编辑' }).click();
      await expect(surface).toBeVisible();
      await expect(surface).toHaveAttribute('data-process-id', String(pid));
      await toggle.click();
      await expect(surface).toHaveCount(0);
      await expect.poll(alive, { timeout: 10000 }).toBe(false);
      await expect(page.locator('.ui-canvas .ui-text-content').first()).toBeVisible();
    });
  } },
} });
