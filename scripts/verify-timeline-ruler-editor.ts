import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { createProject } from '../src/core/model';
import { performanceTimeline } from '../src/core/performance-timeline';
import { addProjectGraphs } from '../src/core/project-resources';
import { createVisualObject } from '../src/core/visual-object';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('本验收只运行当前工作区编译后的开发版。');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(path.resolve('.').toLowerCase(), root.toLowerCase());
const output = path.join(root, 'artifacts/timeline-ruler', 'editor-' + randomUUID().slice(0, 8));
const projectFile = path.join(output, 'project', 'project.vns.json'), profile = path.join(output, 'profile');
const project = createProject('长时间轴标尺验收');
const child = Object.assign(createVisualObject('solid'), { name: '开头色块', duration: 2 });
const group = Object.assign(createVisualObject('group'), { name: '长组合片段', duration: 4200, children: [child] });
const graph = blueprintFromPerformance(project, [group], '长时间轴标尺');
graph.timelineComponent = true; graph.performanceKind = 'standalone'; addProjectGraphs(project, graph);
const model = performanceTimeline(project, graph);
assert.equal(model.until, 4200); assert.equal(model.clips.length, 1);

const rootView = { id: 'root', canvas: '时间轴画布', ruler: '.timeline-ruler', lane: '.timeline-track[data-track-id]', clock: '当前时间', labelWidth: 130, zoom: 240, step: .5, legacyCap: 1000, legacyStep: 1 };
const groupView = { id: 'composition', canvas: '组合轨道画布', ruler: '.composition-ruler-main', lane: '.composition-track-row', clock: '组合当前时间', labelWidth: 200, zoom: 300, step: .5, legacyCap: 300, legacyStep: .2 };
type View = typeof rootView;
let app: ElectronApplication | undefined, phase = '准备独立工程';
let page!: Page;
const errors: string[] = [], checks: string[] = [];
const evidence: Record<string, unknown> = {};
const report: Record<string, unknown> = { status: 'running', checks, errors, evidence };
const field = (name: string) => page.getByLabel(name, { exact: true });
const canvas = (view: View) => field(view.canvas);
const sizeWindow = (width: number) => app!.evaluate(({ BrowserWindow }, width) => {
  const window = BrowserWindow.getAllWindows()[0];
  if (window.isMaximized()) window.unmaximize();
  window.setContentSize(width, 870); window.webContents.setBackgroundThrottling(false);
}, width);
const measure = (view: View) => canvas(view).evaluate((element, selectors) => {
  const ruler = element.querySelector<HTMLElement>(selectors.ruler)!;
  const laneStyle = getComputedStyle(element.querySelector<HTMLElement>(selectors.lane)!);
  const label = ruler.querySelector<HTMLElement>(':scope > span')!.getBoundingClientRect();
  const left = element.getBoundingClientRect().left + element.clientLeft;
  const right = left + element.clientWidth;
  const rulerBox = ruler.getBoundingClientRect();
  const marks = Array.from(ruler.querySelectorAll<HTMLElement>('.timeline-ruler-ticks > i'), mark => {
    const code = mark.textContent ?? '', minor = getComputedStyle(mark, '::after'), major = getComputedStyle(mark, '::before');
    return { left: mark.getBoundingClientRect().left, time: code.split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0), code,
      majorHeight: parseFloat(major.height), minorHeight: parseFloat(minor.height), minorSpacing: parseFloat(minor.backgroundSize), minorImage: minor.backgroundImage };
  });
  const visible = marks.filter(mark => mark.left >= label.right - .75 && mark.left < right - 1);
  return {
    width: element.clientWidth, zoom: Number(element.dataset.zoom), scrollLeft: element.scrollLeft,
    laneImage: laneStyle.backgroundImage, rulerHeight: rulerBox.height,
    left, right, labelLeft: label.left, labelRight: label.right, rulerY: rulerBox.top + rulerBox.height / 2, marks, visible,
  };
}, { ruler: view.ruler, lane: view.lane });
const scrollTo = (view: View, left: number) => canvas(view).evaluate(async (element, target) => {
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  element.scrollLeft = target;
}, left);

async function visibleWindow(view: View, scrollLeft: number) {
  let result!: Awaited<ReturnType<typeof measure>>;
  await expect(async () => {
    const current = await measure(view), spacing = view.zoom * view.step;
    assert.equal(current.zoom, view.zoom);
    assert.ok(Math.abs(current.scrollLeft - scrollLeft) <= 1, JSON.stringify(current));
    assert.ok(Math.abs(current.labelLeft - current.left) <= 1 && Math.abs(current.labelRight - current.left - view.labelWidth) <= 1, '左侧标签没有固定在画布起点');
    assert.equal(current.laneImage, 'none', '主刻度不能穿过轨道内容');
    assert.ok(current.visible.length >= 3, '可见区域缺少刻度');
    assert.ok(current.marks.length <= Math.ceil((current.width - view.labelWidth) / spacing) + 5, '刻度节点超出可见区和过扫描');
    assert.ok(current.visible[0].left - current.labelRight <= spacing + 1, '可见区左侧刻度空白过长');
    assert.ok(current.right - current.visible.at(-1)!.left <= spacing + 2, '可见区右侧刻度空白过长');
    current.visible.forEach((mark, index) => {
      assert.match(mark.code, /^(?:[0-9]{2,}:)?[0-5][0-9]:[0-5][0-9](?:\.\d*[1-9])?$/);
      assert.ok(mark.minorSpacing >= 18 && mark.minorSpacing < spacing && mark.minorHeight > 0 && mark.minorHeight < mark.majorHeight && mark.majorHeight < current.rulerHeight);
      assert.ok(Math.abs(spacing / mark.minorSpacing - Math.round(spacing / mark.minorSpacing)) < .001, '小刻度未等分主刻度');
      assert.match(mark.minorImage, /gradient/, '缺少短刻度');
      assert.ok(Math.abs(mark.left - (current.labelRight + mark.time * view.zoom - current.scrollLeft)) < 1, '刻度文字与实际时间位置不符');
      if (index) assert.ok(Math.abs(mark.time - current.visible[index - 1].time - view.step) < .000001, '相邻刻度间隔不连续');
    });
    result = current;
  }).toPass({ timeout: 8000 });
  return result;
}

