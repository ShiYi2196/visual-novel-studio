import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { projectSchema, type Project, type UiComponent } from '../src/core/model';
import { uiButtonSplitProblem } from '../src/core/ui-button-split';
import { uiObjectMembers } from '../src/core/ui-objects';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { createObjectWorkflowRun, makeObjectWorkflowFixture, objectWorkflowQa as qa, workflowComponent, workflowMember, workflowNamedRoot, workflowTree, writeObjectWorkflowAssets } from './lib/ui-object-workflow-fixture';
import { uiObjectsDigest } from './lib/ui-objects-fixture';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch } = await createObjectWorkflowRun('editor');
const source = path.join(scratch, 'source'), profile = path.join(scratch, 'profile'), content = path.join(scratch, 'content'), temp = path.join(scratch, 'temp');
const projectFile = path.join(source, 'project.vns.json');
const isolated = { VNS_CONTENT_ROOT: content, TEMP: temp, TMP: temp };
const previous = Object.fromEntries(Object.keys(isolated).map(key => [key, process.env[key]]));
const checks: string[] = [], errors: string[] = [];
const processes: { pid?: number; exitCode: number | null; signal: string | null; normal: boolean }[] = [];
const evidence: Record<string, unknown> = {};
let app: ElectronApplication | undefined, page: Page | undefined, preview: Page | undefined, phase = '准备隔离工程', failure: unknown;
const editor = () => { assert.ok(page); return page; };
const button = (name: string) => editor().getByRole('button', { name, exact: true });
const inspector = () => editor().locator('.ui-inspector');
const hierarchy = (id: string) => editor().locator(`[data-hierarchy-id="${id}"]`);
const summary = (id: string) => hierarchy(id).locator(`[data-ui-hierarchy-summary="${id}"]`);
const read = async () => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
const report = (status: string) => fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ suite: 'ui-object-workflow-editor', status, phase, checks, errors, processes, evidence, error: failure instanceof Error ? failure.stack : failure ? String(failure) : undefined }, null, 2));
const drawOrder = (project: Project, id: string) => uiObjectMembers(project.ui.components, id).filter(member => member.kind !== 'button').map(member => member.id);

async function check(name: string, action: () => Promise<void>) {
  phase = name; await action(); checks.push(name); await report('running'); console.log('通过：' + name);
}

async function capture(name: string, window = editor()) {
  const file = path.join(output, name + '.png'); await window.screenshot({ path: file });
  return { file: path.basename(file), sha256: await uiObjectsDigest(file) };
}

async function launch() {
  app = await launchDesktopFixture({ root, projectFile, profile, confirmClose: true });
  processes.push({ pid: app.process().pid, exitCode: null, signal: null, normal: false });
  app.process().stderr?.on('data', chunk => {
    const message = String(chunk); if (/Error occurred in handler for 'studio:(?:autosave|save)'|ZodError:|UnhandledPromiseRejection/i.test(message)) errors.push(message);
  });
  page = await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize();
    window.setContentSize(1500, 930); window.webContents.setBackgroundThrottling(false);
  });
  await expect(page.locator('.project-title strong')).toHaveText(qa.title, { timeout: 45000 });
  assert.equal(path.relative(path.join(root, 'dist/index.html'), fileURLToPath(page.url())), '', '必须使用本轮构建。');
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
}

async function design(value: 'main' | 'preferences') {
  const picker = editor().getByLabel('设计页面', { exact: true });
  await picker.selectOption(value); await expect(picker).toHaveValue(value);
  await editor().getByLabel('画面缩放比例', { exact: true }).selectOption('50');
}

async function closePreview() {
  if (!preview || preview.isClosed()) return;
  const window = preview; await window.getByRole('button', { name: '关闭预览', exact: true }).click();
  await expect.poll(() => window.isClosed(), { timeout: 15000 }).toBe(true); preview = undefined; await editor().bringToFront();
}

