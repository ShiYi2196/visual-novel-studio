import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { projectSchema, type Project } from '../src/core/model';
import { projectGraphs } from '../src/core/project-resources';
import { validateProject } from '../src/core/validate';
import { loadProject, saveProject } from '../src/desktop/project-store';
import type { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { captureAuthorUiPage, closeAuthorUiElectron, errorDetail, launchAuthorUiElectron, readyAuthorUiWindow,
  type AuthorUiFixture, type AuthorUiProcess } from './lib/author-ui-desktop-fixture';
import { createBlueprintNumericSlice1bFixture } from './lib/blueprint-numeric-fixture';
import { plainDirectory, readPlain, samePath } from './lib/game-template-files';
import { expectWorkbenchSaved } from './lib/ui-design-controls';

const artifactFolder = 'blueprint-slice1b-2026-12-08';
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ownedSources = [
  'src/core/blueprints/contracts.ts', 'src/core/blueprints/numeric-registry.ts', 'src/core/blueprint-numeric.ts',
  'src/core/preview-actions.ts', 'src/core/component-transaction-blueprint.ts', 'src/core/game-runtime-dispatch.ts',
  'src/renderer/BlueprintGraphEditor.tsx', 'src/renderer/BlueprintNodeFields.tsx',
  'scripts/lib/blueprint-numeric-fixture.ts', 'scripts/verify-blueprint-slice1b.ts',
];
type Theme = 'codexDark' | 'codexLight';
type HistoryEvidence = { project: Project; revision: number; dirty: boolean };
const inside = (parent: string, candidate: string) => {
  const relative = path.relative(parent, candidate);
  return !!relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};
const json = (file: string, value: unknown) => fs.writeFile(file, JSON.stringify(value, null, 2) + '\n');

const fixture = createBlueprintNumericSlice1bFixture();
assert.ok(samePath(root, await fs.realpath('.')), '请从编辑器工作树启动验收。');
assert.ok(!process.env.VNS_INSTALLED_EXE && !process.env.VNS_DEV_URL, '禁止安装版或 Vite 代替最终开发构建。');
const args = process.argv.slice(2);
assert.ok(!args.length || args.length === 1 && args[0] === '--fixture-only', '仅支持 --fixture-only 或完整串行验收。');
if (args[0] === '--fixture-only') {
  const before = structuredClone(fixture.project);
  const parsed = projectSchema.parse(fixture.project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), [], '数值蓝图夹具应通过工程校验。');
  assert.deepEqual(fixture.project, before, '工程校验不得改写夹具。');
  console.log(JSON.stringify({
    status: 'passed',
    mode: 'fixture-only',
    schemaVersion: fixture.project.schemaVersion,
    flowCases: fixture.rows.length,
    v2Helpers: fixture.v2.helpers.length,
    badDomainHelpers: fixture.v2.badHelpers.length,
  }, null, 2));
} else {
  await runAcceptance();
}

