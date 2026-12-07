import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { componentRegionsFixture } from './lib/component-regions-fixture';
import { uiImageFixturePng } from './lib/ui-image-fixture';
import { resolveUiLayout } from '../src/core/ui-layout';
import { openUiPreviewWindow } from './lib/ui-preview-window';

await runDesktopAcceptance({ artifactFolder: 'component-regions-2026-12-02', label: '组件区域与图像精简', modules: { regions: {
  fixture: ({ name }) => componentRegionsFixture(name).project,
  async prepare({ projectFile }) { const assets = path.join(path.dirname(projectFile), 'assets'); await fs.mkdir(assets, { recursive: true }); await fs.writeFile(path.join(assets, 'region.png'), uiImageFixturePng()); await fs.writeFile(path.join(assets, 'hover.png'), uiImageFixturePng(true)); },
  async run(context) {
    let page = context.page;
    const initial = await context.read(), owner = initial.ui.components.find(item => item.name === '范围示例')!, image = initial.ui.components.find(item => item.name === '示例图像')!, click = initial.ui.components.find(item => item.name === '打开设置')!;
    const card = (id: string) => page.locator(`[data-ui-inspector-group="member-${id}"]`);
    const openCard = async (id: string) => { const target = card(id); await openDisclosureAncestors(target); if (await target.getAttribute('open') === null) await target.locator(':scope > summary').click(); return target; };
    const set = async (id: string, label: string, value: string) => { const target = card(id).getByRole('spinbutton', { name: label, exact: true }); await target.fill(value); await target.press('Tab'); };
    await context.design('ui:main'); await context.selectObject(owner.id);
    await context.check('空对象保留布局，纯点击无显示透明度，图像无亮度', async () => {
      await expect(page.locator('[data-ui-inspector-group="layout"]')).toBeVisible();
      await expect(page.locator('[data-ui-inspector-group="visibility"]')).toHaveCount(0);
      await openCard(click.id); await expect(card(click.id).getByText('显示与透明度', { exact: true })).toHaveCount(0);
      await expect(card(click.id).getByRole('combobox', { name: '组件区域' })).toHaveValue('owner');
      await openCard(image.id); await expect(card(image.id).getByRole('spinbutton', { name: '图片亮度 %' })).toHaveCount(0);
      await expect(card(image.id).getByRole('textbox', { name: '乘色颜色值' })).toBeVisible();
      await context.capture('01-dark-image', card(image.id));
    });
    await context.check('自定义点击区域只影响自身，切回跟随保留输入；撤销恢复', async () => {
      await card(click.id).getByRole('combobox', { name: '组件区域' }).selectOption('custom');
      await set(click.id, '区域横向 %', '25'); await set(click.id, '区域纵向 %', '25'); await set(click.id, '区域宽 %', '50'); await set(click.id, '区域高 %', '50');
      const saved = await context.save(), rows = resolveUiLayout(saved.ui.components, saved);
      assert.deepEqual(rows.get(image.id)?.bounds, rows.get(owner.id)?.bounds);
      assert.equal(rows.get(click.id)?.width, rows.get(owner.id)!.width / 2);
      assert.equal(saved.schemaVersion, 33);
      await card(click.id).getByRole('combobox', { name: '组件区域' }).selectOption('owner');
      await expect(card(click.id).getByRole('spinbutton', { name: '区域横向 %' })).toHaveCount(0);
      await page.getByRole('button', { name: '撤销', exact: true }).click();
      await expect(card(click.id).getByRole('spinbutton', { name: '区域横向 %' })).toHaveValue('25');
      await context.capture('02-click-custom-region', card(click.id));
    });
    await context.check('原图默认简洁，框选裁剪整步撤销，Esc 不提交，取消原图保留乘色', async () => {
      const target = card(image.id);
      await target.getByRole('textbox', { name: '乘色颜色值' }).fill('#bfffffff');
      await target.getByRole('combobox', { name: '取图范围' }).selectOption('crop');
      const preview = target.getByRole('img', { name: '图片裁剪范围' }); await preview.scrollIntoViewIfNeeded();
      const box = (await preview.boundingBox())!;
      await page.mouse.move(box.x + box.width * .25, box.y + box.height * .25); await page.mouse.down();
      await page.mouse.move(box.x + box.width * .75, box.y + box.height * .75, { steps: 8 }); await page.mouse.up();
      const saved = await context.save(), effects = saved.ui.components.find(item => item.id === image.id)!.imageEffects!;
      assert.ok(Math.abs(effects.cropWidth! - .5) < .02); assert.ok(Math.abs(effects.cropX! - .25) < .02);
      await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect(target.getByRole('spinbutton', { name: '裁剪左 %' })).toHaveValue('0');
      await page.getByRole('button', { name: '重做', exact: true }).click();
      await preview.scrollIntoViewIfNeeded(); const rect = (await preview.boundingBox())!;
      await page.mouse.move(rect.x + rect.width * .1, rect.y + rect.height * .1); await page.mouse.down(); await page.mouse.move(rect.x + rect.width * .4, rect.y + rect.height * .4);
      await page.keyboard.press('Escape'); await page.mouse.up();
      assert.deepEqual((await context.save()).ui.components.find(item => item.id === image.id)!.imageEffects, effects);
      await preview.scrollIntoViewIfNeeded(); await context.capture('03-crop-selection', page.locator('.ui-inspector-shell .inspector-scroll:visible'));
      await target.getByRole('combobox', { name: '取图范围' }).selectOption('full');
      assert.equal((await context.save()).ui.components.find(item => item.id === image.id)!.imageEffects?.tint, '#bfffffff');
      await page.getByRole('button', { name: '撤销', exact: true }).click();
    });
    await context.check('图像区域独立编辑，保存重开恢复区域与裁剪', async () => {
      await card(image.id).getByRole('combobox', { name: '组件区域' }).selectOption('custom');
      await set(image.id, '区域宽 %', '80'); await set(image.id, '区域横向 %', '10');
      await context.save(); await context.reopen(); page = context.page;
      await context.design('ui:main'); await context.selectObject(owner.id); await openCard(image.id); await openCard(click.id);
      await expect(card(image.id).getByRole('spinbutton', { name: '区域宽 %' })).toHaveValue('80');
      await expect(card(click.id).getByRole('spinbutton', { name: '区域宽 %' })).toHaveValue('50');
      await expect(card(image.id).getByRole('combobox', { name: '取图范围' })).toHaveValue('crop');
    });
    await context.check('真实预览按独立区域绘制与命中，图像跟随同对象悬停', async () => {
      const preview = await openUiPreviewWindow(context.app, page), errors: string[] = [];
      preview.on('pageerror', error => errors.push(error.message));
      const picture = preview.locator(`[data-preview-component="${image.id}"]`), button = preview.locator(`[data-preview-component="${click.id}"]`);
      await expect(picture.locator('svg.ui-image-surface')).toHaveAttribute('data-ui-image-source', 'region_image');
      const pictureRect = (await picture.boundingBox())!, buttonRect = (await button.boundingBox())!;
      assert.ok(Math.abs(pictureRect.width / buttonRect.width - 1.6) < .02);
      await preview.mouse.click(pictureRect.x + pictureRect.width * .05, pictureRect.y + pictureRect.height / 2);
      await expect(preview.getByLabel('当前预演页面', { exact: true })).toHaveText('标题');
      await button.hover(); await expect(picture.locator('svg.ui-image-surface')).toHaveAttribute('data-ui-image-source', 'region_hover');
      await context.capture('04-preview-hover-region', preview);
      await button.click(); await expect(preview.getByLabel('当前预演页面', { exact: true })).toHaveText('设置');
      assert.deepEqual(errors, []); await preview.close();
    });
    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme} 199px 区域裁剪与乘色无溢出`, async () => {
      await context.setTheme(theme); await context.narrowTo199();
      await context.assertNoHorizontalOverflow(theme, page.locator('.ui-inspector-shell .inspector-scroll:visible'), 199);
      const panel = page.locator('.ui-inspector-shell .inspector-scroll:visible');
      await card(image.id).locator(':scope > summary').scrollIntoViewIfNeeded(); await context.capture(theme + '-199-image-upper', panel);
      await card(image.id).getByRole('img', { name: '图片裁剪范围' }).scrollIntoViewIfNeeded(); await context.capture(theme + '-199-image-lower', panel);
      await card(click.id).getByRole('combobox', { name: '点击动作' }).scrollIntoViewIfNeeded();
      const actionWidth = await card(click.id).getByRole('combobox', { name: '点击动作' }).evaluate(element => element.getBoundingClientRect().width);
      assert.ok(actionWidth >= 100, '当前按钮动作文字必须可读');
      await context.capture(theme + '-199-click', card(click.id)); await context.restoreWidth();
    });
  },
} } });
