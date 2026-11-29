import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject, projectSchema } from '../src/core/model';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('请用当前源码构建验收，不运行已安装编辑器。');
const root = path.resolve('.');
const evidenceRoot = process.env.VNS_UI_CONTROLLER_EVIDENCE_ROOT === 'ui-controller-reuse-2026-11-26' ? 'ui-controller-reuse-2026-11-26/draft-close' : 'ui-draft-close-2026-11-26/editor';
const output = path.join(root, 'artifacts', evidenceRoot, `run-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
const projectRoot = path.join(output, 'project'), profile = path.join(output, 'profile');
const prefabFile = path.join(projectRoot, 'prefab/project.vns.json'), scriptFile = path.join(projectRoot, 'script/project.vns.json');
const dialogLog = path.join(output, 'dialogs.jsonl');
const componentId = 'qa_draft_close_label', prefabName = '关窗验收预制体', scriptName = '关窗验收脚本函数';
const prefabProject = createProject('界面草稿关窗验收'), scriptProject = createProject('脚本函数关窗验收');
prefabProject.ui.pages = { main: { layout: 'custom' } };
prefabProject.ui.components.push({ id: componentId, name: '验收文字', kind: 'text', page: 'main', text: '关闭时保留', x: .1, y: .1, width: .3, height: .12 });
const startingGraph = createBlueprintGraph('function', '已有的普通蓝图');
scriptProject.blueprints.push(startingGraph);
const checks: string[] = [], errors: string[] = [], exits: { pid?: number; code: number | null; signal: string | null }[] = [];
const report: Record<string, unknown> = { status: 'running', checks, errors, exits };
let app: ElectronApplication | undefined, page: Page | undefined, phase = 'prepare';
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, 'utf8'));
const readDialogs = async () => (await fs.readFile(dialogLog, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));

async function launch(projectFile: string, name: string) {
  app = await launchDesktopFixture({ root, profile, projectFile, confirmClose: true });
  page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  await expect(page.locator('.project-title strong')).toHaveText(name, { timeout: 45000 });
  await app.evaluate(({ BrowserWindow, dialog }, log) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.setContentSize(1440, 960);
    window.webContents.setBackgroundThrottling(false);
    const io = process.getBuiltinModule('fs');
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const options = args.at(-1) as Electron.MessageBoxOptions;
      io.appendFileSync(log, JSON.stringify(options) + '\n');
      return { response: 0, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
  }, dialogLog);
  return page;
}

async function windowClose(dirty: boolean) {
  const current = app!, child = current.process(), before = (await readDialogs()).length;
  const closed = current.waitForEvent('close', { timeout: 25000 });
  await current.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });
  await closed;
  await expect.poll(() => child.exitCode ?? child.signalCode).toBe(0);
  app = undefined;
  exits.push({ pid: child.pid, code: child.exitCode, signal: child.signalCode });
  const prompts = (await readDialogs()).slice(before);
  if (dirty) {
    assert.deepEqual(prompts.map(prompt => prompt.title), ['保存工程']);
    assert.deepEqual(prompts[0].buttons, ['保存', '不保存', '取消']);
  } else assert.deepEqual(prompts, []);
}

try {
  await fs.mkdir(path.dirname(prefabFile), { recursive: true });
  await fs.mkdir(path.dirname(scriptFile), { recursive: true });
  await saveProject(prefabFile, prefabProject);
  await saveProject(scriptFile, scriptProject);
  const primary = await fs.readFile(prefabFile);
  phase = 'autosave prefab UI draft';
  const editor = await launch(prefabFile, prefabProject.name);
  await editor.locator('[data-workspace-tab="ui"]').click();
  await editor.getByLabel('界面编辑模式').getByRole('button', { name: '设计', exact: true }).click();
  await editor.getByLabel('设计页面', { exact: true }).selectOption('main');
  await editor.locator(`[data-hierarchy-id="${componentId}"]`).click();
  await editor.getByRole('button', { name: '预制体库…', exact: true }).click();
  const library = editor.getByRole('dialog', { name: '预制体库', exact: true });
  await library.getByLabel('新预制体名称', { exact: true }).fill(prefabName);
  await library.getByRole('button', { name: '从选中控件创建', exact: true }).click();
  await library.getByRole('button', { name: '关闭预制体库', exact: true }).click();
  await expect.poll(async () => (await readJson(prefabFile + '.autosave').catch(() => undefined))?.uiDraft?.ui.prefabs?.[0]?.name, { timeout: 15000 }).toBe(prefabName);
  const recovery = await readJson(prefabFile + '.autosave');
  assert.equal(recovery.projectDirty, false);
  assert.equal(projectSchema.parse(recovery.project).schemaVersion, 1);
  assert.equal(projectDraftSchema.parse(recovery.uiDraft).schemaVersion, 11);
  assert.deepEqual(await fs.readFile(prefabFile), primary);
  await editor.screenshot({ path: path.join(output, 'prefab-recovery.png') });
  checks.push('新建预制体后，真实自动恢复保留格式 1 主工程和格式 11 界面草稿，未改原文件。');

  phase = 'close, save and reopen prefab';
  await windowClose(true);
  await assert.rejects(fs.access(prefabFile + '.autosave'), { code: 'ENOENT' });
  const savedPrefab = projectSchema.parse(await readJson(prefabFile));
  assert.equal(savedPrefab.schemaVersion, 11);
  assert.deepEqual(savedPrefab.ui.prefabs, recovery.uiDraft.ui.prefabs);
  const reopened = await launch(prefabFile, prefabProject.name);
  await expect(reopened.locator('.dirty-dot')).toHaveCount(0);
  assert.equal((await reopened.evaluate(() => window.studio!.getInitial())).project.ui.prefabs?.[0]?.name, prefabName);
  await windowClose(false);
  checks.push('窗口关闭确认选择保存后退出码为 0；重新打开已保存预制体且没有恢复草稿。');

  phase = 'create script function from format 1';
  const blueprint = await launch(scriptFile, scriptProject.name);
  await blueprint.locator('[data-workspace-tab="blueprint"]').click();
  await blueprint.getByLabel('蓝图资源', { exact: true }).selectOption('graph:' + startingGraph.id);
  await blueprint.getByRole('combobox', { name: '新建组件或脚本', exact: true }).selectOption('function');
  const script = blueprint.getByRole('region', { name: '脚本实现', exact: true });
  const name = script.getByRole('textbox', { name: '脚本名称', exact: true });
  await name.fill(scriptName); await name.press('Enter');
  await expect.poll(async () => (await readJson(scriptFile + '.autosave').catch(() => undefined))?.project?.blueprints?.find((graph: { name: string }) => graph.name === scriptName)?.name, { timeout: 15000 }).toBe(scriptName);
  assert.equal(projectSchema.parse((await readJson(scriptFile + '.autosave')).project).schemaVersion, 11);
  await windowClose(true);
  await assert.rejects(fs.access(scriptFile + '.autosave'), { code: 'ENOENT' });
  const savedScript = projectSchema.parse(await readJson(scriptFile));
  assert.equal(savedScript.schemaVersion, 11);
  assert.ok(savedScript.blueprints.find(graph => graph.name === scriptName)?.script);
  const reopenedScript = await launch(scriptFile, scriptProject.name);
  await expect(reopenedScript.locator('.dirty-dot')).toHaveCount(0);
  assert.ok((await reopenedScript.evaluate(() => window.studio!.getInitial())).project.blueprints.find(graph => graph.name === scriptName)?.script);
  await windowClose(false);
  checks.push('格式 1 工程新建普通脚本函数后自动恢复、正常关窗保存和重开均保留格式 11 与源码。');
  assert.deepEqual(errors, []);
  report.status = 'passed';
  await fs.writeFile(path.join(output, 'saved-evidence.json'), JSON.stringify({ savedPrefab, savedScript, recovery }, null, 2));
} catch (error) {
  report.status = 'failed'; report.phase = phase; report.error = String(error); process.exitCode = 1;
  console.error(phase, error);
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
} finally {
  await app?.close().catch(() => undefined);
  report.cleanup = await cleanVerificationDirectories(output, ['project', 'profile']);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(output);
}
