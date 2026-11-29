import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { createProject, type Project } from '../../src/core/model';
import { projectRecoveryFile } from '../../src/desktop/project-location';
import { atomicWrite, prepareProjectRecovery, serializeProjectForSave, serializeProjectRecovery, writeProjectRecovery } from '../../src/desktop/project-store';
import type { ReviewDesktopContext } from './review-desktop-context';
import { requestReviewClose, reviewDialogs } from './review-native-dialog';
import { openStoryMode } from './story-workspace';

const baseline = '作品 A 打开时从自己的恢复稿读到这里。', foreignDraft = '作品 B 独有的未保存对白。';
const digest = (value: Buffer) => createHash('sha256').update(value).digest('hex');
function firstLine(project: Project) {
  const passage = project.nodes.find(item => item.kind === 'passage'); assert.ok(passage?.lines[0]); return passage.lines[0];
}
function withLine(project: Project, value: string) {
  const copy = structuredClone(project); firstLine(copy).text = value; return copy;
}
async function recoveryFixture(projectFile: string, project: Project) {
  const savedAt = Math.max(Date.now(), Math.ceil((await fs.stat(projectFile)).mtimeMs) + 1);
  await writeProjectRecovery(projectFile, serializeProjectRecovery(prepareProjectRecovery(project, { projectDirty: true }), savedAt), false);
}
export async function seedReviewRecoveryOwnership(projectFile: string, saved: Project) {
  assert.notEqual(firstLine(saved).text, baseline);
  await recoveryFixture(projectFile, withLine(saved, baseline));
}

