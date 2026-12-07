import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import type { IpcMainInvokeEvent } from 'electron';
import { createProject, type Project } from '../../src/core/model';
import { requireProjectFormat } from '../../src/core/project-format';
import { projectRecoveryFile } from '../../src/desktop/project-location';
import { saveProject } from '../../src/desktop/project-store';
import { RecentProjects } from '../../src/desktop/recent-projects';
import { openStoryMode } from './story-workspace';
import type { ReviewDesktopContext } from './review-desktop-context';
import { reviewDialogs } from './review-native-dialog';
import { checkReviewHubPrivateRecovery } from './review-hub-private-recovery';
import { expectWorkbenchSaved, saveWorkbenchProject, workbenchSaveButton, workbenchSaveState } from './ui-design-controls';

const fieldId = 'review_discardable_draft', originalName = '原位置标题对象';
export function addReviewRelocationFixture(project: Project) {
  requireProjectFormat(project, 13);
  project.ui.components.push({ id: fieldId, name: originalName, kind: 'panel', objectRoot: true, text: '', page: 'main', x: .1, y: .25, width: .5, height: .1 });
}
const label = (project?: Project) => project?.ui.components.find(item => item.id === fieldId)?.name;
const line = (project: Project) => project.nodes.find(node => node.kind === 'passage')?.lines[0].text;

async function openObjectName({ page }: ReviewDesktopContext) {
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  await page.getByLabel('设计页面', { exact: true }).selectOption('main');
  await page.locator(`[data-hierarchy-id="${fieldId}"] .ui-hierarchy-caption`).click();
  return page.getByLabel('控件显示名称', { exact: true });
}

export async function checkReviewHubRelocation(context: ReviewDesktopContext) {
  const { page, evidence, capture, fixtureDirectory, projectFile, profile } = context;
  const old = path.join(fixtureDirectory, '旧位置', 'project.vns.json'), moved = path.join(fixtureDirectory, '新位置', 'project.vns.json');
  const work = createProject('项目窗口 · 统一工程恢复稿'); addReviewRelocationFixture(work);
  const base = (await saveProject(moved, work)).project, primary = await fs.readFile(moved);
  const draft = structuredClone(base), object = draft.ui.components.find(item => item.id === fieldId); assert.ok(object);
  object.name = '只存在于旧位置恢复副本中的对象';
  const recoveryFile = projectRecoveryFile(profile, old, base.id) + '.autosave';
  await fs.mkdir(path.dirname(recoveryFile), { recursive: true });
  await fs.writeFile(recoveryFile, JSON.stringify({ savedAt: Date.now(), project: draft, projectDirty: true }), { flag: 'wx' });
  await new RecentProjects(path.join(profile, 'workspace.json')).remember(old, base.name, base.id);
  const dialogs = await reviewDialogs(context);
  await page.getByRole('button', { name: '项目窗口', exact: true }).click();
  const hub = page.getByRole('main', { name: '项目窗口', exact: true });
  const item = hub.locator('article').filter({ hasText: old });
  await expect(item).toContainText('仅剩恢复内容');
  const locate = item.getByRole('button', { name: '重新定位…', exact: true });
  const recent = async () => (await page.evaluate(() => window.studio!.getProjectHub!())).recent.map(entry => entry.path);
  const before = await recent(); assert.ok(before.includes(old) && !before.includes(moved));
  for (const button of ['取消', '保留旧位置的恢复内容']) {
    await dialogs.queue({ kind: 'open', path: moved }, { kind: 'message', title: '选择要继续的内容', button });
    await locate.click();
    if (button === '取消') {
      await expect.poll(async () => (await dialogs.records()).length).toBe(2); await expect(locate).toBeEnabled();
      assert.deepEqual(await recent(), before); assert.deepEqual(await fs.readFile(moved), primary);
      await expect(page.locator('.project-title')).toHaveAttribute('title', projectFile);
    }
  }
  await expect(hub).toHaveCount(0); await expect(page.locator('.project-title')).toHaveAttribute('title', moved);
  const after = await recent(); assert.ok(after.includes(moved) && !after.includes(old));
  const field = await openObjectName(context);
  await expect(field).toHaveValue(object.name);
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
  assert.deepEqual(await fs.readFile(moved), primary); await capture('项目窗口恢复统一工程');
  const native = await dialogs.records(); assert.deepEqual(native.map(item => item.selected), [moved, '取消', moved, '保留旧位置的恢复内容']); assert.ok(native.every(item => !item.unexpected));
  evidence.hubRelocation = { before, after, native, preservedDraft: object.name, recoveredWithoutWriting: true,
    injection: '夹具写入统一工程恢复记录；项目窗口定位与选择均走实际按钮。' };
  await context.check('打开同路径替入的 B 后，仍能从项目窗口按 A 的身份恢复', () => checkReviewHubPrivateRecovery(context, dialogs));
}

