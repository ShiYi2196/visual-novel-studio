import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator } from '@playwright/test';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { componentRegionsFixture } from './lib/component-regions-fixture';
import { uiImageFixturePng } from './lib/ui-image-fixture';
import { openDisclosureAncestors } from './lib/ui-disclosures';

async function open(details: Locator) {
  await openDisclosureAncestors(details);
  if (!await details.evaluate(element => (element as HTMLDetailsElement).open)) await details.locator(':scope > summary').click();
}

await runDesktopAcceptance({ artifactFolder: 'image-scale-inputs-2026-12-03', label: '图像倍率参数', modules: { imageScale: {
  fixture({ name }) {
    const { project, owner } = componentRegionsFixture(name);
    owner.layout = { version: 1, scaleX: 2, scaleY: .5 };
    project.assets.find(asset => asset.id === 'region_image')!.width = 1024;
    return project;
  },
  async prepare({ projectFile }) {
    const assets = path.join(path.dirname(projectFile), 'assets');
    await fs.mkdir(assets, { recursive: true });
    await fs.writeFile(path.join(assets, 'region.png'), uiImageFixturePng());
    await fs.writeFile(path.join(assets, 'hover.png'), uiImageFixturePng(true));
  },
  async run(context) {
    let page = context.page;
    await context.design('ui:main');
    const initial = await context.save(), owner = initial.ui.components.find(item => item.name === '范围示例')!, image = initial.ui.components.find(item => item.name === '示例图像')!, click = initial.ui.components.find(item => item.name === '打开设置')!;
    const panel = () => page.locator('.ui-inspector-shell .inspector-scroll:visible');
    const card = () => panel().locator(`[data-ui-inspector-group="member-${image.id}"]`);
    const horizontal = () => card().getByRole('spinbutton', { name: '图片横向缩放', exact: true });
    const vertical = () => card().getByRole('spinbutton', { name: '图片纵向缩放', exact: true });
    const imageCard = async () => { await context.selectObject(owner.id); await open(card()); };
    const change = async (field: Locator, value: string) => { await field.fill(value); await field.press('Tab'); };
    const undo = () => page.getByRole('button', { name: '撤销', exact: true }).click();
    const redo = () => page.getByRole('button', { name: '重做', exact: true }).click();

    await context.check('显示真实原像素倍率，不再显示百分比或恢复按钮，画布缩放不改变倍率', async () => {
      await imageCard(); await expect(horizontal()).toHaveValue('20'); await expect(vertical()).toHaveValue('5.625');
      await expect(card().getByText('原图 64 × 32', { exact: true })).toBeVisible();
      await expect(card().getByRole('button', { name: /恢复图片 1:1|恢复 1:1/ })).toHaveCount(0);
      await expect(card().locator('.ui-image-scale')).not.toContainText('%');
      await page.getByRole('combobox', { name: '画面缩放比例', exact: true }).selectOption('75');
      await expect(horizontal()).toHaveValue('20'); await expect(vertical()).toHaveValue('5.625');
      await page.getByRole('combobox', { name: '画面缩放比例', exact: true }).selectOption('fit');
      await context.capture('01-multiplier-fields', card());
    });

    await context.check('单轴倍率独立修改与撤销，两轴填1为原尺寸且不改变对象或按钮', async () => {
      await change(horizontal(), '1'); await expect(vertical()).toHaveValue('5.625');
      await change(vertical(), '1'); await expect(horizontal()).toHaveValue('1');
      await expect(card().getByRole('combobox', { name: '组件区域' })).toHaveValue('custom');
      const saved = await context.save();
      assert.deepEqual(saved.ui.components.find(item => item.id === owner.id), owner);
      assert.deepEqual(saved.ui.components.find(item => item.id === click.id), click);
      assert.deepEqual(saved.ui.components.find(item => item.id === image.id)!.region, { mode: 'custom', x: 0, y: 0, width: .05, height: 32 / 180 });
      await undo(); await expect(horizontal()).toHaveValue('1'); await expect(vertical()).toHaveValue('5.625');
      await undo(); await expect(horizontal()).toHaveValue('20');
      assert.deepEqual((await context.save()).ui.components, initial.ui.components);
      await redo(); await redo(); await expect(horizontal()).toHaveValue('1'); await expect(vertical()).toHaveValue('1');
      await context.capture('02-native-size', page.locator('.ui-design-canvas-panel'));
    });

    await context.check('标签拖动实时调倍率，Esc取消，松手一项撤销，未完成输入不写入', async () => {
      const label = card().locator('.ui-image-scale-fields .field-label').first();
      const drag = async () => {
        await label.scrollIntoViewIfNeeded(); const rect = await label.boundingBox(); assert.ok(rect);
        await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2); await page.mouse.down();
        await page.mouse.move(rect.x + rect.width / 2 + 40, rect.y + rect.height / 2, { steps: 8 });
        await expect.poll(async () => Number(await horizontal().inputValue())).toBeGreaterThan(1);
      };
      await drag(); await page.keyboard.press('Escape'); await page.mouse.up(); await expect(horizontal()).toHaveValue('1');
      await drag(); await page.mouse.up(); const changed = await horizontal().inputValue();
      await undo(); await expect(horizontal()).toHaveValue('1'); await redo(); await expect(horizontal()).toHaveValue(changed);
      await change(horizontal(), '.5'); await expect(horizontal()).toHaveJSProperty('valueAsNumber', .5);
      await horizontal().fill('2'); await expect(horizontal()).toHaveValue('2'); await horizontal().press('Escape'); await expect(horizontal()).toHaveValue('0.5');
      await horizontal().fill(''); await horizontal().press('Tab'); await expect(horizontal()).toHaveValue('0.5');
      await change(horizontal(), '0'); await expect(horizontal()).toHaveValue('0'); await expect(vertical()).toHaveValue('1');
      await change(horizontal(), '1'); await expect(horizontal()).toHaveValue('1');
    });

    await context.check('裁剪后倍率按取图范围，九宫格显示整体区域，输入后保留未改轴', async () => {
      await card().getByRole('combobox', { name: '取图范围' }).selectOption('crop');
      await change(card().getByRole('spinbutton', { name: '裁剪宽 %', exact: true }), '50');
      await expect(horizontal()).toHaveValue('2'); await expect(vertical()).toHaveValue('1');
      await change(horizontal(), '1');
      await card().getByRole('combobox', { name: '图片缩放', exact: true }).selectOption('nineSlice');
      await change(card().getByRole('spinbutton', { name: '区域宽 %', exact: true }), '80');
      await expect(horizontal()).toHaveValue('32'); await expect(vertical()).toHaveValue('1');
      await expect(card().locator('.ui-image-scale')).toContainText('整体区域');
      await context.capture('03-nine-slice-overall', card());
      await change(horizontal(), '2'); await expect(horizontal()).toHaveValue('2'); await expect(vertical()).toHaveValue('1');
      await expect(card().getByRole('combobox', { name: '图片缩放', exact: true })).toHaveValue('stretch');
      const saved = await context.save(); assert.equal(saved.ui.components.find(item => item.id === image.id)!.imageEffects?.cropWidth, .5);
    });

    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme} 199px 横纵倍率可读可编辑且不溢出`, async () => {
      await context.setTheme(theme); await imageCard(); await context.narrowTo199(panel());
      await horizontal().scrollIntoViewIfNeeded(); await expect(horizontal()).toBeVisible(); await expect(vertical()).toBeVisible();
      await change(horizontal(), '0.5'); await expect(vertical()).toHaveValue('1'); await change(horizontal(), '2');
      await context.assertNoHorizontalOverflow(theme, panel(), 199);
      await context.capture(`04-${theme}-199-scale`, panel());
      await context.restoreWidth();
    });

    await context.check('保存重开保留倍率、取图与自定义区域', async () => {
      const saved = await context.save(); await context.reopen(); page = context.page;
      await context.design('ui:main'); await imageCard(); await expect(horizontal()).toHaveValue('2'); await expect(vertical()).toHaveValue('1');
      assert.deepEqual((await context.save()).ui, saved.ui);
      await context.capture('05-reopened-scale', card());
    });
  },
} } });
