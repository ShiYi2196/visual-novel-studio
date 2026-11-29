import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createProject, type Project } from '../src/core/model';
import { saveProject } from '../src/desktop/project-store';
import { RecentProjects } from '../src/desktop/recent-projects';
import { launchDesktopFixture, installedExecutable } from './lib/desktop-fixture';
import { closeAuthorUiElectron, errorDetail, type AuthorUiProcess } from './lib/author-ui-desktop-fixture';
import { checkReviewClose, checkReviewCloseAfterReply, reviewCloseText } from './lib/review-close';
import { checkReviewClosePreparation } from './lib/review-close-preparation';
import type { ReviewDesktopContext } from './lib/review-desktop-context';
import { checkReviewNetworkExit, firstReviewWindow } from './lib/review-network';
import { checkReviewDraftOwnership } from './lib/review-draft-ownership';
import { verifyReviewClipboard } from './lib/review-clipboard';
import { addReviewPrefabFixture, checkReviewPrefab } from './lib/review-prefab';
import { checkReviewRecoveryOwnership, seedReviewRecoveryOwnership } from './lib/review-recovery-ownership';
import { addReviewRelocationFixture, checkReviewHubRelocation, checkReviewRelocation } from './lib/review-relocation';
import { checkReviewSaveConflict } from './lib/review-save-conflict';
import { reviewTextSafetyProject, verifyReviewTextSafety } from './lib/review-text-safety';
import { addReviewWorkspaceFixture, checkReviewWorkspaces } from './lib/review-workspaces';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
assert.equal(path.relative(root, await fs.realpath('.')), ''); assert.ok(!installedExecutable, '仅支持当前开发构建。');
const names = ['workspaces', 'text', 'prefab', 'clipboard', 'conflict', 'recovery-ownership', 'draft-ownership', 'relocate-ui', 'relocate-mixed', 'relocate-diverged', 'relocate-hub', 'close-silent', 'close-crash', 'close-after-reply', 'close-final-silent', 'close-preparation'] as const;
type Case = typeof names[number];
const chosen = process.argv.slice(2) as Case[];
assert.ok(chosen.every(id => names.includes(id)) && new Set(chosen).size === chosen.length, '可选定向用例：' + names.join(' '));
const cases = chosen.length ? chosen : [...names];
let parent = root;
for (const segment of ['artifacts', 'code-review-fixes-2026-11-29', 'editor']) {
  parent = path.join(parent, segment);
  await fs.mkdir(parent).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
  assert.equal(path.relative(parent, await fs.realpath(parent)), '');
}
const output = await fs.mkdtemp(path.join(parent, 'run-'));
assert.equal(path.relative(output, await fs.realpath(output)), '');
const builds = async () => {
  const names = ['dist/index.html', 'dist-desktop/main.cjs', 'dist-desktop/preload.cjs',
    ...(await fs.readdir(path.join(root, 'dist/assets'))).filter(name => /\.(js|css)$/.test(name)).map(name => 'dist/assets/' + name)];
  return Promise.all(names.sort().map(async file => {
    const source = await fs.readFile(path.join(root, file));
    return { file, bytes: source.length, sha256: createHash('sha256').update(source).digest('hex') };
  }));
};
const before = await builds(); assert.ok(before.some(item => /^dist\/assets\/index-.*\.js$/.test(item.file)));
const runs: { id: Case; passed: boolean; report: string }[] = [];
const write = (file: string, value: unknown) => fs.writeFile(file, JSON.stringify(value, null, 2) + '\n');

