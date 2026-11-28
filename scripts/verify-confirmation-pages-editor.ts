import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { projectSchema, type Project } from '../src/core/model';
import { confirmationPageInterface, defaultConfirmationPageId, systemConfirmationKeys } from '../src/core/ui-confirmation';
import { confirmationParts, createConfirmationFixture, writeConfirmationFixture, type ConfirmationFixture } from './lib/confirmation-pages-fixture';
import { addActivityFixture, type ActivityFixture } from './lib/confirmation-activity-fixture';
import { addConfirmationReferenceFixture } from './lib/confirmation-reference-fixture';
import { verifyConfirmationInterfaceValueEditors } from './lib/confirmation-interface-editor-case';
import { launchDesktopFixture, installedExecutable } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { fitBlueprintCanvas, setBlueprintOption } from './lib/blueprint-canvas';
import { openUiObjectPalette, openUiPageOptions, openUiPageSettings } from './lib/ui-design-controls';
import { openDisclosureAncestors } from './lib/ui-disclosures';

if (installedExecutable) throw new Error('只能使用本轮构建的开发版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url))), family = path.join(root, 'artifacts/confirmation-pages-2026-11-28/editor');
assert.equal(path.resolve('.').toLowerCase(), root.toLowerCase());
await fs.mkdir(family, { recursive: true }); assert.equal((await fs.realpath(family)).toLowerCase(), family.toLowerCase());
const output = await fs.mkdtemp(path.join(family, 'run-')), fixture = path.join(output, 'fixture'), profile = path.join(output, 'profile');
const file = path.join(fixture, 'project.vns.json');
const isolation = { VNS_CONTENT_ROOT: path.join(profile, 'content'), APPDATA: path.join(profile, 'appdata'), LOCALAPPDATA: path.join(profile, 'local'), TEMP: path.join(profile, 'temp'), TMP: path.join(profile, 'temp') };
const previous = Object.fromEntries(Object.keys(isolation).map(key => [key, process.env[key]]));
const checks: { name: string; milliseconds: number }[] = [], screenshots: string[] = [], issues = new Set<string>(), processes: { pid?: number; exit: number | null; signal: string | null }[] = [];
const evidence: Record<string, unknown> = {}, report: Record<string, unknown> = { status: 'running', checks, screenshots, processes, evidence };
let phase = '创建夹具', app: ElectronApplication | undefined, page!: Page, data: ConfirmationFixture, activity: ActivityFixture, createdId = '';
let reference: ReturnType<typeof addConfirmationReferenceFixture>;
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const inspector = () => page.locator('.ui-inspector:visible');
const measurePanel = () => page.locator('.ui-inspector-shell .inspector-scroll:visible').evaluate(element => ({ width: element.clientWidth, scroll: element.scrollWidth }));
const read = async (): Promise<Project> => projectSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
const fail = (error: unknown) => error instanceof Error ? error.stack ?? error.message : String(error);
const graphNode = (id: string) => page.locator(`.blueprint-workspace .react-flow__node[data-id="${id}"]`);
const graphInspector = () => page.locator('.blueprint-properties:visible');

async function settle() {
  await page.evaluate(async () => { await document.fonts.ready; await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });
}
async function shot(name: string) {
  await settle(); await page.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled', caret: 'hide', scale: 'css' }); screenshots.push(name + '.png');
}
async function check(name: string, run: () => Promise<void>) { phase = name; const start = Date.now(); await run(); checks.push({ name, milliseconds: Date.now() - start }); }
async function size(width: number) {
  const window = await app!.browserWindow(page);
  await window.evaluate((window, target) => { if (window.isMinimized()) window.restore(); if (window.isMaximized()) window.unmaximize(); window.setContentSize(target, 900); window.focus(); }, width);
  await expect.poll(() => page.evaluate(target => Math.abs(innerWidth - target), width)).toBeLessThanOrEqual(2); await settle();
}
async function launch() {
  app = await launchDesktopFixture({ root, projectFile: file, profile, devUrl: '' }); page = await app.firstWindow(); page.setDefaultTimeout(12_000);
  await page.evaluate('globalThis.__name = value => value');
  page.context().on('weberror', event => issues.add(event.error().message));
  page.context().on('console', event => { if (event.type() === 'error') issues.add(event.text()); });
  for (const error of await page.pageErrors()) issues.add(error.message);
  for (const event of await page.consoleMessages()) if (event.type() === 'error') issues.add(event.text());
  await expect(page.locator('.project-title strong')).toHaveText(data.project.name, { timeout: 45_000 });
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
  await size(1440); await design('messageBox');
}
async function quit() {
  if (!app) return;
  const owned = app, child = owned.process();
  try {
    await owned.evaluate(({ BrowserWindow }) => { setImmediate(() => { for (const window of BrowserWindow.getAllWindows()) window.close(); }); });
    await expect.poll(() => child.exitCode, { timeout: 20_000 }).toBe(0); assert.equal(child.signalCode, null);
  } finally {
    if (child.exitCode === null && child.signalCode === null) await owned.close();
    processes.push({ pid: child.pid, exit: child.exitCode, signal: child.signalCode });
    if (child.exitCode !== null || child.signalCode !== null) app = undefined;
  }
}
async function design(id: string) {
  await page.locator('[data-workspace-tab="ui"]').click(); await button(page.getByLabel('界面编辑模式', { exact: true }), '设计').click();
  await page.getByLabel('设计页面', { exact: true }).selectOption(id.startsWith('ui:') ? id.slice(3) : id);
}
async function selectRoot(id: string) {
  const row = page.getByRole('tree', { name: '界面对象树', exact: true }).locator(`[data-hierarchy-id="${id}"]`);
  await row.locator('.ui-hierarchy-caption').click(); await expect(row).toHaveAttribute('aria-selected', 'true');
  const tab = page.getByRole('tab', { name: '对象设置', exact: true }); if (await tab.count() && await tab.getAttribute('aria-selected') !== 'true') await tab.click();
  await expect(inspector()).toHaveAttribute('data-ui-object-root', 'true');
}
const hierarchyState = (id: string, property: 'active' | 'visible') => page.locator(`[data-hierarchy-id="${id}"] [data-ui-hierarchy-state="${property}"]`);
async function moreSetting(name: string) {
  await inspector().locator('summary[aria-label="更多设置"]').click();
  await inspector().getByRole('menu', { name: '更多设置', exact: true }).getByRole('menuitem', { name, exact: true }).click();
}
async function checkBoundActiveSource() {
  const options = inspector().getByRole('group', { name: '对象状态', exact: true });
  if (!await options.count()) await moreSetting('对象状态与关联');
  await expect(options.getByRole('checkbox', { name: '启用对象', exact: true })).toHaveCount(0);
  await expect(options.getByLabel('启用对象控制来源', { exact: true })).toContainText('站房设备启用');
}
async function treeState(id: string, active: boolean, visible: boolean, inherited = false) {
  const row = page.locator(`[data-hierarchy-id="${id}"]`);
  await expect(row).toHaveAttribute('data-game-active', String(active)); await expect(row).toHaveAttribute('data-game-visible', String(visible));
  const label = row.locator('.ui-hierarchy-game-state');
  if (!active || !visible) await expect(label).toHaveText((!active ? inherited ? '上级已停用' : '已停用' : inherited ? '随上级隐藏' : '游戏隐藏') + ' ·');
  else await expect(label).toHaveCount(0);
  return row;
}
async function open(section: Locator) {
  await expect(section).toHaveCount(1); await openDisclosureAncestors(section);
  if (await section.getAttribute('open') === null) await section.locator(':scope > summary').click();
  await expect(section).toHaveJSProperty('open', true);
}
async function save(ui = true) {
  if (ui) { const action = button(page, '保存界面'); if (await action.isEnabled()) await action.click(); await expect(action).toBeDisabled(); }
  const action = button(page, '保存工程'); if (await action.isEnabled()) await action.click();
  await expect(page.locator('.dirty-dot')).toHaveCount(0); return await read();
}
async function switchPreview(value: 'say' | 'main' | 'save' | 'transparent' | 'long' | 'short') {
  const group = page.getByRole('group', { name: '弹窗叠层预览', exact: true });
  const selector = group.getByLabel(value === 'short' || value === 'long' ? '样例文案' : '底层参考画面', { exact: true });
  await selector.selectOption(value); await expect(selector).toHaveValue(value); await settle();
}
async function historyState() {
  return Promise.all(['撤销', '重做'].map(async label => {
    const action = button(page, label); await expect(action).toHaveCount(1);
    return { label, enabled: await action.isEnabled(), title: await action.getAttribute('title') };
  }));
}
async function narrow() {
  const divider = page.getByRole('separator', { name: '调整右侧面板宽度', exact: true });
  for (let step = 0; step < 12 && Number(await divider.getAttribute('aria-valuenow')) > 15; step++) await divider.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '15');
  let low = 1150, high = 1600;
  for (let step = 0; step < 12 && low <= high; step++) {
    const width = Math.floor((low + high) / 2); await size(width); const panel = await measurePanel();
    if (panel.width === 199) { assert.equal(panel.scroll, 199, '199px 宽面板有横向溢出'); return { window: width, ...panel }; }
    if (panel.width < 199) low = width + 1; else high = width - 1;
  }
  throw new Error('未能用真实窗口和分栏器测得 199px 属性区：' + JSON.stringify(await measurePanel()));
}
async function wide() { await size(1440); await page.getByRole('separator', { name: '调整右侧面板宽度', exact: true }).press('Home'); }
async function selectNode(id: string) {
  await fitBlueprintCanvas(page); await graphNode(id).locator('.graph-node-title strong').click();
  await button(graphInspector(), '节点参数').click();
}
async function arrangeGraph() {
  await button(page, '自动排列蓝图').click();
  await expect(page.getByText(`已自动排列「${data.editorGraph.name}」，可撤销；尚未保存工程。`, { exact: true })).toBeVisible();
  await expect(button(page, '自动排列蓝图')).toBeEnabled(); await fitBlueprintCanvas(page);
  const boxes = await page.locator('.blueprint-workspace .react-flow__node').evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect(); return { id: node.getAttribute('data-id'), left: box.left, right: box.right, top: box.top, bottom: box.bottom };
  }));
  for (const [index, first] of boxes.entries()) for (const second of boxes.slice(index + 1))
    assert.ok(first.right <= second.left || second.right <= first.left || first.bottom <= second.top || second.bottom <= first.top, `蓝图卡片重叠：${first.id} / ${second.id}`);
}

