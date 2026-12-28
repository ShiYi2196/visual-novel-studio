import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { createItemTableResource } from '../src/core/content-browser';
import { createProject } from '../src/core/model';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { workbenchSaveState } from './lib/ui-design-controls';

await runDesktopAcceptance({ label: '数据表结构整理', artifactFolder: 'data-table-removal', modules: {
  removal: {
    fixture() {
      const project = createProject('结构整理验收');
      createItemTableResource(project);
      return project;
    },
    async run(context) {
      const table = (await context.read()).dataTables![0];
      const dialog = () => context.page.getByRole('dialog', { name: '数据表编辑器' });
      await context.page.locator('[data-workspace-tab="assets"]').click();
      await context.page.locator('[data-content-key="dataTable:' + table.id + '"]').dblclick();
      await dialog().getByRole('button', { name: /列定义/ }).click();
      await context.check('默认枚举和已使用枚举有明确保护', async () => {
        await dialog().getByRole('button', { name: '删除类别选项 1' }).click();
        await expect(dialog().getByRole('alert')).toContainText('默认值');
        await dialog().getByRole('button', { name: '删除类别选项 2' }).click();
        await expect(dialog().getByRole('alert')).toContainText('数据行');
        await context.capture('01-protected-dark');
      });
      await context.check('取消删除保留数据，确认删除清理单元格并可撤销', async () => {
        const remove = () => dialog().getByRole('button', { name: '删除列“价格”' });
        const cancel = context.page.waitForEvent('dialog').then(async prompt => {
          assert.match(prompt.message(), /2 个显式填写/);
          await prompt.dismiss();
        });
        await remove().click();
        await cancel;
        await expect(remove()).toBeVisible();
        const accept = context.page.waitForEvent('dialog').then(async prompt => {
          await prompt.accept();
        });
        await remove().click();
        await accept;
        await expect(remove()).toHaveCount(0);
        await dialog().getByLabel('新列类型').press('Control+z');
        await expect(remove()).toBeVisible();
      });
      await context.check('删除空闲枚举项，保存重开保留其他列与行', async () => {
        await dialog().getByRole('button', { name: '添加选项' }).click();
        await expect(dialog().getByLabel('类别选项 3', { exact: true })).toBeVisible();
        const accept = context.page.waitForEvent('dialog').then(prompt => prompt.accept());
        await dialog().getByRole('button', { name: '删除类别选项 3' }).click();
        await accept;
        await expect(dialog().getByLabel('类别选项 3', { exact: true })).toHaveCount(0);
        await dialog().getByLabel('行结构名称').press('Control+s');
        await expect(workbenchSaveState(context.page)).toHaveText('已保存', { timeout: 15_000 });
        const saved = (await context.read()).dataTables![0];
        assert.equal(saved.structure.columns.length, table.structure.columns.length);
        assert.equal(saved.structure.columns.find(column => column.id === 'category')?.enumeration?.options.length, 2);
        await dialog().press('Escape');
        await context.reopen();
        await context.setTheme('codexLight');
        await context.page.locator('[data-workspace-tab="assets"]').click();
        await context.page.locator('[data-content-key="dataTable:' + table.id + '"]').dblclick();
        await dialog().getByRole('button', { name: /列定义/ }).click();
        await expect(dialog().getByRole('button', { name: '删除列“价格”' })).toBeVisible();
        await context.capture('02-reopened-light');
      });
    },
  },
} });
