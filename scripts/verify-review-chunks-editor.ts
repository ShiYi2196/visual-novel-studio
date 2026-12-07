import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { createBlueprintGraph } from '../src/core/blueprint';
import { addProjectGraphs, graphResourceKey } from '../src/core/project-resources';
import { createTimelinePreset } from '../src/core/timeline-component';
import { insertUiObject } from '../src/core/ui-objects';
import { saveProject } from '../src/desktop/project-store';
import { closeAuthorUiElectron, type AuthorUiProcess } from './lib/author-ui-desktop-fixture';
import { installedExecutable, launchDesktopFixture } from './lib/desktop-fixture';
import { readReviewChunks, reviewEvidence, reviewRoot } from './lib/review-chunks';
import { checkReviewNetworkExit, firstReviewWindow, reviewWindowTraffic } from './lib/review-network';
import { checkLazyAiClose, type LazyAiCloseEvidence } from './lib/review-lazy-ai-close';
import { closeReviewChild } from './lib/review-child-close';
import { expectWorkbenchSaved, workbenchSaveState } from './lib/ui-design-controls';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

assert.ok(!installedExecutable, '仅使用本次开发构建。');
const options = process.argv.slice(2), failureOnly = options.length === 1 && options[0] === '--ai-failure-only';
assert.ok(!options.length || failureOnly, '仅支持无参数运行全套或使用 --ai-failure-only 补验助手失败画面。');
assert.equal((await fs.realpath(process.cwd())).toLowerCase(), reviewRoot.toLowerCase());
assert.equal((await fs.realpath(reviewEvidence)).toLowerCase(), reviewEvidence.toLowerCase());
const chunks = await readReviewChunks();
const parent = path.join(reviewEvidence, 'chunk-editor');
await fs.mkdir(parent).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
assert.equal((await fs.realpath(parent)).toLowerCase(), parent.toLowerCase());
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const fixture = path.join(output, 'fixture'), file = path.join(fixture, 'project.vns.json'), profile = path.join(output, 'profile'), temp = path.join(profile, 'temp');
const isolation = { VNS_CONTENT_ROOT: path.join(profile, 'content'), APPDATA: path.join(profile, 'appdata'), LOCALAPPDATA: path.join(profile, 'local'), TMP: temp, TEMP: temp, TMPDIR: temp, VNS_TEST_TEMP_ROOT: temp };
const previous = Object.fromEntries(Object.keys(isolation).map(key => [key, process.env[key]]));
const project = createProject('工作区冷启动 · 海湾值班室');
const passage = project.nodes.find(node => node.kind === 'passage')!;
passage.lines[0].text = '海湾开始交班。';
const badge = insertUiObject(project, 'ui:main', undefined, { name: '值班牌', x: .2, y: .2, width: .4, height: .12 });
const blueprint = createBlueprintGraph('effect', '岗位检查'), timeline = createTimelinePreset(project, '灯塔换班演出');
addProjectGraphs(project, blueprint, timeline);
const shots: string[] = [], errors: string[] = [], checks: string[] = [], loads: Record<string, unknown> = {};
const processRecord: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
const aiColdClose: LazyAiCloseEvidence = { process: { normalCloseRequested: false, closeObserved: false, fallback: false }, steps: [], requests: [], errors: [] };
const report: Record<string, unknown> = { outcome: 'running', scope: failureOnly ? 'ai-failure-only' : 'full', checks, shots, loads, errors, processRecord: failureOnly ? undefined : processRecord, aiColdClose };
let app: ElectronApplication | undefined, main: Page | undefined, phase = '建立独立工程';

