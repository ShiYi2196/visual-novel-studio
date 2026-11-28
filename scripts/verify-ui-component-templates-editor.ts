import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { createProject, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { createUiEventGraph } from '../src/core/ui-logic';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { setUiNativeContent } from './lib/ui-design-controls';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { readUiPreviewDraft } from './lib/ui-preview-snapshot';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { writeTestTone } from './lib/test-tone';
import { openDisclosureAncestors, revealInspectorStyleOwner } from './lib/ui-disclosures';
import { createUiComponent } from '../src/core/ui-component-catalog';
import { insertUiTemplate } from '../src/core/ui-component-templates';

if (process.env.VNS_INSTALLED_EXE) throw new Error('此验收需要使用刚编译的编辑器源码版。');
const root = path.resolve('.');
const artifacts = path.join(root, 'artifacts');
const outputParent = path.resolve(process.env.VNS_UI_TEMPLATE_VERIFY_OUTPUT || path.join(artifacts, 'ui-button-sounds-2026-11-20'));
const relativeParent = path.relative(artifacts, outputParent);
assert.ok(relativeParent && relativeParent !== '..' && !relativeParent.startsWith('..' + path.sep) && !path.isAbsolute(relativeParent), '验收输出须位于项目 artifacts 的子目录中');
const output = path.join(outputParent, `editor-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 6)}`);
const projectFile = path.join(output, 'project', 'project.vns.json');
const profile = path.join(output, 'profile');
const fixture = createProject('控件组件示例');
fixture.schemaVersion = 2;
fixture.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
fixture.playerDefaults = { musicVolume: .55, soundVolume: .8 };
const fontId = 'template_typography_font', fontName = '文字组件验收字体';
const fontSource = path.join(root, 'resources/templates/aihong/assets/ai_ui_3510f58115c3cc3c.ttf');
const auditionClick = { id: 'audition_click', name: '清脆提示音', kind: 'audio', category: 'sound', path: 'assets/audition-a.wav' } as const;
const auditionHover = { id: 'audition_hover', name: '柔和移入音', kind: 'audio', category: 'sound', path: 'assets/audition-b.wav' } as const;
const librarySoundCount = 1005;
fixture.assets = [{ id: 'panel_click', name: '页面点击音', kind: 'audio', category: 'sound', path: 'assets/click.wav' },
  { id: 'panel_hover', name: '页面移入音', kind: 'audio', category: 'sound', path: 'assets/audition-b.wav' },
  { id: 'global_click', name: '作品点击音', kind: 'audio', category: 'sound', path: 'assets/audition-a.wav' },
  { id: 'global_hover', name: '作品移入音', kind: 'audio', category: 'sound', path: 'assets/audition-b.wav' },
  auditionClick, auditionHover,
  { id: 'legacy_bgm', name: '旧选中背景音乐', kind: 'audio', category: 'bgm', path: 'assets/audition-a.wav' },
  { id: 'legacy_other', name: '未分类试听素材', kind: 'audio', category: 'other', path: 'assets/audition-b.wav' },
  ...Array.from({ length: librarySoundCount }, (_, index) => ({ id: `sound_library_${index + 1}`, name: `批量音效 ${String(index + 1).padStart(4, '0')}`, kind: 'audio' as const, category: 'sound' as const, path: 'assets/audition-a.wav' })),
  { id: fontId, name: fontName, kind: 'font', category: 'font', path: 'assets/typography.ttf' }];
fixture.ui.clickSoundId = 'global_click'; fixture.ui.hoverSoundId = 'global_hover';
fixture.ui.pages = { main: { appearance: { clickSoundId: 'panel_click', hoverSoundId: 'panel_hover' } } };
fixture.variables = [{ id: 'audition', name: '试听音量', type: 'number', initial: .45, persistent: false },
  { id: 'typography_size', name: '标题字号来源', type: 'number', initial: 35, persistent: false },
  { id: 'feedback_sound', name: '点击声音来源', type: 'asset', assetKind: 'audio', initial: auditionClick.id, persistent: false },
  { id: 'feedback_hint', name: '悬停文案来源', type: 'string', initial: '声音设置提示', persistent: false }];
const protectedPanel: UiComponent = { id: 'scheme_panel', kind: 'panel', page: 'say', name: '文字容器', text: '', x: .1, y: .1, width: .5, height: .2 };
const independentText: UiComponent = { ...protectedPanel, id: 'scheme_caption', kind: 'text', name: '独立标题', text: '独立标题' };
fixture.ui.components = [protectedPanel, independentText,
  { id: 'plain_text', kind: 'text', page: 'main', name: '普通文字', text: '原始文字', x: .03, y: .82, width: .24, height: .13 },
  { id: 'plain_button', kind: 'button', page: 'main', name: '普通按钮', text: '普通按钮', x: .70, y: .82, width: .24, height: .13 },
  { id: 'legacy_inherit', kind: 'button', page: 'main', name: '旧按钮页面声音', text: '旧按钮页面声音', action: 'load', x: .03, y: .03, width: .23, height: .08 },
  { id: 'legacy_muted', kind: 'button', page: 'main', name: '旧按钮关闭声音', text: '旧按钮关闭声音', action: 'load', x: .28, y: .03, width: .23, height: .08,
    shortcut: 'K_x', tooltip: '保留旧提示', buttonBehaviors: { sound: false, shortcut: true, tooltip: true }, enabledWhen: { kind: 'all', conditions: [] }, selectedWhen: { kind: 'any', conditions: [] } },
  { id: 'legacy_override_muted', kind: 'button', page: 'main', name: '旧按钮保留已选音频', text: '旧按钮保留已选音频', action: 'load', x: .53, y: .03, width: .23, height: .08,
    clickSoundId: 'legacy_bgm', hoverSoundId: 'legacy_other', buttonBehaviors: { sound: false } },
  { id: 'staff_text', kind: 'staffRoll', page: 'staff', name: '制作人员文字', text: '原始名单', x: .08, y: .1, width: .84, height: .8 },
  { id: 'audition_follow', name: '试听滑块', kind: 'preference', page: 'preferences', preference: 'ambientVolume', text: '试听',
    x: .1, y: .82, width: .23, height: .1, editor: { hidden: true }, propertyControls: { numberValue: { mode: 'follow', parameterId: 'audition' } } },
];
const legacyMusic = insertUiTemplate(fixture, 'ui:preferences', 'volumeRow').id;
const legacySound = insertUiTemplate(fixture, 'ui:preferences', 'volumeRow').id;
const legacyImage = insertUiTemplate(fixture, 'ui:main', 'imageButton').id;
const legacySilent = createUiComponent(fixture, 'main', 'button', 'legacy_silent_button', [], { name: '已保存的静音按钮', x: .72, y: .55 });
const legacyCard = createUiComponent(fixture, 'main', 'panel', 'legacy_empty_card', [], { name: '旧版空卡片', text: '', x: .32, y: .42, width: .36, height: .12, style: { background: '#00000000' } });
const legacyRange = { ...legacyCard, id: 'legacy_range_root', page: 'preferences' as const, name: '旧版滑条容器', y: .7 };
fixture.ui.components.push(legacySilent, legacyCard, legacyRange);
fixture.ui.instances = [{ id: 'caption_scheme', name: '字幕方案', components: [{ ...independentText, parentId: protectedPanel.id }] }, { id: 'sibling_scheme', name: '平行方案', components: [] }];
const graph = createUiEventGraph(fixture, 'ui:preferences', '声音设置');
const showGraph = createUiEventGraph(fixture, 'ui:main', '组件显示事件甲');
const nextShowGraph = createUiEventGraph(fixture, 'ui:main', '组件显示事件乙');
// Match the normal project-open initialization before capturing any saved baseline.
ensureAssetAssignments(fixture);
const checks: string[] = [], errors: string[] = [], processIds: number[] = [];
const watchedPages = new WeakSet<Page>();
function watchErrors(renderer: Page) {
  if (watchedPages.has(renderer)) return;
  watchedPages.add(renderer); renderer.on('pageerror', error => errors.push(String(error)));
}
const evidence: Record<string, unknown> = {};
let phase = '准备测试工程', app: ElectronApplication | undefined, page: Page;
const read = async (): Promise<Project> => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
const report = (status: string, error?: unknown) => fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ status, phase, checks, errors, processIds, evidence, ...(error ? { error: String(error) } : {}) }, null, 2));
const button = (name: string) => page.getByRole('button', { name, exact: true });
const shell = () => page.locator('.ui-inspector');
const view = () => shell().locator('.ui-inspector-view:not([hidden])');
const field = (name: string) => view().getByLabel(name, { exact: true });
const group = (id: string) => view().locator(`[data-ui-inspector-group="${id}"]`);
const search = () => shell().getByLabel('搜索控件属性', { exact: true });
const hierarchy = (id: string) => page.locator(`[data-hierarchy-id="${id}"]`);
const canvasItem = (id: string) => page.locator(`.ui-canvas [data-component-id="${id}"]`);
const part = (p: Project, owner: string, role: 'title' | 'slider' | 'icon' | 'button') => {
  const items = p.ui.components.filter(c => c.parentId === owner && c.templatePart === role);
  assert.equal(items.length, 1, `${owner} 应只有一个 ${role} 部件`); return items[0];
};
const component = (p: Project, id: string) => {
  const item = p.ui.components.find(c => c.id === id); assert.ok(item, `控件 ${id} 应存在`); return item;
};
const textStyleKeys = ['fontAssetId', 'fontSize', 'align', 'textColor', 'hoverTextColor', 'selectedTextColor', 'disabledTextColor',
  'outlineWidth', 'outlineColor', 'outlineOpacity', 'shadowX', 'shadowY', 'shadowColor', 'shadowOpacity', 'shadowBlur', 'shadowSpread'] as const;
const textStyle = (item: UiComponent) => Object.fromEntries(textStyleKeys.filter(key => item.style?.[key] !== undefined).map(key => [key, item.style![key]]));
function assertOnlyComponentsChanged(before: Project, after: Project, ids: string[]) {
  const expected = { ...before.ui, components: before.ui.components.map(item => ids.includes(item.id) ? component(after, item.id) : item) };
  assert.deepEqual(after.ui, expected, `只允许编辑指定控件：${ids.join('、')}`);
  assert.deepEqual({ ...after, ui: before.ui }, before, '界面编辑不得改素材、参数、蓝图或剧情。');
}
const fitFrame = () => page.evaluate(async () => { await document.fonts.ready; await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });
async function check(name: string, run: () => Promise<void>) {
  phase = name; await run(); checks.push(name); await report('running'); console.log('通过 ' + name);
}
async function launch() {
  app = await launchDesktopFixture({ root, projectFile, profile });
  if (app.process().pid) processIds.push(app.process().pid!);
  app.on('window', watchErrors);
  page = await app.firstWindow(); page.setDefaultTimeout(10000); watchErrors(page);
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]; if (w.isMaximized()) w.unmaximize(); w.setContentSize(1460, 930); w.webContents.setBackgroundThrottling(false);
  });
  await expect(page.locator('.project-title strong')).toHaveText(fixture.name, { timeout: 45000 });
  assert.ok(page.url().startsWith('file:') && decodeURIComponent(page.url()).includes('/dist/index.html'));
  evidence.rendererBundles = await page.locator('script[type="module"][src]').evaluateAll(scripts => scripts.map(script => (script as HTMLScriptElement).src.split('/').pop()));
  await page.evaluate('globalThis.__name = value => value');
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('界面编辑模式').getByRole('button', { name: '设计', exact: true }).click();
}
async function close() {
  if (!app) return;
  const owned = app, childProcess = owned.process();
  try { await owned.close(); }
  finally {
    await expect.poll(() => childProcess.exitCode !== null || childProcess.signalCode !== null).toBe(true);
    app = undefined;
  }
}
async function openPage(id: string) {
  const picker = page.getByLabel('设计页面', { exact: true });
  if (!(await picker.locator(`option[value="${id}"]`).count())) {
    assert.equal(id, 'staff', '只允许展开本次合成工程的制作人员页');
    await button('更多内置页面').click(); await button('编辑制作人员').click();
  } else await picker.selectOption(id);
  await page.getByLabel('画面缩放比例', { exact: true }).selectOption('50');
}
async function select(id: string) {
  await hierarchy(id).locator('.ui-hierarchy-caption').click();
  await expect(hierarchy(id)).toHaveAttribute('aria-selected', 'true');
}
async function selectLegacy(id: string, kind: UiComponent['kind'], template?: 'imageButton' | 'volumeRow') {
  await select(id);
  await expect(shell()).toHaveAttribute('data-ui-inspector-kind', kind);
  await expect(shell()).not.toHaveAttribute('data-ui-object-root', 'true');
  if (template) await expect(shell()).toHaveAttribute('data-ui-template', template);
  return id;
}

