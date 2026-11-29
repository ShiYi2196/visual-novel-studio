import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { projectSchema, type Project } from '../src/core/model';
import { saveProject } from '../src/desktop/project-store';
import { closeAuthorUiElectron, type AuthorUiProcess } from './lib/author-ui-desktop-fixture';
import { componentEngineEvidenceRoot, componentEngineFixture, componentEngineIds, componentEngineStage, writeComponentEngineAssets } from './lib/component-engine-fixture';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { addEngineComponentMenuFixture, checkEngineComponentMenu } from './lib/engine-component-menu-editor';
import { addEngineComponentBuiltinFixture, checkEngineComponentBuiltin } from './lib/engine-component-builtin-editor';
import { addEngineComponentLegacyFixture, checkEngineComponentLegacy } from './lib/engine-component-legacy-editor';
import { addEngineComponentDefinitionFixture, checkEngineComponentDefinition } from './lib/engine-component-definition-editor';
import { addEngineComponentStageFixture, checkEngineComponentStage } from './lib/engine-component-stage-editor';
import { checkEngineComponentScriptEditor } from './lib/engine-component-script-editor';
import { createEngineComponentPackEditorFixture, checkEngineComponentPack } from './lib/engine-component-pack-editor';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('组件架构验收只能使用本轮开发构建。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
assert.equal((await fs.realpath(process.cwd())).toLowerCase(), root.toLowerCase());
let parent = root;
for (const segment of [...componentEngineEvidenceRoot.split('/'), 'editor']) {
  const next = path.join(parent, segment);
  await fs.mkdir(next).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
  assert.equal((await fs.realpath(next)).toLowerCase(), next.toLowerCase());
  parent = next;
}
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const fixture = path.join(output, 'fixture'), file = path.join(fixture, 'project.vns.json'), profile = path.join(output, 'profile'), temp = path.join(profile, 'temp');
const isolation = { VNS_CONTENT_ROOT: path.join(profile, 'content'), APPDATA: path.join(profile, 'appdata'), LOCALAPPDATA: path.join(profile, 'local'), TEMP: temp, TMP: temp, TMPDIR: temp, VNS_TEST_TEMP_ROOT: temp };
const previous = Object.fromEntries(Object.keys(isolation).map(key => [key, process.env[key]]));
const checks: { name: string; milliseconds: number }[] = [], screenshots: string[] = [], processes: AuthorUiProcess[] = [], errors = new Set<string>();
const evidence: Record<string, unknown> = {}, report: Record<string, unknown> = { status: 'running', checks, screenshots, processes, evidence };
let phase = '建立隔离工程', app: ElectronApplication | undefined, page!: Page, project!: Project;
const failure = (error: unknown) => error instanceof Error ? error.stack ?? error.message : String(error);
const read = async (): Promise<Project> => projectSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const inspector = () => page.locator('.ui-inspector:visible');
const rightPanel = () => page.locator('.ui-inspector-shell .inspector-scroll:visible');

async function settle() {
  await page.evaluate(async () => { await document.fonts.ready; await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });
}
async function size(width: number) {
  const window = await app!.browserWindow(page);
  await window.evaluate((native, target) => { if (native.isMinimized()) native.restore(); if (native.isMaximized()) native.unmaximize(); native.setContentSize(target, 900); }, width).finally(() => window.dispose());
  await expect.poll(() => page.evaluate(target => Math.abs(innerWidth - target), width)).toBeLessThanOrEqual(2);
  await settle();
}
async function launch() {
  app = await launchDesktopFixture({ root, projectFile: file, profile, devUrl: '' });
  const child = app.process(), record: AuthorUiProcess = { pid: child.pid, normalCloseRequested: false, closeObserved: false, fallback: false };
  processes.push(record);
  child.once('close', (exitCode, signal) => Object.assign(record, { closeObserved: true, exitCode, signal }));
  await app.context().addInitScript('globalThis.__name ??= value => value');
  page = await app.firstWindow(); page.setDefaultTimeout(12_000);
  const mainWindow = await app.browserWindow(page);
  record.mainWindowId = await mainWindow.evaluate(window => window.id).finally(() => mainWindow.dispose());
  await page.evaluate('globalThis.__name ??= value => value');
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
async function design(pageId = 'ui:say') {
  await page.locator('[data-workspace-tab="ui"]').click();
  await button(page.getByLabel('界面编辑模式', { exact: true }), '设计').click();
  await page.getByLabel('设计页面', { exact: true }).selectOption(pageId.startsWith('ui:') ? pageId.slice(3) : pageId);
  await expect(inspector()).toBeVisible();
}
async function select(id: string) {
  const row = page.getByRole('tree', { name: '界面对象树', exact: true }).locator(`[data-hierarchy-id="${id}"]`);
  await row.locator('.ui-hierarchy-caption').click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  const settings = inspector().getByRole('tab').filter({ hasText: /^(对象设置|组件设置)$/ }).first();
  if (await settings.count() && await settings.getAttribute('aria-selected') !== 'true') await settings.click();
}
async function save() {
  for (const name of ['保存界面', '保存工程']) {
    const action = button(page, name);
    if (await action.count() && await action.isVisible() && await action.isEnabled()) await action.click();
  }
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  return read();
}
async function openBlueprint(id: string) {
  await save();
  await page.locator('[data-workspace-tab="blueprint"]').click();
  await page.getByLabel('蓝图资源', { exact: true }).selectOption(`graph:${id}`);
  await expect(page.getByLabel('蓝图资源', { exact: true })).toHaveValue(`graph:${id}`);
}
async function capture(name: string, target = page) {
  await target.evaluate(async () => { await document.fonts.ready; await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });
  await target.screenshot({ path: path.join(output, `${name}.png`), animations: 'disabled', caret: 'hide', scale: 'css' });
  screenshots.push(`${name}.png`);
}
async function check(name: string, run: () => Promise<void>) {
  phase = name; const started = Date.now(); await run(); checks.push({ name, milliseconds: Date.now() - started }); console.log(`通过：${name}`);
}
async function narrowTo199() {
  const divider = page.getByRole('separator', { name: '调整右侧面板宽度', exact: true });
  for (let step = 0; step < 12 && Number(await divider.getAttribute('aria-valuenow')) > 15; step++) await divider.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '15');
  let low = 1150, high = 1600;
  while (low <= high) {
    const width = Math.floor((low + high) / 2); await size(width);
    const actual = await rightPanel().evaluate(element => element.clientWidth);
    if (actual === 199) return width;
    if (actual < 199) low = width + 1; else high = width - 1;
  }
  throw new Error('真实窗口与分栏器没有得到 199px 属性栏。');
}
async function restoreWidth() {
  await size(1440);
  const divider = page.getByRole('separator', { name: '调整右侧面板宽度', exact: true });
  if (await divider.isVisible()) await divider.press('Home');
}
async function openGroup(group: Locator) {
  await expect(group).toHaveCount(1); await openDisclosureAncestors(group);
  if (await group.getAttribute('open') === null) await group.locator(':scope > summary').click();
  await expect(group).toHaveJSProperty('open', true);
}
async function theme(id: 'codexDark' | 'codexLight') {
  const label = { 'codexDark': '深色', codexLight: '浅色' }[id];
  await button(page, '作品设置').click();
  const settings = page.getByRole('dialog', { name: '作品设置', exact: true });
  await button(settings, '编辑器外观').click();
  await settings.getByRole('group', { name: '编辑器配色' }).getByRole('button', { name: new RegExp('^' + label) }).click();
  await expect(page.locator('html')).toHaveAttribute('data-editor-theme', id);
  await button(settings, '关闭作品设置').click(); await settle();
}

try {
  Object.assign(process.env, isolation);
  await Promise.all([fixture, ...Object.values(isolation)].map(directory => fs.mkdir(directory, { recursive: true })));
  const data = componentEngineFixture(); project = data.project;
  const menu = addEngineComponentMenuFixture(project), builtin = addEngineComponentBuiltinFixture(project);
  const legacy = addEngineComponentLegacyFixture(project), definition = addEngineComponentDefinitionFixture(project), stage = addEngineComponentStageFixture(project);
  const before = createBlueprintGraph('ui', '兼容入口 · 点击前检查');
  before.uiPageId = 'ui:say';
  project.blueprints.push(before); data.eventButton.events = { beforeClick: before.id };
  await writeComponentEngineAssets(project, fixture);
  project = (await saveProject(file, project)).project;
  const pack = await createEngineComponentPackEditorFixture(root, fixture);
  await fs.writeFile(path.join(output, 'initial-project.json'), JSON.stringify(project, null, 2));
  await launch(); await design();
  const controls = { design, select, save, capture, openBlueprint, narrowTo199 };
  await check('独立预演窗口：双倒计时互不干扰，十二格蓝图赋值与消息保持一致', async () => {
    const saved = await read(), preview = await openUiPreviewWindow(app!, page);
    const drawn = (id: string) => preview.locator(`[data-preview-component="${id}"]`);
    await preview.getByRole('checkbox', { name: '按时间预演', exact: true }).check();
    await expect(drawn(data.shortLabel.id)).toHaveText('4'); await expect(drawn(data.longLabel.id)).toHaveText('7');
    await expect(drawn(data.continueButton.id)).toHaveAttribute('aria-disabled', 'true');
    for (const slot of data.inventoryRoots) {
      await expect(drawn(slot.quantity.id).locator('.ui-text-content')).toHaveText(String(slot.count));
      await expect(drawn(slot.art.id).locator('img').first()).toBeVisible();
    }
    for (const [target, label] of [[data.inventoryRoots[0].art.id, 'IMAGE'], [data.inventoryRoots[0].quantity.id, 'TEXT'], [data.inventoryRoots[0].trigger.id, 'BUTTON']] as const) {
      await expect(drawn(target).locator('[data-ui-builtin-overlay]')).toContainText(label);
    }
    await capture('component-preview-initial-twelve-slots', preview);
    for (let index = 0; index < 4; index++) await preview.getByRole('button', { name: '推进 1 秒', exact: true }).click();
    await expect(drawn(data.shortLabel.id)).toHaveText('0'); await expect(drawn(data.longLabel.id)).toHaveText('3');
    await expect(drawn(data.continueButton.id)).toHaveAttribute('aria-disabled', 'false');
    await capture('component-preview-independent-countdowns', preview);
    await drawn(data.inventoryRoots[11].trigger.id).click();
    await expect(drawn(data.eventLabel.id)).toHaveText('message:12');
    await capture('component-preview-inventory-message', preview);
    await preview.getByRole('button', { name: '恢复测试值', exact: true }).click();
    await expect(drawn(data.shortLabel.id)).toHaveText('4'); await expect(drawn(data.longLabel.id)).toHaveText('7');
    await expect(drawn(data.continueButton.id)).toHaveAttribute('aria-disabled', 'true');
    await expect(preview.getByText(/^预演不完整；/)).toHaveCount(0);
    assert.deepEqual(await read(), saved);
    await preview.getByRole('button', { name: '关闭预览', exact: true }).click();
    await expect.poll(() => preview.isClosed()).toBe(true);
    evidence.preview = { short: [4, 0], long: [7, 3], itemCount: 12, selectedQuantity: 12, savedUnchanged: true };
  });
  await check('唯一添加组件入口：分组、说明搜索、键盘操作、字段置顶与窄栏', async () => {
    await checkEngineComponentMenu(page, { ...menu, ...controls });
    await save(); await restoreWidth();
  });
  await check('内置描述组件：添加、字段编辑、画布、预制体公开与撤销', async () => {
    await design(); await checkEngineComponentBuiltin(page, { ...builtin, ...controls });
    await save(); await restoreWidth();
  });
  await check('旧逻辑：对象根、成员及独立控件入口，安全转换、拒绝和单步撤销', async () => {
    await design(); await checkEngineComponentLegacy(page, { ...legacy, ...controls });
    await save(); await design(); await restoreWidth();
  });
  await check('组件定义：丰富字段、多事件、私有状态、消息与能力可实际编辑', async () => {
    await checkEngineComponentDefinition(page, { ...definition, ...controls });
    await save(); await design(); await restoreWidth();
  });
  await check('点击执行顺序与旧事件说明一致，组件与事件分别打开正确编辑器', async () => {
    await design(); await select(data.eventButton.objectId!);
    const order = inspector().locator('[data-ui-inspector-group="interaction-click-order"]');
    await openGroup(order);
    const sources = await order.locator('li[data-click-source]').evaluateAll(items => items.map(item => item.getAttribute('data-click-source')));
    assert.ok(sources.indexOf('component') >= 0 && sources.indexOf('component') < sources.indexOf('beforeClick'), JSON.stringify(sources));
    await capture('click-order-components-before-legacy');
    await order.locator('[data-click-source="component"] button').first().click();
    await expect(page.getByLabel('蓝图资源', { exact: true })).toHaveValue(`graph:${data.graphs.eventMatrix.id}`);
    await design(); await select(data.eventButton.objectId!); await openGroup(order);
    await order.locator('[data-click-source="beforeClick"] button').click();
    await expect(page.locator('.ui-event-workspace')).toBeVisible();
    await capture('click-order-opens-page-event');
    evidence.clickOrder = sources;
  });
  await check('脚本实现：实际新建、语法高亮、行号、接口应用与准确错误列', async () => {
    await save(); await page.locator('[data-workspace-tab="blueprint"]').click();
    await page.getByLabel('新建组件或脚本', { exact: true }).selectOption('script');
    await checkEngineComponentScriptEditor(page, capture);
    const saved = await save();
    const graphId = (await page.getByLabel('蓝图资源', { exact: true }).inputValue()).slice('graph:'.length);
    const graph = saved.blueprints.find(item => item.id === graphId);
    assert.ok(graph); assert.equal(graph.script?.version, 2); assert.equal(graph.componentDefinition?.version, 2);
    evidence.createdScript = graphId;
  });
  await check('舞台对象试点：作者入口、只读大纲、挂载字段、热区与节点', async () => {
    await checkEngineComponentStage(page, { ...stage, ...controls, app: app! });
    await save(); await design(); await restoreWidth();
  });
  await check('舞台实时预演：读取、动画、移动后热区与页面消息，结束恢复原位', async () => {
    await design(componentEngineIds.stagePage);
    const saved = await save(), preview = await openUiPreviewWindow(app!, page);
    const drawn = (id: string) => preview.locator(`[data-preview-component="${id}"]`);
    const actor = preview.locator('[data-stage-character="qa_stage_character"]');
    await preview.getByLabel('舞台玩法预演', { exact: true }).selectOption(componentEngineIds.stageMinigame);
    await preview.getByLabel('舞台参考段落', { exact: true }).selectOption(componentEngineIds.mainPassage);
    await preview.getByLabel('舞台参考台词', { exact: true }).selectOption(componentEngineIds.secondLine);
    await expect(actor).toBeVisible();
    await drawn(data.stageRead.id).click();
    await expect(drawn(data.stagePosition.id)).toHaveText('舞台横向位置: 0.5');
    const hotspot = preview.locator(`[data-stage-hotspot="${data.stageObjectId}"]`);
    const initialBox = await hotspot.boundingBox(); assert.ok(initialBox);
    await drawn(data.stageMove.id).click();
    await preview.getByRole('button', { name: '推进 1 秒', exact: true }).click();
    await preview.getByRole('button', { name: '推进 1 秒', exact: true }).click();
    const movedBox = await hotspot.boundingBox(); assert.ok(movedBox && movedBox.x > initialBox.x + 20);
    await expect.poll(() => actor.evaluate(element => Number.parseFloat((element as HTMLElement).style.left))).toBeCloseTo(componentEngineStage.moved.x * 100, 4);
    await drawn(data.stageRead.id).click();
    await expect(drawn(data.stagePosition.id)).toHaveText('舞台横向位置: 0.74');
    await hotspot.click();
    for (let step = 0; step < 3; step++) await preview.getByRole('button', { name: '推进 0.1 秒', exact: true }).click();
    await expect(drawn(data.stageStatus.id)).toHaveText('收到热区消息');
    await expect(drawn(data.stageSuccess.id)).toHaveAttribute('aria-disabled', 'false');
    await capture('stage-preview-animation-and-message', preview);
    await drawn(data.stageSuccess.id).click();
    await expect(preview.getByLabel('舞台玩法预演结果', { exact: true })).toContainText('成功');
    await expect(hotspot).toHaveCount(0);
    await expect.poll(() => actor.evaluate(element => Number.parseFloat((element as HTMLElement).style.left))).toBeCloseTo(componentEngineStage.original.x * 100, 4);
    await expect(preview.getByText(/^预演不完整；/)).toHaveCount(0);
    await capture('stage-preview-finished-restored', preview);
    await preview.getByRole('button', { name: '恢复测试值', exact: true }).click();
    await expect(hotspot).toHaveCount(1);
    await expect(drawn(data.stageSuccess.id)).toHaveAttribute('aria-disabled', 'true');
    await preview.getByRole('button', { name: '关闭预览', exact: true }).click();
    await expect.poll(() => preview.isClosed()).toBe(true);
    assert.deepEqual(await read(), saved);
    await design();
  });
  await check('组件扩展：真实制作、跨作品安装、能力提示、重导出与资源独立分类', async () => {
    await design();
    evidence.extension = await checkEngineComponentPack(page, { app: app!, fixture: pack, objectId: menu.objectId, ...controls });
    await save(); await design(); await restoreWidth();
  });
  await check('199px 深浅双主题：对象与组件卡、来源和开关没有横向溢出', async () => {
    await design(); await select(data.shortRoot.id); await narrowTo199();
    const results = [];
    for (const id of ['codexDark', 'codexLight'] as const) {
      await theme(id);
      const bounds = await rightPanel().evaluate(element => ({ width: element.clientWidth, scroll: element.scrollWidth, left: element.getBoundingClientRect().left, window: innerWidth }));
      assert.equal(bounds.width, 199); assert.equal(bounds.scroll, 199); assert.ok(bounds.left > bounds.window / 2);
      await expect(inspector().locator('.ui-property-link-trigger, .ui-inspector-filter-bar')).toHaveCount(0);
      await expect(page.getByRole('tree', { name: '界面对象树', exact: true }).locator('.lucide-monitor, .lucide-monitor-off')).toHaveCount(0);
      await capture(`component-cards-${id}-199`); results.push({ theme: id, ...bounds });
    }
    evidence.narrow = results; await restoreWidth(); await theme('codexDark');
  });
  await check('真实保存与正常关闭重开：组件定义、实例字段、舞台挂载不丢失', async () => {
    const saved = await save(); await fs.writeFile(path.join(output, 'saved-project.json'), JSON.stringify(saved, null, 2));
    await quit(); await launch(); await design(); await select(data.shortRoot.id);
    assert.deepEqual(await read(), saved); await expect(button(page, '保存界面')).toBeDisabled();
    await capture('component-engine-reopened');
  });
  assert.deepEqual([...errors], []); report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.phase = phase; report.error = failure(error); process.exitCode = 1;
  if (page && !page.isClosed()) {
    await capture('failure').catch(() => undefined);
    await fs.writeFile(path.join(output, 'failure-accessibility.txt'), await page.locator('body').ariaSnapshot({ timeout: 3000 }).catch(() => '无法读取窗口'));
  }
  for (const [index, window] of (app?.windows() ?? []).entries()) {
    if (window === page || window.isClosed()) continue;
    await capture(`failure-window-${index}`, window).catch(() => undefined);
    await fs.writeFile(path.join(output, `failure-window-${index}-accessibility.txt`), await window.locator('body').ariaSnapshot({ timeout: 3000 }).catch(() => '无法读取窗口'));
  }
} finally {
  try { await quit(); } catch (error) { report.status = 'failed'; report.closeError = failure(error); process.exitCode = 1; }
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try {
    if (app) throw new Error('自有进程未确认退出，保留隔离工程和 profile。');
    report.cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']);
    assert.deepEqual((report.cleanup as { errors: unknown[] }).errors, []);
  } catch (error) { report.status = 'failed'; report.cleanupError = failure(error); process.exitCode = 1; }
  report.rendererErrors = [...errors];
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
