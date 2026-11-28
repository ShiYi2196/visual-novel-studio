import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { availablePerformanceBlueprints, installPerformanceBlueprint } from '../src/core/builtin-performances';
import { assetFiles, projectSchema } from '../src/core/model';
import { projectGraphs } from '../src/core/project-resources';
import { saveProject } from '../src/desktop/project-store';
import { verifyBatchPose } from './lib/chapter-batch-poses';
import { diagnoseChapterPlayback } from './lib/chapter-preview-trace';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(path.resolve('.').toLowerCase(), root.toLowerCase());
assert.ok(!process.env.VNS_INSTALLED_EXE);
const template = path.join(root, 'resources/templates/aihong'), source = path.join(template, 'project.vns.json');
const diagnose = process.argv.includes('--diagnose'), batchPoses = process.argv.includes('--batch-poses');
const baselineId = process.argv.find(arg => arg.startsWith('--compare='))?.slice('--compare='.length);
const onlyBatch = batchPoses && !baselineId;
const family = path.join(root, 'artifacts/chapter-preview-performance'), tag = diagnose ? 'diagnose' : onlyBatch ? 'batch-poses' : process.argv.includes('--baseline') ? 'baseline' : 'final';
const textChapter = process.argv.includes('--text');
if (diagnose) assert.ok(textChapter && !batchPoses && !process.argv.includes('--baseline') && !baselineId, '诊断只使用独立的 --text --diagnose 模式');
if (batchPoses) assert.ok(!process.argv.includes('--baseline'), '播放 Canvas 的验收不得覆盖旧基线');
const output = path.join(family, tag + '-' + randomUUID().slice(0, 8)), projectDir = path.join(output, 'project'), file = path.join(projectDir, 'project.vns.json');
const digest = (input: Buffer | string) => createHash('sha256').update(input).digest('hex');
const viewport = { width: 1440, height: 900 }, sampleMs = 5450;
const checks: string[] = [], errors: string[] = [], samples: PlaybackSample[] = [];
const report: Record<string, unknown> = { status: 'running', tag, viewport, sampleMs, checks, errors, samples };
let app: ElectronApplication | undefined, page: Page | undefined;

