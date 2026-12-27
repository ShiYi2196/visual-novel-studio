import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { createProject } from '../src/core/model';
import { compileGodotStory } from '../src/runtime/godot-story';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';

await runDesktopAcceptance({ label: '物品表编辑与商店生成', artifactFolder: 'game-data', modules: {
  shop: {
    fixture: async () => createProject('旅行商店'),
    run: async context => {
      const editor = () => context.page.getByRole('dialog', { name: '数据表编辑器' });
      const resources = () => context.page.locator('[data-workspace-tab="assets"]').click();
      const field = () => editor().getByLabel('第 2 行 · 价格', { exact: true });
      let tableId = '', rowId = '';
      await context.check('在资源浏览器新建物品表并修改单价、列定义与枚举', async () => {
        await resources();
        await context.page.locator('.content-browser:visible').getByRole('button', { name: '新建', exact: true }).click();
        await context.page.getByRole('group', { name: '新建资源' }).getByRole('button', { name: '物品表' }).click();
        await expect(field()).toHaveValue('30');
        await field().fill('24');
        await editor().getByLabel('表名', { exact: true }).fill('旅行用品');
        await editor().getByRole('button', { name: /列定义/ }).click();
        await editor().getByLabel('类别选项 2').fill('任务道具');
        await context.capture('01-columns-dark');
        await editor().getByRole('button', { name: /数据行/ }).click();
        await expect(editor().getByLabel('第 2 行 · 类别').locator('option:checked')).toHaveText('任务道具');
        await context.capture('02-items-dark');
        await field().press('Control+s');
        await expect.poll(async () => (await context.read()).dataTables?.[0]?.rows[1].cells.price).toBe(24);
        const table = (await context.read()).dataTables![0];
        tableId = table.id;
        rowId = table.rows[1].id;
        await editor().press('Escape');
      });
      await context.check('重开工程后按资源 ID 再次编辑，生成可运行的页面和玩法', async () => {
        await context.reopen();
        await context.setTheme('codexLight');
        await resources();
        await context.page.locator('[data-content-key="dataTable:' + tableId + '"]').dblclick();
        await expect(field()).toHaveValue('24');
        await expect(editor().getByLabel('表名', { exact: true })).toHaveValue('旅行用品');
        await editor().getByLabel('新游戏时打开').check();
        await context.capture('03-reopened-light');
        await editor().getByRole('button', { name: '生成商店玩法' }).click();
        await expect(editor()).toHaveCount(0);
        const result = await context.save();
        assert.equal(result.dataTables![0].rows[1].id, rowId);
        assert.equal(result.gamePresets?.length, 1);
        const { book, diagnostics, warnings } = compileGodotStory(result, {}, 'shop');
        assert.deepEqual([...diagnostics, ...warnings], []);
        assert.equal(book.dataTables![tableId].rows[rowId].price, 24);
        assert.ok(book.uiEvents?.entries.length);
      });
    },
  },
} });
