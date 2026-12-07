import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { createProject } from '../../src/core/model';
import type { DesktopAcceptanceModule } from './modular-desktop-context';
import { expectWorkbenchSaved } from './ui-design-controls';

export const resourceShortcut: DesktopAcceptanceModule = {
  fixture: ({ name }) => createProject(name),
  async run(context) {
    const { page, app } = context, dock = page.locator('.content-dock');
    const text = page.getByRole('textbox', { name: '中文文本剧本', exact: true });
    const search = dock.getByLabel('搜索资源和蓝图', { exact: true });
    const toggle = () => page.keyboard.press('Control+Space');
    if (!await text.isVisible()) await page.getByRole('button', { name: '文本编辑', exact: true }).click();
    await text.focus(); await text.press('Home'); await text.press('Shift+ArrowRight');
    const selection = () => text.evaluate(element => { const field = element as HTMLTextAreaElement; return [field.selectionStart, field.selectionEnd, field.value]; });
    const before = await selection(); assert.notEqual(before[0], before[1]);
    await context.check('从剧本文字连续四次按快捷键：面板获焦、搜索框不抢焦、关闭后恢复原文字选区', async () => {
      for (let cycle = 0; cycle < 2; cycle++) {
        await toggle(); await expect(dock).toBeFocused(); await expect(search).not.toBeFocused();
        await expect(search).toHaveValue('');
        if (!cycle) await context.capture('01-resource-shortcut');
        await toggle(); await expect(dock).toHaveCount(0); await expect(text).toBeFocused();
        assert.deepEqual(await selection(), before);
      }
    });
    await context.check('手动搜索仍可收起；新建文件夹输入期间快捷键不打断', async () => {
      await toggle(); await search.click(); await search.fill('背景'); await expect(search).toBeFocused();
      await toggle(); await expect(dock).toHaveCount(0); await expect(text).toBeFocused();
      await toggle(); await expect(dock).toBeFocused(); await expect(search).toHaveValue('背景');
      await dock.getByRole('button', { name: '新建', exact: true }).click(); await dock.getByRole('button', { name: '文件夹', exact: true }).click();
      const dialog = dock.getByRole('dialog', { name: '新建文件夹' });
      await toggle(); await expect(dialog.getByRole('textbox')).toBeFocused(); await dialog.getByRole('button', { name: '取消', exact: true }).click();
      await toggle(); await expect(dock).toHaveCount(0); await expect(text).toBeFocused();
    });
    await context.check('独立资源窗口打开不聚焦搜索；无需点击即可用同一快捷键关闭', async () => {
      await toggle(); await expect(dock).toBeFocused();
      const waiting = app.waitForEvent('window', { predicate: child => child !== page });
      await dock.getByRole('button', { name: /在独立资源窗口中打开/ }).click(); const child = await waiting;
      await expect(child.locator('.content-detached')).toBeFocused(); await expect(child.getByLabel('搜索资源和蓝图')).not.toBeFocused();
      const closed = child.waitForEvent('close');
      await Promise.all([closed, child.keyboard.press('Control+Space').catch(error => { if (!child.isClosed()) throw error; })]);
      await expect.poll(() => app.windows().length).toBe(1);
      await expect(dock).toHaveCount(0); await expectWorkbenchSaved(page);
    });
  },
};