function cadence(times: number[]) {
  const gaps = times.slice(1).map((at, index) => at - times[index]).sort((left, right) => left - right);
  const round = (value: number) => Math.round(value * 100) / 100;
  return { updates: times.length, perSecond: times.length > 1 ? round(1000 * (times.length - 1) / (times.at(-1)! - times[0])) : 0, firstMs: round(times[0] ?? 0), p50: round(gaps[Math.floor(gaps.length * .5)] ?? 0), p95: round(gaps[Math.floor(gaps.length * .95)] ?? 0), max: round(gaps.at(-1) ?? 0), over50: gaps.filter(gap => gap > 50).length, over100: gaps.filter(gap => gap > 100).length };
}
function denseTail(runs: PlaybackSample[]) {
  const begin = 4800, end = 5450;
  const perSignal = (stamps: number[]) => {
    const seen = stamps.filter(at => at >= begin && at < end), edges = [begin, ...seen, end];
    const gaps = edges.slice(1).map((at, index) => at - edges[index]).sort((left, right) => left - right);
    return { count: seen.length, hz: seen.length * 1000 / (end - begin), p95: gaps[Math.ceil(gaps.length * .95) - 1] };
  };
  const perRun = runs.map(run => ({ clock: perSignal(run.raw.clock), head: perSignal(run.raw.head) }));
  assert.equal(perRun.length, 3, '尾段只能对三次不冻结的真实播放求中位数');
  const median = (values: number[]) => Math.round(100 * values.sort((left, right) => left - right)[1]) / 100;
  return { begin, end, perRun, clockHz: median(perRun.map(run => run.clock.hz)), clockP95Ms: median(perRun.map(run => run.clock.p95)), headHz: median(perRun.map(run => run.head.hz)), headP95Ms: median(perRun.map(run => run.head.p95)) };
}
type PlaybackSample = Awaited<ReturnType<typeof measure>>;
async function measure(target: Page, label: string) {
  await target.evaluate(duration => {
    const scope = document.querySelector<HTMLElement>('[data-dock-panel="preview"]')!;
    const stage = scope.querySelector('.preview-stage-viewport')!, clock = scope.querySelector('[aria-label="当前预览时间"]')!;
    const startButton = scope.querySelector<HTMLElement>('[aria-label="播放预览"]')!;
    const head = document.querySelector('[role="slider"][aria-label="时间轴播放头"]')!;
    let finish = () => {}; const ended = new Promise<void>(resolve => { finish = resolve; });
    const timings = { raf: [] as number[], stage: [] as number[], clock: [] as number[], head: [] as number[], longTasks: [] as number[], start: 0, firstVisibleClock: '', lastClock: '', stop: () => {}, ended,
      pauseEvent: { at: 0, clicked: false, phase: '', clock: '', head: '', error: '' } };
    (window as unknown as { chapterPerf: typeof timings }).chapterPerf = timings;
    startButton.addEventListener('click', () => {
      timings.start = performance.now(); let frame = 0, previousClock = clock.textContent, previousHead = head.getAttribute('aria-valuenow');
      let changed = false;
      const observer = new MutationObserver(() => { changed = true; });
      observer.observe(stage, { subtree: true, childList: true, attributes: true, attributeFilter: ['transform', 'opacity', 'cx', 'cy', 'r', 'intercept', 'style'] });
      const drawArrays = WebGLRenderingContext.prototype.drawArrays;
      WebGLRenderingContext.prototype.drawArrays = function(...args) { const result = drawArrays.apply(this, args); if (this.canvas instanceof HTMLCanvasElement && stage.contains(this.canvas)) changed = true; return result; };
      const clearRect = CanvasRenderingContext2D.prototype.clearRect;
      CanvasRenderingContext2D.prototype.clearRect = function(...args) { const result = clearRect.apply(this, args); if (this.canvas.hasAttribute('data-glyph-batch') && stage.contains(this.canvas)) changed = true; return result; };
      const long = new PerformanceObserver(list => timings.longTasks.push(...list.getEntries().map(entry => entry.duration)));
      long.observe({ entryTypes: ['longtask'] });
      const step = () => {
        const at = performance.now() - timings.start; timings.raf.push(at);
        if (changed) { timings.stage.push(at); changed = false; }
        const shown = clock.textContent ?? '', position = head.getAttribute('aria-valuenow');
        if (shown !== previousClock) { timings.clock.push(at); previousClock = shown; if (!timings.firstVisibleClock) timings.firstVisibleClock = shown; timings.lastClock = shown; }
        if (position !== previousHead) { timings.head.push(at); previousHead = position; }
        frame = requestAnimationFrame(step);
      };
      timings.stop = () => { observer.disconnect(); long.disconnect(); WebGLRenderingContext.prototype.drawArrays = drawArrays; CanvasRenderingContext2D.prototype.clearRect = clearRect; cancelAnimationFrame(frame); };
      frame = requestAnimationFrame(step);
      setTimeout(() => {
        timings.pauseEvent.at = performance.now() - timings.start; timings.stop();
        timings.pauseEvent.phase = scope.querySelector('[data-preview-phase]')?.getAttribute('data-preview-phase') ?? '';
        timings.pauseEvent.clock = clock.textContent ?? ''; timings.pauseEvent.head = head.getAttribute('aria-valuenow') ?? '';
        const button = scope.querySelector<HTMLButtonElement>('button[aria-label="暂停预览"]');
        try { if (button && !button.disabled) { button.click(); timings.pauseEvent.clicked = true; } }
        catch (error) { timings.pauseEvent.error = String(error); }
        finally { finish(); }
      }, Math.max(0, duration - (performance.now() - timings.start)));
    }, { once: true, capture: true });
  }, sampleMs);
  await target.getByRole('button', { name: '播放预览', exact: true }).click();
  const raw = await target.evaluate(async () => {
    const timings = (window as unknown as { chapterPerf: { raf: number[]; stage: number[]; clock: number[]; head: number[]; longTasks: number[]; start: number; firstVisibleClock: string; lastClock: string; pauseEvent: { at: number; clicked: boolean; phase: string; clock: string; head: string; error: string }; stop(): void; ended: Promise<void> } }).chapterPerf;
    await timings.ended; const { stop, ended, ...data } = timings; return data;
  });
  report.failedPlayback = { label, raw };
  assert.ok(raw.pauseEvent.clicked && !raw.pauseEvent.error && raw.pauseEvent.phase !== 'finished' && raw.pauseEvent.at < 7000, '5.45秒暂停回调没有在整段结束前命中真实播放状态：' + JSON.stringify(raw.pauseEvent));
  await expect(target.locator('[data-dock-panel="preview"] [data-preview-phase]')).toHaveAttribute('data-preview-phase', 'paused');
  const head = target.getByRole('slider', { name: '时间轴播放头', exact: true });
  const stopped = await head.getAttribute('aria-valuenow'); await target.waitForTimeout(120); await expect(head).toHaveAttribute('aria-valuenow', stopped!);
  const windowed = (times: number[]) => times.filter(time => time <= sampleMs);
  const result = { label, raw, raf: cadence(windowed(raw.raf)), committedStage: cadence(windowed(raw.stage)), displayedTime: cadence(windowed(raw.clock)), playhead: cadence(windowed(raw.head)), pause: stopped };
  console.log(label + ': ' + JSON.stringify({ raf: result.raf, stage: result.committedStage, clock: result.displayedTime, head: result.playhead }));
  assert.ok(result.committedStage.updates >= 4 && result.displayedTime.updates >= 4 && Number(stopped) >= 5 && Number(stopped) < 7, '没有实际播放指定时间段');
  delete report.failedPlayback;
  return result;
}

