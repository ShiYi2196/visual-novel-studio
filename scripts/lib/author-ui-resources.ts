import { expect, type Locator, type Page } from '@playwright/test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { Project } from '../../src/core/model';
import { contentPageSize } from '../../src/renderer/ContentListPage';
import { control, expectCandidate, install, packageSource, pageProject } from '../../tests/helpers/extension-packages';
import type { AuthorUiFixture, AuthorUiSuiteContext } from './author-ui-desktop-fixture';

const folderName = '长列表验收目录', prefix = '资源页验收', packageId = 'fixture.resource-ui';
const resourceCount = 205;
const number = (index: number) => String(index).padStart(3, '0');
const resourceKey = (index: number) => `variable:resource_ui_${number(index)}`;

export function seedResourceUiFixture(project: Project) {
  const author = pageProject([control('title', 'main', 'text', { text: '山灯亮起', style: { textColor: '#242b37' } }), control('body', 'say', 'text', { text: '潮声渐远', style: { textColor: '#fff9ed' } })]);
  author.ui.pages = { main: { layout: 'custom', background: '#f5f1e7', backgroundOpacity: 1 }, say: { layout: 'custom', background: '#192331', backgroundOpacity: 1 } };
  const source = packageSource(packageId, '1.0.0', author, [
    { kind: 'page', id: 'page_title', name: '灯影装订封面', slot: 'main' },
    { kind: 'page', id: 'page_dialogue', name: '听潮对白', slot: 'say' },
  ], { name: '验收双页外观' });
  const next = expectCandidate(install(project, source));
  const state = next.contentBrowser ??= { folders: [], assignments: {}, favorites: [] };
  state.folders.push({ id: 'resource_ui_folder', name: folderName });
  for (let index = 1; index <= resourceCount; index++) {
    next.variables.push({ id: resourceKey(index).slice(9), name: `${prefix} ${number(index)}`, type: 'number', initial: index, persistent: false });
    state.assignments[resourceKey(index)] = 'resource_ui_folder';
  }
  return next;
}

export async function prepareResourceUiFixture({ project, profile }: AuthorUiFixture) {
  await fs.mkdir(path.join(profile, 'extensions'));
  return seedResourceUiFixture(project);
}

async function openChild(page: Page, hash: string, trigger: () => Promise<void>) {
  const [child] = await Promise.all([page.context().waitForEvent('page'), trigger()]);
  await child.waitForURL(url => url.hash === hash);
  return child;
}

