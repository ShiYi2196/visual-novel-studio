import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { assetFiles, type Project, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { uiButtonClickPlan } from '../src/core/ui-click-steps';
import { addUiObjectComponent } from '../src/core/ui-objects';
import { validateProject } from '../src/core/validate';
import { assetSourcePath, parseProject, saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { assertPopoverItemsReachable } from './lib/popover-acceptance';
import { readSavedProjectSource } from './lib/saved-project-data';
import { createUiDesignObject, expectWorkbenchSaved, openUiPageSettings, openUiGlobalSettings, saveWorkbenchProject, workbenchSaveState } from './lib/ui-design-controls';
import { writeTestTone } from './lib/test-tone';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { readUiPreviewDraft } from './lib/ui-preview-snapshot';

if (installedExecutable) throw new Error('属性面板验收仅使用仓库构建版。');
const root = path.resolve('.');
const output = path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/ui-button-sounds-2026-11-20', 'inspector-editor-' + new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID().slice(0, 8));
const relativeOutput = path.relative(root, output);
assert.ok(relativeOutput && !path.isAbsolute(relativeOutput) && relativeOutput !== '..' && !relativeOutput.startsWith('..' + path.sep));
const source = path.resolve(process.env.VNS_AUTHOR_PROJECT ?? 'resources/templates/aihong/project.vns.json');
assert.equal(source.toLocaleLowerCase(), path.resolve('resources/templates/aihong/project.vns.json').toLocaleLowerCase(), '本次验收仅可读取内置模板，不能使用真实作品。');
const original = await fs.readFile(source), project = parseProject(JSON.parse(original.toString())).project;
const sourceSha256 = createHash('sha256').update(original).digest('hex');
project.name += ' · 属性面板验收';
project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
project.assets = project.assets.map(asset => ({ ...asset, externalPath: assetSourcePath(path.dirname(source), asset),
  externalFiles: Object.fromEntries(assetFiles(asset).map(file => [file, assetSourcePath(path.dirname(source), asset, file)])),
}));
function component(saved: Project, id: string) {
  const item = saved.ui.components.find(candidate => candidate.id === id);
  assert.ok(item, `工程中缺少对象或成员 ${id}`);
  return item;
}
function projectedMember(page: 'main' | 'flowchart', matches: (item: UiComponent) => boolean) {
  const peers = project.ui.components.filter(item => item.page === page);
  const resolved = resolveUiControllerPage(project, peers, 'ui:' + page);
  assert.deepEqual(resolved.problems, []);
  const targets = resolved.components.filter(matches);
  assert.equal(targets.length, 1, `内置模板 ${page} 页必须有唯一的验收目标`);
  return component(project, targets[0].id);
}
const button = projectedMember('main', item => item.kind === 'button' && item.action === 'start');
const flow = projectedMember('flowchart', item => item.kind === 'flowchart');
assert.ok(button.objectId && flow.objectId);
const owner = component(project, button.objectId);
const flowOwner = component(project, flow.objectId);
const controller = project.ui.components.find(item => item.page === 'main' && item.controller?.routes.some(route => route.targetId === button.id && route.kind === 'action' && route.action === 'start'));
const icon = project.ui.components.find(item => item.objectId === owner.id && item.kind === 'image' && item.assetId && item.skin?.hover);
const backdrop = project.ui.components.find(item => item.page === 'main' && item.objectRoot && item.name === '标题背景');
assert.ok(owner.objectRoot && flowOwner.objectRoot && controller?.controller && icon?.assetId && icon.skin?.hover && backdrop);
const picture = project.ui.components.find(item => item.objectId === backdrop.id && item.kind === 'image');
assert.ok(picture?.assetId);
const caption = addUiObjectComponent(project, 'ui:main', owner.id, 'text', { name: '按钮文字', text: '', style: { fontSize: 24, align: 'center' } });
flow.kind = 'flowchart';
const projectFile = path.join(output, 'project/project.vns.json');
const soundAssets = [
  { id: 'inspector_page_click', name: '验收页面点击音', kind: 'audio', category: 'sound', path: 'assets/inspector-click.wav' },
  { id: 'inspector_page_hover', name: '验收页面移入音', kind: 'audio', category: 'sound', path: 'assets/inspector-hover.wav' },
  { id: 'inspector_override_click', name: '验收单独点击音', kind: 'audio', category: 'sound', path: 'assets/inspector-override.wav' },
] as const;
project.assets.push(...soundAssets);
project.ui.clickSoundId = 'inspector_override_click'; project.ui.hoverSoundId = 'inspector_page_hover';
project.ui.pages = { ...project.ui.pages, main: { ...project.ui.pages?.main, appearance: { ...project.ui.pages?.main?.appearance, clickSoundId: 'inspector_page_click', hoverSoundId: 'inspector_page_hover' } } };
delete button.clickSoundId; delete button.hoverSoundId;
button.buttonBehaviors = { ...button.buttonBehaviors, sound: true };
if (button.propertyControls) { delete button.propertyControls.clickSound; delete button.propertyControls.hoverSound; }
ensureAssetAssignments(project);
requireProjectFormat(project, pageAndBindingFormat(project));
const profile = path.join(output, 'profile');
const previousContent = process.env.VNS_CONTENT_ROOT;
let app: ElectronApplication | undefined, page: Page | undefined, phase = 'setup', failure: unknown;
const checks: string[] = [], errors: string[] = [];
const processes: { pid?: number; exited: boolean }[] = [];
const watchedPages = new WeakSet<Page>();
const watchErrors = (renderer: Page) => { if (watchedPages.has(renderer)) return; watchedPages.add(renderer); renderer.on('pageerror', error => errors.push(error.message)); };
const report: Record<string, unknown> = { status: 'running', source, sourceSha256, projectFile, checks, errors, processes, installedExecutable };
const launch = async () => {
  app = await launchDesktopFixture({ root, projectFile, profile, devUrl: '' });
  processes.push({ pid: app.process().pid, exited: false });
  app.on('window', watchErrors);
  page = await app.firstWindow(); page.setDefaultTimeout(15000); watchErrors(page);
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize(); window.setContentSize(1440, 900); window.webContents.setBackgroundThrottling(false); });
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
  await expect(page.locator('.project-title')).toHaveAttribute('title', projectFile);
  assert.equal(path.relative(path.join(root, 'dist/index.html'), fileURLToPath(page.url())), '', '主窗口必须加载仓库构建版。');
  report.rendererBundles = await page.locator('script[type="module"][src]').evaluateAll(items => items.map(item => (item as HTMLScriptElement).src.split('/').pop()));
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
const inspector = () => page!.locator('.ui-inspector:visible');
const scroll = () => page!.locator('.ui-inspector-shell .inspector-scroll:visible');
const row = (id: string) => page!.getByRole('tree', { name: '界面对象树' }).locator(`[data-hierarchy-id="${id}"]`);
const group = (id: string, scope = inspector()) => scope.locator(`details[data-ui-inspector-group="${id}"]`);
const card = (member: UiComponent) => group('member-' + member.id);
const select = async (target: UiComponent) => {
  await row(target.id).locator('.ui-hierarchy-caption').click();
  await expect(row(target.id)).toHaveAttribute('aria-selected', 'true');
  await expect(inspector().locator(`[data-ui-object-components="${target.id}"]`)).toBeVisible();
  await expect(inspector().getByLabel('控件显示名称', { exact: true })).toHaveValue(target.name!);
};
const open = async (id: string, scope = inspector()) => {
  const item = group(id, scope);
  if (await item.getAttribute('open') === null) await item.locator(':scope > summary').click();
  await expect(item).toHaveJSProperty('open', true);
  return item;
};
const read = async () => parseProject((await readSavedProjectSource(projectFile)).value).project;
const save = async () => {
  await expect(workbenchSaveState(page!)).toHaveAttribute('data-unsaved', 'true');
  await saveWorkbenchProject(page!, 45_000);
  return read();
};
const saveSoundChange = async (before: Project, change: (target: UiComponent) => void) => {
  const expected = structuredClone(before);
  change(component(expected, button.id));
  const saved = await save();
  assert.deepEqual(saved, expected, '音效操作只允许写入目标点击交互的指定字段');
  return saved;
};
const openSounds = async () => {
  await open('member-' + button.id);
  await open('interaction-more-' + button.id, card(button));
  return open('interaction-sounds', card(button));
};
const soundField = (label: '点击时' | '鼠标移入时') => card(button).locator(`[data-ui-sound-field="${label}"]`);
const browseSound = async (label: '点击时' | '鼠标移入时') => {
  await soundField(label).getByRole('button', { name: `浏览${label}`, exact: true }).click();
  const browser = page!.getByRole('dialog', { name: `${label}资源浏览器`, exact: true }); await expect(browser).toBeVisible();
  await expect(browser.getByRole('button', { name: '选择项目外素材', exact: true })).toHaveCount(0); return browser;
};
async function useClickSound() {
  const picker = await browseSound('点击时');
  await picker.getByLabel('搜索可选资源', { exact: true }).fill('验收单独点击音');
  await picker.getByRole('button', { name: '预览资源 验收单独点击音', exact: true }).click();
  await picker.getByRole('button', { name: '使用所选资源', exact: true }).click();
  await expect(picker).toBeHidden();
  await expect(soundField('点击时')).toHaveAttribute('data-ui-sound-asset', 'inspector_override_click');
}
async function changeAction(action: 'load' | 'start') {
  const label = action === 'load' ? '打开读档界面' : '开始新游戏';
  const trigger = card(button).getByRole('button', { name: '选择点击时动作', exact: true });
  await trigger.click();
  const menu = page!.getByRole('dialog', { name: '可添加的点击步骤', exact: true });
  await menu.getByLabel('搜索步骤名称或说明').fill(label);
  const choice = menu.locator(`[data-ui-click-add-option="builtin:${action}"]`);
  await assertPopoverItemsReachable(menu, [choice]);
  await choice.click();
  await expect(menu).toBeHidden();
  if (action === 'start') {
    const confirmation = card(button).getByRole('alertdialog', { name: '替换动作' });
    await confirmation.getByRole('button', { name: '替换动作', exact: true }).click();
    await expect(confirmation).toBeHidden();
  }
  await expect(trigger).toHaveText(label);
  const saved = await save();
  assertAction(saved, action);
  return saved;
}
function assertAction(saved: Project, action: 'load' | 'start') {
  const attachment = uiButtonClickPlan(saved.ui, component(saved, button.id));
  assert.ok(attachment?.plan && attachment.planId);
  assert.notEqual(attachment.mount.enabled, false);
  const steps = attachment.plan.steps;
  assert.equal(steps.length, 1);
  assert.deepEqual(steps[0], { id: steps[0].id, kind: 'builtin', action });
}
const number = async (scope: Locator, name: string, value: string) => {
  const field = scope.getByRole('spinbutton', { name, exact: true });
  await field.fill(value);
  await field.press('Tab');
  await expect(field).toHaveValue(value);
};
const imageLoaded = async (member: UiComponent, assetId: string) => {
  const host = page!.locator(`.ui-canvas [data-component-id="${member.id}"]`);
  await expect(host.locator(`svg[data-ui-image-source="${assetId}"] image`).first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => host.locator(`img[data-ui-image-probe="${assetId}"]`).evaluate(element =>
    element instanceof HTMLImageElement && element.complete && element.naturalWidth > 0 && element.naturalHeight > 0)).toBe(true);
};
const checkWidth = async () => {
  const bounds = await scroll().evaluate(element => ({ width: element.clientWidth, content: element.scrollWidth }));
  assert.ok(bounds.width > 0 && bounds.content <= bounds.width + 1, `属性栏横向溢出 ${JSON.stringify(bounds)}`);
  return bounds.width;
};
async function capture(name: string, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  await expect(target).toBeInViewport();
  await page!.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await page!.screenshot({ path: path.join(output, name), animations: 'disabled', caret: 'hide' });
}
try {
  process.env.VNS_CONTENT_ROOT = path.join(profile, 'content');
  for (const folder of ['templates', 'extensions']) await fs.mkdir(path.join(profile, 'content', folder), { recursive: true });
  await fs.mkdir(path.join(path.dirname(projectFile), 'assets'), { recursive: true });
  for (const [index, asset] of soundAssets.entries()) {
    await writeTestTone(path.join(path.dirname(projectFile), asset.path), 3, [600, 300, 900][index]);
  }
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  await saveProject(projectFile, project);
  const baseline = await read();
  report.rendererIndexSha256 = createHash('sha256').update(await fs.readFile(path.join(root, 'dist/index.html'))).digest('hex');
  phase = '启动构建版';
  await launch();
  await select(owner);
  phase = '对象和组件默认布局';
  await expect(page!.locator('.ui-inspector-shell > .panel-heading')).toHaveCount(0);
  await expect(group('layout')).toHaveJSProperty('open', true);
  await expect(group('layout-transform')).toHaveJSProperty('open', false);
  await expect(group('interaction-more-' + button.id)).toHaveJSProperty('open', false);
  await expect(group('image-interaction-icons', card(icon))).toHaveJSProperty('open', false);
  await expect(inspector().locator('[data-ui-object-component]')).toHaveCount(4);
  for (const member of [caption, icon, button]) await expect(card(member)).toHaveJSProperty('open', true);
  for (const label of ['文字', '字体', '字号', '文字对齐', '文字颜色颜色值']) {
    await expect(card(caption).getByLabel(label, { exact: true })).toBeVisible();
    await expect(inspector().getByLabel(label, { exact: true })).toHaveCount(1);
  }
  await expect(card(button).getByLabel('辅助文字', { exact: true })).toHaveCount(0);
  await expect(card(button).locator('.ui-text-style-fields, .ui-common-appearance')).toHaveCount(0);
  await expect(inspector().getByRole('tab', { name: '对象设置', selected: true })).toBeVisible();
  const tabBounds = await inspector().getByRole('tablist', { name: '界面属性范围', exact: true }).evaluate(element => {
    const area = element.getBoundingClientRect();
    return { top: area.top, bottom: area.bottom, buttons: Array.from(element.querySelectorAll('button')).map(item => {
      const bounds = item.getBoundingClientRect();
      return { top: bounds.top, bottom: bounds.bottom };
    }) };
  });
  assert.equal(tabBounds.buttons.length, 2);
  assert.ok(tabBounds.buttons.every(item => item.top >= tabBounds.top && item.bottom <= tabBounds.bottom), '属性标签必须完整落在标题栏内');
  const wide = await checkWidth();
  await imageLoaded(icon, icon.assetId);
  await capture('01-button.png', group('layout'));
  checks.push('按钮对象默认展开位置与内联成员，文字及样式仅出现一次，图标和更多交互默认折叠，标签位于标题栏内');

  phase = '对象位置与撤销重做';
  const originalX = String(Number((owner.x * 100).toFixed(4)));
  const changedX = String(Number((Number(originalX) + 1).toFixed(4)));
  const position = group('layout').getByLabel('横向位置 %', { exact: true });
  await expect(position).toHaveValue(originalX);
  await number(group('layout'), '横向位置 %', changedX);
  await page!.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(position).toHaveValue(originalX);
  await page!.getByRole('button', { name: '重做', exact: true }).click();
  await expect(position).toHaveValue(changedX);
  checks.push('从对象根编辑位置，撤销和重做恢复准确的百分比');

  phase = '图片状态与边框';
  const material = (member: UiComponent) => card(member).getByRole('combobox', { name: '图片素材', exact: true });
  const assetName = (id: string) => project.assets.find(asset => asset.id === id)!.name;
  await expect(material(icon)).toHaveValue(assetName(icon.assetId));
  const states = await open('image-interaction-icons', card(icon));
  await expect(states.getByRole('combobox', { name: '悬停图标', exact: true })).toHaveValue(assetName(icon.skin.hover));
  const appearance = card(icon).getByLabel('外观预览状态', { exact: true });
  await appearance.selectOption('hover');
  await expect(card(caption).locator('[data-ui-design-source="hoverTextColor"]')).toContainText('鼠标经过文字');
  await imageLoaded(icon, icon.skin.hover);
  await appearance.selectOption('idle');
  await imageLoaded(icon, icon.assetId);
  await number(card(icon), '边框宽度', '2');
  await expect(states).toHaveJSProperty('open', true);
  const expected = structuredClone(baseline);
  component(expected, owner.id).x = Number(changedX) / 100;
  component(expected, icon.id).style!.borderWidth = 2;
  assert.deepEqual((await save()).ui.components, expected.ui.components, '预览状态不得写回，位移和边框分别属于对象与图像');
  await capture('01b-image-states.png', card(icon).getByLabel('边框宽度', { exact: true }));

  phase = '标题接线和点击动作';
  await card(button).getByRole('button', { name: '查看开始新游戏的来源', exact: true }).click();
  const wiring = page!.getByRole('dialog', { name: '页面接线', exact: true });
  const startRoute = wiring.locator(`[data-ui-page-controller="${controller.id}"] [data-ui-controller-route="action:start"]`);
  await expect(startRoute.getByRole('combobox')).toHaveValue(button.id);
  await startRoute.getByRole('button', { name: '解除关联', exact: true }).click();
  await expect(startRoute.getByRole('combobox')).toHaveValue('');
  await wiring.getByRole('button', { name: '关闭页面接线', exact: true }).click();
  await expect(wiring).toBeHidden();
  const load = await changeAction('load');
  const soundBefore = await changeAction('start');
  assert.deepEqual(component(soundBefore, button.id), component(load, button.id), '替换动作应复用同一个点击挂载');
  const remaining = component(soundBefore, controller.id).controller!;
  assert.deepEqual(remaining.routes, controller.controller.routes.filter(route => route.targetId !== button.id));
  assert.deepEqual(remaining.openSlots, [{ kind: 'action', action: 'start' }]);
  checks.push('标题控制器定位到点击成员，解除该槽位后编辑读档与开始新游戏，其他接线和图片配置保留');

  phase = '按钮音效与资源浏览器';
  const sounds = await openSounds();
  const enabled = sounds.getByLabel('启用按钮音效', { exact: true });
  await expect(inspector().locator('[data-ui-installed-component="sound"]')).toHaveCount(0);
  await expect(inspector().locator('[data-ui-inspector-group="interaction-sounds"]')).toHaveCount(1);
  await expect(enabled).toBeChecked();
  await expect(soundField('点击时')).toHaveAttribute('data-ui-sound-mode', 'inherit');
  await expect(soundField('点击时')).toHaveAttribute('data-ui-sound-asset', 'inspector_page_click');
  await expect(soundField('鼠标移入时')).toHaveAttribute('data-ui-sound-asset', 'inspector_page_hover');
  await expect(sounds.locator('select,option,[role="combobox"]')).toHaveCount(0);
  const beforeCancel = await readUiPreviewDraft(app!, page!);
  const picker = await browseSound('点击时');
  await expect(picker.getByLabel('可选素材分类', { exact: true })).toHaveValue('sound');
  await picker.getByLabel('搜索可选资源', { exact: true }).fill('验收单独点击音');
  await picker.getByRole('button', { name: '预览资源 验收单独点击音', exact: true }).dblclick();
  await expect(picker).toBeVisible();
  const candidate = picker.locator('audio[data-asset-audio-preview="inspector_override_click"]');
  await expect.poll(() => candidate.evaluate(audio => audio instanceof HTMLAudioElement && audio.readyState >= 1 && audio.duration > 0)).toBe(true);
  await picker.getByRole('button', { name: '取消', exact: true }).click();
  await expect(picker).toBeHidden();
  await expectWorkbenchSaved(page!);
  assert.deepEqual(await read(), soundBefore);
  assert.deepEqual(beforeCancel, soundBefore);
  assert.deepEqual(await readUiPreviewDraft(app!, page!), beforeCancel);
  await useClickSound();
  const selectedSound = await saveSoundChange(soundBefore, target => { target.clickSoundId = 'inspector_override_click'; });
  await soundField('点击时').getByRole('button', { name: '试听点击时', exact: true }).click();
  const player = soundField('点击时').locator('audio[data-asset-audio-preview="inspector_override_click"]');
  await expect.poll(() => player.evaluate(audio => audio instanceof HTMLAudioElement && !audio.paused && audio.currentTime > 0)).toBe(true);
  await soundField('点击时').getByRole('button', { name: '停止试听点击时', exact: true }).click();
  await expect(player).toHaveJSProperty('paused', true);
  const silentPicker = await browseSound('鼠标移入时');
  await silentPicker.locator('[data-asset-picker-preset="silent"]').click();
  await silentPicker.getByRole('button', { name: '使用不播放', exact: true }).click();
  const beforeSwitch = await saveSoundChange(selectedSound, target => { target.hoverSoundId = null; });
  await expect(soundField('鼠标移入时')).toHaveAttribute('data-ui-sound-mode', 'silent');
  await enabled.uncheck();
  await expect(sounds.locator('[data-ui-sound-field]')).toHaveCount(0);
  await saveSoundChange(beforeSwitch, target => { target.buttonBehaviors!.sound = false; });
  await enabled.check();
  assert.deepEqual(await save(), beforeSwitch);
  const inheritPicker = await browseSound('点击时');
  await inheritPicker.locator('[data-asset-picker-preset="inherit"]').click();
  await inheritPicker.getByRole('button', { name: '使用跟随页面', exact: true }).click();
  const inheritedSound = await saveSoundChange(beforeSwitch, target => { delete target.clickSoundId; });
  await expect(soundField('点击时').getByRole('status')).toHaveText('当前：验收页面点击音');
  await useClickSound();
  const savedSounds = await saveSoundChange(inheritedSound, target => { target.clickSoundId = 'inspector_override_click'; });
  await capture('01-button-sounds.png', sounds);
  checks.push('资源双击只预览，取消保护草稿与磁盘，指定音效可实际试听，静音、继承和开关分别保存且只修改目标字段');

  phase = '图片对象与窄栏';
  const previousScroll = await scroll().evaluate(element => element.scrollTop);
  await select(backdrop);
  await expect(card(picture).locator(':scope > summary .ui-group-title')).toHaveText('图像');
  await expect.poll(() => scroll().evaluate((element, position) => Math.abs(element.scrollTop - Math.min(position, element.scrollHeight - element.clientHeight)), previousScroll)).toBeLessThanOrEqual(1);
  await expect(inspector().getByLabel('图片缩放', { exact: true })).toHaveCount(1);
  await expect(material(picture)).toHaveValue(assetName(picture.assetId));
  await imageLoaded(picture, picture.assetId);
  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1180, 780));
  await expect.poll(() => page!.evaluate(() => [innerWidth, innerHeight])).toEqual([1180, 780]);
  assert.ok(await checkWidth() < wide, '小窗口应实际缩窄属性栏');
  await capture('02-picture-narrow.png', material(picture));
  checks.push('同类对象切换按可用高度恢复滚动位置，标题背景图片真实加载，素材与缩放输入唯一，小窗口无横向溢出');

  phase = '创建图片对象并设为按钮子级';
  await select(owner);
  const childId = await createUiDesignObject(page!, 'image');
  assert.ok(!savedSounds.ui.components.some(item => item.id === childId));
  await expect(row(childId)).toHaveAttribute('aria-selected', 'true');
  await inspector().getByLabel('控件显示名称', { exact: true }).fill('验收子图片');
  await open('layout');
  const advanced = await open('layout-transform');
  const parent = advanced.getByLabel('父对象', { exact: true });
  await parent.selectOption(owner.id);
  await expect(parent).toHaveValue(owner.id);
  await expect(row(childId)).toHaveAttribute('data-parent-id', owner.id);
  await expect(group('layout').getByLabel('子对象放置位置', { exact: true })).toHaveValue('foreground');
  for (const [label, value] of [['横向位置 %', '5'], ['纵向位置 %', '0'], ['宽度 %', '25'], ['高度 %', '50']]) {
    await number(group('layout'), label, value);
  }
  await imageLoaded(icon, icon.assetId);
  const withChild = await save();
  const child = component(withChild, childId);
  assert.equal(child.parentId, owner.id);
  assert.deepEqual([child.x, child.y, child.width, child.height], [.05, 0, .25, .5]);
  const childMembers = withChild.ui.components.filter(item => item.objectId === childId);
  assert.deepEqual(childMembers.map(item => item.kind), ['image']);
  assert.deepEqual(withChild.ui.components.filter(item => item.id !== childId && item.objectId !== childId), savedSounds.ui.components);
  await inspector().getByRole('button', { name: '选择父对象' + owner.name, exact: true }).click();
  await expect(row(owner.id)).toHaveAttribute('aria-selected', 'true');
  await select(child);
  checks.push('从创建对象菜单添加图片，经参照点与层级设父级，核对相对矩形、层级和双向定位，按钮图片正常解码');

  phase = '页面、全局设置与键盘';
  const settings = await openUiPageSettings(page!);
  await expect(settings).toHaveAttribute('data-page-id', 'ui:main');
  await expect(group('page-data', settings)).toHaveJSProperty('open', true);
  await expect(group('page-feature-index', settings)).toHaveJSProperty('open', true);
  await expect(settings.getByRole('button', { name: '页面入口', exact: true })).toBeVisible();
  await checkWidth();
  await capture('03-page-settings.png', group('page-feature-index', settings));
  await page!.getByRole('tab', { name: '页面设置', exact: true }).press('ArrowLeft');
  const objectTab = page!.getByRole('tab', { name: '对象设置', exact: true });
  await expect(objectTab).toBeFocused();
  await expect(objectTab).toHaveAttribute('aria-selected', 'true');
  await expect(inspector().getByLabel('控件显示名称', { exact: true })).toHaveValue('验收子图片');
  const globalSettings = await openUiGlobalSettings(page!);
  await expect(globalSettings.getByLabel('菜单快捷键打开', { exact: true })).toHaveValue(project.ui.menuShortcutPage!);
  const theme = await open('主题默认配色与字体', globalSettings);
  await expect(theme.getByLabel('背景色颜色值', { exact: true })).toHaveValue(project.ui.background);
  await expect(theme.getByRole('combobox')).toBeVisible();
  await globalSettings.getByRole('button', { name: '完成', exact: true }).click();
  await expect(globalSettings).toBeHidden();
  checks.push('页面数据和本页功能组件默认展开，方向键返回所选对象；作品设置可编辑菜单快捷键、主题配色与字体');

  phase = '流程图成员外观预设';
  await page!.getByLabel('设计页面', { exact: true }).selectOption(flow.page);
  await select(flowOwner);
  await open('member-' + flow.id);
  const styles = await open('flow-style', card(flow));
  await styles.getByRole('button', { name: '管理全部外观预设', exact: true }).click();
  await expect(inspector()).toHaveAttribute('data-ui-flow-view', 'preset');
  await expect(inspector()).toHaveAttribute('data-ui-object-attachment', flowOwner.id);
  await checkWidth();
  await capture('03b-flow-presets.png', inspector().getByRole('button', { name: '返回整张图设置', exact: true }));
  await expectWorkbenchSaved(page!);
  checks.push('从剧情图成员打开工程外观预设，保持所属对象，导航不改写工程');

  phase = '保存重开';
  await close();
  await launch();
  await select(owner);
  await open('layout');
  await expect(group('layout').getByLabel('横向位置 %', { exact: true })).toHaveValue(changedX);
  await expect(card(icon).getByLabel('边框宽度', { exact: true })).toHaveValue('2');
  await expect(row(childId)).toHaveAttribute('data-parent-id', owner.id);
  await expect(card(button).getByRole('button', { name: '选择点击时动作', exact: true })).toHaveText('开始新游戏');
  const saved = await read();
  assert.deepEqual(saved, withChild);
  assertAction(saved, 'start');
  assert.deepEqual(component(saved, icon.id).skin, icon.skin);
  assert.equal(component(saved, icon.id).assetId, icon.assetId);
  assert.equal(component(saved, button.id).clickSoundId, 'inspector_override_click');
  assert.equal(component(saved, button.id).hoverSoundId, null);
  const reopenedSounds = await openSounds();
  await expect(soundField('点击时')).toHaveAttribute('data-ui-sound-asset', 'inspector_override_click');
  await expect(soundField('鼠标移入时')).toHaveAttribute('data-ui-sound-mode', 'silent');
  await expect(inspector().locator('[data-ui-installed-component="sound"]')).toHaveCount(0);
  await capture('04-reopened.png', reopenedSounds);
  assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(errors, []);
  checks.push('保存重开保留位置、外观、子对象、点击操作与音效选择');
  report.status = 'passed';
  if (process.argv.includes('--review')) {
    console.log('已进入查看模式，创建文件即可关闭 ' + path.join(output, 'close-review'));
    const deadline = Date.now() + 1_800_000;
    while (Date.now() < deadline && !await fs.access(path.join(output, 'close-review')).then(() => true, () => false)) await new Promise(resolve => setTimeout(resolve, 1000));
  }
} catch (error) {
  failure = error; report.status = 'failed'; report.phase = phase; report.error = error instanceof Error ? error.stack : String(error);
  await page?.screenshot({ path: path.join(output, 'error.png') }).catch(() => undefined);
} finally {
  try { await close(); } catch (error) { failure ??= error; report.status = 'failed'; report.closeError = String(error); }
  if (previousContent === undefined) delete process.env.VNS_CONTENT_ROOT;
  else process.env.VNS_CONTENT_ROOT = previousContent;
  try {
    const after = await fs.readFile(source);
    report.sourceSha256After = createHash('sha256').update(after).digest('hex');
    assert.ok(after.equals(original), '内置模板原文件发生了变化');
  } catch (error) { failure ??= error; report.status = 'failed'; report.sourceProtectionError = String(error); }
  try {
    if (app || processes.some(process => !process.exited)) throw new Error('隔离编辑器进程仍在运行，暂时保留本次临时目录。');
    const cleanup = await cleanVerificationDirectories(output, ['project', 'profile']);
    report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []);
  } catch (error) { failure ??= error; report.status = 'failed'; report.cleanupError = String(error); }
  await fs.mkdir(output, { recursive: true });
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(output);
}
if (failure) throw failure;
