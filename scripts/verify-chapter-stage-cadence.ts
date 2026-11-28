import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron, expect, type CDPSession, type ElectronApplication, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { availablePerformanceBlueprints, installPerformanceBlueprint } from '../src/core/builtin-performances';
import { assetFiles, projectSchema } from '../src/core/model';
import { projectGraphs } from '../src/core/project-resources';
import { saveProject } from '../src/desktop/project-store';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const samePath = (left: string, right: string) => path.resolve(left).toLowerCase() === path.resolve(right).toLowerCase();
assert.ok(samePath(process.cwd(), root), '请从编辑器根目录执行验收。');
assert.ok(!process.env.VNS_INSTALLED_EXE, '本验收只启动指定源码构建。');
const option = (name: string) => {
  const args = process.argv.slice(2), inline = args.find(argument => argument.startsWith(name + '='));
  if (inline) return inline.slice(name.length + 1);
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1]; assert.ok(value && !value.startsWith('--'), '缺少参数：' + name); return value;
};
const scenario = option('--scenario') ?? 'both';
assert.ok(scenario === 'story' || scenario === 'text' || scenario === 'both');
const buildRoot = path.resolve(option('--build-root') ?? root);
const label = option('--label') ?? (samePath(buildRoot, root) ? 'current' : 'baseline');
assert.match(label, /^[a-zA-Z0-9_-]{1,32}$/);
const repeats = Number(option('--runs') ?? 3);
assert.ok(Number.isInteger(repeats) && repeats >= 1 && repeats <= 7);
const diagnostics = !process.argv.includes('--no-diagnostic');
const family = path.join(root, 'artifacts/chapter-playback-2026-11-26');
const output = path.join(family, `${label}-${randomUUID().slice(0, 8)}`);
const contentRoot = path.join(root, 'resources');
const template = path.join(contentRoot, 'templates/aihong');
const source = path.join(template, 'project.vns.json');
const projectDir = path.join(output, 'project'), profile = path.join(output, 'profile');
const file = path.join(projectDir, 'project.vns.json');
const viewport = { width: 1440, height: 900 }, sampleMs = 5350, dragRuns = 5;
const stageSelector = '.preview-stage-viewport';
const timelineHead = '[role="slider"][aria-label="时间轴播放头"]';
const selectors = { story: '.story-preview-content:not(.timeline-player)', text: '[data-dock-panel="preview"] .timeline-player' };
type Scenario = keyof typeof selectors;
const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const round = (value: number) => Math.round(value * 100) / 100;
const quantile = (values: number[], fraction: number) => values.length ? round([...values].sort((left, right) => left - right)[Math.max(0, Math.ceil(values.length * fraction) - 1)]) : null;
const strictlyInside = (parent: string, child: string) => {
  const relative = path.relative(parent, child);
  return !!relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};
const errors: string[] = [], cases: Partial<Record<Scenario, Awaited<ReturnType<typeof exercise>>>> = {};
const report: Record<string, unknown> = { status: 'running', label, buildRoot, contentRoot, viewport, sampleMs, repeats, dragRuns, diagnostics, errors, cases,
  measurement: 'renderer rAF after visible-stage DOM or canvas/WebGL commits, with separate clock, playhead and rAF signals; screenshots confirm raster output separately, not compositor presentation telemetry' };
let app: ElectronApplication | undefined, page: Page | undefined;

function cadence(stamps: number[], duration: number) {
  const gaps = stamps.slice(1).map((stamp, index) => stamp - stamps[index]);
  const boundedGaps = stamps.length ? [stamps[0], ...gaps, Math.max(0, duration - stamps[stamps.length - 1])] : [duration];
  return { count: stamps.length, hz: round(1000 * stamps.length / duration), firstMs: stamps.length ? round(stamps[0]) : null,
    p50Ms: quantile(gaps, .5), p95Ms: quantile(gaps, .95), over50: gaps.filter(gap => gap > 50).length, maxMs: quantile(gaps, 1), over50IncludingEdges: boundedGaps.filter(gap => gap > 50).length };
}