const installed = (id: string) => shell().locator(`[data-ui-installed-component="${id}"]`);
const installedSettings = (id: string) => view().locator(`[data-ui-installed-settings="${id}"]`);
const componentMenu = () => shell().getByLabel('可添加的组件', { exact: true });
const componentTrigger = () => shell().getByRole('button', { name: '为当前控件添加组件', exact: true });
async function installComponent(name: string) {
  await componentTrigger().click();
  await componentMenu().getByRole('button', { name: `添加${name}组件`, exact: true }).click();
}
async function configureComponent(id: string, name: string) {
  const settings = installedSettings(id);
  if (!(await settings.isVisible())) await installed(id).getByRole('button', { name: `配置${name}组件`, exact: true }).click();
  await expect(settings).toBeVisible(); return settings;
}
async function enterTemplateTitle(label: string, text: string, screenshot?: string) {
  const group = shell().locator('[data-ui-inspector-group="template-title"]');
  const summary = group.locator(':scope > summary'); await expect(summary.locator('.ui-group-title')).toHaveText('文字');
  if (await group.evaluate(e => (e as HTMLDetailsElement).open)) await summary.click();
  const target = group.getByRole('textbox', { name: label, exact: true }); await expect(target).toBeHidden();
  await installed('title').getByRole('button', { name: '配置文字组件', exact: true }).click();
  await expect(target).toBeFocused();
  await page.keyboard.press('Control+a'); await page.keyboard.insertText(text);
  await expect(target).toHaveValue(text); await expect(target).toBeFocused();
  if (screenshot) await capture(screenshot, group);
  await page.keyboard.press('Tab');
}
async function removeComponent(id: string, name: string) {
  await installed(id).getByRole('button', { name: `移除${name}组件`, exact: true }).click();
  await expect(installed(id)).toHaveCount(0);
}
async function closePreview() {
  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('#ui-preview'))?.close());
  await expect.poll(() => app!.windows().some(p => p.url().endsWith('#ui-preview'))).toBe(false);
}
async function clickVisualCenter(preview: Page, visual: Locator) {
  const bounds = await visual.boundingBox(); assert.ok(bounds && bounds.width > 1 && bounds.height > 1);
  await preview.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
}
async function save() {
  if (await button('保存界面').isEnabled()) await button('保存界面').click();
  await expect(page.locator('.ui-save-status')).toHaveText('已保存', { timeout: 30000 });
  return read();
}
const draft = () => readUiPreviewDraft(app!, page);
async function undoRedoDraft(before: Project, after: Project) {
  await button('撤销').click(); assert.deepEqual(await draft(), before, '撤销应完整恢复修改前的界面草稿。');
  await button('重做').click(); assert.deepEqual(await draft(), after, '重做应完整恢复修改后的界面草稿。');
  await button('撤销').click(); assert.deepEqual(await save(), before, '恢复原状态后，实际保存结果应与原工程一致。');
}
async function disclosure(id: string) {
  if (id === 'appearance') await revealInspectorStyleOwner(shell());
  if (id === 'interaction-sounds' && !(await group(id).count())) {
    const parent = group('interaction'); await expect(parent).toHaveCount(1); await openDisclosureAncestors(parent);
    if (!(await parent.evaluate(element => (element as HTMLDetailsElement).open))) await parent.locator(':scope > summary').click();
  }
  const details = group(id); await expect(details).toHaveCount(1); await openDisclosureAncestors(details);
  if (!(await details.evaluate(e => (e as HTMLDetailsElement).open))) await details.locator(':scope > summary').click();
  return details;
}
async function fillNumber(label: string, number: number) {
  await field(label).fill(String(number)); await field(label).press('Tab');
}
async function fillTextField(area: Locator, label: string, value: string) {
  const target = area.getByLabel(label, { exact: true }); await expect(target).toHaveCount(1);
  await target.fill(value); await target.press('Tab'); await expect(target).toHaveValue(value);
}
async function setTextFont(area: Locator) {
  const input = area.getByLabel('字体', { exact: true }); await input.fill(fontName); await input.press('Enter');
  await expect(input).toHaveValue(fontName); await fitFrame();
  await expect.poll(() => page.evaluate(async id => {
    await document.fonts.ready;
    return Array.from(document.fonts).some(face => face.family.replaceAll('"', '') === `vns_${id}` && face.status === 'loaded')
      && document.fonts.check(`20px "vns_${id}"`, '文字组件');
  }, fontId), { message: '所选项目字体应实际加载，不能只在输入框显示名称。' }).toBe(true);
}
async function textEffects(area: Locator) {
  const details = area.locator('[data-ui-inspector-group="appearance-text-effects"]'); await expect(details).toHaveCount(1);
  await expect(details.locator(':scope > summary .ui-group-title')).toHaveText('文字效果');
  await openDisclosureAncestors(details);
  if (!(await details.evaluate(e => (e as HTMLDetailsElement).open))) await details.locator(':scope > summary').click();
  return details;
}
async function assertTextSection(area: Locator, label: string, sizeLabel: string, effects = true) {
  await expect(area).toBeVisible();
  for (const name of [label, '字体', sizeLabel, '文字颜色颜色值']) {
    await expect(area.getByLabel(name, { exact: true })).toBeVisible(); await expect(field(name)).toHaveCount(1);
  }
  await expect(area.getByRole('button', { name: '恢复文字样式', exact: true })).toHaveCount(1);
  await expect(group('appearance-text')).toHaveCount(0);
  if (effects) {
    await expect(area.getByLabel('文字对齐', { exact: true })).toBeVisible();
    const nested = area.locator('[data-ui-inspector-group="appearance-text-effects"]'); await expect(nested).toHaveCount(1);
    await expect(nested.locator(':scope > summary .ui-group-title')).toHaveText('文字效果');
  }
  await disclosure('appearance');
  for (const name of ['字体', sizeLabel, '文字对齐', '文字颜色颜色值', '文字描边', '文字阴影']) {
    await expect(group('appearance').getByLabel(name, { exact: true })).toHaveCount(0);
  }
}
async function clearSearch() {
  if (await search().inputValue()) await shell().getByRole('button', { name: '清除属性搜索', exact: true }).click();
  await fitFrame();
}
async function assertTextSearch(area: Locator, queries: { query: string; label: string }[], before: Project) {
  for (const { query, label } of queries) {
    await search().fill(query); await expect(area).toBeVisible();
    await expect(area.getByLabel(label, { exact: true })).toBeVisible(); await expect(field(label)).toHaveCount(1);
    await expect(group('appearance')).toBeHidden(); await clearSearch();
  }
  await expect(button('保存界面')).toBeDisabled(); assert.deepEqual(await read(), before, '属性搜索不能写入设计稿。');
}
async function assertInstalledSearch(id: string, queries: { query: string; label?: string; nested?: string; button?: string }[], before: Project) {
  await clearSearch();
  const configure = installed(id).locator('.ui-chip-configure');
  if (await installedSettings(id).isVisible()) await configure.click();
  await expect(installedSettings(id)).toHaveCount(0);
  for (const { query, label, nested, button: buttonName } of queries) {
    await search().fill(query); await expect(installed(id)).toBeVisible(); await expect(installedSettings(id)).toBeVisible();
    await expect(configure).toHaveAttribute('aria-pressed', 'true');
    if (label) { await expect(installedSettings(id).getByLabel(label, { exact: true })).toBeVisible(); await expect(field(label)).toHaveCount(1); }
    if (nested) { await expect(installedSettings(id).locator(`[data-ui-inspector-group="${nested}"]`)).toBeVisible(); await expect(installedSettings(id).locator(`[data-ui-inspector-group="${nested}"]`)).toHaveJSProperty('open', true); }
    if (buttonName) await expect(installedSettings(id).getByRole('button', { name: buttonName, exact: true })).toBeVisible();
    await clearSearch(); await expect(installedSettings(id)).toHaveCount(0);
  }
  await expect(button('保存界面')).toBeDisabled(); assert.deepEqual(await read(), before, '已装组件搜索不能写入设计稿。');
}
async function assertRemovedSearch(id: string, queries: string[], before: Project, emptyGroups: string[] = []) {
  const savedBefore = await read(), dirtyBefore = await button('保存界面').isEnabled();
  for (const query of queries) {
    await search().fill(query); await expect(installed(id)).toHaveCount(0); await expect(installedSettings(id)).toHaveCount(0);
    for (const groupId of emptyGroups) await expect(group(groupId)).toBeHidden();
    await clearSearch();
  }
  if (dirtyBefore) await expect(button('保存界面')).toBeEnabled();
  else await expect(button('保存界面')).toBeDisabled();
  assert.deepEqual(await read(), savedBefore, '搜索已移除的组件不能写入工程。');
  assert.deepEqual(await draft(), before, '搜索已移除的组件不能恢复其数据或修改界面草稿。');
}
async function panelWidth(width: number) {
  const panel = page.locator('[data-dock-panel="inspector"]');
  const rect = await panel.boundingBox(), divider = await page.getByRole('separator', { name: '调整右侧面板宽度', exact: true }).boundingBox(); assert.ok(rect && divider);
  const x = divider.x + divider.width / 2, y = divider.y + 20;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + rect.width - width, y, { steps: 6 }); await page.mouse.up(); await fitFrame();
  const actual = await panel.boundingBox(); assert.ok(actual && Math.abs(actual.width - width) <= 8, `窄栏实际宽度 ${actual?.width}，期望 ${width}`); return actual.width;
}
async function assertNarrowText(area: Locator, label: string, sizeLabel: string) {
  const layout = await area.evaluate(element => {
    const panel = element.closest('[data-dock-panel]')!.getBoundingClientRect();
    return { width: element.clientWidth, scrollWidth: element.scrollWidth,
      outside: Array.from(element.querySelectorAll<HTMLElement>('input,select,textarea,button,summary')).filter(control => {
        const box = control.getBoundingClientRect(); return box.width > 0 && (box.left < panel.left - 1 || box.right > panel.right + 1);
      }).map(control => control.getAttribute('aria-label') || control.textContent?.trim()) };
  });
  assert.ok(layout.scrollWidth <= layout.width + 1, `文字栏出现水平滚动 ${JSON.stringify(layout)}`); assert.deepEqual(layout.outside, []);
  for (const name of [label, '字体', sizeLabel, '文字颜色颜色值']) { await area.getByLabel(name, { exact: true }).scrollIntoViewIfNeeded(); await expect(area.getByLabel(name, { exact: true })).toBeVisible(); }
  return layout;
}
async function chooseByText(input: Locator, text: string) {
  const value = await input.locator('option').evaluateAll((items, text) => items.find(o => (o as HTMLOptionElement).text.includes(text) && !(o as HTMLOptionElement).disabled)?.getAttribute('value'), text);
  assert.ok(value, `缺少可选的${text}`); await input.selectOption(value);
}
async function duplicate(id: string) {
  await hierarchy(id).locator('.ui-hierarchy-caption').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /创建副本/ }).click();
  await expect.poll(() => page.locator('[data-hierarchy-id][aria-selected="true"]').getAttribute('data-hierarchy-id')).not.toBe(id);
  const copy = await page.locator('[data-hierarchy-id][aria-selected="true"]').getAttribute('data-hierarchy-id'); assert.ok(copy); return copy;
}
async function capture(name: string, element?: Locator) {
  await fitFrame(); const file = path.join(output, name + '.png');
  if (element) { await element.screenshot({ path: file, animations: 'disabled' }); return; }
  const png = await app!.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
  await fs.writeFile(file, Buffer.from(png, 'base64'));
}
async function checkPreview(musicSlider: string, soundSlider: string, linked: boolean) {
  const preview = await openUiPreviewWindow(app!, page); watchErrors(preview);
  const music = preview.locator(`[data-preview-component="${musicSlider}"]`), sound = preview.locator(`[data-preview-component="${soundSlider}"]`);
  await expect(music).toContainText('55%'); await expect(sound).toContainText(linked ? '55%' : '80%');
  const range = music.locator('input[type="range"]'), readout = music.locator('[data-ui-volume-percentage]');
  const track = await range.boundingBox(), number = await readout.boundingBox(); assert.ok(track && number);
  assert.ok(track.x + track.width <= number.x + 1, '百分比读数不能盖住滑轨的输入区域');
  await range.click({ position: { x: Math.round(track.width * .25), y: Math.round(track.height / 2) } });
  await expect.poll(async () => parseInt((await readout.textContent())!, 10)).toBeLessThan(40);
  if (linked) await expect(sound.locator('[data-ui-volume-percentage]')).toHaveText((await readout.textContent())!);
  else await expect(sound).toContainText('80%');
  await range.focus(); await range.press('End');
  await expect(music).toContainText('100%'); await expect(sound).toContainText(linked ? '100%' : '80%');
  await closePreview();
}

