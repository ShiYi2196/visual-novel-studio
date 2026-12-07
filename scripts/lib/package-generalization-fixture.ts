import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ChildProcess } from 'node:child_process';
import type { MessageBoxOptions, OpenDialogOptions, SaveDialogOptions } from 'electron';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, type Project, type UiComponent } from '../../src/core/model';
import { createUiEventGraph } from '../../src/core/ui-logic';
import { parseProject, saveProject } from '../../src/desktop/project-store';
import { readSavedProjectSource } from './saved-project-data';
import { installedExecutable, launchDesktopFixture } from './desktop-fixture';
import { containedStoragePath, storageDigest, storageTreeHashes } from './extension-storage-fixture';

export const generalizationIds = {
  author: 'qa_package_generalization_author', recipient: 'qa_package_generalization_recipient',
  row: 'qa_generalization_row', title: 'qa_generalization_row_title', slider: 'qa_generalization_row_slider',
  readout: 'qa_generalization_row_readout', alpha: 'qa_generalization_row_alpha',
  referenceGraph: 'qa_generalization_reference_graph', animation: 'qa_generalization_reference_animation',
  image: 'qa_generalization_source_image', caption: 'qa_generalization_source_caption',
  recipientCaption: 'qa_generalization_recipient_caption', recipientImage: 'qa_generalization_recipient_image',
  recipientAlpha: 'qa_generalization_recipient_alpha', alternateAlpha: 'qa_generalization_alternate_alpha', incompatibleAlpha: 'qa_generalization_incompatible_alpha',
};
export const generalizationNames = {
  row: '通用设置行 · 来源', title: '通用设置行 · 标题', slider: '通用设置行 · 音量滑条', readout: '通用设置行 · 读数',
  prefab: '综合验收 · 可复用音量设置行', function: '综合验收 · 音量读数',
  alpha: '设置行透明度', recipientAlpha: '接收作品的透明度', alternateAlpha: '这个实例另一项透明度', incompatibleAlpha: '文字类型的透明度',
  image: '综合验收 · 来源图片', caption: '综合验收 · 来源对白文字', recipientCaption: '综合验收 · 作品自己的文字',
};
export const generalizationMetadata = {
  id: 'verification.package-generalization', name: '综合验收 · 设置行与独立行为', version: '1.0.0',
  author: '隔离验收作者', license: '本轮生成的布局、程序与图片，仅用于本机验收', description: '验证预制体、文本函数、直接行为和本地开发包。',
};
export type GeneralizationRun = { root: string; parent: string; output: string; scratch: string; scratchIdentity: { dev: number; ino: number } };
export type GeneralizationFingerprint = { file: string; sha256: string; modifiedMs: number; size: number };
export type GeneralizationProcessRecord = { role: string; pid?: number; exited: boolean; normalClose: boolean; fallback?: boolean; forced?: boolean; exitCode: number | null; signalCode: string | null };
export type GeneralizationEditor = { app: ElectronApplication; main: Page; process: ChildProcess; windowId: number; role: string; record: GeneralizationProcessRecord; logs: string[]; errors: string[] };
export type GeneralizationNativeCall = { kind: 'open' | 'save' | 'message'; owner: number | null; ownerUrl: string; title: string; message?: string; properties?: OpenDialogOptions['properties']; files?: string[]; canceled?: boolean; response?: number; held?: boolean };
type NativeProbe = { nextFiles: string[]; nextSaveFile: string; holdNext: boolean; held: boolean; release?: () => void; calls: GeneralizationNativeCall[]; restore: () => void };

async function ordinaryDirectory(directory: string) {
  const target = path.resolve(directory), info = await fs.lstat(target);
  assert.ok(info.isDirectory() && !info.isSymbolicLink(), '验收目录必须是普通目录：' + target);
  assert.equal((await fs.realpath(target)).toLowerCase(), target.toLowerCase(), '验收路径不能经过链接：' + target);
  return target;
}

