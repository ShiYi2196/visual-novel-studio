import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { blueprintInputValue } from '../../src/core/blueprint';
import { createProject, type Project, type UiAnimationClip, type UiComponent } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { projectGraphs } from '../../src/core/project-resources';
import { addUiAnimationTrack, createUiAnimationClip, sampleUiAnimationTrack } from '../../src/core/ui-animation-clips';
import { createUiEventGraph } from '../../src/core/ui-logic';
import { plainDirectory, readPlain, serialized, sha256 } from './game-template-files';
import type { DesktopAcceptanceContext, DesktopAcceptanceFixture, DesktopAcceptanceModule } from './modular-desktop-context';
import { expectWorkbenchSaved, workbenchSaveState } from './ui-design-controls';

type Color = readonly [number, number, number];
type Box = { x: number; y: number; width: number; height: number };
type Shift = { x: number; y: number };
const withIds = (id: string, name: string, text: string, normalizedX: number, normalizedY: number, colors: readonly [Color, Color, Color]) => ({
  id, name, text, x: normalizedX, y: normalizedY, colors, image: id + '_image', child: id + '_child', caption: id + '_text', asset: id + '_skin',
});
type Subject = ReturnType<typeof withIds>;
const beacon = withIds('qa_motion_beacon', '灯塔面板', '灯塔信号', .11, .14, [[196, 70, 34], [245, 157, 63], [111, 46, 35]]);
const vessel = withIds('qa_motion_vessel', '补给船面板', '补给就绪', .65, .48, [[21, 112, 122], [78, 211, 205], [23, 67, 89]]);
const subjects = [beacon, vessel];
const pageId = 'qa_motion_designer_page', pageName = '海港信号站', clipName = '灯塔信号入场';
const presetName = '灯塔信号弹出', assetFolder = 'assets/motion-designer-fixture';
const imageWidth = 320, imageHeight = 144, ink: Color = [255, 242, 179];
const duration = 2, at = .8, terminalX = .25;
const skinPick = { x: .075, y: .27 };
const assetPath = (subject: Subject) => `${assetFolder}/${subject.asset}.png`;
const button = (scope: Locator | Page, name: string) => scope.getByRole('button', { name, exact: true });
const field = (scope: Locator | Page, name: string) => scope.getByLabel(name, { exact: true });
const rendered = (scope: Locator, id: string) => scope.locator(`[data-animation-preview="${id}"]`);
const shelf = (page: Page) => page.getByRole('region', { name: '动画时间轴', exact: true });
const canvas = (page: Page) => field(page, '界面设计画布');
const tree = (page: Page) => page.getByRole('tree', { name: '界面对象树', exact: true });
const subjectRow = (page: Page, subject: Subject) => tree(page).locator(`[data-hierarchy-id="${subject.id}"]`);
const designerWorkspace = (page: Page) => page.locator('.ui-workspace:visible').filter({ has: shelf(page) });
const savedPage = (project: Project) => {
  const result = project.ui.customPages.find(item => item.id === pageId);
  assert.ok(result, '隔离工程缺少动画页面。');
  return result;
};
const savedClip = (project: Project) => {
  const result = project.ui.animations?.find(item => item.pageId === pageId && item.name === clipName);
  assert.ok(result, '隔离工程缺少页面动画。');
  return result;
};
const axisTrack = (clip: UiAnimationClip, property: 'x' | 'y') => clip.tracks.find(item => item.componentId === beacon.id && item.property === property);

function makeFixture({ name }: DesktopAcceptanceFixture): Project {
  const project = createProject(name);
  project.width = 1280;
  project.height = 720;
  project.resourceSettings = { ...project.resourceSettings, importMode: 'copy', directory: 'assets', syncFolders: false };
  const components = subjects.flatMap((subject): UiComponent[] => {
    project.assets.push({ id: subject.asset, name: subject.name + '底图', kind: 'image', path: assetPath(subject), width: imageWidth, height: imageHeight });
    return [
      { id: subject.id, name: subject.name, kind: 'panel', objectRoot: true, page: 'custom', text: '', x: subject.x, y: subject.y, width: .24, height: .24 },
      { id: subject.image, name: subject.name + '底图', kind: 'image', objectId: subject.id, childLayer: 'background', page: 'custom', text: '', x: 0, y: 0, width: 1, height: 1, assetId: subject.asset, style: { imageFit: 'stretch' } },
      { id: subject.child, name: subject.name + '文字对象', kind: 'panel', objectRoot: true, parentId: subject.id, page: 'custom', text: '', x: .10, y: .18, width: .80, height: .62 },
      { id: subject.caption, name: subject.name + '文字', kind: 'text', objectId: subject.child, page: 'custom', text: subject.text, x: 0, y: 0, width: 1, height: 1, style: { fontSize: 42, textColor: '#fff2b3', align: 'center', textBox: 'caption' } },
    ];
  });
  project.ui.customPages.push({ id: pageId, name: pageName, modal: false, background: '#182b3d', components });
  createUiEventGraph(project, pageId, '海港信号事件');
  const clip = createUiAnimationClip(project, pageId);
  clip.name = clipName;
  clip.duration = duration;
  addUiAnimationTrack(clip, components[0], 'x').keys[1].value = terminalX;
  requireProjectFormat(project, pageAndBindingFormat(project));
  return project;
}

async function prepareFixture(fixture: DesktopAcceptanceFixture, project: Project) {
  const directory = path.dirname(fixture.projectFile), relative = path.relative(fixture.fixtureDirectory, directory);
  assert.ok(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), '图像只能写入本轮隔离作品。');
  await plainDirectory(directory);
  const folder = path.join(directory, assetFolder), assets = path.dirname(folder);
  await fs.mkdir(assets).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
  await plainDirectory(assets);
  await fs.mkdir(folder);
  await plainDirectory(folder);
  for (const subject of subjects) {
    assert.equal(project.assets.find(asset => asset.id === subject.asset)?.path, assetPath(subject));
    const image = new PNG({ width: imageWidth, height: imageHeight });
    for (let row = 0; row < imageHeight; row++) for (let column = 0; column < imageWidth; column++) {
      const band = row >= imageHeight * .80 ? 2 : column < imageWidth * .16 ? 1 : 0;
      image.data.set([...subject.colors[band], 255], (row * imageWidth + column) * 4);
    }
    await fs.writeFile(path.join(directory, assetPath(subject)), PNG.sync.write(image), { flag: 'wx' });
  }
}

type SharedSnapshots = Record<'before' | 'after', { file: string; sha256: string }>;

async function preserveSharedSnapshot(context: DesktopAcceptanceContext, phase: keyof SharedSnapshots, saved: Project) {
  const file = `saved-shared-${phase}.json`, bytes = Buffer.from(serialized(saved), 'utf8');
  await plainDirectory(context.output);
  await fs.writeFile(path.join(context.output, file), bytes, { flag: 'wx' });
  return { file, sha256: sha256(bytes) };
}

async function preserveFixtureArtwork(context: DesktopAcceptanceContext, sharedSnapshots: SharedSnapshots) {
  const saved = await context.read(), projectDirectory = path.dirname(context.projectFile);
  const root = path.join(context.output, 'saved-artwork');
  let directory = context.output;
  await plainDirectory(directory);
  for (const name of ['saved-artwork', ...assetFolder.split('/')]) {
    directory = path.join(directory, name);
    await fs.mkdir(directory);
    await plainDirectory(directory);
  }
  const assets = [];
  for (const subject of subjects) {
    const projectPath = assetPath(subject);
    assert.equal(saved.assets.find(asset => asset.id === subject.asset)?.path, projectPath);
    const bytes = await readPlain(projectDirectory, projectPath, 512 * 1024);
    const image = PNG.sync.read(bytes);
    assert.deepEqual([image.width, image.height], [imageWidth, imageHeight]);
    await fs.writeFile(path.join(root, projectPath), bytes, { flag: 'wx' });
    assets.push({ id: subject.asset, projectPath, file: `saved-artwork/${projectPath}`, bytes: bytes.length, sha256: sha256(bytes) });
  }
  context.evidence.nativeHandoff = { project: 'saved-project.json', pageId, clipId: savedClip(saved).id, assets, sharedSnapshots };
}