async function installAudioProbe(renderer: Page) {
  await renderer.evaluate('globalThis.__name = value => value');
  await renderer.evaluate(() => {
    type Probe = { audios: HTMLAudioElement[]; starts: string[]; maxPlaying: number; original: typeof HTMLMediaElement.prototype.play; sample: () => void };
    const target = window as unknown as { __vnsAudioAcceptance?: Probe };
    if (target.__vnsAudioAcceptance) return;
    const probe: Probe = { audios: [], starts: [], maxPlaying: 0, original: HTMLMediaElement.prototype.play, sample: () => undefined };
    probe.sample = () => { probe.maxPlaying = Math.max(probe.maxPlaying, probe.audios.filter(audio => !audio.paused && !audio.ended && audio.currentTime > .01).length); };
    target.__vnsAudioAcceptance = probe;
    HTMLMediaElement.prototype.play = function () {
      if (this instanceof HTMLAudioElement) {
        if (!probe.audios.includes(this)) probe.audios.push(this);
        probe.starts.push(this.getAttribute('data-asset-audio-preview') ?? this.getAttribute('src') ?? '');
      }
      const played = probe.original.call(this);
      void played.then(() => requestAnimationFrame(probe.sample), () => undefined);
      return played;
    };
    window.setInterval(probe.sample, 20);
  });
}
async function audioSnapshot(renderer = page) {
  return renderer.evaluate(() => {
    const probe = (window as unknown as { __vnsAudioAcceptance?: { audios: HTMLAudioElement[]; starts: string[]; maxPlaying: number; sample: () => void } }).__vnsAudioAcceptance;
    if (!probe) throw new Error('尚未安装真实媒体验收探针。');
    probe.sample();
    return { starts: [...probe.starts], maxPlaying: probe.maxPlaying, audios: probe.audios.map(audio => ({
      id: audio.getAttribute('data-asset-audio-preview'), connected: audio.isConnected, paused: audio.paused,
      currentTime: audio.currentTime, duration: Number.isFinite(audio.duration) ? audio.duration : null, currentSrc: audio.currentSrc,
    })) };
  });
}
async function assertAuditionsStopped() {
  await expect.poll(async () => (await audioSnapshot()).audios.every(audio => audio.paused)).toBe(true);
  assert.ok((await audioSnapshot()).maxPlaying <= 1, '试听不能同时播放两段音频，包括已从 DOM 卸下的播放器。');
}
const soundField = (label: '点击时' | '鼠标移入时') => group('interaction-sounds').locator(`[data-ui-sound-field="${label}"]`);
async function soundBrowser(label: '点击时' | '鼠标移入时') {
  await soundField(label).getByRole('button', { name: `浏览${label}`, exact: true }).click();
  const browser = page.getByRole('dialog', { name: `${label}资源浏览器`, exact: true }); await expect(browser).toBeVisible();
  await expect(browser.getByRole('button', { name: '选择项目外素材', exact: true })).toHaveCount(0);
  return browser;
}
async function useSound(label: '点击时' | '鼠标移入时', choice: string | 'inherit' | 'silent') {
  const browser = await soundBrowser(label);
  if (choice === 'inherit' || choice === 'silent') {
    await browser.locator(`[data-asset-picker-preset="${choice}"]`).click();
    await browser.getByRole('button', { name: choice === 'inherit' ? '使用跟随页面' : '使用不播放', exact: true }).click();
  } else {
    const asset = fixture.assets.find(asset => asset.id === choice); assert.ok(asset);
    await browser.getByLabel('可选素材分类', { exact: true }).selectOption('all');
    await browser.getByLabel('搜索可选资源', { exact: true }).fill(asset.name);
    await browser.getByRole('button', { name: `预览资源 ${asset.name}`, exact: true }).click();
    await browser.getByRole('button', { name: '使用所选资源', exact: true }).click();
  }
  await expect(browser).toHaveCount(0);
}
async function startAudition(audio: Locator, inlineButton?: Locator) {
  if (inlineButton) await inlineButton.click();
  else {
    await expect(audio).toBeVisible(); const bounds = await audio.boundingBox(); assert.ok(bounds);
    await audio.click({ position: { x: 16, y: Math.min(24, bounds.height / 2) } });
  }
  await expect.poll(() => audio.evaluate(element => {
    const media = element as HTMLAudioElement;
    return !media.paused && media.currentTime > .01 && media.duration >= 2.9 && !!media.currentSrc && media.readyState >= 2;
  }), { message: '必须实际播放本次合成 WAV，拥有有效源、时长与持续增长的播放时间。' }).toBe(true);
  const timing = await audio.evaluate(element => ({ time: (element as HTMLAudioElement).currentTime, src: (element as HTMLAudioElement).currentSrc }));
  await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(timing.time + .02);
  return timing;
}
async function assertSoundSearch(area: Locator, queries: { query: string; button: string }[], before: Project) {
  await clearSearch();
  if (await group('interaction-sounds').evaluate(element => (element as HTMLDetailsElement).open)) await group('interaction-sounds').locator(':scope > summary').click();
  for (const entry of queries) {
    await search().fill(entry.query); await expect(area).toBeVisible(); await expect(group('interaction-sounds')).toHaveJSProperty('open', true);
    await expect(area.getByRole('button', { name: entry.button, exact: true })).toBeVisible();
    await expect(view().getByRole('button', { name: entry.button, exact: true })).toHaveCount(1);
    await clearSearch(); await expect(group('interaction-sounds')).toHaveJSProperty('open', false);
  }
  await expect(button('保存界面')).toBeDisabled(); assert.deepEqual(await read(), before); assert.deepEqual(await draft(), before);
}
async function linkSound(area: Locator) {
  await area.locator('[data-ui-property="clickSound"] .field-label').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '关联参数…', exact: true }).click();
  const sourceDialog = page.getByRole('dialog', { name: '属性控制设置', exact: true });
  await sourceDialog.getByLabel('控制方式', { exact: true }).selectOption('follow');
  await sourceDialog.getByLabel('来源参数', { exact: true }).selectOption('feedback_sound');
  await sourceDialog.getByRole('button', { name: '应用设置', exact: true }).click();
}
async function checkButtonInput(id: string, keyboard: boolean, sound: boolean, destination = '设置', key = 'q', expectedSource = 'click.wav') {
  const preview = await openUiPreviewWindow(app!, page); watchErrors(preview);
  const current = preview.getByLabel('当前预演页面', { exact: true });
  await expect(current).toHaveText('标题');
  await installAudioProbe(preview);
  await preview.mouse.move(1, 1);
  const frame = preview.getByLabel('参数联动预演画面', { exact: true });
  await frame.focus(); await frame.press(key);
  if (!keyboard) {
    await preview.evaluate(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });
    await expect(current).toHaveText('标题');
    // The editable copy deliberately overlaps this button; keyboard activation targets the original.
    const original = preview.locator(`[data-preview-component="${id}"]`); await original.focus(); await original.press('Enter');
  }
  await expect(current).toHaveText(destination);
  await preview.evaluate(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });
  await expect.poll(async () => (await audioSnapshot(preview)).starts.length).toBe(Number(sound));
  if (sound) {
    await expect.poll(async () => (await audioSnapshot(preview)).audios.some(audio => !audio.paused && audio.currentTime > .01 && audio.duration !== null && audio.duration >= 2.9 && audio.currentSrc.includes(expectedSource))).toBe(true);
  }
  const playback = await audioSnapshot(preview); evidence.previewInput = [...(evidence.previewInput as unknown[] ?? []), { id, keyboard, sound, destination, playback }];
  await closePreview();
}

// Use the actual asset import dialog and project storage with a small, self-contained icon.
async function importTestIcon() {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 72;
    const brush = canvas.getContext('2d')!; brush.strokeStyle = '#b8e7dc'; brush.lineWidth = 5; brush.lineCap = 'round';
    for (const [y, knob] of [[17, 29], [36, 47], [55, 22]]) {
      brush.beginPath(); brush.moveTo(10, y); brush.lineTo(knob - 8, y); brush.moveTo(knob + 8, y); brush.lineTo(62, y); brush.stroke();
      brush.beginPath(); brush.arc(knob, y, 6, 0, 2 * Math.PI); brush.stroke();
    }
    return canvas.toDataURL().split(',')[1];
  });
  const input = path.join(output, 'source', '音量调节.png'); await fs.mkdir(path.dirname(input)); await fs.writeFile(input, Buffer.from(base64, 'base64'));
  await app!.evaluate(({ dialog }, file) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => { dialog.showOpenDialog = original; return { canceled: false, filePaths: [file] }; };
  }, input);
  await button('浏览按钮图标').click(); const browser = page.getByRole('dialog', { name: '按钮图标资源浏览器' });
  await browser.getByRole('button', { name: '选择项目外素材', exact: true }).click(); await expect(browser).toHaveCount(0, { timeout: 30000 });
}

