import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { catalogPackage } from './lib/card-catalog';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { expectWorkbenchSaved } from './lib/ui-design-controls';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const cards = (page: Page) => page.locator('.extension-browser .extension-card');
const catalog = (page: Page) => cards(page).and(page.locator('[data-extension-id="' + catalogPackage.id + '"]'));
const filters = (page: Page) => page.getByLabel('扩展状态', { exact: true });
const types = (page: Page) => page.getByLabel('扩展内容类型', { exact: true });
const close = async (page: Page) => {
  await button(page, '关闭扩展').click();
  await expect.poll(() => page.isClosed()).toBe(true);
};

await runDesktopAcceptance({ artifactFolder: 'extension-hub', label: '选装扩展', modules: {
  catalog: {
    fixture: ({ name }) => createProject(name),
    async prepare({ root, fixtureDirectory }) {
      const directory = path.join(path.dirname(fixtureDirectory), 'content/extensions');
      for (const folder of ['studio.tide-archive-1.3.0', catalogPackage.id + '-' + catalogPackage.version]) {
        await fs.cp(path.join(root, 'resources/extensions', folder), path.join(directory, folder), { recursive: true });
      }
    },
    async run(context) {
      const original = await context.read();
      const open = async () => {
        const opened = context.app.waitForEvent('window', { predicate: candidate => candidate !== context.page });
        await button(context.page, '扩展').click();
        const page = await opened;
        await page.waitForURL('**#extensions');
        await expect(cards(page)).toHaveCount(2);
        await expect(cards(page).locator('[data-extension-cover="ready"]')).toHaveCount(2);
        return page;
      };
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.check(theme + ' 浏览、组合筛选与返回定位', async () => {
          await context.setTheme(theme);
          const page = await open();
          await expect(page.locator('html')).toHaveAttribute('data-editor-theme', theme);
          await context.capture('catalog-' + theme, page);
          await page.keyboard.press('Control+f');
          const search = page.getByRole('searchbox', { name: '搜索扩展' });
          await expect(search).toBeFocused();
          await search.fill('叙事工坊 编辑页');
          await expect(cards(page)).toHaveCount(2);
          await types(page).selectOption('dataTable');
          await filters(page).selectOption('available');
          await expect(cards(page)).toHaveCount(1);
          await catalog(page).press('Enter');
          await expect(button(page, '添加到项目')).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(catalog(page)).toBeFocused();
          await expect(types(page)).toHaveValue('dataTable');
          await button(page, '本项目使用').click();
          await expect(page.getByText('本项目尚未添加扩展')).toBeVisible();
          await expect(search).toHaveValue('');
          await button(page, '浏览本机扩展').click();
          await expect(search).toHaveValue('叙事工坊 编辑页');
          await expect(filters(page)).toHaveValue('available');
          await filters(page).selectOption('installed');
          await expect(page.getByText('没有匹配的扩展')).toBeVisible();
          await button(page, '清除筛选').click();
          await expect(cards(page)).toHaveCount(2);
          await button(page, '编辑器工具').click();
          await expect(page.getByRole('region', { name: '编辑器工具列表' })).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(button(page, '编辑器工具')).toBeFocused();
          await close(page);
          await expectWorkbenchSaved(context.page);
          assert.deepEqual(await context.read(), original);
        });
      }
      await context.check('窄窗预览取消、确认、隐藏入口及快捷键保存', async () => {
        const page = await open();
        await context.app.evaluate(({ BrowserWindow }) => {
          const target = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('#extensions'))!;
          target.setMinimumSize(480, 480);
          target.setContentSize(560, 740);
        });
        await expect.poll(() => page.evaluate(() => Math.abs(innerWidth - 560))).toBeLessThanOrEqual(1);
        for (const selector of ['.extension-toolbar', '.extension-browser-tools', '.extension-list', '.extension-card-grid']) {
          await context.assertNoHorizontalOverflow(selector, page.locator(selector));
        }
        await context.capture('narrow', page);
        await catalog(page).click();
        await button(page, '添加到项目').click();
        await expect(button(page, '确认添加')).toBeEnabled();
        await page.keyboard.press('Escape');
        await expect(button(page, '添加到项目')).toBeFocused();
        await expectWorkbenchSaved(context.page);
        await button(page, '添加到项目').click();
        await button(page, '确认添加').click();
        await expect(button(page, '打开编辑页')).toBeEnabled();
        await expect(button(page, '保存作品')).toBeEnabled();
        assert.deepEqual(await context.read(), original);
        const toggle = page.getByRole('checkbox', { name: '在添加菜单中显示' });
        await toggle.uncheck();
        await expect(button(page, '打开编辑页')).toBeHidden();
        await button(page, '返回扩展列表').click();
        await filters(page).selectOption('hidden');
        await expect(catalog(page)).toContainText('已隐藏入口');
        await catalog(page).click();
        await toggle.check();
        await page.keyboard.press('Control+s');
        await expect(button(page, '保存作品')).toBeHidden();
        await expectWorkbenchSaved(context.page);
        const added = await context.read();
        assert.deepEqual(added.extensions?.installed.map(item => item.id), [catalogPackage.id]);
        assert.deepEqual(added.nodes, original.nodes);
        assert.equal(added.dataTables?.[0].rows.length, 6);
        await close(page);
      });
      await context.reopen();
      const installed = await context.read();
      await context.check('重开后从当前项目直接打开数据表和编辑页，再插入剧本', async () => {
        const page = await open();
        await filters(page).selectOption('installed');
        await expect(cards(page)).toHaveCount(1);
        await button(page, '本项目使用').click();
        await catalog(page).click();
        await context.capture('installed', page);
        await button(page, '打开数据表').click();
        const table = context.page.getByRole('dialog', { name: '数据表编辑器' });
        await expect(table.getByLabel('表名', { exact: true })).toHaveValue('卡牌资料');
        await button(context.page, '关闭数据表').click();
        await page.bringToFront();
        await button(page, '打开编辑页').click();
        await expect(context.page.getByRole('region', { name: '卡牌图鉴', exact: true })).toBeVisible();
        await close(page);
        await context.page.bringToFront();
        await expectWorkbenchSaved(context.page);
        await context.capture('workspace');
        await button(context.page, '在剧本使用').click();
        const used = await context.save();
        const presetId = used.gamePresets![0].id;
        assert.ok(used.nodes.some(item => item.kind === 'minigame' && item.presetId === presetId));
        await button(context.page, '撤销').click();
        assert.deepEqual((await context.save()).nodes, installed.nodes);
      });
      await context.check('移除前确认，单步撤销恢复原映射', async () => {
        const page = await open();
        await button(page, '本项目使用').click();
        await catalog(page).click();
        await openExtensionDisclosure(page.locator('.extension-manager'), '管理已添加的内容');
        await button(page, '移除扩展').click();
        await button(page, '确认移除').click();
        await expect(button(page, '本项目使用').locator('span')).toHaveText('0');
        await close(page);
        const removed = await context.save();
        assert.equal(removed.dataTables?.length ?? 0, 0);
        assert.equal(removed.editorPages?.length ?? 0, 0);
        await button(context.page, '撤销').click();
        const restored = await context.save();
        assert.deepEqual(restored.extensions, installed.extensions);
        assert.deepEqual(restored.dataTables, installed.dataTables);
      });
    },
  },
} });
