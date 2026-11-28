import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createServer, type Plugin, type ViteDevServer } from 'vite';
import { createProject, projectSchema, type UiComponent } from '../src/core/model';
import { requireProjectFormat, uiControllerProjectFormat } from '../src/core/project-format';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

assert.ok(!process.env.VNS_INSTALLED_EXE, '此合并冲突夹具不能用于安装版。');
const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
assert.equal(path.relative(root, await fs.realpath('.')), '', '请从 editor 目录启动合并验收。');
let parent = root;
for (const part of ['artifacts', 'ui-controller-reuse-2026-11-26', 'merge']) {
  parent = path.join(parent, part);
  await fs.mkdir(parent).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
  const info = await fs.lstat(parent);
  assert.ok(info.isDirectory() && !info.isSymbolicLink());
  assert.equal(path.relative(parent, await fs.realpath(parent)), '');
}
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const scratch = path.join(output, 'scratch'), profile = path.join(scratch, 'profile');
const projectFile = path.join(scratch, 'project', 'project.vns.json');
const content = path.join(scratch, 'content');
const fixture = createProject('页面控制器三方冲突隔离验收');
const ids = { owner: 'merge_owner', base: 'merge_base', current: 'merge_current', draft: 'merge_draft' };
const names = { owner: '标题逻辑', base: '基础按钮', current: '工程按钮', draft: '草稿按钮' };
const component = (key: keyof typeof ids, row: number): UiComponent => ({ id: ids[key], name: names[key], text: key === 'owner' ? '' : names[key],
  page: 'main', kind: key === 'owner' ? 'panel' : 'button', x: .1, y: .15 + row * .15, width: .2, height: .1 });
fixture.ui.components = [{ ...component('owner', 0), objectRoot: true, controller: { version: 1, routes: [{ kind: 'action', action: 'start', targetId: ids.base }] } },
  component('base', 1), component('current', 2), component('draft', 3)];
fixture.ui.pages = { main: { layout: 'custom' } };
requireProjectFormat(fixture, uiControllerProjectFormat);

const eventName = 'vns-merge-fixture-current-target';
let patched = false;
const plugin: Plugin = { name: 'merge-fixture-current-revision', enforce: 'pre', transform(code, id) {
  if (path.relative(path.join(root, 'src/renderer/editor.ts'), id.split('?')[0]) !== '') return;
  assert.ok(code.includes('export function useProjectHistory('));
  patched = true;
  return { code: code.replace('export function useProjectHistory(', 'function useOriginalProjectHistory(') + `
import { useEffect as useMergeFixtureEffect } from 'react';
export function useProjectHistory(...args: Parameters<typeof useOriginalProjectHistory>) {
  const history = useOriginalProjectHistory(...args);
  useMergeFixtureEffect(() => {
    const update = (event: Event) => history.commit('夹具：模拟并发工程修订', project => {
      const targetId = (event as CustomEvent<string>).detail;
      if (![${JSON.stringify(ids.base)}, ${JSON.stringify(ids.current)}].includes(targetId)) throw new Error('无法设置夹具之外的联动目标');
      const owner = project.ui.components.find(item => item.id === ${JSON.stringify(ids.owner)});
      if (!owner?.controller?.routes.length) throw new Error('并发验收夹具未找到控制器');
      owner.controller.routes[0].targetId = targetId;
    });
    window.addEventListener(${JSON.stringify(eventName)}, update);
    return () => window.removeEventListener(${JSON.stringify(eventName)}, update);
  }, [history.commit]);
  return history;
}`, map: null };
} };

let server: ViteDevServer | undefined, app: ElectronApplication | undefined, page: Page | undefined, failure: unknown;
let processHandle: ReturnType<ElectronApplication['process']> | undefined;
let phase = '初始化', normalExit = false;
const checks: string[] = [], rendererErrors: string[] = [];
const previous = process.env.VNS_CONTENT_ROOT;
const read = async () => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
const diskTarget = async () => (await read()).ui.components.find(item => item.id === ids.owner)!.controller!.routes[0].targetId;
const reviewName = '处理页面控制器冲突';
function desktop() { assert.ok(page); return page; }
const button = (name: string) => desktop().getByRole('button', { name, exact: true });
const review = () => desktop().getByRole('alertdialog', { name: reviewName, exact: true });
const status = () => desktop().locator('.status-message');
const route = () => desktop().locator(`[data-ui-page-controller="${ids.owner}"] [data-ui-controller-route="action:start"]`).getByRole('combobox');
const showCurrent = (target: string) => desktop().evaluate(({ name, detail }) => window.dispatchEvent(new CustomEvent(name, { detail })), { name: eventName, detail: target });

async function check(name: string, run: () => Promise<void>) {
  phase = name; await run(); checks.push(name); console.log('通过：' + name);
}

async function requestNativeClose() {
  assert.ok(app);
  await app.evaluate(({ BrowserWindow }, url) => {
    const owner = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL() === url);
    if (!owner) throw new Error('找不到隔离验收窗口');
    setImmediate(() => owner.close());
  }, desktop().url());
}

async function expectBlocked(action: string) {
  await expect(review()).toBeVisible();
  await expect(status()).toContainText(`再${action}。`);
  assert.equal(await diskTarget(), ids.base);
  await review().getByRole('button', { name: '取消，保留双方修改' }).click();
  await expect(review()).toHaveCount(0);
  await expect(button(reviewName)).toBeFocused();
}

