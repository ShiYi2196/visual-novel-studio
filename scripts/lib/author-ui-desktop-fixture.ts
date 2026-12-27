import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test';
import type { BrowserWindow } from 'electron';
import { createProject, type Project } from '../../src/core/model';
import { saveProject } from '../../src/desktop/project-store';

const require = createRequire(import.meta.url);
export type AuthorUiTheme = 'codexDark' | 'codexLight';
export type AuthorUiWindow = { theme: AuthorUiTheme; width: number; height: number; scale: number };
export type AuthorUiFixture = {
  project: Project;
  projectFile: string;
  fixtureDirectory: string;
  profile: string;
  content: string;
};
export type AuthorUiPrepare = (fixture: AuthorUiFixture) => Project | void | Promise<Project | void>;
export type AuthorUiShot = (name: string, target?: Page) => Promise<void>;
export type AuthorUiSuiteContext = AuthorUiFixture & { app: ElectronApplication };
export type AuthorUiSuite = (page: Page, shot: AuthorUiShot, fixture: AuthorUiSuiteContext) => Promise<void>;
export type AuthorUiProcess = {
  pid?: number;
  electronPid?: number;
  mainWindowId?: number;
  normalCloseRequested: boolean;
  closeObserved: boolean;
  fallback: boolean;
  exitCode?: number | null;
  signal?: NodeJS.Signals | null;
};

export const errorDetail = (error: unknown) => error instanceof Error ? error.stack ?? error.message : String(error);

const samePath = (first: string, second: string) => process.platform === 'win32' ? first.toLowerCase() === second.toLowerCase() : first === second;
const isInside = (parent: string, child: string) => {
  const relative = path.relative(parent, child);
  return !!relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

export async function createAuthorUiRun(root: string) {
  assert.ok(samePath(await fs.realpath(process.cwd()), root), '从编辑器目录启动验收。');
  let parent = root;
  for (const segment of ['artifacts', 'author-ui-2026-11-28', 'editor']) {
    const directory = path.join(parent, segment);
    await fs.mkdir(directory).catch(error => { if (error.code !== 'EEXIST') throw error; });
    assert.ok(samePath(await fs.realpath(directory), directory), `证据路径不得经过重解析点：${directory}`);
    parent = directory;
  }
  return fs.mkdtemp(path.join(parent, 'run-'));
}

export async function saveAuthorUiFixture(output: string, label: string, prepare: AuthorUiPrepare | undefined) {
  const fixtureDirectory = path.join(output, 'fixture');
  const profile = path.join(output, 'profile');
  const content = path.join(profile, 'content');
  const projectFile = path.join(fixtureDirectory, 'project.vns.json');
  const project = createProject(`编辑器 UI 验收 · ${label}`);
  const firstPassage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(firstPassage?.lines[0]);
  firstPassage.lines[0].text = '灯塔照亮了入港的航道。';
  await Promise.all([fixtureDirectory, content, path.join(profile, 'documents'), path.join(profile, 'temp')].map(directory => fs.mkdir(directory, { recursive: true })));
  const fixture = { project, projectFile, fixtureDirectory, profile, content };
  const prepared = await prepare?.(fixture);
  fixture.project = (await saveProject(projectFile, prepared ?? project)).project;
  return fixture;
}

export async function launchAuthorUiElectron(root: string, fixture: AuthorUiFixture, display: AuthorUiWindow, record: AuthorUiProcess) {
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] =>
    entry[1] !== undefined && !/^(?:VNS_|ELECTRON_)/i.test(entry[0])));
  const temp = path.join(fixture.profile, 'temp');
  const dependency = path.dirname(require.resolve('electron/package.json'));
  const executable = (await fs.readFile(path.join(dependency, 'path.txt'), 'utf8')).trim();
  assert.ok(executable && isInside(path.join(dependency, 'dist'), path.resolve(dependency, 'dist', executable)), '未找到本机开发版 Electron 依赖。');
  const app = await electron.launch({
    executablePath: path.join(dependency, 'dist', executable),
    cwd: root,
    artifactsDir: temp,
    args: [`--user-data-dir=${fixture.profile}`, `--force-device-scale-factor=${display.scale}`, root],
    env: {
      ...env, TEMP: temp, TMP: temp, TMPDIR: temp,
      ...(process.env.VNS_GODOT_EXE ? { VNS_GODOT_EXE: process.env.VNS_GODOT_EXE } : {}),
      VNS_USER_DATA: fixture.profile, VNS_TEST_ROOT: fixture.fixtureDirectory, VNS_CONTENT_ROOT: fixture.content,
      VNS_PROJECT_PATH: fixture.projectFile, VNS_SKIP_PROJECT_HUB: '1', VNS_TEST_DISCARD_ON_CLOSE: '1',
    },
    timeout: 60_000,
  });
  const child = app.process();
  record.pid = child.pid;
  child.once('close', (code, signal) => Object.assign(record, { closeObserved: true, exitCode: code, signal }));
  await app.context().addInitScript('globalThis.__name ??= value => value');
  return app;
}

