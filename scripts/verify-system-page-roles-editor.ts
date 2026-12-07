import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import type { DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { openUiGlobalSettings, openUiPageSettings } from './lib/ui-design-controls';
import { presenterAuthoring } from './lib/system-presenter-desktop';
import { storyPlaybackAuthoring } from './lib/system-pages-story-desktop';

const archiveId = 'role_archive', blankId = 'role_plain';
const button = (scope: Locator | Page, name: string) => scope.getByRole('button', { name, exact: true });
async function findCard(browser: Locator, text: string, id: string) {
  await browser.getByLabel('资源显示范围', { exact: true }).selectOption('all');
  await browser.getByLabel('搜索资源和蓝图', { exact: true }).fill(text);
  const card = browser.locator(`[data-content-key="ui-page:${id}"]`);
  await card.click(); return card;
}
async function rename(browser: Locator, card: Locator, name: string) {
  await card.press('F2');
  const dialog = browser.getByRole('dialog', { name: '重命名', exact: true });
  await dialog.getByLabel('内容名称').fill(name);
  await button(dialog, '确定').click(); await expect(dialog).toBeHidden();
}
const systemDefaults: DesktopAcceptanceModule = {
  fixture({ name }) {
    const project = createProject(name);
    project.ui.customPages.push({ id: archiveId, name: '驿站手记', modal: true, components: [{ id: 'reader', name: '手记', page: 'custom', kind: 'panel', objectRoot: true, x: 0, y: 0, width: 1, height: 1, text: '' }] }, { id: blankId, name: '空房间', modal: false, components: [] });
    addUiSystemPresenter(project, archiveId, 'reader', 'save', true); addUiSystemPresenter(project, archiveId, 'reader', 'history', false);
    return project;
  },
  async run(context) {
    const dock = () => context.page.locator('.content-dock');
    await context.check('停靠资源窗口 F2 改名；系统用途只显示在右侧详情，撤销和重做作用于同一工程', async () => {
      const { page } = context;
      await page.keyboard.press('Control+Space'); const browser = dock(), card = await findCard(browser, '对话', 'ui:say');
      await expect(browser.locator('aside [data-system-page-detail]')).toHaveText('系统用途：对话');
      await expect(card).not.toContainText('系统用途'); assert.doesNotMatch(await card.getAttribute('title') ?? '', /系统用途/);
      await context.capture('01-docked-page-role'); await rename(browser, card, '驿站叙事');
      await findCard(browser, '驿站叙事', 'ui:say'); await page.keyboard.press('Control+Space');
      await button(page, '撤销').click(); await context.design('ui:say');
      const title = (await openUiPageSettings(page)).getByLabel('页面名称', { exact: true }); await expect(title).toHaveValue('对话');
      await button(page, '重做').click(); await expect(title).toHaveValue('驿站叙事'); await expect(page.getByText(/^系统用途：/u)).toHaveCount(0);
      await context.capture('02-renamed-design');
    });
    await context.check('独立资源窗口改同一张页；主窗口即时更新，保存重开保留页 ID', async () => {
      const { page } = context; await page.keyboard.press('Control+Space');
      const opened = context.app.waitForEvent('window', { predicate: child => child !== page });
      await dock().getByRole('button', { name: /在独立资源窗口中打开/u }).click(); const child = await opened, browser = child.locator('.content-detached');
      const card = await findCard(browser, '驿站叙事', 'ui:say'); await rename(browser, card, '茶馆对白');
      await findCard(browser, '茶馆对白', 'ui:say'); await expect(browser.locator('aside [data-system-page-detail]')).toHaveText('系统用途：对话');
      await context.capture('03-detached-renamed', child);
      await Promise.all([child.waitForEvent('close'), child.keyboard.press('Control+Space').catch(error => { if (!child.isClosed()) throw error; })]);
      await expect((await openUiPageSettings(page)).getByLabel('页面名称', { exact: true })).toHaveValue('茶馆对白');
      const saved = await context.save(); assert.equal(saved.ui.systemPageNames?.say, '茶馆对白');
      await context.reopen(); await context.design('ui:say'); await expect((await openUiPageSettings(context.page)).getByLabel('页面名称', { exact: true })).toHaveValue('茶馆对白');
    });
    await context.check('18 种默认用途按实挂能力列出候选；分配存读档不改变历史或普通页面', async () => {
      const { page } = context;
      await context.setTheme('codexLight'); await page.keyboard.press('Control+Space');
      const browser = dock(), details = browser.getByRole('complementary', { name: '资源预览' });
      await findCard(browser, '驿站手记', archiveId); await expect(details.locator('[data-system-page-detail]')).toHaveCount(0);
      await expect(details.getByText(/^可用于：/u)).toHaveText('可用于：存读档、对话历史');
      await page.keyboard.press('Control+Space');
      const settings = await openUiGlobalSettings(page), group = settings.locator('[data-ui-inspector-group="系统默认界面"]');
      if (!await group.evaluate((element: HTMLDetailsElement) => element.open)) await group.locator(':scope > summary').click();
      const save = group.getByLabel('存读档默认界面', { exact: true }), history = group.getByLabel('对话历史默认界面', { exact: true });
      await expect(group.locator('select')).toHaveCount(18); await expect(save.locator(`option[value="${archiveId}"]`)).toHaveText('驿站手记');
      await expect(group.getByLabel('对话默认界面', { exact: true }).locator(`option[value="${archiveId}"]`)).toHaveCount(0);
      await expect(group.locator(`option[value="${blankId}"]`)).toHaveCount(0); await save.selectOption(archiveId); await expect(history).toHaveValue('');
      await context.capture('04-global-system-pages'); await button(settings, '关闭作品设置').click();
      const saved = await context.save(); assert.deepEqual(saved.ui.systemPageDefaults, { save: archiveId });
      await page.keyboard.press('Control+Space'); const assigned = await findCard(browser, '驿站手记', archiveId);
      await expect(details.locator('[data-system-page-detail]')).toHaveText('系统用途：存读档');
      await expect(details.getByText(/^可用于：/u)).toHaveText('可用于：对话历史'); await expect(assigned).not.toContainText('系统用途');
      await context.capture('04b-assigned-and-available'); await page.keyboard.press('Control+Space');
    });
    await context.check('已接管默认用途的页面显示删页阻断原因；恢复内置可撤销，重开不丢设置', async () => {
      await context.design(archiveId); const { page } = context, panel = await openUiPageSettings(page);
      await button(panel, '页面更多设置').click(); await button(page, '删除自定义页面').click();
      const dialog = page.getByRole('dialog', { name: '删除页面及影响', exact: true });
      await expect(dialog.getByRole('alert')).toContainText('存读档'); await expect(button(dialog, '删除页面')).toBeDisabled(); await context.capture('05-page-removal-reason'); await button(dialog, '取消').click();
      const settings = await openUiGlobalSettings(page), group = settings.locator('[data-ui-inspector-group="系统默认界面"]');
      if (!await group.evaluate((element: HTMLDetailsElement) => element.open)) await group.locator(':scope > summary').click();
      await group.getByLabel('存读档默认界面', { exact: true }).selectOption(''); await button(settings, '关闭作品设置').click();
      await button(page, '撤销').click(); await context.save(); await context.reopen();
      const saved = await context.read(); assert.deepEqual(saved.ui.systemPageDefaults, { save: archiveId }); assert.equal(saved.ui.systemPageNames?.say, '茶馆对白');
    });
  },
};

await runDesktopAcceptance({ artifactFolder: 'system-page-roles-2026-11-30', label: '系统页面与播放剧情', modules: { 'system-defaults': systemDefaults, 'presenter-authoring': presenterAuthoring, 'story-authoring': storyPlaybackAuthoring } });
