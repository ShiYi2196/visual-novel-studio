import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { projectSchema, type Project, type UiComponent } from '../src/core/model';
import { stageViewportMapping } from '../src/core/stage-viewport';
import { uiObjectMembers } from '../src/core/ui-objects';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { openUiPageSettings } from './lib/ui-design-controls';
import { createUiObjectsFixture, createUiObjectsRunDirectory, uiObjectsDigest, uiObjectsQa, writeUiObjectsAssets } from './lib/ui-objects-fixture';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch } = await createUiObjectsRunDirectory('editor');
const projectDir = path.join(scratch, 'project'), projectFile = path.join(projectDir, 'project.vns.json');
const profile = path.join(scratch, 'profile'), content = path.join(scratch, 'content'), temporary = path.join(scratch, 'temp');
const isolatedEnvironment = { VNS_CONTENT_ROOT: content, TEMP: temporary, TMP: temporary };
const previousEnvironment = Object.fromEntries(Object.keys(isolatedEnvironment).map(key => [key, process.env[key]]));
const { caption, editedCaption, formatted, parameter, stageRect, story } = uiObjectsQa;
const checks: string[] = [], errors: string[] = [];
const processes: { pid: number | undefined; exitCode: number | null; signal: string | null; normal: boolean }[] = [];
const evidence: Record<string, unknown> = {};
let app: ElectronApplication | undefined, page: Page | undefined, preview: Page | undefined;
let phase = '准备隔离工程', failure: unknown;

const editor = () => { assert.ok(page); return page; };
const button = (name: string) => editor().getByRole('button', { name, exact: true });
const hierarchy = (id: string) => editor().locator(`[data-hierarchy-id="${id}"]`);
const selected = () => editor().locator('[data-hierarchy-id][aria-selected="true"]');
const canvas = (id: string) => editor().locator(`.ui-canvas [data-component-id="${id}"]`);
const shell = () => editor().locator('.ui-inspector');
const group = (id: string) => shell().locator(`[data-ui-inspector-group="${id}"]`);
const component = (value: Project, id: string) => {
  const found = value.ui.components.find(item => item.id === id);
  assert.ok(found, '找不到已保存的对象或组件 ' + id); return found;
};
const readProject = async () => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
const rect = ({ x, y, width, height }: UiComponent) => ({ x, y, width, height });
const report = (status: string) => fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ status, phase, checks, errors, processes, evidence, error: failure instanceof Error ? failure.stack : failure ? String(failure) : undefined }, null, 2));

async function check(name: string, action: () => Promise<void>) {
  phase = name; await action(); checks.push(name); await report('running'); console.log('通过：' + name);
}

async function launch(projectName: string) {
  app = await launchDesktopFixture({ root, projectFile, profile });
  processes.push({ pid: app.process().pid, exitCode: null, signal: null, normal: false });
  app.on('window', window => window.on('pageerror', error => errors.push(error.message)));
  page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(15000);
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window.isMaximized()) window.unmaximize();
    window.setContentSize(1500, 930); window.webContents.setBackgroundThrottling(false);
  });
  await expect(page.locator('.project-title strong')).toHaveText(projectName, { timeout: 45000 });
  assert.equal(path.relative(path.join(root, 'dist/index.html'), fileURLToPath(page.url())), '', '必须使用本轮统一构建的编辑器。');
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  await design('main');
}

async function closePreview() {
  if (!preview || preview.isClosed()) return;
  const owned = preview;
  await owned.getByRole('button', { name: '关闭预览', exact: true }).click();
  await expect.poll(() => owned.isClosed()).toBe(true);
  preview = undefined; await editor().bringToFront();
}

async function closeEditor() {
  await closePreview();
  assert.ok(app);
  const owned = app, child = owned.process(), pages = owned.windows(), record = processes.at(-1)!;
  await owned.evaluate(({ BrowserWindow }, url) => {
    const window = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL() === url);
    if (!window) throw new Error('验收主窗口已不存在。');
    setImmediate(() => window.close());
  }, editor().url());
  await expect.poll(() => pages.every(window => window.isClosed()), { timeout: 30000 }).toBe(true);
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 30000 }).toBe(true);
  record.exitCode = child.exitCode; record.signal = child.signalCode; app = undefined; page = undefined;
  assert.equal(record.exitCode, 0); assert.equal(record.signal, null); record.normal = true;
}

