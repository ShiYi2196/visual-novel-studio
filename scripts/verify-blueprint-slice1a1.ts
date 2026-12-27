import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { addGameFlowStep } from '../src/core/game-flow-graph';
import { createProject, projectSchema, type BlueprintGraph, type Project } from '../src/core/model';
import { projectGraphs } from '../src/core/project-resources';
import { addTimelineComponent } from '../src/core/timeline-component';
import { createUiEventGraph } from '../src/core/ui-logic';
import { validateProject } from '../src/core/validate';
import { mergeBlueprintDebugPacket, parseBlueprintDebugPacket, type BlueprintDebugSnapshot } from '../src/core/blueprint-debug';
import type { RuntimeEvent } from '../src/core/bridge';
import { loadProject, saveProject } from '../src/desktop/project-store';
import type { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { captureAuthorUiPage, closeAuthorUiElectron, errorDetail, launchAuthorUiElectron, readyAuthorUiWindow,
  type AuthorUiFixture, type AuthorUiProcess } from './lib/author-ui-desktop-fixture';
import { controlAppearance } from './lib/control-appearance';
import { plainDirectory, readPlain, samePath } from './lib/game-template-files';
import { assertPopoverItemsReachable } from './lib/popover-acceptance';
import { expectWorkbenchSaved } from './lib/ui-design-controls';

/** 最终开发构建专用。--fixture-only 只验证合成夹具，不启动应用、不写文件。
 * 不调用全仓构建；与构建串行运行。所有输入只由正常 UI、已公开 studio bridge 或预先保存的合成夹具提供。
 * React history 仅作只读取证，绝不直接提交、改 React 状态或合成调试包。
 */
const artifactFolder = 'blueprint-slice1a1-2026-12-08';
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const ownedSources = [
  'src/core/blueprint-align.ts', 'src/core/blueprint-duplicate.ts', 'src/core/blueprint-debug-overlay.ts',
  'src/renderer/blueprint-chord-shortcuts.ts', 'src/renderer/BlueprintAlignMenu.tsx', 'src/renderer/BlueprintDebugContext.ts',
  'src/renderer/blueprint-debug-canvas.css', 'src/renderer/useBlueprintCanvasCommands.ts', 'src/renderer/App.tsx',
  'src/renderer/BlueprintDebugPanel.tsx', 'src/renderer/blueprint-view.ts', 'src/renderer/BlueprintGraphNode.tsx',
  'src/renderer/BlueprintGraphEditor.tsx', 'src/renderer/blueprint-nodes.css', 'scripts/verify-blueprint-slice1a1.ts',
];
type Theme = 'codexDark' | 'codexLight';
type HistoryEvidence = { project: Project; revision: number; dirty: boolean };
type ProbeWindow = Window & { slice1a1RuntimeEvents?: RuntimeEvent[] };
const inside = (parent: string, candidate: string) => {
  const relative = path.relative(parent, candidate);
  return !!relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};
const json = (file: string, value: unknown) => fs.writeFile(file, JSON.stringify(value, null, 2) + '\n');

function fixtureProject() {
  const project = createProject('蓝图高频操作与真证调试验收');
  project.width = 1280; project.height = 720;
  project.variables.push({ id: 'slice_counter', name: '验收计数', type: 'number', initial: 0, persistent: false });
  const ordinary = createBlueprintGraph('function', '画布编排与原生暂停'); ordinary.id = 'slice_ordinary';
  project.blueprints.push(ordinary);
  project.ui.customPages.push(
    { id: 'slice_page', name: '画布验收页面', modal: false, components: [] },
    { id: 'slice_empty', name: '未落盘空事件页面', modal: false, components: [] },
  );
  const ui = createUiEventGraph(project, 'slice_page', '页面编排验收'); ui.id = 'slice_ui';
  const populate = (graph: BlueprintGraph, prefix: string) => {
    Object.assign(graph.nodes[0], { id: prefix + '_entry', x: -340, y: 120 });
    const first = { ...blueprintNodeDefaults('setVariable'), id: prefix + '_first', name: '首次写入', x: 0, y: 0 };
    const second = { ...blueprintNodeDefaults('setVariable'), id: prefix + '_second', name: '第二次写入', x: 390, y: 180 };
    const finish = { ...blueprintNodeDefaults('return'), id: prefix + '_finish', name: '暂停与返回', x: 1040, y: 50 };
    first.properties = { ...first.properties, variableId: 'slice_counter', value: 1 };
    second.properties = { ...second.properties, variableId: 'slice_counter', value: 2 };
    const data = { ...blueprintNodeDefaults('literal'), id: prefix + '_data', name: '纯数据断点反例', x: 390, y: 520 };
    graph.nodes.push(first, second, finish, data);
    connectBlueprintPins(graph, graph.nodes[0].id, 'exec', first.id, 'exec_in');
    connectBlueprintPins(graph, first.id, 'exec_out', second.id, 'exec_in');
    connectBlueprintPins(graph, second.id, 'exec_out', finish.id, 'exec_in');
    return { graph, first, second, finish, data, ids: [first.id, second.id, finish.id] };
  };
  const generic = populate(ordinary, 'generic'), events = populate(ui, 'page');
  const timeline = addTimelineComponent(project, ui.id, events.finish.id, { x: 1000, y: 520 });
  timeline.node.name = '隐藏画布反例时间轴';
  addGameFlowStep(project, 'beforeTitle', { kind: 'blueprint', graphId: ordinary.id });
  synchronizeBlueprintSignatures(project);
  // saveProject 的当前契约会建立资源分类目录；夹具先通过同一纯数据步骤，不能把保存补齐误报为产品改写。
  ensureAssetAssignments(project);
  project.schemaVersion = 49;
  projectSchema.parse(project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), [], '实机夹具必须通过真实诊断。');
  return { project, generic, events, timeline };
}
const fixture = fixtureProject();
assert.ok(samePath(root, await fs.realpath('.')), '请从编辑器工作树启动验收。');
assert.ok(!process.env.VNS_INSTALLED_EXE && !process.env.VNS_DEV_URL, '禁止安装版或 Vite 代替最终开发构建。');
const args = process.argv.slice(2);
assert.ok(!args.length || args.length === 1 && args[0] === '--fixture-only', '仅支持 --fixture-only 或完整串行验收。');
if (args[0] === '--fixture-only') {
  console.log(JSON.stringify({ status: 'passed', mode: 'fixture-only', schemaVersion: fixture.project.schemaVersion,
    graphs: projectGraphs(fixture.project).map(graph => ({ id: graph.id, nodes: graph.nodes.length, links: graph.links.length })) }, null, 2));
} else {
  await runAcceptance();
}

