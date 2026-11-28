import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { blueprintFromPerformance, rawSavedBlueprintAction } from '../src/core/blueprint-authoring';
import { createProject, projectSchema, type ParticleEmissionRect, type Project, type VisualObject } from '../src/core/model';
import { particleNumberSpecs } from '../src/core/particle-authoring';
import { arrangePerformanceTimeline, performanceTimeline } from '../src/core/performance-timeline';
import { projectGraphs } from '../src/core/project-resources';
import { createVisualObject, visualParticles } from '../src/core/visual-object';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { showTimelineLifetimeRows } from './lib/timeline-lifetime-rows';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('仅验收当前工作区的源码开发版。');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(root.toLowerCase(), path.resolve('.').toLowerCase());
const output = path.join(root, 'artifacts/particle-emission-region', 'editor-' + randomUUID());
const projectDir = path.join(output, 'project'), file = path.join(projectDir, 'project.vns.json'), profile = path.join(output, 'profile');
const checks: string[] = [], pageErrors: string[] = [];
const report: Record<string, unknown> = { status: 'running', checks, pageErrors };
type Region = ParticleEmissionRect;
type Point = { x: number; y: number };
type ScreenBox = Point & { width: number; height: number };
type RegionHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se';
const regionLabels = { x: '区域横向位置 %', y: '区域纵向位置 %', width: '区域宽度 %', height: '区域高度 %' } satisfies Record<keyof Region, string>;
const regionAxes = Object.keys(regionLabels) as (keyof Region)[];
const full: Region = { x: 0, y: 0, width: 1, height: 1 };
const initialRegion: Region = { x: .16, y: .13, width: .68, height: .74 };
const dragTolerance = .014;
const project = createProject('粒子发射区域验收'); project.width = 800; project.height = 450;
const particle = (name: string): VisualObject => ({ ...createVisualObject('particles'), name, duration: 5, width: .66, height: .68 });
const plain = { ...particle('普通发射夹具'), color: '#f0cf58' };
const glyph = { count: 240, seed: 127, emissionStart: 1.65, timeScale: 1, sizeScale: .34, motionScale: 0, rect: initialRegion };
const imageId = 'fixture_emission_image';
const text: VisualObject = { ...particle('文字发射夹具'), text: 'A', fontSize: 136, color: '#f0cf58', glyphParticles: { ...glyph, source: 'text' } };
const image: VisualObject = { ...particle('图片发射夹具'), color: '#6a193d', glyphParticles: { ...glyph, source: 'image', assetId: imageId } };
const nested: VisualObject = { ...particle('嵌套图片粒子'), startAt: .45, duration: 3, color: '#f0cf58', glyphParticles: image.glyphParticles, keyframes: [{ ...image.keyframes[0], x: .47, y: .53, rotation: 19, scaleX: -.91, scaleY: 1.07 }] };
const inner: VisualObject = { ...createVisualObject('group'), name: '内层组合', width: .78, height: .8, startAt: .4, duration: 4, children: [nested] };
Object.assign(inner.keyframes[0], { x: .52, y: .48, rotation: -15, scaleX: .83, scaleY: 1.07 });
const outer: VisualObject = { ...createVisualObject('group'), name: '外层组合', width: .76, height: .8, duration: 5, children: [inner] };
Object.assign(outer.keyframes[0], { x: .52, y: .49, rotation: 12, scaleX: 1.04, scaleY: .83 });
const light: VisualObject = { ...createVisualObject('solid'), name: '浅色底', duration: 5, layer: 0, color: '#f9f9f9' };
const linked: VisualObject = { ...particle('受控矩形粒子'), particles: { ...plain.particles!, rect: initialRegion }, variableFields: ['particleRectX'] };
const computedX = .29;
project.assets.push({ id: imageId, name: '透明轮廓夹具', kind: 'image', path: 'emission.png' });
const graph = blueprintFromPerformance(project, [plain, text, image, outer, light, linked], '粒子发射验收');
graph.timelineComponent = true; graph.performanceKind = 'standalone'; project.blueprints = [graph];
const nodeId = (object: VisualObject) => {
  const node = graph.nodes.find(item => { const action = rawSavedBlueprintAction(item); return action?.kind === 'visual' && action.instanceId === object.instanceId; });
  assert.ok(node, object.name); return node.id;
};
const tracks = [{ id: 'track_particle_fixture', name: '粒子夹具' }, { id: 'track_light_fixture', name: '浅色底' }];
const placements = new Map([plain, text, image, outer, linked].map((object, index) => [nodeId(object), { at: index * 5, trackId: tracks[0].id }]));
placements.set(nodeId(light), { at: 10, trackId: tracks[1].id });
const model = performanceTimeline(project, graph);
arrangePerformanceTimeline(project, graph, model.clips.map(clip => ({ ...clip, ...placements.get(clip.nodeId)! })), tracks);
const literal = blueprintNodeDefaults('literal'); literal.name = '发射区域 X 夹具'; literal.properties.value = computedX; literal.pins[0].dataType = 'number';
graph.nodes.push(literal); assert.equal(connectBlueprintPins(graph, literal.id, 'value', nodeId(linked), 'object_particleRectX'), undefined);

