import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { rawSavedBlueprintAction } from '../src/core/blueprint-authoring';
import { projectSchema, type VisualObject } from '../src/core/model';
import { performanceTimeline } from '../src/core/performance-timeline';
import { projectGraphs } from '../src/core/project-resources';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { createTimelineCompoundFixture, writeCompoundMedia } from './lib/timeline-compound-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('仅验收当前工作区的源码开发版。');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(root.toLowerCase(), path.resolve('.').toLowerCase());
const output = path.join(root, 'artifacts/timeline-compound', 'editor-' + randomUUID().slice(0, 8));
const file = path.join(output, 'project/project.vns.json'), profile = path.join(output, 'profile');
const checks: string[] = [], images: Record<string, number> = {}, errors: string[] = [];
const report: Record<string, unknown> = { status: 'running', checks, images, errors };
const fixture = createTimelineCompoundFixture();
const { project, overview, plate, plateNode, outro, outroNode, foreground, middle, nested, grandchild, light, glint } = fixture;
let app: ElectronApplication | undefined, page!: Page;
const field = (name: string) => page.getByLabel(name, { exact: true });
const button = (name: string) => page.getByRole('button', { name, exact: true });
const main = () => field('时间轴画布');
const composition = () => field('组合轨道画布');
const timeline = () => page.locator('.performance-dock-panel[data-dock-panel="timeline"]');
const lifetimes = () => field('显示实例生命周期');
const focus = () => button('只看所选图层');
const clip = (id: string) => main().locator(`.timeline-clip[data-node-id="${id}"]`);
const child = (object: VisualObject) => composition().locator(`.composition-track-clip[data-instance-id="${object.instanceId}"]`);
const span = (object: VisualObject) => main().locator(`.lifetime-span[data-instance-id="${object.instanceId}"]`);
const rows = () => main().locator('.timeline-track[data-track-id]');
const layerRows = () => composition().locator('.composition-track-row[data-instance-id]');
const clean = () => expect(page.locator('.dirty-dot')).toHaveCount(0);
const check = async (name: string, test: () => Promise<void>) => { report.phase = name; await test(); checks.push(name); console.log('通过：' + name); };
const bounds = async (item: Locator) => { const result = await item.boundingBox(); assert.ok(result, '找不到可见边界：' + item); return result; };

async function shot(name: string) {
  const region = timeline();
  for (const quality of [78, 58, 35]) {
    const bytes = await region.screenshot({ type: 'jpeg', quality, scale: 'css', timeout: 6500 });
    if (bytes.length >= 1_000_000) continue;
    await fs.writeFile(path.join(output, name + '.jpg'), bytes); images[name] = bytes.length; return;
  }
  throw new Error('截图超过 1 MB，未写入：' + name);
}

async function appearance(theme: 'codexDark' | 'codexLight', width: number) {
  await app!.evaluate(({ BrowserWindow }, width) => { const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize(); window.setContentSize(width, 850); window.webContents.setBackgroundThrottling(false); }, width);
  await page.evaluate(theme => { localStorage.setItem('vns:editor-theme', theme); window.dispatchEvent(new StorageEvent('storage', { key: 'vns:editor-theme' })); }, theme);
  await expect(page.locator('html')).toHaveAttribute('data-editor-theme', theme);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)).toBe(true);
}

async function point(item: Locator) {
  await item.scrollIntoViewIfNeeded();
  return item.evaluate(element => {
    const bounds = element.getBoundingClientRect(), canvas = element.closest('.timeline-scroll')!.getBoundingClientRect();
    const label = element.parentElement!.querySelector('.timeline-track-name, .composition-track-head')!.getBoundingClientRect();
    const left = Math.max(label.right, canvas.left, bounds.left), right = Math.min(canvas.right, bounds.right);
    if (right - left < 10) throw new Error('片段没有可点击的可见部分：' + element.getAttribute('aria-label'));
    const x = left + Math.min((right - left) / 2, 32), y = bounds.top + bounds.height / 2;
    if (!element.contains(document.elementFromPoint(x, y))) throw new Error('片段可见区域被覆盖：' + element.getAttribute('aria-label'));
    return { x: x - bounds.left - element.clientLeft, y: y - bounds.top - element.clientTop };
  });
}