async function runAcceptance() {
  // 只创建/核对本轮精确目录；从不枚举 artifacts、resources、work 的其他内容。
  let directory = root;
  for (const name of ['artifacts', artifactFolder]) {
    directory = path.join(directory, name);
    await fs.mkdir(directory).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
    await plainDirectory(directory);
  }
  const output = await fs.mkdtemp(path.join(directory, 'run-'));
  const scratch = path.join(output, 'scratch'), projectDirectory = path.join(scratch, 'project');
  const profile = path.join(scratch, 'profile'), temp = path.join(scratch, 'temp'), content = path.join(scratch, 'content');
  const projectFile = path.join(projectDirectory, 'project.vns.json');
  const isolation = { APPDATA: path.join(scratch, 'roaming'), LOCALAPPDATA: path.join(scratch, 'local'),
    TEMP: temp, TMP: temp, TMPDIR: temp, TEMPDIR: temp,
    VNS_TEST_ROOT: projectDirectory, VNS_TEST_TEMP_ROOT: temp, VNS_CONTENT_ROOT: content };
  const keys = new Set([...Object.keys(isolation), ...Object.keys(process.env).filter(key => /^(?:VNS_|ELECTRON_)/i.test(key))]);
  const originalEnvironment = new Map([...keys].map(key => [key, process.env[key]]));
  const processes: AuthorUiProcess[] = [], errors: { source: string; message: string }[] = [];
  const checks: { name: string; milliseconds: number }[] = [], screenshots: Record<string, unknown>[] = [];
  const evidence: Record<string, unknown> = {}, runtimeEvents: RuntimeEvent[] = [];
  const report: Record<string, unknown> = { status: 'running', checks, errors, processes, screenshots, evidence,
    sourcePolicy: '最终开发构建；本轮合成工程；Godot 内嵌试玩；无运行时或 React 状态注入',
    visualReview: 'pending-manual：必须逐张目检，不以 DOM、截图文件存在或自动断言代替。' };
  let app: ElectronApplication | undefined, page: Page | undefined, phase = '建立隔离夹具', desktopLog = '';
  let authorFixture: AuthorUiFixture | undefined, buildIdentity: unknown, sourceIdentity: unknown;
  const currentPage = () => { assert.ok(page && !page.isClosed(), '隔离主窗口已关闭。'); return page; };
  const currentApp = () => { assert.ok(app); return app; };
  const button = (name: string) => currentPage().getByRole('button', { name, exact: true }).filter({ visible: true });
  const canvas = () => currentPage().locator('[aria-label="蓝图节点画布"]:visible');
  const node = (id: string) => canvas().locator(`.react-flow__node[data-id="${id}"]`);
  const edge = (id: string) => canvas().locator(`.react-flow__edge[data-id="${id}"]`);
  const menu = () => currentPage().getByRole('menu', { name: '对齐与分布', exact: true });
  const debug = () => currentPage().getByRole('region', { name: '原生蓝图调试', exact: true });
  const storedPoints = () => currentPage().evaluate(id => JSON.parse(localStorage.getItem('vns:preview-settings:' + id) ?? '{}').blueprintBreakpoints ?? [], fixture.project.id);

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
    // 与现有 author-ui/color 验收相同的只读 hook 观测方式。每次重新查找，不保留旧会话引用。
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
  async function graphState(id: string) {
    const history = await readHistory(), graph = projectGraphs(history.project).find(graph => graph.id === id);
    assert.ok(graph, '当前真实工程不存在指定蓝图。');
    return { ...history, graph };
  }
  async function save() {
    const beforeSave = await readHistory();
    assert.equal(beforeSave.project.schemaVersion, 49, `保存前编辑历史格式异常：${beforeSave.project.schemaVersion}`);
    await currentPage().keyboard.press('Control+s'); await expectWorkbenchSaved(currentPage(), 30_000);
    const raw = JSON.parse((await readPlain(projectDirectory, 'project.vns.json')).toString('utf8'));
    const loaded = await loadProject(projectFile);
    const parsed = projectSchema.parse(loaded.project);
    assert.deepEqual(parsed, loaded.project, '工程真实读盘结果必须通过当前 schema。');
    if (raw && typeof raw === 'object') {
      const serialized = JSON.stringify(raw);
      for (const forbidden of ['breakpoints', 'blueprintBreakpoints', 'debugPoints', 'hasBreakpoint', 'executedLinkIds', 'debugOverlay']) assert.ok(!serialized.includes('"' + forbidden + '"'), '磁盘索引文档不得包含本机调试字段 ' + forbidden);
    }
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
    const capture = await captureAuthorUiPage(currentApp(), currentPage(), currentPage(), root, authorFixture);
    await fs.writeFile(path.join(output, name + '.png'), capture.png, { flag: 'wx' });
    screenshots.push({ file: name + '.png', ...capture.evidence });
  }
  async function resize(width: number, height = 720) {
    const handle = await currentApp().browserWindow(currentPage());
    await handle.evaluate((window, size) => { if (window.isMaximized()) window.unmaximize(); window.setContentSize(size.width, size.height); }, { width, height }).finally(() => handle.dispose());
    await expect.poll(() => currentPage().evaluate(size => Math.max(Math.abs(innerWidth - size.width), Math.abs(innerHeight - size.height)), { width, height })).toBeLessThanOrEqual(1);
    await settle();
  }
  async function theme(value: Theme) {
    await button('作品设置').click(); const dialog = currentPage().getByRole('dialog', { name: '作品设置', exact: true });
    await dialog.getByRole('button', { name: '编辑器外观', exact: true }).click();
    await dialog.getByRole('group', { name: '编辑器配色', exact: true }).getByRole('button', { name: value === 'codexDark' ? /^深色/u : /^浅色/u }).click();
    await expect(currentPage().locator('html')).toHaveAttribute('data-editor-theme', value);
    await dialog.getByRole('button', { name: '关闭作品设置', exact: true }).click(); await settle();
  }
  async function launch() {
    assert.ok(authorFixture); const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false }; processes.push(record);
    app = await launchAuthorUiElectron(root, authorFixture, { theme: 'codexDark', width: 1280, height: 720, scale: 1 }, record);
    app.process().stdout?.on('data', chunk => { desktopLog += String(chunk); });
    app.process().stderr?.on('data', chunk => { desktopLog += String(chunk); });
    app.context().on('weberror', event => errors.push({ source: 'renderer', message: event.error().message }));
    app.context().on('console', event => { if (event.type() === 'error') errors.push({ source: event.location().url, message: event.text() }); });
    page = await app.firstWindow();
    await readyAuthorUiWindow(app, page, root, authorFixture, { theme: 'codexDark', width: 1280, height: 720, scale: 1 }, record);
    page.setDefaultTimeout(20_000);
    await page.evaluate(() => { const target = window as ProbeWindow; target.slice1a1RuntimeEvents = []; window.studio!.onRuntimeEvent(event => target.slice1a1RuntimeEvents!.push(event)); });
    for (const error of await page.pageErrors()) errors.push({ source: 'startup-renderer', message: error.message });
    for (const message of await page.consoleMessages()) if (message.type() === 'error') errors.push({ source: 'startup-console', message: message.text() });
    await expectWorkbenchSaved(page); assert.equal((await readHistory()).dirty, false);
  }
  async function stopNative() {
    if (!page || page.isClosed()) return;
    await page.evaluate(async () => { await window.studio!.controlPreview?.('stop'); });
  }
  async function close() {
    if (!app) return;
    await stopNative();
    if (page && !page.isClosed()) runtimeEvents.push(...await page.evaluate(() => (window as ProbeWindow).slice1a1RuntimeEvents ?? []));
    await closeAuthorUiElectron(app, processes.at(-1)!);
    assert.ok(processes.at(-1)!.closeObserved, '隔离 Electron 未退出，不能清理。'); app = undefined; page = undefined;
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
      return nodes.length > 0 && nodes.every(node => { const box = node.getBoundingClientRect(); return box.width > 0 && box.height > 0
        && box.left >= outer.left - 1 && box.top >= outer.top - 1 && box.right <= outer.right + 1 && box.bottom <= outer.bottom + 1; });
    }), { message: '测量与相机动画稳定后才能交互。', timeout: 12_000 }).toBe(true);
  }
  async function openGeneric() {
    await currentPage().locator('[data-workspace-tab="blueprint"]').click();
    if (await canvas().getAttribute('data-graph-id') !== fixture.generic.graph.id) {
      const selects = currentPage().locator('select:visible'); let found = false;
      for (const select of await selects.all()) {
        const values = await select.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
        const value = values.find(value => value === 'graph:' + fixture.generic.graph.id || value === fixture.generic.graph.id);
        if (value) { await select.selectOption(value); found = true; break; }
      }
      assert.ok(found, '蓝图资源选择器应能选择合成普通蓝图。');
    }
    await expect(canvas()).toHaveAttribute('data-graph-id', fixture.generic.graph.id); await fit();
  }
  async function openEvents(pageId = 'slice_page') {
    await currentPage().locator('[data-workspace-tab="ui"]').click();
    await currentPage().getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '事件图', exact: true }).click();
    await currentPage().getByLabel('事件图页面', { exact: true }).selectOption(pageId);
    await expect(canvas()).toBeVisible();
    if (pageId === 'slice_page') await expect(canvas()).toHaveAttribute('data-graph-id', fixture.events.graph.id);
    await fit();
  }
  async function blankPoint() {
    return canvas().evaluate(element => {
      const pane = element.querySelector('.react-flow__pane'); if (!pane) throw new Error('画布空白层不存在。');
      const box = pane.getBoundingClientRect();
      for (let y = Math.max(0, box.top) + 18; y < Math.min(innerHeight, box.bottom) - 18; y += 24)
        for (let x = Math.max(0, box.left) + 18; x < Math.min(innerWidth, box.right) - 18; x += 24)
          if (document.elementFromPoint(x, y) === pane) return { x, y };
      throw new Error('没有未被节点、连线或框选覆盖的真实空白坐标。');
    });
  }
  async function clearSelection() {
    const at = await blankPoint(); await currentPage().mouse.click(at.x, at.y);
    await expect(canvas().locator('.react-flow__node.selected,.react-flow__edge.selected')).toHaveCount(0);
  }
  async function selectNodes(ids: readonly string[]) {
    await clearSelection();
    await node(ids[0]).locator('.graph-node-title').click();
    await currentPage().keyboard.down('Control');
    try { for (const id of ids.slice(1)) await node(id).locator('.graph-node-title').click(); }
    finally { await currentPage().keyboard.up('Control'); }
    await expect(canvas().locator('.react-flow__node.selected')).toHaveCount(ids.length); await canvas().focus();
  }
  async function selectEdge(id: string) {
    await clearSelection();
    const at = await edge(id).locator('.react-flow__edge-path').evaluate(path => {
      const curve = path as SVGPathElement, middle = curve.getPointAtLength(curve.getTotalLength() / 2);
      const position = new DOMPoint(middle.x, middle.y).matrixTransform(curve.getScreenCTM()!);
      const hit = document.elementFromPoint(position.x, position.y);
      if (!hit?.closest('.react-flow__edge')) throw new Error('连线中点被其他控件遮挡。');
      return { x: position.x, y: position.y };
    });
    await currentPage().mouse.click(at.x, at.y); await expect(edge(id)).toHaveClass(/selected/); await canvas().focus();
  }
  async function atomic(id: string, action: () => Promise<void>, verify: (graph: BlueprintGraph, before: BlueprintGraph) => void, redo = true) {
    const before = await graphState(id); await action();
    await expect.poll(async () => (await readHistory()).revision).toBe(before.revision + 1);
    const after = await graphState(id); assert.notDeepEqual(after.graph, before.graph); verify(after.graph, before.graph);
    await canvas().focus(); await currentPage().keyboard.press('Control+z');
    await expect.poll(async () => (await graphState(id)).graph).toEqual(before.graph);
    assert.equal((await readHistory()).revision, before.revision + 2);
    if (redo) {
      await currentPage().keyboard.press('Control+y'); await expect.poll(async () => (await graphState(id)).graph).toEqual(after.graph);
      assert.equal((await readHistory()).revision, before.revision + 3);
      await currentPage().keyboard.press('Control+z'); await expect.poll(async () => (await graphState(id)).graph).toEqual(before.graph);
    }
    await fit();
  }
  async function openAlignMenu() {
    await button('对齐与分布').click();
    await assertPopoverItemsReachable(menu(), [menu().locator('[data-operation="alignLeft"]'), menu().locator('[data-operation="distributeHorizontal"]'), menu().locator('[data-operation="straightenConnections"]')]);
  }
  async function checkLayout(label: string) {
    const measurements = await currentPage().locator('.blueprint-commandbar:visible').evaluate(element => {
      const box = element.getBoundingClientRect();
      const controls = [...element.querySelectorAll<HTMLElement>('button,select')].filter(control => control.getClientRects().length && !control.closest('[popover]'));
      return { width: element.clientWidth, scrollWidth: element.scrollWidth, height: box.height,
        outliers: controls.filter(control => { const b = control.getBoundingClientRect(); return b.left < box.left - 1 || b.right > box.right + 1; }).map(control => control.getAttribute('aria-label') ?? control.textContent),
        documentOverflow: document.documentElement.scrollWidth - innerWidth };
    });
    evidence[label] = measurements; assert.equal(measurements.scrollWidth, measurements.width); assert.deepEqual(measurements.outliers, []); assert.ok(measurements.documentOverflow <= 1);
  }
  async function graphicContrast(target: Locator, property: 'color' | 'backgroundColor' | 'borderTopColor' | 'stroke', surface: Locator) {
    const backdrop = await surface.elementHandle(); assert.ok(backdrop);
    try { return await target.evaluate((element, args) => {
      const pixel = document.createElement('canvas'); pixel.width = pixel.height = 1;
      const context = pixel.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true }); if (!context) throw new Error('无法采样 sRGB。');
      const channels = (color: string) => { context.clearRect(0, 0, 1, 1); context.fillStyle = color; context.fillRect(0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data]; };
      const layers: Element[] = []; for (let e: Element | null = args.backdrop; e; e = e.parentElement) layers.unshift(e);
      let background = [255, 255, 255];
      for (const layer of layers) { const rgba = channels(getComputedStyle(layer).backgroundColor), alpha = rgba[3] / 255; background = background.map((v, index) => rgba[index] * alpha + v * (1 - alpha)); }
      const color = getComputedStyle(element)[args.property], rgba = channels(color);
      const foreground = background.map((v, index) => rgba[index] * rgba[3] / 255 + v * (1 - rgba[3] / 255));
      const luminance = (values: number[]) => values.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      const a = luminance(foreground), b = luminance(background);
      return { color, foreground, background, contrast: (Math.max(a, b) + .05) / (Math.min(a, b) + .05), opacity: getComputedStyle(element).opacity };
    }, { property, backdrop }); } finally { await backdrop.dispose(); }
  }
  async function assertAlignShortcutContrast() {
    const menu = currentPage().locator('.blueprint-align-menu:visible');
    const badge = menu.locator('[data-operation="straightenConnections"] kbd');
    const measurement = await controlAppearance(badge);
    assert.ok(measurement.contrast >= 4.5, `对齐弹层快捷键徽标对比度须≥4.5:1，实测 ${measurement.contrast}。`);
    evidence['align-shortcut-' + await currentPage().locator('html').getAttribute('data-editor-theme')] = measurement;
  }
  async function debugColors(stale: boolean) {
    const selectedTheme = await currentPage().locator('html').getAttribute('data-editor-theme'), metrics: Record<string, unknown> = {};
    const badge = node(fixture.generic.finish.id).getByRole('img', { name: '已设置断点', exact: true });
    const breakpoint = await graphicContrast(badge, 'backgroundColor', node(fixture.generic.finish.id).locator('.graph-node-title'));
    assert.ok(breakpoint.contrast >= 3, '断点红点需达到 3:1 非文本对比度。'); metrics.breakpoint = breakpoint;
    if (stale) {
      const warning = await controlAppearance(currentPage().locator('.blueprint-debug-stale-banner:visible'));
      assert.ok(warning.contrast >= 4.5); metrics.stale = warning;
    } else {
      const paused = node(fixture.generic.finish.id).locator('[data-debug-state="paused"]');
      const outline = await graphicContrast(paused, 'borderTopColor', canvas()); assert.ok(outline.contrast >= 3); metrics.outline = outline;
      const pill = await controlAppearance(paused.locator('.blueprint-debug-paused-pill')); assert.ok(pill.contrast >= 4.5); metrics.pill = pill;
      const route = canvas().locator('.blueprint-debug-executed-edge .react-flow__edge-path').first();
      const wire = await graphicContrast(route, 'stroke', canvas()); assert.ok(wire.contrast >= 3); metrics.wire = wire;
    }
    evidence['debug-colors-' + selectedTheme + '-' + (stale ? 'stale' : 'live')] = metrics;
  }
  async function runtimeSnapshot() {
    const events = await currentPage().evaluate(() => (window as ProbeWindow).slice1a1RuntimeEvents ?? []);
    let snapshot: BlueprintDebugSnapshot | undefined;
    for (const event of events) if (event.kind === 'blueprintDebug' && event.blueprintDebug) {
      const packet = parseBlueprintDebugPacket(event.blueprintDebug, event.sessionId); assert.ok(packet, '真实运行时调试包违反协议。');
      snapshot = mergeBlueprintDebugPacket(snapshot, packet);
    }
    return snapshot;
  }

  try {
    for (const key of keys) delete process.env[key]; Object.assign(process.env, isolation);
    for (const location of [projectDirectory, profile, path.join(profile, 'temp'), temp, content, path.join(content, 'extensions'), path.join(content, 'templates'), isolation.APPDATA, isolation.LOCALAPPDATA]) {
      await fs.mkdir(location, { recursive: true }); await plainDirectory(location);
    }
    buildIdentity = await buildHashes(); sourceIdentity = await hashes(ownedSources);
    report.builds = buildIdentity; report.sources = sourceIdentity;
    const initial = (await saveProject(projectFile, fixture.project)).project;
    assert.deepEqual(initial, fixture.project); await json(path.join(output, 'initial-project.json'), initial);
    authorFixture = { project: initial, projectFile, fixtureDirectory: projectDirectory, profile, content };
    await launch();

    for (const host of ['generic', 'events'] as const) {
      const f = host === 'generic' ? fixture.generic : fixture.events;
      await check(host + '：双挂载点三节点对齐、等距分布、连线 Q 与单步撤销重做', async () => {
        await resize(1280); if (host === 'generic') await openGeneric(); else await openEvents();
        await selectNodes(f.ids);
        await atomic(f.graph.id, async () => {
          await openAlignMenu(); await menu().locator('[data-operation="alignTop"]').click();
          const aligned = await readHistory();
          await openAlignMenu(); await menu().locator('[data-operation="alignTop"]').click();
          assert.deepEqual(await readHistory(), aligned, '已对齐时重复操作不能追加历史。');
        }, graph => {
          const values = graph.nodes.filter(node => f.ids.includes(node.id)).map(node => node.y); assert.equal(new Set(values).size, 1);
        });
        await selectNodes(f.ids);
        const boxes = await Promise.all(f.ids.map(async id => ({ id, width: await node(id).evaluate(element => (element as HTMLElement).offsetWidth) })));
        await atomic(f.graph.id, async () => { await openAlignMenu(); await menu().locator('[data-operation="distributeHorizontal"]').click(); }, (graph, before) => {
          const centers = f.ids.map(id => graph.nodes.find(n => n.id === id)!.x + boxes.find(b => b.id === id)!.width / 2).sort((a, b) => a - b);
          assert.ok(Math.abs((centers[1] - centers[0]) - (centers[2] - centers[1])) <= .6);
          assert.equal(graph.nodes.find(n => n.id === f.first.id)!.x, before.nodes.find(n => n.id === f.first.id)!.x);
          assert.equal(graph.nodes.find(n => n.id === f.finish.id)!.x, before.nodes.find(n => n.id === f.finish.id)!.x);
        });
        const link = f.graph.links.find(link => link.fromNodeId === f.first.id && link.toNodeId === f.second.id)!;
        await selectEdge(link.id); await expect(button('拉直所选连线')).toBeVisible();
        await atomic(f.graph.id, async () => {
          await currentPage().keyboard.press('q');
          await expect.poll(async () => {
            const start = await node(f.first.id).locator('[data-handleid="exec_out"]').boundingBox();
            const end = await node(f.second.id).locator('[data-handleid="exec_in"]').boundingBox();
            assert.ok(start && end); return Math.abs(start.y + start.height / 2 - end.y - end.height / 2);
          }).toBeLessThanOrEqual(1);
        }, graph => { assert.equal(graph.nodes.find(n => n.id === f.first.id)!.y, f.first.y); });
      });
      await check(host + '：Ctrl+D 保留内部连线，单次 Ctrl+Z 完整撤销', async () => {
        await selectNodes([f.first.id, f.second.id]);
        await atomic(f.graph.id, () => currentPage().keyboard.press('Control+d'), (graph, before) => {
          const copied = graph.nodes.filter(node => !before.nodes.some(previous => previous.id === node.id));
          assert.equal(copied.length, 2); const ids = new Set(copied.map(node => node.id));
          const links = graph.links.filter(link => !before.links.some(previous => previous.id === link.id));
          assert.equal(links.length, 1); assert.ok(links.every(link => ids.has(link.fromNodeId) && ids.has(link.toNodeId)));
          assert.deepEqual(copied.map(node => node.properties), [f.first.properties, f.second.properties]);
        }, false);
      });
      await check(host + '：B 和弦建分支与输入框、IME、失焦反例', async () => {
        await clearSelection(); const beforeCount = (await graphState(f.graph.id)).graph.nodes.length;
        await atomic(f.graph.id, async () => {
          await canvas().focus(); const at = await blankPoint(); await currentPage().keyboard.down('b');
          try { await currentPage().mouse.click(at.x, at.y); } finally { await currentPage().keyboard.up('b'); }
        }, (graph, before) => {
          assert.equal(graph.nodes.length, beforeCount + 1);
          assert.equal(graph.nodes.find(node => !before.nodes.some(old => old.id === node.id))?.type, 'branch');
        }, false);
        await clearSelection(); await canvas().focus();
        const heldBefore = await graphState(f.graph.id); let lastCreated = '';
        await currentPage().keyboard.down('b');
        try {
          for (let repeat = 0; repeat < 2; repeat++) {
            const prior = (await graphState(f.graph.id)).graph, point = await blankPoint();
            await currentPage().mouse.click(point.x, point.y);
            await expect.poll(async () => (await graphState(f.graph.id)).graph.nodes.length).toBe(prior.nodes.length + 1);
            const added = (await graphState(f.graph.id)).graph.nodes.find(node => !prior.nodes.some(old => old.id === node.id)); assert.ok(added);
            assert.equal(added.type, 'branch'); lastCreated = added.id;
            await expect(node(lastCreated)).toHaveClass(/selected/); await expect(canvas().locator('.react-flow__node.selected')).toHaveCount(1);
            assert.equal((await readHistory()).revision, heldBefore.revision + repeat + 1);
          }
        } finally { await currentPage().keyboard.up('b'); }
        await canvas().focus(); await currentPage().keyboard.press('Control+z');
        await expect.poll(async () => (await graphState(f.graph.id)).graph.nodes.length).toBe(heldBefore.graph.nodes.length + 1);
        assert.ok(!(await graphState(f.graph.id)).graph.nodes.some(node => node.id === lastCreated));
        await currentPage().keyboard.press('Control+z'); await expect.poll(async () => (await graphState(f.graph.id)).graph).toEqual(heldBefore.graph);
        await fit();
        await selectNodes([f.first.id]); const field = currentPage().getByLabel('节点名称', { exact: true }).filter({ visible: true });
        const before = await graphState(f.graph.id), text = await field.inputValue();
        await field.focus(); await currentPage().keyboard.press('End'); await currentPage().keyboard.press('b'); await expect(field).toHaveValue(text + 'b');
        await canvas().focus(); const at = await blankPoint(); await currentPage().mouse.click(at.x, at.y);
        assert.equal((await graphState(f.graph.id)).graph.nodes.length, beforeCount);
        await currentPage().keyboard.press('Control+z'); await expect.poll(async () => (await graphState(f.graph.id)).graph).toEqual(before.graph);
        const unchanged = await readHistory(); await canvas().focus();
        await canvas().dispatchEvent('compositionstart', { data: '' });
        await canvas().dispatchEvent('keydown', { key: 'b', code: 'KeyB', keyCode: 229, isComposing: true, bubbles: true });
        const imePoint = await blankPoint(); await currentPage().mouse.click(imePoint.x, imePoint.y);
        await canvas().dispatchEvent('keyup', { key: 'b', code: 'KeyB', keyCode: 229, isComposing: true, bubbles: true });
        await canvas().dispatchEvent('compositionend', { data: '测' });
        assert.deepEqual(await readHistory(), unchanged, '组合输入不能建节点或写历史。');
        await canvas().focus(); await currentPage().keyboard.down('b');
        await currentPage().evaluate(() => {
          const target = window as Window & { slice1a1BlurObserved?: boolean }; target.slice1a1BlurObserved = false;
          window.addEventListener('blur', () => { target.slice1a1BlurObserved = true; }, { once: true });
        });
        const handle = await currentApp().browserWindow(currentPage());
        const mainWindowId = await handle.evaluate(window => window.id);
        const focusSession = await currentPage().context().newCDPSession(currentPage());
        const focusEvidence: Record<string, unknown> = {}; evidence[host + '-native-blur'] = focusEvidence;
        let secondaryWindowId: number | undefined;
        try {
          // Playwright 默认启用标准CDP focus emulation；关闭后通过真实 Electron 副窗夺焦，观察主窗原生 blur。
          await focusSession.send('Emulation.setFocusEmulationEnabled', { enabled: false });
          await handle.evaluate(window => window.focus());
          focusEvidence.before = await handle.evaluate(window => ({ focused: window.isFocused(), minimized: window.isMinimized(), visible: window.isVisible() }));
          await expect.poll(() => currentPage().evaluate(() => document.hasFocus())).toBe(true);
          secondaryWindowId = await currentApp().evaluate(({ BrowserWindow }, parentId) => {
            const parent = BrowserWindow.fromId(parentId); if (!parent) throw new Error('找不到主编辑器窗口。');
            const secondary = new BrowserWindow({ parent, width: 360, height: 220, show: false, alwaysOnTop: true,
              webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
            secondary.setMenuBarVisibility(false);
            secondary.show(); secondary.focus();
            return secondary.id;
          }, mainWindowId);
          await expect.poll(() => handle.evaluate(window => !window.isFocused())).toBe(true);
          await expect.poll(() => currentPage().evaluate(() => (window as Window & { slice1a1BlurObserved?: boolean }).slice1a1BlurObserved)).toBe(true);
          await expect.poll(() => currentPage().evaluate(() => document.hasFocus())).toBe(false);
          focusEvidence.after = await handle.evaluate(window => ({ focused: window.isFocused(), minimized: window.isMinimized(), visible: window.isVisible() }));
        } finally {
          focusEvidence.observed = await currentPage().evaluate(() => ({ hasFocus: document.hasFocus(), visibility: document.visibilityState, blurObserved: (window as Window & { slice1a1BlurObserved?: boolean }).slice1a1BlurObserved }));
          if (secondaryWindowId !== undefined) await currentApp().evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.close(), secondaryWindowId).catch(() => undefined);
          await handle.evaluate(window => window.focus()); await handle.dispose();
          await focusSession.send('Emulation.setFocusEmulationEnabled', { enabled: true }); await focusSession.detach();
        }
        await expect.poll(() => currentPage().evaluate(() => document.hasFocus())).toBe(true);
        const blurPoint = await blankPoint(); await currentPage().mouse.click(blurPoint.x, blurPoint.y); await currentPage().keyboard.up('b');
        assert.deepEqual(await readHistory(), unchanged, '失焦后未收到旧 keyup 也不能粘住和弦。');
      });
      await check(host + '：双主题 1280/1024×720 真实窗口、双侧栏与弹层末项可触达', async () => {
        for (const value of ['codexDark', 'codexLight'] as const) {
          await resize(1280); await theme(value); await selectNodes(f.ids); await capture(host + '-' + value + '-1280x720');
          // Electron 主窗 minWidth=1024，普通图工具栏位于侧栏外：不伪造 470/620px CSS 宽度。
          await resize(1024);
          for (const label of host === 'generic' ? ['展开节点库', '展开蓝图属性'] : ['展开事件图目录', '展开事件图属性栏']) {
            if (await button(label).isVisible()) await button(label).click();
          }
          if (host === 'generic') {
            await currentPage().getByRole('separator', { name: '调整节点库宽度', exact: true }).press('Home');
            await currentPage().getByRole('separator', { name: '调整蓝图属性宽度', exact: true }).press('Home');
          } else {
            await currentPage().getByRole('separator', { name: '调整事件图属性栏宽度', exact: true }).press('Home');
          }
          await settle(); await checkLayout(host + '-' + value + '-1024');
          evidence[host + '-' + value + '-narrow-canvas'] = await canvas().evaluate(element => ({ width: element.clientWidth, height: element.clientHeight }));
          await openAlignMenu(); await assertAlignShortcutContrast(); await capture(host + '-' + value + '-toolbar-window-1024');
          await currentPage().keyboard.press('Escape'); await expect(button('对齐与分布')).toBeFocused();
        }
        await resize(1280); await fit();
      });
    }

    await check('事件图 199px 属性栏双主题文字可读，时间轴隐藏画布不抢 F9/Q', async () => {
      await openEvents(); await selectNodes([fixture.events.first.id]);
      const separator = currentPage().getByRole('separator', { name: '调整事件图属性栏宽度', exact: true });
      await separator.press('Home'); await expect(separator).toHaveAttribute('aria-valuenow', '199');
      const details = currentPage().locator('.ui-event-details:visible');
      for (const value of ['codexDark', 'codexLight'] as const) {
        await theme(value);
        const field = currentPage().getByLabel('节点名称', { exact: true }).filter({ visible: true }); await field.scrollIntoViewIfNeeded();
        const geometry = await details.evaluate(element => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }));
        assert.equal(geometry.width, 199); assert.equal(geometry.scrollWidth, geometry.width);
        assert.ok((await field.boundingBox())!.width >= 130, '199px 窄栏不能只留下几字输入宽度。');
        const inlineFields = currentPage().locator('.ui-event-details:visible .blueprint-inline-field');
        for (const item of await inlineFields.all()) {
          const label = item.locator(':scope > span');
          if (await label.count()) { const box = await label.evaluate(element => ({ clientWidth: element.clientWidth, scrollWidth: element.scrollWidth })); assert.ok(box.scrollWidth <= box.clientWidth + 1, '199px 窄栏内联字段标签不能被截断。'); }
        }
        await capture('events-' + value + '-inspector-199');
      }
      await fit(); await node(fixture.timeline.node.id).locator('.graph-node-title strong').dblclick();
      await expect(button('返回事件图')).toBeVisible();
      await expect(currentPage().getByRole('region', { name: '界面事件的演出时间轴', exact: true })).toBeVisible();
      await expect(currentPage().locator('.performance-workspace-timeline')).toBeVisible();
      await expect(currentPage().getByText('正在打开时间轴', { exact: false })).toHaveCount(0);
      await expect.poll(() => currentPage().locator('.performance-workspace-timeline').evaluate(element => {
        const box = element.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && element.querySelectorAll('*').length > 0;
      })).toBe(true);
      await settle(); await settle();
      const hidden = currentPage().locator(`[aria-label="蓝图节点画布"][data-graph-id="${fixture.events.graph.id}"]`);
      await expect(hidden).toHaveCount(1); await expect(hidden).toBeHidden();
      assert.equal(await hidden.evaluate(element => element.getClientRects().length), 0);
      const state = await readHistory(), points = await storedPoints();
      await button('返回事件图').focus(); await currentPage().keyboard.press('F9'); await currentPage().keyboard.press('q');
      assert.deepEqual(await readHistory(), state); assert.deepEqual(await storedPoints(), points);
      await capture('events-hidden-timeline'); await button('返回事件图').click(); await fit();
    });

    await check('F9 断点只存本机：数据节点和未落盘空事件图拒绝且不物化', async () => {
      await save(); await openGeneric(); await selectNodes([fixture.generic.finish.id]);
      const before = await readHistory(), diskBefore = await fs.readFile(projectFile, 'utf8');
      await currentPage().keyboard.press('F9');
      await expect(node(fixture.generic.finish.id).locator('[data-breakpoint="true"]')).toHaveCount(1);
      assert.deepEqual(await readHistory(), before); assert.equal(before.dirty, false); assert.equal(before.project.schemaVersion, 49);
      assert.deepEqual(await storedPoints(), [{ graphId: fixture.generic.graph.id, nodeId: fixture.generic.finish.id }]);
      await selectNodes([fixture.generic.data.id]); await currentPage().keyboard.press('F9');
      await expect(currentPage().locator('.blueprint-status:visible')).toContainText('数据节点');
      assert.deepEqual(await readHistory(), before); assert.equal((await storedPoints()).length, 1);
      await openEvents('slice_empty'); const projectedId = await canvas().getAttribute('data-graph-id'); assert.ok(projectedId);
      assert.ok(!projectGraphs(before.project).some(graph => graph.id === projectedId));
      const entry = canvas().locator('.react-flow__node'); await expect(entry).toHaveCount(1); await entry.locator('.graph-node-title').click(); await canvas().focus();
      await currentPage().keyboard.press('F9'); await expect(currentPage().locator('.blueprint-status:visible')).toContainText('不存在');
      assert.deepEqual(await readHistory(), before); assert.equal((await storedPoints()).length, 1);
      assert.equal(await fs.readFile(projectFile, 'utf8'), diskBefore); await expectWorkbenchSaved(currentPage());
      await capture('empty-event-breakpoint-refused');
    });

    await check('Godot 内嵌试玩 命中画布断点，暂停徽标和实际执行边与试玩面板一致', async () => {
      await openGeneric(); await currentPage().keyboard.press('F5');
      await expect(currentPage().getByRole('region', { name: '实时试玩工作区', exact: true })).toBeVisible({ timeout: 120_000 });
      await expect.poll(() => currentPage().evaluate(() => (window as ProbeWindow).slice1a1RuntimeEvents?.filter(event => event.kind === 'preview' && event.phase === 'compiling').at(-1))).toMatchObject({ engine: 'godot', mode: 'embedded' });
      if (!await debug().isVisible()) await button('蓝图调试').click();
      await expect(debug()).toHaveAttribute('data-debug-phase', 'paused', { timeout: 120_000 });
      await expect(debug().locator('.blueprint-debug-site')).toContainText(fixture.generic.finish.name);
      await expect(debug().getByRole('button', { name: '步过', exact: true })).toBeEnabled();
      const state = await runtimeSnapshot(); assert.ok(state); assert.equal(state.site?.graphId, fixture.generic.graph.id); assert.equal(state.site?.nodeId, fixture.generic.finish.id);
      assert.ok(state.trace.entries.some(entry => entry.kind === 'node' && entry.nodeId === fixture.generic.second.id));
      assert.ok(!state.trace.entries.some(entry => entry.kind === 'node' && entry.nodeId === fixture.generic.finish.id), '暂停站点不冒充已执行节点。');
      evidence.nativePause = state; await capture('native-debug-panel-paused');
      await debug().locator('.blueprint-debug-site').click(); await expect(canvas()).toHaveAttribute('data-graph-id', fixture.generic.graph.id); await fit();
      const realLink = fixture.generic.graph.links.find(link => link.fromNodeId === fixture.generic.first.id && link.toNodeId === fixture.generic.second.id)!;
      const pendingLink = fixture.generic.graph.links.find(link => link.toNodeId === fixture.generic.finish.id)!;
      await expect(node(fixture.generic.finish.id).locator('[data-debug-state="paused"]')).toHaveCount(1);
      await expect(node(fixture.generic.finish.id).getByText('暂停于此', { exact: true })).toBeVisible();
      await expect(edge(realLink.id)).toHaveClass(/blueprint-debug-executed-edge/); await expect(edge(pendingLink.id)).not.toHaveClass(/blueprint-debug-executed-edge/);
      assert.equal((await runtimeSnapshot())?.sessionId, state.sessionId); assert.equal((await readHistory()).dirty, false);
      for (const value of ['codexDark', 'codexLight'] as const) { await theme(value); await debugColors(false); await capture('native-canvas-paused-' + value); }
      // 只移动坐标不是语义变化；仍保持本次真实暂停。
      const before = await graphState(fixture.generic.graph.id), title = await node(fixture.generic.finish.id).locator('.graph-node-title').boundingBox(); assert.ok(title);
      await currentPage().mouse.move(title.x + title.width / 2, title.y + title.height / 2); await currentPage().mouse.down();
      await currentPage().mouse.move(title.x + title.width / 2 + 22, title.y + title.height / 2 + 14, { steps: 8 }); await currentPage().mouse.up();
      await expect.poll(async () => (await graphState(fixture.generic.graph.id)).graph).not.toEqual(before.graph);
      await expect(currentPage().locator('.blueprint-debug-stale-banner:visible')).toHaveCount(0);
      await expect(node(fixture.generic.finish.id).locator('[data-debug-state="paused"]')).toHaveCount(1);
      await canvas().focus(); await currentPage().keyboard.press('Control+z'); await expect.poll(async () => (await graphState(fixture.generic.graph.id)).graph).toEqual(before.graph);
    });

    await check('暂停时改线立即过期停止涂色，真实继续后保存重开不持久化调试数据', async () => {
      const link = fixture.generic.graph.links.find(link => link.fromNodeId === fixture.generic.first.id && link.toNodeId === fixture.generic.second.id)!;
      await fit(); await selectEdge(link.id); await currentPage().keyboard.press('Delete');
      await expect(currentPage().locator('.blueprint-debug-stale-banner:visible')).toContainText('试玩快照已过期');
      await expect(canvas().locator('[data-debug-state="paused"],[data-debug-state="callStack"],.blueprint-debug-executed-edge')).toHaveCount(0);
      await expect(node(fixture.generic.finish.id).locator('[data-breakpoint="true"]')).toHaveCount(1);
      for (const value of ['codexDark', 'codexLight'] as const) { await theme(value); await debugColors(true); await capture('native-stale-' + value); }
      const state = await runtimeSnapshot(); assert.ok(state && state.phase === 'paused');
      // 调用现有公开桥接，继续的是原编译快照；不重新构建，也不伪造包或更改 debugger 内部状态。
      const receipt = await currentPage().evaluate(async sessionId => {
        const receipt = await window.studio!.controlBlueprintDebug!({ sessionId, action: 'continue' });
        await window.studio!.controlPreview?.('resume'); return receipt;
      }, state.sessionId);
      await expect.poll(async () => { const next = await runtimeSnapshot(); return !!next && next.sessionId === state.sessionId && next.phase === 'running' && next.acknowledgement >= receipt.revision; }).toBe(true);
      await stopNative();
      const saved = await save(), forbidden = new Set(['breakpoints', 'blueprintBreakpoints', 'debugPoints', 'hasBreakpoint', 'executedLinkIds', 'debugOverlay']);
      const visit = (value: unknown) => { if (!value || typeof value !== 'object') return; for (const [key, item] of Object.entries(value)) { assert.ok(!forbidden.has(key), '工程不得包含本机调试字段 ' + key); visit(item); } }; visit(saved);
      await json(path.join(output, 'saved-project.json'), saved); const points = await storedPoints();
      await theme('codexDark'); await close(); assert.ok(authorFixture); authorFixture.project = saved; await launch(); await openGeneric();
      assert.deepEqual((await readHistory()).project, saved); assert.equal((await readHistory()).dirty, false);
      assert.deepEqual(await storedPoints(), points); await expect(node(fixture.generic.finish.id).locator('[data-breakpoint="true"]')).toHaveCount(1);
      await expect(canvas().locator('[data-debug-state],.blueprint-debug-executed-edge')).toHaveCount(0);
      await capture('reopened-local-breakpoint');
    });
    assert.deepEqual(errors, [], '本轮不接受任何控制台或渲染错误。');
    assert.deepEqual(await buildHashes(), buildIdentity, '验收期间开发构建发生变化。');
    assert.deepEqual(await hashes(ownedSources), sourceIdentity, '验收期间冻结源码发生变化。');
    report.status = 'passed-automated';
  } catch (error) {
    Object.assign(report, { status: 'failed', phase, error: errorDetail(error) }); process.exitCode = 1; console.error(error);
    if (app && page && !page.isClosed() && authorFixture) {
      await capture('failure').catch(error => { report.failureCapture = errorDetail(error); });
      await fs.writeFile(path.join(output, 'failure-accessibility.txt'), await page.locator('body').ariaSnapshot({ timeout: 3000 }).catch(error => String(error)));
    }
  } finally {
    try { await close(); assert.ok(processes.every(record => record.closeObserved && record.normalCloseRequested && !record.fallback && record.exitCode === 0 && record.signal === null)); }
    catch (error) { report.closeError = errorDetail(error); report.status = 'failed'; process.exitCode = 1; }
    for (const [key, value] of originalEnvironment) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await fs.writeFile(path.join(output, 'desktop.log'), desktopLog);
    await json(path.join(output, 'runtime-events.json'), runtimeEvents);
    await json(path.join(output, 'cleanup-plan.json'), { target: scratch, output, ownProcesses: processes, policy: '只删除本轮精确 scratch；单一 shell；全树无重解析点、无占用；一次尝试，拒绝即停止，不换工具。' });
    // 清理拒绝时不读取、重试目标或改删父目录，保留确切路径及失败原因。
    try {
      assert.ok(!app && processes.every(record => record.closeObserved), '隔离进程未关闭，禁止清理。');
      report.cleanup = await cleanOwnScratch(output, scratch);
    } catch (error) { report.cleanup = { status: 'retained', path: scratch, error: errorDetail(error) }; report.status = 'failed'; process.exitCode = 1; }
    if (errors.length) { report.status = 'failed'; process.exitCode = 1; }
    await json(path.join(output, 'report.json'), report); console.log(path.join(output, 'report.json'));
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
    let log = ''; child.stdout.on('data', chunk => { log += String(chunk); }); child.stderr.on('data', chunk => { log += String(chunk); });
    child.once('error', reject); child.once('close', code => resolve({ code, log }));
  });
  await fs.writeFile(path.join(output, 'cleanup.log'), result.log);
  if (result.code !== 0) throw new Error('精确清理失败；立即停止且不重试。\n' + result.log);
  return { status: 'removed', path: scratch, code: result.code };
}
