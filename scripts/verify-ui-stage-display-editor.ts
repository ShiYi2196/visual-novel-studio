import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { projectSchema, type Project } from '../src/core/model';
import { uiStageDisplayProjectFormat } from '../src/core/project-format';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { openStoryMode } from './lib/story-workspace';
import { uiObjectsDigest } from './lib/ui-objects-fixture';
import { createUiStageDisplayFixture, createUiStageDisplayRun, stageDisplayComponent, stageDisplayComponents, stageDisplayQa, writeUiStageDisplayAssets } from './lib/ui-stage-display-fixture';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch } = await createUiStageDisplayRun('editor');
const source = path.join(scratch, 'source'), profile = path.join(scratch, 'profile'), content = path.join(scratch, 'content'), temp = path.join(scratch, 'temp');
const projectFile = path.join(source, 'project.vns.json');
const isolated = { VNS_CONTENT_ROOT: content, TEMP: temp, TMP: temp };
const previous = Object.fromEntries(Object.keys(isolated).map(key => [key, process.env[key]]));
const { title, ids, names } = stageDisplayQa;
const checks: string[] = [], errors: string[] = [];
const processes: { pid?: number; exitCode: number | null; signal: string | null; normal: boolean }[] = [];
const evidence: Record<string, unknown> = {};
let app: ElectronApplication | undefined, page: Page | undefined, preview: Page | undefined, failure: unknown, phase = '准备隔离工程';

const editor = () => { assert.ok(page); return page; };
const button = (name: string) => editor().getByRole('button', { name, exact: true });
const hierarchy = (id: string) => editor().locator(`[data-hierarchy-id="${id}"]`);
const inspector = () => editor().locator('.ui-inspector');
const group = (name: string) => inspector().locator(`[data-ui-inspector-group="${name}"]`);
const controller = (id: string) => inspector().locator(`[data-ui-page-controller="${id}"]`);
const row = (id: string) => controller(id).locator('[data-ui-controller-route="stageDisplay"]');
const target = (id: string) => row(id).getByRole('combobox');
const componentMenu = () => inspector().getByRole('group', { name: '可添加的对象组件', exact: true });
const designCanvas = () => editor().locator('.ui-canvas');
const previewFrame = (window: Page) => window.locator('.ui-logic-preview-frame');
const report = (status: string) => fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ suite: 'stage-display-editor', status, phase, checks, errors, processes, evidence, ...(failure ? { error: failure instanceof Error ? failure.stack : String(failure) } : {}) }, null, 2));
const read = async () => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));

async function check(name: string, run: () => Promise<void>) {
  phase = name; await run(); checks.push(name); await report('running'); console.log('通过：' + name);
}

async function capture(name: string, window = editor()) {
  const file = path.join(output, name + '.png');
  await window.screenshot({ path: file });
  return { file: path.basename(file), sha256: await uiObjectsDigest(file) };
}

async function design(value: string) {
  const picker = editor().getByLabel('设计页面', { exact: true });
  await picker.selectOption(value); await expect(picker).toHaveValue(value);
  await editor().getByLabel('画面缩放比例', { exact: true }).selectOption('50');
}

async function launch() {
  app = await launchDesktopFixture({ root, projectFile, profile });
  processes.push({ pid: app.process().pid, exitCode: null, signal: null, normal: false });
  page = await app.firstWindow(); page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => {
    const owner = BrowserWindow.getAllWindows()[0];
    if (owner.isMaximized()) owner.unmaximize();
    owner.setContentSize(1500, 930); owner.webContents.setBackgroundThrottling(false);
  });
  await expect(page.locator('.project-title strong')).toHaveText(title, { timeout: 45000 });
  assert.equal(path.relative(path.join(root, 'dist/index.html'), fileURLToPath(page.url())), '', '必须使用本轮统一构建。');
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
}

