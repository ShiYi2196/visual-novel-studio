import assert from 'node:assert/strict';
import type { Locator, Page } from '@playwright/test';
import { largeProjectMetricSummary } from './large-project-metrics';

export type ScaleWatch = {
  name: string;
  selector: string;
  read: 'attribute' | 'value' | 'text' | 'scrollTop' | 'present';
  attribute?: string;
};
export type ScaleRegion = { name: string; selector: string; excludeWithin?: string };
type ScaleInput = { type: 'beforeinput' | 'click' | 'wheel' | 'pointermove' | 'keydown'; selector: string; key?: string; held?: boolean };
export type ScaleProbe = { input: ScaleInput; watch: ScaleWatch[]; regions?: ScaleRegion[] };
type ScaleStamp = { at: number; delivered: number; x?: number; y?: number; deltaY?: number; key?: string; text?: string | null };
type ScaleUpdate = { value: string | number | boolean | null; observedAt: number; followingFrameAt?: number; input?: number };
type ScaleTrace = {
  origin: number;
  end: number;
  events: ScaleStamp[];
  frames: number[];
  longTasks: { at: number; duration: number }[];
  signals: Record<string, { baseline: ScaleUpdate['value']; updates: ScaleUpdate[] }>;
  regions: Record<string, { found: boolean; records: number; callbacks: number; targets: number; frames: number }>;
};
type ScaleWindow = Window & { authorUiScale?: { stop: () => ScaleTrace } };

export async function scaleFrames(page: Page, count: number) {
  return page.evaluate(async count => {
    const frames: number[] = [];
    return new Promise<number[]>((resolve, reject) => {
      let handle: number;
      const timeout = setTimeout(() => { cancelAnimationFrame(handle); reject(new Error('验收窗口没有产出请求的渲染帧。')); }, 10000);
      const tick = (time: number) => {
        frames.push(time);
        if (frames.length === count) { clearTimeout(timeout); resolve(frames); }
        else handle = requestAnimationFrame(tick);
      };
      handle = requestAnimationFrame(tick);
    });
  }, count);
}

export async function scalePoint(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  return target.evaluate(element => {
    const rect = element.getBoundingClientRect(), point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    const hit = document.elementFromPoint(point.x, point.y);
    if (!hit || !element.contains(hit)) throw new Error(`真实鼠标无法命中目标：${element.outerHTML.slice(0, 200)}`);
    return point;
  });
}

export const scaleGaps = (times: readonly number[]) => times.slice(1).map((time, index) => time - times[index]);
export const scaleSummary = largeProjectMetricSummary;

