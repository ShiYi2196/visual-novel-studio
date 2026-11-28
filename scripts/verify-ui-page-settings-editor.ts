import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { effectiveUiComponents, projectSchema } from '../src/core/model';
import { saveProject } from '../src/desktop/project-store';
import { createUiPageSettingsFixture } from './lib/ui-page-settings-fixture';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { writeTestTone } from './lib/test-tone';
import { openUiPageSettings, resetUiPanelLayout, selectUiDesignScheme } from './lib/ui-design-controls';
import { openUiPreviewWindow, showUiPreviewTestData } from './lib/ui-preview-window';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('Use only the isolated development editor.');
const root = path.resolve('.'), artifactRoot = path.join(root, 'artifacts');
const output = path.resolve(process.env.VNS_ARTIFACT_ROOT ?? artifactRoot, 'ui-page-settings-editor', new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID().slice(0, 8));
const relativeOutput = path.relative(artifactRoot, output);
assert.ok(relativeOutput && relativeOutput !== '..' && !relativeOutput.startsWith('..' + path.sep) && !path.isAbsolute(relativeOutput), '验收输出须位于项目 artifacts 的子目录。');
const projectFile = path.join(output, 'project/project.vns.json'), builtRenderer = process.env.VNS_VERIFY_BUILT_RENDERER === '1';
const f = createUiPageSettingsFixture();
const sound = (id: string, name: string) => ({ id, name, kind: 'audio', category: 'sound', path: `assets/${id}.wav` } as const);
const workSound = sound('work_sound', '作品提示音'), parentSound = sound('parent_sound', '上级提示音'), localSound = sound('local_sound', '本页提示音');
const testSounds = [workSound, parentSound, localSound];
const parentFont = { id: 'parent_font', name: '上级页字体', kind: 'font', category: 'font', path: 'assets/parent.otf' } as const;
const schemeFont = { id: 'scheme_font', name: '本方案字体', kind: 'font', category: 'other', path: 'assets/scheme.ttf' } as const;
f.project.resourceSettings!.syncFolders = false;
f.project.assets.push(...testSounds, parentFont, schemeFont);
f.project.ui.hoverSoundId = workSound.id; f.project.ui.clickSoundId = workSound.id;
f.project.ui.pages!.main!.appearance!.hoverSoundId = localSound.id;
f.project.ui.instances![0].baseUiId = 'page_sound_parent';
f.project.ui.instances![0].parameters!.fontAssetId = schemeFont.id;
f.project.ui.instances!.push({ id: 'page_sound_parent', name: '上级方案', components: [], pages: { main: { appearance: { fontAssetId: parentFont.id, hoverSoundId: parentSound.id, clickSoundId: '' } } } });
const original = structuredClone(f.project);
const checks: string[] = [], errors: string[] = [], processes: { pid?: number; exited: boolean }[] = [], layoutChecks: unknown[] = [];
const watchedPages = new WeakSet<Page>();
const watchErrors = (renderer: Page) => { if (watchedPages.has(renderer)) return; watchedPages.add(renderer); renderer.on('pageerror', error => errors.push(error.message)); };
const report: Record<string, unknown> = { status: 'running', renderer: builtRenderer ? 'built' : 'development', checks, errors, processes, layoutChecks };
let app: ElectronApplication | undefined, page: Page | undefined, server: ViteDevServer | undefined, phase = 'setup';
const button = (name: string) => page!.getByRole('button', { name, exact: true });
const mode = (name: string) => page!.getByLabel('界面编辑模式').getByRole('button', { name, exact: true });
const row = (id: string) => page!.locator('[data-hierarchy-id="' + id + '"]');
const object = (id: string) => page!.locator('.ui-canvas [data-component-id="' + id + '"]');
const pageHover = '页面按钮悬停音效', pageClick = '页面按钮点击音效', workHover = '默认按钮悬停音效', workClick = '默认按钮点击音效';
const soundField = (label: string) => page!.locator(`[data-ui-sound-field="${label}"]`);
const read = async () => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
const record = (message: string) => { checks.push(message); console.log('PASS ' + checks.length + ': ' + message); };
async function expectInheritedSound(label: string, source: string, asset?: typeof workSound) {
  const field = soundField(label);
  await expect(field).toHaveAttribute('data-ui-sound-mode', 'inherit');
  await expect(field.getByRole('button', { name: `浏览${label}`, exact: true })).toHaveText(source);
  await expect(field.getByRole('status')).toHaveText(`当前：${asset?.name ?? '不播放'}`);
  await expect(field.getByRole('button', { name: `试听${label}`, exact: true })).toHaveCount(asset ? 1 : 0);
}
async function openPicker(label: string) {
  await button(`浏览${label}`).click();
  const picker = page!.getByRole('dialog', { name: `${label}资源浏览器`, exact: true });
  await expect(picker).toBeVisible();
  return picker;
}
async function inspectAsset(picker: Locator, name: string) {
  await picker.getByLabel('搜索可选资源', { exact: true }).fill(name);
  await picker.getByRole('button', { name: `预览资源 ${name}`, exact: true }).click();
}
async function usePreset(picker: Locator, name: string) {
  await picker.getByRole('button', { name, exact: true }).click();
  await picker.getByRole('button', { name: `使用${name}`, exact: true }).click();
}
async function chooseMemberType(owner: Locator, label: string, name: '数值' | '开关') {
  const trigger = owner.getByRole('combobox', { name: label, exact: true });
  await trigger.click();
  const options = owner.getByRole('listbox', { name: label + '选项', exact: true }); await expect(options).toBeVisible();
  await options.getByRole('option', { name, exact: true }).click();
  await expect(trigger).toContainText(name);
  await expect(trigger).toHaveAttribute('aria-expanded', 'false'); await expect(options).toBeHidden();
}
async function save() {
  if (await button('保存界面').isEnabled()) await button('保存界面').click();
  await expect(page!.locator('.ui-save-status')).toHaveText('已保存');
  await expect(page!.locator('.ui-save-status')).toHaveAttribute('data-dirty', 'false');
  return read();
}
async function size(width: number, height: number) {
  const window = await app!.browserWindow(page!);
  await window.evaluate((window, value) => { if (window.isMinimized()) window.restore(); if (window.isMaximized()) window.unmaximize(); window.setContentSize(value.width, value.height); }, { width, height });
  await expect.poll(() => page!.evaluate(expected => Math.abs(innerWidth - expected), width)).toBeLessThanOrEqual(2);
}
async function launch() {
  app = await launchDesktopFixture({ root, projectFile, profile: path.join(output, 'profile'), devUrl: server ? 'http://127.0.0.1:' + (server.httpServer!.address() as { port: number }).port : undefined });
  app.on('window', watchErrors);
  page = await app.firstWindow(); page.setDefaultTimeout(20000); watchErrors(page);
  await expect(page.locator('.project-title strong')).toHaveText(f.project.name, { timeout: 45000 });
  if (builtRenderer) assert.equal(fileURLToPath(page.url()), path.join(root, 'dist/index.html'));
  report.rendererBundles = await page.locator('script[type="module"][src]').evaluateAll(items => items.map(item => (item as HTMLScriptElement).src.split('/').pop()));
  await page.evaluate('globalThis.__name = value => value');
  report.rendererUrl = page.url(); await size(1440, 940); await page.locator('[data-workspace-tab="ui"]').click();
}
async function close() {
  if (!app) return;
  const owned = app, child = owned.process(); await owned.close();
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true);
  processes.push({ pid: child.pid, exited: true }); app = undefined; page = undefined;
}
async function openPage(id: string) {
  await mode('设计').click(); await page!.getByLabel('设计页面', { exact: true }).selectOption(id);
  await expect(page!.getByRole('dialog', { name: '保存界面修改', exact: true })).toHaveCount(0);
  await expect(page!.getByLabel('当前页面设置', { exact: true })).toHaveAttribute('data-page-id', id.startsWith('page_') ? id : 'ui:' + id);
}
async function font(id: string) {
  return object(id).evaluate(element => Number((parseFloat(getComputedStyle(element).fontSize) / (element.closest('.ui-canvas')!.getBoundingClientRect().width / 1280)).toFixed(3)));
}
async function panelWidthEvidence() {
  return page!.locator('.ui-inspector-shell .inspector-scroll').evaluate(element => {
    const bounds = element.getBoundingClientRect(), dock = element.closest('[data-dock-panel]')!;
    const geometry = (control: HTMLElement) => { const rect = control.getBoundingClientRect(), style = getComputedStyle(control);
      return { tag: control.tagName, label: control.getAttribute('aria-label'), classes: control.className, width: rect.width, content: control.scrollWidth,
        minWidth: style.minWidth, flex: style.flex, overflow: style.overflowX, left: rect.left, right: rect.right }; };
    return { viewport: innerWidth, slot: dock.getAttribute('data-dock-slot'), panelWidth: dock.getBoundingClientRect().width,
      width: element.clientWidth, content: element.scrollWidth,
      outside: Array.from(element.querySelectorAll<HTMLElement>('button,input,select,textarea,summary')).filter(control => {
        const rect = control.getBoundingClientRect(); return rect.width > 0 && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1);
      }).slice(0, 12).map(control => ({ ...geometry(control), parent: geometry(control.parentElement!) })),
      font: Array.from(element.querySelectorAll<HTMLElement>('.ui-page-override .asset-browse-only > .ui-asset-thumbnail')).map(control => ({ ...geometry(control), title: control.title, parent: geometry(control.parentElement!) })),
    };
  });
}
async function checkPanelWidth() {
  try {
    await expect.poll(() => page!.locator('.ui-inspector-shell .inspector-scroll').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await expect.poll(() => page!.locator('.ui-editor-header').evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  } finally {
    layoutChecks.push({ phase, ...(await panelWidthEvidence()) });
  }
}
try {
  await fs.mkdir(path.join(path.dirname(projectFile), 'assets'), { recursive: true });
  for (const [index, asset] of testSounds.entries()) await writeTestTone(path.join(path.dirname(projectFile), asset.path), 1, 330 + index * 110);
  const fontDirectory = path.join(root, 'resources/templates/aihong/assets'), fontFiles = await fs.readdir(fontDirectory);
  for (const asset of [parentFont, schemeFont]) {
    const source = fontFiles.find(file => path.extname(file).toLowerCase() === path.extname(asset.path));
    assert.ok(source, 'Missing fixture font for ' + asset.path);
    await fs.copyFile(path.join(fontDirectory, source), path.join(path.dirname(projectFile), asset.path));
  }
  await saveProject(projectFile, f.project);
  if (!builtRenderer) { server = await createServer({ root, server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/artifacts/**', '**/work/**', '**/resources/**', '**/release/**'] } } }); await server.listen(); }
  await launch(); await openUiPageSettings(page!);
  phase = 'page-scoped appearance and draft navigation';
  await expect(page!.getByRole('tab', { name: '游戏设置', exact: true })).toHaveCount(0);
  await expect(page!.getByLabel('当前页面设置', { exact: true })).toContainText('派生方案');
  await expect(page!.getByLabel('页面默认字号', { exact: true })).toHaveValue('30');
  await page!.getByLabel('页面默认字号', { exact: true }).fill('42');
  await expect.poll(() => font('page_main_text')).toBe(42);
  await button('撤销').click(); await expect.poll(() => font('page_main_text')).toBe(30);
  await button('重做').click(); await expect.poll(() => font('page_main_text')).toBe(42);
  await openPage('preferences'); await expect(page!.getByLabel('页面默认字号', { exact: true })).toHaveValue('28');
  await openPage('main'); await expect(page!.getByLabel('页面默认字号', { exact: true })).toHaveValue('42');
  assert.deepEqual((await read()).ui, original.ui);
  await page!.getByLabel('页面文字色', { exact: true }).fill('#dba671');
  await expect(object('page_main_text')).toHaveCSS('color', 'rgb(219, 166, 113)');
  await button('恢复继承文字色').click(); await expect(object('page_main_text')).toHaveCSS('color', 'rgb(184, 217, 223)');
  await expect(page!.getByLabel('页面默认字号', { exact: true })).toHaveValue('42');
  await checkPanelWidth(); await page!.screenshot({ path: path.join(output, 'page-settings.png') });
  let saved = await save(); assert.deepEqual(saved.ui.instances![0].pages?.main?.appearance, { fontSize: 42 });
  assert.deepEqual(saved.ui.components, original.ui.components); assert.equal(saved.ui.fontSize, original.ui.fontSize); assert.deepEqual(saved.playerDefaults, original.playerDefaults);
  record('页面设置替代游戏设置；页面外观独立覆盖、逐项恢复继承，撤销重做与跨页面未保存草稿均正常。');

  phase = 'page font search and fallback';
  const fontLabel = '页面默认字体', browseFont = () => button(`浏览${fontLabel}`);
  await expect(browseFont()).toContainText(parentFont.name);
  let picker = await openPicker(fontLabel);
  await expect(picker.getByRole('button', { name: '跟随上级方案', exact: true })).toContainText(`当前：${parentFont.name}`);
  await inspectAsset(picker, schemeFont.name);
  await expect(picker.locator('.asset-picker-font')).toHaveCSS('font-family', new RegExp(`picker_${schemeFont.id}`));
  await picker.getByRole('button', { name: '使用所选资源', exact: true }).click();
  await expect(object('page_main_text')).toHaveCSS('font-family', new RegExp(`vns_${schemeFont.id}`));
  assert.equal((await save()).ui.instances![0].pages?.main?.appearance?.fontAssetId, schemeFont.id);
  await usePreset(await openPicker(fontLabel), '跟随上级方案');
  await expect(object('page_main_text')).toHaveCSS('font-family', new RegExp(`vns_${parentFont.id}`));
  assert.deepEqual((await save()).ui, saved.ui);
  record('字体浏览器显示真正的上级字体，可搜索未分类项目字体并预览字样；确认后的画布与保存值一致，选回继承只移除本页字体覆盖。');

  phase = 'page sound inheritance and confirmed overrides';
  await expectInheritedSound(pageHover, '跟随上级方案', parentSound);
  await expectInheritedSound(pageClick, '跟随上级方案');
  picker = await openPicker(pageHover); await inspectAsset(picker, localSound.name);
  await expect(picker.getByLabel(`试听 ${localSound.name}`, { exact: true })).toBeVisible();
  await picker.getByRole('button', { name: '取消', exact: true }).click();
  await expect(button('保存界面')).toBeDisabled(); assert.deepEqual(await read(), saved);
  await expectInheritedSound(pageHover, '跟随上级方案', parentSound);
  picker = await openPicker(pageHover); await inspectAsset(picker, localSound.name);
  await picker.getByRole('button', { name: '使用所选资源', exact: true }).click();
  const override = await save();
  assert.equal(override.ui.instances![0].pages?.main?.appearance?.hoverSoundId, localSound.id);
  assert.deepEqual(override.ui.instances![1], original.ui.instances![1]); assert.deepEqual(override.ui.pages, original.ui.pages); assert.equal(override.ui.hoverSoundId, workSound.id);
  await usePreset(await openPicker(pageHover), '跟随上级方案');
  await expectInheritedSound(pageHover, '跟随上级方案', parentSound);
  assert.deepEqual((await save()).ui, saved.ui);
  record('派生页分别继承上级的指定音频和静音；搜索和取消不修改工程，确认只覆盖当前页，恢复跟随后不残留覆盖。');

  phase = 'panel reset preserves selection, step and draft';
  await row('page_main_text').click(); await row('page_main_button').click({ modifiers: ['Control'] });
  await expect(page!.locator('[data-ui-selection-count]')).toHaveAttribute('data-ui-selection-count', '2');
  const step = page!.locator('.ui-nudge-step input'); await step.fill('7.5'); await step.press('Enter');
  await button('向右微调').click(); const disk = await read();
  const designBefore = await object('page_main_text').getAttribute('style');
  await page!.getByRole('separator', { name: '调整左侧面板宽度', exact: true }).press('ArrowRight');
  await page!.locator('[data-dock-panel="hierarchy"] > header > strong').dragTo(page!.locator('[data-dock-panel="inspector"] > header > strong'));
  await expect(page!.locator('[data-dock-panel="hierarchy"]')).toHaveAttribute('data-dock-slot', 'right');
  await expect(page!.locator('[data-dock-panel="settings"]').getByRole('button', { name: /恢复|重置/ })).toHaveCount(0);
  const otherLayouts = await page!.evaluate(() => ['vns-ui-logic-dock-v1', 'vns-performance-dock-v1', 'vns-blueprint-panel-widths-v1'].map(key => localStorage.getItem(key)));
  await resetUiPanelLayout(page!);
  await expect(page!.locator('[data-dock-panel="hierarchy"]')).toHaveAttribute('data-dock-slot', 'left');
  await expect(page!.getByRole('separator', { name: '调整左侧面板宽度', exact: true })).toHaveAttribute('aria-valuenow', '18');
  await expect(page!.locator('[data-ui-selection-count]')).toHaveAttribute('data-ui-selection-count', '2'); await expect(step).toHaveValue('7.5');
  await expect(object('page_main_text')).toHaveAttribute('style', designBefore!);
  assert.deepEqual(await read(), disk); await expect(page!.locator('.ui-save-status')).toHaveAttribute('data-dirty', 'true');
  assert.deepEqual(await page!.evaluate(() => ['vns-ui-logic-dock-v1', 'vns-performance-dock-v1', 'vns-blueprint-panel-widths-v1'].map(key => localStorage.getItem(key))), otherLayouts);
  await button('撤销').click(); await save();
  record('恢复面板布局收进顶部菜单，只恢复编辑器面板；保留多选、微调步长、未保存修改、撤销记录和其他工作区布局。');

  phase = 'page interface and private state';
  // Multiple selection uses the common-properties panel. Return to one object
  // before switching to the ordinary inspector's page settings tab.
  await row('page_main_text').click();
  await expect(page!.locator('[data-ui-selection-count]')).toHaveAttribute('data-ui-selection-count', '1');
  let settings = await openUiPageSettings(page!, '输入与结果');
  const inputs = settings.getByLabel('页面输入与结果', { exact: true });
  const beforeInterface = await fs.readFile(projectFile, 'utf8');
  await inputs.locator('[data-page-parameter-direction="inputs"]').getByRole('button', { name: '新增', exact: true }).click();
  await expect(inputs.getByLabel('页面参数名称', { exact: true })).toBeFocused();
  await expect(inputs.getByRole('button', { name: '创建参数', exact: true })).toBeDisabled();
  await inputs.getByLabel('页面参数名称', { exact: true }).fill('取消的页面输入');
  await inputs.getByRole('button', { name: '取消', exact: true }).click();
  await expect(inputs.getByRole('form', { name: '创建页面参数', exact: true })).toHaveCount(0);
  await expect(button('保存界面')).toBeDisabled(); assert.equal(await fs.readFile(projectFile, 'utf8'), beforeInterface);
  await inputs.locator('.ui-page-parameters').first().getByRole('button', { name: '新增', exact: true }).click();
  await inputs.getByLabel('页面参数名称', { exact: true }).fill('奖励值'); await chooseMemberType(inputs, '页面参数类型', '数值');
  await inputs.getByRole('button', { name: '创建参数', exact: true }).click();
  await inputs.locator('.ui-page-parameters').last().getByRole('button', { name: '新增', exact: true }).click();
  await inputs.getByLabel('页面参数名称', { exact: true }).fill('已确认'); await chooseMemberType(inputs, '页面参数类型', '开关');
  await inputs.getByRole('button', { name: '创建参数', exact: true }).click();
  await inputs.getByRole('button', { name: '编辑页面输入 奖励值', exact: true }).click();
  await expect(inputs.locator('[data-page-parameter-direction="inputs"] [data-page-parameter-details-id]')).toHaveCount(1);
  await expect(inputs.getByLabel('奖励值 · 默认值', { exact: true })).toHaveValue('0');
  await inputs.getByRole('button', { name: '编辑页面结果 已确认', exact: true }).click();
  await expect(inputs.locator('[data-page-parameter-direction="outputs"] [data-page-parameter-details-id]')).toHaveCount(1);
  await expect(inputs.getByLabel('已确认 · 默认值', { exact: true })).toHaveValue('false');
  settings = await openUiPageSettings(page!, '页面状态');
  const beforePageState = await fs.readFile(projectFile, 'utf8');
  await settings.getByRole('button', { name: '新建页面状态', exact: true }).click();
  await expect(settings.getByLabel('变量名称', { exact: true })).toBeFocused();
  await settings.getByLabel('变量名称', { exact: true }).fill('取消的页面状态');
  await settings.getByRole('button', { name: '取消', exact: true }).click();
  await expect(settings.getByRole('form', { name: '创建状态变量', exact: true })).toHaveCount(0);
  assert.equal(await fs.readFile(projectFile, 'utf8'), beforePageState);
  await settings.getByRole('button', { name: '新建页面状态', exact: true }).click();
  await settings.getByLabel('变量名称', { exact: true }).fill('当前选择'); await chooseMemberType(settings, '变量类型', '数值');
  await settings.getByRole('button', { name: '创建变量', exact: true }).click();
  await expect(settings.getByRole('button', { name: '编辑变量 当前选择', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(settings.locator('.blueprint-state-definition')).toHaveCount(1);
  await expect(settings.getByLabel('状态列表作用域', { exact: true })).toHaveCount(0);
  saved = await save(); assert.equal(saved.ui.pageInterfaces?.['ui:main'].inputs[0].name, '奖励值'); assert.equal(saved.ui.pageInterfaces?.['ui:main'].outputs[0].name, '已确认');
  assert.equal(saved.ui.pageVariables?.['ui:main']?.[0].name, '当前选择'); assert.deepEqual(saved.variables, original.variables);
  await settings.getByRole('button', { name: '读取 当前选择', exact: true }).click();
  await expect(mode('事件图')).toHaveAttribute('aria-pressed', 'true');
  saved = await save(); const own = saved.blueprints.find(graph => graph.uiPageId === 'ui:main' && graph.uiInstanceId === 'page_scheme')!;
  assert.ok(own.nodes.some(node => node.type === 'getVariable' && node.properties.scope === 'page' && node.properties.pageId === 'ui:main'));
  assert.deepEqual(saved.blueprints.find(graph => graph.id === f.inherited.id), original.blueprints.find(graph => graph.id === f.inherited.id));
  await expect(page!.getByLabel('当前页面事件图', { exact: true })).toHaveValue(own.id);
  record('输入、结果和页面状态统一可取消的新项与单项详情，零值和假值保留；读取进入本页事件图，定义不复制为全局参数，也不改写继承蓝图。');

  phase = 'local lifecycle shortcuts';
  await mode('设计').click(); await openUiPageSettings(page!, '页面事件'); await button('编辑请求关闭时事件').click();
  saved = await save(); const ownWithEvent = saved.blueprints.find(graph => graph.id === own.id)!;
  assert.equal(ownWithEvent.nodes.filter(node => node.type === 'eventPage' && node.properties.phase === 'closeRequested').length, 1);
  await mode('设计').click(); await openUiPageSettings(page!, '页面事件'); await button('编辑请求关闭时事件').click();
  await expect(page!.locator('.ui-save-status')).toHaveAttribute('data-dirty', 'false');
  assert.deepEqual((await read()).blueprints.find(graph => graph.id === own.id), ownWithEvent);
  record('显示、关闭请求和关闭完成事件可直达，重复打开复用入口，不产生重复事件或多余修改。');

  phase = 'shared parameter binding and independent preview';
  await mode('设计').click(); settings = await openUiPageSettings(page!, '属性关联参数');
  const beforeBinding = await read();
  await settings.getByLabel('联动组件', { exact: true }).selectOption('page_main_button'); await settings.getByLabel('联动属性', { exact: true }).selectOption('visible');
  await settings.getByLabel('属性控制方式', { exact: true }).selectOption('follow'); await settings.getByLabel('联动参数', { exact: true }).selectOption('page_unlocked');
  await settings.getByRole('button', { name: '应用关联', exact: true }).click();
  await expect(mode('设计')).toHaveAttribute('aria-pressed', 'true'); saved = await save();
  const binding = effectiveUiComponents(saved.ui).find(component => component.id === 'page_main_button')!;
  assert.deepEqual(binding.propertyControls?.visible, { mode: 'follow', parameterId: 'page_unlocked' });
  assert.deepEqual(saved.blueprints, beforeBinding.blueprints); assert.deepEqual(saved.timelinePresets, beforeBinding.timelinePresets); assert.deepEqual(saved.variables, original.variables);
  assert.deepEqual(saved.ui.components, beforeBinding.ui.components);
  const preview = await openUiPreviewWindow(app!, page!); watchErrors(preview);
  await showUiPreviewTestData(preview); const testValue = preview.getByLabel('预演参数 已解锁', { exact: true });
  await expect(preview.locator('[data-preview-component="page_main_button"]')).toHaveCount(0);
  await testValue.selectOption('true'); await expect(preview.locator('[data-preview-component="page_main_button"]')).toBeVisible();
  await testValue.selectOption('false'); await expect(preview.locator('[data-preview-component="page_main_button"]')).toHaveCount(0);
  await preview.screenshot({ path: path.join(output, 'parameter-preview.png') }); await preview.close();
  record('属性关联直接引用原参数并只写入当前派生控件，不生成轮询蓝图；真实独立预览中修改测试值立即控制控件显示，测试值不污染工程。');

  phase = 'custom pages, global settings and persistence';
  await openPage('page_notes'); { const size = page!.getByLabel('页面默认字号', { exact: true }); await size.selectText(); await size.pressSequentially('38'); await expect(size).toHaveValue('38'); await size.blur(); }
  await expect(browseFont()).toContainText(schemeFont.name);
  await usePreset(await openPicker(fontLabel), '内置字体');
  await expect(object('page_notes_text')).toHaveCSS('font-family', /vns_runtime_default/);
  await button('恢复继承字体').click(); await expect(browseFont()).toContainText(schemeFont.name);
  await expect(object('page_notes_text')).toHaveCSS('font-family', new RegExp(`vns_${schemeFont.id}`));
  await usePreset(await openPicker(fontLabel), '内置字体');
  await expectInheritedSound(pageHover, '跟随作品设置', workSound);
  await usePreset(await openPicker(pageHover), '不播放');
  settings = await openUiPageSettings(page!, '页面行为'); await settings.locator('.ui-page-opening-details > summary').click(); await settings.getByLabel('页面打开输入方式', { exact: true }).selectOption('modeless');
  await openPage('page_overlay'); await expect(page!.getByLabel('页面默认字号', { exact: true })).toHaveValue('28');
  await expectInheritedSound(pageHover, '跟随作品设置', workSound);
  await openPage('page_notes'); await expect(page!.getByLabel('页面默认字号', { exact: true })).toHaveValue('38');
  await button('全局主题与玩家设置').click(); const global = page!.getByRole('dialog', { name: '作品设置', exact: true }); await expect(global.getByText('全局主题与玩家设置', { exact: true })).toBeVisible();
  await expect(global.getByLabel('菜单快捷键打开', { exact: true })).toBeVisible();
  await global.getByLabel('菜单快捷键打开', { exact: true }).selectOption('pause');
  const titleSounds = global.locator('[data-ui-inspector-group="标题与声音"]');
  if (await titleSounds.getAttribute('open') === null) await titleSounds.locator(':scope > summary').click();
  for (const label of [workHover, workClick]) {
    await expect(soundField(label)).toHaveAttribute('data-ui-sound-asset', workSound.id);
    picker = await openPicker(label);
    await expect(picker.getByRole('button', { name: /^跟随/ })).toHaveCount(0);
    if (label === workHover) await usePreset(picker, '不播放');
    else { await inspectAsset(picker, localSound.name); await picker.getByRole('button', { name: '使用所选资源', exact: true }).click(); }
  }
  assert.equal((await read()).ui.menuShortcutPage, original.ui.menuShortcutPage);
  await global.getByRole('button', { name: '完成', exact: true }).click(); saved = await save();
  const notes = saved.ui.customPages.find(page => page.id === 'page_notes')!;
  assert.deepEqual(notes.appearance, { fontSize: 38, fontAssetId: '', hoverSoundId: '' }); assert.equal(notes.modal, false);
  assert.deepEqual(saved.ui.customPages.find(page => page.id === 'page_overlay'), original.ui.customPages.find(page => page.id === 'page_overlay'));
  assert.equal(saved.ui.hoverSoundId, undefined); assert.equal(saved.ui.clickSoundId, localSound.id); assert.deepEqual(saved.ui.pages, original.ui.pages);
  assert.deepEqual(saved.playerDefaults, original.playerDefaults); assert.equal(saved.ui.menuMusicId, original.ui.menuMusicId);
  assert.equal(saved.ui.menuShortcutPage, 'pause');
  const expected = saved; await close(); await launch(); await openPage('page_notes');
  await expect(page!.getByLabel('页面默认字号', { exact: true })).toHaveValue('38'); assert.deepEqual(await read(), expected);
  await expect(soundField(pageHover)).toHaveAttribute('data-ui-sound-mode', 'silent');
  await expectInheritedSound(pageClick, '跟随作品设置', localSound);
  await openPage('page_overlay'); await expectInheritedSound(pageHover, '跟随作品设置');
  await openPage('main'); await selectUiDesignScheme(page!, ''); await openUiPageSettings(page!); await expect(page!.getByLabel('页面默认字号', { exact: true })).toHaveValue('30');
  await expect(soundField(pageHover)).toHaveAttribute('data-ui-sound-asset', localSound.id); await expectInheritedSound(pageClick, '跟随作品设置', localSound);
  await selectUiDesignScheme(page!, 'page_scheme'); await openUiPageSettings(page!); await expect(page!.getByLabel('页面默认字号', { exact: true })).toHaveValue('42');
  await expectInheritedSound(pageHover, '跟随上级方案', parentSound); await expectInheritedSound(pageClick, '跟随上级方案'); await save();
  record('作品音效只有指定资源或不播放；自定义页面保持自己的静音和模态，其他字段跟随作品，重开与切换方案保留实际来源和覆盖。');

  phase = 'animation defaults and independent panel reset';
  const designLayout = await page!.evaluate(() => localStorage.getItem('vns-ui-dock-v1'));
  await mode('事件图').click();
  await page!.locator('[data-ui-animation-id="page_theme_animation"]').getByRole('button', { name: '页面外观动画预览', exact: true }).dblclick();
  await expect(page!.getByLabel('控件动画画布', { exact: true })).toBeVisible();
  await expect.poll(() => page!.locator('[data-animation-preview="page_main_text"]').evaluate(element => Math.round(parseFloat(getComputedStyle(element).fontSize) * 1280 / element.closest('.ui-animation-preview')!.getBoundingClientRect().width))).toBe(42);
  await page!.getByRole('separator', { name: '调整左侧面板宽度', exact: true }).press('ArrowRight');
  await button('恢复默认界面布局').click();
  await expect(page!.getByRole('separator', { name: '调整左侧面板宽度', exact: true })).toHaveAttribute('aria-valuenow', '18');
  assert.equal(await page!.evaluate(() => localStorage.getItem('vns-ui-dock-v1')), designLayout);
  await expect(page!.locator('.ui-save-status')).toHaveAttribute('data-dirty', 'false');
  await page!.screenshot({ path: path.join(output, 'page-settings-animation.png') });
  await button('返回事件图').click(); await mode('设计').click();
  record('动画画布也沿用本页默认外观；动画面板仍可单独恢复布局，不影响设计工作区和工程数据。');

  phase = 'responsive and light appearance';
  await size(1024, 768); await openUiPageSettings(page!, '属性关联参数'); await checkPanelWidth();
  await page!.screenshot({ path: path.join(output, 'page-settings-narrow.png') });
  await page!.locator('[data-dock-panel="inspector"] > header > strong').dragTo(page!.locator('[data-dock-panel="hierarchy"] > header > strong'));
  await browseFont().scrollIntoViewIfNeeded(); await expect(browseFont()).toBeVisible(); await expect(button('恢复继承字体')).toBeVisible();
  await expect(browseFont()).toHaveAttribute('title', `跟随上级方案：${parentFont.name}`); await checkPanelWidth();
  await page!.screenshot({ path: path.join(output, 'page-settings-docked.png') }); await resetUiPanelLayout(page!);
  await button('作品设置').click(); const dialog = page!.getByRole('dialog', { name: '作品设置', exact: true });
  await dialog.getByRole('button', { name: '编辑器外观', exact: true }).click(); await dialog.locator('.editor-theme-card').filter({ has: page!.locator('strong', { hasText: '亮白' }) }).click(); await dialog.getByRole('button', { name: '完成', exact: true }).click();
  await size(1440, 940); await openUiPageSettings(page!); await checkPanelWidth(); await page!.screenshot({ path: path.join(output, 'page-settings-light.png') });
  await expect(button('保存界面')).toBeDisabled(); assert.deepEqual(errors, []);
  record('窄窗口、面板换位和浅色主题无横向溢出；页面导航、折叠分组与单行顶部工具栏保持可用。');
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.phase = phase; report.error = error instanceof Error ? error.stack : String(error); process.exitCode = 1; console.error(error);
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
} finally {
  try { await close(); } catch (error) { report.status = 'failed'; report.closeError = String(error); process.exitCode = 1; }
  try { await server?.close(); } catch (error) { report.status = 'failed'; report.serverError = String(error); process.exitCode = 1; }
  try { if (app) throw new Error('Fixture is still running.'); report.cleanup = await cleanVerificationDirectories(output, ['project', 'profile']); assert.deepEqual((report.cleanup as { errors: unknown[] }).errors, []); } catch (error) { report.status = 'failed'; report.cleanupError = String(error); process.exitCode = 1; }
  await fs.mkdir(output, { recursive: true }); await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output);
}
