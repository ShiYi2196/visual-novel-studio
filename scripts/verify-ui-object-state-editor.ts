import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { projectSchema, type Project } from '../src/core/model';
import { insertUiObject } from '../src/core/ui-objects';
import { colorContrast } from '../src/renderer/editor-theme';
import { closeAuthorUiElectron, type AuthorUiProcess } from './lib/author-ui-desktop-fixture';
import { addActivityFixture } from './lib/confirmation-activity-fixture';
import { createConfirmationFixture, writeConfirmationFixture } from './lib/confirmation-pages-fixture';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('对象状态验收只使用本轮开发构建。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
assert.equal((await fs.realpath(process.cwd())).toLowerCase(), root.toLowerCase());
let parent = root;
for (const segment of ['artifacts', 'ui-hierarchy-simplification-2026-11-29', 'editor']) {
  const target = path.join(parent, segment);
  await fs.mkdir(target).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
  assert.equal((await fs.realpath(target)).toLowerCase(), target.toLowerCase()); parent = target;
}
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const fixture = path.join(output, 'fixture'), file = path.join(fixture, 'project.vns.json'), profile = path.join(output, 'profile'), temp = path.join(profile, 'temp');
const isolation = { VNS_CONTENT_ROOT: path.join(profile, 'content'), APPDATA: path.join(profile, 'appdata'), LOCALAPPDATA: path.join(profile, 'local'), TEMP: temp, TMP: temp, TMPDIR: temp, VNS_TEST_TEMP_ROOT: temp };
const previous = Object.fromEntries(Object.keys(isolation).map(key => [key, process.env[key]]));
const { project } = createConfirmationFixture();
project.name = '对象开关验收 · 站房设备台';
const activity = addActivityFixture(project);
project.ui.pageInterfaces = { ...project.ui.pageInterfaces, [activity.page.id]: { version: 1, inputs: [
  { id: 'station_frame', name: '站台布局', dataType: 'uiTransform', direction: 'input', required: false, defaultValue: {} },
  { id: 'station_shift', name: '偏移布局', dataType: 'uiTransform', direction: 'input', required: false, defaultValue: {} },
], outputs: [] } };
project.variables.push({ id: 'qa_station_x', name: '站台横向位置', type: 'number', initial: activity.root.x, persistent: false });
activity.root.transformInput = { pageId: activity.page.id, parameterId: 'station_frame' };
activity.root.propertyControls = { ...activity.root.propertyControls, x: { mode: 'follow', parameterId: 'qa_station_x' } };
const lamp = insertUiObject(project, activity.page.id, 'text', { name: '验票灯', text: '验票灯', parentId: activity.child.id, x: .04, y: .1, width: .54, height: .28 });
const controlled = insertUiObject(project, activity.page.id, 'text', { name: '控制器接线标牌', text: '控制器接线标牌', x: .01, y: .02, width: .3, height: .075 });
activity.root.controller!.routes.push({ kind: 'display', parameterId: 'qa_root_active', targetId: controlled.id, property: 'visible' });
activity.childClick.active = false;
const members = (data: Project) => data.ui.customPages.find(item => item.id === activity.page.id)!.components;
const stateOf = (data: Project, id: string) => { const found = members(data).find(item => item.id === id); assert.ok(found, id); return found; };
const part = (owner: string, kind: string) => { const found = members(project).find(item => item.objectId === owner && item.kind === kind); assert.ok(found); return found; };
const childText = part(activity.child.id, 'text'), lampText = part(lamp.id, 'text');
const oldProperty = 'qa_legacy_station_field';
const repairOwner = insertUiObject(project, activity.page.id, 'text', { name: '旧版站牌', text: '保留检票通道', x: .26, y: .87, width: .18, height: .08, style: { textColor: '#e1c999', fontSize: 19 } });
const repairText = part(repairOwner.id, 'text');
repairOwner.propertyControls = { x: { mode: 'follow', parameterId: 'qa_station_x' }, [oldProperty]: { mode: 'follow', parameterId: 'remembered' } };
repairText.propertyControls = { visible: { mode: 'follow', parameterId: 'qa_root_active' }, [oldProperty]: { mode: 'sync', parameterId: 'qa_root_active' } };
const checks: { name: string; milliseconds: number }[] = [], screenshots: string[] = [], processes: AuthorUiProcess[] = [], errors = new Set<string>();
const evidence: Record<string, unknown> = {}, report: Record<string, unknown> = { status: 'running', checks, screenshots, processes, evidence };
let phase = '建立隔离工程', app: ElectronApplication | undefined, page!: Page;
const failure = (error: unknown) => error instanceof Error ? error.stack ?? error.message : String(error);
const read = async (): Promise<Project> => projectSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
const button = (scope: Locator | Page, name: string) => scope.getByRole('button', { name, exact: true });
const inspector = () => page.locator('.ui-inspector:visible');
const tree = () => page.getByRole('tree', { name: '界面对象树', exact: true });
const row = (id: string) => tree().locator(`[data-hierarchy-id="${id}"]`);
const painted = (id: string) => page.locator(`.ui-canvas.page-custom [data-component-id="${id}"]`);
const card = (id: string) => inspector().locator(`[data-ui-object-component="${id}"]`);
const rightPanel = () => page.locator('.ui-inspector-shell .inspector-scroll:visible');
const dialog = () => page.getByRole('dialog', { name: '属性控制设置', exact: true });

async function settle() {
  await page.evaluate(async () => { await document.fonts.ready; await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });
}
async function size(width: number) {
  const handle = await app!.browserWindow(page);
  await handle.evaluate((window, target) => { if (window.isMinimized()) window.restore(); if (window.isMaximized()) window.unmaximize(); window.setContentSize(target, 900); }, width).finally(() => handle.dispose());
  await expect.poll(() => page.evaluate(target => Math.abs(innerWidth - target), width)).toBeLessThanOrEqual(2); await settle();
}
async function launch() {
  app = await launchDesktopFixture({ root, projectFile: file, profile, devUrl: '' });
  const child = app.process(), record: AuthorUiProcess = { pid: child.pid, normalCloseRequested: false, closeObserved: false, fallback: false };
  processes.push(record); child.once('close', (exitCode, signal) => Object.assign(record, { closeObserved: true, exitCode, signal }));
  page = await app.firstWindow(); page.setDefaultTimeout(12_000); await page.evaluate('globalThis.__name = value => value');
  page.context().on('weberror', event => errors.add(event.error().message));
  page.context().on('console', event => { if (event.type() === 'error') errors.add(event.text()); });
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45_000 });
  await expect(page.locator('.project-title')).toHaveAttribute('title', file);
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
  for (const error of await page.pageErrors()) errors.add(error.message);
  for (const event of await page.consoleMessages()) if (event.type() === 'error') errors.add(event.text());
  await size(1440); await page.locator('[data-workspace-tab="ui"]').click();
  await button(page.getByLabel('界面编辑模式', { exact: true }), '设计').click();
  await page.getByLabel('设计页面', { exact: true }).selectOption(activity.page.id);
}
async function quit() {
  if (!app) return;
  const record = processes.at(-1)!;
  try { await closeAuthorUiElectron(app, record); }
  finally { if (record.closeObserved) app = undefined; }
}
async function select(id: string) {
  await row(id).locator('.ui-hierarchy-caption').click(); await expect(row(id)).toHaveAttribute('aria-selected', 'true');
  const tab = inspector().getByRole('tab', { name: stateOf(project, id).objectRoot ? '对象设置' : '组件设置', exact: true });
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
  await expect(inspector().getByLabel('控件显示名称', { exact: true })).toHaveValue(stateOf(project, id).name ?? '');
}
async function save() {
  for (const name of ['保存界面', '保存工程']) { const control = button(page, name); if (await control.isEnabled()) await control.click(); }
  await expect(button(page, '保存界面')).toBeDisabled(); await expect(page.locator('.dirty-dot')).toHaveCount(0); return read();
}
async function state(id: string, active: boolean, visible: boolean) {
  await expect(row(id)).toHaveAttribute('data-game-active', String(active)); await expect(row(id)).toHaveAttribute('data-game-visible', String(visible));
}
async function history(name: '撤销' | '重做') {
  const action = button(page, name); await action.focus(); await action.click(); await settle();
}
function changedOnly(before: Project, after: Project, id: string, property: 'active' | 'visible', enabled: boolean) {
  const expected = structuredClone(members(before)); const item = expected.find(component => component.id === id)!;
  if (enabled) delete item[property]; else item[property] = false;
  assert.deepEqual(members(after), expected, `只有 ${id}.${property} 可变动，不能把父状态写给子对象或组件。`);
}
async function capture(name: string) {
  await settle(); await page.screenshot({ path: path.join(output, `${name}.png`), animations: 'disabled', caret: 'hide', scale: 'css' }); screenshots.push(`${name}.png`);
}
async function check(name: string, run: () => Promise<void>) {
  phase = name; const start = Date.now(); await run(); checks.push({ name, milliseconds: Date.now() - start }); console.log(`通过：${name}`);
}
async function narrow() {
  const divider = page.getByRole('separator', { name: '调整右侧面板宽度', exact: true });
  for (let step = 0; step < 12 && Number(await divider.getAttribute('aria-valuenow')) > 15; step++) await divider.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '15');
  let low = 1150, high = 1600;
  while (low <= high) {
    const width = Math.floor((low + high) / 2); await size(width); const actual = await rightPanel().evaluate(element => element.clientWidth);
    if (actual === 199) return width;
    if (actual < 199) low = width + 1; else high = width - 1;
  }
  throw new Error('真实分栏器与 Electron 窗口未达到 199px。');
}
async function setTheme(id: 'codexDark' | 'codexLight' | 'custom') {
  const label = { codexDark: '黑白', codexLight: '亮白', custom: '自定义' }[id];
  await button(page, '作品设置').click(); const settings = page.getByRole('dialog', { name: '作品设置', exact: true });
  await button(settings, '编辑器外观').click(); await settings.getByRole('group', { name: '编辑器配色' }).getByRole('button', { name: new RegExp('^' + label) }).click();
  if (id === 'custom') { await settings.getByLabel('自定义面板', { exact: true }).fill('#f1f8f5'); await settings.getByLabel('自定义重点色', { exact: true }).fill('#176747'); }
  await expect(page.locator('html')).toHaveAttribute('data-editor-theme', id); await button(settings, '关闭作品设置').click(); await settle();
}
async function open(section: Locator) {
  await expect(section).toHaveCount(1); await openDisclosureAncestors(section);
  if (await section.getAttribute('open') === null) await section.locator(':scope > summary').click();
  await expect(section).toHaveJSProperty('open', true);
}
async function openFieldSource(field: Locator, keyboard = false) {
  const label = field.locator('.field-label'); await expect(label).toBeVisible();
  if (keyboard) { await label.focus(); await label.press('Shift+F10'); } else await label.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: '属性控制菜单', exact: true }); await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: '关联参数…', exact: true }).click(); await expect(dialog()).toBeVisible();
}