async function observe(target: Page, mode: Scenario, duration: number, interaction: 'play' | 'drag', targetX?: number) {
  return target.evaluateHandle(({ selector, stageSelector, timelineHead, duration, interaction, targetX }) => {
    const preview = document.querySelector(selector)!, stage = preview.querySelector(stageSelector)!;
    const seconds = preview.querySelector<HTMLInputElement>('[aria-label="定位演出时间（秒）"]');
    const progress = preview.querySelector<HTMLElement>('.story-scrub-fill');
    const clock = preview.querySelector('[aria-label="当前预览时间"]');
    const head = progress ? null : document.querySelector(timelineHead);
    const display = () => clock?.textContent ?? seconds?.value ?? '';
    const time = () => seconds?.valueAsNumber ?? Number(head?.getAttribute('aria-valuenow') ?? 'NaN');
    const position = () => head?.getAttribute('aria-valuenow') ?? progress?.style.width ?? '';
    const signal = { raf: [] as number[], stage: [] as number[], canvas: [] as number[], clock: [] as number[], head: [] as number[], positions: [] as number[],
      phase: '', stoppedAt: 0, before: time(), hit: false, paused: false, startingPhase: '', firstVisible: null as number | null };
    const initialDisplay = display(), initialPosition = position();
    let lastDisplay = initialDisplay, lastPosition = initialPosition, changed = false, drawn = false, frame = 0, start = 0;
    let finish = () => {};
    const done = new Promise<typeof signal>(resolve => { finish = () => resolve(signal); });
    const mutations = new MutationObserver(records => {
      changed ||= records.some(record => record.type === 'childList' || record.target instanceof Element && !!record.target.closest('[data-visual-instance], .text-stage-actor, .text-stage-world, .chapter-ripple-scene'));
    });
    const drawArrays = WebGLRenderingContext.prototype.drawArrays;
    const clearRect = CanvasRenderingContext2D.prototype.clearRect;
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    const canvasDrawn = (canvas: HTMLCanvasElement | OffscreenCanvas) => {
      if (!drawn && canvas instanceof HTMLCanvasElement && canvas.width > 1 && canvas.height > 1 && stage.contains(canvas)) drawn = true;
    };
    const eventType = interaction === 'play' ? 'click' : 'pointermove';
    const stop = () => {
      document.removeEventListener(eventType, begin, true);
      clearTimeout(watchdog); clearTimeout(timer); cancelAnimationFrame(frame); mutations.disconnect();
      if (signal.hit) {
        WebGLRenderingContext.prototype.drawArrays = drawArrays;
        CanvasRenderingContext2D.prototype.clearRect = clearRect;
        CanvasRenderingContext2D.prototype.drawImage = drawImage;
      }
    };
    const watchdog = setTimeout(() => { stop(); finish(); }, duration + 15000);
    let timer: ReturnType<typeof setTimeout> | undefined;
    function begin(event: Event) {
      if (interaction === 'play') {
        if (!(event.target instanceof Element) || !preview.contains(event.target) || !event.target.closest('button.line-preview-play')) return;
      } else if (!(event instanceof PointerEvent) || event.buttons !== 1 || Math.abs(event.clientX - (targetX ?? Infinity)) > 2) return;
      document.removeEventListener(eventType, begin, true);
      signal.hit = true; signal.startingPhase = preview.getAttribute('data-preview-phase') ?? ''; start = performance.now();
      mutations.observe(stage, { subtree: true, childList: true, attributes: true, attributeFilter: ['transform', 'opacity', 'style', 'cx', 'cy', 'r', 'intercept', 'data-ripple-ready'] });
      WebGLRenderingContext.prototype.drawArrays = function (...args) { drawArrays.apply(this, args); canvasDrawn(this.canvas); };
      CanvasRenderingContext2D.prototype.clearRect = function (...args) { clearRect.apply(this, args); if (this.canvas.hasAttribute('data-glyph-batch')) canvasDrawn(this.canvas); };
      CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: Parameters<typeof drawImage>) { Reflect.apply(drawImage, this, args); canvasDrawn(this.canvas); } as typeof drawImage;
      const tick = () => {
        const age = performance.now() - start, shown = display(), cursor = position();
        signal.raf.push(age);
        if (drawn || changed) {
          signal.stage.push(age);
          if (signal.firstVisible === null && time() > .025) {
            const layer = stage.querySelector('[data-ripple-ready="true"], circle[data-glyph-particle], canvas[data-glyph-batch]');
            let opacity = 1;
            for (let item = layer; item && item !== stage; item = item.parentElement) opacity *= Number(item.getAttribute('opacity') ?? 1);
            if (layer && opacity > .025) signal.firstVisible = age;
          }
        }
        if (drawn) signal.canvas.push(age);
        if (shown !== lastDisplay) { lastDisplay = shown; signal.clock.push(age); }
        if (cursor !== lastPosition) { lastPosition = cursor; signal.head.push(age); signal.positions.push(time()); }
        if (interaction === 'drag' && signal.stage.length && signal.clock.length && signal.head.length && Math.abs(time() - 4) < .18) { signal.stoppedAt = time(); signal.phase = preview.getAttribute('data-preview-phase') ?? ''; stop(); finish(); return; }
        changed = drawn = false; frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      timer = setTimeout(() => {
        signal.phase = preview.getAttribute('data-preview-phase') ?? ''; signal.stoppedAt = time();
        stop();
        if (interaction === 'play' && (signal.phase === 'actions' || signal.phase === 'dialogue')) {
          const button = preview.querySelector<HTMLButtonElement>('button.line-preview-play');
          if (button && !button.disabled) { button.click(); signal.paused = true; }
        }
        finish();
      }, duration);
    }
    document.addEventListener(eventType, begin, true);
    return { done, stop };
  }, { selector: selectors[mode], stageSelector, timelineHead, duration, interaction, targetX });
}

