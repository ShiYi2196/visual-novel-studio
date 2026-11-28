import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createProject, type Project } from '../src/core/model';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve('.');
const parent = path.join(root, 'artifacts/editor-stutter-2026-11-28/diagnostics');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const projectFile = path.join(output, 'fixture/project.vns.json');
const initial = applyTextScript(createProject('后台诊断与文本定位'), `@入口：开场【main】
# 章节：第一章【chapter】
# 小章节：主线【scene】
# 段落：开场【main】
@对白标记：line_main
旁白：风停在窗前。
@跳转：结束【ending】
# 段落：备用段落【unused】
@对白标记：line_unused
旁白：这是一段未连接的正文。
@跳转：结束【ending】
# 段落：结束【ending】
@返回标题界面`);
assert.deepEqual(initial.issues, []);
initial.project.scriptText = { format: 'vns-text-1', content: projectToText(initial.project) };
await fs.mkdir(path.dirname(projectFile), { recursive: true });
await saveProject(projectFile, initial.project);
const checks: string[] = [], errors: string[] = [], screenshots: string[] = [];
const processes: { pid: number | undefined; exitCode: number | null }[] = [];
let app: ElectronApplication | undefined, page: Page | undefined, failure: string | undefined;
const shot = async (name: string) => {
  const file = path.join(output, name + '.png');
  await page!.screenshot({ path: file }); screenshots.push(file);
};
const close = async () => {
  if (!app) return;
  const active = app, child = active.process();
  const exited = new Promise<number | null>(resolve => child.once('exit', resolve));
  await active.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(window => window.close()));
  const code = await Promise.race([exited, new Promise<never>((_, reject) => {
    const timeout = setTimeout(() => reject(new Error('隔离窗口未正常退出。')), 30_000); timeout.unref();
  })]);
  processes.push({ pid: child.pid, exitCode: code }); app = undefined;
  assert.equal(code, 0);
};
try {
  app = await launchDesktopFixture({ root, projectFile, profile: path.join(output, 'profile') });
  await app.evaluate(() => Object.defineProperty(globalThis, '__name', { value: Object, configurable: true }));
  page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript('globalThis.__name ??= value => value');
  await page.addInitScript(() => {
    const OriginalWorker = window.Worker;
    const probe = { created: 0, terminated: 0, requests: [] as string[], active: new Set<Worker>() };
    Object.assign(window, { stutterDiagnosticsProbe: probe });
    window.Worker = class extends OriginalWorker {
      private observed: boolean;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.observed = String(url).includes('project-diagnostics');
        if (this.observed) { probe.created++; probe.active.add(this); }
      }
      override postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
        if (this.observed) probe.requests.push((message as { kind: string }).kind);
        if (Array.isArray(options)) super.postMessage(message, options);
        else super.postMessage(message, options);
      }
      override terminate() {
        if (this.observed && probe.active.delete(this)) probe.terminated++;
        super.terminate();
      }
    };
  });
  await page.reload();
  await expect(page.locator('.project-title strong')).toHaveText(initial.project.name, { timeout: 45_000 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 960));
  await openStoryMode(page, 'text');
  const input = page.getByLabel('中文文本剧本', { exact: true });
  const original = await input.inputValue();
  const status = page.locator('.status-bar > button').first();
  const workers = () => page!.evaluate(() => {
    const probe = (window as unknown as { stutterDiagnosticsProbe: { created: number; terminated: number; active: Set<Worker>; requests: string[] } }).stutterDiagnosticsProbe;
    return { created: probe.created, terminated: probe.terminated, active: probe.active.size, requests: probe.requests };
  });
  await expect(status).not.toContainText('正在检查');
  assert.equal((await workers()).active, 1);
  assert.equal((await workers()).created, 1);
  await status.click();
  await expect(page.locator('.problems-panel [data-node-id="unused"]')).toBeVisible();
  await page.locator('.problems-panel [data-node-id="unused"] .diagnostic-main').click();
  await expect(input).toBeFocused();
  assert.match(await input.evaluate((element: HTMLTextAreaElement) => element.value.slice(element.selectionStart, element.selectionEnd)), /备用段落/);
  checks.push('正式构建加载一个诊断 Worker，结构问题仍能定位到文本段落。');
  await shot('01-structure-navigation');

  const bad = original.replace('旁白：风停在窗前。', '@不存在的指令：风停在窗前。');
  await input.fill(bad);
  await expect(page.locator('.problems-panel .diagnostic.error').filter({ hasText: '不存在的指令' }).first()).toBeVisible();
  await page.locator('.problems-panel .diagnostic.error').filter({ hasText: '不存在的指令' }).first().click();
  assert.match(await input.evaluate((element: HTMLTextAreaElement) => element.value.slice(element.selectionStart, element.selectionEnd)), /@不存在的指令/);
  await shot('02-invalid-text');
  await input.press('Control+z');
  await expect(input).toHaveValue(original);
  await expect(status).not.toContainText('正在检查');
  await expect(page.locator('.problems-panel .diagnostic.error')).toHaveCount(0);
  await expect(page.locator('.problems-panel [data-node-id="unused"]')).toBeVisible();
  checks.push('未应用文本错误可定位；撤销恢复原文及结构提示，过时的语法错误消失。');

  for (let index = 0; index < 8; index++) await input.fill(original.replace('风停在窗前。', `风停在窗前，修订${index}。`));
  const finalText = original.replace('风停在窗前。', '风停在窗前，修订7。');
  await expect(input).toHaveValue(finalText);
  await expect(status).not.toContainText('正在检查');
  await expect(page.locator('.problems-panel .diagnostic.error')).toHaveCount(0);
  const beforeRetry = await workers();
  assert.equal(beforeRetry.created, 1); assert.equal(beforeRetry.active, 1);
  assert.ok(beforeRetry.requests.includes('update'));
  checks.push('连续修改复用同一个后台进程并发送增量；最终结果对应当前正文。');

  await page.evaluate(() => {
    const probe = (window as unknown as { stutterDiagnosticsProbe: { active: Set<Worker> } }).stutterDiagnosticsProbe;
    const worker = probe.active.values().next().value;
    if (!worker) throw new Error('没有可注入异常的后台检查。');
    worker.dispatchEvent(new ErrorEvent('error', { cancelable: true, message: '验收注入的后台异常' }));
  });
  await expect(status).toContainText('检查暂不可用');
  await expect(page.locator('.problems-panel [role="alert"]')).toContainText('验收注入的后台异常');
  assert.equal((await workers()).active, 0);
  await shot('03-visible-worker-failure');
  await page.getByRole('button', { name: '重新检查', exact: true }).click();
  await expect(status).not.toContainText('检查暂不可用');
  await expect(status).not.toContainText('正在检查');
  assert.equal((await workers()).active, 1);
  assert.equal((await workers()).created, 2);
  await expect(input).toHaveValue(finalText);
  await page.getByRole('button', { name: '保存工程', exact: true }).click();
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  const stored = JSON.parse(await fs.readFile(projectFile, 'utf8')) as Project;
  assert.ok(stored.scriptText?.content.includes('修订7'));
  await fs.writeFile(path.join(output, 'saved-project.json'), JSON.stringify(stored, null, 2));
  await fs.writeFile(path.join(output, 'worker-observations.json'), JSON.stringify(await workers(), null, 2));
  await page.reload();
  await expect(page.locator('.project-title strong')).toHaveText(initial.project.name, { timeout: 45_000 });
  await openStoryMode(page, 'text');
  await expect(page.getByLabel('中文文本剧本', { exact: true })).toHaveValue(finalText);
  await expect(status).not.toContainText('正在检查');
  assert.equal((await workers()).created, 1); assert.equal((await workers()).active, 1);
  await shot('04-reopened');
  checks.push('注入后台故障后明确显示失败并可重试，不影响正文；保存及同工程重载后仍为最新正文和唯一 Worker。');
  assert.deepEqual(errors, []);
} catch (error) {
  failure = error instanceof Error ? error.stack : String(error);
  if (page && !page.isClosed()) await shot('failure').catch(() => undefined);
} finally {
  await close().catch(error => { failure = `${failure ?? ''}\n关闭失败：${String(error)}`; });
  const cleanup = app ? { removed: [], absent: [], errors: [{ path: output, error: '隔离进程未退出，保留现场。' }] }
    : await cleanVerificationDirectories(output, ['fixture', 'profile']);
  const report = { success: !failure && !errors.length && !cleanup.errors.length, checks, errors, failure, screenshots, processes, cleanup };
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ report: path.join(output, 'report.json'), success: report.success, checks: checks.length }));
  if (!report.success) process.exitCode = 1;
}
