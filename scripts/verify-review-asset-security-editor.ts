import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { captureAuthorUiPage, closeAuthorUiElectron, errorDetail, launchAuthorUiElectron, readyAuthorUiWindow, saveAuthorUiFixture, type AuthorUiFixture, type AuthorUiProcess, type AuthorUiWindow } from './lib/author-ui-desktop-fixture';
import { checkReviewAssetSecurity, prepareReviewCodeAsset, type ReviewAssetProbe } from './lib/review-asset-security';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
assert.equal(path.relative(root, await fs.realpath('.')), '', '从编辑器目录启动。');
assert.equal(process.platform, 'win32');
assert.ok(!process.env.VNS_INSTALLED_EXE, '仅支持隔离的开发版 Electron。');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:\\Tools\\renpy-8.5.3-sdk');
assert.match(sdk, /^[a-z]:\\/i, '验收使用本机 SDK。');
const display: AuthorUiWindow = { theme: 'codexLight', width: 1440, height: 900, scale: 1 };
let parent = root;
for (const segment of ['artifacts', 'code-review-fixes-2026-11-29', 'asset-security']) {
  parent = path.join(parent, segment);
  await fs.mkdir(parent).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
  assert.equal(path.relative(parent, await fs.realpath(parent)), '', '证据目录不能经过链接。');
}
const output = await fs.mkdtemp(path.join(parent, 'run-'));
assert.equal(path.relative(output, await fs.realpath(output)), '');
const profile = path.join(output, 'profile');
const isolated = { VNS_RENPY_SDK: sdk, APPDATA: path.join(profile, 'appdata'), LOCALAPPDATA: path.join(profile, 'localappdata') };
const previous = Object.fromEntries(Object.keys(isolated).map(key => [key, process.env[key]]));
const checks: { name: string; milliseconds: number }[] = [], screenshots: string[] = [], errors: string[] = [];
const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
const evidence: Record<string, unknown> = {};
const report: Record<string, unknown> = { status: 'running', sdk, process: record, checks, screenshots, errors, evidence };
let phase = '准备隔离工程', fixture: AuthorUiFixture | undefined, app: ElectronApplication | undefined, page: Page | undefined;
let probe: ReviewAssetProbe | undefined;

async function builtFiles() {
  const names = ['dist/index.html', 'dist-desktop/main.cjs', 'dist-desktop/preload.cjs',
    ...(await fs.readdir(path.join(root, 'dist/assets'))).filter(name => /\.(js|css)$/.test(name)).map(name => 'dist/assets/' + name)];
  return Promise.all(names.sort().map(async file => {
    const bytes = await fs.readFile(path.join(root, file));
    return { file, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }));
}

async function capture(name: string) {
  assert.ok(app && page && fixture && !/[\\/<>:"|?*]/.test(name));
  const { png } = await captureAuthorUiPage(app, page, page, root, fixture);
  await fs.writeFile(path.join(output, name + '.png'), png);
  screenshots.push(name + '.png');
}

try {
  const builds = await builtFiles(); report.builds = builds;
  Object.assign(process.env, isolated);
  await Promise.all([isolated.APPDATA, isolated.LOCALAPPDATA].map(directory => fs.mkdir(directory, { recursive: true })));
  let source = '';
  const prepared = fixture = await saveAuthorUiFixture(output, '素材安全', async ({ project, fixtureDirectory }) => {
    project.resourceSettings!.syncFolders = false;
    source = await prepareReviewCodeAsset(project, fixtureDirectory);
  });
  phase = '启动隔离开发版 Electron';
  const application = app = await launchAuthorUiElectron(root, prepared, display, record);
  await application.evaluate(() => { Object.defineProperty(globalThis, '__name', { value: Function('value', 'return value'), configurable: true }); });
  application.context().on('weberror', event => errors.push(event.error().message));
  const main = page = await application.firstWindow();
  report.desktop = await readyAuthorUiWindow(application, main, root, prepared, display, record);
  const actualSdk = await main.evaluate(async () => (await window.studio!.environment()).sdkPath);
  assert.ok(actualSdk); assert.equal(path.relative(actualSdk, sdk), '');
  await checkReviewAssetSecurity({ root, output, fixtureDirectory: prepared.fixtureDirectory, profile, projectFile: prepared.projectFile, project: prepared.project, app: application, page: main, capture, evidence,
    async check(name, run) { phase = name; const start = Date.now(); await run(); checks.push({ name, milliseconds: Date.now() - start }); console.log(name); },
  }, source, read => { probe = read; });
  assert.deepEqual(errors, []);
  assert.deepEqual(await builtFiles(), builds, '验收期间开发构建改变。');
  report.status = 'passed';
} catch (error) {
  Object.assign(report, { status: 'failed', phase, error: errorDetail(error) }); console.error(phase, error);
  if (page && !page.isClosed()) await capture('failure').catch(() => undefined);
} finally {
  let childrenStopped = !probe;
  if (app) {
    try {
      if (page && !page.isClosed()) await page.evaluate(() => window.studio?.controlPreview?.('stop'));
      if (probe) {
        await expect.poll(async () => (await probe!()).renpy.every(run => run.closed)).toBe(true);
        evidence.io = await probe(); childrenStopped = true;
      }
    } catch (error) { Object.assign(report, { status: 'failed', childCloseError: errorDetail(error) }); }
    try { await closeAuthorUiElectron(app, record); }
    catch (error) { Object.assign(report, { status: 'failed', closeError: errorDetail(error) }); }
  }
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try {
    assert.ok(childrenStopped && (!app || record.closeObserved) && (!record.pid || record.closeObserved), '自有进程未确认退出，不清理夹具。');
    const cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']); report.cleanup = cleanup;
    assert.deepEqual(cleanup.errors, []);
    for (const target of [...cleanup.removed, ...cleanup.absent]) await assert.rejects(fs.lstat(target), { code: 'ENOENT' });
  } catch (error) { Object.assign(report, { status: 'failed', cleanupError: errorDetail(error) }); }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(path.join(output, 'report.json'));
  if (report.status !== 'passed') process.exitCode = 1;
}