async function exercise(target: Page, mode: Scenario) {
  const preview = target.locator(selectors[mode]);
  const stage = preview.locator(stageSelector);
  const head = target.locator(timelineHead);
  const seconds = preview.getByLabel('定位演出时间（秒）', { exact: true });
  const slider = preview.getByLabel('演出预览进度', { exact: true });
  const play = preview.getByRole('button', { name: '播放预览', exact: true });
  const readTime = async () => mode === 'story' ? Number(await seconds.inputValue()) : Number(await head.getAttribute('aria-valuenow'));
  const settle = () => target.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const verifyTime = async (time: number) => { await expect.poll(readTime).toBeCloseTo(time, 7); await expect(preview).toHaveAttribute('data-preview-phase', 'paused'); await settle(); };
  const seek = async (time: number) => {
    if (mode === 'story') { await seconds.fill(String(time)); await seconds.press('Tab'); }
    else { await head.press('Home'); for (let step = 0; step < time; step++) await head.press('Shift+ArrowRight'); }
    await verifyTime(time);
  };
  const playFor = async (duration: number) => {
    const probe = await observe(target, mode, duration, 'play');
    try {
      await play.click(); const raw = await probe.evaluate(probe => probe.done);
      assert.ok(raw.hit && raw.paused && raw.phase === 'actions' && raw.stoppedAt > raw.before, '采样期间未实际播放并暂停：' + JSON.stringify({ ...raw, raf: raw.raf.length }));
      await expect(preview).toHaveAttribute('data-preview-phase', 'paused');
      return raw;
    } finally { await probe.evaluate(probe => probe.stop()); await probe.dispose(); }
  };
  const rendererWork = async () => {
    let session: CDPSession;
    try { session = await target.context().newCDPSession(target); }
    catch (error) { return { unavailable: String(error) }; }
    const metrics = async () => Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
    try {
      await seek(0);
      let before: Record<string, number>;
      try { await session.send('Performance.enable'); before = await metrics(); }
      catch (error) { return { unavailable: String(error) }; }
      const raw = await playFor(sampleMs);
      try {
        const after = await metrics(), names = ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'LayoutCount', 'RecalcStyleCount'];
        const delta = (name: string) => Number.isFinite(before[name]) && Number.isFinite(after[name]) ? after[name] - before[name] : null;
        const wall = delta('Timestamp'), tasks = delta('TaskDuration');
        const counters = Object.fromEntries(names.map(name => { const value = delta(name); return [name.endsWith('Duration') ? name + 'Ms' : name, value === null ? null : round(value * (name.endsWith('Duration') ? 1000 : 1))]; }));
        return { intervalMs: wall === null ? null : round(wall * 1000), taskPct: wall && tasks !== null ? round(tasks / wall * 100) : null, counters,
          stageCommits: raw.stage.length, clockUpdates: raw.clock.length, playheadUpdates: raw.head.length,
          scope: 'Independent CDP renderer metrics around one additional play/pause; includes input, sampler and renderer work, not GPU time or React-only cost.' };
      } catch (error) { return { unavailable: String(error) }; }
    } finally { await session.detach().catch(() => undefined); }
  };
  const pose = async (name?: string) => {
    await expect(stage.locator('[data-glyph-error]')).toHaveCount(0);
    await expect(stage.locator('[data-ripple-ready="true"]')).toBeVisible();
    const glyphs = stage.locator('circle[data-glyph-particle]');
    await expect.poll(() => glyphs.count()).toBeGreaterThan(0);
    await settle();
    const geometry = await stage.evaluate(element => ({
      layers: [...element.querySelectorAll('svg[data-visual-instance]')].map(svg => ({ transform: svg.querySelector(':scope > g')?.getAttribute('transform'), opacity: svg.querySelector(':scope > g > g')?.getAttribute('opacity') })),
      particles: [...element.querySelectorAll('circle[data-glyph-particle]')].map(dot => ['cx', 'cy', 'r', 'opacity'].map(key => Number(dot.getAttribute(key)).toFixed(5))),
      texts: [...element.querySelectorAll('[data-visual-text]')].map(layer => layer.textContent),
    }));
    assert.ok(geometry.particles.some(particle => Number(particle[2]) > 0 && Number(particle[3]) > 0));
    const geometryHash = hash(JSON.stringify(geometry));
    if (!name) return { geometryHash };
    const shot = `${mode}-${name}.png`, bytes = await stage.screenshot({ type: 'png', scale: 'css' });
    const image = PNG.sync.read(bytes);
    let peak = 0;
    for (let offset = 0; offset < image.data.length; offset += 4) peak = Math.max(peak, image.data[offset], image.data[offset + 1], image.data[offset + 2]);
    assert.ok(image.width > 150 && image.height > 80 && peak > 20, '不是可见的章节舞台截图。');
    await fs.writeFile(path.join(output, shot), bytes);
    return { geometryHash, shot, pixelsHash: hash(image.data), layers: geometry.layers.length, particles: geometry.particles.length, texts: geometry.texts };
  };
  await expect(stage).toBeVisible(); await expect(play).toBeEnabled();
  const stageSize = await stage.boundingBox(); assert.ok(stageSize && stageSize.width > 150 && stageSize.height > 80);
  type SignalCadence = ReturnType<typeof cadence>;
  const playback: { summary: { firstVisibleMs: number | null; stage: SignalCadence; canvas: SignalCadence; clock: SignalCadence; head: SignalCadence; raf: SignalCadence }; raw: Awaited<ReturnType<typeof playFor>> }[] = [];
  const progress: Record<string, unknown> = { mode, stageSize, playback };
  report.activeCase = progress;
  for (let attempt = 0; attempt < repeats; attempt++) {
    await seek(0);
    const raw = await playFor(sampleMs);
    const sampled = (times: number[]) => cadence(times.filter(time => time <= sampleMs), sampleMs);
    const summary = { firstVisibleMs: raw.firstVisible === null ? null : round(raw.firstVisible), stage: sampled(raw.stage), canvas: sampled(raw.canvas), clock: sampled(raw.clock), head: sampled(raw.head), raf: sampled(raw.raf) };
    assert.ok(raw.firstVisible !== null && summary.stage.count >= 8 && summary.canvas.count > 0 && summary.clock.count >= 8 && summary.head.count >= 8 && raw.stoppedAt >= 4.5 && raw.stoppedAt < 7, '舞台、时钟和播放头未持续推进：' + JSON.stringify(summary));
    assert.ok(raw.positions.every((value, index) => index === 0 || value >= raw.positions[index - 1] - .001), '播放时可见时钟不应回退。');
    playback.push({ summary, raw }); console.log(`${mode} 第${attempt + 1}次：${JSON.stringify(summary)}`);
  }
  const work = diagnostics ? await rendererWork() : undefined;
  progress.rendererWork = work;
  const anchor = 3;
  await seek(anchor); const anchored = await pose('3s');
  if (mode === 'text') assert.deepEqual(anchored.texts, ['- 记或忆 -', '- 第一回 -', '醉梦', '1645 弘光元年']);
  const resumed = await playFor(620);
  assert.ok(resumed.positions.length >= 3 && resumed.positions[0] >= anchor - .02 && resumed.positions[0] <= anchor + .3 && resumed.stoppedAt >= anchor + .3);
  const pausedAt = await readTime(); const held = await pose('pause');
  assert.notEqual(held.geometryHash, anchored.geometryHash);
  await target.waitForTimeout(120); assert.equal(await readTime(), pausedAt);
  assert.equal((await pose()).geometryHash, held.geometryHash, '暂停后舞台不应自行推进。');
  if (mode === 'story') { await seek(anchor); await seek(pausedAt); assert.equal((await pose()).geometryHash, held.geometryHash, '同一精确时刻定位应重现暂停姿态。'); }
  await seek(anchor); assert.equal((await pose()).geometryHash, anchored.geometryHash, '往返定位应重现同一舞台姿态。');

  let startX: number, endX: number, dragY: number;
  if (mode === 'story') {
    await slider.scrollIntoViewIfNeeded();
    const lane = await preview.locator('.story-scrub-lane').boundingBox(); const duration = Number(await slider.getAttribute('max'));
    assert.ok(lane && duration >= 6); startX = lane.x + lane.width * anchor / duration; endX = lane.x + lane.width * 4 / duration; dragY = lane.y + lane.height / 2;
  } else {
    const ruler = target.getByLabel('时间标尺', { exact: true }); await ruler.scrollIntoViewIfNeeded();
    const bounds = await ruler.boundingBox();
    const geometry = await target.getByLabel('时间轴画布', { exact: true }).evaluate(element => {
      const canvas = element as HTMLElement;
      return { x: canvas.getBoundingClientRect().left + canvas.clientLeft - canvas.scrollLeft + 130, zoom: Number(canvas.dataset.zoom) };
    });
    assert.ok(bounds && geometry.zoom > 0); startX = geometry.x + geometry.zoom * anchor; endX = geometry.x + geometry.zoom * 4; dragY = bounds.y + bounds.height / 2;
  }
  assert.ok(endX - startX > 10);
  const dragOnce = async () => {
    await target.mouse.move(startX, dragY); await target.mouse.down();
    const raw = await (async () => {
      try {
        await settle(); const probe = await observe(target, mode, 1800, 'drag', endX);
        try { await target.mouse.move(endX, dragY); return await probe.evaluate(probe => probe.done); }
        finally { await probe.evaluate(probe => probe.stop()); await probe.dispose(); }
      } finally { await target.mouse.up(); }
    })();
    assert.ok(raw.hit && raw.phase === 'paused' && Math.abs(raw.before - anchor) < .18 && Math.abs(raw.stoppedAt - 4) < .18 && raw.stage.length > 0 && raw.clock.length > 0 && raw.head.length > 0, '真实拖动未同时更新舞台和时间：' + JSON.stringify(raw));
    const targetSeconds = await readTime(); assert.ok(Math.abs(targetSeconds - 4) < .18);
    return { raw, targetSeconds, stageMs: round(raw.stage[0]), clockMs: round(raw.clock[0]), playheadMs: round(raw.head[0]), settledMs: round(Math.max(raw.stage[0], raw.clock[0], raw.head[0])) };
  };
  const dragSamples: Awaited<ReturnType<typeof dragOnce>>[] = [];
  progress.dragSamples = dragSamples;
  let dragged: Awaited<ReturnType<typeof pose>> | undefined;
  for (let attempt = 0; attempt < dragRuns; attempt++) {
    await seek(anchor); const sample = await dragOnce(); dragSamples.push(sample);
    if (!dragged) {
      dragged = await pose('drag');
      if (mode === 'story') { await seek(anchor); await seek(sample.targetSeconds); }
      else { await head.press('Shift+ArrowLeft'); await verifyTime(sample.targetSeconds - 1); await head.press('Shift+ArrowRight'); await verifyTime(sample.targetSeconds); }
      assert.equal((await pose()).geometryHash, dragged.geometryHash, '精确定位应重现拖动到同一时间的姿态。');
    } else {
      assert.equal(sample.targetSeconds, dragSamples[0].targetSeconds, '相同拖动操作应命中相同时刻。');
      assert.equal((await pose()).geometryHash, dragged.geometryHash, '相同拖动操作应重现相同暂停姿态。');
    }
  }
  const dragMedian = { stageMs: quantile(dragSamples.map(sample => sample.stageMs), .5), clockMs: quantile(dragSamples.map(sample => sample.clockMs), .5),
    playheadMs: quantile(dragSamples.map(sample => sample.playheadMs), .5), settledMs: quantile(dragSamples.map(sample => sample.settledMs), .5) };
  await seek(anchor); assert.equal((await pose()).geometryHash, anchored.geometryHash);
  delete report.activeCase;
  return { stageSize, playback, anchored, held, pausedAt, resumed, drag: dragSamples[0], dragSamples, dragMedian, rendererWork: work };
}