function verifyRenderer(root: string, page: Page, allowSecondary = false) {
  const url = new URL(page.url());
  assert.equal(url.protocol, 'file:', '只允许已构建的开发版渲染页。');
  assert.ok(samePath(path.resolve(fileURLToPath(url)), path.join(root, 'dist', 'index.html')), `窗口未加载本轮开发构建：${url.href}`);
  assert.ok(allowSecondary || !url.hash, '发现的不是主编辑器窗口。');
}

export async function readyAuthorUiWindow(app: ElectronApplication, page: Page, root: string, fixture: AuthorUiFixture, display: AuthorUiWindow, record: AuthorUiProcess) {
  page.setDefaultTimeout(12_000);
  await page.waitForURL(url => url.protocol === 'file:' && !url.hash && samePath(path.resolve(fileURLToPath(url)), path.join(root, 'dist', 'index.html')), { timeout: 30_000 });
  await page.waitForLoadState('domcontentloaded');
  const handle = await app.browserWindow(page);
  const mainWindowId = await handle.evaluate((window: BrowserWindow) => window.id).finally(() => handle.dispose());
  record.mainWindowId = mainWindowId;
  const native = await app.evaluate(({ app, BrowserWindow, screen }, options) => {
    const window = BrowserWindow.fromId(options.nativeId);
    if (!window) throw new Error('未找到主编辑器窗口。');
    app.setPath('documents', options.documents);
    app.setPath('temp', options.temp);
    if (window.isMaximized()) window.unmaximize();
    window.setContentSize(options.width, options.height);
    window.webContents.setZoomFactor(1);
    window.webContents.setBackgroundThrottling(false);
    return { pid: process.pid, packaged: app.isPackaged, appPath: app.getAppPath(), profile: app.getPath('userData'), documents: app.getPath('documents'), scaleFlag: app.commandLine.getSwitchValue('force-device-scale-factor'), displayScale: screen.getDisplayMatching(window.getBounds()).scaleFactor, version: app.getVersion(), electronVersion: process.versions.electron };
  }, { nativeId: mainWindowId, documents: path.join(fixture.profile, 'documents'), temp: path.join(fixture.profile, 'temp'),
    width: display.width, height: display.height });
  assert.equal(native.packaged, false, '只验收开发版。');
  assert.ok(samePath(native.profile, fixture.profile) && samePath(native.appPath, root) && samePath(native.documents, path.join(fixture.profile, 'documents')), 'Electron 隔离位置异常。');
  assert.equal(Number(native.scaleFlag), display.scale);
  record.electronPid = native.pid;
  const verifyProject = async () => {
    verifyRenderer(root, page);
    await expect.poll(() => page.evaluate(() => Boolean(window.studio)), { timeout: 45_000 }).toBe(true);
    await expect(page.locator('.project-title strong')).toHaveText(fixture.project.name, { timeout: 45_000 });
    assert.ok(samePath(await page.locator('.project-title').getAttribute('title') ?? '', fixture.projectFile), '窗口未打开已保存的隔离夹具。');
  };
  await verifyProject();
  if (display.theme !== 'codexDark') {
    await page.evaluate(theme => localStorage.setItem('vns:editor-theme', theme), display.theme);
  }
  await page.reload({ waitUntil: 'domcontentloaded' });
  await verifyProject();
  await expect(page.locator('html')).toHaveAttribute('data-editor-theme', display.theme);
  await expect(page.locator('html')).toHaveAttribute('data-editor-light', String(display.theme !== 'codexDark'));
  const contentSize = () => app.evaluate(({ BrowserWindow }, nativeId) => BrowserWindow.fromId(nativeId)?.getContentSize(), mainWindowId);
  const tolerance = 1;
  const matches = (size: number[] | undefined) => size && Math.abs(size[0] - display.width) <= tolerance && Math.abs(size[1] - display.height) <= tolerance;
  if (!matches(await contentSize())) {
    await app.evaluate(({ BrowserWindow }, { nativeId, width, height }) => {
      const editor = BrowserWindow.fromId(nativeId)!;
      if (editor.isMinimized()) editor.restore();
      if (editor.isMaximized()) editor.unmaximize();
      editor.setContentSize(width, height);
    }, { nativeId: mainWindowId, width: display.width, height: display.height });
  }
  await expect.poll(async () => {
    const size = await contentSize();
    return matches(size) ? '尺寸符合' : size;
  }, { message: `隔离编辑器客户区应为 ${display.width} × ${display.height}` }).toBe('尺寸符合');
  await expect.poll(() => page.evaluate(() => window.devicePixelRatio)).toBeCloseTo(display.scale, 2);
  return native;
}

