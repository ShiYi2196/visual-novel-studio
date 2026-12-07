import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createAuthoringProject, type Project } from '../src/core/model';
import { saveProject } from '../src/desktop/project-store';
import { draftWorkspaceDirectory, draftWorkspaceFile } from '../src/desktop/project-working-directory';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { requestReviewClose, reviewDialogs } from './lib/review-native-dialog';
import { readSavedProjectSource } from './lib/saved-project-data';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

assert.ok(!process.env.VNS_INSTALLED_EXE, '仅验收本轮开发构建。');
const root = path.resolve('.');
const output = path.resolve('artifacts/resource-sharing-2026-12-03', 'save-editor', `run-${randomUUID()}`);
const profile = path.join(output, 'profile');
const fixtureDirectory = path.join(output, 'projects');
const projectFile = path.join(fixtureDirectory, 'first', 'project.vns.json');
const secondFile = path.join(fixtureDirectory, 'second', 'project.vns.json');
const project = createAuthoringProject('可选保存验收');
const other = createAuthoringProject('另一部验收作品');
const firstPassage = project.nodes.find(node => node.kind === 'passage');
assert.ok(firstPassage?.lines.length);
firstPassage.lines[0].text = '已写入磁盘的原对白';
const checks: string[] = [], pageErrors: string[] = [];
const report: Record<string, unknown> = { status: 'running', checks, pageErrors, temporaryPaths: [fixtureDirectory, profile] };

