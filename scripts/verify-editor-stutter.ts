import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, type ElectronApplication, type Locator, type Page, type Worker } from '@playwright/test';
import type { Project } from '../src/core/model';
import { stageActionCatalog } from '../src/core/stage-action-catalog';
import { scaleFrames, scaleGaps, scalePoint, scaleSummary, withScaleProbe, type ScaleProbe, type ScaleResult, type ScaleWatch } from './lib/author-ui-scale';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { createStutterFixture, denseId, denseTimeline, digest, lookupPassage, readStutterProject, type StutterSuite } from './lib/editor-stutter-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const [phase, ...args] = process.argv.slice(2);
assert.ok(phase === 'baseline' || phase === 'after', '用法：tsx scripts/verify-editor-stutter.ts baseline|after [--source 工程绝对路径] [--suite source|similar|stress|all]');
const options = new Map<string, string>();
for (let index = 0; index < args.length; index += 2) {
  assert.ok(['--suite', '--source'].includes(args[index]) && args[index + 1] && !options.has(args[index]), '未知或重复参数。');
  options.set(args[index], args[index + 1]);
}
const source = options.get('--source'), only = options.get('--suite') ?? 'all';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), dist = path.join(root, 'dist');
assert.equal((await fs.realpath('.')).toLowerCase(), root.toLowerCase());
assert.ok(!process.env.VNS_INSTALLED_EXE, '只接受当前工作树的开发构建。');
if (source) assert.ok(path.isAbsolute(source) && ['我的视觉小说0', '我的视觉小说1'].some(name => path.join(root, '..', name, 'project.vns.json').toLowerCase() === path.resolve(source).toLowerCase()), '只接受明确指定的本机作品清单；原件永不打开、写入或恢复。');
const suites: StutterSuite[] = [...(source ? ['source' as const] : []), 'similar', 'stress'];
assert.ok(only === 'all' || suites.some(suite => suite === only), '未知用例，或 source 用例缺少 --source。');
let family = root;
for (const segment of ['artifacts', 'editor-stutter-2026-11-28', 'editor']) {
  family = path.join(family, segment); await fs.mkdir(family, { recursive: true });
  assert.equal((await fs.realpath(family)).toLowerCase(), family.toLowerCase(), '证据目录不可重定向。');
}
const brief = (error: unknown) => error instanceof Error ? error.stack ?? error.message : String(error);
const fileHash = async (file: string) => digest(await fs.readFile(file));
const bundleFiles = (await fs.readdir(path.join(dist, 'assets'), { withFileTypes: true })).filter(entry => entry.isFile()).map(entry => 'dist/assets/' + entry.name).sort();
const fingerprint = async () => Object.fromEntries(await Promise.all(['dist/index.html', 'dist-desktop/main.cjs', 'dist-desktop/preload.cjs', ...bundleFiles].map(async file => [file, await fileHash(path.join(root, file))])));
const build = await fingerprint();
const marker = '玩家初始设置的值无效，请在界面主题中检查。';
const validatorLocations = new Map<string, { marker: number; start: number; end: number; lineOffsets: number[]; name: string }>();
for (const file of bundleFiles.filter(file => file.endsWith('.js') && !/worker|elk\.bundled/i.test(file))) {
  const code = await fs.readFile(path.join(root, file), 'utf8'), at = code.indexOf(marker);
  if (at < 0) continue;
  assert.equal(code.indexOf(marker, at + marker.length), -1, '无法唯一标记生成代码中的整部作品校验器。');
  const ast = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  function visit(node: ts.Node): ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | undefined {
    if (node.end <= at || node.pos > at) return;
    return ts.forEachChild(node, visit) ?? (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) ? node : undefined);
  }
  const enclosing = visit(ast);
  assert.ok(enclosing, '找不到包住唯一诊断文案的整部作品校验函数。');
  validatorLocations.set(path.basename(file), { marker: at, start: enclosing.getStart(ast), end: enclosing.end, lineOffsets: [...ast.getLineStarts()], name: enclosing.name?.getText(ast) ?? '(anonymous)' });
}