export async function createPackageGeneralizationRun(root: string): Promise<GeneralizationRun> {
  const directory = await ordinaryDirectory(root), parent = path.join(directory, 'artifacts/package-generalization-2026-11-25/editor');
  await fs.mkdir(parent, { recursive: true }); await ordinaryDirectory(parent);
  const output = await fs.mkdtemp(path.join(parent, 'run-')); await ordinaryDirectory(output);
  assert.equal(path.dirname(output).toLowerCase(), parent.toLowerCase()); assert.match(path.relative(parent, output), /^run-[^\\/]+$/);
  const scratch = containedStoragePath(output, path.join(output, 'scratch'));
  await fs.mkdir(scratch); await ordinaryDirectory(scratch);
  const { dev, ino } = await fs.lstat(scratch);
  return { root: directory, parent, output, scratch, scratchIdentity: { dev, ino } };
}

export async function writeGeneralizationPicture(scratch: string, file: string, variant: 'source' | 'changed' | 'recipient') {
  const target = containedStoragePath(scratch, file); await ordinaryDirectory(path.dirname(target));
  const image = new PNG({ width: 64, height: 32 });
  const palette = { source: [[35, 125, 170], [39, 184, 130]], changed: [[220, 152, 46], [191, 74, 60]], recipient: [[107, 68, 160], [54, 51, 96]] }[variant];
  for (let row = 0; row < image.height; row++) for (let column = 0; column < image.width; column++) {
    const color = palette[column < image.width / 2 ? 0 : 1]; image.data.set([...color, 255], (row * image.width + column) * 4);
  }
  await fs.writeFile(target, PNG.sync.write(image)); return storageDigest(target);
}

function narrative(project: Project, text: string) {
  const passage = project.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage'); passage.lines[0].text = text;
  project.width = 1280; project.height = 720; project.playerDefaults = { fullscreen: false, windowSize: '1280x720', musicVolume: .42, soundVolume: .68 };
}