async function evidence(label: string, page: Page, required: string[], forbidden: string[] = []) {
  const traffic = await reviewWindowTraffic(app!, page, [chunks.entry, ...required.map(chunks.fileFor)], required.includes('App'));
  const totalLocal = chunks.summarize(traffic.files), staticImports = chunks.closure(...required);
  loads[label] = { staticImports, totalLocal, renderer: chunks.summarize(traffic.rendererFiles), workerRequests: chunks.summarize(traffic.workerRequestFiles),
    executedWorkers: chunks.summarize(traffic.workerExecutionFiles), ...traffic,
    method: '仅按同窗口和导航实际完成的 webRequest 统计本地请求字节；CDP 核对渲染器已解析脚本。另从独立 Worker 上下文核实位置与已安装的消息处理器，无请求回调的 Worker 不计入请求总量。' };
  assert.deepEqual(staticImports.files.filter(file => !traffic.rendererFiles.includes(file)), [], `${label}：静态依赖没有同窗口实际完成请求。`);
  for (const name of forbidden) assert.ok(!traffic.files.includes(chunks.fileFor(name)), `${label} 不应加载 ${name}。`);
  return totalLocal;
}
async function photograph(label: string, page: Page, frame?: Buffer) {
  const name = `${String(shots.length + 1).padStart(2, '0')}-${label}.png`;
  if (frame) await fs.writeFile(path.join(output, name), frame);
  else {
    await page.evaluate(async () => { await document.fonts.ready; await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))); });
    await page.screenshot({ path: path.join(output, name), animations: 'disabled' });
  }
  shots.push(name);
}
async function auxiliary(hash: string, trigger: () => Promise<unknown>) {
  const [page] = await Promise.all([app!.waitForEvent('window'), trigger()]);
  await page.waitForURL(`**#${hash}`);
  return page;
}
async function closeAuxiliary(page: Page) {
  const handle = await app!.browserWindow(page);
  await closeReviewChild(page, main!, () => handle.evaluate(window => window.close())).finally(() => handle.dispose());
}
const heavy = ['UiEditor', 'BlueprintGraphEditor', 'PerformanceTimeline', 'ContentBrowser', 'ExtensionAuthor', 'AiAssistant'];

