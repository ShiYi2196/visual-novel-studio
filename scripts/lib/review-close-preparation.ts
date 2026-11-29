import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { reviewCloseText } from './review-close';
import type { ReviewDesktopContext } from './review-desktop-context';
import { requestReviewClose, reviewDialogs } from './review-native-dialog';
import { openStoryMode } from './story-workspace';

type PendingSettingsWrite = { start: number; finish?: number; fail?: boolean; release: (failed: boolean) => void };
type SettingsGlobals = typeof globalThis & { reviewSettingsWrites: PendingSettingsWrite[] };

export async function checkReviewClosePreparation(context: ReviewDesktopContext) {
  const { app, page, evidence, projectFile, profile, capture } = context;
  const child = app.process(), dialogs = await reviewDialogs(context), settingsFile = path.join(profile, 'ai-settings.json');
  const handle = await app.browserWindow(page), id = await handle.evaluate(native => native.id).finally(() => handle.dispose());
  const original = await fs.readFile(projectFile), configBefore = await fs.readFile(settingsFile).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
  await app.evaluate(({ app }, settingsFile) => {
    const paths = process.getBuiltinModule('path'), io = process.getBuiltinModule('fs').promises as { rename: typeof import('node:fs/promises').rename };
    if (paths.relative(settingsFile, paths.join(app.getPath('userData'), 'ai-settings.json'))) throw new Error('设置故障仅能注入本轮 profile。');
    const writes: PendingSettingsWrite[] = []; (globalThis as SettingsGlobals).reviewSettingsWrites = writes;
    const original = io.rename.bind(io);
    io.rename = async (source, target) => {
      if (typeof target !== 'string' || paths.relative(settingsFile, target) !== '') return original(source, target);
      if (typeof source !== 'string' || paths.relative(paths.dirname(target), paths.dirname(source)) !== '') throw new Error('不能暂挂其他位置的写入。');
      const item: PendingSettingsWrite = { start: Date.now(), release: () => {} };
      const failed = await new Promise<boolean>(resolve => { item.release = resolve; writes.push(item); });
      item.fail = failed;
      try { if (failed) throw new Error('本组有意模拟设置原子发布失败。'); await original(source, target); }
      finally { item.finish = Date.now(); }
    };
  }, settingsFile);
  const writes = () => app.evaluate(() => (globalThis as SettingsGlobals).reviewSettingsWrites.map(({ start, finish, fail }) => ({ start, finish, fail })));
  const release = (index: number, failed: boolean) => app.evaluate((_electron, { index, failed }) => {
    const item = (globalThis as SettingsGlobals).reviewSettingsWrites[index]; if (!item || item.finish) throw new Error('设置写入没有在等待。');
    setImmediate(() => item.release(failed));
  }, { index, failed });
  const settings = page.getByRole('dialog', { name: '作品设置', exact: true });
  const startSettingsSave = async (attempt: number) => {
    await page.getByRole('button', { name: '作品设置', exact: true }).click();
    await settings.getByRole('button', { name: 'AI 服务', exact: true }).click();
    await settings.getByLabel('AI API 地址', { exact: true }).fill(`http://127.0.0.1:${8100 + attempt}/v1`);
    await settings.getByRole('button', { name: '保存 AI 配置', exact: true }).click();
    await expect.poll(async () => (await writes()).length).toBe(attempt);
    await requestReviewClose(app, id); await expect(page.locator('.app-shell')).toHaveAttribute('aria-busy', 'true');
  };
  await openStoryMode(page, 'script');
  const line = page.getByLabel('第1行对白', { exact: true });
  await line.fill('等待配置写入失败时仍保留修改。'); await line.press('Tab');
  await expect.poll(async () => (await fs.readFile(projectFile + '.autosave', 'utf8').catch(() => '')).includes('等待配置写入失败'), { timeout: 15_000 }).toBe(true);
  const recoveryBefore = await fs.readFile(projectFile + '.autosave'); await startSettingsSave(1); await release(0, true);
  await expect(page.locator('.app-shell')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.status-message')).toContainText(/未能关闭[：:].*保存 AI 配置失败/);
  const errorStatus = await page.locator('.status-message').innerText();
  await capture('关闭准备失败时保留了错误原因');
  assert.deepEqual(await dialogs.records(), []); assert.deepEqual(await fs.readFile(projectFile + '.autosave'), recoveryBefore);
  const config = await fs.readFile(settingsFile).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
  assert.deepEqual(config, configBefore); const firstWrite = (await writes())[0]; assert.ok(firstWrite?.finish && firstWrite.fail);
  await settings.getByRole('button', { name: '关闭作品设置', exact: true }).click();
  await line.fill(reviewCloseText.crash); await line.press('Tab');
  await expect.poll(async () => (await fs.readFile(projectFile + '.autosave', 'utf8').catch(() => '')).includes(reviewCloseText.crash), { timeout: 15_000 }).toBe(true);
  const recovery = await fs.readFile(projectFile + '.autosave');
  await dialogs.queue({ kind: 'message', title: '编辑器未能确认关闭', button: '保留恢复副本并关闭' });
  await startSettingsSave(2);
  await app.evaluate(({ BrowserWindow }, id) => {
    const main = BrowserWindow.fromId(id);
    if (!main || main.webContents.getURL().includes('#')) throw new Error('缺少本轮主窗口。');
    main.webContents.forcefullyCrashRenderer();
  }, id);
  await expect.poll(async () => (await dialogs.records()).length).toBe(1);
  const stayedOpen = await app.evaluate(async ({ BrowserWindow }, id) => {
    await new Promise(resolve => setTimeout(resolve, 300));
    return !!BrowserWindow.fromId(id) && (globalThis as SettingsGlobals).reviewSettingsWrites[1].finish === undefined;
  }, id);
  assert.equal(stayedOpen, true, '保留并关闭须等待该工程已接收的 AI 设置写盘。'); assert.equal(child.exitCode, null);
  const pendingWrite = (await writes())[1]; await release(1, false);
  await expect.poll(() => child.exitCode, { timeout: 25_000 }).toBe(0); assert.equal(child.signalCode, null);
  const prompts = await dialogs.records(); assert.deepEqual(prompts.map(item => [item.title, item.selected, item.unexpected]), [['编辑器未能确认关闭', '保留恢复副本并关闭', undefined]]);
  assert.equal(JSON.parse(await fs.readFile(settingsFile, 'utf8')).config.baseUrl, 'http://127.0.0.1:8102/v1');
  assert.deepEqual(await fs.readFile(projectFile + '.autosave'), recovery); assert.deepEqual(await fs.readFile(projectFile), original);
  evidence.preparation = { errorStatus, firstWrite, pendingWrite, prompts, stayedOpen, recoverySha256: createHash('sha256').update(recovery).digest('hex'), injection: '真实设置页只保存不连接。仅暂挂本组 ai-settings.json 最终 rename：首次模拟写盘失败，第二次在本组 renderer 崩溃后放行真实写盘。' };
}