async function select(item: Locator, multiple = false) {
  await item.click({ position: await point(item), modifiers: multiple ? ['Control'] : [] });
  await expect(item).toHaveAttribute('aria-pressed', 'true');
}

async function enter(item: Locator, group: VisualObject) {
  await item.dblclick({ position: await point(item) });
  await expect(page.locator('.composition-workspace')).toHaveAttribute('data-group-id', group.instanceId);
  await expect(composition()).toBeVisible();
}

async function expectLayers(objects: VisualObject[]) {
  await expect.poll(() => layerRows().evaluateAll(elements => elements.map(element => element.getAttribute('data-instance-id')!).sort())).toEqual(objects.map(object => object.instanceId).sort());
}

async function toggleIntervals(object: VisualObject, open: boolean) {
  const action = open ? '展开' : '收起', next = open ? '收起' : '展开';
  const control = button(action + '子区间 ' + object.name);
  await expect(control).toHaveAttribute('aria-expanded', String(!open)); await control.click();
  await expect(button(next + '子区间 ' + object.name)).toHaveAttribute('aria-expanded', String(open));
}

async function save() {
  const saveButton = button('保存工程'); if (await saveButton.isEnabled()) await saveButton.click();
  await clean(); return projectSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
}

async function groupPair(pair: typeof fixture.visualPair, mixed: boolean) {
  await field('时间轴预设').selectOption('graph:' + pair.graph.id);
  await expect(clip(pair.firstId)).toBeVisible(); await field('轨道缩放').selectOption('60');
  const laneSnapshot = () => rows().evaluateAll(elements => elements.map(row => ({ id: row.getAttribute('data-track-id')!, clips: [...row.querySelectorAll('.timeline-clip[data-node-id]')].map(clip => clip.getAttribute('data-node-id')!).sort() })));
  const original = await laneSnapshot(), originalIds = new Set(original.flatMap(row => row.clips));
  assert.deepEqual(original.map(row => row.id), pair.tracks.map(track => track.id));
  await select(clip(pair.firstId)); await select(clip(pair.secondId), true);
  await button('制作组合（2）').click(); await expect(clip(pair.firstId)).toHaveCount(0); await expect(clip(pair.secondId)).toHaveCount(0);
  const trackCount = pair.other ? 3 : 2;
  await expect(rows()).toHaveCount(trackCount); await expect(main().locator('.timeline-clip')).toHaveCount(pair.other ? 2 : 1);
  const grouped = await laneSnapshot(), created = grouped.flatMap(row => row.clips).filter(id => !originalIds.has(id));
  assert.equal(created.length, 1); const newId = created[0];
  assert.deepEqual(grouped.find(row => row.id === 'track_reserved')?.clips, []);
  if (pair.other) assert.deepEqual(grouped.find(row => row.id === 'track_credit')?.clips, [pair.other]);
  assert.equal(grouped.filter(row => row.clips.includes(newId)).length, 1);
  await expect(clip(newId)).toHaveAttribute('data-clip-kind', 'group');
  await expect(clip(newId).locator('.lane-member-count')).toHaveText('2 层');
  await expect(main().locator('.lifetime-track')).toHaveCount(0);
  const saved = await save(), graph = projectGraphs(saved).find(graph => graph.id === pair.graph.id)!;
  await rows().filter({ has: field('轨道名称 ' + pair.tracks.find(track => track.id === 'track_reserved')!.name) }).locator('.timeline-track-name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '暂时隐藏空轨道', exact: true }).click();
  await expect(rows()).toHaveCount(trackCount - 1); await expect(rows().locator('.timeline-track-grip').first()).toBeDisabled();
  await clean(); await button('显示 1 条空轨道').click(); await expect.poll(laneSnapshot).toEqual(grouped); await clean();
  const model = performanceTimeline(saved, graph), node = graph.nodes.find(node => node.id === newId)!;
  assert.deepEqual(model.tracks.map(track => track.id), grouped.map(row => row.id));
  assert.equal(model.clips.find(clip => clip.nodeId === newId)?.at, .5);
  if (mixed) {
    assert.equal(node.type, 'callFunction');
    const childGraph = projectGraphs(saved).find(graph => graph.id === node.properties.graphId); assert.ok(childGraph?.compositionContainer);
    const inner = performanceTimeline(saved, childGraph); assert.deepEqual(inner.tracks.map(track => track.id), ['track_front', 'track_back']);
    assert.deepEqual(inner.clips.map(clip => [clip.nodeId, clip.at, clip.trackId]), [[pair.firstId, 0, 'track_front'], [pair.secondId, .25, 'track_back']]);
    await lifetimes().check();
    await expect(main().locator(`.lifetime-span[data-instance-id="${pair.childIds[0]}"]`)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^展开子区间 / })).toHaveCount(0); await lifetimes().uncheck();
    await shot('04-混合制作组合后的单片段');
  } else {
    const groupedVisual = rawSavedBlueprintAction(node); assert.ok(groupedVisual?.kind === 'visual' && groupedVisual.content === 'group');
    assert.deepEqual(groupedVisual.children?.map(child => child.instanceId).sort(), [...pair.childIds].sort());
  }
  await button('撤销').click(); await expect.poll(laneSnapshot).toEqual(original);
  await button('重做').click(); await expect.poll(laneSnapshot).toEqual(grouped);
  await save();
}

