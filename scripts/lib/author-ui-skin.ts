import assert from 'node:assert/strict';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { editorThemes } from '../../src/renderer/editor-theme';
import type { AuthorUiFixture, AuthorUiShot, AuthorUiSuiteContext } from './author-ui-desktop-fixture';
import { openUiPreviewWindow } from './ui-preview-window';

const skinPage = 'skin_proof_page', fontId = 'skin_proof_font';
const colors = { page: '#302447', text: '#ffe7af', accent: '#51d9b7', idle: '#6b2858', hover: '#157269', press: '#703b12', hoverText: '#f5ffeb', input: '#364158', option: '#234f69', optionText: '#ffe196', confirmText: '#ffe5e8', confirmAccent: '#983d57' };
const rgb = (hex: string) => `rgb(${[1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16)).join(', ')})`;

export async function prepareSkinUiFixture({ project, fixtureDirectory }: AuthorUiFixture) {
  const assetPath = 'assets/skin_proof_font.ttf';
  await mkdir(path.join(fixtureDirectory, 'assets'), { recursive: true });
  await copyFile(path.resolve('resources/runtime/renpy/common/DejaVuSans.ttf'), path.join(fixtureDirectory, assetPath));
  project.assets.push({ id: fontId, kind: 'font', name: '灯塔字体', path: assetPath });
  project.variables.push({ id: 'skin_name', name: '灯塔呼号', type: 'string', initial: '', persistent: false }, { id: 'skin_weather', name: '港口天气', type: 'string', initial: '晴天', persistent: false, setting: { options: ['晴天', '雾天'] } }, { id: 'skin_lamp', name: '点亮航灯', type: 'boolean', initial: true, persistent: false });
  project.ui.pages = { ...project.ui.pages, messageBox: { layout: 'native', appearance: { textColor: colors.confirmText, accent: colors.confirmAccent, fontAssetId: '' } } };
  project.ui.customPages.push({ id: skinPage, name: '灯塔皮肤对照', modal: true, background: colors.page, appearance: { fontAssetId: fontId, fontSize: 38, textColor: colors.text, accent: colors.accent }, components: [
    { id: 'skin_title', page: 'custom', kind: 'text', text: 'Harbor · 灯塔观测', x: .06, y: .06, width: .86, height: .14 },
    { id: 'skin_button', page: 'custom', kind: 'button', action: 'resetPreferences', text: '潮汐信号', x: .06, y: .28, width: .38, height: .2, style: { background: colors.idle, hoverBackground: colors.hover, pressedBackground: colors.press, hoverTextColor: colors.hoverText } },
    { id: 'skin_input', page: 'custom', kind: 'preference', text: '灯塔呼号', parameterId: 'skin_name', x: .50, y: .28, width: .44, height: .2, input: { placeholder: '请输入呼号' }, style: { background: colors.input } },
    { id: 'skin_select', page: 'custom', kind: 'preferenceChoice', text: '港口天气', parameterId: 'skin_weather', x: .06, y: .62, width: .38, height: .16, style: { background: colors.option, textColor: colors.optionText } },
    { id: 'skin_check', page: 'custom', kind: 'preference', text: '点亮航灯', parameterId: 'skin_lamp', x: .50, y: .62, width: .44, height: .16 },
  ] });
}

async function setTheme(page: Page, id: string) {
  const name = id === 'custom' ? '自定义' : editorThemes[id as keyof typeof editorThemes]?.name;
  assert.ok(name, `未知编辑器配色：${id}`);
  await page.bringToFront();
  await page.getByRole('button', { name: '作品设置', exact: true }).click();
  const settings = page.getByRole('dialog', { name: '作品设置', exact: true });
  await settings.getByRole('button', { name: '编辑器外观', exact: true }).click();
  await settings.getByRole('group', { name: '编辑器配色' }).getByRole('button', { name: new RegExp('^' + name) }).click();
  await expect(page.locator('html')).toHaveAttribute('data-editor-theme', id);
  await settings.getByRole('button', { name: '关闭作品设置', exact: true }).click();
}

async function surfaceColor(target: Locator, color: string) {
  await expect(target).toHaveCSS('background-color', rgb(color));
  const image = PNG.sync.read(await target.screenshot({ animations: 'disabled', scale: 'css' }));
  const pixel = (Math.floor(image.height * .22) * image.width + Math.floor(image.width * .17)) * 4;
  assert.equal('#' + image.data.subarray(pixel, pixel + 3).toString('hex'), color, '按钮实际绘制像素应等于作者状态色');
}

async function checkFont(target: Locator) {
  await expect(target).toHaveCSS('font-family', new RegExp('vns_' + fontId));
  assert.ok(await target.evaluate(async (element, id) => {
    const fonts = await element.ownerDocument.fonts.load(`18px "vns_${id}"`, 'Harbor');
    return fonts.some(font => font.status === 'loaded');
  }, fontId), '应实际加载夹具字体，而不是只声明或回退');
}

