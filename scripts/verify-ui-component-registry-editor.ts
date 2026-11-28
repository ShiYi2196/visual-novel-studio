import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createProject, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { readUiPreviewDraft } from './lib/ui-preview-snapshot';

if (process.env.VNS_INSTALLED_EXE) throw new Error('请使用本轮统一构建的源码开发版执行此验收。');
const root = path.resolve('.'), parent = path.join(root, 'artifacts/local-generalization-2026-11-26/components-editor');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-')), scratch = path.join(output, 'scratch');
const projectFile = path.join(scratch, 'project/project.vns.json'), profile = path.join(scratch, 'profile');
const content = path.join(scratch, 'content'), temporary = path.join(scratch, 'temp');
const oldEnvironment = Object.fromEntries(['VNS_CONTENT_ROOT', 'TEMP', 'TMP'].map(name => [name, process.env[name]]));
const fixture = createProject('组件目录与可组合部件验收');
fixture.width = 1280; fixture.height = 720;
fixture.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
fixture.ui.pages = { main: { layout: 'custom' } };
fixture.variables = [
  { id: 'amount', name: '主进度', type: 'number', initial: .25, persistent: false, setting: { min: 0, max: 1, step: .01 } },
  { id: 'other', name: '独立进度', type: 'number', initial: .6, persistent: false, setting: { min: 0, max: 1, step: .01 } },
  { id: 'enabled', name: '显示详情', type: 'boolean', initial: true, persistent: false },
  { id: 'name', name: '玩家姓名', type: 'string', initial: '小雨', persistent: false },
  { id: 'theme', name: '主题', type: 'string', initial: '纸色', persistent: false, setting: { options: ['纸色', '墨蓝'] } },
  { id: 'speaker', name: '当前说话人', type: 'string', initial: '', persistent: false, source: 'speaker' },
];
const host = (id: string, name: string, y: number): UiComponent => ({ id, name, kind: 'panel', page: 'main', text: '', x: .05, y, width: .58, height: .12, style: { background: '#203137' } });
fixture.ui.components = [host('progress_host', '进度容器', .08), host('input_host', '变量输入容器', .28), host('media_host', '媒体容器', .68),
  { id: 'other_input', name: '独立进度输入', kind: 'preference', page: 'main', text: '独立进度', parameterId: 'other', x: .05, y: .48, width: .58, height: .1 },
  { id: 'readout', name: '主进度显示', kind: 'progress', page: 'main', text: '', value: .25, x: .7, y: .1, width: .2, height: .05, propertyControls: { value: { mode: 'follow', parameterId: 'amount' } } },
  { id: 'other_readout', name: '独立进度显示', kind: 'progress', page: 'main', text: '', value: .6, x: .7, y: .24, width: .2, height: .05, propertyControls: { value: { mode: 'follow', parameterId: 'other' } } },
];
const checks: string[] = [], errors: string[] = [], processes: { pid?: number; exitCode: number | null; signal: string | null; normal: boolean; fallback?: boolean }[] = [];
const evidence: Record<string, unknown> = {};
let app: ElectronApplication | undefined, page: Page, phase = '准备', failure: unknown;
const read = async () => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
const button = (name: string) => page.getByRole('button', { name, exact: true });
const shell = () => page.locator('.ui-inspector');
const installed = (kind: string) => shell().locator(`[data-ui-installed-component="${kind}"]`);
const settings = (kind: string) => shell().locator(`[data-ui-installed-settings="${kind}"]`);
const hierarchy = (id: string) => page.locator(`[data-hierarchy-id="${id}"]`);
const part = (project: Project, owner: string, kind: NonNullable<UiComponent['templatePart']>) => {
  const found = project.ui.components.filter(component => component.parentId === owner && component.templatePart === kind);
  assert.equal(found.length, 1); return found[0];
};
const report = (status: string) => fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ status, phase, checks, errors, processes, evidence, error: failure ? String(failure) : undefined }, null, 2));
async function check(name: string, run: () => Promise<void>) { phase = name; await run(); checks.push(name); await report('running'); console.log('通过 ' + name); }
async function launch() {
  app = await launchDesktopFixture({ root, projectFile, profile });
  processes.push({ pid: app.process().pid, exitCode: null, signal: null, normal: false });
  app.on('window', window => window.on('pageerror', error => errors.push(error.message)));
  page = await app.firstWindow(); page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(10000);
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.setContentSize(1460, 930); window.webContents.setBackgroundThrottling(false); });
  await expect(page.locator('.project-title strong')).toHaveText(fixture.name, { timeout: 45000 });
  assert.ok(page.url().startsWith('file:') && decodeURIComponent(page.url()).includes('/dist/index.html'));
  await page.evaluate('globalThis.__name = value => value');
  const bundles = await page.locator('script[type="module"][src]').evaluateAll(nodes => nodes.map(node => (node as HTMLScriptElement).src.split('/').at(-1)!));
  evidence.bundles = await Promise.all(bundles.map(async file => ({ file, sha256: createHash('sha256').update(await fs.readFile(path.join(root, 'dist/assets', file))).digest('hex') })));
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('界面编辑模式').getByRole('button', { name: '设计', exact: true }).click();
  await page.getByLabel('设计页面', { exact: true }).selectOption('main');
  await page.getByLabel('画面缩放比例', { exact: true }).selectOption('50');
}
async function closeNormally() {
  assert.ok(app);
  const owned = app, child = owned.process(), pages = owned.windows(), record = processes.at(-1)!;
  await owned.evaluate(({ BrowserWindow }, url) => {
    const window = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL() === url);
    if (!window) throw new Error('验收主窗已不存在');
    setImmediate(() => window.close());
  }, page.url());
  await expect.poll(() => pages.every(window => window.isClosed()), { timeout: 30000 }).toBe(true);
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 30000 }).toBe(true);
  record.exitCode = child.exitCode; record.signal = child.signalCode;
  assert.equal(child.exitCode, 0); assert.equal(child.signalCode, null); record.normal = true; app = undefined;
}
async function save() {
  if (await button('保存界面').isEnabled()) await button('保存界面').click();
  await expect(page.locator('.ui-save-status')).toHaveText('已保存', { timeout: 30000 });
  return read();
}
async function select(id: string) { await hierarchy(id).locator('.ui-hierarchy-caption').click(); await expect(hierarchy(id)).toHaveAttribute('aria-selected', 'true'); }
async function install(name: string, parameter?: string) {
  await shell().getByRole('button', { name: '为当前控件添加组件', exact: true }).click();
  const menu = shell().getByLabel('可添加的组件', { exact: true });
  await menu.getByRole('button', { name: `添加${name}组件`, exact: true }).click();
  if (parameter) {
    await expect(menu.getByRole('button', { name: '确认添加变量输入', exact: true })).toBeDisabled();
    await menu.getByLabel('变量输入来源', { exact: true }).selectOption(parameter);
    await menu.getByRole('button', { name: '确认添加变量输入', exact: true }).click();
  }
}
async function configure(kind: string, name: string) {
  if (!await settings(kind).isVisible()) await installed(kind).getByRole('button', { name: `配置${name}组件`, exact: true }).click();
  await expect(settings(kind)).toBeVisible(); return settings(kind);
}
async function remove(kind: string, name: string) { await installed(kind).getByRole('button', { name: `移除${name}组件`, exact: true }).click(); await expect(installed(kind)).toHaveCount(0); }
async function closePreview(preview: Page) { await page.evaluate(() => window.studio!.closeUiPreviewWindow!()); await expect.poll(() => preview.isClosed()).toBe(true); await page.bringToFront(); }