async function startScaleProbe(page: Page, config: ScaleProbe) {
  await page.evaluate(config => {
    const host = window as ScaleWindow;
    host.authorUiScale?.stop();
    const origin = performance.now();
    const trace: ScaleTrace = { origin, end: origin, events: [], frames: [], longTasks: [], signals: {}, regions: {} };
    const watchers = config.watch.map(watch => {
      let element: Element | null = document.querySelector(watch.selector);
      const read = (): ScaleUpdate['value'] => {
        if (!element?.isConnected) element = document.querySelector(watch.selector);
        if (watch.read === 'present') return !!element;
        if (!element) return null;
        if (watch.read === 'scrollTop') return element.scrollTop;
        if (watch.read === 'value') return (element as HTMLInputElement).value;
        if (watch.read === 'text') return element.textContent;
        return element.getAttribute(watch.attribute!);
      };
      const signal = { baseline: read(), updates: [] as ScaleUpdate[] };
      trace.signals[watch.name] = signal;
      return { read, signal, last: signal.baseline };
    });
    const regions = (config.regions ?? []).map(region => {
      const element = document.querySelector(region.selector);
      const counters = { found: !!element, records: 0, callbacks: 0, targets: 0, frames: 0 };
      trace.regions[region.name] = counters;
      const targets = new Set<Node>();
      const receive = (records: MutationRecord[]) => {
        if (!trace.events.length) return;
        let relevant = false;
        for (const record of records) {
          const changed = record.target instanceof Element ? record.target : record.target.parentElement;
          if (region.excludeWithin && changed?.closest(region.excludeWithin)) continue;
          relevant = true;
          counters.records++;
          targets.add(record.target);
        }
        if (relevant) counters.callbacks++;
        counters.targets = targets.size;
      };
      const observer = new MutationObserver(receive);
      if (element) observer.observe(element, { attributes: true, characterData: true, childList: true, subtree: true });
      return { counters, observer, receive, last: 0 };
    });
    const receiveTasks = (entries: PerformanceEntry[]) => {
      for (const entry of entries) if (entry.startTime + entry.duration >= (trace.events[0]?.at ?? Infinity)) trace.longTasks.push({ at: entry.startTime, duration: entry.duration });
    };
    const tasks = PerformanceObserver.supportedEntryTypes.includes('longtask') ? new PerformanceObserver(list => receiveTasks(list.getEntries())) : undefined;
    tasks?.observe({ type: 'longtask' });
    const capture = (event: Event) => {
      const descriptor = config.input;
      if (!event.isTrusted || !(event.target instanceof Element) || !event.target.closest(descriptor.selector)) return;
      if (descriptor.held && (!(event instanceof PointerEvent) || (event.buttons & 1) === 0)) return;
      if (descriptor.key && (!(event instanceof KeyboardEvent) || event.key !== descriptor.key)) return;
      const delivered = performance.now();
      const at = event.timeStamp;
      trace.events.push({ at: at > 0 && at <= delivered ? at : delivered, delivered,
        ...(event instanceof MouseEvent ? { x: event.clientX, y: event.clientY } : {}),
        ...(event instanceof WheelEvent ? { deltaY: event.deltaY } : {}),
        ...(event instanceof KeyboardEvent ? { key: event.key } : {}),
        ...(event instanceof InputEvent ? { text: event.data } : {}) });
    };
    document.addEventListener(config.input.type, capture, { capture: true, passive: true });
    let handle: number;
    const frame = (timestamp: number) => {
      const observedAt = performance.now();
      if (trace.events.length) trace.frames.push(timestamp);
      for (const watch of watchers) {
        const previous = watch.signal.updates.at(-1);
        if (previous && previous.followingFrameAt === undefined) previous.followingFrameAt = observedAt;
        const value = watch.read();
        if (value !== watch.last) {
          const input = trace.events.length - 1;
          if (input >= 0) watch.signal.updates.push({ value, observedAt, input });
          watch.last = value;
        }
      }
      for (const region of regions) {
        if (region.last !== region.counters.records) region.counters.frames++;
        region.last = region.counters.records;
      }
      handle = requestAnimationFrame(frame);
    };
    handle = requestAnimationFrame(frame);
    host.authorUiScale = { stop: () => {
      trace.end = performance.now();
      cancelAnimationFrame(handle);
      document.removeEventListener(config.input.type, capture, true);
      if (tasks) { receiveTasks(tasks.takeRecords()); tasks.disconnect(); }
      for (const region of regions) { region.receive(region.observer.takeRecords()); region.observer.disconnect(); }
      delete host.authorUiScale;
      return trace;
    } };
  }, config);
}

export type ScaleResult = ReturnType<typeof scaleResult>;
function scaleResult(raw: ScaleTrace) {
  const signals = Object.fromEntries(Object.entries(raw.signals).map(([name, signal]) => {
    const inputs = new Map<number, number>();
    for (const update of signal.updates) if (update.input !== undefined && update.followingFrameAt !== undefined && !inputs.has(update.input)) {
      inputs.set(update.input, update.followingFrameAt - raw.events[update.input].at);
    }
    const first = signal.updates[0];
    return [name, { updates: signal.updates.length, baseline: signal.baseline, last: signal.updates.length ? signal.updates.at(-1)!.value : signal.baseline,
      inputsWithoutObservedChange: raw.events.length - inputs.size,
      firstInputToPaintOpportunityMs: first?.followingFrameAt !== undefined ? first.followingFrameAt - raw.events[0].at : null,
      pairedInputToPaintOpportunity: scaleSummary([...inputs.values()]), updateGaps: scaleSummary(scaleGaps(signal.updates.map(update => update.observedAt))) }] as const;
  }));
  return { raw, inputCount: raw.events.length, dispatchDelay: scaleSummary(raw.events.map(event => event.delivered - event.at)),
    frameGaps: scaleSummary(scaleGaps(raw.frames)), longTasks: scaleSummary(raw.longTasks.map(task => task.duration)), signals, regions: raw.regions };
}

export async function withScaleProbe(page: Page, config: ScaleProbe, action: () => Promise<void>, record: (result: ScaleResult) => void) {
  await scaleFrames(page, 3);
  await startScaleProbe(page, config);
  let failure: unknown;
  try { await action(); await scaleFrames(page, 3); }
  catch (error) { failure = error; }
  try {
    const raw = await page.evaluate(() => (window as ScaleWindow).authorUiScale?.stop());
    assert.ok(raw, '性能探针未返回采样记录。');
    const result = scaleResult(raw);
    record(result);
    if (failure) throw failure;
    assert.ok(result.inputCount, `没有捕获可信 ${config.input.type} 输入：${config.input.selector}`);
    return result;
  } catch (error) { throw failure ?? error; }
}
