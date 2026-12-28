import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import type { DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { designerControlsScene as scene } from './lib/ui-motion-designer-acceptance';
import { expectWorkbenchSaved, openUiObjectPalette, workbenchSaveState } from './lib/ui-design-controls';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { resourceShortcut } from './lib/ui-resource-shortcut-acceptance';
import { uiGodotCanvas } from './lib/ui-godot-canvas';

const tip = 'qa_control_tip';
const controls: DesktopAcceptanceModule = {
  fixture(fixture) {
    const project = scene.makeFixture(fixture), source = project.ui.customPages.find(item => item.id === scene.pageId)!;
    source.components.push({ id: tip, objectRoot: true, kind: 'panel', name: '提示对象', page: 'custom', x: .18, y: .68, width: .30, height: .11, text: '' },
      { id: tip + '_label', objectId: tip, kind: 'text', binding: 'tooltip', name: '提示文字', page: 'custom', x: 0, y: 0, width: 1, height: 1, text: '', style: { textColor: '#fff2b3', fontSize: 32 } });
    return project;
  },
  prepare: scene.prepareFixture,
  async run(context) {
    const { page } = context, before = await context.read();
    const header = page.locator('.ui-editor-header'), shelf = page.getByRole('region', { name: '动画时间轴', exact: true });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const back = header.getByRole('button', { name: '返回设计', exact: true });
    const testPage = header.getByRole('button', { name: '测试当前界面', exact: true });
    const row = (id: string) => page.locator(`[data-hierarchy-id="${id}"]`);
    const group = (id: string) => shelf.locator(`[data-motion-group="${id}"]`);
    const goBack = async (id?: string) => {
      await expect(back.locator('svg')).toBeVisible();
      const [left, right] = await Promise.all([back.boundingBox(), testPage.boundingBox()]);
      assert.ok(left && right && Math.abs(left.y - right.y) < 3 && right.x >= left.x + left.width - 1 && right.x - left.x - left.width < 24, '返回按钮应紧邻测试按钮左侧');
      await back.click(); await expect(back).toHaveCount(0); await expect(shelf).toHaveAttribute('data-expanded', 'false');
      if (id) await expect(row(id)).toHaveAttribute('aria-selected', 'true');
    };
    await context.design(scene.pageId);
    await context.check('预制体库只在对象层级加号菜单；可搜索并放入预制体，撤销恢复原页', async () => {
      await expect(header.getByRole('button', { name: /预制体库|预览窗口/ })).toHaveCount(0);
      await expect(testPage).toBeVisible(); await expect(back).toHaveCount(0);
      const original = await page.getByRole('treeitem').count();
      const menu = await openUiObjectPalette(page);
      await context.capture('01-hierarchy-add');
      await menu.getByLabel('搜索可创建的对象', { exact: true }).fill('预制体');
      await expect(menu.getByText('没有匹配', { exact: false })).toHaveCount(0);
      await menu.getByRole('button', { name: '预制体库…', exact: true }).click();
      const library = page.getByRole('dialog', { name: '预制体库', exact: true });
      await expect(menu).toBeHidden(); await library.locator('[data-system-prefab-id="navigationButton"]').click();
      await library.getByRole('button', { name: '放入当前页面', exact: true }).click();
      await expect(library).toBeHidden(); await expect.poll(() => page.getByRole('treeitem').count()).toBeGreaterThan(original);
      await button('撤销').click(); await expect(page.getByRole('treeitem')).toHaveCount(original); await expectWorkbenchSaved(page);
    });
    await context.check('无轨对象在时间轴中仍可定位；选中时父子图文实绘，添加／撤销轨道不丢对象', async () => {
      await context.selectObject(scene.vessel.id); await button('动画').click();
      const selected = group(scene.vessel.id);
      await expect(selected).toHaveAttribute('data-selected-owner', 'true');
      await expect(selected).toContainText('未添加属性轨道'); await expect(selected.locator('[data-animation-track]')).toHaveCount(0);
      await scene.captureArt(context, '02-untracked-object', scene.vessel);
      await expectWorkbenchSaved(page);
      await button('添加属性轨道').click(); await expect(selected.locator('[data-animation-track]')).toHaveCount(1);
      await goBack(scene.vessel.id); await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
      await button('动画').click(); await expect(selected.locator('[data-animation-track]')).toHaveCount(1);
      await button('撤销').click(); await expect(selected).toContainText('未添加属性轨道'); await expectWorkbenchSaved(page);
    });
    await context.check('选中的悬停提示对象：动画画布和普通设计保留相同的文字示例', async () => {
      const { surface, expectPage } = uiGodotCanvas(page);
      const tooltipPixels = async () => surface.evaluate((canvas: HTMLCanvasElement) => {
        const { width, height } = canvas;
        const data = canvas.getContext('2d')!.getImageData(.18 * width, .68 * height, .3 * width, .11 * height).data;
        const ink: number[] = [];
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] > 215 && data[i + 1] > 200 && data[i + 2] > 140 && data[i + 3] > 240) ink.push(i);
        }
        return ink;
      });
      await expectPage(scene.pageId);
      await expect.poll(tooltipPixels).toEqual([]);
      await context.selectObject(tip);
      await expect.poll(async () => (await tooltipPixels()).length).toBeGreaterThan(120);
      const ink = await tooltipPixels();
      await goBack(tip);
      await expectPage(scene.pageId);
      await expect.poll(tooltipPixels).toEqual(ink);
      context.evidence.tooltipInk = ink.length;
    });
    await context.check('淡入预设以可见画面打开；手动回零不伪造图像，切对象保留播放头，返回保留选择', async () => {
      await context.setTheme('codexLight'); await context.selectObject(scene.vessel.id); await button('动画').click();
      await shelf.getByRole('button', { name: '应用预设', exact: true }).click();
      await expect(shelf.getByLabel('选择动画预设')).toHaveValue('builtin_fade_in');
      const head = shelf.getByLabel('预设播放头秒数', { exact: true });
      await expect(head).toHaveJSProperty('valueAsNumber', .24);
      await scene.captureArt(context, '03-fade-visible', scene.vessel);
      await shelf.getByRole('button', { name: '回到起点', exact: true }).click();
      await expect(head).toHaveJSProperty('valueAsNumber', 0);
      await expect(page.locator(`[data-animation-preview="${scene.vessel.image}"]`)).toHaveCSS('opacity', '0');
      await expect(page.locator(`[data-motion-gizmo="${scene.vessel.id}"]`)).toContainText('透明帧');
      await scene.captureArt(context, '04-fade-transparent-unaffected', scene.beacon);
      await context.selectObject(scene.beacon.id); await expect(head).toHaveJSProperty('valueAsNumber', 0);
      await expect(page.locator(`[data-animation-preview="${scene.beacon.image}"]`)).toHaveCSS('opacity', '0');
      await scene.captureArt(context, '05-switch-target', scene.vessel);
      await goBack(scene.beacon.id); await expectWorkbenchSaved(page);
    });
    await context.check('独立窗口测试当前页；空时间轴也能返回，纯导航不写工程或留下撤销项', async () => {
      const preview = await openUiPreviewWindow(context.app, page);
      await expect(preview.getByLabel('当前预演页面', { exact: true })).toHaveText('海港信号站');
      await preview.getByRole('button', { name: '关闭预览', exact: true }).click();
      await expect(testPage).toHaveAttribute('aria-pressed', 'false');
      await context.design('ui:main'); await button('动画').click();
      await expect(shelf).toContainText('此页还没有动画'); await goBack();
      await expectWorkbenchSaved(page); await expect(button('撤销')).toBeDisabled();
      assert.deepEqual(await context.read(), before);
    });
  },
};

await runDesktopAcceptance({ artifactFolder: 'ui-designer-controls-2026-11-30', label: '界面设计操作验收', modules: { 'resource-shortcut': resourceShortcut, controls } });
