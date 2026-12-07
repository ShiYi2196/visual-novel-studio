import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator } from '@playwright/test';
import { createProject, projectSchema } from '../src/core/model';
import { insertUiObject, addUiObjectComponent } from '../src/core/ui-objects';
import { pageAndBindingFormat } from '../src/core/project-format';
import { resolveUiLayout } from '../src/core/ui-layout';
import { validateProject } from '../src/core/validate';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { uiImageFixturePng } from './lib/ui-image-fixture';

let ownerId = '', imageId = '', textId = '', clickId = '', boundId = '';

await runDesktopAcceptance({ artifactFolder: 'ui-anchor-alignment-2026-12-06', label: '锚点九宫格对齐', modules: { numeric: {
  fixture({ name }) {
    const project = createProject(name);
    project.width = 1280; project.height = 720;
    project.assets.push({ id: 'numeric_image', name: '参数框图像', kind: 'image', path: 'assets/numeric.png', width: 64, height: 32 });
    project.variables.push({ id: 'numeric_width', name: '动态面板宽度', type: 'number', initial: .32, persistent: false });
    project.ui.components = project.ui.components.filter(component => component.page !== 'main');
    project.ui.pages = { ...project.ui.pages, main: { layout: 'custom', background: '#172435' } };
    const title = insertUiObject(project, 'ui:main', undefined, { name: '游戏标题', x: .08, y: .13, width: .7, height: .13 });
    addUiObjectComponent(project, 'ui:main', title.id, 'text', { text: '星海旅途', style: { fontSize: 60, textColor: '#e4eef7', align: 'left' } });
    const owner = insertUiObject(project, 'ui:main', undefined, { name: '启程按钮', x: .1, y: .75, width: 280 / 1280, height: 56 / 720 }); ownerId = owner.id;
    imageId = addUiObjectComponent(project, 'ui:main', owner.id, 'image', { name: '图像底板', imageMode: 'image', assetId: 'numeric_image', style: { imageFit: 'stretch', opacity: .85 } }).id;
    textId = addUiObjectComponent(project, 'ui:main', owner.id, 'text', { name: '按钮文字', text: '继续旅程', style: { fontSize: 27, textColor: '#edf5ff', align: 'center' } }).id;
    clickId = addUiObjectComponent(project, 'ui:main', owner.id, 'button', { name: '开始游戏', action: 'start' }).id;
    const bound = insertUiObject(project, 'ui:main', undefined, { name: '动态宽度示例', x: .55, y: .4, width: .3, height: .1 }); boundId = bound.id;
    bound.propertyControls = { width: { mode: 'follow', parameterId: 'numeric_width' } };
    addUiObjectComponent(project, 'ui:main', bound.id, 'text', { text: '宽度跟随参数', style: { fontSize: 25, textColor: '#91abc5' } });
    project.schemaVersion = pageAndBindingFormat(project);
    projectSchema.parse(project);
    assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
    return project;
  },
  async prepare({ projectFile }) {
    const assets = path.join(path.dirname(projectFile), 'assets');
    await fs.mkdir(assets, { recursive: true });
    await fs.writeFile(path.join(assets, 'numeric.png'), uiImageFixturePng());
  },
  async run(context) {
    let page = context.page;
    const inspector = () => page.locator('.ui-inspector');
    const scroll = () => page.locator('.ui-inspector-shell .inspector-scroll:visible');
    const card = (id: string) => inspector().locator(`[data-ui-inspector-group="member-${id}"]`);
    const numeric = (name: string) => inspector().getByRole('spinbutton', { name, exact: true });
    const change = async (field: Locator, value: string) => { await openDisclosureAncestors(field); await field.fill(value); await field.press('Tab'); };
    const undo = () => page.getByRole('button', { name: '撤销', exact: true }).click();
    const redo = () => page.getByRole('button', { name: '重做', exact: true }).click();
    const atTop = () => scroll().evaluate(element => { element.scrollTop = 0; });
    const unit = () => inspector().getByRole('combobox', { name: '位置尺寸单位' });
    const openGroup = async (id: string) => {
      const group = inspector().locator(`[data-ui-inspector-group="${id}"]`);
      await openDisclosureAncestors(group);
      if (await group.getAttribute('open') === null) await group.locator(':scope > summary').click();
    };
    const closeCards = async () => { for (const id of [imageId, textId, clickId]) if (await card(id).getAttribute('open') !== null) await card(id).locator(':scope > summary').click(); };
    const inspectAnchor = async (label: string, stacked = false) => {
      const grid = inspector().getByRole('group', { name: '位置参照预设', exact: true });
      await expect(grid.getByRole('button')).toHaveCount(9);
      await expect(grid.getByRole('button', { pressed: true })).toHaveCount(1);
      await expect(inspector().locator('.ui-anchor-preset-heading')).toHaveCount(0);
      const anchor = (await grid.boundingBox())!, fields = (await inspector().locator('.ui-rect-transform-grid').boundingBox())!;
      if (stacked) assert.ok(anchor.y + anchor.height <= fields.y, JSON.stringify({ label, anchor, fields }));
      else {
        assert.ok(Math.abs(anchor.y - fields.y) < 1, JSON.stringify({ label, anchor, fields }));
        assert.ok(Math.abs(anchor.y + anchor.height - fields.y - fields.height) < 1, JSON.stringify({ label, anchor, fields }));
      }
      context.evidence[label + '-anchor'] = { anchor, fields, stacked };
    };
    const inspectBoxes = async (target: Locator, label: string) => {
      const boxes = await target.locator('.field-number:visible').evaluateAll(fields => fields.map(field => {
        const host = field.querySelector<HTMLElement>(':scope > label')!, input = host.querySelector('input')!, caption = host.querySelector<HTMLElement>('.field-label')!;
        const suffix = host.querySelector<HTMLElement>('.field-number-unit');
        const reset = field.querySelector<HTMLElement>('.field-reset'), help = field.querySelector<HTMLElement>('.field-help > summary');
        const outer = host.getBoundingClientRect(), value = input.getBoundingClientRect(), name = caption.getBoundingClientRect();
        const style = getComputedStyle(input), border = getComputedStyle(host);
        const measure = document.createElement('canvas').getContext('2d')!; measure.font = style.font;
        return { label: input.getAttribute('aria-label'), width: outer.width, valueWidth: value.width,
          textWidth: measure.measureText(input.value).width, labelFits: caption.scrollWidth <= caption.clientWidth + 1,
          oneRow: Math.abs((name.top + name.height / 2) - (value.top + value.height / 2)) < 2,
          contained: value.left >= name.right - 1 && value.right <= (suffix?.getBoundingClientRect().left ?? outer.right) + 1,
          border: border.borderTopWidth, inputBorder: style.borderTopWidth, rightAligned: style.textAlign === 'right',
          resetFits: !reset || (() => {
            const bounds = reset.getBoundingClientRect();
            return Math.abs(bounds.top + bounds.height / 2 - outer.top - outer.height / 2) < 1
              && bounds.right <= outer.right && bounds.left >= (suffix?.getBoundingClientRect().right ?? value.right)
              && (!help || bounds.right <= help.getBoundingClientRect().left);
          })(),
          hostTag: host.tagName, inputCount: host.querySelectorAll('input').length };
      }));
      assert.ok(boxes.length >= 3, label);
      for (const box of boxes) {
        assert.ok(box.oneRow && box.contained && box.labelFits && box.resetFits, JSON.stringify({ label, box }));
        assert.ok(box.valueWidth >= 28 && box.textWidth <= box.valueWidth + 1, JSON.stringify({ label, box }));
        assert.ok(Number.parseFloat(box.border) > 0 && Number.parseFloat(box.border) <= 1, JSON.stringify(box));
        assert.equal(box.inputBorder, '0px'); assert.equal(box.rightAligned, true);
        assert.equal(box.hostTag, 'LABEL'); assert.equal(box.inputCount, 1);
      }
      context.evidence[label] = boxes;
    };
    await context.design('main'); await context.selectObject(ownerId); await closeCards();
    await context.check('轴名、值、单位合框，百分比与像素切换不改工程', async () => {
      const before = await context.save();
      await expect(unit()).toHaveValue('percent'); await unit().selectOption('pixel');
      for (const [label, value] of [['横向位置 px', '128'], ['纵向位置 px', '540'], ['宽度 px', '280'], ['高度 px', '56']]) await expect(numeric(label)).toHaveValue(value);
      await inspectBoxes(inspector(), 'default-layout'); assert.deepEqual(await context.save(), before);
      await inspectAnchor('default-layout');
      await context.capture('01-dark-layout');
      await unit().selectOption('percent'); await expect(numeric('横向位置 %')).toHaveValue('10');
      assert.deepEqual(await context.save(), before); await unit().selectOption('pixel');
    });
    await context.check('标签拖动实时修改，Esc取消，松手单步撤销，负数和小数输入有效', async () => {
      const input = numeric('横向位置 px'), label = inspector().locator('.ui-rect-transform-grid [data-ui-property="x"] .field-label');
      const drag = async () => {
        await label.scrollIntoViewIfNeeded(); const box = (await label.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 8 });
        await expect.poll(async () => Number(await input.inputValue())).toBeGreaterThan(128);
      };
      await drag(); await page.keyboard.press('Escape'); await page.mouse.up(); await expect(input).toHaveValue('128');
      await drag(); await page.mouse.up(); const dragged = await input.inputValue();
      await undo(); await expect(input).toHaveValue('128'); await redo(); await expect(input).toHaveValue(dragged);
      await change(input, '-128'); assert.equal((await context.save()).ui.components.find(item => item.id === ownerId)!.x, -.1);
      await undo(); await change(input, '128');
      await change(numeric('控件整体横向缩放'), '1.25'); await change(numeric('控件整体纵向缩放'), '0.85');
      await numeric('控件整体旋转').fill('24'); await numeric('控件整体旋转').press('Escape'); await expect(numeric('控件整体旋转')).toHaveValue('0');
      await numeric('控件整体旋转').fill(''); await numeric('控件整体旋转').press('Tab'); await expect(numeric('控件整体旋转')).toHaveValue('0');
      const saved = await context.save(), layout = saved.ui.components.find(item => item.id === ownerId)!.layout;
      assert.equal(layout?.scaleX, 1.25); assert.equal(layout?.scaleY, .85);
    });
    await context.check('重置位于数值框末尾，鼠标与键盘只恢复对应字段，可单步撤销', async () => {
      const horizontal = numeric('控件整体横向缩放'), vertical = numeric('控件整体纵向缩放');
      const resetX = inspector().getByRole('button', { name: '恢复控件整体横向缩放默认值', exact: true });
      const resetY = inspector().getByRole('button', { name: '恢复控件整体纵向缩放默认值', exact: true });
      const before = await context.save();
      await resetX.click(); await expect(horizontal).toHaveValue('1'); await expect(vertical).toHaveValue('0.85');
      await expect(horizontal).toBeFocused(); await horizontal.press('Escape'); await expect(horizontal).toHaveValue('1');
      await expect(resetX).toHaveCount(0); await undo(); await expect(horizontal).toHaveValue('1.25');
      assert.deepEqual(await context.save(), before);
      await resetY.focus(); await resetY.press('Enter'); await expect(vertical).toHaveValue('1'); await expect(horizontal).toHaveValue('1.25');
      await expect(vertical).toBeFocused(); await expect(resetY).toHaveCount(0);
      await undo(); await expect(vertical).toHaveValue('0.85'); await redo(); await expect(vertical).toHaveValue('1');
      await undo(); assert.deepEqual(await context.save(), before);
      await expect(numeric('控件整体旋转').locator('..').locator('..').locator('.field-reset')).toHaveCount(0);
    });
    await context.check('锚点改变保留画面位置，原先的右键和键盘关联入口可用', async () => {
      const before = await context.save(), bounds = resolveUiLayout(before.ui.components, before).get(ownerId)!.bounds;
      const anchors = inspector().getByRole('group', { name: '位置参照预设', exact: true }).getByRole('button');
      for (const anchor of await anchors.all()) {
        await anchor.click(); await expect(anchor).toHaveAttribute('aria-pressed', 'true');
        const after = await context.save(), changed = resolveUiLayout(after.ui.components, after).get(ownerId)!.bounds;
        for (const key of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(bounds[key] - changed[key]) < 1e-8);
      }
      await inspector().getByRole('button', { name: '位置参照：左中', exact: true }).click();
      const input = numeric('控件整体横向缩放'); await input.click({ button: 'right' });
      const menu = page.getByRole('menu', { name: '属性控制菜单' });
      await expect(menu.getByRole('menuitem', { name: '关联参数…', exact: true })).toBeEnabled(); await context.assertPopoverFits('right-click', menu); await page.keyboard.press('Escape');
      const label = input.locator('..').locator('.field-label'); await label.focus(); await label.press('Shift+F10');
      await expect(menu).toBeVisible(); await page.keyboard.press('Escape');
    });
    await context.check('透明度、文字、图像比例和独立区域共用样式，修改不影响兄弟组件', async () => {
      await openGroup('member-' + imageId); await openGroup(`member-${imageId}-visibility`);
      const opacity = card(imageId).getByRole('spinbutton', { name: '控件不透明度 %', exact: true });
      await change(opacity, '0'); await expect(opacity).toHaveValue('0');
      await change(opacity, '150'); await expect(opacity).toHaveValue('100');
      await change(opacity, '85');
      const beforeReset = await context.save();
      await card(imageId).getByRole('button', { name: '恢复控件不透明度 %', exact: true }).click();
      await expect(opacity).toHaveValue('100'); await expect(opacity).toBeFocused();
      await expect(card(imageId).getByRole('button', { name: '恢复控件不透明度 %', exact: true })).toHaveCount(0);
      await undo(); assert.deepEqual(await context.save(), beforeReset);
      const before = await context.save();
      const horizontal = card(imageId).getByRole('spinbutton', { name: '图片横向缩放', exact: true });
      const vertical = card(imageId).getByRole('spinbutton', { name: '图片纵向缩放', exact: true });
      await change(horizontal, '1'); await change(vertical, '1');
      await expect(horizontal).toHaveValue('1'); await expect(vertical).toHaveValue('1');
      const scaled = await context.save();
      for (const id of [ownerId, clickId, textId]) assert.deepEqual(scaled.ui.components.find(item => item.id === id), before.ui.components.find(item => item.id === id));
      const image = scaled.ui.components.find(item => item.id === imageId)!;
      assert.equal(image.region?.mode, 'custom');
      const region = card(imageId).getByRole('spinbutton', { name: '区域横向 %', exact: true });
      await change(region, '10'); await undo(); await expect(region).toHaveValue('0'); await redo(); await expect(region).toHaveValue('10');
      await card(imageId).getByRole('combobox', { name: '组件区域', exact: true }).selectOption('owner');
      await openGroup('member-' + textId); await change(card(textId).getByRole('spinbutton', { name: '字号', exact: true }), '30');
      assert.equal((await context.save()).ui.components.find(item => item.id === textId)!.style?.fontSize, 30);
      await inspectBoxes(card(imageId), 'image-fields');
      await context.capture('02-image-fields', card(imageId));
      await context.capture('03-text-fields', card(textId));
      await closeCards();
    });
    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme} 199px数值可读，动态来源与展开编辑器占满可用宽度`, async () => {
      await context.setTheme(theme); await context.narrowTo199(); await atTop();
      await inspectBoxes(inspector(), theme + '-199-layout'); await context.assertNoHorizontalOverflow(theme + '-layout', scroll(), 199);
      await inspectAnchor(theme + '-199-layout', true);
      await context.capture('04-' + theme + '-199-layout', scroll());
      await context.selectObject(boundId);
      const field = inspector().locator('.ui-rect-transform-grid [data-ui-property="width"]');
      await expect(field).toHaveAttribute('data-ui-property-bound', 'true'); await expect(field.getByRole('spinbutton')).toHaveCount(0);
      await expect(field.locator('.field-reset')).toHaveCount(0);
      const badge = field.locator('[data-ui-property-source-badge]'); await expect(badge).toContainText('动态面板宽度'); await badge.click();
      const layer = field.locator('.ui-property-stack-layer'); await expect(layer).toBeVisible();
      assert.ok((await layer.boundingBox())!.width >= (await inspector().locator('.ui-rect-transform-grid').boundingBox())!.width - 2);
      await context.assertNoHorizontalOverflow(theme + '-source', scroll(), 199);
      await layer.scrollIntoViewIfNeeded(); await context.capture('05-' + theme + '-199-source', scroll());
      await layer.getByRole('button', { name: '收起', exact: true }).click();
      await context.selectObject(ownerId);
      await openGroup('member-' + imageId); await openGroup(`member-${imageId}-visibility`);
      const opacity = card(imageId).getByRole('spinbutton', { name: '控件不透明度 %', exact: true });
      await openDisclosureAncestors(opacity);
      await inspectBoxes(card(imageId), theme + '-199-image');
      await context.assertNoHorizontalOverflow(theme + '-image', scroll(), 199);
      await card(imageId).locator('.ui-image-scale').scrollIntoViewIfNeeded(); await context.capture('06-' + theme + '-199-image', scroll());
      await opacity.scrollIntoViewIfNeeded(); await context.capture('06b-' + theme + '-199-opacity', scroll());
      await card(imageId).getByRole('combobox', { name: '组件区域', exact: true }).selectOption('custom');
      const region = card(imageId).locator('.ui-component-region-fields');
      await region.scrollIntoViewIfNeeded(); await inspectBoxes(region, theme + '-199-region');
      await context.capture('06c-' + theme + '-199-region', scroll());
      await card(imageId).getByRole('combobox', { name: '组件区域', exact: true }).selectOption('owner');
      await closeCards(); await context.restoreWidth();
    });
    await context.check('保存重开保留真实数值与来源，深浅主题完整参数框不截断', async () => {
      const saved = await context.save();
      await context.reopen(); page = context.page; await context.design('main'); await context.selectObject(ownerId); await closeCards();
      await unit().selectOption('pixel');
      await expect(numeric('控件整体横向缩放')).toHaveValue('1.25'); await expect(numeric('控件整体纵向缩放')).toHaveValue('0.85');
      assert.deepEqual(await context.save(), saved);
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme); await atTop(); await inspectBoxes(inspector(), theme + '-final');
        await inspectAnchor(theme + '-final');
        await context.capture('07-' + theme + '-layout');
        await context.capture('08-' + theme + '-alignment', inspector().locator('[data-ui-inspector-group="layout"]'));
        const reset = inspector().getByRole('button', { name: '恢复控件整体横向缩放默认值', exact: true });
        await reset.hover(); await reset.focus();
        await context.capture('09-' + theme + '-reset-focus', inspector().locator('[data-ui-inspector-group="layout"]'));
      }
      context.evidence.savedFormat = saved.schemaVersion;
    });
  },
} } });