async function design(value: UiComponent['page']) {
  await editor().getByLabel('设计页面', { exact: true }).selectOption(value);
  await editor().getByLabel('画面缩放比例', { exact: true }).selectOption('50');
}

async function save() {
  if (await button('保存界面').isEnabled()) await button('保存界面').click();
  await expect(editor().locator('.ui-save-status')).toHaveText('已保存', { timeout: 30000 });
  return readProject();
}

async function useGroup(id: string) {
  const target = group(id);
  if (await target.getAttribute('open') === null) await target.locator(':scope > summary').click();
  await expect(target).toHaveJSProperty('open', true); return target;
}

async function select(id: string) {
  await hierarchy(id).locator('.ui-hierarchy-caption').click();
  await expect(hierarchy(id)).toHaveAttribute('aria-selected', 'true');
}

async function configure(member: UiComponent) {
  assert.ok(member.objectId);
  await select(member.objectId);
  await (await useGroup('object-components')).locator(`[data-ui-object-component="${member.id}"]`).getByRole('button', { name: /^配置.+组件$/ }).click();
  await expect(shell()).toHaveAttribute('data-ui-object-attachment', member.objectId);
  await expect(hierarchy(member.objectId)).toHaveAttribute('aria-selected', 'true');
  await expect(hierarchy(member.id)).toHaveCount(0);
  await expect(group('layout')).toHaveCount(0);
}

async function addMember(owner: string, name: string, input?: string) {
  await select(owner);
  await (await useGroup('object-components')).getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
  const menu = shell().getByRole('group', { name: '可添加的对象组件', exact: true });
  await menu.getByRole('button', { name: `添加${name}组件`, exact: true }).click();
  if (input) {
    await menu.getByLabel('对象组件输入来源', { exact: true }).selectOption('parameter:' + input);
    await menu.getByRole('button', { name: '添加输入组件', exact: true }).click();
  }
  await expect(shell()).toHaveAttribute('data-ui-object-attachment', owner);
  await expect(shell().getByRole('button', { name: '返回所属对象', exact: true })).toBeVisible();
  await expect(hierarchy(owner)).toHaveAttribute('aria-selected', 'true');
}

async function addRoot(name: string) {
  await button('创建对象').click();
  await editor().getByLabel('创建对象菜单', { exact: true }).getByRole('button', { name, exact: true }).click();
  await expect(shell()).toHaveAttribute('data-ui-object-root', 'true');
  const id = await selected().getAttribute('data-hierarchy-id'); assert.ok(id); return id;
}

async function openPreview() {
  assert.ok(app);
  preview = await openUiPreviewWindow(app, editor()); preview.setDefaultTimeout(15000);
  await preview.bringToFront();
  await preview.getByLabel('画面缩放比例', { exact: true }).selectOption('fit');
  return preview;
}

async function box(target: Locator) { const bounds = await target.boundingBox(); assert.ok(bounds, '对象没有可见几何'); return bounds; }
const item = (host: Page, id: string) => host.locator(`[data-preview-component="${id}"]`);

async function matchingBoxes(host: Locator, children: Locator[]) {
  const actual = await box(host);
  for (const child of children) {
    const member = await box(child);
    for (const key of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(member[key] - actual[key]) <= 1, `${key}: ${member[key]} ≠ ${actual[key]}`);
  }
  return actual;
}

async function capture(name: string, host = editor()) {
  const file = path.join(output, name + '.png');
  await host.screenshot({ path: file }); return { file: path.basename(file), sha256: await uiObjectsDigest(file) };
}

async function drag(from: Locator, dx: number, dy: number) {
  const bounds = await box(from), x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
  await editor().mouse.move(x, y); await editor().mouse.down();
  await editor().mouse.move(x + dx, y + dy, { steps: 10 }); await editor().mouse.up();
}