let app: ElectronApplication | undefined, page: Page | undefined;
const field = (name: string) => page!.getByLabel(name, { exact: true });
const button = (name: string) => page!.getByRole('button', { name, exact: true });
const tab = (name: string) => page!.getByRole('tab', { name, exact: true });
const stage = () => page!.locator('.performance-preview .text-stage:visible');
const canvas = () => field('时间轴画布');
const clip = (object: VisualObject) => canvas().locator(`.timeline-clip[data-node-id="${nodeId(object)}"]`);
const child = (object: VisualObject) => field('组合轨道画布').locator(`.composition-track-clip[data-instance-id="${object.instanceId}"]`);
const visual = (object: VisualObject) => stage().locator(`svg[data-visual-instance="${object.instanceId}"]`);
const selector = (object: VisualObject) => `rect[data-particle-emission-region="${object.instanceId}"]`;
const guides = () => stage().locator('[data-particle-emission-region]');
const regionControls = () => stage().locator('[data-particle-region-move], [data-particle-region-resize]');
const regionHandle = (object: VisualObject, handle: RegionHandle) => stage().locator(handle === 'move'
  ? `[data-particle-region-move="${object.instanceId}"]` : `[data-particle-region-resize="${handle}"][data-instance-id="${object.instanceId}"]`);
const shape = () => field('区域形状');
const regionModule = () => page!.locator('[data-particle-module="region"]');
const circles = (object: VisualObject) => visual(object).locator('[data-glyph-particle]');
const playhead = () => page!.getByRole('slider', { name: '时间轴播放头', exact: true });
const shot = (name: string) => stage().screenshot({ path: path.join(output, name + '.png'), scale: 'css', timeout: 6500 });
const check = async (name: string, verify: () => Promise<void>) => { report.phase = name; await verify(); checks.push(name); console.log('通过：' + name); };
const readSaved = async () => projectSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
const savedGraph = (saved: Project) => {
  const found = projectGraphs(saved).find(item => item.id === graph.id); assert.ok(found); return found;
};
const savedObject = (saved: Project, object: VisualObject) => {
  const node = savedGraph(saved).nodes.find(item => item.id === nodeId(object)); assert.ok(node);
  const action = rawSavedBlueprintAction(node); assert.ok(action?.kind === 'visual'); return action;
};
const save = async () => {
  const control = button('保存工程'); if (await control.isEnabled()) await control.click();
  await expect(page!.locator('.dirty-dot')).toHaveCount(0); return readSaved();
};
const objectPose = (object: VisualObject) => visual(object).locator(':scope > g[transform]').getAttribute('transform');

function withoutRegion({ particles, glyphParticles, children, ...object }: VisualObject): unknown {
  return { ...object, particles: particles && { ...particles, rect: undefined }, glyphParticles: glyphParticles && { ...glyphParticles, rect: undefined }, children: children?.map(withoutRegion) };
}

function compareRegion(actual: Region | undefined, expected: Region, tolerance = 1e-8) {
  assert.ok(actual, '缺少发射区域');
  for (const axis of regionAxes) assert.ok(Math.abs(actual[axis] - expected[axis]) < tolerance, `${regionLabels[axis]}：实际 ${actual[axis]}，预期 ${expected[axis]}`);
}

async function openRegionModule() {
  const module = regionModule(); await expect(module).toHaveCount(1);
  if (!await module.evaluate(element => (element as HTMLDetailsElement).open)) await module.locator(':scope > summary').click();
  await expect(module).toHaveJSProperty('open', true);
  return module;
}

async function expectRegionFields(expected: Region) {
  const module = await openRegionModule(); await expect(module.getByLabel('区域形状', { exact: true })).toBeVisible();
  for (const axis of regionAxes) {
    const control = module.getByLabel(regionLabels[axis], { exact: true });
    await expect(control).toBeVisible();
    await expect.poll(async () => Math.abs(Number(await control.inputValue()) / 100 - expected[axis])).toBeLessThan(1e-5);
  }
}

async function clickClip(item: Locator, multi = false) {
  await item.scrollIntoViewIfNeeded();
  const position = await item.evaluate(element => {
    const box = element.getBoundingClientRect(), viewport = element.closest('.timeline-scroll')!.getBoundingClientRect();
    const header = element.parentElement!.querySelector('.timeline-track-name, .composition-track-head')?.getBoundingClientRect();
    const left = Math.max(box.left, viewport.left, header?.right ?? 0), right = Math.min(box.right, viewport.right);
    if (right - left < 9) throw new Error('片段没有足够的可点击区域');
    return { x: left + Math.min((right - left) / 2, 35) - box.left - element.clientLeft, y: box.height / 2 - element.clientTop };
  });
  await item.click({ position, modifiers: multi ? ['Control'] : [] });
  await expect(item).toHaveAttribute('aria-pressed', String(!multi));
}