async function closeEditor() {
  await closePreview();
  assert.ok(app);
  const owned = app, child = owned.process(), windows = owned.windows(), record = processes.at(-1)!;
  await owned.evaluate(({ BrowserWindow }, url) => {
    const main = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL() === url);
    if (!main) throw new Error('验收主窗口已不存在。');
    setImmediate(() => main.close());
  }, editor().url());
  await expect.poll(() => windows.every(window => window.isClosed()), { timeout: 30000 }).toBe(true);
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 30000 }).toBe(true);
  record.exitCode = child.exitCode; record.signal = child.signalCode; app = undefined; page = undefined;
  assert.equal(record.exitCode, 0); assert.equal(record.signal, null); record.normal = true;
}

async function openPreview(pageName: string) {
  assert.ok(app);
  const window = await openUiPreviewWindow(app, editor()); preview = window;
  window.setDefaultTimeout(15000); window.on('pageerror', error => errors.push(error.message));
  await window.bringToFront();
  await window.getByLabel('画面缩放比例', { exact: true }).selectOption('fit');
  await expect(window.getByLabel('当前预演页面', { exact: true })).toHaveText(pageName);
  return window;
}

async function closePreview() {
  if (!preview || preview.isClosed()) return;
  const owned = preview;
  await owned.getByRole('button', { name: '关闭预览', exact: true }).click();
  await expect.poll(() => owned.isClosed()).toBe(true);
  preview = undefined; await editor().bringToFront();
}

async function expectStage(container: ReturnType<typeof designCanvas>, receiver: string, fit: 'contain' | 'cover', file: string = stageDisplayQa.firstPicture.file) {
  const surface = container.locator('[data-stage-display-surface]');
  await expect(surface).toHaveCount(1);
  await expect(surface).toHaveAttribute('data-stage-display-surface', receiver);
  await expect(surface).toHaveAttribute('data-stage-display-fit', fit);
  const background = surface.locator('img.text-stage-background');
  await expect(background).toBeVisible();
  await expect(container.locator('img.text-stage-background')).toHaveCount(1);
  await expect.poll(() => background.evaluate(element => {
    const image = element as HTMLImageElement;
    return image.complete && image.naturalWidth > 0 ? decodeURIComponent(new URL(image.currentSrc).pathname).split('/').at(-1) : '';
  })).toBe(file);
  return surface;
}

async function expectNoStage(container: ReturnType<typeof designCanvas>) {
  await expect(container.locator('[data-stage-display-surface]')).toHaveCount(0);
  await expect(container.locator('img.text-stage-background')).toHaveCount(0);
}

async function select(id: string) {
  await hierarchy(id).locator('.ui-hierarchy-caption').click();
  await expect(hierarchy(id)).toHaveAttribute('aria-selected', 'true');
}

async function openGroup(name: string) {
  const section = group(name);
  await expect(section).toHaveCount(1);
  if (await section.getAttribute('open') === null) await section.locator(':scope > summary').click();
  await expect(section).toHaveJSProperty('open', true);
  return section;
}

async function openComponentMenu(id: string) {
  await select(id);
  await (await openGroup('object-components')).getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
  await expect(componentMenu()).toBeVisible();
}

async function save() {
  if (await button('保存界面').isEnabled()) await button('保存界面').click();
  await expect(editor().locator('.ui-save-status')).toHaveText('已保存', { timeout: 30000 });
  return read();
}

function checkUnchangedObject(project: Project, baseline: Project, objectId: string) {
  const original = stageDisplayComponent(baseline, objectId), object = stageDisplayComponent(project, objectId);
  assert.equal(object.objectRoot, true); assert.equal(object.objectId, undefined); assert.equal(object.parentId, undefined);
  assert.deepEqual(object, original, '附加显示组件不能改写空对象布局和层级。');
}

