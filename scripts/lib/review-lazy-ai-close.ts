import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { closeAuthorUiElectron, type AuthorUiProcess } from './author-ui-desktop-fixture';
import { launchDesktopFixture } from './desktop-fixture';
import { closeReviewChild } from './review-child-close';

export interface LazyAiCloseEvidence {
  process: AuthorUiProcess;
  steps: { name: string; milliseconds: number }[];
  requests: { mode: string; file: string }[];
  errors: string[];
  failureAppearance?: { beforeRetry: true; message: string; buttons: string[]; loadingSha256: string; screenshotSha256: string };
}

export async function checkLazyAiClose(root: string, profile: string, projectFile: string, assistantChunk: string, report: LazyAiCloseEvidence, capture: (label: string, page: Page, frame?: Buffer) => Promise<void>, scope: 'all' | 'failure-only' = 'all') {
  let mode: 'held' | 'failed' | 'normal' = 'held';
  const dist = path.join(root, 'dist');
  const files = new Map<string, string>([['/index.html', 'index.html'], ['/', 'index.html'], ...(await fs.readdir(path.join(dist, 'assets'))).map(name => [`/assets/${name}`, `assets/${name}`] as const)]);
  const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
  const server = createServer((request, response) => { void (async () => {
    const file = files.get(new URL(request.url ?? '/', 'http://localhost').pathname);
    if (!file || request.method !== 'GET') { response.writeHead(404).end(); return; }
    const contents = await fs.readFile(path.join(dist, file));
    response.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    if (file === assistantChunk) {
      report.requests.push({ mode, file });
      if (mode !== 'normal') {
        response.write(`globalThis.reviewAiFault = ${JSON.stringify(mode)};globalThis.reviewAiEvaluations = (globalThis.reviewAiEvaluations ?? 0) + 1;\n`);
        response.write(mode === 'held' ? 'await new Promise(() => {});\n' : 'await new Promise(resolve => { globalThis.reviewReleaseAiFailure = resolve; });\nthrow new Error("验收故障：助手模块求值失败");\n');
      }
    }
    response.end(contents);
  })().catch(() => { if (!response.headersSent) response.writeHead(500); response.end(); }); });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  let app: ElectronApplication | undefined;
  try {
    const address = server.address(); assert.ok(address && typeof address === 'object');
    app = await launchDesktopFixture({ root, profile, projectFile, confirmClose: true, devUrl: `http://127.0.0.1:${address.port}` });
    const child = app.process(); report.process.pid = child.pid;
    child.once('close', (exitCode, signal) => Object.assign(report.process, { exitCode, signal, closeObserved: true }));
    app.context().on('weberror', event => report.errors.push(event.error().message));
    const main = await app.firstWindow(); await expect(main.locator('.project-title')).toHaveAttribute('title', projectFile, { timeout: 45_000 });
    const mainWindow = await app.browserWindow(main);
    report.process.mainWindowId = await mainWindow.evaluate(window => window.id).finally(() => mainWindow.dispose());
    const open = async () => {
      const [page] = await Promise.all([app!.waitForEvent('window'), main.getByRole('button', { name: 'AI 助手', exact: true }).click()]);
      await page.waitForURL('**#ai-assistant');
      return page;
    };
    const closeFromTitlebar = async (page: Page) => {
      const handle = await app!.browserWindow(page);
      await closeReviewChild(page, main, () => handle.evaluate(window => window.close())).finally(() => handle.dispose());
    };
    const step = async (name: string, action: () => Promise<void>) => { const start = Date.now(); await action(); report.steps.push({ name, milliseconds: Date.now() - start }); };
    if (scope === 'all') await step('模块挂起时原生 X 直接关闭', async () => {
      const page = await open(); await page.waitForFunction('globalThis.reviewAiFault === "held" && document.readyState === "complete"');
      await expect(page.locator('.workspace-load-status[role="status"]')).toBeVisible(); await capture('助手模块挂起', page);
      await closeFromTitlebar(page);
    });
    mode = 'failed';
    await step('模块求值失败，缓存内重试仍失败，可以关闭窗口', async () => {
      const page = await open(), alert = page.locator('.workspace-load-status[role="alert"]');
      const loading = page.locator('.workspace-load-status[role="status"]'), message = alert.locator('span');
      const retry = alert.getByRole('button', { name: '重新加载', exact: true }), close = alert.getByRole('button', { name: '关闭窗口', exact: true });
      await page.bringToFront();
      await page.waitForFunction('typeof globalThis.reviewReleaseAiFailure === "function"');
      await expect(loading).toContainText('正在打开AI 助手');
      await expect(loading).toBeVisible();
      await page.evaluate(async () => { await document.fonts.ready; await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });
      const digest = (image: Buffer) => createHash('sha256').update(image).digest('hex');
      const loadingSha256 = digest(await page.screenshot({ animations: 'disabled' }));
      await page.evaluate('globalThis.reviewReleaseAiFailure()');
      await expect(message).toHaveText('未能打开AI 助手：验收故障：助手模块求值失败');
      await expect(loading).toHaveCount(0);
      for (const control of [message, retry, close]) await expect(control).toBeInViewport({ ratio: 1 });
      await expect(retry).toBeEnabled(); await expect(close).toBeEnabled();
      let frame: Buffer | undefined, screenshotSha256 = '';
      await expect.poll(async () => {
        frame = await page.screenshot({ animations: 'disabled' });
        const current = digest(frame), stable = current === screenshotSha256 && current !== loadingSha256;
        screenshotSha256 = current;
        return stable;
      }, { timeout: 10_000, message: '首次失败画面需要连续两帧一致，并与同窗加载画面不同。' }).toBe(true);
      assert.ok(frame);
      await capture('助手模块首次求值失败', page, frame);
      report.failureAppearance = { beforeRetry: true, message: await message.innerText(), buttons: await alert.getByRole('button').allTextContents(), loadingSha256, screenshotSha256 };
      const firstAlert = await alert.elementHandle(); assert.ok(firstAlert);
      try {
        await retry.click();
        await expect.poll(() => firstAlert.evaluate(element => element.isConnected)).toBe(false);
      } finally { await firstAlert.dispose(); }
      await expect(message).toHaveText(report.failureAppearance.message);
      assert.equal(await page.evaluate('globalThis.reviewAiEvaluations'), 1);
      await closeReviewChild(page, main, () => close.click());
    });
    if (scope === 'failure-only') {
      assert.deepEqual([...new Set(report.requests.map(item => item.mode))], ['failed']);
      assert.deepEqual(report.errors, []);
      await closeAuthorUiElectron(app, report.process);
      return;
    }
    mode = 'normal';
    await step('已就绪的助手通过关窗握手保存未发送草稿', async () => {
      const message = '仅用于离线关闭验收的未发送草稿。';
      const page = await open(); await page.getByLabel('发给 AI 的内容', { exact: true }).fill(message); await closeFromTitlebar(page);
      const reopened = await open(); await expect(reopened.getByLabel('发给 AI 的内容', { exact: true })).toHaveValue(message);
      await capture('助手正常关闭后草稿保留', reopened); await closeFromTitlebar(reopened);
    });
    mode = 'held';
    await step('助手挂起时主窗口正常退出，不等待未注册的处理器', async () => {
      const page = await open(); await page.waitForFunction('globalThis.reviewAiFault === "held" && document.readyState === "complete"');
      await expect(main.locator('.dirty-dot')).toHaveCount(0);
      await closeAuthorUiElectron(app!, report.process);
      assert.ok(report.process.normalCloseRequested && report.process.closeObserved && !report.process.fallback);
    });
    assert.ok(report.requests.some(item => item.mode === 'normal') && report.requests.some(item => item.mode === 'failed') && report.requests.some(item => item.mode === 'held'));
    assert.deepEqual(report.errors, []);
  } finally {
    try { if (app && !report.process.closeObserved) await closeAuthorUiElectron(app, report.process); }
    finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
  }
}
