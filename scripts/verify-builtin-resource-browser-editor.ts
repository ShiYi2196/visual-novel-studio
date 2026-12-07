import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { insertUiObject } from '../src/core/ui-objects';
import { officialBaseContentKey } from '../src/core/official-base-catalog';
import { readOfficialBasePackage } from '../src/desktop/official-base-package';
import { planResourceShare, mergeResourceShare } from '../src/core/resource-share';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';

const repository = process.cwd();
const { source } = await readOfficialBasePackage(path.join(repository, 'resources'));
const packageFile = path.join(repository, 'resources/extensions/studio.base-1.0.0/project.vns.json');
const digest = async () => createHash('sha256').update(await fs.readFile(packageFile)).digest('hex');
const originalHash = await digest();
const browser = (page: Page) => page.locator('.content-browser:visible');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const resource = (page: Page, key: string) => browser(page).locator(`[data-content-key="${officialBaseContentKey(key)}"]`);
const category = async (page: Page, name: string) => {
  await expect(browser(page).locator('[data-content-package-id="builtin:studio.base"]')).toContainText('39');
  const toggle = browser(page).getByRole('button', { name: /^(展开|折叠)内置目录$/ });
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await browser(page).locator(`[data-builtin-folder="${name}"]`).click();
};
const openWorkspace = async (page: Page) => {
  await page.locator('[data-workspace-tab="assets"]').click();
  await browser(page).locator('[data-content-package-id="builtin:studio.base"]').click();
  await expect(browser(page).getByText('19个组件 · 20个预制体', { exact: true })).toBeVisible();
};

