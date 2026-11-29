import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page, type Worker } from '@playwright/test';
import { reviewRoot } from './review-chunks';

interface NetworkRequest {
  id: string; file: string; type: string; referrer: string | null; contentsId: number | null; sessionId: number;
  started: number; finished: number | null; status: number | null; cache: boolean | null; failure: string | null;
}
interface ParsedProbe {
  hash: string; entry: string; started: number; detached: number | null; errors: string[]; parsed: string[]; workers: string[];
  workerContexts: { file: string; locationFile: string | undefined; scope: string; messageHandler: boolean }[];
}
interface Navigation {
  id: number; hash: string; started: number; didStart: number | null; didFinish: number | null; probes: ParsedProbe[];
}
interface NetworkWindow {
  windowId: number; contentsId: number; sessionId: number; closedAt: number | null; navigations: Navigation[];
  records: (NetworkRequest & { navigation: number; attribution: 'webContents' | 'playwright-worker'; target: 'page' | 'worker' })[];
}
interface NetworkEvidence { version: number; pid: number; errors: string[]; unowned: NetworkRequest[]; windows: NetworkWindow[] }

export async function firstReviewWindow(app: ElectronApplication, output: string) {
  const log = path.join(output, 'first-window.jsonl');
  await fs.writeFile(log, JSON.stringify({ at: Date.now(), phase: 'waiting' }) + '\n', { flag: 'wx' });
  try {
    const page = await app.firstWindow();
    await fs.appendFile(log, JSON.stringify({ at: Date.now(), phase: 'ready', hash: new URL(page.url()).hash }) + '\n'); return page;
  } catch (error) {
    await fs.appendFile(log, JSON.stringify({ at: Date.now(), phase: 'failed', reason: String(error) }) + '\n'); throw error;
  }
}

function scriptFile(raw: string) {
  if (!raw.startsWith('file:')) return undefined;
  const url = new URL(raw);
  if (url.host) return undefined;
  const file = path.relative(path.join(reviewRoot, 'dist'), fileURLToPath(url)).split(path.sep).join('/');
  return /^assets\/[^/]+\.js$/.test(file) ? file : undefined;
}

async function parsedProbe(page: Page, entry: string): Promise<ParsedProbe> {
  const url = new URL(page.url());
  assert.ok(url.protocol === 'file:' && !url.host && path.relative(path.join(reviewRoot, 'dist/index.html'), fileURLToPath(url)) === '');
  const probe: ParsedProbe = { hash: url.hash.slice(1), entry, started: Date.now(), detached: null, errors: [], parsed: [], workers: [], workerContexts: [] };
  const parsed = new Set<string>(), workers = new Set<Worker>();
  const addWorker = (worker: Worker) => { if (scriptFile(worker.url())) workers.add(worker); };
  page.on('worker', addWorker); page.workers().forEach(addWorker);
  try {
    const client = await page.context().newCDPSession(page);
    let requestedDetach = false;
    client.on('close', () => { if (!requestedDetach) probe.errors.push('窗口仍在核对时 CDP 会话意外关闭'); });
    client.on('Inspector.detached', details => { if (!requestedDetach) probe.errors.push(`CDP 意外断开：${details.reason}`); });
    client.on('Debugger.scriptParsed', details => { const file = scriptFile(details.url); if (file) parsed.add(file); });
    try { await client.send('Debugger.enable'); await client.send('Runtime.getIsolateId'); }
    finally { requestedDetach = true; await client.detach(); probe.detached = Date.now(); }
  } catch (error) { probe.errors.push(String(error)); }
  finally { page.workers().forEach(addWorker); page.off('worker', addWorker); }
  probe.parsed = [...parsed].sort(); probe.workers = [...new Set([...workers].map(worker => scriptFile(worker.url())!))].sort();
  for (const worker of workers) {
    const execution = await worker.evaluate(() => ({ url: globalThis.location.href, scope: Object.prototype.toString.call(globalThis), messageHandler: typeof globalThis.onmessage === 'function' }));
    probe.workerContexts.push({ file: scriptFile(worker.url())!, locationFile: scriptFile(execution.url), scope: execution.scope, messageHandler: execution.messageHandler });
  }
  return probe;
}

function executedWorkerFiles(navigation: Navigation) {
  return [...new Set(navigation.probes.flatMap(probe => probe.workerContexts.filter(item => item.file === item.locationFile && item.scope === '[object DedicatedWorkerGlobalScope]' && item.messageHandler).map(item => item.file)))].sort();
}

