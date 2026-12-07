import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { closeLineSheet, lineSheetPreview, openLineSheet, storySidePreview } from './lib/line-sheet-workspace';
import { expectWorkbenchSaved } from './lib/ui-design-controls';

const words = '拖动分隔线，可以放大画面或演出编辑区。';
const separator = (scope: Page | Locator) => scope.getByRole('separator', { name: '调整实时预览与演出编辑高度', exact: true });
const preference = (page: Page, key: string) => page.evaluate(key => localStorage.getItem(key), key);
const mode = (page: Page, name: string) => page.getByRole('group', { name: '剧本编辑模式', exact: true }).getByRole('button', { name, exact: true });

async function grab(page: Page, handle: Locator, delta: number) {
  const bounds = await handle.boundingBox(); assert.ok(bounds);
  const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  assert.ok(await handle.evaluate((element, point) => element.contains(document.elementFromPoint(point.x, point.y)), point));
  await page.mouse.move(point.x, point.y); await page.mouse.down();
  await page.mouse.move(point.x, point.y + delta, { steps: 8 });
}

async function selectText(page: Page) {
  await page.locator('[data-workspace-tab="script"]').click();
  await mode(page, '文本编辑').click();
  const source = page.locator('textarea.text-source-input:visible');
  await expect.poll(() => source.inputValue()).toContain(words);
  await source.evaluate((element: HTMLTextAreaElement, words) => {
    const start = element.value.indexOf(words); element.focus(); element.setSelectionRange(start, start);
  }, words);
  await source.press('ArrowRight');
  await expect(storySidePreview(page).locator('.passage-performance-line')).toBeVisible();
}

async function geometry(scope: Locator) {
  return scope.evaluate(element => {
    const children = [...element.children].filter(child => child.getBoundingClientRect().height > 0);
    const bounds = element.getBoundingClientRect();
    const rect = (child: Element) => {
      const box = child.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height, bottom: box.bottom, right: box.right };
    };
    return { container: rect(element), rows: children.map(rect), overflow: element.scrollHeight - element.clientHeight,
      inside: children.every(child => { const box = child.getBoundingClientRect(); return box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1 && box.right <= bounds.right + 1; }) };
  });
}

async function stageFits(scope: Locator) {
  const frame = scope.locator('.preview-stage-frame'), viewport = scope.locator('.preview-stage-viewport');
  const outer = await frame.boundingBox(), inner = await viewport.boundingBox(); assert.ok(outer && inner);
  assert.ok(inner.width > 0 && inner.height > 0 && inner.x >= outer.x - 1 && inner.y >= outer.y - 1 && inner.x + inner.width <= outer.x + outer.width + 1 && inner.y + inner.height <= outer.y + outer.height + 1);
  assert.ok(Math.abs(inner.width / inner.height - 16 / 9) < .02);
}

