import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { captureAuthorUiPage, closeAuthorUiElectron, createAuthorUiRun, errorDetail, launchAuthorUiElectron, measureAuthorUiViewport, readyAuthorUiWindow, saveAuthorUiFixture, type AuthorUiFixture, type AuthorUiPrepare, type AuthorUiProcess, type AuthorUiShot, type AuthorUiSuite, type AuthorUiTheme, type AuthorUiWindow } from './lib/author-ui-desktop-fixture';
import { cleanVerificationDirectories, type VerificationCleanup } from './lib/verification-cleanup';

const modules = {
  story: [() => import('./lib/author-ui-story'), 'verifyStoryUi', '剧本'],
  graph: [() => import('./lib/author-ui-graph'), 'verifyGraphUi', '流程图与蓝图'],
  timeline: [() => import('./lib/author-ui-timeline'), 'verifyTimelineUi', '演出时间轴'],
  resources: [() => import('./lib/author-ui-resources'), 'verifyResourceUi', '资源'],
  package: [() => import('./lib/author-ui-package-preview'), 'verifyPackageUi', '本机素材包预览'],
  tools: [() => import('./lib/author-ui-tools'), 'verifyToolsUi', '高级工具'],
  libraries: [() => import('./lib/author-ui-libraries'), 'verifyLibrariesUi', '角色与参数库'],
  dock: [() => import('./lib/author-ui-dock'), 'verifyDockUi', '面板停靠'],
  shell: [() => import('./lib/author-ui-shell'), 'verifyShellUi', '桌面外壳'],
  skin: [() => import('./lib/author-ui-skin'), 'verifySkinUi', '编辑器与作者皮肤'],
} as const;
type SuiteName = keyof typeof modules | 'public';
const themes: readonly string[] = ['codexDark', 'codexLight'];
const publicTabs = { script: '.story-author-editor, .story-flow-editor', flowchart: '.unified-flow-workspace', blueprint: '.performance-workspace', ui: '.ui-workspace', assets: '.content-workspace', characters: '.character-library', variables: '.parameter-sets-workspace' };
const profiles = {
  standard: { theme: 'codexDark', width: 1440, height: 900, scale: 1 },
  compact: { theme: 'codexLight', width: 1280, height: 800, scale: 1 },
  scaled: { theme: 'codexLight', width: 1100, height: 720, scale: 1.25 },
} satisfies Record<string, AuthorUiWindow>;
type ProfileName = keyof typeof profiles;
type Case = { suite: SuiteName; profile: ProfileName; display: AuthorUiWindow };
type ShotEvidence = Awaited<ReturnType<typeof captureAuthorUiPage>>['evidence'] & { name: string; file: string };
type CaseReport = {
  case: Case;
  status: 'running' | 'passed' | 'failed';
  elapsedMs?: number;
  process: AuthorUiProcess;
  project?: { id: string; name: string; path: string };
  application?: Awaited<ReturnType<typeof readyAuthorUiWindow>>;
  initialViewport?: Awaited<ReturnType<typeof measureAuthorUiViewport>>;
  screenshots: ShotEvidence[];
  pageErrors: Record<string, string[]>;
  errors: string[];
  cleanup?: VerificationCleanup;
};

function selection(args: string[]) {
  const requestedSuites = new Set<SuiteName>();
  const requestedProfiles = new Set<ProfileName>();
  const overrides: Partial<AuthorUiWindow> = {};
  for (let index = 0; index < args.length; index++) {
    const [option, inline] = args[index].split('=', 2);
    const value = inline ?? args[++index];
    assert.ok(value && !value.startsWith('--'), `${option} 需要参数。`);
    switch (option) {
      case '--suite':
        for (const item of value.split(',')) {
          assert.ok(item === 'public' || Object.hasOwn(modules, item), `未识别的分组：${item}`);
          requestedSuites.add(item as SuiteName);
        }
        break;
      case '--profile':
        for (const item of value.split(',')) {
          assert.ok(Object.hasOwn(profiles, item), `未识别的窗口组合：${item}`);
          requestedProfiles.add(item as ProfileName);
        }
        break;
      case '--theme':
        assert.ok(themes.includes(value), `未识别的配色：${value}`);
        overrides.theme = value as AuthorUiTheme;
        break;
      case '--width':
      case '--height': {
        const axis = option === '--width' ? 'width' : 'height';
        const minimum = axis === 'width' ? 1024 : 680;
        const number = Number(value);
        assert.ok(Number.isInteger(number) && number >= minimum && number <= 2560, `${option} 必须是 ${minimum} 到 2560 的整数。`);
        overrides[axis] = number;
        break;
      }
      case '--scale': {
        const scale = Number(value);
        assert.ok(Number.isFinite(scale) && scale >= 1 && scale <= 2, '--scale 必须在 1 到 2 之间。');
        overrides.scale = scale;
        break;
      }
      default: throw new Error(`未识别的参数：${option}`);
    }
  }
  const suites: SuiteName[] = requestedSuites.size ? [...requestedSuites] : [...(Object.keys(modules) as Exclude<SuiteName, 'public'>[]).filter(name => name !== 'package'), 'public'];
  return suites.flatMap(suite => (requestedProfiles.size ? [...requestedProfiles] : suite === 'public' ? ['standard', 'compact', 'scaled'] as const : ['standard'] as const).map(profile => ({ suite, profile, display: { ...profiles[profile], ...overrides } })));
}

