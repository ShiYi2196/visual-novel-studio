import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { createProject, type Project, type UiComponent } from '../src/core/model';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { saveProject } from '../src/desktop/project-store';
import { addUiScriptBehavior, createUiBehaviorResource } from '../src/renderer/ui-behavior-authoring';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';

if (installedExecutable) throw new Error('仅验收本轮构建的隔离开发版，不启动安装版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/inspector-redesign-2026-11-28/editor');
fs.mkdirSync(parent, { recursive: true });
assert.equal(fs.realpathSync(parent).toLowerCase(), parent.toLowerCase());
const output = fs.mkdtempSync(path.join(parent, 'run-'));
const fixture = path.join(output, 'fixture'), profile = path.join(output, 'profile');
const projectFile = path.join(fixture, 'project.vns.json');
const isolated = { VNS_CONTENT_ROOT: path.join(profile, 'content'), TEMP: path.join(profile, 'temp'), TMP: path.join(profile, 'temp') };
const previousEnvironment = Object.fromEntries(Object.keys(isolated).map(key => [key, process.env[key]]));
const screenshots: string[] = [], errors = new Set<string>(), failures: string[] = [];
const checks: { name: string; passed: boolean; durationMs: number; failure?: string }[] = [];
const evidence: Record<string, unknown> = {};
const cleanup: { removed: string[]; absent: string[]; errors: { path: string; error: string }[] } = { removed: [], absent: [], errors: [] };
const processes: { pid?: number; exitCode: number | null; signal: string | null }[] = [];
const title = '灯塔来信 · 属性面板验收', objectName = '开始旅程', editedText = '从灯塔出发', editedColor = '#29695e';
const variable = { id: 'qa_caption_source', name: '标题文案', type: 'string' as const, initial: '继续旅程', persistent: false };
let app: ElectronApplication | undefined, page!: Page;
const inspector = () => page.locator('.ui-inspector:visible');
const scroll = () => page.locator('.inspector-scroll').filter({ has: inspector() });
const cards = () => inspector().locator('[data-ui-object-component]');
const card = (id: string) => inspector().locator(`[data-ui-object-component="${id}"]`);
const group = (id: string) => inspector().locator(`[data-ui-inspector-group="${id}"]`);
const tree = () => page.getByRole('tree', { name: '界面对象树', exact: true });
const row = (id: string) => tree().locator(`[data-hierarchy-id="${id}"]`);
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const read = (): Project => JSON.parse(fs.readFileSync(projectFile, 'utf8'));
const reason = (error: unknown) => error instanceof Error ? error.stack ?? error.message : String(error);

function makeFixture() {
  const project = createProject(title);
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.ui.pages = { main: { layout: 'custom' }, say: { layout: 'custom', showQuickMenu: false } };
  project.variables.push(variable);
  const owner = insertUiObject(project, 'ui:main', undefined, { name: objectName, x: .35, y: .42, width: .3, height: .16, layer: 10 });
  const panel = addUiObjectComponent(project, 'ui:main', owner.id, 'image', { name: '图像', style: { background: '#39475e' } });
  const text = addUiObjectComponent(project, 'ui:main', owner.id, 'text', { name: '文字', text: '启程', style: { align: 'center', fontSize: 30 } });
  const click = addUiObjectComponent(project, 'ui:main', owner.id, 'button', { name: '点击交互' });
  const legacy: UiComponent = { id: 'qa_legacy_title', page: 'main', kind: 'text', name: '原版标题', text: '灯塔来信', x: .22, y: .16, width: .56, height: .13, layer: 11 };
  project.ui.components.push(legacy);
  const logic = insertUiObject(project, 'ui:say', undefined, { name: '对白逻辑' });
  const sayBox = insertUiObject(project, 'ui:say', undefined, { name: '发言框', x: .12, y: .72, width: .76, height: .22, layer: 12 });
  const sayPanel = addUiObjectComponent(project, 'ui:say', sayBox.id, 'image', { name: '对白背景', style: { background: '#1e2533' } });
  const sayText = addUiObjectComponent(project, 'ui:say', sayBox.id, 'text', { name: '对白正文', text: '预览台词', style: { fontSize: 24 } });
  logic.controller = { version: 1, routes: [{ kind: 'text', binding: 'dialogue', targetId: sayText.id }] };
  const behavior = addUiScriptBehavior(project, 'ui:say', logic.id, createUiBehaviorResource(project, 'blueprint'));
  return { project, ids: { owner: owner.id, panel: panel.id, text: text.id, click: click.id, legacy: legacy.id, logic: logic.id, behavior, sayBox: sayBox.id, sayPanel: sayPanel.id, sayText: sayText.id } };
}