type Fixture = Awaited<ReturnType<typeof createStutterFixture>>;
const flowSelector = '[aria-label="剧本流程编辑"] [aria-label="流程图"]';
const viewportSelector = `${flowSelector} .react-flow__viewport`;
const previewSelector = '.story-flow-editor .story-preview-content';
const statusSelector = '[aria-controls="workbench-problems"]';
const attr = (name: string, selector: string, attribute: string): ScaleWatch => ({ name, selector, read: 'attribute', attribute });
const dir = (page: Page) => page.getByRole('complementary', { name: '剧情目录', exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const mode = (page: Page, name: string) => page.getByRole('group', { name: '剧本编辑模式' }).getByRole('button', { name, exact: true });
const dirty = (page: Page) => page.locator('.dirty-dot');
const cardSelector = (fixture: Fixture) => `${flowSelector} .react-flow__node[data-id="${CSSid(fixture.target.id)}"]`;
function CSSid(id: string) { assert.match(id, /^[a-zA-Z0-9_-]+$/); return id; }
const cardInputSelector = (fixture: Fixture) => `${cardSelector(fixture)} .story-passage-input`;
const readyDiagnostics = (page: Page) => expect(page.locator(statusSelector)).toHaveText(/检查通过|\d+ 个(?:错误|提示)/, { timeout: 60000 });
const waitFramesFor = (page: Page, duration: number) => page.evaluate(ms => new Promise<void>((resolve, reject) => {
  const start = performance.now(); let handle = 0;
  const timeout = setTimeout(() => { cancelAnimationFrame(handle); reject(new Error('可见窗口停止输出动画帧。')); }, ms + 15000);
  const tick = () => {
    if (performance.now() - start >= ms) { clearTimeout(timeout); resolve(); }
    else handle = requestAnimationFrame(tick);
  };
  handle = requestAnimationFrame(tick);
}), duration);

type MainLoopSample = { resolutionMs: number; origin: number; end: number; samples: number; p95Ms: number; maxMs: number; utilization: number; peaks: { epochMs: number; gapMs: number }[] };
type MainGlobal = typeof globalThis & { stutterFinishLoop?: () => MainLoopSample };
async function beginLoop(app: ElectronApplication) {
  await app.evaluate(() => {
    const hooks = process.getBuiltinModule('perf_hooks') as typeof import('node:perf_hooks');
    const histogram = hooks.monitorEventLoopDelay({ resolution: 10 }); histogram.enable();
    const started = hooks.performance.eventLoopUtilization(), origin = Date.now(); let previous = origin;
    const peaks: MainLoopSample['peaks'] = [];
    const timer = setInterval(() => { const now = Date.now(), gapMs = now - previous; if (gapMs >= 35) peaks.push({ epochMs: previous, gapMs }); previous = now; }, 15);
    (globalThis as MainGlobal).stutterFinishLoop = () => {
      clearInterval(timer); histogram.disable(); delete (globalThis as MainGlobal).stutterFinishLoop;
      return { resolutionMs: 10, origin, end: Date.now(), samples: histogram.count, p95Ms: histogram.percentile(95) / 1e6, maxMs: histogram.max / 1e6, utilization: hooks.performance.eventLoopUtilization(started).utilization, peaks };
    };
  });
}

type Report = {
  phase: string; suite: StutterSuite; status: string; step: string; build: typeof build; fixture?: Fixture['stats'];
  checks: string[]; metrics: Record<string, unknown>; evidence: Record<string, unknown>; screenshots: string[];
  workers: { generation: number; urls: string[]; seen: string[] }[]; errors: string[]; pageErrors: string[]; workerErrors: string[]; consoleErrors: string[];
  process?: { pid?: number; normalClose: boolean; exitCode: number | null; signal: NodeJS.Signals | null }; cleanup?: Awaited<ReturnType<typeof cleanVerificationDirectories>>;
};
type Run = { app: ElectronApplication; page: Page; fixture: Fixture; file: string; output: string; report: Report; mark: (step: string) => Promise<void>; shot: (name: string) => Promise<void>; generation: () => Promise<void> };

async function sample(run: Run, label: string, config: ScaleProbe, action: () => Promise<void>, coverage = false) {
  const { app, page, output, report } = run, session = await page.context().newCDPSession(page);
  await page.evaluate('globalThis.__name ??= value => value');
  let raw: ScaleResult | undefined;
  await beginLoop(app);
  try {
    await session.send('Profiler.enable'); await session.send('Profiler.setSamplingInterval', { interval: 1000 });
    if (coverage) await session.send('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
    await session.send('Profiler.start');
    try { return await withScaleProbe(page, config, action, result => { raw = result; }); }
    finally {
      const { profile } = await session.send('Profiler.stop');
      const self = new Map<number, number>();
      profile.samples?.forEach((id, index) => self.set(id, (self.get(id) ?? 0) + (profile.timeDeltas?.[index] ?? 0)));
      const validatorNodes = profile.nodes.filter(({ callFrame }) => {
        const location = validatorLocations.get(callFrame.url.split('/').at(-1) ?? '');
        if (!location || callFrame.lineNumber < 0 || callFrame.columnNumber < 0) return false;
        const offset = location.lineOffsets[callFrame.lineNumber] + callFrame.columnNumber;
        return offset >= location.start && offset < location.end;
      });
      const coverageEvidence = coverage ? (await session.send('Profiler.takePreciseCoverage')).result.flatMap(script => {
        const location = validatorLocations.get(script.url.split('/').at(-1) ?? '');
        if (!location) return [];
        const hit = script.functions.filter(fn => fn.ranges[0].startOffset <= location.marker && fn.ranges[0].endOffset > location.marker)
          .sort((left, right) => left.ranges[0].endOffset - left.ranges[0].startOffset - (right.ranges[0].endOffset - right.ranges[0].startOffset))[0];
        const exact = hit && Math.abs(hit.ranges[0].startOffset - location.start) < 24 && Math.abs(hit.ranges[0].endOffset - location.end) < 24;
        return [{ url: script.url, function: location.name, count: exact ? hit.ranges[0].count : null, start: location.start, end: location.end }];
      }) : undefined;
      const profileFile = `${label}.cpuprofile`; await fs.writeFile(path.join(output, profileFile), JSON.stringify(profile));
      const top = profile.nodes.map(node => ({ name: node.callFrame.functionName, url: node.callFrame.url, line: node.callFrame.lineNumber + 1,
        column: node.callFrame.columnNumber + 1, selfMs: (self.get(node.id) ?? 0) / 1000 })).sort((left, right) => right.selfMs - left.selfMs).slice(0, 16);
      report.metrics[label] = { file: `${label}.json`, profile: profileFile, inputCount: raw?.inputCount, frames: raw?.frameGaps, longTasks: raw?.raw.longTasks,
        dispatchDelay: raw?.dispatchDelay, signals: raw && Object.fromEntries(Object.entries(raw.signals).map(([name, signal]) => [name, { updates: signal.updates, inputToPaint: signal.pairedInputToPaintOpportunity }])),
        regions: raw?.regions, top, validatorFrames: validatorNodes.map(node => ({ id: node.id, ...node.callFrame })), coverageEvidence,
        mainLoop: await app.evaluate(() => (globalThis as MainGlobal).stutterFinishLoop?.()) };
      if (raw) {
        const textWatch = new Set(config.watch.filter(watch => watch.read === 'value' || watch.read === 'text').map(watch => watch.name));
        const record = structuredClone(raw);
        for (const name of textWatch) {
          const signal = record.raw.signals[name], compact = (value: typeof signal.baseline) => typeof value === 'string' ? `sha256:${digest(value)};characters:${value.length}` : value;
          signal.baseline = compact(signal.baseline); signal.updates.forEach(update => { update.value = compact(update.value); });
          record.signals[name] = { ...record.signals[name], baseline: compact(record.signals[name].baseline), last: compact(record.signals[name].last) };
        }
        await fs.writeFile(path.join(output, `${label}.json`), JSON.stringify(record));
      }
      if (phase === 'after' && coverage) {
        assert.deepEqual(validatorNodes, [], '主页面 CPU 样本出现整作品校验器调用栈。');
        assert.ok(!coverageEvidence?.some(entry => entry.count !== null && entry.count !== 0), '诊断重放中主页面运行了整作品校验器。');
      }
    }
  } finally { await session.detach().catch(() => undefined); await app.evaluate(() => (globalThis as MainGlobal).stutterFinishLoop?.()).catch(() => undefined); }
}

async function selectFlow(run: Run) {
  const { page, fixture } = run;
  await page.locator('[data-workspace-tab="script"]').click(); await mode(page, '流程编辑').click();
  const chapter = dir(page).getByRole('button', { name: fixture.chapter.name, exact: true });
  await chapter.click(); await expect(page.locator(flowSelector)).toHaveAttribute('data-flow-scope', `chapter:${fixture.chapter.id}`);
  const target = fixture.target, scene = fixture.initial.scenes.find(item => item.id === target.sceneId)!;
  const sceneTree = chapter.locator('xpath=ancestor::div[contains(@class,"chapter-tree")][1]').locator('.scene-row').filter({ hasText: scene.name }).first().locator('..');
  const siblings = fixture.initial.nodes.filter(node => node.sceneId === scene.id), rows = sceneTree.locator('.tree-node');
  await expect(rows).toHaveCount(siblings.length); await rows.nth(siblings.findIndex(node => node.id === target.id)).click();
  await expect(page.locator(cardSelector(fixture))).toHaveClass(/selected/);
  await page.locator(viewportSelector).evaluate(async element => {
    let previous = '', stable = 0;
    for (let frame = 0; frame < 150; frame++) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      const current = element.getAttribute('style') ?? ''; stable = current && current === previous ? stable + 1 : 0; previous = current;
      if (stable >= 8) return;
    }
    throw new Error('流程画布定位未停稳。');
  });
  await expect(page.locator(cardInputSelector(fixture))).toBeVisible();
}

async function panePoint(page: Page) {
  return page.locator(`${flowSelector} .react-flow__pane`).evaluate(element => {
    const rect = element.getBoundingClientRect();
    for (const horizontal of [.09, .91, .25, .75, .12, .88, .5]) for (const vertical of [.12, .86, .25, .65, .5]) {
      const x = rect.left + horizontal * rect.width, y = rect.top + vertical * rect.height, hit = document.elementFromPoint(x, y);
      if (hit?.closest('.react-flow__pane') === element && !hit.closest('.react-flow__node,.react-flow__edge,.nowheel,.react-flow__panel')) return { x, y };
    }
    throw new Error('找不到能命中空白画布的坐标。');
  });
}

async function scrollFlow(run: Run, state: 'saved' | 'dirty', surface: 'card' | 'canvas', notify = false) {
  const { page, fixture, file, report } = run, label = `${state}-${surface}-${notify ? 'notice-' : ''}wheel`;
  await run.mark(label);
  const input = cardInputSelector(fixture), card = page.locator(input), canvas = surface === 'canvas';
  if (!canvas) assert.ok(await card.evaluate(element => element.scrollHeight - element.clientHeight) > 100, '段落正文没有真实滚动空间。');
  const initialHash = await fileHash(file), active = await card.getAttribute('data-active-line-id'), preview = await page.locator(previewSelector).getAttribute('data-preview-key');
  const point = canvas ? await panePoint(page) : await scalePoint(card); await page.mouse.move(point.x, point.y);
  const result = await sample(run, label, { input: { type: 'wheel', selector: canvas ? flowSelector : input },
    watch: [attr('viewport', viewportSelector, 'style'), { name: 'scrollTop', selector: input, read: 'scrollTop' }, attr('activeLine', input, 'data-active-line-id'), attr('preview', previewSelector, 'data-preview-key'), { name: 'status', selector: '.status-message', read: 'text' }],
    regions: [{ name: 'directory', selector: '.story-directory' }, { name: 'preview', selector: previewSelector }] }, async () => {
    const start = performance.now(); let index = 0;
    do {
      const direction = Math.floor(index++ / 10) % 2 ? -1 : 1;
      if (notify && index === 12) {
        await run.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('studio:runtime', {
          kind: 'preview', phase: 'idle', message: '验收注入：滚动期间仅更新状态提示',
        }));
      }
      await page.mouse.wheel(0, (canvas ? -15 : 43) * direction);
      await waitFramesFor(page, 45);
    } while (performance.now() - start < 12400);
  });
  const span = result.raw.events.at(-1)!.at - result.raw.events[0].at;
  assert.ok(span >= 12000 && result.inputCount > 12, `未覆盖独立的 12 秒真实滚动：${span}ms / ${result.inputCount}`);
  assert.ok(result.signals[canvas ? 'viewport' : 'scrollTop'].updates >= 4, '真实滚轮没有驱动相应可见状态。');
  if (!canvas) { assert.equal(result.signals.viewport.updates, 0); assert.equal(result.signals.activeLine.updates, 0); assert.equal(result.signals.preview.updates, 0); }
  assert.equal(await page.locator(previewSelector).getAttribute('data-preview-key'), preview);
  if (!canvas) assert.equal(await card.getAttribute('data-active-line-id'), active);
  await expect(dirty(page)).toHaveCount(state === 'saved' ? 0 : 1);
  assert.equal(await fileHash(file), initialHash, '仅滚动时写入了作品主文件。');
  if (notify) {
    const statuses = result.raw.signals.status.updates.map(update => update.value);
    assert.ok(statuses.includes('验收注入：滚动期间仅更新状态提示'));
    assert.ok(statuses.includes('就绪'), '没有覆盖六秒后状态提示复原引起的根视图更新。');
  }
  report.evidence[label] = { trustedEventSpanMs: span, primarySha256: initialHash, selectedLine: active, preview,
    notification: notify ? '隔离主进程注入正常 idle 状态包，未启动游戏；断言提示出现和六秒后消失，实际滚轮持续进行。' : undefined };
}

async function panFlow(run: Run) {
  const { page } = run, point = await panePoint(page);
  await run.mark('saved-canvas-middle-pan');
  await page.mouse.move(point.x, point.y); await page.mouse.down({ button: 'middle' });
  try {
    const result = await sample(run, 'saved-canvas-middle-pan', { input: { type: 'pointermove', selector: flowSelector }, watch: [attr('viewport', viewportSelector, 'style')] }, async () => {
      for (const delta of [32, 6, 50, 0]) { await page.mouse.move(point.x + delta, point.y + delta / 3, { steps: 12 }); await scaleFrames(page, 2); }
    });
    assert.ok(result.inputCount >= 4 && result.signals.viewport.updates >= 2, '鼠标中键平移没有带动画布。');
  } finally { await page.mouse.up({ button: 'middle' }); }
  await expect(dirty(page)).toHaveCount(0);
}

async function selectText(input: Locator, words: string, end = true) {
  const original = await input.inputValue(), start = original.indexOf(words);
  assert.ok(start >= 0 && original.indexOf(words, start + words.length) < 0, '目标台词在实际文本框不唯一。');
  const offset = end ? start + words.length : original.lastIndexOf('\n', start) + 1;
  await input.focus();
  await input.evaluate((element: HTMLTextAreaElement, offset) => element.setSelectionRange(offset, offset), offset);
  return { original, offset };
}

async function typeSeries(run: Run, label: string, input: Locator, config: ScaleProbe, words: string, count: number, tag: string, quiet: boolean) {
  const { page } = run, { original, offset } = await selectText(input, words);
  const tokens = Array.from({ length: count }, (_, index) => `${tag}${String(index + 1).padStart(2, '0')}`), suffix = tokens.join('');
  const edited = original.slice(0, offset) + suffix + original.slice(offset);
  await run.mark(label);
  const result = await sample(run, label, config, async () => {
    for (const [index, token] of tokens.entries()) { await page.keyboard.insertText(token); if (index < tokens.length - 1) await waitFramesFor(page, 200); }
    if (quiet) await waitFramesFor(page, 2500);
    await expect(input).toHaveValue(edited, { timeout: 45000 });
  });
  assert.deepEqual(result.raw.events.map(entry => entry.text), tokens, '采样时没有收到全部可信中文输入。');
  assert.ok(result.signals.textarea.pairedInputToPaintOpportunity.count > 0);
  const first = result.raw.events[0].at, last = result.raw.events.at(-1)!.at;
  run.report.evidence[label] = { intendedSpacingMs: 200, actualSpacing: scaleSummary(scaleGaps(result.raw.events.map(entry => entry.at))),
    typingDurationMs: last - first, quietMs: result.raw.end - last, quietFrames: scaleSummary(scaleGaps(result.raw.frames.filter(time => time > last))), quietTasks: result.raw.longTasks.filter(task => task.at >= last) };
  return { original, offset, suffix, edited };
}

async function recovery(run: Run, valid: (project: Project) => boolean) {
  let evidence: { savedAt: number; bytes: number; sha256: string } | undefined;
  await expect.poll(async () => {
    try {
      const bytes = await fs.readFile(run.file + '.autosave'), envelope = JSON.parse(bytes.toString('utf8')) as { project: Project; savedAt: number; projectDirty: boolean };
      if (envelope.projectDirty && envelope.project.id === run.fixture.initial.id && valid(envelope.project)) { evidence = { savedAt: envelope.savedAt, bytes: bytes.length, sha256: digest(bytes) }; return true; }
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    return false;
  }, { timeout: 45000, intervals: [120, 250, 500] }).toBe(true);
  return evidence;
}

async function save(run: Run) {
  await button(run.page, '保存工程').click(); await expect(dirty(run.page)).toHaveCount(0, { timeout: 45000 });
  await expect(run.page.locator('.status-message')).toContainText('工程已保存', { timeout: 45000 });
  const saved = await readStutterProject(run.file);
  await fs.writeFile(path.join(run.output, 'saved-project.json'), JSON.stringify(saved, null, 2));
  return saved;
}

async function flow(run: Run) {
  const { page, fixture, report } = run, { initial, target } = fixture;
  await selectFlow(run); await readyDiagnostics(page);
  const selector = cardInputSelector(fixture), input = page.locator(selector), container = page.locator(cardSelector(fixture));
  const scroll = report.suite !== 'stress';
  if (scroll) {
    await scrollFlow(run, 'saved', 'card'); await scrollFlow(run, 'saved', 'card', true); await scrollFlow(run, 'saved', 'canvas'); await panFlow(run);
    await selectFlow(run); await run.shot('01-saved-flow');
  }
  await container.getByRole('button', { name: '编辑段落台词', exact: true }).click();
  const source = await input.inputValue();
  const line = target.lines.find(line => !line.silent && line.text.trim() && !line.text.includes('\n') && source.includes(line.text) && source.indexOf(line.text) === source.lastIndexOf(line.text));
  assert.ok(line, '没有能唯一定位的台词，不猜测编辑对象。');
  const edited = await typeSeries(run, 'flow-typing', input, { input: { type: 'beforeinput', selector }, watch: [{ name: 'textarea', selector, read: 'value' },
    { name: 'preview', selector: `${previewSelector} .ui-dialogue-preview`, read: 'text' }] }, line.text, 8, '流', !scroll);
  await expect(input).toHaveAttribute('data-active-line-id', line.id); await expect(page.locator(previewSelector)).toHaveAttribute('data-preview-key', `${target.id}/${line.id}`);
  const text = line.text + edited.suffix;
  await expect(dirty(page)).toHaveCount(1);
  if (scroll) { await scrollFlow(run, 'dirty', 'card'); await scrollFlow(run, 'dirty', 'canvas'); }
  report.evidence.flowRecovery = await recovery(run, project => lookupPassage(project, target.id).lines.some(item => item.id === line.id && item.text === text));
  await input.press('Control+z'); await expect(input).not.toHaveValue(edited.edited);
  await input.press('Control+y'); await expect(input).toHaveValue(edited.edited);
  await input.press('Escape'); const saved = await save(run);
  assert.deepEqual(saved.nodes, initial.nodes.map(node => node.id === target.id ? { ...target, lines: target.lines.map(item => item.id === line.id ? { ...item, text } : item) } : node));
  assert.deepEqual(saved.assets, initial.assets);
  await run.shot('02-flow-edit');
  return { saved, lineId: line.id, text };
}

async function reopen(run: Run) {
  const { page, file, fixture } = run;
  const loaded = await page.evaluate(async file => (await window.studio!.openRecentProject!(file))?.path, file);
  assert.equal(loaded?.toLowerCase(), file.toLowerCase());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.project-title strong')).toHaveText(fixture.initial.name, { timeout: 60000 });
  await readyDiagnostics(page); await run.generation(); await expect(dirty(page)).toHaveCount(0);
}

async function actionMenus(run: Run) {
  const { page, fixture, report } = run, before = await readStutterProject(run.file);
  await run.mark('动作菜单可用性、实际添加与一次撤销');
  const input = page.locator(cardInputSelector(fixture));
  const selectedLine = await input.getAttribute('data-active-line-id') || fixture.target.lines[0].id;
  const catalog = stageActionCatalog(before), menu = page.getByLabel('添加演出动作', { exact: true });
  await expect(menu).toBeVisible();
  const options = await menu.locator('option').evaluateAll(elements => elements.map(element => ({ value: (element as HTMLOptionElement).value, disabled: (element as HTMLOptionElement).disabled })));
  for (const option of options.filter(option => option.value)) assert.equal(option.disabled, !catalog.has(option.value as Parameters<typeof catalog.has>[0]));
  await menu.selectOption('pause');
  const added = await save(run), line = lookupPassage(added, fixture.target.id).lines.find(item => item.id === selectedLine);
  assert.ok(line);
  const original = lookupPassage(before, fixture.target.id).lines.find(item => item.id === selectedLine)!;
  assert.deepEqual(line.actions, [...original.actions, { kind: 'pause', seconds: 1 }]);
  await button(page, '撤销').click();
  assert.deepEqual(await save(run), before);
  const scene = page.locator('.scene-instance-editor');
  await scene.locator('summary').click();
  await page.getByLabel('添加场景入场动作', { exact: true }).selectOption('pause');
  const entered = await save(run), oldScene = before.scenes.find(item => item.id === fixture.target.sceneId)!;
  assert.deepEqual(entered.scenes.find(item => item.id === oldScene.id)?.entryActions, [...oldScene.entryActions ?? [], { kind: 'pause', seconds: 1 }]);
  await button(page, '撤销').click();
  assert.deepEqual(await save(run), before);
  await run.shot('03-action-menus');
  report.checks.push('两张动作菜单保持可用项，实际添加默认动作，一次撤销后保存内容完全恢复');
}

async function text(run: Run, baseline: Project) {
  const { page, fixture, report } = run, selector = 'textarea.text-source-input', input = page.locator(selector);
  await mode(page, '文本编辑').click();
  const chapter = dir(page).getByRole('button', { name: fixture.chapter.name, exact: true });
  if (await chapter.getAttribute('aria-expanded') === 'false') await chapter.click();
  const scene = baseline.scenes.find(item => item.id === fixture.target.sceneId)!;
  await dir(page).locator('.scene-row button[title]').filter({ hasText: scene.name }).first().click();
  await dir(page).getByRole('button', { name: fixture.target.name, exact: true }).click();
  const words = lookupPassage(baseline, fixture.target.id).lines[1].text;
  await expect(input).toHaveValue(new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), { timeout: 60000 });
  await readyDiagnostics(page);
  const config: ScaleProbe = { input: { type: 'beforeinput', selector }, watch: [{ name: 'textarea', selector, read: 'value' }, attr('diagnostics', '.story-text-draft-note', 'data-has-errors')] };
  const edits = await typeSeries(run, 'last-chapter-typing', input, config, words, 12, '文', true);
  const finalWords = words + edits.suffix;
  report.evidence.textRecovery = await recovery(run, project => !!project.scriptText?.content.includes(finalWords));
  const saved = await save(run);
  assert.ok(saved.scriptText?.content.includes(finalWords)); assert.deepEqual(saved.nodes, baseline.nodes);
  await run.shot('03-text-edit');
  await run.mark('renderer-validation-diagnostic-replay');
  await selectText(input, finalWords);
  await sample(run, 'validator-diagnostic-replay', config, async () => {
    await page.keyboard.insertText('剖析'); await expect(input).not.toHaveValue(edits.edited); await waitFramesFor(page, 400); await readyDiagnostics(page);
  }, true);
  await input.press('Control+z'); await expect(input).toHaveValue(edits.edited);
  await run.mark('即时错误、后台定位、撤销与过期回传');
  const missing = '滚动回归不存在的配音素材', bad = `@配音：${missing}\n`;
  const note = page.locator('.story-text-draft-note'), issue = page.locator('.problems-panel .diagnostic-main.error').filter({ hasText: missing });
  const insertInvalid = async () => { await selectText(input, finalWords, false); await page.keyboard.insertText(bad); };
  await insertInvalid(); await expect(note).toHaveAttribute('data-has-errors', 'true', { timeout: 60000 });
  await readyDiagnostics(page); await page.locator(statusSelector).click(); await expect(issue).toHaveCount(1, { timeout: 60000 }); await issue.click();
  await expect(input).toBeFocused(); assert.ok((await input.evaluate((element: HTMLTextAreaElement) => element.value.slice(element.selectionStart, element.selectionEnd))).includes(missing));
  await expect(page.locator('.text-gutter-row button.has-issue[title*="滚动回归不存在的配音素材"]').first()).toBeVisible();
  await run.shot('04-located-diagnostic');
  await input.press('Control+z'); await expect(input).toHaveValue(edits.edited); await readyDiagnostics(page); await expect(issue).toHaveCount(0);
  await insertInvalid(); await input.press('Control+z'); await expect(input).toHaveValue(edits.edited); await waitFramesFor(page, 900); await readyDiagnostics(page);
  await expect(issue).toHaveCount(0); await expect(note).toHaveAttribute('data-has-errors', 'false');
  await button(page, '关闭问题面板').click(); await reopen(run); await page.locator('[data-workspace-tab="script"]').click(); await mode(page, '文本编辑').click();
  await expect(input).toHaveValue(edits.edited, { timeout: 60000 }); assert.deepEqual(await readStutterProject(run.file), saved);
}

async function timeline(run: Run) {
  const { page, file } = run, initial = await readStutterProject(file), { graph, model } = denseTimeline(initial);
  await run.mark('48 片段真实拖动、取消、保存与撤销');
  await page.locator('[data-workspace-tab="assets"]').click();
  const browser = page.locator('.content-workspace'); await browser.getByLabel('资源显示范围', { exact: true }).selectOption('all');
  await browser.getByRole('textbox', { name: '搜索资源和蓝图', exact: true }).fill(graph.name);
  await browser.locator(`[data-content-key="timeline:${denseId}"]`).dblclick();
  const surface = page.getByLabel('时间轴画布', { exact: true }); await expect(surface.locator('.timeline-clip')).toHaveCount(48);
  const original = model.clips.find(clip => clip.trackId === model.tracks[0].id && clip.at === 0)!;
  const selector = `.timeline-clip[data-node-id="${CSSid(original.nodeId)}"]`, clip = page.locator(selector);
  await page.getByLabel('时间轴吸附', { exact: true }).uncheck();
  for (const cancelled of [true, false]) {
    await clip.scrollIntoViewIfNeeded(); const point = await scalePoint(clip);
    await page.mouse.move(point.x, point.y); await page.mouse.down();
    try {
      const measured = await sample(run, cancelled ? 'timeline-cancel' : 'timeline-release', { input: { type: 'pointermove', selector, held: true }, watch: [attr('clip', selector, 'data-start')] }, async () => {
        for (const delta of [32, 16, 60]) { await page.mouse.move(point.x + delta, point.y, { steps: 9 }); await scaleFrames(page, 2); }
        await expect(clip).not.toHaveAttribute('data-start', '0');
      });
      assert.ok(measured.inputCount > 2 && measured.signals.clip.updates >= 2);
      if (cancelled) await page.keyboard.press('Escape');
    } finally { await page.mouse.up(); }
    if (cancelled) { await expect(clip).toHaveAttribute('data-start', '0'); await expect(dirty(page)).toHaveCount(0); assert.deepEqual(await readStutterProject(file), initial); }
  }
  const moved = await save(run), after = denseTimeline(moved).model, changed = after.clips.find(clip => clip.nodeId === original.nodeId)!;
  assert.ok(changed.at > 0); const byId = (entry: typeof model) => entry.clips.filter(clip => clip.nodeId !== original.nodeId).sort((left, right) => left.nodeId.localeCompare(right.nodeId));
  assert.deepEqual(byId(after), byId(model)); assert.deepEqual(moved.nodes, initial.nodes);
  await run.shot('05-timeline-drag'); await button(page, '撤销').click(); await expect(clip).toHaveAttribute('data-start', '0');
  assert.deepEqual(await save(run), initial);
}

async function runSuite(suite: StutterSuite) {
  const output = await fs.mkdtemp(path.join(family, `run-${phase}-${suite}-`));
  const directory = path.join(output, 'fixture'), profile = path.join(output, 'profile'), file = path.join(directory, 'project', 'project.vns.json');
  const report: Report = { phase, suite, status: 'running', step: '准备隔离环境', build, checks: [], metrics: {}, evidence: { environment: { platform: os.platform(), windows: os.release(), node: process.version, model: os.cpus()[0]?.model },
    methodology: 'wheel、beforeinput 与 pointermove 均来自真实 Chromium 输入；下一次 rAF 是绘制机会而非物理呈现。滚动窗口同时启用渲染 CPU 采样；主进程事件环的 10ms 采样粒度包含自身时钟基线。CPU 与帧数据不是功能门槛。',
    validatorMethod: '用包内唯一校验文案定位编译后 validatePlaybackProject 函数；CPU 样本检查其范围与嵌套帧，额外诊断重放单独开启 V8 函数调用计数。未采到不代表绝对不会执行。' }, screenshots: [], workers: [], errors: [], pageErrors: [], workerErrors: [], consoleErrors: [] };
  const write = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  const mark = async (step: string) => { report.step = step; console.log(`[${phase}/${suite}] ${step}`); await write(); };
  console.log(output); let app: ElectronApplication | undefined, page: Page | undefined, originalHash: string | undefined;
  const previous = new Map<string, string | undefined>();
  try {
    assert.equal((await fs.realpath(output)).toLowerCase(), output.toLowerCase());
    for (const [name, location] of Object.entries({ VNS_TEST_ROOT: directory, VNS_CONTENT_ROOT: path.join(directory, 'content'), APPDATA: path.join(profile, 'roaming'), LOCALAPPDATA: path.join(profile, 'local'), TEMP: path.join(profile, 'tmp'), TMP: path.join(profile, 'tmp'), TMPDIR: path.join(profile, 'tmp') })) {
      previous.set(name, process.env[name]); await fs.mkdir(location, { recursive: true }); process.env[name] = location;
    }
    if (source && suite === 'source') originalHash = await fileHash(source);
    const fixture = await createStutterFixture(file, suite, source); report.fixture = fixture.stats; assert.equal(fixture.originalHash, originalHash);
    if (suite === 'similar') { assert.equal(fixture.stats.nodes, 5); assert.equal(fixture.stats.lines, 240); assert.equal(fixture.stats.assets, 600); }
    if (suite === 'stress') { assert.equal(fixture.stats.chapters, 100); assert.equal(fixture.stats.lines, 16000); }
    await mark('加载当前磁盘构建并识别诊断 Worker');
    app = await launchDesktopFixture({ root, profile, projectFile: file, timeout: 60000 });
    await app.evaluate(() => Object.defineProperty(globalThis, '__name', { value: Object, configurable: true }));
    await app.context().addInitScript('globalThis.__name ??= value => value');
    page = await app.firstWindow({ timeout: 60000 }); page.setDefaultTimeout(45000);
    const main = page, owned = app, seen = new Set<Worker>();
    main.on('worker', worker => seen.add(worker)); main.on('pageerror', error => report.pageErrors.push(error.message));
    main.on('console', event => { if (event.type() === 'error') { report.consoleErrors.push(event.text()); if (/worker|project-diagnostics/i.test(event.location().url + event.text())) report.workerErrors.push(event.text()); } });
    main.on('requestfailed', request => { if (/project-diagnostics\.worker/.test(request.url())) report.workerErrors.push(`${request.url()}: ${request.failure()?.errorText}`); });
    await owned.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize(); window.setContentSize(1600, 1000); window.webContents.setBackgroundThrottling(false); window.show(); window.focus(); });
    await main.evaluate('globalThis.__name ??= value => value');
    await expect(main.locator('.project-title strong')).toHaveText(fixture.initial.name, { timeout: 60000 });
    assert.equal(path.resolve(fileURLToPath(main.url())), path.join(dist, 'index.html'));
    assert.equal((await main.locator('.project-title').getAttribute('title'))?.toLowerCase(), file.toLowerCase());
    await main.evaluate(() => document.fonts.ready.then(() => undefined));
    report.evidence.browser = await main.evaluate(() => ({ width: innerWidth, height: innerHeight, scale: devicePixelRatio, visibility: document.visibilityState, timeOrigin: performance.timeOrigin, longTasks: PerformanceObserver.supportedEntryTypes.includes('longtask'), userAgent: navigator.userAgent }));
    assert.equal(await main.evaluate(() => document.visibilityState), 'visible');
    const generation = async () => {
      const urls = main.workers().map(worker => worker.url()); main.workers().forEach(worker => seen.add(worker));
      report.workers.push({ generation: report.workers.length + 1, urls, seen: [...seen].map(worker => worker.url()) });
      if (phase === 'after') { assert.equal(urls.length, 1, '主页面应仅有一个真实专用 Worker。'); const worker = fileURLToPath(urls[0]); assert.equal(path.dirname(worker).toLowerCase(), path.join(dist, 'assets').toLowerCase()); assert.match(path.basename(worker), /^project-diagnostics\.worker[-.].*\.js$/); assert.ok(build['dist/assets/' + path.basename(worker)]); }
    };
    await readyDiagnostics(main); await generation();
    report.evidence.idleFrames = scaleSummary(scaleGaps(await scaleFrames(main, 40)));
    const shot = async (name: string) => { assert.equal((await main.locator('.project-title').getAttribute('title'))?.toLowerCase(), file.toLowerCase()); await main.screenshot({ path: path.join(output, name + '.png'), timeout: 20000 }); report.screenshots.push(name + '.png'); };
    const run = { app: owned, page: main, fixture, file, output, report, mark, shot, generation };
    const edited = await flow(run); report.checks.push(suite === 'stress' ? '大工程流程卡输入与恢复、撤销重做、保存' : '五次 12 秒真实滚轮（含状态包注入及提示消失）、独立中键平移、流程卡输入、恢复、撤销重做、保存');
    if (suite === 'stress') { await text(run, edited.saved); report.checks.push('末章连续输入、自动恢复、后台错误定位、撤销与重开'); await timeline(run); report.checks.push('48 片段拖动预览、取消、松手提交、撤销读回'); }
    else { await reopen(run); await selectFlow(run); assert.ok((await main.locator(cardInputSelector(fixture)).inputValue()).includes(edited.text)); assert.deepEqual(await readStutterProject(file), edited.saved); report.checks.push('同一工程从磁盘重开，台词和全部节点保留'); if (phase === 'after') await actionMenus(run); }
    await readyDiagnostics(main); await generation(); assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.workerErrors, []);
    assert.deepEqual(await fingerprint(), build); report.status = 'passed';
  } catch (error) {
    report.errors.push(brief(error));
    if (page && !page.isClosed()) try { await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 12000 }); report.screenshots.push('failure.png'); } catch (capture) { report.errors.push(brief(capture)); }
  } finally {
    if (app) {
      const child = app.process(), exited = () => child.exitCode !== null || child.signalCode !== null; let normalClose = false;
      try {
        assert.ok(!exited(), 'Electron 在正常关窗前意外退出。');
        await app.evaluate(({ BrowserWindow }) => { setImmediate(() => { for (const window of BrowserWindow.getAllWindows()) window.close(); }); });
        await expect.poll(exited, { timeout: 18000 }).toBe(true); normalClose = child.exitCode === 0 && child.signalCode === null; assert.ok(normalClose, '正常关窗没有得到退出码 0。');
      } catch (error) { report.errors.push(brief(error)); if (!exited()) await app.close().catch(stop => report.errors.push(brief(stop))); }
      report.process = { pid: child.pid, normalClose, exitCode: child.exitCode, signal: child.signalCode };
    }
    for (const [name, value] of previous) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    try {
      if (originalHash && source) { const after = await fileHash(source); report.evidence.original = { source, before: originalHash, after }; assert.equal(after, originalHash, '原工程发生变动；不尝试恢复用户文件。'); }
    } catch (error) { report.errors.push(brief(error)); }
    try {
      assert.ok(!app || report.process?.exitCode !== null && report.process?.exitCode !== undefined || report.process?.signal, '不清理仍在使用的隔离目录。');
      report.cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']); assert.deepEqual(report.cleanup.errors, []);
    } catch (error) { report.errors.push(brief(error)); }
    if (report.errors.length || report.pageErrors.length || report.workerErrors.length || report.status !== 'passed') report.status = 'failed';
    await write(); console.log(`${report.status}: ${path.join(output, 'report.json')}`); if (report.errors.length) console.error(report.errors.join('\n'));
  }
  return report.status === 'passed';
}

for (const suite of suites.filter(suite => only === 'all' || only === suite)) if (!await runSuite(suite)) process.exitCode = 1;