async function seek(second: number) {
  const head = playhead(); await head.press('Home');
  for (let index = 0; index < second; index++) await head.press('Shift+ArrowRight');
  await expect(head).toHaveAttribute('aria-valuenow', String(second));
}

async function expectRegion(object: VisualObject, region: Region, parentWidth = project.width, parentHeight = project.height, tolerance = 1e-5) {
  const width = object.width * parentWidth, height = object.height * parentHeight;
  const guide = stage().locator(selector(object));
  await expect(guides()).toHaveCount(1);
  await expect(guide).toBeVisible();
  await expect(guide.locator('..')).toHaveCSS('pointer-events', 'none');
  await expect(guide).toHaveCSS('pointer-events', 'none');
  await expect(guide).toHaveCSS('stroke-dasharray', /[1-9]/);
  const measure = () => guide.evaluate((element: SVGRectElement, instance) => {
    const drawn = document.querySelector<SVGGElement>(`.text-stage svg[data-visual-instance="${instance}"] > g[transform]`);
    const matrix = element.getScreenCTM(), expectedMatrix = drawn?.getScreenCTM();
    if (!matrix || !expectedMatrix) throw new Error('舞台对象或发射区域没有可用的变换矩阵');
    const values = ['x', 'y', 'width', 'height'].map(key => Number(element.getAttribute(key)));
    const corners = [[values[0], values[1]], [values[0] + values[2], values[1]], [values[0], values[1] + values[3]], [values[0] + values[2], values[1] + values[3]]];
    const points = corners.map(([horizontal, vertical]) => {
      const point = new DOMPoint(horizontal, vertical).matrixTransform(matrix); return { x: point.x, y: point.y };
    });
    const transformError = Math.max(...corners.map(([horizontal, vertical], index) => {
      const expectedPoint = new DOMPoint(horizontal, vertical).matrixTransform(expectedMatrix);
      return Math.hypot(points[index].x - expectedPoint.x, points[index].y - expectedPoint.y);
    }));
    return { values, points, transformError, determinant: matrix.a * matrix.d - matrix.b * matrix.c };
  }, object.instanceId);
  const normalize = ([left, top, localWidth, localHeight]: number[]): Region => ({ x: left / width + .5, y: top / height + .5, width: localWidth / width, height: localHeight / height });
  await expect.poll(async () => {
    const result = await measure(), actual = normalize(result.values);
    return result.transformError < .75 && regionAxes.every(axis => Math.abs(actual[axis] - region[axis]) < tolerance);
  }, { message: `发射区域应与 ${object.name} 的本地坐标一致：${JSON.stringify(region)}` }).toBe(true);
  const result = await measure();
  return { ...result, region: normalize(result.values) };
}

async function dragRegion(object: VisualObject, handle: RegionHandle, delta: Point, options: { width?: number; height?: number; cancel?: boolean; during?: () => Promise<void> } = {}) {
  const control = regionHandle(object, handle); await expect(control).toBeVisible();
  const points = await stage().locator(selector(object)).evaluate((element: SVGRectElement, { handle, delta, width, height }) => {
    const matrix = element.getScreenCTM(); if (!matrix) throw new Error('发射区域缺少实际屏幕矩阵');
    const bounds = element.getBBox();
    const horizontal = bounds.x + bounds.width * (handle === 'move' ? .5 : handle.endsWith('e') ? 1 : 0);
    const vertical = bounds.y + bounds.height * (handle === 'move' ? .5 : handle.startsWith('s') ? 1 : 0);
    const start = new DOMPoint(horizontal, vertical).matrixTransform(matrix), end = new DOMPoint(horizontal + delta.x * width, vertical + delta.y * height).matrixTransform(matrix);
    return { start: { x: start.x, y: start.y }, end: { x: end.x, y: end.y } };
  }, { handle, delta, width: object.width * (options.width ?? project.width), height: object.height * (options.height ?? project.height) });
  const hit = await control.evaluate((element, start) => element.contains(document.elementFromPoint(start.x, start.y)), points.start);
  assert.ok(hit, `${object.name} ${handle} 没有命中预览中的实际互动元素：${JSON.stringify(points.start)}`);
  await page!.mouse.move(points.start.x, points.start.y); await page!.mouse.down();
  try {
    await page!.mouse.move(points.end.x, points.end.y, { steps: 7 });
    await options.during?.();
    if (options.cancel) await page!.keyboard.press('Escape');
  } finally { await page!.mouse.up(); }
}

async function plainParticles() {
  return visual(plain).locator(':scope > g[transform] > g[opacity] rect[opacity]').evaluateAll(elements => elements.map(element => {
    const particle = element as SVGRectElement, pose = particle.ownerSVGElement?.querySelector<SVGGElement>(':scope > g[transform]');
    const parentMatrix = pose?.getScreenCTM(), particleMatrix = particle.getScreenCTM();
    if (!parentMatrix || !particleMatrix) throw new Error('粒子缺少实际绘制矩阵。');
    const [x, y, width, height, opacity] = ['x', 'y', 'width', 'height', 'opacity'].map(attribute => Number(element.getAttribute(attribute)));
    const center = new DOMPoint(x + width / 2, y + height / 2).matrixTransform(parentMatrix.inverse().multiply(particleMatrix));
    return { x: center.x, y: center.y, width, height, opacity, color: element.getAttribute('fill') };
  }));
}

