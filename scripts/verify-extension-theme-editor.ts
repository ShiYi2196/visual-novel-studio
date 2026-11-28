import assert from 'node:assert/strict';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { createProject, effectiveUiTheme, type Asset, type Project } from '../src/core/model';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { writeTestTone } from './lib/test-tone';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('仅在隔离的开发构建中验收主题扩展。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/extension-theme-editor');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-')), scratch = path.join(output, 'scratch');
const authorFile = path.join(scratch, 'author/project.vns.json'), readerFile = path.join(scratch, 'reader/project.vns.json');
const packages = path.join(scratch, 'packages'), template = path.join(root, 'resources/templates/aihong');
const slots = ['menuMusic', 'continueIndicator'] as const;
type Slot = typeof slots[number];
const resourceId = { menuMusic: 'theme_menu_music', continueIndicator: 'theme_continue_indicator' } as const;
const names = { menuMusic: '标题音乐', continueIndicator: '对白继续图标' } as const;
const checks: string[] = [], screenshots: string[] = [], errors: string[] = [], renderers = new Set<string>();
const sourceHashes = new Map<string, string>(), evidence: Record<string, unknown> = {};
let app: ElectronApplication | undefined, page: Page | undefined, phase = '准备隔离工程', failure = '';

const read = async (file: string) => parseProject(JSON.parse(await fs.readFile(file, 'utf8'))).project;
const digest = async (file: string) => createHash('sha256').update(await fs.readFile(file)).digest('hex');
const button = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true });
const choose = (file: string) => app!.evaluate(({ dialog }, selected) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selected] }); }, file);
const record = (message: string) => { checks.push(message); console.log('通过：' + message); };
async function shot(name: string) { await page!.screenshot({ path: path.join(output, name + '.png') }); screenshots.push(name + '.png'); }

function asset(project: Project, id: string | undefined): Asset {
  const found = project.assets.find(item => item.id === id);
  assert.ok(found, '没有找到素材：' + id); return found;
}

function ownStory(project: Project, text: string) {
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage'); passage.lines[0].text = text;
}

async function fixtures() {
  const templateFile = path.join(template, 'project.vns.json');
  sourceHashes.set(templateFile, await digest(templateFile));
  const original = await read(templateFile), author = createProject('制作方：两项基础主题');
  author.id = 'qa_theme_author'; ownStory(author, '作者自己的结局不随主题分享。');
  const song = asset(original, original.ui.menuMusicId), icon = asset(original, original.ui.continueIndicatorId);
  assert.equal(song.kind, 'audio'); assert.equal(icon.kind, 'image');
  assert.ok(original.ui.menuMusicFade !== undefined && original.ui.continueIndicatorWidth !== undefined);
  for (const item of [song, icon]) {
    assert.ok(!item.externalPath && !item.sourcePath && /^assets\/[a-z\d_-]+\.(?:png|ogg)$/i.test(item.path));
    const source = path.join(template, item.path), copy = path.join(path.dirname(authorFile), item.path);
    sourceHashes.set(source, await digest(source)); await fs.mkdir(path.dirname(copy), { recursive: true }); await fs.copyFile(source, copy);
    author.assets.push(structuredClone(item));
  }
  author.ui.menuMusicId = song.id; author.ui.menuMusicFade = original.ui.menuMusicFade;
  author.ui.continueIndicatorId = icon.id; author.ui.continueIndicatorWidth = original.ui.continueIndicatorWidth;
  author.ui.menuShortcutPage = original.ui.menuShortcutPage; author.ui.disabledPages = structuredClone(original.ui.disabledPages);
  author.ui.dialogueOpacity = original.ui.dialogueOpacity; author.ui.dialogueHeight = original.ui.dialogueHeight;
  const privateTone: Asset = { id: 'author_private_tone', name: '仅此界面方案的音乐', kind: 'audio', category: 'bgm', path: 'assets/override.wav' };
  await writeTestTone(path.join(path.dirname(authorFile), privateTone.path), 0.1, 320);
  author.assets.push(privateTone); author.ui.activeInstanceId = 'night';
  author.ui.instances = [{ id: 'night', name: '作者的局部方案', components: [], parameters: { menuMusicId: privateTone.id } }];
  await saveProject(authorFile, author);

  const reader = createProject('接收方：渡口短篇'); reader.id = 'qa_theme_reader'; ownStory(reader, '船已靠岸，打开菜单不会离开这段剧情。');
  reader.ui.menuShortcutPage = 'pause'; reader.ui.disabledPages = ['staff', 'musicRoom'];
  reader.ui.dialogueHeight = 0.36; reader.ui.dialogueOpacity = 0.63;
  reader.variables.push({ id: 'work_progress', name: '渡口通关记录', type: 'number', initial: 7, persistent: true });
  const localTone: Asset = { id: song.id, name: '渡口原来的标题曲', kind: 'audio', category: 'bgm', path: 'assets/reader.wav' };
  await fs.mkdir(path.join(path.dirname(readerFile), 'assets'), { recursive: true });
  await writeTestTone(path.join(path.dirname(readerFile), localTone.path), 0.12, 480);
  reader.assets.push(localTone); reader.ui.menuMusicId = localTone.id; reader.ui.menuMusicFade = 0;
  reader.ui.activeInstanceId = 'river'; reader.ui.instances = [{ id: 'river', name: '保留自己的音乐', components: [], parameters: { menuMusicId: localTone.id } }];
  await saveProject(readerFile, reader);
  return { author, reader, song, icon, fade: original.ui.menuMusicFade, width: original.ui.continueIndicatorWidth };
}