export async function closeAuthorUiElectron(app: ElectronApplication, record: AuthorUiProcess) {
  const child = app.process();
  try {
    assert.ok(!record.closeObserved && child.exitCode === null && child.signalCode === null, 'Electron 在主窗口正常关闭之前已结束。');
    const scheduled = await app.evaluate(({ BrowserWindow }, nativeId) => {
      const window = nativeId === undefined ? BrowserWindow.getAllWindows()[0] : BrowserWindow.fromId(nativeId);
      if (!window || window.isDestroyed()) return false;
      setTimeout(() => window.close(), 100);
      return true;
    }, record.mainWindowId);
    record.normalCloseRequested = scheduled;
    assert.ok(scheduled, '不能通过正常方式关闭主窗口。');
    await expect.poll(() => record.closeObserved, { timeout: 15_000 }).toBe(true);
    assert.equal(record.exitCode, 0, `Electron 退出码：${record.exitCode}。`);
    assert.equal(record.signal, null);
  } finally {
    if (!record.closeObserved) {
      record.fallback = true;
      await app.close().catch(() => undefined);
      await expect.poll(() => record.closeObserved, { timeout: 15_000 }).toBe(true);
    }
  }
}

export async function measureAuthorUiViewport(app: ElectronApplication, page: Page) {
  const browserWindow = await app.browserWindow(page);
  const id = await browserWindow.evaluate((window: BrowserWindow) => window.id).finally(() => browserWindow.dispose());
  const bounds = await app.evaluate(({ BrowserWindow, screen }, id) => {
    const window = BrowserWindow.fromId(id);
    if (!window) throw new Error('窗口已关闭，无法核对 Electron 可视范围。');
    const outer = window.getBounds(), content = window.getContentBounds();
    const display = screen.getDisplayMatching(outer);
    const area = display.workArea;
    const visibleContent = { width: Math.max(0, Math.min(content.x + content.width, area.x + area.width) - Math.max(content.x, area.x)), height: Math.max(0, Math.min(content.y + content.height, area.y + area.height) - Math.max(content.y, area.y)) };
    return { outer, content, zoom: window.webContents.getZoomFactor(), visibleContent, display: { scale: display.scaleFactor, workArea: area } };
  }, id);
  const renderer = await page.evaluate(() => {
    const viewport = { width: innerWidth, height: innerHeight };
    const selectors = { header: '.app-header', tabs: '.view-tabs', workspace: '.main-workspace', editor: '.workspace-editor', directory: '.story-directory', dock: '.performance-dock', story: '.story-author-editor, .story-flow-editor', flow: '.unified-flow-workspace', blueprint: '.performance-workspace', ui: '.ui-workspace', resources: '.content-browser', characters: '.character-library', parameters: '.parameter-sets-workspace', dialog: 'dialog[open], [role="dialog"]' };
    const rect = (selector: string) => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element?.getClientRects().length || getComputedStyle(element).visibility !== 'visible') return undefined;
      const box = element.getBoundingClientRect();
      let left = Math.max(0, box.left), top = Math.max(0, box.top), right = Math.min(box.right, viewport.width), bottom = Math.min(box.bottom, viewport.height);
      for (let ancestor = element.parentElement; ancestor && ancestor !== document.documentElement; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor), clip = ancestor.getBoundingClientRect();
        if (/^(?:hidden|clip|auto|scroll)$/.test(style.overflowX)) { left = Math.max(left, clip.left + ancestor.clientLeft); right = Math.min(right, clip.left + ancestor.clientLeft + ancestor.clientWidth); }
        if (/^(?:hidden|clip|auto|scroll)$/.test(style.overflowY)) { top = Math.max(top, clip.top + ancestor.clientTop); bottom = Math.min(bottom, clip.top + ancestor.clientTop + ancestor.clientHeight); }
      }
      return { width: box.width, height: box.height, left: box.left, top: box.top, visibleWidth: Math.max(0, right - left), visibleHeight: Math.max(0, bottom - top), scrollWidth: element.scrollWidth, scrollHeight: element.scrollHeight, clientWidth: element.clientWidth, clientHeight: element.clientHeight };
    };
    return { viewport, devicePixelRatio, visualViewport: visualViewport ? { width: visualViewport.width, height: visualViewport.height, scale: visualViewport.scale } : undefined, documentWidth: document.documentElement.scrollWidth, documentHeight: document.documentElement.scrollHeight, theme: document.documentElement.dataset.editorTheme, light: document.documentElement.dataset.editorLight, workspaces: Array.from(document.querySelectorAll<HTMLElement>('[data-workspace-tab].active'), tab => tab.dataset.workspaceTab), panes: Object.fromEntries(Object.entries(selectors).map(([name, selector]) => [name, rect(selector)])) };
  });
  return { bounds, renderer };
}

