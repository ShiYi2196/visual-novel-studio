import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

// 历史验收（2026-11-28）：限松风仍为默认模板的旧开发构建。当前模板库使用 verify-template-library.ts 验收。
if (installedExecutable) throw new Error('本专项只使用对应的历史开发构建。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/retire-interface-templates-2026-11-28/editor');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const scratch = path.join(output, 'scratch'), profile = path.join(scratch, 'profile'), projects = path.join(scratch, 'projects');
const gameplayId = 'builtin:studio-martial-growth', gameplayName = '松风手札 · 一日入门';
const checks: string[] = [], screenshots: string[] = [], errors: string[] = [];
const processes: { pid: number | undefined; exitCode: number | null; signal: string | null }[] = [];
let app: ElectronApplication | undefined, page: Page | undefined, failure = '';
const read = async (file: string) => parseProject(JSON.parse(await fs.readFile(file, 'utf8'))).project;
const hub = () => page!.getByRole('main', { name: '项目窗口', exact: true });
const library = () => page!.getByRole('button', { name: '模板库', exact: true });
const hubInfo = () => page!.evaluate(() => window.studio!.getProjectHub!());
const record = (text: string) => { checks.push(text); console.log('通过：' + text); };
async function shot(name: string) {
  await page!.screenshot({ path: path.join(output, name + '.png') });
  screenshots.push(name + '.png');
}
async function open() {
  app = await launchDesktopFixture({ root, profile, projectHub: true });
  page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', error => errors.push(error.message));
  await expect(hub()).toBeVisible({ timeout: 45_000 });
}
async function close() {
  if (!app) return;
  const current = app, child = current.process();
  await current.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(item => !item.webContents.getURL().includes('#'));
    if (!window) throw new Error('主窗口不存在');
    setTimeout(() => window.close(), 100);
  });
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 20_000 }).toBe(true);
  processes.push({ pid: child.pid, exitCode: child.exitCode, signal: child.signalCode });
  app = undefined; page = undefined;
  assert.equal(child.exitCode, 0);
}

try {
  await fs.mkdir(projects, { recursive: true });
  await open();
  assert.deepEqual((await hubInfo()).templates.map(item => item.id), [gameplayId]);
  const starts = hub().getByRole('group', { name: '选择项目模板' });
  await expect(starts.getByRole('button')).toHaveCount(2);
  await expect(starts).toContainText('空白项目');
  await expect(starts).toContainText(gameplayName);
  await expect(starts).not.toContainText('行旅入门');
  await expect(starts).not.toContainText('中性入门');
  await shot('01-new-project');
  await library().click();
  await expect(hub().locator('.template-library-card')).toHaveCount(1);
  await expect(hub().getByRole('article', { name: '模板 ' + gameplayName, exact: true })).toContainText('内置模板');
  await shot('02-template-library');
  record('全新本机库的新建项目仅有空白和松风玩法，模板库仅保留松风玩法，两个纯界面模板已撤下。');

  await hub().getByRole('button', { name: '新建项目', exact: true }).click();
  await hub().getByLabel('新项目名称', { exact: true }).fill('空白创作起点');
  await hub().getByLabel('新项目保存位置', { exact: true }).fill(projects);
  await hub().getByRole('button', { name: '创建并打开项目', exact: true }).click();
  await expect(page!.locator('.project-title strong')).toHaveText('空白创作起点', { timeout: 45_000 });
  const blank = await read(path.join(projects, '空白创作起点/project.vns.json'));
  assert.equal(blank.assets.length, 0);
  assert.equal(blank.nodes.filter(node => node.kind === 'passage').flatMap(node => node.lines).some(line => line.text), false);
  record('空白项目可从项目窗口实际创建，不夹带被撤下示例的剧情和素材。');

  await page!.getByRole('button', { name: '新建工程', exact: true }).click();
  const selector = page!.getByLabel('工程模板', { exact: true });
  await expect.poll(() => selector.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value))).toEqual(['blank', gameplayId]);
  await selector.selectOption(gameplayId);
  await page!.getByLabel('作品名称', { exact: true }).fill('玩法创作起点');
  await shot('03-editor-new-project');
  const gameplayFile = path.join(projects, '玩法创作起点/project.vns.json');
  await fs.mkdir(path.dirname(gameplayFile), { recursive: true });
  await app!.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); }, gameplayFile);
  await page!.getByRole('button', { name: '创建作品', exact: true }).click();
  await expect(page!.locator('.project-title strong')).toHaveText('玩法创作起点', { timeout: 45_000 });
  const gameplay = await read(gameplayFile), source = await read(path.join(root, 'resources/templates/studio-martial-growth/project.vns.json'));
  assert.deepEqual(gameplay.variables, source.variables);
  assert.deepEqual(gameplay.blueprints, source.blueprints);
  assert.deepEqual(gameplay.nodes, source.nodes);
  assert.notEqual(gameplay.id, source.id);
  await close();
  await open();
  await hub().locator('.recent-project-open').filter({ hasText: '玩法创作起点' }).click();
  await expect(page!.locator('.project-title strong')).toHaveText('玩法创作起点');
  assert.deepEqual(await read(gameplayFile), gameplay);
  await shot('04-gameplay-reopened');
  record('编辑器内新建入口同步精简；玩法模板可实际创建和保存重开，剧情、变量、蓝图完整且身份独立。');
  await fs.writeFile(path.join(output, 'saved-gameplay.json'), JSON.stringify(gameplay, null, 2));
  await close();

  const savedTemplate = createProject('作者保留的行旅模板');
  savedTemplate.version = '2.3.4';
  savedTemplate.variables.push({ id: 'author_points', name: '作者积分', type: 'number', initial: 23, persistent: false });
  const personalFile = path.join(profile, 'templates/builtin-studio-wayfarer/project.vns.json');
  await saveProject(personalFile, savedTemplate);
  const originalPersonal = await fs.readFile(personalFile, 'utf8');
  await open();
  const local = (await hubInfo()).templates.find(item => item.id === 'builtin:studio-wayfarer');
  assert.ok(local && !local.builtin && local.customized && local.available);
  await library().click();
  const personalCard = hub().getByRole('article', { name: '模板 作者保留的行旅模板', exact: true });
  await expect(personalCard).toContainText('我的模板');
  await expect(personalCard).not.toContainText('内置模板');
  await expect(personalCard).toContainText('原示例已不再随附');
  await shot('05-personal-template-preserved');
  await personalCard.getByRole('button', { name: '打开编辑', exact: true }).click();
  await expect(page!.locator('.project-title strong')).toHaveText('作者保留的行旅模板');
  await expect(page!.locator('.template-editing-badge')).toBeVisible();
  assert.equal(await fs.readFile(personalFile, 'utf8'), originalPersonal);
  await close();
  record('作者以前保存的副本归为“我的模板”并解释来源已撤下，仍能打开，不删除或覆盖作者内容。');
  assert.deepEqual(errors, []);
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error);
  if (page && !page.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  if (app) await close().catch(error => { failure += '\n关闭失败：' + String(error); });
  const cleanup = app ? { removed: [], absent: [], errors: [{ path: scratch, error: '进程未正常结束，保留现场。' }] } : await cleanVerificationDirectories(output, ['scratch']);
  const report = { success: !failure && errors.length === 0 && cleanup.errors.length === 0, checks, screenshots, errors, failure, processes, cleanup };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ report: path.join(output, 'report.json'), success: report.success, checks: checks.length }));
  if (!report.success) process.exitCode = 1;
}
