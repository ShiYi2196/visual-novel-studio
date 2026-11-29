import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { createProject, type Project } from '../../src/core/model';
import { prepareProjectRecovery, serializeProjectRecovery, writeProjectRecovery } from '../../src/desktop/project-store';
import type { ReviewDesktopContext } from './review-desktop-context';
import { reviewDialogs } from './review-native-dialog';
import { openStoryMode } from './story-workspace';

export async function checkReviewDraftOwnership(context: ReviewDesktopContext) {
  const { page, profile, projectFile, fixtureDirectory, check, capture, evidence } = context;
  const dialogs = await reviewDialogs(context), hostBytes = await fs.readFile(projectFile);
  const draftRoot = path.join(profile, 'draft.vns.json'), shared = draftRoot + '.autosave';
  const savedPath = path.join(fixtureDirectory, '首次保存的作品A', 'project.vns.json');
  await fs.mkdir(path.dirname(savedPath)); await assert.rejects(fs.stat(savedPath), { code: 'ENOENT' });
  const workName = '未保存的作品 A', refusedName = '不可覆盖他人草稿的作品 C', text = '只有 A 作者编辑过的对白。';
  const foreign = createProject('外部替入的未保存作品 B'), first = foreign.nodes.find(item => item.kind === 'passage');
  assert.ok(first?.lines[0]); first.lines[0].text = 'B 作者的独立未保存内容。';
  const dialog = page.getByRole('dialog', { name: '新建作品', exact: true });
  const title = page.locator('.project-title'), dirty = page.locator('.dirty-dot'), line = page.getByLabel('第1行对白', { exact: true });
  const createBlank = async (name: string) => {
    await page.getByRole('button', { name: '新建工程', exact: true }).click();
    await dialog.getByLabel('作品名称', { exact: true }).fill(name); await dialog.getByRole('combobox').selectOption('blank');
    await dialog.getByRole('button', { name: '创建作品', exact: true }).click();
  };
  const current = () => page.evaluate(() => window.studio!.getInitial());
  const readDraft = async () => JSON.parse(await fs.readFile(shared, 'utf8')) as { project: Project; projectDirty: boolean };
  const firstText = (project: Project) => project.nodes.find(item => item.kind === 'passage')?.lines[0].text;
  const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');
  let editingId = '', sharedBytes: Buffer = Buffer.alloc(0), savedBytes: Buffer = Buffer.alloc(0);
  const stages: { phase: string; sha256: string }[] = [];
  const unchangedDraft = async (phase: string) => {
    const actual = await fs.readFile(shared); assert.deepEqual(actual, sharedBytes, `${phase}不应移除或改写 B 的共享草稿。`);
    stages.push({ phase, sha256: digest(actual) });
  };
  await check('真实新建未保存的 A，自动恢复写入作品身份和最新对白', async () => {
    await createBlank(workName); await expect(dialog).toHaveCount(0); await expect(title.locator('strong')).toHaveText(workName);
    const session = await current(); assert.equal(session.path, null); editingId = session.project.id;
    assert.notEqual(editingId, context.project.id); assert.notEqual(editingId, foreign.id);
    evidence.unsavedDraftId = editingId;
    await openStoryMode(page, 'script'); await line.fill(text); await line.press('Tab'); await expect(dirty).toHaveCount(1);
    await expect.poll(async () => { const draft = await readDraft(); return [draft.project.id, firstText(draft.project), draft.projectDirty]; }, { timeout: 15_000 }).toEqual([editingId, text, true]);
    await capture('未保存作品A持有共享恢复稿');
  });
  await check('把 B 放入共享草稿后首次保存 A：磁盘工程是 A，B 的草稿字节保留', async () => {
    await writeProjectRecovery(draftRoot, serializeProjectRecovery(prepareProjectRecovery(foreign, { projectDirty: true })), false);
    sharedBytes = await fs.readFile(shared); const injected = await readDraft();
    assert.equal(injected.project.id, foreign.id); assert.equal(firstText(injected.project), firstText(foreign)); await unchangedDraft('替入后');
    await dialogs.queue({ kind: 'save', path: savedPath }); await page.getByRole('button', { name: '保存工程', exact: true }).click();
    await expect(title).toHaveAttribute('title', savedPath); await expect(dirty).toHaveCount(0);
    const session = await current(); assert.equal(session.path, savedPath); assert.equal(session.project.id, editingId);
    savedBytes = await fs.readFile(savedPath); const saved = JSON.parse(savedBytes.toString('utf8')) as Project;
    assert.equal(saved.id, editingId); assert.equal(saved.name, workName); assert.equal(firstText(saved), text);
    await unchangedDraft('首次保存 A 后'); await capture('作品A首次保存且B草稿保留');
  });
  await check('新建 C 时显示冲突并保留 A 会话、C 的输入和 B 可恢复的草稿', async () => {
    await createBlank(refusedName);
    const error = dialog.getByRole('alert'); await expect(error).toBeVisible(); await expect(error).toContainText('作品未创建');
    await expect(error).toContainText(/(?:草稿|恢复稿|恢复副本).*(?:改变|变化|保留|占用|冲突)/);
    await expect(dialog.getByLabel('作品名称', { exact: true })).toHaveValue(refusedName);
    const message = await error.innerText(); const session = await current();
    assert.equal(session.path, savedPath); assert.equal(session.project.id, editingId); assert.equal(firstText(session.project), text);
    await unchangedDraft('新建 C 被拒绝后'); await capture('创建C被拒绝且保留表单和A会话');
    await dialog.getByRole('button', { name: '取消', exact: true }).click(); await expect(dialog).toHaveCount(0);
    await expect(title.locator('strong')).toHaveText(workName); await expect(line).toHaveValue(text); await expect(dirty).toHaveCount(0);
    assert.deepEqual(await fs.readFile(savedPath), savedBytes); assert.deepEqual(await fs.readFile(projectFile), hostBytes);
    await page.getByRole('button', { name: '项目窗口', exact: true }).click();
    const hub = page.getByRole('main', { name: '项目窗口', exact: true }); await expect(hub.locator('.project-recovery')).toContainText(foreign.name);
    await expect(hub.getByRole('button', { name: '恢复未保存工程', exact: true })).toBeEnabled(); await capture('项目窗口仍提供作品B的恢复入口');
    await hub.getByRole('button', { name: '返回当前工程', exact: true }).click(); await expect(hub).toHaveCount(0); await unchangedDraft('返回当前工程后');
    const native = await dialogs.records(); assert.deepEqual(native.map(item => [item.kind, item.title, item.selected, item.unexpected]), [['save', '保存作品', savedPath, undefined]]);
    evidence.draftOwnership = { editingId, foreignId: foreign.id, foreignText: firstText(foreign), rejectedName: refusedName, rejectedMessage: message, savedSha256: digest(savedBytes), stages, native,
      injection: '只在本组独立 profile 原子替入外部未保存 B 的真实恢复文件、预设另存位置。两次新建、首次保存以及作者可见的拒绝提示均由实际桌面交互触发。' };
  });
}
