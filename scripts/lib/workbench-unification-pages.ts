import { expect } from '@playwright/test';
import { directoryEmptyPageId, directoryPackageId, directorySchemeId, pageDirectoryFixture } from '../../tests/helpers/ui-page-directory';
import type { DesktopAcceptanceModule } from './modular-desktop-context';

export const workbenchPagesAcceptance: DesktopAcceptanceModule = {
  fixture: ({ name }) => pageDirectoryFixture(name),
  async run(context) {
    const { page, check, capture } = context;
    const picker = page.getByRole('combobox', { name: '设计页面', exact: true });
    const directory = page.getByRole('dialog', { name: '页面目录', exact: true });
    const query = directory.getByRole('textbox', { name: '搜索页面或扩展' });
    const local = directory.getByRole('region', { name: '本机', exact: true });
    const fromPackage = directory.getByRole('region', { name: '潮声扩展', exact: true });
    const packageToggle = fromPackage.locator(`[data-source-group="${directoryPackageId}"]`);
    const dialogue = fromPackage.locator('[data-page-id="ui:say"]');
    const hierarchy = page.getByRole('tree', { name: '界面对象树' });
    const root = hierarchy.locator('.ui-hierarchy-root');
    const rows = hierarchy.locator('[data-hierarchy-id]');
    await context.design();
    await check('当前页面按真实来源展开，收起扩展后搜索仍可通过键盘选中对话页', async () => {
      await picker.click(); await expect(query).toBeFocused();
      await expect(local.locator(`[data-page-id="${directoryEmptyPageId}"]`)).toContainText('潮声扩展手记');
      await expect(dialogue).toBeVisible();
      await packageToggle.click(); await expect(packageToggle).toHaveAttribute('aria-expanded', 'false'); await expect(dialogue).toHaveCount(0);
      await query.fill('潮声 对话'); await expect(dialogue).toBeVisible();
      await query.press('ArrowDown'); await expect(dialogue).toBeFocused(); await dialogue.press('Enter');
      await expect(directory).toBeHidden(); await expect(picker).toHaveValue('say'); await expect(picker).toBeFocused();
      await expect(rows.first()).toBeVisible();
      await picker.press('Enter'); await expect(dialogue).toHaveAttribute('aria-current', 'page');
      await query.press('Escape'); await expect(picker).toBeFocused();
    });
    await check('页面根级标出实际页面，能收起整树；空页没有折叠箭头', async () => {
      await expect(root).toHaveAccessibleName('对话 · 页面根级');
      const count = await rows.count(); await root.getByRole('button', { name: '折叠画布层级' }).click();
      await expect(rows).toHaveCount(0); await expect(root).toHaveAttribute('aria-expanded', 'false');
      await root.getByRole('button', { name: '展开画布层级' }).click(); await expect(rows).toHaveCount(count);
      await picker.click(); await local.locator(`[data-page-id="${directoryEmptyPageId}"]`).click();
      await expect(root).toHaveAccessibleName('潮声扩展手记 · 页面根级');
      await expect(root.getByRole('button')).toHaveCount(0); await expect(root).not.toHaveAttribute('aria-expanded', /.*/);
      await expect(hierarchy.getByText('点击标题栏 + 创建对象')).toBeVisible(); await capture('pages-empty-hierarchy');
    });
    await check('事件图和设计共用当前页，切换界面方案会重新归类同一页面', async () => {
      await picker.click(); await dialogue.click();
      const mode = page.getByLabel('界面编辑模式', { exact: true });
      await mode.getByRole('button', { name: '事件图', exact: true }).click();
      const eventPicker = page.getByRole('combobox', { name: '事件图页面', exact: true });
      await expect(eventPicker).toHaveValue('ui:say');
      const scheme = page.getByRole('combobox', { name: '选择界面实例', exact: true });
      await scheme.selectOption(''); await eventPicker.click();
      await expect(local.locator('[data-page-id="ui:say"]')).toHaveAttribute('aria-current', 'page');
      await expect(fromPackage).toHaveCount(0); await query.press('Escape');
      await scheme.selectOption('derived_tide'); await eventPicker.click(); await expect(dialogue).toHaveAttribute('aria-current', 'page');
      await capture('pages-inherited-origin'); await query.press('Escape');
      await scheme.selectOption(directorySchemeId); await mode.getByRole('button', { name: '设计', exact: true }).click(); await expect(picker).toHaveValue('say');
    });
    for (const theme of ['codexDark', 'codexLight'] as const) await check(`页面目录与层级在 ${theme} 主题及 199px 属性栏下可用`, async () => {
      await context.setTheme(theme); await context.narrowTo199();
      await context.assertNoHorizontalOverflow(`${theme}页面属性栏`, page.locator('.ui-inspector-shell .inspector-scroll:visible'), 199);
      await picker.click(); await expect(dialogue).toBeVisible(); await context.assertPopoverFits(`${theme}页面目录`, directory);
      await capture(`pages-${theme}-199`); await query.press('Escape'); await context.restoreWidth();
    });
    await context.save();
  },
};
