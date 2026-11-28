import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject } from '../src/core/model';
import { insertTimelineAction } from '../src/core/performance-timeline';
import { addProjectGraphs } from '../src/core/project-resources';
import { createTimelinePreset } from '../src/core/timeline-component';
import { createVisualObject } from '../src/core/visual-object';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { prepareUiEventScrub, checkUiEventScrub } from './lib/check-ui-event-scrub';

if (process.env.VNS_INSTALLED_EXE) throw new Error('此验收仅运行本工作区的开发版。');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(root.toLowerCase(), path.resolve('.').toLowerCase());
const output = path.join(root, 'artifacts/preview-scrubbers', 'editor-' + randomUUID().slice(0, 8));
const file = path.join(output, 'project', 'project.vns.json'), profile = path.join(output, 'profile');
const project = createProject('播放头与演出进度条独立验收');
const duration = 8, groupAt = 2.8, groupDuration = 4.4, markStart = .8, markDuration = 1.4, markEnd = 2.2;
function motion(name: string, seconds: number) {
  const item = createVisualObject('solid');
  Object.assign(item, { name, duration: seconds, width: .5, height: .5, color: '#f4af53' });
  item.curves = { opacity: [{ at: 0, value: .15, easing: 'linear' }, { at: seconds, value: .85, easing: 'linear' }] };
  return item;
}
function marker(name: string) {
  return Object.assign(createVisualObject('solid'), { name, duration: markDuration, width: .2, height: .2, color: '#579fb7' });
}
const rootMotion = motion('根轨采样色块', duration), childMotion = motion('局部采样色块', groupDuration), storyMotion = motion('剧本采样色块', duration);
const rootMark = marker('根剪辑点'), childMark = Object.assign(marker('子剪辑点'), { startAt: markStart });
const group = Object.assign(createVisualObject('group'), { name: '非零起点组合', duration: groupDuration, children: [childMark, childMotion] });
const graph = createTimelinePreset(project, '播放头验收预设'), empty = createTimelinePreset(project, '没有片段的另一预设');
addProjectGraphs(project, graph, empty);
const markNode = insertTimelineAction(project, graph, rootMark, markStart, 'track_performance');
const motionNode = insertTimelineAction(project, graph, rootMotion, 0, 'track_motion');
const groupNode = insertTimelineAction(project, graph, group, groupAt, 'track_group');
prepareUiEventScrub(project, graph);
const passage = project.nodes.find(node => node.kind === 'passage')!;
passage.lines = [{ id: 'scrub_motion', text: '看舞台上的色块逐渐变亮。', actions: [storyMotion] }, { id: 'scrub_other', text: '另一句。', actions: [] }];