async function openEditor(file: string, profile: string, title: string) {
  app = await launchDesktopFixture({ root, profile: path.join(scratch, profile), projectFile: file });
  page = await app.firstWindow(); page.setDefaultTimeout(12_000); page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize(); window.setContentSize(1420, 940); });
  await expect(page.locator('.project-title strong')).toHaveText(title, { timeout: 45_000 });
  assert.equal(fileURLToPath(page.url()), path.join(root, 'dist/index.html'));
  for (const source of await page.locator('script[type="module"][src]').evaluateAll(nodes => nodes.map(node => (node as HTMLScriptElement).src))) renderers.add(path.posix.basename(source));
}

async function closeEditor() {
  if (!app) return;
  const child = app.process(); await app.close(); await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true);
  app = undefined; page = undefined;
}

async function openManager() {
  await page!.getByRole('button', { name: '扩展', exact: true }).click();
  const manager = page!.getByRole('dialog', { name: '扩展', exact: true }); await expect(manager).toBeVisible(); return manager;
}

async function preview(manager: Locator, trigger: Locator, confirm: string) {
  await trigger.click(); const review = manager.getByRole('region', { name: '影响预览', exact: true });
  await expect(review).toBeVisible(); await expect(button(review, confirm)).toBeEnabled(); return review;
}

async function finish(review: Locator, label: string) {
  await button(review, label).click(); await expect(review).toBeHidden();
}

async function useTheme(manager: Locator, slot: Slot, mode: 'adopt' | 'restore', cancel = false) {
  const row = manager.locator(`[data-extension-resource="${resourceId[slot]}"]`);
  const confirm = mode === 'adopt' ? '确认采用' : '确认恢复';
  const trigger = button(row, (mode === 'adopt' ? '采用' : '恢复原') + names[slot]);
  const review = await preview(manager, trigger, confirm); await expect(review).toContainText(names[slot]);
  if (cancel) { await shot('03-采用前可取消'); await finish(review, '取消'); } else await finish(review, confirm);
}

function workData(project: Project) {
  const { extensions: _extensions, schemaVersion: _format, ui: _ui, assets: _assets, contentBrowser: _library, ...work } = project; return work;
}

