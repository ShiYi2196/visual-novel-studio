import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { connectPageToButton } from '../src/core/game-flow';
import type { Project } from '../src/core/model';
import { uiCornerBadgeStyle } from '../src/core/ui-builtin-components';
import { uiClickComponentHasOwnAppearance } from '../src/core/ui-click-component';
import { ensureUiClickEvent } from '../src/core/ui-logic';
import { templatePage } from '../src/core/ui-object-authoring';
import { uiObjectRecipes } from '../src/core/ui-object-recipes';
import { addUiObjectComponent } from '../src/core/ui-objects';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { closeAuthorUiElectron, type AuthorUiProcess } from './lib/author-ui-desktop-fixture';
import { componentEngineEvidenceRoot, componentEngineFixture, componentEngineIds, componentEngineStage, componentVariables, writeComponentEngineAssets } from './lib/component-engine-fixture';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { addEngineComponentMenuFixture, checkEngineComponentMenu } from './lib/engine-component-menu-editor';
import { addEngineComponentBuiltinFixture, checkEngineComponentBuiltin } from './lib/engine-component-builtin-editor';
import { addEngineComponentDefinitionFixture, checkEngineComponentDefinition, componentClickSource } from './lib/engine-component-definition-editor';
import { addEngineComponentStageFixture, checkEngineComponentStage } from './lib/engine-component-stage-editor';
import { checkEngineComponentScriptEditor } from './lib/engine-component-script-editor';
import { createEngineComponentPackEditorFixture, checkEngineComponentPack } from './lib/engine-component-pack-editor';
import { readSavedProjectSource } from './lib/saved-project-data';
import { expectWorkbenchSaved, saveWorkbenchProject, workbenchSaveState } from './lib/ui-design-controls';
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
const badgePixels: Record<string, number> = {};
let phase = '建立隔离工程', app: ElectronApplication | undefined, page!: Page, project!: Project;
const failure = (error: unknown) => error instanceof Error ? error.stack ?? error.message : String(error);
const read = async (): Promise<Project> => parseProject((await readSavedProjectSource(file)).value).project;
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const inspector = () => page.locator('.ui-inspector:visible');
const rightPanel = () => page.locator('.ui-inspector-shell .inspector-scroll:visible');