async function seek(scope: Locator, label: string, time: number) {
  const input = field(scope, label);
  await input.fill(String(time));
  await input.press('Tab');
  await expect(input).toHaveJSProperty('valueAsNumber', time);
}

async function box(locator: Locator): Promise<Box> {
  const bounds = await locator.boundingBox();
  assert.ok(bounds && bounds.width > 0 && bounds.height > 0, `目标没有可见几何：${locator}`);
  return bounds;
}

const motionCanvas = (scope: Locator) => scope.locator(`.ui-motion-viewport canvas.ui-godot-canvas:visible[data-page-id="${pageId}"]`);

async function artwork(scope: Locator, subject: Subject) {
  const surface = motionCanvas(scope);
  await expect(surface).toBeVisible({ timeout: 25000 });
  // 命中层随指针立即更新，等 Godot 的色带边界和文字像素追上同一帧。
  const measure = () => surface.evaluate((element: HTMLCanvasElement, { subject, ink }) => {
    const layer = element.closest('.ui-motion-viewport')!;
    function bounds(id: string) {
      const hit = layer.querySelector('[data-animation-preview="' + CSS.escape(id) + '"]');
      if (!hit) return;
      const { x, y, width, height } = hit.getBoundingClientRect();
      if (width && height) return { x, y, width, height };
    }
    const { colors } = subject;
    const root = bounds(subject.id), skin = bounds(subject.image), child = bounds(subject.child), text = bounds(subject.caption);
    if (!root || !skin || !child || !text) return;
    const rect = element.getBoundingClientRect(), sx = element.width / rect.width, sy = element.height / rect.height;
    const left = Math.round((skin.x - rect.x) * sx), top = Math.round((skin.y - rect.y) * sy);
    const width = Math.round(skin.width * sx), height = Math.round(skin.height * sy);
    const pixels = element.getContext('2d')!.getImageData(0, 0, element.width, element.height).data;
    function matches(x: number, y: number, color: Color, tolerance = 10) {
      if (x < 0 || x >= element.width || y < 0 || y >= element.height) return false;
      const offset = (y * element.width + x) * 4;
      return pixels[offset + 3] >= 245 && color.every((channel, index) => Math.abs(pixels[offset + index] - channel) <= tolerance);
    }
    const stripX = left + Math.round(width * .075), faceY = top + Math.round(height * .12);
    // 共享预设会把船的右边缘放大到画布外。检查最后一个可见像素，避免越界读到下一行。
    const right = Math.min(left + width, element.width);
    if (!matches(left + 2, faceY, colors[1]) || matches(left - 3, faceY, colors[1])
      || !matches(right - 3, faceY, colors[0]) || matches(right + 2, faceY, colors[0])
      || !matches(stripX, top + 2, colors[1]) || matches(stripX, top - 3, colors[1])
      || !matches(stripX, top + height - 3, colors[2]) || matches(stripX, top + height + 2, colors[2])) return;
    const x0 = Math.floor((text.x - rect.x) * sx), y0 = Math.floor((text.y - rect.y) * sy);
    let minX = element.width, minY = element.height, maxX = 0, maxY = 0, count = 0;
    for (let y = y0; y < y0 + text.height * sy; y++) for (let x = x0; x < x0 + text.width * sx; x++) {
      if (!matches(x, y, ink, 35)) continue;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      count++;
    }
    if (count < 32) return;
    const glyphs = { x: rect.x + minX / sx, y: rect.y + minY / sy, width: (maxX - minX + 1) / sx, height: (maxY - minY + 1) / sy };
    return { root, skin, child, text, glyphs };
  }, { subject, ink });
  let painted: Awaited<ReturnType<typeof measure>>;
  await expect.poll(async () => painted = await measure(), {
    timeout: 10000, intervals: [16, 32, 64], message: subject.name + '的 Godot 底图与子文字应对齐命中层',
  }).toBeDefined();
  assert.ok(painted);
  return painted;
}
type Artwork = Awaited<ReturnType<typeof artwork>>;

async function verifyShift(scope: Locator, subject: Subject, before: Artwork, delta: Shift) {
  const parts = ['root', 'skin', 'child', 'text', 'glyphs'] as const;
  await expect.poll(async () => {
    const after = await artwork(scope, subject);
    return Math.max(...parts.flatMap(part => [
      Math.abs(after[part].x - before[part].x - delta.x), Math.abs(after[part].y - before[part].y - delta.y),
      Math.abs(after[part].width - before[part].width), Math.abs(after[part].height - before[part].height),
    ]));
  }, { message: '父对象、图像、子对象和文字应以同一屏幕位移重绘' }).toBeLessThan(2.25);
  return artwork(scope, subject);
}

async function dragHeld<Result>(page: Page, handle: Locator, delta: Shift, whileHeld: (move: (offset: Shift) => Promise<void>) => Promise<Result>, grab: Shift = { x: .5, y: .5 }): Promise<Result> {
  const { x: left, y: top, width, height } = await box(handle), start = { x: left + width * grab.x, y: top + height * grab.y };
  const move = (offset: Shift) => page.mouse.move(start.x + offset.x, start.y + offset.y, { steps: 8 });
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  try {
    await move(delta);
    return await whileHeld(move);
  } finally {
    await page.mouse.up();
  }
}

const normalizedPosition = (bounds: Box, stage: Box): Shift => ({ x: (bounds.x - stage.x) / stage.width, y: (bounds.y - stage.y) / stage.height });

async function selectSubject(page: Page, subject: Subject) {
  const row = subjectRow(page, subject);
  await row.locator('.ui-hierarchy-caption').click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await expect(canvas(page).locator(`[data-motion-gizmo="${subject.id}"]`)).toBeVisible();
}

async function saveShortcut(context: DesktopAcceptanceContext) {
  await expect(workbenchSaveState(context.page)).toHaveAttribute('data-unsaved', 'true');
  await context.page.keyboard.press('Control+s');
  await expectWorkbenchSaved(context.page);
  return context.read();
}

async function assertDesignMode(page: Page) {
  const header = page.locator('.ui-editor-header:visible');
  await expect(header).toHaveAttribute('data-ui-page-view', 'design');
  const modes = field(header, '界面编辑模式');
  await expect(modes.getByRole('button')).toHaveText(['设计', '事件图']);
  await expect(button(modes, '设计')).toHaveAttribute('aria-pressed', 'true');
  await expect(field(header, '设计页面')).toHaveValue(pageId);
}

async function toggleAnimation(page: Page, open: boolean) {
  const toggle = button(shelf(page), '动画');
  if (await toggle.getAttribute('aria-expanded') !== String(open)) await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', String(open));
}