const objectOptions = () => inspector().getByRole('group', { name: '对象状态', exact: true });
const gameDisplay = () => objectOptions().getByRole('checkbox', { name: '游戏中显示', exact: true });
const quick = (id: string, property: 'active' | 'visible') => row(id).locator(`[data-ui-hierarchy-state="${property}"]`);
const memberSwitch = (id: string) => card(id).locator(':scope > .ui-card-header-menu .ui-active-checkbox');
const controlSwitch = () => inspector().getByRole('checkbox', { name: '启用页面控制器', exact: true });
const scriptSwitch = (id: string) => inspector().locator(`.ui-logic-activity-shell:has(> [data-ui-inspector-group="script-behavior-${id}"]) > .ui-logic-active-control .ui-active-checkbox`);

async function menuItem(name: string) {
  await inspector().locator('summary[aria-label="更多设置"]').click();
  await inspector().getByRole('menu', { name: '更多设置', exact: true }).getByRole('menuitem', { name, exact: true }).click();
}
async function options() {
  if (!await objectOptions().count()) await menuItem('对象状态与关联');
  await expect(objectOptions()).toBeVisible(); return objectOptions();
}
async function assertSimplified() {
  await expect(inspector().locator('.ui-inspector-filter-bar, .ui-filter-chip, .ui-property-link-trigger')).toHaveCount(0);
  await expect(inspector().locator('.ui-inspector-meta-row').getByText('界面对象', { exact: true })).toHaveCount(0);
  await expect(tree().locator('[data-ui-hierarchy-state="visible"], .lucide-monitor, .lucide-monitor-off')).toHaveCount(0);
  await expect(inspector().getByRole('searchbox', { name: '搜索控件属性', exact: true })).toBeVisible();
}
async function snapshotGeometry() {
  const dimensions = (element: Element) => ({ width: element.clientWidth, scroll: element.scrollWidth });
  const right = await rightPanel().evaluate(dimensions), left = await tree().evaluate(dimensions);
  assert.equal(right.width, 199); assert.equal(right.scroll, right.width); assert.ok(left.scroll <= left.width + 1, `层级树横向溢出：${JSON.stringify(left)}`);
  const buttons = [];
  for (const property of ['active'] as const) {
    const toggle = quick(activity.child.id, property); await toggle.scrollIntoViewIfNeeded();
    const sample = await toggle.evaluate(element => {
      const bounds = element.getBoundingClientRect(), rowBox = element.closest('[data-hierarchy-id]')!.getBoundingClientRect();
      const pointer = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
      return { left: bounds.left, right: bounds.right, width: bounds.width, height: bounds.height, rowLeft: rowBox.left, rowRight: rowBox.right, hit: !!pointer && element.contains(pointer), title: element.getAttribute('title'), label: element.getAttribute('aria-label') };
    });
    assert.ok(sample.width >= 12 && sample.height >= 12 && sample.left >= sample.rowLeft - 1 && sample.right <= sample.rowRight + 1 && sample.hit, `层级开关不可点：${JSON.stringify(sample)}`);
    assert.ok(sample.label && sample.title, '层级开关应具有可识别名称和提示'); buttons.push({ property, ...sample });
  }
  const colors = await row(activity.child.id).evaluate(element => {
    const hierarchy = element.closest('.ui-hierarchy')!;
    return {
      background: getComputedStyle(hierarchy).backgroundColor,
      title: getComputedStyle(element.querySelector('.ui-hierarchy-caption > span')!).color,
      summary: getComputedStyle(element.querySelector('.ui-hierarchy-inventory')!).color,
    };
  });
  const hex = (color: string) => {
    const channels = color.match(/[\d.]+/g)?.slice(0, 3).map(Number);
    assert.equal(channels?.length, 3, `无法读取实际颜色：${color}`);
    return '#' + channels!.map(channel => Math.round(channel).toString(16).padStart(2, '0')).join('');
  };
  const contrast = Object.fromEntries(['title', 'summary'].map(name => {
    const ratio = colorContrast(hex(colors[name as keyof typeof colors]), hex(colors.background));
    assert.ok(ratio >= (name === 'title' ? 4.5 : 3), `层级 ${name} 在当前面板上不清晰：${ratio.toFixed(2)}`);
    return [name, ratio];
  }));
  return { right, left, buttons, colors, contrast };
}

