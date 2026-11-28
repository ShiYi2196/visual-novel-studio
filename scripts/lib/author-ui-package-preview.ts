import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import type { BrowserWindow } from 'electron';
import { ExtensionLibrary, extensionManifestFile } from '../../src/desktop/extension-library';
import { hungryLambLocal, hungryLambPages, hungryLambVisualRouteVersion } from './hungry-lamb-interface';
import type { AuthorUiFixture, AuthorUiShot, AuthorUiSuiteContext } from './author-ui-desktop-fixture';

const mediaTimeout = { timeout: 120_000 };

export async function preparePackageUiFixture({ profile, content, fixtureDirectory }: AuthorUiFixture) {
  const source = process.env.VNS_HUNGRY_LAMB_EXTENSION;
  assert.ok(source && path.isAbsolute(source), '请将 VNS_HUNGRY_LAMB_EXTENSION 指向已获授权的本机饿殍 1.1.1 扩展目录或其清单的绝对路径。');
  const input = await fs.lstat(source);
  const manifestPath = input.isDirectory() ? path.join(source, extensionManifestFile) : source;
  assert.equal(path.basename(manifestPath), extensionManifestFile);
  const run = path.dirname(path.resolve(fixtureDirectory));
  assert.equal(path.resolve(profile), path.join(run, 'profile'));
  assert.equal(path.resolve(content), path.join(profile, 'content'));
  for (const directory of [profile, content]) assert.equal((await fs.realpath(directory)).toLowerCase(), path.resolve(directory).toLowerCase());
  const original = await fs.realpath(path.dirname(manifestPath));
  const overlaps = (root: string, child: string) => { const relative = path.relative(root, child); return relative === '' || !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep); };
  assert.ok(!overlaps(original, run) && !overlaps(run, original), '原包和隔离验收目录不可重叠。');
  const cache = path.join(profile, 'extensions');
  await fs.mkdir(cache);
  const library = new ExtensionLibrary(cache, path.join(content, 'extensions'));
  const imported = await library.add(manifestPath);
  assert.equal(imported.id, hungryLambLocal.id); assert.equal(imported.version, hungryLambVisualRouteVersion);
  const pages = imported.provides.flatMap(resource => resource.kind === 'page' ? [resource.slot] : []);
  assert.deepEqual(pages.sort(), [...hungryLambPages].sort());
}

export async function verifyPackageUi(main: Page, shot: AuthorUiShot, fixture: AuthorUiSuiteContext) {
  const saved = await fs.readFile(fixture.projectFile);
  const [child] = await Promise.all([main.context().waitForEvent('page'), main.getByRole('button', { name: '扩展', exact: true }).click()]);
  await child.waitForURL(url => url.hash === '#extensions');
  const handle = await fixture.app.browserWindow(child);
  try {
    await handle.evaluate((window: BrowserWindow, url) => {
      if (window.webContents.getURL() !== url || !url.endsWith('#extensions')) throw new Error('没有定位到隔离工程的扩展窗口。');
      window.setContentSize(1280, 900); window.focus();
    }, child.url());
  } finally { await handle.dispose(); }
  const manager = child.getByRole('dialog', { name: '扩展', exact: true });
  await expect(manager).toBeVisible();
  await manager.getByRole('button', { name: '本机可用', exact: true }).click();
  const card = manager.locator(`[data-extension-id="${hungryLambLocal.id}"]`);
  await expect(card).toContainText(`v${hungryLambVisualRouteVersion}`, mediaTimeout); await card.click();
  const detail = manager.getByRole('region', { name: '扩展详情', exact: true });
  await expect(detail.getByRole('button', { name: '添加到项目', exact: true })).toBeEnabled();
  const gallery = detail.getByRole('region', { name: '界面预览', exact: true });
  const select = gallery.getByRole('combobox', { name: '预览界面', exact: true });
  const previous = gallery.getByRole('button', { name: '上一张界面' }), next = gallery.getByRole('button', { name: '下一张界面' });
  await expect(select.locator('option')).toHaveCount(11, mediaTimeout);
  const pages = await select.evaluate(element => [...(element as HTMLSelectElement).options].map(option => ({ id: option.value, name: option.label })));
  assert.equal(new Set(pages.map(page => page.id)).size, 11);
  await select.selectOption('page_main');
  const start = pages.findIndex(page => page.id === 'page_main'); assert.ok(start >= 0);
  const canvas = gallery.locator('.extension-page-canvas');
  for (let offset = 0; offset < pages.length; offset++) {
    const entry = pages[(start + offset) % pages.length];
    await expect(select).toHaveValue(entry.id); await expect(canvas).toHaveAttribute('aria-label', `${entry.name}外观预览`);
    await expect(gallery.locator('[aria-live="polite"]')).toContainText(entry.name);
    await expect(canvas.locator('[data-preview-page]').first()).toBeVisible(mediaTimeout);
    if (entry.id === 'page_staff') await expect(canvas).toContainText('返回');
    else await expect.poll(() => canvas.evaluate(element => [...element.querySelectorAll('img')].some(image => image.complete && image.naturalWidth > 0 && image.currentSrc.startsWith('studio-asset://extension-media/'))), mediaTimeout).toBe(true);
    if (offset % 2 === 0) await next.click(); else await next.press('ArrowRight');
  }
  await expect(select).toHaveValue('page_main'); await previous.press('ArrowLeft');
  await expect(select).toHaveValue(pages[(start + pages.length - 1) % pages.length].id); await next.click();
  await expect(select).toHaveValue('page_main'); await expect(select.locator('option:checked')).toHaveText(pages[start].name);
  await expect.poll(() => canvas.evaluate(element => { const images = [...element.querySelectorAll('img')]; return images.length >= 2 && images.every(image => image.complete && image.naturalWidth > 0); }), mediaTimeout).toBe(true);
  await expect(canvas.locator('canvas[data-spine-animation="idle"]').first()).toHaveAttribute('data-spine-state', /^(ready|playing|paused|completed)$/, mediaTimeout);
  await next.focus(); await child.mouse.move(2, 2);
  await gallery.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expect.poll(() => gallery.evaluate(element => {
    const clip = element.closest('.extension-main')!.getBoundingClientRect();
    return innerWidth >= 1000 && innerHeight >= 800 && ['.extension-page-viewport', '.extension-page-navigation select'].every(selector => {
      const rect = element.querySelector(selector)!.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.left >= Math.max(0, clip.left) - 1 && rect.right <= Math.min(innerWidth, clip.right) + 1 && rect.top >= Math.max(0, clip.top) - 1 && rect.bottom <= Math.min(innerHeight, clip.bottom) + 1;
    });
  })).toBe(true);
  await shot('饿殍1.1.1-添加前标题原貌与页名', child);
  await Promise.all([child.waitForEvent('close'), manager.getByRole('button', { name: '关闭扩展', exact: true }).click()]);
  assert.deepEqual(await fs.readFile(fixture.projectFile), saved, '只预览不能改写工程文件。');
  assert.ok(!await main.evaluate(async () => (await window.studio!.getInitial()).project.extensions?.installed.some(entry => entry.id === 'local.hungry-lamb-interface')), '预览后扩展不应加入工程。');
}
