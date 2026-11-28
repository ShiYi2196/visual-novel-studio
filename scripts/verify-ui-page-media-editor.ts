import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { createProject, projectSchema, type Asset, type Project } from '../src/core/model';
import { insertUiObject } from '../src/core/ui-objects';
import { saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { writeTestTone } from './lib/test-tone';
import { openUiGlobalSettings } from './lib/ui-design-controls';
import { uiFixturePng } from './lib/ui-fixture-image';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

assert.ok(!installedExecutable, '仅验收本轮开发构建。');
const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
assert.equal(path.relative(root, await fs.realpath('.')), '', '请从 editor 目录执行。');
let evidenceRoot = root;
for (const part of ['artifacts', 'package-workflow-2026-11-27', 'page-media-editor']) {
  evidenceRoot = path.join(evidenceRoot, part);
  await fs.mkdir(evidenceRoot).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
  const entry = await fs.lstat(evidenceRoot);
  assert.ok(entry.isDirectory() && !entry.isSymbolicLink());
  assert.equal(path.relative(evidenceRoot, await fs.realpath(evidenceRoot)), '', '证据路径不能经过重解析点。');
}
const output = await fs.mkdtemp(path.join(evidenceRoot, 'run-'));
const scratch = path.join(output, 'scratch'), source = path.join(scratch, 'source'), profile = path.join(scratch, 'profile');
const content = path.join(scratch, 'content'), temp = path.join(scratch, 'temp');
const projectFile = path.join(source, 'project.vns.json');
const isolated = { VNS_CONTENT_ROOT: content, TEMP: temp, TMP: temp };
const priorEnv = Object.fromEntries(Object.keys(isolated).map(key => [key, process.env[key]]));
const title = '页面媒体组件桌面验收';
const legacySong = { id: 'qa_legacy_song', name: '旧标题曲', kind: 'audio', category: 'bgm', path: 'assets/old-title.wav' } satisfies Asset;
const pageSong = { id: 'qa_page_song', name: '港湾页面曲', kind: 'audio', category: 'bgm', path: 'assets/page.wav' } satisfies Asset;
const legacyIcon = { id: 'qa_legacy_icon', name: '旧句末图标', kind: 'image', category: 'ui', path: 'assets/old-cue.png', width: 8, height: 8 } satisfies Asset;
const cueIcon = { id: 'qa_page_icon', name: '新句末图标', kind: 'image', category: 'ui', path: 'assets/cue.png', width: 8, height: 8 } satisfies Asset;
const assets = [legacySong, pageSong, legacyIcon, cueIcon];
const checks: string[] = [], screenshots: string[] = [], errors: string[] = [];
const processes: { pid?: number; exitCode: number | null; signal: NodeJS.Signals | null; normal: boolean }[] = [];
const evidence: Record<string, unknown> = {};
let app: ElectronApplication | undefined, page: Page | undefined, phase = '准备隔离工程', failure: unknown;

const editor = () => { assert.ok(page); return page; };
const button = (name: string, scope: Page | Locator = editor()) => scope.getByRole('button', { name, exact: true });
const transferButton = (scope: Locator, name: '标题' | '对话') => scope.locator('button').and(scope.getByText(`转到${name}页组件`, { exact: true }));
const inspector = () => editor().locator('.ui-inspector');
const hierarchy = (id: string) => editor().locator(`[data-hierarchy-id="${id}"]`);
const read = async () => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
const report = (status: string) => fs.writeFile(path.join(output, 'report.json'), JSON.stringify({
  suite: 'ui-page-media-editor', status, phase, checks, screenshots, processes, errors, evidence,
  error: failure instanceof Error ? failure.stack : failure === undefined ? undefined : String(failure),
}, null, 2));

async function fixture(file = projectFile, conflictingScheme = false) {
  const project = createProject(title);
  project.id = 'qa_page_media_editor';
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.assets = assets;
  project.ui.components = [];
  project.ui.pages = { main: { layout: 'custom' }, say: { layout: 'custom' }, preferences: { layout: 'custom' } };
  Object.assign(project.ui, { menuMusicId: legacySong.id, menuMusicFade: .7, continueIndicatorId: legacyIcon.id, continueIndicatorWidth: 18 });
  if (conflictingScheme) project.ui.instances = [{ id: 'qa_night_scheme', name: '夜间界面方案', components: [], parameters: { menuMusicId: pageSong.id, continueIndicatorId: cueIcon.id } }];
  const dialogue = insertUiObject(project, 'ui:say', 'text', { name: '港湾台词', x: .1, y: .7, width: .8, height: .2 });
  const caption = insertUiObject(project, 'ui:say', 'text', { name: '装饰标题', text: '夜港', x: .1, y: .15, width: .4, height: .1 });
  const dialogueText = project.ui.components.find(item => item.objectId === dialogue.id);
  const decorationText = project.ui.components.find(item => item.objectId === caption.id);
  assert.ok(dialogueText && decorationText);
  const controller = insertUiObject(project, 'ui:say', undefined, { name: '对白逻辑' });
  controller.controller = { version: 1, routes: [{ kind: 'text', binding: 'dialogue', targetId: dialogueText.id }] };
  const settings = insertUiObject(project, 'ui:preferences', undefined, { name: '设置页媒体对象' });
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  passage.lines = [{ id: 'qa_page_media_line', text: '港湾入夜。', actions: [] }];
  project.schemaVersion = 14;
  const directory = path.dirname(file);
  await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  await Promise.all(assets.map(asset => {
    const assetFile = path.join(directory, asset.path);
    return asset.kind === 'audio' ? writeTestTone(assetFile, .8, asset.id === legacySong.id ? 320 : 480) : fs.writeFile(assetFile, uiFixturePng());
  }));
  await saveProject(file, project);
  return { dialogueText, decorationText, settings, controller };
}

async function launch(file = projectFile, userData = profile) {
  app = await launchDesktopFixture({ root, projectFile: file, profile: userData, confirmClose: true });
  processes.push({ pid: app.process().pid, exitCode: null, signal: null, normal: false });
  app.process().stderr?.on('data', chunk => {
    const message = String(chunk);
    if (/Error occurred in handler for 'studio:(?:autosave|save)'|ZodError:|UnhandledPromiseRejection/i.test(message)) errors.push(message);
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window.isMaximized()) window.unmaximize();
    window.setContentSize(1500, 930);
    window.webContents.setBackgroundThrottling(false);
  });
  await expect(page.locator('.project-title strong')).toHaveText(title, { timeout: 45000 });
  assert.equal(path.relative(path.join(root, 'dist/index.html'), fileURLToPath(page.url())), '', '必须使用本轮构建。');
  evidence.bundles = await page.locator('script[type="module"][src], link[rel="stylesheet"][href]').evaluateAll(nodes => nodes.map(node => {
    const url = node instanceof HTMLScriptElement ? node.src : (node as HTMLLinkElement).href;
    return new URL(url).pathname.split('/').at(-1);
  }));
  await page.locator('[data-workspace-tab="ui"]').click();
  await button('设计', page.getByLabel('界面编辑模式', { exact: true })).click();
}

