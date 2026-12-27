import { expect, type Page } from '@playwright/test';
import { openDisclosureAncestors } from './ui-disclosures';

export const workbenchSaveState = (page: Page) => page.locator('.workbench-save-state');
export const workbenchSaveButton = (page: Page) => page.getByRole('button', { name: '保存工程', exact: true });

export async function expectWorkbenchSaved(page: Page, timeout?: number) {
  await expect(workbenchSaveState(page)).toHaveText('已保存', { timeout });
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
  await expect(workbenchSaveButton(page)).toBeEnabled();
}

export async function saveWorkbenchProject(page: Page, timeout?: number) {
  await workbenchSaveButton(page).click();
  await expectWorkbenchSaved(page, timeout);
}

export async function openUiObjectPalette(page: Page) {
  await page.getByRole('button', { name: '创建对象', exact: true }).click();
  const menu = page.getByLabel('创建对象菜单', { exact: true });
  await expect(menu).toBeVisible();
  return menu;
}

export async function openUiPrefabLibrary(page: Page) {
  const menu = await openUiObjectPalette(page);
  await menu.getByRole('button', { name: '预制体库…', exact: true }).click();
  const library = page.getByRole('dialog', { name: '预制体库', exact: true });
  await expect(library).toBeVisible();
  return library;
}

export async function createUiDesignObject(page: Page, kind: 'empty' | 'text' | 'image' | 'button') {
  const menu = await openUiObjectPalette(page);
  const selector = kind === 'empty' ? '[data-ui-create-empty]' : kind === 'button' ? '[data-ui-create-preset="button"]' : `[data-ui-create-kind="${kind}"]`;
  await menu.locator(selector).click();
  await expect(menu).toBeHidden();
  const selected = page.getByRole('tree', { name: '界面对象树', exact: true }).getByRole('treeitem', { selected: true });
  await expect(selected).toHaveCount(1);
  const id = await selected.getAttribute('data-hierarchy-id');
  if (!id) throw new Error('新对象没有层级身份');
  await expect(page.locator('.ui-inspector')).toHaveAttribute('data-ui-object-root', 'true');
  return id;
}

export async function openUiDesignMemberCard(page: Page, objectId: string, memberId?: string) {
  const stack = page.locator('.ui-inspector-view:not([hidden])').locator(`[data-ui-object-components="${objectId}"]`);
  const member = stack.locator(memberId ? `[data-ui-object-component="${memberId}"]` : '[data-ui-object-component]');
  await expect(member).toHaveCount(1);
  const id = await member.getAttribute('data-ui-object-component');
  if (!id) throw new Error('所选组件没有独立身份');
  const card = member.locator(':scope > details.ui-inline-component-card');
  await openDisclosureAncestors(card);
  if (await card.getAttribute('open') === null) await card.locator(':scope > summary').click();
  await expect(card).toHaveJSProperty('open', true);
  return { card, id };
}

export async function editUiDesignMember(page: Page, objectId: string, options: { name?: string; group?: 'content' | 'interaction' } = {}) {
  const inspector = page.locator('.ui-inspector');
  const openGroup = async (id: string) => {
    const section = inspector.locator(`.ui-inspector-view:not([hidden]) [data-ui-inspector-group="${id}"]`);
    await openDisclosureAncestors(section);
    if (await section.getAttribute('open') === null) await section.locator(':scope > summary').click();
  };
  await openGroup('object-components');
  const configure = page.getByRole('button', { name: options.name ? `配置${options.name}组件` : /^配置.+组件$/, exact: true });
  const row = inspector.locator(`[data-ui-object-components="${objectId}"] [data-ui-object-component]`).filter({ has: configure });
  await expect(row).toHaveCount(1);
  const id = await row.getAttribute('data-ui-object-component');
  if (!id) throw new Error('所选组件没有独立身份');
  await row.getByRole('button', { name: /^配置.+组件$/ }).click();
  await expect(inspector).toHaveAttribute('data-ui-object-attachment', objectId);
  if (options.group) await openGroup(options.group);
  return id;
}