function prepareEditorButtons(project: Project, pageId: string) {
  const scope = templatePage(project, pageId);
  assert.ok(scope);
  const buttons = scope.local.filter(item => item.page === scope.page && item.kind === 'button' && uiClickComponentHasOwnAppearance(item));
  for (const button of buttons) {
    assert.ok(button.objectId);
    const recipe = uiObjectRecipes.button.create({
      project, pageId, page: scope.page, peers: scope.components, localCount: scope.local.length,
      patch: { ...button, action: button.action },
    });
    scope.local.splice(scope.local.indexOf(button), 1);
    for (const part of recipe.members ?? []) {
      const member = addUiObjectComponent(project, pageId, button.objectId, part.kind, part.patch);
      if (part.kind === 'button') {
        member.id = button.id;
        member.scriptBehaviors = button.scriptBehaviors;
        assert.equal(member.action, button.action, button.id);
        assert.equal(uiClickComponentHasOwnAppearance(member), false);
      }
    }
  }
}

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
  const picker = page.getByLabel('设计页面', { exact: true });
  await picker.selectOption(pageId.startsWith('ui:') ? pageId.slice(3) : pageId);
  await expect(picker.locator('option:checked')).toHaveAttribute('data-page-id', pageId);
  await expect(inspector()).toBeVisible();
}
async function select(objectId: string) {
  const row = page.getByRole('tree', { name: '界面对象树', exact: true }).locator(`[data-hierarchy-id="${objectId}"]`);
  await row.locator('.ui-hierarchy-caption').click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await expect(inspector()).toHaveAttribute('data-ui-object-root', 'true');
  const settings = inspector().getByRole('tab', { name: '对象设置', exact: true });
  if (await settings.getAttribute('aria-selected') !== 'true') await settings.click();
  await expect(inspector().locator(`[data-ui-object-components="${objectId}"]`)).toBeVisible();
}
async function save() {
  if (await workbenchSaveState(page).getAttribute('data-unsaved') === 'true') await saveWorkbenchProject(page);
  else await expectWorkbenchSaved(page);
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
  prepareEditorButtons(project, data.page);
  prepareEditorButtons(project, componentEngineIds.stagePage);
  data.eventSlider.style = { ...data.eventSlider.style, fontSize: 17 };
  data.eventTextInput.style = { ...data.eventTextInput.style, fontSize: 17 };
  const firstQuantity = data.inventoryRoots[0].quantity;
  firstQuantity.style = { ...firstQuantity.style, align: 'left' };
  const menu = addEngineComponentMenuFixture(project), builtin = addEngineComponentBuiltinFixture(project);
  const definition = addEngineComponentDefinitionFixture(project), stage = addEngineComponentStageFixture(project);
  const before = connectPageToButton(project, 'ui:preferences', data.page, data.eventButton.id, 'append');
  const clickGraph = data.graphs.messageGraph;
  const click = ensureUiClickEvent(project, clickGraph, data.eventButton.id, data.page);
  const write = blueprintNodeDefaults('setVariable', clickGraph.nodes.length);
  write.properties = { variableId: componentVariables.text, value: '已执行点击事件' };
  clickGraph.nodes.push(write);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(clickGraph, click.id, 'exec', write.id, 'exec_in'), undefined);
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
    await expect(drawn(data.eventLabel.id)).toHaveText('show:页面显示');
    await expect(drawn(data.eventTimerLabel.id)).toHaveText('timer:0');
    for (const slot of data.inventoryRoots) {
      await expect(drawn(slot.quantity.id).locator('.ui-text-content')).toHaveText(String(slot.count));
      await expect(drawn(slot.art.id).locator(`svg.ui-image-surface[data-ui-image-source="${slot.assetId}"]`)).toBeVisible();
    }
    const firstSlot = data.inventoryRoots[0];
    const badges = [[firstSlot.art.id, 'IMAGE'], [firstSlot.quantity.id, 'TEXT'], [firstSlot.trigger.id, 'BUTTON']] as const;
    const overlay = (target: string) => preview.locator(`[data-ui-builtin-host="${target}"][data-ui-builtin-overlay]`);
    for (const [target, label] of badges) {
      const badge = overlay(target), mountId = `qa_builtin_badge_${label.toLowerCase()}_mount`;
      await expect(badge).toHaveCount(1);
      await expect(badge).toHaveAttribute('data-ui-builtin-overlay', mountId);
      await expect(preview.locator(`[data-ui-builtin-overlay="${mountId}"]`)).toHaveCount(1);
      if (label !== 'BUTTON') await expect(drawn(target).locator('[data-ui-builtin-overlay]')).toHaveAttribute('data-ui-builtin-overlay', mountId);
      await expect(badge).toHaveText(label);
      await expect(badge).toHaveCSS('pointer-events', 'none');
      const hostBox = await drawn(target).boundingBox(), badgeBox = await badge.boundingBox();
      assert.ok(hostBox && badgeBox);
      for (const edge of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(hostBox[edge] - badgeBox[edge]) < 1, `${label} 角标与宿主的 ${edge} 不一致`);
      await expect(badge.locator('span > span')).toBeInViewport({ ratio: 1 });
      await expect.poll(() => badge.locator('img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    }
    await capture('component-preview-initial-twelve-slots', preview);
    const image = PNG.sync.read(await fs.readFile(path.join(output, 'component-preview-initial-twelve-slots.png')));
    const color = Buffer.from(uiCornerBadgeStyle.background.slice(1), 'hex');
    for (const [target, label] of badges) {
      const bounds = await overlay(target).locator(':scope > span').boundingBox();
      assert.ok(bounds);
      let painted = 0;
      for (let row = Math.ceil(bounds.y); row < Math.floor(bounds.y + bounds.height); row++) {
        for (let column = Math.ceil(bounds.x); column < Math.floor(bounds.x + bounds.width); column++) {
          const offset = (row * image.width + column) * 4;
          if (color.every((channel, index) => Math.abs(image.data[offset + index] - channel) <= 8)) painted++;
        }
      }
      badgePixels[label] = painted;
    }
    evidence.badgePixels = badgePixels;
    if (Object.values(badgePixels).some(count => count < 16)) {
      evidence.badgeLayout = await overlay(firstSlot.trigger.id).evaluate(element => {
        const badge = element.firstElementChild!.getBoundingClientRect();
        const centerX = badge.left + badge.width / 2, centerY = badge.top + badge.height / 2;
        const describe = (node: Element) => {
          const style = getComputedStyle(node), box = node.getBoundingClientRect();
          return [node.getAttribute('data-preview-component') || node.className || node.tagName,
            [box.x, box.y, box.width, box.height].map(Math.round), style.zIndex, style.opacity, style.filter, style.backgroundColor];
        };
        const layer = (element.closest('[data-preview-component]') ?? element).parentElement!;
        const overlaps = Array.from(layer.children).filter(child => {
          const box = child.getBoundingClientRect();
          return box.left <= centerX && centerX < box.right && box.top <= centerY && centerY < box.bottom;
        });
        return { badge: [element.firstElementChild!, element, element.parentElement!].map(describe), layers: overlaps.map(describe) };
      });
      console.log('角标绘制区域', JSON.stringify(evidence.badgeLayout).slice(0, 1200));
    }
    for (let index = 0; index < 4; index++) await preview.getByRole('button', { name: '推进 1 秒', exact: true }).click();
    await expect(drawn(data.shortLabel.id)).toHaveText('0'); await expect(drawn(data.longLabel.id)).toHaveText('3');
    await expect(drawn(data.continueButton.id)).toHaveAttribute('aria-disabled', 'false');
    await expect(drawn(data.eventTimerLabel.id)).toHaveText('timer:4');
    await capture('component-preview-independent-countdowns', preview);
    const slider = drawn(data.eventSlider.id).getByRole('slider');
    await slider.press('ArrowRight');
    await expect(slider).toHaveAttribute('aria-valuenow', '1');
    await expect(drawn(data.eventLabel.id)).toHaveText('value:1');
    const input = drawn(data.eventTextInput.id).getByRole('textbox');
    await input.fill('测试提交');
    await input.press('Enter');
    await expect(drawn(data.eventLabel.id)).toHaveText('text:测试提交');
    await capture('component-preview-event-input', preview);
    const badgeHit = await overlay(firstSlot.trigger.id).locator(':scope > span').evaluate(element => {
      const rect = element.getBoundingClientRect(), left = rect.left + rect.width / 2, top = rect.top + rect.height / 2;
      return { left, top, target: document.elementFromPoint(left, top)?.closest('[data-preview-component]')?.getAttribute('data-preview-component') };
    });
    assert.equal(badgeHit.target, firstSlot.trigger.id, '角标中心必须命中同一按钮的点击交互。');
    await preview.mouse.click(badgeHit.left, badgeHit.top);
    await expect(drawn(data.eventLabel.id)).toHaveText('message:1');
    evidence.badgeHit = badgeHit;
    await drawn(data.inventoryRoots[11].trigger.id).click();
    await expect(drawn(data.eventLabel.id)).toHaveText('message:12');
    await capture('component-preview-inventory-message', preview);
    await preview.getByRole('button', { name: '恢复测试值', exact: true }).click();
    await expect(drawn(data.shortLabel.id)).toHaveText('4'); await expect(drawn(data.longLabel.id)).toHaveText('7');
    await expect(drawn(data.continueButton.id)).toHaveAttribute('aria-disabled', 'true');
    await expect(slider).toHaveAttribute('aria-valuenow', '0');
    await expect(input).toHaveValue('');
    await expect(drawn(data.eventLabel.id)).toHaveText('show:页面显示');
    await expect(drawn(data.eventTimerLabel.id)).toHaveText('timer:0');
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
  await check('组件定义：丰富字段、多事件、私有状态、消息与能力可实际编辑', async () => {
    await checkEngineComponentDefinition(page, { ...definition, ...controls });
    await save(); await design(); await restoreWidth();
  });
  await check('点击操作按组件、页面接入、点击事件图依次显示，并定位各自的定义和入口', async () => {
    const ownerId = data.eventButton.objectId;
    assert.ok(ownerId);
    const order = inspector().locator(`[data-ui-click-steps="${data.eventButton.id}"]`);
    const openOrder = async () => {
      await design(); await select(ownerId);
      await openDisclosureAncestors(order);
      await expect(order).toBeVisible();
      await order.scrollIntoViewIfNeeded();
    };
    await openOrder();
    await expect(inspector().locator(`[data-ui-inspector-group="member-${data.eventButton.id}-legacy-appearance"]`)).toHaveCount(0);
    await expect(inspector().getByText(/此点击组件保留了旧式按钮/)).toHaveCount(0);
    const entries = order.locator('li[data-ui-click-external]');
    await expect(entries).toHaveCount(3);
    const sources = await entries.evaluateAll(items => items.map(item => item.getAttribute('data-ui-click-external')));
    assert.deepEqual(sources, ['component', 'beforeClick', 'event']);
    await capture('click-order-components-and-page-events');
    await order.getByRole('button', { name: /^打开自定义组件：/ }).click();
    await expect(page.getByLabel('蓝图资源', { exact: true })).toHaveValue(`graph:${data.graphs.eventMatrix.id}`);
    await expect(page.getByRole('region', { name: '脚本实现', exact: true })).toBeVisible();
    await openOrder();
    await button(order, `打开页面接入：${before.name}`).click();
    const eventEditor = page.locator('.ui-event-editor:visible');
    await expect(eventEditor).toHaveAttribute('data-ui-event-graph-id', before.id);
    await expect(eventEditor.locator('.ui-event-workspace')).toBeVisible();
    await openOrder();
    await button(order, `打开点击事件图：${click.name}`).click();
    await expect(eventEditor).toHaveAttribute('data-ui-event-graph-id', clickGraph.id);
    await expect(eventEditor.locator(`.react-flow__node[data-id="${click.id}"]`)).toHaveClass(/\bselected\b/);
    await capture('click-order-opens-page-event');
    await expectWorkbenchSaved(page);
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
    const actor = preview.locator(`[data-stage-character="${data.stageActor.characterId}"]`);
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
    await design(); await select(data.shortRoot.id);
    if (await inspector().getAttribute('data-ui-component-switches') !== 'true') {
      await inspector().locator('summary[aria-label="更多设置"]').click();
      await inspector().getByRole('menuitem', { name: '显示组件开关', exact: true }).click();
    }
    const card = inspector().locator(`[data-ui-card-row="mount:${data.shortMount.id}"]`);
    const enabled = card.getByRole('checkbox', { name: `启用${data.graphs.countdown.name}实例`, exact: true });
    const source = card.getByLabel('seconds 来源', { exact: true });
    await narrowTo199();
    const results = [];
    for (const id of ['codexDark', 'codexLight'] as const) {
      await theme(id);
      await expect(enabled).toBeChecked();
      await expect(source).toHaveValue('fixed');
      await source.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expect(enabled).toBeInViewport({ ratio: 1 });
      await expect(source).toBeInViewport({ ratio: 1 });
      const seconds = card.getByLabel('seconds 值', { exact: true });
      await expect(seconds).toHaveValue('4');
      await expect(seconds).toBeInViewport({ ratio: 1 });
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
    assert.deepEqual(await read(), saved); await expectWorkbenchSaved(page);
    await expect(inspector().locator(`[data-ui-behavior-instance="${data.shortMount.id}"]`).getByLabel('seconds 值', { exact: true })).toHaveValue('4');
    await capture('component-engine-reopened');
    await select(definition.hostObjectId);
    const source = await componentClickSource(page, definition);
    await expect(source).toHaveValue(definition.sourceId);
    await source.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await expect(source).toBeInViewport({ ratio: 1 });
    await expectWorkbenchSaved(page);
    await capture('component-event-source-reopened');
  });
  assert.deepEqual([...errors], []);
  await check('独立预演窗口：图像、文字和点击交互的角标均实际绘制', async () => {
    for (const label of ['IMAGE', 'TEXT', 'BUTTON']) {
      assert.ok(badgePixels[label] > 0, `${label} 角标区域没有可见底色，见 component-preview-initial-twelve-slots.png，${JSON.stringify(badgePixels)}`);
      assert.ok(badgePixels[label] >= 16, `${label} 角标底色仅剩零星像素，${JSON.stringify(badgePixels)}`);
    }
  });
  report.status = 'passed';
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