await fs.mkdir(family, { recursive: true });
assert.ok(strictlyInside(await fs.realpath(root), await fs.realpath(family)), '拒绝将验收输出写到仓库外。');
await fs.mkdir(output);
try {
  const seed = await fs.readFile(source), project = projectSchema.parse(JSON.parse(seed.toString()));
  const imageOwner = projectGraphs(project).find(graph => graph.chapterVariant === 'image' && graph.callName === '章节进入演出');
  const passage = project.nodes.find(node => node.id === 'ai_title_one');
  assert.ok(imageOwner && passage?.kind === 'passage');
  const line = passage.lines.find(line => line.silent && line.actions.some(action => action.kind === 'blueprint' && action.blueprintId === imageOwner.id));
  assert.ok(line && project.scriptText?.content.includes(`@章节进入演出【${imageOwner.id}】`), '原章节调用不存在。');
  const descriptor = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
  let serial = 0;
  Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => `93df856c-6ee7-402a-a8d5-${String(++serial).padStart(12, '0')}` });
  try {
    const preset = availablePerformanceBlueprints(project).find(graph => graph.chapterVariant === 'text'); assert.ok(preset); installPerformanceBlueprint(project, preset);
  } finally { if (descriptor) Object.defineProperty(crypto, 'randomUUID', descriptor); else Reflect.deleteProperty(crypto, 'randomUUID'); }
  const textOwner = projectGraphs(project).find(graph => graph.chapterVariant === 'text');
  const graph = projectGraphs(project).find(graph => graph.id === textOwner?.nodes.find(node => node.type === 'callFunction')?.properties.graphId);
  assert.ok(graph?.timeline && graph.exposedInputs.some(input => input.defaultValue === '醉梦'));
  const assetsRoot = await fs.realpath(path.join(template, 'assets'));
  project.resourceSettings = { ...project.resourceSettings, directory: 'assets', importMode: 'reference', syncFolders: false };
  for (const asset of project.assets) {
    assert.ok(!asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length);
    asset.externalFiles = {};
    for (const relative of assetFiles(asset)) {
      const candidate = path.resolve(template, relative); assert.ok(strictlyInside(assetsRoot, candidate));
      const resolved = await fs.realpath(candidate); assert.ok(strictlyInside(assetsRoot, resolved)); asset.externalFiles[relative] = resolved;
    }
  }
  await saveProject(file, project); const initial = await fs.readFile(file);
  report.fixture = { templateHash: hash(seed), projectHash: hash(initial), lineId: line.id, imageOwner: imageOwner.id, textTimeline: graph.id, assets: project.assets.length, size: [project.width, project.height] };
  const main = await fs.realpath(path.join(buildRoot, 'dist-desktop/main.cjs'));
  const renderer = await fs.realpath(path.join(buildRoot, 'dist/index.html'));
  assert.ok(samePath(main, path.join(buildRoot, 'dist-desktop/main.cjs')) && samePath(renderer, path.join(buildRoot, 'dist/index.html')));
  const documents = path.join(profile, 'documents'), temp = path.join(profile, 'temp');
  await fs.mkdir(documents, { recursive: true }); await fs.mkdir(temp, { recursive: true });
  const env = Object.fromEntries(Object.entries({ ...process.env, VNS_PROJECT_PATH: file, VNS_USER_DATA: profile, VNS_TEST_ROOT: projectDir, VNS_SKIP_PROJECT_HUB: '1', VNS_TEST_DISCARD_ON_CLOSE: '1',
    VNS_CONTENT_ROOT: contentRoot, VNS_RENPY_SDK: path.join(contentRoot, 'runtime'), VNS_DEV_URL: '', TEMP: temp, TMP: temp }).filter((entry): entry is [string, string] => entry[1] !== undefined));
  delete env.ELECTRON_RUN_AS_NODE; delete env.VNS_STARTER_PROJECT_PATH;
  app = await _electron.launch({ args: [`--user-data-dir=${profile}`, main], cwd: buildRoot, env, timeout: 60000 });
  page = await app.firstWindow({ timeout: 45000 }); page.setDefaultTimeout(18000); page.on('pageerror', error => errors.push(error.message));
  const desktop = await app.evaluate(({ app, BrowserWindow }, { viewport, documents }) => {
    const window = BrowserWindow.getAllWindows()[0]; app.setPath('documents', documents);
    if (window.isMaximized()) window.unmaximize(); window.setContentSize(viewport.width, viewport.height); window.webContents.setBackgroundThrottling(false);
    return { profile: app.getPath('userData'), packaged: app.isPackaged, argv: process.argv, electron: process.versions.electron };
  }, { viewport, documents });
  assert.ok(!desktop.packaged && samePath(desktop.profile, profile) && desktop.argv.some(argument => samePath(argument, main)), '不是指定主进程或隔离数据目录。');
  await page.evaluate('globalThis.__name = value => value');
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
  assert.ok(samePath(fileURLToPath(page.url()), renderer), '浏览器没有加载指定构建的 renderer。');
  const observed = await page.evaluate(() => ({ viewport: [innerWidth, innerHeight], dpr: devicePixelRatio,
    urls: [...Array.from(document.scripts, script => script.src), ...Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'), link => link.href)].filter(Boolean) }));
  const files = await Promise.all(observed.urls.map(async url => {
    const asset = fileURLToPath(url); assert.ok(strictlyInside(path.dirname(renderer), asset)); return { asset: path.relative(path.dirname(renderer), asset), hash: hash(await fs.readFile(asset)) };
  }));
  assert.ok(files.some(item => /\.js$/.test(item.asset)) && files.some(item => /\.css$/.test(item.asset)));
  report.desktop = desktop; report.observed = observed; report.build = { main, mainHash: hash(await fs.readFile(main)), renderer, rendererHash: hash(await fs.readFile(renderer)), files };
  if (scenario !== 'text') {
    report.phase = '原始剧情图片章节';
    await openStoryMode(page, 'text');
    const editor = page.getByLabel('中文文本剧本', { exact: true });
    const offset = (await editor.inputValue()).search(/^@章节进入演出(?=【|[:：]|\s|$)/m);
    assert.ok(offset >= 0, '首章未显示原始章节调用。');
    await editor.focus(); await editor.evaluate((element, offset) => (element as HTMLTextAreaElement).setSelectionRange(offset, offset), offset + 1); await editor.press('ArrowRight');
    await expect(page.locator(selectors.story)).toHaveAttribute('data-preview-key', passage.id + '/' + line.id);
    cases.story = await exercise(page, 'story');
  }
  if (scenario !== 'story') {
    report.phase = '随附文字章节时间轴';
    await page.locator('[data-workspace-tab="assets"]').click();
    await page.getByLabel('资源显示范围', { exact: true }).selectOption('all');
    await page.getByLabel('搜索资源和蓝图', { exact: true }).fill(graph.name);
    await page.locator(`[data-content-key="timeline:${graph.id}"]`).dblclick();
    await expect(page.locator(timelineHead)).toBeVisible();
    await expect(page.getByLabel('时间轴预设', { exact: true })).toHaveValue('graph:' + graph.id);
    cases.text = await exercise(page, 'text');
  }
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  assert.deepEqual(await fs.readFile(file), initial); assert.deepEqual(await fs.readFile(source), seed); assert.deepEqual(errors, []);
  report.noProjectChanges = true;
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); process.exitCode = 1; console.error(report.error);
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 5000 }).catch(() => undefined);
} finally {
  const child = app?.process();
  try {
    if (app && child) {
      await app.close();
      await expect.poll(() => child.exitCode ?? child.signalCode, { timeout: 15000 }).toBe(0);
      report.exit = child.exitCode;
    }
  } catch (error) { report.exitError = String(error); report.status = 'failed'; process.exitCode = 1; }
  try {
    assert.ok(!child || child.exitCode !== null || child.signalCode !== null, '隔离编辑器未退出，保留活动数据。');
    const cleanup = await cleanVerificationDirectories(output, ['project', 'profile']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []);
  } catch (error) { report.cleanupError = String(error); report.status = 'failed'; process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output, report.status);
}