function authorProject() {
  const project = createProject('包通用化综合验收 · 独立作者工程'); project.id = generalizationIds.author;
  narrative(project, '源工程的示范剧情仅用于测试，不应随预制体进入接收作品。');
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' }, preferences: { layout: 'custom' }, say: { layout: 'custom', showQuickMenu: false } };
  project.variables.push({ id: generalizationIds.alpha, name: generalizationNames.alpha, type: 'number', initial: .85, persistent: false });
  const components: UiComponent[] = [
    { id: generalizationIds.row, name: generalizationNames.row, kind: 'panel', page: 'preferences', text: '', x: .07, y: .23, width: .86, height: .15, style: { background: '#24313a', opacity: .85 }, propertyControls: { opacity: { mode: 'follow', parameterId: generalizationIds.alpha } } },
    { id: generalizationIds.title, name: generalizationNames.title, parentId: generalizationIds.row, kind: 'text', page: 'preferences', text: '音乐', x: .03, y: .15, width: .23, height: .7, style: { fontSize: 28, textColor: '#ffffff' } },
    { id: generalizationIds.slider, name: generalizationNames.slider, parentId: generalizationIds.row, kind: 'preference', page: 'preferences', preference: 'musicVolume', text: '', x: .29, y: .15, width: .45, height: .7 },
    { id: generalizationIds.readout, name: generalizationNames.readout, parentId: generalizationIds.row, kind: 'text', page: 'preferences', text: '42%', x: .78, y: .15, width: .18, height: .7, style: { fontSize: 26, textColor: '#f6d68b' } },
    { id: 'qa_generalization_main_caption', name: '综合验收 · 作者标题', kind: 'text', page: 'main', text: '可复用设置行', x: .08, y: .12, width: .84, height: .16, style: { fontSize: 40, textColor: '#ffffff' } },
    { id: 'qa_generalization_start', kind: 'button', page: 'main', text: '开始游戏', action: 'start', x: .35, y: .43, width: .3, height: .12 },
    { id: 'qa_generalization_preferences', kind: 'button', page: 'main', text: '设置', action: 'preferences', x: .35, y: .6, width: .3, height: .12 },
    { id: generalizationIds.caption, name: generalizationNames.caption, kind: 'text', page: 'say', text: '发行版的共享页面文字', x: .12, y: .66, width: .76, height: .1, style: { fontSize: 26, textColor: '#ffffff' } },
    { id: 'qa_generalization_dialogue', name: '综合验收 · 当前对白', kind: 'text', page: 'say', text: '', binding: 'dialogue', x: .12, y: .81, width: .76, height: .15, style: { fontSize: 28, textColor: '#ffffff' } },
    { id: 'qa_generalization_source_picture', name: generalizationNames.image, kind: 'image', page: 'say', text: '', assetId: generalizationIds.image, x: .02, y: .67, width: .08, height: .12 },
  ];
  project.ui.components.push(...components);
  project.assets.push({ id: generalizationIds.image, name: generalizationNames.image, kind: 'image', category: 'ui', path: 'assets/source-picture.png', width: 64, height: 32 });
  const graph = createUiEventGraph(project, 'ui:preferences', '综合验收 · 引用保护'); graph.id = generalizationIds.referenceGraph;
  const changed = blueprintNodeDefaults('eventValueChanged'); changed.properties = { componentId: generalizationIds.slider, uiInstanceId: 'base' }; graph.nodes = [changed];
  const assignment = blueprintNodeDefaults('setUiProperty'); assignment.properties = { componentId: generalizationIds.readout, property: 'opacity', value: .9, writeMode: 'override' }; graph.nodes.push(assignment);
  connectBlueprintPins(graph, graph.nodes[0].id, 'exec', assignment.id, 'exec_in'); synchronizeBlueprintSignatures(project);
  project.ui.animations = [{ id: generalizationIds.animation, name: '综合验收 · 引用读数的透明度动画', pageId: 'ui:preferences', uiInstanceId: 'base', duration: .2,
    tracks: [{ id: 'qa_generalization_reference_track', componentId: generalizationIds.readout, property: 'opacity', keys: [{ id: 'qa_generalization_reference_key', time: 0, value: .9, easing: 'linear' }] }] }];
  return project;
}

function recipientProject(name = '包通用化综合验收 · 独立接收工程') {
  const project = createProject(name); project.id = generalizationIds.recipient;
  narrative(project, '接收作品自己的故事、参数和图片不能被包安装或预制体更新覆盖。');
  project.variables.push(
    { id: generalizationIds.recipientAlpha, name: generalizationNames.recipientAlpha, type: 'number', initial: .63, persistent: false },
    { id: generalizationIds.alternateAlpha, name: generalizationNames.alternateAlpha, type: 'number', initial: .42, persistent: false },
    { id: generalizationIds.incompatibleAlpha, name: generalizationNames.incompatibleAlpha, type: 'string', initial: '不能作为数值绑定', persistent: false },
  );
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
  project.ui.components.push(
    { id: generalizationIds.recipientCaption, name: generalizationNames.recipientCaption, kind: 'text', page: 'main', text: '作品自己保留的标题', x: .08, y: .18, width: .84, height: .16, style: { fontSize: 32, textColor: '#ffffff' } },
    { id: 'qa_generalization_recipient_start', kind: 'button', page: 'main', action: 'start', text: '开始游戏', x: .35, y: .48, width: .3, height: .12 },
    { id: 'qa_generalization_recipient_picture', kind: 'image', page: 'main', text: '', assetId: generalizationIds.recipientImage, x: .1, y: .7, width: .15, height: .1 },
  );
  project.assets.push({ id: generalizationIds.recipientImage, name: '综合验收 · 作品自己的图片', kind: 'image', category: 'ui', path: 'assets/recipient-picture.png', width: 64, height: 32 });
  return project;
}