async function close() {
  assert.ok(app);
  const child = app.process(), record = processes.at(-1)!;
  await app.evaluate(({ BrowserWindow }, url) => {
    const window = BrowserWindow.getAllWindows().find(item => item.webContents.getURL() === url);
    if (!window) throw new Error('验收主窗口已不存在。');
    setImmediate(() => window.close());
  }, editor().url());
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 30000 }).toBe(true);
  record.exitCode = child.exitCode; record.signal = child.signalCode; app = undefined; page = undefined;
  assert.equal(record.exitCode, 0); assert.equal(record.signal, null); record.normal = true;
}

async function check(name: string, action: () => Promise<void>) {
  phase = name; await action(); checks.push(name); await report('running'); console.log('通过：' + name);
}

async function shot(name: string) {
  const file = name + '.png';
  await editor().screenshot({ path: path.join(output, file) });
  screenshots.push(file);
}

async function design(value: 'main' | 'say' | 'preferences') {
  const picker = editor().getByLabel('设计页面', { exact: true });
  await picker.selectOption(value); await expect(picker).toHaveValue(value);
}

async function openGroup(scope: Locator, id: string) {
  const group = scope.locator(`[data-ui-inspector-group="${id}"]`);
  await expect(group).toHaveCount(1);
  if (await group.getAttribute('open') === null) await group.locator(':scope > summary').click();
  await expect(group).toHaveJSProperty('open', true);
  return group;
}

async function openLegacy() {
  const dialog = await openUiGlobalSettings(editor());
  return { dialog, group: await openGroup(dialog, '旧作品的页面媒体') };
}

async function done(dialog: Locator) {
  await button('完成', dialog).click(); await expect(dialog).toBeHidden();
}

async function selectOwner(name: string) {
  const caption = editor().locator('.ui-hierarchy-caption').filter({ has: editor().getByText(name, { exact: true }) });
  await expect(caption).toHaveCount(1);
  const id = await caption.evaluate(node => node.closest('[data-hierarchy-id]')?.getAttribute('data-hierarchy-id'));
  assert.ok(id, '无法定位对象：' + name);
  await caption.click(); await expect(hierarchy(id)).toHaveAttribute('aria-selected', 'true');
  return id;
}