async function checkFileWorkspaces(original: Buffer) {
  await fs.writeFile(path.join(profile, 'workspace.json'), JSON.stringify({ path: null, recentProjects: [{ path: file, name: project.name, projectId: project.id, lastOpenedAt: Date.now() }] }));
  app = await launchDesktopFixture({ root: reviewRoot, profile, devUrl: '', projectHub: true, reviewNetwork: true });
  const child = app.process(); processRecord.pid = child.pid;
  child.once('close', (exitCode, signal) => Object.assign(processRecord, { closeObserved: true, exitCode, signal }));
  app.context().on('weberror', event => errors.push(event.error().message));
  app.context().on('requestfailed', request => { if (/\/assets\/[^/?#]+\.(js|css)(?:[?#]|$)/.test(request.url())) errors.push(`${request.failure()?.errorText}: ${request.url()}`); });
  await app.context().addInitScript('globalThis.__name ??= value => value');
  main = await firstReviewWindow(app, output); const page = main;
  page.setDefaultTimeout(15_000);
  await page.evaluate('globalThis.__name ??= value => value');
  const native = await app.browserWindow(page);
  processRecord.mainWindowId = await native.evaluate(window => { window.setContentSize(1440, 900); return window.id; }).finally(() => native.dispose());

  phase = '项目窗口首屏';
  const recent = page.locator('.recent-project-open').filter({ hasText: file });
  await expect(recent).toBeVisible({ timeout: 45_000 });
  const hub = await evidence(phase, page, ['EditorStartup'], ['App', ...heavy]);
  assert.ok(hub.bytes < chunks.baseline.bytes * .4);
  await photograph(phase, page); checks.push(phase);

  phase = '打开剧本后首屏';
  await recent.click(); await expect(page.locator('.project-title strong')).toHaveText(project.name);
  await expect(page.getByRole('button', { name: '文本编辑', exact: true })).toBeVisible();
  const start = await evidence(phase, page, ['App'], heavy);
  assert.ok(start.bytes < chunks.baseline.bytes * .85);
  await photograph(phase, page); checks.push(phase);

  phase = '切换蓝图不留空白且剧本历史保留';
  await page.getByRole('button', { name: '文本编辑', exact: true }).click();
  const text = page.getByRole('textbox', { name: '中文文本剧本', exact: true });
  const before = await text.inputValue(), after = before.replace('海湾开始交班。', '灯塔交接记录。');
  assert.notEqual(after, before);
  await text.fill(after); await expect(text).toHaveValue(after);
  await page.evaluate(() => {
    const record = { frames: 0, blank: 0, loading: 0, handle: 0 };
    const sample = () => {
      record.frames++;
      const pane = document.querySelector('.workspace-editor');
      if (!document.querySelector('.app-header') || !pane || !Array.from(pane.children).some(element => {
        const rect = element.getBoundingClientRect(); return rect.width > 80 && rect.height > 24 && element.textContent?.trim();
      })) record.blank++;
      if (pane?.querySelector('.workspace-load-status')) record.loading++;
      record.handle = requestAnimationFrame(sample);
    };
    Object.assign(window, { reviewChunkFrames: record }); sample();
  });
  const tab = (id: string) => page.locator(`[data-workspace-tab="${id}"]`);
  await tab('blueprint').click();
  await page.getByLabel('蓝图资源', { exact: true }).selectOption('graph:' + blueprint.id);
  const canvas = page.locator('.react-flow');
  await expect(canvas.locator('.react-flow__node').first()).toBeVisible();
  await expect(canvas.locator('.react-flow__renderer').first()).toHaveCSS('position', 'absolute');
  const samples = await page.evaluate(() => { const probe = (window as Window & { reviewChunkFrames?: { frames: number; blank: number; loading: number; handle: number } }).reviewChunkFrames!; cancelAnimationFrame(probe.handle); return probe; });
  assert.ok(samples.frames > 0 && samples.blank === 0, JSON.stringify(samples)); report.navigationFrames = samples;
  await evidence(phase, page, ['PerformanceWorkspace', 'BlueprintGraphEditor'], ['UiEditor', 'PerformanceTimeline', 'ExtensionAuthor', 'AiAssistant']);
  await photograph('蓝图画布', page);
  await tab('script').click(); await expect(text).toHaveValue(after);
  await page.getByRole('button', { name: '撤销文本修改', exact: true }).click();
  await expect(text).toHaveValue(before); checks.push(phase);

  phase = '剧本流程及游戏流程图';
  await page.getByRole('button', { name: '流程编辑', exact: true }).click();
  await expect(page.locator('.story-flow-editor .react-flow__node').first()).toBeVisible();
  await tab('flowchart').click(); await expect(page.locator('.unified-flow-workspace .react-flow__node').first()).toBeVisible();
  await evidence(phase, page, ['StoryFlowEditor', 'Blueprint']);
  await photograph('游戏流程图', page); checks.push(phase);

  phase = '资源抽屉首次打开与独立资源窗口';
  const resourcesButton = page.getByRole('button', { name: /资源管理器.*Ctrl/ });
  await resourcesButton.click();
  const filter = page.getByLabel('搜索资源和蓝图', { exact: true });
  await filter.fill('灯塔换班'); await page.getByRole('button', { name: '收起资源管理器', exact: true }).click();
  await resourcesButton.click(); await expect(filter).toHaveValue('灯塔换班');
  const resource = await auxiliary('content-browser', () => page.getByRole('button', { name: /在独立资源窗口中打开/ }).click());
  await expect(resource.getByRole('main', { name: '独立资源窗口' })).toBeVisible();
  await evidence(phase, resource, ['ContentWindow', 'ContentBrowser'], ['App', 'AiWindow', 'ExtensionWindow', 'UiPreviewWindow', 'BlueprintGraphEditor']);
  await photograph('独立资源窗口', resource); await closeAuxiliary(resource); checks.push(phase);

  phase = '界面设计及独立预演';
  await tab('ui').click(); await expect(page.getByLabel('界面编辑模式', { exact: true })).toBeVisible();
  await expect(page.getByRole('tree', { name: '界面对象树', exact: true })).toBeVisible();
  await evidence(phase, page, ['UiEditor'], ['UiLogicEditor', 'PerformanceTimeline']);
  const preview = await openUiPreviewWindow(app, page);
  await evidence('独立界面预演', preview, ['UiPreviewWindow'], ['App', 'AiWindow', 'ExtensionWindow', 'ContentWindow']);
  await photograph('独立界面预演', preview); await closeAuxiliary(preview); checks.push(phase);

  phase = '切换工作区保留未保存的界面编辑，撤销不写盘';
  await expectWorkbenchSaved(page);
  await page.getByLabel('设计页面', { exact: true }).selectOption('main');
  const hierarchyBadge = page.locator(`[data-hierarchy-id="${badge.id}"] .ui-hierarchy-caption`);
  await hierarchyBadge.click();
  const objectName = page.getByLabel('控件显示名称', { exact: true });
  const beforeRename = await objectName.inputValue();
  await objectName.fill('临时换班牌'); await objectName.press('Tab');
  const saveState = workbenchSaveState(page);
  await expect(saveState).toHaveAttribute('data-unsaved', 'true');
  await tab('blueprint').click();
  await expect(page.getByLabel('蓝图资源', { exact: true })).toBeVisible();
  await expect(saveState).toHaveAttribute('data-unsaved', 'true');
  assert.deepEqual(await fs.readFile(file), original);
  await tab('ui').click(); await hierarchyBadge.click();
  await expect(objectName).toHaveValue('临时换班牌');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(objectName).toHaveValue(beforeRename);
  await expectWorkbenchSaved(page);
  await tab('blueprint').click();
  await expect(page.getByLabel('蓝图资源', { exact: true })).toBeVisible(); checks.push(phase);

  phase = '时间轴仅在打开预设时加载';
  await tab('assets').click();
  const workspaceContent = page.locator('.workspace-editor .content-browser');
  const scope = workspaceContent.getByLabel('资源显示范围', { exact: true });
  if (!await scope.isVisible()) await workspaceContent.locator('.content-filter-toggle').click();
  await scope.selectOption('all');
  await workspaceContent.getByLabel('搜索资源和蓝图', { exact: true }).fill(timeline.name);
  await workspaceContent.locator(`[data-content-key="${graphResourceKey(timeline)}"]`).dblclick();
  await expect(page.getByRole('region', { name: '时间轴工作区' })).toBeVisible();
  await expect(page.getByRole('group', { name: '时间轴视图', exact: true })).toBeVisible();
  await expect(page.locator('.performance-workspace-timeline .workspace-load-status')).toHaveCount(0);
  await evidence(phase, page, ['PerformanceTimeline']);
  await photograph('时间轴预设', page); checks.push(phase);

  phase = '扩展管理与按需制作向导';
  const extension = await auxiliary('extensions', () => page.getByRole('button', { name: '扩展', exact: true }).click());
  const manager = extension.getByRole('dialog', { name: '扩展', exact: true });
  await expect(manager).toBeVisible();
  await evidence(phase, extension, ['ExtensionWindow'], ['App', 'ExtensionAuthor', 'ContentWindow', 'AiWindow']);
  await manager.getByRole('button', { name: '制作扩展…', exact: true }).click();
  const maker = extension.getByRole('dialog', { name: '制作扩展', exact: true });
  await expect(maker).toBeVisible();
  await evidence('打开扩展制作向导', extension, ['ExtensionAuthor']);
  await photograph('独立扩展制作', extension);
  await maker.getByRole('button', { name: '返回扩展', exact: true }).click();
  await expect(maker).toHaveCount(0);
  await closeReviewChild(extension, page, () => manager.getByRole('button', { name: '关闭扩展', exact: true }).click()); checks.push(phase);

  phase = '独立 AI 窗口不启动主工作台';
  const assistant = await auxiliary('ai-assistant', () => page.getByRole('button', { name: 'AI 助手', exact: true }).click());
  await expect(assistant.locator('.ai-assistant-window')).toBeVisible();
  await evidence(phase, assistant, ['AiWindow', 'AiAssistant'], ['App', 'ExtensionWindow', 'UiPreviewWindow', 'ContentWindow']);
  await photograph('独立AI助手', assistant); await closeAuxiliary(assistant); checks.push(phase);
  assert.deepEqual(await fs.readFile(file), original, '导航和撤销不应改写磁盘工程。');
  await closeAuthorUiElectron(app, processRecord); app = undefined; main = undefined;
  report.network = await checkReviewNetworkExit(output);
}

try {
  Object.assign(process.env, isolation);
  await Promise.all([fixture, ...Object.values(isolation)].map(directory => fs.mkdir(directory, { recursive: true })));
  await saveProject(file, project);
  const original = await fs.readFile(file);
  if (!failureOnly) await checkFileWorkspaces(original);
  phase = failureOnly ? '冷启动助手首次失败的提示、重试及关闭' : '冷启动助手的模块挂起、持久失败及正常聊天关窗';
  await checkLazyAiClose(reviewRoot, path.join(profile, 'ai-cold-close'), file, chunks.fileFor('AiWindow'), aiColdClose, photograph, failureOnly ? 'failure-only' : 'all');
  assert.deepEqual(await fs.readFile(file), original); checks.push(phase);
  assert.deepEqual(errors, []); report.outcome = 'passed';
} catch (error) {
  report.outcome = 'failed'; report.failedAt = phase; report.error = String(error instanceof Error ? error.stack : error);
  if (main && !main.isClosed()) await photograph('失败现场', main).catch(() => undefined);
  process.exitCode = 1;
} finally {
  if (app && !processRecord.closeObserved) try { await closeAuthorUiElectron(app, processRecord); } catch (error) { report.closeError = String(error); report.outcome = 'failed'; process.exitCode = 1; }
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  if ((!app || processRecord.closeObserved) && (!aiColdClose.process.pid || aiColdClose.process.closeObserved)) {
    const cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']);
    report.cleanup = cleanup; if (cleanup.errors.length) { report.outcome = 'failed'; process.exitCode = 1; }
  }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ outcome: report.outcome, checks, phase, error: report.error, report: path.join(output, 'report.json') }));
}