let music = '', sound = '', musicSlider = '', soundSlider = '', imageButton = '', imageCopy = '', imageIcon = '', emptyRoot = '';
try {
  await fs.mkdir(path.join(path.dirname(projectFile), 'assets'), { recursive: true });
  await writeTestTone(path.join(path.dirname(projectFile), 'assets', 'click.wav'), 3, 400);
  await writeTestTone(path.join(path.dirname(projectFile), 'assets', 'audition-a.wav'), 3, 660);
  await writeTestTone(path.join(path.dirname(projectFile), 'assets', 'audition-b.wav'), 3, 330);
  await fs.copyFile(fontSource, path.join(path.dirname(projectFile), 'assets', 'typography.ttf'));
  await fs.writeFile(projectFile, JSON.stringify(projectSchema.parse(fixture))); await launch();
  await check('普通文字和带字按钮在文字组编辑文案与排版，搜索唯一且两类恢复各自生效', async () => {
    await openPage('main'); const results: unknown[] = [];
    for (const [id, text, align, size] of [['plain_text', '  文字与字体一起编辑  ', 'right', 30], ['plain_button', '普通按钮文字', 'left', 31]] as const) {
      await select(id); const area = await disclosure('content');
      await expect(area.locator(':scope > summary .ui-group-title')).toHaveText('文字');
      await assertTextSection(area, '文字', '字号');
      const before = await save();
      await fillTextField(area, '文字', text); await setTextFont(area); await fillTextField(area, '字号', String(size));
      await area.getByLabel('文字对齐', { exact: true }).selectOption(align);
      await fillTextField(area, '文字颜色颜色值', '#a1d9c4');
      const effects = await textEffects(area); await effects.getByLabel('文字描边', { exact: true }).check();
      await fillTextField(effects, '描边宽度', '2'); await effects.getByLabel('文字阴影', { exact: true }).check();
      await fillTextField(effects, '阴影柔化', '6'); await fillTextField(effects, '阴影横向偏移', '3');
      await fillTextField(group('appearance'), '背景颜色颜色值', '#183a4e');
      const styled = await save(), changed = component(styled, id); assertOnlyComponentsChanged(before, styled, [id]);
      assert.equal(changed.text, text); assert.equal(changed.style?.fontAssetId, fontId); assert.equal(changed.style?.fontSize, size);
      assert.equal(changed.style?.align, align); assert.equal(changed.style?.textColor, '#a1d9c4'); assert.equal(changed.style?.outlineWidth, 2);
      assert.equal(changed.style?.shadowBlur, 6); assert.equal(changed.style?.shadowX, 3);
      await expect(canvasItem(id)).toHaveCSS('font-family', new RegExp('vns_' + fontId));
      await expect(canvasItem(id)).toHaveCSS('font-size', `${size / 2}px`); await expect(canvasItem(id)).toHaveCSS('text-align', align);
      await expect(canvasItem(id)).toHaveCSS('color', 'rgb(161, 217, 196)');
      await expect.poll(() => canvasItem(id).evaluate(e => getComputedStyle(e).textShadow)).not.toBe('none');
      await assertTextSearch(area, [{ query: '字体', label: '字体' }, { query: '字号', label: '字号' },
        { query: '文字颜色', label: '文字颜色颜色值' }, { query: '文字对齐', label: '文字对齐' }, { query: '阴影柔化', label: '阴影柔化' }], styled);
      await disclosure('appearance'); await group('appearance').getByRole('button', { name: '恢复本组外观', exact: true }).click();
      const resetAppearance = await draft(); assertOnlyComponentsChanged(styled, resetAppearance, [id]);
      assert.deepEqual(textStyle(component(resetAppearance, id)), textStyle(changed)); assert.equal(component(resetAppearance, id).text, text);
      assert.equal(component(resetAppearance, id).style?.background, undefined);
      await undoRedoDraft(styled, resetAppearance);
      await area.getByRole('button', { name: '恢复文字样式', exact: true }).click();
      const resetText = await draft(), expected = structuredClone(changed);
      for (const key of textStyleKeys) delete expected.style![key];
      assert.deepEqual(component(resetText, id), expected, '文字样式复位保留文案与底色。'); assertOnlyComponentsChanged(styled, resetText, [id]);
      await undoRedoDraft(styled, resetText);
      results.push({ id, text, style: textStyle(changed), searchUnique: true, resetIsolation: true });
      if (id === 'plain_button') {
        const previewState = shell().getByLabel('外观预览状态', { exact: true });
        await expect(previewState).toHaveValue('idle'); await expect(area.getByLabel('文字颜色状态', { exact: true })).toHaveCount(0);
        await previewState.selectOption('hover'); await expect(canvasItem(id)).toHaveAttribute('data-preview-state', 'hover');
        await fillTextField(area, '文字颜色颜色值', '#ffbb66'); const hover = await save();
        assert.equal(component(hover, id).style?.hoverTextColor, '#ffbb66'); assert.equal(component(hover, id).style?.textColor, '#a1d9c4');
        await previewState.selectOption('pressed'); await expect(area.locator('[data-ui-design-source="hoverTextColor"]')).toContainText('与鼠标经过共用文字颜色');
        await expect(area.getByLabel('文字颜色颜色值', { exact: true })).toHaveValue('#ffbb66');
        await previewState.selectOption('idle'); await expect(canvasItem(id)).toHaveAttribute('data-preview-state', 'idle');
        assert.deepEqual(await read(), hover, '切换文字/外观预览状态不能另写设计稿。');
        await capture('plain-button-text-settings', area);
      }
    }
    evidence.ordinaryTypography = results;
  });
  await check('制作人员名单保留换行和缩进，字体字号颜色与名单在同一个文字组', async () => {
    await openPage('staff'); await select('staff_text'); const area = await disclosure('content');
    await expect(area.locator(':scope > summary .ui-group-title')).toHaveText('文字');
    await assertTextSection(area, '名单文字', '字号', false);
    const before = await save(), text = '  制作人员  \n\n策划：甲\n程序：乙\n\n  谢谢游玩  \n';
    await fillTextField(area, '名单文字', text); await setTextFont(area); await fillTextField(area, '字号', '29');
    await fillTextField(area, '文字颜色颜色值', '#c8d7ee'); const styled = await save(); assertOnlyComponentsChanged(before, styled, ['staff_text']);
    const item = component(styled, 'staff_text'); assert.equal(item.text, text); assert.equal(item.style?.fontAssetId, fontId);
    assert.equal(item.style?.fontSize, 29); assert.equal(item.style?.textColor, '#c8d7ee');
    await assertTextSearch(area, [{ query: '名单文字', label: '名单文字' }, { query: '字体', label: '字体' }, { query: '文字颜色', label: '文字颜色颜色值' }], styled);
    await area.getByRole('button', { name: '恢复文字样式', exact: true }).click(); const reset = await draft();
    assert.equal(component(reset, 'staff_text').text, text); assert.deepEqual(textStyle(component(reset, 'staff_text')), {});
    await undoRedoDraft(styled, reset); await capture('staff-text-settings', area); evidence.staffTypography = { text, style: textStyle(item) };
  });
  await check('旧按钮继续继承页面音效，旧关闭状态静音且重新启用只恢复声音', async () => {
    await openPage('main'); await select('legacy_inherit'); const before = await save(); await disclosure('interaction-sounds');
    assert.equal(component(before, 'legacy_inherit').clickSoundId, undefined); assert.equal(component(before, 'legacy_inherit').hoverSoundId, undefined);
    await expect(group('interaction-sounds').getByLabel('启用按钮音效', { exact: true })).toBeChecked();
    await expect(soundField('点击时')).toHaveAttribute('data-ui-sound-mode', 'inherit'); await expect(soundField('点击时')).toHaveAttribute('data-ui-sound-asset', 'panel_click');
    await expect(soundField('点击时').getByRole('status')).toHaveText('当前：页面点击音');
    await expect(soundField('鼠标移入时')).toHaveAttribute('data-ui-sound-asset', 'panel_hover');
    await checkButtonInput('legacy_inherit', false, true, '读档');
    await select('legacy_muted'); await disclosure('interaction-sounds');
    await expect(group('interaction-sounds').getByLabel('启用按钮音效', { exact: true })).not.toBeChecked();
    await expect(soundField('点击时')).toHaveCount(0); await checkButtonInput('legacy_muted', true, false, '读档', 'x');
    const mutedBefore = await save(); await group('interaction-sounds').getByLabel('启用按钮音效', { exact: true }).check(); const enabled = await save();
    assertOnlyComponentsChanged(mutedBefore, enabled, ['legacy_muted']);
    assert.deepEqual(component(enabled, 'legacy_muted'), { ...component(mutedBefore, 'legacy_muted'), buttonBehaviors: { ...component(mutedBefore, 'legacy_muted').buttonBehaviors, sound: true } });
    assert.equal(component(enabled, 'legacy_muted').clickSoundId, undefined); await expect(soundField('点击时')).toHaveAttribute('data-ui-sound-mode', 'inherit');
    await checkButtonInput('legacy_muted', true, true, '读档', 'x');
    await group('interaction-sounds').getByLabel('启用按钮音效', { exact: true }).uncheck(); assert.deepEqual(await save(), mutedBefore);
    await select('legacy_override_muted'); await disclosure('interaction-sounds'); const overrideBefore = await save();
    await checkButtonInput('legacy_override_muted', false, false, '读档');
    await group('interaction-sounds').getByLabel('启用按钮音效', { exact: true }).check(); const overrideEnabled = await save();
    assertOnlyComponentsChanged(overrideBefore, overrideEnabled, ['legacy_override_muted']);
    assert.equal(component(overrideEnabled, 'legacy_override_muted').clickSoundId, 'legacy_bgm'); assert.equal(component(overrideEnabled, 'legacy_override_muted').hoverSoundId, 'legacy_other');
    const browser = await soundBrowser('点击时'); await expect(browser.getByLabel('可选素材分类', { exact: true })).toHaveValue('sound');
    await expect(browser.getByRole('button', { name: '预览资源 旧选中背景音乐', exact: true })).toHaveCount(0);
    await expect(browser.getByLabel('资源预览', { exact: true })).toContainText('旧选中背景音乐');
    await browser.getByLabel('可选素材分类', { exact: true }).selectOption('bgm'); await expect(browser.getByRole('button', { name: '预览资源 旧选中背景音乐', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await browser.getByRole('button', { name: '取消', exact: true }).click(); assert.deepEqual(await save(), overrideEnabled);
    await checkButtonInput('legacy_override_muted', false, true, '读档', 'q', 'audition-a.wav');
    await group('interaction-sounds').getByLabel('启用按钮音效', { exact: true }).uncheck(); assert.deepEqual(await save(), overrideBefore);
    evidence.legacySounds = { missingFieldsKeepPage: true, falseMutes: true, shortcutAndTooltipAndConditionsPreserved: true, oldBgmSelectionRetained: true };
  });
  await check('旧版普通按钮保存的静音值在配置页面声音后也不自动发声', async () => {
    await openPage('main'); const before = await save(), id = await selectLegacy(legacySilent.id, 'button'); await disclosure('interaction-sounds');
    await expect(group('interaction-sounds').getByLabel('启用按钮音效', { exact: true })).toBeChecked();
    for (const label of ['点击时', '鼠标移入时'] as const) { await expect(soundField(label)).toHaveAttribute('data-ui-sound-mode', 'silent'); await expect(soundField(label).getByRole('button', { name: `浏览${label}`, exact: true })).toHaveText('不播放'); }
    await disclosure('interaction'); await field('点击动作').selectOption('load'); const added = await save();
    assert.equal(component(added, id).clickSoundId, null); assert.equal(component(added, id).hoverSoundId, null);
    await checkButtonInput(id, false, false, '读档'); await button('删除控件').click(); await expect(hierarchy(id)).toHaveCount(0);
    assert.deepEqual(await save(), { ...before, ui: { ...before.ui, components: before.ui.components.filter(item => item.id !== id) } });
    evidence.legacySilentButton = { clickSoundId: null, hoverSoundId: null, pageSoundCannotLeak: true };
  });
  await check('打开旧设置页的两个音量行，初始声道独立，原音乐行和音效行仍显示', async () => {
    await openPage('preferences');
    music = await selectLegacy(legacyMusic, 'panel', 'volumeRow'); await expect(field('本行标题')).toHaveValue('音乐音量');
    await enterTemplateTitle('本行标题', '背景音乐', 'volume-title-keyboard-focus');
    sound = await selectLegacy(legacySound, 'panel', 'volumeRow'); assert.notEqual(music, sound);
    await expect(field('本行标题')).toHaveValue('音效音量'); await field('本行标题').fill('游戏音效');
    await expect(button('编辑音乐音量')).toHaveCount(1); await expect(button('编辑音效音量')).toHaveCount(1);
    const p = await save(); assert.equal(p.schemaVersion, 2); assert.equal(part(p, music, 'title').text, '背景音乐');
    const a = part(p, music, 'slider'), b = part(p, sound, 'slider'); assert.notEqual(a.id, b.id);
    assert.equal(a.preference, 'musicVolume'); assert.equal(b.preference, 'soundVolume'); musicSlider = a.id; soundSlider = b.id;
    await expect(canvasItem(a.id)).toContainText('55%'); await expect(canvasItem(b.id)).toContainText('80%');
  });
  await check('预演中调整音乐只改音乐，两行改为同一声道后显示同一个值', async () => {
    await checkPreview(musicSlider, soundSlider, false);
    await select(sound); await chooseByText(field('控制哪项音量'), '音乐音量'); await save();
    await checkPreview(musicSlider, soundSlider, true);
    await chooseByText(field('控制哪项音量'), '音效音量'); await save();
  });
  await check('单击标题或滑条选整行，拖动一起移动，双击滑条和 Esc 切换编辑范围', async () => {
    await select(sound);
    const titleId = part(await read(), music, 'title').id;
    const center = async (id: string) => {
      await canvasItem(id).scrollIntoViewIfNeeded();
      const rect = await canvasItem(id).boundingBox(); assert.ok(rect); return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    };
    for (const id of [titleId, musicSlider]) {
      const p = await center(id); await page.mouse.click(p.x, p.y); await expect(hierarchy(music)).toHaveAttribute('aria-selected', 'true');
    }
    const origin = await center(music), p = await center(titleId), sliderBefore = await center(musicSlider);
    await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(p.x + 30, p.y + 20, { steps: 5 }); await page.mouse.up();
    const moved = await center(music), sliderMoved = await center(musicSlider);
    assert.ok(moved.x > origin.x + 15 && moved.y > origin.y + 8, '拖动标题应移动整行');
    assert.ok(Math.abs((sliderMoved.x - sliderBefore.x) - (moved.x - origin.x)) < 2, '滑条随根组件移动');
    await button('撤销').click(); const reset = await center(music); assert.ok(Math.abs(reset.x - origin.x) < 2 && Math.abs(reset.y - origin.y) < 2);
    const slider = await center(musicSlider); await page.mouse.dblclick(slider.x, slider.y);
    await expect(hierarchy(musicSlider)).toHaveAttribute('aria-selected', 'true');
    await page.getByLabel('界面设计画布', { exact: true }).focus(); await page.keyboard.press('Escape');
    await expect(hierarchy(music)).toHaveAttribute('aria-selected', 'true'); await expect(field('本行标题')).toHaveValue('背景音乐');
  });
  await check('从整行属性右键关联试听音量，滑条显示实际值，恢复后回到玩家音乐音量', async () => {
    const area = shell().locator('[data-ui-inspector-group="template-instance"] [data-ui-property="numberValue"]');
    await field('控制哪项音量').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '关联参数…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '属性控制设置', exact: true });
    await dialog.getByLabel('控制方式', { exact: true }).selectOption('sync'); await dialog.getByLabel('来源参数', { exact: true }).selectOption('audition');
    await dialog.getByRole('button', { name: '应用设置', exact: true }).click();
    await expect(area.locator('.ui-property-control-value')).toContainText('同步：试听音量'); await expect(canvasItem(musicSlider)).toContainText('45%');
    await area.locator('.field-label').click({ button: 'right' }); await page.getByRole('menuitem', { name: '默认设置', exact: true }).click();
    await expect(field('控制哪项音量')).toHaveValue('musicVolume'); await expect(canvasItem(musicSlider)).toContainText('55%');
  });
  await check('单独字号、更新前的影响数、一次撤销重做和还原跟随', async () => {
    await select(music); const initialSize = Number(await field('标题字号').inputValue());
    await fillNumber('标题字号', 36); await expect(button('还原为共用字号')).toBeVisible();
    await select(sound); await disclosure('template-shared-font'); await fillNumber('共用标题字号', 30);
    await expect(shell().locator('[data-ui-template-followers]')).toHaveAttribute('data-ui-template-followers', '1');
    await button('应用共用字号').click(); await expect(field('标题字号')).toHaveValue('30');
    await button('撤销').click(); await expect(field('标题字号')).toHaveValue(String(initialSize));
    await button('重做').click(); await expect(field('标题字号')).toHaveValue('30');
    const edited = await save(); assert.equal(part(edited, music, 'title').style?.fontSize, 36); assert.equal(part(edited, sound, 'title').style?.fontSize, 30);
    await select(music); await button('还原为共用字号').click(); await expect(field('标题字号')).toHaveValue('30');
    await disclosure('template-shared-font'); await fillNumber('共用标题字号', 32); await expect(shell().locator('[data-ui-template-followers]')).toHaveAttribute('data-ui-template-followers', '2');
    await button('应用共用字号').click(); const restored = await save();
    for (const id of [music, sound]) assert.equal(part(restored, id, 'title').style?.fontSize, 32);
  });
  await check('音量行文字区定位实际标题子对象，父外观不清排版，共用字号在文字组内', async () => {
    await select(music); const area = await disclosure('template-title'); await assertTextSection(area, '本行标题', '标题字号');
    const shared = area.locator('[data-ui-inspector-group="template-shared-font"]'); await expect(shared).toHaveCount(1);
    await expect(group('template-shared-font')).toHaveCount(1); const before = await save(), title = part(before, music, 'title');
    await setTextFont(area); await area.getByLabel('文字对齐', { exact: true }).selectOption('right');
    await fillTextField(area, '文字颜色颜色值', '#d3edb5'); const effects = await textEffects(area);
    await effects.getByLabel('文字描边', { exact: true }).check(); await fillTextField(effects, '描边宽度', '1');
    await effects.getByLabel('文字阴影', { exact: true }).check(); await fillTextField(effects, '阴影柔化', '5');
    const styled = await save(); assertOnlyComponentsChanged(before, styled, [title.id]);
    assert.deepEqual(component(styled, music), component(before, music), '整行的文字属性必须写标题子对象。');
    await expect(area.locator(`[data-ui-text-style="${title.id}"]`)).toHaveCount(1);
    await expect(canvasItem(title.id)).toHaveCSS('font-family', new RegExp('vns_' + fontId));
    await expect(canvasItem(title.id)).toHaveCSS('text-align', 'right'); await expect(canvasItem(title.id)).toHaveCSS('color', 'rgb(211, 237, 181)');
    await assertTextSearch(area, [{ query: '字体', label: '字体' }, { query: '标题字号', label: '标题字号' },
      { query: '文字颜色', label: '文字颜色颜色值' }, { query: '阴影柔化', label: '阴影柔化' }], styled);
    await select(title.id); const childArea = await disclosure('content'); await expect(childArea.getByLabel('字体', { exact: true })).toHaveValue(fontName);
    await fillTextField(childArea, '字号', '34'); const childEdit = await save(); assertOnlyComponentsChanged(styled, childEdit, [title.id]);
    await button('返回所属组件').click(); await expect(hierarchy(music)).toHaveAttribute('aria-selected', 'true');
    await expect(field('标题字号')).toHaveValue('34'); await button('还原为共用字号').click(); const commonAgain = await save();
    assert.deepEqual(commonAgain, styled, '从子对象还原共用字号，应完整保留根、滑条、文字内容和其余排版。');
    await disclosure('appearance'); await fillTextField(group('appearance'), '背景颜色颜色值', '#164d61'); const background = await save();
    await group('appearance').getByRole('button', { name: '恢复本组外观', exact: true }).click(); const reset = await draft();
    assertOnlyComponentsChanged(background, reset, [music]); assert.deepEqual(component(reset, title.id), component(background, title.id));
    assert.deepEqual(component(reset, musicSlider), component(background, musicSlider));
    await undoRedoDraft(background, reset);
    await fillTextField(group('appearance'), '背景颜色颜色值', '#00000000'); assert.deepEqual(await save(), styled);
    await area.getByRole('button', { name: '恢复文字样式', exact: true }).click(); const textReset = await draft();
    assertOnlyComponentsChanged(styled, textReset, [title.id]); assert.equal(part(textReset, music, 'title').text, '背景音乐');
    assert.equal(part(textReset, music, 'title').style?.fontAssetId, undefined); assert.equal(part(textReset, music, 'title').style?.fontSize, 32);
    await undoRedoDraft(styled, textReset);
    await select(sound); const soundArea = await disclosure('template-title'); await setTextFont(soundArea);
    await fillTextField(soundArea, '文字颜色颜色值', '#9bc9e6'); await save();
    evidence.volumeTypography = { title: title.id, parentUnchanged: true, childEditorRoundTrip: true, sharedFontNested: true,
      soundTitle: part(await read(), sound, 'title').id, soundColor: '#9bc9e6' };
  });
  await check('标题字号关联实际子对象，恢复文字样式保留来源和默认字号，解除后可完整撤销', async () => {
    await select(music); const area = await disclosure('template-title'), before = await save(), title = part(before, music, 'title');
    await area.getByLabel('标题字号', { exact: true }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: '关联参数…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '属性控制设置', exact: true });
    await dialog.getByLabel('控制方式', { exact: true }).selectOption('follow');
    await dialog.getByLabel('来源参数', { exact: true }).selectOption('typography_size');
    await dialog.getByRole('button', { name: '应用设置', exact: true }).click();
    await expect(area.getByRole('button', { name: '标题字号控制来源', exact: true })).toContainText('跟随：标题字号来源');
    await expect(area.getByLabel('标题字号', { exact: true })).toHaveCount(0);
    const linked = await draft(); assertOnlyComponentsChanged(before, linked, [title.id]);
    assert.deepEqual(component(linked, title.id).propertyControls?.fontSize, { mode: 'follow', parameterId: 'typography_size' });
    assert.deepEqual(component(linked, music), component(before, music)); assert.equal(component(linked, title.id).style?.fontSize, 32);
    await expect(canvasItem(title.id)).toHaveCSS('font-size', '17.5px');
    await search().fill('标题字号来源'); await expect(area).toBeVisible();
    await expect(area.getByRole('button', { name: '标题字号控制来源', exact: true })).toBeVisible(); await expect(group('appearance')).toBeHidden();
    await clearSearch(); await expect(button('保存界面')).toBeEnabled(); assert.deepEqual(await read(), before); assert.deepEqual(await draft(), linked);
    await area.getByRole('button', { name: '恢复文字样式', exact: true }).click(); const reset = await draft(), expected = structuredClone(component(linked, title.id));
    for (const key of textStyleKeys) if (key !== 'fontSize') delete expected.style![key];
    assert.deepEqual(component(reset, title.id), expected, '文字样式复位保留已关联字号、原默认值、模板标记和标题内容。');
    assertOnlyComponentsChanged(linked, reset, [title.id]);
    await expect(area.getByRole('button', { name: '标题字号控制来源', exact: true })).toBeVisible(); await capture('bound-title-reset', area);
    await area.locator('[data-ui-property="fontSize"] .field-label').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '默认设置', exact: true }).click();
    await expect(area.getByLabel('标题字号', { exact: true })).toHaveValue('32');
    assert.equal(component(await draft(), title.id).propertyControls?.fontSize, undefined);
    await button('撤销').click(); await expect(area.getByRole('button', { name: '标题字号控制来源', exact: true })).toBeVisible(); assert.deepEqual(await draft(), reset);
    await button('撤销').click(); await expect(area.getByLabel('字体', { exact: true })).toHaveValue(fontName); assert.deepEqual(await draft(), linked);
    await button('撤销').click(); assert.deepEqual(await save(), before);
    evidence.boundTitleTypography = { id: title.id, boundParameter: 'typography_size', sourceSearch: true, canvasUsesParameter: true, preservesFallback: true, preservesBinding: true, unbindAndUndo: true };
  });
  await check('显式替换一个系统位置，复制出来的音量行不会占用该位置', async () => {
    await select(music); await disclosure('template-system-slot'); await chooseByText(field('系统音量行'), '音乐音量');
    await expect(button('编辑音乐音量')).toHaveCount(0); await expect(button('编辑音效音量')).toHaveCount(1);
    await chooseByText(field('控制哪项音量'), '音效音量'); await expect(button('编辑音乐音量')).toHaveCount(0); await expect(button('编辑音效音量')).toHaveCount(1);
    await chooseByText(field('控制哪项音量'), '音乐音量'); const copy = await duplicate(music); await disclosure('template-system-slot');
    await expect(field('系统音量行')).toHaveValue(''); assert.notEqual(copy, music);
    await button('撤销').click(); await expect(hierarchy(copy)).toHaveCount(0); await select(music); await disclosure('template-system-slot'); await field('系统音量行').selectOption('');
    await expect(button('编辑音乐音量')).toHaveCount(1); await save();
  });
  await check('在窄栏查看两行的名称、字号和来源，记录画布和属性面板', async () => {
    await setUiNativeContent(page, false); await select(music);
    const panel = page.locator('[data-dock-panel="inspector"]');
    await panelWidth(310); const actual = await panel.boundingBox(); assert.ok(actual);
    const textArea = await disclosure('template-title'); const layouts: unknown[] = [];
    for (const width of [220, 310]) {
      await panelWidth(width); await assertTextSection(textArea, '本行标题', '标题字号'); await textEffects(textArea);
      layouts.push({ width, geometry: await assertNarrowText(textArea, '本行标题', '标题字号') });
      await textArea.getByLabel('本行标题', { exact: true }).scrollIntoViewIfNeeded();
      await capture(`volume-text-settings-${width}`, panel);
    }
    await field('本行标题').scrollIntoViewIfNeeded(); await expect(field('控制哪项音量')).toBeVisible();
    // The sticky header deliberately extends into the shell's 12px padding. Check actual content and controls against the dock.
    const section = shell().locator('[data-ui-inspector-group="template-title"], [data-ui-inspector-group="template-instance"]');
    const bounds = await section.evaluateAll(sections => sections.map(e => {
      const panel = e.closest('[data-dock-panel]')!.getBoundingClientRect();
      return { innerWidth: e.clientWidth, scrollWidth: e.scrollWidth, clipped: Array.from(e.querySelectorAll('button,select,input')).filter(control => {
        const box = control.getBoundingClientRect(); return box.width > 0 && (box.left < panel.left || box.right > panel.right);
      }).map(control => control.getAttribute('aria-label') || control.textContent) };
    }));
    assert.equal(bounds.length, 2, '文字和本行设置均应参与窄栏检查');
    for (const group of bounds) {
      assert.ok(group.scrollWidth <= group.innerWidth + 1, `本行设置出现水平滚动 ${JSON.stringify(group)}`); assert.deepEqual(group.clipped, []);
    }
    for (const text of ['背景音乐', '游戏音效', '55%', '80%']) await expect(page.locator('.ui-canvas')).toContainText(text);
    await page.mouse.move(2, 2); await capture('volume-row-inspector', panel); await capture('volume-rows-on-canvas', page.locator('.ui-canvas')); await capture('volume-row-editor'); evidence.inspectorWidth = actual.width; evidence.volumeTextResponsive = layouts;
    const preview = await openUiPreviewWindow(app!, page); watchErrors(preview);
    const previewBox = async (id: string) => preview.locator(`[data-preview-component="${id}"]`).boundingBox();
    const one = await previewBox(music), two = await previewBox(sound); assert.ok(one && two);
    const clip = { x: Math.max(0, Math.floor(Math.min(one.x, two.x) - 14)), y: Math.max(0, Math.floor(one.y - 10)), width: Math.ceil(Math.max(one.width, two.width) + 28), height: Math.ceil(two.y + two.height - one.y + 20) };
    await preview.screenshot({ path: path.join(output, 'volume-rows-preview.png'), clip });
    await closePreview();
    await setUiNativeContent(page, true); await save();
  });
  await check('旧版图文按钮保留系统入口，图标可返回；卸下点击后仍可编辑显示蓝图，装回入口唯一', async () => {
    await openPage('main'); imageButton = await selectLegacy(legacyImage, 'button', 'imageButton'); await enterTemplateTitle('按钮文字', '打开设置', 'button-title-keyboard-focus');
    await disclosure('interaction'); await field('点击动作').selectOption('preferences'); await expect(button('编辑设置')).toHaveCount(1);
    const p = await save(); assert.equal(p.ui.components.find(c => c.id === imageButton)?.text, '打开设置'); imageIcon = part(p, imageButton, 'icon').id;
    assert.equal(component(p, imageButton).clickSoundId, null); assert.equal(component(p, imageButton).hoverSoundId, null);
    await disclosure('interaction-sounds'); await expect(soundField('点击时')).toHaveAttribute('data-ui-sound-mode', 'silent');
    await expect(soundField('鼠标移入时')).toHaveAttribute('data-ui-sound-mode', 'silent'); await checkButtonInput(imageButton, false, false);
    await button('编辑内部结构').click(); const children = page.getByRole('list', { name: '子对象列表' }); await children.getByRole('button').click();
    await expect(hierarchy(imageIcon)).toHaveAttribute('aria-selected', 'true'); await button('返回所属组件').click();
    await expect(shell()).toHaveAttribute('data-ui-template', 'imageButton'); await expect(field('按钮文字')).toHaveValue('打开设置');
    await importTestIcon(); await expect(canvasItem(imageIcon).locator('img')).toBeVisible(); await save();
    await field('按钮文字').scrollIntoViewIfNeeded();
    await capture('image-button-inspector', page.locator('[data-dock-panel="inspector"]'));
    await disclosure('interaction'); await disclosure('interaction-existing-graphs');
    await field('显示事件蓝图').selectOption(showGraph.id); const beforeClickRemoval = await save();
    await removeComponent('button', '交互'); await expect(shell()).toHaveAttribute('data-ui-inspector-kind', 'text');
    await expect(field('点击动作')).toHaveCount(0); await expect(installed('button')).toHaveCount(0); await expect(installed('title')).toHaveCount(1);
    await disclosure('interaction'); await expect(group('interaction').getByLabel('显示事件蓝图', { exact: true })).toHaveValue(showGraph.id);
    await expect(group('interaction-existing-graphs')).toHaveCount(0); const withoutClick = await save();
    assertOnlyComponentsChanged(beforeClickRemoval, withoutClick, [imageButton]);
    assert.equal(component(withoutClick, imageButton).events?.onShow, showGraph.id); assert.equal(component(withoutClick, imageButton).text, '打开设置');
    await search().fill('显示事件蓝图'); await expect(field('显示事件蓝图')).toBeVisible(); await clearSearch();
    await field('显示事件蓝图').selectOption(nextShowGraph.id); const changedShow = await save();
    assertOnlyComponentsChanged(withoutClick, changedShow, [imageButton]); assert.equal(component(changedShow, imageButton).events?.onShow, nextShowGraph.id);
    await installComponent('交互'); await expect(installed('button')).toHaveCount(1); await expect(field('点击动作')).toHaveCount(1);
    await field('点击动作').selectOption('preferences'); await disclosure('interaction-existing-graphs');
    await expect(field('显示事件蓝图')).toHaveValue(nextShowGraph.id); await expect(field('显示事件蓝图')).toHaveCount(1);
    const reinstalled = await save(); assertOnlyComponentsChanged(changedShow, reinstalled, [imageButton]);
    assert.deepEqual(component(reinstalled, imageIcon), component(beforeClickRemoval, imageIcon));
    assert.equal(component(reinstalled, imageButton).action, 'preferences'); assert.equal(component(reinstalled, imageButton).events?.onShow, nextShowGraph.id);
    evidence.clickRemovalKeepsShowEvent = { firstGraph: showGraph.id, editedGraph: nextShowGraph.id, directWithoutClick: true, oneClickAfterReinstall: true };
  });
  await check('图文按钮文字、字体与各状态颜色同处编辑，外观复位保留文字及图标', async () => {
    await select(imageButton); const area = await disclosure('template-title'); await assertTextSection(area, '按钮文字', '标题字号');
    await expect(area.locator('[data-ui-inspector-group="template-shared-font"]')).toHaveCount(1);
    const before = await save(); await setTextFont(area); await fillTextField(area, '标题字号', '27');
    await area.getByLabel('文字对齐', { exact: true }).selectOption('right'); await fillTextField(area, '文字颜色颜色值', '#d8ecf8');
    const effects = await textEffects(area); await effects.getByLabel('文字阴影', { exact: true }).check(); await fillTextField(effects, '阴影柔化', '6');
    const styled = await save(); assertOnlyComponentsChanged(before, styled, [imageButton]); const rootButton = component(styled, imageButton);
    assert.equal(rootButton.style?.fontAssetId, fontId); assert.equal(rootButton.style?.fontSize, 27); assert.equal(rootButton.style?.align, 'right');
    assert.equal(rootButton.style?.textColor, '#d8ecf8'); await expect(canvasItem(imageButton)).toHaveCSS('font-family', new RegExp('vns_' + fontId));
    await expect(canvasItem(imageButton)).toHaveCSS('text-align', 'right');
    await assertTextSearch(area, [{ query: '按钮文字', label: '按钮文字' }, { query: '字体', label: '字体' },
      { query: '标题字号', label: '标题字号' }, { query: '文字颜色', label: '文字颜色颜色值' }, { query: '阴影柔化', label: '阴影柔化' }], styled);
    const previewState = shell().getByLabel('外观预览状态', { exact: true });
    await disclosure('appearance'); await previewState.selectOption('hover');
    await expect(area.getByLabel('文字颜色状态', { exact: true })).toHaveCount(0); await expect(canvasItem(imageButton)).toHaveAttribute('data-preview-state', 'hover');
    await fillTextField(area, '文字颜色颜色值', '#ffa65a');
    await previewState.selectOption('pressed'); await expect(area.locator('[data-ui-design-source="hoverTextColor"]')).toContainText('与鼠标经过共用文字颜色');
    await expect(area.getByLabel('文字颜色颜色值', { exact: true })).toHaveValue('#ffa65a');
    await previewState.selectOption('selected'); await fillTextField(area, '文字颜色颜色值', '#7ae2d4');
    await previewState.selectOption('disabled'); await expect(area.locator('[data-ui-design-source="disabledTextColor"]')).toContainText('不可用文字');
    await fillTextField(area, '文字颜色颜色值', '#7c8199'); await previewState.selectOption('idle');
    const colors = await save(); assertOnlyComponentsChanged(styled, colors, [imageButton]);
    assert.equal(component(colors, imageButton).style?.hoverTextColor, '#ffa65a'); assert.equal(component(colors, imageButton).style?.selectedTextColor, '#7ae2d4');
    assert.equal(component(colors, imageButton).style?.disabledTextColor, '#7c8199');
    await expect(canvasItem(imageButton)).toHaveCSS('color', 'rgb(216, 236, 248)');
    await group('appearance').getByRole('button', { name: '恢复本组外观', exact: true }).click(); const resetAppearance = await draft();
    assertOnlyComponentsChanged(colors, resetAppearance, [imageButton]);
    assert.deepEqual(textStyle(component(resetAppearance, imageButton)), textStyle(component(colors, imageButton)));
    assert.equal(component(resetAppearance, imageButton).text, '打开设置'); assert.equal(component(resetAppearance, imageButton).action, 'preferences');
    assert.deepEqual(component(resetAppearance, imageIcon), component(colors, imageIcon));
    await undoRedoDraft(colors, resetAppearance);
    await area.getByRole('button', { name: '恢复文字样式', exact: true }).click(); const resetText = await draft();
    assertOnlyComponentsChanged(colors, resetText, [imageButton]); assert.equal(component(resetText, imageButton).text, '打开设置');
    assert.equal(component(resetText, imageButton).style?.background, component(colors, imageButton).style?.background);
    assert.equal(component(resetText, imageButton).style?.fontAssetId, undefined); assert.equal(component(resetText, imageButton).style?.fontSize, 24);
    await undoRedoDraft(colors, resetText);
    const layouts: unknown[] = [];
    for (const width of [220, 310]) {
      await panelWidth(width); await textEffects(area); layouts.push({ width, geometry: await assertNarrowText(area, '按钮文字', '标题字号') });
      await area.getByLabel('按钮文字', { exact: true }).scrollIntoViewIfNeeded(); await capture(`image-button-text-settings-${width}`, page.locator('[data-dock-panel="inspector"]'));
    }
    await capture('image-button-text-and-font', area);
    evidence.imageButtonTypography = { statesShared: true, pressedUsesHover: true, appearanceResetKeepsText: true, responsive: layouts, style: textStyle(component(colors, imageButton)) };
  });
  await check('在设计面板添加点击事件，副本拥有自己的点击事件、文字和图标身份', async () => {
    await disclosure('interaction'); await shell().getByRole('button', { name: /添加.*点击.*事件/ }).first().click();
    await page.getByLabel('界面编辑模式').getByRole('button', { name: '设计', exact: true }).click(); await select(imageButton);
    imageCopy = await duplicate(imageButton); await field('按钮文字').fill('选项'); const p = await save();
    assert.equal(p.ui.components.find(c => c.id === imageButton)?.text, '打开设置');
    assert.equal(p.ui.components.find(c => c.id === imageCopy)?.text, '选项'); assert.notEqual(part(p, imageCopy, 'icon').id, imageIcon);
    assert.ok(part(p, imageButton, 'icon').assetId); assert.equal(part(p, imageCopy, 'icon').assetId, part(p, imageButton, 'icon').assetId);
    const events = p.blueprints.flatMap(g => g.nodes).filter(n => n.type === 'eventClick').map(n => n.properties.componentId);
    assert.ok(events.includes(imageButton) && events.includes(imageCopy));
  });
  await check('从空控件装上标题和图片，避免重复安装，撤销和重新安装保留预期部件', async () => {
    emptyRoot = await selectLegacy(legacyCard.id, 'panel');
    const name = shell().getByLabel('控件显示名称', { exact: true }); await name.fill('音频设置卡片'); await name.press('Tab');
    await expect(installed('title')).toHaveCount(0); await expect(installed('icon')).toHaveCount(0);
    await componentTrigger().click(); await expect(componentMenu().getByRole('button', { name: '添加文字组件', exact: true })).toBeVisible();
    await capture('empty-control-add-menu', page.locator('[data-dock-panel="inspector"]'));
    await componentMenu().getByRole('button', { name: '添加文字组件', exact: true }).click(); await expect(installed('title')).toHaveCount(1); await expect(hierarchy(emptyRoot)).toHaveAttribute('aria-selected', 'true');
    await componentTrigger().click(); await expect(componentMenu().getByRole('button', { name: '添加文字组件', exact: true })).toHaveCount(0);
    await componentMenu().getByRole('button', { name: '添加图片组件', exact: true }).click(); await expect(installed('icon')).toHaveCount(1);
    const prior = await save(), title = part(prior, emptyRoot, 'title'), icon = part(prior, emptyRoot, 'icon');
    await removeComponent('title', '文字'); await expect(hierarchy(title.id)).toHaveCount(0); await expect(hierarchy(icon.id)).toHaveCount(1);
    const removedTitle = await draft(); await assertRemovedSearch('title', ['字号', '阴影柔化'], removedTitle);
    await expect(field('字号')).toHaveCount(0); await expect(field('阴影柔化')).toHaveCount(0);
    await undoRedoDraft(prior, removedTitle); await expect(hierarchy(title.id)).toHaveCount(1); await expect(installed('title')).toHaveCount(1);
    await removeComponent('title', '文字'); await installComponent('文字'); const next = await save();
    assert.notEqual(part(next, emptyRoot, 'title').id, title.id); assert.equal(part(next, emptyRoot, 'icon').id, icon.id);
    await componentTrigger().click(); await expect(componentMenu().getByRole('button', { name: '添加交互组件', exact: true })).toBeVisible();
    await expect(componentMenu().getByRole('button', { name: '添加图片组件', exact: true })).toHaveCount(0);
    await capture('add-components-inspector', page.locator('[data-dock-panel="inspector"]'));
    await page.keyboard.press('Escape');
    const titleSettings = await configureComponent('title', '文字');
    await assertTextSection(titleSettings, '文字', '字号'); await titleSettings.getByRole('textbox', { name: '文字', exact: true }).fill('声音选项');
    const beforeTextStyle = await save(), titleId = part(beforeTextStyle, emptyRoot, 'title').id;
    await setTextFont(titleSettings); await fillTextField(titleSettings, '字号', '26');
    await titleSettings.getByLabel('文字对齐', { exact: true }).selectOption('center'); await fillTextField(titleSettings, '文字颜色颜色值', '#e8dcb4');
    const titleEffects = await textEffects(titleSettings); await titleEffects.getByLabel('文字阴影', { exact: true }).check(); await fillTextField(titleEffects, '阴影柔化', '5');
    const styledTitle = await save(); assertOnlyComponentsChanged(beforeTextStyle, styledTitle, [titleId]);
    await expect(titleSettings.locator(`[data-ui-text-style="${titleId}"]`)).toHaveCount(1);
    assert.deepEqual(component(styledTitle, emptyRoot), component(beforeTextStyle, emptyRoot), '安装文字的字体与颜色应写实际子对象，空控件根保持原值。');
    await expect(canvasItem(titleId)).toHaveCSS('font-family', new RegExp('vns_' + fontId)); await expect(canvasItem(titleId)).toHaveCSS('color', 'rgb(232, 220, 180)');
    await expect(canvasItem(titleId)).toHaveCSS('text-align', 'center');
    await assertTextSearch(titleSettings, [{ query: '字体', label: '字体' }, { query: '字号', label: '字号' },
      { query: '文字颜色', label: '文字颜色颜色值' }, { query: '阴影柔化', label: '阴影柔化' }], styledTitle);
    await disclosure('appearance'); await fillTextField(group('appearance'), '背景颜色颜色值', '#273d49'); const parentFill = await save();
    await group('appearance').getByRole('button', { name: '恢复本组外观', exact: true }).click(); const parentReset = await draft();
    assertOnlyComponentsChanged(parentFill, parentReset, [emptyRoot]); assert.deepEqual(component(parentReset, titleId), component(parentFill, titleId));
    await undoRedoDraft(parentFill, parentReset);
    await fillTextField(group('appearance'), '背景颜色颜色值', '#00000000'); assert.deepEqual(await save(), styledTitle);
    const titleArea = await configureComponent('title', '文字'); await titleArea.getByRole('button', { name: '恢复文字样式', exact: true }).click();
    const titleReset = await draft(); assertOnlyComponentsChanged(styledTitle, titleReset, [titleId]); assert.equal(part(titleReset, emptyRoot, 'title').text, '声音选项');
    assert.equal(part(titleReset, emptyRoot, 'title').style?.fontAssetId, undefined); await undoRedoDraft(styledTitle, titleReset);
    const emptyLayouts: unknown[] = [];
    for (const width of [220, 310]) {
      await panelWidth(width); const currentTitle = await configureComponent('title', '文字'); await textEffects(currentTitle);
      emptyLayouts.push({ width, geometry: await assertNarrowText(currentTitle, '文字', '字号') });
      await currentTitle.getByLabel('文字', { exact: true }).scrollIntoViewIfNeeded(); await capture(`installed-text-settings-${width}`, page.locator('[data-dock-panel="inspector"]'));
    }
    evidence.installedTextTypography = { targetId: titleId, parentUnchanged: true, searchUnique: true, responsive: emptyLayouts, style: textStyle(part(styledTitle, emptyRoot, 'title')) };
    await (await configureComponent('icon', '图片')).getByRole('button', { name: '浏览图片素材', exact: true }).click();
    const picker = page.getByRole('dialog', { name: '图片素材资源浏览器', exact: true }); await picker.getByLabel('可选素材分类').selectOption('all');
    await picker.getByRole('button', { name: /预览资源 音量调节/ }).dblclick(); await expect(picker).toHaveCount(0);
    const beforeImageSearch = await save(), imageSettings = await configureComponent('icon', '图片');
    await imageSettings.getByLabel('图片缩放', { exact: true }).selectOption('nineSlice'); const sliced = await save();
    assertOnlyComponentsChanged(beforeImageSearch, sliced, [part(sliced, emptyRoot, 'icon').id]);
    await assertInstalledSearch('icon', [{ query: '九宫格', label: '图片左边距', nested: 'image-slicing' },
      { query: '图片左边距', label: '图片左边距', nested: 'image-slicing' }, { query: '图片缩放', label: '图片缩放' }], sliced);
    await (await configureComponent('icon', '图片')).getByLabel('图片缩放', { exact: true }).selectOption('contain'); assert.deepEqual(await save(), beforeImageSearch);
    await installComponent('交互');
    await (await configureComponent('button', '交互')).getByRole('combobox', { name: '点击动作', exact: true }).selectOption('preferences');
    const composite = await save(), iconId = part(composite, emptyRoot, 'icon').id, clickId = part(composite, emptyRoot, 'button').id;
    const visibleTitle = part(composite, emptyRoot, 'title'); assert.ok(part(composite, emptyRoot, 'icon').assetId); assert.equal(visibleTitle.text, '声音选项');
    assert.equal(component(composite, clickId).clickSoundId, null); assert.equal(component(composite, clickId).hoverSoundId, null);
    await expect(installed('sound')).toHaveCount(0);
    await assertInstalledSearch('button', [{ query: '允许玩家操作', label: '允许玩家操作' },
      { query: '可操作条件', nested: 'interaction-condition-enabledWhen', button: '添加可操作条件' },
      { query: '选中状态条件', nested: 'interaction-condition-selectedWhen', button: '添加选中状态条件' },
      { query: '点击事件蓝图', label: '点击事件蓝图', nested: 'interaction-existing-graphs' },
      { query: '按下时', button: '添加按下时事件', nested: 'interaction-button-events' },
      { query: 'clickSound', button: '浏览点击时', nested: 'interaction-sounds' }, { query: 'hoverSound', button: '浏览鼠标移入时', nested: 'interaction-sounds' },
      { query: '点击时', button: '浏览点击时', nested: 'interaction-sounds' }, { query: '鼠标移入时', button: '浏览鼠标移入时', nested: 'interaction-sounds' }], composite);
    const childArea = await configureComponent('button', '交互'); await disclosure('interaction-sounds'); await linkSound(childArea);
    const childLinked = await save(); assertOnlyComponentsChanged(composite, childLinked, [clickId]);
    assert.deepEqual(component(childLinked, emptyRoot), component(composite, emptyRoot));
    assert.deepEqual(component(childLinked, clickId).propertyControls?.clickSound, { mode: 'follow', parameterId: 'feedback_sound' });
    await assertInstalledSearch('button', [{ query: '点击声音来源', button: '点击时控制来源', nested: 'interaction-sounds' }], childLinked);
    await configureComponent('button', '交互'); await disclosure('interaction-sounds');
    await childArea.locator('[data-ui-property="clickSound"] .field-label').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '默认设置', exact: true }).click(); assert.deepEqual(await save(), composite);
    evidence.installedPartSearch = { image: ['九宫格', '图片左边距', '图片缩放'], click: ['允许玩家操作', '可操作条件', '选中状态条件', '点击事件蓝图', '按下时', 'clickSound', 'hoverSound', '点击时', '鼠标移入时', '点击声音来源'], removedText: ['字号', '阴影柔化'], sourceWritesOnlyClickChild: true };
    await expect(hierarchy(emptyRoot)).toHaveAttribute('aria-selected', 'true');
    for (const surface of ['icon', 'title'] as const) {
      const preview = await openUiPreviewWindow(app!, page); watchErrors(preview);
      await installAudioProbe(preview);
      await expect(preview.getByRole('button', { name: '声音选项', exact: true })).toHaveAttribute('data-preview-component', clickId);
      await expect(preview.getByRole('button', { name: '打开设置', exact: true })).toHaveAttribute('data-preview-component', imageButton);
      const art = preview.locator(`[data-preview-component="${iconId}"] [data-ui-image-source]`), text = preview.locator(`[data-preview-component="${visibleTitle.id}"]`).getByText('声音选项', { exact: true });
      await expect(art.locator('image').first()).toBeVisible(); await expect(text).toBeVisible();
      if (surface === 'icon') {
        const card = await preview.locator(`[data-preview-component="${emptyRoot}"]`).boundingBox(); assert.ok(card);
        await preview.screenshot({ path: path.join(output, 'composed-button-preview.png'), clip: { x: Math.floor(card.x - 6), y: Math.floor(card.y - 6), width: Math.ceil(card.width + 12), height: Math.ceil(card.height + 12) } });
      }
      await clickVisualCenter(preview, surface === 'icon' ? art : text);
      await expect(preview.getByLabel('当前预演页面')).toHaveText('设置'); assert.equal((await audioSnapshot(preview)).starts.length, 0, '新独立点击层的点击与移入都应静音。'); await closePreview();
    }
    await removeComponent('button', '交互'); await expect(hierarchy(clickId)).toHaveCount(0);
    await expect(hierarchy(iconId)).toHaveCount(1); await expect(installed('title')).toHaveCount(1);
    const removedClick = await draft(); await assertRemovedSearch('button', ['允许玩家操作', '选中状态条件', '点击事件蓝图', '按下时'], removedClick);
    await expect(field('允许玩家操作')).toHaveCount(0);
    await undoRedoDraft(composite, removedClick); await expect(hierarchy(clickId)).toHaveCount(1);
    await configureComponent('button', '交互'); await disclosure('interaction-sounds'); await linkSound(childArea);
    const retainedChildSource = await save(); assertOnlyComponentsChanged(composite, retainedChildSource, [clickId]);
    evidence.independentClickSound = { target: clickId, source: 'feedback_sound', clickSoundId: null, hoverSoundId: null, retainedForReopen: true };
    await select(imageButton);
  });
  await check('从图文按钮移除图标，点击行为仍在，撤销后同一图标重新出现', async () => {
    const before = await save();
    await removeComponent('icon', '图片'); await expect(hierarchy(imageIcon)).toHaveCount(0); await expect(field('按钮文字')).toHaveValue('打开设置');
    await expect(button('浏览按钮图标')).toHaveCount(0);
    const removed = await draft(); await assertRemovedSearch('icon', ['图标'], removed, ['template-instance']);
    await undoRedoDraft(before, removed); await expect(canvasItem(imageIcon).locator('img')).toBeVisible();
    await expect(installed('icon')).toHaveCount(1); await save();
  });
  await check('音量行文字和滑条可分别卸下；独立滑条可搜索数值范围，重新添加文字沿用声道与共用字号', async () => {
    await openPage('preferences'); await select(music); const beforeSliderRemoval = await save(), oldTitle = part(beforeSliderRemoval, music, 'title');
    await removeComponent('slider', '音量滑条'); await expect(hierarchy(musicSlider)).toHaveCount(0); await expect(hierarchy(oldTitle.id)).toHaveCount(1);
    const sliderRemoved = await draft(); assert.deepEqual(component(sliderRemoved, oldTitle.id), oldTitle);
    await assertRemovedSearch('slider', ['声道', '控制哪项音量'], sliderRemoved, ['template-instance']);
    await expect(field('控制哪项音量')).toHaveCount(0); await expect(canvasItem(oldTitle.id)).toContainText('背景音乐');
    await undoRedoDraft(beforeSliderRemoval, sliderRemoved); await expect(hierarchy(musicSlider)).toHaveCount(1);
    await removeComponent('title', '文字'); await expect(field('本行标题')).toHaveCount(0); await expect(field('标题字号')).toHaveCount(0);
    await expect(hierarchy(oldTitle.id)).toHaveCount(0); await expect(canvasItem(musicSlider)).toContainText('55%'); await expect(field('控制哪项音量')).toHaveValue('musicVolume');
    await save(); await checkPreview(musicSlider, soundSlider, false);
    await installComponent('文字'); await expect(field('本行标题')).toHaveValue('音乐音量'); await expect(field('标题字号')).toHaveValue('32');
    const area = await disclosure('template-title'); await assertTextSection(area, '本行标题', '标题字号');
    await expect(area.getByLabel('字体', { exact: true })).toHaveValue('');
    await fillTextField(area, '本行标题', '背景音乐'); await setTextFont(area); await fillTextField(area, '文字颜色颜色值', '#d3edb5');
    await area.getByLabel('文字对齐', { exact: true }).selectOption('right');
    const p = await save(); assert.notEqual(part(p, music, 'title').id, oldTitle.id); assert.equal(part(p, music, 'slider').id, musicSlider);
    const rangeRoot = await selectLegacy(legacyRange.id, 'panel'); await installComponent('音量滑条'); const rangeProject = await save(), rangeSlider = part(rangeProject, rangeRoot, 'slider');
    assert.equal(component(rangeProject, rangeRoot).template, undefined, '数值范围搜索要覆盖从空控件单独安装的滑条。');
    await assertInstalledSearch('slider', [{ query: '最大值', label: '控件范围上限', nested: 'control-range' },
      { query: '用户调整步长', label: '用户调整步长', nested: 'control-range' }, { query: '玩家设置', label: '玩家设置' }], rangeProject);
    await removeComponent('slider', '音量滑条'); await expect(hierarchy(rangeSlider.id)).toHaveCount(0);
    await assertRemovedSearch('slider', ['最大值', '用户调整步长'], await save()); await expect(field('控件范围上限')).toHaveCount(0);
    await button('删除控件').click(); await expect(hierarchy(rangeRoot)).toHaveCount(0);
    assert.deepEqual(await save(), { ...p, ui: { ...p.ui, components: p.ui.components.filter(item => item.id !== rangeRoot) } }); await select(music);
    evidence.sliderPartSearch = { independentSlider: ['最大值', '用户调整步长', '玩家设置'], removedTemplateSlider: ['声道', '控制哪项音量'], restoredId: musicSlider };
  });
  await check('前景滑条可调而不会触发底层按钮，点击行标题仍可返回标题页', async () => {
    await installComponent('交互'); await (await configureComponent('button', '交互')).getByRole('combobox', { name: '点击动作', exact: true }).selectOption('mainMenu');
    const p = await save(), clickId = part(p, music, 'button').id, titleId = part(p, music, 'title').id;
    const preview = await openUiPreviewWindow(app!, page); watchErrors(preview);
    const range = preview.locator(`[data-preview-component="${musicSlider}"] input[type="range"]`), current = preview.getByLabel('当前预演页面');
    const percent = preview.locator(`[data-preview-component="${musicSlider}"] [data-ui-volume-percentage]`);
    await expect(current).toHaveText('设置'); await expect(percent).toHaveText('55%');
    await expect(preview.getByRole('button', { name: '背景音乐', exact: true })).toHaveAttribute('data-preview-component', clickId);
    const track = await range.boundingBox(); assert.ok(track); await preview.mouse.click(track.x + track.width * .25, track.y + track.height / 2);
    await expect.poll(async () => parseInt((await percent.textContent())!, 10)).toBeLessThan(40); await expect(current).toHaveText('设置');
    await range.press('End'); await expect(percent).toHaveText('100%'); await expect(current).toHaveText('设置');
    await clickVisualCenter(preview, preview.locator(`[data-preview-component="${titleId}"]`).getByText('背景音乐', { exact: true }));
    await expect(current).toHaveText('标题'); await closePreview(); await removeComponent('button', '交互'); await save();
  });
  await check('按钮音效进入点击组，大素材库分页搜索，真实候选试听与取消不写，确认只存音频 ID', async () => {
    await openPage('main'); await select(imageButton); await expect(installed('sound')).toHaveCount(0);
    await componentTrigger().click(); await expect(componentMenu().getByRole('button', { name: /音效/ })).toHaveCount(0); await page.keyboard.press('Escape');
    await disclosure('interaction-sounds'); const before = await save();
    await expect(group('interaction-sounds').locator('select,option,[role="combobox"]')).toHaveCount(0);
    for (const property of ['clickSound', 'hoverSound']) await expect(group('interaction-sounds').locator(`[data-ui-property="${property}"]`)).toHaveCount(1);
    await assertSoundSearch(group('interaction-sounds'), [
      { query: 'clickSound', button: '浏览点击时' }, { query: 'hoverSound', button: '浏览鼠标移入时' },
      { query: '点击时', button: '浏览点击时' }, { query: '鼠标移入时', button: '浏览鼠标移入时' },
      { query: '不播放', button: '浏览点击时' }, { query: '按钮音效', button: '浏览点击时' },
    ], before);
    await disclosure('interaction-sounds'); await installAudioProbe(page);
    const browser = await soundBrowser('点击时'), expectedSounds = fixture.assets.filter(asset => asset.kind === 'audio' && asset.category === 'sound').length;
    await expect(browser.getByLabel('可选素材分类', { exact: true })).toHaveValue('sound');
    await expect(browser.locator('.asset-picker-search > span')).toHaveText(`${expectedSounds} 项`);
    await expect(browser.getByRole('button', { name: /^预览资源 / })).toHaveCount(80);
    const firstAudio = browser.getByRole('button', { name: /^预览资源 / }).first();
    await expect(firstAudio.locator('.asset-picker-file-path')).toBeVisible();
    assert.ok((await firstAudio.boundingBox())!.height <= 40, '音频候选应以紧凑文件行显示');
    await expect(browser.locator('.asset-picker-more')).toContainText(`80 / ${expectedSounds}`);
    await browser.getByRole('button', { name: '继续显示可选资源', exact: true }).click(); await expect(browser.getByRole('button', { name: /^预览资源 / })).toHaveCount(160);
    await browser.getByLabel('搜索可选资源', { exact: true }).fill('批量音效 1000');
    await expect(browser.getByRole('button', { name: /^预览资源 / })).toHaveCount(1); await expect(browser.locator('.asset-picker-search > span')).toHaveText('1 项');
    await browser.getByRole('button', { name: '预览资源 批量音效 1000', exact: true }).click();
    await expect(browser.getByRole('button', { name: '预览资源 批量音效 1000', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await browser.getByLabel('搜索可选资源', { exact: true }).fill(''); await expect(browser.getByRole('button', { name: /^预览资源 / })).toHaveCount(80);
    await browser.getByLabel('可选素材分类', { exact: true }).selectOption('bgm'); await expect(browser.getByRole('button', { name: /^预览资源 / })).toHaveCount(1);
    await browser.getByLabel('可选素材分类', { exact: true }).selectOption('other'); await expect(browser.getByRole('button', { name: '预览资源 未分类试听素材', exact: true })).toHaveCount(1);
    await browser.getByLabel('可选素材分类', { exact: true }).selectOption('all'); await expect(browser.locator('.asset-picker-search > span')).toHaveText(`${expectedSounds + 2} 项`);
    await browser.getByLabel('搜索可选资源', { exact: true }).fill(auditionClick.name);
    await browser.getByRole('button', { name: `预览资源 ${auditionClick.name}`, exact: true }).dblclick(); await expect(browser).toBeVisible();
    await expect(soundField('点击时')).toHaveAttribute('data-ui-sound-mode', 'silent');
    const candidateA = await startAudition(browser.locator(`audio[data-asset-audio-preview="${auditionClick.id}"]`));
    await browser.getByLabel('搜索可选资源', { exact: true }).fill(auditionHover.name);
    await browser.getByRole('button', { name: `预览资源 ${auditionHover.name}`, exact: true }).click(); await assertAuditionsStopped();
    const candidateB = await startAudition(browser.locator(`audio[data-asset-audio-preview="${auditionHover.id}"]`));
    await browser.locator('[data-asset-picker-preset="inherit"]').click(); await assertAuditionsStopped();
    await expect(browser.getByLabel('资源预览', { exact: true })).toContainText('当前：页面点击音');
    await startAudition(browser.locator('audio[data-asset-audio-preview="panel_click"]'));
    await browser.getByRole('button', { name: '取消', exact: true }).click(); await assertAuditionsStopped();
    await expect(button('保存界面')).toBeDisabled(); assert.deepEqual(await read(), before); assert.deepEqual(await draft(), before, '候选选择、双击、试听、继承候选和取消都不修改草稿。');
    const closeBrowser = await soundBrowser('点击时'); await closeBrowser.locator('[data-asset-picker-preset="inherit"]').click();
    await startAudition(closeBrowser.locator('audio[data-asset-audio-preview="panel_click"]'));
    await closeBrowser.getByRole('button', { name: '关闭资源浏览器', exact: true }).click(); await assertAuditionsStopped();
    const escapeBrowser = await soundBrowser('点击时'); await escapeBrowser.locator('[data-asset-picker-preset="silent"]').click();
    await escapeBrowser.press('Escape'); await expect(escapeBrowser).toHaveCount(0); assert.deepEqual(await draft(), before); assert.deepEqual(await read(), before);
    await useSound('点击时', auditionClick.id); const clicked = await save(); assertOnlyComponentsChanged(before, clicked, [imageButton]);
    assert.deepEqual(component(clicked, imageButton), { ...component(before, imageButton), clickSoundId: auditionClick.id });
    await useSound('鼠标移入时', auditionHover.id); const selected = await save(); assertOnlyComponentsChanged(clicked, selected, [imageButton]);
    assert.deepEqual(component(selected, imageButton), { ...component(clicked, imageButton), hoverSoundId: auditionHover.id });
    await expect(soundField('点击时')).toHaveAttribute('data-ui-sound-asset', auditionClick.id); await expect(soundField('鼠标移入时')).toHaveAttribute('data-ui-sound-asset', auditionHover.id);
    await capture('button-sound-confirmed-assets');
    evidence.soundBrowser = { librarySoundCount, totalSounds: expectedSounds, firstBatch: 80, expanded: 160, searchableFarItem: 'sound_library_1000', candidateA, candidateB, noSelectOptions: true, cancelKeepsProject: true, confirmationStoresIds: true };
  });
  await check('行内和候选试听互斥，切换关闭折叠和搜索隐藏停声，220 像素栏完整容纳两个音效入口', async () => {
    await disclosure('interaction-sounds'); const before = await save();
    await startAudition(soundField('点击时').locator('audio'), soundField('点击时').getByRole('button', { name: '试听点击时', exact: true }));
    await startAudition(soundField('鼠标移入时').locator('audio'), soundField('鼠标移入时').getByRole('button', { name: '试听鼠标移入时', exact: true }));
    await expect.poll(() => soundField('点击时').locator('audio').evaluate(element => (element as HTMLAudioElement).paused)).toBe(true);
    const browser = await soundBrowser('点击时'); await assertAuditionsStopped();
    await browser.getByLabel('搜索可选资源', { exact: true }).fill(auditionClick.name);
    await expect(browser.getByRole('button', { name: `预览资源 ${auditionClick.name}` }).locator('.asset-picker-file-path')).toHaveText(auditionClick.path);
    await startAudition(browser.locator(`audio[data-asset-audio-preview="${auditionClick.id}"]`)); await capture('button-sound-candidate-playing');
    await browser.getByRole('button', { name: '取消', exact: true }).click(); await assertAuditionsStopped();
    await startAudition(soundField('点击时').locator('audio'), soundField('点击时').getByRole('button', { name: '试听点击时', exact: true }));
    await soundField('点击时').getByRole('button', { name: '停止试听点击时', exact: true }).click(); await assertAuditionsStopped();
    await expect(soundField('点击时').locator('audio')).toHaveJSProperty('currentTime', 0);
    await startAudition(soundField('鼠标移入时').locator('audio'), soundField('鼠标移入时').getByRole('button', { name: '试听鼠标移入时', exact: true }));
    await group('interaction-sounds').locator(':scope > summary').click(); await assertAuditionsStopped(); await disclosure('interaction-sounds');
    await startAudition(soundField('点击时').locator('audio'), soundField('点击时').getByRole('button', { name: '试听点击时', exact: true }));
    await group('interaction').locator(':scope > summary').click(); await assertAuditionsStopped(); await disclosure('interaction-sounds');
    await startAudition(soundField('点击时').locator('audio'), soundField('点击时').getByRole('button', { name: '试听点击时', exact: true }));
    await search().fill('字体'); await expect(group('interaction-sounds')).toBeHidden(); await assertAuditionsStopped(); await clearSearch(); await disclosure('interaction-sounds');
    await startAudition(soundField('点击时').locator('audio'), soundField('点击时').getByRole('button', { name: '试听点击时', exact: true }));
    await select('plain_button'); await assertAuditionsStopped(); await select(imageButton); await disclosure('interaction-sounds');
    const width = await panelWidth(220), geometry = await group('interaction-sounds').evaluate(element => {
      const bounds = element.closest('[data-dock-panel]')!.getBoundingClientRect();
      return { width: element.clientWidth, content: element.scrollWidth, outside: Array.from(element.querySelectorAll<HTMLElement>('button,input,select,summary')).filter(control => {
        const rect = control.getBoundingClientRect(); return rect.width > 0 && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1);
      }).map(control => control.getAttribute('aria-label') || control.textContent?.trim()) };
    });
    assert.ok(geometry.content <= geometry.width + 1, `音效栏出现水平滚动 ${JSON.stringify(geometry)}`); assert.deepEqual(geometry.outside, []);
    for (const label of ['点击时', '鼠标移入时'] as const) { await soundField(label).getByRole('button', { name: `浏览${label}`, exact: true }).scrollIntoViewIfNeeded(); await expect(soundField(label).getByRole('button', { name: `浏览${label}`, exact: true })).toBeVisible(); }
    await capture('button-sound-inspector-220'); await panelWidth(310);
    await expect(button('保存界面')).toBeDisabled(); assert.deepEqual(await read(), before); assert.deepEqual(await draft(), before);
    evidence.soundAudition = { playback: await audioSnapshot(), width, geometry, collapsedStops: true, hiddenStops: true, removedPlayerStops: true };
  });
  await check('声音真实来源可搜索，主开关保留已选音频和其它交互，继承与不播放分别生效并保存', async () => {
    await select(imageButton); const soundBefore = await save(); await disclosure('interaction-sounds'); await linkSound(group('interaction-sounds'));
    const linkedSound = await save(); assertOnlyComponentsChanged(soundBefore, linkedSound, [imageButton]);
    assert.deepEqual(component(linkedSound, imageButton).propertyControls?.clickSound, { mode: 'follow', parameterId: 'feedback_sound' });
    await assertSoundSearch(group('interaction-sounds'), [{ query: '点击声音来源', button: '点击时控制来源' }], linkedSound);
    await disclosure('interaction-sounds'); await group('interaction-sounds').locator('[data-ui-property="clickSound"] .field-label').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '默认设置', exact: true }).click(); assert.deepEqual(await save(), soundBefore);
    await installComponent('悬停提示'); const hintBefore = await save(), hintArea = await configureComponent('tooltip', '悬停提示');
    await hintArea.getByLabel('悬停提示', { exact: true }).click({ button: 'right' }); await page.getByRole('menuitem', { name: '关联参数…', exact: true }).click();
    const sourceDialog = page.getByRole('dialog', { name: '属性控制设置', exact: true });
    await sourceDialog.getByLabel('控制方式', { exact: true }).selectOption('follow'); await sourceDialog.getByLabel('来源参数', { exact: true }).selectOption('feedback_hint');
    await sourceDialog.getByRole('button', { name: '应用设置', exact: true }).click();
    const linkedHint = await save(); assertOnlyComponentsChanged(hintBefore, linkedHint, [imageButton]);
    assert.deepEqual(component(linkedHint, imageButton).propertyControls?.tooltip, { mode: 'follow', parameterId: 'feedback_hint' });
    await assertInstalledSearch('tooltip', [{ query: '悬停文案来源', button: '悬停提示控制来源' }], linkedHint);
    await (await configureComponent('tooltip', '悬停提示')).locator('[data-ui-property="tooltip"] .field-label').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '默认设置', exact: true }).click(); assert.deepEqual(await save(), hintBefore);
    await removeComponent('tooltip', '悬停提示'); const hintRemoved = await save(); await assertRemovedSearch('tooltip', ['悬停文案来源'], hintRemoved);
    await installComponent('悬停提示'); await (await configureComponent('tooltip', '悬停提示')).getByLabel('悬停提示', { exact: true }).fill('打开声音设置');
    await installComponent('快捷键'); await field('按钮快捷键').selectOption('K_q'); const enabledBefore = await save();
    await checkButtonInput(imageButton, true, true, '设置', 'q', 'audition-a.wav'); await disclosure('interaction-sounds');
    await group('interaction-sounds').getByLabel('启用按钮音效', { exact: true }).uncheck(); const disabled = await save();
    assertOnlyComponentsChanged(enabledBefore, disabled, [imageButton]);
    assert.deepEqual(component(disabled, imageButton), { ...component(enabledBefore, imageButton), buttonBehaviors: { ...component(enabledBefore, imageButton).buttonBehaviors, sound: false } });
    await expect(soundField('点击时')).toHaveCount(0); await expect(installed('shortcut')).toHaveCount(1); await expect(installed('tooltip')).toHaveCount(1);
    await checkButtonInput(imageButton, true, false); await removeComponent('shortcut', '快捷键'); await save(); await checkButtonInput(imageButton, false, false);
    const muted = await save(); await group('interaction-sounds').getByLabel('启用按钮音效', { exact: true }).check(); const restored = await save(); assertOnlyComponentsChanged(muted, restored, [imageButton]);
    assert.equal(component(restored, imageButton).clickSoundId, auditionClick.id); assert.equal(component(restored, imageButton).hoverSoundId, auditionHover.id);
    await checkButtonInput(imageButton, false, true, '设置', 'q', 'audition-a.wav');
    await useSound('鼠标移入时', 'silent'); await useSound('点击时', 'inherit'); const inherited = await save(); assertOnlyComponentsChanged(restored, inherited, [imageButton]);
    assert.equal(component(inherited, imageButton).clickSoundId, undefined); assert.equal(component(inherited, imageButton).hoverSoundId, null);
    await expect(soundField('点击时')).toHaveAttribute('data-ui-sound-mode', 'inherit'); await expect(soundField('点击时').getByRole('status')).toHaveText('当前：页面点击音');
    await checkButtonInput(imageButton, false, true); await useSound('点击时', 'silent'); const silent = await save();
    assert.deepEqual(component(silent, imageButton), { ...component(inherited, imageButton), clickSoundId: null }); await checkButtonInput(imageButton, false, false);
    await useSound('点击时', auditionClick.id); await useSound('鼠标移入时', auditionHover.id);
    await installComponent('快捷键'); await field('按钮快捷键').selectOption('K_q'); await disclosure('interaction-sounds'); await linkSound(group('interaction-sounds')); const retained = await save();
    assert.deepEqual(component(retained, imageButton).propertyControls?.clickSound, { mode: 'follow', parameterId: 'feedback_sound' });
    await checkButtonInput(imageButton, true, true, '设置', 'q', 'audition-a.wav'); await capture('button-sound-source-and-shortcut');
    evidence.behaviorSourceSearch = { soundParameter: 'feedback_sound', tooltipParameter: 'feedback_hint', automaticExpansion: true, clearingRestoresClosedState: true, retainedForReopen: true };
    evidence.soundSwitch = { retainsTriggerIds: true, onlySoundFlagChanges: true, shortcutAndTooltipRemain: true, inheritAndSilentPreviewed: true };
  });
  await check('单向跟随的滑块仅提供适用的快捷操作，设置来源写入实际参数', async () => {
    await openPage('preferences'); await page.getByLabel('界面编辑模式').getByRole('button', { name: '事件图', exact: true }).click();
    await page.locator('[data-ui-component-id="audition_follow"]').click(); const values = page.getByLabel('控件值绑定', { exact: true });
    if (await values.getAttribute('open') === null) await values.locator('summary').click();
    await expect(values).toContainText('试听音量'); await expect(values.getByRole('button', { name: /覆盖|同步/ })).toHaveCount(0);
    await values.getByRole('button', { name: '设置来源参数', exact: true }).click(); const p = await save();
    const nodes = p.blueprints.find(g => g.id === graph.id)!.nodes; assert.ok(nodes.some(n => n.type === 'setVariable' && n.properties.variableId === 'audition'));
    assert.ok(!nodes.some(n => n.type === 'setPlayerPreference'));
    await page.getByLabel('界面编辑模式').getByRole('button', { name: '设计', exact: true }).click();
  });
  await check('基础方案删除前会指出派生方案的独立标题，两个对象均保留', async () => {
    await openPage('say'); await select(protectedPanel.id); const before = await save();
    await button('删除控件').click(); const alert = shell().getByRole('alert'); await expect(alert).toContainText('字幕方案'); await expect(alert).toContainText('独立标题');
    await expect(hierarchy(protectedPanel.id)).toHaveCount(1); await expect(hierarchy(independentText.id)).toHaveCount(1);
    assert.deepEqual(await save(), before);
  });
  await check('退出后重开，统一文字区、音量行共用字号、状态颜色与子对象仍可编辑', async () => {
    const beforeClose = await save(); await close(); await launch(); await openPage('preferences');
    for (const [id, text, channel] of [[music, '背景音乐', 'musicVolume'], [sound, '游戏音效', 'soundVolume']]) {
      await select(id); const area = await disclosure('template-title'); await assertTextSection(area, '本行标题', '标题字号');
      await expect(field('本行标题')).toHaveValue(text); await expect(field('标题字号')).toHaveValue('32');
      await expect(area.getByLabel('字体', { exact: true })).toHaveValue(fontName);
      await expect(area.getByLabel('文字颜色颜色值', { exact: true })).toHaveValue(id === music ? '#d3edb5' : '#9bc9e6');
      assert.equal(part(beforeClose, id, 'slider').preference, channel);
    }
    await openPage('main'); await select(imageCopy); await disclosure('template-title'); await expect(field('按钮文字')).toHaveValue('选项');
    await expect(field('字体')).toHaveValue(fontName); await expect(field('标题字号')).toHaveValue('27');
    await select(emptyRoot); await expect(installed('title')).toHaveCount(1); await expect(installed('icon')).toHaveCount(1); await expect(installed('button')).toHaveCount(1);
    const installedTitle = await configureComponent('title', '文字'); await assertTextSection(installedTitle, '文字', '字号');
    await expect(installedTitle.getByLabel('文字', { exact: true })).toHaveValue('声音选项'); await expect(installedTitle.getByLabel('字体', { exact: true })).toHaveValue(fontName);
    await expect(installedTitle.getByLabel('字号', { exact: true })).toHaveValue('26'); await expect(installedTitle.getByLabel('文字颜色颜色值', { exact: true })).toHaveValue('#e8dcb4');
    assert.equal(part(beforeClose, emptyRoot, 'title').text, '声音选项'); assert.equal(part(beforeClose, emptyRoot, 'button').action, 'preferences');
    const reopenedChild = await configureComponent('button', '交互'); await disclosure('interaction-sounds');
    await expect(reopenedChild.getByRole('button', { name: '点击时控制来源', exact: true })).toContainText('点击声音来源');
    await expect(reopenedChild.locator('[data-ui-sound-field="鼠标移入时"]')).toHaveAttribute('data-ui-sound-mode', 'silent');
    assert.deepEqual(part(beforeClose, emptyRoot, 'button').propertyControls?.clickSound, { mode: 'follow', parameterId: 'feedback_sound' });
    await select(imageButton); const imageText = await disclosure('template-title'); await assertTextSection(imageText, '按钮文字', '标题字号');
    await expect(field('按钮文字')).toHaveValue('打开设置'); await expect(field('字体')).toHaveValue(fontName); await expect(field('标题字号')).toHaveValue('27');
    await expect(installed('sound')).toHaveCount(0); await expect(installed('shortcut')).toHaveCount(1); await expect(installed('tooltip')).toHaveCount(1);
    await disclosure('interaction-sounds'); await expect(group('interaction-sounds').getByLabel('启用按钮音效', { exact: true })).toBeChecked();
    await expect(group('interaction-sounds').getByRole('button', { name: '点击时控制来源', exact: true })).toContainText('点击声音来源');
    await expect(soundField('鼠标移入时')).toHaveAttribute('data-ui-sound-asset', auditionHover.id);
    assert.equal(component(beforeClose, imageButton).clickSoundId, auditionClick.id); assert.equal(component(beforeClose, imageButton).hoverSoundId, auditionHover.id);
    assert.deepEqual(component(beforeClose, imageButton).propertyControls?.clickSound, { mode: 'follow', parameterId: 'feedback_sound' });
    const previewState = shell().getByRole('region', { name: '控件预览', exact: true }).getByLabel('外观预览状态', { exact: true });
    await previewState.selectOption('hover'); await expect(canvasItem(imageButton)).toHaveAttribute('data-preview-state', 'hover');
    await expect(imageText.locator('[data-ui-design-source="hoverTextColor"]')).toContainText('鼠标经过文字');
    await expect(imageText.getByLabel('文字颜色颜色值', { exact: true })).toHaveValue('#ffa65a');
    await previewState.selectOption('idle'); await expect(canvasItem(imageButton)).toHaveAttribute('data-preview-state', 'idle'); await capture('reopened-image-button-text', imageText);
    assert.equal(beforeClose.ui.components.find(c => c.id === imageButton)?.shortcut, 'K_q');
    for (const [id, text, size] of [['plain_text', '  文字与字体一起编辑  ', '30'], ['plain_button', '普通按钮文字', '31']]) {
      await select(id); const area = await disclosure('content'); await assertTextSection(area, '文字', '字号');
      await expect(area.getByLabel('文字', { exact: true })).toHaveValue(text); await expect(area.getByLabel('字体', { exact: true })).toHaveValue(fontName);
      await expect(area.getByLabel('字号', { exact: true })).toHaveValue(size);
    }
    await openPage('staff'); await select('staff_text'); const staff = await disclosure('content'); await assertTextSection(staff, '名单文字', '字号', false);
    await expect(staff.getByLabel('名单文字', { exact: true })).toHaveValue(component(beforeClose, 'staff_text').text ?? '');
    await expect(staff.getByLabel('字体', { exact: true })).toHaveValue(fontName); await expect(staff.getByLabel('字号', { exact: true })).toHaveValue('29');
    assert.deepEqual(await read(), beforeClose); assert.deepEqual(errors, []);
    evidence.components = { music, sound, imageButton, imageCopy, musicSlider, soundSlider, imageIcon, emptyRoot };
    evidence.templateTextFocusAndReopen = { volumeRow: '背景音乐', imageButton: '打开设置' };
  });
  await report('passed');
} catch (error) {
  if (app) await capture('failure').catch(() => undefined);
  await report('failed', error); throw error;
} finally {
  await close();
  if (app) throw new Error('本次自有验收进程未退出，保留其临时目录。');
  const cleanup = await cleanVerificationDirectories(output, ['project', 'profile', 'source']);
  assert.deepEqual(cleanup.errors, []); console.log(output);
}