await runDesktopAcceptance({ label: '预览与演出分隔', artifactFolder: 'preview-performance-split-2026-12-01', modules: {
  split: {
    fixture: async ({ projectFile }) => {
      const project = createProject('上下分栏验收'); project.width = 960; project.height = 540;
      await fs.mkdir(path.dirname(projectFile), { recursive: true });
      await fs.writeFile(path.join(path.dirname(projectFile), 'scene.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"><rect width="960" height="540" fill="#263e55"/><circle cx="720" cy="130" r="65" fill="#e3c58b"/><path d="M0 380 220 180 480 380 690 260 960 410V540H0" fill="#457467"/></svg>', { flag: 'wx' });
      project.assets.push({ id: 'scene', name: '山景', kind: 'image', path: 'scene.svg', width: 960, height: 540 });
      const sheet = createLinePerformance('split_sheet'), track = addLineTrack(sheet, 'command');
      putLineCue(sheet, track.id, 2, { kind: 'pause', seconds: .5 });
      const passage = project.nodes.find(node => node.kind === 'passage')!;
      passage.name = '比例演示';
      passage.lines = [{ id: 'split_line', text: words, actions: [{ kind: 'background', assetId: 'scene', transition: 'none' }, { kind: 'pause', seconds: 4 }, sheet] }];
      return withAuthorWorkflowFormat(project);
    },
    run: async context => {
      const initial = await context.read();
      await selectText(context.page);
      let savedRatio: string | null = null;
      await context.check('真实拖动改变上下高度，画面完整等比缩放且不修改工程', async () => {
        const page = context.page, preview = storySidePreview(page), handle = separator(preview), split = preview.locator('.preview-performance-split');
        await expect(handle).toHaveAttribute('aria-valuenow', '52');
        const before = await geometry(split);
        await grab(page, handle, -90);
        await expect(handle).toHaveAttribute('data-split-active', 'true');
        assert.equal(await preference(page, 'vns:story-preview-height'), null);
        await page.mouse.up();
        const after = await geometry(split);
        assert.ok(after.rows[0].height < before.rows[0].height - 65 && after.rows[2].height > before.rows[2].height + 65 && after.inside && after.overflow <= 1);
        savedRatio = await preference(page, 'vns:story-preview-height'); assert.ok(savedRatio);
        await stageFits(preview); await expectWorkbenchSaved(page);
        assert.deepEqual(await context.read(), initial);
        await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeDisabled();
        context.evidence.drag = { before, after, savedRatio };
        await context.capture('01-text-more-editing');
      });
      await context.check('Esc、失焦和指针取消回滚拖动；键盘和双击复位', async () => {
        const page = context.page, handle = separator(storySidePreview(page));
        for (const cancel of ['Escape', 'blur', 'pointercancel']) {
          const value = await handle.getAttribute('aria-valuenow');
          await grab(page, handle, 65); await expect(handle).toHaveAttribute('data-split-active', 'true');
          if (cancel === 'Escape') await page.keyboard.press('Escape');
          else if (cancel === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
          else await handle.evaluate(element => element.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true })));
          await page.mouse.up(); await expect(handle).toHaveAttribute('aria-valuenow', value!);
          assert.equal(await preference(page, 'vns:story-preview-height'), savedRatio);
        }
        await handle.press('Home'); await expect(handle).toHaveAttribute('aria-valuenow', '52');
        await handle.press('ArrowDown'); await expect(handle).toHaveAttribute('aria-valuenow', '54');
        await handle.press('ArrowUp'); await expect(handle).toHaveAttribute('aria-valuenow', '52');
        await handle.dblclick(); await expect(handle).toHaveAttribute('aria-valuenow', '52');
        await grab(page, handle, 50); await page.mouse.up(); savedRatio = await preference(page, 'vns:story-preview-height');
      });
      await context.check('重开记住比例，浅色与较矮窗口保持两区可用', async () => {
        await context.reopen(); await selectText(context.page);
        const page = context.page, preview = storySidePreview(page), handle = separator(preview), split = preview.locator('.preview-performance-split');
        await expect(handle).toHaveAttribute('aria-valuenow', String(Math.round(Number(savedRatio))));
        await context.setTheme('codexLight');
        const native = await context.app.browserWindow(page);
        await native.evaluate(window => { window.setMinimumSize(850, 550); window.setContentSize(1060, 640); }); await native.dispose();
        await expect.poll(() => page.evaluate(() => innerHeight)).toBe(640);
        await grab(page, handle, -700); await page.mouse.up();
        const minimum = await geometry(split);
        assert.ok(minimum.rows[0].height >= 198 && minimum.rows[2].height >= 148 && minimum.inside);
        await stageFits(preview);
        await grab(page, handle, 700); await page.mouse.up();
        const maximum = await geometry(split);
        assert.ok(maximum.rows[0].height >= 198 && maximum.rows[2].height >= 148 && maximum.inside);
        await stageFits(preview);
        context.evidence.limits = { minimum, maximum };
        await context.capture('02-light-short-window');
        await context.setWindowWidth(1440); await handle.press('Home');
      });
      await context.check('调整后播放、定位时间及演出编辑仍然有效', async () => {
        const page = context.page, preview = storySidePreview(page);
        const clock = preview.getByLabel('定位演出时间（秒）', { exact: true });
        await clock.fill('1'); await clock.press('Tab');
        await preview.getByRole('button', { name: '播放预览', exact: true }).click();
        await expect.poll(async () => Number(await clock.inputValue())).toBeGreaterThan(1.1);
        await preview.getByRole('button', { name: '暂停预览', exact: true }).click();
        await preview.getByRole('button', { name: '停止预览', exact: true }).click();
        const pause = preview.locator('[data-action-kind="pause"]').first();
        if (await pause.getAttribute('aria-expanded') !== 'true') await pause.click();
        const seconds = preview.locator('.line-effect-editor input[type="number"]').first();
        await expect(seconds).toBeVisible();
        const old = await seconds.inputValue(); await seconds.fill('3'); await seconds.press('Tab');
        await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'true');
        await page.getByRole('button', { name: '撤销', exact: true }).click();
        await expect(seconds).toHaveValue(old); await expectWorkbenchSaved(page);
      });
      await context.check('本句独立工作区分隔与时间轴同步，普通预览不出现本句时间轴', async () => {
        const page = context.page;
        await openLineSheet(page);
        const preview = lineSheetPreview(page), handle = separator(preview);
        await grab(page, handle, -70); await page.mouse.up();
        const ratio = await preference(page, 'vns:line-preview-height'); assert.ok(ratio);
        const timeline = preview.getByRole('region', { name: '本句演出时间轴', exact: true });
        await timeline.getByLabel('本句播放头（秒）', { exact: true }).fill('1');
        await timeline.getByLabel('本句播放头（秒）', { exact: true }).press('Tab');
        await expect(preview.getByLabel('定位演出时间（秒）', { exact: true })).toHaveValue('5');
        await stageFits(preview); await context.capture('03-independent-line-sheet');
        await closeLineSheet(page); await openLineSheet(page);
        await expect(separator(lineSheetPreview(page))).toHaveAttribute('aria-valuenow', String(Math.round(Number(ratio))));
        await closeLineSheet(page); await expectWorkbenchSaved(page);
      });
      await context.check('流程模式预览与演出属性可独立调高，切换文本不串比例', async () => {
        const page = context.page, textRatio = await preference(page, 'vns:story-preview-height');
        await mode(page, '流程编辑').click();
        const directory = page.getByRole('complementary', { name: '剧情目录', exact: true });
        await directory.locator('.chapter-label').first().click();
        await directory.locator('.tree-node').filter({ hasText: '比例演示' }).click();
        const input = page.getByRole('textbox', { name: '段落台词', exact: true }).first(); await input.click();
        const sidebar = page.getByRole('complementary', { name: '流程预览与属性', exact: true }), handle = separator(sidebar);
        await expect(sidebar.locator('.story-flow-editor-inspector')).toBeVisible();
        const before = await geometry(sidebar); await grab(page, handle, 70); await page.mouse.up();
        const after = await geometry(sidebar); assert.ok(after.rows[0].height > before.rows[0].height + 55 && after.inside);
        await stageFits(sidebar); await context.capture('04-flow-split');
        context.evidence.flow = { before, after };
        await selectText(page);
        await expect(separator(storySidePreview(page))).toHaveAttribute('aria-valuenow', String(Math.round(Number(textRatio))));
        await expectWorkbenchSaved(page); assert.deepEqual(await context.read(), initial);
      });
    },
  },
} });