export async function createPackageGeneralizationFixture(run: GeneralizationRun) {
  await ordinaryDirectory(run.scratch);
  const authorDirectory = containedStoragePath(run.scratch, path.join(run.scratch, 'author'));
  const recipientDirectory = containedStoragePath(run.scratch, path.join(run.scratch, 'recipient'));
  const sameIdDirectory = containedStoragePath(run.scratch, path.join(run.scratch, 'same-id-recipient'));
  const contentRoot = containedStoragePath(run.scratch, path.join(run.scratch, 'content-root'));
  const packages = containedStoragePath(run.scratch, path.join(run.scratch, 'packages'));
  const temporary = containedStoragePath(run.scratch, path.join(run.scratch, 'temp'));
  for (const directory of [authorDirectory, recipientDirectory, sameIdDirectory]) await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  for (const directory of [packages, temporary, path.join(contentRoot, 'extensions'), path.join(contentRoot, 'templates')]) await fs.mkdir(directory, { recursive: true });
  await writeGeneralizationPicture(run.scratch, path.join(authorDirectory, 'assets/source-picture.png'), 'source');
  await writeGeneralizationPicture(run.scratch, path.join(recipientDirectory, 'assets/recipient-picture.png'), 'recipient');
  await writeGeneralizationPicture(run.scratch, path.join(sameIdDirectory, 'assets/recipient-picture.png'), 'recipient');
  const authorFile = path.join(authorDirectory, 'project.vns.json'), recipientFile = path.join(recipientDirectory, 'project.vns.json'), sameIdFile = path.join(sameIdDirectory, 'project.vns.json');
  const author = (await saveProject(authorFile, authorProject())).project;
  const recipient = (await saveProject(recipientFile, recipientProject())).project;
  const sameId = (await saveProject(sameIdFile, recipientProject('包通用化综合验收 · 同编号的另一个文件'))).project;
  return { authorFile, recipientFile, sameIdFile, author, recipient, sameId, authorDirectory, recipientDirectory, contentRoot, packages, temporary,
    authorImage: path.join(authorDirectory, author.assets.find(asset => asset.id === generalizationIds.image)!.path),
    recipientImage: path.join(recipientDirectory, recipient.assets.find(asset => asset.id === generalizationIds.recipientImage)!.path) };
}

export async function generalizationFingerprints(root: string, files: readonly string[]): Promise<GeneralizationFingerprint[]> {
  return Promise.all([...new Set(files)].sort().map(async file => {
    const target = containedStoragePath(root, path.join(root, file)), info = await fs.lstat(target);
    assert.ok(info.isFile() && !info.isSymbolicLink()); assert.equal((await fs.realpath(target)).toLowerCase(), target.toLowerCase());
    return { file, sha256: await storageDigest(target), modifiedMs: info.mtimeMs, size: info.size };
  }));
}