async function closeEditor() {
  assert.ok(app); await closePreview();
  const owned = app, child = owned.process(), windows = owned.windows(), record = processes.at(-1)!;
  await owned.evaluate(({ BrowserWindow }, url) => {
    const main = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === url);
    if (!main) throw new Error('主窗口已不存在。'); setImmediate(() => main.close());
  }, editor().url());
  await expect.poll(() => windows.every(window => window.isClosed()), { timeout: 30000 }).toBe(true);
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 30000 }).toBe(true);
  record.exitCode = child.exitCode; record.signal = child.signalCode; app = undefined; page = undefined;
  assert.equal(record.exitCode, 0); assert.equal(record.signal, null); record.normal = true;
}

async function useGroup(id: string) {
  const group = inspector().locator(`[data-ui-inspector-group="${id}"]`); await expect(group).toHaveCount(1);
  if (await group.getAttribute('open') === null) await group.locator(':scope > summary').click();
  await expect(group).toHaveJSProperty('open', true); return group;
}

async function select(id: string) {
  await hierarchy(id).locator('.ui-hierarchy-caption').click(); await expect(hierarchy(id)).toHaveAttribute('aria-selected', 'true');
}

async function create(selector: string) {
  await button('创建对象').click(); const menu = editor().getByLabel('创建对象菜单', { exact: true });
  await expect(menu.locator('[data-ui-create-empty]')).toBeVisible(); await menu.locator(selector).click();
  await expect(inspector()).toHaveAttribute('data-ui-object-root', 'true');
  const selected = editor().locator('[data-hierarchy-id][aria-selected="true"]'); await expect(selected).toHaveCount(1);
  const id = await selected.getAttribute('data-hierarchy-id'); assert.ok(id); return id;
}

async function rename(id: string, name: string) {
  await hierarchy(id).focus(); await hierarchy(id).press('F2');
  const field = hierarchy(id).getByRole('textbox', { name: '对象名称', exact: true }); await field.fill(name); await field.press('Enter');
  await expect(hierarchy(id).locator('.ui-hierarchy-caption > span')).toHaveText(name);
}

async function position(id: string, values: readonly [number, number, number, number]) {
  await select(id); const geometry = (await useGroup('layout')).locator('.ui-inspector-geometry');
  await geometry.getByLabel('位置尺寸单位', { exact: true }).selectOption('percent');
  for (const [index, label] of ['横向位置', '纵向位置', '宽度', '高度'].entries()) {
    const input = geometry.getByLabel(label + ' %', { exact: true }); await input.fill(String(values[index])); await input.press('Tab');
  }
}

async function save() {
  if (await button('保存界面').isEnabled()) await button('保存界面').click();
  await expect(editor().locator('.ui-save-status')).toHaveText('已保存', { timeout: 30000 }); return read();
}

async function memberRow(member: UiComponent) {
  assert.ok(member.objectId); await select(member.objectId);
  return (await useGroup('object-components')).locator(`[data-ui-object-component="${member.id}"]`);
}

async function configure(member: UiComponent) {
  await (await memberRow(member)).locator('.ui-object-component-configure').click();
  await expect(inspector()).toHaveAttribute('data-ui-object-attachment', member.objectId!);
  await expect(hierarchy(member.id)).toHaveCount(0);
  await expect(hierarchy(member.objectId!)).toHaveAttribute('aria-selected', 'true');
}

async function setText(member: UiComponent, value: string) {
  await configure(member); const section = await useGroup('content');
  await expect(section.getByRole('combobox', { name: /^(?:默认)?文字来源$/ })).toHaveCount(0);
  await section.getByRole('textbox', { name: '文字', exact: true }).fill(value);
}

async function setAsset(scope: Locator, label: string, asset: typeof qa.activeMark | typeof qa.idle) {
  const input = scope.getByRole('combobox', { name: label, exact: true }); await input.scrollIntoViewIfNeeded(); await input.fill(asset.name);
  const choices = editor().getByRole('listbox', { name: label + '搜索结果', exact: true });
  await choices.getByRole('option').filter({ hasText: asset.name }).click();
}

