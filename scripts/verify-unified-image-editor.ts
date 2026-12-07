import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { unifiedImageFixture } from './lib/unified-image-fixture';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { projectSchema } from '../src/core/model';
import { assetFiles } from '../src/core/model';
import { assetSourcePath, parseProject } from '../src/desktop/project-store';
import { createHash } from 'node:crypto';

const root = path.resolve('.'), family = path.join(root, 'artifacts/unified-ui-image-2026-11-28/editor');
await fs.mkdir(family, { recursive: true });
assert.equal((await fs.realpath(family)).toLowerCase(), family.toLowerCase());
const output = await fs.mkdtemp(path.join(family, 'run-')), fixture = path.join(output, 'fixture'), profile = path.join(output, 'profile');
const file = path.join(fixture, 'project.vns.json'), data = unifiedImageFixture();
await fs.mkdir(path.join(fixture, 'assets'), { recursive: true });
await fs.writeFile(path.join(fixture, 'assets/unified.png'), data.picture);
await fs.writeFile(file, JSON.stringify(data.project));
process.env.VNS_CONTENT_ROOT = path.join(profile, 'content');
const report: { status: string; checks: string[]; screenshots: string[]; evidence: Record<string, unknown>; errors: string[]; processes: unknown[]; cleanup?: unknown } = { status: 'running', checks: [], screenshots: [], evidence: {}, errors: [], processes: [] };
const baseline = process.argv.includes('--baseline');
let app: ElectronApplication | undefined, page: Page;
async function launch(projectFile = file, projectName = data.project.name) {
  app = await launchDesktopFixture({ root, projectFile, profile }); page = await app.firstWindow();
  await page.evaluate('globalThis.__name = value => value');
  page.on('pageerror', error => report.errors.push(error.message));
  await expect(page.locator('.project-title strong')).toHaveText(projectName, { timeout: 45000 });
}
async function quit() {
  if (!app) return;
  const owned = app, child = owned.process();
  await owned.evaluate(({ BrowserWindow }) => { setImmediate(() => BrowserWindow.getAllWindows().forEach(window => window.close())); });
  try { await expect.poll(() => child.exitCode, { timeout: 20000 }).toBe(0); }
  finally { if (child.exitCode === null) await owned.close(); report.processes.push({ pid: child.pid, exitCode: child.exitCode, signal: child.signalCode }); app = undefined; }
}
async function shot(name: string) { await page.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' }); report.screenshots.push(name + '.png'); }
const mode = (name: string) => page.getByRole('group', { name: '剧本编辑模式' }).getByRole('button', { name, exact: true });
async function textChecks() {
  await page.locator('[data-workspace-tab="script"]').click(); await mode('文本编辑').click();
  const text = page.getByRole('textbox', { name: '中文文本剧本', exact: true });
  const source = await text.inputValue();
  const rows = data.passage.lines.map(line => source.slice(0, source.indexOf(line.text)).split('\n').length);
  assert.ok(rows.every(row => row > 0));
  const clickRow = async (row: number) => {
    const point = await text.evaluate((element, row) => {
      const input = element as HTMLTextAreaElement, style = getComputedStyle(input), rect = input.getBoundingClientRect();
      return { x: rect.left + parseFloat(style.paddingLeft) + 80, y: rect.top + parseFloat(style.paddingTop) + (row - .5) * parseFloat(style.lineHeight) - input.scrollTop };
    }, row);
    await page.mouse.click(point.x, point.y);
  };
  const status = page.locator('.text-source-help');
  await clickRow(rows[0]); await expect(status).toContainText(`行 ${rows[0]}，`);
  await text.evaluate(element => {
    const blocked = (event: Event) => event.stopPropagation();
    element.addEventListener('mouseup', blocked, true);
    (element as HTMLTextAreaElement & { removeSelectionFault?: () => void }).removeSelectionFault = () => element.removeEventListener('mouseup', blocked, true);
  });
  await clickRow(rows[1]);
  const actual = await text.evaluate(element => {
    const input = element as HTMLTextAreaElement;
    return { start: input.selectionStart, row: input.value.slice(0, input.selectionStart).split('\n').length };
  });
  assert.equal(actual.row, rows[1]);
  if (baseline) {
    await expect(status).toContainText(`行 ${rows[0]}，`);
    report.evidence.baseline = { nativeRow: actual.row, displayed: await status.textContent(), fault: 'Only native mouseup propagation was suppressed; pointer, click and selection remained real.' };
    await shot('text-selection-stale-baseline');
    report.checks.push('旧构建：拦截鼠标释放通知后，原生光标已移动而行号仍停在上一行');
    return;
  }
  await expect(status).toContainText(`行 ${rows[1]}，`);
  await text.press('Home'); await text.press('ArrowDown');
  await expect(status).toContainText(`行 ${rows[2]}，`);
  await text.press('Home'); await text.press('Shift+ArrowRight'); await text.press('Shift+ArrowRight');
  assert.equal(await text.evaluate(element => (element as HTMLTextAreaElement).selectionEnd - (element as HTMLTextAreaElement).selectionStart), 2);
  await text.evaluate(element => (element as HTMLTextAreaElement & { removeSelectionFault?: () => void }).removeSelectionFault?.());
  await page.getByRole('button', { name: '插入指令', exact: true }).click(); await page.keyboard.press('Escape');
  await clickRow(rows[0]); await expect(status).toContainText(`行 ${rows[0]}，`);
  await clickRow(rows[2]); await expect(status).toContainText(`行 ${rows[2]}，`);
  const bounds = await text.boundingBox(); assert.ok(bounds);
  const metrics = await text.evaluate(element => { const style = getComputedStyle(element); return { top: parseFloat(style.paddingTop), left: parseFloat(style.paddingLeft), height: parseFloat(style.lineHeight), scroll: element.scrollTop }; });
  const dragY = bounds.y + metrics.top + (rows[1] - .5) * metrics.height - metrics.scroll;
  await page.mouse.move(bounds.x + metrics.left + 40, dragY); await page.mouse.down();
  await page.mouse.move(bounds.x + metrics.left + 180, dragY, { steps: 8 }); await page.mouse.up();
  assert.ok(await text.evaluate(element => (element as HTMLTextAreaElement).selectionEnd > (element as HTMLTextAreaElement).selectionStart));
  await expect(status).toContainText(`行 ${rows[1]}，`);
  await expect(text).toHaveValue(source); await expect(page.locator('.dirty-dot')).toHaveCount(0);
  await shot('text-click-keyboard-recovered');
  report.checks.push('文本鼠标点击、键盘选区及弹层返回，在合成选区通知失效时仍能同步，正文未改变');
  await mode('流程编辑').click();
  const canvas = page.getByRole('region', { name: '流程图', exact: true });
  const chapter = canvas.getByRole('button', { name: '打开章节：第一章', exact: true });
  if (await chapter.count()) await chapter.click();
  await canvas.getByRole('button', { name: '适应全图', exact: true }).click();
  const card = page.getByRole('textbox', { name: '段落台词', exact: true });
  await card.click(); await card.press('Control+Home'); await card.press('ArrowDown');
  await expect(page.locator('.story-flow-editor .story-preview-content')).toContainText(data.passage.lines[1].text);
  await shot('flow-text-selection');
  report.checks.push('流程卡正文与右侧预览选择同步');
}
async function imageChecks() {
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  await page.getByLabel('设计页面', { exact: true }).selectOption('main');
  await page.locator(`[data-hierarchy-id="${data.owner.id}"] .ui-hierarchy-caption`).click();
  const card = page.locator(`[data-ui-object-component="${data.image.id}"]`);
  await expect(card.locator('.ui-group-title').first()).toHaveText('图像');
  if (await card.locator('.ui-inline-component-card').getAttribute('open') === null) await card.locator('.ui-inline-component-card > summary').click();
  const color = card.locator('[data-ui-design-field="background"] .ui-design-hex');
  await expect(color).toBeVisible();
  await color.fill('#5e3a78'); await color.press('Tab');
  const painted = page.locator(`.ui-canvas [data-component-id="${data.image.id}"]`);
  await expect(painted).toHaveCSS('background-color', 'rgb(94, 58, 120)');
  await page.keyboard.press('Control+z'); await expect(color).toHaveValue('#28644f');
  await page.keyboard.press('Control+y'); await expect(color).toHaveValue('#5e3a78');
  const modes = card.getByRole('group', { name: '图像类型', exact: true });
  const imageMode = modes.getByRole('button', { name: '图片', exact: true });
  const colorMode = modes.getByRole('button', { name: '自定义色块', exact: true });
  await imageMode.click();
  const picture = card.getByRole('combobox', { name: '图片素材', exact: true });
  await picture.fill('测试图片');
  await page.getByRole('listbox', { name: '图片素材搜索结果', exact: true }).getByRole('option').filter({ hasText: '测试图片' }).click();
  await expect(picture).toHaveValue('测试图片');
  await expect(painted.locator('svg[data-ui-image-source="unified_picture"]')).toBeVisible();
  await shot('image-with-picture');
  await picture.click();
  await page.getByRole('listbox', { name: '图片素材搜索结果', exact: true }).getByRole('option').first().click();
  await expect(picture).toHaveValue('');
  await expect(painted).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await colorMode.click();
  await expect(painted).toHaveCSS('background-color', 'rgb(94, 58, 120)');
  const appearanceState = card.getByRole('combobox', { name: '外观预览状态', exact: true });
  await expect(appearanceState).toBeVisible();
  await appearanceState.selectOption('hover');
  await expect(card.locator('[data-ui-design-field="hoverBackground"] .ui-design-hex')).toHaveValue('#3a8170');
  await appearanceState.selectOption('pressed');
  await expect(card.locator('[data-ui-design-field="pressedBackground"] .ui-design-hex')).toHaveValue('#a04c40');
  await appearanceState.selectOption('idle');
  for (let attempt = 0; attempt < 2; attempt++) {
    await imageMode.click();
    await picture.fill('测试图片');
    await page.getByRole('listbox', { name: '图片素材搜索结果', exact: true }).getByRole('option').filter({ hasText: '测试图片' }).click();
    await picture.click();
    await page.getByRole('listbox', { name: '图片素材搜索结果', exact: true }).getByRole('option').first().click();
    await colorMode.click();
    await expect(appearanceState).toBeVisible();
    await expect(color).toHaveValue('#5e3a78');
  }
  await shot('image-color-and-border');
  const divider = page.getByRole('separator', { name: '调整右侧面板宽度', exact: true });
  for (let step = 0; step < 10 && Number(await divider.getAttribute('aria-valuenow')) > 15; step++) await divider.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '15');
  await expect(appearanceState).toBeVisible();
  report.evidence.narrowImage = await page.locator('.ui-inspector-shell .inspector-scroll').evaluate(element => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }));
  const narrow = report.evidence.narrowImage as { width: number; scrollWidth: number };
  assert.ok(narrow.width < 280 && narrow.scrollWidth <= narrow.width + 1);
  await appearanceState.selectOption('hover');
  await expect(card.locator('[data-ui-design-field="hoverBackground"] .ui-design-hex')).toHaveValue('#3a8170');
  await shot('image-narrow-state');
  await appearanceState.selectOption('idle');
  await divider.press('Home');
  await page.getByRole('button', { name: '创建对象', exact: true }).click();
  const menu = page.getByLabel('创建对象菜单', { exact: true });
  await expect(menu.locator('[data-ui-create-kind="image"]')).toHaveText('图像');
  await expect(menu.locator('[data-ui-create-kind="panel"]')).toHaveCount(0);
  await menu.getByLabel('搜索可创建的对象', { exact: true }).fill('底板');
  await expect(menu.locator('[data-ui-create-kind="image"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '保存工程', exact: true }).click();
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  const saved = projectSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
  assert.equal(saved.ui.components.find(component => component.id === data.image.id)?.style?.background, '#5e3a78');
  assert.equal(saved.ui.components.filter(component => component.objectId === data.owner.id && component.kind === 'image').length, 1);
  report.checks.push('图像菜单唯一入口、旧词检索、纯色预览、撤销重做与保存');
  await quit(); await launch();
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('设计页面', { exact: true }).selectOption('main');
  await page.locator(`[data-hierarchy-id="${data.owner.id}"] .ui-hierarchy-caption`).click();
  await expect(page.locator(`[data-ui-object-component="${data.image.id}"] [data-ui-design-field="background"] .ui-design-hex`)).toHaveValue('#5e3a78');
  await shot('image-reopened'); report.checks.push('保存后正常关闭并重开，图像颜色与组件身份保持');
}
async function templateChecks() {
  const source = process.env.VNS_UNIFIED_IMAGE_TEMPLATE;
  if (!source) return;
  assert.ok(path.isAbsolute(source));
  const bytes = await fs.readFile(source), project = parseProject(JSON.parse(bytes.toString('utf8'))).project;
  const digest = (value: Buffer) => createHash('sha256').update(value).digest('hex');
  project.assets = project.assets.map(asset => {
    const files = Object.fromEntries(assetFiles(asset).map(relative => [relative, assetSourcePath(path.dirname(source), asset, relative)]));
    return { ...asset, externalPath: files[asset.path], externalFiles: files };
  });
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  const isolated = path.join(fixture, 'actual-template.vns.json');
  await fs.writeFile(isolated, JSON.stringify(project));
  await quit(); await launch(isolated, project.name);
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  for (const slot of ['main', 'say'] as const) {
    await page.getByLabel('设计页面', { exact: true }).selectOption(slot);
    const image = project.ui.components.find(component => component.page === slot && component.kind === 'image' && component.objectId && component.assetId);
    assert.ok(image?.objectId);
    await page.locator(`[data-hierarchy-id="${image.objectId}"] .ui-hierarchy-caption`).click();
    const card = page.locator(`[data-ui-object-component="${image.id}"]`);
    await expect(card.locator('.ui-group-title').first()).toHaveText('图像');
    await expect(page.locator(`.ui-canvas [data-component-id="${image.id}"] svg[data-ui-image-source]`)).toBeVisible();
    await shot('actual-template-' + slot);
  }
  assert.equal(digest(await fs.readFile(source)), digest(bytes));
  report.evidence.actualTemplate = { source, sourceUnchangedDuringAcceptance: true, sha256: digest(bytes) };
  report.checks.push('实际哀鸿模板隔离副本的标题和对白使用图像组件，素材预览正常，原模板在验收中未改');
}
try {
  await launch(); await textChecks(); if (!baseline) { await imageChecks(); await templateChecks(); }
  assert.deepEqual(report.errors, []); report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.errors.push(error instanceof Error ? error.stack ?? error.message : String(error));
  if (page! && !page.isClosed()) await shot('failure').catch(() => undefined);
  process.exitCode = 1;
} finally {
  try { await quit(); report.cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']); }
  catch (error) { report.status = 'failed'; report.errors.push(String(error)); process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output); console.log(JSON.stringify(report, null, 2));
}
