import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject, type UiComponent } from '../src/core/model';
import { insertUiTemplate } from '../src/core/ui-component-templates';
import { saveProject } from '../src/desktop/project-store';
import { colorContrast } from '../src/renderer/editor-theme';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { uiFixturePng } from './lib/ui-fixture-image';

if (process.env.VNS_INSTALLED_EXE) throw new Error('本用例仅使用开发版。');
const root = path.resolve('.'), output = path.join(root, 'artifacts/ui-inspector-preview', 'editor-' + randomUUID().slice(0, 8));
const profile = path.join(output, 'profile'), file = path.join(output, 'project', 'project.vns.json');
const project = createProject('固定控件预览验收');
project.width = 1000; project.height = 700; project.ui.components = [];
project.ui.pages = { main: { layout: 'custom' }, save: { layout: 'custom' }, preferences: { layout: 'custom' } };
project.assets.push({ id: 'icon', kind: 'image', name: '按钮图标', path: 'assets/icon.png', width: 8, height: 8 });
project.assets.push({ id: 'hover_icon', kind: 'image', name: '交互测试图', path: 'assets/hover.png', width: 8, height: 8 });
project.variables.push({ id: 'available', name: '按钮可用', type: 'boolean', initial: false, persistent: false });
const button = insertUiTemplate(project, 'ui:main', 'imageButton');
button.name = '开始游戏'; button.text = '开始游戏'; button.action = 'start'; button.style = { ...button.style, hoverBackground: '#8b693d' };
const icon = project.ui.components.find(item => item.parentId === button.id)!; icon.assetId = 'icon';
const simple = (id: string, kind: UiComponent['kind'], extra: Partial<UiComponent> = {}): UiComponent => ({ id, kind, page: 'main', text: id, x: .2, y: .6, width: .3, height: .08, ...extra });
project.ui.components.push(simple('locked_state', 'button', { propertyControls: { enabled: { mode: 'follow', parameterId: 'available' } } }), simple('media', 'video'), simple('list', 'saveSlots', { page: 'save' }));
const volume = insertUiTemplate(project, 'ui:preferences', 'volumeRow');
const slider = project.ui.components.find(item => item.parentId === volume.id && item.templatePart === 'slider')!;
const checks: string[] = [], errors: string[] = [];
const report: Record<string, unknown> = { status: 'running', checks, errors };
let app: ElectronApplication | undefined, page: Page;
const shell = () => page.locator('.ui-inspector');
const panel = () => shell().getByRole('region', { name: '控件预览', exact: true });
const surface = () => panel().locator('[data-ui-appearance-preview]');
const pin = () => panel().getByRole('button', { name: '固定预览', exact: true });
const showChildren = () => panel().getByRole('checkbox', { name: '显示子对象', exact: true });
const mode = () => panel().getByLabel('外观预览状态', { exact: true });
const dirty = () => page.getByRole('button', { name: '保存界面', exact: true });
const sample = (id: string) => surface().locator(`[data-sample-id="${id}"]`);
const canvas = (id: string) => page.locator(`.ui-canvas [data-component-id="${id}"]`);
const hierarchy = (id: string) => page.locator(`[data-hierarchy-id="${id}"] .ui-hierarchy-caption`);
const select = (id: string) => hierarchy(id).click();
const rect = async (locator: Locator) => { const box = await locator.boundingBox(); assert.ok(box); return box; };
async function setInspectorWidth(width: number) {
  const dock = page.locator('[data-dock-panel="inspector"]'), divider = await rect(page.getByRole('separator', { name: '调整右侧面板宽度', exact: true }));
  const delta = (await rect(dock)).width - width, start = divider.x + divider.width / 2;
  if (Math.abs(delta) > 1) {
    await page.mouse.move(start, divider.y + 20); await page.mouse.down(); await page.mouse.move(start + delta, divider.y + 20, { steps: 6 }); await page.mouse.up();
  }
  assert.ok(Math.abs((await rect(dock)).width - width) <= 8); return dock;
}
async function assertHeaderOrder() {
  const tools = panel().locator('.ui-inspector-preview-tools');
  const boxes = await Promise.all([tools.getByRole('button', { name: '控件预览', exact: true }), showChildren().locator('..'), mode(), pin()].map(rect));
  for (let index = 1; index < boxes.length; index++) assert.ok(boxes[index - 1].x + boxes[index - 1].width <= boxes[index].x + 1, JSON.stringify(boxes));
  assert.ok(Math.max(...boxes.map(box => box.y)) < Math.min(...boxes.map(box => box.y + box.height)), JSON.stringify(boxes));
}
async function open() {
  app = await launchDesktopFixture({ root, projectFile: file, profile }); page = await app.firstWindow(); page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; if (win.isMaximized()) win.unmaximize(); win.setContentSize(1300, 730); win.webContents.setBackgroundThrottling(false); });
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
  await page.locator('[data-workspace-tab="ui"]').click();
}
async function close() {
  if (!app) return;
  const child = app.process(); await app.close(); await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true); app = undefined;
}
async function check(name: string, run: () => Promise<void>) { report.phase = name; await run(); checks.push(name); console.log('通过：' + name); }
async function assertFieldClear(field: Locator) {
  await expect.poll(async () => {
    const [target, preview, scroll] = await Promise.all([rect(field), rect(panel()), rect(page.locator('.ui-inspector-shell > .inspector-scroll'))]);
    return target.y >= preview.y + preview.height - 1 && target.y + target.height <= scroll.y + scroll.height + 1;
  }).toBe(true);
}