async function noHorizontalOverflow(locator: Locator) {
  await expect.poll(() => locator.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
}

async function checkGalleryArrows(gallery: Locator, bright: boolean) {
  const canvas = gallery.locator('.extension-page-viewport');
  await canvas.scrollIntoViewIfNeeded();
  const frame = await canvas.boundingBox(); assert.ok(frame);
  const bitmap = PNG.sync.read(await canvas.screenshot({ scale: 'css' }));
  const luminance = (horizontal: number, vertical: number) => {
    const offset = (Math.floor(vertical) * bitmap.width + Math.floor(horizontal)) * 4;
    return [0.2126, 0.7152, 0.0722].reduce((sum, coefficient, index) => {
      const channel = bitmap.data[offset + index] / 255;
      return sum + coefficient * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
    }, 0);
  };
  const tones = [0.28, 0.5, 0.72].flatMap(horizontal => [0.22, 0.48, 0.74].map(vertical => luminance(bitmap.width * horizontal, bitmap.height * vertical))).sort((first, second) => first - second);
  assert.ok(bright ? tones[4] > 0.65 : tones[4] < 0.2, `实际页面底色未符合明暗夹具：${tones[4]}`);
  for (const [index, label] of ['上一张界面', '下一张界面'].entries()) {
    const arrow = gallery.getByRole('button', { name: label, exact: true });
    const box = await arrow.boundingBox(); assert.ok(box);
    assert.ok(box.width >= 44 && box.height >= 44);
    const inset = index ? frame.x + frame.width - box.x - box.width : box.x - frame.x;
    assert.ok(inset >= 0 && inset <= 20 && Math.abs(box.y + box.height / 2 - frame.y - frame.height / 2) < 2);
    const actual = await arrow.evaluate(button => {
      const box = button.getBoundingClientRect(), middle = box.y + box.height / 2;
      return { blur: getComputedStyle(button).backdropFilter, hits: [box.left + 3, box.left + box.width / 2, box.right - 3].every(horizontal => button.contains(document.elementFromPoint(horizontal, middle))) };
    });
    assert.ok(actual.hits); assert.match(actual.blur, /blur\(/);
    const centerX = (box.x + box.width / 2 - frame.x) * bitmap.width / frame.width, centerY = (box.y + box.height / 2 - frame.y) * bitmap.height / frame.height;
    const sample: number[] = [];
    for (let vertical = -8; vertical <= 8; vertical++) for (let horizontal = -8; horizontal <= 8; horizontal++) sample.push(luminance(centerX + horizontal, centerY + vertical));
    const contrast = (Math.max(...sample) + 0.05) / (Math.min(...sample) + 0.05);
    assert.ok(contrast >= 3, `${label}实机截图中箭符与磨砂底色对比不足：${contrast}`);
  }
}

async function resizeChild(page: Page, width: number, height: number, fixture?: AuthorUiSuiteContext) {
  if (!fixture) { await page.setViewportSize({ width, height }); return; }
  const handle = await fixture.app.browserWindow(page);
  try {
    await handle.evaluate((child: import('electron').BrowserWindow, size) => {
      if (child.webContents.getURL() !== size.url) throw new Error('请在当前隔离工程的资源或扩展子窗口验收。');
      child.setContentSize(size.width, size.height);
    }, { width, height, url: page.url() });
  } finally { await handle.dispose(); }
}

export async function verifyResourceUi(page: Page, shot: (name: string, target?: Page) => Promise<void>, fixture?: AuthorUiSuiteContext) {
  await page.locator('[data-workspace-tab="script"]').click();
  const dock = page.locator('.content-browser.content-dock');
  if (!await dock.isVisible()) await page.keyboard.press('Control+Space');
  await expect(dock).toBeVisible();
  await dock.getByRole('navigation', { name: '资源文件夹' }).getByRole('button', { name: folderName, exact: true }).click();
  const cards = dock.locator('.content-items [data-content-key]'), list = dock.locator('.content-items');
  const pager = dock.getByRole('navigation', { name: '资源分页' });
  await expect(cards).toHaveCount(contentPageSize);
  await expect(pager).toContainText('1 / 3');
  await dock.getByRole('button', { name: '列表视图', exact: true }).click();
  await cards.first().click(); await page.keyboard.press('Shift+End');
  await expect(pager).toContainText('3 / 3');
  await expect(cards).toHaveCount(resourceCount % contentPageSize);
  await expect(cards.last()).toBeFocused();
  await expect(dock.locator('.content-status')).toContainText(`已选 ${resourceCount} 项`);
  await cards.last().press('Home'); await expect(cards.first()).toBeFocused();
  await pager.getByRole('button', { name: '下一页资源' }).click();
  await expect(cards.first()).toHaveAttribute('data-content-key', resourceKey(contentPageSize + 1));
  await shot('resources-paged-dock');
  const search = dock.getByRole('textbox', { name: '搜索资源和蓝图' });
  await search.fill(`${prefix} ${number(resourceCount)}`); await expect(cards).toHaveCount(1);
  await expect(cards.first()).toHaveAttribute('data-content-key', resourceKey(resourceCount));
  await search.fill('这里并没有这项资源');
  await expect(list.getByRole('status')).toHaveText('没有匹配的资源');
  await list.getByRole('button', { name: '清除搜索和类型筛选' }).click();
  await expect(search).toBeFocused(); await expect(cards).toHaveCount(contentPageSize); await expect(pager).toContainText('1 / 3');
  const resource = await openChild(page, '#content-browser', () => dock.getByRole('button', { name: /在独立资源窗口中打开/ }).click());
  const standalone = resource.locator('.content-browser.content-detached');
  await expect(standalone).toBeVisible(); await expect(dock).toHaveCount(0);
  await resizeChild(resource, 552, 500, fixture);
  const panes = standalone.getByRole('navigation', { name: '资源面板' });
  await expect(panes).toBeVisible(); await noHorizontalOverflow(standalone.locator('.content-toolbar'));
  await panes.getByRole('button', { name: '目录', exact: true }).click();
  await standalone.getByRole('navigation', { name: '资源文件夹' }).getByRole('button', { name: folderName, exact: true }).click();
  const tile = standalone.locator(`[data-content-key="${resourceKey(1)}"]`);
  await expect(tile).toBeVisible(); await tile.click();
  await panes.getByRole('button', { name: '详情', exact: true }).click();
  const preview = standalone.getByLabel('资源预览', { exact: true });
  await expect(preview).toContainText(`${prefix} 001`); await noHorizontalOverflow(preview);
  await shot('resources-detached-compact-detail', resource);
  await preview.getByRole('button', { name: /重命名资源/ }).click();
  const rename = standalone.getByRole('dialog', { name: '重命名', exact: true });
  await rename.getByRole('textbox').fill('   '); await rename.getByRole('button', { name: '确定' }).click();
  await expect(rename.getByRole('alert')).toHaveText('请输入名称');
  await rename.getByRole('textbox').fill('资源页验收 001 已改名'); await rename.getByRole('textbox').press('Enter');
  await expect(preview.locator('strong').first()).toHaveText('资源页验收 001 已改名');
  await Promise.all([resource.waitForEvent('close'), standalone.getByRole('button', { name: '停靠到主编辑器' }).click()]);
  await expect(dock).toBeVisible();
  await dock.getByLabel('资源显示范围').selectOption('all'); await search.fill('001 已改名');
  await expect(cards).toHaveCount(1); await expect(cards.first()).toHaveAttribute('data-content-key', resourceKey(1));
  await shot('resources-detached-rename-in-main');
  await dock.getByRole('button', { name: /收起资源管理器/ }).click();
  const extensions = await openChild(page, '#extensions', () => page.getByRole('button', { name: '扩展', exact: true }).click());
  const dialog = extensions.getByRole('dialog', { name: '扩展', exact: true });
  await expect(dialog).toBeVisible(); await resizeChild(extensions, 640, 540, fixture);
  if (fixture) {
    const library = path.resolve(fixture.profile, 'extensions'), held = path.resolve(fixture.profile, 'extensions-offline');
    assert.equal(path.basename(path.resolve(fixture.profile)), 'profile');
    assert.equal(path.dirname(path.resolve(fixture.fixtureDirectory)), path.dirname(path.resolve(fixture.profile)));
    assert.equal((await fs.realpath(library)).toLowerCase(), library.toLowerCase());
    assert.equal((await fs.lstat(library)).isDirectory(), true); assert.deepEqual(await fs.readdir(library), []);
    await expect(dialog.getByRole('heading', { name: '本机暂无可用扩展' })).toBeVisible();
    await fs.rename(library, held);
    try {
      await extensions.reload(); await expect(dialog.getByRole('heading', { name: '无法读取本机扩展库' })).toBeVisible();
      await expect(dialog.getByRole('heading', { name: '本机暂无可用扩展' })).toHaveCount(0);
      await expect(dialog.getByRole('alert')).toContainText('不可用');
      await shot('resources-extension-library-offline', extensions);
    } finally { await fs.rename(held, library); }
    await dialog.getByRole('button', { name: '重新读取扩展库' }).click();
    await expect(dialog.getByRole('heading', { name: '本机暂无可用扩展' })).toBeVisible();
  }
  await dialog.getByRole('button', { name: '本项目使用', exact: true }).click();
  const searchExtension = dialog.getByRole('searchbox', { name: '搜索扩展' });
  await searchExtension.fill('不存在的扩展验收关键词');
  await expect(dialog.getByRole('heading', { name: '没有匹配的扩展' })).toBeVisible();
  await dialog.getByRole('button', { name: '清除筛选' }).click(); await expect(searchExtension).toBeFocused();
  await searchExtension.fill('灯影装订封面');
  const matches = dialog.locator('.extension-card-grid:visible [data-extension-id]');
  await expect(matches).toHaveCount(1); await expect(matches).toHaveAttribute('data-extension-id', packageId); await matches.click();
  const gallery = dialog.getByRole('region', { name: '界面预览' });
  const select = gallery.getByRole('combobox', { name: '预览界面' }), previous = gallery.getByRole('button', { name: '上一张界面' }), next = gallery.getByRole('button', { name: '下一张界面' });
  const announced = gallery.locator('[aria-live="polite"]');
  await expect(select.locator('option')).toHaveCount(2); await select.selectOption('page_title');
  await expect(select.locator('option:checked')).toHaveText('灯影装订封面');
  await expect(announced).toContainText('灯影装订封面');
  await expect(previous).toBeVisible(); await expect(next).toBeVisible(); await extensions.mouse.move(1, 1);
  await checkGalleryArrows(gallery, true); await shot('resources-extension-arrows-light-rest', extensions);
  const rest = await next.evaluate(button => getComputedStyle(button).backgroundColor);
  await next.hover(); await expect.poll(() => next.evaluate(button => getComputedStyle(button).backgroundColor)).not.toBe(rest);
  await next.click(); await expect(select.locator('option:checked')).toHaveText('听潮对白'); await expect(announced).toContainText('听潮对白');
  await checkGalleryArrows(gallery, false); await shot('resources-extension-arrows-dark-hover', extensions);
  await previous.click(); await expect(select).toHaveValue('page_title'); await extensions.mouse.move(1, 1);
  await select.focus(); await select.press('Shift+Tab'); await expect(next).toBeFocused();
  await expect.poll(() => next.evaluate(button => button.matches(':focus-visible') && getComputedStyle(button).outlineStyle !== 'none')).toBe(true);
  await next.press('ArrowLeft'); await expect(select).toHaveValue('page_dialogue');
  await next.press('ArrowRight'); await expect(select).toHaveValue('page_title'); await expect(announced).toContainText('灯影装订封面');
  await next.scrollIntoViewIfNeeded(); await shot('resources-extension-arrows-light-keyboard', extensions);
  await noHorizontalOverflow(dialog); await noHorizontalOverflow(gallery);
  await dialog.getByRole('button', { name: '返回扩展列表', exact: true }).click(); await expect(matches).toBeFocused();
  await Promise.all([extensions.waitForEvent('close'), dialog.getByRole('button', { name: '关闭扩展', exact: true }).click()]);
}