export async function generalizationBuildIdentity(root: string, harness: readonly string[]) {
  const html = await fs.readFile(path.join(root, 'dist/index.html'), 'utf8');
  const build = await generalizationFingerprints(root, ['dist/index.html', 'dist-desktop/main.cjs', 'dist-desktop/preload.cjs',
    ...[...html.matchAll(/(?:src|href)="(\.\/assets\/[^"?#]+\.(?:js|css))"/g)].map(match => 'dist/' + match[1].slice(2))]);
  assert.ok(build.some(file => file.file.startsWith('dist/assets/') && file.file.endsWith('.js')), '请统一构建后再运行验收。');
  const sourceHashes = await storageTreeHashes(path.join(root, 'src'));
  const sources = await Promise.all(Object.entries(sourceHashes).map(async ([file, sha256]) => {
    const info = await fs.lstat(path.join(root, 'src', file)); return { file: 'src/' + file, sha256, modifiedMs: info.mtimeMs, size: info.size };
  }));
  const newestSource = sources.reduce((first, second) => first.modifiedMs > second.modifiedMs ? first : second), oldestBuild = Math.min(...build.map(file => file.modifiedMs));
  assert.ok(newestSource.modifiedMs <= oldestBuild, '源码晚于构建，请完成统一构建：' + newestSource.file);
  return { build, sources, harness: await generalizationFingerprints(root, harness), freshness: { sourceCount: sources.length, newestSource, oldestBuild } };
}

export async function readGeneralizationProject(run: GeneralizationRun, file: string) {
  return parseProject((await readSavedProjectSource(containedStoragePath(run.scratch, file), run.scratch)).value).project;
}

export async function launchGeneralizationEditor(run: GeneralizationRun, role: string, file: string, editors?: GeneralizationEditor[]): Promise<GeneralizationEditor> {
  assert.equal(installedExecutable, undefined, '综合验收仅运行源码开发版。'); assert.match(role, /^[a-z][a-z0-9-]*$/);
  const projectFile = containedStoragePath(run.scratch, file), profile = containedStoragePath(run.scratch, path.join(run.scratch, 'profiles', role));
  const app = await launchDesktopFixture({ root: run.root, profile, projectFile, devUrl: '', confirmClose: true });
  const child = app.process(), record: GeneralizationProcessRecord = { role, pid: child.pid, exited: false, normalClose: false, exitCode: null, signalCode: null };
  const logs: string[] = [], errors: string[] = [], watched = new WeakSet<Page>();
  child.stdout?.on('data', bytes => logs.push(String(bytes))); child.stderr?.on('data', bytes => logs.push(String(bytes)));
  child.once('exit', (exitCode, signalCode) => { record.exited = true; record.exitCode = exitCode; record.signalCode = signalCode; });
  const observe = (page: Page) => { if (watched.has(page)) return; watched.add(page); page.setDefaultTimeout(15_000); page.on('pageerror', error => errors.push(page.url() + ': ' + error.message)); };
  app.on('window', observe); const main = await app.firstWindow(); observe(main);
  const editor: GeneralizationEditor = { app, main, process: child, windowId: 0, role, record, logs, errors }; editors?.push(editor);
  try {
    await app.evaluate(({ app, BrowserWindow }, directory) => {
      Object.defineProperty(globalThis, '__name', { value: new Function('value', 'return value'), configurable: true }); app.setPath('temp', directory);
      const window = BrowserWindow.getAllWindows()[0];
      if (window.isMaximized()) window.unmaximize(); window.setContentSize(1600, 1000); window.webContents.setBackgroundThrottling(false);
    }, path.join(run.scratch, 'temp'));
    await expect(main.locator('.project-title strong')).toHaveText((await readGeneralizationProject(run, projectFile)).name, { timeout: 45_000 });
    const location = new URL(main.url()); assert.equal(location.protocol, 'file:'); location.hash = ''; assert.equal(path.resolve(fileURLToPath(location)), path.join(run.root, 'dist/index.html'));
    await main.evaluate('globalThis.__name = value => value');
    editor.windowId = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => !new URL(window.webContents.getURL()).hash)!.id);
    return editor;
  } catch (error) { await stopGeneralizationEditor(editor).catch(() => undefined); throw error; }
}

export async function installGeneralizationNativeProbe(editor: GeneralizationEditor, run: GeneralizationRun) {
  await editor.app.evaluate(({ BrowserWindow, dialog }, boundary) => {
    const open = dialog.showOpenDialog, save = dialog.showSaveDialog, message = dialog.showMessageBox;
    const probe: NativeProbe = { nextFiles: [], nextSaveFile: '', holdNext: false, held: false, calls: [], restore: () => undefined };
    (globalThis as typeof globalThis & { __packageGeneralizationNative: NativeProbe }).__packageGeneralizationNative = probe;
    const ownerOf = (parameters: unknown[]) => parameters[0] instanceof BrowserWindow ? parameters[0] : undefined;
    const allowed = (file: string) => file.toLowerCase().startsWith((boundary.scratch + boundary.separator).toLowerCase());
    dialog.showOpenDialog = (async (...parameters: unknown[]) => {
      const owner = ownerOf(parameters), options = parameters.at(-1) as OpenDialogOptions, files = probe.nextFiles, held = probe.holdNext;
      probe.nextFiles = []; probe.holdNext = false; if (!files.every(allowed)) throw new Error('选择目标不在本轮 scratch。');
      probe.calls.push({ kind: 'open', owner: owner?.id ?? null, ownerUrl: owner?.webContents.getURL() ?? '', title: options.title ?? '', properties: options.properties, files, canceled: !files.length, held });
      if (held) { probe.held = true; await new Promise<void>(resolve => { probe.release = resolve; }); probe.held = false; probe.release = undefined; }
      return { canceled: !files.length, filePaths: files };
    }) as typeof dialog.showOpenDialog;
    dialog.showSaveDialog = (async (...parameters: unknown[]) => {
      const owner = ownerOf(parameters), options = parameters.at(-1) as SaveDialogOptions, filePath = probe.nextSaveFile; probe.nextSaveFile = '';
      if (filePath && !allowed(filePath)) throw new Error('保存目标不在本轮 scratch。');
      probe.calls.push({ kind: 'save', owner: owner?.id ?? null, ownerUrl: owner?.webContents.getURL() ?? '', title: options.title ?? '', files: filePath ? [filePath] : [], canceled: !filePath });
      return { canceled: !filePath, filePath };
    }) as typeof dialog.showSaveDialog;
    dialog.showMessageBox = (async (...parameters: unknown[]) => {
      const owner = ownerOf(parameters), options = parameters.at(-1) as MessageBoxOptions, response = options.cancelId ?? 0;
      probe.calls.push({ kind: 'message', owner: owner?.id ?? null, ownerUrl: owner?.webContents.getURL() ?? '', title: options.title ?? '', message: options.message, response });
      return { response, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
    probe.restore = () => { probe.release?.(); dialog.showOpenDialog = open; dialog.showSaveDialog = save; dialog.showMessageBox = message; };
  }, { scratch: run.scratch, separator: path.sep });
}

export async function chooseGeneralizationFile(editor: GeneralizationEditor, run: GeneralizationRun, file?: string, options?: { save?: boolean; hold?: boolean }) {
  const selected = file ? containedStoragePath(run.scratch, file) : '';
  await editor.app.evaluate((_electron, next) => {
    const probe = (globalThis as typeof globalThis & { __packageGeneralizationNative: NativeProbe }).__packageGeneralizationNative;
    if (probe.held) throw new Error('前一个选择窗口尚未结束。');
    if (next.save) probe.nextSaveFile = next.file; else { probe.nextFiles = next.file ? [next.file] : []; probe.holdNext = next.hold; }
  }, { file: selected, save: !!options?.save, hold: !!options?.hold });
}

export async function generalizationNativeState(editor: GeneralizationEditor) {
  return editor.app.evaluate(() => { const probe = (globalThis as typeof globalThis & { __packageGeneralizationNative: NativeProbe }).__packageGeneralizationNative; return { calls: probe.calls, held: probe.held }; });
}

export async function releaseGeneralizationChooser(editor: GeneralizationEditor) {
  await editor.app.evaluate(() => (globalThis as typeof globalThis & { __packageGeneralizationNative: NativeProbe }).__packageGeneralizationNative.release?.());
}

export async function closeGeneralizationEditorNormally(editor: GeneralizationEditor) {
  assert.equal(editor.process.exitCode, null); assert.equal(editor.process.signalCode, null);
  const pages = editor.app.windows();
  assert.ok(pages.includes(editor.main) && !editor.main.isClosed());
  await editor.app.evaluate(({ BrowserWindow }, id) => { const window = BrowserWindow.fromId(id); if (!window) throw new Error('主窗口已不存在。'); setImmediate(() => window.close()); }, editor.windowId);
  await expect.poll(() => pages.every(page => page.isClosed()), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => editor.process.exitCode !== null || editor.process.signalCode !== null, { timeout: 30_000 }).toBe(true);
  editor.record.exited = true; editor.record.exitCode = editor.process.exitCode; editor.record.signalCode = editor.process.signalCode;
  assert.equal(editor.record.exitCode, 0, '本轮 Electron 必须正常退出，不能把兜底 destroy 算作验收通过。'); assert.equal(editor.record.signalCode, null); editor.record.normalClose = true;
}

export async function stopGeneralizationEditor(editor: GeneralizationEditor) {
  const exited = () => editor.process.exitCode !== null || editor.process.signalCode !== null;
  try {
    if (!exited()) {
      editor.record.fallback = true;
      await editor.app.evaluate(() => (globalThis as typeof globalThis & { __packageGeneralizationNative?: NativeProbe }).__packageGeneralizationNative?.restore()).catch(() => undefined);
      await editor.app.close(); await expect.poll(exited, { timeout: 15_000 }).toBe(true);
    }
  } catch (error) {
    if (!exited()) { editor.record.forced = true; editor.process.kill(); await expect.poll(exited, { timeout: 15_000 }).toBe(true); }
    throw error;
  } finally { editor.record.exited = exited(); editor.record.exitCode = editor.process.exitCode; editor.record.signalCode = editor.process.signalCode; }
}

export async function cleanPackageGeneralizationScratch(run: GeneralizationRun, editors: readonly GeneralizationEditor[]) {
  const result: { removed: string[]; absent: string[]; errors: string[] } = { removed: [], absent: [], errors: [] }; let verified = false;
  try {
    assert.ok(editors.every(editor => editor.process.exitCode !== null || editor.process.signalCode !== null), '自有 Electron 尚未退出，保留 scratch。');
    await ordinaryDirectory(run.root); await ordinaryDirectory(run.parent); await ordinaryDirectory(run.output);
    assert.equal(run.parent.toLowerCase(), path.join(run.root, 'artifacts/package-generalization-2026-11-25/editor').toLowerCase());
    assert.equal(path.dirname(run.output).toLowerCase(), run.parent.toLowerCase()); assert.match(path.relative(run.parent, run.output), /^run-[^\\/]+$/);
    const target = containedStoragePath(run.output, run.scratch); assert.equal(target.toLowerCase(), path.join(run.output, 'scratch').toLowerCase());
    const verifyIdentity = async () => {
      await ordinaryDirectory(target);
      const { dev, ino } = await fs.lstat(target);
      assert.deepEqual({ dev, ino }, run.scratchIdentity, 'scratch 不是本次验收创建的目录。');
    };
    await verifyIdentity(); verified = true;
    const visit = async (directory: string) => {
      for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        const file = containedStoragePath(target, path.join(directory, entry.name)); assert.ok(!entry.isSymbolicLink(), 'scratch 出现链接，停止清理并保留：' + file);
        if (entry.isDirectory()) { await ordinaryDirectory(file); await visit(file); } else assert.ok(entry.isFile(), 'scratch 出现非常规文件，停止清理并保留：' + file);
      }
    };
    await visit(target); await verifyIdentity(); await fs.rm(target, { recursive: true, force: false, maxRetries: 0 }); await assert.rejects(fs.lstat(target), { code: 'ENOENT' }); result.removed.push(target);
  } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !verified) result.absent.push(run.scratch); else result.errors.push(String(error)); }
  await fs.writeFile(path.join(run.output, 'cleanup.json'), JSON.stringify(result, null, 2)); return result;
}