function component(project: Project, id: string) {
  const found = project.ui.components.find(item => item.id === id);
  assert.ok(found, `保存文件缺少组件 ${id}`);
  return found;
}

async function save() {
  const action = button(page, '保存界面');
  await expect(action, '编辑必须产生可保存的界面草稿').toBeEnabled();
  await action.click();
  await expect(page.locator('.ui-save-status')).toHaveText('已保存', { timeout: 30_000 });
  await expect(action).toBeDisabled();
  return read();
}

async function launch() {
  app = await launchDesktopFixture({ root, projectFile, profile, devUrl: '' });
  const child = app.process();
  processes.push({ pid: child.pid, exitCode: null, signal: null });
  page = await app.firstWindow();
  page.setDefaultTimeout(10_000);
  const context = page.context();
  context.on('weberror', event => errors.add('pageerror: ' + event.error().message));
  context.on('console', message => { if (message.type() === 'error') errors.add('console: ' + message.text()); });
  for (const error of await page.pageErrors()) errors.add('pageerror: ' + error.message);
  for (const message of await page.consoleMessages()) if (message.type() === 'error') errors.add('console: ' + message.text());
  await expect(page.locator('.project-title strong')).toHaveText(title, { timeout: 45_000 });
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
  await app.evaluate(({ BrowserWindow }, url) => {
    const editor = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === url);
    if (!editor) throw new Error('未找到开发版主窗口');
    if (editor.isMaximized()) editor.unmaximize();
    editor.setContentSize(1440, 900);
    editor.webContents.setZoomFactor(1);
    editor.webContents.setBackgroundThrottling(false);
  }, page.url());
  await expect.poll(() => page.evaluate(() => [window.innerWidth, window.innerHeight])).toEqual([1440, 900]);
  await page.locator('[data-workspace-tab="ui"]').click();
  await button(page.getByLabel('界面编辑模式', { exact: true }), '设计').click();
}

async function quit() {
  if (!app) return;
  const owned = app, child = owned.process();
  try {
    await owned.evaluate(({ BrowserWindow }) => { setImmediate(() => BrowserWindow.getAllWindows().forEach(window => window.close())); });
    await expect.poll(() => child.exitCode, { timeout: 15_000 }).toBe(0);
    assert.equal(child.signalCode, null);
  } finally {
    if (child.exitCode === null && child.signalCode === null) await owned.close();
    Object.assign(processes.at(-1)!, { exitCode: child.exitCode, signal: child.signalCode });
    app = undefined;
  }
}

async function selectObject(pageName: 'main' | 'say', id: string, name: string) {
  const picker = page.getByLabel('设计页面', { exact: true });
  if (await picker.inputValue() !== pageName) await picker.selectOption(pageName);
  await row(id).locator('.ui-hierarchy-caption').click();
  await expect(row(id)).toHaveAttribute('aria-selected', 'true');
  await expect(inspector().getByLabel('控件显示名称', { exact: true })).toHaveValue(name);
}

async function openGroup(id: string, open = true) {
  const section = group(id);
  if (await section.getAttribute('open') !== (open ? '' : null)) await section.locator(':scope > summary').click();
  await expect(section).toHaveJSProperty('open', open);
  return section;
}