async function verifyDockGeometry(context: DesktopAcceptanceContext, baseline: Project, clip: UiAnimationClip) {
  const { page } = context;
  await assertDesignMode(page);
  const timeline = shelf(page), toggle = button(timeline, '动画'), stage = canvas(page), surface = stage.locator('[data-ui-zoom-surface]'), hierarchy = tree(page);
  const divider = page.getByRole('separator', { name: '调整动画时间轴高度', exact: true });
  const artworkInDesign = surface.locator(`[data-component-id="${beacon.id}"]`);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(artworkInDesign).toBeVisible();
  const baselinePosition = normalizedPosition(await box(artworkInDesign), await box(surface));
  const stageHandle = await stage.elementHandle(), surfaceHandle = await surface.elementHandle(), hierarchyHandle = await hierarchy.elementHandle();
  assert.ok(stageHandle && surfaceHandle && hierarchyHandle, '要记录原生画布及层级 DOM 身份。');
  const sameDesign = async () => {
    await assertDesignMode(page);
    await expect(page.locator('[data-ui-zoom-surface]:visible')).toHaveCount(1);
    assert.ok(await stage.evaluate((current, previous) => current === previous, stageHandle));
    assert.ok(await surface.evaluate((current, previous) => current === previous, surfaceHandle));
    assert.ok(await hierarchy.evaluate((current, previous) => current === previous, hierarchyHandle));
  };
  try {
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const picker = field(timeline, '当前页面动画');
    await picker.selectOption(clip.id);
    await expect(picker).toHaveValue(clip.id);
    await expect(button(timeline, '新建页面动画')).toBeEnabled();
    await artwork(surface, beacon);
    await expect(surface.locator('canvas.ui-godot-canvas')).toHaveCount(1);
    await expect(motionCanvas(surface)).toHaveAttribute('data-process-id', /^[1-9][0-9]*$/);
    await expect(surface.locator('.ui-motion-content, .ui-text-content, [data-ui-image-source], [data-component-id]')).toHaveCount(0);
    await sameDesign();
    await expect(divider).toHaveAttribute('aria-orientation', 'horizontal');
    const height = async () => (await box(timeline)).height;
    const initial = await height();
    const held = await dragHeld(page, divider, { x: 0, y: -80 }, async () => {
      await expect.poll(height).toBeGreaterThan(initial + 35);
      await expect(divider).toHaveAttribute('data-split-active', 'true');
      await sameDesign();
      return height();
    });
    const released = await height();
    assert.ok(Math.abs(released - held) < 2, '松手应保留实际拖动后的时间轴高度。');
    await context.capture('00-dark-timeline-raised');
    const splitValue = Number(await divider.getAttribute('aria-valuenow'));
    await divider.press('ArrowDown');
    await expect(divider).toHaveAttribute('aria-valuenow', String(splitValue + 2));
    await expect.poll(height).toBeLessThan(released - 2);
    const keyboardHeight = await height();
    await toggle.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(divider).toHaveCount(0);
    await expect(surface.locator('[data-animation-preview]')).toHaveCount(0);
    await expect(artworkInDesign).toBeVisible();
    await sameDesign();
    const restored = normalizedPosition(await box(artworkInDesign), await box(surface));
    assert.ok(Math.abs(restored.x - baselinePosition.x) < .002 && Math.abs(restored.y - baselinePosition.y) < .002, '收折必须恢复原设计坐标。');
    await toggle.press('Space');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(picker).toHaveValue(clip.id);
    await expect.poll(async () => Math.abs(await height() - keyboardHeight)).toBeLessThan(2);
    await sameDesign();
    await divider.press('Home');
    await expect.poll(async () => Math.abs(await height() - initial)).toBeLessThan(2);
    await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
    await expect(button(page, '撤销')).toBeDisabled();
    assert.deepEqual(await context.read(), baseline);
    context.evidence.designerDock = { initial, held, released, keyboardHeight, baselinePosition, restored, sameCanvas: true, sameHierarchy: true, noProjectChange: true };
  } finally {
    await Promise.all([stageHandle.dispose(), surfaceHandle.dispose(), hierarchyHandle.dispose()]);
  }
}

async function captureArtwork(context: DesktopAcceptanceContext, name: string, subject: Subject, current: Artwork, oldSkin?: Box) {
  const viewport = await context.page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await context.capture(name, context.page, bytes => {
    const png = PNG.sync.read(bytes);
    const pixel = (screenX: number, screenY: number): Color => {
      const column = Math.floor(screenX * png.width / viewport.width), row = Math.floor(screenY * png.height / viewport.height);
      assert.ok(column >= 0 && column < png.width && row >= 0 && row < png.height, `证据采样坐标越界：${name}`);
      const offset = (row * png.width + column) * 4;
      return [png.data[offset], png.data[offset + 1], png.data[offset + 2]];
    };
    const difference = (first: Color, second: Color) => Math.max(...first.map((value, index) => Math.abs(value - second[index])));
    const sample = (bounds: Box, horizontal: number, vertical: number) => pixel(bounds.x + bounds.width * horizontal, bounds.y + bounds.height * vertical);
    const strip = sample(current.skin, skinPick.x, skinPick.y), face = sample(current.skin, .70, .12), edge = sample(current.skin, .68, .92);
    assert.ok([strip, face, edge].every((color, index) => difference(color, [subject.colors[1], subject.colors[0], subject.colors[2]][index]) <= 10), `${name}：可见底图未呈现三个素材色带。${JSON.stringify({ strip, face, edge })}`);
    const { x: left, y: top, width, height } = current.glyphs;
    let textPixels = 0;
    for (let row = Math.ceil(top); row < top + height; row++) for (let column = Math.ceil(left); column < left + width; column++) {
      if (difference(pixel(column, row), ink) <= 52) textPixels++;
    }
    assert.ok(textPixels >= 8, `${name}：未在子对象文字范围找到足够的文字像素 (${textPixels})。`);
    const oldStrip = oldSkin && sample(oldSkin, skinPick.x, skinPick.y);
    if (oldStrip) assert.ok(difference(oldStrip, subject.colors[1]) > 55, `${name}：拖动前位置仍残留底图像素。`);
    context.evidence[name] = { subject: subject.id, geometry: current, strip, face, edge, textPixels, ...(oldStrip && { oldStrip }) };
  });
}

async function dragPlayhead(page: Page, sheet: Locator, lane: Locator, from: number, to: number) {
  const slider = sheet.getByRole('slider', { name: '动画播放头', exact: true });
  await expect(slider).toHaveAttribute('aria-valuenow', String(from));
  const rail = await box(lane), pixels = rail.width * (to - from) / duration;
  await page.keyboard.down('Shift');
  try {
    await dragHeld(page, slider.locator('.timeline-scrub-grip'), { x: pixels, y: 0 }, async () => {
      await expect.poll(async () => Math.abs(Number(await slider.getAttribute('aria-valuenow')) - to)).toBeLessThan(.012);
    });
  } finally {
    await page.keyboard.up('Shift');
  }
  return Number(await slider.getAttribute('aria-valuenow'));
}

async function verifyGodotScrub(page: Page, sheet: Locator, lane: Locator, earlier: number, later: number) {
  const slider = sheet.getByRole('slider', { name: /^(动画播放头|预设预演播放头)$/ });
  const start = Number(await slider.getAttribute('aria-valuenow'));
  const zoom = (await box(lane)).width / Number(await slider.getAttribute('aria-valuemax'));
  const offset = (time: number) => ({ x: (time - start) * zoom, y: 0 });
  const surface = motionCanvas(canvas(page));
  let revision = 0;
  const read = async (expected: number) => {
    await expect.poll(async () => Math.abs(Number(await slider.getAttribute('aria-valuenow')) - expected)).toBeLessThan(.012);
    const time = await slider.getAttribute('aria-valuenow');
    assert.ok(time);
    await expect(surface).toHaveAttribute('data-time', time, { timeout: 10000 });
    const frame = await surface.evaluate((element: HTMLCanvasElement) => ({
      pid: Number(element.dataset.processId), revision: Number(element.dataset.revision), time: Number(element.dataset.time),
      png: element.toDataURL(),
    }));
    assert.ok(frame.pid > 0 && frame.revision > revision && frame.time === Number(time));
    revision = frame.revision;
    return { time: frame.time, pid: frame.pid, revision, sha256: sha256(frame.png) };
  };
  const initial = await read(start);
  await page.keyboard.down('Shift');
  try {
    return await dragHeld(page, slider.locator('.timeline-scrub-grip'), offset(earlier), async move => {
      const backward = await read(earlier);
      await move(offset(later));
      const forward = await read(later);
      await move(offset(earlier));
      const repeated = await read(earlier);
      await move(offset(start));
      const restored = await read(start);
      const frames = [initial, backward, forward, repeated, restored];
      assert.ok(frames.every(frame => frame.pid === initial.pid), '拖动播放头期间应复用同一 Godot 进程。');
      assert.equal(new Set(frames.map(frame => frame.sha256)).size, 3, '三个采样时刻应绘制不同画面。');
      assert.equal(repeated.sha256, backward.sha256, '反向拖回同一时刻应逐像素复现画面。');
      assert.equal(restored.sha256, initial.sha256, '播放头归位应恢复初始画面。');
      return frames;
    });
  } finally {
    await page.keyboard.up('Shift');
  }
}