async function runAcceptance() {
  let directory = root;
  for (const name of ['artifacts', artifactFolder]) {
    directory = path.join(directory, name);
    await fs.mkdir(directory).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
    await plainDirectory(directory);
  }
  const output = await fs.mkdtemp(path.join(directory, 'run-'));
  const scratch = path.join(output, 'scratch');
  const projectDirectory = path.join(scratch, 'project');
  const profile = path.join(scratch, 'profile');
  const temp = path.join(scratch, 'temp');
  const content = path.join(scratch, 'content');
  const projectFile = path.join(projectDirectory, 'project.vns.json');
  const isolation = {
    APPDATA: path.join(scratch, 'roaming'), LOCALAPPDATA: path.join(scratch, 'local'),
    TEMP: temp, TMP: temp, TMPDIR: temp, TEMPDIR: temp,
    VNS_TEST_ROOT: projectDirectory, VNS_TEST_TEMP_ROOT: temp, VNS_CONTENT_ROOT: content,
  };
  const keys = new Set([...Object.keys(isolation), ...Object.keys(process.env).filter(key => /^(?:VNS_|ELECTRON_)/i.test(key))]);
  const originalEnvironment = new Map([...keys].map(key => [key, process.env[key]]));
  const processes: AuthorUiProcess[] = [], errors: { source: string; message: string }[] = [];
  const checks: { name: string; milliseconds: number }[] = [], screenshots: Record<string, unknown>[] = [];
  const evidence: Record<string, unknown> = {};
  const report: Record<string, unknown> = {
    status: 'running', checks, errors, processes, screenshots, evidence,
    sourcePolicy: '最终开发构建，使用隔离的合成工程验收编辑器数值蓝图。',
    visualReview: 'pending-manual：必须逐张目检，不以 DOM、截图文件存在或自动断言代替。',
  };
  let app: ElectronApplication | undefined, page: Page | undefined, phase = '建立隔离夹具', desktopLog = '';
  let authorFixture: AuthorUiFixture | undefined, buildIdentity: unknown, sourceIdentity: unknown;
  const currentPage = () => { assert.ok(page && !page.isClosed(), '隔离主窗口已关闭。'); return page; };
  const currentApp = () => { assert.ok(app); return app; };
  const button = (name: string) => currentPage().getByRole('button', { name, exact: true }).filter({ visible: true });
  const canvas = () => currentPage().locator('[aria-label="蓝图节点画布"]:visible');
  const node = (id: string) => canvas().locator(`.react-flow__node[data-id="${id}"]`);

  async function hashes(names: readonly string[]) {
    return Promise.all(names.map(async file => {
      const bytes = await readPlain(root, file);
      return { file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    }));
  }
  async function buildHashes() {
    await plainDirectory(path.join(root, 'dist/assets'));
    const assets = (await fs.readdir(path.join(root, 'dist/assets'))).filter(name => /\.(?:js|css)$/i.test(name)).sort();
    assert.ok(assets.some(name => /^index-.*\.js$/i.test(name)), '没有开发构建入口。');
    return hashes(['dist/index.html', 'dist-desktop/main.cjs', 'dist-desktop/preload.cjs', ...assets.map(name => 'dist/assets/' + name)]);
  }
  async function settle() {
    await currentPage().evaluate(() => new Promise<void>(resolve => {
      void document.fonts.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }));
  }
  async function readHistory(): Promise<HistoryEvidence> {
    return currentPage().evaluate(projectId => {
      type Fiber = { return?: Fiber; memoizedState?: { memoizedState?: unknown; next?: NonNullable<Fiber['memoizedState']> } };
      const element = document.querySelector('.project-title');
      if (!element) throw new Error('找不到工程标题。');
      const key = Object.keys(element).find(key => key.startsWith('__reactFiber$'));
      for (let fiber = key ? (element as unknown as Record<string, Fiber>)[key] : undefined; fiber; fiber = fiber.return) {
        for (let hook = fiber.memoizedState; hook; hook = hook.next) {
          const value = hook.memoizedState as ProjectEditHistory | undefined;
          if (typeof value?.getProject === 'function' && typeof value.commitUi === 'function'
            && typeof value.revision === 'number' && value.getProject().id === projectId) {
            return { project: value.getProject(), revision: value.revision, dirty: value.dirty };
          }
        }
      }
      throw new Error('找不到隔离工程的只读编辑历史。');
    }, fixture.project.id);
  }
  async function save() {
    const beforeSave = await readHistory();
    assert.equal(beforeSave.project.schemaVersion, 49);
    await currentPage().keyboard.press('Control+s');
    await expectWorkbenchSaved(currentPage(), 30_000);
    const loaded = await loadProject(projectFile);
    const parsed = projectSchema.parse(loaded.project);
    assert.equal(parsed.schemaVersion, 49);
    assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
    assert.deepEqual(parsed, (await readHistory()).project);
    return parsed;
  }
  async function check(name: string, action: () => Promise<void>) {
    phase = name; const start = Date.now(); await action(); checks.push({ name, milliseconds: Date.now() - start });
    console.log('通过：' + name);
  }
  async function capture(name: string) {
    assert.ok(authorFixture && !screenshots.some(shot => shot.file === name + '.png'));
    const shot = await captureAuthorUiPage(currentApp(), currentPage(), currentPage(), root, authorFixture);
    await fs.writeFile(path.join(output, name + '.png'), shot.png, { flag: 'wx' });
    screenshots.push({ file: name + '.png', ...shot.evidence });
  }
  async function theme(value: Theme) {
    await button('作品设置').click();
    const dialog = currentPage().getByRole('dialog', { name: '作品设置', exact: true });
    await dialog.getByRole('button', { name: '编辑器外观', exact: true }).click();
    await dialog.getByRole('group', { name: '编辑器配色', exact: true }).getByRole('button', { name: value === 'codexDark' ? /^深色/u : /^浅色/u }).click();
    await expect(currentPage().locator('html')).toHaveAttribute('data-editor-theme', value);
    await dialog.getByRole('button', { name: '关闭作品设置', exact: true }).click();
    await settle();
  }
  async function launch() {
    assert.ok(authorFixture);
    const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
    processes.push(record);
    app = await launchAuthorUiElectron(root, authorFixture, { theme: 'codexDark', width: 1280, height: 720, scale: 1 }, record);
    app.process().stdout?.on('data', chunk => { desktopLog += String(chunk); });
    app.process().stderr?.on('data', chunk => { desktopLog += String(chunk); });
    app.context().on('weberror', event => errors.push({ source: 'renderer', message: event.error().message }));
    app.context().on('console', event => { if (event.type() === 'error') errors.push({ source: event.location().url, message: event.text() }); });
    page = await app.firstWindow();
    await readyAuthorUiWindow(app, page, root, authorFixture, { theme: 'codexDark', width: 1280, height: 720, scale: 1 }, record);
    page.setDefaultTimeout(20_000);
    for (const error of await page.pageErrors()) errors.push({ source: 'startup-renderer', message: error.message });
    for (const message of await page.consoleMessages()) if (message.type() === 'error') errors.push({ source: 'startup-console', message: message.text() });
    await expectWorkbenchSaved(page);
    assert.equal((await readHistory()).dirty, false);
  }
  async function close() {
    if (!app) return;
    await closeAuthorUiElectron(app, processes.at(-1)!);
    assert.ok(processes.at(-1)!.closeObserved, '隔离 Electron 未退出，不能清理。');
    app = undefined; page = undefined;
  }
  async function fit() {
    await button('框选全部节点').click();
    await expect.poll(() => canvas().evaluate(async element => {
      const viewport = element.querySelector('.react-flow__viewport'); if (!viewport) return false;
      const transform = getComputedStyle(viewport).transform;
      for (let frame = 0; frame < 4; frame++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        if (!viewport.isConnected || getComputedStyle(viewport).transform !== transform) return false;
      }
      const outer = element.getBoundingClientRect(), nodes = [...element.querySelectorAll('.react-flow__node')];
      return nodes.length > 0 && nodes.every(item => {
        const box = item.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && box.left >= outer.left - 1 && box.top >= outer.top - 1 && box.right <= outer.right + 1 && box.bottom <= outer.bottom + 1;
      });
    }), { message: '等待画布相机动画与节点测量稳定。', timeout: 12_000 }).toBe(true);
  }
  async function openGeneric() {
    await currentPage().locator('[data-workspace-tab="blueprint"]').click();
    if (await canvas().getAttribute('data-graph-id') !== fixture.graph.id) {
      const selects = currentPage().locator('select:visible'); let found = false;
      for (const select of await selects.all()) {
        const values = await select.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
        const value = values.find(value => value === 'graph:' + fixture.graph.id || value === fixture.graph.id);
        if (value) { await select.selectOption(value); found = true; break; }
      }
      assert.ok(found, '蓝图资源选择器应能选择数值矩阵蓝图。');
    }
    await expect(canvas()).toHaveAttribute('data-graph-id', fixture.graph.id);
    await settle();
  }
  async function openEvents() {
    await currentPage().locator('[data-workspace-tab="ui"]').click();
    await currentPage().getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '事件图', exact: true }).click();
    await currentPage().getByLabel('事件图页面', { exact: true }).selectOption(fixture.page.id);
    await expect(canvas()).toHaveAttribute('data-graph-id', fixture.pageGraph.id);
    await settle();
  }

  try {
    for (const key of keys) delete process.env[key];
    Object.assign(process.env, isolation);
    for (const location of [projectDirectory, profile, path.join(profile, 'temp'), temp, content, path.join(content, 'extensions'), path.join(content, 'templates'), isolation.APPDATA, isolation.LOCALAPPDATA]) {
      await fs.mkdir(location, { recursive: true });
      await plainDirectory(location);
    }
    buildIdentity = await buildHashes();
    sourceIdentity = await hashes(ownedSources);
    report.builds = buildIdentity;
    report.sources = sourceIdentity;

    const initial = (await saveProject(projectFile, fixture.project)).project;
    assert.deepEqual(initial, fixture.project);
    await json(path.join(output, 'initial-project.json'), initial);
    authorFixture = { project: initial, projectFile, fixtureDirectory: projectDirectory, profile, content };

    await launch();

    await check('Electron：通用蓝图搜索并创建取整节点、编辑注册表取整方式、双主题 1280 截图与保存重开', async () => {
      await openGeneric();
      if (await button('展开节点库').isVisible()) await button('展开节点库').click();
      if (await button('展开蓝图属性').isVisible()) await button('展开蓝图属性').click();
      const librarySearch = currentPage().getByLabel('搜索蓝图节点', { exact: true });
      await expect(librarySearch).toBeVisible();
      await librarySearch.fill('取整');
      const roundButton = currentPage().locator('.blueprint-palette .blueprint-library-node', { hasText: '取整（Round）' });
      await expect(roundButton).toBeVisible();
      const before = await readHistory();
      const beforeIds = new Set(projectGraphs(before.project).find(g => g.id === fixture.graph.id)!.nodes.map(n => n.id));
      await roundButton.click();
      await expect.poll(async () => (await readHistory()).revision).toBe(before.revision + 1);
      const afterAdd = await readHistory();
      const added = projectGraphs(afterAdd.project).find(g => g.id === fixture.graph.id)!.nodes.find(n => !beforeIds.has(n.id));
      assert.ok(added && added.type === 'round', '应从节点库创建取整节点。');
      assert.equal(added.properties.mode, 'nearest');
      if (await button('展开蓝图属性').isVisible()) await button('展开蓝图属性').click();
      const modeSelect = currentPage().locator('.blueprint-properties select[aria-label$="取整方式"]:visible');
      await expect(modeSelect).toBeVisible();
      const options = await modeSelect.locator('option').evaluateAll(items => items.map(item => (item as HTMLOptionElement).value));
      assert.deepEqual(options.filter(Boolean), ['nearest', 'floor', 'ceil', 'truncate']);
      await modeSelect.selectOption('floor');
      await expect(modeSelect).toHaveValue('floor');
      await settle();
      await capture('generic-numeric-codexDark-1280');
      await theme('codexLight');
      await capture('generic-numeric-codexLight-1280');
      await theme('codexDark');
      const saved = await save();
      const persisted = projectGraphs(saved).find(g => g.id === fixture.graph.id)!.nodes.find(n => n.id === added.id);
      assert.equal(persisted?.properties.mode, 'floor', 'Ctrl+S 保存后取整方式应落盘。');
      await close();
      authorFixture!.project = saved;
      await launch();
      await openGeneric();
      const reopened = projectGraphs((await readHistory()).project).find(g => g.id === fixture.graph.id)!.nodes.find(n => n.id === added.id);
      assert.equal(reopened?.properties.mode, 'floor', '重开隔离工程后注册表驱动的取整方式应保持一致。');
    });

    await check('Electron：页面事件图 199px 窄检视器下数值节点字段双主题可读且无横向溢出', async () => {
      await openEvents();
      await fit();
      await node(fixture.pageRound.id).locator('.graph-node-title').click();
      if (await button('展开事件图属性栏').isVisible()) await button('展开事件图属性栏').click();
      const separator = currentPage().getByRole('separator', { name: '调整事件图属性栏宽度', exact: true });
      await expect(separator).toBeVisible();
      await separator.press('Home');
      await expect(separator).toHaveAttribute('aria-valuenow', '199');
      const details = currentPage().locator('.ui-event-details:visible');
      for (const value of ['codexDark', 'codexLight'] as const) {
        await theme(value);
        const modeSelect = details.locator('select[aria-label$="取整方式"]:visible');
        await expect(modeSelect).toBeVisible();
        await modeSelect.scrollIntoViewIfNeeded();
        const geometry = await details.evaluate(element => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }));
        assert.equal(geometry.width, 199);
        assert.equal(geometry.scrollWidth, geometry.width);
        const inlineLabels = details.locator('.blueprint-inline-field > span');
        assert.ok(await inlineLabels.count() >= 1);
        for (const label of await inlineLabels.all()) {
          const box = await label.evaluate(element => ({ clientWidth: element.clientWidth, scrollWidth: element.scrollWidth }));
          assert.ok(box.scrollWidth <= box.clientWidth + 1, '199px 窄栏下数值节点标签不能截断。');
        }
        await capture('events-numeric-' + value + '-199');
      }
      // Verify selectFields editing, save and reopen on the page event mount as well.
      const pageModeSelect = details.locator('select[aria-label$="取整方式"]:visible');
      const pageOptions = await pageModeSelect.locator('option').evaluateAll(items => items.map(item => (item as HTMLOptionElement).value));
      assert.deepEqual(pageOptions.filter(Boolean), ['nearest', 'floor', 'ceil', 'truncate']);
      const beforePageEdit = await readHistory();
      await pageModeSelect.selectOption('ceil');
      await expect.poll(async () => (await readHistory()).revision).toBe(beforePageEdit.revision + 1);
      const savedPage = await save();
      const persistedPageRound = projectGraphs(savedPage).find(g => g.id === fixture.pageGraph.id)!.nodes.find(n => n.id === fixture.pageRound.id);
      assert.equal(persistedPageRound?.properties.mode, 'ceil', '页面事件图保存后取整方式应落盘。');
      await theme('codexDark');
      await close();
      authorFixture!.project = savedPage;
      await launch();
      await openEvents();
      const reopenedPageRound = projectGraphs((await readHistory()).project).find(g => g.id === fixture.pageGraph.id)!.nodes.find(n => n.id === fixture.pageRound.id);
      assert.equal(reopenedPageRound?.properties.mode, 'ceil', '重开后页面事件图取整方式应保持一致。');
      await close();
    });

    assert.deepEqual(errors, [], '本轮不接受任何控制台或渲染错误。');
    assert.deepEqual(await buildHashes(), buildIdentity, '验收期间开发构建发生变化。');
    assert.deepEqual(await hashes(ownedSources), sourceIdentity, '验收期间冻结源码发生变化。');
    report.status = 'passed-automated';
  } catch (error) {
    Object.assign(report, { status: 'failed', phase, error: errorDetail(error) });
    process.exitCode = 1;
    console.error(error);
    if (app && page && !page.isClosed() && authorFixture) {
      await capture('failure').catch(err => { report.failureCapture = errorDetail(err); });
      await fs.writeFile(path.join(output, 'failure-accessibility.txt'), await page.locator('body').ariaSnapshot({ timeout: 3000 }).catch(err => String(err)));
    }
  } finally {
    try {
      await close();
      assert.ok(processes.every(record => record.closeObserved && record.normalCloseRequested && !record.fallback && record.exitCode === 0 && record.signal === null));
    } catch (error) {
      report.closeError = errorDetail(error);
      report.status = 'failed';
      process.exitCode = 1;
    }
    for (const [key, value] of originalEnvironment) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await fs.writeFile(path.join(output, 'desktop.log'), desktopLog);
    await json(path.join(output, 'cleanup-plan.json'), {
      target: scratch, output, ownProcesses: processes,
      policy: '只删除本轮精确 scratch；单一 shell；全树无重解析点、无占用；一次尝试，拒绝即停止，不换工具。',
    });
    try {
      assert.ok(!app && processes.every(record => record.closeObserved), '隔离进程未关闭，禁止清理。');
      report.cleanup = await cleanOwnScratch(output, scratch);
    } catch (error) {
      report.cleanup = { status: 'retained', path: scratch, error: errorDetail(error) };
      report.status = 'failed';
      process.exitCode = 1;
    }
    if (errors.length) { report.status = 'failed'; process.exitCode = 1; }
    await json(path.join(output, 'report.json'), report);
    console.log(path.join(output, 'report.json'));
  }
}