async function openPreview(page: Page, context?: AuthorUiSuiteContext) {
  if (context) return openUiPreviewWindow(context.app, page);
  const opening = page.context().waitForEvent('page');
  await page.getByRole('button', { name: '预览窗口', exact: true }).click();
  const preview = await opening;
  await expect(preview.getByLabel('UI 交互预览', { exact: true })).toBeVisible();
  return preview;
}

export async function verifySkinUi(page: Page, shot: AuthorUiShot, context?: AuthorUiSuiteContext) {
  const original = await page.locator('html').getAttribute('data-editor-theme');
  assert.ok(original);
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('界面编辑模式').getByRole('button', { name: '设计', exact: true }).click();
  const pagePicker = page.getByLabel('设计页面', { exact: true });
  await pagePicker.selectOption(skinPage);
  const canvas = page.locator('.ui-canvas'), drawnButton = canvas.locator('[data-component-id="skin_button"]');
  const preview = await openPreview(page, context);
  const frame = preview.getByLabel('参数联动预演画面', { exact: true }), base = frame.locator(`[data-preview-page="${skinPage}"]`);
  const button = base.getByRole('button', { name: '潮汐信号' }), input = base.getByRole('textbox'), select = base.getByRole('combobox'), checkbox = base.getByRole('checkbox');
  const previewTools = preview.getByRole('button', { name: '恢复测试值', exact: true });
  const chrome: string[] = [], previewChrome: string[] = [];
  try {
    for (const theme of ['codexDark', 'codexLight'] as const) {
      await setTheme(page, theme);
      await pagePicker.hover();
      chrome.push(await pagePicker.evaluate(element => getComputedStyle(element).backgroundColor));
      await expect(canvas).toHaveCSS('background-color', rgb(colors.page));
      await checkFont(canvas.locator('[data-component-id="skin_title"] .ui-text-content'));
      await expect(drawnButton).toHaveCSS('color', rgb(colors.text));
      await surfaceColor(drawnButton, colors.idle);
      await shot(`作者画布-${theme}`);

      await preview.bringToFront();
      await expect(preview.locator('html')).toHaveAttribute('data-editor-theme', theme);
      await previewTools.hover();
      previewChrome.push(await previewTools.evaluate(element => getComputedStyle(element).backgroundColor));
      await expect(base).toHaveCSS('color', rgb(colors.text));
      await checkFont(frame);
      await surfaceColor(button, colors.idle);
      await expect(input).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(base.locator('[data-preview-component="skin_input"]')).toHaveCSS('background-color', rgb(colors.input));
      await expect(input).toHaveCSS('color', rgb(colors.text));
      await checkFont(input);
      const placeholder = await input.evaluate(element => { const style = getComputedStyle(element, '::placeholder'); return { color: style.color, opacity: style.opacity }; });
      assert.deepEqual(placeholder, { color: rgb(colors.text), opacity: '0.5' });
      await expect(select.locator('option').last()).toHaveCSS('background-color', rgb(colors.option));
      await expect(select.locator('option').last()).toHaveCSS('color', rgb(colors.optionText));
      await expect(checkbox).toHaveCSS('accent-color', rgb(colors.accent));
      await input.click();
      await expect(input).toBeFocused();
      await expect(input).toHaveCSS('outline-color', rgb(colors.text));
      assert.ok(await input.evaluate(element => element.matches(':focus-visible') && parseFloat(getComputedStyle(element).outlineWidth) > 0));
      await input.fill('Harbor 42');
      await select.selectOption('1');
      await expect(input).toHaveValue('Harbor 42');
      await expect(select).toHaveValue('1');
      await button.hover();
      await expect(button).toHaveCSS('color', rgb(colors.hoverText));
      await surfaceColor(button, colors.hover);
      await shot(`交互预演-${theme}`, preview);
      await preview.mouse.down();
      try { await surfaceColor(button, colors.press); } finally { await preview.mouse.up(); }

      const confirm = frame.getByRole('group', { name: '标准确认框预演', exact: true }), cancel = confirm.getByRole('button', { name: '取消' });
      await expect(confirm).toBeVisible();
      await expect(confirm).toHaveCSS('color', rgb(colors.confirmText));
      await expect(confirm).toHaveCSS('font-family', /vns_runtime_default/);
      await expect(base).toHaveCSS('color', rgb(colors.text));
      await cancel.hover();
      await surfaceColor(cancel, colors.confirmAccent);
      await shot(`独立窗确认层-${theme}`, preview);
      await cancel.click();
      await expect(confirm).toHaveCount(0);
      await expect(input).toHaveValue('Harbor 42');
      await input.fill('');
      await select.selectOption('0');
    }
    assert.notEqual(chrome[0], chrome[1], '设计工具栏应当换肤');
    assert.notEqual(previewChrome[0], previewChrome[1], '独立预览窗口的工具栏应当换肤');
  } catch (error) {
    if (!preview.isClosed()) await shot('作者皮肤-独立窗失败现场', preview).catch(() => undefined);
    throw error;
  } finally {
    if (!preview.isClosed()) await preview.getByRole('button', { name: '关闭预览', exact: true }).click();
    if (await page.locator('html').getAttribute('data-editor-theme') !== original) await setTheme(page, original);
  }
}
