import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { officialBaseBrowserId, officialBaseContentKey } from '../src/core/official-base-catalog';
import { officialBasePackageFolder } from '../src/core/official-base-contract';
import { officialBaseResources } from '../src/core/official-base-resources';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { readOfficialBasePackage } from '../src/desktop/official-base-package';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { expectWorkbenchSaved } from './lib/ui-design-controls';

const repository = process.cwd(), gameplayId = 'studio.tide-archive';
const { source: official } = await readOfficialBasePackage(path.join(repository, 'resources'));
const officialItems = officialBaseResources(official);
const originalFile = path.join(repository, 'resources/extensions', officialBasePackageFolder, 'project.vns.json');
const hash = async () => createHash('sha256').update(await fs.readFile(originalFile)).digest('hex');
const originalHash = await hash();
const browser = (page: Page) => page.locator('.content-browser:visible');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const packageRoot = (page: Page) => browser(page).locator('.content-tree').getByRole('button', { name: /^扩展包\s*\d+$/ });

await runDesktopAcceptance({ artifactFolder: 'extension-catalog-cleanup-2026-12-07', label: '扩展目录整理', modules: {
  catalog: {
    fixture: ({ name }) => createProject(name),
    async prepare({ fixtureDirectory }) {
      const extensions = path.join(path.dirname(fixtureDirectory), 'content/extensions');
      for (const folder of [officialBasePackageFolder, 'studio.tide-archive-1.3.0']) {
        const original = path.join(repository, 'resources/extensions', folder), source = await readExtensionFolder(original);
        for (const file of ['extension.vns.json', 'project.vns.json', ...source.manifest.files.map(item => item.path)]) {
          const target = path.join(extensions, folder, file);
          await fs.mkdir(path.dirname(target), { recursive: true });
          await fs.copyFile(path.join(original, file), target);
        }
      }
      // Leftover bundled folders must be skipped before reading their contents.
      for (const folder of ['studio.attribute-check', 'studio.attribute-check-2.0.0', 'studio.martial-growth', 'studio.martial-growth-1.1.2']) {
        const directory = path.join(extensions, folder);
        await fs.mkdir(directory);
        await fs.writeFile(path.join(directory, 'extension.vns.json'), '退役目录不可作为扩展读取');
      }
    },
    async run(context) {
      const initial = await context.read();
      const openExtensions = async () => {
        const opened = context.app.waitForEvent('window', { predicate: candidate => candidate !== context.page });
        await button(context.page, '扩展').click();
        const page = await opened;
        await page.waitForURL('**#extensions');
        await expect(page.locator('.extension-card')).toHaveCount(1);
        return page;
      };
      const assertCatalog = async (page: Page) => {
        await expect(page.locator('.extension-card')).toHaveCount(1);
        await expect(page.locator('.extension-card')).toHaveAttribute('data-extension-id', gameplayId);
        await expect(button(page, '本机可用').locator('span')).toHaveText('1');
        await expect(page.locator('[role="alert"]:visible')).toHaveCount(0);
      };
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.check(`${theme}：默认扩展仅场景交互，内置独立显示且扩展包数量为零`, async () => {
          await context.setTheme(theme);
          const extensions = await openExtensions();
          await assertCatalog(extensions);
          const search = extensions.getByRole('searchbox', { name: '搜索扩展', exact: true });
          for (const query of ['属性检定', '松风手札', '内置']) {
            await search.fill(query);
            await expect(extensions.locator('.extension-card')).toHaveCount(0);
            await expect(extensions.getByRole('heading', { name: '没有匹配的扩展' })).toBeVisible();
          }
          await search.fill('');
          await assertCatalog(extensions);
          await context.capture(`extensions-${theme}`, extensions);
          await button(extensions, '关闭扩展').click();
          await expect.poll(() => extensions.isClosed()).toBe(true);

          const page = context.page;
          await page.locator('[data-workspace-tab="assets"]').click();
          await expect(packageRoot(page).locator('small')).toHaveText('0');
          await packageRoot(page).click();
          await expect(browser(page).locator('[data-content-package-card]')).toHaveCount(0);
          await expect(browser(page).locator('.content-empty')).toContainText('尚未安装扩展包');
          await expect(browser(page).locator('.content-package-summary')).toContainText('已安装 0 个包');
          await browser(page).locator(`[data-content-package-id="${officialBaseBrowserId}"]`).click();
          await browser(page).locator('[data-builtin-folder="组件"]').click();
          await expect(browser(page).locator('.content-item[data-content-read-only="true"]')).toHaveCount(officialItems.filter(item => item.kind === '组件').length);
          const group = await browser(page).locator('.content-builtin-tree').evaluate(element => element.previousElementSibling?.textContent);
          assert.equal(group, '内置资源');
          await context.capture(`builtin-${theme}`);
          assert.deepEqual(await context.read(), initial);
          await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
        });
      }
      await context.check('内置源码可预览，复制到项目不安装扩展，撤销重做有效', async () => {
        const page = context.page;
        await browser(page).locator(`[data-content-key="${officialBaseContentKey('blueprint:studio_click_counter')}"]`).dblclick();
        await expect(browser(page).getByRole('region', { name: '内置预览 点击计数' }).locator('pre')).toContainText('setState');
        await button(page, '复制到项目').click();
        let saved = await context.save();
        assert.equal(saved.blueprints.length, initial.blueprints.length + 1);
        assert.deepEqual(saved.extensions?.installed ?? [], []);
        await page.keyboard.press('Control+z');
        saved = await context.save();
        assert.equal(saved.blueprints.length, initial.blueprints.length);
        await page.keyboard.press('Control+y');
        saved = await context.save();
        assert.equal(saved.blueprints.length, initial.blueprints.length + 1);
        assert.equal(await hash(), originalHash);
        await button(page, '返回资源列表').click();
      });
      await context.check('场景交互可添加，计数一致，保存重开后保持内置与扩展分离', async () => {
        let extensions = await openExtensions();
        await extensions.locator(`[data-extension-id="${gameplayId}"]`).click();
        await button(extensions, '添加到项目').click();
        const review = extensions.getByRole('region', { name: '影响预览', exact: true });
        await expect(review).toBeVisible();
        await review.getByRole('button', { name: '确认添加', exact: true }).click();
        await expect(review).toBeHidden();
        await expect(button(extensions, '本项目使用').locator('span')).toHaveText('1');
        await button(extensions, '保存作品').click();
        await expectWorkbenchSaved(context.page);
        await expect(button(extensions, '保存作品')).toBeHidden();
        const saved = await context.read();
        assert.deepEqual(saved.extensions?.installed.map(item => item.id), [gameplayId]);
        assert.deepEqual(saved.nodes, initial.nodes);
        await button(extensions, '关闭扩展').click();
        await expect.poll(() => extensions.isClosed()).toBe(true);
        await packageRoot(context.page).click();
        await expect(packageRoot(context.page).locator('small')).toHaveText('1');
        await expect(browser(context.page).locator('[data-content-package-card]')).toHaveCount(1);
        await expect(browser(context.page).locator('[data-content-package-card]')).toHaveAttribute('data-content-package-card', gameplayId);
        await expect(browser(context.page).locator('.content-package-summary')).toContainText('已安装 1 个包');
        await context.capture('installed-package');
        await context.reopen();
        assert.deepEqual(await context.read(), saved);
        extensions = await openExtensions();
        await assertCatalog(extensions);
        await button(extensions, '本项目使用').click();
        await expect(extensions.locator('.extension-card')).toHaveCount(1);
        await expect(extensions.locator('.extension-card')).toHaveAttribute('data-extension-id', gameplayId);
        await button(extensions, '关闭扩展').click();
        await expect.poll(() => extensions.isClosed()).toBe(true);
        context.evidence.officialOriginalHash = await hash();
        assert.equal(context.evidence.officialOriginalHash, originalHash);
      });
    },
  },
} });