async function zoomControls(canvas: Locator, control: string) {
  const tools = page.getByRole('group', { name: '时间轴缩放工具', exact: true });
  const fit = tools.getByRole('button', { name: '适合窗口', exact: true }), less = tools.getByRole('button', { name: '缩小时间轴', exact: true });
  const slider = tools.getByRole('slider', { name: control, exact: true }), more = tools.getByRole('button', { name: '放大时间轴', exact: true });
  const locations = await Promise.all([fit, less, slider, more].map(bounds));
  locations.slice(1).forEach((location, index) => assert.ok(location.x >= locations[index].x + locations[index].width - 1, '缩放工具应按顺序并排，各有鼠标命中区域'));
  const scale = async () => Number(await canvas.getAttribute('data-zoom'));
  await fit.click(); await expect(fit).toHaveAttribute('aria-pressed', 'true');
  const initial = await scale(); await less.click(); await expect.poll(scale).toBeLessThan(initial);
  const reduced = await scale(); await slider.press('ArrowRight'); await expect.poll(scale).toBeGreaterThan(reduced);
  await expect(fit).toHaveAttribute('aria-pressed', 'false');
  const continuous = await scale(); await more.click(); await expect.poll(scale).toBeGreaterThan(continuous);
  await fit.click(); await expect(fit).toHaveAttribute('aria-pressed', 'true');
}

function skyTint(pixels: PNG) {
  let total = 0, count = 0;
  for (let row = Math.floor(pixels.height * .12); row <= Math.floor(pixels.height * .31); row++) {
    for (let column = Math.floor(pixels.width * .12); column < Math.floor(pixels.width * .88); column++) {
      const offset = (row * pixels.width + column) * 4; total += pixels.data[offset] - pixels.data[offset + 2]; count++;
    }
  }
  assert.ok(count > 0); return total / count;
}