async function assertPosition(scope: Locator, subject: Subject, position: Shift) {
  const stage = await box(scope.locator('.ui-animation-preview'));
  const expected = { x: stage.x + stage.width * position.x, y: stage.y + stage.height * position.y };
  await expect.poll(async () => {
    const current = await box(rendered(scope, subject.id));
    return Math.max(Math.abs(current.x - expected.x), Math.abs(current.y - expected.y));
  }, { message: `${subject.name} 未在当前播放头显示预期位置` }).toBeLessThan(1.75);
}

async function setAutomaticKeys(scope: Locator, enabled: boolean) {
  const toggle = button(scope.locator('.ui-motion-authoring-tools'), '自动关键帧');
  await expect(toggle).toHaveAttribute('aria-pressed', /^(?:true|false)$/u);
  if (await toggle.getAttribute('aria-pressed') !== String(enabled)) await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', String(enabled));
}

async function verifyManualKeys(context: DesktopAcceptanceContext, scope: Locator, handle: Locator, xRow: Locator, yRow: Locator, design: UiComponent[]) {
  const { page } = context, time = 1.35, sheet = shelf(page).locator('[data-ui-motion-timeline="page"]');
  const key = (row: Locator) => row.locator(`button[data-time="${time}"]`);
  const tools = scope.locator('.ui-motion-authoring-tools');
  const mark = button(tools, '记录当前姿态');
  const discard = button(tools, '丢弃临时姿态');
  await setAutomaticKeys(scope, false);
  await expect(mark).toBeDisabled();
  await seek(sheet, '动画播放头秒数', time);
  const prior = await context.read(), before = await artwork(scope, beacon), stage = await box(scope.locator('.ui-animation-preview'));
  const delta = { x: Math.round(stage.width * .10), y: -Math.round(stage.height * .09) };
  const drawn = await dragHeld(page, handle, delta, () => verifyShift(scope, beacon, before, delta));
  await verifyShift(scope, beacon, before, delta);
  await expect(key(xRow)).toHaveCount(0);
  await expect(key(yRow)).toHaveCount(0);
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
  assert.deepEqual(await context.read(), prior);
  await expect(mark).toBeEnabled();
  await expect(discard).toBeEnabled();
  await mark.click();
  await expect(discard).toBeDisabled();
  await expect(key(xRow)).toBeVisible();
  await expect(key(yRow)).toBeVisible();
  const saved = await context.save();
  const values = (['x', 'y'] as const).map(property => axisTrack(savedClip(saved), property)?.keys.find(frame => frame.time === time)?.value);
  const expected = [(drawn.root.x - stage.x) / stage.width, (drawn.root.y - stage.y) / stage.height];
  assert.ok(values.every((value, index) => value !== undefined && Math.abs(value - expected[index]) < .009), '手动记录结果必须是本次拖动的姿态。');
  assert.deepEqual(savedPage(saved).components, design);
  await setAutomaticKeys(scope, true);
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
  assert.deepEqual(await context.read(), saved);
  context.evidence.manualKeys = { time, pointerDelta: delta, values, designUnchanged: true };
}

const midpointTime = .17, copiedScale = 1.12, sharedScale = 1.22, localScale = .96;
const scaleKey = (page: Page) => shelf(page).locator(`[data-animation-track="scaleX"] [data-animation-key][data-time="${midpointTime}"]`);
const presetValue = (page: Page) => field(designerWorkspace(page), '预设关键帧数值');
const appliedPreset = (page: Page) => field(shelf(page), '选择动画预设');
const presetAt = (project: Project, id: string) => {
  const preset = project.ui.animationPresets?.find(item => item.id === id);
  assert.ok(preset && preset.name === presetName);
  return preset;
};
const presetFrame = (preset: ReturnType<typeof presetAt>, property: 'scaleX' | 'x' | 'y') => preset.tracks.find(track => track.property === property)?.keys.find(key => key.time === midpointTime)?.value;

async function openPreset(page: Page, id: string) {
  await toggleAnimation(page, true);
  const trigger = button(shelf(page), '应用预设');
  if (await trigger.getAttribute('aria-pressed') !== 'true') await trigger.click();
  await appliedPreset(page).selectOption(id);
  await expect(appliedPreset(page)).toHaveValue(id);
  await expect(page.getByRole('dialog', { name: '界面动画预设库', exact: true })).toHaveCount(0);
  await expect(button(designerWorkspace(page), '保存预设')).toHaveCount(0);
  await expect(page.locator('[data-ui-zoom-surface]:visible')).toHaveCount(1);
}

async function sampledScale(page: Page, subject: Subject, expected: number) {
  const surface = canvas(page), root = rendered(surface, subject.id);
  await expect(rendered(surface, subject.caption)).toHaveCSS('opacity', '1');
  await expect.poll(() => root.evaluate(element => {
    const transform = getComputedStyle(element).transform;
    const matrix = new DOMMatrixReadOnly(transform === 'none' ? undefined : transform);
    return Math.hypot(matrix.a, matrix.b);
  })).toBeCloseTo(expected, 3);
  return artwork(surface, subject);
}

async function assertNarrowMotionInspector(context: DesktopAcceptanceContext, theme: 'codexDark' | 'codexLight') {
  const { page } = context, inspector = page.locator('[data-designer-motion-slot="inspector"]');
  await expect(inspector).toBeVisible();
  await context.narrowTo199(inspector);
  try {
    await expect(page.locator('html')).toHaveAttribute('data-editor-theme', theme);
    await context.assertNoHorizontalOverflow(`共享动画预设 ${theme} 199px`, inspector, 199);
    await expect(page.locator('[data-ui-zoom-surface]:visible')).toHaveCount(1);
    await presetValue(page).scrollIntoViewIfNeeded();
    await expect(presetValue(page)).toBeInViewport();
    await context.capture(`10-preset-199px-${theme === 'codexDark' ? 'dark' : 'light'}`);
  } finally {
    await context.restoreWidth();
  }
}

function presetReferences(project: Project, presetId: string) {
  return projectGraphs(project).flatMap(graph => graph.nodes.filter(node => node.type === 'playUiAnimationPreset' && node.properties.presetId === presetId).map(node => {
    assert.equal(graph.uiPageId, pageId);
    const entry = graph.nodes.find(item => item.type === 'event');
    assert.ok(entry);
    assert.deepEqual(graph.links.map(edge => [edge.fromNodeId, edge.fromPinId, edge.toNodeId, edge.toPinId]), [[entry.id, 'exec', node.id, 'exec_in']]);
    const target = blueprintInputValue(node, 'componentId');
    assert.ok(typeof target === 'string');
    return { graph, node, target };
  })).sort((left, right) => left.target.localeCompare(right.target));
}

