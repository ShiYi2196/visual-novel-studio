import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createProject, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { addUiObjectComponent } from '../src/core/ui-objects';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { openUiObjectPalette, saveWorkbenchProject } from './lib/ui-design-controls';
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
const host = (id: string, name: string, y: number, x = .05, width = .58, height = .12): UiComponent => ({
  id, name, kind: 'panel', objectRoot: true, page: 'main', text: '', x, y, width, height,
});
fixture.ui.components = [
  host('progress_host', '进度对象', .08), host('input_host', '变量输入对象', .28), host('media_host', '媒体对象', .68),
  host('other_input_host', '独立进度输入', .48), host('readout_host', '主进度显示', .1, .7, .2, .05), host('other_readout_host', '独立进度显示', .24, .7, .2, .05),
];
for (const owner of ['progress_host', 'input_host', 'media_host']) {
  addUiObjectComponent(fixture, 'ui:main', owner, 'image', { name: '底色', imageMode: 'color', style: { background: '#203137' } });
}
const otherInput = addUiObjectComponent(fixture, 'ui:main', 'other_input_host', 'preference', { text: '独立进度', parameterId: 'other' });
const readout = addUiObjectComponent(fixture, 'ui:main', 'readout_host', 'progress', { value: .25, propertyControls: { value: { mode: 'follow', parameterId: 'amount' } } });
const otherReadout = addUiObjectComponent(fixture, 'ui:main', 'other_readout_host', 'progress', { value: .6, propertyControls: { value: { mode: 'follow', parameterId: 'other' } } });
const videoId = addUiObjectComponent(fixture, 'ui:main', 'media_host', 'video').id;
const spineId = addUiObjectComponent(fixture, 'ui:main', 'media_host', 'spine').id;
const checks: string[] = [], errors: string[] = [], processes: { pid?: number; exitCode: number | null; signal: string | null; normal: boolean; fallback?: boolean }[] = [];
const evidence: Record<string, unknown> = {};
let app: ElectronApplication | undefined, page: Page, phase = '准备', failure: unknown;
const read = async () => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
const button = (name: string) => page.getByRole('button', { name, exact: true });
const shell = () => page.locator('.ui-inspector');
const cards = (owner: string) => shell().locator(`[data-ui-object-components="${owner}"]`);
const card = (owner: string, id: string) => cards(owner).locator(`[data-ui-object-component="${id}"]`);
const hierarchy = (id: string) => page.locator(`[data-hierarchy-id="${id}"]`);
const member = (project: Project, owner: string, kind: UiComponent['kind']) => {
  assert.ok(project.ui.components.some(component => component.id === owner && component.objectRoot && component.page === 'main'));
  const found = project.ui.components.filter(component => component.objectId === owner && component.kind === kind && component.page === 'main');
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
  await saveWorkbenchProject(page, 30000);
  return read();
}
async function select(id: string) {
  await hierarchy(id).locator('.ui-hierarchy-caption').click();
  await expect(hierarchy(id)).toHaveAttribute('aria-selected', 'true');
  await expect(cards(id)).toBeVisible();
}
async function componentMenu(owner: string) {
  await cards(owner).getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
  const menu = cards(owner).getByRole('group', { name: '可添加的对象组件', exact: true });
  await expect(menu).toBeVisible();
  return menu;
}
async function addedMemberId(owner: string) {
  await expect(hierarchy(owner)).toHaveAttribute('aria-selected', 'true');
  const focused = cards(owner).locator('[data-ui-object-component][data-ui-member-focused="true"]');
  await expect(focused).toHaveCount(1);
  const id = await focused.getAttribute('data-ui-object-component');
  assert.ok(id && id !== owner);
  return id;
}
async function openCard(owner: string, id: string) {
  const details = card(owner, id).locator(':scope > details.ui-inline-component-card');
  if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  await expect(details).toHaveJSProperty('open', true);
  return details;
}
async function removeMember(owner: string, id: string, before: Project) {
  const target = card(owner, id);
  const operations = target.locator(':scope > .ui-card-header-menu');
  await operations.locator('summary[aria-haspopup="menu"]').click();
  await operations.getByRole('menuitem', { name: /^移除.+组件$/ }).click();
  await expect(target).toHaveCount(0);
  await expect(hierarchy(owner)).toHaveAttribute('aria-selected', 'true');
  const removed = await readUiPreviewDraft(app!, page);
  assert.deepEqual(removed.ui.components, before.ui.components.filter(component => component.id !== id));
  for (const sibling of removed.ui.components.filter(component => component.objectId === owner)) await expect(card(owner, sibling.id)).toBeVisible();
  return removed;
}
async function closePreview(preview: Page) { await page.evaluate(() => window.studio!.closeUiPreviewWindow!()); await expect.poll(() => preview.isClosed()).toBe(true); await page.bringToFront(); }

