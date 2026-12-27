import { openUiPageSettings } from './lib/ui-design-controls';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createAuthoringProject } from '../src/core/model';
import type { RuntimeEvent } from '../src/core/bridge';
import { createCustomUiPage } from '../src/core/game-flow';
import { loadProject, saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { openUiPreviewWindow } from './lib/ui-preview-window';

declare global { interface Window { __flowOriginEvents: RuntimeEvent[] } }
const root = path.resolve('.'), output = path.join(root, 'artifacts/flow-preview-origins', new Date().toISOString().replaceAll(':', '-'));
const profile = path.join(output, 'profile'), projectFile = path.join(output, 'project/project.vns.json');
const project = createAuthoringProject('流程预览起点验收');
const opening = project.nodes.find(node => node.kind === 'passage');
if (!opening) throw new Error('空白工程缺少剧情段落。');
opening.lines[0].text = '流程预览测试。';
const custom = createCustomUiPage(project, '启动提示');
await fs.mkdir(path.dirname(projectFile), { recursive: true }); await saveProject(projectFile, project);

const checks: string[] = [], errors: string[] = [];
const sessions: { origin: 'launch' | 'title'; id: string }[] = [];
let app: ElectronApplication | undefined, editor: Page | undefined, popup: Page | undefined, phase = 'launch', failure: string | undefined;
const workspace = () => editor!.getByRole('region', { name: '实时试玩工作区' });
const originNote = (page = editor!) => page.getByRole('note', { name: '预览起点', exact: true });
async function inspectSession(origin: 'launch' | 'title') {
  const previous = sessions.map(session => session.id);
  const nextSession = () => editor!.evaluate(known => window.__flowOriginEvents.find(event =>
    event.kind === 'preview' && event.engine === 'godot' && event.phase === 'running' && event.sessionId && !known.includes(event.sessionId))?.sessionId, previous);
  await expect.poll(nextSession, { timeout: 60_000, message: '等待新的 Godot 试玩会话' }).toBeTruthy();
  await expect(workspace()).toHaveAttribute('data-preview-state', 'running');
  const watch = workspace().getByRole('button', { name: '运行状态', exact: true });
  if (await watch.getAttribute('aria-pressed') === 'false') await watch.click();
  await expect(originNote()).toHaveAttribute('data-preview-origin', origin);
  await expect(originNote()).toContainText(origin === 'launch' ? '从启动预览' : '从标题预览');
  sessions.push({ origin, id: (await nextSession())! });
}
async function start(origin: 'launch' | 'title') {
  await editor!.getByLabel('预览流程起点', { exact: true }).selectOption(origin);
  await inspectSession(origin);
}
async function stop() {
  await editor!.locator('.play-toolbar').getByRole('button', { name: /^停止/ }).click();
  await expect(workspace()).toHaveCount(0);
}
async function size(width: number, height: number, preview = false) {
  await app!.evaluate(({ BrowserWindow }, { width, height, preview }) => {
    const window = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL().endsWith('#ui-preview') === preview)!;
    window.setSize(width, height);
  }, { width, height, preview });
}

