import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { createProject } from '../../src/core/model';
import { defaultConfirmationPageId, systemConfirmationKeys } from '../../src/core/ui-confirmation';
import { uiPageOpeningPresets } from '../../src/core/ui-page-opening';
import type { PagePresetsDesktopModule } from './page-presets-desktop-context';
import { openUiGlobalSettings, openUiPageSettings } from './ui-design-controls';
import { openDisclosureAncestors } from './ui-disclosures';

const firstId = 'qa_confirm_first', secondId = 'qa_confirm_second', standaloneId = 'qa_standalone';
const escape = 'ESC / 右键取消', backdrop = '点击遮罩取消';
const legacy = { cancelOnEscape: false, cancelOnBackdrop: true };

export const pageCancelGlobalAcceptance = {
  fixture({ name }) {
    const project = createProject(name, { confirmationLayout: true });
    project.id = 'qa_page_cancel_global';
    project.ui.confirmation = { ...legacy, routes: { quit: { enabled: true, pageId: firstId } } };
    project.ui.customPages.push(
      { id: firstId, name: '关闭港口', modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, components: [] },
      { id: secondId, name: '离开灯塔', modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, components: [] },
      { id: standaloneId, name: '独立日志', modal: true, opening: { ...uiPageOpeningPresets.page.value, closeOnEscape: false }, components: [] },
    );
    return project;
  },
  async run(context) {
    const { check, capture, design, evidence, save, reopen, setTheme, narrowTo199, restoreWidth, assertNoHorizontalOverflow } = context;
    await check('系统确认设置只在全局，与菜单快捷键并列', async () => {
      await design(defaultConfirmationPageId);
      const editor = await openUiPageSettings(context.page, '页面行为');
      await expect(editor.locator('[data-ui-system-confirmation]')).toHaveCount(0);
      await expect(editor.getByLabel('页面行为' + escape, { exact: true })).toHaveCount(0);
      const dialog = await openUiGlobalSettings(context.page);
      const player = dialog.locator('[data-ui-inspector-group="玩家与菜单默认设置"]');
      await expect(player.getByLabel('菜单快捷键打开', { exact: true })).toBeVisible();
      const section = player.locator('[data-ui-system-confirmation]');
      await openDisclosureAncestors(section);
      assert.deepEqual(await section.locator('[data-confirm-route]').evaluateAll(rows => rows.map(row => row.getAttribute('data-confirm-route'))), [...systemConfirmationKeys]);
      await expect(section.getByLabel(escape, { exact: true })).toHaveCount(0);
      await expect(section.getByLabel(backdrop, { exact: true })).toHaveCount(0);
      const quit = section.locator('[data-confirm-route="quit"]');
      await quit.locator(':scope > summary').click();
      const page = quit.getByLabel('退出游戏确认框页面', { exact: true });
      await expect(page).toHaveValue(firstId);
      await expect(page.locator(`option[value="${standaloneId}"]`)).toHaveCount(0);
      await page.selectOption(secondId);
      await quit.getByLabel('退出游戏提示文字', { exact: true }).fill('结束灯塔巡查吗？');
      const checkRouteSummaries = async () => {
        const summaries = await section.locator('[data-confirm-route] > summary').evaluateAll(rows => rows.map(row => {
          const label = row.querySelector('span')!.getBoundingClientRect(), status = row.querySelector('small')!.getBoundingClientRect();
          const bounds = row.getBoundingClientRect(), style = getComputedStyle(row);
          return { label: row.querySelector('span')!.textContent, display: style.display, height: bounds.height,
            leftPadding: label.left - bounds.left, gap: status.left - label.right, rightPadding: bounds.right - status.right,
            horizontalOverflow: row.scrollWidth - row.clientWidth };
        }));
        assert.equal(summaries.length, systemConfirmationKeys.length);
        for (const row of summaries) assert.ok(row.display === 'flex' && row.height >= 28 && row.leftPadding >= 8 && row.gap >= 8 && row.rightPadding >= 8 && row.horizontalOverflow === 0, JSON.stringify(row));
        return summaries;
      };
      evidence.systemConfirmationRowsDark = await checkRouteSummaries();
      await capture('global-system-confirmations-dark', dialog);
      await dialog.getByRole('button', { name: '关闭作品设置', exact: true }).click();
      const saved = await save();
      assert.deepEqual(saved.ui.confirmation, { ...legacy, routes: { quit: { enabled: true, pageId: secondId, message: '结束灯塔巡查吗？' } } });
      assert.equal(saved.schemaVersion, 22, '全局路由迁址未使用新版格式');
      await setTheme('codexLight');
      const reopened = await openUiGlobalSettings(context.page);
      await openDisclosureAncestors(section);
      if (await quit.getAttribute('open') === null) await quit.locator(':scope > summary').click();
      await expect(quit.getByLabel('退出游戏确认框页面', { exact: true })).toHaveValue(secondId);
      await expect(quit.getByLabel('退出游戏提示文字', { exact: true })).toHaveValue('结束灯塔巡查吗？');
      evidence.systemConfirmationRowsLight = await checkRouteSummaries();
      await capture('global-system-confirmations-light', reopened);
      await reopened.getByRole('button', { name: '关闭作品设置', exact: true }).click();
    });

    const panel = async (pageId: string) => {
      await design(pageId);
      const settings = await openUiPageSettings(context.page, '页面行为');
      return settings.locator('[data-ui-page-cancellation]');
    };
    await check('每页取消配置独立，保留两种旧回退', async () => {
      const standard = await panel(defaultConfirmationPageId);
      await expect(standard.getByLabel(escape, { exact: true }).locator('option[value=""]')).toHaveText('沿用默认 · 关闭');
      await expect(standard.getByLabel(backdrop, { exact: true }).locator('option[value=""]')).toHaveText('沿用默认 · 开启');
      await standard.getByLabel(escape, { exact: true }).selectOption('on');
      const first = await panel(firstId);
      await expect(first.getByLabel(escape, { exact: true }).locator('option[value=""]')).toHaveText('沿用默认 · 因调用而异');
      await expect(first.getByLabel(escape, { exact: true })).toHaveAttribute('title', /普通打开：开启；作为确认框：关闭（旧全局设置）/);
      await first.getByLabel(backdrop, { exact: true }).selectOption('off');
      const second = await panel(secondId);
      await expect(second.getByLabel(backdrop, { exact: true })).toHaveValue('');
      await second.getByLabel(escape, { exact: true }).selectOption('off');
      await design(standaloneId);
      const standalone = await openUiPageSettings(context.page, '页面行为');
      await expect(standalone.locator('[data-ui-page-cancellation]')).toHaveCount(0);
      const oldEscape = standalone.getByLabel('页面打开允许Esc关闭', { exact: true });
      await openDisclosureAncestors(oldEscape);
      await expect(oldEscape).not.toBeChecked();
      await oldEscape.check();
      const saved = await save();
      assert.equal(saved.schemaVersion, 24);
      assert.deepEqual(saved.ui.pages?.messageBox?.cancellation, { escape: true });
      assert.deepEqual(saved.ui.customPages.find(page => page.id === firstId)?.cancellation, { backdrop: false });
      assert.deepEqual(saved.ui.customPages.find(page => page.id === secondId)?.cancellation, { escape: false });
      assert.equal(saved.ui.customPages.find(page => page.id === standaloneId)?.opening?.closeOnEscape, true);
      assert.equal(saved.ui.confirmation?.cancelOnEscape, false);
      assert.equal(saved.ui.confirmation?.cancelOnBackdrop, true);
    });

    await check('保存重开和深浅双主题的取消设置无横向溢出', async () => {
      await reopen();
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await setTheme(theme);
        const settings = await panel(secondId);
        await expect(settings.getByLabel(escape, { exact: true })).toHaveValue('off');
        await expect(settings.getByLabel(backdrop, { exact: true })).toHaveValue('');
        const scroll = context.page.locator('.ui-inspector-shell .inspector-scroll:visible');
        const width = await narrowTo199(scroll);
        await assertNoHorizontalOverflow('每页取消方式 ' + theme, scroll, 199);
        evidence[`pageCancellation${theme}`] = width;
        await settings.scrollIntoViewIfNeeded();
        await capture('page-cancellation-199px-' + theme);
        await restoreWidth();
      }
      const settings = await panel(secondId);
      await settings.getByLabel(escape, { exact: true }).selectOption('');
      const saved = await save();
      assert.equal(saved.ui.customPages.find(page => page.id === secondId)?.cancellation, undefined);
      assert.deepEqual(saved.ui.customPages.find(page => page.id === firstId)?.cancellation, { backdrop: false });
      assert.deepEqual(saved.ui.confirmation?.routes?.quit, { enabled: true, pageId: secondId, message: '结束灯塔巡查吗？' });
    });
  },
} satisfies PagePresetsDesktopModule;
