import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { catalogPackage } from './lib/card-catalog';
import { growthPackage } from './lib/growth';
import { inventoryPackage } from './lib/inventory';
import type { DesktopAcceptanceContext } from './lib/modular-desktop-context';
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

async function openHub(context: DesktopAcceptanceContext, count: number) {
  const opened = context.app.waitForEvent('window', { predicate: candidate => candidate !== context.page });
  await button(context.page, '扩展').click();
  const page = await opened;
  await page.waitForURL('**#extensions');
  await expect(cards(page)).toHaveCount(count);
  await expect(cards(page).locator('[data-extension-cover="ready"]')).toHaveCount(count);
  await cards(page).locator('.extension-cover img').evaluateAll(images => Promise.all(images.map(image => (image as HTMLImageElement).decode())));
  return page;
}

const samples = [
  { pack: inventoryPackage, table: '背包物品', field: 'quantity', value: 7, first: '薄荷茶', theme: 'codexDark' },
  { pack: growthPackage, table: '角色属性', field: 'skill', value: 17, first: '林岚', theme: 'codexLight' },
] as const;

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
      const open = () => openHub(context, 2);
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
        await expect(context.page.getByRole('table', { name: '卡牌资料预览' })).toContainText('破晓');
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
  gameplay: {
    fixture: ({ name }) => createProject(name),
    async prepare({ root, fixtureDirectory }) {
      const directory = path.join(path.dirname(fixtureDirectory), 'content/extensions');
      const folders = ['studio.tide-archive-1.3.0', ...[catalogPackage, inventoryPackage, growthPackage].map(pack => pack.id + '-' + pack.version)];
      for (const folder of folders) {
        await fs.cp(path.join(root, 'resources/extensions', folder), path.join(directory, folder), { recursive: true });
      }
    },
    async run(context) {
      const initial = await context.read();
      await context.check('空白作品从四种玩法中只选装背包和养成', async () => {
        await context.setTheme('codexDark');
        const page = await openHub(context, 4);
        await context.capture('available', page);
        await types(page).selectOption('dataTable');
        await expect(cards(page)).toHaveCount(3);
        for (const { pack } of samples) {
          await button(page, '本机可用').click();
          await cards(page).and(page.locator('[data-extension-id="' + pack.id + '"]')).click();
          await button(page, '添加到项目').click();
          await button(page, '确认添加').click();
          await expect(button(page, '打开编辑页')).toBeEnabled();
        }
        await button(page, '返回扩展列表').click();
        await expect(cards(page)).toHaveCount(2);
        await page.keyboard.press('Control+s');
        await expect(button(page, '保存作品')).toBeHidden();
        await close(page);
        await expectWorkbenchSaved(context.page);
        const saved = await context.read();
        assert.deepEqual(saved.nodes, initial.nodes);
        assert.deepEqual(saved.extensions?.installed.map(record => record.id).sort(), samples.map(({ pack }) => pack.id).sort());
        assert.equal(saved.dataTables?.length, 2);
      });
      await context.reopen();
      for (const { pack, table, field, first, value, theme } of samples) {
        await context.check(pack.name + '从顶部打开、修改初值、插入剧本与撤销', async () => {
          const page = context.page;
          await context.setTheme(theme);
          const before = await context.read();
          const record = before.extensions!.installed.find(item => item.id === pack.id)!;
          const tableId = record.resources.find(entry => entry.kind === 'dataTable')!.projectId;
          const data = before.dataTables!.find(item => item.id === tableId)!;
          const column = data.structure.columns.find(item => item.id === field)!;
          await button(page, '添加页面').click();
          await page.locator('.editor-page-menu-row').getByRole('button', { name: pack.name, exact: true }).click();
          const preview = page.getByRole('table', { name: table + '预览' });
          await expect(preview).toContainText(first);
          await expect(button(page, '添加商店')).toHaveCount(pack.id === inventoryPackage.id ? 1 : 0);
          await expect(preview.locator('tbody tr')).toHaveCount(data.rows.length);
          await expect.poll(() => preview.locator('img').evaluateAll(images => images.filter(image => (image as HTMLImageElement).naturalWidth > 0).length)).toBe(data.rows.length);
          await context.assertNoHorizontalOverflow(pack.name, page.locator('.editor-page-detail'));
          await context.capture(field + '-workspace');
          await button(page, '编辑数据表').click();
          const dialog = page.getByRole('dialog', { name: '数据表编辑器' });
          await expect(dialog.getByLabel('表名', { exact: true })).toHaveValue(table);
          const input = dialog.getByLabel('第 1 行 · ' + column.name, { exact: true });
          for (const allow of [false, true]) {
            const confirmation = page.waitForEvent('dialog', { timeout: 12000 }).then(async prompt => {
              const expected = prompt.type() === 'confirm' && prompt.message().includes('「' + pack.name + '」· 数据表「' + table + '」');
              if (expected && allow) await prompt.accept();
              else await prompt.dismiss();
              assert.ok(expected, prompt.message());
            });
            await Promise.all([confirmation, input.fill(String(value))]);
            await expect(input).toHaveValue(String(allow ? value : data.rows[0].cells[field]));
          }
          await button(page, '关闭数据表').click();
          await expect(preview.getByRole('cell', { name: String(value), exact: true }).first()).toBeVisible();
          const saved = await context.save();
          assert.equal(saved.dataTables!.find(item => item.id === data.id)!.rows[0].cells[field], value);
          assert.deepEqual(saved.dataTables!.filter(item => item.id !== data.id), before.dataTables!.filter(item => item.id !== data.id));
          await button(page, '在剧本使用').click();
          const used = await context.save();
          const preset = record.resources.find(entry => entry.kind === 'gamePreset')!;
          assert.ok(used.nodes.some(item => item.kind === 'minigame' && item.presetId === preset.projectId));
          await button(page, '撤销').click();
          assert.deepEqual((await context.save()).nodes, initial.nodes);
        });
      }
      await context.reopen();
      const reopened = await context.read();
      for (const { table, field, value } of samples) {
        assert.equal(reopened.dataTables!.find(item => item.name === table)!.rows[0].cells[field], value);
      }
      const inventory = reopened.extensions!.installed.find(item => item.id === inventoryPackage.id)!;
      const tableId = inventory.resources.find(resource => resource.kind === 'dataTable')!.projectId;
      const openInventory = async () => {
        await button(context.page, '添加页面').click();
        await context.page.locator('.editor-page-menu-row').getByRole('button', { name: inventoryPackage.name, exact: true }).click();
      };
      await context.check('背包按需添加商店，取消、拒绝修改和撤销都保留原表', async () => {
        const page = context.page;
        await context.setTheme('codexLight');
        await openInventory();
        const dialog = page.getByRole('dialog', { name: '添加商店' });
        await button(page, '添加商店').click();
        await expect(dialog.getByLabel('初始金币')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await button(page, '添加商店').click();
        await dialog.getByLabel('初始金币').fill('45');
        await dialog.getByLabel('默认单价').fill('12');
        await context.capture('shop-create');
        for (const allow of [false, true]) {
          const confirm = page.waitForEvent('dialog', { timeout: 12000 }).then(async prompt => {
            const expected = prompt.type() === 'confirm' && prompt.message().includes('数据表「背包物品」');
            if (allow && expected) await prompt.accept();
            else await prompt.dismiss();
            assert.ok(expected, prompt.message());
          });
          await Promise.all([confirm, button(page, '创建商店').click()]);
          if (!allow) {
            await expect(dialog).toBeVisible();
            await expect(dialog.getByLabel('默认单价')).toHaveValue('12');
          }
        }
        await expect(dialog).toBeHidden();
        await expect(page.getByLabel('玩法内容名称')).toHaveValue('旅行商店');
        await expect(button(page, '添加商店')).toHaveCount(0);
        await expect(page.getByRole('cell', { name: '12', exact: true })).toHaveCount(6);
        const saved = await context.save();
        assert.equal(saved.dataTables?.length, 2);
        assert.deepEqual(saved.nodes, reopened.nodes);
        assert.equal(saved.variables.find(item => item.name === '旅行商店 · 金币')?.initial, 45);
        await button(page, '撤销').click();
        await expect(button(page, '添加商店')).toBeVisible();
        const undone = await context.save();
        for (const key of ['dataTables', 'variables', 'blueprints', 'ui', 'gamePresets', 'editorPages'] as const) {
          assert.deepEqual(undone[key], reopened[key]);
        }
        await button(page, '重做').click();
        await expect(page.getByLabel('玩法内容名称')).toHaveValue('旅行商店');
        await page.getByLabel('商店标题', { exact: true }).fill('山谷集市');
        await page.getByLabel('返回按钮文字', { exact: true }).fill('离开集市');
        await button(page, '编辑数据表').click();
        const data = page.getByRole('dialog', { name: '数据表编辑器' });
        await expect(data.getByLabel('打开关联页面').locator('option:not([disabled])')).toHaveCount(2);
        await data.getByLabel('第 1 行 · 单价', { exact: true }).fill('9');
        await button(page, '关闭数据表').click();
        const priced = await context.save();
        assert.equal(priced.dataTables!.find(item => item.id === tableId)!.rows[0].cells.price, 9);
      });
      await context.reopen();
      await context.check('重开后从背包直达同一商店并在剧本使用', async () => {
        const page = context.page;
        await context.setTheme('codexDark');
        await openInventory();
        const list = page.getByRole('navigation', { name: '编辑页内容' });
        await list.getByRole('button', { name: /背包与物品/ }).click();
        await expect(button(page, '添加商店')).toHaveCount(0);
        await button(page, '打开商店').click();
        await expect(page.getByLabel('玩法内容名称')).toHaveValue('旅行商店');
        await expect(page.getByRole('table', { name: '背包物品预览' }).locator('tbody tr').first().getByRole('cell').last()).toHaveText('9');
        await expect(page.getByLabel('商店标题', { exact: true })).toHaveValue('山谷集市');
        await expect(page.getByLabel('返回按钮文字', { exact: true })).toHaveValue('离开集市');
        await context.assertNoHorizontalOverflow('联动商店', page.locator('.editor-page-detail'));
        await context.capture('shop-linked');
        await button(page, '在剧本使用').click();
        const used = await context.save();
        const preset = used.gamePresets!.find(item => item.name === '旅行商店')!;
        assert.ok(used.nodes.some(item => item.kind === 'minigame' && item.presetId === preset.id));
        assert.equal(used.blueprints.find(graph => graph.uiPageId === preset.pageId)?.nodes.find(node => node.type === 'purchaseItem')?.properties.tableId, tableId);
      });
    },
  },
} });
