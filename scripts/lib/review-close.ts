import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { expect } from '@playwright/test';
import type { IpcMainInvokeEvent } from 'electron';
import type { Project } from '../../src/core/model';
import type { ReviewDesktopContext } from './review-desktop-context';
import { requestReviewClose, reviewDialogs } from './review-native-dialog';
import { openStoryMode } from './story-workspace';

type ClosePacket = { id: string; at: number; release: () => void; consumed: boolean };
type CloseGlobals = typeof globalThis & { reviewClosePackets: ClosePacket[] };
type FinalCloseGlobals = typeof globalThis & { reviewFinalSnapshots: { id: string; at: number; unchanged: boolean }[] };
type CloseHandler = (event: IpcMainInvokeEvent, value: unknown, id: string) => unknown;
const fallbackTitle = '编辑器未能确认关闭';
const fallbackButtons = ['继续等待', '保留恢复副本并关闭', '取消关闭'];
export const reviewCloseText = { silence: '关窗取消后接着写，恢复副本须保留。', crash: '这次已自动恢复的改动不应随渲染器退出而消失。' };

export async function checkReviewClose(context: ReviewDesktopContext, crash: boolean) {
  const { page, app, capture, projectFile, evidence } = context;
  const dialogs = await reviewDialogs(context);
  const child = app.process(), handle = await app.browserWindow(page);
  const mainId = await handle.evaluate(window => window.id).finally(() => handle.dispose());
  const original = await fs.readFile(projectFile);
  const writeLine = async (value: string) => {
    await openStoryMode(page, 'script');
    const line = page.getByLabel('第1行对白', { exact: true });
    await line.fill(value); await line.press('Tab'); await expect(page.locator('.dirty-dot')).toHaveCount(1);
    await expect.poll(async () => {
      const data = await fs.readFile(projectFile + '.autosave', 'utf8').catch(() => '');
      return data && (JSON.parse(data).project as Project).nodes.find(node => node.kind === 'passage')?.lines[0].text;
    }, { timeout: 15_000 }).toBe(value);
    return fs.readFile(projectFile + '.autosave');
  };
  let recovery = await writeLine(crash ? reviewCloseText.crash : '等待主窗口应答的编辑。');
  await capture(crash ? '崩溃前恢复副本已写盘' : '关闭前恢复副本已写盘');
  await app.evaluate(({ ipcMain }) => {
    const internal = ipcMain as typeof ipcMain & { _invokeHandlers: Map<string, CloseHandler> };
    const original = internal._invokeHandlers.get('studio:close-save');
    if (!original) throw new Error('找不到真实的关闭应答处理器。');
    const packets: ClosePacket[] = []; (globalThis as CloseGlobals).reviewClosePackets = packets;
    ipcMain.removeHandler('studio:close-save');
    ipcMain.handle('studio:close-save', async (event, value, id) => {
      if (typeof id !== 'string' || !id) throw new Error('首次关闭应答缺少请求身份。');
      const packet: ClosePacket = { id, at: Date.now(), release: () => {}, consumed: false };
      const held = new Promise<void>(resolve => { packet.release = resolve; }); packets.push(packet);
      await held;
      try { return await original(event, value, id); } finally { packet.consumed = true; }
    });
  });
  const packets = () => app.evaluate(() => (globalThis as CloseGlobals).reviewClosePackets.map(({ id, at, consumed }) => ({ id, at, consumed })));
  let began = Date.now(), crashAt: number | undefined;
  await dialogs.queue({ kind: 'message', title: fallbackTitle, button: crash ? '保留恢复副本并关闭' : '取消关闭' });
  await requestReviewClose(app, mainId);
  await expect.poll(async () => (await packets()).length).toBe(1);
  const firstId = (await packets())[0].id;
  if (crash) {
    crashAt = Date.now();
    await app.evaluate(({ BrowserWindow }, id) => {
      const target = BrowserWindow.fromId(id);
      if (!target || target.webContents.getURL().includes('#')) throw new Error('缺少本轮隔离编辑器的主渲染器。');
      target.webContents.forcefullyCrashRenderer();
    }, mainId);
  } else {
    await expect.poll(async () => (await dialogs.records()).length, { timeout: 15_000 }).toBe(1);
    const first = (await dialogs.records())[0]; assert.deepEqual(first.buttons, fallbackButtons);
    assert.equal(first.selected, '取消关闭'); assert.ok(first.at - began >= 7_500, '必须经过真实应答超时。');
    await expect(page.locator('.app-shell')).toHaveAttribute('aria-busy', 'false');
    recovery = await writeLine(reviewCloseText.silence); await capture('取消后继续编辑');
    await dialogs.queue({ kind: 'message', title: fallbackTitle, button: '继续等待' }, { kind: 'message', title: fallbackTitle, button: '保留恢复副本并关闭' });
    began = Date.now(); await requestReviewClose(app, mainId);
    await expect.poll(async () => (await packets()).length).toBe(2);
    const secondId = (await packets())[1].id; assert.notEqual(firstId, secondId);
    await app.evaluate(() => (globalThis as CloseGlobals).reviewClosePackets[0].release());
    await expect.poll(async () => (await packets())[0].consumed).toBe(true);
    assert.equal((await dialogs.records()).length, 1, '迟到的旧回复不应绕开当前关闭或开启保存提问。');
    evidence.requestIds = [firstId, secondId];
  }
  await expect.poll(() => child.exitCode, { timeout: 30_000, intervals: [100, 250, 500] }).toBe(0);
  assert.equal(child.signalCode, null);
  const prompts = await dialogs.records();
  assert.deepEqual(prompts.map(item => item.selected), crash ? ['保留恢复副本并关闭'] : ['取消关闭', '继续等待', '保留恢复副本并关闭']);
  for (const prompt of prompts) { assert.equal(prompt.unexpected, undefined); assert.equal(prompt.title, fallbackTitle); assert.deepEqual(prompt.buttons, fallbackButtons); }
  if (crash) assert.ok(prompts[0].at - crashAt! < 7500 && prompts[0].at - began < 8000, '渲染器崩溃应立即给出原生保留选项，而非等到超时。');
  else assert.ok(prompts[1].at - began >= 7500 && prompts[2].at - prompts[1].at >= 7500, '继续等待必须重新给渲染器一个应答周期。');
  assert.deepEqual(await fs.readFile(projectFile), original);
  assert.deepEqual(await fs.readFile(projectFile + '.autosave'), recovery);
  Object.assign(evidence, { nativePrompts: prompts, originalSha256: createHash('sha256').update(original).digest('hex'), recoverySha256: createHash('sha256').update(recovery).digest('hex'),
    injection: crash ? '暂扣首次 IPC 应答，然后通过 Electron 的 forcefullyCrashRenderer 终止本组主渲染器；仅预设原生问题回答。' : '暂扣真实 preload 应答，原定时器两次触发；原始迟到回复经过真实 IPC 处理器；仅预设原生问题回答。' });
}