async function pose(target: Page, seconds: number) {
  const head = target.getByRole('slider', { name: '时间轴播放头', exact: true });
  await head.press('Home'); for (let index = 0; index < seconds; index++) await head.press('Shift+ArrowRight');
  await expect(head).toHaveAttribute('aria-valuenow', String(seconds));
  await expect(target.getByLabel('当前预览时间', { exact: true })).toHaveText(`00:0${seconds}.00`);
  const stage = target.locator('[data-dock-panel="preview"] .preview-stage-viewport'); await expect(stage.locator('[data-glyph-error]')).toHaveCount(0);
  if (seconds === 3) await expect.poll(() => stage.locator('[data-glyph-particle]').count()).toBeGreaterThan(0);
  const geometry = await stage.evaluate(element => ({
    layers: [...element.querySelectorAll('svg[data-visual-instance]')].map(svg => ({ transform: svg.querySelector(':scope > g')?.getAttribute('transform'), opacity: svg.querySelector(':scope > g > g')?.getAttribute('opacity') })),
    glyphs: [...element.querySelectorAll('[data-glyph-particle]')].map(particle => ['cx', 'cy', 'r', 'opacity'].map(key => Number(particle.getAttribute(key)).toFixed(5))),
    ripple: element.querySelector('[data-ripple-ready]')?.getAttribute('data-ripple-ready'),
  }));
  if (textChapter) {
    const texts = await stage.locator('[data-visual-text]').allTextContents();
    assert.deepEqual(texts, ['- 记或忆 -', '- 第一回 -', '醉梦', '1645 弘光元年']);
  }
  const pixels = PNG.sync.read(await stage.screenshot({ type: 'png', scale: 'css', timeout: 15000 }));
  assert.ok(pixels.width > 240 && pixels.height > 130);
  const mean = [0, 0, 0]; for (let offset = 0; offset < pixels.data.length; offset += 4) mean.forEach((value, channel) => { mean[channel] = value + pixels.data[offset + channel]; });
  const rgb = mean.map(sum => Math.round(sum / (pixels.width * pixels.height) * 1000) / 1000); assert.ok(Math.max(...rgb) > 5, '阶段截图不应是黑帧');
  const name = 'stage-' + seconds + 's.png', bytes = PNG.sync.write(pixels); await fs.writeFile(path.join(output, name), bytes);
  return { seconds, name, width: pixels.width, height: pixels.height, rgb, layerCount: geometry.layers.length, glyphCount: geometry.glyphs.length, geometryHash: digest(JSON.stringify(geometry)), rgbaHash: digest(pixels.data), ripple: geometry.ripple };
}

