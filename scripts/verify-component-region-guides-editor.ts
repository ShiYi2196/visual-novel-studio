import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { componentRegionsFixture } from './lib/component-regions-fixture';
import { uiImageFixturePng } from './lib/ui-image-fixture';
import { insertUiObject } from '../src/core/ui-objects';
import { resolveUiHierarchy } from '../src/core/ui-hierarchy';
import { uiComponentRegionGuides } from '../src/core/ui-component-region-guide';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { openUiPreviewWindow } from './lib/ui-preview-window';

await runDesktopAcceptance({ artifactFolder: 'component-region-guides-2026-12-02', label: '组件区域画布提示', modules: { guides: {
  fixture: ({ name }) => {
    const { project, owner } = componentRegionsFixture(name, true);
    owner.layout = { version: 1, rotation: 12, scaleX: 1.1, scaleY: .9, clip: true };
    insertUiObject(project, 'ui:main', undefined, { name: '其他对象', x: .8, y: .65, width: .15, height: .15 });
    return project;
  },
  async prepare({ projectFile }) {
    const assets = path.join(path.dirname(projectFile), 'assets'); await fs.mkdir(assets, { recursive: true });
    await fs.writeFile(path.join(assets, 'region.png'), uiImageFixturePng()); await fs.writeFile(path.join(assets, 'hover.png'), uiImageFixturePng(true));
  },
  async run(context) {
    let page = context.page;
    const initial = await context.save(), owner = initial.ui.components.find(item => item.name === '范围示例')!, image = initial.ui.components.find(item => item.name === '示例图像')!, click = initial.ui.components.find(item => item.name === '打开设置')!, other = initial.ui.components.find(item => item.name === '其他对象')!;
    const card = (id: string) => page.locator(`[data-ui-inspector-group="member-${id}"]`);
    const guide = (id: string) => page.locator(`[data-ui-region-guide="${id}"]`);
    const open = async (id: string) => { const target = card(id); await openDisclosureAncestors(target); if (await target.getAttribute('open') === null) await target.locator(':scope > summary').click(); };
    const shapeMatches = async (id: string) => {
      const saved = await context.save();
      const rows = resolveUiHierarchy(saved.ui.components.filter(item => item.page === 'main'), { viewport: saved, design: true });
      const expected = uiComponentRegionGuides(rows, [owner.id], id).find(item => item.component.id === id)!;
      await expect(guide(id).locator('.ui-region-guide-outline')).toHaveAttribute('points', expected.outline.map(point => `${point.x},${point.y}`).join(' '));
      await expect(guide(id).locator('.ui-region-guide-visible')).toHaveAttribute('points', expected.visibleOutline.map(point => `${point.x},${point.y}`).join(' '));
    };
    const labelsSeparate = async () => {
      const bounds = await page.locator('.ui-region-guide-label, .ui-transform-size').evaluateAll(elements => elements.map(element => {
        const bounds = element.getBoundingClientRect();
        return { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom };
      }));
      for (let index = 0; index < bounds.length; index += 1) for (const otherBounds of bounds.slice(index + 1)) {
        const current = bounds[index];
        assert.ok(current.right <= otherBounds.left || otherBounds.right <= current.left || current.bottom <= otherBounds.top || otherBounds.bottom <= current.top, '区域名称与对象尺寸应分别可读');
      }
    };
    await context.design('ui:main'); await context.selectObject(owner.id);
    await context.check('选中对象立即显示真实旋转点击范围，查看不修改作品', async () => {
      await expect(guide(click.id)).toBeVisible(); await expect(guide(image.id)).toHaveCount(0);
      await expect(page.locator('.ui-region-guide-label')).toContainText('打开设置 · 点击范围');
      assert.deepEqual(await context.save(), initial);
      await shapeMatches(click.id);
      await labelsSeparate();
      await context.capture('01-object-click-range', page.locator('.ui-design-canvas-panel'));
    });
    await context.check('编辑组件区域时突出当前范围，数值修改和撤销同步画布', async () => {
      await open(click.id);
      const field = card(click.id).getByRole('spinbutton', { name: '区域横向 %', exact: true });
      await field.focus(); await expect(guide(click.id)).toHaveAttribute('data-region-active', 'true');
      const original = await guide(click.id).locator('.ui-region-guide-outline').getAttribute('points');
      await field.fill('35'); await field.press('Tab'); await shapeMatches(click.id);
      assert.notEqual(await guide(click.id).locator('.ui-region-guide-outline').getAttribute('points'), original);
      await field.focus(); await expect(guide(click.id)).toHaveAttribute('data-region-active', 'true');
      await labelsSeparate();
      await context.capture('02-edited-click-region', page.locator('.ui-design-canvas-panel'));
      await page.getByRole('button', { name: '撤销', exact: true }).click();
      await expect(guide(click.id).locator('.ui-region-guide-outline')).toHaveAttribute('points', original!);
    });
    await context.check('图像与点击独立标记，裁剪后的实线与完整范围虚线一致', async () => {
      await open(image.id);
      await card(image.id).getByRole('combobox', { name: '组件区域' }).selectOption('custom');
      const position = card(image.id).getByRole('spinbutton', { name: '区域横向 %', exact: true });
      await position.fill('-20'); await position.press('Tab');
      await expect(guide(image.id)).toHaveAttribute('data-region-active', 'true');
      await expect(guide(click.id)).toHaveAttribute('data-region-active', 'false');
      await shapeMatches(image.id);
      assert.notEqual(await guide(image.id).locator('.ui-region-guide-outline').getAttribute('points'), await guide(image.id).locator('.ui-region-guide-visible').getAttribute('points'));
      await position.focus(); await expect(guide(image.id)).toHaveAttribute('data-region-active', 'true');
      await labelsSeparate();
      await context.capture('03-image-and-input-clipping', page.locator('.ui-design-canvas-panel'));
    });
    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme} 缩放与 199px 面板内范围提示一致`, async () => {
      await context.setTheme(theme); await context.narrowTo199();
      await context.assertNoHorizontalOverflow(theme, page.locator('.ui-inspector-shell .inspector-scroll:visible'), 199);
      await card(image.id).getByRole('spinbutton', { name: '区域横向 %', exact: true }).focus();
      await expect(guide(image.id)).toHaveAttribute('data-region-active', 'true');
      await shapeMatches(image.id);
      await card(image.id).getByRole('spinbutton', { name: '区域横向 %', exact: true }).focus();
      await expect(guide(image.id)).toHaveAttribute('data-region-active', 'true');
      await labelsSeparate();
      await context.capture(theme + '-199-guide', page);
      await context.restoreWidth();
      await page.getByRole('combobox', { name: '画面缩放比例', exact: true }).selectOption('75');
      const canvas = page.locator('.ui-canvas:visible'), canvasBox = (await canvas.boundingBox())!;
      const labelSize = await page.locator('.ui-region-guide-label').first().evaluate(element => getComputedStyle(element).fontSize);
      assert.equal(labelSize, '11px'); assert.ok(Math.abs(canvasBox.width / initial.width - .75) < .01);
      await shapeMatches(image.id);
      await page.getByRole('combobox', { name: '画面缩放比例', exact: true }).selectOption('fit');
    });
    await context.check('范围提示不遮挡选择，换对象清除提示，保存重开恢复', async () => {
      const canvas = page.locator('.ui-canvas:visible');
      const covered = await canvas.evaluate(element => {
        const box = element.getBoundingClientRect();
        return !!document.elementFromPoint(box.x + box.width * .4, box.y + box.height * .4)?.closest('.ui-component-region-guide');
      });
      assert.equal(covered, false);
      await context.selectObject(other.id); await expect(page.locator('[data-ui-region-guides]')).toHaveCount(0);
      await context.selectObject(owner.id); await expect(page.locator('[data-ui-region-guide]')).toHaveCount(2);
      await context.save(); await context.reopen(); page = context.page;
      await context.design('ui:main'); await context.selectObject(owner.id);
      await expect(page.locator('[data-ui-region-guide]')).toHaveCount(2); await shapeMatches(image.id);
      const preview = await openUiPreviewWindow(context.app, page);
      await expect(preview.locator('[data-ui-region-guides]')).toHaveCount(0);
      const button = preview.locator(`[data-preview-component="${click.id}"]`); await button.click();
      await expect(preview.getByLabel('当前预演页面', { exact: true })).toHaveText('设置'); await preview.close();
    });
  },
} } });