/** 严格限定这一次 mkdtemp 的 scratch。绝不使用可重试的 fs.rm 助手。 */
async function cleanOwnScratch(output: string, scratch: string) {
  assert.equal(process.platform, 'win32');
  assert.ok(inside(path.join(root, 'artifacts', artifactFolder), output) && /^run-[a-zA-Z0-9_-]+$/.test(path.basename(output)));
  assert.equal(scratch, path.join(output, 'scratch'));
  const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
  const command = [
    "$ErrorActionPreference = 'Stop'",
    `$output = ${quote(output)}; $target = ${quote(scratch)}`,
    "if ([IO.Path]::GetFullPath($target) -cne [IO.Path]::Combine($output, 'scratch')) { throw '精确清理范围不符' }",
    `$repository = ${quote(root)}; $ancestor = $target; while ($ancestor -and $ancestor.Length -ge $repository.Length) { $check = Get-Item -LiteralPath $ancestor -Force; if ($check.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw ('拒绝路径重解析点：' + $ancestor) }; if ($ancestor -ceq $repository) { break }; $ancestor = [IO.Path]::GetDirectoryName($ancestor) }; if ($ancestor -cne $repository) { throw '清理目标未落在本仓库内' }`,
    "$root = Get-Item -LiteralPath $output -Force; $item = Get-Item -LiteralPath $target -Force",
    "if (-not $item.PSIsContainer -or ($root.Attributes -band [IO.FileAttributes]::ReparsePoint) -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw '拒绝重解析点或非目录' }",
    "$stack = New-Object 'System.Collections.Generic.Stack[string]'; $stack.Push($target); $files = New-Object 'System.Collections.Generic.List[string]'",
    "while ($stack.Count -gt 0) { $directory = $stack.Pop(); foreach ($child in Get-ChildItem -LiteralPath $directory -Force) { if ($child.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw ('拒绝子重解析点：' + $child.FullName) }; if ($child.PSIsContainer) { $stack.Push($child.FullName) } else { $files.Add($child.FullName) } } }",
    "$busy = @(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.IndexOf($target, [StringComparison]::OrdinalIgnoreCase) -ge 0 })",
    "if ($busy.Count -gt 0) { throw ('本轮路径仍有进程占用：' + (($busy | Select-Object -ExpandProperty ProcessId) -join ',')) }",
    "foreach ($file in $files) { $handle = [IO.File]::Open($file, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None); $handle.Dispose() }",
    "Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction Stop",
    "Write-Output '本轮精确 scratch 已删除。'",
  ].join('; ');
  const executable = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const result = await new Promise<{ code: number | null; log: string }>((resolve, reject) => {
    const child = spawn(executable, ['-NoProfile', '-NonInteractive', '-Command', command], { cwd: root, windowsHide: true });
    let log = '';
    child.stdout.on('data', chunk => { log += String(chunk); });
    child.stderr.on('data', chunk => { log += String(chunk); });
    child.once('error', reject);
    child.once('close', code => resolve({ code, log }));
  });
  await fs.writeFile(path.join(output, 'cleanup.log'), result.log);
  if (result.code !== 0) throw new Error('精确清理失败；立即停止且不重试。\n' + result.log);
  return { status: 'removed', path: scratch, code: result.code };
}