async function settle() {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

async function capture(file: string) {
  await page.mouse.move(2, 2);
  await settle();
  await page.screenshot({ path: path.join(output, file), scale: 'css', animations: 'disabled', caret: 'hide' });
  screenshots.push(file);
}

async function check(name: string, work: () => Promise<void>) {
  const started = Date.now();
  try {
    await work();
    checks.push({ name, passed: true, durationMs: Date.now() - started });
  } catch (error) {
    const failure = reason(error);
    checks.push({ name, passed: false, durationMs: Date.now() - started, failure });
    failures.push(`${name}: ${failure}`);
    if (!page.isClosed()) {
      await capture(`failure-${checks.length.toString().padStart(2, '0')}.png`).catch(() => undefined);
      await page.keyboard.press('Escape').catch(() => undefined);
    }
  }
}

async function box(target: Locator) {
  const bounds = await target.boundingBox();
  assert.ok(bounds && bounds.width > 0 && bounds.height > 0, `没有可测量的边界：${target}`);
  return bounds;
}

async function assertGrid(items: Locator, columns: number, rows: number) {
  await expect(items).toHaveCount(columns * rows);
  const rectangles = await Promise.all((await items.all()).map(box));
  for (const [index, current] of rectangles.entries()) {
    const column = index % columns, rowIndex = Math.floor(index / columns);
    assert.ok(Math.abs(current.x - rectangles[column].x) <= 1 && Math.abs(current.y - rectangles[rowIndex * columns].y) <= 1, `${items}: 第 ${index + 1} 格未对齐`);
    if (column) assert.ok(current.x >= rectangles[index - 1].x + rectangles[index - 1].width - 1, '相邻列重叠');
    if (rowIndex) assert.ok(current.y >= rectangles[index - columns].y + rectangles[index - columns].height - 1, '相邻行重叠');
  }
  return rectangles;
}

async function inspectGeometry(label: string, together = false) {
  await settle();
  const geometry = await scroll().evaluate(element => {
    const viewport = element.getBoundingClientRect();
    const sticky = element.querySelector('.ui-inspector-header')!.getBoundingClientRect();
    const menus = Array.from(element.querySelectorAll<HTMLElement>('.ui-card-menu > summary'), item => {
      const bounds = item.getBoundingClientRect();
      return { label: item.getAttribute('aria-label') ?? '', width: bounds.width, height: bounds.height, right: bounds.right, after: getComputedStyle(item, '::after').content };
    });
    const groupSummaries = Array.from(element.querySelectorAll<HTMLElement>('details.ui-inspector-group > summary'), item => ({
      title: item.querySelector('.ui-group-title')?.textContent ?? '',
      after: getComputedStyle(item, '::after').content,
    }));
    return {
      width: element.clientWidth, scrollWidth: element.scrollWidth,
      right: viewport.right, top: Math.max(0, viewport.top, sticky.bottom), bottom: Math.min(innerHeight, viewport.bottom),
      menus, groupSummaries,
      cards: Array.from(element.querySelectorAll<HTMLElement>('[data-ui-object-component]'), shell => {
        const summary = shell.querySelector('.ui-inline-component-card > summary')!;
        const menu = shell.querySelector('.ui-card-header-menu summary')!.getBoundingClientRect();
        const heading = summary.getBoundingClientRect();
        const open = shell.querySelector<HTMLDetailsElement>('.ui-inline-component-card')?.open ?? false;
        const primary = shell.querySelector<HTMLElement>('[data-ui-design-field="background"] .ui-design-hex, .field[data-ui-property="text"] input, [aria-label="点击动作"]');
        const field = primary?.getBoundingClientRect();
        const overlaps = Array.from(summary.children).filter(child => {
          const bounds = child.getBoundingClientRect();
          return bounds.width > 0 && bounds.height > 0 && Math.min(bounds.right, menu.right) - Math.max(bounds.left, menu.left) > 1 && Math.min(bounds.bottom, menu.bottom) - Math.max(bounds.top, menu.top) > 1;
        }).map(child => child.textContent || child.tagName);
        return { id: shell.dataset.uiObjectComponent, open, top: heading.top, bottom: heading.bottom, width: heading.width, menuWidth: menu.width, overlaps, primary: field && { top: field.top, bottom: field.bottom, width: field.width, height: field.height } };
      }),
    };
  });
  evidence[label] = geometry;
  assert.ok(geometry.width > 0 && geometry.scrollWidth <= geometry.width + 1, `${label}: 横向溢出 ${geometry.scrollWidth}/${geometry.width}`);
  for (const menu of geometry.menus) {
    assert.equal(menu.after, 'none', `${label}: ${menu.label} 菜单按钮不得渲染 ::after (${menu.after})`);
    assert.ok(menu.width <= 30 && menu.height <= 30, `${label}: ${menu.label} 菜单按钮尺寸异常 (${menu.width}×${menu.height})`);
    assert.ok(menu.right <= geometry.right + 1, `${label}: ${menu.label} 菜单按钮超出面板右缘`);
  }
  for (const summary of geometry.groupSummaries) {
    assert.equal(summary.after, 'none', `${label}: 分组「${summary.title}」标题不得泄露 ::after (${summary.after})`);
  }
  for (const member of geometry.cards) {
    assert.ok(member.width > 0 && member.menuWidth > 0, `${label}: 卡片标题或操作按钮不可见`);
    assert.deepEqual(member.overlaps, [], `${label}: ${member.id} 标题或摘要与 ⋯ 重叠`);
  }
  if (together) {
    assert.equal(geometry.cards.length, 3);
    assert.ok(geometry.cards[0].top >= geometry.top - 1 && geometry.cards[1].bottom <= geometry.bottom + 1, `${label}: 首屏至少应同时看到前两张组件卡片 (${geometry.top}–${geometry.bottom})`);
    let previousBottom = -Infinity;
    for (const member of geometry.cards) {
      assert.equal(member.open, true, `${label}: ${member.id} 卡片应默认展开`);
      assert.ok(member.top >= previousBottom - 1, `${label}: ${member.id} 卡片与上方卡片重叠`);
      assert.ok(member.primary && member.primary.width > 0 && member.primary.height > 0, `${label}: ${member.id} 的主要编辑字段未同页直接展开显示`);
      previousBottom = member.primary.bottom;
    }
  }
  return geometry;
}

async function objectMenu() {
  const trigger = inspector().locator('summary[aria-label="更多设置"]');
  const menu = inspector().getByRole('menu', { name: '更多设置', exact: true });
  if (!await menu.isVisible()) await trigger.click();
  await expect(menu).toBeVisible();
  return menu;
}

async function chooseObjectAction(name: string) {
  await (await objectMenu()).getByRole('menuitem', { name, exact: true }).click();
}

try {
  for (const directory of [isolated.TEMP, path.join(isolated.VNS_CONTENT_ROOT, 'templates'), path.join(isolated.VNS_CONTENT_ROOT, 'extensions')]) fs.mkdirSync(directory, { recursive: true });
  Object.assign(process.env, isolated);
  const { project, ids } = makeFixture();
  await saveProject(projectFile, project);
  const baseline = read();
  evidence.ids = ids;
  await launch();
  const selectMain = () => selectObject('main', ids.owner, objectName);
  const canvasObject = page.locator(`.ui-canvas [data-component-id="${ids.owner}"]`);
  const preview = inspector().locator('[aria-label="控件预览"]');
  const layout = group('layout');

  await check('1A · 对象内联卡片与默认折叠', async () => {
    await selectMain();
    await expect(inspector()).toHaveAttribute('data-ui-object-root', 'true');
    await expect(layout.locator(':scope > summary .ui-group-title')).toHaveText('位置与大小');
    await expect(layout).toHaveJSProperty('open', false);
    await expect(inspector().locator('.ui-meta-chip').filter({ hasText: /^基础界面$/ })).toBeHidden();
    await expect(inspector().locator('.ui-property-control-hint, .ui-blueprint-capabilities, [data-ui-inspector-group="capabilities"], [data-ui-inspector-group="children"], [data-ui-inspector-group="layout-children"], [data-ui-inspector-group="arrange"], [data-ui-inspector-group="repeat"]')).toHaveCount(0);
    await expect(cards()).toHaveCount(3);
    for (const [id, name] of [[ids.panel, '图像'], [ids.text, '文字'], [ids.click, '点击交互']]) await expect(card(id).locator('.ui-inline-component-card > summary .ui-group-title')).toHaveText(name);
    await scroll().evaluate(element => { element.scrollTop = 0; });
    await inspectGeometry('initialViewport', true);
  });

  await check('1B · 三个组件分别编辑、逐次保存、不串写', async () => {
    await selectMain();
    const expected = structuredClone(baseline);
    await openGroup(`member-${ids.text}`);
    await card(ids.text).getByRole('textbox', { name: '文字', exact: true }).fill(editedText);
    component(expected, ids.text).text = editedText;
    assert.deepEqual((await save()).ui.components, expected.ui.components, '文字编辑必须只更改文字成员');
    await openGroup(`member-${ids.panel}`);
    await card(ids.panel).locator('[data-ui-design-field="background"] .ui-design-hex').fill(editedColor);
    component(expected, ids.panel).style!.background = editedColor;
    assert.deepEqual((await save()).ui.components, expected.ui.components, '底色编辑必须只更改底板成员');
    await openGroup(`member-${ids.click}`);
    await card(ids.click).getByLabel('点击动作', { exact: true }).selectOption('start');
    component(expected, ids.click).action = 'start';
    assert.deepEqual((await save()).ui.components, expected.ui.components, '点击动作必须只更改交互成员');
    await scroll().evaluate(element => { element.scrollTop = 0; });
    await capture('01-button-object-inline-cards.png');
    await inspectGeometry('editedViewport', true);
  });

  await check('2 · 九宫格位置参照保持画布位置，位置尺寸为 2×2', async () => {
    await selectMain();
    await openGroup('layout');
    const presets = layout.getByRole('group', { name: '位置参照预设', exact: true });
    const fields = layout.locator('.ui-rect-transform-grid > .field');
    await expect(fields.locator('.field-label')).toHaveText(['X', 'Y', '宽', '高']);
    assert.deepEqual(await presets.getByRole('button').evaluateAll(elements => elements.map(element => element.getAttribute('aria-label'))), ['左上', '上中', '右上', '左中', '居中', '右中', '左下', '下中', '右下'].map(name => '位置参照：' + name));
    await expect(button(presets, '位置参照：左上')).toHaveAttribute('aria-pressed', 'true');
    const before = await box(canvasObject), beforeSave = read();
    const expected = structuredClone(beforeSave), owner = component(expected, ids.owner);
    owner.layout = { version: 1, ...owner.layout, anchorX: .5, anchorY: .5 };
    owner.x = Number((owner.x - .5).toFixed(6)); owner.y = Number((owner.y - .5).toFixed(6));
    const center = button(presets, '位置参照：居中');
    await center.click();
    await expect(center).toHaveAttribute('aria-pressed', 'true');
    await expect(layout.getByLabel('横向位置 %', { exact: true })).toHaveValue(String(Number((owner.x * 100).toFixed(4))));
    await expect(layout.getByLabel('纵向位置 %', { exact: true })).toHaveValue(String(Number((owner.y * 100).toFixed(4))));
    assert.deepEqual((await save()).ui.components, expected.ui.components, '只应改变根对象的参照点和补偿偏移');
    await settle();
    const after = await box(canvasObject);
    evidence.anchor = { before, after, presets: await assertGrid(presets.getByRole('button'), 3, 3), fields: await assertGrid(fields, 2, 2), layout: owner.layout, x: owner.x, y: owner.y };
    await capture('02-rect-transform-anchor-grid.png');
    for (const key of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(after[key] - before[key]) <= 1, `切换位置参照后画布 ${key} 偏移超过 1px`);
    await inspectGeometry('anchorViewport');
    await openGroup('layout', false);
  });

  await check('3 · 右键关联与同对象组件持续可见', async () => {
    await selectMain();
    await openGroup(`member-${ids.text}`);
    const field = card(ids.text).locator('.field[data-ui-property="text"]');
    await expect(field.locator('.ui-property-link-trigger')).toHaveCount(0);
    await field.locator('.field-label').click({ button: 'right' });
    await page.getByRole('menu', { name: '属性控制菜单' }).getByRole('menuitem', { name: '关联参数…' }).click();
    const dialog = page.getByRole('dialog', { name: '属性控制设置' });
    await dialog.getByLabel('控制方式').selectOption({ label: '跟随参数' });
    await dialog.getByLabel('来源参数').selectOption(variable.id);
    const before = read();
    await button(dialog, '应用设置').click();
    await expect(dialog).toHaveCount(0);
    const saved = await save(), savedText = component(saved, ids.text);
    const binding = savedText.propertyControls?.text;
    assert.ok(binding);
    assert.equal(binding.mode, 'follow'); assert.equal(binding.parameterId, variable.id);
    assert.equal(saved.variables.find(item => item.id === variable.id)?.type, 'string');
    const expected = structuredClone(before);
    component(expected, ids.text).propertyControls = { text: binding };
    assert.deepEqual(saved.ui.components, expected.ui.components);
    await expect(inspector().locator('.ui-inspector-filter-bar')).toHaveCount(0);
    await expect(cards()).toHaveCount(3);
    await expect(field.getByLabel('文字控制来源', { exact: true })).toHaveText(`跟随：${variable.name}`);
    await expect(layout).toBeVisible();
    await capture('03-field-context-association.png');
    await inspectGeometry('linkedViewport');
    await expect(field).toHaveAttribute('data-ui-property-bound', 'true');
  });

  await check('4A · 对象菜单：单独预览与蓝图能力标签页', async () => {
    await selectMain();
    await expect(preview).toHaveCount(0);
    await chooseObjectAction('单独预览对象');
    await expect(preview).toBeVisible();
    const menu = await objectMenu();
    await expect(menu.getByRole('menuitem', { name: '单独预览对象' })).toHaveClass(/\bactive\b/);
    await capture('04-object-menu-and-preview.png');
    await chooseObjectAction('查看蓝图可用项…');
    const dialog = page.locator('.ui-capabilities-dialog:modal');
    await expect(dialog).toBeVisible();
    const tabs = dialog.getByRole('tablist', { name: '查看组件能力' });
    await expect(tabs.getByRole('tab')).toHaveCount(4);
    await expect(tabs.getByRole('tab', { name: `${objectName}（对象）`, exact: true })).toHaveAttribute('aria-selected', 'true');
    for (const name of ['图像', '点击交互', '文字']) {
      const tab = tabs.getByRole('tab', { name, exact: true });
      await tab.click(); await expect(tab).toHaveAttribute('aria-selected', 'true');
    }
    await expect(dialog.locator('[data-ui-property-capability="text"] dt')).toContainText('文字');
    await capture('05-capabilities-dialog.png');
    await button(dialog, '关闭蓝图可用项').click();
    await expect(dialog).toHaveCount(0);
    await chooseObjectAction('单独预览对象');
    await expect(preview).toHaveCount(0);
  });

  await check('4B · 前移和后移一层只修改对象层级', async () => {
    await selectMain();
    const expected = read(), owner = component(expected, ids.owner), sibling = component(expected, ids.legacy);
    assert.equal(owner.layer, 10); assert.equal(sibling.layer, 11);
    for (const [name, layer] of [['前移一层', 12], ['后移一层', 10]] as const) {
      await chooseObjectAction(name); owner.layer = layer;
      assert.deepEqual((await save()).ui.components, expected.ui.components, name);
    }
  });

  await check('5 · 分类添加菜单、按需展开排列和重复行', async () => {
    await selectMain();
    const before = read();
    await expect(group('arrange')).toHaveCount(0); await expect(group('repeat')).toHaveCount(0);
    const add = button(inspector(), '为当前对象添加组件');
    const menu = inspector().locator('.ui-categorized-add-menu:popover-open');
    await add.click();
    await expect(menu.locator('.ui-add-category-title')).toHaveText(['显示内容', '交互与输入', '布局与列表', '页面与自定义逻辑']);
    await capture('06-categorized-add-menu.png');
    const layoutCategory = menu.locator('.ui-add-category').filter({ hasText: '布局与列表' });
    await button(layoutCategory, '开启排列子对象').click();
    await expect(menu).toHaveCount(0);
    await expect(group('arrange')).toHaveJSProperty('open', true);
    await expect(group('arrange').getByLabel('前景子项排列', { exact: true })).toHaveValue('absolute');
    await expect(group('repeat')).toHaveCount(0);
    await capture('07-on-demand-arrange.png');
    await inspectGeometry('arrangeViewport');
    await add.click(); await button(layoutCategory, '开启每条记录显示一行').click();
    await expect(group('repeat')).toHaveJSProperty('open', true);
    await expect(button(group('repeat'), '设置父对象')).toBeVisible();
    await expect(button(page, '保存界面')).toBeDisabled();
    assert.deepEqual(read().ui.components, before.ui.components, '打开配置不应自动写入排列或重复行');
  });

  await check('6A · 逻辑对象优先显示控制器和行为', async () => {
    await selectObject('say', ids.logic, '对白逻辑');
    await expect(inspector().locator('.ui-meta-chip').filter({ hasText: /^(逻辑对象|界面对象)$/ })).toHaveCount(0);
    await expect(row(ids.logic).getByRole('checkbox', { name: '启用对象 对白逻辑', exact: true })).toBeChecked();
    await expect(row(ids.logic).locator('[data-ui-hierarchy-state="visible"]')).toHaveCount(0);
    await expect(cards()).toHaveCount(0);
    await expect(layout).toHaveJSProperty('open', false);
    const controller = group('page-controller'), behavior = group(`script-behavior-${ids.behavior}`);
    await expect(controller.locator(`[data-ui-page-controller="${ids.logic}"]`)).toBeVisible();
    await expect(behavior.locator(`[data-ui-behavior-instance="${ids.behavior}"]`)).toBeVisible();
    const layoutBox = await box(layout);
    for (const section of [controller, behavior]) {
      const bounds = await box(section);
      assert.ok(bounds.y + bounds.height <= layoutBox.y + 1, '控制器和行为必须排在位置与大小之前');
    }
    await scroll().evaluate(element => { element.scrollTop = 0; });
    await capture('08-logic-only-object.png');
    await inspectGeometry('logicViewport');
  });

  await check('6B · 旧版平面控件可编辑且不转换', async () => {
    await selectObject('main', ids.legacy, '原版标题');
    await expect(inspector().locator('.ui-object-attachment-scope')).toContainText('旧版控件');
    await expect(inspector().locator('[data-ui-object-components]')).toHaveCount(0);
    const before = read();
    assert.deepEqual(component(before, ids.legacy), component(baseline, ids.legacy));
    if (await layout.getAttribute('open') !== null) await openGroup('layout', false);
    const content = await openGroup('content');
    const input = content.getByRole('textbox', { name: '文字', exact: true });
    await input.fill('灯塔来信 · 序章');
    component(before, ids.legacy).text = '灯塔来信 · 序章';
    assert.deepEqual((await save()).ui.components, before.ui.components, '只允许修改原控件的文字，不得包装、拆分或生成新成员');
    await scroll().evaluate(element => { element.scrollTop = 0; });
    await capture('09-legacy-control.png');
    await inspectGeometry('legacyViewport');
  });

  await check('6C · 窄属性栏无水平溢出，卡片摘要与菜单不相撞', async () => {
    await selectMain();
    const divider = page.getByRole('separator', { name: '调整右侧面板宽度', exact: true });
    const wide = await box(scroll());
    for (let step = 0; step < 10 && Number(await divider.getAttribute('aria-valuenow')) > 15; step++) await divider.press('ArrowRight');
    try {
      await expect(divider).toHaveAttribute('aria-valuenow', '15');
      const narrow = await inspectGeometry('narrowCards');
      assert.ok(narrow.width < wide.width && narrow.width <= 272, `未实际进入窄栏：${wide.width} → ${narrow.width}`);
      assert.equal(narrow.cards.length, 3);
      await openGroup('layout');
      await inspectGeometry('narrowRectTransform');
      await assertGrid(layout.locator('.ui-rect-transform-grid > .field'), 2, 2);
      await capture('10-narrow-inspector.png');
      await openGroup('layout', false);
    } finally {
      await divider.press('Home');
    }
  });

  await check('6D · 通过控制器定位附属组件，保持所属对象并自动展开高亮内联卡片', async () => {
    await selectObject('say', ids.sayBox, '发言框');
    await openGroup(`member-${ids.sayText}`, false);
    await selectObject('say', ids.logic, '对白逻辑');
    const locateButton = group('page-controller').locator('[data-ui-controller-route="text:dialogue"]').getByRole('button', { name: '定位目标', exact: true });
    await expect(locateButton).toBeVisible();
    await locateButton.click();
    await expect(row(ids.sayBox)).toHaveAttribute('aria-selected', 'true');
    await expect(inspector()).toHaveAttribute('data-ui-object-root', 'true');
    await expect(inspector().getByLabel('控件显示名称', { exact: true })).toHaveValue('发言框');
    await expect(inspector().locator(`[data-ui-object-components="${ids.sayBox}"]`)).toBeVisible();
    await expect(cards()).toHaveCount(2);
    await expect(card(ids.sayText)).toHaveAttribute('data-ui-member-focused', 'true');
    await expect(inspector().locator('[data-ui-member-focused="true"]')).toHaveCount(1);
    await expect(group(`member-${ids.sayText}`)).toHaveJSProperty('open', true);
    await expect(group(`member-${ids.sayText}`).locator(':scope > summary')).toBeInViewport();
    await capture('11-focused-attached-member.png');
    await inspectGeometry('focusedMemberViewport');
  });
} catch (error) {
  failures.push(reason(error));
  if (page && !page.isClosed()) await capture('failure.png').catch(() => undefined);
} finally {
  try { await quit(); } catch (error) { failures.push('关闭 Electron：' + reason(error)); }
  for (const [key, value] of Object.entries(previousEnvironment)) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  for (const target of [fixture, profile]) {
    try {
      assert.equal(fs.realpathSync(output).toLowerCase(), output.toLowerCase());
      assert.equal(path.dirname(target), output);
      if (!fs.existsSync(target)) { cleanup.absent.push(target); continue; }
      assert.equal(fs.realpathSync(target).toLowerCase(), target.toLowerCase());
      fs.rmSync(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
      assert.ok(!fs.existsSync(target)); cleanup.removed.push(target);
    } catch (error) { cleanup.errors.push({ path: target, error: String(error) }); }
  }
  if (errors.size) failures.push('页面或控制台错误：' + [...errors].join('\n'));
  if (cleanup.errors.length) failures.push('临时目录未清理：' + JSON.stringify(cleanup.errors));
  const report = path.join(output, 'report.json');
  fs.writeFileSync(report, JSON.stringify({ passed: !failures.length, checks, errors: [...errors], failure: failures.length ? failures.join('\n\n') : undefined, screenshots, processes, evidence, cleanup }, null, 2));
  console.log(report);
  if (failures.length) { console.error(failures.join('\n\n')); process.exitCode = 1; }
}
