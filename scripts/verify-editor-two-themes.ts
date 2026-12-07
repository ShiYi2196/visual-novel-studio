import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject } from '../src/core/model';
import { insertUiObject, addUiObjectComponent } from '../src/core/ui-objects';
import { saveProject } from '../src/desktop/project-store';
import { colorContrast, editorThemes, type EditorTheme } from '../src/renderer/editor-theme';
import { closeAuthorUiElectron, type AuthorUiProcess } from './lib/author-ui-desktop-fixture';
import { checkEngineComponentScriptEditor } from './lib/engine-component-script-editor';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { expectWorkbenchSaved, saveWorkbenchProject, workbenchSaveState } from './lib/ui-design-controls';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('深浅主题验收仅使用本轮开发构建。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
assert.equal((await fs.realpath(process.cwd())).toLowerCase(), root.toLowerCase());
let parent = root;
for (const segment of ['artifacts', 'code-review-fixes-2026-11-29', 'editor-themes']) {
  const target = path.join(parent, segment);
  await fs.mkdir(target).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
  assert.equal((await fs.realpath(target)).toLowerCase(), target.toLowerCase());
  parent = target;
}
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const fixture = path.join(output, 'fixture'), file = path.join(fixture, 'project.vns.json'), profile = path.join(output, 'profile'), temp = path.join(profile, 'temp');
const isolation = { VNS_CONTENT_ROOT: path.join(profile, 'content'), APPDATA: path.join(profile, 'appdata'), LOCALAPPDATA: path.join(profile, 'local'), TEMP: temp, TMP: temp, TMPDIR: temp, VNS_TEST_TEMP_ROOT: temp };
const previous = Object.fromEntries(Object.keys(isolation).map(key => [key, process.env[key]]));
const project = createProject('深浅主题验收 · 灯塔工作台');
const pageId = 'theme_lighthouse';
project.ui.customPages.push({ id: pageId, name: '灯塔值班页', modal: true, background: '#302447', components: [] });
const object = insertUiObject(project, pageId, undefined, { name: '值班提示卡', x: .1, y: .2, width: .8, height: .5 });
const image = addUiObjectComponent(project, pageId, object.id, 'image', { name: '卡片图像', style: { background: '#6b2858', radius: 12 } });
const text = addUiObjectComponent(project, pageId, object.id, 'text', { name: '提示文字', text: '灯塔值班手札', style: { textColor: '#ffe7af', fontSize: 40, align: 'center' } });
const interaction = addUiObjectComponent(project, pageId, object.id, 'button', { name: '点击交互', action: 'return' });
const savedPreferences = {
  'vns:editor-custom-palette': '{"background":"#ffffff","text":"#ffffff","panel":"#ffeecc"}',
  'vns:text-palette': '{"colors":{"heading":"#a453c1"},"speakers":{"值班员":"#e29b76"}}',
  'theme-qa:untouched': 'keep-this-value',
};
const checks: { name: string; milliseconds: number }[] = [], screenshots: string[] = [], processes: AuthorUiProcess[] = [], errors = new Set<string>();
const evidence: Record<string, unknown> = {}, report: Record<string, unknown> = { status: 'running', checks, screenshots, processes, evidence };
let phase = '建立隔离工程', app: ElectronApplication | undefined, page!: Page;
const detail = (error: unknown) => error instanceof Error ? error.stack ?? error.message : String(error);
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const settings = () => page.getByRole('dialog', { name: '作品设置', exact: true });
const inspector = () => page.locator('.ui-inspector:visible');
const panel = () => page.locator('.ui-inspector-shell .inspector-scroll:visible');
const hex = (value: string) => {
  const channels = value.match(/[\d.]+/g)?.slice(0, 3).map(Number);
  assert.equal(channels?.length, 3, `无法读取实际颜色：${value}`);
  return '#' + channels!.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('');
};

async function settle(target = page) {
  await target.evaluate(async () => { await document.fonts.ready; await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });
}
async function size(width: number) {
  const handle = await app!.browserWindow(page);
  await handle.evaluate((window, target) => { if (window.isMinimized()) window.restore(); if (window.isMaximized()) window.unmaximize(); window.setContentSize(target, 900); }, width).finally(() => handle.dispose());
  await expect.poll(() => page.evaluate(target => Math.abs(innerWidth - target), width)).toBeLessThanOrEqual(2);
  await settle();
}
async function launch() {
  app = await launchDesktopFixture({ root, projectFile: file, profile, devUrl: '' });
  const child = app.process(), record: AuthorUiProcess = { pid: child.pid, normalCloseRequested: false, closeObserved: false, fallback: false };
  processes.push(record); child.once('close', (exitCode, signal) => Object.assign(record, { closeObserved: true, exitCode, signal }));
  await app.context().addInitScript('globalThis.__name ??= value => value');
  page = await app.firstWindow(); page.setDefaultTimeout(12_000);
  await page.evaluate('globalThis.__name ??= value => value');
  const handle = await app.browserWindow(page);
  record.mainWindowId = await handle.evaluate(window => window.id).finally(() => handle.dispose());
  page.context().on('weberror', event => errors.add(event.error().message));
  page.context().on('console', event => { if (event.type() === 'error') errors.add(event.text()); });
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45_000 });
  await expect(page.locator('.project-title')).toHaveAttribute('title', file);
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
  for (const error of await page.pageErrors()) errors.add(error.message);
  for (const event of await page.consoleMessages()) if (event.type() === 'error') errors.add(event.text());
  await size(1440);
}
async function quit() {
  if (!app) return;
  const record = processes.at(-1)!;
  try { await closeAuthorUiElectron(app, record); }
  finally { if (record.closeObserved) app = undefined; }
}
async function capture(name: string, target = page) {
  await settle(target);
  assert.ok(app!.windows().includes(target));
  const handle = await app!.browserWindow(target);
  const data = await handle.evaluate(async window => (await window.webContents.capturePage()).toPNG().toString('base64')).finally(() => handle.dispose());
  const png = Buffer.from(data, 'base64');
  assert.ok(png.length > 24);
  await fs.writeFile(path.join(output, name + '.png'), png);
  screenshots.push(name + '.png');
}
async function check(name: string, action: () => Promise<void>) {
  phase = name; const started = Date.now(); await action();
  checks.push({ name, milliseconds: Date.now() - started }); console.log(`通过：${name}`);
}
async function appearance() {
  await button(page, '作品设置').click();
  await button(settings(), '编辑器外观').click();
  const picker = settings().getByRole('group', { name: '编辑器配色', exact: true });
  await expect(picker.getByRole('button')).toHaveCount(2);
  await expect(picker.locator('strong')).toHaveText(['深色', '浅色']);
  await expect(settings().locator('input[type="color"], .custom-palette-fields, .custom-palette-toolbar')).toHaveCount(0);
  return picker;
}
async function theme(id: EditorTheme, screenshot?: string) {
  const picker = await appearance();
  const option = picker.getByRole('button', { name: new RegExp('^' + editorThemes[id].name) });
  await option.click(); await expect(option).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-editor-theme', id);
  const colors = await settings().evaluate(element => {
    const footer = element.querySelector('footer > span')!;
    return { background: getComputedStyle(element).backgroundColor, foreground: getComputedStyle(footer).color };
  });
  assert.ok(colorContrast(hex(colors.foreground), hex(colors.background)) >= 4.5, `${id} 设置页底部提示必须清晰：${JSON.stringify(colors)}`);
  if (screenshot) await capture(screenshot);
  await button(settings(), '关闭作品设置').click();
}
async function preferencesUnchanged() {
  assert.deepEqual(await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])), Object.keys(savedPreferences)), savedPreferences);
}
async function design() {
  await page.locator('[data-workspace-tab="ui"]').click();
  await button(page.getByLabel('界面编辑模式', { exact: true }), '设计').click();
  await page.getByLabel('设计页面', { exact: true }).selectOption(pageId);
  const row = page.getByRole('tree', { name: '界面对象树', exact: true }).locator(`[data-hierarchy-id="${object.id}"]`);
  await row.locator('.ui-hierarchy-caption').click(); await expect(row).toHaveAttribute('aria-selected', 'true');
  await expect(inspector().getByLabel('控件显示名称', { exact: true })).toHaveValue(object.name!);
}
async function narrow() {
  const divider = page.getByRole('separator', { name: '调整右侧面板宽度', exact: true });
  for (let step = 0; step < 12 && Number(await divider.getAttribute('aria-valuenow')) > 15; step++) await divider.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '15');
  let low = 1150, high = 1600;
  while (low <= high) {
    const width = Math.floor((low + high) / 2); await size(width);
    const actual = await panel().evaluate(element => element.clientWidth);
    if (actual === 199) return width;
    if (actual < 199) low = width + 1; else high = width - 1;
  }
  throw new Error('真实分栏器与 Electron 窗口未达到 199px。');
}
async function componentSwitches(visible: boolean) {
  const current = await inspector().getAttribute('data-ui-component-switches') === 'true';
  if (visible !== current) {
    await inspector().locator('summary[aria-label="更多设置"]').click();
    await inspector().getByRole('menuitem', { name: '显示组件开关', exact: true }).click();
  }
  const switches = inspector().locator('.ui-card-header-menu .ui-active-checkbox');
  if (!visible) { await expect(switches).toHaveCount(0); return []; }
  await expect(switches).toHaveCount(3);
  const componentToggles = [image, text, interaction].map(member => inspector()
    .locator(`[data-ui-object-component="${member.id}"] .ui-card-header-menu`)
    .getByRole('checkbox', { name: `启用${member.name}组件`, exact: true }));
  const samples = [];
  for (const toggle of componentToggles) {
    await toggle.scrollIntoViewIfNeeded();
    await expect(toggle).toBeChecked();
    await toggle.uncheck(); await expect(toggle).not.toBeChecked();
    for (const sibling of componentToggles) if (sibling !== toggle) await expect(sibling).toBeChecked();
    const off = await panel().evaluate(element => [element.clientWidth, element.scrollWidth]); assert.deepEqual(off, [199, 199]);
    await button(page, '撤销').click(); await expect(toggle).toBeChecked();
    const sample = await toggle.evaluate(element => {
      const box = element.getBoundingClientRect(), panel = element.closest('.inspector-scroll')!.getBoundingClientRect();
      return { label: element.getAttribute('aria-label'), width: box.width, height: box.height, left: box.left - panel.left, right: panel.right - box.right };
    });
    assert.ok(sample.label && sample.width >= 12 && sample.height >= 12 && sample.left >= -1 && sample.right >= -1, JSON.stringify(sample));
    samples.push({ ...sample, disabledGeometry: off, undoRestored: true });
  }
  return samples;
}
async function addMenuGeometry() {
  const trigger = inspector().getByRole('button', { name: '为当前对象添加组件', exact: true });
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  const menu = inspector().locator('.ui-component-add-menu:popover-open');
  await expect(menu.getByRole('searchbox')).toBeFocused();
  await expect(menu.locator('.ui-add-category-title')).toHaveText(['内置组件', '我的组件', '扩展里的组件']);
  const geometry = await menu.evaluate(element => {
    const rect = element.getBoundingClientRect(), search = element.querySelector('input[type="search"]')!.getBoundingClientRect();
    const items = Array.from(element.querySelectorAll('button[data-ui-add-option]'), option => option.getBoundingClientRect());
    return { panel: [element.closest('.inspector-scroll')!.clientWidth, element.closest('.inspector-scroll')!.scrollWidth],
      viewport: [innerWidth, innerHeight], left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
      width: element.clientWidth, scroll: element.scrollWidth, documentOverflow: document.documentElement.scrollWidth - innerWidth,
      itemCount: items.length, optionsFit: items.every(option => option.width > 0 && option.left >= rect.left - 1 && option.right <= rect.right + 1),
      searchFits: search.width > 0 && search.left >= rect.left && search.right <= rect.right && search.top >= rect.top && search.bottom <= rect.bottom };
  });
  assert.deepEqual(geometry.panel, [199, 199]);
  assert.ok(geometry.width > 0 && geometry.width === geometry.scroll && geometry.documentOverflow <= 0 && geometry.itemCount > 0 && geometry.optionsFit && geometry.searchFits, JSON.stringify(geometry));
  assert.ok(geometry.left >= 0 && geometry.top >= 0 && geometry.right <= geometry.viewport[0] && geometry.bottom <= geometry.viewport[1], JSON.stringify(geometry));
  return geometry;
}
async function skin(scope: Locator, attribute: string) {
  const imageBox = scope.locator(`[${attribute}="${image.id}"]`), label = scope.locator(`[${attribute}="${text.id}"] .ui-text-content`);
  await expect(imageBox).toHaveCSS('background-color', 'rgb(107, 40, 88)');
  await expect(label).toHaveCSS('color', 'rgb(255, 231, 175)');
  const png = PNG.sync.read(await imageBox.screenshot({ animations: 'disabled', scale: 'css' }));
  const offset = (Math.floor(png.height * .2) * png.width + Math.floor(png.width * .2)) * 4;
  assert.equal('#' + png.data.subarray(offset, offset + 3).toString('hex'), '#6b2858', '实际画布像素保持作者图像色');
}

