import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

assert.ok(!process.env.VNS_INSTALLED_EXE, '请使用同轮源码编译的开发版。');
const root = path.resolve('.');
const artifactRoot = path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/creator-backlog-2026-12-01/character-appearance');
const output = path.join(artifactRoot, 'editor', `run-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
const fixture = path.join(output, 'fixture'), projectFile = path.join(fixture, 'project.vns.json'), profile = path.join(output, 'profile');
const project = createProject('角色表情与非发言状态验收');
project.assets.push({ id: 'portrait', name: '验收立绘', path: 'portrait.svg', kind: 'image', width: 160, height: 280 });
project.characters = [
  { id: 'hero', name: '主角', color: '#ffffff', defaultExpressionId: 'happy', expressions: [{ id: 'normal', name: '平静', assetId: 'portrait' }, { id: 'happy', name: '开心', assetId: 'portrait' }, { id: 'listen', name: '倾听', assetId: 'portrait' }], nonSpeakerAppearance: { mode: 'expression', expressionId: 'listen' } },
  { id: 'friend', name: '朋友', color: '#ffffff', expressions: [{ id: 'normal', name: '平静', assetId: 'portrait' }], nonSpeakerAppearance: { mode: 'color', tint: '#6688aa', opacity: .4 } },
];
const passage = project.nodes.find(node => node.kind === 'passage')!;
passage.lines = [{ id: 'one', speakerId: 'hero', text: '第一句', actions: [] }, { id: 'two', speakerId: 'friend', text: '第二句', actions: [] }];
let app: ElectronApplication | undefined;
let page: Page | undefined;
const checks: string[] = [], errors: string[] = [];
const report: Record<string, unknown> = { status: 'running', checks, errors, temporaryPaths: [fixture, profile] };
const record = (name: string) => { checks.push(name); console.log(`通过：${name}`); };
try {
  await fs.mkdir(fixture, { recursive: true });
  await fs.writeFile(path.join(fixture, 'portrait.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="280"><rect width="160" height="280" fill="#b95051"/></svg>');
  await saveProject(projectFile, withAuthorWorkflowFormat(project));
  app = await launchDesktopFixture({ root, profile, projectFile });
  page = await app.firstWindow(); page.setDefaultTimeout(12000); page.on('pageerror', error => errors.push(error.message));
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
  await page.locator('[data-workspace-tab="characters"]').click();
  await page.locator('.character-item[data-character-id="hero"]').click();
  await page.getByRole('tab', { name: '表情', exact: true }).click();
  const panel = page.getByRole('tabpanel', { name: '表情', exact: true });
  await expect(panel.getByRole('radio', { name: '非发言时切换表情' })).toBeChecked();
  await expect(panel.getByLabel('角色默认表情')).toHaveValue('happy');
  await panel.getByRole('radio', { name: '非发言时变色' }).check();
  await panel.getByRole('button', { name: '调色' }).click();
  const palette = page.getByRole('dialog', { name: '非发言立绘调色' });
  await palette.getByLabel('非发言时不透明度').focus();
  await page.keyboard.press('Home');
  await expect(palette.getByLabel('非发言时不透明度')).toHaveValue('0');
  await expect(palette.getByLabel('非发言时立绘预览').locator(':scope > div')).toHaveCSS('opacity', '0');
  await page.screenshot({ path: path.join(output, '01-color-window.png') });
  await palette.getByRole('button', { name: '完成' }).click();
  await panel.locator('.expression-editor').filter({ has: page.getByRole('img', { name: '开心', exact: true }) }).getByRole('button', { name: '删除表情' }).click();
  const replacement = page.getByRole('dialog', { name: '删除角色表情' });
  await replacement.getByLabel('替代表情').selectOption('listen');
  await replacement.getByRole('button', { name: '删除表情' }).click();
  await expect(panel.getByLabel('角色默认表情')).toHaveValue('listen');
  record('表情默认值、非发言单选与全透明配置');
  await page.locator('.character-item[data-character-id="friend"] > button:first-child').click();
  await page.getByRole('tab', { name: '表情', exact: true }).click();
  const friendPanel = page.getByRole('tabpanel', { name: '表情', exact: true });
  await expect(friendPanel.getByRole('radio', { name: '非发言时变色' })).toBeChecked();
  await page.getByRole('button', { name: '保存工程', exact: true }).click();
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.project-title strong')).toHaveText(project.name);
  await page.locator('[data-workspace-tab="characters"]').click();
  await expect(page.locator('.character-item[data-character-id="hero"] .character-portrait img')).toHaveCount(1);
  record('保存重开与目录默认表情头像');
  const deleteButton = page.locator('.character-item[data-character-id="friend"] button[aria-label^="删除角色"]');
  page.once('dialog', dialog => dialog.accept());
  await deleteButton.click();
  await expect(page.locator('.character-item[data-character-id="friend"]')).toHaveCount(0);
  record('目录行删除不触发行选择');
  await page.keyboard.press('Control+z');
  await expect(page.locator('.character-item[data-character-id="friend"]')).toBeVisible();
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  record('撤销删除，恢复角色且回到已保存状态');
  assert.deepEqual(errors, []);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
} finally {
  if (app) { const child = app.process(); await app.close(); report.processExited = child.exitCode !== null || child.signalCode !== null; }
  await fs.mkdir(output, { recursive: true });
  try { report.cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']); } catch (error) { report.cleanupError = String(error); report.status = 'failed'; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
if (report.status !== 'passed') process.exitCode = 1;
