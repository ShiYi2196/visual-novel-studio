import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { isExtensionMediaPath } from '../src/core/extension-package';
import { assetFiles, projectSchema, type Project } from '../src/core/model';
import { assetSourcePath, containedPath, PROJECT_FILENAME } from '../src/desktop/project-store';
import { resourcePathLedger } from '../src/desktop/resource-paths';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const family = path.join(root, 'artifacts/confirmation-pages-2026-11-28/editor');
assert.equal(path.relative(root, path.resolve('.')), '');
assert.ok(!installedExecutable, '只能使用本轮构建的开发版。');
assert.ok(process.env.APPDATA && path.isAbsolute(process.env.APPDATA), '缺少本机 APPDATA。');
const source = path.join(process.env.APPDATA, 'visual-novel-studio', 'templates', 'aihong');
const sourceFile = path.join(source, PROJECT_FILENAME);
assert.equal(path.relative(source, await fs.realpath(source)), '', '哀鸿模板路径被重定向。');
await fs.mkdir(family, { recursive: true });
assert.equal(path.relative(family, await fs.realpath(family)), '', '验收目录被重定向。');
const output = await fs.mkdtemp(path.join(family, 'template-run-'));
const fixture = path.join(output, 'fixture'), profile = path.join(output, 'profile');
const file = path.join(fixture, PROJECT_FILENAME);
const isolation = { VNS_CONTENT_ROOT: path.join(profile, 'content'), APPDATA: path.join(profile, 'appdata'), LOCALAPPDATA: path.join(profile, 'local'), TEMP: path.join(profile, 'temp'), TMP: path.join(profile, 'temp') };
const previous = Object.fromEntries(Object.keys(isolation).map(key => [key, process.env[key]]));
const skin = [
  ['ai_confirm_panel', 'ai_ui_6a64387e34b99232'],
  ['ai_confirm_yes_image', 'ai_ui_c32295c5c11f76d4'],
  ['ai_confirm_no_image', 'ai_ui_56d24b6cdce0f024'],
] as const;
const windowId = 'ai_confirm_window', maskId = 'ai_confirm_panel_owner', maskImageId = 'ai_confirm_mask_image';
const childIds = ['ai_confirm_header', 'ai_confirm_message_owner', 'ai_confirm_yes_owner', 'ai_confirm_no_owner'];
const screenshots: string[] = [], issues = new Set<string>();
const evidence: Record<string, unknown> = {}, report: Record<string, unknown> = { status: 'running', source: sourceFile, screenshots, evidence };
let phase = '复制真实哀鸿模板和素材', before: string | undefined;
let app: ElectronApplication | undefined, page: Page | undefined;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const failure = (error: unknown) => error instanceof Error ? error.stack ?? error.message : String(error);

async function ordinaryFile(filename: string) {
  const info = await fs.lstat(filename);
  assert.ok(info.isFile() && !info.isSymbolicLink() && !path.relative(filename, await fs.realpath(filename)), `拒绝链接或特殊文件：${filename}`);
}

async function templateBytes() {
  await ordinaryFile(sourceFile);
  return fs.readFile(sourceFile);
}

async function copyFixture(bytes: Buffer, project: Project) {
  assert.ok(project.assets.every(asset => !asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length), '本机哀鸿模板含外部素材，停止验收。');
  await ordinaryFile(path.join(source, resourcePathLedger)).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  });
  await fs.mkdir(fixture);
  await fs.writeFile(file, bytes, { flag: 'wx' });
  const copied = new Map<string, string>();
  const skinHashes: Record<string, string> = {};
  let references = 0;
  for (const asset of project.assets) for (const relative of assetFiles(asset)) {
    const sourceEntry = containedPath(source, relative);
    if (isExtensionMediaPath(relative)) await ordinaryFile(sourceEntry);
    const input = assetSourcePath(source, asset, relative);
    assert.equal(containedPath(source, path.relative(source, input)), input, `素材不在本机模板内：${relative}`);
    await ordinaryFile(input);
    const target = containedPath(fixture, relative), key = target.toLowerCase();
    if (copied.has(key)) assert.equal(copied.get(key), input, `不同素材指向同一隔离目标：${relative}`);
    else {
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.copyFile(input, target, constants.COPYFILE_EXCL);
      copied.set(key, input);
    }
    if (relative === asset.path && skin.some(([, id]) => id === asset.id)) {
      const hash = digest(await fs.readFile(target));
      assert.equal(hash, digest(await fs.readFile(input)), `原作图片复制后不一致：${asset.id}`);
      skinHashes[asset.id] = hash;
    }
    references++;
  }
  assert.equal(Object.keys(skinHashes).length, skin.length);
  evidence.clone = { assets: project.assets.length, references, files: copied.size, skinHashes };
}