const views = {
  root: { canvas: '时间轴画布', ruler: '.timeline-ruler', head: '时间轴播放头', clock: '当前时间', snap: '时间轴吸附', line: '.timeline-playhead', marker: `.timeline-clip[data-node-id="${markNode}"]`, motion: `.timeline-clip[data-node-id="${motionNode}"]`, trim: '.timeline-resize-right', duration },
  composition: { canvas: '组合轨道画布', ruler: '.composition-ruler-main', head: '组合播放头', clock: '组合当前时间', snap: '组合时间轴吸附', line: '.composition-playhead', marker: `.composition-track-clip[data-instance-id="${childMark.instanceId}"]`, motion: `.composition-track-clip[data-instance-id="${childMotion.instanceId}"]`, trim: '[data-trim="end"]', duration: groupDuration },
};
type Scope = keyof typeof views;
let app: ElectronApplication | undefined, page!: Page, phase = '创建隔离工程';
const checks: string[] = [], errors: string[] = [], images: Record<string, number> = {}, evidence: Record<string, unknown> = {};
const report: Record<string, unknown> = { status: 'running', checks, evidence, images, errors };
const field = (name: string) => page.getByLabel(name, { exact: true });
const slider = (name: string) => page.getByRole('slider', { name, exact: true });
const button = (name: string) => page.getByRole('button', { name, exact: true });
const surface = (scope: Scope) => field(views[scope].canvas);
const ruler = (scope: Scope) => surface(scope).locator(views[scope].ruler);
const fixedHeading = (scope: Scope) => ruler(scope).locator(':scope > span');
const head = (scope: Scope) => ruler(scope).getByRole('slider', { name: views[scope].head, exact: true });
const guide = (scope: Scope) => surface(scope).locator('.timeline-scrub-guide');
const code = (scope: Scope) => surface(scope).locator('.timeline-scrub-timecode');
const current = async (scope: Scope) => Number(await head(scope).getAttribute('aria-valuenow'));
const stage = () => page.locator('.story-preview-content:visible');
const storyRange = () => slider('演出预览进度');
const secondsField = () => field('定位演出时间（秒）');
const storyTip = () => stage().locator('.story-scrub-tip[role="tooltip"]');
const previewValue = async () => Number(await storyRange().inputValue());
const box = async (locator: Locator) => { const bounds = await locator.boundingBox(); assert.ok(bounds, '没有可见边界：' + locator); return bounds; };
const check = async (name: string, inspect: () => Promise<void>) => { phase = name; await inspect(); checks.push(name); console.log('通过：' + name); };
const near = (actual: number, expected: number, tolerance: number, label: string) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} ≠ ${expected} (±${tolerance})`);
const nearTime = async (scope: Scope, expected: number, tolerance = .001) => {
  await expect.poll(async () => Math.abs(await current(scope) - expected), { message: views[scope].head }).toBeLessThanOrEqual(tolerance);
  await expect.poll(async () => Math.abs(parseFloat(await field(views[scope].clock).innerText()) - expected)).toBeLessThanOrEqual(tolerance + .0051);
};
const dirty = () => expect(page.locator('.dirty-dot')).toHaveCount(0);
async function image(name: string, region?: Locator) {
  for (const quality of [74, 54, 34]) {
    const options = { type: 'jpeg', quality, scale: 'css', timeout: 6500 } as const;
    const bytes = region ? await region.screenshot(options) : await page.screenshot(options);
    if (bytes.length >= 1_000_000) continue;
    await fs.writeFile(path.join(output, name + '.jpg'), bytes); images[name] = bytes.length; return;
  }
  throw new Error('截图超过 1 MB，未写入：' + name);
}
async function sample(object: typeof rootMotion, time: number) {
  const actual = stage().locator(`svg[data-visual-instance="${object.instanceId}"] > g > g[opacity]`);
  await expect(actual).toBeVisible();
  const expected = .15 + .7 * time / object.duration;
  await expect.poll(async () => Math.abs(Number(await actual.getAttribute('opacity')) - expected), { message: `${object.name} 在 ${time} 秒的舞台透明度` }).toBeLessThan(.003);
}
async function sizeWindow(width: number) {
  await app!.evaluate(({ BrowserWindow }, width) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window.isMaximized()) window.unmaximize();
    window.setContentSize(width, 850); window.webContents.setBackgroundThrottling(false);
  }, width);
}
async function openTimeline() {
  await page.locator('[data-workspace-tab="assets"]').click(); await field('资源显示范围').selectOption('all');
  await field('搜索资源和蓝图').fill(graph.name); await page.locator(`[data-content-key="timeline:${graph.id}"]`).dblclick();
  await expect(head('root')).toBeVisible(); await expect(storyRange()).toHaveCount(0);
}
async function zoom(scope: Scope, high = false) {
  if (scope === 'root') await field('轨道缩放').selectOption(high ? '240' : '100');
  else if (high) await field('组合轨道缩放').press('End');
  else {
    const control = await box(field('组合轨道缩放'));
    await page.mouse.click(control.x + control.width * .31, control.y + control.height / 2);
  }
  await expect.poll(async () => Number(await surface(scope).getAttribute('data-zoom'))).toBeGreaterThan(high ? 225 : 50);
  if (!high) await expect.poll(async () => Number(await surface(scope).getAttribute('data-zoom'))).toBeLessThan(150);
  await surface(scope).evaluate(async element => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); element.scrollLeft = 0; });
}
async function axis(scope: Scope) {
  const label = await box(fixedHeading(scope)), bounds = await box(ruler(scope));
  const viewport = await surface(scope).evaluate(element => ({ scroll: element.scrollLeft, right: element.getBoundingClientRect().left + element.clientLeft + element.clientWidth, scale: Number(element.dataset.zoom) }));
  return { origin: label.x + label.width - viewport.scroll, left: label.x + label.width, right: viewport.right, scale: viewport.scale, y: bounds.y + bounds.height / 2 };
}
async function position(scope: Scope, at: number, pixels = 0) {
  const mapping = await axis(scope), x = Math.round(mapping.origin + at * mapping.scale + pixels);
  assert.ok(x >= mapping.left && x < mapping.right, `指针不在可见标尺内 ${JSON.stringify({ mapping, x, at })}`);
  return { x, y: mapping.y, time: (x - mapping.origin) / mapping.scale, tolerance: .0051 + .65 / mapping.scale };
}
async function seek(scope: Scope, at: number, pixels = 0) {
  const point = await position(scope, at, pixels); await page.mouse.click(point.x, point.y); return point;
}
async function grab(scope: Scope) {
  const handle = head(scope), bounds = await box(handle), mapping = await axis(scope);
  const point = { x: Math.max(mapping.left + 1, Math.min(mapping.right - 2, bounds.x + bounds.width / 2)), y: bounds.y + bounds.height / 2 };
  assert.ok(await handle.evaluate((element, point) => element.contains(document.elementFromPoint(point.x, point.y)), point), '把手不能在标尺内命中');
  await page.mouse.move(point.x, point.y); await page.mouse.down();
}
function timecodeSeconds(text: string) {
  const match = /^(?:(\d{2,}):)?(\d{2}):(\d{2})\.(\d{2})$/.exec(text.trim()); assert.ok(match, '无效时间码：' + text);
  return Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 100;
}
async function codeInViewport(scope: Scope) {
  await expect(code(scope)).toBeVisible();
  const limits = await axis(scope), tip = await box(code(scope));
  assert.ok(tip.x >= limits.left - 1 && tip.x + tip.width <= limits.right + 1, `时间码超出可见标尺 ${JSON.stringify({ tip, limits })}`);
  return { tip, left: limits.left, right: limits.right };
}
function contrast(first: number[], second: number[]) {
  const luminance = (color: number[]) => color.slice(0, 3).reduce((sum, byte, index) => {
    const channel = byte / 255; return sum + (channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4) * [.2126, .7152, .0722][index];
  }, 0);
  const a = luminance(first), b = luminance(second); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}
async function inspectTimelineLines(scope: Scope, palette: string) {
  const strip = await box(ruler(scope)), playhead = await box(surface(scope).locator(views[scope].line)), hover = await box(guide(scope));
  const clip = { x: Math.floor(Math.min(playhead.x, hover.x)) - 6, y: Math.floor(strip.y), width: Math.ceil(Math.abs(playhead.x - hover.x)) + 14, height: Math.ceil(strip.height) };
  const pixels = PNG.sync.read(await page.screenshot({ type: 'png', scale: 'css', clip }));
  const pixel = (at: number) => { const offset = ((pixels.height - 4) * pixels.width + Math.floor(at - clip.x)) * 4; return [...pixels.data.subarray(offset, offset + 3)]; };
  const paper = pixel(hover.x - 4);
  const stroke = (at: number) => [-1, 0, 1].map(offset => pixel(at + offset)).sort((left, right) => contrast(right, paper) - contrast(left, paper))[0];
  const real = stroke(playhead.x), gold = stroke(hover.x);
  assert.ok(Math.max(...real) - Math.min(...real) < 32 && contrast(real, paper) >= 3, '播放头未绘出清晰的中性细线：' + JSON.stringify({ real, paper }));
  assert.ok(gold[0] > gold[1] && gold[1] - gold[2] > 32 && contrast(gold, paper) >= 3, '实际悬停金线不可读：' + JSON.stringify({ gold, paper }));
  assert.ok(palette === 'codexLight' ? real[0] < paper[0] : real[0] > paper[0], '播放头未随明暗主题翻转');
  const grip = head(scope).locator('svg'); await expect(grip.locator('polygon')).toHaveCSS('fill', 'none');
  const small = await box(grip), hit = await box(head(scope)); assert.ok(small.width < hit.width - 5 && small.height <= 19 && hit.width >= 24, '小把手与可拖动热区没有分开');
  evidence[scope + palette] = { real, gold, paper, grip: small, hit, contrast: [contrast(real, paper), contrast(gold, paper)] }; await image(`${scope}-${palette}-guide`, surface(scope));
}
async function checkTimecodeContrast(scope: Scope) {
  const colors = await code(scope).evaluate(element => {
    const paint = document.createElement('canvas').getContext('2d')!, style = getComputedStyle(element);
    return [style.color, style.backgroundColor].map(value => { paint.fillStyle = value; paint.fillRect(0, 0, 1, 1); return Array.from(paint.getImageData(0, 0, 1, 1).data); });
  });
  assert.ok(contrast(colors[0], colors[1]) >= 4.5, '拖动时间码的文字与底色对比不足');
}
async function scrub(scope: Scope) {
  const view = views[scope], label = scope === 'root' ? '根轨' : '组合';
  await zoom(scope); await field(view.snap).check();
  await check(label + '：标尺内大把手、拖动时实采样、吸附两端与 Shift 临时绕开', async () => {
    await expect(code(scope)).toHaveCount(0); await expect(head(scope)).toHaveAttribute('aria-valuemin', '0');
    const bounds = await box(head(scope)), strip = await box(ruler(scope));
    assert.ok(bounds.width >= 18 && bounds.height >= 17 && bounds.y >= strip.y - 1 && bounds.y + bounds.height <= strip.y + strip.height + 1, '把手命中区没有完整留在标尺内');
    const initial = await seek(scope, .45); await nearTime(scope, initial.time, initial.tolerance); await grab(scope);
    try {
      for (const boundary of [markStart, markEnd]) {
        const target = await position(scope, boundary, 4); await page.mouse.move(target.x, target.y + 4, { steps: 4 });
        await nearTime(scope, boundary); await expect(code(scope)).toBeVisible(); near(timecodeSeconds(await code(scope).innerText()), boundary, .0051, '拖动时间码');
        await sample(scope === 'root' ? rootMotion : childMotion, boundary);
        if (scope === 'composition') await sample(rootMotion, groupAt + boundary);
      }
      await page.keyboard.down('Shift');
      const bypass = await position(scope, markEnd, 5); await page.mouse.move(bypass.x, bypass.y); await nearTime(scope, bypass.time, bypass.tolerance);
      await page.keyboard.up('Shift');
      const restored = await position(scope, markEnd, 4); await page.mouse.move(restored.x, restored.y); await nearTime(scope, markEnd);
      const outside = await position(scope, markEnd, 15); await page.mouse.move(outside.x, outside.y); await nearTime(scope, outside.time, outside.tolerance);
      await image(scope + '-drag');
    } finally { await page.keyboard.up('Shift'); await page.mouse.up(); }
    await expect(code(scope)).toHaveCount(0); await dirty();
    await field(view.snap).uncheck(); const free = await seek(scope, markStart, 4); await nearTime(scope, free.time, free.tolerance);
    await grab(scope); const freeDrag = await position(scope, markEnd, -4); await page.mouse.move(freeDrag.x, freeDrag.y); await nearTime(scope, freeDrag.time, freeDrag.tolerance);
    await page.mouse.up(); await expect(code(scope)).toHaveCount(0);
    const beforeGrab = await current(scope), grip = await box(head(scope));
    const side = { x: grip.x + grip.width - 3, y: grip.y + grip.height / 2 };
    await page.mouse.move(side.x, side.y); await page.mouse.down(); await expect(code(scope)).toBeVisible(); await nearTime(scope, beforeGrab);
    await page.keyboard.press('Escape'); await page.mouse.move(side.x + 42, side.y); await page.mouse.up(); await nearTime(scope, beforeGrab); await expect(code(scope)).toHaveCount(0);
  });
  await check(label + '：真实播放头与悬停金线分离，深浅可辨；移动、离开和滚动不改变舞台', async () => {
    await head(scope).press('Home'); await nearTime(scope, 0);
    const start = await axis(scope); await page.mouse.move(start.left + 2, start.y); await page.mouse.down();
    await expect(code(scope)).toBeVisible(); await nearTime(scope, 0); await page.mouse.move(start.left + 24, start.y, { steps: 3 });
    await expect.poll(() => current(scope)).toBeGreaterThan(.08); await expect(guide(scope)).toBeHidden(); await page.mouse.up();
    const actual = await seek(scope, .53); await nearTime(scope, actual.time, actual.tolerance);
    const paused = await current(scope), phase = await stage().getAttribute('data-preview-phase');
    for (const palette of ['codexLight', 'codexDark']) {
      await theme(palette);
      for (const seconds of [1.37, 1.73]) {
        const point = await position(scope, seconds); await page.mouse.move(point.x, point.y, { steps: 3 }); await expect(guide(scope)).toBeVisible();
        near((await box(guide(scope))).x, point.x, 1.2, '悬停线跟随指针'); await expect(guide(scope)).toHaveCSS('pointer-events', 'none');
        await nearTime(scope, paused); await expect(stage()).toHaveAttribute('data-preview-phase', phase!);
        await sample(scope === 'root' ? rootMotion : childMotion, paused); if (scope === 'composition') await sample(rootMotion, groupAt + paused);
        await expect(code(scope)).toHaveCount(0);
      }
      await inspectTimelineLines(scope, palette);
      const inRuler = await position(scope, 1.73), strip = await box(ruler(scope));
      await page.mouse.move(inRuler.x, strip.y + strip.height + 3); await expect(guide(scope)).toBeHidden();
      await page.mouse.move(inRuler.x, inRuler.y); await expect(guide(scope)).toBeVisible();
      await fixedHeading(scope).hover({ position: { x: 10, y: 12 } }); await expect(guide(scope)).toBeHidden();
      await head(scope).hover(); await expect(guide(scope)).toBeHidden(); await grab(scope); await expect(guide(scope)).toBeHidden();
      await checkTimecodeContrast(scope); await page.mouse.up(); await nearTime(scope, paused);
    }
    await zoom(scope, true); const point = await position(scope, .95); await page.mouse.move(point.x, point.y); await expect(guide(scope)).toBeVisible();
    await surface(scope).evaluate(element => { element.scrollLeft += 25; });
    await expect.poll(() => surface(scope).evaluate(element => element.scrollLeft)).toBeGreaterThan(0); await expect(guide(scope)).toBeHidden();
    await nearTime(scope, paused); await zoom(scope); await dirty();
  });
  await check(label + '：细线穿透片段选择和出点裁切；固定标签不定位', async () => {
    const marker = surface(scope).locator(view.marker), line = surface(scope).locator(view.line);
    await surface(scope).locator(view.motion).click({ position: { x: 32, y: 14 } }); await expect(marker).toHaveAttribute('aria-pressed', 'false');
    await marker.scrollIntoViewIfNeeded(); const inner = await seek(scope, 1.26); await nearTime(scope, inner.time, inner.tolerance);
    const stripe = await box(line), clip = await box(marker), point = { x: inner.x, y: clip.y + clip.height / 2 };
    await expect(line).toHaveCSS('pointer-events', 'none');
    assert.ok(stripe.width > 0 && stripe.width <= 3 && point.y >= stripe.y && point.y <= stripe.y + stripe.height, '轨道上的线没有贯穿片段');
    near(stripe.x + stripe.width / 2, point.x, 2.1, '细线与播放头对齐');
    assert.ok(await marker.evaluate((element, point) => element.contains(document.elementFromPoint(point.x, point.y)), point));
    await page.mouse.click(point.x, point.y); await expect(marker).toHaveAttribute('aria-pressed', 'true');
    await fixedHeading(scope).click({ position: { x: 10, y: 12 } }); await nearTime(scope, inner.time, inner.tolerance);
    const trim = marker.locator(view.trim); await marker.hover(); const edge = await box(trim), mapping = await axis(scope);
    const hit = { x: Math.round(edge.x + edge.width / 2), y: edge.y + edge.height / 2 };
    await page.mouse.click(hit.x, mapping.y); near((await box(line)).x + stripe.width / 2, hit.x, 2.1, '细线位于裁切点上');
    await page.mouse.move(hit.x, hit.y); assert.ok(await trim.evaluate((element, point) => element.contains(document.elementFromPoint(point.x, point.y)), hit));
    await page.mouse.down(); await page.mouse.move(hit.x - 25, hit.y, { steps: 6 });
    await expect.poll(async () => Number(await marker.getAttribute('data-duration'))).toBeLessThan(markDuration - .1);
    await page.keyboard.press('Escape'); await page.mouse.up(); await expect(marker).toHaveAttribute('data-duration', String(markDuration)); await dirty();
  });
  await check(label + '：放大后按像素吸附、两端时间码不越界、键盘继续操作', async () => {
    await zoom(scope, true); await field(view.snap).check();
    const inside = await position(scope, markStart, 4); await page.mouse.click(inside.x, inside.y); await nearTime(scope, markStart);
    const outside = await seek(scope, markStart, 15); await nearTime(scope, outside.time, outside.tolerance);
    await grab(scope); const mapping = await axis(scope); await page.mouse.move(mapping.left + 1, mapping.y, { steps: 3 });
    await nearTime(scope, 0); const left = await codeInViewport(scope); near(timecodeSeconds(await code(scope).innerText()), 0, .001, '左侧局部起点');
    await page.mouse.move(mapping.right - 4, mapping.y, { steps: 4 });
    await expect.poll(() => surface(scope).evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
    await expect.poll(async () => { const bounds = await box(head(scope)); return bounds.x + bounds.width / 2; }).toBeGreaterThan(mapping.right - 30);
    const right = await codeInViewport(scope);
    evidence[scope + 'Edges'] = { left, right, zoom: mapping.scale }; await image(scope + '-right-edge'); await page.mouse.up(); await expect(code(scope)).toHaveCount(0);
    await head(scope).press('Home'); await nearTime(scope, 0); await head(scope).press('ArrowRight'); await nearTime(scope, .05);
    await head(scope).press('End'); await nearTime(scope, view.duration); await head(scope).press('Home');
    await head(scope).press('Space'); await expect.poll(() => current(scope)).toBeGreaterThan(.12); await head(scope).press('Space');
    await expect(stage()).toHaveAttribute('data-preview-phase', 'paused'); await expect(code(scope)).toHaveCount(0); await dirty();
  });
}

async function storyPoint(fraction: number) {
  const lane = await box(stage().locator('.story-scrub-lane')), x = Math.round(lane.x + fraction * lane.width);
  const max = Number(await storyRange().getAttribute('max'));
  return { x, y: lane.y + lane.height / 2, expected: max * Math.max(0, Math.min(1, (x - lane.x) / lane.width)), tolerance: max / lane.width + .015 };
}
async function storyAt(expected: number, tolerance = .001) {
  await expect.poll(async () => Math.abs(await previewValue() - expected)).toBeLessThanOrEqual(tolerance);
  await expect.poll(async () => Math.abs(Number(await secondsField().inputValue()) - expected)).toBeLessThanOrEqual(tolerance + .005);
}
async function theme(name: string) {
  await page.evaluate(name => { localStorage.setItem('vns:editor-theme', name); window.dispatchEvent(new StorageEvent('storage', { key: 'vns:editor-theme' })); }, name);
  await expect(page.locator('html')).toHaveAttribute('data-editor-theme', name);
}
async function inspectStoryLayout(name: string) {
  const transport = stage().locator('.preview-transport'), bar = stage().locator('.story-preview-scrubber');
  const bounds = await box(transport), barBox = await box(bar), fieldBox = await box(secondsField()), outputBox = await box(transport.locator('output'));
  for (const item of [barBox, fieldBox, outputBox]) assert.ok(item.x >= bounds.x - 1 && item.x + item.width <= bounds.x + bounds.width + 1, '预览控件横向溢出');
  for (const [start, end] of [[barBox, fieldBox], [barBox, outputBox], [fieldBox, outputBox]]) {
    assert.ok(start.x + start.width <= end.x + 1 || start.y + start.height <= end.y + 1, '秒数、时长和横条不应重叠');
  }
  assert.ok(barBox.width >= 80 && barBox.height >= 24, '横条没有足够的鼠标命中面积');
  const track = await box(bar.locator('.story-scrub-track')), fill = await box(bar.locator('.story-scrub-fill'));
  const fraction = await previewValue() / Number(await storyRange().getAttribute('max'));
  near(fill.width / track.width, fraction, .012, '已播长度对应当前进度');
  const bytes = await bar.screenshot({ type: 'png', scale: 'css' }); assert.ok(bytes.length < 1_000_000);
  const pixels = PNG.sync.read(bytes);
  const read = (left: number) => {
    const sampleX = Math.round((track.x - barBox.x + left) * pixels.width / barBox.width);
    const sampleY = Math.floor((track.y - barBox.y + track.height / 2) * pixels.height / barBox.height);
    const offset = (sampleY * pixels.width + sampleX) * 4; return [...pixels.data.subarray(offset, offset + 3)];
  };
  const played = read(track.width * .18), rest = Array.from({ length: 16 }, (_, offset) => read(track.width * .68 + offset));
  const distance = (first: number[], second: number[]) => Math.hypot(...first.map((byte, index) => byte - second[index]));
  assert.ok(rest.every(color => distance(played, color) >= 24), '实际绘制的已播与未播轨道难以区分');
  assert.ok(rest.some(color => distance(color, rest[0]) >= 20), '未播轨的虚线纹理没有绘出');
  evidence[name] = { bounds, barBox, fieldBox, outputBox, fraction, played, rest }; await image(name, stage());
  return bounds.width;
}
async function verifyStory() {
  await openStoryMode(page, 'script'); await page.locator('#line-scrub_motion textarea').click();
  await expect(stage()).toHaveAttribute('data-preview-key', passage.id + '/scrub_motion'); await expect(storyRange()).toBeVisible();
  await check('剧本：悬停只读，点击和抓动即时改变秒数与实际预览画面，左右端提示不越界', async () => {
    await expect(storyRange()).toHaveAttribute('type', 'range'); assert.equal(await storyRange().evaluate(element => element instanceof HTMLInputElement), true);
    await expect(storyRange()).toHaveAttribute('min', '0'); await expect(storyRange()).toHaveAttribute('step', '0.01');
    assert.equal(Number(await storyRange().getAttribute('max')), duration); await expect(storyTip()).toHaveCount(0);
    await secondsField().fill('2.1'); await secondsField().press('Tab'); await storyAt(2.1); await sample(storyMotion, 2.1);
    const bar = stage().locator('.story-preview-scrubber'), baseline = await stage().getAttribute('data-preview-phase');
    for (const fraction of [0, .73, 1]) {
      const point = await storyPoint(fraction); await page.mouse.move(point.x, point.y); await expect(bar).toHaveAttribute('data-scrub-state', 'hover');
      await expect(storyTip()).toBeVisible(); near(timecodeSeconds(await storyTip().innerText()), point.expected, point.tolerance, '悬停提示');
      const hint = await box(storyTip()), host = await box(bar); assert.ok(hint.x >= host.x - 1 && hint.x + hint.width <= host.x + host.width + 1);
      await storyAt(2.1); await sample(storyMotion, 2.1); await expect(stage()).toHaveAttribute('data-preview-phase', baseline!);
    }
    const clicked = await storyPoint(.31); await page.mouse.click(clicked.x, clicked.y); await storyAt(clicked.expected, clicked.tolerance);
    await sample(storyMotion, await previewValue()); await page.mouse.down();
    for (const fraction of [.55, .78]) {
      const point = await storyPoint(fraction); await page.mouse.move(point.x, point.y, { steps: 4 });
      await expect(bar).toHaveAttribute('data-scrub-state', 'drag'); await storyAt(point.expected, point.tolerance);
      const actual = await previewValue(); await sample(storyMotion, actual); near(timecodeSeconds(await storyTip().innerText()), actual, .006, '拖动提示跟随真实值');
    }
    await image('story-drag', stage()); await page.mouse.up(); await page.mouse.move(3, 3); await expect(storyTip()).toHaveCount(0); await dirty();
  });
  await check('剧本：原生 Home / End / 方向键、空格从定位点续播、越过结尾的秒数输入', async () => {
    await storyRange().press('End'); await storyAt(duration); await storyRange().press('Home'); await storyAt(0);
    await storyRange().press('ArrowRight'); await storyAt(.01); await sample(storyMotion, .01);
    await secondsField().fill('3.2'); await secondsField().press('Tab'); await storyAt(3.2); await sample(storyMotion, 3.2);
    await storyRange().press('Space'); await expect(stage()).toHaveAttribute('data-preview-phase', /actions|dialogue/);
    await expect.poll(previewValue, { timeout: 2500 }).toBeGreaterThan(3.28); await storyRange().press('Space');
    await expect(stage()).toHaveAttribute('data-preview-phase', 'paused'); const paused = await previewValue(); await sample(storyMotion, paused);
    await storyRange().press('Space'); await expect(stage()).toHaveAttribute('data-preview-phase', /actions|dialogue/);
    const thumb = await storyPoint((await previewValue()) / duration); await page.mouse.move(thumb.x, thumb.y); await page.mouse.down();
    await expect(stage()).toHaveAttribute('data-preview-phase', 'paused'); await page.mouse.up();
    await secondsField().fill('9.5'); await secondsField().press('Tab'); await storyAt(9.5); await expect(storyRange()).toHaveAttribute('max', '9.5');
    await secondsField().fill('4'); await secondsField().press('Tab'); await storyAt(4); await dirty();
  });
  await check('剧本：深浅主题实际像素区分已播未播，窄面板不遮挡秒数或总时长', async () => {
    await theme('codexDark'); await page.mouse.move(3, 3); const wide = await inspectStoryLayout('story-dark');
    await sizeWindow(1040); const divider = page.getByRole('separator', { name: '调整文本与预览宽度', exact: true });
    for (let count = 0; count < 14 && await divider.getAttribute('aria-valuenow') !== '75'; count++) await divider.press('ArrowRight');
    await expect(divider).toHaveAttribute('aria-valuenow', '75'); await theme('codexLight');
    const narrow = await inspectStoryLayout('story-light-narrow'); assert.ok(narrow < wide - 70 && narrow <= 280, `没有实际缩窄预览：${wide} → ${narrow}`);
    await theme('codexDark'); await inspectStoryLayout('story-dark-narrow');
  });
  await check('剧本：切换台词清除悬停提示和临时加长的时域，工程保持原样', async () => {
    const point = await storyPoint(.65); await page.mouse.move(point.x, point.y); await expect(storyTip()).toBeVisible();
    await page.locator('#line-scrub_other textarea').click(); await expect(stage()).toHaveAttribute('data-preview-key', passage.id + '/scrub_other');
    await expect(storyTip()).toHaveCount(0); await expect(stage()).toHaveAttribute('data-preview-phase', 'idle');
    await expect(storyRange()).toHaveAttribute('max', String(duration)); await storyAt(duration);
    await expect(stage().locator(`[data-visual-instance="${storyMotion.instanceId}"]`)).toHaveCount(0);
    await secondsField().fill('1'); await secondsField().press('Tab'); await sample(storyMotion, 1); await dirty();
  });
}

await fs.mkdir(output, { recursive: true });
try {
  await saveProject(file, project); const original = await fs.readFile(file);
  app = await launchDesktopFixture({ root, projectFile: file, profile }); page = await app.firstWindow(); page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message)); await page.evaluate('globalThis.__name = value => value');
  assert.equal(path.resolve(fileURLToPath(page.url())).toLowerCase(), path.join(root, 'dist/index.html').toLowerCase());
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 }); await sizeWindow(1280); await openTimeline();
  await scrub('root'); await zoom('root');
  await surface('root').locator(`.timeline-clip[data-node-id="${groupNode}"]`).dblclick({ position: { x: 36, y: 12 } });
  await expect(head('composition')).toBeVisible(); await expect(head('root')).toHaveCount(0); await scrub('composition');
  await check('切换：组合返回、拖动中切预设都不向新范围投递旧指针或时间', async () => {
    await zoom('composition'); await seek('composition', 1.36); const local = await current('composition'); await sample(rootMotion, groupAt + local);
    await button('返回上层').click(); await expect(head('root')).toBeVisible(); await expect(slider(views.composition.head)).toHaveCount(0);
    await zoom('root'); await seek('root', .44); await grab('root'); const point = await position('root', 1.36);
    await page.mouse.move(point.x, point.y); await expect(code('root')).toBeVisible();
    const preset = field('时间轴预设'); await preset.selectOption('graph:' + empty.id); await nearTime('root', 0);
    await page.mouse.move(point.x + 35, point.y); await page.mouse.up(); await nearTime('root', 0); await expect(code('root')).toHaveCount(0);
    await expect(surface('root').locator('.timeline-clip')).toHaveCount(0); await preset.selectOption('graph:' + graph.id); await nearTime('root', 0); await dirty();
    await zoom('root'); const hover = await position('root', 1.18); await page.mouse.move(hover.x, hover.y); await expect(guide('root')).toBeVisible();
    await preset.selectOption('graph:' + empty.id); await nearTime('root', 0); await expect(guide('root')).toBeHidden();
    await preset.selectOption('graph:' + graph.id); await nearTime('root', 0); await expect(guide('root')).toBeHidden();
  });
  await verifyStory(); await expect(page.locator('.timeline-scrub-timecode')).toHaveCount(0); await dirty();
  await check('界面事件：从事件图进入的播放头同样可定位，空格从当前位置续播并暂停', async () => {
    await sizeWindow(1280); await checkUiEventScrub(page, graph); await dirty();
  });
  assert.deepEqual(await fs.readFile(file), original); assert.deepEqual(errors, []); report.status = 'passed';
} catch (error) {
  report.phase = phase; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); process.exitCode = 1; console.error(error);
  if (app && page) await image('failure').catch(() => undefined);
} finally {
  try {
    if (app) {
      const child = app.process(); await app.close(); await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true);
      report.exit = { code: child.exitCode, signal: child.signalCode }; assert.equal(child.exitCode, 0);
    }
    const cleanup = await cleanVerificationDirectories(output, ['project', 'profile']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []);
  } catch (error) { report.status = 'failed'; report.cleanupError = String(error); process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output);
}