export async function openUiPageOptions(page: Page, section?: string) {
  const button = page.getByRole('button', { name: '页面选项', exact: true });
  if (await button.getAttribute('aria-expanded') !== 'true') await button.click();
  const menu = page.getByRole('dialog', { name: '页面选项', exact: true });
  await expect(menu).toBeVisible();
  if (section) {
    const details = menu.locator('details').filter({ has: page.locator(':scope > summary', { hasText: section }) });
    if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  }
  return menu;
}

export async function selectUiDesignScheme(page: Page, id: string) {
  if (!await page.getByRole('button', { name: '页面选项', exact: true }).count()) { await page.getByLabel('选择界面实例', { exact: true }).selectOption(id); return; }
  const menu = await openUiPageOptions(page, '界面方案');
  await menu.getByLabel('选择界面实例', { exact: true }).selectOption(id);
  if (await menu.isVisible()) await page.getByRole('button', { name: '关闭页面选项', exact: true }).click();
}

export async function setUiCanvasPreview(page: Page, label: string, value: string) {
  const button = page.getByRole('button', { name: '画布预览', exact: true });
  if (await button.getAttribute('aria-expanded') !== 'true') await button.click();
  const menu = page.getByRole('dialog', { name: '画布预览', exact: true });
  await menu.getByLabel(label, { exact: true }).selectOption(value);
  await menu.getByRole('button', { name: '关闭画布预览', exact: true }).click();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
}

export async function openUiPageUsage(page: Page) {
  const settings = await openUiPageSettings(page);
  await settings.getByRole('button', { name: '页面入口', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '页面入口', exact: true })).toBeVisible();
}

export async function setUiNativeContent(page: Page, enabled: boolean) {
  const settings = await openUiPageSettings(page);
  const legacy = settings.locator('[data-ui-inspector-group="page-legacy-settings"]');
  if (await legacy.isVisible() && await legacy.getAttribute('open') === null) await legacy.locator(':scope > summary').click();
  const native = legacy.locator('[data-page-legacy-setting="native"]');
  if (!await native.isVisible()) {
    if (enabled) throw new Error('当前页没有启用旧版系统内容。请用 layout: native 的独立夹具验证兼容行为；新页面设置不提供重新启用旧模式的入口。');
    return 'already-custom';
  }
  if (enabled) return 'legacy-enabled';
  await native.getByRole('button', { name: '停用系统默认内容', exact: true }).click();
  await expect(native).toBeHidden();
  return 'legacy-disabled';
}

export async function openUiPageSettings(page: Page, section?: string) {
  const tab = page.getByRole('tab', { name: '页面设置', exact: true });
  if (await tab.isVisible()) {
    if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
  } else {
    const link = page.getByRole('navigation', { name: '事件图设置', exact: true }).getByRole('button', { name: '页面设置', exact: true });
    if (await link.getAttribute('aria-pressed') !== 'true') await link.click();
  }
  const settings = page.getByLabel('当前页面设置', { exact: true }).filter({ visible: true });
  await expect(settings).toBeVisible();
  if (section) {
    const group = settings.locator('details.ui-inspector-group').filter({ has: page.locator(':scope > summary .ui-group-title', { hasText: section }) });
    await expect(group).toHaveCount(1);
    if (await group.getAttribute('open') === null) await group.locator(':scope > summary').click();
    await expect(group).toHaveJSProperty('open', true);
  }
  return settings;
}

export async function openUiGlobalSettings(page: Page) {
  await page.getByRole('button', { name: '作品设置', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '作品设置', exact: true });
  await dialog.getByRole('button', { name: '全局界面', exact: true }).click();
  return dialog;
}

export async function resetUiPanelLayout(page: Page) {
  const menu = await openUiPageOptions(page);
  await menu.getByRole('button', { name: '恢复面板布局', exact: true }).click();
  await expect(page.getByRole('button', { name: '页面选项', exact: true })).toHaveAttribute('aria-expanded', 'false');
}