async function center(target: Locator) {
  const box = await target.boundingBox(); assert.ok(box && box.width > 0 && box.height > 0);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function unchangedLegacy(current: Project, baseline: Project) {
  for (const id of [qa.oldImage, qa.settings, qa.back, qa.oldSimple]) assert.deepEqual(workflowComponent(current, id), workflowComponent(baseline, id));
  assert.deepEqual(current.assets, baseline.assets); assert.deepEqual(current.nodes, baseline.nodes); assert.deepEqual(current.ui.pages, baseline.ui.pages);
}

try {
  for (const directory of [temp, path.join(content, 'templates'), path.join(content, 'extensions')]) await fs.mkdir(directory, { recursive: true });
  Object.assign(process.env, isolated); await writeObjectWorkflowAssets(source); await saveProject(projectFile, makeObjectWorkflowFixture());
  const baseline = await read(), originalDigest = await uiObjectsDigest(projectFile);
  assert.ok(baseline.ui.components.every(component => !component.objectRoot && !component.objectId));
  await launch(); await design('main');
  const bundles = await editor().locator('script[type="module"][src], link[rel="stylesheet"][href]').evaluateAll(nodes => nodes.map(node => node instanceof HTMLScriptElement ? node.src : (node as HTMLLinkElement).href));
  assert.ok(bundles.some(url => url.endsWith('.js')) && bundles.some(url => url.endsWith('.css')));
  evidence.bundles = await Promise.all(bundles.map(async url => ({ file: path.basename(fileURLToPath(url)), sha256: await uiObjectsDigest(fileURLToPath(url)) })));
  let passive = '', active = '', volume = '', removed = '';

  await check('打开旧工程仅显示兼容标记，不迁移图像、按钮或工程格式', async () => {
    await expect(editor().getByRole('complementary', { name: '对象层级', exact: true })).toBeVisible();
    await expect(summary(qa.oldImage)).toContainText(/旧版.*图片/); await expect(summary(qa.settings)).toContainText(/旧版.*点击交互（内置）/);
    await expect(hierarchy(qa.oldImage).locator('.ui-hierarchy-caption > span')).toHaveText('原版徽标');
    await select(qa.settings); await expect(inspector()).toContainText('旧版控件');
    await expect(button('保存界面')).toBeDisabled(); assert.deepEqual(await read(), baseline); assert.equal(await uiObjectsDigest(projectFile), originalDigest);
    evidence.legacy = { sha256: originalDigest, image: await capture('01-original-controls') };
  });

  await check('主动拆分无依赖的旧文字按钮，原点击标识仍能导航，单次撤销恢复原件', async () => {
    const original = workflowComponent(baseline, qa.oldSimple); assert.ok(original.text && original.name && original.action);
    assert.equal(uiButtonSplitProblem(baseline, 'ui:main', original.id), undefined, '当前样例必须属于可无损拆分的简单按钮。');
    const canvas = (id: string) => editor().locator(`.ui-component[data-component-id="${id}"]`);
    await select(original.id); await expect(summary(original.id)).toContainText(/旧版.*点击交互（内置）.*文字（内置）/); await expect(canvas(original.id)).toHaveText(original.text);
    const conversion = await useGroup('convert-ui-object'); await expect(conversion.getByRole('button', { name: '仅包装为对象（保留原控件）', exact: true })).toBeVisible();
    const split = conversion.getByRole('button', { name: '拆分为独立组件', exact: true }); await expect(split).toBeEnabled(); await split.click();
    await expect(inspector()).toHaveAttribute('data-ui-object-root', 'true'); await expect(hierarchy(original.id)).toHaveCount(0);
    const selected = editor().locator('[data-hierarchy-id][aria-selected="true"]'); await expect(selected).toHaveCount(1);
    const owner = await selected.getAttribute('data-hierarchy-id'); assert.ok(owner && owner !== original.id);
    await expect(hierarchy(owner).locator('.ui-hierarchy-caption > span')).toHaveText(original.name);
    await expect(summary(owner)).toContainText('点击交互'); await expect(summary(owner)).toContainText('文字'); await expect(summary(owner)).toContainText(/底板|面板/);
    const members = await useGroup('object-components'); await expect(members.locator('[data-ui-object-component]')).toHaveCount(3);
    const label = editor().locator('.ui-component.text[data-component-id]').filter({ hasText: original.text }); await expect(label).toHaveText(original.text);
    const textId = await label.getAttribute('data-component-id'); assert.ok(textId && textId !== original.id && textId !== owner);
    await expect(members.locator(`[data-ui-object-component="${textId}"]`)).toBeVisible();
    const image = await capture('01-split-old-button');
    await members.locator(`[data-ui-object-component="${original.id}"] .ui-object-component-configure`).click();
    await expect(inspector()).toHaveAttribute('data-ui-object-attachment', owner); await expect((await useGroup('interaction')).getByLabel('点击动作', { exact: true })).toHaveValue(original.action);
    assert.ok(app); preview = await openUiPreviewWindow(app, editor()); const window = preview;
    window.on('pageerror', error => errors.push(error.message)); await window.bringToFront(); await window.getByLabel('画面缩放比例', { exact: true }).selectOption('fit');
    const current = window.getByLabel('当前预演页面', { exact: true }); await expect(current).toHaveText('标题');
    const caption = window.locator(`[data-preview-component="${textId}"]`); await expect(caption).toHaveText(original.text); const point = await center(caption);
    const hit = await window.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-preview-component]')?.getAttribute('data-preview-component'), point);
    assert.equal(hit, original.id); await window.mouse.click(point.x, point.y); await expect(current).toHaveText('设置');
    const navigated = await capture('01-split-click-navigated', window); await closePreview();
    const undo = button('撤销'); await expect(undo).toBeEnabled(); await undo.click();
    await expect(hierarchy(owner)).toHaveCount(0); await expect(summary(original.id)).toContainText(/旧版.*点击交互（内置）.*文字（内置）/); await expect(canvas(textId)).toHaveCount(0);
    await expect(canvas(original.id)).toHaveText(original.text); await expect(button('保存界面')).toBeDisabled();
    assert.deepEqual(await read(), baseline); assert.equal(await uiObjectsDigest(projectFile), originalDigest);
    evidence.legacySplit = { owner, originalClickId: original.id, textId, hit, originalText: original.text, destination: '设置', undoneFileSha256: originalDigest, image, navigated };
  });

  await check('单文字对象可挂两个同名组件，逐项卸载至零仍保留对象和作者名称', async () => {
    const id = await create('[data-ui-create-kind="text"]'); await rename(id, '备用说明');
    const saved = await save(), owner = workflowNamedRoot(saved, '备用说明'), first = workflowMember(saved, owner, 'text');
    assert.equal(id, owner.id); assert.equal(workflowTree(saved, owner).length, 2);
    const nameField = () => inspector().locator('.ui-inspector-selection input[maxlength="120"]');
    await configure(first); await nameField().fill('说明段落'); await select(id);
    await (await useGroup('object-components')).getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
    await inspector().getByRole('group', { name: '可添加的对象组件', exact: true }).getByRole('button', { name: '添加文字组件', exact: true }).click();
    await expect(inspector()).toHaveAttribute('data-ui-object-attachment', id); await nameField().fill('说明段落');
    const doubled = await save(), second = uiObjectMembers(doubled.ui.components, id).find(member => member.id !== first.id); assert.ok(second);
    await expect(summary(id)).toContainText(/说明段落（文字）\s*×2/);
    await (await memberRow(first)).getByRole('button', { name: /^移除.+组件$/ }).click(); await expect(summary(id)).not.toContainText('×2');
    await expect(summary(id)).toContainText('说明段落（文字）');
    await (await memberRow(second)).getByRole('button', { name: /^移除.+组件$/ }).click(); await expect(summary(id)).toHaveText('未添加组件');
    const empty = await save(); assert.deepEqual(workflowComponent(empty, id), owner); assert.deepEqual(uiObjectMembers(empty.ui.components, id), []);
    evidence.singleToEmpty = { root: id, removed: [first.id, second.id], image: await capture('01-single-to-empty') };
  });

  await check('创建按钮预设后以对象命名；文字、底板与点击分别出现在组件清单', async () => {
    passive = await create('[data-ui-create-kind="button"]'); await rename(passive, qa.passive); await position(passive, [12, 35, 28, 15]);
    const saved = await save(), owner = workflowNamedRoot(saved, qa.passive); assert.equal(owner.id, passive);
    const members = uiObjectMembers(saved.ui.components, passive); assert.deepEqual(members.map(item => item.kind).sort(), ['button', 'panel', 'text']);
    assert.equal(workflowMember(saved, owner, 'button').text, ''); assert.ok(members.every(item => item.objectId === owner.id && !item.parentId));
    assert.deepEqual([owner.x, owner.y, owner.width, owner.height], [.12, .35, .28, .15]);
    for (const member of members) await expect(hierarchy(member.id)).toHaveCount(0);
    await expect(summary(passive)).toContainText('点击交互'); await expect(summary(passive)).toContainText('文字'); await expect(summary(passive)).toContainText(/底板|面板/);
    await useGroup('object-components'); await expect(inspector().locator('[data-ui-object-component]')).toHaveCount(3);
    evidence.button = { owner: passive, members: members.map(item => item.id), image: await capture('02-owned-components') };
  });

  await check('独立添加图片和改文字；只移除点击后，绘制顺序和所有其他组件保持原样', async () => {
    const saved = await read(), owner = workflowComponent(saved, passive), label = workflowMember(saved, owner, 'text'), click = workflowMember(saved, owner, 'button'), panel = workflowMember(saved, owner, 'panel');
    await setText(label, qa.passiveText);
    await inspector().locator('.ui-inspector-selection input[maxlength="120"]').fill('告示标题');
    await expect(summary(passive)).toContainText('告示标题（文字）'); await select(passive);
    await (await useGroup('object-components')).getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
    await inspector().getByRole('group', { name: '可添加的对象组件', exact: true }).getByRole('button', { name: '添加图片组件', exact: true }).click();
    await expect(inspector()).toHaveAttribute('data-ui-object-attachment', passive); const fields = await useGroup('content');
    await setAsset(fields, '图片素材', qa.idle); await fields.getByLabel('图片缩放', { exact: true }).selectOption('stretch');
    const withImage = await save(), image = workflowMember(withImage, owner, 'image'); assert.equal(image.assetId, qa.idle.id);
    const order = drawOrder(withImage, passive);
    if (order.indexOf(image.id) > order.indexOf(label.id)) await (await memberRow(image)).getByRole('button', { name: /向后绘制$/ }).click();
    const before = await save(); assert.deepEqual(drawOrder(before, passive), [panel.id, image.id, label.id]);
    assert.equal(workflowComponent(before, label.id).text, qa.passiveText); await (await memberRow(click)).getByRole('button', { name: /^移除.+组件$/ }).click();
    const after = await save(); assert.deepEqual(after.ui.components, before.ui.components.filter(item => item.id !== click.id));
    await expect(summary(passive)).not.toContainText('点击交互'); await expect(summary(passive)).toContainText('告示标题（文字）'); await expect(summary(passive)).toContainText('图片');
    removed = click.id; evidence.passive = { owner: passive, removed, text: label.id, image: image.id, screenshot: await capture('03-click-removed') };
  });

  await check('图文预设只在图标子对象列图片；默认图和悬停图可独立换，不改标题和动作', async () => {
    active = await create('[data-ui-create-preset="imageButton"]'); await rename(active, qa.active); await position(active, [56, 35, 32, 15]);
    const initial = await save(), owner = workflowNamedRoot(initial, qa.active), label = workflowMember(initial, owner, 'text'), click = workflowMember(initial, owner, 'button'), icon = workflowMember(initial, owner, 'image');
    assert.equal(owner.id, active); assert.equal(label.objectId, active); assert.equal(click.objectId, active); assert.notEqual(icon.objectId, active);
    const iconOwner = workflowComponent(initial, icon.objectId!); assert.ok(iconOwner.objectRoot); assert.equal(iconOwner.parentId, active);
    await expect(summary(iconOwner.id)).toContainText('图片'); await expect(summary(active)).not.toContainText('图片'); await expect(summary(active)).toContainText('点击交互');
    await setText(label, qa.activeText); await configure(click);
    await expect(inspector().getByRole('textbox', { name: '文字', exact: true })).toHaveCount(0);
    await (await useGroup('interaction')).getByLabel('点击动作', { exact: true }).selectOption('start');
    await configure(icon); await setAsset(await useGroup('content'), '图片素材', qa.idle); const before = await save();
    assert.equal(workflowComponent(before, icon.id).assetId, qa.idle.id); assert.equal(workflowComponent(before, label.id).text, qa.activeText); assert.equal(workflowComponent(before, click.id).action, 'start');
    await setAsset(await useGroup('content'), '图片素材', qa.activeMark);
    await setAsset(await useGroup('image-interaction-icons'), '悬停图标', qa.idle);
    const after = await save(), replaced = workflowComponent(after, icon.id); assert.equal(replaced.assetId, qa.activeMark.id); assert.equal(replaced.skin?.hover, qa.idle.id);
    assert.deepEqual(after.ui.components.filter(item => item.id !== icon.id), before.ui.components.filter(item => item.id !== icon.id));
    await select(active); await useGroup('object-components');
    const search = editor().getByRole('textbox', { name: '搜索对象或组件', exact: true }); await search.fill('点击交互');
    await expect(hierarchy(active)).toBeVisible(); await expect(hierarchy(passive)).toHaveCount(0);
    await search.fill('告示标题'); await expect(hierarchy(passive)).toBeVisible(); await expect(hierarchy(active)).toHaveCount(0); await search.fill(''); await expect(hierarchy(active)).toBeVisible();
    evidence.active = { owner: active, iconOwner: iconOwner.id, icon: icon.id, click: click.id, label: label.id, image: await capture('04-icon-child-and-parent') };
  });

  await check('独立预览中告示牌不是按钮；悬停子图标可换图，点击命中父对象而非装饰', async () => {
    const saved = await read(), owner = workflowComponent(saved, active), activeImage = workflowMember(saved, owner, 'image'), activeClick = workflowMember(saved, owner, 'button');
    const passiveLabel = workflowMember(saved, workflowComponent(saved, passive), 'text'), activeLabel = workflowMember(saved, owner, 'text');
    assert.ok(app); preview = await openUiPreviewWindow(app, editor()); const window = preview;
    window.setDefaultTimeout(15000); window.on('pageerror', error => errors.push(error.message)); await window.bringToFront();
    await window.getByLabel('画面缩放比例', { exact: true }).selectOption('fit');
    const current = window.getByLabel('当前预演页面', { exact: true }); await expect(current).toHaveText('标题');
    const item = (id: string) => window.locator(`[data-preview-component="${id}"]`);
    await expect(item(passiveLabel.id)).toHaveText(qa.passiveText); await expect(item(activeLabel.id)).toHaveText(qa.activeText); await expect(item(removed)).toHaveCount(0);
    const passivePoint = await center(item(passiveLabel.id)); await window.mouse.click(passivePoint.x, passivePoint.y); await expect(current).toHaveText('标题');
    const icon = item(activeImage.id).locator('img'); const file = () => icon.evaluate(node => {
      const image = node as HTMLImageElement; return image.complete && image.naturalWidth ? decodeURIComponent(new URL(image.currentSrc).pathname).split('/').at(-1) : '';
    });
    await expect.poll(file).toBe(qa.activeMark.file); const point = await center(icon);
    assert.equal(await window.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-preview-component]')?.getAttribute('data-preview-component'), point), activeClick.id);
    await window.mouse.move(point.x, point.y); await expect.poll(file).toBe(qa.idle.file);
    evidence.preview = { point, click: activeClick.id, idle: qa.activeMark.file, hover: qa.idle.file, image: await capture('05-preview-icon-hover', window) };
    await window.mouse.move(4, 4); await expect.poll(file).toBe(qa.activeMark.file); await closePreview(); assert.deepEqual(await read(), saved);
  });

  await check('音量行预设是可独立定位的文字与输入子对象，不创建旧模板或独立类型控件', async () => {
    await design('preferences'); volume = await create('[data-ui-create-preset="volumeRow"]'); await rename(volume, qa.volume); await position(volume, [20, 28, 56, 12]);
    const saved = await save(), owner = workflowNamedRoot(saved, qa.volume), slider = workflowMember(saved, owner, 'preference'), caption = workflowMember(saved, owner, 'text');
    assert.equal(owner.id, volume); assert.equal(slider.preference, 'musicVolume'); assert.ok(caption.text); assert.notEqual(slider.objectId, caption.objectId);
    for (const member of [slider, caption]) { const child = workflowComponent(saved, member.objectId!); assert.ok(child.objectRoot); assert.equal(child.parentId, owner.id); await expect(hierarchy(child.id)).toBeVisible(); }
    await expect(summary(caption.objectId!)).toContainText('文字'); await expect(summary(slider.objectId!)).toContainText(/滑条|输入/);
    assert.ok(saved.ui.components.filter(item => !baseline.ui.components.some(old => old.id === item.id)).every(item => (item.objectRoot || item.objectId) && !item.template && !item.templatePart));
    unchangedLegacy(saved, baseline); await select(slider.objectId!); await useGroup('object-components');
    evidence.volume = { root: volume, slider: slider.id, label: caption.id, members: workflowTree(saved, owner).map(item => item.id), image: await capture('06-volume-children') };
  });

  await check('正常关闭与重开保留创作结果、原控件和动作；重开不重写文件', async () => {
    const saved = await save(), digest = await uiObjectsDigest(projectFile); await closeEditor(); await launch(); await design('main');
    await expect(summary(passive)).toContainText('图片'); await expect(summary(passive)).toContainText('告示标题（文字）'); await expect(summary(passive)).not.toContainText('点击交互'); await expect(summary(active)).toContainText('点击交互');
    const icon = workflowMember(saved, workflowComponent(saved, active), 'image'); await expect(summary(icon.objectId!)).toContainText('图片');
    await expect(hierarchy(active).locator('.ui-hierarchy-caption > span')).toHaveText(qa.active); await expect(hierarchy(passive).locator('.ui-hierarchy-caption > span')).toHaveText(qa.passive);
    await configure(workflowMember(saved, workflowComponent(saved, active), 'button')); await expect((await useGroup('interaction')).getByLabel('点击动作', { exact: true })).toHaveValue('start');
    await design('preferences'); await expect(summary(qa.back)).toContainText(/旧版.*点击交互（内置）/); await expect(hierarchy(volume).locator('.ui-hierarchy-caption > span')).toHaveText(qa.volume);
    await select(volume); await useGroup('object-components'); const image = await capture('07-reopened'); await closeEditor();
    assert.deepEqual(await read(), saved); assert.equal(await uiObjectsDigest(projectFile), digest); assert.deepEqual(errors, []);
    await fs.copyFile(projectFile, path.join(output, 'saved-project.vns.json')); evidence.saved = { sha256: digest, schemaVersion: saved.schemaVersion, image };
  });
} catch (error) {
  failure = error; if (page && !page.isClosed()) await capture('failure-editor').catch(() => undefined);
  if (preview && !preview.isClosed()) await capture('failure-preview', preview).catch(() => undefined);
} finally {
  if (app) {
    const child = app.process(), record = processes.at(-1)!;
    try { await app.close(); await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 15000 }).toBe(true); }
    catch (error) { errors.push(String(error)); failure ??= error; }
    record.exitCode = child.exitCode; record.signal = child.signalCode;
  }
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try {
    assert.ok(processes.every(record => record.exitCode !== null || record.signal !== null), '仍有本轮进程，保留本次隔离目录。');
    const cleanup = await cleanVerificationDirectories(output, ['scratch']); evidence.cleanup = cleanup; assert.deepEqual(cleanup.errors, []);
  } catch (error) { evidence.cleanupError = String(error); failure ??= error; }
  await report(failure ? 'failed' : 'passed'); console.log(path.join(output, 'report.json'));
}
if (failure) throw failure;