async function mediaDesk() {
  const { cut, firstTitle, group, groupId, imageId, movieId, nightId, musicId } = fixture.media;
  await field('时间轴预设').selectOption('graph:' + cut.id); await expect(clip(imageId)).toBeVisible(); await appearance('codexDark', 1440);
  const divider = page.getByRole('separator', { name: '调整预览与时间轴高度', exact: true });
  const last = rows().last();
  for (let step = 0; step < 14; step++) {
    const surface = await bounds(main()), row = await bounds(last);
    if (row.y + row.height <= surface.y + surface.height - 8) break;
    await divider.press('ArrowUp');
  }
  await zoomControls(main(), '时间轴连续缩放');
  await field('轨道缩放').selectOption('100'); await expect(main()).toHaveAttribute('data-zoom', '100');
  await button('适合窗口').click(); await expect(button('适合窗口')).toHaveAttribute('aria-pressed', 'true');
  const head = page.getByRole('slider', { name: '时间轴播放头', exact: true }); await head.press('Home');
  for (let second = 0; second < 5; second++) await head.press('Shift+ArrowRight');
  await expect(head).toHaveAttribute('aria-valuenow', '5'); await page.mouse.move(3, 3);
  const visible = await bounds(main()), lastRow = await bounds(last); assert.ok(lastRow.y + lastRow.height <= visible.y + visible.height - 6, '最下方配乐轨没有完整露出');
  await expect(rows()).toHaveCount(4); await expect(main().locator('.timeline-clip[data-node-id]')).toHaveCount(8);
  await expect(clip(firstTitle).locator('.lane-caption strong')).toHaveText('沿岸手记'); await expect(clip(groupId).locator('.lane-member-count')).toHaveText('2 层');
  const clips = [[imageId, '启航 · 晨光'], [movieId, '横渡海峡'], [nightId, '靠岸 · 入夜'], [musicId, '潮汐序曲']];
  for (const [nodeId, name] of clips) {
    const title = clip(nodeId).locator('.lane-caption strong'); await expect(title).toHaveText(name);
    const card = await bounds(clip(nodeId)), label = await bounds(title);
    assert.ok(label.x >= card.x && label.x - card.x < 48 && label.y >= card.y - 1 && label.y + label.height / 2 < card.y + card.height * .46, `媒体标题没有位于左上：${name} ${JSON.stringify({ card, label })}`);
  }
  const imageTiles = clip(imageId).locator('[data-thumbnail-asset]'); await expect(imageTiles).toBeVisible();
  await expect(imageTiles).toHaveCSS('background-repeat', /repeat-x|repeat no-repeat/);
  const imageSpan = await bounds(imageTiles); assert.ok(imageSpan.width >= imageSpan.height * 5, '真实图片画格带长度不足');
  const dawn = PNG.sync.read(await imageTiles.screenshot({ type: 'png', scale: 'css' })), night = PNG.sync.read(await clip(nightId).locator('[data-thumbnail-asset]').screenshot({ type: 'png', scale: 'css' }));
  const warm = skyTint(dawn), cool = skyTint(night); assert.ok(warm > cool + 35, `相邻图片没有反映素材差异：${warm} / ${cool}`);
  const frames = clip(movieId).locator('canvas.timeline-film-frame[data-source-time]');
  const times = () => frames.evaluateAll(elements => elements.map(element => Number(element.getAttribute('data-source-time'))));
  await expect.poll(async () => { const values = await times(); return values.length >= 3 && values.some(time => time < 1.5) && values.some(time => time > 3.5); }, { timeout: 18000 }).toBe(true);
  const sampled = await times(), early = sampled.findIndex(time => time < 1.5), late = sampled.findIndex(time => time > 3.5);
  const earlySky = skyTint(PNG.sync.read(await frames.nth(early).screenshot({ type: 'png', scale: 'css' }))), lateSky = skyTint(PNG.sync.read(await frames.nth(late).screenshot({ type: 'png', scale: 'css' })));
  assert.ok(earlySky > 20 && lateSky < -15, `视频画格没有解出素材中的昼夜切换：${earlySky} / ${lateSky}`);
  const waveform = clip(musicId).locator('.timeline-audio-waveform'); await expect(waveform).toHaveAttribute('data-waveform-state', 'ready');
  const waveBox = await bounds(waveform), musicLabel = await bounds(clip(musicId).locator('.lane-caption strong'));
  assert.ok(waveBox.y >= musicLabel.y + musicLabel.height - 2 && waveBox.width > (await bounds(clip(musicId))).width * .85, '配乐标题与波形重叠或波形没有铺开');
  const amplitudeRange = await waveform.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data, heights: number[] = [];
    for (let column = 0; column < canvas.width; column += 3) {
      let height = 0; for (let row = 0; row < canvas.height; row++) if (pixels[(row * canvas.width + column) * 4 + 3] > 32) height++;
      heights.push(height);
    }
    return Math.max(...heights) - Math.min(...heights);
  });
  assert.ok(amplitudeRange >= 4, '波形没有真实音量的起伏');
  const overlayRow = main().locator('[data-track-id="atmosphere"]'), nameBox = await bounds(overlayRow.locator('.timeline-track-name'));
  const rowBox = await bounds(overlayRow), groupBox = await bounds(clip(groupId)), left = Math.ceil(nameBox.x + nameBox.width + 10), right = Math.floor(groupBox.x - 12);
  const rulerTicks = main().locator('.timeline-ruler-ticks'), minorSpacing = await rulerTicks.evaluate(element => parseFloat(getComputedStyle(element).getPropertyValue('--ruler-minor-spacing')));
  await expect(rulerTicks.locator('i').first()).toBeVisible(); assert.ok(minorSpacing > 0 && right - left >= Math.max(80, minorSpacing * 3), '空白轨道检查未跨过多个真实标尺刻度');
  const empty = PNG.sync.read(await page.screenshot({ type: 'png', scale: 'css', clip: { x: left, y: Math.round(rowBox.y + rowBox.height * .65), width: right - left, height: 5 } }));
  for (let row = 0; row < empty.height; row++) for (let channel = 0; channel < 3; channel++) {
    const line = Array.from({ length: empty.width }, (_, column) => empty.data[(row * empty.width + column) * 4 + channel]);
    assert.ok(Math.max(...line) - Math.min(...line) <= 2, '标尺竖格穿过了片段轨空白处');
  }
  report.media = { frameTimes: sampled, imageSky: [warm, cool], filmSky: [earlySky, lateSky], amplitudeRange };
  await shot('05-沿岸手记-真实媒体剪辑台');
  await enter(clip(groupId), group); await zoomControls(composition(), '组合轨道缩放'); await button('返回上层').click(); await clean();
}