try {
  for (const directory of [temporary, path.join(content, 'templates'), path.join(content, 'extensions')]) await fs.mkdir(directory, { recursive: true });
  Object.assign(process.env, isolatedEnvironment);
  const { project, ids } = createUiObjectsFixture('editor');
  await writeUiObjectsAssets(projectDir); await saveProject(projectFile, project);
  const baseline = await readProject();
  await launch(project.name);
  const bundles = await editor().locator('script[type="module"][src], link[rel="stylesheet"][href]').evaluateAll(nodes => nodes.map(node => node instanceof HTMLScriptElement ? node.src : (node as HTMLLinkElement).href));
  assert.ok(bundles.some(url => url.endsWith('.js')) && bundles.some(url => url.endsWith('.css')));
  evidence.bundles = await Promise.all(bundles.map(async url => ({ file: path.basename(fileURLToPath(url)), sha256: await uiObjectsDigest(fileURLToPath(url)) })));

  await check('标题预演：图文覆盖和上层空对象都不拦截按钮，图片跟随鼠标悬停', async () => {
    const previewPage = await openPreview(), target = item(previewPage, ids.button), image = item(previewPage, ids.image).locator('img');
    await expect(previewPage.getByLabel('当前预演页面', { exact: true })).toHaveText('标题');
    await expect(target).toHaveAccessibleName(caption);
    await expect(item(previewPage, ids.label)).toHaveText(caption);
    const imageSource = () => image.evaluate(node => { const bitmap = node as HTMLImageElement; return bitmap.complete && bitmap.naturalWidth ? bitmap.currentSrc : ''; });
    const sourceFile = async () => {
      const source = await imageSource();
      return source ? path.basename(decodeURIComponent(new URL(source).pathname)) : '';
    };
    await previewPage.mouse.move(4, 4);
    await expect.poll(sourceFile).toBe(uiObjectsQa.idle.file);
    const idle = await imageSource(), bounds = await matchingBoxes(target, [item(previewPage, ids.image), item(previewPage, ids.label)]);
    const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    assert.equal(await previewPage.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-preview-component]')?.getAttribute('data-preview-component'), point), ids.button);
    const idleImage = await capture('01-title-idle', previewPage);
    await previewPage.mouse.move(point.x, point.y);
    await expect.poll(sourceFile).toBe(uiObjectsQa.hover.file);
    const hover = await imageSource(), hoverImage = await capture('02-title-hover', previewPage);
    await previewPage.mouse.move(4, 4); await expect.poll(imageSource).toBe(idle);
    await previewPage.mouse.click(point.x, point.y);
    await expect(item(previewPage, uiObjectsQa.legacyReturn)).toBeVisible();
    evidence.routing = { hit: ids.button, idle, hover, images: [idleImage, hoverImage] };
    await closePreview();
  });

  await check('只在层级选择对象，共用移动与缩放；副本能独立修改文字', async () => {
    for (const id of [ids.image, ids.label, ids.button]) await expect(hierarchy(id)).toHaveCount(0);
    await hierarchy(ids.empty).getByRole('button', { name: '在画布隐藏 悬在按钮上方的空对象', exact: true }).click();
    await select(ids.composite);
    const snap = button('智能吸附'); if (await snap.getAttribute('aria-pressed') === 'true') await snap.click();
    const decorations = [ids.image, ids.label, ids.button].map(canvas);
    const before = await matchingBoxes(canvas(ids.composite), decorations);
    await drag(canvas(ids.composite), 18, 20);
    const moved = await matchingBoxes(canvas(ids.composite), decorations);
    assert.ok(moved.x > before.x + 10 && moved.y > before.y + 10, '画布拖动必须更新实际位置。');
    const handle = editor().locator(`[data-transform-id="${ids.composite}"] [data-resize-handle="se"]`);
    await drag(handle, 22, 12);
    const resized = await matchingBoxes(canvas(ids.composite), decorations);
    assert.ok(resized.width > moved.width + 12 && resized.height > moved.height + 6, '画布拖动手柄必须更新实际大小。');
    await hierarchy(ids.empty).getByRole('button', { name: '在画布显示 悬在按钮上方的空对象', exact: true }).click();
    const adjusted = await save();
    assert.notDeepEqual(rect(component(adjusted, ids.composite)), rect(component(baseline, ids.composite)));
    for (const id of [ids.image, ids.label, ids.button]) assert.deepEqual(component(adjusted, id), component(baseline, id));
    await hierarchy(ids.composite).locator('.ui-hierarchy-caption').click({ button: 'right' });
    await editor().getByRole('menu', { name: '对象右键菜单', exact: true }).getByRole('menuitem', { name: /^创建副本/ }).click();
    await expect.poll(() => selected().getAttribute('data-hierarchy-id')).not.toBe(ids.composite);
    const copy = await selected().getAttribute('data-hierarchy-id'); assert.ok(copy);
    const copied = await save(), members = uiObjectMembers(copied.ui.components, copy);
    assert.equal(component(copied, copy).objectRoot, true);
    assert.deepEqual(members.map(member => member.kind).sort(), ['button', 'image', 'text']);
    assert.ok(members.every(member => !adjusted.ui.components.some(original => original.id === member.id) && !member.parentId));
    const text = members.find(member => member.kind === 'text'); assert.ok(text);
    await configure(text); await (await useGroup('content')).getByLabel('文字', { exact: true }).fill(editedCaption);
    const updated = await save();
    assert.equal(component(updated, text.id).text, editedCaption); assert.equal(component(updated, ids.label).text, caption);
    assert.equal(component(updated, ids.button).action, members.find(member => member.kind === 'button')?.action);
    assert.equal(component(updated, ids.image).skin?.hover, members.find(member => member.kind === 'image')?.skin?.hover);
    evidence.layout = { before, moved, resized, copy, members: members.map(member => member.id), screenshot: await capture('03-copy-member') };
  });

  await check('新建空对象没有组件且不改变旧控件', async () => {
    const empty = await addRoot('空对象');
    await expect(hierarchy(empty).locator('[data-ui-hierarchy-summary]')).toContainText('未添加组件');
    await expect((await useGroup('object-components')).getByText('这是一个空对象。', { exact: false })).toBeVisible();
    const saved = await save();
    assert.equal(saved.schemaVersion, 13); assert.equal(component(saved, empty).kind, 'panel');
    assert.deepEqual(uiObjectMembers(saved.ui.components, empty), []);
    for (const id of [uiObjectsQa.legacyStart, uiObjectsQa.legacyReturn, uiObjectsQa.legacySave]) assert.deepEqual(component(saved, id), component(baseline, id));
    evidence.empty = { id: empty, screenshot: await capture('04-empty-object') };
  });

  await check('设置页对象挂载输入，独立文字从同一作品变量读取并格式化', async () => {
    await design('preferences'); await addMember(ids.inputHost, '设置下拉菜单', parameter.id);
    const rootId = await addRoot('文字');
    await expect(hierarchy(rootId).locator('[data-ui-hierarchy-summary]')).toContainText('文字');
    const setup = await save(), [input] = uiObjectMembers(setup.ui.components, ids.inputHost), [mirror] = uiObjectMembers(setup.ui.components, rootId);
    assert.ok(input && mirror);
    assert.equal(input.parameterId, parameter.id); assert.equal(mirror.kind, 'text');
    assert.equal(input.parentId, undefined); assert.equal(mirror.parentId, undefined);
    assert.deepEqual(rect(input), { x: 0, y: 0, width: 1, height: 1 });
    await configure(mirror);
    const label = (await useGroup('content')).locator('.field[data-ui-property="text"] .field-label');
    await label.click({ button: 'right' });
    await editor().getByRole('menu', { name: '属性控制菜单', exact: true }).getByRole('menuitem', { name: '关联参数…', exact: true }).click();
    const dialog = editor().getByRole('dialog', { name: '属性控制设置', exact: true });
    await dialog.getByLabel('控制方式', { exact: true }).selectOption('follow');
    await dialog.getByLabel('来源参数', { exact: true }).selectOption(parameter.id);
    await dialog.getByLabel('设置显示格式', { exact: true }).check();
    await dialog.getByLabel('显示文字前缀', { exact: true }).fill(formatted.prefix);
    await dialog.getByLabel('空值改为文字', { exact: true }).check();
    await dialog.getByLabel('空值显示文字', { exact: true }).fill(formatted.empty);
    await dialog.getByRole('button', { name: '应用设置', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const saved = await save(), digest = await uiObjectsDigest(projectFile);
    assert.equal(component(saved, mirror.id).propertyControls?.text?.parameterId, parameter.id);
    assert.equal(component(saved, mirror.id).text, mirror.text);
    const previewPage = await openPreview(), inputField = item(previewPage, input.id).locator('input[data-ui-text-input]');
    await expect(inputField).toHaveValue(parameter.initial); await expect(item(previewPage, mirror.id)).toHaveText(formatted.empty);
    await inputField.click(); await inputField.pressSequentially(parameter.entered); await inputField.press('Enter');
    await expect(inputField).toHaveValue(parameter.entered);
    await expect(item(previewPage, mirror.id)).toHaveText(formatted.prefix + parameter.entered);
    assert.equal(await uiObjectsDigest(projectFile), digest, '预演不应写回工程。');
    evidence.binding = { input: input.id, text: mirror.id, owner: rootId, variable: parameter.id, screenshot: await capture('05-setting-variable', previewPage) };
    await closePreview();
  });

  await check('对白正文和姓名同挂一个对象，由页面控制器接线且不重复绘制原生文字', async () => {
    await design('say'); await addMember(ids.dialogueHost, '文字');
    const bodyText = '正文设计占位', speakerText = '姓名设计占位';
    const nativeText = editor().locator('.ui-canvas .ui-dialogue-native,.ui-canvas .ui-speaker-native');
    const bodyContent = await useGroup('content');
    await expect(bodyContent.getByRole('combobox', { name: /^(文字内容|(?:默认)?文字来源)$/ })).toHaveCount(0);
    await bodyContent.getByLabel('文字', { exact: true }).fill(bodyText);
    await addMember(ids.dialogueHost, '文字');
    const contentGroup = await useGroup('content');
    await expect(contentGroup.getByRole('combobox', { name: /^(文字内容|(?:默认)?文字来源)$/ })).toHaveCount(0);
    await contentGroup.getByLabel('文字', { exact: true }).fill(speakerText);
    await contentGroup.getByLabel('文字对齐', { exact: true }).selectOption('right');
    const unconnected = await save(), members = uiObjectMembers(unconnected.ui.components, ids.dialogueHost);
    const body = members.find(member => member.text === bodyText), speaker = members.find(member => member.text === speakerText);
    assert.ok(body && speaker); assert.equal(members.length, 2);
    assert.ok(members.every(member => member.kind === 'text' && member.binding === undefined));
    assert.equal(speaker.style?.align, 'right');
    await expect(nativeText).toHaveCount(2);
    await expect(canvas(body.id).locator('.ui-text-content')).toHaveText(bodyText);
    await expect(canvas(speaker.id).locator('.ui-text-content')).toHaveText(speakerText);

    const owner = await addRoot('空对象');
    await (await useGroup('object-components')).getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
    const menu = shell().getByRole('group', { name: '可添加的对象组件', exact: true });
    await menu.getByRole('button', { name: '添加对话控制器', exact: true }).click();
    const controller = (await useGroup('page-controller')).locator(`[data-ui-page-controller="${owner}"]`);
    const links = [['dialogue', body.id], ['speaker', speaker.id]] as const;
    for (const [binding, targetId] of links) {
      const key = 'text:' + binding;
      await controller.getByLabel('控制器来源或动作', { exact: true }).selectOption(key);
      await controller.getByRole('button', { name: '添加槽位', exact: true }).click();
      const target = controller.locator(`[data-ui-controller-route="${key}"]`).getByRole('combobox');
      await expect(target).toHaveValue('');
      await target.selectOption(targetId); await expect(target).toHaveValue(targetId);
    }

    const saved = await save();
    assert.deepEqual(component(saved, owner).controller?.routes, links.map(([binding, targetId]) => ({ kind: 'text', binding, targetId })));
    assert.deepEqual(uiObjectMembers(saved.ui.components, ids.dialogueHost), members, '控制器接线不应改写目标文字组件。');
    assert.deepEqual(saved.nodes, baseline.nodes, '编辑对白界面不应增删或改写台词。');
    await matchingBoxes(canvas(ids.dialogueHost), members.map(member => canvas(member.id)));
    for (const member of members) await expect(hierarchy(member.id)).toHaveCount(0);
    await expect(nativeText).toHaveCount(0);
    await expect(canvas(body.id).locator('.ui-text-content')).toHaveText(story.first);
    await expect(canvas(speaker.id).locator('.ui-text-content')).toHaveText(story.speaker);
    await select(ids.dialogueHost);
    const screenshot = await capture('06-dialogue-object');
    const previewPage = await openPreview();
    await expect(previewPage.getByLabel('当前预演页面', { exact: true })).toHaveText('对话');
    await expect(item(previewPage, body.id).locator('.ui-text-content')).toHaveText(story.first);
    await expect(item(previewPage, speaker.id).locator('.ui-text-content')).toHaveText(story.speaker);
    await closePreview();
    evidence.dialogue = { controller: owner, ids: members.map(member => member.id), screenshot };
  });

  await check('对话页可引用独立空对象作为主舞台，保存的映射与对象几何一致', async () => {
    const settings = await openUiPageSettings(editor(), '演出区域');
    const target = settings.getByLabel('演出区域引用对象', { exact: true });
    await expect(target).toHaveValue('');
    await target.selectOption(ids.stageHost);
    await expect(target).toHaveValue(ids.stageHost);
    const width = settings.locator('[data-stage-viewport-field="width"]');
    await expect(width).toHaveValue(String(stageRect.width * 100));
    await expect(width).toHaveJSProperty('readOnly', true);
    const saved = await save();
    assert.deepEqual(saved.ui.pages?.say?.stageViewport, { ...stageRect, fit: 'contain', objectId: ids.stageHost });
    assert.deepEqual(uiObjectMembers(saved.ui.components, ids.stageHost), []);
    const { viewport, content } = stageViewportMapping(saved);
    assert.deepEqual(viewport, { x: saved.width * stageRect.x, y: saved.height * stageRect.y, width: saved.width * stageRect.width, height: saved.height * stageRect.height });
    assert.deepEqual(content, viewport);
    evidence.stage = { object: ids.stageHost, viewport, screenshot: await capture('07-stage-object') };
    await settings.getByRole('button', { name: '定位区域对象', exact: true }).click();
    await expect(hierarchy(ids.stageHost)).toHaveAttribute('aria-selected', 'true');
  });

  await check('存档槽可挂到同对象并保留专用设置；完整保存后正常重开', async () => {
    await design('save'); await addMember(ids.saveHost, '存档槽');
    const list = await useGroup('collection-layout');
    for (const [label, value] of [['每行数量', '2'], ['每页行数', '3']]) {
      const field = list.getByLabel(label, { exact: true }); await field.fill(value); await field.press('Tab');
    }
    const saved = await save(), [slots] = uiObjectMembers(saved.ui.components, ids.saveHost);
    assert.ok(slots); assert.equal(slots.kind, 'saveSlots');
    assert.equal(slots.list?.columns, 2); assert.equal(slots.list?.rows, 3);
    await expect(hierarchy(slots.id)).toHaveCount(0);
    await expect(canvas(slots.id).locator('.ui-collection-preview-item')).toHaveCount(6);
    await matchingBoxes(canvas(ids.saveHost), [canvas(slots.id)]);
    const savedDigest = await uiObjectsDigest(projectFile), initialPid = processes.at(-1)?.pid;
    await closeEditor(); await launch(project.name); await design('say');
    const settings = await openUiPageSettings(editor(), '演出区域');
    await expect(settings.getByLabel('演出区域引用对象', { exact: true })).toHaveValue(ids.stageHost);
    await design('save'); await configure(slots);
    assert.notEqual(processes.at(-1)?.pid, initialPid);
    await expect((await useGroup('collection-layout')).getByLabel('每行数量', { exact: true })).toHaveValue('2');
    assert.equal(await uiObjectsDigest(projectFile), savedDigest);
    assert.deepEqual(await readProject(), saved);
    evidence.reopen = { slots: slots.id, sha256: savedDigest, screenshot: await capture('08-reopened-list') };
    await closeEditor();
  });
  assert.deepEqual(errors, []);
} catch (error) {
  failure = error;
  if (page && !page.isClosed()) await capture('failure-editor', page).catch(() => undefined);
  if (preview && !preview.isClosed()) await capture('failure-preview', preview).catch(() => undefined);
} finally {
  if (app) {
    const child = app.process(), record = processes.at(-1)!;
    try {
      await app.close();
      await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 15000 }).toBe(true);
    } catch (error) { errors.push(String(error)); failure ??= error; }
    record.exitCode = child.exitCode; record.signal = child.signalCode;
  }
  for (const [key, value] of Object.entries(previousEnvironment)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try {
    assert.ok(processes.every(record => record.exitCode !== null || record.signal !== null), '自有进程仍在运行，保留本次临时目录。');
    const cleanup = await cleanVerificationDirectories(output, ['scratch']); evidence.cleanup = cleanup;
    assert.deepEqual(cleanup.errors, []);
  } catch (error) { evidence.cleanupError = String(error); failure ??= error; }
  await report(failure ? 'failed' : 'passed'); console.log(path.join(output, 'report.json'));
}
if (failure) throw failure;
