import { openUiPageSettings, openUiGlobalSettings } from './lib/ui-design-controls';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { assetFiles, effectiveUiComponents, projectSchema, type Project } from '../src/core/model';
import { uiInspectorContentTitle } from '../src/core/ui-inspector-content';
import { assetSourcePath } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { openDisclosureAncestors, revealInspectorStyleOwner } from './lib/ui-disclosures';
import { writeTestTone } from './lib/test-tone';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { readUiPreviewDraft } from './lib/ui-preview-snapshot';

const root = path.resolve('.');
const output = path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/ui-button-sounds-2026-11-20', 'inspector-editor-' + new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID().slice(0, 8));
const relativeOutput = path.relative(root, output);
assert.ok(relativeOutput && !path.isAbsolute(relativeOutput) && relativeOutput !== '..' && !relativeOutput.startsWith('..' + path.sep));
const source = path.resolve(process.env.VNS_AUTHOR_PROJECT ?? 'resources/templates/aihong/project.vns.json');
assert.equal(source.toLocaleLowerCase(), path.resolve('resources/templates/aihong/project.vns.json').toLocaleLowerCase(), '本次验收仅可读取内置模板，不能使用真实作品。');
const original = await fs.readFile(source), project = projectSchema.parse(JSON.parse(original.toString()));
const sourceSha256 = createHash('sha256').update(original).digest('hex');
project.name += ' · 属性面板验收';
project.schemaVersion = 2;
project.assets = project.assets.map(asset => ({ ...asset, externalPath: assetSourcePath(path.dirname(source), asset),
  externalFiles: Object.fromEntries(assetFiles(asset).map(file => [file, assetSourcePath(path.dirname(source), asset, file)])),
}));
const components = effectiveUiComponents(project.ui);
const button = components.find(c => c.page === 'main' && c.kind === 'button' && c.action === 'start' && c.skin?.idle)!;
const picture = components.find(c => c.page === 'main' && c.kind === 'image' && !c.parentId)!;
assert.ok(button && picture);
const projectFile = path.join(output, 'project/project.vns.json');
const soundAssets = [
  { id: 'inspector_page_click', name: '验收页面点击音', kind: 'audio', category: 'sound', path: 'assets/inspector-click.wav' },
  { id: 'inspector_page_hover', name: '验收页面移入音', kind: 'audio', category: 'sound', path: 'assets/inspector-hover.wav' },
  { id: 'inspector_override_click', name: '验收单独点击音', kind: 'audio', category: 'sound', path: 'assets/inspector-click.wav' },
] as const;
project.assets.push(...soundAssets);
project.ui.clickSoundId = 'inspector_override_click'; project.ui.hoverSoundId = 'inspector_page_hover';
project.ui.pages = { ...project.ui.pages, main: { ...project.ui.pages?.main, appearance: { ...project.ui.pages?.main?.appearance, clickSoundId: 'inspector_page_click', hoverSoundId: 'inspector_page_hover' } } };
// Give this legacy fixture missing trigger fields explicitly; do not rely on the shipped template's sounds.
delete button.clickSoundId; delete button.hoverSoundId;
button.buttonBehaviors = { ...button.buttonBehaviors, sound: true };
if (button.propertyControls) { delete button.propertyControls.clickSound; delete button.propertyControls.hoverSound; }
ensureAssetAssignments(project);
let app: ElectronApplication | undefined, page: Page | undefined, phase = 'setup', failure: unknown;
const checks: string[] = [], errors: string[] = [];
const processes: { pid?: number; exited: boolean }[] = [];
const watchedPages = new WeakSet<Page>();
const watchErrors = (renderer: Page) => { if (watchedPages.has(renderer)) return; watchedPages.add(renderer); renderer.on('pageerror', error => errors.push(error.message)); };
const report: Record<string, unknown> = { status: 'running', source, sourceSha256, projectFile, checks, errors, processes, installedExecutable };
const launch = async () => {
  app = await launchDesktopFixture({ root, projectFile, profile: path.join(output, 'profile') });
  processes.push({ pid: app.process().pid, exited: false });
  app.on('window', watchErrors);
  page = await app.firstWindow(); page.setDefaultTimeout(15000); watchErrors(page);
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize(); window.setContentSize(1440, 900); window.webContents.setBackgroundThrottling(false); });
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
  if (!installedExecutable) assert.equal(path.relative(path.join(root, 'dist/index.html'), fileURLToPath(page.url())), '', 'Acceptance must use the compiled renderer.');
  report.rendererBundles = await page.locator('script[type="module"][src]').evaluateAll(items => items.map(item => (item as HTMLScriptElement).src.split('/').pop()));
  await page.evaluate('globalThis.__name = value => value');
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('界面编辑模式').getByRole('button', { name: '设计', exact: true }).click();
  await page.getByLabel('设计页面', { exact: true }).selectOption('main');
};
const close = async () => {
  if (!app) return;
  const owned = app, process = owned.process();
  try { await owned.close(); }
  finally {
    await expect.poll(() => process.exitCode !== null || process.signalCode !== null, { timeout: 15000 }).toBe(true);
    const record = processes.find(item => item.pid === process.pid && !item.exited); if (record) record.exited = true;
    app = undefined; page = undefined;
  }
};
const row = (id: string) => page!.locator(`[data-hierarchy-id="${id}"]`);
const group = (id: string) => page!.locator(`.ui-inspector-view:not([hidden]) details[data-ui-inspector-group="${id}"]`);
const open = async (id: string) => {
  if (id === 'appearance') await revealInspectorStyleOwner(page!.locator('.ui-inspector'));
  if (id === 'interaction-sounds' && !(await group(id).count())) {
    const parent = group('interaction'); await openDisclosureAncestors(parent);
    if (!(await parent.evaluate(element => (element as HTMLDetailsElement).open))) await parent.locator(':scope > summary').click();
  }
  const item = group(id); await openDisclosureAncestors(item); if (!await item.evaluate(element => (element as HTMLDetailsElement).open)) await item.locator(':scope > summary').click(); return item;
};
const read = async (): Promise<Project> => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
const save = async () => { const trigger = page!.getByRole('button', { name: '保存界面', exact: true }); if (await trigger.isEnabled()) await trigger.click(); await expect(page!.locator('.ui-save-status')).toHaveText('已保存', { timeout: 30000 }); return read(); };
const soundField = (label: '点击时' | '鼠标移入时') => group('interaction-sounds').locator(`[data-ui-sound-field="${label}"]`);
const browseSound = async (label: '点击时' | '鼠标移入时') => {
  await soundField(label).getByRole('button', { name: `浏览${label}`, exact: true }).click();
  const browser = page!.getByRole('dialog', { name: `${label}资源浏览器`, exact: true }); await expect(browser).toBeVisible();
  await expect(browser.getByRole('button', { name: '选择项目外素材', exact: true })).toHaveCount(0); return browser;
};
const number = async (name: string, value: string) => { await page!.getByLabel(name, { exact: true }).fill(value); await page!.keyboard.press('Tab'); };
const checkWidth = async () => {
  const bounds = await page!.locator('.ui-inspector-shell .inspector-scroll').evaluate(element => ({ width: element.clientWidth, content: element.scrollWidth }));
  assert.ok(bounds.content <= bounds.width + 1, `Inspector horizontal overflow: ${JSON.stringify(bounds)}`);
};
try {
  await fs.mkdir(path.join(path.dirname(projectFile), 'assets'), { recursive: true });
  await writeTestTone(path.join(path.dirname(projectFile), 'assets', 'inspector-click.wav'), 3, 600);
  await writeTestTone(path.join(path.dirname(projectFile), 'assets', 'inspector-hover.wav'), 3, 300);
  await fs.writeFile(projectFile, JSON.stringify(project, null, 2));
  if (!installedExecutable) report.rendererIndexSha256 = createHash('sha256').update(await fs.readFile(path.join(root, 'dist/index.html'))).digest('hex');
  phase = 'launch';
  await launch(); await row(button.id).click();
  phase = 'common-layout';
  await expect(page!.locator('.ui-inspector-shell > .panel-heading')).toHaveCount(0);
  const buttonContentTitle = uiInspectorContentTitle(button);
  if (buttonContentTitle) {
    await expect(group('content')).toHaveJSProperty('open', true);
    await expect(group('content').locator(':scope > summary .ui-group-title')).toHaveText(buttonContentTitle);
    for (const label of ['文字', '字体', '字号', '文字对齐', '文字颜色颜色值']) {
      await expect(group('content').getByLabel(label, { exact: true })).toBeVisible();
      await expect(page!.locator('.ui-inspector-view:not([hidden])').getByLabel(label, { exact: true })).toHaveCount(1);
    }
    await expect(group('appearance-text')).toHaveCount(0);
  } else {
    await expect(group('content')).toHaveCount(0);
    await expect(page!.getByLabel('文字', { exact: true })).toHaveCount(0);
    await expect(page!.getByLabel('辅助文字', { exact: true })).toHaveCount(0);
  }
  await expect(group('layout')).toHaveJSProperty('open', true);
  for (const id of ['interaction', 'children']) await expect(group(id)).toHaveJSProperty('open', false);
  await expect(group('appearance')).toBeHidden();
  await expect(page!.getByLabel('控件显示名称', { exact: true })).toBeVisible();
  const tabBounds = await page!.getByRole('tablist', { name: '界面属性范围', exact: true }).evaluate(element => {
    const area = element.getBoundingClientRect();
    return { top: area.top, bottom: area.bottom, buttons: Array.from(element.querySelectorAll('button')).map(button => { const bounds = button.getBoundingClientRect(); return { top: bounds.top, bottom: bounds.bottom }; }) };
  });
  assert.ok(tabBounds.buttons.every(button => button.top >= tabBounds.top && button.bottom <= tabBounds.bottom), 'Tab buttons must stay inside their header without crossing the boundary');
  await checkWidth();
  await page!.screenshot({ path: path.join(output, '01-button.png') });
  checks.push('控件名称与位置可见，文字栏目按实际安装状态显示；外观、交互和子对象默认收起；分类按钮完整容纳在顶部区域');

  phase = 'geometry-undo-redo';
  const originalX = String(Number((button.x * 100).toFixed(4))), changedX = String(Number((Number(originalX) + 1).toFixed(4)));
  await number('横向位置 %', changedX);
  await page!.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(page!.getByLabel('横向位置 %', { exact: true })).toHaveValue(originalX);
  await page!.getByRole('button', { name: '重做', exact: true }).click();
  await expect(page!.getByLabel('横向位置 %', { exact: true })).toHaveValue(changedX);
  checks.push('位置编辑和撤销重做继续使用原有数据提交路径');

  phase = 'appearance-and-interaction';
  await open('appearance');
  if (buttonContentTitle) for (const label of ['字体', '字号', '文字对齐', '文字颜色颜色值']) await expect(group('appearance').getByLabel(label, { exact: true })).toHaveCount(0);
  await expect(page!.getByRole('combobox', { name: '普通图片', exact: true })).toBeVisible();
  await page!.getByLabel('外观预览状态', { exact: true }).selectOption('hover');
  if (buttonContentTitle) await expect(group('content').locator('[data-ui-design-source="hoverTextColor"]')).toContainText('鼠标经过文字');
  await expect(page!.getByRole('combobox', { name: '鼠标经过图片', exact: true })).toBeVisible();
  await open('appearance-frame');
  await number('边框宽度', '2');
  await expect(group('appearance')).toHaveJSProperty('open', true);
  await group('appearance').locator(':scope > summary').click();
  await open('interaction');
  await page!.getByLabel('点击动作', { exact: true }).selectOption('load');
  await expect(group('interaction')).toContainText('读取存档');
  await page!.getByLabel('点击动作', { exact: true }).selectOption('start');
  await open('interaction-sounds');
  await expect(page!.locator('[data-ui-installed-component="sound"]')).toHaveCount(0);
  await expect(group('interaction-sounds').getByLabel('启用按钮音效', { exact: true })).toBeChecked();
  await expect(soundField('点击时')).toHaveAttribute('data-ui-sound-mode', 'inherit'); await expect(soundField('点击时')).toHaveAttribute('data-ui-sound-asset', 'inspector_page_click');
  await expect(soundField('鼠标移入时').getByRole('button', { name: '浏览鼠标移入时', exact: true })).toBeVisible();
  await expect(group('interaction-sounds').locator('select,option,[role="combobox"]')).toHaveCount(0);
  const soundBefore = await save(), picker = await browseSound('点击时');
  await expect(picker.getByLabel('可选素材分类', { exact: true })).toHaveValue('sound');
  await picker.getByLabel('搜索可选资源', { exact: true }).fill('验收单独点击音');
  await picker.getByRole('button', { name: '预览资源 验收单独点击音', exact: true }).dblclick(); await expect(picker).toBeVisible();
  await expect(picker.locator('audio[data-asset-audio-preview="inspector_override_click"]')).toHaveCount(1);
  await picker.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page!.getByRole('button', { name: '保存界面', exact: true })).toBeDisabled(); assert.deepEqual(await read(), soundBefore); assert.deepEqual(await readUiPreviewDraft(app!, page!), soundBefore);
  const confirmPicker = await browseSound('点击时'); await confirmPicker.getByLabel('搜索可选资源', { exact: true }).fill('验收单独点击音');
  await confirmPicker.getByRole('button', { name: '预览资源 验收单独点击音', exact: true }).click(); await confirmPicker.getByRole('button', { name: '使用所选资源', exact: true }).click();
  const selectedSound = await save(), changedButton = effectiveUiComponents(selectedSound.ui).find(component => component.id === button.id)!;
  assert.deepEqual(changedButton, { ...effectiveUiComponents(soundBefore.ui).find(component => component.id === button.id)!, clickSoundId: 'inspector_override_click' });
  assert.deepEqual({ ...selectedSound, ui: soundBefore.ui }, soundBefore, '选择音效不得改素材、参数、蓝图或剧情。');
  const silentPicker = await browseSound('鼠标移入时'); await silentPicker.locator('[data-asset-picker-preset="silent"]').click(); await silentPicker.getByRole('button', { name: '使用不播放', exact: true }).click();
  await save(); await expect(soundField('鼠标移入时')).toHaveAttribute('data-ui-sound-mode', 'silent');
  const beforeSwitch = await save(); await group('interaction-sounds').getByLabel('启用按钮音效', { exact: true }).uncheck(); const disabledSound = await save();
  assert.deepEqual(effectiveUiComponents(disabledSound.ui).find(component => component.id === button.id), { ...effectiveUiComponents(beforeSwitch.ui).find(component => component.id === button.id)!, buttonBehaviors: { ...changedButton.buttonBehaviors, sound: false } });
  await group('interaction-sounds').getByLabel('启用按钮音效', { exact: true }).check(); assert.deepEqual(await save(), beforeSwitch);
  const inheritPicker = await browseSound('点击时'); await inheritPicker.locator('[data-asset-picker-preset="inherit"]').click(); await inheritPicker.getByRole('button', { name: '使用跟随页面', exact: true }).click();
  const inheritedSound = await save(); assert.equal(effectiveUiComponents(inheritedSound.ui).find(component => component.id === button.id)!.clickSoundId, undefined);
  await expect(soundField('点击时').getByRole('status')).toHaveText('当前：验收页面点击音');
  const finalPicker = await browseSound('点击时'); await finalPicker.getByLabel('搜索可选资源', { exact: true }).fill('验收单独点击音');
  await finalPicker.getByRole('button', { name: '预览资源 验收单独点击音', exact: true }).click(); await finalPicker.getByRole('button', { name: '使用所选资源', exact: true }).click(); await save();
  await page!.screenshot({ path: path.join(output, '01-button-sounds.png') });
  checks.push('外观修改保持分组；按钮音效在点击组可浏览，取消不写、确认保存真实 ID、静音与继承明确，主开关保留选择');

  phase = 'picture-and-narrow-layout';
  await row(picture.id).click();
  await expect(group('content').locator(':scope > summary .ui-group-title')).toHaveText('图片');
  await expect.poll(() => page!.locator('.ui-inspector-shell .inspector-scroll').evaluate(element => element.scrollTop)).toBe(0);
  await expect(page!.getByLabel('图片缩放', { exact: true })).toHaveCount(1);
  await expect(page!.getByRole('combobox', { name: '图片素材', exact: true })).toBeVisible();
  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1180, 780));
  await checkWidth();
  await page!.screenshot({ path: path.join(output, '02-picture-narrow.png') });
  checks.push('首次切到图片类型从属性顶部开始；图片素材与缩放没有重复输入，小窗口无横向溢出');

  phase = 'children';
  await row(button.id).click();
  await open('children'); await open('structure-create');
  await page!.getByRole('button', { name: '添加子图片', exact: true }).click();
  await expect(row(button.id)).toHaveAttribute('aria-selected', 'true');
  await page!.getByRole('list', { name: '子对象列表', exact: true }).getByRole('button', { name: '子图片', exact: true }).click();
  const childId = await page!.locator('.ui-hierarchy-row.selected').getAttribute('data-hierarchy-id'); assert.ok(childId);
  await open('layout'); await open('structure-parent');
  await expect(page!.getByLabel('父对象', { exact: true })).toHaveValue(button.id);
  await expect(page!.getByLabel('子对象放置位置', { exact: true })).toHaveValue('foreground');
  await number('横向位置 %', '5');
  const parentSkin = page!.locator(`.ui-canvas [data-component-id="${button.id}"] .ui-component-own-surface > .ui-skin-image`).first();
  await expect(parentSkin).toBeVisible();
  await expect.poll(() => parentSkin.evaluate(async element => {
    if (element instanceof HTMLImageElement) return element.complete && element.naturalWidth > 0;
    const source = getComputedStyle(element).borderImageSource.match(/^url\("?(.+?)"?\)$/)?.[1];
    if (!source) return false;
    const probe = new Image(); probe.src = source;
    return probe.decode().then(() => probe.naturalWidth > 0, () => false);
  })).toBe(true);
  checks.push('新增子图片保持父级选中，子对象的父级和相对位置可编辑，父按钮图片实际加载');
  await save();

  phase = 'page-groups-and-keyboard';
  await openUiPageSettings(page!);
  await expect(page!.getByLabel('当前页面设置', { exact: true }).locator('details').filter({ has: page!.getByText('默认外观', { exact: true }) })).toHaveJSProperty('open', true);
  await checkWidth();
  await page!.screenshot({ path: path.join(output, '03-page-settings.png') });
  await page!.getByRole('tab', { name: '页面设置', exact: true }).focus();
  await page!.keyboard.press('ArrowLeft');
  await expect(page!.getByRole('tab', { name: '组件设置', exact: true })).toBeFocused();
  await expect(page!.getByRole('tab', { name: '组件设置', exact: true })).toHaveAttribute('aria-selected', 'true');
  const globalSettings = await openUiGlobalSettings(page!);
  const titleSettings = globalSettings.locator('details.ui-inspector-group').filter({ has: page!.locator('.ui-group-title', { hasText: '标题与声音' }) });
  await titleSettings.locator(':scope > summary').click();
  await expect(globalSettings.getByRole('combobox', { name: '标题背景', exact: true })).toBeVisible();
  await globalSettings.getByRole('button', { name: '完成', exact: true }).click();
  checks.push('页面属性跟随当前页面，分类可用键盘切换；原全局主题与标题声音在作品设置中可达');

  phase = 'flow-style';
  const flow = components.find(c => c.kind === 'flowchart');
  if (flow) {
    await page!.getByLabel('设计页面', { exact: true }).selectOption(flow.page); await row(flow.id).click();
    await open('flow-style');
    await group('flow-style').getByRole('button', { name: '管理全部外观预设' }).click();
    await expect(page!.locator('.ui-inspector')).toHaveAttribute('data-ui-flow-view', 'preset');
    await checkWidth(); checks.push('专用流程图框样式保留在独立分组');
  }

  phase = 'save-and-reopen';
  await close(); await launch(); await row(button.id).click();
  await expect(page!.getByLabel('横向位置 %', { exact: true })).toHaveValue(changedX);
  await open('appearance'); await open('appearance-frame'); await expect(page!.getByLabel('边框宽度', { exact: true })).toHaveValue('2');
  await expect(row(childId)).toHaveAttribute('data-parent-id', button.id);
  const saved = projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
  const savedButton = effectiveUiComponents(saved.ui).find(c => c.id === button.id)!;
  assert.equal(savedButton.action, 'start'); assert.deepEqual(savedButton.skin, button.skin);
  assert.equal(savedButton.clickSoundId, 'inspector_override_click'); assert.equal(savedButton.hoverSoundId, null);
  await open('interaction-sounds'); await expect(soundField('点击时')).toHaveAttribute('data-ui-sound-asset', 'inspector_override_click');
  await expect(soundField('鼠标移入时')).toHaveAttribute('data-ui-sound-mode', 'silent'); await expect(page!.locator('[data-ui-installed-component="sound"]')).toHaveCount(0);
  assert.deepEqual(errors, []);
  checks.push('保存重开保留位置、外观、父子关系与实际按钮音效选择');
  await group('appearance').locator(':scope > summary').click();
  await page!.screenshot({ path: path.join(output, '04-reopened.png') });
  report.status = 'passed';
  if (process.argv.includes('--review')) {
    console.log('Review window ready; create ' + path.join(output, 'close-review') + ' to close.');
    const deadline = Date.now() + 1_800_000;
    while (Date.now() < deadline && !await fs.access(path.join(output, 'close-review')).then(() => true, () => false)) await new Promise(resolve => setTimeout(resolve, 1000));
  }
} catch (error) {
  failure = error; report.status = 'failed'; report.phase = phase; report.error = String(error);
  await page?.screenshot({ path: path.join(output, 'error.png') }).catch(() => undefined);
} finally {
  try { await close(); } catch (error) { failure ??= error; report.status = 'failed'; report.closeError = String(error); }
  try {
    const after = await fs.readFile(source);
    report.sourceSha256After = createHash('sha256').update(after).digest('hex');
    assert.ok(after.equals(original), 'Source fixture must remain unchanged');
  } catch (error) { failure ??= error; report.status = 'failed'; report.sourceProtectionError = String(error); }
  try {
    if (app || processes.some(process => !process.exited)) throw new Error('Owned fixture process is still active; retaining its temporary directories.');
    const cleanup = await cleanVerificationDirectories(output, ['project', 'profile']);
    report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []);
  } catch (error) { failure ??= error; report.status = 'failed'; report.cleanupError = String(error); }
  await fs.mkdir(output, { recursive: true });
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(output);
}
if (failure) throw failure;