await fs.mkdir(output, { recursive: true });
try {
  await writeCompoundMedia(path.dirname(file)); await saveProject(file, project); const original = await fs.readFile(file);
  app = await launchDesktopFixture({ root, profile, projectFile: file }); page = await app.firstWindow(); page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message)); await page.evaluate('globalThis.__name = value => value');
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
  assert.equal(path.resolve(fileURLToPath(page.url())).toLowerCase(), path.join(root, 'dist/index.html').toLowerCase());
  await appearance('codexDark', 1340);
  await page.locator('[data-workspace-tab="assets"]').click(); await field('资源显示范围').selectOption('all'); await field('搜索资源和蓝图').fill(overview.name);
  await page.locator(`[data-content-key="timeline:${overview.id}"]`).dblclick(); await expect(main()).toBeVisible(); await field('轨道缩放').selectOption('60');

  await check('章节主轴默认只见外层片段，单击不进入；暗色与窄窗亮色皆可命中', async () => {
    await expect(lifetimes()).not.toBeChecked(); await expect(main().locator('.lifetime-track')).toHaveCount(0);
    await expect(rows()).toHaveCount(3); await expect(main().locator('.timeline-clip[data-node-id]')).toHaveCount(6);
    await select(clip(plateNode)); await expect(composition()).toHaveCount(0);
    await expect(main().locator('.lifetime-track')).toHaveCount(0); await expect(clip(plateNode)).toHaveAttribute('data-clip-kind', 'group');
    await expect(clip(plateNode).locator('.lane-member-count')).toHaveText('3 层'); await expect(clip(outroNode).locator('.lane-member-count')).toHaveText('2 层');
    await shot('01-主时间轴-暗色'); await appearance('codexLight', 1040);
    await point(clip(plateNode)); await shot('01-主时间轴-亮色窄窗'); await appearance('codexDark', 1340);
  });
  await check('显示区间只列外层；同轨两个组合各自展开，孙层须再展开一级', async () => {
    await lifetimes().check(); await expect(span(plate)).toBeVisible(); await expect(span(outro)).toBeVisible();
    for (const object of [nested, foreground, middle, grandchild, light, glint]) await expect(span(object)).toHaveCount(0);
    await toggleIntervals(plate, true); for (const object of [nested, foreground, middle]) await expect(span(object)).toHaveCount(1);
    await expect(span(grandchild)).toHaveCount(0); await expect(span(light)).toHaveCount(0);
    await toggleIntervals(outro, true); await expect(span(light)).toHaveCount(1); await expect(span(glint)).toHaveCount(1);
    await toggleIntervals(nested, true); await expect(span(grandchild)).toHaveCount(1);
    await toggleIntervals(plate, false); await expect(span(nested)).toHaveCount(0); await expect(span(grandchild)).toHaveCount(0); await expect(span(glint)).toHaveCount(1);
    await toggleIntervals(plate, true); await expect(span(nested)).toHaveCount(1); await expect(span(grandchild)).toHaveCount(0);
    await toggleIntervals(outro, false); await expect(span(glint)).toHaveCount(0); await expect(span(middle)).toHaveCount(1);
    await toggleIntervals(plate, false); await lifetimes().uncheck(); await expect(main().locator('.lifetime-track')).toHaveCount(0);
    await clean(); assert.deepEqual(await fs.readFile(file), original);
  });
  await check('双击进入只见直属层；只看所选不改舞台、播放头及其他组合', async () => {
    const direct = [nested, foreground, middle]; await enter(clip(plateNode), plate); await expectLayers(direct);
    await select(child(nested)); await select(child(foreground), true); const head = page.getByRole('slider', { name: '组合播放头', exact: true });
    await head.press('Home'); await head.press('Shift+ArrowRight'); await expect(head).toHaveAttribute('aria-valuenow', '1');
    const sample = page.locator(`.performance-preview .story-preview-content:visible [data-visual-instance="${middle.instanceId}"] > g > g[opacity] > rect[fill="${middle.color}"]`);
    await expect(sample).toBeVisible(); const painted = await sample.boundingBox(); assert.ok(painted && painted.width > 1 && painted.height > 1);
    await expect(focus()).toHaveAttribute('aria-pressed', 'false'); await focus().click(); await expect(focus()).toHaveAttribute('aria-pressed', 'true');
    await expectLayers([nested, foreground]); await expect(head).toHaveAttribute('aria-valuenow', '1'); await expect(sample).toBeVisible();
    assert.deepEqual(await sample.boundingBox(), painted); await point(child(foreground)); await shot('03-组合-只看所选');
    await focus().click(); await expectLayers(direct); await focus().click(); await enter(child(nested), nested);
    await expectLayers([grandchild]); await expect(focus()).toHaveAttribute('aria-pressed', 'false');
    await button('返回上层').click(); await expectLayers(direct); await expect(focus()).toHaveAttribute('aria-pressed', 'false');
    await button('返回上层').click(); await expect(main().locator('.lifetime-track')).toHaveCount(0);
    await enter(clip(outroNode), outro); await expectLayers([light, glint]); await expect(focus()).toHaveAttribute('aria-pressed', 'false');
    await button('返回上层').click(); await clean(); assert.deepEqual(await fs.readFile(file), original);
  });
  await check('纯画面跨轨打组只剩一条组合轨，预留轨和无关片段保留，撤销重做恢复轨道', () => groupPair(fixture.visualPair, false));
  await check('混合跨轨打组只剩一个调用片段，内部两轨及时间不丢，主轴不泄漏子区间', () => groupPair(fixture.mixedPair, true));
  await check('真实媒体剪辑：昼夜画格、顶部标题、配乐波形、无贯穿竖线及根轴和组内缩放', mediaDesk);
  assert.deepEqual(errors, []); report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); process.exitCode = 1;
  if (app && page) { await shot('failure').catch(() => undefined); await fs.writeFile(path.join(output, 'failure-ui.txt'), await page.locator('body').innerText().catch(() => '')).catch(() => undefined); }
  console.error(report.error);
} finally {
  try {
    if (app) {
      const child = app.process(); await app.close(); await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 10000 }).toBe(true);
      report.exit = { code: child.exitCode, signal: child.signalCode }; assert.equal(child.exitCode, 0);
    }
    const cleanup = await cleanVerificationDirectories(output, ['project', 'profile']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []);
  } catch (error) { report.status = 'failed'; report.cleanupError = String(error); process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output);
}
