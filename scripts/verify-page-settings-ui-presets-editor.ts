import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { type Project } from '../src/core/model';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { closeAuthorUiElectron, errorDetail, type AuthorUiProcess } from './lib/author-ui-desktop-fixture';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { plainDirectory, readPlain, samePath } from './lib/game-template-files';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { blankSystemPrefabsAcceptance } from './lib/page-presets-blank-creation';
import { pageCancelGlobalAcceptance } from './lib/page-cancel-global-acceptance';
import { pageSettingsAcceptance } from './lib/page-settings-acceptance';
import { pagePresetsNavigationAcceptance } from './lib/page-presets-navigation-acceptance';
import { uiAnimationPresetPreviewAcceptance } from './lib/ui-animation-preset-preview-acceptance';
import { uiAnimationPresetsAcceptance } from './lib/ui-animation-presets-acceptance';
import { uiClickStepsAcceptance } from './lib/ui-click-steps-acceptance';
import { uiInteractionCompositionAcceptance } from './lib/ui-interaction-composition-acceptance';
import { uiPopupResultsAcceptance } from './lib/ui-popup-results-acceptance';
import { uiValueSourcesAcceptance } from './lib/ui-value-sources-acceptance';
import type { PagePresetsDesktopContext, PagePresetsDesktopModule, PagePresetsFixture, PagePresetsTheme } from './lib/page-presets-desktop-context';

