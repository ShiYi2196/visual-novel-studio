import { expect, type Locator, type Page } from '@playwright/test';

export interface LargeProjectMetricCondition {
  selector: string;
  absent?: boolean;
  attribute?: { name: string; value: string };
  text?: string;
  value?: string;
  visible?: boolean;
}

export interface LargeProjectInteractionMetric {
  name: string;
  eventType: string;
  start: number;
  end: number;
  eventToFrameMs: number;
  frameGapsMs: number[];
  longTasksMs: number[];
  domNodes: number;
  heapUsedBytes?: number;
}

interface BrowserMetricState {
  active: boolean;
  lastFrame: number;
  frames: { start: number; end: number }[];
  tasks: { start: number; end: number; duration: number }[];
  entries: LargeProjectInteractionMetric[];
  pending?: { name: string; eventType: string; trigger: string; conditions: LargeProjectMetricCondition[]; started?: number; completed?: boolean };
  stop: () => void;
}

type MetricWindow = Window & { vnsLargeProjectMetric?: BrowserMetricState };

export async function installLargeProjectMetrics(page: Page) {
  await page.evaluate(() => {
    const host = window as MetricWindow;
    host.vnsLargeProjectMetric?.stop();
    const state: BrowserMetricState = { active: true, lastFrame: performance.now(), frames: [], tasks: [], entries: [], stop: () => undefined };
    host.vnsLargeProjectMetric = state;
    const observer = new PerformanceObserver(list => {
      state.tasks.push(...list.getEntries().map(entry => ({ start: entry.startTime, end: entry.startTime + entry.duration, duration: entry.duration })));
    });
    observer.observe({ type: 'longtask', buffered: false });
    const visible = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 && rect.left < innerWidth && rect.top < innerHeight && getComputedStyle(element).visibility !== 'hidden';
    };
    const matches = (condition: LargeProjectMetricCondition) => {
      const element = document.querySelector(condition.selector);
      if (condition.absent) return !element;
      return !!element && (!condition.attribute || element.getAttribute(condition.attribute.name) === condition.attribute.value)
        && (condition.text === undefined || (element.textContent ?? '').includes(condition.text))
        && (condition.value === undefined || (element as HTMLInputElement).value === condition.value)
        && (!condition.visible || visible(element));
    };
    const tick = (now: number) => {
      if (!state.active) return;
      state.frames.push({ start: state.lastFrame, end: now });
      state.lastFrame = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    const capture = (event: Event) => {
      const pending = state.pending;
      if (!pending || pending.started !== undefined || event.type !== pending.eventType || !(event.target instanceof Element) || !event.target.closest(pending.trigger)) return;
      pending.started = performance.now();
      const wait = () => {
        if (!state.active || state.pending !== pending) return;
        if (!pending.conditions.every(matches)) { requestAnimationFrame(wait); return; }
        requestAnimationFrame(() => {
          if (!state.active || state.pending !== pending) return;
          if (!pending.conditions.every(matches)) { requestAnimationFrame(wait); return; }
          const start = pending.started!, end = performance.now();
          const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
          const entry: LargeProjectInteractionMetric = { name: pending.name, eventType: pending.eventType, start, end,
            eventToFrameMs: end - start, frameGapsMs: state.frames.filter(frame => frame.end >= start && frame.start <= end).map(frame => frame.end - frame.start),
            longTasksMs: state.tasks.filter(task => task.end >= start && task.start <= end).map(task => task.duration),
            domNodes: document.getElementsByTagName('*').length, heapUsedBytes: memory?.usedJSHeapSize };
          state.entries.push(entry);
          pending.completed = true;
        });
      };
      requestAnimationFrame(wait);
    };
    for (const event of ['click', 'beforeinput', 'keydown']) document.addEventListener(event, capture, true);
    state.stop = () => {
      state.active = false;
      observer.disconnect();
      for (const event of ['click', 'beforeinput', 'keydown']) document.removeEventListener(event, capture, true);
    };
  });
}

export async function measureLargeProjectInteraction(page: Page, name: string, eventType: 'click' | 'beforeinput' | 'keydown', trigger: string,
  conditions: LargeProjectMetricCondition[], action: () => Promise<void>, timeout = 45000): Promise<LargeProjectInteractionMetric> {
  await page.evaluate(value => {
    const state = (window as MetricWindow).vnsLargeProjectMetric;
    if (!state?.active) throw new Error('长篇性能采样尚未启动。');
    if (state.pending && !state.pending.completed) throw new Error('上一次交互尚未结束。');
    state.pending = value;
  }, { name, eventType, trigger, conditions });
  await action();
  await expect.poll(() => page.evaluate(() => (window as MetricWindow).vnsLargeProjectMetric?.pending?.completed ?? false), { timeout, intervals: [25, 50, 100] }).toBe(true);
  return page.evaluate(() => (window as MetricWindow).vnsLargeProjectMetric!.entries.at(-1)!);
}

export async function clickLargeProjectTarget(page: Page, target: Locator) {
  const point = await target.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    const hit = document.elementFromPoint(point.x, point.y);
    if (rect.width <= 0 || rect.height <= 0 || !hit || hit !== element && !element.contains(hit)) throw new Error('性能采样目标未通过实际点击命中检查。');
    return point;
  });
  await page.mouse.click(point.x, point.y);
}

export async function largeProjectBrowserSnapshot(page: Page) {
  return page.evaluate(() => {
    const state = (window as MetricWindow).vnsLargeProjectMetric;
    const memory = (performance as Performance & { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory;
    return { domNodes: document.getElementsByTagName('*').length, storyCards: document.querySelectorAll('.react-flow__node-story').length,
      directoryRows: document.querySelectorAll('.story-directory .chapter-row,.story-directory .scene-row,.story-directory .tree-node').length,
      heapUsedBytes: memory?.usedJSHeapSize, heapTotalBytes: memory?.totalJSHeapSize,
      longTasks: state?.tasks ?? [], interactions: state?.entries ?? [],
      preview: [...document.querySelectorAll('.story-preview-content')].map(element => ({ key: element.getAttribute('data-preview-key'), phase: element.getAttribute('data-preview-phase'), width: element.getBoundingClientRect().width })) };
  });
}

export async function stopLargeProjectMetrics(page: Page) {
  await page.evaluate(() => { (window as MetricWindow).vnsLargeProjectMetric?.stop(); });
}

export function largeProjectMetricSummary(samples: readonly number[]) {
  if (!samples.length) return { count: 0, p50Ms: null, p95Ms: null, maxMs: null, over50: 0, over100: 0, samplesMs: [] };
  const sorted = [...samples].sort((left, right) => left - right);
  const percentile = (fraction: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))];
  return { count: samples.length, p50Ms: percentile(.5), p95Ms: percentile(.95), maxMs: sorted.at(-1)!,
    over50: samples.filter(value => value > 50).length, over100: samples.filter(value => value > 100).length, samplesMs: [...samples] };
}