try {
  await fs.mkdir(packages, { recursive: true }); const fixture = await fixtures();
  phase = '制作方只分享两项基础主题';
  await openEditor(authorFile, 'author-profile', fixture.author.name);
  const beforeAuthor = await fs.readFile(authorFile), authorManager = await openManager();
  await button(authorManager, '制作扩展…').click(); const form = page!.getByRole('dialog', { name: '制作扩展', exact: true });
  for (const [label, value] of [['扩展名称', '标题曲和继续图标'], ['作者', '隔离验收'], ['许可', '仅供本机对照，禁止分发']]) await form.getByLabel(label, { exact: true }).fill(value);
  await expect(button(form, '检查内容')).toBeDisabled();
  for (const slot of slots) await form.getByRole('checkbox', { name: names[slot], exact: true }).check();
  await expect(form.locator('input[type="checkbox"]:checked')).toHaveCount(2);
  await button(form, '检查内容').click(); const exportPreview = form.getByRole('region', { name: '导出预览', exact: true });
  const verifyDetails = async (scope: Locator) => {
    const song = scope.locator('[data-extension-theme-preview="menuMusic"]'), icon = scope.locator('[data-extension-theme-preview="continueIndicator"]');
    await expect(song).toContainText(fixture.song.name); await expect(song).toContainText(`淡入 ${fixture.fade} 秒`);
    await expect(icon).toContainText(fixture.icon.name); await expect(icon).toContainText(`宽度 ${fixture.width} 像素`);
    await expect(scope).toContainText('基础主题');
    await expect(scope).not.toContainText('仅此界面方案的音乐');
  };
  await verifyDetails(exportPreview); await shot('01-仅导出基础主题');
  await choose(packages); await button(form, '选择文件夹并保存').click(); await expect(form.getByRole('heading', { name: '扩展已保存' })).toBeVisible();
  assert.deepEqual(await fs.readFile(authorFile), beforeAuthor); await closeEditor();
  const folders = await fs.readdir(packages); assert.equal(folders.length, 1);
  const folder = path.join(packages, folders[0]), shared = await readExtensionFolder(folder), packageId = shared.manifest.id;
  assert.deepEqual(shared.manifest.provides.map(item => item.kind), ['theme', 'theme']);
  assert.deepEqual(shared.manifest.provides.map(item => item.id).sort(), Object.values(resourceId).sort());
  assert.deepEqual(shared.project.assets.map(item => item.id).sort(), [fixture.song.id, fixture.icon.id].sort());
  assert.deepEqual(shared.manifest.files.map(file => file.sha256).sort(), [fixture.song, fixture.icon].map(item => sourceHashes.get(path.join(template, item.path))!).sort());
  assert.equal(shared.project.ui.menuShortcutPage, undefined); assert.equal(shared.project.ui.disabledPages, undefined);
  assert.equal(shared.project.ui.dialogueHeight, createProject().ui.dialogueHeight); assert.deepEqual(shared.project.ui.components, []);
  assert.deepEqual(shared.project.blueprints, []); assert.deepEqual(shared.project.variables, []);
  assert.ok(!JSON.stringify(shared.project).includes('作者自己的结局')); assert.deepEqual(shared.manifest.bindings, []);
  record('真实导出只包含《哀鸿》基础标题音乐和继续图标的两份素材；没有活动方案的覆盖、菜单行为、页面、蓝图或原作剧情。');

  phase = '接收方确认前看清内容、取消不落盘';
  await openEditor(readerFile, 'reader-profile', fixture.reader.name); let manager = await openManager();
  const original = await read(readerFile), beforeInstall = await fs.readFile(readerFile);
  await choose(path.join(folder, 'extension.vns.json')); await button(manager, '选择本地扩展…').click();
  await manager.locator(`[data-extension-id="${packageId}"]`).click();
  const add = () => preview(manager, button(manager, '添加到项目'), '确认添加');
  const overview = await add(); await verifyDetails(overview); await shot('02-添加前查看素材与数值'); await finish(overview, '取消');
  assert.deepEqual(await fs.readFile(readerFile), beforeInstall);
  await finish(await add(), '确认添加');
  const added = await read(readerFile), installed = added.extensions?.installed.find(item => item.id === packageId); assert.ok(installed);
  const incomingMusic = installed.idMap[fixture.song.id], incomingIcon = installed.idMap[fixture.icon.id];
  assert.ok(incomingMusic && incomingIcon); assert.notEqual(incomingMusic, original.ui.menuMusicId);
  const check = (project: Project, music: boolean, icon: boolean) => {
    const expected = structuredClone(original.ui);
    if (music) { expected.menuMusicId = incomingMusic; expected.menuMusicFade = fixture.fade; }
    if (icon) { expected.continueIndicatorId = incomingIcon; expected.continueIndicatorWidth = fixture.width; }
    assert.deepEqual(project.ui, expected); assert.deepEqual(workData(project), workData(original));
    for (const [key, folderId] of Object.entries(original.contentBrowser?.assignments ?? {})) assert.equal(project.contentBrowser?.assignments[key], folderId);
    assert.equal(effectiveUiTheme(project.ui).menuMusicId, original.ui.menuMusicId);
  };
  check(added, false, false);
  for (const [id, source] of [[incomingMusic, fixture.song], [incomingIcon, fixture.icon]] as const) {
    const carried = asset(added, id);
    assert.match(carried.path, /^vns-extension-media\/[a-f0-9]{64}\.[a-z0-9]+$/);
    assert.equal(await digest(path.join(path.dirname(readerFile), carried.path)), sourceHashes.get(path.join(template, source.path)));
  }
  record('取消添加时作品文件逐字节不变；确认添加只带入经校验的素材，没有改基础主题、菜单、剧本或作品变量。');

  phase = '逐项采用并检查覆盖范围';
  const beforeUse = await fs.readFile(readerFile); await useTheme(manager, 'menuMusic', 'adopt', true); assert.deepEqual(await fs.readFile(readerFile), beforeUse);
  await useTheme(manager, 'menuMusic', 'adopt'); check(await read(readerFile), true, false);
  await useTheme(manager, 'continueIndicator', 'adopt'); const both = await read(readerFile); check(both, true, true);
  await shot('04-两项分别采用');
  evidence.base = { music: asset(both, both.ui.menuMusicId).name, fadeSeconds: both.ui.menuMusicFade, icon: asset(both, both.ui.continueIndicatorId).name, width: both.ui.continueIndicatorWidth };
  evidence.untouched = { shortcut: both.ui.menuShortcutPage, disabledPages: both.ui.disabledPages, schemeMusic: asset(both, effectiveUiTheme(both.ui).menuMusicId).name };
  record('只采用音乐时图标仍未设置；再采用图标，两项基础值生效，而接收方案指定的旧音乐仍优先。');

  phase = '关闭重开后逐项恢复并移除';
  await closeEditor(); await openEditor(readerFile, 'reader-profile', fixture.reader.name); check(await read(readerFile), true, true);
  manager = await openManager(); await button(manager, '本项目使用').click(); await manager.locator(`[data-extension-id="${packageId}"]`).click();
  await useTheme(manager, 'menuMusic', 'restore'); check(await read(readerFile), false, true); await shot('05-只恢复原标题音乐');
  await useTheme(manager, 'continueIndicator', 'restore'); const restored = await read(readerFile); check(restored, false, false);
  assert.equal(restored.ui.menuMusicFade, 0); assert.equal(Object.hasOwn(restored.ui, 'continueIndicatorId'), false); assert.equal(Object.hasOwn(restored.ui, 'continueIndicatorWidth'), false);
  record('同一作品关闭重开后仍能分别恢复：原标题音乐与显式零秒淡入先恢复，图标和宽度再回到从未设置，而不是写入伪默认值。');
  await openExtensionDisclosure(manager, '管理已添加的内容'); await finish(await preview(manager, button(manager, '移除扩展'), '确认移除'), '确认移除');
  const removed = await read(readerFile); check(removed, false, false); assert.deepEqual(removed.assets, original.assets); assert.deepEqual(removed.contentBrowser, original.contentBrowser); assert.equal(removed.extensions, original.extensions);
  for (const [file, expected] of sourceHashes) assert.equal(await digest(file), expected);
  record('移除后素材表回到接收作品原状；随附模板工程和源素材哈希前后一致。');
  await closeEditor(); assert.deepEqual(errors, []); phase = '完成';
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error); process.exitCode = 1;
  if (page && !page.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  try { await closeEditor(); } catch (error) { failure += '\n' + String(error); process.exitCode = 1; }
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  if (cleanup.errors.length) process.exitCode = 1;
  const report = { passed: !failure && !cleanup.errors.length, phase, failure, checks, errors, renderers: [...renderers], evidence, screenshots, cleanup };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ output, ...report }, null, 2));
}