async function addReceiver(objectId: string, fit: 'contain' | 'cover') {
  await openComponentMenu(objectId);
  await componentMenu().getByRole('button', { name: '添加演出显示组件', exact: true }).click();
  await expect(inspector()).toHaveAttribute('data-ui-object-attachment', objectId);
  await expect(hierarchy(objectId)).toHaveAttribute('aria-selected', 'true');
  await expect(group('layout')).toHaveCount(0);
  const section = await openGroup('stage-display');
  await expect(section).toContainText('尚未连接');
  const fitInput = section.getByRole('combobox', { name: '演出显示方式', exact: true });
  await expect(fitInput).toHaveValue('contain');
  if (fit !== 'contain') await fitInput.selectOption(fit);
  await expect(fitInput).toHaveValue(fit);
  const project = await save(), members = stageDisplayComponents(project).filter(item => item.objectId === objectId);
  assert.equal(members.length, 1);
  const [member] = members;
  assert.equal(member.kind, 'panel'); assert.equal(member.parentId, undefined); assert.equal(member.objectRoot, undefined);
  assert.deepEqual(member.stageDisplay, { version: 1, fit });
  await expect(hierarchy(member.id)).toHaveCount(0);
  return member.id;
}

async function addController(id: string, name: string) {
  await openComponentMenu(id);
  await componentMenu().getByRole('button', { name: `添加${name}控制器`, exact: true }).click();
  await expect(controller(id)).toBeVisible();
  const source = controller(id).getByRole('combobox', { name: '控制器来源或动作', exact: true });
  await source.selectOption({ label: '演出显示' });
  await controller(id).getByRole('button', { name: '添加槽位', exact: true }).click();
  await expect(target(id)).toHaveValue('');
  const saved = stageDisplayComponent(await save(), id);
  assert.deepEqual(saved.controller, { version: 1, routes: [], openSlots: [{ kind: 'stageDisplay' }] });
}

async function checkCandidates(id: string, receivers: string[]) {
  const options = await target(id).locator('option').evaluateAll(items => items.map(item => (item as HTMLOptionElement).value));
  assert.deepEqual(options.sort(), ['', ...receivers].sort(), '必须只列同页真正的演出显示附件，不能列空对象、控制器或其他页面目标。');
}

async function connect(id: string, receiver: string) {
  await target(id).selectOption(receiver); await expect(target(id)).toHaveValue(receiver);
  await expect(controller(id).getByRole('alert')).toHaveCount(0);
  const saved = await save();
  assert.deepEqual(stageDisplayComponent(saved, id).controller, { version: 1, routes: [{ kind: 'stageDisplay', targetId: receiver }] });
  return saved;
}

async function locate(id: string, owner: string) {
  await row(id).getByRole('button', { name: '定位目标', exact: true }).click();
  await expect(inspector()).toHaveAttribute('data-ui-object-attachment', owner);
  await expect(hierarchy(owner)).toHaveAttribute('aria-selected', 'true');
  await expect(await openGroup('stage-display')).toContainText('已由同页控制器分配演出画面');
}

