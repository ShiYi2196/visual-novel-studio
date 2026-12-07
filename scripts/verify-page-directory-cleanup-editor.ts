import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { directoryPackageId, directorySchemeId, pageDirectoryFixture } from '../tests/helpers/ui-page-directory';
import { pageAndBindingFormat } from '../src/core/project-format';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';

await runDesktopAcceptance({
  artifactFolder: 'page-directory-cleanup-2026-12-04', label: '统一页面目录',
  modules: {
    pages: {
      fixture: ({ name }) => {
        const project = pageDirectoryFixture(name);
        project.ui.disabledPages = ['staff', 'pause'];
        project.extensions!.credits = [{ id: directoryPackageId, name: '潮声', version: '1.0.0', author: '验收', license: '测试', resourceIds: [], pages: [{ schemeId: directorySchemeId, slot: 'pause' }] }];
        project.schemaVersion = pageAndBindingFormat(project);
        return project;
      },
      async run(context) {
        let page = context.page;
        const picker = () => page.getByRole('combobox', { name: '设计页面', exact: true });
        const directory = () => page.getByRole('dialog', { name: '页面目录', exact: true });
        const local = () => directory().getByRole('region', { name: '本机', exact: true });
        const extension = () => directory().getByRole('region', { name: '潮声扩展', exact: true });
        const query = () => directory().getByRole('textbox', { name: '搜索页面或扩展' });
        const mode = () => page.getByLabel('界面编辑模式', { exact: true });
        const unchanged = async () => {
          assert.deepEqual(await context.read(), initial);
          await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
        };
        const initial = await context.read();
        await context.design('main');
        await context.check('备用页全部回到按来源分类的目录，移除重复页面库和无用旧入口', async () => {
          for (const kind of ['pause', 'voiceSettings', 'staff', 'keyboard', 'gameOver']) await expect(picker().locator(`option[value="${kind}"]`)).toHaveCount(1);
          for (const kind of ['chapterTitle', 'chapterSelect', '@more']) await expect(picker().locator(`option[value="${kind}"]`)).toHaveCount(0);
          await expect(page.getByRole('button', { name: '更多内置页面', exact: true })).toHaveCount(0);
          await picker().click(); await expect(query()).toBeFocused();
          await expect(local().locator('[data-page-id="ui:voiceSettings"]')).toBeVisible();
          await expect(extension().locator('[data-page-id="ui:say"]')).toBeVisible();
          await expect(directory().getByText('章节演出', { exact: true })).toHaveCount(0);
          await expect(local().locator('[data-disabled-group]')).toHaveAttribute('aria-expanded', 'false');
          await expect(extension().locator('[data-disabled-group]')).toHaveAttribute('aria-expanded', 'false');
          await expect(directory().locator('[data-page-id="ui:staff"]')).toHaveCount(0);
          await context.capture('01-directory-unified', directory());
          await query().press('Escape'); await expect(picker()).toBeFocused(); await unchanged();
        });
        await context.check('折叠停用页面可查看且不启用，设计和事件图保持同页', async () => {
          await picker().click(); await local().locator('[data-disabled-group]').click();
          await local().locator('[data-page-id="ui:staff"]').click();
          await expect(picker()).toHaveValue('staff');
          await expect(page.getByRole('button', { name: '启用此页面', exact: true })).toBeVisible();
          await mode().getByRole('button', { name: '事件图', exact: true }).click();
          const events = page.getByRole('combobox', { name: '事件图页面', exact: true });
          await expect(events).toHaveValue('ui:staff'); await events.click();
          await expect(local().locator('[data-page-id="ui:staff"]')).toHaveAttribute('aria-current', 'page');
          await context.capture('02-disabled-event-page', directory());
          await query().press('Escape'); await mode().getByRole('button', { name: '设计', exact: true }).click();
          await expect(picker()).toHaveValue('staff'); await unchanged();
        });
        await context.check('搜索自动展开停用扩展页，键盘定位与关闭焦点正确', async () => {
          await picker().click(); await extension().locator('[data-source-group]').click();
          await expect(extension().locator('[data-page-id="ui:say"]')).toHaveCount(0);
          await query().fill('潮声 暂停');
          const pause = extension().locator('[data-page-id="ui:pause"]');
          await expect(pause).toBeVisible(); await query().press('ArrowDown'); await expect(pause).toBeFocused();
          await context.capture('03-search-disabled-extension', directory());
          await pause.press('Enter'); await expect(picker()).toHaveValue('pause'); await expect(picker()).toBeFocused();
          await picker().press('Enter'); await expect(pause).toHaveAttribute('aria-current', 'page');
          await pause.press('ArrowLeft');
          const disabled = extension().locator('[data-disabled-group]');
          await expect(disabled).toBeFocused(); await disabled.press('ArrowLeft'); await expect(disabled).toHaveAttribute('aria-expanded', 'false');
          await disabled.press('ArrowRight'); await expect(pause).toBeFocused();
          await pause.press('Escape'); await expect(picker()).toBeFocused(); await unchanged();
        });
        await context.check('明确启用后支持一步撤销重做，原组件和扩展数据保持不变', async () => {
          await picker().selectOption('staff');
          await page.getByRole('button', { name: '启用此页面', exact: true }).click();
          await expect(page.getByRole('button', { name: '启用此页面', exact: true })).toHaveCount(0);
          await page.keyboard.press('Control+z');
          await expect(page.getByRole('button', { name: '启用此页面', exact: true })).toBeVisible();
          await page.keyboard.press('Control+y');
          await expect(page.getByRole('button', { name: '启用此页面', exact: true })).toHaveCount(0);
          const saved = await context.save(), expected = structuredClone(initial);
          expected.ui.disabledPages = ['pause'];
          assert.deepEqual(saved, expected);
          await picker().click(); await expect(local().locator('[data-disabled-group]')).toHaveCount(0);
          await expect(local().locator('[data-page-id="ui:staff"]')).toHaveAttribute('aria-current', 'page');
          await context.capture('04-enabled-back-in-directory', directory()); await query().press('Escape');
        });
        for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme}窄窗口及199px属性栏下目录与停用分组无溢出`, async () => {
          await context.setTheme(theme); await context.setWindowWidth(1024);
          await picker().click(); await query().fill('潮声');
          await expect(extension().locator('[data-page-id="ui:pause"]')).toBeVisible();
          await context.assertPopoverFits(`${theme}1024窗口目录`, directory());
          await context.capture(`05-directory-${theme}-1024`); await query().press('Escape');
          await context.narrowTo199();
          await context.assertNoHorizontalOverflow(`${theme}属性栏`, page.locator('.ui-inspector-shell .inspector-scroll:visible'), 199);
          await picker().click(); await query().fill('潮声');
          await expect(extension().locator('[data-page-id="ui:pause"]')).toBeVisible();
          await context.assertPopoverFits(`${theme}统一页面目录`, directory());
          await context.capture(`05-directory-${theme}`); await query().press('Escape');
          await context.restoreWidth();
        });
        await context.check('保存重开保留页面停用状态与原资源，目录入口仍统一', async () => {
          const saved = await context.read(); await context.reopen(); page = context.page;
          await context.design('staff'); await expect(page.getByRole('button', { name: '启用此页面', exact: true })).toHaveCount(0);
          await picker().selectOption('pause'); await expect(page.getByRole('button', { name: '启用此页面', exact: true })).toBeVisible();
          await picker().click(); await expect(extension().locator('[data-page-id="ui:pause"]')).toHaveAttribute('aria-current', 'page');
          await context.capture('06-reopened-disabled-page', directory()); await query().press('Escape');
          assert.deepEqual(await context.read(), saved);
          await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
        });
      },
    },
  },
});
