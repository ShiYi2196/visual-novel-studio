import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import type { Project } from '../src/core/model';
import { saveProject } from '../src/desktop/project-store';
import { quickPerformanceFixture } from '../tests/fixtures/quick-performance';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories, type VerificationCleanup } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('仅在统一构建后的开发版验收。');
const root = path.resolve('.');
const output = path.join(root, 'artifacts/quick-performance-2026-11-27', `run-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
const fixtureDirectory = path.join(output, 'fixture');
const projectFile = path.join(fixtureDirectory, 'project.vns.json');
const profile = path.join(output, 'profile');
const fixture = quickPerformanceFixture();
const report = { checks: [] as string[], errors: [] as string[], phase: '准备夹具', cleanup: undefined as VerificationCleanup | undefined, passed: false };
let app: ElectronApplication | undefined;
let page: Page | undefined;

try {
  await fs.mkdir(fixtureDirectory, { recursive: true });
  assert.deepEqual(fixture.issues, []);
  await fs.writeFile(path.join(fixtureDirectory, 'portrait.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jcWQAAAAASUVORK5CYII=', 'base64'));
  await fs.writeFile(path.join(fixtureDirectory, 'wrong.wav'), Buffer.alloc(44));
  await saveProject(projectFile, fixture.project);
  app = await launchDesktopFixture({ root, projectFile, profile });
  page = await app.firstWindow();
  page.on('pageerror', error => report.errors.push(error.message));
  await expect(page.locator('.project-title strong')).toHaveText(fixture.project.name);
  await openStoryMode(page, 'text');
  const text = page.getByLabel('中文文本剧本', { exact: true });
  const open = page.getByRole('button', { name: '快捷演出', exact: true });
  const dialog = page.getByRole('dialog', { name: '快捷演出', exact: true });
  const scope = dialog.getByLabel('添加范围', { exact: true });
  const advanced = dialog.getByText('高级：批量添加其他演出', { exact: true });
  const commandCount = (value: string) => [...value.matchAll(/^@显示角色$/gm)].length;
  const apply = (count: number) => dialog.getByRole('button', { name: `添加到 ${count} 句台词`, exact: true });
  const close = () => dialog.getByRole('button', { name: '关闭快捷演出', exact: true }).click();
  const undo = page.getByRole('button', { name: '撤销文本修改', exact: true });
  const redo = page.getByRole('button', { name: '重做文本修改', exact: true });
  const original = await text.inputValue();
  const firstDialogue = original.indexOf('第一行。');
  const secondDialogueEnd = original.indexOf('保留表情。') + '保留表情。'.length;
  assert.ok(firstDialogue >= 0 && secondDialogueEnd > firstDialogue, '缺少用于范围验收的台词');
  const selectText = async (start: number, end = start, contextMenu = false) => {
    const selected = await text.evaluate((element, options) => {
      const area = element as HTMLTextAreaElement;
      area.focus(); area.setSelectionRange(options.start, options.end);
      if (options.contextMenu) area.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 420, clientY: 250 }));
      return [area.selectionStart, area.selectionEnd];
    }, { start, end, contextMenu });
    assert.deepEqual(selected, [start, end]);
  };

  report.phase = '台词只有光标时默认本章，可预览本段与整部作品';
  await selectText(firstDialogue + 1);
  await open.click();
  await expect(scope).toHaveValue('chapter');
  await expect(scope.locator('option[value="selected"]')).toHaveCount(0);
  await expect(dialog.getByLabel('批量演出类型')).not.toBeVisible();
  await expect(apply(2)).toBeEnabled();
  await expect(dialog.getByText(/1 句旁白、2 句无可用立绘、2 句已有演出/)).toBeVisible();
  await expect(dialog.getByText(/另一个章节/)).toHaveCount(0);
  await scope.selectOption('passage');
  await expect(apply(1)).toBeEnabled();
  await expect(dialog.getByText(/第一行/)).toBeVisible();
  await expect(dialog.getByText(/也能补上/)).toHaveCount(0);
  await scope.selectOption('all');
  await expect(apply(3)).toBeEnabled();
  await expect(dialog.getByText(/另一个章节/)).toBeVisible();
  await page.screenshot({ path: path.join(output, '01-preview.png') });
  await close();
  await expect(text).toHaveValue(original);
  report.checks.push(report.phase);

  report.phase = '显式文本选区默认只处理所选台词，右键可一次应用并撤销重做';
  await selectText(firstDialogue, secondDialogueEnd);
  await open.click();
  await expect(scope).toHaveValue('selected');
  await expect(apply(1)).toBeEnabled();
  await expect(dialog.getByText(/1 句已有演出/)).toBeVisible();
  await close();
  await selectText(firstDialogue, secondDialogueEnd, true);
  await page.getByRole('menuitem', { name: '为选中台词添加演出…', exact: true }).click();
  await expect(scope).toHaveValue('selected');
  await expect(apply(1)).toBeEnabled();
  await apply(1).click();
  const selected = await text.inputValue();
  expect(commandCount(selected)).toBe(1);
  expect(selected.replace(/^@显示角色\n/gm, '')).toBe(original);
  await undo.click(); await expect(text).toHaveValue(original);
  await redo.click(); await expect(text).toHaveValue(selected);
  await undo.click(); await expect(text).toHaveValue(original);
  report.checks.push(report.phase);

  report.phase = '高级保持折叠、按需求展开并计算旁白';
  await open.click(); await scope.selectOption('chapter');
  await advanced.click();
  await dialog.getByLabel('批量演出类型', { exact: true }).selectOption('pause');
  await expect(apply(6)).toBeEnabled();
  await dialog.getByLabel('包含旁白', { exact: true }).check();
  await expect(apply(7)).toBeEnabled();
  await page.screenshot({ path: path.join(output, '02-advanced.png') });
  await advanced.click(); await expect(apply(2)).toBeEnabled(); await close();
  await expect(text).toHaveValue(original);
  report.checks.push(report.phase);

  report.phase = '连续操作分别撤销、重复操作无可应用目标';
  await open.click(); await scope.selectOption('chapter'); await apply(2).click();
  const chapter = await text.inputValue(); expect(commandCount(chapter)).toBe(2);
  await open.click(); await scope.selectOption('all'); await expect(apply(1)).toBeEnabled(); await apply(1).click();
  await open.click(); await scope.selectOption('all');
  await expect(dialog.getByText('没有需要添加演出的台词', { exact: true })).toBeVisible();
  await expect(apply(0)).toBeDisabled(); await close();
  await undo.click(); await expect(text).toHaveValue(chapter);
  await undo.click(); await expect(text).toHaveValue(original);
  await redo.click(); await redo.click();
  await page.getByRole('button', { name: '保存工程', exact: true }).click();
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  const saved = JSON.parse(await fs.readFile(projectFile, 'utf8')) as Project;
  assert.equal(commandCount(saved.scriptText!.content), 3);
  assert.equal(saved.scriptText!.content.replace(/^@显示角色\n/gm, ''), fixture.source);
  assert.deepEqual(saved.nodes.flatMap(node => node.kind === 'passage' ? node.lines.filter(line => line.actions.some(action => action.kind === 'show' && !action.expressionId)).map(line => line.id) : []), ['free', 'derived', 'other']);
  report.checks.push(report.phase);

  report.phase = '模块编辑可选择当前段落';
  await openStoryMode(page, 'script');
  await page.locator('#line-free').click();
  await open.click(); await expect(scope).toHaveValue('passage');
  await expect(dialog.getByText('没有需要添加演出的台词', { exact: true })).toBeVisible();
  await close();
  report.checks.push(report.phase);
  report.passed = report.errors.length === 0;
} catch (error) {
  report.errors.push(error instanceof Error ? error.stack ?? error.message : String(error));
  if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
} finally {
  try {
    if (app) {
      const process = app.process(); await app.close();
      assert.ok(process.exitCode !== null || process.signalCode !== null, '验收进程未退出，保留隔离夹具。');
    }
    report.cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']);
    assert.deepEqual(report.cleanup.errors, []);
  } catch (error) {
    report.passed = false; report.errors.push(String(error));
  }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`${report.passed ? '通过' : '失败'}：${path.join(output, 'report.json')}`);
}
if (!report.passed) process.exitCode = 1;