const modules = {
  'page-settings': pageSettingsAcceptance,
  'page-settings-navigation': pagePresetsNavigationAcceptance,
  'page-cancel-global': pageCancelGlobalAcceptance,
  'blank-system-prefabs': blankSystemPrefabsAcceptance,
  'animation-presets': uiAnimationPresetsAcceptance,
  'animation-preset-preview': uiAnimationPresetPreviewAcceptance,
  'popup-results': uiPopupResultsAcceptance,
  'click-steps': uiClickStepsAcceptance,
  'value-sources': uiValueSourcesAcceptance,
  'interaction-composition': uiInteractionCompositionAcceptance,
} satisfies Record<string, PagePresetsDesktopModule>;
type Case = keyof typeof modules;
const names = Object.keys(modules) as Case[];
const requested = process.argv.slice(2) as Case[];
assert.ok(requested.every(id => names.includes(id)) && new Set(requested).size === requested.length, `可选桌面专项：${names.join(' ')}`);
const cases = requested.length ? requested : names;
assert.ok(!installedExecutable, '界面预设验收必须使用当前开发构建，不运行安装版。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
await plainDirectory(root);
assert.ok(samePath(root, await fs.realpath('.')), '请从编辑器目录启动验收。');
const appdata = process.env.APPDATA;
const localTemplates = ['aihong', 'builtin-hungry-lamb'].map(name => ({ name, directory: appdata && path.join(appdata, 'visual-novel-studio', 'templates', name) }));
let parent = root;
for (const part of ['artifacts', 'page-settings-and-ui-presets-2026-11-29', 'editor']) {
  parent = path.join(parent, part);
  await fs.mkdir(parent).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
  await plainDirectory(parent);
}
const output = await fs.mkdtemp(path.join(parent, 'run-'));
await plainDirectory(output);

const buildHashes = async () => {
  const source = path.join(root, 'dist');
  const assets = path.join(source, 'assets');
  await plainDirectory(assets);
  const names = (await fs.readdir(assets)).filter(name => /\.(?:js|css)$/i.test(name)).sort();
  assert.ok(names.some(name => /^index-.*\.js$/i.test(name)), '缺少已构建的编辑器入口。');
  const files = ['dist/index.html', 'dist-desktop/main.cjs', 'dist-desktop/preload.cjs', ...names.map(name => 'dist/assets/' + name)];
  return Promise.all(files.map(async file => {
    const bytes = await readPlain(root, file);
    return { file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }));
};
const write = (file: string, value: unknown) => fs.writeFile(file, JSON.stringify(value, null, 2) + '\n');
const inside = (parent: string, child: string) => {
  const relative = path.relative(parent, child);
  return Boolean(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
};
const button = (scope: Page | Locator, label: string) => scope.getByRole('button', { name: label, exact: true });
const safeName = (name: string) => Boolean(name && !/[<>:"/\\|?*\x00-\x1f]|[ .]$/u.test(name) && !name.includes('..') && !/^(?:CON|PRN|AUX|NUL|(?:COM|LPT)[1-9])(?:\.|$)/iu.test(name));
const templateFingerprints = () => Promise.all(localTemplates.map(async ({ name, directory }) => {
  if (!directory || !path.isAbsolute(directory) || /^[/\\]{2}/u.test(directory)) return { name, status: '未提供本机 APPDATA 绝对路径' };
  const file = path.join(directory, 'project.vns.json');
  try {
    const bytes = await readPlain(directory, 'project.vns.json', 32 * 1024 * 1024);
    return { name, file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { name, file, status: '本机模板不存在' };
    throw error;
  }
}));

async function run(id: Case) {
  const module: PagePresetsDesktopModule = modules[id];
  const own = path.join(output, id), scratch = path.join(own, 'scratch');
  const fixtureDirectory = path.join(scratch, 'fixture'), profile = path.join(scratch, 'profile'), temp = path.join(scratch, 'temp');
  const content = path.join(scratch, 'content'), name = `页面与界面预设专项 ${id}`;
  const projectFile = path.join(fixtureDirectory, name, 'project.vns.json');
  const fixture = { root, fixtureDirectory, projectFile, name } satisfies PagePresetsFixture;
  await fs.mkdir(own);
  await plainDirectory(own);

  const isolation = { APPDATA: path.join(scratch, 'roaming'), LOCALAPPDATA: path.join(scratch, 'local'), TEMP: temp, TMP: temp, TMPDIR: temp, TEMPDIR: temp,
    VNS_CONTENT_ROOT: content, VNS_TEST_ROOT: fixtureDirectory, VNS_TEST_TEMP_ROOT: temp, RENPY_PATH_TO_SAVES: path.join(scratch, 'saves') };
  const keys = new Set([...Object.keys(isolation), ...Object.keys(process.env).filter(key => /^(?:VNS_|ELECTRON_)/i.test(key))]);
  const previous = new Map([...keys].map(key => [key, process.env[key]]));
  let app: ElectronApplication | undefined, page: Page | undefined, phase = '建立隔离夹具', activeFile = projectFile;
  let initial: Project | undefined;
  const processes: AuthorUiProcess[] = [], rendererErrors = new Set<string>();
  const checks: { name: string; milliseconds: number }[] = [], screenshots: { file: string; renderer: string; theme?: string; viewport: number[]; pixels: number[] }[] = [];
  const evidence: Record<string, unknown> = {}, geometry: Record<string, unknown> = {};
  const report: Record<string, unknown> = { id, status: 'running', checks, screenshots, processes, evidence, geometry };
  const editor = () => { assert.ok(page && !page.isClosed(), '隔离 Electron 主窗口不可用。'); return page; };
  const electron = () => { assert.ok(app, '隔离 Electron 主进程不可用。'); return app; };
  const panel = () => editor().locator('.ui-inspector-shell .inspector-scroll:visible');
  const divider = () => editor().getByRole('separator', { name: '调整右侧面板宽度', exact: true });
  const saveState = () => editor().locator('.workbench-save-state');
  const projectSave = () => button(editor(), '保存工程');

  async function waitForSaved() {
    await expect(saveState()).toHaveText('已保存');
    await expect(saveState()).toHaveAttribute('data-unsaved', 'false');
    await expect(projectSave()).toBeEnabled();
  }

  async function rendererPath(target: Page) {
    const url = new URL(target.url());
    assert.equal(url.protocol, 'file:', '只允许已构建的本地编辑器窗口。');
    assert.ok(samePath(path.join(root, 'dist/index.html'), fileURLToPath(url)), '窗口未加载本轮开发构建。');
    return url;
  }

  async function verifyProject(expected: Project) {
    await expect(editor().locator('.project-title strong')).toHaveText(expected.name, { timeout: 45_000 });
    await expect(editor().locator('.project-title')).toHaveAttribute('title', activeFile);
    assert.ok(inside(fixtureDirectory, activeFile) && samePath(await fs.realpath(activeFile), activeFile), '作品必须是隔离目录内的普通文件。');
  }

  async function settle(target = editor()) {
    await target.evaluate(() => new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('隔离窗口没有完成两帧绘制。')), 6000);
      void document.fonts.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); resolve(); })));
    }));
  }

  async function resize(width: number) {
    const handle = await electron().browserWindow(editor());
    await handle.evaluate((native, width) => {
      if (native.isMinimized()) native.restore();
      if (native.isMaximized()) native.unmaximize();
      native.setContentSize(width, 900);
      native.webContents.setZoomFactor(1);
      native.webContents.setBackgroundThrottling(false);
    }, width).finally(() => handle.dispose());
    await expect.poll(() => editor().evaluate(target => Math.abs(innerWidth - target), width)).toBeLessThanOrEqual(2);
    await settle();
  }

  async function read(file = activeFile) {
    assert.ok(path.isAbsolute(file) && inside(fixtureDirectory, file), '只读取本轮隔离作品。');
    const bytes = await readPlain(fixtureDirectory, path.relative(fixtureDirectory, file), 32 * 1024 * 1024);
    return parseProject(JSON.parse(bytes.toString('utf8'))).project;
  }

  async function launch(expected?: Project) {
    await plainDirectory(profile);
    app = await launchDesktopFixture({ root, projectFile: expected ? activeFile : undefined, profile, devUrl: '', projectHub: !expected });
    const child = app.process(), record: AuthorUiProcess = { pid: child.pid, closeObserved: false, normalCloseRequested: false, fallback: false };
    processes.push(record);
    child.once('close', (exitCode, signal) => Object.assign(record, { closeObserved: true, exitCode, signal }));
    app.context().on('weberror', event => rendererErrors.add(event.error().message));
    app.context().on('console', event => { if (event.type() === 'error') rendererErrors.add(event.text()); });
    await app.context().addInitScript('globalThis.__name ??= value => value');
    page = await app.firstWindow();
    page.setDefaultTimeout(15_000);
    await page.waitForURL(url => url.protocol === 'file:' && !url.hash && samePath(path.join(root, 'dist/index.html'), fileURLToPath(url)), { waitUntil: 'domcontentloaded', timeout: 30_000 });
    assert.equal((await rendererPath(page)).hash, '', '主窗口不可为独立预览或资源窗口。');
    await page.evaluate('globalThis.__name ??= value => value');
    const native = await app.browserWindow(page);
    record.mainWindowId = await native.evaluate(window => window.id).finally(() => native.dispose());
    const isolation = await app.evaluate(({ app }, locations) => {
      app.setPath('temp', locations.temp);
      app.setPath('crashDumps', locations.dumps);
      return { pid: process.pid, packaged: app.isPackaged, root: app.getAppPath(), profile: app.getPath('userData'), documents: app.getPath('documents'), temp: app.getPath('temp') };
    }, { temp, dumps: path.join(scratch, 'dumps') });
    record.electronPid = isolation.pid;
    assert.ok(!isolation.packaged && samePath(isolation.root, root) && samePath(isolation.profile, profile) && samePath(isolation.documents, path.join(profile, 'documents')) && samePath(isolation.temp, temp));
    if (expected) await verifyProject(expected);
    else await expect(page.getByRole('main', { name: '项目窗口', exact: true })).toBeVisible({ timeout: 45_000 });
    for (const error of await page.pageErrors()) rendererErrors.add(error.message);
    for (const message of await page.consoleMessages()) if (message.type() === 'error') rendererErrors.add(message.text());
    await resize(1440);
  }

  async function close() {
    if (!app) return;
    const record = processes.at(-1)!;
    try { await closeAuthorUiElectron(app, record); }
    finally { if (record.closeObserved) { app = undefined; page = undefined; } }
  }

  async function check(name: string, action: () => Promise<void>) {
    phase = name;
    const start = Date.now();
    await action();
    checks.push({ name, milliseconds: Date.now() - start });
    console.log(`[${id}] ${name}`);
  }

  async function capture(name: string, target: Page | Locator = editor(), inspect?: (png: Buffer) => void) {
    assert.ok(safeName(name) && !screenshots.some(shot => shot.file === name + '.png'), '截图名必须是本专项内唯一的文件名。');
    const owner = 'page' in target ? target.page() : target;
    assert.ok(electron().windows().includes(owner) && electron().windows().includes(editor()), '只截取本轮独立开发 Electron。');
    await rendererPath(editor());
    const url = await rendererPath(owner);
    const displayed = editor().locator('.project-title');
    if (await displayed.count()) {
      const location = await displayed.getAttribute('title');
      assert.ok(location && path.isAbsolute(location) && inside(fixtureDirectory, location) && samePath(location, await fs.realpath(location)), '当前作品不在本轮夹具中。');
    } else {
      assert.ok(!module.fixture && owner === editor());
      await expect(owner.getByRole('main', { name: '项目窗口', exact: true })).toBeVisible();
    }
    await settle(owner);
    let png: Buffer;
    if ('page' in target) {
      png = await target.screenshot({ caret: 'hide', scale: 'css' });
    } else {
      const native = await electron().browserWindow(owner);
      const data = await native.evaluate(async window => (await window.webContents.capturePage()).toPNG().toString('base64')).finally(() => native.dispose());
      png = Buffer.from(data, 'base64');
    }
    assert.ok(png.length > 24 && png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')));
    const layout = await owner.evaluate(() => ({ theme: document.documentElement.dataset.editorTheme, viewport: [innerWidth, innerHeight] }));
    const file = name + '.png';
    await fs.writeFile(path.join(own, file), png, { flag: 'wx' });
    screenshots.push({ file, renderer: url.href, ...layout, pixels: [png.readUInt32BE(16), png.readUInt32BE(20)] });
    inspect?.(png);
  }

  async function design(pageId?: string) {
    await editor().locator('[data-workspace-tab="ui"]').click();
    const mode = editor().getByLabel('界面编辑模式', { exact: true });
    await button(mode, '设计').click();
    const choices = editor().getByLabel('设计页面', { exact: true });
    await expect(choices).toBeVisible();
    if (pageId !== undefined) await choices.selectOption(pageId.startsWith('ui:') ? pageId.slice(3) : pageId);
    await expect(panel()).toBeVisible();
  }

  async function selectObject(id: string) {
    const tree = editor().getByRole('tree', { name: '界面对象树', exact: true });
    const row = tree.getByRole('treeitem').and(tree.locator(`[data-hierarchy-id="${id.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"]`));
    await row.locator('.ui-hierarchy-caption').click();
    await expect(row).toHaveAttribute('aria-selected', 'true');
    const settings = editor().locator('.ui-inspector').getByRole('tab').filter({ hasText: /^(对象设置|组件设置)$/u });
    if (await settings.count() === 1 && await settings.getAttribute('aria-selected') !== 'true') await settings.click();
  }

  async function setTheme(theme: PagePresetsTheme) {
    await button(editor(), '作品设置').click();
    const settings = editor().getByRole('dialog', { name: '作品设置', exact: true });
    await button(settings, '编辑器外观').click();
    const label = theme === 'codexDark' ? /^深色/u : /^浅色/u;
    const option = settings.getByRole('group', { name: '编辑器配色', exact: true }).getByRole('button', { name: label });
    await option.click();
    await expect(option).toHaveAttribute('aria-pressed', 'true');
    await expect(editor().locator('html')).toHaveAttribute('data-editor-theme', theme);
    await button(settings, '关闭作品设置').click();
    await settle();
  }

  async function narrowTo199(target = panel()) {
    const handle = divider();
    for (let step = 0; step < 12 && Number(await handle.getAttribute('aria-valuenow')) > 15; step++) await handle.press('ArrowRight');
    await expect(handle).toHaveAttribute('aria-valuenow', '15');
    let low = 1150, high = 1600;
    while (low <= high) {
      const width = Math.floor((low + high) / 2);
      await resize(width);
      const actual = await target.evaluate(element => element.clientWidth);
      if (actual === 199) return width;
      if (actual < 199) low = width + 1;
      else high = width - 1;
    }
    throw new Error('没有用真实分栏器和原生窗口宽度得到 199px 属性栏。');
  }

  async function restoreWidth() {
    await resize(1440);
    if (await divider().isVisible()) await divider().press('Home');
    await settle();
  }

  async function assertNoHorizontalOverflow(label: string, target: Locator, expectedWidth?: number) {
    await expect(target).toBeVisible();
    const sample = await target.evaluate(element => {
      const panelBox = element.getBoundingClientRect();
      const left = panelBox.left + element.clientLeft, right = left + element.clientWidth;
      const controls = [...element.querySelectorAll<HTMLElement>('button,input,textarea,select,summary,[role="menuitem"],[role="combobox"]')];
      const outliers = controls.flatMap(control => {
        const containing = control.closest(':popover-open,[role="dialog"]');
        if (containing && containing !== element && element.contains(containing)) return [];
        const bounds = control.getBoundingClientRect();
        if (!bounds.width || !bounds.height || getComputedStyle(control).visibility !== 'visible' || (bounds.left >= left - 1 && bounds.right <= right + 1)) return [];
        return [{ label: control.getAttribute('aria-label') ?? control.textContent?.trim().slice(0, 60) ?? '', left: bounds.left - left, right: right - bounds.right }];
      });
      return { theme: document.documentElement.dataset.editorTheme, width: element.clientWidth, scrollWidth: element.scrollWidth,
        documentOverflow: document.documentElement.scrollWidth - innerWidth, outliers };
    });
    geometry[label] = sample;
    if (expectedWidth !== undefined) assert.equal(sample.width, expectedWidth, label);
    assert.equal(sample.scrollWidth, sample.width, label);
    assert.ok(sample.documentOverflow <= 0, `${label}：页面水平溢出 ${sample.documentOverflow}px`);
    assert.deepEqual(sample.outliers, [], `${label}：交互控件超出容器`);
  }

  async function assertPopoverFits(label: string, popover: Locator) {
    await expect(popover).toBeVisible();
    const sample = await popover.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      const items = [...element.querySelectorAll<HTMLElement>('button,input,select,[role="menuitem"],[role="option"]')].map(child => child.getBoundingClientRect()).filter(box => box.width && box.height);
      return { theme: document.documentElement.dataset.editorTheme, width: element.clientWidth, scrollWidth: element.scrollWidth,
        left: bounds.left, right: innerWidth - bounds.right, top: bounds.top, bottom: innerHeight - bounds.bottom, count: items.length,
        horizontalItemsFit: items.every(box => box.left >= bounds.left - 1 && box.right <= bounds.right + 1) };
    });
    geometry[label] = sample;
    assert.ok(sample.width > 0 && sample.width === sample.scrollWidth && sample.count > 0 && sample.horizontalItemsFit && Math.min(sample.left, sample.right, sample.top, sample.bottom) >= -1, `${label}：${JSON.stringify(sample)}`);
  }

  async function save() {
    const before = await editor().locator('.project-title').getAttribute('title');
    if (before && path.isAbsolute(before)) assert.ok(inside(fixtureDirectory, before), '拒绝保存本轮夹具之外的作品。');
    else assert.ok(!module.fixture, '只有空白创建用例可以提交尚未落盘的新工程。');
    await expect(projectSave()).toBeEnabled();
    if (await saveState().textContent() !== '已保存') {
      const uiSave = button(editor(), '保存界面');
      const action = await uiSave.isVisible() && await uiSave.isEnabled() ? uiSave : projectSave();
      await action.click();
    }
    await waitForSaved();
    const uiStatus = editor().locator('.ui-save-status');
    if (await uiStatus.isVisible()) await expect(uiStatus).toHaveText('已保存');
    const location = await editor().locator('.project-title').getAttribute('title');
    assert.ok(location && path.isAbsolute(location) && inside(fixtureDirectory, location), '保存目标不在本轮隔离根内。');
    activeFile = location;
    return read();
  }

  async function reopen() {
    await waitForSaved();
    const expected = await read();
    await verifyProject(expected);
    await close();
    await launch(expected);
    assert.deepEqual(await read(), expected, '重开过程不能更改保存的工程。');
  }

  try {
    for (const key of keys) delete process.env[key];
    Object.assign(process.env, isolation);
    for (const directory of [fixtureDirectory, profile, temp, isolation.APPDATA, isolation.LOCALAPPDATA, isolation.RENPY_PATH_TO_SAVES, path.join(scratch, 'dumps'), path.join(content, 'extensions'), path.join(content, 'templates')]) {
      await fs.mkdir(directory, { recursive: true });
      await plainDirectory(directory);
    }
    if (module.fixture) {
      const project = await module.fixture(fixture);
      await fs.mkdir(path.dirname(projectFile), { recursive: true });
      await plainDirectory(path.dirname(projectFile));
      initial = (await saveProject(projectFile, { ...project, name })).project;
      await write(path.join(own, 'initial-project.json'), initial);
    }
    await launch(initial);
    const context: PagePresetsDesktopContext = {
      ...fixture, get page() { return editor(); }, get app() { return electron(); },
      check, capture, design, selectObject, setTheme, setWindowWidth: resize, narrowTo199, restoreWidth,
      assertNoHorizontalOverflow, assertPopoverFits, read, save, reopen, evidence,
    };
    await module.run(context);
    phase = '核对已保存的隔离作品及证据';
    await waitForSaved();
    const saved = await read();
    await verifyProject(saved);
    assert.ok(checks.length > 0 && screenshots.length > 0, '没有生成交互断言或图片证据。');
    assert.deepEqual([...rendererErrors], []);
    await write(path.join(own, 'saved-project.json'), saved);
    report.status = 'passed';
  } catch (error) {
    Object.assign(report, { status: 'failed', phase, error: errorDetail(error) });
    console.error(`[${id}] ${phase}`, error);
    if (page && !page.isClosed()) {
      await capture('failure').catch(error => { report.failureScreenshot = errorDetail(error); });
      const accessibility = await page.locator('body').ariaSnapshot({ timeout: 3000 }).catch(() => '隔离渲染窗口不可用。');
      await fs.writeFile(path.join(own, 'failure-accessibility.txt'), accessibility);
    }
  } finally {
    try {
      await close();
      assert.ok(processes.every(record => record.closeObserved && record.exitCode === 0 && record.signal === null && record.normalCloseRequested && !record.fallback), '已启动的桌面窗口没有全部正常退出。');
    } catch (error) { Object.assign(report, { status: 'failed', closeError: errorDetail(error) }); }
    for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    try {
      assert.ok(!app && processes.every(record => record.closeObserved), '隔离进程仍存在，保留现场，不清理夹具。');
      const cleanup = await cleanVerificationDirectories(own, ['scratch']);
      report.cleanup = cleanup;
      assert.deepEqual(cleanup.errors, []);
      for (const directory of cleanup.removed) await assert.rejects(fs.lstat(directory), { code: 'ENOENT' });
    } catch (error) { Object.assign(report, { status: 'failed', cleanupError: errorDetail(error) }); }
    report.rendererErrors = [...rendererErrors];
    if (rendererErrors.size) report.status = 'failed';
    await write(path.join(own, 'report.json'), report);
  }
  return { id, status: report.status, report: `${id}/report.json`, checks: checks.length, screenshots: screenshots.map(shot => `${id}/${shot.file}`) };
}

const reports: Awaited<ReturnType<typeof run>>[] = [];
let builds: Awaited<ReturnType<typeof buildHashes>> = [], failure: string | undefined;
let templates: Awaited<ReturnType<typeof templateFingerprints>> = [], finalTemplates: typeof templates = [];
try {
  builds = await buildHashes();
  templates = await templateFingerprints();
  for (const id of cases) reports.push(await run(id));
  assert.deepEqual(await buildHashes(), builds, '桌面验收进行中开发构建被替换。');
} catch (error) { failure = errorDetail(error); }
finally {
  if (templates.length) {
    try {
      finalTemplates = await templateFingerprints();
      assert.deepEqual(finalTemplates, templates, '本机模板原件指纹发生变化。');
    } catch (error) { failure = [failure, errorDetail(error)].filter(Boolean).join('\n'); }
  }
}
const passed = !failure && reports.length === cases.length && reports.every(report => report.status === 'passed');
await write(path.join(output, 'report.json'), { status: passed ? 'passed' : 'failed', failure, builds, cases, reports, templates: { before: templates, after: finalTemplates }, visualReview: '截图目检另行记录，不以 DOM 断言代替。' });
console.log(path.join(output, 'report.json'));
if (!passed) process.exitCode = 1;