try {
  for (const directory of [temp, path.join(content, 'templates'), path.join(content, 'extensions')]) await fs.mkdir(directory, { recursive: true });
  Object.assign(process.env, isolated);
  const { project, custom } = createUiStageDisplayFixture();
  await writeUiStageDisplayAssets(source); await saveProject(projectFile, project);
  const baseline = await read();
  assert.ok(stageDisplayComponents(baseline).every(item => !item.stageDisplay && !item.controller));
  await launch();
  const bundles = await editor().locator('script[type="module"][src], link[rel="stylesheet"][href]').evaluateAll(nodes => nodes.map(node => node instanceof HTMLScriptElement ? node.src : (node as HTMLLinkElement).href));
  assert.ok(bundles.some(url => url.endsWith('.js')) && bundles.some(url => url.endsWith('.css')));
  evidence.bundles = await Promise.all(bundles.map(async url => ({ file: path.basename(fileURLToPath(url)), sha256: await uiObjectsDigest(fileURLToPath(url)) })));
  let left = '', right = '', customLeft = '', customRight = '';

  await check('对白页在两个独立对象挂载演出显示，接收组件不进入层级', async () => {
    await design('say');
    await button('创建对象').click();
    const menu = editor().getByLabel('创建对象菜单', { exact: true });
    await expect(menu.getByRole('button', { name: '演出显示', exact: true })).toHaveCount(0);
    await menu.getByLabel('搜索可创建的对象', { exact: true }).press('Escape');
    await expect(menu).toBeHidden();
    left = await addReceiver(ids.sayLeft, 'cover');
    right = await addReceiver(ids.sayRight, 'contain');
    const saved = await read();
    assert.equal(saved.schemaVersion, uiStageDisplayProjectFormat);
    for (const id of [ids.sayLeft, ids.sayRight, ids.sayEmpty]) checkUnchangedObject(saved, baseline, id);
    await expectNoStage(designCanvas());
    await expect(designCanvas().locator('.ui-stage-display-guide[data-connected="false"]')).toHaveCount(2);
    const unwired = await openPreview('对话');
    await expectNoStage(previewFrame(unwired));
    evidence.unwiredPreview = await capture('01-unwired-preview', unwired);
    await closePreview();
    evidence.siblingReceivers = { left, right, image: await capture('01-sibling-stage-receiver') };
  });

  await check('对白控制器只列接收组件，可连接、换线并定位非子对象', async () => {
    await addController(ids.sayLogic, '对话');
    await checkCandidates(ids.sayLogic, [left, right]);
    const initial = await connect(ids.sayLogic, left);
    await expectStage(designCanvas(), left, 'cover');
    await expect(designCanvas().locator(`[data-component-id="${right}"] .ui-stage-display-guide`)).toHaveAttribute('data-connected', 'false');
    await locate(ids.sayLogic, ids.sayLeft);
    await select(ids.sayLogic); await openGroup('page-controller');
    const replaced = await connect(ids.sayLogic, right);
    for (const id of [left, right, ids.sayLeft, ids.sayRight, ids.sayEmpty]) assert.deepEqual(stageDisplayComponent(replaced, id), stageDisplayComponent(initial, id));
    await expectStage(designCanvas(), right, 'contain');
    await expect(designCanvas().locator(`[data-component-id="${left}"] .ui-stage-display-guide`)).toHaveAttribute('data-connected', 'false');
    evidence.sayWiring = await capture('02-dialogue-controller-retargeted');
    await locate(ids.sayLogic, ids.sayRight);
  });

  await check('自定义页可复用同种组件且与对白页目标隔离', async () => {
    await design(custom.id);
    customLeft = await addReceiver(ids.customLeft, 'cover');
    customRight = await addReceiver(ids.customRight, 'contain');
    await addController(ids.customLogic, stageDisplayQa.customName);
    await checkCandidates(ids.customLogic, [customLeft, customRight]);
    await connect(ids.customLogic, customRight);
    const saved = await connect(ids.customLogic, customLeft);
    assert.deepEqual(stageDisplayComponent(saved, ids.sayLogic).controller?.routes, [{ kind: 'stageDisplay', targetId: right }]);
    for (const id of [ids.customLeft, ids.customRight]) checkUnchangedObject(saved, baseline, id);
    await expectStage(designCanvas(), customLeft, 'cover');
    await locate(ids.customLogic, ids.customLeft);
    evidence.customWiring = { customLeft, customRight, image: await capture('03-custom-page-stage-receiver') };
  });

  await check('独立预览只有一个接收区，开关观察页后恢复，对话外标题无现场', async () => {
    await design('say');
    const window = await openPreview('对话'), label = window.getByLabel('当前预演页面', { exact: true }), frame = previewFrame(window);
    await expectStage(frame, right, 'contain');
    const say = await capture('04-preview-dialogue', window);
    await frame.locator(`[data-preview-component="${ids.open}"]`).click();
    await expect(label).toHaveText(stageDisplayQa.customName);
    await expectStage(frame, customLeft, 'cover');
    const customPage = await capture('05-preview-custom', window);
    await frame.locator(`[data-preview-component="${custom.closeId}"]`).click();
    await expect(label).toHaveText('对话');
    await expectStage(frame, right, 'contain');
    await closePreview();
    await design('main');
    const titleWindow = await openPreview('标题');
    await expectNoStage(previewFrame(titleWindow));
    evidence.preview = { say, customPage, title: await capture('06-preview-title-no-stage', titleWindow) };
    await closePreview();
  });

  await check('剧本实时预览选择首句与次句，同一接收区从青色更新为橙色', async () => {
    const passage = baseline.nodes.find(item => item.kind === 'passage');
    assert.ok(passage);
    await openStoryMode(editor(), 'script');
    const preview = editor().locator('.story-preview-content');
    await expect(preview).toBeVisible();
    await preview.getByLabel('跟随光标', { exact: true }).check();
    const images = [];
    for (const [line, picture, screenshot] of [
      [stageDisplayQa.first, stageDisplayQa.firstPicture, '07-story-first-line'],
      [stageDisplayQa.second, stageDisplayQa.secondPicture, '08-story-second-line'],
    ] as const) {
      const field = editor().locator(`#line-${line.id} textarea`);
      await expect(field).toHaveValue(line.text);
      await field.click();
      await expect(preview).toHaveAttribute('data-preview-key', `${passage.id}/${line.id}`);
      const surface = await expectStage(preview, right, 'contain', picture.file);
      const bitmap = PNG.sync.read(await surface.screenshot());
      assert.ok(bitmap.width > 10 && bitmap.height > 10);
      const offset = (Math.floor(bitmap.height / 2) * bitmap.width + Math.floor(bitmap.width / 2)) * 4;
      const actual = [...bitmap.data.subarray(offset, offset + 3)];
      assert.ok(actual.every((channel, index) => Math.abs(channel - picture.rgb[index]) <= 4), `${line.id}: ${actual} ≠ ${picture.rgb}`);
      images.push({ line: line.id, receiver: right, asset: picture.file, actual, image: await capture(screenshot) });
    }
    evidence.story = images;
    await editor().locator('[data-workspace-tab="ui"]').click();
    await editor().getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  });

  await check('保存与正常重开保留两页的独立换绑、显示方式和原剧本', async () => {
    const saved = await save(), digest = await uiObjectsDigest(projectFile);
    assert.deepEqual(saved.nodes, baseline.nodes);
    assert.deepEqual(saved.ui.pages, baseline.ui.pages, '新接线不应写入页面级旧演出区域。');
    await closeEditor(); await launch();
    for (const [pageId, owner, receiver, object, fit] of [
      ['say', ids.sayLogic, right, ids.sayRight, 'contain'], [custom.id, ids.customLogic, customLeft, ids.customLeft, 'cover'],
    ] as const) {
      await design(pageId); await select(owner); await openGroup('object-components'); await openGroup('page-controller');
      await expect(target(owner)).toHaveValue(receiver);
      const ownerName = owner === ids.sayLogic ? names.sayLogic : names.customLogic;
      assert.equal(stageDisplayComponent(saved, owner).name, ownerName);
      await locate(owner, object);
      await expect(group('stage-display').getByRole('combobox', { name: '演出显示方式', exact: true })).toHaveValue(fit);
    }
    assert.equal(await uiObjectsDigest(projectFile), digest);
    assert.deepEqual(await read(), saved);
    await fs.copyFile(projectFile, path.join(output, 'saved-project.vns.json'));
    evidence.saved = { sha256: digest, schemaVersion: saved.schemaVersion, image: await capture('09-reopened-receiver') };
    await closeEditor();
  });
  assert.deepEqual(errors, []);
} catch (error) {
  failure = error;
  if (page && !page.isClosed()) await capture('failure-editor').catch(() => undefined);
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
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try {
    assert.ok(processes.every(record => record.exitCode !== null || record.signal !== null), '自有进程仍运行，保留本次隔离目录。');
    const cleanup = await cleanVerificationDirectories(output, ['scratch']); evidence.cleanup = cleanup;
    assert.deepEqual(cleanup.errors, []);
  } catch (error) { evidence.cleanupError = String(error); failure ??= error; }
  await report(failure ? 'failed' : 'passed'); console.log(path.join(output, 'report.json'));
}
if (failure) throw failure;