async function screenshot(name: string) {
  const image = await page.screenshot({ type: 'jpeg', quality: 60, scale: 'css', timeout: 5000 });
  assert.ok(image.length < 1_000_000); await fs.writeFile(path.join(output, name + '.jpg'), image);
}

async function verifyView(view: View) {
  await scrollTo(view, 0);
  const start = await visibleWindow(view, 0);
  assert.equal(start.visible[0].code, '00:00'); assert.equal(start.visible[1].code, '00:00.5');
  const offset = 3723 * view.zoom + 20;
  await scrollTo(view, offset);
  const wide = await visibleWindow(view, offset);
  assert.ok(wide.visible[0].time > view.legacyCap * view.legacyStep, '未滚过旧版的刻度数量上限');
  assert.equal(wide.visible[0].code, '01:02:03.5');
  const target = wide.visible[1], pointerOffset = 13;
  await page.mouse.click(target.left + pointerOffset, wide.rulerY);
  const expected = target.time + pointerOffset / view.zoom;
  await expect.poll(async () => Math.abs(parseFloat(await field(view.clock).innerText()) - expected)).toBeLessThan(.02);
  await sizeWindow(1040);
  await expect.poll(async () => (await measure(view)).width).toBeLessThan(wide.width - 100);
  await expect.poll(async () => (await measure(view)).marks.length).toBeLessThan(wide.marks.length);
  const narrow = await visibleWindow(view, offset);
  assert.equal(narrow.visible[0].time, wide.visible[0].time);
  assert.ok(narrow.marks.at(-1)!.time < wide.marks.at(-1)!.time, '缩窄后右侧窗口没有收缩');
  await screenshot(view.id + '-far-narrow');
  await sizeWindow(1440);
  await expect.poll(async () => (await measure(view)).marks.length).toBe(wide.marks.length);
  const restored = await visibleWindow(view, offset);
  evidence[view.id] = { start, wide, narrow, restored, seek: expected };
  checks.push(phase); console.log('通过：' + phase);
}

await fs.mkdir(output, { recursive: true });
try {
  await saveProject(projectFile, project); const original = await fs.readFile(projectFile);
  app = await launchDesktopFixture({ root, profile, projectFile });
  page = await app.firstWindow(); page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  await page.evaluate('globalThis.__name = value => value');
  assert.equal(path.resolve(fileURLToPath(page.url())).toLowerCase(), path.join(root, 'dist/index.html').toLowerCase());
  await sizeWindow(1440);
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
  await page.locator('[data-workspace-tab="assets"]').click(); await field('资源显示范围').selectOption('all');
  await field('搜索资源和蓝图').fill(graph.name); await page.locator(`[data-content-key="timeline:${graph.id}"]`).dblclick();
  await expect(canvas(rootView)).toBeVisible();
  phase = '普通缩放每五秒一个时码，十格短刻度不穿过片段';
  const overview = { ...rootView, zoom: 60, step: 5 };
  await field('轨道缩放').selectOption(String(overview.zoom)); await scrollTo(overview, 0);
  const reference = await visibleWindow(overview, 0);
  assert.deepEqual(reference.visible.slice(0, 3).map(mark => mark.code), ['00:00', '00:05', '00:10']);
  assert.equal(reference.visible[0].minorSpacing, 30);
  await screenshot('overview-clock'); evidence.overview = reference; checks.push(phase);
  phase = '根标尺亚秒、滚过旧上限、DOM 有界、真实定位与尺寸更新';
  await field('轨道缩放').selectOption(String(rootView.zoom)); await verifyView(rootView);
  await scrollTo(rootView, 0); await visibleWindow(rootView, 0);
  await page.locator(`.timeline-clip[data-node-id="${model.clips[0].nodeId}"]`).dblclick({ position: { x: 36, y: 12 } });
  await expect(canvas(groupView)).toBeVisible();
  phase = '组合标尺亚秒、滚过旧上限、DOM 有界、真实定位与尺寸更新';
  await field('组合轨道缩放').press('End'); await verifyView(groupView);
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  assert.deepEqual(await fs.readFile(projectFile), original); assert.deepEqual(errors, []);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.phase = phase; report.error = error instanceof Error ? error.stack : String(error);
  process.exitCode = 1; console.error(error);
  if (app && page) await screenshot('failure').catch(() => undefined);
} finally {
  try {
    if (app) {
      const childProcess = app.process(); await app.close();
      await expect.poll(() => childProcess.exitCode !== null || childProcess.signalCode !== null).toBe(true);
    }
    const cleanup = await cleanVerificationDirectories(output, ['project', 'profile']);
    report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []);
  } catch (error) {
    report.status = 'failed'; report.cleanupError = String(error); process.exitCode = 1;
  }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output);
}
