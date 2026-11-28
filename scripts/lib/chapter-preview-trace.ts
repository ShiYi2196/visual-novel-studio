import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';

type TraceEvent = { name: string; ts: number; dur?: number; ph: string; pid: number; tid: number };
function isTraceEvent(value: unknown): value is TraceEvent {
  if (typeof value !== 'object' || value === null) return false;
  const event = value as Record<string, unknown>;
  return typeof event.name === 'string' && typeof event.ph === 'string' && typeof event.ts === 'number' && typeof event.pid === 'number' && typeof event.tid === 'number' && (event.dur === undefined || typeof event.dur === 'number');
}
type CpuProfile = { startTime: number; nodes: { id: number; callFrame: { functionName: string; lineNumber: number; columnNumber: number; url: string }; children?: number[] }[]; samples?: number[]; timeDeltas?: number[] };
type RawSample = { raw: { stage: number[]; clock: number[]; raf: number[] } };
const round = (value: number) => Math.round(value * 10) / 10;
const ranges = [[500, 1800], [2650, 4100], [4800, 5450]];

function covered(events: TraceEvent[], start: number, end: number) {
  let cursor = start, total = 0;
  for (const event of events) {
    const left = Math.max(start, cursor, event.ts), right = Math.min(end, event.ts + (event.dur ?? 0));
    if (right > left) { total += right - left; cursor = right; }
  }
  return round(total / 1000);
}

async function cpuSummary(profile: CpuProfile, origin: number, dist: string) {
  const byId = new Map(profile.nodes.map(node => [node.id, node])), parents = new Map<number, number>();
  for (const node of profile.nodes) for (const child of node.children ?? []) parents.set(child, node.id);
  const amounts = ranges.map(() => new Map<number, number>());
  let cursor = profile.startTime;
  for (const [index, id] of (profile.samples ?? []).entries()) {
    const next = cursor + (profile.timeDeltas?.[index] ?? 0);
    for (const [rangeIndex, [begin, end]] of ranges.entries()) {
      const slice = Math.min(next, origin + end * 1000) - Math.max(cursor, origin + begin * 1000);
      if (slice > 0) amounts[rangeIndex].set(id, (amounts[rangeIndex].get(id) ?? 0) + slice);
    }
    cursor = next;
  }
  const sources = new Map<string, string[]>();
  const describe = async (id: number) => {
    const frame = byId.get(id)!.callFrame, name = frame.functionName || '(anonymous)';
    if (!frame.url.startsWith('file:')) return { name, url: frame.url.slice(0, 100) };
    const filename = fileURLToPath(frame.url);
    if (path.dirname(filename).toLowerCase() !== path.join(dist, 'assets').toLowerCase() || !filename.endsWith('.js')) return { name, url: frame.url.slice(-100) };
    if (!sources.has(filename)) sources.set(filename, (await fs.readFile(filename, 'utf8')).split('\n'));
    return { name, location: `${path.basename(filename)}:${frame.lineNumber + 1}:${frame.columnNumber + 1}`, source: sources.get(filename)?.[frame.lineNumber]?.slice(Math.max(0, frame.columnNumber - 24), frame.columnNumber + 110) };
  };
  return Promise.all(amounts.map(async mapping => {
    const all = [...mapping.entries()].sort((left, right) => right[1] - left[1]);
    return { sampledMs: round(all.reduce((sum, item) => sum + item[1], 0) / 1000), topSelf: await Promise.all(all.slice(0, 12).map(async ([id, micros]) => ({ ms: round(micros / 1000), ...await describe(id), parent: parents.has(id) ? await describe(parents.get(id)!) : undefined }))) };
  }));
}