async function expectPlainBirths(before: Awaited<ReturnType<typeof plainParticles>>, region: Region) {
  const current = await plainParticles(), origins = visualParticles({ ...plain, particles: { ...plain.particles!, speed: 0 } }, 1);
  assert.equal(current.length, before.length); assert.equal(before.length, origins.length); assert.ok(origins.length > 30);
  const width = project.width * plain.width, height = project.height * plain.height;
  current.forEach(({ x, y, ...appearance }, index) => {
    const { x: previousX, y: previousY, ...previousAppearance } = before[index], origin = origins[index];
    assert.deepEqual(appearance, previousAppearance, '编辑发射区域不得改变已取样粒子的大小、透明度和颜色');
    assert.ok(Math.abs(x - previousX - (region.x + origin.x * (region.width - 1)) * width) < 1e-5, `第 ${index} 粒子的横向出生点或运动没有正确保留`);
    assert.ok(Math.abs(y - previousY - (region.y + origin.y * (region.height - 1)) * height) < 1e-5, `第 ${index} 粒子的纵向出生点或运动没有正确保留`);
  });
}

async function expectVisibleDashes(object: VisualObject, edge: Point[], name: string, background: 'dark' | 'light') {
  await page!.mouse.move(0, 0);
  const bounds = await stage().boundingBox(); assert.ok(bounds);
  const painted = PNG.sync.read(await shot(name));
  const baseline = PNG.sync.read(await stage().screenshot({ scale: 'css', style: `g:has(> ${selector(object)}) { opacity: 0 !important; }` }));
  assert.equal(painted.width, baseline.width); assert.equal(painted.height, baseline.height);
  const [start, end] = edge, dx = end.x - start.x, dy = end.y - start.y, length = Math.hypot(dx, dy);
  assert.ok(length > 42, '虚线的检测边太短');
  const luminance = (png: PNG, offset: number) => .213 * png.data[offset] + .715 * png.data[offset + 1] + .072 * png.data[offset + 2];
  let marks = 0, gaps = 0, runs = 0, wasPainted = false;
  for (let step = Math.ceil(length * .15); step < length * .85; step++) {
    let contrast = 0;
    for (let offset = -2; offset <= 2; offset++) {
      const column = Math.round(start.x - bounds.x + (step * dx - offset * dy) / length);
      const row = Math.round(start.y - bounds.y + (step * dy + offset * dx) / length);
      if (column < 0 || row < 0 || column >= painted.width || row >= painted.height) continue;
      const pixel = (row * painted.width + column) * 4, before = luminance(baseline, pixel), after = luminance(painted, pixel);
      if (background === 'dark' ? before < 55 : before > 200) contrast = Math.max(contrast, Math.abs(after - before));
    }
    if (contrast > 54) { marks++; if (!wasPainted) runs++; wasPainted = true; }
    else { gaps++; wasPainted = false; }
  }
  report[name] = { marks, gaps, runs };
  assert.ok(marks > Math.max(6, length * .12) && gaps > Math.max(3, length * .05) && runs >= 3, `${name} 应在${background === 'dark' ? '深' : '浅'}色底实绘高对比分段：${JSON.stringify({ marks, gaps, runs })}`);
}

async function sampleCenters(object: VisualObject) {
  return circles(object).evaluateAll(elements => elements.map(element => ({ x: Number(element.getAttribute('cx')), y: Number(element.getAttribute('cy')) })));
}

function distributionChange(before: Point[], after: Point[]) {
  if (before.length !== after.length || after.length < 180) return 0;
  const bins = (points: Point[]) => {
    const result = new Map<string, number>();
    for (const point of points) { const key = `${Math.floor(point.x / 8)},${Math.floor(point.y / 8)}`; result.set(key, (result.get(key) ?? 0) + 1); }
    return result;
  };
  const next = bins(after);
  return 1 - [...bins(before)].reduce((sum, [key, count]) => sum + Math.min(count, next.get(key) ?? 0), 0) / before.length;
}

function strokePaintChange(before: PNG, after: PNG, bounds: ScreenBox, corners: Point[]) {
  assert.equal(after.width, before.width); assert.equal(after.height, before.height);
  const left = Math.max(0, Math.ceil(corners[0].x - bounds.x + 4)), right = Math.min(before.width, Math.floor(corners[3].x - bounds.x - 4));
  const top = Math.max(0, Math.ceil(corners[0].y - bounds.y + 4)), bottom = Math.min(before.height, Math.floor(corners[3].y - bounds.y - 4));
  const ink = (png: PNG, offset: number) => png.data[offset + 1] > 55 && png.data[offset + 1] > png.data[offset + 2] * 1.6;
  let shared = 0, onlyA = 0, onlyB = 0;
  for (let row = top; row < bottom; row++) for (let column = left; column < right; column++) {
    const offset = (row * before.width + column) * 4, hasA = ink(before, offset), hasB = ink(after, offset);
    if (hasA && hasB) shared++;
    else if (hasA) onlyA++;
    else if (hasB) onlyB++;
  }
  const changedShare = (onlyA + onlyB) / Math.max(1, shared + onlyA + onlyB);
  const counts = { shared, onlyA, onlyB, changedShare };
  assert.ok(onlyA >= 16 && onlyB >= 16 && changedShare > .2, `同一发射框内部应画出不同的粒子笔画：${JSON.stringify(counts)}`);
  return counts;
}