export async function checkReviewCloseAfterReply(context: ReviewDesktopContext, crash: boolean) {
  const { app, page, projectFile, evidence, capture } = context;
  const dialogs = await reviewDialogs(context), original = await fs.readFile(projectFile), child = app.process();
  await openStoryMode(page, 'script');
  const field = page.getByLabel('第1行对白', { exact: true }); await field.fill(reviewCloseText.crash); await field.press('Tab');
  await expect.poll(async () => (await fs.readFile(projectFile + '.autosave', 'utf8').catch(() => '')).includes(reviewCloseText.crash), { timeout: 15_000 }).toBe(true);
  const recovery = await fs.readFile(projectFile + '.autosave'); await capture('初次应答前已保存恢复副本');
  const handle = await app.browserWindow(page), id = await handle.evaluate(window => window.id).finally(() => handle.dispose());
  await app.evaluate(({ BrowserWindow, ipcMain }, { id, crash }) => {
    const window = BrowserWindow.fromId(id);
    if (!window || window.webContents.getURL().includes('#')) throw new Error('本轮窗口身份发生变化。');
    const channel = 'studio:close-check-result';
    if (ipcMain.listenerCount(channel) !== 1) throw new Error('真实最终关闭检查器缺失或不唯一。');
    (globalThis as FinalCloseGlobals).reviewFinalSnapshots = [];
    ipcMain.removeAllListeners(channel);
    ipcMain.on(channel, (event, result: { id: string; unchanged: boolean }) => {
      if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || typeof result?.id !== 'string') throw new Error('收到的不是本轮主窗口最终应答。');
      (globalThis as FinalCloseGlobals).reviewFinalSnapshots.push({ id: result.id, at: Date.now(), unchanged: result.unchanged });
      if (crash) window.webContents.forcefullyCrashRenderer();
    });
  }, { id, crash });
  const savePrompt = { kind: 'message' as const, title: '保存工程', button: '不保存' };
  if (!crash) await dialogs.queue(savePrompt, { kind: 'message', title: fallbackTitle, button: '继续等待' });
  await dialogs.queue(savePrompt, { kind: 'message', title: fallbackTitle, button: '保留恢复副本并关闭', hold: true });
  await requestReviewClose(app, id);
  const titles = crash ? ['保存工程', fallbackTitle] : ['保存工程', fallbackTitle, '保存工程', fallbackTitle];
  await expect.poll(async () => (await dialogs.records()).map(item => item.title), { timeout: 20_000 }).toEqual(titles);
  const final = await app.evaluate(() => (globalThis as FinalCloseGlobals).reviewFinalSnapshots);
  assert.equal(final.length, crash ? 1 : 2); assert.equal(new Set(final.map(item => item.id)).size, final.length); assert.ok(final.every(item => item.id && item.unchanged));
  const prompts = await dialogs.records(), elapsed = final.map((item, index) => prompts[index * 2 + 1].at - item.at);
  assert.ok(elapsed.every(value => crash ? value >= 0 && value < 4900 : value >= 4500), `最终应答${crash ? '崩溃' : '超时'}至原生兜底：${elapsed}ms`);
  assert.deepEqual(await fs.readFile(projectFile + '.autosave'), recovery);
  await dialogs.release();
  await expect.poll(() => child.exitCode, { timeout: 30_000 }).toBe(0); assert.equal(child.signalCode, null);
  assert.deepEqual(await dialogs.records(), prompts);
  for (const prompt of prompts.filter(item => item.title === fallbackTitle)) assert.deepEqual(prompt.buttons, fallbackButtons);
  assert.ok(prompts.every(prompt => !prompt.unexpected));
  assert.deepEqual(await fs.readFile(projectFile), original); assert.deepEqual(await fs.readFile(projectFile + '.autosave'), recovery);
  evidence.afterReply = { prompts, finalSnapshot: final, fallbackMilliseconds: elapsed, recoverySha256: createHash('sha256').update(recovery).digest('hex'), injection: `首次应答及不保存问题走产品；只扣住最后一次肯定快照回复，随后${crash ? '令本组主 renderer 真实崩溃' : '等待产品的最终快照定时器'}。` };
}