async function configure(owner: string, name: string, groupId: string) {
  const objectId = await selectOwner(owner);
  const members = await openGroup(inspector(), 'object-components');
  const control = button(`配置${name}组件`, members);
  const id = await control.evaluate(node => node.closest('[data-ui-object-component]')?.getAttribute('data-ui-object-component'));
  assert.ok(id);
  await expect(control).toContainText('页面行为');
  await expect(hierarchy(id)).toHaveCount(0);
  await control.click();
  await expect(inspector()).toHaveAttribute('data-ui-object-attachment', objectId);
  return { objectId, id, group: await openGroup(inspector(), groupId) };
}

async function pickAsset(scope: Locator, label: string, asset: Asset) {
  const input = scope.getByRole('combobox', { name: label, exact: true });
  await input.scrollIntoViewIfNeeded(); await input.fill(asset.name);
  await editor().getByRole('listbox', { name: label + '搜索结果', exact: true }).getByRole('option').filter({ hasText: asset.name }).click();
  await expect(input).toHaveValue(asset.name);
}

async function save() {
  await expect(button('保存界面')).toBeEnabled(); await button('保存界面').click();
  await expect(editor().locator('.ui-save-status')).toHaveText('已保存', { timeout: 30000 });
  return read();
}

const component = (project: Project, id: string) => {
  const found = project.ui.components.find(item => item.id === id);
  assert.ok(found, '未保存组件：' + id); return found;
};
const legacyValues = (project: Project) => [project.ui.menuMusicId, project.ui.menuMusicFade, project.ui.continueIndicatorId, project.ui.continueIndicatorWidth];