async function settle(surface: Page) {
  await surface.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

async function shot(surface: Page, name: string) {
  await settle(surface);
  const filename = name + '.png';
  await surface.screenshot({ path: path.join(output, filename), animations: 'disabled', caret: 'hide', scale: 'css', timeout: 12_000 });
  screenshots.push(filename);
}

async function size(owned: ElectronApplication, surface: Page, width: number) {
  const window = await owned.browserWindow(surface);
  await window.evaluate((window, target) => {
    if (window.isMinimized()) window.restore();
    if (window.isMaximized()) window.unmaximize();
    window.setContentSize(target, 900);
    window.focus();
  }, width);
  await expect.poll(() => surface.evaluate(target => Math.abs(innerWidth - target), width)).toBeLessThanOrEqual(2);
  await settle(surface);
}

async function assertNarrowPanel(owned: ElectronApplication, surface: Page) {
  const divider = surface.getByRole('separator', { name: '调整右侧面板宽度', exact: true });
  const panel = surface.locator('.ui-inspector-shell .inspector-scroll:visible');
  const measure = () => panel.evaluate(element => ({ width: element.clientWidth, scroll: element.scrollWidth }));
  for (let step = 0; step < 12 && Number(await divider.getAttribute('aria-valuenow')) > 15; step++) await divider.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '15');
  let low = 1150, high = 1600;
  while (low <= high) {
    const width = Math.floor((low + high) / 2);
    await size(owned, surface, width);
    const actual = await measure();
    if (actual.width === 199) {
      assert.equal(actual.scroll, 199, '199px 哀鸿确认框属性面板横向溢出。');
      return { window: width, ...actual };
    }
    if (actual.width < 199) low = width + 1;
    else high = width - 1;
  }
  throw new Error(`未能测得 199px 属性面板：${JSON.stringify(await measure())}`);
}

async function verifyCanvas(owned: ElectronApplication, surface: Page) {
  phase = '实际画布中的遮罩、窗口与控制器';
  await surface.locator('[data-workspace-tab="ui"]').click();
  await surface.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  await surface.getByLabel('设计页面', { exact: true }).selectOption('messageBox');
  const canvas = surface.locator('.ui-canvas.page-messageBox');
  const item = (id: string) => canvas.locator(`[data-component-id="${id}"]`);
  await expect(canvas).toBeVisible();
  await expect(canvas.locator('.ui-confirmation-native')).toHaveCount(0);
  const tree = surface.getByRole('tree', { name: '界面对象树', exact: true });
  const row = (id: string) => tree.locator(`[data-hierarchy-id="${id}"]`);
  const windowRow = row(windowId);
  await expect(row(maskId)).toHaveAttribute('aria-level', '2');
  await expect(row(maskId).locator('.ui-hierarchy-caption > span')).toHaveText('全屏遮罩');
  await expect(windowRow).toHaveAttribute('aria-level', '2');
  await expect(windowRow.locator('.ui-hierarchy-caption > span')).toHaveText('弹窗窗口');
  if (await windowRow.getAttribute('aria-expanded') === 'false') await windowRow.press('ArrowRight');
  for (const id of childIds) {
    await expect(row(id)).toHaveAttribute('aria-level', '3');
    await expect(row(id)).toHaveAttribute('data-parent-id', windowId);
  }
  await expect(tree.locator('[data-hierarchy-id="studio_ui_messagebox_owner"]')).toHaveCount(0);
  const mask = await item(maskImageId).evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, color: getComputedStyle(element).backgroundColor };
  });
  const stage = await canvas.boundingBox(), window = await item(windowId).boundingBox();
  assert.ok(stage && window && window.width > 1 && window.height > 1);
  for (const key of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(mask[key] - stage[key]) < 1.5, `遮罩未覆盖画布 ${key}`);
  const alpha = Number(mask.color.match(/^rgba\(0, 0, 0, ([\d.]+)\)$/)?.[1]);
  assert.ok(alpha > 0 && alpha < 1, `遮罩不是可透出的半透明黑：${mask.color}`);
  await windowRow.locator('.ui-hierarchy-caption').click();
  await expect(windowRow).toHaveAttribute('aria-selected', 'true');
  const tab = surface.getByRole('tab', { name: '对象设置', exact: true });
  if (await tab.count() && await tab.getAttribute('aria-selected') !== 'true') await tab.click();
  const inspector = surface.locator('.ui-inspector:visible');
  await expect(inspector).toHaveAttribute('data-ui-object-root', 'true');
  const section = inspector.locator('[data-ui-inspector-group="page-controller"]');
  await openDisclosureAncestors(section);
  const summary = section.locator(':scope > summary');
  if (await section.getAttribute('open') === null) await summary.click();
  await expect(section).toHaveJSProperty('open', true);
  await expect(section.locator(`[data-ui-page-controller="${windowId}"]`)).toBeVisible();
  evidence.hierarchy = { windowId, childIds, maskId, maskImageId, window, mask, stage, alpha };
  await summary.scrollIntoViewIfNeeded();
  await shot(surface, '01-aihong-inline-window-controller');

  phase = '保留原作图片并在长文预览中实际绘制';
  const preview = surface.getByRole('group', { name: '弹窗叠层预览', exact: true });
  const reference = preview.getByLabel('底层参考画面', { exact: true });
  const sample = preview.getByLabel('样例文案', { exact: true });
  await reference.selectOption('main');
  await expect(canvas.locator('[data-reference-page="main"]')).toBeVisible();
  await sample.selectOption('long');
  await expect(sample).toHaveValue('long');
  const caption = item('ai_confirm_message').locator('.ui-confirmation-preview-text');
  await expect(caption).toBeVisible();
  await expect(caption).toContainText('尚未保存的进度');
  const renderedSkin = [];
  for (const [componentId, assetId] of skin) {
    const probe = item(componentId).locator(`img[data-ui-image-probe="${assetId}"]`);
    const measure = () => probe.evaluate(element => {
      if (!(element instanceof HTMLImageElement)) throw new Error('未找到图像加载探针。');
      return { width: element.naturalWidth, height: element.naturalHeight };
    });
    await expect.poll(async () => (await measure()).width).toBeGreaterThan(0);
    await expect(item(componentId).locator(`[data-ui-image-source="${assetId}"] image`)).toHaveCount(1);
    const dimensions = await measure();
    assert.ok(dimensions.height > 0);
    renderedSkin.push({ componentId, assetId, ...dimensions });
  }
  evidence.preview = { reference: 'main', sample: 'long', caption: await caption.locator(':scope > div').textContent(), renderedSkin };
  await shot(surface, '02-aihong-skin-long-preview');

  phase = '窗口控制器实测 199px 无横向溢出';
  evidence.narrow = await assertNarrowPanel(owned, surface);
  await summary.scrollIntoViewIfNeeded();
  const title = await summary.locator('.ui-group-title').evaluate(element => ({ text: element.textContent, width: element.clientWidth, content: element.scrollWidth, height: element.clientHeight, contentHeight: element.scrollHeight }));
  assert.ok(title.content <= title.width + 1 && title.contentHeight <= title.height + 1, `窄栏控制器名称被裁切：${JSON.stringify(title)}`);
  evidence.narrowControllerTitle = title;
  await shot(surface, '03-aihong-window-controller-199px');
  await expect(surface.getByRole('button', { name: '保存界面', exact: true })).toBeDisabled();
  await expect(surface.locator('.dirty-dot')).toHaveCount(0);
  assert.equal(digest(await fs.readFile(file)), before, '纯预览修改了隔离工程。');
}