export async function captureAuthorUiPage(app: ElectronApplication, page: Page, main: Page, root: string, fixture: AuthorUiFixture) {
  assert.ok(app.windows().includes(page) && app.windows().includes(main), '只截取本轮 Electron 进程中的窗口。');
  verifyRenderer(root, main);
  verifyRenderer(root, page, true);
  const projectPath = await main.evaluate(async () => (await window.studio?.getInitial())?.path);
  assert.ok(projectPath && path.isAbsolute(projectPath) && isInside(fixture.fixtureDirectory, projectPath) && isInside(fixture.fixtureDirectory, await fs.realpath(projectPath)), '未确认当前窗口为隔离项目，不捕获屏幕。');
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('窗口未按时完成绘制。')), 8000);
    void document.fonts.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timeout); resolve(); })));
  }));
  const geometry = await measureAuthorUiViewport(app, page);
  const handle = await app.browserWindow(page);
  const data = await handle.evaluate(async (window: BrowserWindow, url) => {
    if (window.webContents.getURL() !== url) throw new Error('窗口地址在截图前已改变。');
    return (await window.webContents.capturePage()).toPNG().toString('base64');
  }, page.url()).finally(() => handle.dispose());
  const png = Buffer.from(data, 'base64');
  assert.ok(png.length > 24 && png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), '真实窗口截图为空或不是 PNG。');
  return { png, evidence: { url: page.url(), pixels: { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }, ...geometry } };
}