export async function diagnoseChapterPlayback<Sample extends RawSample>(page: Page, playback: () => Promise<Sample>, dist: string) {
  await page.evaluate(() => {
    const scope = document.querySelector('[data-dock-panel="preview"]')!, stage = scope.querySelector('.preview-stage-viewport')!;
    const samples: { at: number; clock: string | null | undefined; glyphs: number; elements: number; stage: number[]; canvases: { buffer: number[]; shown: number[] }[]; dpr: number }[] = [];
    (window as unknown as { chapterTraceSamples: typeof samples }).chapterTraceSamples = samples;
    scope.querySelector('[aria-label="播放预览"]')!.addEventListener('click', () => {
      const start = performance.mark('vns-chapter-diagnosis-start').startTime;
      for (const delay of [500, 1500, 2850, 3250, 3950, 4750, 5000, 5300]) setTimeout(() => {
        const size = (element: Element) => { const bounds = element.getBoundingClientRect(); return [Math.round(bounds.width), Math.round(bounds.height)]; };
        samples.push({ at: Math.round(performance.now() - start), clock: scope.querySelector('[aria-label="当前预览时间"]')?.textContent, glyphs: stage.querySelectorAll('[data-glyph-particle]').length, elements: stage.querySelectorAll('*').length, stage: size(stage), canvases: [...stage.querySelectorAll('canvas')].map(canvas => ({ buffer: [canvas.width, canvas.height], shown: size(canvas) })), dpr: devicePixelRatio });
      }, delay);
    }, { once: true, capture: true });
  });
  const session = await page.context().newCDPSession(page), events: TraceEvent[] = [];
  session.on('Tracing.dataCollected', batch => { for (const event of batch.value) if (isTraceEvent(event)) events.push(event); });
  try {
    await session.send('Profiler.enable'); await session.send('Profiler.setSamplingInterval', { interval: 1000 });
    await session.send('Tracing.start', { categories: 'toplevel,devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing,cc,gpu', transferMode: 'ReportEvents' });
    await session.send('Profiler.start');
    const sample = await playback(), { profile } = await session.send('Profiler.stop');
    const complete = new Promise<void>(resolve => session.once('Tracing.tracingComplete', () => resolve()));
    await session.send('Tracing.end'); await complete;
    const anchor = events.find(event => event.name === 'vns-chapter-diagnosis-start'); assert.ok(anchor, 'Trace is missing the real click time marker');
    const stacks = new Map<string, TraceEvent[]>(), spans: TraceEvent[] = [];
    for (const event of events.sort((left, right) => left.ts - right.ts)) {
      if (event.ph === 'X' && event.dur) spans.push(event);
      if (event.ph === 'B' || event.ph === 'E') {
        const key = `${event.pid}:${event.tid}`; if (!stacks.has(key)) stacks.set(key, []);
        const stack = stacks.get(key)!;
        if (event.ph === 'B') stack.push(event);
        else { const open = stack.pop(); if (open && event.ts > open.ts) spans.push({ ...open, dur: event.ts - open.ts }); }
      }
    }
    spans.sort((left, right) => left.ts - right.ts);
    const main = spans.filter(event => event.tid === anchor.tid && event.pid === anchor.pid);
    const buckets = {
      task: main.filter(event => /(?:^|::)RunTask$/.test(event.name)),
      js: main.filter(event => /^(FunctionCall|EvaluateScript|RunMicrotasks|V8\.Execute|v8\.callFunction)$/.test(event.name)),
      style: main.filter(event => /UpdateLayoutTree|RecalculateStyles/.test(event.name)), layout: main.filter(event => event.name === 'Layout'),
      prepaint: main.filter(event => event.name === 'PrePaint'), paint: main.filter(event => event.name === 'Paint'),
      layerize: main.filter(event => /^(Layerize|UpdateLayerTree)$/.test(event.name)),
      rasterAnyWorker: spans.filter(event => event.pid === anchor.pid && event.name === 'RasterTask'),
      gpuTaskAnyThread: spans.filter(event => /^(GPUTask|GpuTask)$/.test(event.name)),
    };
    const cpu = await cpuSummary(profile, anchor.ts, dist);
    const geometry = await page.evaluate(() => (window as unknown as { chapterTraceSamples: unknown[] }).chapterTraceSamples);
    const windows = ranges.map(([begin, end], index) => {
      const start = anchor.ts + begin * 1000, stop = anchor.ts + end * 1000;
      const frequency = (times: number[]) => { const filtered = times.filter(at => at >= begin && at <= end); return { count: filtered.length, hz: filtered.length > 1 ? round((filtered.length - 1) * 1000 / (filtered.at(-1)! - filtered[0])) : 0 }; };
      const perName = new Map<string, TraceEvent[]>();
      for (const event of main) if (event.ts < stop && event.ts + event.dur! > start) { if (!perName.has(event.name)) perName.set(event.name, []); perName.get(event.name)!.push(event); }
      return { begin, end, stage: frequency(sample.raw.stage), clock: frequency(sample.raw.clock), raf: frequency(sample.raw.raf), coverageMs: Object.fromEntries(Object.entries(buckets).map(([name, group]) => [name, covered(group, start, stop)])), mainTop: [...perName.entries()].map(([name, group]) => ({ name, ms: covered(group, start, stop), count: group.length })).sort((left, right) => right.ms - left.ms).slice(0, 18), cpu: cpu[index] };
    });
    return { sample, diagnostic: { geometry, windows, traceEvents: events.length, profileSamples: profile.samples?.length } };
  } finally { await session.detach(); }
}