async function verifyPresets(context: DesktopAcceptanceContext, design: UiComponent[]) {
  const before = await context.read();
  const sharedSnapshots: Partial<SharedSnapshots> = {};
  let presetId = '', savedShared: Project, final: Project;
  let references: ReturnType<typeof presetReferences>;
  let localizedId = '', relativePose: (number | undefined)[];

  await context.check('官方预设在同一画布只读预演；切换真实对象、尝试删除键都不写工程', async () => {
    const { page } = context;
    await context.setTheme('codexDark');
    await openPreset(page, 'builtin_scale_in');
    const picker = appliedPreset(page), switchScope = shelf(page);
    await expect(picker.locator('optgroup[label="官方预设"] option[value="builtin_scale_in"]')).toHaveText('中心缩放弹出');
    await expect(picker.locator('optgroup[label="我的预设"]')).toHaveCount(1);
    await expect(switchScope.locator('[data-editing-shared]')).toHaveAttribute('data-editing-shared', 'false');
    await expect(button(switchScope, '编辑共享预设')).toHaveCount(0);
    await expect(field(designerWorkspace(page), '预设预览对象')).toHaveValue(beacon.id);
    await expect(canvas(page).locator(`[data-motion-gizmo="${beacon.id}"]`)).toBeVisible();
    await scaleKey(page).click();
    await expect(field(designerWorkspace(page), '动画预设名称')).toHaveJSProperty('readOnly', true);
    await expect(presetValue(page)).toHaveJSProperty('readOnly', true);
    await expect(field(designerWorkspace(page), '预设关键帧缓动')).toBeDisabled();
    await expect(canvas(page).locator('[data-motion-handle]')).toHaveCount(0);
    await scaleKey(page).press('Delete');
    await expect(switchScope.locator('[data-animation-track="scaleX"] [data-animation-key]')).toHaveCount(3);
    await captureArtwork(context, '05-preset-dark-official-real-beacon', beacon, await sampledScale(page, beacon, 1.035));
    await expect(canvas(page).locator('canvas.ui-godot-canvas')).toHaveCount(1);
    await expect(canvas(page).locator('.ui-motion-content, .ui-text-content, [data-ui-image-source], [data-component-id]')).toHaveCount(0);
    context.evidence.presetGodotFrames = await verifyGodotScrub(page, switchScope.locator('[data-ui-motion-timeline="preset"]'),
      switchScope.locator('[data-animation-track="scaleX"] .ui-motion-lane'), .08, .23);
    await selectSubject(page, vessel);
    await scaleKey(page).click();
    await expect(field(designerWorkspace(page), '预设预览对象')).toHaveValue(vessel.id);
    await sampledScale(page, vessel, 1.035);
    await expect(presetValue(page)).toHaveJSProperty('valueAsNumber', 1.035);
    await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
    assert.deepEqual(await context.read(), before);
  });

  await context.check('官方预设另存为我的预设：真实画布拖移存为相对量，分别创建两个明确的事件调用', async () => {
    const { page } = context, timeline = shelf(page), stage = canvas(page);
    await button(timeline, '另存为我的预设').press('Enter');
    await expect(timeline.locator('[data-editing-shared]')).toHaveAttribute('data-editing-shared', 'true');
    presetId = await appliedPreset(page).inputValue();
    assert.ok(presetId && presetId !== 'builtin_scale_in');
    await expect(appliedPreset(page).locator(`optgroup[label="我的预设"] option[value="${presetId}"]`)).toHaveCount(1);
    await field(designerWorkspace(page), '动画预设名称').fill(presetName);
    await selectSubject(page, beacon);
    await scaleKey(page).click();
    const value = presetValue(page);
    await expect(value).toHaveJSProperty('readOnly', false);
    await value.fill(String(copiedScale));
    await value.press('Tab');
    const viewport = await box(stage.locator('.ui-animation-preview'));
    const beforeMove = await sampledScale(page, beacon, copiedScale), other = await artwork(stage, vessel);
    const delta = { x: Math.round(viewport.width * .075), y: -Math.round(viewport.height * .075) };
    const presetMove = stage.locator(`[data-motion-gizmo="${beacon.id}"] [data-motion-handle="move"]`);
    await dragHeld(page, presetMove, delta, () => verifyShift(stage, beacon, beforeMove, delta));
    for (const axis of ['x', 'y']) await expect(timeline.locator(`[data-animation-track="${axis}"] [data-animation-key][data-time="${midpointTime}"]`)).toBeVisible();
    await verifyShift(stage, vessel, other, { x: 0, y: 0 });
    await selectSubject(page, vessel);
    await scaleKey(page).click();
    const reused = await sampledScale(page, vessel, copiedScale);
    assert.ok(Math.abs(reused.root.width - other.root.width * copiedScale) < 2.25, '另一对象应按自身尺寸应用预设倍率。');
    const expectedPose = [delta.x / viewport.width, delta.y / viewport.height];
    await assertPosition(stage, vessel, { x: vessel.x + expectedPose[0], y: vessel.y + expectedPose[1] });
    assert.deepEqual(await context.read(), before, '预演和工程内编辑均不能绕过全工程保存。');
    await button(timeline, '结束共享编辑').click();
    await expect(timeline.locator('[data-editing-shared]')).toHaveAttribute('data-editing-shared', 'false');
    const trigger = field(timeline, '触发时机');
    await expect(trigger.locator('option[value="show"]')).toHaveText('显示页面时');
    await trigger.selectOption('show');
    for (const subject of subjects) {
      await selectSubject(page, subject);
      await button(timeline, '在事件图使用').click();
      await expect(button(timeline, '查看事件图')).toBeVisible();
    }
    const saved = await saveShortcut(context), custom = presetAt(saved, presetId);
    assert.deepEqual(Object.keys(custom).sort(), ['duration', 'id', 'name', 'tracks']);
    assert.equal(presetFrame(custom, 'scaleX'), copiedScale);
    relativePose = (['x', 'y'] as const).map(axis => presetFrame(custom, axis));
    assert.ok(relativePose.every((recorded, index) => recorded !== undefined && Math.abs(recorded - expectedPose[index]) < .008));
    references = presetReferences(saved, presetId);
    assert.deepEqual(references.map(item => item.target), subjects.map(subject => subject.id));
    assert.equal(new Set(references.map(item => item.graph.id)).size, 2);
    assert.deepEqual(savedPage(saved).components, design);
    assert.deepEqual(savedClip(saved), savedClip(before));
    sharedSnapshots.before = await preserveSharedSnapshot(context, 'before', saved);
  });

  await context.check('显式编辑共享预设后，两处原引用不改线且真实对象采样一致；Ctrl+S 保存整个作品', async () => {
    const { page } = context, timeline = shelf(page), value = presetValue(page);
    await scaleKey(page).click();
    await expect(value).toHaveJSProperty('readOnly', true);
    await button(timeline, '编辑共享预设').press('Enter');
    await expect(timeline.locator('[data-editing-shared]')).toHaveAttribute('data-editing-shared', 'true');
    await scaleKey(page).click();
    await expect(value).toHaveJSProperty('readOnly', false);
    await value.fill(String(sharedScale));
    await value.press('Tab');
    for (const subject of subjects) {
      await selectSubject(page, subject);
      await scaleKey(page).click();
      await sampledScale(page, subject, sharedScale);
    }
    await captureArtwork(context, '08-preset-dark-shared-edit', vessel, await artwork(canvas(page), vessel));
    await assertNarrowMotionInspector(context, 'codexDark');
    savedShared = await saveShortcut(context);
    const updated = presetAt(savedShared, presetId);
    assert.equal(presetFrame(updated, 'scaleX'), sharedScale);
    assert.deepEqual((['x', 'y'] as const).map(axis => presetFrame(updated, axis)), relativePose);
    assert.deepEqual(presetReferences(savedShared, presetId), references, '共享编辑只应改预设定义，而不复制或重写两处调用。');
    assert.deepEqual(savedPage(savedShared).components, design);
    assert.deepEqual(savedClip(savedShared), savedClip(before));
    sharedSnapshots.after = await preserveSharedSnapshot(context, 'after', savedShared);
  });

  await context.check('复制到本页仅替换当前灯塔调用，编辑独立帧不修改共享定义或补给船调用', async () => {
    const { page } = context, timeline = shelf(page);
    await button(timeline, '结束共享编辑').click();
    await selectSubject(page, beacon);
    await expect(button(timeline, '查看事件图')).toBeVisible();
    await button(timeline, '复制到本页编辑').click();
    const picker = field(timeline, '当前页面动画');
    await expect(picker).not.toHaveValue('');
    localizedId = await picker.inputValue();
    assert.ok(localizedId !== savedClip(savedShared).id && localizedId !== presetId);
    const initial = await saveShortcut(context);
    const clip = initial.ui.animations?.find(item => item.id === localizedId);
    assert.ok(clip && clip.pageId === pageId && clip.tracks.every(track => track.componentId === beacon.id));
    const localTrack = clip.tracks.find(track => track.property === 'scaleX'), localKey = localTrack?.keys.find(key => key.time === midpointTime);
    assert.ok(localTrack && localKey && localKey.value === sharedScale);
    const [beaconReference, vesselReference] = references;
    assert.deepEqual(presetReferences(initial, presetId), [vesselReference]);
    const localGraph = projectGraphs(initial).find(graph => graph.id === beaconReference.graph.id);
    const localPlay = localGraph?.nodes.find(node => node.id === beaconReference.node.id);
    assert.ok(localGraph && localPlay?.type === 'playUiAnimation' && localPlay.properties.animationId === clip.id);
    assert.equal(blueprintInputValue(localPlay, 'wait'), blueprintInputValue(beaconReference.node, 'wait'));
    assert.deepEqual(localGraph.links, beaconReference.graph.links);
    assert.deepEqual(presetAt(initial, presetId), presetAt(savedShared, presetId));
    await timeline.locator(`[data-animation-track="${localTrack.id}"] [data-animation-key="${localKey.id}"]`).click();
    const fieldValue = field(designerWorkspace(page), '关键帧数值');
    await fieldValue.fill(String(localScale));
    await fieldValue.press('Tab');
    await sampledScale(page, beacon, localScale);
    await captureArtwork(context, '09-page-dark-local-copy', beacon, await artwork(canvas(page), beacon));
    final = await saveShortcut(context);
    const edited = final.ui.animations?.find(item => item.id === localizedId);
    assert.equal(edited?.tracks.find(track => track.id === localTrack.id)?.keys.find(key => key.id === localKey.id)?.value, localScale);
    assert.deepEqual(presetAt(final, presetId), presetAt(savedShared, presetId));
    assert.deepEqual(presetReferences(final, presetId), [vesselReference]);
    assert.deepEqual(projectGraphs(final).find(graph => graph.id === localGraph.id), localGraph);
    assert.deepEqual(savedClip(final), savedClip(before));
    assert.deepEqual(savedPage(final).components, design);
    context.evidence.localizedPreset = { clipId: clip.id, graphId: localGraph.id, nodeId: localPlay.id, remainingSharedNode: vesselReference.node.id, originalScale: sharedScale, localScale };
  });

  await context.check('保存重开后在浅色主题复用共享曲线，仍可从唯一保留的引用回到该页事件图', async () => {
    await context.reopen();
    const { page } = context;
    await context.setTheme('codexLight');
    await context.design(pageId);
    await context.selectObject(vessel.id);
    await openPreset(page, presetId);
    await expect(canvas(page).locator(`[data-motion-gizmo="${vessel.id}"]`)).toBeVisible();
    await scaleKey(page).click();
    await expect(presetValue(page)).toHaveJSProperty('valueAsNumber', sharedScale);
    await expect(presetValue(page)).toHaveJSProperty('readOnly', true);
    await captureArtwork(context, '06-preset-light-custom-real-vessel', vessel, await sampledScale(page, vessel, sharedScale));
    await assertNarrowMotionInspector(context, 'codexLight');
    const [, usage] = references;
    await button(shelf(page), '查看事件图').press('Enter');
    await expect(page.locator('.ui-editor-header:visible')).toHaveAttribute('data-ui-page-view', 'events');
    await expect(field(page, '事件图页面')).toHaveValue(pageId);
    await expect(field(page, '当前页面事件图')).toHaveValue(usage.graph.id);
    await expect(field(page, '事件图画布').locator(`.react-flow__node[data-id="${usage.node.id}"]`)).toBeVisible();
    await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
    assert.deepEqual(await context.read(), final);
    context.evidence.reusablePreset = { id: presetId, officialReadOnly: true, twoRealSubjects: subjects.map(subject => subject.id), savedScaleX: sharedScale, relativePose, localizedId, sharedGraphIds: references.map(item => item.graph.id) };
  });
  assert.ok(sharedSnapshots.before && sharedSnapshots.after);
  return { before: sharedSnapshots.before, after: sharedSnapshots.after };
}

