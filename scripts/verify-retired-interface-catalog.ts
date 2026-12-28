import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { loadProject, saveProject } from '../src/desktop/project-store';
import { adopt, bundledSource, expectCandidate, install } from '../tests/helpers/extension-packages';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (installedExecutable) throw new Error('本专项仅使用隔离的开发构建。');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const parent = path.join(root, 'artifacts/retire-interface-presets-2026-11-28/editor');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const scratch = path.join(output, 'scratch'), profile = path.join(scratch, 'profile');
const projectFile = path.join(scratch, 'work/project.vns.json');
const checks: string[] = [], screenshots: string[] = [], errors: string[] = [];
const processes: { pid: number | undefined; exitCode: number | null; signal: string | null }[] = [];
const expectedIds = ['studio.card-catalog', 'studio.growth', 'studio.inventory', 'studio.tide-archive'];
let app: ElectronApplication | undefined, main: Page | undefined, manager: Page | undefined, failure = '';
const read = async () => (await loadProject(projectFile, undefined, null)).project;
const record = (text: string) => { checks.push(text); console.log('通过：' + text); };
async function shot(name: string) {
  await manager!.screenshot({ path: path.join(output, name + '.png') });
  screenshots.push(name + '.png');
}
async function open() {
  app = await launchDesktopFixture({ root, profile, projectFile });
  main = await app.firstWindow();
  main.on('pageerror', error => errors.push(error.message));
  await expect(main.locator('.project-title strong')).toHaveText('撤下界面预设验收', { timeout: 45_000 });
  const opened = app.waitForEvent('window', { predicate: page => page !== main });
  await main.getByRole('button', { name: '扩展', exact: true }).click();
  manager = await opened;
  manager.on('pageerror', error => errors.push(error.message));
  await manager.waitForURL('**#extensions');
  manager.setDefaultTimeout(15_000);
  await expect(manager.getByRole('region', { name: '扩展列表', exact: true })).toBeVisible();
  await expect(manager.locator('.extension-catalog-heading')).not.toContainText('正在读取');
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
  app = undefined; main = undefined; manager = undefined;
  assert.equal(child.exitCode, 0);
}
const ids = () => manager!.locator('.extension-card').evaluateAll(cards => cards.map(card => card.getAttribute('data-extension-id')!).sort());

try {
  const installed = expectCandidate(install(createProject('撤下界面预设验收'), bundledSource('studio.wayfarer')));
  const project = adopt(installed, 'studio.wayfarer', 'dialogue');
  const text = project.ui.components.find(component => component.kind === 'text' && component.page === 'say');
  assert.ok(text);
  text.name = '作者改过的对白对象';
  await fs.mkdir(path.dirname(projectFile), { recursive: true });
  await saveProject(projectFile, project);
  const original = await read();
  await open();
  await expect.poll(ids).toEqual(expectedIds);
  await expect(manager!.locator('.extension-card [data-extension-cover="ready"]')).toHaveCount(expectedIds.length);
  await shot('01-gameplay-catalog');
  record('默认本机列表显示四个选装玩法，退役样例和内置资源不作为可选扩展显示。');

  await manager!.getByRole('button', { name: '本项目使用', exact: true }).click();
  await expect.poll(ids).toEqual(['studio.wayfarer']);
  await manager!.locator('[data-extension-id="studio.wayfarer"]').click();
  await expect(manager!.getByRole('region', { name: '扩展详情', exact: true })).toContainText('行旅 · 对话与选项');
  await expect(manager!.locator('.extension-page-viewport')).toBeVisible();
  await shot('02-existing-page-preserved');
  assert.deepEqual(await read(), original);
  record('已有作品中的行旅页面仍可查看与预览，作者修改、来源和采用记录没有被移除。');

  await manager!.getByRole('button', { name: '本机可用', exact: true }).click();
  await expect.poll(ids).toEqual(expectedIds);
  await manager!.locator('[data-extension-id="studio.tide-archive"]').click();
  await manager!.getByRole('button', { name: '添加到项目', exact: true }).click();
  const review = manager!.getByRole('region', { name: '影响预览', exact: true });
  await expect(review).toBeVisible();
  await review.getByRole('button', { name: '确认添加', exact: true }).click();
  await expect(review).toBeHidden();
  await expect(manager!.getByRole('region', { name: '扩展详情', exact: true })).toContainText('场景交互');
  await manager!.getByRole('button', { name: '保存作品', exact: true }).click();
  await expect.poll(async () => (await read()).extensions?.installed.map(item => item.id).sort()).toEqual(['studio.tide-archive', 'studio.wayfarer']);
  const saved = await read();
  assert.deepEqual(saved.ui.components, original.ui.components);
  assert.deepEqual(saved.ui.pages, original.ui.pages);
  assert.deepEqual(saved.ui.instances, original.ui.instances);
  assert.deepEqual(saved.nodes, original.nodes);
  assert.deepEqual(saved.extensions?.adoptions, original.extensions?.adoptions);
  await shot('03-gameplay-added');
  await close();
  await open();
  await expect.poll(ids).toEqual(expectedIds);
  await manager!.getByRole('button', { name: '本项目使用', exact: true }).click();
  await expect.poll(ids).toEqual(['studio.tide-archive', 'studio.wayfarer']);
  assert.deepEqual(await read(), saved);
  record('保留的场景交互可实际添加，保存重开后蓝图和旧对白页面均保持；撤下的包不会重新进入默认列表。');
  await fs.writeFile(path.join(output, 'saved-project.json'), JSON.stringify(saved, null, 2));
  await close();
  assert.deepEqual(errors, []);
} catch (error) {
  failure = error instanceof Error ? error.stack ?? error.message : String(error);
  if (manager && !manager.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  if (app) await close().catch(error => { failure += '\n关闭失败：' + String(error); });
  const cleanup = app ? { removed: [], absent: [], errors: [{ path: scratch, error: '验收进程未正常结束，保留现场。' }] } : await cleanVerificationDirectories(output, ['scratch']);
  const report = { success: !failure && errors.length === 0 && cleanup.errors.length === 0, checks, screenshots, errors, failure, processes, cleanup };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ report: path.join(output, 'report.json'), success: report.success, checks: checks.length }));
  if (!report.success) process.exitCode = 1;
}