try {
  for (const directory of [path.dirname(projectFile), temporary, path.join(content, 'templates'), path.join(content, 'extensions')]) await fs.mkdir(directory, { recursive: true });
  process.env.VNS_CONTENT_ROOT = content; process.env.TEMP = temporary; process.env.TMP = temporary;
  await saveProject(projectFile, fixture); await launch();
  let progressId = '', inputId = '';
  await check('进度组件通过真实菜单装卸、改值及撤销重做，保留宿主身份', async () => {
    await select('progress_host');
    const menu = await componentMenu('progress_host');
    await menu.locator('[data-ui-add-option="progress"]').click();
    progressId = await addedMemberId('progress_host');
    const area = await openCard('progress_host', progressId);
    await area.getByLabel('进度条初始值', { exact: true }).fill('35'); await area.getByLabel('进度条初始值', { exact: true }).press('Tab');
    const before = await save(), progress = member(before, 'progress_host', 'progress');
    assert.equal(progress.id, progressId); assert.equal(progress.value, .35); assert.equal(before.schemaVersion, pageAndBindingFormat(before));
    const removed = await removeMember('progress_host', progressId, before);
    await button('撤销').click(); assert.deepEqual(await readUiPreviewDraft(app!, page), before);
    await expect(card('progress_host', progressId)).toBeVisible();
    await button('重做').click(); assert.deepEqual(await readUiPreviewDraft(app!, page), removed);
    await expect(card('progress_host', progressId)).toHaveCount(0);
    await button('撤销').click(); assert.deepEqual(await readUiPreviewDraft(app!, page), before);
    await page.screenshot({ path: path.join(output, '01-progress-component.png') });
  });
  await check('变量输入明确选源，切换四种输入方式，排除游戏只读数据', async () => {
    await select('input_host');
    const menu = await componentMenu('input_host');
    await menu.locator('[data-ui-add-option="preference:source"]').click();
    const add = menu.getByRole('button', { name: '添加输入组件', exact: true });
    const source = menu.getByLabel('对象组件输入来源', { exact: true });
    await expect(add).toBeDisabled();
    await expect(source.locator('option[value="parameter:speaker"]')).toHaveCount(0);
    await source.selectOption('parameter:amount');
    await add.click();
    inputId = await addedMemberId('input_host');
    const first = member(await save(), 'input_host', 'preference');
    assert.equal(first.id, inputId); assert.equal(first.parameterId, 'amount');
    const area = await openCard('input_host', inputId);
    for (const [variable, text] of [['enabled', '开关'], ['name', '文字输入框'], ['theme', '选项组'], ['amount', '滑条']] as const) {
      await expect(area.getByLabel('玩家设置', { exact: true }).locator('option[value="parameter:speaker"]')).toHaveCount(0);
      await area.getByLabel('玩家设置', { exact: true }).selectOption('parameter:' + variable);
      await expect(area.locator('.ui-control-binding-summary')).toHaveText(text);
      const updated = member(await save(), 'input_host', 'preference');
      assert.equal(updated.id, inputId); assert.equal(updated.parameterId, variable);
    }
    const search = shell().locator('.ui-inspector-search input[type="search"]'); await search.fill('步长');
    await expect(area.getByLabel('用户调整步长', { exact: true })).toBeVisible();
    await search.fill(''); await expect(area.getByLabel('玩家设置', { exact: true })).toHaveValue('parameter:amount');
    await page.screenshot({ path: path.join(output, '02-variable-input.png') });
  });
  await check('独立预演中滑条写入所选变量，同源显示同步且其他变量不变', async () => {
    const saved = await fs.readFile(projectFile, 'utf8');
    const preview = await openUiPreviewWindow(app!, page);
    const input = preview.locator(`[data-preview-component="${inputId}"] input[type="range"]`);
    const other = preview.locator(`[data-preview-component="${otherInput.id}"] input[type="range"]`);
    await expect(input).toHaveValue('0.25'); await expect(other).toHaveValue('0.6');
    await input.press('End'); await expect(input).toHaveValue('1'); await expect(other).toHaveValue('0.6');
    await expect(preview.locator(`[data-preview-component="${readout.id}"] .ui-progress-preview span`)).toHaveAttribute('style', /width: 100%/);
    await expect(preview.locator(`[data-preview-component="${otherReadout.id}"] .ui-progress-preview span`)).toHaveAttribute('style', /width: 60%/);
    await other.press('Home'); await expect(other).toHaveValue('0'); await expect(input).toHaveValue('1');
    assert.equal(await fs.readFile(projectFile, 'utf8'), saved);
    await preview.screenshot({ path: path.join(output, '03-variable-input-preview.png') }); await closePreview(preview);
  });
  await check('视频和骨骼组件分别配置，缺素材保留明确入口，移除不影响其他部件', async () => {
    await select('media_host');
    const menu = await componentMenu('media_host');
    for (const kind of ['video', 'spine']) {
      const option = menu.locator(`[data-ui-add-option="${kind}"]`);
      await expect(option).toBeDisabled();
      await expect(option.locator('.ui-menu-problem')).toHaveText('请先导入对应素材。');
    }
    await page.keyboard.press('Escape'); await expect(menu).toBeHidden();
    const video = await openCard('media_host', videoId);
    await expect(video.getByRole('combobox', { name: '视频素材', exact: true })).toBeVisible();
    await video.getByLabel('循环播放', { exact: true }).uncheck();
    const spine = await openCard('media_host', spineId);
    await expect(spine.getByRole('combobox', { name: '骨骼素材', exact: true })).toBeVisible();
    const before = await save();
    assert.equal(member(before, 'media_host', 'video').loop, false);
    for (const id of [videoId, spineId]) {
      await removeMember('media_host', id, before);
      await button('撤销').click(); assert.deepEqual(await readUiPreviewDraft(app!, page), before);
      await expect(card('media_host', id)).toBeVisible();
    }
    await page.screenshot({ path: path.join(output, '04-media-components.png') });
  });
  await check('页面添加菜单提供变量输入，保存后正常退出并重开保留全部部件', async () => {
    const menu = await openUiObjectPalette(page);
    const create = menu.getByRole('button', { name: '创建变量输入对象', exact: true });
    const variables = menu.getByRole('group').filter({ has: create });
    await expect(create).toBeDisabled();
    await variables.getByRole('combobox').selectOption('enabled');
    await create.click();
    const saved = await save();
    const input = saved.ui.components.find(component => component.kind === 'preference' && component.parameterId === 'enabled');
    assert.ok(input?.objectId && !fixture.ui.components.some(component => component.id === input.objectId));
    assert.equal(member(saved, input.objectId, 'preference').id, input.id);
    await expect(hierarchy(input.objectId)).toHaveAttribute('aria-selected', 'true');
    await expect(card(input.objectId, input.id)).toBeVisible();
    const originalHosts = fixture.ui.components.filter(component => component.objectRoot);
    for (const host of originalHosts) assert.deepEqual(saved.ui.components.find(component => component.id === host.id), host);
    await closeNormally(); await launch(); await select('media_host');
    await expect(card('media_host', videoId)).toBeVisible(); await expect(card('media_host', spineId)).toBeVisible();
    const reopened = await read(); assert.deepEqual(reopened, saved);
    assert.equal(member(reopened, 'progress_host', 'progress').id, progressId);
    assert.equal(member(reopened, 'input_host', 'preference').id, inputId);
    assert.equal(member(reopened, 'media_host', 'video').id, videoId); assert.equal(member(reopened, 'media_host', 'spine').id, spineId);
    await select(input.objectId);
    const restored = await openCard(input.objectId, input.id);
    await expect(restored.getByLabel('玩家设置', { exact: true })).toHaveValue('parameter:enabled');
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