export async function checkReviewRecoveryOwnership(context: ReviewDesktopContext, reopen: (expected: Project) => Promise<ReviewDesktopContext>) {
  const { app, page, projectFile, profile, project, check, capture, evidence } = context;
  const dialogs = await reviewDialogs(context), child = app.process();
  const foreign = withLine(createProject('独立替入的作品 B'), '作品 B 磁盘主文件原文。'); assert.notEqual(foreign.id, project.id);
  const beside = projectFile + '.autosave', backup = projectFile + '.previous';
  const privateFile = projectRecoveryFile(profile, projectFile, project.id) + '.autosave';
  assert.notEqual(privateFile, projectRecoveryFile(profile, projectFile, foreign.id) + '.autosave');
  const relative = path.relative(profile, privateFile); assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
  const safelyRead = (file: string) => fs.readFile(file).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
  const writer = page.getByLabel('第1行对白', { exact: true }), dirty = page.locator('.dirty-dot');
  const edit = async (value: string) => { await writer.fill(value); await writer.press('Tab'); await expect(dirty).toHaveCount(1); };
  const expectRecovery = async (file: string, value: string) => {
    await expect.poll(async () => {
      const bytes = await safelyRead(file); if (!bytes) return null;
      const recovered = JSON.parse(bytes.toString('utf8')) as { project: Project; projectDirty: boolean };
      return [recovered.project.id, firstLine(recovered.project).text, recovered.projectDirty];
    }, { timeout: 15_000 }).toEqual([project.id, value, true]);
    return digest(await fs.readFile(file));
  };
  const readForeign = () => Promise.all([projectFile, beside, backup].map(file => fs.readFile(file)));
  const snapshots: { phase: string; primary: string; autosave: string; previous: string }[] = [];
  let bytes: Buffer[] = [], undoSteps = 0;
  const unchangedForeign = async (phase: string) => {
    const current = await readForeign(); assert.deepEqual(current, bytes, `作品 B 的主文件、恢复稿或备份被 A 改动：${phase}`);
    snapshots.push({ phase, primary: digest(current[0]), autosave: digest(current[1]), previous: digest(current[2]) });
  };
  await check('先打开 A 的真实恢复稿，再建立干净基线并生成 A 自己的旁侧恢复', async () => {
    await openStoryMode(page, 'script'); await expect(writer).toHaveValue(baseline); await expect(dirty).toHaveCount(1);
    await capture('作品A打开自己的恢复正文');
    await page.getByRole('button', { name: '保存工程', exact: true }).click(); await expect(dirty).toHaveCount(0);
    assert.equal(firstLine(JSON.parse(await fs.readFile(projectFile, 'utf8'))).text, baseline);
    const before = 'A 替换之前应写入同目录恢复稿。'; await edit(before);
    evidence.aSidecarBeforeReplace = await expectRecovery(beside, before); assert.equal(await safelyRead(privateFile), null);
  });
  await check('同路径换成 B 及其独立恢复后，A 编辑只写带作品身份的私有副本', async () => {
    await atomicWrite(projectFile, serializeProjectForSave(foreign));
    await atomicWrite(backup, serializeProjectForSave(withLine(foreign, '作品 B 独立的上一版正文。')));
    await recoveryFixture(projectFile, withLine(foreign, foreignDraft)); bytes = await readForeign();
    await unchangedForeign('B 替入后');
    const after = 'B 已替换原位置，A 仍需保有自己的恢复正文。'; await edit(after);
    evidence.aPrivateAfterReplace = await expectRecovery(privateFile, after); await unchangedForeign('A 编辑并自动恢复后');
    await capture('作品A继续编辑但不覆盖B');
  });
  await check('作者撤销回干净状态只清理 A 的私有恢复，再次编辑可以建立新的 A 恢复', async () => {
    const undo = page.getByRole('button', { name: '撤销', exact: true });
    while (await dirty.count() && undoSteps < 5) {
      const previous = await writer.inputValue(); await undo.click();
      await expect.poll(async () => [(await writer.inputValue()) === previous, !!await dirty.count()]).not.toEqual([true, true]);
      undoSteps++;
    }
    assert.ok(undoSteps > 0); await expect(dirty).toHaveCount(0); await expect(writer).toHaveValue(baseline);
    await expect.poll(async () => (await safelyRead(privateFile)) === null, { timeout: 15_000 }).toBe(true);
    await unchangedForeign('A 撤销自动清理后'); await capture('作品A撤销到干净状态');
    const last = 'A 重新编辑，随后只放弃自己的改动。'; await edit(last);
    evidence.aPrivateBeforeDiscard = await expectRecovery(privateFile, last); await unchangedForeign('A 再次编辑后');
  });
  await check('原生关闭选择不保存，只移除 A 的恢复，B 的三个文件保持原字节', async () => {
    const handle = await app.browserWindow(page), id = await handle.evaluate(window => window.id).finally(() => handle.dispose());
    await dialogs.queue({ kind: 'message', title: '保存工程', button: '不保存' }); await requestReviewClose(app, id);
    await expect.poll(() => child.exitCode, { timeout: 20_000 }).toBe(0); assert.equal(child.signalCode, null);
    const prompts = await dialogs.records(); assert.deepEqual(prompts.map(item => [item.selected, item.unexpected]), [['不保存', undefined]]);
    assert.ok(prompts[0].message?.includes(project.name)); assert.equal(await safelyRead(privateFile), null); await unchangedForeign('A 选择不保存后');
    evidence.ownership = { editingId: project.id, replacementId: foreign.id, privateFile: relative, undoSteps, snapshots, prompts,
      injection: '仅在独立夹具原子替入 B 的三个真实格式文件、预设原生不保存回答。A 的修改、定时恢复、撤销、关闭清理均由桌面产品触发。' };
  });
  await check('重开同一路径，B 的独立恢复正文可继续编辑', async () => {
    const next = await reopen(foreign); await openStoryMode(next.page, 'script');
    await expect(next.page.getByLabel('第1行对白', { exact: true })).toHaveValue(foreignDraft); await expect(next.page.locator('.dirty-dot')).toHaveCount(1);
    const session = await next.page.evaluate(() => window.studio!.getInitial()); assert.equal(session.project.id, foreign.id); assert.equal(session.recovered, true);
    await next.capture('原位置重开还原作品B独立恢复正文');
  });
}