try {
  app = await launchDesktopFixture({ root, profile, projectFile });
  app.on('window', page => page.on('pageerror', error => errors.push(error.message)));
  editor = await app.firstWindow(); editor.on('pageerror', error => errors.push(error.message));
  await expect(editor.locator('.project-title strong')).toHaveText(project.name);
  await editor.evaluate(() => { window.__flowOriginEvents = []; window.studio!.onRuntimeEvent(event => window.__flowOriginEvents.push(event)); });
  await editor.locator('.view-tabs').getByRole('button', { name: '流程图', exact: true }).click();
  phase = '从启动预览'; await start('launch');
  for (const width of [1024, 1280, 1920]) {
    await size(width, 850); await expect(originNote()).toBeVisible();
    expect(await editor.locator('body').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await editor.screenshot({ path: path.join(output, `launch-${width}.png`) });
  }
  checks.push('从启动进入 Godot 试玩，三个窗口宽度均显示起点且无横向溢出。');
  await stop(); await size(1280, 850);
  phase = '从标题预览'; await start('title');
  await expect(originNote()).toContainText('本次直接显示标题');
  await editor.screenshot({ path: path.join(output, 'title-1280.png') });
  checks.push('从标题进入 Godot 试玩，显示标题起点和说明。');
  phase = '重新运行';
  await editor.locator('.play-toolbar').getByRole('button', { name: '重新运行', exact: true }).click();
  await inspectSession('title');
  checks.push('重新运行保留标题起点并生成新会话。');
  await stop();
  phase = '再次从启动预览'; await start('launch'); await stop();
  expect(new Set(sessions.map(session => session.id)).size).toBe(4);
  checks.push('四次试玩会话标识各不相同。');

  phase = '页面预览';
  const previewSessions = () => editor!.evaluate(() => [...new Set(window.__flowOriginEvents
    .filter(event => event.kind === 'preview' && event.sessionId).map(event => event.sessionId))]);
  const beforePage = await previewSessions();
  await editor.locator('.view-tabs').getByRole('button', { name: '界面', exact: true }).click();
  await editor.getByLabel('设计页面', { exact: true }).selectOption('main');
  popup = await openUiPreviewWindow(app, editor);
  await expect(originNote(popup)).toHaveAttribute('data-preview-origin', 'page');
  await expect(originNote(popup)).toContainText('从当前页面预览：标题');
  await expect(originNote(popup)).toContainText('不执行完整的启动、新游戏和剧情流程');
  await editor.getByLabel('设计页面', { exact: true }).selectOption(custom.id);
  await expect(originNote(popup)).toContainText('从当前页面预览：启动提示');
  for (const width of [760, 1200]) {
    await size(width, 700, true); await expect(originNote(popup)).toBeVisible();
    expect(await popup.locator('body').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await popup.screenshot({ path: path.join(output, `page-${width}.png`) });
  }
  const settings = await openUiPageSettings(editor);
  const pageName = settings.getByLabel('自定义页面名称', { exact: true });
  await pageName.fill('未保存的页面名'); await pageName.blur();
  await expect(originNote(popup)).toContainText('从当前页面预览：未保存的页面名');
  const saved = await loadProject(projectFile, undefined, null);
  expect(saved.recovered).toBe(false);
  expect(saved.project.ui.customPages.find(page => page.id === custom.id)?.name).toBe('启动提示');
  expect(await previewSessions()).toEqual(beforePage);
  checks.push('页面预览始终标注局部范围，随页面切换和未保存改名更新；不写回工程、不启动游戏会话。');
  await popup.getByRole('button', { name: '关闭预览', exact: true }).click();
  await expect.poll(() => app!.windows().length).toBe(1);
  expect(errors).toEqual([]);
} catch (error) {
  failure = String(error); console.error(phase + ': ' + failure);
  const events = await editor?.evaluate(() => window.__flowOriginEvents?.slice(-80)).catch(() => undefined);
  await fs.writeFile(path.join(output, 'runtime-events.json'), JSON.stringify(events ?? [], null, 2));
  await editor?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
  process.exitCode = 1;
} finally {
  await editor?.evaluate(() => window.studio?.controlPreview?.('stop')).catch(() => undefined);
  const child = app?.process(); await app?.close().catch(error => { failure ??= String(error); process.exitCode = 1; });
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ status: failure ? 'failed' : 'passed', phase, checks, sessions, errors, error: failure }, null, 2));
  await fs.writeFile(path.join(output, 'cleanup.json'), JSON.stringify({ editorPid: child?.pid, editorExited: child?.exitCode !== null, editorExitCode: child?.exitCode, nativeStopAwaited: true }, null, 2));
  console.log((failure ? 'FAIL: ' : 'PASS: ') + path.join(output, 'report.json'));
}