export async function checkReviewRelocation(context: ReviewDesktopContext, mode: 'relocate-mixed' | 'relocate-ui' | 'relocate-diverged') {
  const mixed = mode === 'relocate-mixed', diverged = mode === 'relocate-diverged';
  const { page, projectFile, profile, fixtureDirectory, evidence, capture } = context;
  const dialogs = await reviewDialogs(context);
  const primary = await fs.readFile(projectFile), parsed = JSON.parse(primary.toString()) as Project;
  const moved = path.join(fixtureDirectory, '移动以后', 'project.vns.json'), wrong = path.join(fixtureDirectory, '另一部作品', 'project.vns.json');
  for (const file of [moved, wrong]) await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(wrong, JSON.stringify(createProject('身份不相同，不得接续')));
  const newLine = mixed ? '与界面修改一起恢复的剧本正文。' : line(parsed)!;
  await openStoryMode(page, 'script');
  if (mixed) { const input = page.getByLabel('第1行对白', { exact: true }); await input.fill(newLine); await input.press('Tab'); }
  const openField = () => openObjectName(context);
  const field = await openField(); await expect(field).toHaveValue(originalName);
  const latestName = mixed ? '混合恢复中的对象名' : '可撤销的界面对象名';
  const autosavedName = mode === 'relocate-ui' ? '自动恢复中的较早界面编辑' : latestName;
  assert.equal(path.relative(projectFile, await fs.realpath(projectFile)), ''); assert.equal(path.relative(path.dirname(moved), await fs.realpath(path.dirname(moved))), '');
  await fs.rename(projectFile, moved);
  const diskAlternative = structuredClone(parsed);
  const diskPassage = diskAlternative.nodes.find(node => node.kind === 'passage'); assert.ok(diskPassage?.lines[0]);
  if (diverged) { diskPassage.lines[0].text = '同一部作品，新位置磁盘的另一版正文。'; await fs.writeFile(moved, JSON.stringify(diskAlternative)); }
  const locationBytes = await fs.readFile(moved);
  await field.fill(autosavedName); await field.press('Tab');
  const fallback = projectRecoveryFile(profile, projectFile, context.project.id) + '.autosave';
  const snapshot = async () => JSON.parse(await fs.readFile(fallback, 'utf8')) as { project: Project; projectDirty: boolean; uiDraft?: Project };
  await expect.poll(async () => label((await snapshot().catch(() => undefined))?.project), { timeout: 20_000 }).toBe(autosavedName);
  const old = await snapshot(); assert.equal(old.projectDirty, true); assert.equal(line(old.project), newLine); assert.equal(old.uiDraft, undefined);
  const relocate = page.getByRole('button', { name: '重新定位工程', exact: true }); await expect(relocate).toBeVisible({ timeout: 15_000 });
  const saveState = workbenchSaveState(page);
  await expect(saveState).toHaveText('工程位置不可用'); await expect(saveState).toHaveAttribute('data-unsaved', 'true');
  await capture('原位置失效仍有统一恢复稿');
  if (mode === 'relocate-ui') {
    const expectedProject = structuredClone(old.project), object = expectedProject.ui.components.find(item => item.id === fieldId);
    assert.ok(object); assert.equal(object.name, autosavedName); object.name = latestName;
    type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
    const tap = await context.app.evaluateHandle(({ ipcMain }, file) => {
      const handlers = (ipcMain as typeof ipcMain & { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
      const save = handlers.get('studio:save'), auto = handlers.get('studio:autosave');
      if (!save || !auto) throw new Error('缺少真实工程保存处理器。');
      const read = () => process.getBuiltinModule('fs').readFileSync(file, 'utf8');
      let autoCalls = 0, result: { before: string; after: string; autoCalls: number } | undefined;
      ipcMain.removeHandler('studio:autosave'); ipcMain.handle('studio:autosave', (event, ...args) => { autoCalls++; return auto(event, ...args); });
      ipcMain.removeHandler('studio:save'); ipcMain.handle('studio:save', async (event, ...args) => {
        const before = read();
        try { return await save(event, ...args); }
        finally { result = { before, after: read(), autoCalls }; }
      });
      return { read: () => result, restore: () => {
        ipcMain.removeHandler('studio:save'); ipcMain.handle('studio:save', save);
        ipcMain.removeHandler('studio:autosave'); ipcMain.handle('studio:autosave', auto);
      } };
    }, fallback);
    try {
      await field.fill(latestName); await workbenchSaveButton(page).click();
      await expect(page.locator('.status-message')).toContainText(/保存工程失败：.*工程文件已移动或不可用/);
      const observed = await tap.evaluate(observer => observer.read()); assert.ok(observed);
      assert.equal(observed.autoCalls, 0, '本断言单独观察手动保存；不能由后续定时恢复替代。');
      assert.deepEqual(JSON.parse(observed.before), old);
      const immediate = JSON.parse(observed.after) as Awaited<ReturnType<typeof snapshot>>;
      assert.deepEqual(immediate.project, expectedProject); assert.equal(immediate.projectDirty, true); assert.equal(immediate.uiDraft, undefined);
      await assert.rejects(fs.stat(projectFile), { code: 'ENOENT' }); assert.deepEqual(await fs.readFile(moved), locationBytes);
      await expect(field).toHaveValue(latestName); await expect(saveState).toHaveAttribute('data-unsaved', 'true'); await capture('原位置缺失时手动保存暂存最新修改');
      evidence.missingPathSave = { autosavedName, foregroundName: label(immediate.project), projectDirty: immediate.projectDirty,
        autoCallsBeforeSaveReturned: observed.autoCalls, comparedFullProject: true, injection: '仅在本组透传观察真实保存 IPC 的返回边界，不延迟或替换写盘结果。' };
    } finally { try { await tap.evaluate(observer => observer.restore()); } finally { await tap.dispose(); } }
  }
  const recent = async () => (await page.evaluate(() => window.studio!.getProjectHub!())).recent.map(item => item.path);
  const before = await recent(); assert.ok(before.includes(projectFile) && !before.includes(moved));
  await dialogs.queue({ kind: 'open', path: wrong }); await relocate.click();
  await expect(page.locator('.status-message')).toContainText(/失败|不符|不同|不是|不匹配|无法/);
  assert.deepEqual(await recent(), before); await expect(field).toHaveValue(latestName);
  await dialogs.queue({ kind: 'open', path: null }); await relocate.click(); await expect(relocate).toBeEnabled();
  assert.deepEqual(await recent(), before); await expect(page.locator('.project-title')).toHaveAttribute('title', projectFile);
  await dialogs.queue({ kind: 'open', path: moved }); await relocate.click();
  await expect(page.locator('.project-title')).toHaveAttribute('title', moved, { timeout: 20_000 });
  await expect(relocate).toHaveCount(0); assert.deepEqual(await fs.readFile(moved), locationBytes);
  const after = await recent(); assert.ok(after.includes(moved) && !after.includes(projectFile));
  const relocatedField = await openField(); await expect(relocatedField).toHaveValue(latestName);
  await expect(saveState).toHaveText('未保存'); await expect(saveState).toHaveAttribute('data-unsaved', 'true');
  const relocated = JSON.parse(await fs.readFile(moved + '.autosave', 'utf8')) as Awaited<ReturnType<typeof snapshot>>;
  assert.equal(line(relocated.project), newLine); assert.equal(label(relocated.project), latestName); assert.equal(relocated.projectDirty, true); assert.equal(relocated.uiDraft, undefined);
  await capture('已重新定位且编辑历史保留');
  const undo = page.getByRole('button', { name: '撤销', exact: true });
  if (latestName !== autosavedName) {
    await undo.click(); await expect(relocatedField).toHaveValue(autosavedName);
    await expect(saveState).toHaveAttribute('data-unsaved', 'true');
  }
  await undo.click(); await expect(relocatedField).toHaveValue(originalName);
  await openStoryMode(page, 'script');
  await expect(page.getByLabel('第1行对白', { exact: true })).toHaveValue(newLine);
  await expect(saveState).toHaveAttribute('data-unsaved', String(mixed || diverged));
  assert.deepEqual(await fs.readFile(moved), locationBytes);
  if (diverged) {
    await expect.poll(async () => {
      const data = await fs.readFile(moved + '.autosave', 'utf8').catch(() => '');
      if (!data) return null;
      const recovery = JSON.parse(data) as { project: Project; uiDraft?: Project; projectDirty?: boolean };
      return [line(recovery.project), label(recovery.project), recovery.projectDirty, !!recovery.uiDraft];
    }, { timeout: 15_000 }).toEqual([newLine, originalName, true, false]);
    assert.deepEqual(await fs.readFile(moved), locationBytes); await capture('撤销界面编辑后旧正文仍待保存');
  }
  if (mixed || diverged) await saveWorkbenchProject(page);
  else await expectWorkbenchSaved(page);
  const saved = JSON.parse(await fs.readFile(moved, 'utf8')) as Project;
  assert.equal(label(saved), originalName); assert.equal(line(saved), newLine);
  if (!mixed && !diverged) assert.deepEqual(await fs.readFile(moved), primary);
  if (diverged) {
    assert.deepEqual(await fs.readFile(moved + '.previous'), locationBytes);
    await page.getByRole('button', { name: '项目窗口', exact: true }).click();
    const hub = page.getByRole('main', { name: '项目窗口', exact: true });
    await hub.locator('.recent-project-open').filter({ hasText: moved }).click(); await expect(hub).toHaveCount(0);
    await openStoryMode(page, 'script'); await expect(page.getByLabel('第1行对白', { exact: true })).toHaveValue(newLine);
    await expectWorkbenchSaved(page); await capture('同作品不同磁盘内容保存并重开');
  }
  const records = await dialogs.records(); assert.deepEqual(records.map(item => item.selected), [wrong, null, moved]); assert.ok(records.every(item => !item.unexpected));
  evidence.relocation = { mode, before, after, incomingDirty: old.projectDirty, retainedDirtyAfterUndo: mixed || diverged, restoredUiName: latestName, savedLine: newLine, diskBeforeExplicitSave: line(diskAlternative), reopenedAfterSave: diverged, originalObjectNameAfterUndo: label(saved), native: records };
}