async function close() {
  if (!app) return;
  const owned = app, child = owned.process();
  try {
    await owned.evaluate(({ BrowserWindow }) => { setImmediate(() => { for (const window of BrowserWindow.getAllWindows()) window.close(); }); });
    await expect.poll(() => child.exitCode, { timeout: 20_000 }).toBe(0);
    assert.equal(child.signalCode, null);
  } finally {
    try {
      if (child.exitCode === null && child.signalCode === null) await owned.close();
    } finally {
      report.process = { pid: child.pid, exit: child.exitCode, signal: child.signalCode };
      if (child.exitCode !== null || child.signalCode !== null) app = undefined;
    }
  }
}

function fail(key: string, error: unknown) {
  report.status = 'failed';
  report[key] = failure(error);
  process.exitCode = 1;
}

try {
  const bytes = await templateBytes();
  before = digest(bytes);
  report.before = before;
  const project = projectSchema.parse(JSON.parse(bytes.toString('utf8')));
  assert.equal(project.id, 'project_62ba201cdffb42cf9e6e7de05c21647f');
  assert.equal(project.ui.pages?.messageBox?.dialogMotion?.windowId, windowId, '本机哀鸿模板尚未升级确认框对象树。');
  await copyFixture(bytes, project);
  for (const [key, value] of Object.entries(isolation)) { await fs.mkdir(value, { recursive: true }); process.env[key] = value; }
  phase = '启动隔离开发版并打开复制工程';
  app = await launchDesktopFixture({ root, projectFile: file, profile, devUrl: '' });
  page = await app.firstWindow();
  page.setDefaultTimeout(12_000);
  await page.evaluate('globalThis.__name = value => value');
  page.context().on('weberror', event => issues.add(event.error().message));
  page.context().on('console', event => { if (event.type() === 'error') issues.add(event.text()); });
  for (const error of await page.pageErrors()) issues.add(error.message);
  for (const event of await page.consoleMessages()) if (event.type() === 'error') issues.add(event.text());
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45_000 });
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
  await size(app, page, 1440);
  await verifyCanvas(app, page);
  assert.deepEqual([...issues], []);
  report.status = 'passed';
} catch (error) {
  report.phase = phase;
  fail('error', error);
  if (page && !page.isClosed()) await shot(page, 'failure').catch(() => undefined);
} finally {
  try { await close(); } catch (error) { fail('closeError', error); }
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try {
    if (before) {
      const after = digest(await templateBytes());
      report.after = after;
      assert.equal(after, before, '验证前后本机哀鸿模板原件哈希不同。');
    }
  } catch (error) { fail('sourceError', error); }
  try {
    assert.ok(!app, '自有 Electron 未退出，保留 fixture/profile。');
    const cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']);
    report.cleanup = cleanup;
    assert.deepEqual(cleanup.errors, []);
  } catch (error) { fail('cleanupError', error); }
  report.rendererErrors = [...issues];
  if (issues.size && report.status === 'passed') fail('error', new Error('Electron 关闭时出现页面或控制台错误。'));
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