try {
  Object.assign(process.env, isolation);
  await Promise.all([fixture, ...Object.values(isolation)].map(directory => fs.mkdir(directory, { recursive: true })));
  await saveProject(file, project);
  const originalProject = await fs.readFile(file, 'utf8');
  await fs.writeFile(path.join(output, 'initial-project.json'), originalProject);
  await launch();
  await check('旧自定义、预设和未知偏好静默回退，其他偏好和作品字节不变', async () => {
    await page.evaluate(values => { for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value); }, savedPreferences);
    for (const stored of ['custom', 'studio', 'ue5', 'missing-theme', 'codexLight']) {
      await page.evaluate(value => localStorage.setItem('vns:editor-theme', value), stored);
      await page.reload();
      await expect(page.locator('.project-title strong')).toHaveText(project.name);
      const expected = stored === 'codexLight' ? 'codexLight' : 'codexDark';
      await expect(page.locator('html')).toHaveAttribute('data-editor-theme', expected);
      const picker = await appearance();
      await expect(picker.getByRole('button', { name: new RegExp('^' + editorThemes[expected].name) })).toHaveAttribute('aria-pressed', 'true');
      if (stored === 'custom') await capture('01-旧自定义回退深色');
      await button(settings(), '关闭作品设置').click();
      await preferencesUnchanged();
    }
    assert.equal(await fs.readFile(file, 'utf8'), originalProject);
  });
  await check('两套配色从设置切换，并在正常退出重开后保留', async () => {
    for (const id of Object.keys(editorThemes) as EditorTheme[]) {
      await theme(id, `02-设置-${editorThemes[id].name}`);
      await quit(); await launch();
      await expect(page.locator('html')).toHaveAttribute('data-editor-theme', id);
      assert.equal(await page.evaluate(() => localStorage.getItem('vns:editor-theme')), id);
      await preferencesUnchanged();
    }
    assert.equal(await fs.readFile(file, 'utf8'), originalProject);
  });
  await check('199px 对象设置：双主题、字段卡、焦点和开关无横向溢出', async () => {
    await design(); const width = await narrow(), samples = [];
    for (const id of Object.keys(editorThemes) as EditorTheme[]) {
      await theme(id);
      await componentSwitches(false);
      await expect(inspector().locator('.ui-property-link-trigger, .ui-inspector-filter-bar')).toHaveCount(0);
      const name = inspector().getByLabel('控件显示名称', { exact: true });
      await name.focus();
      const bounds = await panel().evaluate(element => ({ width: element.clientWidth, scroll: element.scrollWidth }));
      assert.deepEqual(bounds, { width: 199, scroll: 199 });
      const cards = inspector().locator('[data-ui-object-component]');
      assert.ok(await cards.count() >= 3);
      const colors = await name.evaluate(element => ({ background: getComputedStyle(element).backgroundColor, foreground: getComputedStyle(element).color }));
      const ratio = colorContrast(hex(colors.foreground), hex(colors.background));
      assert.ok(ratio >= 4.5);
      await capture(`03-对象设置-${editorThemes[id].name}-199px`);
      const switches = await componentSwitches(true);
      const member = inspector().locator(`[data-ui-object-component="${image.id}"] details.ui-inline-component-card`);
      if (!await member.evaluate(element => (element as HTMLDetailsElement).open)) await member.locator(':scope > summary').click();
      await expect(member).toHaveJSProperty('open', true);
      await expect.poll(() => panel().evaluate(element => [element.clientWidth, element.scrollWidth])).toEqual([199, 199]);
      await capture(`03-组件开关与展开卡-${editorThemes[id].name}-199px`);
      const menu = await addMenuGeometry();
      await capture(`03-添加组件-${editorThemes[id].name}-199px`);
      await page.keyboard.press('Escape');
      await expect(inspector().locator('.ui-component-add-menu:popover-open')).toHaveCount(0);
      await componentSwitches(false);
      await expectWorkbenchSaved(page);
      samples.push({ theme: id, windowWidth: width, ...bounds, switches, menu, nameContrast: ratio });
    }
    evidence.narrow = samples;
    await page.getByRole('separator', { name: '调整右侧面板宽度', exact: true }).press('Home'); await size(1440);
  });
  await check('独立预览同步深浅主题，作者图像与文字色保持一致', async () => {
    await design(); const preview = await openUiPreviewWindow(app!, page);
    const chrome = [];
    for (const id of Object.keys(editorThemes) as EditorTheme[]) {
      await theme(id);
      await expect(preview.locator('html')).toHaveAttribute('data-editor-theme', id);
      const canvas = page.locator('.ui-canvas');
      await expect(canvas).toHaveCSS('background-color', 'rgb(48, 36, 71)');
      await skin(canvas, 'data-component-id');
      await capture(`04-作者画布-${editorThemes[id].name}`);
      const previewPage = preview.locator(`[data-preview-page="${pageId}"]`);
      await skin(previewPage, 'data-preview-component');
      chrome.push(await preview.getByRole('button', { name: '恢复测试值', exact: true }).evaluate(element => getComputedStyle(element).color));
      await capture(`04-独立预览-${editorThemes[id].name}`, preview);
    }
    assert.notEqual(chrome[0], chrome[1]); evidence.previewChrome = chrome;
    await button(preview, '关闭预览').click(); await expect.poll(() => preview.isClosed()).toBe(true);
    await expectWorkbenchSaved(page);
    assert.equal(await fs.readFile(file, 'utf8'), originalProject);
  });
  await check('脚本高亮、行号和长行错误定位在深浅两套配色中清晰可见', async () => {
    await page.locator('[data-workspace-tab="blueprint"]').click();
    await page.locator('.performance-empty').getByRole('button', { name: '新建蓝图', exact: true }).click();
    await page.getByLabel('新建组件或脚本', { exact: true }).selectOption('script');
    await checkEngineComponentScriptEditor(page, capture);
    await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true'); await saveWorkbenchProject(page);
    await preferencesUnchanged();
    await fs.copyFile(file, path.join(output, 'saved-project.json'));
  });
  assert.deepEqual([...errors], []); report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.phase = phase; report.error = detail(error); process.exitCode = 1;
  if (page && !page.isClosed()) {
    await capture('failure').catch(() => undefined);
    await fs.writeFile(path.join(output, 'failure-accessibility.txt'), await page.locator('body').ariaSnapshot({ timeout: 3000 }).catch(() => '无法读取窗口'));
  }
} finally {
  try { await quit(); } catch (error) { report.status = 'failed'; report.closeError = detail(error); process.exitCode = 1; }
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try {
    if (app) throw new Error('尚未确认自有进程退出，保留隔离目录。');
    report.cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']);
    assert.deepEqual((report.cleanup as { errors: unknown[] }).errors, []);
  } catch (error) { report.status = 'failed'; report.cleanupError = detail(error); process.exitCode = 1; }
  report.rendererErrors = [...errors];
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