try {
  for (const [key, value] of Object.entries(isolation)) { await fs.mkdir(value, { recursive: true }); process.env[key] = value; }
  await writeConfirmationFixture(fixture, project); await launch();
  await check('左侧对象入口与干净的右侧：无冗余类型、筛选或字段链条', async () => {
    await select(activity.root.id); await assertSimplified(); await expect(objectOptions()).toHaveCount(0);
    for (const item of members(project).filter(item => !item.objectId)) { await expect(quick(item.id, 'active')).toHaveAccessibleName(/^启用对象 /); }
    for (const id of [activity.image.id, activity.text.id, activity.click.id, activity.music.id]) { await expect(card(id)).toHaveCount(1); await expect(memberSwitch(id)).toHaveCount(0); }
    await expect(controlSwitch()).toHaveCount(0); await expect(scriptSwitch(activity.liveScript.id)).toHaveCount(0);
    await expect(inspector().locator(`[data-ui-inspector-group="script-behavior-${activity.disabledScript.id}"] > summary`)).toContainText('已停用');
    await state(activity.root.id, true, true); await expect(quick(activity.root.id, 'active')).toBeDisabled();
    await expect(quick(activity.root.id, 'active')).toHaveAttribute('title', /站房设备启用/);
    await expect(button(page, '保存界面')).toBeDisabled(); await expect(button(page, '撤销')).toBeDisabled(); await capture('01-hierarchy-default');
  });
  await check('焦点在另一行的启用开关时，删除、剪切、复制快捷键不改选中对象，空格只切换该对象', async () => {
    const selectedId = lamp.id, targetId = activity.show.objectId!;
    const toggle = quick(targetId, 'active'), selection = tree().locator('[data-hierarchy-id][aria-selected="true"]');
    const inventory = () => tree().locator('[data-hierarchy-id]').evaluateAll(elements => elements.map(element => element.getAttribute('data-hierarchy-id')));
    const historySnapshot = async () => Promise.all(['撤销', '重做'].map(async name => ({ name, enabled: await button(page, name).isEnabled(), title: await button(page, name).getAttribute('title') })));
    await select(selectedId); const initial = await read(), bytes = await fs.readFile(file), ids = await inventory();
    const ensureSelection = async () => { await expect(selection).toHaveCount(1); await expect(selection).toHaveAttribute('data-hierarchy-id', selectedId); };
    const ignoreObjectShortcuts = async (dirty: boolean) => {
      const before = await historySnapshot(); await toggle.focus();
      for (const key of ['Delete', 'Control+x', 'Control+d']) {
        await expect(toggle).toBeFocused(); await page.keyboard.press(key); await settle(); await ensureSelection();
        await expect(toggle).toBeFocused(); await expect(page.getByRole('dialog')).toHaveCount(0);
        assert.deepEqual(await inventory(), ids, `${key} 不应删除或新增任何对象`);
        assert.deepEqual(await historySnapshot(), before, `${key} 不应增加或清空历史`);
        assert.equal(await button(page, '保存界面').isEnabled(), dirty); assert.ok(bytes.equals(await fs.readFile(file)));
      }
      return before;
    };
    await expect(toggle).toBeChecked(); await toggle.click(); await expect(toggle).toBeFocused(); await ensureSelection();
    await expect(toggle).not.toBeChecked(); const edited = await ignoreObjectShortcuts(true);
    await history('撤销'); await expect(toggle).toBeChecked(); await expect(button(page, '撤销')).toBeDisabled();
    await expect(button(page, '保存界面')).toBeDisabled(); const clean = await ignoreObjectShortcuts(false);
    await page.keyboard.press('Space'); await expect(toggle).not.toBeChecked(); await ensureSelection(); await expect(toggle).toBeFocused();
    const disabled = await save(); changedOnly(initial, disabled, targetId, 'active', false);
    await toggle.focus(); await page.keyboard.press('Space'); await expect(toggle).toBeChecked(); await ensureSelection();
    changedOnly(disabled, await save(), targetId, 'active', true); assert.deepEqual(await inventory(), ids);
    evidence.rowShortcutIsolation = { selectedId, targetId, objectCount: ids.length, edited, clean }; await capture('01b-keyboard-isolation');
  });
  await check('层级启停仅写本对象，级联两代且保留子组件的局部停用，支持撤销和重做', async () => {
    const baseline = await read(); await select(activity.root.id);
    await expect(painted(childText.id)).toBeVisible(); await expect(painted(lampText.id)).toBeVisible(); await expect(painted(activity.childClick.id)).toHaveCount(0);
    await quick(activity.child.id, 'active').click(); await state(activity.child.id, false, true); await state(lamp.id, false, true);
    await expect(row(activity.root.id)).toHaveAttribute('aria-selected', 'true'); await expect(quick(activity.child.id, 'active')).not.toBeChecked(); await expect(quick(lamp.id, 'active')).toBeChecked();
    await expect(row(lamp.id).locator('.ui-hierarchy-game-state')).toHaveText('上级已停用 ·'); await expect(quick(lamp.id, 'active')).toHaveAttribute('title', /上级对象已停用/);
    await expect(painted(childText.id)).toHaveCount(0); await expect(painted(lampText.id)).toHaveCount(0); await expect(painted(activity.text.id)).toBeVisible();
    await history('撤销'); await state(activity.child.id, true, true); await state(lamp.id, true, true); await expect(painted(lampText.id)).toBeVisible();
    await history('重做'); await state(lamp.id, false, true); const off = await save(); changedOnly(baseline, off, activity.child.id, 'active', false);
    await capture('02-child-inherits-off'); await quick(activity.child.id, 'active').click(); await state(lamp.id, true, true);
    await expect(painted(childText.id)).toBeVisible(); await expect(painted(lampText.id)).toBeVisible(); await expect(painted(activity.childClick.id)).toHaveCount(0);
    changedOnly(off, await save(), activity.child.id, 'active', true);
  });
  await check('游戏显示收进对象状态，和画布眼睛互不覆盖；隐藏只写到根，纯逻辑只有启停', async () => {
    const baseline = await read(); await select(activity.root.id); await options();
    await expect(button(page, '保存界面')).toBeDisabled(); await expect(gameDisplay()).toBeChecked(); await gameDisplay().uncheck();
    for (const id of [activity.root.id, activity.child.id, lamp.id]) await state(id, true, false);
    await expect(gameDisplay()).not.toBeChecked(); await expect(quick(lamp.id, 'active')).toBeChecked();
    await expect(row(lamp.id).locator('.ui-hierarchy-game-state')).toHaveText('随上级隐藏 ·');
    for (const id of [activity.image.id, activity.text.id, activity.click.id, lampText.id]) await expect(painted(id)).toHaveCount(0);
    const hidden = await save(); changedOnly(baseline, hidden, activity.root.id, 'visible', false); await capture('03-game-hidden');
    await select(lamp.id); await options(); await expect(gameDisplay()).toBeChecked();
    await select(activity.root.id); await options(); await gameDisplay().check(); await state(lamp.id, true, true); await expect(painted(lampText.id)).toBeVisible();
    const restored = await save(); changedOnly(hidden, restored, activity.root.id, 'visible', true);
    await button(row(activity.root.id), '在画布隐藏 站台设备').click(); await state(activity.root.id, true, true); await state(lamp.id, true, true);
    await expect(painted(lampText.id)).toHaveCount(0); const eye = stateOf(await save(), activity.root.id);
    const prior = stateOf(restored, activity.root.id); assert.equal(eye.editor?.hidden, true); assert.deepEqual({ ...eye, editor: prior.editor }, { ...prior, editor: prior.editor });
    await button(row(activity.root.id), '在画布显示 站台设备').click(); await expect(painted(lampText.id)).toBeVisible(); await save();
    await select(activity.idleOwner.id); await expect(quick(activity.idleOwner.id, 'active')).toBeEnabled(); await options(); await expect(gameDisplay()).toHaveCount(0);
    const beforeLogic = await read(); await quick(activity.idleOwner.id, 'active').click(); await state(activity.idleOwner.id, false, true);
    changedOnly(beforeLogic, await save(), activity.idleOwner.id, 'active', false); await capture('04-logic-only');
  });
  await check('更多设置按需展开成员、控制器与脚本开关；只改本地偏好，停用摘要保持', async () => {
    await select(activity.root.id); const bytes = await fs.readFile(file), undo = await button(page, '撤销').getAttribute('title');
    const imageCard = card(activity.image.id), visibilitySection = imageCard.locator(`[data-ui-inspector-group="member-${activity.image.id}-visibility"]`);
    await open(imageCard.locator('.ui-inline-component-card')); await open(visibilitySection);
    await expect(visibilitySection.getByRole('checkbox', { name: '游戏中显示', exact: true })).toHaveCount(0);
    await expect(memberSwitch(activity.image.id)).toHaveCount(0); await menuItem('显示组件开关');
    await expect(inspector()).toHaveAttribute('data-ui-component-switches', 'true');
    for (const id of [activity.image.id, activity.text.id, activity.click.id, activity.music.id]) await expect(memberSwitch(id)).toBeChecked();
    await expect(controlSwitch()).toBeChecked(); await expect(scriptSwitch(activity.liveScript.id)).toBeChecked(); await expect(scriptSwitch(activity.disabledScript.id)).not.toBeChecked();
    await expect(visibilitySection.getByRole('checkbox', { name: '游戏中显示', exact: true })).toBeChecked();
    await expect(button(page, '保存界面')).toBeDisabled(); assert.equal(await button(page, '撤销').getAttribute('title'), undo); assert.ok(bytes.equals(await fs.readFile(file)));
    const baseline = await read(); await memberSwitch(activity.image.id).uncheck(); await expect(painted(activity.image.id)).toHaveCount(0);
    await expect(painted(activity.text.id)).toBeVisible(); await expect(painted(activity.click.id)).toBeVisible(); await state(activity.root.id, true, true);
    changedOnly(baseline, await save(), activity.image.id, 'active', false);
    await menuItem('显示组件开关'); await expect(memberSwitch(activity.image.id)).toHaveCount(0); await expect(controlSwitch()).toHaveCount(0); await expect(scriptSwitch(activity.liveScript.id)).toHaveCount(0);
    await expect(visibilitySection.getByRole('checkbox', { name: '游戏中显示', exact: true })).toHaveCount(0);
    await expect(card(activity.image.id).locator(':scope .ui-inline-component-card > summary')).toContainText('已停用');
    await expect(inspector().locator(`[data-ui-inspector-group="script-behavior-${activity.disabledScript.id}"] > summary`)).toContainText('已停用'); await capture('05-hidden-component-switches-preserve-status');
    await menuItem('显示组件开关'); await select(activity.child.id); await expect(memberSwitch(activity.childClick.id)).not.toBeChecked();
    await select(activity.root.id); await expect(memberSwitch(activity.image.id)).not.toBeChecked(); await expect(memberSwitch(activity.text.id)).toBeChecked();
  });
  await check('对象状态来源可编辑，属性鼠标右键与键盘入口可关联及解除，控制器来源只读', async () => {
    const baseline = await read(); const advanced = await options(); await expect(advanced.getByRole('checkbox', { name: '启用对象', exact: true })).toHaveCount(0);
    const field = advanced.locator('[data-ui-property="active"]'), source = field.getByLabel('启用对象控制来源', { exact: true });
    await expect(source).toContainText('站房设备启用'); await expect(field.getByRole('button', { name: '启用对象控制来源', exact: true })).toHaveCount(0);
    await source.click(); await expect(dialog()).toHaveCount(0); await source.focus(); await source.press('Shift+F10');
    await page.getByRole('menu', { name: '属性控制菜单', exact: true }).getByRole('menuitem', { name: '关联参数…', exact: true }).click();
    const parameter = dialog().getByLabel('来源参数', { exact: true }); await expect(parameter).toHaveValue('qa_root_active'); await parameter.selectOption('remembered');
    await button(dialog(), '应用设置').click(); await expect(source).toContainText('保存所选结果'); await state(activity.root.id, false, true); await state(lamp.id, false, true);
    const rebound = await save(); assert.deepEqual(stateOf(rebound, activity.root.id).propertyControls?.active, { mode: 'sync', parameterId: 'remembered' });
    assert.equal(stateOf(rebound, activity.root.id).active, stateOf(baseline, activity.root.id).active); assert.deepEqual(rebound.variables, baseline.variables);
    await openFieldSource(field, true); await parameter.selectOption('qa_root_active'); await button(dialog(), '应用设置').click(); await state(activity.root.id, true, true);
    await openFieldSource(advanced.locator('[data-ui-property="visible"]')); await dialog().getByLabel('控制方式', { exact: true }).selectOption('follow');
    await parameter.selectOption('remembered'); await button(dialog(), '应用设置').click(); await expect(gameDisplay()).toHaveCount(0);
    await state(activity.root.id, true, false); await expect(advanced.getByRole('note', { name: '游戏中显示控制来源', exact: true })).toContainText('保存所选结果');
    const visibility = stateOf(await save(), activity.root.id); assert.deepEqual(visibility.propertyControls?.visible, { mode: 'follow', parameterId: 'remembered' }); assert.equal(visibility.visible, undefined);
    await openFieldSource(advanced.locator('[data-ui-property="visible"]'), true); await dialog().getByLabel('控制方式', { exact: true }).selectOption('default');
    await button(dialog(), '应用设置').click(); await expect(gameDisplay()).toBeEnabled(); await state(lamp.id, true, true);
    const restored = await save(); assert.deepEqual(members(restored), members(baseline));
    await select(controlled.id); const control = await options(); await expect(control.getByLabel('游戏中显示', { exact: true })).toBeDisabled();
    await expect(control.getByRole('note')).toContainText(/控制/); await capture('06-controller-owns-visibility');
  });
  await check('搜索不挤掉层级快捷入口，旧平面控件不冒充对象', async () => {
    await select(activity.child.id); const bytes = await fs.readFile(file);
    const search = inspector().getByRole('searchbox', { name: '搜索控件属性', exact: true }); await search.fill('没有这项属性');
    await expect(quick(activity.child.id, 'active')).toBeVisible(); await assertSimplified(); await search.fill('');
    const find = page.getByLabel('搜索对象或组件', { exact: true }); await find.fill('验票灯'); await expect(row(lamp.id)).toBeVisible(); await expect(row(activity.root.id)).toBeVisible();
    await expect(quick(activity.child.id, 'active')).toBeEnabled(); await expect(row(activity.idleOwner.id)).toHaveCount(0); await find.fill('');
    await select(activity.liveProbe.id); await expect(inspector().getByRole('tab', { name: '组件设置', exact: true })).toBeVisible(); await expect(objectOptions()).toHaveCount(0);
    await inspector().locator('summary[aria-label="更多设置"]').click(); const menu = inspector().getByRole('menu', { name: '更多设置', exact: true });
    await expect(menu.getByRole('menuitem', { name: '对象状态与关联', exact: true })).toHaveCount(0); await page.keyboard.press('Escape'); await expect(menu).toBeHidden();
    await expect(button(page, '保存界面')).toBeDisabled(); assert.ok(bytes.equals(await fs.readFile(file))); await capture('07-legacy-control');
  });
  await check('位置整卡和单字段右键互不截获，来源标记支持键盘，更换或解除不覆盖设计值', async () => {
    await select(activity.root.id); const before = await read(); const frame = inspector().locator('[data-ui-transform-link]');
    const layout = frame.locator('[data-ui-inspector-group="layout"]'), summary = layout.locator(':scope > summary'); await open(layout);
    const source = frame.getByRole('note', { name: '界面变换来源', exact: true });
    const transformMenu = page.getByRole('menu', { name: '界面变换关联菜单', exact: true }), fieldMenu = page.getByRole('menu', { name: '属性控制菜单', exact: true });
    const horizontal = layout.locator('.field[data-ui-property="x"]'), xSource = horizontal.getByRole('note');
    await expect(source).toHaveText('页面输入：站台布局'); await expect(xSource).toContainText('站台横向位置');
    await expect(frame.locator('.ui-property-link-trigger, [data-ui-transform-link-trigger], .ui-transform-unlink')).toHaveCount(0);
    await summary.click({ button: 'right' }); await expect(transformMenu).toBeVisible(); await expect(fieldMenu).toHaveCount(0);
    await transformMenu.getByRole('menuitem', { name: '更换界面变换来源：偏移布局', exact: true }).click(); await expect(source).toHaveText('页面输入：偏移布局');
    const switched = await save(); assert.deepEqual(stateOf(switched, activity.root.id).transformInput, { pageId: activity.page.id, parameterId: 'station_shift' });
    await xSource.click({ button: 'right' }); await expect(fieldMenu).toBeVisible(); await expect(transformMenu).toHaveCount(0);
    await fieldMenu.getByRole('menuitem', { name: '关联参数…', exact: true }).click(); await expect(dialog().getByLabel('来源参数')).toHaveValue('qa_station_x');
    await button(dialog(), '取消').click(); await expect(dialog()).toHaveCount(0); await expect(button(page, '保存界面')).toBeDisabled();
    await source.focus(); await source.press('Shift+F10'); await expect(transformMenu).toBeVisible(); await expect(fieldMenu).toHaveCount(0); await capture('07b-transform-keyboard-menu');
    await transformMenu.getByRole('menuitem', { name: '解除界面变换关联', exact: true }).click(); await expect(source).toHaveCount(0);
    const detached = await save(), expected = structuredClone(members(before)); delete expected.find(item => item.id === activity.root.id)!.transformInput;
    assert.deepEqual(members(detached), expected); await expect(xSource).toContainText('站台横向位置');
    await summary.focus(); await summary.press('Shift+F10'); await transformMenu.getByRole('menuitem', { name: '关联界面变换：站台布局', exact: true }).click();
    assert.deepEqual(members(await save()), members(before)); await expect(source).toHaveText('页面输入：站台布局');
  });
  await check('旧版同名未知属性能分别从对象和文字成员修复，不动有效关联、设计值或其他记录', async () => {
    const repairs = (id: string) => inspector().locator(`[data-ui-property-repairs="${id}"]`);
    await select(activity.root.id); await expect(repairs(activity.root.id)).toHaveCount(0);
    await select(repairOwner.id); await open(card(repairText.id).locator('.ui-inline-component-card'));
    const baseline = await read(); const expected = structuredClone(baseline.ui);
    const expectedPage = expected.customPages.find(item => item.id === activity.page.id)!;
    const owners = [[repairOwner.id, '保存所选结果'], [repairText.id, '站房设备启用']] as const;
    for (const [id, sourceName] of owners) {
      await expect(repairs(id)).toHaveAccessibleName('待修复关联'); await expect(repairs(id).locator('[data-linked-property]')).toHaveCount(1);
      const entry = repairs(id).locator(`[data-linked-property="${oldProperty}"]`);
      await expect(entry.getByRole('alert')).toContainText(oldProperty); await expect(entry.getByRole('note')).toContainText(sourceName);
      await expect(entry.locator('button, svg')).toHaveCount(0);
    }
    await capture('07c-root-member-repair');
    for (const [id] of owners) {
      const note = repairs(id).getByRole('note', { name: `未识别属性：${oldProperty}控制来源`, exact: true });
      await note.click({ button: 'right' }); const menu = page.getByRole('menu', { name: '属性控制菜单', exact: true });
      await expect(menu.getByRole('menuitem', { name: '关联参数…', exact: true })).toBeDisabled();
      await expect(page.getByRole('menu', { name: '界面变换关联菜单', exact: true })).toHaveCount(0);
      await menu.getByRole('menuitem', { name: '默认设置', exact: true }).click(); await expect(repairs(id)).toHaveCount(0);
      delete expectedPage.components.find(item => item.id === id)!.propertyControls![oldProperty];
      const saved = await save(); assert.deepEqual(saved.ui, expected); assert.deepEqual(saved.variables, baseline.variables); assert.deepEqual(saved.blueprints, baseline.blueprints);
      if (id === repairOwner.id) await expect(repairs(repairText.id).getByRole('note')).toContainText('站房设备启用');
    }
    await expect(inspector().getByRole('group', { name: '待修复关联', exact: true })).toHaveCount(0);
  });
  await check('真实分栏器 199px：深色、浅色、实际自定义色的开关均可命中，无横向溢出', async () => {
    await select(activity.child.id); const results = [], windowWidth = await narrow();
    for (const theme of ['codexDark', 'codexLight', 'custom'] as const) {
      await setTheme(theme); await assertSimplified(); const sample = await snapshotGeometry();
      await expect(memberSwitch(activity.childClick.id)).not.toBeChecked(); const hits = await rightPanel().evaluate(element => {
        const bounds = element.getBoundingClientRect(); return Array.from(element.querySelectorAll<HTMLElement>('.ui-card-header-menu .ui-active-checkbox')).filter(item => item.offsetWidth && item.offsetHeight).map(item => {
          const box = item.getBoundingClientRect(); return { label: item.getAttribute('aria-label'), fits: box.width > 0 && box.left >= bounds.left - 1 && box.right <= bounds.right + 1 };
        });
      });
      assert.ok(hits.length > 0 && hits.every(item => item.fits));
      await quick(activity.child.id, 'active').click(); await state(lamp.id, false, true); await capture(`08-${theme}-199px`);
      await history('撤销'); await state(lamp.id, true, true); await expect(painted(lampText.id)).toBeVisible();
      results.push({ theme, windowWidth, sample, hits });
    }
    evidence.narrow = results; await size(1440); await page.getByRole('separator', { name: '调整右侧面板宽度', exact: true }).press('Home');
  });
  await check('保存并正常关闭重开：对象启停、可见性、子组件初值和本地开关偏好分别保持', async () => {
    const before = await read(); await quick(activity.child.id, 'active').click(); await state(lamp.id, false, true);
    const off = await save(); changedOnly(before, off, activity.child.id, 'active', false);
    await select(activity.root.id); await options(); await gameDisplay().uncheck(); await state(lamp.id, false, false); const saved = await save(); changedOnly(off, saved, activity.root.id, 'visible', false);
    await fs.writeFile(path.join(output, 'saved-project.json'), JSON.stringify(saved, null, 2)); await quit(); await launch(); await select(activity.root.id);
    assert.deepEqual(await read(), saved); await state(activity.root.id, true, false); await state(activity.child.id, false, false); await state(lamp.id, false, false);
    await expect(inspector()).toHaveAttribute('data-ui-component-switches', 'true'); await expect(memberSwitch(activity.image.id)).not.toBeChecked();
    await expect(memberSwitch(activity.click.id)).toBeChecked(); await expect(controlSwitch()).toBeChecked(); await expect(scriptSwitch(activity.disabledScript.id)).not.toBeChecked();
    await expect(objectOptions()).toHaveCount(0); await expect(quick(activity.root.id, 'active')).toBeDisabled(); await expect(button(page, '保存界面')).toBeDisabled(); await capture('09-reopened');
  });
  assert.deepEqual([...errors], []); report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.phase = phase; report.error = failure(error); process.exitCode = 1;
  if (page && !page.isClosed()) { await capture('failure').catch(() => undefined); await fs.writeFile(path.join(output, 'failure-accessibility.txt'), await page.locator('body').ariaSnapshot({ timeout: 3000 }).catch(() => '无法读取窗口')); }
} finally {
  try { await quit(); } catch (error) { report.status = 'failed'; report.closeError = failure(error); process.exitCode = 1; }
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try { if (app) throw new Error('自有进程未确认退出，保留夹具和用户配置目录。'); const cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []); }
  catch (error) { report.status = 'failed'; report.cleanupError = failure(error); process.exitCode = 1; }
  report.rendererErrors = [...errors]; await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(path.join(output, 'report.json'));
}