try {
  for (const [key, value] of Object.entries(isolation)) { await fs.mkdir(value, { recursive: true }); process.env[key] = value; }
  data = createConfirmationFixture(); activity = addActivityFixture(data.project); reference = addConfirmationReferenceFixture(data.project, activity); await writeConfirmationFixture(fixture, data.project); await launch();
  await check('默认确认框：实际对象树、窗口内联控制器、图像与按钮三组件', async () => {
    const parts = data.standard;
    await expect(page.locator('.ui-canvas.page-messageBox')).toBeVisible(); await expect(page.locator('.ui-confirmation-native')).toHaveCount(0);
    const palette = await openUiObjectPalette(page);
    await expect(palette.locator('[data-ui-create-empty]')).toBeVisible(); await expect(button(palette, '创建确认框布局')).toHaveCount(0);
    await page.keyboard.press('Escape'); await expect(palette).toBeHidden();
    await selectRoot(parts.window.id); await open(inspector().locator('[data-ui-inspector-group="page-controller"]'));
    await expect(inspector().locator(`[data-ui-page-controller="${parts.window.id}"]`)).toBeVisible();
    await expect(inspector().locator(`[data-ui-object-component="${parts.windowImage.id}"] .ui-group-title`).first()).toHaveText('图像');
    const snapshot = confirmationParts((await read()).ui.components.filter(item => item.page === 'messageBox'));
    assert.deepEqual(new Set(snapshot.window.controller!.routes.map(route => route.targetId)), new Set([parts.message.id, parts.yesClick.id, parts.noClick.id]));
    await inspector().locator(`[data-ui-page-controller="${parts.window.id}"]`).scrollIntoViewIfNeeded();
    await shot('01-inline-window-controller');
  });
  await check('纯预览：实际对话、标题、存读档、棋盘底图及长短文本不改工程', async () => {
    const bytes = await fs.readFile(file), history = await historyState(), canvas = page.locator('.ui-canvas.page-messageBox');
    assert.ok(history.every(item => !item.enabled), '干净工程不应存在草稿历史');
    for (const value of ['say', 'main', 'save', 'transparent'] as const) {
      await switchPreview(value);
      if (value === 'transparent') await expect(canvas.locator('[data-reference-page]')).toHaveCount(0);
      else { const rendered = canvas.locator(`[data-reference-page="${value}"]`); await expect(rendered).toBeVisible(); await expect(rendered).toHaveAttribute('aria-hidden', 'true'); await expect(rendered).toHaveJSProperty('inert', true); await expect(rendered.locator('.ui-component').first()).toBeVisible(); }
      if (value === 'main' || value === 'transparent') await shot(`02-reference-${value}`);
    }
    await switchPreview('long'); await expect(canvas).toContainText('尚未保存的进度'); await shot('03-long-message');
    await switchPreview('short'); await expect(canvas).toContainText('确定要继续吗？');
    assert.deepEqual(await historyState(), history); evidence.previewHistory = history;
    await expect(button(page, '保存界面')).toBeDisabled(); assert.ok(bytes.equals(await fs.readFile(file))); await expect(page.locator('.dirty-dot')).toHaveCount(0);
  });
  await check('系统设置：六项独立路由、取消开关、旧背景不显示', async () => {
    const settings = await openUiPageSettings(page, '系统确认项与提示语');
    await expect(settings.getByLabel('页面背景底色', { exact: true })).toHaveCount(0); await expect(settings.getByLabel('页面背景不透明度', { exact: true })).toHaveCount(0);
    assert.deepEqual(await settings.locator('[data-confirm-route]').evaluateAll(rows => rows.map(row => row.getAttribute('data-confirm-route'))), [...systemConfirmationKeys]);
    const row = settings.locator('[data-confirm-route="quit"]'); await open(row);
    const picker = row.getByLabel('退出游戏确认框页面', { exact: true }); await expect(picker).toHaveValue(data.danger.id);
    await expect(picker.locator(`option[value="${data.ordinary.id}"]`)).toHaveCount(0);
    await picker.selectOption(data.purchase.id); await row.getByLabel('退出游戏提示文字', { exact: true }).fill('确定退出港口吗？');
    await row.getByLabel('退出游戏前询问', { exact: true }).uncheck(); await expect(picker).toHaveCount(0); await row.getByLabel('退出游戏前询问', { exact: true }).check();
    const loadRoute = settings.locator('[data-confirm-route="loadSave"]'); await open(loadRoute);
    const askLoad = loadRoute.getByRole('checkbox', { name: '读取存档前询问', exact: true }); await expect(askLoad).toBeChecked(); await askLoad.uncheck();
    assert.equal((await save()).ui.confirmation?.routes?.loadSave?.enabled, false); await askLoad.check();
    await settings.getByLabel('点击遮罩取消', { exact: true }).uncheck(); await expect(settings.getByLabel('ESC / 右键取消', { exact: true })).toBeChecked();
    const saved = await save(); assert.equal(saved.ui.confirmation?.routes?.quit?.pageId, data.purchase.id); assert.equal(saved.ui.confirmation?.routes?.quit?.message, '确定退出港口吗？');
    assert.strictEqual(saved.ui.confirmation?.routes?.loadSave?.enabled, true);
    assert.notEqual(saved.ui.confirmation?.cancelOnBackdrop, true); assert.deepEqual(saved.ui.confirmation?.routes?.loadSave, data.project.ui.confirmation?.routes?.loadSave); await shot('04-system-routes');
  });
  await check('参考底层按真实接线显示演出；只供写档的列表不能替代读档槽', async () => {
    const referencePage = (id: string) => page.locator(`.ui-canvas.page-messageBox [data-reference-page="${id}"]`);
    await switchPreview('say'); const say = referencePage('say'); await expect(say).toBeVisible();
    await expect(say.locator('[data-reference-layer="stage"], [data-stage-display-surface]')).toHaveCount(0);
    await expect(say.locator(`[data-reference-component="${reference.display.id}"]`)).toHaveCount(0); await shot('04a-hidden-stage-no-fallback');
    await design('say'); await selectRoot(reference.frame.id);
    const monitor = hierarchyState(reference.frame.id, 'visible'); await expect(monitor).toHaveAttribute('aria-pressed', 'false');
    await monitor.click(); await expect(monitor).toHaveAttribute('aria-pressed', 'true'); await save();
    await design('messageBox'); await switchPreview('say'); const viewport = say.locator(`[data-stage-display-surface="${reference.display.id}"]`);
    await expect(viewport).toBeVisible(); await expect(say.locator('[data-reference-layer="stage"]')).toHaveCount(0);
    const surface = await viewport.boundingBox(), pageBounds = await say.boundingBox(); assert.ok(surface && pageBounds);
    assert.ok(Math.abs(surface.width / pageBounds.width - .32) < .02 && Math.abs(surface.height / pageBounds.height - .38) < .02);
    await switchPreview('save'); const load = referencePage('save'); await expect(load.locator('[data-reference-layer="native"] .saveSlots .ui-collection-preview-item').first()).toBeVisible();
    await expect(load.locator('[data-reference-layer="native"]')).toContainText('读档'); await expect(load.locator('.ui-overlay-reference-repeat')).toHaveCount(0);
    await expect(load.locator(`[data-reference-component="${reference.area.id}"]`)).toHaveCount(0); await shot('04b-native-load-with-save-only-repeat');
  });
  await check('长确认文案在外框尺寸不变时按新字号重新测量并可滚动', async () => {
    await selectRoot(data.standard.caption.id); const member = inspector().locator(`[data-ui-object-component="${data.standard.message.id}"]`);
    await open(member.locator('.ui-inline-component-card')); const field = member.getByLabel('字号', { exact: true }); await expect(field).toBeVisible();
    await switchPreview('long'); const box = page.locator(`[data-component-id="${data.standard.message.id}"] .ui-confirmation-preview-text`);
    const metrics = () => box.evaluate(element => {
      const inner = element.lastElementChild!, bounds = element.getBoundingClientRect();
      return { width: bounds.width, height: bounds.height, cssSize: parseFloat(getComputedStyle(element).fontSize), fitted: parseFloat(getComputedStyle(inner).fontSize), scroll: element.scrollHeight, client: element.clientHeight, text: inner.textContent };
    });
    const original = await field.inputValue(); await field.fill('16'); await field.press('Tab'); await settle(); const small = await metrics();
    await field.fill('80'); await field.press('Tab'); await expect.poll(async () => (await metrics()).fitted).toBeGreaterThan(small.fitted * 1.75);
    const large = await metrics(); assert.ok(large.cssSize > small.cssSize * 3 && large.fitted < large.cssSize && large.scroll > large.client + 1);
    assert.ok(Math.abs(large.width - small.width) < 1 && Math.abs(large.height - small.height) < 1); assert.equal(large.text, small.text);
    evidence.sameBoxTextFit = { small, large }; await box.hover(); await page.mouse.wheel(0, 300); await expect.poll(() => box.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await shot('04c-same-box-font-scroll'); await button(member, '恢复字号').click(); await expect(field).toHaveValue(original); await switchPreview('short'); await save();
  });
  await check('固定基础输入输出、可扩展字段与必填缺省警告', async () => {
    const settings = await openUiPageSettings(page, '输入与结果');
    for (const [id, direction, name] of [['message', 'inputs', '提示文字'], ['confirmed', 'outputs', '是否确认']]) {
      const list = settings.locator(`[data-page-parameter-direction="${direction}"]`);
      await list.locator(`[data-page-parameter-id="${id}"] .blueprint-member-select`).click();
      await expect(list.locator(`[data-page-parameter-details-id="${id}"]`)).toContainText('系统固定');
      await expect(list.getByLabel('删除页面参数 ' + name, { exact: true })).toHaveCount(0);
    }
    const list = settings.locator('[data-page-parameter-direction="inputs"]'); await button(list, '新增').click();
    const form = list.getByRole('form', { name: '创建页面参数', exact: true }); await form.getByLabel('页面参数名称', { exact: true }).fill('售票处备注');
    const required = form.getByLabel('页面参数必填', { exact: true }); await openDisclosureAncestors(required); await required.check();
    const useDefault = form.locator('input[aria-label*="默认值"][type=checkbox]'); await useDefault.uncheck();
    await expect(form.getByRole('alert')).toContainText(/默认值|可选/); await expect(button(form, '创建参数')).toBeDisabled();
    await useDefault.check(); await button(form, '创建参数').click();
    const saved = await save(); assert.ok(confirmationPageInterface(saved).inputs.find(parameter => parameter.name === '售票处备注' && parameter.required && parameter.defaultValue === '')); await shot('05-fixed-and-extended-contract');
  });
  await check('一键新建确认框，自动获得叠加打开方式与完整可编辑结构', async () => {
    const before = new Set((await read()).ui.customPages.map(item => item.id)); const menu = await openUiPageOptions(page);
    await button(menu, '确认框（叠加弹窗）').click();
    const saved = await save(), created = saved.ui.customPages.find(item => !before.has(item.id)); assert.ok(created); createdId = created.id;
    const parts = confirmationParts(created.components); assert.deepEqual([created.opening?.presentation, created.opening?.wait, created.opening?.input, created.opening?.closeOnEscape], ['overlay', true, 'block', true]);
    assert.ok(saved.ui.pageInterfaces?.[created.id]?.inputs.some(parameter => parameter.id === 'message' && parameter.dataType === 'string'));
    await expect(page.locator(`[data-hierarchy-id="${parts.window.id}"]`)).toHaveAttribute('aria-selected', 'true');
    await selectRoot(parts.window.id); await open(inspector().locator('[data-ui-inspector-group="page-controller"]'));
    await expect(inspector().locator(`[data-ui-page-controller="${parts.window.id}"]`)).toBeVisible(); await switchPreview('main');
    await expect(page.locator('.ui-canvas [data-reference-page="main"]')).toBeVisible(); await shot('06-created-overlay');
  });
  await check('系统页实际创建界面变换输入与开关输出，保存零值和按需覆盖项', async () => {
    evidence.interfaceEditors = await verifyConfirmationInterfaceValueEditors(page, save, shot);
  });
  await check('窗口整卡解除再关联，实测 199px，无横向溢出', async () => {
    await design(data.purchase.id); await selectRoot(data.purchase.window.id);
    const link = inspector().locator('[data-ui-transform-link]'), layout = link.locator('[data-ui-inspector-group="layout"]'); await open(layout);
    const source = link.getByRole('note', { name: '界面变换来源', exact: true }), menu = page.getByRole('menu', { name: '界面变换关联菜单', exact: true });
    await expect(source).toHaveText('页面输入：窗口变换'); await source.click({ button: 'right' });
    await menu.getByRole('menuitem', { name: '解除界面变换关联', exact: true }).click(); await expect(source).toHaveCount(0);
    const find = (project: Project) => project.ui.customPages.find(item => item.id === data.purchase.id)!.components.find(item => item.id === data.purchase.window.id)!;
    const unlinked = find(await save()); assert.equal(unlinked.transformInput, undefined); assert.deepEqual(unlinked.layout, data.purchase.window.layout);
    await layout.locator(':scope > summary').click({ button: 'right' }); await menu.getByRole('menuitem', { name: '关联界面变换：窗口变换', exact: true }).click();
    await expect(source).toContainText('窗口变换'); evidence.narrowTransform = await narrow(); await source.scrollIntoViewIfNeeded(); await shot('07-transform-199px');
    const rebound = find(await save()); assert.deepEqual(rebound.transformInput, data.purchase.window.transformInput); assert.deepEqual(rebound.propertyControls, unlinked.propertyControls); await wide();
  });
  await check('点击内联卡：从默认关闭启用、切换弹窗与条件展开的变换表单', async () => {
    await design('say'); await selectRoot(data.graphButton.root.id);
    const card = inspector().locator(`[data-ui-object-component="${data.graphButton.click.id}"]`); await open(card.locator('.ui-inline-component-card'));
    await open(card.locator(`[data-ui-inspector-group="confirm-before-click-${data.graphButton.click.id}"]`));
    const form = card.locator('[data-ui-confirm-before-click]'); const enable = form.getByLabel('启用执行前二次确认', { exact: true }); await expect(enable).not.toBeChecked(); await enable.check();
    const picker = form.getByLabel('确认框页面', { exact: true }); await expect(picker).toHaveValue(defaultConfirmationPageId);
    await expect(picker.locator(`option[value="${data.ordinary.id}"]`)).toHaveCount(0); await expect(picker.locator(`option[value="${createdId}"]`)).toHaveCount(1);
    await picker.selectOption(data.purchase.id); await form.getByLabel('提示文字', { exact: true }).fill('本次编辑器购票');
    await open(card.locator(`[data-ui-inspector-group="confirm-more-${data.graphButton.click.id}"]`));
    for (const id of ['title', 'icon', 'price', 'window_transform']) await expect(form.locator(`[data-ui-confirm-input="${id}"]`)).toBeVisible();
    await form.getByLabel('票价', { exact: true }).fill('0'); await form.getByLabel('票价', { exact: true }).press('Tab');
    const transform = form.locator('[data-ui-transform-input]'); await open(transform); const horizontal = transform.getByLabel('覆盖横向位置', { exact: true }); await horizontal.check();
    await transform.getByLabel('横向位置', { exact: true }).fill('-0.12'); await transform.getByLabel('横向位置', { exact: true }).press('Tab'); await expect(transform.getByLabel('覆盖宽度', { exact: true })).not.toBeChecked();
    evidence.narrowButton = await narrow(); await transform.scrollIntoViewIfNeeded(); await shot('08-guard-199px'); await wide();
    const saved = await save(), guarded = saved.ui.components.find(item => item.id === data.graphButton.click.id)!; assert.equal(guarded.confirmBeforeClick?.inputs?.price, 0);
    assert.deepEqual(guarded.confirmBeforeClick?.inputs?.window_transform, { x: -.12 }); assert.equal(guarded.blueprintId, data.graphButton.click.blueprintId);
    await picker.selectOption(data.danger.id); const warning = form.getByRole('alertdialog', { name: '切换确认框页面' }); await expect(warning).toBeVisible();
    await button(warning, '保留原确认框').click(); await expect(picker).toHaveValue(data.purchase.id); await picker.selectOption(data.danger.id); await button(warning, '清除并切换').click();
    await expect(form.locator('[data-ui-confirm-input="window_transform"]')).toHaveCount(0); await expect(form.getByLabel('提示文字', { exact: true })).toHaveValue('本次编辑器购票');
    assert.deepEqual((await save()).ui.components.find(item => item.id === guarded.id)?.confirmBeforeClick, { pageId: data.danger.id, inputs: { message: '本次编辑器购票' } });
  });
  await check('进出场预设与时长在各页分开保存', async () => {
    await design(data.purchase.id); const settings = await openUiPageSettings(page, '弹窗进出场动效');
    const preset = settings.getByLabel('弹窗动效预设', { exact: true }); await expect(preset).toHaveValue('scale');
    assert.deepEqual(await preset.locator('option').allTextContents(), ['无', '淡入淡出', '中心缩放弹出', '上浮滑入']); await preset.selectOption('fade');
    const duration = settings.getByLabel('弹窗动效时长', { exact: true }); await duration.fill('0.35'); await duration.press('Tab');
    const saved = await save(); assert.deepEqual(saved.ui.customPages.find(item => item.id === data.purchase.id)?.dialogMotion, { ...data.purchase.page.dialogMotion, preset: 'fade', duration: .35 });
    assert.deepEqual(saved.ui.customPages.find(item => item.id === data.danger.id)?.dialogMotion, data.danger.page.dialogMotion); await shot('09-motion');
  });
  await check('界面动画编辑器：缩放与旋转轨道同时插值，子对象实际随播放头变换', async () => {
    await design(data.danger.id); await button(page.getByLabel('界面编辑模式', { exact: true }), '事件图').click();
    await button(page.locator(`[data-ui-animation-id="${data.clip.id}"]`), data.clip.name).dblclick();
    const animation = page.locator('.ui-animation-editor'); await expect(animation).toBeVisible(); await animation.locator(`[data-animation-component="${data.stamp.id}"]`).click();
    const property = animation.getByLabel('添加轨道属性', { exact: true });
    for (const track of data.clip.tracks) { await expect(property.locator(`option[value="${track.property}"]`)).toHaveCount(1); await expect(animation.locator(`[data-animation-track="${track.id}"] .ui-animation-key`)).toHaveCount(2); }
    const member = data.danger.page.components.find(item => item.objectId === data.stamp.id && item.kind === 'image')!;
    const cursor = animation.getByLabel('动画播放头秒数', { exact: true }); await cursor.fill('0.7'); await cursor.press('Tab');
    const matrix = (id: string) => animation.locator(`[data-animation-preview="${id}"]`).evaluate(element => {
      const transform = new DOMMatrixReadOnly(getComputedStyle(element).transform);
      return { scaleX: Math.hypot(transform.a, transform.b), scaleY: Math.hypot(transform.c, transform.d), rotation: Math.atan2(transform.b, transform.a) * 180 / Math.PI };
    });
    for (const id of [data.stamp.id, member.id]) {
      await expect.poll(async () => (await matrix(id)).scaleX).toBeCloseTo(1.3, 2);
      const sample = await matrix(id); assert.ok(Math.abs(sample.scaleY - .8) < .005 && Math.abs(sample.rotation - 17.5) < .05, JSON.stringify(sample));
    }
    const caption = animation.locator(`[data-animation-preview="${data.danger.message.id}"] .ui-confirmation-preview-text > div`);
    await expect(caption).toBeVisible(); await expect(caption).toHaveText('确定要继续吗？');
    evidence.animationMidpoint = await matrix(member.id); await shot('09a-editor-keyframe-midpoint'); await button(animation, '返回事件图').click();
  });
  await check('显示确认框节点按目标同步引脚，结构化静态参数逐项覆盖', async () => {
    await page.locator('[data-workspace-tab="blueprint"]').click(); await page.getByLabel('蓝图资源', { exact: true }).selectOption('graph:' + data.editorGraph.id);
    if (!await graphInspector().isVisible()) await button(page, '展开蓝图属性').click(); await setBlueprintOption(page, '自动接线', false); await selectNode(data.editedCall.id);
    const card = graphNode(data.editedCall.id), target = graphInspector().getByLabel(data.editedCall.name + ' · 确认框页面', { exact: true });
    await expect(card.locator('[data-handleid="out_confirmed"]')).toHaveCount(1); await expect(target.locator(`option[value="${data.ordinary.id}"]`)).toHaveCount(0);
    await target.selectOption(data.purchase.id); for (const id of ['message', 'arg_title', 'arg_icon', 'arg_price', 'arg_window_transform', 'yes', 'no', 'out_remember']) await expect(card.locator(`[data-handleid="${id}"]`)).toHaveCount(1);
    await expect(card.locator('[data-handleid="out_confirmed"]')).toHaveCount(0);
    const transform = graphInspector().locator('[data-ui-transform-input]'); await open(transform); await transform.getByLabel('覆盖不透明度', { exact: true }).check();
    await transform.getByLabel('不透明度', { exact: true }).fill('0.7'); await transform.getByLabel('不透明度', { exact: true }).press('Tab');
    const model = (await save(false)).blueprints.find(item => item.id === data.editorGraph.id)!.nodes.find(item => item.id === data.editedCall.id)!;
    assert.deepEqual(model.properties.arg_window_transform, { opacity: .7 }); assert.equal(model.pins.find(pin => pin.id === 'arg_window_transform')?.dataType, 'uiTransform');
    await arrangeGraph();
    const compactSummary = card.locator('[data-ui-transform-input] > summary');
    await expect(compactSummary.locator(':scope > span')).toHaveText('变换');
    const compactSize = await compactSummary.evaluate(element => ({ height: element.getBoundingClientRect().height, line: parseFloat(getComputedStyle(element).lineHeight) }));
    assert.ok(compactSize.height < compactSize.line * 2 + 12, `蓝图变换摘要不应堆成多行：${JSON.stringify(compactSize)}`);
    assert.equal(model.pins.find(pin => pin.id === 'out_remember')?.dataType, 'boolean'); await shot('10-dynamic-pins');
  });
  await check('节点面板创建组合界面变换，新增引脚不带未选择维度', async () => {
    await button(page, '添加节点').click(); const picker = page.getByRole('dialog', { name: '添加蓝图节点', exact: true });
    await picker.getByLabel('搜索要添加的节点').fill('组合界面变换'); await picker.getByText('组合界面变换', { exact: true }).click();
    const source = (await save(false)).blueprints.find(item => item.id === data.editorGraph.id)!.nodes.find(item => item.type === 'makeUiTransform'); assert.ok(source); await selectNode(source.id);
    await graphInspector().getByLabel('提供横向缩放引脚', { exact: true }).check(); await graphInspector().getByLabel('提供旋转角度引脚', { exact: true }).check();
    const sourceCard = graphNode(source.id); for (const id of ['scaleX', 'rotation', 'result']) await expect(sourceCard.locator(`[data-handleid="${id}"]`)).toHaveCount(1);
    await expect(sourceCard.locator('[data-handleid="width"]')).toHaveCount(0); const saved = await save(false);
    const model = saved.blueprints.find(item => item.id === data.editorGraph.id)!.nodes.find(item => item.id === source.id)!;
    assert.deepEqual(model.pins.map(pin => pin.id), ['scaleX', 'rotation', 'result']); assert.equal(model.pins.at(-1)?.dataType, 'uiTransform'); await arrangeGraph(); await shot('11-make-transform');
  });
  await check('成员启用与显示分开：只关点击仍绘制图文，只关图像仍有文字与点击', async () => {
    await design(activity.page.id); await selectRoot(activity.root.id);
    const toggles = (id: string) => inspector().locator(`[data-ui-object-component="${id}"] > .ui-card-header-menu .ui-active-checkbox`);
    const painted = (id: string) => page.locator(`.ui-canvas.page-custom [data-component-id="${id}"]`);
    const root = hierarchyState(activity.root.id, 'active');
    await expect(root).toBeChecked(); await expect(root).toBeDisabled(); await checkBoundActiveSource();
    await expect(toggles(activity.click.id)).toHaveCount(0); await moreSetting('显示组件开关'); await expect(toggles(activity.click.id)).toBeChecked();
    const rootRow = await treeState(activity.root.id, true, true); await treeState(activity.idleOwner.id, false, true);
    await toggles(activity.click.id).uncheck(); await expect(painted(activity.click.id)).toHaveCount(0);
    await expect(painted(activity.image.id)).toBeVisible(); await expect(painted(activity.text.id)).toHaveText('站台开门'); await expect(painted(activity.text.id)).toBeVisible();
    await expect(painted(activity.childClick.id)).toBeVisible(); await expect(toggles(activity.music.id)).toBeChecked(); await shot('12a-click-off-draws-image-and-text');
    await toggles(activity.click.id).check(); await expect(painted(activity.click.id)).toBeVisible();
    await expect(toggles(activity.image.id)).toBeChecked(); await toggles(activity.image.id).uncheck();
    await button(page, '撤销').click(); await expect(toggles(activity.image.id)).toBeChecked();
    await button(page, '重做').click(); await expect(toggles(activity.image.id)).not.toBeChecked();
    for (const id of [activity.text.id, activity.click.id, activity.music.id]) await expect(toggles(id)).toBeChecked(); await expect(root).toBeChecked();
    await expect(painted(activity.image.id)).toHaveCount(0); await expect(painted(activity.text.id)).toBeVisible(); await expect(painted(activity.click.id)).toBeVisible(); await shot('12a-image-off-draws-text-and-input');
    const state = (project: Project, id: string) => project.ui.customPages.find(item => item.id === activity.page.id)!.components.find(item => item.id === id)!;
    const saved = await save(); assert.equal(state(saved, activity.image.id).active, false); assert.notEqual(state(saved, activity.image.id).visible, false);
    for (const id of [activity.root.id, activity.text.id, activity.click.id, activity.child.id, activity.music.id]) assert.notEqual(state(saved, id).active, false);
    await button(rootRow, '在画布隐藏 站台设备').click(); await expect(painted(activity.text.id)).toHaveCount(0); await expect(painted(activity.childClick.id)).toHaveCount(0);
    await treeState(activity.root.id, true, true); await treeState(activity.child.id, true, true);
    const editorHidden = state(await save(), activity.root.id); assert.equal(editorHidden.editor?.hidden, true); assert.notEqual(editorHidden.visible, false);
    assert.deepEqual(editorHidden.propertyControls, activity.root.propertyControls); await button(rootRow, '在画布显示 站台设备').click(); await expect(painted(activity.text.id)).toBeVisible();
    const visible = hierarchyState(activity.root.id, 'visible'); await expect(visible).toHaveAttribute('aria-pressed', 'true');
    await visible.click(); await expect(visible).toHaveAttribute('aria-pressed', 'false'); await expect(root).toBeChecked();
    for (const id of [activity.root.id, activity.text.id, activity.click.id, activity.childClick.id]) await expect(painted(id)).toHaveCount(0);
    await treeState(activity.root.id, true, false); await treeState(activity.child.id, true, false, true);
    const hidden = state(await save(), activity.root.id); assert.equal(hidden.visible, false); assert.notEqual(hidden.active, false); assert.deepEqual(hidden.propertyControls, activity.root.propertyControls);
    await visible.click(); await expect(visible).toHaveAttribute('aria-pressed', 'true'); await treeState(activity.root.id, true, true); await expect(painted(activity.childClick.id)).toBeVisible();
    await selectRoot(activity.child.id); const child = hierarchyState(activity.child.id, 'active'); await expect(child).toBeEnabled();
    await toggles(activity.childClick.id).uncheck(); await child.uncheck(); await treeState(activity.child.id, false, true); await treeState(reference.indicator.id, false, true, true);
    await expect(painted(reference.indicator.id)).toHaveCount(0); await expect(painted(activity.text.id)).toBeVisible(); await child.check(); await expect(toggles(activity.childClick.id)).not.toBeChecked();
    await treeState(activity.child.id, true, true); await treeState(reference.indicator.id, true, true); await expect(painted(reference.indicator.id)).toBeVisible(); await expect(painted(activity.childClick.id)).toHaveCount(0);
    await child.uncheck(); const inactive = await save(); assert.equal(state(inactive, activity.child.id).active, false); assert.equal(state(inactive, activity.childClick.id).active, false); assert.notEqual(state(inactive, reference.indicator.id).active, false);
    await selectRoot(activity.root.id); await expect(root).toBeDisabled(); await expect(toggles(activity.image.id)).not.toBeChecked(); await expect(painted(activity.text.id)).toBeVisible();
    evidence.narrowActivity = await narrow(); await toggles(activity.image.id).scrollIntoViewIfNeeded();
    const titles = await inspector().locator('.ui-inline-component-card > summary > .ui-group-title').evaluateAll(elements => elements.map(element => ({ text: element.textContent, width: element.clientWidth, content: element.scrollWidth, height: element.clientHeight, contentHeight: element.scrollHeight })));
    for (const title of titles) assert.ok(title.content <= title.width + 1 && title.contentHeight <= title.height + 1, `窄栏组件名称被裁切：${JSON.stringify(title)}`);
    evidence.narrowMemberTitles = titles; await shot('12a-member-activity-199px'); await wide(); assert.deepEqual(state(await save(), activity.root.id).propertyControls, activity.root.propertyControls);
  });
  await check('控制器和每个自定义实例可独立停用，重新启用不丢失接线和输入', async () => {
    const controller = inspector().getByRole('checkbox', { name: '启用页面控制器', exact: true });
    const script = (id: string) => inspector().locator(`.ui-logic-activity-shell:has(> [data-ui-inspector-group="script-behavior-${id}"]) > .ui-logic-active-control .ui-active-checkbox`);
    const live = script(activity.liveScript.id), disabled = script(activity.disabledScript.id);
    await expect(controller).toBeChecked(); await expect(live).toBeChecked(); await expect(disabled).not.toBeChecked(); await controller.uncheck();
    await expect(live).toBeChecked(); await expect(disabled).not.toBeChecked(); await disabled.check(); await live.uncheck();
    const selected = (project: Project) => project.ui.customPages.find(item => item.id === activity.page.id)!.components.find(item => item.id === activity.root.id)!;
    const saved = selected(await save()); assert.equal(saved.controller?.enabled, false); assert.deepEqual(saved.controller?.routes, activity.root.controller?.routes);
    const first = saved.scriptBehaviors?.find(item => item.id === activity.liveScript.id), other = saved.scriptBehaviors?.find(item => item.id === activity.disabledScript.id);
    assert.equal(first?.enabled, false); assert.deepEqual(first?.inputs, activity.liveScript.inputs); assert.notEqual(other?.enabled, false); assert.deepEqual(other?.inputs, activity.disabledScript.inputs);
    await controller.check(); await expect(live).not.toBeChecked(); await expect(disabled).toBeChecked(); await controller.scrollIntoViewIfNeeded(); await shot('12b-controller-script-independent');
    const reenabled = selected(await save()); assert.notEqual(reenabled.controller?.enabled, false); assert.deepEqual(reenabled.controller?.routes, saved.controller?.routes);
    assert.deepEqual(reenabled.scriptBehaviors, saved.scriptBehaviors); assert.notEqual(reenabled.active, false);
  });
  await check('正常关窗重开，角色、调用动作、系统路由、启停设置及作者新建页均保持', async () => {
    const before = await read(); await fs.writeFile(path.join(output, 'saved-project.json'), JSON.stringify(before, null, 2));
    await quit(); await launch(); await design(createdId); await expect(page.locator('.ui-canvas.page-custom')).toBeVisible();
    const after = await read(); assert.deepEqual(after.ui, before.ui); assert.deepEqual(after.blueprints, before.blueprints); assert.deepEqual(after.variables, data.project.variables);
    await shot('12-reopened'); await design(activity.page.id); await selectRoot(activity.root.id); await treeState(activity.root.id, true, true);
    await treeState(activity.idleOwner.id, false, true); await treeState(activity.child.id, false, true); await treeState(reference.indicator.id, false, true, true);
    await checkBoundActiveSource(); await shot('12c-reopened-tree-game-state');
  });
  assert.deepEqual([...issues], []); report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.phase = phase; report.error = fail(error); process.exitCode = 1;
  if (page && !page.isClosed()) { await shot('failure').catch(() => undefined); await fs.writeFile(path.join(output, 'failure-accessibility.txt'), await page.locator('body').ariaSnapshot({ timeout: 3000 }).catch(() => '无法读取页面状态')); }
} finally {
  try { await quit(); } catch (error) { report.status = 'failed'; report.closeError = fail(error); process.exitCode = 1; }
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try { if (app) throw new Error('自有进程未退出，保留 fixture 和 profile'); const cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []); }
  catch (error) { report.status = 'failed'; report.cleanupError = fail(error); process.exitCode = 1; }
  report.rendererErrors = [...issues]; await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(path.join(output, 'report.json'));
}
