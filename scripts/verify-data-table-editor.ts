import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { createContentFolder } from '../src/core/content-browser';
import { createProject } from '../src/core/model';
import { compileGodotStory } from '../src/runtime/godot-story';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { closeReviewChild } from './lib/review-child-close';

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
  blank: {
    fixture: async () => {
      const project = createProject('卡牌数据');
      createContentFolder(project, '玩法数据');
      return project;
    },
    run: async context => {
      const editor = () => context.page.getByRole('dialog', { name: '数据表编辑器' });
      const resources = () => context.page.locator('[data-workspace-tab="assets"]').click();
      const createBlank = async (browser: Locator) => {
        await browser.getByRole('button', { name: '新建', exact: true }).click();
        await browser.getByRole('group', { name: '新建资源' }).getByRole('button', { name: '空白数据表', exact: true }).click();
        await expect(editor().getByRole('button', { name: '数据行 (0)', exact: true })).toBeVisible();
        await expect(editor().getByRole('button', { name: '生成商店玩法' })).toHaveCount(0);
      };
      const folder = '.content-item.folder-item';
      let tableId = '';
      await context.check('在主窗口的项目文件夹创建空白表，定义枚举并填写数据行', async () => {
        await context.setTheme('codexDark');
        await resources();
        const browser = context.page.locator('.content-browser:visible');
        await browser.locator(folder).filter({ hasText: '玩法数据' }).dblclick();
        await createBlank(browser);
        await context.capture('01-blank');
        await editor().getByLabel('表名', { exact: true }).fill('卡牌');
        await editor().getByRole('button', { name: '列定义 (1)', exact: true }).click();
        await editor().getByLabel('第 1 列名称').fill('卡名');
        await editor().getByLabel('新列类型').selectOption('enum');
        await editor().getByRole('button', { name: '添加列' }).click();
        await editor().getByLabel('第 2 列名称').fill('稀有度');
        await editor().getByLabel('稀有度选项 1').fill('常见');
        await editor().getByRole('button', { name: '添加选项' }).click();
        await editor().getByLabel('稀有度选项 2').fill('稀有');
        await editor().getByRole('button', { name: '数据行 (0)', exact: true }).click();
        await editor().getByRole('button', { name: '添加行' }).click();
        const card = editor().getByLabel('第 1 行 · 卡名');
        await card.fill('烛光');
        await editor().getByLabel('第 1 行 · 稀有度').selectOption({ label: '稀有' });
        await card.press('Control+s');
        await expect.poll(async () => (await context.read()).dataTables?.[0]?.name).toBe('卡牌');
        const project = await context.read(), table = project.dataTables![0];
        tableId = table.id;
        assert.equal(project.contentBrowser?.assignments['dataTable:' + table.id], project.contentBrowser?.folders.find(item => item.name === '玩法数据')?.id);
        assert.equal(table.rows[0].cells[table.structure.columns[0].id], '烛光');
        assert.equal(table.rows[0].cells[table.structure.columns[1].id], table.structure.columns[1].enumeration!.options[1].id);
        await context.capture('02-card-table');
        await editor().press('Escape');
      });
      await context.check('从独立资源窗口创建第二张表，主窗口接收焦点，保存重开核对两张表', async () => {
        const [child] = await Promise.all([
          context.app.waitForEvent('window', { timeout: 20_000 }),
          context.page.getByRole('button', { name: /在独立资源窗口中打开/ }).click(),
        ]);
        await child.waitForURL(url => url.protocol === 'file:' && url.hash === '#content-browser');
        const browser = child.getByRole('region', { name: '资源管理器', exact: true });
        await createBlank(browser);
        const owner = await context.app.browserWindow(context.page);
        try {
          await expect.poll(() => owner.evaluate(native => native.isFocused())).toBe(true);
        } finally {
          await owner.dispose();
        }
        const name = editor().getByLabel('表名', { exact: true });
        await name.fill('玩家数据');
        await name.press('Control+s');
        await expect.poll(async () => (await context.read()).dataTables?.[1]?.name).toBe('玩家数据');
        await editor().press('Escape');
        await closeReviewChild(child, context.page, () => child.keyboard.press('Control+Space'));
        await context.reopen();
        await context.setTheme('codexLight');
        await resources();
        await context.page.locator('.content-browser:visible').locator(folder).filter({ hasText: '玩法数据' }).dblclick();
        await context.page.locator('[data-content-key="dataTable:' + tableId + '"]').dblclick();
        await expect(editor().getByLabel('第 1 行 · 卡名')).toHaveValue('烛光');
        await expect(editor().getByLabel('第 1 行 · 稀有度').locator('option:checked')).toHaveText('稀有');
        assert.deepEqual((await context.read()).dataTables?.map(table => [table.name, table.rows.length]), [['卡牌', 1], ['玩家数据', 0]]);
        await context.capture('03-reopened-light');
      });
    },
  },
} });