await fs.mkdir(output, { recursive: true });
try {
  await fs.mkdir(projectDir);
  const bitmap = new PNG({ width: 32, height: 24 }); bitmap.data.fill(0);
  for (let row = 0; row < bitmap.height; row++) for (let column = 0; column < bitmap.width; column++) {
    if (row >= 4 && row <= 19 && (column >= 4 && column <= 10 || row >= 14 && column >= 4 && column <= 27)) bitmap.data.fill(255, (row * bitmap.width + column) * 4, (row * bitmap.width + column + 1) * 4);
  }
  await fs.writeFile(path.join(projectDir, 'emission.png'), PNG.sync.write(bitmap)); await saveProject(file, project);
  app = await launchDesktopFixture({ root, projectFile: file, profile });
  page = await app.firstWindow(); page.setDefaultTimeout(12000); page.on('pageerror', error => pageErrors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize(); window.setContentSize(1400, 900); window.webContents.setBackgroundThrottling(false); });
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
  assert.equal(path.resolve(fileURLToPath(page.url())).toLowerCase(), path.join(root, 'dist/index.html').toLowerCase());
  await page.locator('[data-workspace-tab="assets"]').click(); await field('资源显示范围').selectOption('all'); await field('搜索资源和蓝图').fill(graph.name);
  await page.locator(`[data-content-key="timeline:${graph.id}"]`).dblclick(); await expect(canvas()).toBeVisible();

  await check('旧矩形粒子默认进入唯一发射区域，基础恢复蓝色对象编辑，取消选择移除交互', async () => {
    await seek(1); await expect(visual(plain)).toBeVisible(); await expect(guides()).toHaveCount(0); await expect(regionControls()).toHaveCount(0);
    assert.equal(savedObject(await readSaved(), plain).particles?.rect, undefined);
    await clickClip(clip(plain)); await expect(tab('粒子')).toHaveAttribute('aria-selected', 'true');
    await expectRegionFields(full);
    await expect(page!.getByRole('region', { name: '粒子参数', exact: true }).getByText('发射区域', { exact: true })).toHaveCount(1);
    await expect(field('发射来源')).toHaveCount(0);
    await expect(shape().locator('option')).toHaveText(['矩形', '文字笔画', '图片轮廓']);
    await expect(shape().locator('option:checked')).toHaveText('矩形');
    await expectRegion(plain, full); await expect(regionControls()).toHaveCount(5);
    const transform = stage().locator(`[data-visual-rotate="${plain.instanceId}"]`);
    await expect(transform).toHaveCount(0);
    await shot('01-普通粒子范围');
    await tab('基础').click(); await expect(regionControls()).toHaveCount(0);
    await expect(transform).toBeVisible();
    await expect(stage().locator(`[data-visual-handle="${plain.instanceId}"]`)).toHaveAttribute('stroke', '#67c8ff');
    await tab('粒子').click(); await expect(regionControls()).toHaveCount(5);
    await clickClip(clip(plain), true); await expect(guides()).toHaveCount(0); await expect(regionControls()).toHaveCount(0); await expect(visual(plain)).toBeVisible();
  });

  let plainMoved = full, plainResized = full;
  await check('拖移和拉角预演真实出生点，松手同步数值并只保存局部范围', async () => {
    await clickClip(clip(plain)); await expectRegion(plain, full);
    await expect.poll(async () => (await plainParticles()).length).toBe(plain.particles!.count);
    const before = await plainParticles(), pose = await objectPose(plain), raw = savedObject(await readSaved(), plain);
    const move = { x: .08, y: -.05 }, expectedMove = { ...full, ...move };
    await dragRegion(plain, 'move', move, { during: async () => {
      const draft = await expectRegion(plain, expectedMove, project.width, project.height, dragTolerance);
      await expectPlainBirths(before, draft.region);
      await expect(page!.locator('.dirty-dot')).toHaveCount(0);
    } });
    plainMoved = (await expectRegion(plain, expectedMove, project.width, project.height, dragTolerance)).region;
    await expectRegionFields(plainMoved); await expectPlainBirths(before, plainMoved);
    const shrink = { x: -.34, y: -.28 }, expectedResize = { ...plainMoved, width: plainMoved.width + shrink.x, height: plainMoved.height + shrink.y };
    await dragRegion(plain, 'se', shrink);
    plainResized = (await expectRegion(plain, expectedResize, project.width, project.height, dragTolerance)).region;
    compareRegion(plainResized, { ...plainResized, x: plainMoved.x, y: plainMoved.y });
    await expectRegionFields(plainResized); await expectPlainBirths(before, plainResized);
    assert.equal(await objectPose(plain), pose); await expect(playhead()).toHaveAttribute('aria-valuenow', '1');
    const authored = savedObject(await save(), plain); compareRegion(authored.particles?.rect, plainResized);
    assert.deepEqual(withoutRegion(authored), withoutRegion(raw));
    await expect(page!.locator('[data-dock-panel="inspector"][data-dock-slot="right"]')).toBeVisible();
    await expect(button('播放预览')).toBeVisible(); await page!.mouse.move(0, 0);
    await page!.screenshot({ path: path.join(output, '08-矩形范围与时间轴全窗.png'), scale: 'css', timeout: 6500 });
    report.plainRegion = { moved: plainMoved, resized: plainResized, particles: before.length };
  });

  await check('Esc 取消不写工程，单次撤销和重做只反转上一次拉角', async () => {
    const before = await plainParticles(), savedBytes = await fs.readFile(file), pose = await objectPose(plain);
    const change = { x: -.12, y: .11 }, expected = { ...plainResized, x: plainResized.x + change.x, y: plainResized.y + change.y };
    await dragRegion(plain, 'move', change, { cancel: true, during: async () => {
      await expectRegion(plain, expected, project.width, project.height, dragTolerance);
      assert.notDeepEqual(await plainParticles(), before);
    } });
    await expectRegion(plain, plainResized); await expectRegionFields(plainResized);
    await expect.poll(plainParticles).toEqual(before);
    await expect(page!.locator('.dirty-dot')).toHaveCount(0);
    assert.deepEqual(await fs.readFile(file), savedBytes);
    await button('撤销').click(); await expectRegion(plain, plainMoved); await expectRegionFields(plainMoved);
    await button('重做').click(); await expectRegion(plain, plainResized); await expectRegionFields(plainResized);
    await expect.poll(plainParticles).toEqual(before);
    assert.equal(await objectPose(plain), pose); await expect(playhead()).toHaveAttribute('aria-valuenow', '1');
  });

  await check('矩形、文字笔画和图片轮廓共用范围，数值改动随形状保存', async () => {
    await shape().selectOption({ label: '文字笔画' }); await expect(field('发射用文字')).toBeVisible();
    await expect(button('浏览发射用图片')).toHaveCount(0); await expectRegion(plain, plainResized); await expectRegionFields(plainResized);
    await field('发射用文字').fill('范围继承');
    const width = field(regionLabels.width); await width.fill('58'); await width.press('Tab');
    const shared = { ...plainResized, width: .58 };
    await expectRegion(plain, shared);
    await shape().selectOption({ label: '图片轮廓' }); await expect(shape().locator('option:checked')).toHaveText('图片轮廓');
    await expect(button('浏览发射用图片')).toContainText('透明轮廓夹具'); await expect(field('发射用文字')).toHaveCount(0);
    await expectRegion(plain, shared); await expectRegionFields(shared);
    const imageSource = savedObject(await save(), plain);
    assert.equal(imageSource.glyphParticles?.source, 'image'); assert.equal(imageSource.glyphParticles?.assetId, imageId);
    compareRegion(imageSource.glyphParticles?.rect, shared);
    await shape().selectOption({ label: '矩形' }); await button('确认切换').click();
    await expect(shape().locator('option:checked')).toHaveText('矩形');
    await expect(button('浏览发射用图片')).toHaveCount(0); await expect(field('发射用文字')).toHaveCount(0);
    await expectRegion(plain, shared); await expectRegionFields(shared);
    const rectangle = savedObject(await save(), plain); assert.equal(rectangle.glyphParticles, undefined); compareRegion(rectangle.particles?.rect, shared);
  });

  const resized = { ...initialRegion, width: .54 };
  await check('文字尚未发射也显示范围，可编辑且深色底确实画出高对比虚线', async () => {
    await clickClip(clip(text)); await seek(5);
    await expect(field('发射用文字')).toHaveValue('A'); await expect(circles(text)).toHaveCount(0);
    const result = await expectRegion(text, initialRegion);
    await expectVisibleDashes(text, result.points, '02-文字发射前-深底', 'dark');
    await openRegionModule();
    const width = field(regionLabels.width); await width.fill('54'); await width.press('Tab');
    await expect(width).toHaveValue('54'); await expect(playhead()).toHaveAttribute('aria-valuenow', '5');
    await expectRegion(text, resized); await expect(circles(text)).toHaveCount(0);
  });

  await check('预览发射定位到有效的暂停帧，不修改工程', async () => {
    await save();
    const saved = await fs.readFile(file);
    await button('预览发射').click();
    await expect.poll(async () => Number(await playhead().getAttribute('aria-valuenow'))).toBeGreaterThan(5 + glyph.emissionStart);
    await expect.poll(() => circles(text).count()).toBeGreaterThan(0);
    await expect(button('播放预览')).toBeVisible(); await expectRegion(text, resized);
    await expect(page!.locator('.dirty-dot')).toHaveCount(0); assert.deepEqual(await fs.readFile(file), saved);
  });

  await check('同一时间、同一种子和区域，A/B 的粒子中心分布明显不同，改回 A 完全复现', async () => {
    await field('发射用文字').fill('A'); await seek(8);
    await expect.poll(() => circles(text).count()).toBeGreaterThanOrEqual(180);
    await expect(visual(text).locator('[data-glyph-error]')).toHaveCount(0);
    await stage().scrollIntoViewIfNeeded(); await page!.mouse.move(0, 0);
    const region = await expectRegion(text, resized), bounds = await stage().boundingBox(); assert.ok(bounds);
    const initial = await sampleCenters(text), paintA = PNG.sync.read(await shot('03-文字笔画-A'));
    await field('发射用文字').fill('B');
    await expect.poll(async () => distributionChange(initial, await sampleCenters(text))).toBeGreaterThan(.3);
    await stage().scrollIntoViewIfNeeded(); await page!.mouse.move(0, 0);
    await expect.poll(() => stage().boundingBox()).toEqual(bounds);
    const updated = await sampleCenters(text), paintB = PNG.sync.read(await shot('04-文字笔画-B'));
    await expect(playhead()).toHaveAttribute('aria-valuenow', '8'); await expect(field(particleNumberSpecs.glyphSeed.name)).toHaveValue('127');
    for (const point of [...initial, ...updated]) {
      const horizontal = point.x / (project.width * text.width) + .5, vertical = point.y / (project.height * text.height) + .5;
      assert.ok(horizontal >= resized.x && horizontal <= resized.x + resized.width && vertical >= resized.y && vertical <= resized.y + resized.height, JSON.stringify(point));
    }
    await field('发射用文字').fill('A'); await expect.poll(() => sampleCenters(text)).toEqual(initial);
    report.distribution = { count: initial.length, changedShare: distributionChange(initial, updated), visiblePixels: strokePaintChange(paintA, paintB, bounds, region.points) };
    await field('发射用文字').fill(''); await expect(circles(text)).toHaveCount(0); await expect(button('预览发射')).toBeDisabled(); await expectRegion(text, resized);
    await field('发射用文字').fill('A'); await expect.poll(() => sampleCenters(text)).toEqual(initial);
  });

  await check('图片轮廓范围可见于浅色底，播放或隐藏时移除，暂停和恢复后返回', async () => {
    await clickClip(clip(image)); await seek(10);
    await openRegionModule(); await expect(shape().locator('option:checked')).toHaveText('图片轮廓'); await expect(button('浏览发射用图片')).toContainText('透明轮廓夹具');
    await expect(circles(image)).toHaveCount(0);
    const result = await expectRegion(image, initialRegion);
    await expectVisibleDashes(image, result.points, '05-图片发射前-浅底', 'light');
    await seek(12); await expect.poll(() => circles(image).count()).toBeGreaterThan(60);
    await button('播放预览').click(); await expect(button('暂停预览')).toBeVisible(); await expect(visual(image)).toBeVisible(); await expect(guides()).toHaveCount(0); await expect(regionControls()).toHaveCount(0);
    await button('暂停预览').click(); await expectRegion(image, initialRegion); await expect(regionControls()).toHaveCount(5);
    const hidden = button('隐藏轨道 粒子夹具'); await hidden.click(); await expect(hidden).toHaveAttribute('aria-pressed', 'true');
    await expect(visual(image)).toHaveCount(0); await expect(guides()).toHaveCount(0); await expect(regionControls()).toHaveCount(0);
    await hidden.click(); await expectRegion(image, initialRegion); await expect(regionControls()).toHaveCount(5);
  });

  await check('蓝图计算 X 只读，拖动保留锁轴，拉角回写时间轴宽度变量而不烘入原值', async () => {
    await clickClip(clip(linked)); await seek(21);
    const resolved = { ...initialRegion, x: computedX };
    await expectRegion(linked, resolved); await expectRegionFields(resolved); await expect(field(regionLabels.x)).toBeDisabled();
    const width = field(regionLabels.width); await expect(width).toBeEnabled(); await width.click({ button: 'right' });
    await page!.getByRole('menu', { name: '属性操作', exact: true }).getByRole('menuitem', { name: '设为变量', exact: true }).click();
    const bound = await save(), raw = savedObject(bound, linked);
    const input = savedGraph(bound).exposedInputs.find(item => item.name === regionLabels.width); assert.ok(input); assert.equal(input.defaultValue, initialRegion.width);
    await dragRegion(linked, 'move', { x: -.13, y: .06 });
    const moved = (await expectRegion(linked, { ...resolved, y: resolved.y + .06 }, project.width, project.height, dragTolerance)).region;
    compareRegion(moved, { ...moved, x: computedX, width: initialRegion.width });
    await dragRegion(linked, 'nw', { x: -.10, y: .10 });
    const northwest = (await expectRegion(linked, { ...moved, y: moved.y + .10, height: moved.height - .10 }, project.width, project.height, dragTolerance)).region;
    compareRegion(northwest, { ...northwest, x: computedX, width: initialRegion.width });
    await dragRegion(linked, 'se', { x: -.11, y: 0 });
    const final = (await expectRegion(linked, { ...northwest, width: northwest.width - .11 }, project.width, project.height, dragTolerance)).region;
    compareRegion(final, { ...final, x: computedX }); await expectRegionFields(final); await expect(field(regionLabels.x)).toBeDisabled();
    const persisted = await save(), node = savedObject(persisted, linked), timeline = savedGraph(persisted);
    compareRegion(node.particles?.rect, { ...final, x: initialRegion.x, width: initialRegion.width });
    assert.deepEqual(withoutRegion(node), withoutRegion(raw));
    assert.deepEqual(timeline.links, savedGraph(bound).links);
    assert.ok(Math.abs(Number(timeline.exposedInputs.find(item => item.id === input.id)?.defaultValue) - final.width) < 1e-8);
    await expect(playhead()).toHaveAttribute('aria-valuenow', '21'); await shot('09-锁轴和公开宽度');
  });

  await check('展开区间和进入双层组合均可编辑镜像子粒子的局部区域，不改对象变换', async () => {
    await clickClip(clip(outer)); await seek(15); await expect(visual(nested)).toHaveCount(0); await expect(guides()).toHaveCount(0);
    await showTimelineLifetimeRows(page!, outer, inner);
    await canvas().locator(`.lifetime-span[data-instance-id="${nested.instanceId}"]`).click();
    const width = project.width * outer.width * inner.width, height = project.height * outer.height * inner.height;
    const rootSelection = await expectRegion(nested, initialRegion, width, height); assert.ok(rootSelection.determinant < 0);
    await shot('06-外层区间选中子粒子');
    const poses = () => Promise.all([outer, inner, nested].map(objectPose));
    const before = await poses(), rootTime = await playhead().getAttribute('aria-valuenow'), raw = savedObject(await readSaved(), outer);
    const move = { x: -.075, y: .09 };
    await dragRegion(nested, 'move', move, { width, height });
    const moved = (await expectRegion(nested, { ...initialRegion, x: initialRegion.x + move.x, y: initialRegion.y + move.y }, width, height, dragTolerance)).region;
    await expectRegionFields(moved); assert.deepEqual(await poses(), before); assert.equal(await playhead().getAttribute('aria-valuenow'), rootTime);
    await clip(outer).press('Enter'); await expect(page!.locator('.composition-workspace')).toHaveAttribute('data-group-id', outer.instanceId);
    await button('进入组合 ' + inner.name).click(); await expect(page!.locator('.composition-workspace')).toHaveAttribute('data-group-id', inner.instanceId);
    await clickClip(child(nested));
    const compositionSelection = await expectRegion(nested, moved, width, height); assert.ok(compositionSelection.determinant < 0);
    const compositionClock = field('组合当前时间');
    const compositionPose = await poses(), compositionTime = await compositionClock.innerText();
    const delta = { x: .055, y: .055 };
    await dragRegion(nested, 'nw', delta, { width, height });
    const final = (await expectRegion(nested, { x: moved.x + delta.x, y: moved.y + delta.y, width: moved.width - delta.x, height: moved.height - delta.y }, width, height, dragTolerance)).region;
    assert.ok(Math.abs(final.x + final.width - moved.x - moved.width) < 1e-5, '西北拉角必须固定东南角 X');
    assert.ok(Math.abs(final.y + final.height - moved.y - moved.height) < 1e-5, '西北拉角必须固定东南角 Y');
    await expectRegionFields(final); assert.deepEqual(await poses(), compositionPose); assert.equal(await compositionClock.innerText(), compositionTime);
    await shot('07-双层组合粒子范围');
    const hide = button('隐藏轨道 ' + nested.name); await hide.click(); await expect(hide).toHaveAttribute('aria-pressed', 'true');
    await expect(visual(nested)).toHaveCount(0); await expect(guides()).toHaveCount(0); await expect(regionControls()).toHaveCount(0);
    await hide.click(); await expectRegion(nested, final, width, height); await expect(regionControls()).toHaveCount(5);
    const saved = savedObject(await save(), outer); compareRegion(saved.children?.[0].children?.[0].glyphParticles?.rect, final);
    assert.deepEqual(withoutRegion(saved), withoutRegion(raw));
  });

  assert.deepEqual(pageErrors, []); report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); process.exitCode = 1;
  await page?.screenshot({ path: path.join(output, 'failure.png'), scale: 'css', timeout: 6000 }).catch(() => undefined);
  console.error(report.error);
} finally {
  try {
    if (app) {
      const owned = app.process(); await app.close();
      await expect.poll(() => owned.exitCode !== null || owned.signalCode !== null).toBe(true);
      report.exit = { code: owned.exitCode, signal: owned.signalCode }; assert.equal(owned.exitCode, 0);
    }
    const cleanup = await cleanVerificationDirectories(output, ['project', 'profile']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []);
  } catch (error) { report.status = 'failed'; report.cleanupError = String(error); process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output);
}
