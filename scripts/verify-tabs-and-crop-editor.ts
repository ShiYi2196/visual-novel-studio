import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject } from '../src/core/model';
import { moveImageCrop, resizeImageCrop, type CropHandle, type PixelCrop } from '../src/core/asset-image-crop';
import type { DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { reviewDialogs } from './lib/review-native-dialog';

const size = { width: 160, height: 100 };
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const labels = { x: '左', y: '上', width: '宽', height: '高' };

function fixtureImage() {
  const image = new PNG(size);
  for (let top = 0; top < size.height; top++) for (let left = 0; left < size.width; left++) {
    image.data.set([30 + left, 40 + top * 2, Math.floor(left / 20) % 2 ? 190 : 80, 255], (top * size.width + left) * 4);
  }
  return PNG.sync.write(image);
}

const tabs: DesktopAcceptanceModule = {
  fixture: ({ name }) => createProject(name),
  async run(context) {
    const { page, check, capture, evidence } = context;
    const row = page.getByRole('group', { name: '创作工作区' });
    const tab = (id: string) => row.locator(`[data-workspace-tab="${id}"]`);
    const open = async (name: string) => {
      await page.getByRole('button', { name: '添加页面', exact: true }).click();
      const menu = page.getByRole('dialog', { name: '添加页面', exact: true });
      await menu.getByLabel('搜索编辑页').fill(name);
      await menu.getByRole('button').filter({ has: page.locator('span').filter({ hasText: new RegExp(`^${name}$`, 'u') }) }).click();
      await expect(menu).toBeHidden();
    };
    await check('双主题隐藏两个方向滚动条；普通滚轮与横向滚动只移动页签，不切换页面', async () => {
      await open('游戏运行时常驻对象');
      await context.setWindowWidth(1024);
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme);
        await row.hover(); await page.mouse.wheel(0, -1800);
        await expect.poll(() => row.evaluate(element => element.scrollLeft)).toBe(0);
        const geometry = await row.evaluate(element => {
          const style = getComputedStyle(element);
          return { client: element.clientWidth, scroll: element.scrollWidth, height: element.clientHeight, fullHeight: element.scrollHeight, scrollbar: style.scrollbarWidth, overflowY: style.overflowY, webkit: getComputedStyle(element, '::-webkit-scrollbar').display };
        });
        assert.ok(geometry.scroll > geometry.client + 30, JSON.stringify(geometry));
        assert.equal(geometry.scrollbar, 'none'); assert.equal(geometry.webkit, 'none'); assert.equal(geometry.overflowY, 'hidden'); assert.ok(geometry.fullHeight <= geometry.height + 1);
        await page.mouse.wheel(0, 160);
        await expect.poll(() => row.evaluate(element => element.scrollLeft)).toBeGreaterThan(50);
        const vertical = await row.evaluate(element => element.scrollLeft);
        await page.mouse.wheel(-80, 0);
        await expect.poll(() => row.evaluate(element => element.scrollLeft)).toBeLessThan(vertical - 20);
        assert.equal(await row.evaluate(element => element.scrollTop), 0);
        await expect(tab('gameRuntime')).toHaveAttribute('aria-pressed', 'true');
        evidence[theme] = geometry;
        await capture(`01-tabs-wheel-${theme}`, page.locator('.app-header'));
      }
    });
    await check('滚动后的键盘定位、关闭重开与长页签完整露出仍可用', async () => {
      await row.hover(); await page.mouse.wheel(0, -1800);
      await expect.poll(() => row.evaluate(element => element.scrollLeft)).toBe(0);
      await tab('script').click(); await tab('script').press('End');
      await expect(tab('gameRuntime')).toBeFocused(); await expect(tab('script')).toHaveAttribute('aria-pressed', 'true');
      await tab('gameRuntime').press('Enter');
      await expect(tab('gameRuntime')).toHaveAttribute('aria-pressed', 'true');
      const bounds = await tab('gameRuntime').evaluate(element => {
        const selected = element.parentElement!.getBoundingClientRect(), viewport = element.closest('.reorderable-tabs')!;
        const frame = viewport.getBoundingClientRect();
        return { left: selected.left - frame.left - viewport.clientLeft, right: frame.left + viewport.clientLeft + viewport.clientWidth - selected.right };
      });
      assert.ok(bounds.left >= -1 && bounds.right >= -1, JSON.stringify(bounds)); evidence.activeTab = bounds;
      await page.getByRole('button', { name: '关闭游戏运行时常驻对象页面', exact: true }).click();
      await expect(tab('gameRuntime')).toHaveCount(0); await open('游戏运行时常驻对象');
      await expect(tab('gameRuntime')).toHaveAttribute('aria-pressed', 'true');
      await capture('02-active-tab-close-visible', page.locator('.app-header'));
    });
  },
};