await runDesktopAcceptance({ artifactFolder: 'builtin-resource-browser-2026-12-05', label: '内置目录统一', modules: {
  resources: {
    fixture: ({ name }) => {
      const project = createProject(name);
      insertUiObject(project, 'ui:main', undefined, { name: '组件宿主' });
      project.contentBrowser = { folders: [{ id: 'author', name: '我的组件' }], assignments: {}, favorites: [] };
      return project;
    },
    async prepare({ fixtureDirectory }) {
      const target = path.join(path.dirname(fixtureDirectory), 'content/extensions/studio.base-1.0.0');
      await fs.mkdir(target);
      for (const file of ['extension.vns.json', 'project.vns.json', 'README.md']) await fs.copyFile(path.join(repository, 'resources/extensions/studio.base-1.0.0', file), path.join(target, file));
    },
    async run(context) {
      let page = context.page, copiedId = '', copiedPrefab = '';
      const initial = await context.save();
      await context.check('原资源管理器内展开内置目录，组件与预制体共39项，浏览不改变工程', async () => {
        await openWorkspace(page);
        await category(page, '组件');
        await expect(browser(page).locator('.content-item[data-content-read-only="true"]')).toHaveCount(19);
        assert.equal((await button(page, '折叠内置目录').boundingBox())?.width, 24);
        await button(page, '折叠内置目录').click();
        await expect(browser(page).locator('[data-builtin-folder]')).toHaveCount(0);
        await category(page, '预制体');
        await expect(browser(page).locator('.content-item[data-content-read-only="true"]')).toHaveCount(20);
        await expect(page.locator('dialog:open')).toHaveCount(0);
        await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
        await context.capture('01-unified-prefab-catalog');
      });
      await context.check('同一列表搜索筛选，脚本与蓝图内联预览返回后保留目录和搜索', async () => {
        await category(page, '组件');
        const search = browser(page).getByRole('textbox', { name: '搜索资源和蓝图' });
        await search.fill('倒计时');
        await resource(page, 'blueprint:studio_countdown').dblclick();
        const preview = browser(page).getByRole('region', { name: '内置预览 倒计时' });
        await expect(preview.locator('pre')).toContainText('setState');
        await expect(browser(page).getByLabel('资源列表', { exact: true })).toBeHidden();
        await expect(page.locator('dialog:open')).toHaveCount(0);
        await context.capture('02-inline-script-source');
        await button(page, '返回资源列表').click();
        await expect(search).toHaveValue('倒计时');
        await expect(resource(page, 'blueprint:studio_countdown')).toHaveAttribute('aria-pressed', 'true');
        await button(page, '类型筛选').click();
        await browser(page).getByRole('checkbox', { name: '筛选控件预制体', exact: true }).check();
        await expect(browser(page).locator('.content-item')).toHaveCount(0);
        await browser(page).getByRole('button', { name: '显示全部类型', exact: true }).click();
        await button(page, '类型筛选').click();
        await search.fill('对白显示');
        await resource(page, 'blueprint:studio_dialogue_display').dblclick();
        await expect(browser(page).locator('.react-flow__node')).not.toHaveCount(0);
        await expect(browser(page).getByLabel('资源列表', { exact: true })).toBeHidden();
        await context.capture('03-inline-blueprint-source');
        await button(page, '返回资源列表').click(); await search.fill('');
      });
      await context.check('原件不可改名删除，预制体复制到指定项目文件夹带依赖且可单次撤销重做', async () => {
        await category(page, '预制体');
        await resource(page, 'prefab:studio_base_counter_button').click({ button: 'right' });
        await expect(page.getByRole('menuitem', { name: /^重命名/ })).toBeDisabled();
        await expect(page.getByRole('menuitem', { name: /^删除/ })).toBeDisabled();
        await page.keyboard.press('Escape');
        await resource(page, 'prefab:studio_base_counter_button').dblclick();
        await expect(browser(page).locator('.ui-logic-preview')).toBeVisible();
        await expect(browser(page).getByLabel('资源列表', { exact: true })).toBeHidden();
        await context.capture('04-inline-prefab-preview');
        await browser(page).getByRole('combobox', { name: '内置资源目标文件夹' }).selectOption('author');
        await button(page, '复制到项目').click();
        await expect(browser(page).getByRole('status').filter({ hasText: /^已复制/ })).toBeVisible();
        let saved = await context.save();
        copiedId = saved.blueprints.find(graph => graph.script?.source === source.project.blueprints.find(graph => graph.id === 'studio_click_counter')!.script!.source)!.id;
        copiedPrefab = saved.ui.prefabs!.find(prefab => prefab.name === '计数按钮')!.id;
        assert.notEqual(copiedId, 'studio_click_counter');
        assert.equal(saved.contentBrowser?.assignments['prefab:' + copiedPrefab], 'author');
        assert.deepEqual(saved.extensions?.installed ?? [], initial.extensions?.installed ?? []);
        await page.keyboard.press('Control+z'); saved = await context.save(); assert.equal(saved.blueprints.length, initial.blueprints.length);
        await page.keyboard.press('Control+y'); saved = await context.save(); assert.ok(saved.blueprints.some(graph => graph.id === copiedId));
        assert.equal(await digest(), originalHash);
        await button(page, '返回资源列表').click();
      });
      await context.check('同名原件和项目副本正确区分，项目脚本可改、保存重开并再次分享', async () => {
        await browser(page).getByRole('combobox', { name: '资源显示范围' }).selectOption('all');
        await browser(page).getByRole('textbox', { name: '搜索资源和蓝图' }).fill('点击计数');
        await expect(browser(page).locator('.content-item')).toHaveCount(2);
        await browser(page).locator(`[data-content-key="blueprint:${copiedId}"]`).dblclick();
        const input = page.getByRole('textbox', { name: '脚本源码', exact: true });
        await expect(input).toBeEditable();
        await input.fill((await input.inputValue()).replace(' + step', ' + step * 2')); await input.press('Tab');
        const saved = await context.save(), share = planResourceShare(saved, ['prefab:' + copiedPrefab]);
        assert.deepEqual(share.problems, []); assert.ok(share.data);
        const imported = mergeResourceShare(createProject('收到副本'), share.data);
        assert.match(imported.project.blueprints[0].script!.source, /step \* 2/);
        context.evidence.share = { copiedId, copiedPrefab, dependencies: share.dependencies };
        await context.reopen(); page = context.page;
        assert.match((await context.read()).blueprints.find(graph => graph.id === copiedId)!.script!.source, /step \* 2/);
      });
      for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme}窄窗口统一目录列表与详情、内联源码完整可见`, async () => {
        await context.setTheme(theme); await context.setWindowWidth(1052);
        await openWorkspace(page); await category(page, '组件');
        await resource(page, 'blueprint:studio_click_counter').click();
        await context.assertNoHorizontalOverflow('内置资源-' + theme, browser(page));
        await context.assertNoHorizontalOverflow('内置详情-' + theme, browser(page).locator('.content-details'));
        await context.capture('05-' + theme + '-catalog');
        await resource(page, 'blueprint:studio_click_counter').dblclick();
        await expect(browser(page).locator('pre')).toContainText('step');
        await expect(browser(page).getByLabel('资源列表', { exact: true })).toBeHidden();
        await context.capture('06-' + theme + '-source');
        await button(page, '返回资源列表').click();
      });
      await context.check('199px添加组件入口定位同一个资源工作区，底部资源面板也使用内置目录', async () => {
        await context.restoreWidth();
        const host = (await context.read()).ui.components.find(component => component.objectRoot && component.name === '组件宿主')!;
        await context.design('main'); await context.selectObject(host.id); await context.narrowTo199();
        await button(page, '为当前对象添加组件').click();
        const menu = page.getByRole('group', { name: '可添加的对象组件', exact: true });
        const entry = menu.getByRole('button', { name: '查看与复制内置组件…', exact: true });
        await entry.scrollIntoViewIfNeeded(); await context.assertPopoverFits('内置入口', menu); await entry.click();
        await expect(page.locator('[data-workspace-tab="assets"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('dialog:open')).toHaveCount(0);
        await expect(browser(page).locator('[data-content-package-id="builtin:studio.base"]')).toHaveClass(/active/);
        await context.restoreWidth(); await page.locator('[data-workspace-tab="script"]').click();
        await page.locator('.status-bar .content-toggle').first().click();
        await expect(browser(page)).toHaveClass(/content-dock/);
        await category(page, '组件'); await resource(page, 'blueprint:studio_countdown').click();
        await context.capture('07-dock-builtin');
      });
      await context.check('独立资源窗口复用目录与内联预览，复制经主窗口校验且伪造来源拒绝', async () => {
        const [detached] = await Promise.all([context.app.waitForEvent('window'), browser(page).getByRole('button', { name: '在独立资源窗口中打开（Ctrl+空格）', exact: true }).click()]);
        await expect(detached.getByRole('main', { name: '独立资源窗口' })).toBeVisible();
        const windowGeometry = () => detached.evaluate(() => ({
          scrollY, viewport: [innerWidth, innerHeight],
          elements: ['html', 'body', '#root', '.content-window', '.content-window-panel', '.content-browser', '.content-toolbar', '.content-body', '.content-main', '.content-status'].map(selector => {
            const element = document.querySelector<HTMLElement>(selector)!, rect = element.getBoundingClientRect(), css = getComputedStyle(element);
            return { selector, top: rect.top, bottom: rect.bottom, height: rect.height, scrollTop: element.scrollTop, scrollHeight: element.scrollHeight, cssHeight: css.height, overflow: css.overflow, display: css.display, flex: css.flex };
          }),
        }));
        context.evidence.detachedBefore = await windowGeometry();
        await category(detached, '组件'); await resource(detached, 'blueprint:studio_countdown').dblclick();
        await expect(browser(detached).locator('pre')).toContainText('setState');
        await expect(browser(detached).getByLabel('资源列表', { exact: true })).toBeHidden();
        await context.assertNoHorizontalOverflow('独立资源窗口', browser(detached));
        context.evidence.detachedAfter = await windowGeometry();
        assert.ok((await browser(detached).locator('.content-toolbar').boundingBox())!.y >= 0);
        assert.equal(await detached.evaluate(() => scrollY), 0);
        assert.ok((await browser(detached).locator('.content-status').boundingBox())!.y + (await browser(detached).locator('.content-status').boundingBox())!.height <= await detached.evaluate(() => innerHeight) + 1);
        await expect(detached.locator('dialog:open')).toHaveCount(0);
        await context.capture('08-independent-inline', detached);
        await button(detached, '复制到项目').click();
        await expect(browser(detached).getByRole('status').filter({ hasText: /^已复制/ })).toBeVisible();
        const rejected = await detached.evaluate(async () => {
          const current = await window.studio!.getContentWindowContext!();
          try { await window.studio!.requestContentWindowAction!({ session: current!.session, revision: current!.revision, operation: { kind: 'copyOfficialResource', key: 'blueprint:studio_countdown', source: {} } } as never); return false; } catch { return true; }
        });
        assert.equal(rejected, true);
        await context.app.evaluate(({ shell }) => { shell.openPath = async file => { (globalThis as typeof globalThis & { officialOpened?: string }).officialOpened = file; return ''; }; });
        await button(detached, '返回资源列表').click();
        await browser(detached).locator('[data-content-package-id="builtin:studio.base"]').click();
        await button(detached, '打开包所在文件夹').click();
        await expect.poll(() => context.app.evaluate(() => (globalThis as typeof globalThis & { officialOpened?: string }).officialOpened)).toBe(path.join(path.dirname(context.fixtureDirectory), 'content/extensions/studio.base-1.0.0'));
        await button(detached, '关闭独立资源窗口（Ctrl+空格）').click();
        await expect.poll(() => detached.isClosed()).toBe(true);
        assert.ok((await context.save()).blueprints.some(graph => graph.name === '倒计时'));
        assert.equal(await digest(), originalHash);
      });
    },
  },
} });
