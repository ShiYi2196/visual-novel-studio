import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { uiObjectsDigest } from './lib/ui-objects-fixture';
import { openUiPreviewForTest } from './lib/ui-preview-window';
import { createUiControllerListsFixture, listQa } from './lib/ui-controller-lists-fixture';
import { createUiPageControllerRunDirectory, uiControllerReuseEvidence } from './lib/ui-page-controller-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch } = await createUiPageControllerRunDirectory('lists-editor', uiControllerReuseEvidence);
const source = path.join(scratch, 'project'), projectFile = path.join(source, 'project.vns.json'), profile = path.join(scratch, 'profile');
const isolated = { VNS_CONTENT_ROOT: path.join(scratch, 'content'), TEMP: path.join(scratch, 'temp'), TMP: path.join(scratch, 'temp') };
const previous = Object.fromEntries(Object.keys(isolated).map(key => [key, process.env[key]]));
const ids = listQa, errors: string[] = [], checks: string[] = [];
const report: Record<string, unknown> = { status: 'running', checks, errors, renderer: 'dist' };
let app: ElectronApplication | undefined, editor: Page | undefined, preview: Page | undefined, failure: unknown;

function browser() { assert.ok(preview); return preview; }
const surface = () => browser().getByLabel('参数联动预演画面', { exact: true });
const pageName = () => browser().getByLabel('当前预演页面', { exact: true });
const list = (id: string) => surface().locator(`[data-ui-repeat-preview="${id}"]`);
const controls = (id: string) => list(id).getByRole('group', { name: /分页/ });
const records = (id: string) => list(id).getByRole('listitem');
const clickControl = (id: string) => surface().locator(`[data-preview-component="${id}"]`).click();
const keys = (id: string) => records(id).evaluateAll(items => items.map(item => item.getAttribute('data-ui-repeat-record')));
const nextPage = (id: string) => controls(id).getByRole('button', { name: '下一页', exact: true }).click();
const previousPage = (id: string) => controls(id).getByRole('button', { name: '上一页', exact: true }).click();

async function capture(name: string) {
  const file = path.join(output, name + '.png'); await surface().screenshot({ path: file }); return file;
}

async function verifyPaint(name: string, colors: readonly (readonly number[])[]) {
  const file = await capture(name), image = PNG.sync.read(await fs.readFile(file));
  const samples = [...colors, ids.pixels.secret], counts = samples.map(() => 0);
  for (let offset = 0; offset < image.data.length; offset += 4) samples.forEach((color, index) => {
    if (color.every((channel, position) => Math.abs(image.data[offset + position] - channel) <= 2)) counts[index]++;
  });
  assert.ok(counts.slice(0, -1).every(count => count > 100), `${name}: 可见图片必须实际绘制（${image.width}×${image.height}，目标像素数：${counts.join(' / ')}）`);
  assert.equal(counts.at(-1), 0, `${name}: 锁定图片不得进入预演像素`);
  return { name, counts, sha256: await uiObjectsDigest(file) };
}