try {
  for (const directory of [path.dirname(projectFile), path.join(content, 'templates'), path.join(content, 'extensions')]) await fs.mkdir(directory, { recursive: true });
  process.env.VNS_CONTENT_ROOT = content;
  await saveProject(projectFile, fixture);
  server = await createServer({ root, cacheDir: path.join(scratch, 'vite-cache'), plugins: [plugin], server: { host: '127.0.0.1', port: 0, hmr: false } });
  await server.listen();
  const address = server.httpServer?.address();
  assert.ok(address && typeof address === 'object');
  const devUrl = `http://127.0.0.1:${address.port}`;
  app = await launchDesktopFixture({ root, profile, projectFile, devUrl, confirmClose: true });
  processHandle = app.process();
  page = await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', error => rendererErrors.push(error.message));
  await expect(desktop().locator('.project-title strong')).toHaveText(fixture.name, { timeout: 60000 });
  assert.equal(new URL(desktop().url()).origin, devUrl);
  assert.ok(patched, '未载入并发修订夹具');
  await desktop().locator('[data-workspace-tab="ui"]').click();
  await desktop().getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
  await desktop().getByLabel('设计页面', { exact: true }).selectOption('main');
  await desktop().locator(`[data-hierarchy-id="${ids.owner}"] .ui-hierarchy-caption`).click();

  await check('真实修改草稿目标，注入独立工程修订，三列分别展示原目标和双方目标', async () => {
    await expect(route()).toHaveValue(ids.base);
    await route().selectOption(ids.draft);
    await showCurrent(ids.current);
    await expect(review()).toBeVisible();
    for (const [label, target] of [['基础版本', names.base], ['工程当前', names.current], ['界面草稿', names.draft]]) {
      await expect(review().getByRole('region', { name: label, exact: true })).toContainText(`目标：${target}`);
    }
    await expect(review().getByRole('button', { name: '应用所选并继续编辑' })).toBeDisabled();
    await review().getByRole('button', { name: '采用界面草稿联动' }).click();
    await desktop().keyboard.press('Escape');
    await expect(review()).toHaveCount(0);
    await expect(button(reviewName)).toBeFocused();
    assert.equal(await diskTarget(), ids.base);
  });
  await check('未解决时保存、试玩、导出和原生关窗均拦截，取消保留双方且不写盘', async () => {
    await desktop().keyboard.press('Control+s'); await expectBlocked('保存');
    await desktop().keyboard.press('F5'); await expectBlocked('试玩');
    await button('导出').click(); await expectBlocked('导出');
    await requestNativeClose(); await expectBlocked('关闭窗口');
    await expect(desktop().locator('[data-workspace-tab="ui"]')).toBeVisible();
  });
  await check('保留工程当前，按原路径保存；下一次可改选界面草稿', async () => {
    await button(reviewName).click();
    await expect(review().getByRole('button', { name: '采用界面草稿联动' })).toHaveAttribute('aria-pressed', 'false');
    await review().getByRole('button', { name: '保留工程当前联动' }).click();
    await desktop().screenshot({ path: path.join(output, 'controller-merge.png') });
    await review().getByRole('button', { name: '应用所选并继续编辑' }).click();
    await expect(review()).toHaveCount(0);
    assert.equal(await diskTarget(), ids.base);
    await expect(route()).toHaveValue(ids.current);
    await desktop().keyboard.press('Control+s');
    await expect.poll(diskTarget).toBe(ids.current);
    await expect(desktop().locator('.dirty-dot')).toHaveCount(0);
    await route().selectOption(ids.draft);
    await showCurrent(ids.base);
    await review().getByRole('button', { name: '采用界面草稿联动' }).click();
    await review().getByRole('button', { name: '应用所选并继续编辑' }).click();
    await expect(review()).toHaveCount(0);
    assert.equal(await diskTarget(), ids.current);
    await expect(route()).toHaveValue(ids.draft);
    await desktop().keyboard.press('Control+s');
    await expect.poll(diskTarget).toBe(ids.draft);
    await expect(desktop().locator('.dirty-dot')).toHaveCount(0);
  });
  await requestNativeClose();
  const child = processHandle;
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 30000 }).toBe(true);
  assert.equal(child.exitCode, 0); assert.equal(child.signalCode, null); normalExit = true;
  assert.deepEqual(rendererErrors, []);
} catch (error) {
  failure = error;
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 5000 }).catch(() => undefined);
} finally {
  const child = processHandle;
  if (!normalExit) await app?.close().catch(error => { failure ??= error; });
  await server?.close().catch(error => { failure ??= error; });
  if (previous === undefined) delete process.env.VNS_CONTENT_ROOT; else process.env.VNS_CONTENT_ROOT = previous;
  const exited = !child || child.exitCode !== null || child.signalCode !== null;
  const cleanup = exited ? await cleanVerificationDirectories(output, ['scratch']).catch(error => { failure ??= error; }) : undefined;
  if (!exited || cleanup?.errors.length) failure ??= new Error('隔离窗口或临时文件未正常清理');
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ status: failure ? 'failed' : 'passed', phase, checks, rendererErrors, normalExit, exited,
    scope: '真实隔离 Electron 与产品界面；通过本地 Vite 测试插件合成工程当前修订，不代表普通用户自然复现。桌面过程只操作夹具工程。',
    failure: failure instanceof Error ? failure.stack : failure, cleanup }, null, 2));
  console.log('报告：' + path.join(output, 'report.json'));
}
if (failure) throw failure;