try {
  for (const directory of [temp, path.join(content, 'templates'), path.join(content, 'extensions')]) await fs.mkdir(directory, { recursive: true });
  Object.assign(process.env, isolated);
  await check('派生方案的旧素材有覆盖时，阻止基础方案转入且不产生可撤销修改', async () => {
    const conflictFile = path.join(scratch, 'conflicting-scheme', 'project.vns.json');
    await fixture(conflictFile, true);
    const original = await fs.readFile(conflictFile);
    await launch(conflictFile, path.join(scratch, 'conflict-profile')); await design('main');
    const { dialog, group } = await openLegacy();
    const status = dialog.locator('.ui-global-theme-settings > [role="status"]');
    await transferButton(group, '标题').click();
    await expect(status).toContainText(/夜间界面方案.*标题音乐/);
    await expect(group).toContainText(legacySong.name);
    await shot('00-derived-scheme-preserved');
    await transferButton(group, '对话').click();
    await expect(status).toContainText(/夜间界面方案.*对白继续提示/);
    await expect(group).toContainText(legacyIcon.name);
    await done(dialog); await expect(button('撤销')).toBeDisabled(); await expect(button('保存界面')).toBeDisabled();
    await close(); assert.deepEqual(await fs.readFile(conflictFile), original);
  });
  const objects = await fixture(), baseline = await read(), originalBytes = await fs.readFile(projectFile);
  await launch(); await design('main');
  assert.equal(baseline.schemaVersion, 14);
  let musicId = '', cueId = '', pageAudioId = '';

  await check('旧标题曲与句末图标只显示摘要，打开设置不会改写工程', async () => {
    const { dialog, group } = await openLegacy();
    await expect(group).toContainText(legacySong.name); await expect(group).toContainText(legacyIcon.name);
    await expect(group.locator('input, select, textarea')).toHaveCount(0);
    await expect(transferButton(group, '标题')).toBeEnabled(); await expect(transferButton(group, '对话')).toBeEnabled();
    await shot('01-legacy-media-summary'); await done(dialog);
    await expect(button('保存界面')).toBeDisabled(); assert.deepEqual(await fs.readFile(projectFile), originalBytes);
  });

  await check('主动转入标题音乐，撤销恢复旧摘要，重做后保存为组件', async () => {
    const { dialog, group } = await openLegacy();
    await transferButton(group, '标题').click();
    await expect(dialog.locator('.ui-global-theme-settings > [role="status"]')).toContainText('已转入标题页面');
    await expect(transferButton(group, '标题')).toHaveCount(0); await expect(transferButton(group, '对话')).toBeVisible();
    await done(dialog);
    const audio = await configure('标题音乐', '页面音乐', 'page-audio');
    await expect(audio.group.getByRole('combobox', { name: '页面音乐素材', exact: true })).toHaveValue(legacySong.name);
    await expect(audio.group.getByLabel('页面音乐淡入', { exact: true })).toHaveValue('0.7');
    await expect(audio.group.getByLabel('页面音乐关闭行为', { exact: true })).toHaveCount(0);
    await shot('02-title-music-component');
    await button('撤销').click(); await expect(hierarchy(audio.objectId)).toHaveCount(0);
    await expect(button('保存界面')).toBeDisabled(); assert.deepEqual(await fs.readFile(projectFile), originalBytes);
    const restored = await openLegacy(); await expect(transferButton(restored.group, '标题')).toBeVisible(); await done(restored.dialog);
    await button('重做').click(); await expect(hierarchy(audio.objectId)).toBeVisible();
    const saved = await save(), member = component(saved, audio.id);
    assert.equal(saved.schemaVersion, 20); assert.equal(member.objectId, audio.objectId);
    assert.deepEqual(member.pageAudio, { version: 1, assetId: legacySong.id, volume: 1, loop: true, fadeIn: .7, fadeOut: .3, onClose: 'stop' });
    assert.deepEqual(legacyValues(saved), legacyValues(baseline));
    musicId = audio.id; evidence.titleAudio = member.pageAudio;
  });

  await check('主动转入对白提示，文字下拉选择并识别未接线目标，图片和宽度可保存', async () => {
    await design('say'); await selectOwner('对白逻辑');
    const add = button('为当前对象添加组件', await openGroup(inspector(), 'object-components'));
    const menu = inspector().getByRole('group', { name: '可添加的对象组件', exact: true });
    await add.click(); await expect(button('添加对白继续提示组件', menu)).toBeEnabled();
    await editor().keyboard.press('Escape'); await expect(menu).toBeHidden();
    const { dialog, group } = await openLegacy();
    await transferButton(group, '对话').click();
    await expect(dialog.locator('.ui-global-theme-settings > [role="status"]')).toContainText('已转入对话页面'); await expect(group).toHaveCount(0);
    await openGroup(dialog, '标题与声音'); await openGroup(dialog, '对白框');
    await expect(dialog.getByText('标题音乐', { exact: true })).toHaveCount(0);
    await expect(dialog.getByText('对白继续提示', { exact: true })).toHaveCount(0);
    await expect(dialog.getByLabel(/^(标题音乐(?:素材|淡入)?|对白继续(?:提示|图标)(?:图片|宽度)?)$/, { exact: true })).toHaveCount(0);
    await done(dialog); await design('say');
    const cue = await configure('对白提示', '对白继续提示', 'dialogue-indicator');
    const target = cue.group.getByLabel('继续提示目标文字', { exact: true });
    await expect(target).toHaveValue(objects.dialogueText.id);
    await expect(cue.group.getByRole('combobox', { name: '对白继续提示图片', exact: true })).toHaveValue(legacyIcon.name);
    const width = cue.group.getByLabel('对白继续提示宽度', { exact: true }); await expect(width).toHaveValue('18');
    await target.selectOption(objects.decorationText.id);
    await expect(cue.group.getByRole('status')).toContainText('所选文字尚未接收当前台词');
    await shot('03-unwired-cue-target');
    await target.selectOption(objects.dialogueText.id); await expect(cue.group.getByRole('status')).toHaveCount(0);
    await pickAsset(cue.group, '对白继续提示图片', cueIcon);
    await width.fill('27'); await width.press('Tab');
    await shot('04-dialogue-cue-component');
    const saved = await save(), member = component(saved, cue.id);
    assert.deepEqual(member.dialogueIndicator, { version: 1, targetId: objects.dialogueText.id, assetId: cueIcon.id, width: 27 });
    assert.notEqual(member.objectId, objects.dialogueText.objectId);
    assert.deepEqual(component(saved, objects.controller.id).controller, component(baseline, objects.controller.id).controller);
    cueId = cue.id; evidence.dialogueIndicator = member.dialogueIndicator;
  });

  await check('从对象菜单添加设置页音乐，选择素材、音量和退出策略，阻止同页重复添加', async () => {
    await design('preferences');
    assert.equal(await selectOwner('设置页媒体对象'), objects.settings.id);
    const menu = inspector().getByRole('group', { name: '可添加的对象组件', exact: true });
    const openAdd = async () => button('为当前对象添加组件', await openGroup(inspector(), 'object-components')).click();
    await openAdd();
    await expect(button('添加页面音乐组件', menu)).toBeEnabled();
    await expect(button('添加对白继续提示组件', menu)).toHaveCount(0);
    await shot('05-add-page-music'); await button('添加页面音乐组件', menu).click();
    const audio = await configure('设置页媒体对象', '页面音乐', 'page-audio');
    const volume = audio.group.getByLabel('页面音乐音量', { exact: true });
    const exit = audio.group.getByLabel('页面音乐关闭行为', { exact: true });
    await expect(exit).toHaveValue('restore'); await expect(exit.locator('option')).toHaveText(['恢复进入页面前的音乐', '停止本页音乐', '继续播放']);
    await pickAsset(audio.group, '页面音乐素材', pageSong);
    await expect(audio.group.locator('audio[aria-label="试听页面音乐"]')).toHaveAttribute('src', /.+/);
    await volume.fill('65'); await volume.press('Tab'); await expect(volume).toHaveValue('65');
    await exit.selectOption('keep'); await expect(exit).toHaveValue('keep'); await shot('06-page-music-fields');
    const saved = await save(), member = component(saved, audio.id);
    assert.equal(member.objectId, objects.settings.id);
    assert.deepEqual(member.pageAudio, { version: 1, assetId: pageSong.id, volume: .65, loop: true, fadeIn: .3, fadeOut: .3, onClose: 'keep' });
    await selectOwner('设置页媒体对象'); await openAdd();
    await expect(button('添加页面音乐组件', menu)).toBeDisabled();
    await editor().keyboard.press('Escape'); await expect(menu).toBeHidden();
    pageAudioId = audio.id; evidence.otherPageAudio = member.pageAudio;
  });

  await check('正常关闭重开，三个组件与旧兼容值均保留且不发生隐式改写', async () => {
    const saved = await read(), savedBytes = await fs.readFile(projectFile);
    assert.deepEqual(legacyValues(saved), legacyValues(baseline));
    assert.deepEqual(saved.assets, baseline.assets); assert.deepEqual(saved.nodes, baseline.nodes); assert.deepEqual(saved.ui.pages, baseline.ui.pages);
    for (const item of baseline.ui.components) assert.deepEqual(component(saved, item.id), item);
    assert.deepEqual(saved.ui.components.filter(item => item.pageAudio || item.dialogueIndicator).map(item => item.id).sort(), [musicId, cueId, pageAudioId].sort());
    await close(); await launch(); await design('preferences');
    const audio = await configure('设置页媒体对象', '页面音乐', 'page-audio');
    assert.equal(audio.id, pageAudioId);
    await expect(audio.group.getByRole('combobox', { name: '页面音乐素材', exact: true })).toHaveValue(pageSong.name);
    await expect(audio.group.getByLabel('页面音乐音量', { exact: true })).toHaveValue('65');
    await expect(audio.group.getByLabel('页面音乐关闭行为', { exact: true })).toHaveValue('keep');
    await design('say');
    const cue = await configure('对白提示', '对白继续提示', 'dialogue-indicator'); assert.equal(cue.id, cueId);
    await expect(cue.group.getByLabel('继续提示目标文字', { exact: true })).toHaveValue(objects.dialogueText.id);
    await expect(cue.group.getByLabel('对白继续提示宽度', { exact: true })).toHaveValue('27');
    await shot('07-saved-project-reopened'); await close();
    assert.deepEqual(await fs.readFile(projectFile), savedBytes); assert.deepEqual(errors, []);
    await fs.copyFile(projectFile, path.join(output, 'saved-project.vns.json'));
    await fs.mkdir(path.join(output, 'assets'));
    await Promise.all(assets.map(asset => fs.copyFile(path.join(source, asset.path), path.join(output, asset.path))));
    evidence.saved = { file: 'saved-project.vns.json', schemaVersion: saved.schemaVersion, mediaComponents: [musicId, cueId, pageAudioId] };
  });
} catch (error) {
  failure = error;
  if (page && !page.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  if (app) {
    const child = app.process(), record = processes.at(-1)!;
    try {
      await app.close();
      await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 15000 }).toBe(true);
    } catch (error) { failure ??= error; }
    record.exitCode = child.exitCode; record.signal = child.signalCode;
  }
  for (const [key, value] of Object.entries(priorEnv)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try {
    assert.ok(processes.every(record => record.exitCode !== null || record.signal !== null), '仍有本轮进程，保留隔离目录。');
    const cleanup = await cleanVerificationDirectories(output, ['scratch']); evidence.cleanup = cleanup;
    assert.deepEqual(cleanup.errors, []);
  } catch (error) { evidence.cleanupError = String(error); failure ??= error; }
  await report(failure ? 'failed' : 'passed'); console.log(path.join(output, 'report.json'));
}
if (failure) throw failure;