async function identity(root: string) {
  const html = 'dist/index.html';
  const entries = await fs.readFile(path.join(root, html), 'utf8');
  const browserAssets = [...entries.matchAll(/\b(?:src|href)=["'](?:\.\/|\/)?(assets\/[a-z0-9_.-]+\.(?:js|css))["']/gi)].map(match => `dist/${match[1]}`);
  assert.ok(browserAssets.some(file => file.endsWith('.js')) && browserAssets.some(file => file.endsWith('.css')), '必须先统一构建开发版。');
  return Object.fromEntries(await Promise.all([html, ...new Set(browserAssets), 'dist-desktop/main.cjs', 'dist-desktop/preload.cjs'].map(async file => [file, createHash('sha256').update(await fs.readFile(path.join(root, file))).digest('hex')])));
}

async function verifyPublic(page: Page, shot: AuthorUiShot) {
  const navigation = page.getByRole('navigation', { name: '工作区', exact: true });
  await expect(navigation).toBeVisible();
  for (const [id, selector] of Object.entries(publicTabs)) {
    const tab = navigation.locator(`[data-workspace-tab="${id}"]`);
    await tab.click();
    await expect(tab).toHaveClass(/\bactive\b/);
    const pane = page.locator('.workspace-editor').locator(selector);
    await expect(pane).toBeVisible();
    await expect.poll(() => pane.evaluate(element => {
      const box = element.getBoundingClientRect();
      return Math.min(box.right, innerWidth) - Math.max(box.left, 0) > 0 && Math.min(box.bottom, innerHeight) - Math.max(box.top, 0) > 0;
    })).toBe(true);
    await shot(`工作区-${id}`);
  }
  await page.getByRole('button', { name: '作品设置', exact: true }).click();
  const settings = page.getByRole('dialog', { name: '作品设置', exact: true });
  await expect(settings).toBeVisible();
  await settings.getByRole('button', { name: '编辑器外观', exact: true }).click();
  const picker = settings.getByRole('group', { name: '编辑器配色', exact: true });
  await expect(picker.locator('.editor-theme-card strong')).toHaveText(['深色', '浅色']);
  await expect(picker.getByRole('button', { pressed: true })).toHaveCount(1);
  await expect(settings.getByRole('button', { name: '关闭作品设置', exact: true })).toBeVisible();
  await shot('作品设置-编辑器外观');
}

async function loadSuite(name: SuiteName): Promise<{ title: string; verify: AuthorUiSuite; prepare?: AuthorUiPrepare }> {
  if (name === 'public') return { title: '公共工作区和作品设置', verify: verifyPublic };
  const [load, entry, title] = modules[name];
  const module: Record<string, unknown> = await load();
  const verify = module[entry];
  assert.equal(typeof verify, 'function', `缺少分组验收入口：${entry}`);
  const key = `${entry.replace(/^verify/, '').replace(/Ui$/, '')}UiFixture`;
  const prepare = module[`prepare${key}`] ?? module.prepareAuthorUiFixture;
  if (prepare !== undefined) assert.equal(typeof prepare, 'function');
  const seed = module[`seed${key}`];
  if (seed !== undefined) assert.equal(typeof seed, 'function');
  return { title, verify: verify as AuthorUiSuite, prepare: prepare !== undefined ? prepare as AuthorUiPrepare : typeof seed === 'function' ? fixture => seed(fixture.project, fixture) : undefined };
}

const blankProcess = (): AuthorUiProcess => ({ normalCloseRequested: false, closeObserved: false, fallback: false });

async function runCase(root: string, output: string, result: CaseReport) {
  const test = result.case;
  const startedAt = Date.now();
  const directory = path.join(output, `${test.suite}-${test.profile}`);
  let app: ElectronApplication | undefined;
  let main: Page | undefined;
  let fixture: AuthorUiFixture | undefined;
  let attemptedLaunch = false;
  let snapshotCount = 0;
  const errorMessages = new Map<string, Set<string>>();
  const addPageError = (page: Page | null, error: Error) => {
    const key = page?.url() || '(未知渲染页)';
    let messages = errorMessages.get(key);
    if (!messages) errorMessages.set(key, messages = new Set());
    messages.add(error.message);
  };
  const shot: AuthorUiShot = async (name, page = main) => {
    assert.ok(app && main && page && fixture);
    const { png, evidence } = await captureAuthorUiPage(app, page, main, root, fixture);
    const slug = name.normalize('NFKC').replace(/[^_\p{L}\p{N}-]+/gu, '-').slice(0, 80);
    const filename = `${String(++snapshotCount).padStart(2, '0')}-${slug || 'screenshot'}.png`;
    const file = path.join(directory, filename);
    await fs.writeFile(file, png, { flag: 'wx' });
    result.screenshots.push({ name, file: path.relative(output, file).split(path.sep).join('/'), ...evidence });
  };
  try {
    await fs.mkdir(directory);
    const suite = await loadSuite(test.suite);
    fixture = await saveAuthorUiFixture(directory, suite.title, suite.prepare);
    result.project = { id: fixture.project.id, name: fixture.project.name, path: fixture.projectFile };
    attemptedLaunch = true;
    app = await launchAuthorUiElectron(root, fixture, test.display, result.process);
    app.context().on('weberror', event => addPageError(event.page(), event.error()));
    main = await app.firstWindow({ timeout: 30_000 });
    for (const error of await main.pageErrors()) addPageError(main, error);
    result.application = await readyAuthorUiWindow(app, main, root, fixture, test.display, result.process);
    result.initialViewport = await measureAuthorUiViewport(app, main);
    await suite.verify(main, shot, { ...fixture, app });
    if (!result.screenshots.length) await shot('验收完成');
  } catch (error) {
    result.errors.push(errorDetail(error));
    if (app && main && fixture && !main.isClosed()) {
      await shot('失败现场').catch(cause => result.errors.push(`捕获失败现场：${errorDetail(cause)}`));
    }
  } finally {
    if (app) {
      try { await closeAuthorUiElectron(app, result.process); }
      catch (error) { result.errors.push(`退出 Electron：${errorDetail(error)}`); }
    }
    if (!attemptedLaunch || result.process.closeObserved) {
      try {
        result.cleanup = await cleanVerificationDirectories(directory, ['fixture', 'profile']);
        result.errors.push(...result.cleanup.errors.map(error => `清理 ${error.path}：${error.error}`));
      } catch (error) { result.errors.push(`清理隔离目录：${errorDetail(error)}`); }
    } else result.errors.push('未观察到验收进程 close 事件，保留该组隔离目录；不继续启动下一组。');
    result.pageErrors = Object.fromEntries([...errorMessages].map(([url, errors]) => [url, [...errors]]));
    result.status = result.errors.length || errorMessages.size ? 'failed' : 'passed';
    result.elapsedMs = Date.now() - startedAt;
  }
  return !attemptedLaunch || result.process.closeObserved;
}

async function main() {
  if (process.argv.includes('--help')) {
    console.log('用法：corepack pnpm exec tsx scripts/verify-author-ui-editor.ts [--suite story,graph,timeline,resources,tools,libraries,dock,shell,skin,public] [--profile standard,compact,scaled] [--theme codexDark|codexLight] [--width N] [--height N] [--scale N]；本机已取得的素材包可设置 VNS_HUNGRY_LAMB_EXTENSION 后另选 --suite package。');
    return;
  }
  const cases = selection(process.argv.slice(2));
  const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
  const build = await identity(root);
  const output = await createAuthorUiRun(root);
  const report = { mode: '真实 Electron 开发版' as const, scaleMethod: 'Electron --force-device-scale-factor，与 Windows 物理显示设置无关', status: 'running' as 'running' | 'passed' | 'failed', build, planned: cases, results: [] as CaseReport[] };
  const reportFile = path.join(output, 'report.json');
  const writeReport = () => fs.writeFile(reportFile, JSON.stringify(report, null, 2) + '\n');
  await writeReport();
  for (const test of cases) {
    const result: CaseReport = { case: test, status: 'running', process: blankProcess(), screenshots: [], pageErrors: {}, errors: [] };
    report.results.push(result);
    await writeReport();
    console.log(`开始：${test.suite}/${test.profile} (${test.display.theme}, ${test.display.width}×${test.display.height}, ${test.display.scale}×)`);
    const closed = await runCase(root, output, result);
    await writeReport();
    console.log(`${result.status === 'passed' ? '通过' : '失败'}：${test.suite}/${test.profile} · ${result.screenshots.length} 张截图`);
    if (!closed) break;
  }
  report.status = report.results.length === cases.length && report.results.every(result => result.status === 'passed') ? 'passed' : 'failed';
  await writeReport();
  console.log(`验收报告：${reportFile}`);
  if (report.status === 'failed') process.exitCode = 1;
}

await main();
