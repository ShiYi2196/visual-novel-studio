import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { createProject, projectSchema, type Project } from '../../src/core/model';
import { saveProject } from '../../src/desktop/project-store';
import { openStoryMode } from './story-workspace';
import { reviewDialogs } from './review-native-dialog';
import type { ReviewDesktopContext } from './review-desktop-context';
import { readSavedProjectSource } from './saved-project-data';

const conflict = (button: string, hold = false) => ({ kind: 'message' as const, title: '工程文件已被外部修改', button, hold });
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const text = (project: Project) => project.nodes.find(node => node.kind === 'passage')?.lines[0].text;

export async function checkReviewSaveConflict(context: ReviewDesktopContext) {
  const { page, projectFile, fixtureDirectory, capture, evidence } = context;
  const dialogs = await reviewDialogs(context), initial = await fs.readFile(projectFile);
  const copy = path.join(fixtureDirectory, '另存一份', 'project.vns.json');
  const existing = path.join(fixtureDirectory, '已有的目标', 'project.vns.json');
  const edited = '保留在主窗口的作者修改。';
  await openStoryMode(page, 'script');
  const line = page.getByLabel('第1行对白', { exact: true }), save = page.getByRole('button', { name: '保存工程', exact: true });
  await line.fill(edited); await line.press('Tab');
  await expect.poll(async () => (await fs.readFile(projectFile + '.autosave', 'utf8').catch(() => '')).includes(edited), { timeout: 15000 }).toBe(true);
  const replacement = createProject('外部替换的另一部作品');
  replacement.resourceSettings!.syncFolders = false;
  replacement.ui.components.push({ id: 'external_title', kind: 'text', page: 'main', text: '外部作者的标题', x: .2, y: .3, width: .6, height: .1 });
  const staged = path.join(path.dirname(projectFile), 'external-snapshot.vns.json');
  await saveProject(staged, replacement);
  const published = await readSavedProjectSource(staged, fixtureDirectory), external = published.bytes;
  assert.equal(published.externalPages, true);
  await fs.writeFile(projectFile, external);
  await dialogs.queue(conflict('比较内容'), { kind: 'message', title: '比较工程内容', button: '返回选择' }, conflict('取消'));
  await save.click();
  await expect.poll(async () => (await dialogs.records()).length).toBe(3);
  await expect(page.locator('.dirty-dot')).toHaveCount(1); await expect(line).toHaveValue(edited);
  const comparison = (await dialogs.records())[1];
  assert.match(`${comparison.message}\n${comparison.detail}`, /作品标识与当前工程不同/);
  assert.ok(`${comparison.message}\n${comparison.detail}`.includes(replacement.name));
  assert.match(comparison.detail ?? '', /磁盘内容\n[^\n]+\n[^\n]* · 1 个界面对象／组件记录/);
  assert.deepEqual(await fs.readFile(projectFile), external);
  await capture('比较并取消后仍可编辑');
  await dialogs.queue(conflict('覆盖磁盘内容', true)); await save.click();
  await expect.poll(async () => (await dialogs.records()).length).toBe(4);
  replacement.name = '覆盖确认期间又换入的作品';
  const intervening = Buffer.from(JSON.stringify(replacement)); await fs.writeFile(projectFile, intervening);
  await dialogs.queue(conflict('取消')); await dialogs.release();
  await expect.poll(async () => (await dialogs.records()).length).toBe(5);
  await expect(page.locator('.dirty-dot')).toHaveCount(1); assert.deepEqual(await fs.readFile(projectFile), intervening);
  await fs.mkdir(path.dirname(existing), { recursive: true }); await fs.writeFile(existing, intervening);
  await dialogs.queue(conflict('另存一份'), { kind: 'save', path: existing }, conflict('取消')); await save.click();
  await expect.poll(async () => (await dialogs.records()).length).toBe(8);
  await expect(page.locator('.project-title')).toHaveAttribute('title', projectFile); await expect(page.locator('.dirty-dot')).toHaveCount(1);
  assert.deepEqual(await fs.readFile(existing), intervening); assert.deepEqual(await fs.readFile(projectFile), intervening);
  await fs.mkdir(path.dirname(copy), { recursive: true });
  await dialogs.queue(conflict('另存一份'), { kind: 'save', path: copy }); await save.click();
  await expect(page.locator('.project-title')).toHaveAttribute('title', copy);
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  const copied = projectSchema.parse((await readSavedProjectSource(copy, fixtureDirectory)).value);
  assert.equal(copied.id, context.project.id); assert.equal(text(copied), edited); assert.deepEqual(await fs.readFile(projectFile), intervening);
  const finalText = '明确确认后覆盖该版本。'; await line.fill(finalText); await line.press('Tab');
  await fs.writeFile(copy, intervening);
  await dialogs.queue(conflict('覆盖磁盘内容')); await save.click();
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  const result = projectSchema.parse((await readSavedProjectSource(copy, fixtureDirectory)).value);
  assert.equal(result.id, context.project.id); assert.equal(text(result), finalText);
  assert.deepEqual(await fs.readFile(copy + '.previous'), intervening); assert.deepEqual(await fs.readFile(projectFile), intervening);
  await capture('明确覆盖后保留上一份磁盘字节');
  const records = await dialogs.records(); assert.ok(records.every(item => !item.unexpected), JSON.stringify(records));
  assert.deepEqual(records.map(item => item.selected), ['比较内容', '返回选择', '取消', '覆盖磁盘内容', '取消', '另存一份', existing, '取消', '另存一份', copy, '覆盖磁盘内容']);
  for (const record of records.filter(item => item.title === '工程文件已被外部修改')) {
    assert.deepEqual(record.buttons, ['比较内容', '另存一份', '覆盖磁盘内容', '取消']);
    assert.match(record.detail ?? '', /另一部作品/);
  }
  evidence.save = { native: records, initialSha256: digest(initial), externalSha256: digest(external), externalPublishedUiRecords: 1, preservedOriginalLocationSha256: digest(intervening),
    injection: '只在隔离文件中模拟外部作者修改，预设原生选项和另存位置；编辑、保存、比较、冲突重检与备份均用产品。' };
}