const crop: DesktopAcceptanceModule = {
  async fixture({ name, projectFile }) {
    const folder = path.join(path.dirname(projectFile), 'assets'); await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, 'crop.png'), fixtureImage());
    const project = createProject(name);
    project.assets.push({ id: 'crop_picture', name: '裁剪练习图', kind: 'image', path: 'assets/crop.png', ...size });
    return project;
  },
  async run(context) {
    const { page, check, capture, evidence } = context;
    const saved = await context.read(), asset = saved.assets.find(item => item.id === 'crop_picture'); assert.ok(asset);
    const sourceFile = path.resolve(path.dirname(context.projectFile), asset.path), before = hash(await fs.readFile(sourceFile));
    const dock = page.locator('.content-dock'), dialog = page.locator('dialog.resource-preview-dialog');
    const plane = dialog.getByRole('group', { name: '原图裁剪选区' });
    const selection = plane.locator('.asset-crop-selection');
    const field = (name: keyof PixelCrop) => dialog.getByLabel(`裁剪${labels[name]}（像素）`);
    const read = async (): Promise<PixelCrop> => ({ x: Number(await field('x').inputValue()), y: Number(await field('y').inputValue()), width: Number(await field('width').inputValue()), height: Number(await field('height').inputValue()) });
    const open = async () => {
      if (!await dock.isVisible()) await page.keyboard.press('Control+Space');
      await dock.getByLabel('资源显示范围').selectOption('all');
      await dock.locator('[data-content-key="asset:crop_picture"]').dblclick();
      await dialog.getByRole('button', { name: '裁剪与旋转', exact: true }).click();
      await expect(plane).toBeVisible(); await expect(plane.locator('[data-crop-handle]')).toHaveCount(8);
    };
    const setCrop = async (rect: PixelCrop) => {
      await dialog.getByRole('button', { name: '恢复原图', exact: true }).click();
      for (const name of ['width', 'height', 'x', 'y'] as const) { await field(name).fill(String(rect[name])); await field(name).press('Enter'); }
      assert.deepEqual(await read(), rect);
    };
    const drag = async (handle: CropHandle | 'move', delta: { x: number; y: number }, finish = true) => {
      const bounds = await plane.boundingBox(), target = await (handle === 'move' ? selection : plane.locator(`[data-crop-handle="${handle}"]`)).boundingBox();
      assert.ok(bounds && target);
      const start = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
      await page.mouse.move(start.x, start.y); await page.mouse.down();
      await page.mouse.move(start.x + delta.x * bounds.width / size.width, start.y + delta.y * bounds.height / size.height, { steps: 7 });
      if (finish) await page.mouse.up();
    };
    await check('原图四角手柄完整可点；八个边角独立调整且保留相对边', async () => {
      await open();
      const visibleHandles = await plane.locator('[data-crop-handle]').evaluateAll(elements => elements.map(element => {
        const rect = element.getBoundingClientRect();
        return { handle: (element as HTMLElement).dataset.cropHandle, hit: element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)) };
      }));
      assert.ok(visibleHandles.every(item => item.hit), JSON.stringify(visibleHandles)); evidence.edgeHitTests = visibleHandles;
      await drag('se', { x: -40, y: -25 }); assert.deepEqual(await read(), { x: 0, y: 0, width: 120, height: 75 });
      const initial = { x: 40, y: 25, width: 80, height: 50 }, delta = { x: 10, y: 5 };
      for (const handle of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as CropHandle[]) {
        await setCrop(initial); await drag(handle, delta); assert.deepEqual(await read(), resizeImageCrop(initial, handle, delta, size, 'free'), handle);
      }
      await capture('03-crop-eight-handles-dark', dialog);
    });
    await check('拖动框内移动、原图边界限制与Esc取消；键盘精调不改变选区尺寸', async () => {
      const initial = { x: 40, y: 25, width: 80, height: 50 }; await setCrop(initial);
      await drag('move', { x: 10, y: 5 }); assert.deepEqual(await read(), moveImageCrop(initial, { x: 10, y: 5 }, size));
      const moved = await read(); await drag('se', { x: -20, y: -10 }, false);
      try { assert.notDeepEqual(await read(), moved); await page.keyboard.press('Escape'); } finally { await page.mouse.up(); }
      assert.deepEqual(await read(), moved); await expect(dialog).toBeVisible();
      await plane.focus(); await plane.press('ArrowLeft'); await plane.press('Shift+ArrowUp');
      assert.deepEqual(await read(), { ...moved, x: moved.x - 1, y: moved.y - 10 });
      await drag('move', { x: -100, y: -60 }); assert.deepEqual(await read(), { ...moved, x: 0, y: 0 });
      await plane.locator('[data-crop-handle="e"]').press('ArrowRight'); assert.equal((await read()).width, moved.width + 1);
    });
    await check('锁定比例时边角和边保持比例；框外可重画，双主题199px工具栏无溢出', async () => {
      const initial = { x: 40, y: 25, width: 80, height: 50 }; await setCrop(initial);
      await dialog.getByLabel('裁剪比例').selectOption('original');
      await drag('e', { x: 16, y: 0 }); assert.deepEqual(await read(), { x: 40, y: 20, width: 96, height: 60 });
      await dialog.getByLabel('裁剪比例').selectOption('square');
      const square = await read(); await drag('nw', { x: 10, y: 10 });
      assert.deepEqual(await read(), { x: square.x + 10, y: square.y + 10, width: square.width - 10, height: square.height - 10 });
      await dialog.getByLabel('裁剪比例').selectOption('free');
      const bounds = await plane.boundingBox(); assert.ok(bounds);
      await page.mouse.move(bounds.x + bounds.width * .05, bounds.y + bounds.height * .05); await page.mouse.down();
      await page.mouse.move(bounds.x + bounds.width * .3, bounds.y + bounds.height * .4, { steps: 6 }); await page.mouse.up();
      assert.deepEqual(await read(), { x: 8, y: 5, width: 40, height: 35 });
      await dialog.getByRole('button', { name: '取消编辑', exact: true }).click(); await dialog.getByRole('button', { name: '关闭资源预览', exact: true }).click();
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme); await open(); await setCrop(initial);
        const tools = dialog.locator('.asset-crop-tools');
        assert.ok(Math.abs(await tools.evaluate(element => element.getBoundingClientRect().width) - 199) < .1);
        await context.assertNoHorizontalOverflow(`裁剪工具-${theme}`, tools);
        await capture(`04-crop-frame-${theme}`, dialog);
        await dialog.getByRole('button', { name: '取消编辑', exact: true }).click(); await dialog.getByRole('button', { name: '关闭资源预览', exact: true }).click();
      }
    });
    await check('手柄裁剪后的旋转翻转副本逐像素准确，取消保存不丢选区且不改原图', async () => {
      await open(); await setCrop({ x: 12, y: 9, width: 40, height: 30 });
      await drag('se', { x: -10, y: -10 }); assert.deepEqual(await read(), { x: 12, y: 9, width: 30, height: 20 });
      await dialog.getByRole('button', { name: '向右旋转 90°', exact: true }).click(); await dialog.getByRole('button', { name: '水平翻转', exact: true }).click();
      const dialogs = await reviewDialogs(context), submit = dialog.getByRole('button', { name: '另存 PNG 副本…', exact: true });
      await dialogs.queue({ kind: 'save', path: null }); await submit.click(); await expect.poll(async () => (await dialogs.records()).length).toBe(1); await expect(submit).toBeEnabled();
      assert.deepEqual(await read(), { x: 12, y: 9, width: 30, height: 20 });
      const destination = path.join(context.fixtureDirectory, '裁剪结果.png'); await dialogs.queue({ kind: 'save', path: destination }); await submit.click();
      await expect(dialog.getByRole('status')).toContainText('副本已另存为');
      const copy = PNG.sync.read(await fs.readFile(destination)), original = PNG.sync.read(await fs.readFile(sourceFile));
      assert.deepEqual([copy.width, copy.height], [20, 30]);
      for (let top = 0; top < copy.height; top++) for (let left = 0; left < copy.width; left++) {
        const target = (top * copy.width + left) * 4, origin = ((9 + left) * original.width + 12 + top) * 4;
        assert.deepEqual(copy.data.subarray(target, target + 4), original.data.subarray(origin, origin + 4));
      }
      assert.equal(hash(await fs.readFile(sourceFile)), before); assert.deepEqual(await context.read(), saved);
      await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
      evidence.export = { pixels: copy.width * copy.height, width: copy.width, height: copy.height, sourceHash: before, sourceUnchanged: true };
      await capture('05-exported-crop-copy', dialog); await dialog.getByRole('button', { name: '关闭资源预览', exact: true }).click();
    });
  },
};

await runDesktopAcceptance({ artifactFolder: 'tabs-and-crop-2026-12-04', label: '顶部页签滚轮与裁剪手柄', modules: { tabs, crop } });