export const designerControlsScene = {
  pageId, beacon, vessel, makeFixture, prepareFixture,
  async captureArt(context: DesktopAcceptanceContext, name: string, subject: Subject) {
    await captureArtwork(context, name, subject, await artwork(canvas(context.page), subject));
  },
};

export const acceptance: DesktopAcceptanceModule = {
  fixture: makeFixture,
  prepare: prepareFixture,
  async run(context) {
    const page = context.page, baseline = await context.read(), original = savedClip(baseline), originalX = axisTrack(original, 'x');
    assert.ok(originalX);
    const design = savedPage(baseline).components;
    const workspace = () => designerWorkspace(page);
    const sheet = () => shelf(page).locator('[data-ui-motion-timeline="page"]');
    const gizmo = () => canvas(page).locator(`[data-motion-gizmo="${beacon.id}"]`);
    const moveHandle = () => gizmo().locator('[data-motion-handle="move"]');
    const beaconRows = () => sheet().locator(`[data-motion-group="${beacon.id}"] [data-animation-track]`);
    const xRow = () => sheet().locator(`[data-animation-track="${originalX.id}"]`);
    const xTrackLabel = () => xRow().locator('.ui-animation-track-label');
    const yRow = () => beaconRows().and(page.locator(`[data-animation-track]:not([data-animation-track="${originalX.id}"])`));
    const key = (row: Locator, time: number) => row.locator(`button[data-time="${time}"]`);
    const headAt = (time: number) => seek(sheet(), '动画播放头秒数', time);
    const undo = () => button(page, '撤销'), redo = () => button(page, '重做');
    const saveState = () => workbenchSaveState(page);
    const verifyPoseReadouts = async (expected: Shift, tolerance = .005) => {
      await expect(xTrackLabel()).toHaveAttribute('aria-pressed', 'true');
      const inputs = [workspace().locator('[data-motion-pose-field="x"]'), workspace().locator('[data-motion-pose-field="y"]'), field(sheet(), '播放头属性值')];
      await Promise.all(inputs.map(input => expect(input).toBeVisible()));
      let observed = { x: NaN, y: NaN, trackX: NaN };
      await expect.poll(async () => {
        const [x, y, trackX] = await Promise.all(inputs.map(input => input.evaluate(element => (element as HTMLInputElement).valueAsNumber)));
        observed = { x, y, trackX };
        return Math.max(Math.abs(x - expected.x) / tolerance, Math.abs(y - expected.y) / tolerance, Math.abs(trackX - x) / .000001);
      }, { message: '属性栏 X/Y 必须与画布一致，选中 X 轨的播放头属性值必须与属性栏同步' }).toBeLessThan(1);
      return observed;
    };
    const animate = async () => {
      const stage = await box(workspace().locator('.ui-animation-preview'));
      return { x: Math.round(stage.width * .15), y: Math.round(stage.height * .16) };
    };
    let moved: Shift, automatic: UiAnimationClip;

    await context.check('底部时间轴鼠标拖高、键盘调高和收折保留同一画布与对象树，不改变作品或设计坐标', async () => {
      await context.setTheme('codexDark');
      await context.design(pageId);
      await context.selectObject(beacon.id);
      await verifyDockGeometry(context, baseline, original);
    });

    await context.check('从设计模式打开已有动画，继承对象选择；拖动播放头时实际父子画面连续采样，不写工程', async () => {
      await expect(gizmo()).toBeVisible();
      await expect(moveHandle()).toBeVisible();
      await expect(gizmo().locator('[data-motion-handle="scale"]')).toBeVisible();
      await expect(gizmo().locator('[data-motion-handle="rotate"]')).toBeVisible();
      const moveBox = await box(moveHandle()), labelBox = (await artwork(workspace(), beacon)).glyphs;
      assert.ok(moveBox.x + moveBox.width <= labelBox.x || moveBox.x >= labelBox.x + labelBox.width || moveBox.y + moveBox.height <= labelBox.y || moveBox.y >= labelBox.y + labelBox.height, '移动手柄不应遮住控件正文。');
      await button(workspace(), '播放预览').click();
      await expect(gizmo()).toBeHidden();
      await button(workspace(), '暂停预览').click();
      await expect(gizmo()).toBeVisible();
      await headAt(0);
      const hierarchy = tree(page);
      await expect(hierarchy.getByText(beacon.name, { exact: true })).toBeVisible();
      await expect(hierarchy.getByText(beacon.name + '文字对象', { exact: true })).toBeVisible();
      await expect(hierarchy.locator(`[data-hierarchy-id="${beacon.child}"]`)).toHaveAttribute('data-parent-id', beacon.id);
      await selectSubject(page, vessel);
      const painted = await artwork(canvas(page), beacon), { skin, root } = painted;
      await captureArtwork(context, '11-page-dark-skin-hit', beacon, painted);
      const hitPoint = { x: skin.x + skin.width * skinPick.x, y: skin.y + skin.height * skinPick.y };
      assert.ok(hitPoint.x > root.x && hitPoint.x < root.x + root.width && hitPoint.y > root.y && hitPoint.y < root.y + root.height);
      const hit = await page.evaluate(({ x, y }) => {
        const element = document.elementFromPoint(x, y);
        return { paintedId: element?.closest<HTMLElement>('[data-animation-preview]')?.dataset.animationPreview, handle: Boolean(element?.closest('[data-motion-handle]')) };
      }, hitPoint);
      assert.ok(!hit.handle && (hit.paintedId === beacon.id || hit.paintedId === beacon.image), `底图色带的实际命中不属于灯塔对象：${JSON.stringify(hit)}`);
      await page.mouse.click(hitPoint.x, hitPoint.y);
      await expect(subjectRow(page, beacon)).toHaveAttribute('aria-selected', 'true');
      await expect(subjectRow(page, vessel)).toHaveAttribute('aria-selected', 'false');
      await expect(gizmo()).toBeVisible();
      await expect(canvas(page).locator(`[data-motion-gizmo="${vessel.id}"]`)).toHaveCount(0);
      await expect(beaconRows()).toHaveCount(1);
      context.evidence.canvasSelection = { point: hitPoint, paintedId: hit.paintedId, selectedId: beacon.id, screenshot: '11-page-dark-skin-hit.png' };
      const before = await artwork(workspace(), beacon), stage = await box(workspace().locator('.ui-animation-preview'));
      const position = await dragPlayhead(page, sheet(), xRow().locator('.ui-motion-lane'), 0, at);
      const partial = (terminalX - beacon.x) * position / duration;
      await verifyShift(workspace(), beacon, before, { x: partial * stage.width, y: 0 });
      context.evidence.pageGodotFrames = await verifyGodotScrub(page, sheet(), xRow().locator('.ui-motion-lane'), .36, 1.4);
      await expect(button(workspace(), '播放预览')).toBeVisible();
      await expect(saveState()).toHaveAttribute('data-unsaved', 'false');
      await expect(undo()).toBeDisabled();
      assert.deepEqual(await context.read(), baseline);
      context.evidence.playheadDrag = { time: position, expectedNormalizedX: beacon.x + partial };
    });

    await context.check('自动打帧：按住拖动时真实底图和子文字已移动，松手才一次写入同刻 X/Y；单步撤销与重做', async () => {
      await setAutomaticKeys(workspace(), true);
      await xTrackLabel().click();
      await headAt(at);
      const before = await artwork(workspace(), beacon), stage = await box(workspace().locator('.ui-animation-preview'));
      const other = await artwork(workspace(), vessel), delta = await animate();
      await captureArtwork(context, '01-page-dark-before-drag', beacon, before);
      const held = await dragHeld(page, rendered(workspace(), beacon.image), delta, async () => {
        const drawn = await verifyShift(workspace(), beacon, before, delta);
        const pose = normalizedPosition(drawn.root, stage), readouts = await verifyPoseReadouts(pose);
        await verifyShift(workspace(), vessel, other, { x: 0, y: 0 });
        await expect(key(xRow(), at)).toHaveCount(0);
        await expect(beaconRows()).toHaveCount(1);
        await expect(undo()).toBeDisabled();
        await expect(saveState()).toHaveAttribute('data-unsaved', 'false');
        await captureArtwork(context, '02-page-dark-pointer-still-down', beacon, drawn, before.skin);
        return { pose, readouts };
      }, skinPick);
      moved = held.pose;
      await expect(xRow().locator('button[data-time]')).toHaveCount(3);
      await expect(beaconRows()).toHaveCount(2);
      await expect(key(xRow(), at)).toBeVisible();
      await expect(key(yRow(), at)).toBeVisible();
      await verifyShift(workspace(), beacon, before, delta);
      await expect(saveState()).toHaveAttribute('data-unsaved', 'true');
      await undo().click();
      await expect(beaconRows()).toHaveCount(1);
      await expect(key(xRow(), at)).toHaveCount(0);
      await expect(undo()).toBeDisabled();
      await headAt(at);
      await verifyShift(workspace(), beacon, before, { x: 0, y: 0 });
      await redo().click();
      await expect(key(xRow(), at)).toBeVisible();
      await expect(key(yRow(), at)).toBeVisible();
      await headAt(at);
      await verifyShift(workspace(), beacon, before, delta);
      const saved = await context.save();
      automatic = savedClip(saved);
      assert.deepEqual(savedPage(saved).components, design, '时间轴拖动不能修改设计布局或子对象数据。');
      const horizontalTrack = axisTrack(automatic, 'x'), verticalTrack = axisTrack(automatic, 'y');
      assert.ok(horizontalTrack && verticalTrack);
      assert.deepEqual(horizontalTrack.keys.filter(frame => frame.time !== at), originalX.keys, '插入关键帧不能动既有端点。');
      const xKey = horizontalTrack.keys.find(frame => frame.time === at), yKey = verticalTrack.keys.find(frame => frame.time === at);
      assert.ok(xKey && yKey && xKey.id !== yKey.id);
      assert.ok(Math.abs(xKey.value - moved.x) < .005 && Math.abs(yKey.value - moved.y) < .009, '落盘的 X/Y 必须对应按住时已绘制的位置。');
      context.evidence.committedMove = { time: at, pointerDelta: delta, normalizedPose: moved, heldReadouts: held.readouts, frames: [xKey, yKey], designUnchanged: true, undoTransactions: 1 };
    });

    await context.check('在已有 X/Y 关键帧上拖动；属性栏和选中 X 轨同步，回拖及 Esc 还原，松手覆盖同帧', async () => {
      await xTrackLabel().click();
      await headAt(at);
      const previous = automatic, stage = await box(workspace().locator('.ui-animation-preview'));
      const before = await artwork(workspace(), beacon), delta = { x: Math.round(stage.width * .09), y: Math.round(stage.height * .105) };
      const previousKeys = (['x', 'y'] as const).map(property => axisTrack(previous, property)?.keys.find(frame => frame.time === at));
      assert.ok(previousKeys[0] && previousKeys[1]);
      const originalPose = { x: previousKeys[0].value, y: previousKeys[1].value }, origin = { x: 0, y: 0 };
      await verifyPoseReadouts(originalPose, .000001);
      const cancelled = await dragHeld(page, moveHandle(), delta, async move => {
        const drawn = await verifyShift(workspace(), beacon, before, delta);
        const forward = await verifyPoseReadouts(normalizedPosition(drawn.root, stage));
        await expect(key(xRow(), at)).toHaveAttribute('data-animation-key', previousKeys[0]!.id);
        await expect(key(yRow(), at)).toHaveAttribute('data-animation-key', previousKeys[1]!.id);
        await move(origin);
        await verifyShift(workspace(), beacon, before, origin);
        const returned = await verifyPoseReadouts(originalPose, .000001);
        await move(delta);
        await verifyShift(workspace(), beacon, before, delta);
        await verifyPoseReadouts(normalizedPosition(drawn.root, stage));
        await expect(saveState()).toHaveAttribute('data-unsaved', 'false');
        await page.keyboard.press('Escape');
        await verifyShift(workspace(), beacon, before, origin);
        const escaped = await verifyPoseReadouts(originalPose, .000001);
        return { forward, returned, escaped };
      });
      await verifyShift(workspace(), beacon, before, origin);
      await verifyPoseReadouts(originalPose, .000001);
      await expect(saveState()).toHaveAttribute('data-unsaved', 'false');
      const unchanged = await context.read();
      assert.deepEqual(savedClip(unchanged), previous);
      assert.deepEqual(savedPage(unchanged).components, design);

      const held = await dragHeld(page, moveHandle(), delta, async () => {
        const drawn = await verifyShift(workspace(), beacon, before, delta);
        const pose = normalizedPosition(drawn.root, stage), readouts = await verifyPoseReadouts(pose);
        await expect(saveState()).toHaveAttribute('data-unsaved', 'false');
        await captureArtwork(context, '03-page-dark-existing-key-pointer-still-down', beacon, drawn, before.skin);
        return { pose, readouts };
      });
      moved = held.pose;
      await expect(saveState()).toHaveAttribute('data-unsaved', 'true');
      await expect(key(xRow(), at)).toHaveAttribute('data-animation-key', previousKeys[0].id);
      await expect(key(yRow(), at)).toHaveAttribute('data-animation-key', previousKeys[1].id);
      const saved = await context.save();
      automatic = savedClip(saved);
      const edits = (['x', 'y'] as const).map((property, index) => {
        const reference = axisTrack(previous, property), track = axisTrack(automatic, property);
        assert.ok(reference && track);
        const overridden = track.keys.find(frame => frame.time === at);
        const old = previousKeys[index];
        assert.ok(overridden && old);
        assert.deepEqual(track.keys.filter(frame => frame.time !== at), reference.keys.filter(frame => frame.time !== at));
        assert.deepEqual({ ...overridden, value: old.value }, old);
        assert.ok(Math.abs(overridden.value - moved[property]) < .008 && Math.abs(overridden.value - old.value) > .04);
        return overridden;
      });
      assert.deepEqual(savedPage(saved).components, design);
      context.evidence.overwrittenMove = { time: at, afterEscapeUnchanged: true, cancellationReadouts: cancelled, heldReadouts: held.readouts, previous: previousKeys, current: edits, designUnchanged: true };
    });

    await context.check('拖已有时间轴菱形时，父子画布在松手前显示该帧原值；Esc 撤回，松手才重定时', async () => {
      const holdAt = 1.10, horizontal = axisTrack(automatic, 'x'), vertical = axisTrack(automatic, 'y');
      const existing = horizontal?.keys.find(frame => frame.time === at);
      assert.ok(existing && horizontal && vertical);
      const diamond = xRow().locator(`[data-animation-key="${existing.id}"]`), lane = await box(xRow().locator('.ui-motion-lane'));
      const slider = sheet().getByRole('slider', { name: '动画播放头', exact: true });
      await diamond.click();
      const before = await artwork(workspace(), beacon), stage = await box(workspace().locator('.ui-animation-preview'));
      const delta = { x: Math.round(lane.width * (holdAt - at) / duration), y: 0 };
      const drag = (cancel: boolean) => dragHeld(page, diamond, delta, async () => {
        await expect.poll(async () => Math.abs(Number(await slider.getAttribute('aria-valuenow')) - holdAt)).toBeLessThan(.012);
        const time = Number(await slider.getAttribute('aria-valuenow'));
        const screenDelta = { x: 0, y: (sampleUiAnimationTrack(vertical, time, beacon.y) - sampleUiAnimationTrack(vertical, at, beacon.y)) * stage.height };
        assert.ok(Math.abs(sampleUiAnimationTrack(horizontal, time, beacon.x) - existing.value) * stage.width > 10, '夹具的常规曲线与被拖帧原值必须有清晰的像素差。');
        const held = await verifyShift(workspace(), beacon, before, screenDelta);
        await expect(diamond).toHaveAttribute('data-time', String(at));
        await expect(saveState()).toHaveAttribute('data-unsaved', 'false');
        if (cancel) {
          await page.keyboard.press('Escape');
          await expect(slider).toHaveAttribute('aria-valuenow', String(at));
          await verifyShift(workspace(), beacon, before, { x: 0, y: 0 });
        } else {
          await captureArtwork(context, '07-page-dark-key-diamond-pointer-still-down', beacon, held);
        }
        return time;
      });
      await drag(true);
      await expect(diamond).toHaveAttribute('data-time', String(at));
      await expect(saveState()).toHaveAttribute('data-unsaved', 'false');
      const committedTime = await drag(false);
      await expect(diamond).toHaveAttribute('data-time', String(committedTime));
      await expect(saveState()).toHaveAttribute('data-unsaved', 'true');
      await assertPosition(workspace(), beacon, { x: existing.value, y: sampleUiAnimationTrack(vertical, committedTime, beacon.y) });
      await undo().click();
      await expect(diamond).toHaveAttribute('data-time', String(at));
      await expect(saveState()).toHaveAttribute('data-unsaved', 'false');
      await headAt(at);
      await verifyShift(workspace(), beacon, before, { x: 0, y: 0 });
      assert.deepEqual(savedClip(await context.read()), automatic);
      context.evidence.retimedDiamond = { initialTime: at, committedTime, retainedValue: existing.value, undoRestored: true, initialKeyId: existing.id };
    });

    await context.check('关闭自动打帧后手动记录同刻姿态，重新开启自动模式仍为界面会话设置', async () => {
      await verifyManualKeys(context, workspace(), moveHandle(), xRow(), yRow(), design);
    });

    await context.check('从动画菱形设置瞬切，浅色拖动播放头验证到达前保持与到达时跳变', async () => {
      await context.setTheme('codexLight');
      await assertDesignMode(page);
      await key(xRow(), at).click({ button: 'right' });
      await page.getByRole('menu', { name: /关键帧操作/u }).getByRole('menuitem', { name: '瞬切', exact: true }).click();
      await expect(field(workspace(), '到达此帧的缓动')).toHaveValue('step');
      const beforeJump = .62;
      const sampled = await dragPlayhead(page, sheet(), xRow().locator('.ui-motion-lane'), at, beforeJump);
      const yTrack = axisTrack(automatic, 'y');
      assert.ok(yTrack);
      const committedY = yTrack.keys.find(frame => frame.time === at)?.value;
      assert.ok(committedY !== undefined);
      const yStart = yTrack.keys.find(frame => frame.time === 0)?.value ?? beacon.y;
      await assertPosition(workspace(), beacon, { x: beacon.x, y: yStart + (committedY - yStart) * sampled / at });
      await key(xRow(), at).click();
      await assertPosition(workspace(), beacon, moved);
      await captureArtwork(context, '04-page-light-step-key', beacon, await artwork(workspace(), beacon));
      const saved = await context.save();
      assert.equal(axisTrack(savedClip(saved), 'x')?.keys.find(frame => frame.time === at)?.easing, 'step');
      assert.deepEqual(savedPage(saved).components, design);
    });

    await context.check('从底部新增空白片段会切到本页动画；一步撤销后原片段、对象和工程保存状态不变', async () => {
      const saved = await context.read(), timeline = shelf(page), picker = field(timeline, '当前页面动画');
      await button(timeline, '新建页面动画').press('Enter');
      await expect(picker).not.toHaveValue(original.id);
      const createdId = await picker.inputValue();
      assert.ok(createdId);
      await expect(timeline.locator('[data-animation-track]')).toHaveCount(0);
      await expect(saveState()).toHaveAttribute('data-unsaved', 'true');
      await undo().click();
      await expect(picker.locator(`option[value="${createdId}"]`)).toHaveCount(0);
      await expect(picker).toHaveValue(original.id);
      await expect(subjectRow(page, beacon)).toHaveAttribute('aria-selected', 'true');
      await expect(saveState()).toHaveAttribute('data-unsaved', 'false');
      assert.deepEqual(await context.read(), saved);
    });

    const sharedSnapshots = await verifyPresets(context, design);

    await context.check('为真机对照保留最终作品及仅本轮夹具的两张底图', async () => {
      await preserveFixtureArtwork(context, sharedSnapshots);
    });
  },
};
