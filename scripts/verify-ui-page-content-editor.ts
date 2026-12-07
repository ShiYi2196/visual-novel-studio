import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { uiPageContentKey } from '../src/core/content-browser';
import { createProject } from '../src/core/model';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { workbenchSaveState } from './lib/ui-design-controls';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('验收必须使用隔离开发版。');
const root = path.resolve('.');
const output = path.join(root, 'artifacts', 'ui-page-content-2026-11-30', 'run-' + randomUUID());
const fixture = path.join(output, 'project'), profile = path.join(output, 'profile');
const projectFile = path.join(fixture, 'project.vns.json');
const project = createProject('界面蓝图资源入口验收');
const first = { id: 'rain_tower_one', name: '雨塔接待处', modal: true, components: [] };
const second = { ...first, id: 'rain_tower_two' };
project.ui.customPages.push(first, second);
const pageKey = uiPageContentKey(second.id);
const checks: string[] = [], rendererErrors: string[] = [];
let app: ElectronApplication | undefined, main: Page | undefined, error: unknown, exitCode: number | null = null;
const header = () => main!.locator('.ui-editor-header');
const dock = () => main!.locator('.content-browser.content-dock');
const expectPage = async (mode: string) => {
  await expect(header()).toHaveAttribute('data-ui-page-blueprint', pageKey);
  await expect(header()).toHaveAttribute('data-ui-page-view', mode);
};

try {
  await fs.mkdir(fixture, { recursive: true });
  await saveProject(projectFile, project);
  const before = await fs.readFile(projectFile, 'utf8');
  app = await launchDesktopFixture({ root, projectFile, profile });
  main = await app.firstWindow();
  main.on('pageerror', failure => rendererErrors.push(failure.message));
  await expect(main.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
  if (!await dock().isVisible()) await main.keyboard.press('Control+Space');
  await expect(dock()).toBeVisible();
  await dock().getByRole('textbox', { name: '搜索资源和蓝图' }).fill(first.name);
  await expect(dock().locator('[data-content-key^="ui-page:"]')).toHaveCount(2);
  const selected = dock().locator(`[data-content-key="${pageKey}"]`);
  await expect(selected).toContainText('界面蓝图');
  await selected.dblclick();
  await expectPage('design');
  await expect(main.getByLabel('设计页面', { exact: true })).toHaveValue(second.id);
  checks.push('停靠资源窗搜索两个同名页面，双击准确进入第二个稳定 ID。');

  const modes = header().getByLabel('界面编辑模式');
  await modes.getByRole('button', { name: '事件图', exact: true }).click();
  await expectPage('events');
  await expect(main.locator('.ui-event-empty').getByRole('heading')).toContainText(second.name);
  await modes.getByRole('button', { name: '动画', exact: true }).click();
  await expectPage('animation');
  await expect(main.getByText('此页面还没有动画。', { exact: true })).toBeVisible();
  await main.screenshot({ path: path.join(output, 'page-content-animation.png') });
  checks.push('切换事件和动画保持原页面，无事件图和动画仍不创建资源。');

  await main.keyboard.press('Control+Space');
  const opened = app.waitForEvent('window');
  await dock().getByRole('button', { name: /在独立资源窗口中打开/ }).click();
  const window = await opened;
  window.on('pageerror', failure => rendererErrors.push(failure.message));
  const browser = window.locator('.content-browser.content-detached');
  await browser.getByRole('textbox', { name: '搜索资源和蓝图' }).fill(first.name);
  const detached = browser.locator(`[data-content-key="${pageKey}"]`);
  await detached.dblclick();
  await expectPage('design');
  await detached.click({ button: 'right' });
  await browser.getByRole('menuitem', { name: '打开事件图', exact: true }).click();
  await expectPage('events');
  await detached.click({ button: 'right' });
  await browser.getByRole('menuitem', { name: '打开动画', exact: true }).click();
  await expectPage('animation');
  await expect(workbenchSaveState(main)).toHaveAttribute('data-unsaved', 'false');
  assert.equal(await fs.readFile(projectFile, 'utf8'), before);
  checks.push('独立资源窗可打开同一资产的全部模式，不留下待保存界面或磁盘修改。');

  await detached.click({ button: 'right' });
  await browser.getByRole('menuitem', { name: '复制界面蓝图', exact: true }).click();
  await expect(header()).not.toHaveAttribute('data-ui-page-blueprint', pageKey);
  await expect(header()).toHaveAttribute('data-ui-page-view', 'design');
  await expect(main.getByLabel('设计页面', { exact: true }).locator('option:checked')).toHaveText(first.name + ' 副本');
  await expect(workbenchSaveState(main)).toHaveAttribute('data-unsaved', 'true');
  assert.equal(await fs.readFile(projectFile, 'utf8'), before);
  await main.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(workbenchSaveState(main)).toHaveAttribute('data-unsaved', 'false');
  assert.deepEqual(rendererErrors, []);
  checks.push('独立资源窗复制后定位独立页面，工程尚未写盘，一次撤销恢复。');
} catch (failure) {
  error = failure;
  if (main) await main.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
} finally {
  try {
    if (app) {
      const child = app.process();
      await app.close();
      await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true);
      exitCode = child.exitCode;
    }
    assert.deepEqual((await cleanVerificationDirectories(output, ['project', 'profile'])).errors, []);
  } catch (failure) { error ??= failure; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ ok: !error, checks, rendererErrors, exitCode, error: error instanceof Error ? error.stack : error }, null, 2));
}
if (error) throw error;
console.log('通过：' + path.join(output, 'report.json'));