await fs.mkdir(projectDir, { recursive: true });
try {
  const seed = await fs.readFile(source), project = projectSchema.parse(JSON.parse(seed.toString()));
  if (textChapter) {
    const preset = availablePerformanceBlueprints(project).find(graph => graph.chapterVariant === 'text'); assert.ok(preset);
    installPerformanceBlueprint(project, preset);
  }
  const owner = projectGraphs(project).find(graph => graph.chapterVariant === (textChapter ? 'text' : 'image'))!;
  const graph = projectGraphs(project).find(graph => graph.id === owner.nodes.find(node => node.type === 'callFunction')?.properties.graphId)!;
  assert.ok(graph?.timeline && graph.exposedInputs.some(input => input.defaultValue === (textChapter ? '醉梦' : 'ai_presentation_title_one')));
  project.resourceSettings = { ...project.resourceSettings, directory: 'assets', importMode: 'reference', syncFolders: false };
  for (const asset of project.assets) asset.externalFiles = Object.fromEntries(assetFiles(asset).map(relative => { const absolute = path.resolve(template, relative); assert.ok(absolute.startsWith(template + path.sep)); return [relative, absolute]; }));
  await saveProject(file, project); const original = await fs.readFile(file);
  const html = await fs.readFile(path.join(root, 'dist/index.html'), 'utf8');
  report.build = [...html.matchAll(/(?:src|href)="\.\/assets\/([^"?]+\.(?:js|css))"/g)].map(match => match[1]);
  report.fixture = { name: project.name, templateSha256: digest(seed), graphId: graph.id, graphName: graph.name, assets: project.assets.length, resolution: [project.width, project.height] };
  app = await launchDesktopFixture({ root, profile: path.join(output, 'profile'), projectFile: file, devUrl: '' }); page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(18000);
  await page.evaluate('globalThis.__name = value => value');
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 60000 });
  assert.equal(path.resolve(fileURLToPath(page.url())).toLowerCase(), path.join(root, 'dist/index.html').toLowerCase());
  await app.evaluate(({ BrowserWindow }, size) => { const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize(); window.setContentSize(size.width, size.height); window.webContents.setBackgroundThrottling(false); }, viewport);
  await page.locator('[data-workspace-tab="assets"]').click(); await page.getByLabel('资源显示范围', { exact: true }).selectOption('all');
  await page.getByLabel('搜索资源和蓝图', { exact: true }).fill(graph.name);
  const started = performance.now(); await page.locator(`[data-content-key="timeline:${graph.id}"]`).dblclick();
  const head = page.getByRole('slider', { name: '时间轴播放头', exact: true }); await expect(head).toBeVisible();
  await expect(page.getByLabel('时间轴预设', { exact: true })).toHaveValue('graph:' + graph.id);
  report.openMs = Math.round(performance.now() - started);
  if (diagnose) {
    await head.press('Home'); await expect(head).toHaveAttribute('aria-valuenow', '0');
    const { sample, diagnostic } = await diagnoseChapterPlayback(page, () => measure(page!, '文字版分段诊断'), path.join(root, 'dist'));
    samples.push(sample); report.diagnostic = 'diagnostic.json'; await fs.writeFile(path.join(output, 'diagnostic.json'), JSON.stringify(diagnostic, null, 2));
    checks.push('单独播放一次；用同一点击时标对齐 CDP 主线程、CPU 采样、显示更新和舞台几何；诊断结果不参与门槛判定。');
  } else if (!onlyBatch) {
    for (const label of ['首次播放', '重复播放一', '重复播放二']) { await head.press('Home'); await expect(head).toHaveAttribute('aria-valuenow', '0'); samples.push(await measure(page, label)); }
    checks.push('同一模板同一七秒章节，三次从零播放；逐刷新帧分别统计舞台的实际 DOM/波纹提交、显示时间和播放头，暂停后定位保持。');
    report.denseTail = denseTail(samples);
  }
  const poses = [await pose(page, 1), await pose(page, 3)]; assert.notEqual(poses[0].rgbaHash, poses[1].rgbaHash); assert.notEqual(poses[0].geometryHash, poses[1].geometryHash);
  report.poses = poses; checks.push('键盘定位到1秒和3秒，画面不同，实际字形粒子出现在3秒，截图和精确姿态保留。');
  if (batchPoses) {
    const session = await page.context().newCDPSession(page);
    try { const result = []; for (const seconds of [3, 5, 3.25]) result.push(await verifyBatchPose(page, session, output, seconds)); report.batchPoses = result; }
    finally { await session.detach(); }
    checks.push('3秒、5秒尾段及3.25秒密集段逐个发射器对照暂停 SVG 与播放 Canvas，最后单独全屏。仅在所有圆均离开、各发射画布透明、独立底板前景严格为零且纹理实景差异不超过1灰级时接受出画空帧。');
  }
  if (baselineId) {
    assert.match(baselineId, /^baseline-[a-f0-9]{8}$/); const reference = path.join(family, baselineId);
    const baseline = JSON.parse(await fs.readFile(path.join(reference, 'report.json'), 'utf8'));
    assert.equal(baseline.status, 'passed'); assert.deepEqual(baseline.viewport, viewport); assert.equal(baseline.sampleMs, sampleMs); assert.deepEqual(baseline.fixture, report.fixture);
    const differences = [];
    for (const [index, sample] of poses.entries()) {
      const before = baseline.poses[index]; assert.equal(before.geometryHash, sample.geometryHash, '同一定位的图层姿态、粒子中心、大小、透明度及波纹状态必须一致');
      const oldFrame = PNG.sync.read(await fs.readFile(path.join(reference, sample.name))), newFrame = PNG.sync.read(await fs.readFile(path.join(output, sample.name)));
      assert.equal(oldFrame.width, newFrame.width); assert.equal(oldFrame.height, newFrame.height);
      let sum = 0; for (let offset = 0; offset < oldFrame.data.length; offset += 4) for (let channel = 0; channel < 3; channel++) sum += Math.abs(oldFrame.data[offset + channel] - newFrame.data[offset + channel]);
      const meanRgbError = sum / (oldFrame.width * oldFrame.height * 3); assert.ok(meanRgbError < .6, '定位帧图像偏差过大：' + meanRgbError); differences.push({ seconds: sample.seconds, meanRgbError });
    }
    const midpoint = (values: number[]) => values.sort((left, right) => left - right)[Math.floor(values.length / 2)];
    const summary = (runs: PlaybackSample[]) => ({ stageHz: midpoint(runs.map(run => run.committedStage.perSecond)), stageP95Ms: midpoint(runs.map(run => run.committedStage.p95)), clockHz: midpoint(runs.map(run => run.displayedTime.perSecond)), clockP95Ms: midpoint(runs.map(run => run.displayedTime.p95)), headHz: midpoint(runs.map(run => run.playhead.perSecond)), headP95Ms: midpoint(runs.map(run => run.playhead.p95)) });
    const before = summary(baseline.samples), after = summary(samples);
    const denseBefore = denseTail(baseline.samples), denseAfter = denseTail(samples);
    report.comparison = { baseline: baselineId, differences, before, after, dense: { before: denseBefore, after: denseAfter } }; checks.push('与基线的1秒和3秒真实图比较：图层/粒子姿态一致，像素误差在容差内。');
    assert.ok(after.stageHz >= before.stageHz * 1.15 && after.stageP95Ms <= before.stageP95Ms * 1.08, '三次播放中位舞台更新率应至少改善15%，P95间隔不可明显恶化：' + JSON.stringify({ before, after }));
    assert.ok(after.clockHz >= before.clockHz * 1.15 && after.clockP95Ms <= before.clockP95Ms * 1.08, '显示时间码更新率应至少改善15%，P95间隔不可明显恶化：' + JSON.stringify({ before, after }));
    checks.push('三次播放的舞台与显示时间码更新率中位数均较基线提升至少15%，各自的P95间隔均没有明显恶化。');
    assert.ok(denseAfter.clockHz >= denseBefore.clockHz * 1.2 && denseAfter.headHz >= denseBefore.headHz * 1.2 && denseAfter.clockP95Ms <= denseBefore.clockP95Ms && denseAfter.headP95Ms <= denseBefore.headP95Ms, '密集尾段的时间码和播放头更新率必须各提升至少20%，P95间隔不得高于原基线：' + JSON.stringify({ denseBefore, denseAfter }));
    checks.push('4.8–5.45秒独立按固定窗口内的可见时间码、播放头变化次数计算，含窗首尾停顿；三轮中位更新率均至少改善20%，P95间隔不劣于旧基线。');
  }
  await expect(page.locator('.dirty-dot')).toHaveCount(0); assert.deepEqual(await fs.readFile(file), original); assert.deepEqual(await fs.readFile(source), seed); assert.deepEqual(errors, []);
  checks.push('播放与定位不写工程，随附模板未改变，实际编辑器没有抛出页面错误。'); report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); process.exitCode = 1; console.error(report.error);
  if (page && !page.isClosed()) await fs.writeFile(path.join(output, 'failure-ui.txt'), await page.locator('body').innerText().catch(() => '')).catch(() => undefined);
} finally {
  const childProcess = app?.process();
  try { if (app && childProcess) { await app.close(); await expect.poll(() => childProcess.exitCode ?? childProcess.signalCode).toBe(0); report.exit = childProcess.exitCode; } }
  catch (error) { report.exitError = String(error); report.status = 'failed'; process.exitCode = 1; }
  try { if (childProcess && childProcess.exitCode === null && childProcess.signalCode === null) throw new Error('隔离编辑器尚未退出，保留其目录。'); const cleanup = await cleanVerificationDirectories(output, ['project', 'profile']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []); }
  catch (error) { report.cleanupError = String(error); report.status = 'failed'; process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output);
}