try {
  await fs.mkdir(path.join(path.dirname(file), 'assets'), { recursive: true });
  await fs.writeFile(path.join(path.dirname(file), 'assets/icon.png'), uiFixturePng());
  await fs.writeFile(path.join(path.dirname(file), 'assets/hover.png'), uiFixturePng());
  await saveProject(file, project); const original = await fs.readFile(file, 'utf8');
  await open(); await select(button.id);
  await check('名称下方默认整控件，开关只影响预览、不改画布或作品', async () => {
    await expect(pin()).toHaveAttribute('aria-pressed', 'false'); await expect(showChildren()).toBeChecked(); await assertHeaderOrder();
    const name = await rect(shell().getByLabel('控件显示名称', { exact: true })); assert.ok((await rect(panel())).y >= name.y + name.height);
    await expect(sample(button.id)).toHaveText('开始游戏'); await expect(sample(icon.id).locator('svg image')).toHaveCount(1);
    await showChildren().uncheck(); await expect(sample(icon.id)).toHaveCount(0); await expect(canvas(icon.id)).toBeVisible(); await expect(sample(button.id)).toBeVisible();
    await showChildren().check(); await surface().click(); await expect(shell().getByLabel('控件显示名称')).toHaveValue('开始游戏');
    await expect(dirty()).toBeDisabled();
  });
  await check('独立固定、窄栏滚动、字号实时预览和一次键盘撤销', async () => {
    const dock = await setInspectorWidth(260);
    await pin().click(); await expect(showChildren()).toBeChecked(); await assertHeaderOrder();
    await shell().getByRole('button', { name: '配置文字组件', exact: true }).click();
    const title = shell().getByLabel('按钮文字', { exact: true }); await expect(title).toBeFocused(); await assertFieldClear(title);
    await shell().getByLabel('搜索控件属性').fill('标题字号');
    const size = shell().getByLabel('标题字号', { exact: true }); await size.click(); await assertFieldClear(size);
    const initial = await size.inputValue(), before = await sample(button.id).evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    await size.fill(String(Number(initial) + 6)); await size.press('Tab');
    await expect.poll(() => sample(button.id).evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThan(before);
    await page.keyboard.press('Control+z'); await expect(size).toHaveValue(initial); await expect(dirty()).toBeDisabled(); await expect(pin()).toHaveAttribute('aria-pressed', 'true');
    const pathBar = await rect(shell().locator('.ui-inspector-header')), preview = await rect(panel()); assert.ok(preview.y >= pathBar.y + pathBar.height - 2);
    assert.ok(await panel().evaluate(element => element.scrollWidth <= element.clientWidth + 1));
    await dock.screenshot({ path: path.join(output, 'pinned-narrow.png') });
    const scroller = page.locator('.ui-inspector-shell > .inspector-scroll');
    await shell().getByRole('button', { name: '清除属性搜索', exact: true }).click();
    await scroller.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect.poll(async () => Math.abs((await rect(panel())).y - ((await rect(shell().locator('.ui-inspector-header'))).y + (await rect(shell().locator('.ui-inspector-header'))).height))).toBeLessThan(3);
    await pin().click(); await scroller.evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect.poll(async () => (await rect(panel())).y + (await rect(panel())).height < (await rect(scroller)).y).toBe(true);
    await scroller.evaluate(element => { element.scrollTop = 0; }); await pin().click();
  });
  await check('状态同步与覆盖原因；固定后仍跟随新选中对象', async () => {
    await mode().selectOption('hover'); await expect(canvas(button.id)).toHaveAttribute('data-preview-state', 'hover');
    await expect(sample(icon.id)).toHaveAttribute('data-preview-state', 'hover'); await expect(sample(button.id)).toHaveCSS('background-color', 'rgb(139, 105, 61)');
    const disclosure = panel().getByRole('button', { name: '控件预览', exact: true }); await disclosure.click(); await expect(surface()).toHaveCount(0);
    await expect(mode()).toHaveValue('hover'); await expect(showChildren()).toBeVisible(); await disclosure.click(); await expect(sample(icon.id)).toBeVisible();
    await select('locked_state'); await expect(showChildren()).toHaveCount(0); await expect(mode()).toHaveValue('hover');
    await expect(surface()).toHaveAttribute('data-preview-state', 'disabled'); await expect(panel().getByRole('status')).toHaveText('当前显示：不可用（参数控制）');
    await expect(sample(button.id)).toHaveCount(0); await expect(pin()).toHaveAttribute('aria-pressed', 'true'); await expect(dirty()).toBeDisabled();
  });
  await check('多选、页面设置、媒体与列表不遗留预览；音量行可预览子滑条', async () => {
    await select(button.id); await hierarchy('locked_state').click({ modifiers: ['Control'] }); await expect(page.locator('[data-ui-multi-count]')).toHaveAttribute('data-ui-multi-count', '2'); await expect(panel()).toHaveCount(0);
    await select(button.id); await shell().getByRole('tab', { name: '页面设置' }).click(); await expect(panel()).toHaveCount(0);
    await shell().getByRole('tab', { name: '组件设置' }).click(); await expect(pin()).toHaveAttribute('aria-pressed', 'true');
    await select('media'); await expect(panel()).toHaveCount(0); await expect(shell().locator('video, canvas')).toHaveCount(0);
    await page.getByLabel('设计页面', { exact: true }).selectOption('save'); await select('list'); await expect(panel()).toHaveCount(0);
    await page.getByLabel('设计页面', { exact: true }).selectOption('preferences'); await select(volume.id); await expect(sample(slider.id).locator('.ui-preference-track')).toBeVisible();
    await showChildren().uncheck(); await expect(sample(slider.id)).toHaveCount(0); await expect(canvas(slider.id)).toBeVisible(); await expect(dirty()).toBeDisabled();
  });
  await check('重启记住独立偏好，工程文件保持原样', async () => {
    await close(); await open(); await page.getByLabel('设计页面', { exact: true }).selectOption('main'); await select(button.id);
    await expect(showChildren()).not.toBeChecked(); await expect(pin()).toHaveAttribute('aria-pressed', 'true'); await expect(sample(icon.id)).toHaveCount(0);
    await expect(dirty()).toBeDisabled(); assert.equal(await fs.readFile(file, 'utf8'), original); assert.deepEqual(errors, []);
  });
  await check('展开分组的左线和底线止于最后一项，明暗主题、窄栏、键盘与搜索展开', async () => {
    const image = shell().locator('[data-ui-inspector-group="template-instance"]'), icons = image.locator('[data-ui-inspector-group="image-interaction-icons"]');
    const summary = icons.locator(':scope > summary'), lastField = icons.getByRole('button', { name: '浏览禁用图标', exact: true });
    const outside = image.getByRole('button', { name: '编辑内部结构', exact: true });
    await pin().click(); await expect(icons).toHaveJSProperty('open', false); await summary.click(); await expect(icons).toHaveJSProperty('open', true);
    for (const [theme, width] of [['codexLight', 360], ['codexDark', 260]] as const) {
      await setInspectorWidth(width);
      await page.evaluate(value => { localStorage.setItem('vns:editor-theme', value); window.dispatchEvent(new StorageEvent('storage', { key: 'vns:editor-theme' })); }, theme);
      await expect(page.locator('html')).toHaveAttribute('data-editor-theme', theme);
      await image.evaluate(element => element.scrollIntoView({ block: 'center' }));
      const screenshot = PNG.sync.read(await image.screenshot({ path: path.join(output, `group-scope-${theme}.png`), scale: 'device' }));
      const [frame, group, last, next] = await Promise.all([image, icons, lastField, outside].map(rect));
      assert.ok(last.y + last.height < group.y + group.height && next.y > group.y + group.height);
      assert.ok(await icons.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
      const pixel = (column: number, row: number) => { const offset = (row * screenshot.width + column) * 4; return '#' + screenshot.data.subarray(offset, offset + 3).toString('hex'); };
      const scale = await page.evaluate(() => window.devicePixelRatio);
      const left = Math.round((group.x - frame.x) * scale), top = Math.round((group.y - frame.y) * scale);
      const middle = top + Math.round(group.height * scale / 2), bottom = Math.round((group.y + group.height - frame.y) * scale);
      const paper = pixel(left - 3, middle);
      for (const row of [top + 6, middle, bottom - 6]) assert.ok([left - 1, left, left + 1, left + 2].some(column => colorContrast(pixel(column, row), paper) >= 3), `${theme}: 左线对比不足`);
      assert.ok([bottom - 2, bottom - 1, bottom, bottom + 1].some(row => colorContrast(pixel(left + 12, row), paper) >= 3), `${theme}: 底线对比不足`);
      assert.equal(pixel(left + 1, bottom + 3), paper, `${theme}: 组外仍有左线`);
    }
    await summary.press('Space'); await expect(icons).toHaveJSProperty('open', false); await expect(lastField).toBeHidden(); await expect(outside).toBeVisible();
    await shell().getByLabel('搜索控件属性').fill('悬停图标'); await expect(icons).toHaveJSProperty('open', true); await expect(lastField).toBeVisible();
    await shell().getByRole('button', { name: '清除属性搜索', exact: true }).click(); await expect(icons).toHaveJSProperty('open', false);
    await pin().click(); await expect(dirty()).toBeDisabled();
  });
  await check('由交互直达图片组件，各状态图标独立于整颗按钮底图，并在预演接受真实鼠标输入', async () => {
    await showChildren().check(); await pin().click();
    await shell().getByRole('button', { name: '配置交互组件', exact: true }).click();
    const interaction = shell().locator('[data-ui-inspector-group="interaction"]');
    await expect(interaction.locator('[data-ui-inspector-group="appearance"] > summary .ui-group-title')).toHaveText('按钮底图与边框');
    await interaction.getByRole('button', { name: '设置交互图标', exact: true }).click();
    const icons = shell().locator('[data-ui-inspector-group="image-interaction-icons"]');
    await expect(icons).toHaveJSProperty('open', true);
    for (const label of ['悬停图标', '按下图标', '选中图标', '禁用图标']) await expect(icons.getByRole('button', { name: '浏览' + label, exact: true })).toBeVisible();
    const pick = async (label: string, name: string) => {
      await icons.getByRole('button', { name: '浏览' + label, exact: true }).click();
      await page.getByRole('dialog', { name: label + '资源浏览器', exact: true }).getByRole('button', { name, exact: true }).dblclick();
    };
    await pick('悬停图标', '预览资源 交互测试图');
    const art = sample(icon.id).locator('[data-ui-image-source]');
    for (const [state, expected] of [['idle', 'icon'], ['hover', 'hover_icon'], ['pressed', 'hover_icon'], ['selected', 'hover_icon'], ['disabled', 'icon']]) {
      await mode().selectOption(state); await expect(art).toHaveAttribute('data-ui-image-source', expected);
    }
    await pick('按下图标', '预览资源 按钮图标'); await mode().selectOption('pressed'); await expect(art).toHaveAttribute('data-ui-image-source', 'icon');
    await pick('按下图标', '沿用悬停图标'); await expect(art).toHaveAttribute('data-ui-image-source', 'hover_icon');
    await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect(art).toHaveAttribute('data-ui-image-source', 'icon');
    await dirty().click(); await expect(page.locator('.ui-save-status')).toHaveText('已保存', { timeout: 30000 }); await expect(dirty()).toBeDisabled();
    const saved = JSON.parse(await fs.readFile(file, 'utf8')), before = JSON.parse(original);
    for (const item of before.ui.components) if (item.id === icon.id) item.skin = { ...item.skin, hover: 'hover_icon', pressed: 'icon' };
    assert.deepEqual(saved.ui, before.ui);
    await icons.screenshot({ path: path.join(output, 'interaction-icons.png') });
    await close(); await open(); await select(button.id); await mode().selectOption('hover');
    await expect(sample(icon.id).locator('[data-ui-image-source]')).toHaveAttribute('data-ui-image-source', 'hover_icon');
    const preview = await openUiPreviewWindow(app!, page);
    const target = preview.locator(`[data-preview-component="${button.id}"]`), runtimeIcon = preview.locator(`[data-preview-component="${icon.id}"] [data-ui-image-source]`);
    await preview.mouse.move(1, 1); await expect(runtimeIcon).toHaveAttribute('data-ui-image-source', 'icon');
    await target.hover(); await expect(runtimeIcon).toHaveAttribute('data-ui-image-source', 'hover_icon');
    await preview.mouse.down(); await expect(runtimeIcon).toHaveAttribute('data-ui-image-source', 'icon');
    await preview.mouse.move(1, 1); await preview.mouse.up(); await expect(runtimeIcon).toHaveAttribute('data-ui-image-source', 'icon');
    assert.deepEqual(errors, []);
  });
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = String(error); process.exitCode = 1; console.error(error);
  if (app) await (await app.firstWindow()).screenshot({ path: path.join(output, 'failure.png'), timeout: 5000 }).catch(() => {});
} finally {
  await close(); report.cleanup = await cleanVerificationDirectories(output, ['project', 'profile']);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output);
  assert.deepEqual((report.cleanup as { errors: unknown[] }).errors, []);
}