try {
  for (const directory of [isolated.TEMP, path.join(isolated.VNS_CONTENT_ROOT, 'templates'), path.join(isolated.VNS_CONTENT_ROOT, 'extensions')]) await fs.mkdir(directory, { recursive: true });
  Object.assign(process.env, isolated);
  const { project, parts } = await createUiControllerListsFixture(source);
  await saveProject(projectFile, project);
  const baseline = await uiObjectsDigest(projectFile); report.fixtureSha256 = baseline;
  app = await launchDesktopFixture({ root, projectFile, profile });
  const processInfo = { pid: app.process().pid, code: null as number | null, signal: null as string | null }; report.process = processInfo;
  editor = await app.firstWindow(); editor.setDefaultTimeout(15000); editor.on('pageerror', error => errors.push(error.message));
  await expect(editor.locator('.project-title strong')).toHaveText(ids.title, { timeout: 45000 });
  const editorWindow = await app.browserWindow(editor);
  assert.equal(path.relative(path.join(root, 'dist/index.html'), fileURLToPath(editor.url())), '', '必须使用统一构建。');
  await editor.locator('[data-workspace-tab="ui"]').click();
  await editor.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  await editor.getByLabel('设计页面', { exact: true }).selectOption('main');
  preview = await openUiPreviewForTest(app, editor, errors); preview.setDefaultTimeout(15000);
  await preview.getByLabel('画面缩放比例', { exact: true }).selectOption('fit');
  await expect(pageName()).toHaveText('标题');

  report.phase = '存读档独立页面、分页及空槽状态';
  await clickControl(ids.openPreviewLoad);
  await expect(pageName()).toHaveText('读档');
  await expect(list(ids.saveRow)).toHaveCount(0);
  await expect(records(ids.loadRow)).toHaveCount(2);
  await expect(records(ids.loadRow).nth(1)).toContainText('空存档');
  await expect(records(ids.loadRow).nth(1).getByRole('button')).toBeDisabled();
  await expect(records(ids.loadRow).first().getByRole('button')).toBeEnabled();
  await expect(records(ids.loadRow).first().getByLabel('存档截图示例', { exact: true })).toBeVisible();
  const first = await keys(ids.loadRow);
  await nextPage(ids.loadRow); await expect.poll(() => keys(ids.loadRow)).not.toEqual(first);
  const second = await keys(ids.loadRow);
  await expect(records(ids.loadRow)).toHaveCount(2);
  await expect(records(ids.loadRow).nth(1).getByRole('button')).toBeDisabled();
  await records(ids.loadRow).first().getByRole('button').click();
  await expect(pageName()).toHaveText('读档');
  await expect.poll(() => keys(ids.loadRow)).toEqual(second);
  await expect(browser().getByText(/试玩.*真实进度/)).toHaveCount(1);
  await capture('01-preview-load-page-two');
  await previousPage(ids.loadRow); await expect.poll(() => keys(ids.loadRow)).toEqual(first);
  await clickControl(ids.loadBack);
  await expect(pageName()).toHaveText('标题');
  await browser().getByLabel('页面预演宿主', { exact: true }).selectOption('story');
  await clickControl(ids.openPreviewSave);
  await expect(pageName()).toHaveText('存档');
  await expect(list(ids.loadRow)).toHaveCount(0);
  await expect(records(ids.saveRow)).toHaveCount(2);
  await expect(records(ids.saveRow).nth(1)).toContainText('空存档');
  await expect(records(ids.saveRow).nth(1).getByRole('button')).toBeEnabled();
  await controls(ids.saveRow).getByRole('button', { name: '自动', exact: true }).click();
  await expect(records(ids.saveRow).nth(1).getByRole('button')).toBeDisabled();
  await capture('02-preview-save-auto');
  await clickControl(ids.saveBack);
  await expect(pageName()).toHaveText('对话');
  await browser().getByLabel('页面预演宿主', { exact: true }).selectOption('title');
  await expect(pageName()).toHaveText('标题');
  checks.push('读档预演第二页使用独立记录身份，空槽不可读；正常存档可选空槽、自动槽不可写；未调用真实存档系统。');

  report.phase = '画廊锁图、实际缩略图和跨页';
  await clickControl(ids.gallery);
  await expect(pageName()).toHaveText('画廊');
  await browser().getByText('图鉴测试数据', { exact: true }).click();
  const galleryControl = browser().getByLabel('全部图片已解锁', { exact: true });
  await galleryControl.uncheck();
  const mixed = records(ids.galleryRow).filter({ has: browser().getByRole('button', { name: ids.publicTitle, exact: true }) });
  const locked = records(ids.galleryRow).filter({ has: browser().getByRole('button', { name: '未解锁', exact: true }) });
  await expect(records(ids.galleryRow)).toHaveCount(2);
  await expect(locked.getByRole('button')).toBeDisabled();
  await expect(surface().getByText(ids.lockedTitle, { exact: true })).toHaveCount(0);
  await expect(mixed.locator(`[data-repeat-component="${parts.galleryImage}"] img`)).toHaveAttribute('src', /qa_lists_cover\.png/);
  await expect(locked.locator(`[data-repeat-component="${parts.galleryImage}"] img`)).toHaveAttribute('src', /qa_lists_placeholder\.png/);
  await expect(surface().locator('img[src*="qa_lists_secret.png"]')).toHaveCount(0);
  await expect.poll(() => list(ids.galleryRow).locator('img').evaluateAll(nodes => nodes.length === 2 && nodes.every(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
  const paint = [await verifyPaint('03-preview-gallery-first', [ids.pixels.cover, ids.pixels.placeholder])];
  await mixed.getByRole('button').click();
  const detail = surface().locator('.ui-gallery-detail-preview');
  await expect(detail.locator('img')).toHaveAttribute('data-gallery-detail-asset', ids.cover);
  await expect(detail.locator('img[src*="qa_lists_secret.png"]')).toHaveCount(0);
  await detail.getByRole('button', { name: '关闭图鉴详情', exact: true }).click();
  await nextPage(ids.galleryRow);
  await expect(records(ids.galleryRow)).toHaveCount(1);
  await expect(records(ids.galleryRow).first().getByRole('button')).toHaveAccessibleName(ids.secondTitle);
  await expect.poll(() => list(ids.galleryRow).locator('img').evaluateAll(nodes => nodes.length === 1 && nodes.every(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
  paint.push(await verifyPaint('04-preview-gallery-second', [ids.pixels.second])); report.galleryPixels = paint;
  await previousPage(ids.galleryRow); await expect(locked.getByRole('button')).toBeDisabled();
  checks.push('部分解锁时显示可用卷首图，整组锁定不显示标题或秘密图片，真实渲染像素及详情无锁定图；画廊可往返翻页。');
  assert.equal(await uiObjectsDigest(projectFile), baseline);
  await expect(editor.locator('.dirty-dot')).toHaveCount(0);
  assert.deepEqual(errors, []);

  await preview.getByRole('button', { name: '关闭预览', exact: true }).click();
  await expect.poll(() => preview!.isClosed()).toBe(true);
  const child = app.process(), windows = app.windows();
  await editorWindow.evaluate(owned => { setImmediate(() => owned.close()); });
  await expect.poll(() => windows.every(window => window.isClosed()), { timeout: 30000 }).toBe(true);
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 30000 }).toBe(true);
  processInfo.code = child.exitCode; processInfo.signal = child.signalCode;
  assert.equal(child.exitCode, 0); assert.equal(child.signalCode, null);
  app = undefined;
} catch (error) {
  failure = error;
  const window = preview && !preview.isClosed() ? preview : editor;
  if (window && !window.isClosed()) await window.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
}
finally {
  let stopped = true;
  if (app) {
    const child = app.process();
    try { await app.close(); await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true); }
    catch (error) { stopped = false; failure ??= error; }
    report.process = { pid: child.pid, code: child.exitCode, signal: child.signalCode };
  }
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try {
    assert.ok(stopped, '自有进程未关闭，保留临时工程。');
    const cleanup = await cleanVerificationDirectories(output, ['scratch']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []);
  } catch (error) { report.cleanupError = String(error); failure ??= error; }
  report.status = failure ? 'failed' : 'passed';
  if (failure) report.error = failure instanceof Error ? failure.stack : String(failure);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
if (failure) throw failure;