function completed(item: NetworkRequest) {
  return item.finished !== null && !item.failure && item.status !== null && (item.status === 0 || item.status === 304 || (item.status >= 200 && item.status < 300));
}
function snapshotProblems(state: NetworkEvidence) {
  return [...state.errors, ...state.unowned.map(item => `请求没有可验证的窗口/导航归属：${item.id} ${item.file}`)];
}
function problems(state: NetworkWindow) {
  const result: string[] = [];
  for (const item of state.records) if (!completed(item)) result.push(`${item.file} (${item.id}): ${item.failure ?? (item.finished === null ? '尚未完成' : `响应失败 ${item.status}`)}`);
  if (!state.navigations.length) result.push('未观察到工作台导航。');
  for (const navigation of state.navigations) {
    const records = state.records.filter(item => item.navigation === navigation.id && completed(item));
    const observed = new Set(records.map(item => item.file));
    if (!records.some(item => item.file === 'index.html' && item.type === 'mainFrame')) result.push(`导航 ${navigation.id} 未捕获已完成的入口 HTML 请求`);
    if (navigation.didStart === null || navigation.didFinish === null) result.push(`导航 ${navigation.id} 未完整加载文档`);
    if (!navigation.probes.length) result.push(`导航 ${navigation.id} 缺少独立脚本核对`);
    const parsed = new Set(navigation.probes.flatMap(probe => probe.parsed)), workers = new Set(navigation.probes.flatMap(probe => probe.workers));
    for (const probe of navigation.probes) {
      result.push(...probe.errors);
      if (probe.detached === null) result.push(`导航 ${navigation.id} 的 CDP 核对未正常结束`);
      if (!observed.has(probe.entry) || !parsed.has(probe.entry)) result.push(`入口脚本缺少完成请求或解析证据：${probe.entry}`);
    }
    for (const file of parsed) if (!observed.has(file)) result.push(`脚本已解析却没有同窗口同导航的完成请求：${file}`);
    const executed = executedWorkerFiles(navigation);
    for (const file of workers) if (!executed.includes(file)) result.push(`Worker 目标缺少独立执行上下文与已安装的消息处理器：${file}`);
    for (const file of observed) if (file.includes('.worker-') && !workers.has(file)) result.push(`Worker 文件没有对应的 Playwright 窗口目标：${file}`);
  }
  return result;
}

export async function reviewWindowTraffic(app: ElectronApplication, page: Page, required: [string, ...string[]], requireWorker = false) {
  const handle = await app.browserWindow(page);
  try {
    let state!: NetworkWindow;
    await expect.poll(async () => {
      const probe = await parsedProbe(page, required[0]);
      const snapshot = await handle.evaluate((window, probe) => {
        const read = (globalThis as typeof globalThis & { __vnsReviewNetwork?: (windowId: number, contentsId: number, probe: ParsedProbe) => NetworkEvidence }).__vnsReviewNetwork;
        if (!read) throw new Error(`隔离窗口 ${window.id} 未在首次导航前安装网络采集器。`);
        const evidence = read(window.id, window.webContents.id, probe);
        return { window: evidence.windows.find(item => item.windowId === window.id && item.contentsId === window.webContents.id), errors: evidence.errors, unowned: evidence.unowned };
      }, probe);
      assert.ok(snapshot.window); state = snapshot.window;
      const activeNavigation = state.navigations.at(-1)?.id;
      const files = new Set(state.records.filter(item => item.navigation === activeNavigation && completed(item)).map(item => item.file));
      return [...snapshot.errors, ...snapshot.unowned.map(item => `请求归属不明：${item.id} ${item.file}`), ...problems(state),
        ...required.filter(file => !files.has(file) || !probe.parsed.includes(file)).map(file => `所需模块缺少请求或解析证据：${file}`),
        ...(requireWorker && !probe.workerContexts.some(item => /^assets\/project-diagnostics\.worker-[^/]+\.js$/.test(item.file) && item.file === item.locationFile && item.scope === '[object DedicatedWorkerGlobalScope]' && item.messageHandler) ? ['剧本已打开，尚未证实工程检查 Worker 已运行'] : [])];
    }, { timeout: 12_000, message: `必须捕获完整的真实请求：${page.url()}` }).toEqual([]);
    const navigation = state.navigations.at(-1)!;
    const records = state.records.filter(item => item.navigation === navigation.id && item.file !== 'index.html' && completed(item));
    const names = (items: typeof records) => [...new Set(items.map(item => item.file))].sort();
    const workerRequestFiles = names(records.filter(item => item.target === 'worker')), workerExecutionFiles = executedWorkerFiles(navigation);
    return { windowId: state.windowId, contentsId: state.contentsId, navigation, records, files: names(records),
      rendererFiles: names(records.filter(item => item.target === 'page')), workerRequestFiles, workerExecutionFiles,
      workersWithoutRequest: workerExecutionFiles.filter(file => !workerRequestFiles.includes(file)),
      encodedBytes: null, transferNote: '首帧前未开启 CDP Network；Electron webRequest 不提供传输字节数。文件原始字节仅按已完成的本地请求去重统计。' };
  } finally { await handle.dispose(); }
}

export async function checkReviewNetworkExit(output: string) {
  const source = path.join(output, 'network-events.json');
  const state = JSON.parse(await fs.readFile(source, 'utf8')) as NetworkEvidence;
  assert.equal(state.version, 2); assert.ok(state.windows.length, '隔离进程没有捕获任何桌面窗口。');
  assert.deepEqual(snapshotProblems(state), [], `全进程请求归属或监听异常：${source}`);
  for (const window of state.windows) {
    assert.notEqual(window.closedAt, null, `采集窗口 ${window.windowId} 未正常关闭。`);
    assert.deepEqual(problems(window), [], `窗口 ${window.windowId} 的完整请求见 ${source}`);
  }
  return { file: 'network-events.json', phases: 'network-phases.jsonl', stderr: 'electron-stderr.log', firstWindow: 'first-window.jsonl',
    windows: state.windows.map(item => ({ windowId: item.windowId, contentsId: item.contentsId, navigations: item.navigations.length, completedRequests: item.records.filter(completed).length })) };
}