try {
  for (const directory of [path.dirname(projectFile), temporary, path.join(content, 'templates'), path.join(content, 'extensions')]) await fs.mkdir(directory, { recursive: true });
  process.env.VNS_CONTENT_ROOT = content; process.env.TEMP = temporary; process.env.TMP = temporary;
  await saveProject(projectFile, fixture); await launch();
  let progressId = '', inputId = '', videoId = '', spineId = '';
  await check('进度组件通过真实菜单装卸、改值及撤销重做，保留宿主身份', async () => {
    await select('progress_host'); await install('进度条');
    await expect(hierarchy('progress_host')).toHaveAttribute('aria-selected', 'true');
    const area = await configure('progress', '进度条');
    await area.getByLabel('进度条初始值', { exact: true }).fill('35'); await area.getByLabel('进度条初始值', { exact: true }).press('Tab');
    const before = await save(); progressId = part(before, 'progress_host', 'progress').id;
    assert.equal(part(before, 'progress_host', 'progress').value, .35); assert.equal(before.schemaVersion, 12);
    await remove('progress', '进度条'); await expect(hierarchy(progressId)).toHaveCount(0);
    const removed = await readUiPreviewDraft(app!, page);
    await button('撤销').click(); assert.deepEqual(await readUiPreviewDraft(app!, page), before);
    await button('重做').click(); assert.deepEqual(await readUiPreviewDraft(app!, page), removed);
    await button('撤销').click(); assert.deepEqual(await save(), before);
    await page.screenshot({ path: path.join(output, '01-progress-component.png') });
  });
  await check('变量输入明确选源，切换四种输入方式，排除游戏只读数据', async () => {
    await select('input_host'); await install('变量输入', 'amount');
    const first = await save(); inputId = part(first, 'input_host', 'parameterControl').id;
    assert.equal(part(first, 'input_host', 'parameterControl').parameterId, 'amount');
    for (const [variable, text] of [['enabled', '开关'], ['name', '文字输入框'], ['theme', '选项组'], ['amount', '滑条']] as const) {
      const area = await configure('parameterControl', '变量输入');
      await expect(area.getByLabel('玩家设置', { exact: true }).locator('option[value="parameter:speaker"]')).toHaveCount(0);
      await area.getByLabel('玩家设置', { exact: true }).selectOption('parameter:' + variable);
      await expect(area.locator('.ui-control-binding-summary')).toHaveText(text);
      assert.equal(part(await save(), 'input_host', 'parameterControl').parameterId, variable);
    }
    const search = shell().getByLabel('搜索控件属性', { exact: true }); await search.fill('用户调整步长');
    await expect(installed('parameterControl')).toHaveCount(1); await expect(settings('parameterControl')).toBeVisible();
    await search.fill(''); await configure('parameterControl', '变量输入');
    await page.screenshot({ path: path.join(output, '02-variable-input.png') });
  });
  await check('独立预演中滑条写入所选变量，同源显示同步且其他变量不变', async () => {
    const saved = await fs.readFile(projectFile, 'utf8');
    const preview = await openUiPreviewWindow(app!, page);
    const input = preview.locator(`[data-preview-component="${inputId}"] input[type="range"]`);
    const other = preview.locator('[data-preview-component="other_input"] input[type="range"]');
    await expect(input).toHaveValue('0.25'); await expect(other).toHaveValue('0.6');
    await input.press('End'); await expect(input).toHaveValue('1'); await expect(other).toHaveValue('0.6');
    await expect(preview.locator('[data-preview-component="readout"] .ui-progress-preview span')).toHaveAttribute('style', /width: 100%/);
    await expect(preview.locator('[data-preview-component="other_readout"] .ui-progress-preview span')).toHaveAttribute('style', /width: 60%/);
    await other.press('Home'); await expect(other).toHaveValue('0'); await expect(input).toHaveValue('1');
    assert.equal(await fs.readFile(projectFile, 'utf8'), saved);
    await preview.screenshot({ path: path.join(output, '03-variable-input-preview.png') }); await closePreview(preview);
  });
  await check('视频和骨骼组件分别配置，缺素材保留明确入口，移除不影响其他部件', async () => {
    await select('media_host'); await install('视频');
    const video = await configure('video', '视频');
    await expect(video.getByLabel('视频素材', { exact: true })).toBeVisible();
    await video.getByLabel('循环播放', { exact: true }).uncheck();
    videoId = part(await save(), 'media_host', 'video').id;
    await install('骨骼动画'); const spine = await configure('spine', '骨骼动画');
    await expect(spine.getByLabel('骨骼素材', { exact: true })).toBeVisible();
    const before = await save(); spineId = part(before, 'media_host', 'spine').id;
    assert.equal(part(before, 'media_host', 'video').loop, false);
    await remove('video', '视频'); await expect(hierarchy(videoId)).toHaveCount(0); await expect(hierarchy(spineId)).toHaveCount(1);
    await button('撤销').click(); assert.deepEqual(await save(), before);
    await page.screenshot({ path: path.join(output, '04-media-components.png') });
  });
  await check('页面添加菜单提供变量输入，保存后正常退出并重开保留全部部件', async () => {
    await button('创建对象').click(); const menu = page.getByLabel('创建对象菜单', { exact: true });
    await menu.getByLabel('新控件关联变量', { exact: true }).selectOption('enabled');
    await menu.getByRole('button', { name: '创建变量输入对象', exact: true }).click();
    const saved = await save();
    const input = saved.ui.components.find(component => component.objectId && component.parameterId === 'enabled');
    assert.ok(input && saved.ui.components.some(owner => owner.id === input.objectId && owner.objectRoot));
    const originalHosts = fixture.ui.components.filter(component => component.kind === 'panel');
    for (const host of originalHosts) assert.deepEqual(saved.ui.components.find(component => component.id === host.id), host);
    await closeNormally(); await launch(); await select('media_host');
    await expect(installed('video')).toHaveCount(1); await expect(installed('spine')).toHaveCount(1);
    const reopened = await read(); assert.deepEqual(reopened, saved);
    assert.equal(part(reopened, 'progress_host', 'progress').id, progressId);
    assert.equal(part(reopened, 'input_host', 'parameterControl').id, inputId);
    assert.equal(part(reopened, 'media_host', 'video').id, videoId); assert.equal(part(reopened, 'media_host', 'spine').id, spineId);
    await page.screenshot({ path: path.join(output, '05-reopened.png') }); await closeNormally();
  });
  assert.deepEqual(errors, []); await report('passed');
} catch (error) {
  failure = error; if (page! && !page.isClosed()) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
  await report('failed');
} finally {
  if (app) {
    const child = app.process(), record = processes.at(-1)!; record.fallback = true;
    await app.close().catch(error => { errors.push(String(error)); });
    await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 15000 }).toBe(true).catch(error => { errors.push(String(error)); });
    record.exitCode = child.exitCode; record.signal = child.signalCode;
  }
  for (const [name, value] of Object.entries(oldEnvironment)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
  const exited = processes.every(record => record.exitCode !== null || record.signal !== null);
  if (exited) {
    const cleanup = await cleanVerificationDirectories(output, ['scratch']); evidence.cleanup = cleanup;
    if (cleanup.errors.length) failure ??= new Error('本轮临时目录清理未完成。');
  } else { evidence.cleanup = { errors: ['自有进程尚未退出，保留本轮 scratch。'] }; failure ??= new Error('自有进程尚未退出。'); }
  await report(failure ? 'failed' : 'passed'); console.log(output);
}
if (failure) throw failure;