let app: ElectronApplication | undefined, page: Page | undefined, failure: unknown;
let phase = '准备';
try {
  await saveProject(projectFile, project);
  await saveProject(secondFile, other);
  const initial = await fs.readFile(projectFile);
  app = await launchDesktopFixture({ root, profile, projectFile, confirmClose: true });
  await app.evaluate('void (globalThis.__name ??= value => value)');
  await app.context().addInitScript('globalThis.__name ??= value => value');
  const editor = app, view = page = await editor.firstWindow();
  await view.evaluate('globalThis.__name ??= value => value');
  view.setDefaultTimeout(15_000);
  view.on('pageerror', error => pageErrors.push(error.message));
  const main = await editor.browserWindow(view), mainId = await main.evaluate(window => window.id);
  await main.dispose();
  const dialogs = await reviewDialogs({ app: editor, page: view, output, fixtureDirectory });
  const button = (name: string) => view.getByRole('button', { name, exact: true });
  const name = view.locator('.project-title strong');
  const dirty = view.locator('.dirty-dot');
  const workbenchPrompt = view.getByRole('dialog', { name: '工程有未保存的修改', exact: true });
  const line = view.getByLabel('第1行对白', { exact: true });
  const unchanged = async () => assert.deepEqual(await fs.readFile(projectFile), initial);
  const edit = async (value: string) => { await line.fill(value); await line.press('Tab'); await expect(dirty).toHaveCount(1); };

  phase = '无改动进入项目窗口';
  await expect(name).toHaveText(project.name);
  await button('项目窗口').click();
  await expect(button('返回当前工程')).toBeVisible();
  await expect(workbenchPrompt).toHaveCount(0);
  await button('返回当前工程').click();
  await openStoryMode(view, 'script');
  checks.push(phase);

  phase = '项目窗口取消后可输入';
  await edit('继续留在编辑器');
  await button('项目窗口').click();
  await expect(workbenchPrompt.getByRole('button', { name: '取消', exact: true })).toBeFocused();
  await view.screenshot({ path: path.join(output, '01-leave-prompt.png') });
  await view.keyboard.press('Escape');
  await expect(workbenchPrompt).toHaveCount(0);
  await line.click();
  await line.press('End');
  await view.keyboard.insertText('，取消后还能输入');
  await line.press('Tab');
  await expect(line).toHaveValue('继续留在编辑器，取消后还能输入');
  await unchanged();
  checks.push(phase);

  phase = '不保存访问并返回项目窗口';
  await button('项目窗口').click();
  await workbenchPrompt.getByRole('button', { name: '不保存继续', exact: true }).click();
  await expect(button('返回当前工程')).toBeVisible();
  await view.screenshot({ path: path.join(output, '02-project-window.png') });
  await button('返回当前工程').click();
  await expect(line).toHaveValue('继续留在编辑器，取消后还能输入');
  await expect(dirty).toHaveCount(1);
  await unchanged();
  assert.deepEqual(await dialogs.records(), []);
  checks.push(phase);

  phase = '取消文件选择保留编辑内容';
  await dialogs.queue({ kind: 'open', path: null });
  await button('打开工程').click();
  await workbenchPrompt.getByRole('button', { name: '不保存继续', exact: true }).click();
  await expect.poll(async () => (await dialogs.records()).length).toBe(1);
  await expect(button('打开工程')).toBeEnabled();
  await expect(line).toHaveValue('继续留在编辑器，取消后还能输入');
  await unchanged();
  checks.push(phase);

  phase = '试玩和导出使用当前未保存快照';
  await editor.evaluate(({ ipcMain }) => {
    const snapshots: { route: string; project: Project }[] = [];
    Object.assign(globalThis, { optionalSaveSnapshots: snapshots });
    ipcMain.removeHandler('studio:preview');
    ipcMain.handle('studio:preview', (_event, current: Project) => {
      snapshots.push({ route: 'preview', project: current });
      return { ok: false, diagnostics: [], log: '已记录试玩快照' };
    });
    ipcMain.removeHandler('studio:export-check');
    ipcMain.handle('studio:export-check', () => ({ platform: 'windows', ready: true, checks: [], diagnostics: [] }));
    ipcMain.removeHandler('studio:export');
    ipcMain.handle('studio:export', (_event, current: Project) => {
      snapshots.push({ route: 'export', project: current });
      return null;
    });
  });
  const latest = '本轮尚未保存的试玩和导出正文';
  await edit(latest);
  await view.keyboard.press('F5');
  const captured = () => editor.evaluate(() => (globalThis as unknown as { optionalSaveSnapshots: { route: string; project: Project }[] }).optionalSaveSnapshots);
  await expect.poll(async () => (await captured()).length).toBe(1);
  await view.keyboard.press('Shift+F5');
  await openStoryMode(view, 'script');
  await view.locator('.header-actions').getByRole('button', { name: '导出', exact: true }).click();
  await view.getByRole('dialog', { name: '作品设置', exact: true }).getByRole('button', { name: '导出', exact: true }).click();
  await expect.poll(async () => (await captured()).length).toBe(2);
  const snapshots = await captured();
  assert.deepEqual(snapshots.map(({ route, project: snapshot }) => [route, snapshot.nodes.find(node => node.kind === 'passage')?.lines[0].text]), [['preview', latest], ['export', latest]]);
  await expect(dirty).toHaveCount(1);
  await unchanged();
  checks.push(phase);

  phase = '保存并继续才发布工程';
  await button('项目窗口').click();
  await workbenchPrompt.getByRole('button', { name: '保存并继续', exact: true }).click();
  await expect(button('返回当前工程')).toBeVisible();
  const saved = (await readSavedProjectSource(projectFile)).value as Project;
  assert.equal(saved.nodes.find(node => node.kind === 'passage')?.lines[0].text, latest);
  const published = await fs.readFile(projectFile);
  await button('返回当前工程').click();
  await expect(dirty).toHaveCount(0);
  checks.push(phase);

  phase = '关闭取消保留内容并恢复键盘输入';
  await edit('关闭检查时的草稿');
  await dialogs.queue({ kind: 'message', title: '保存工程', button: '取消' });
  await requestReviewClose(editor, mainId);
  await expect.poll(async () => (await dialogs.records()).length).toBe(2);
  await expect(view.locator('.app-shell')).not.toHaveAttribute('inert');
  await line.click();
  await line.press('End');
  await view.keyboard.insertText('，关闭取消后继续');
  await line.press('Tab');
  await expect(line).toHaveValue('关闭检查时的草稿，关闭取消后继续');
  assert.deepEqual(await fs.readFile(projectFile), published);
  checks.push(phase);

  phase = '不保存切换到另一作品';
  await dialogs.queue({ kind: 'open', path: secondFile });
  await button('打开工程').click();
  await workbenchPrompt.getByRole('button', { name: '不保存继续', exact: true }).click();
  await expect(name).toHaveText(other.name);
  assert.deepEqual(await fs.readFile(projectFile), published);
  checks.push(phase);

  phase = '新建时取消保留双方编辑';
  await openStoryMode(view, 'script');
  await edit('尚未保存的第二部工程');
  await button('新建工程').click();
  const create = view.getByRole('dialog', { name: '新建作品', exact: true });
  await create.getByLabel('作品名称', { exact: true }).fill('待创建的工作副本');
  await create.getByRole('button', { name: '创建作品', exact: true }).click();
  await workbenchPrompt.getByRole('button', { name: '取消', exact: true }).click();
  await expect(create.getByLabel('作品名称', { exact: true })).toHaveValue('待创建的工作副本');
  await create.getByRole('button', { name: '取消', exact: true }).click();
  await expect(line).toHaveValue('尚未保存的第二部工程');
  await expect(dirty).toHaveCount(1);
  checks.push(phase);

  phase = '首次保存前可导入素材并保留多个新草稿';
  const createDraft = async (draftName: string) => {
    await button('新建工程').click();
    await create.getByLabel('作品名称', { exact: true }).fill(draftName);
    await create.getByRole('button', { name: '创建作品', exact: true }).click();
    await workbenchPrompt.getByRole('button', { name: '不保存继续', exact: true }).click();
    await expect(name).toHaveText(draftName);
    await expect(view.locator('.workbench-save-state')).toHaveText('尚未保存');
    return view.evaluate(() => window.studio!.getInitial());
  };
  const firstDraft = await createDraft('未发表草稿一');
  assert.equal(firstDraft.path, null);
  const source = path.join(fixtureDirectory, 'draft-media.ogg');
  await fs.writeFile(source, 'fixture media');
  const imported = await view.evaluate(async sourceFile => {
    const studio = window.studio!, current = await studio.getInitial();
    return studio.importAssets(current.project, { paths: [sourceFile] });
  }, source);
  assert.equal(imported?.path, null);
  assert.equal(imported?.importReport?.imported, 1);
  const importedAsset = imported!.project.assets.find(asset => asset.name === 'draft-media');
  assert.ok(importedAsset);
  assert.equal(await fs.readFile(path.join(draftWorkspaceDirectory(profile, firstDraft.project.id), importedAsset.path), 'utf8'), 'fixture media');
  await assert.rejects(fs.access(path.join(draftWorkspaceDirectory(profile, firstDraft.project.id), 'project.vns.json')), { code: 'ENOENT' });
  const nextDraft = await createDraft('未发表草稿二');
  assert.equal(nextDraft.path, null);
  assert.notEqual(firstDraft.project.id, nextDraft.project.id);
  await fs.access(draftWorkspaceFile(profile, firstDraft.project.id) + '.autosave');
  await fs.access(draftWorkspaceFile(profile, nextDraft.project.id) + '.autosave');
  await view.screenshot({ path: path.join(output, '03-unpublished-draft.png') });
  checks.push(phase);

  phase = '不保存关闭只清本会话的恢复稿';
  const beforeClose = (await dialogs.records()).length;
  await dialogs.queue({ kind: 'message', title: '保存工程', button: '不保存继续' });
  await requestReviewClose(editor, mainId);
  await expect.poll(async () => (await dialogs.records()).length).toBe(beforeClose + 1);
  await expect.poll(() => view.isClosed()).toBe(true);
  await fs.access(draftWorkspaceFile(profile, firstDraft.project.id) + '.autosave');
  await assert.rejects(fs.access(draftWorkspaceFile(profile, nextDraft.project.id) + '.autosave'), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(projectFile), published);
  checks.push(phase);

  const records = await dialogs.records();
  assert.ok(records.every(record => !record.unexpected), JSON.stringify(records));
  assert.deepEqual(pageErrors, []);
  report.nativeDialogs = records;
  report.limits = '运行已构建的桌面编辑器。试玩和导出从主进程 IPC 边界记录快照，不在本用例启动游戏或构建发行包；原生文件选项和关闭确认由固定夹具作答。';
  report.status = 'passed';
} catch (error) {
  failure = error; report.status = 'failed'; report.phase = phase; report.error = String(error);
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
} finally {
  await fs.mkdir(output, { recursive: true });
  const child = app?.process();
  try {
    if (child && child.exitCode === null && child.signalCode === null) await app?.close();
    if (child) {
      await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true);
      report.process = { pid: child.pid, exitCode: child.exitCode, signalCode: child.signalCode };
    }
    const cleanup = await cleanVerificationDirectories(output, ['projects', 'profile']);
    report.cleanup = cleanup;
    assert.deepEqual(cleanup.errors, []);
  } catch (error) { failure ??= error; report.status = 'failed'; report.cleanupError = String(error); }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(output);
}
if (failure) throw failure;