async function run(id: Case) {
  const own = path.join(output, id), fixtureDirectory = path.join(own, 'fixture'), projectFile = path.join(fixtureDirectory, '工程', 'project.vns.json'), profile = path.join(own, 'profile');
  await fs.mkdir(own); assert.equal(path.relative(own, await fs.realpath(own)), '');
  const temp = path.join(profile, 'temp'), content = path.join(profile, 'content');
  const env: Record<string, string | undefined> = { VNS_DEV_URL: '', VNS_TEST_ROOT: undefined, VNS_STARTER_PROJECT_PATH: undefined, VNS_CONTENT_ROOT: content,
    APPDATA: path.join(profile, 'appdata'), LOCALAPPDATA: path.join(profile, 'local'), TEMP: temp, TMP: temp, TMPDIR: temp, VNS_TEST_TEMP_ROOT: temp };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  const processes: AuthorUiProcess[] = [], errors: string[] = [], shots: string[] = [], checks: { name: string; milliseconds: number }[] = [], evidence: Record<string, unknown> = {};
  const report: Record<string, unknown> = { id, status: 'running', processes, rendererErrors: errors, checks, screenshots: shots, evidence, developmentRenderer: 'dist/index.html' };
  let phase = '准备隔离工程', app: ElectronApplication | undefined, main: Page | undefined;
  const project = id === 'text' ? reviewTextSafetyProject() : createProject('审查修复专项 · ' + id);
  async function check(name: string, action: () => Promise<void>) {
    phase = name; const start = Date.now(); await action(); checks.push({ name, milliseconds: Date.now() - start }); console.log(`[${id}] ${name}`);
  }
  async function capture(name: string, target = main) {
    assert.ok(app && main && target && app.windows().includes(target) && app.windows().includes(main));
    assert.ok(!/[\\/<>:"|?*]/.test(name) && !name.includes('..'));
    assert.equal(path.relative(path.join(root, 'dist/index.html'), fileURLToPath(target.url())), '');
    const location = await main.locator('.project-title').getAttribute('title', { timeout: 3000 });
    if (id === 'draft-ownership' && location && !path.isAbsolute(location)) {
      const session = await main.evaluate(() => window.studio!.getInitial());
      assert.equal(session.path, null); assert.equal(session.project.name, location); assert.equal(session.project.id, evidence.unsavedDraftId);
    } else {
      assert.ok(location && path.isAbsolute(location));
      const within = path.relative(fixtureDirectory, location); assert.ok(within && !within.startsWith('..') && !path.isAbsolute(within));
    }
    await target.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const handle = await app.browserWindow(target);
    const encoded = await handle.evaluate(async window => (await window.webContents.capturePage()).toPNG().toString('base64')).finally(() => handle.dispose());
    const bytes = Buffer.from(encoded, 'base64'); assert.ok(bytes.length > 24 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')));
    await fs.writeFile(path.join(own, name + '.png'), bytes); shots.push(name + '.png');
  }
  async function launch(confirmClose: boolean, expectedProject = project) {
    app = await launchDesktopFixture({ root, projectFile, profile, devUrl: '', confirmClose, reviewNetwork: id === 'workspaces' });
    const child = app.process(), record: AuthorUiProcess = { pid: child.pid, closeObserved: false, normalCloseRequested: false, fallback: false };
    processes.push(record); child.once('close', (exitCode, signal) => Object.assign(record, { closeObserved: true, exitCode, signal }));
    await app.evaluate(() => { Object.defineProperty(globalThis, '__name', { value: Function('value', 'return value'), configurable: true }); });
    await app.context().addInitScript('globalThis.__name ??= value => value');
    const recordError = (error: Error) => { if (!errors.includes(error.message)) errors.push(error.message); };
    app.context().on('weberror', event => recordError(event.error())); main = id === 'workspaces' ? await firstReviewWindow(app, own) : await app.firstWindow(); main.setDefaultTimeout(15000);
    await main.evaluate('globalThis.__name ??= value => value');
    await expect(main.locator('.project-title strong')).toHaveText(expectedProject.name, { timeout: 45_000 });
    await expect(main.locator('.project-title')).toHaveAttribute('title', projectFile);
    for (const error of await main.pageErrors()) recordError(error);
    const handle = await app.browserWindow(main);
    record.mainWindowId = await handle.evaluate(window => { if (window.isMaximized()) window.unmaximize(); window.setContentSize(1440, 900); window.webContents.setBackgroundThrottling(false); return window.id; }).finally(() => handle.dispose());
    await app.evaluate(({ app }, paths) => { app.setPath('temp', paths.temp); app.setPath('crashDumps', paths.dumps); }, { temp, dumps: path.join(profile, 'dumps') });
    const actual = await app.evaluate(({ app }) => ({ packaged: app.isPackaged, profile: app.getPath('userData'), documents: app.getPath('documents'), root: app.getAppPath() }));
    assert.equal(actual.packaged, false); assert.equal(path.relative(actual.root, root), ''); assert.equal(path.relative(profile, actual.profile), '');
    assert.equal(path.relative(path.join(profile, 'documents'), actual.documents), '');
    return { root, output: own, fixtureDirectory, profile, projectFile, project: expectedProject, app, page: main, check, capture, evidence } satisfies ReviewDesktopContext;
  }
  async function close() {
    if (!app) return;
    const record = processes.at(-1)!;
    if (!record.closeObserved) await closeAuthorUiElectron(app, record);
    assert.equal(record.exitCode, 0); assert.equal(record.signal, null); app = undefined;
  }
  try {
    for (const [key, value] of Object.entries(env)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    for (const directory of [path.dirname(projectFile), temp, env.APPDATA!, env.LOCALAPPDATA!, path.join(profile, 'dumps'), path.join(content, 'extensions'), path.join(content, 'templates')]) await fs.mkdir(directory, { recursive: true });
    if (id === 'clipboard') {
      await check('同图及跨工程组件节点复制、明确核对与拒绝', async () => { evidence.clipboard = await verifyReviewClipboard(root, own); });
    } else {
      if (id === 'prefab') addReviewPrefabFixture(project);
      if (id.startsWith('relocate-')) {
        addReviewRelocationFixture(project);
        await new RecentProjects(path.join(profile, 'workspace.json')).remember(projectFile, project.name, project.id);
      }
      if (id === 'workspaces') addReviewWorkspaceFixture(project);
      const saved = await saveProject(projectFile, project);
      if (id === 'recovery-ownership') await seedReviewRecoveryOwnership(projectFile, saved.project);
      const closing = id.startsWith('close-'), context = await launch(closing || id === 'recovery-ownership');
      if (id === 'workspaces') await checkReviewWorkspaces(context);
      else if (id === 'prefab') await checkReviewPrefab(context);
      else if (id === 'text') await check('文本折叠边界单键、主动选区、IME 及选项文案目标读回', async () => {
        evidence.text = await verifyReviewTextSafety(context.page, async () => {
          await context.page.getByRole('button', { name: '保存工程', exact: true }).click(); await expect(context.page.locator('.dirty-dot')).toHaveCount(0);
          return JSON.parse(await fs.readFile(projectFile, 'utf8')) as Project;
        }, capture);
      });
      else if (id === 'relocate-mixed' || id === 'relocate-ui' || id === 'relocate-diverged') await check('重新定位保留可放弃草稿、独立脏状态与最近项目', () => checkReviewRelocation(context, id));
      else if (id === 'relocate-hub') await check('项目窗口发现纯界面草稿差异，选择旧副本后仍可放弃界面修改', () => checkReviewHubRelocation(context));
      else if (id === 'conflict') await check('外部替换后比较、取消、另存、覆盖及确认期间再次改变', () => checkReviewSaveConflict(context));
      else if (id === 'draft-ownership') await checkReviewDraftOwnership(context);
      else if (id === 'recovery-ownership') await checkReviewRecoveryOwnership(context, async replacement => {
        const record = processes.at(-1)!; await expect.poll(() => record.closeObserved).toBe(true); record.normalCloseRequested = true;
        await close(); return launch(false, replacement);
      });
      else if (closing) {
        const record = processes.at(-1)!;
        await check('原生关闭保留最近恢复副本，所属主进程正常退出', () => {
          if (id === 'close-preparation') return checkReviewClosePreparation(context);
          if (id === 'close-after-reply' || id === 'close-final-silent') return checkReviewCloseAfterReply(context, id === 'close-after-reply');
          return checkReviewClose(context, id === 'close-crash');
        });
        await expect.poll(() => record.closeObserved).toBe(true); record.normalCloseRequested = true;
        await close();
        await check('同一隔离 profile 重开，从保留的副本恢复正文', async () => {
          const restored = await launch(false); await openStoryMode(restored.page, 'script');
          await expect(restored.page.getByLabel('第1行对白', { exact: true })).toHaveValue(id === 'close-silent' ? reviewCloseText.silence : reviewCloseText.crash);
          await expect(restored.page.locator('.dirty-dot')).toHaveCount(1); await capture('关闭后重开恢复正文');
        });
      }
    }
    assert.deepEqual(errors, []); report.status = 'passed';
  } catch (error) {
    Object.assign(report, { status: 'failed', phase, error: errorDetail(error) }); console.error(`[${id}] ${phase}`, error);
    if (main && !main.isClosed()) {
      await capture('failure').catch(() => undefined);
      await fs.writeFile(path.join(own, 'failure-accessibility.txt'), await main.locator('body').ariaSnapshot({ timeout: 3000 }).catch(() => '隔离 renderer 已不可用。'));
    }
  } finally {
    try { await close(); if (id === 'workspaces') evidence.network = await checkReviewNetworkExit(own); }
    catch (error) { report.status = 'failed'; report.closeError = errorDetail(error); }
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    try {
      assert.ok(processes.every(record => record.closeObserved), '自有进程未退出，不能清理夹具。');
      const cleanup = await cleanVerificationDirectories(own, ['fixture', 'profile']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []);
      for (const file of cleanup.removed) await assert.rejects(fs.lstat(file), { code: 'ENOENT' });
    } catch (error) { report.status = 'failed'; report.cleanupError = errorDetail(error); }
    await write(path.join(own, 'report.json'), report);
  }
  runs.push({ id, passed: report.status === 'passed', report: id + '/report.json' });
}

let failure = '';
try { for (const id of cases) await run(id); assert.deepEqual(await builds(), before, '验收期间共享开发构建改变。'); }
catch (error) { failure = errorDetail(error); }
const passed = !failure && runs.length === cases.length && runs.every(run => run.passed);
await write(path.join(output, 'report.json'), { status: passed ? 'passed' : 'failed', failure, cases, runs, builds: before });
console.log(path.join(output, 'report.json')); if (!passed) process.exitCode = 1;
