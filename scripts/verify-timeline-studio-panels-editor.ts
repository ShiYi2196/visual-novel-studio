import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { saveProject } from '../src/desktop/project-store';
import { createTimelineCompoundFixture, writeCompoundMedia } from './lib/timeline-compound-fixture';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('只在当前工作区的源码开发版运行。');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(root.toLowerCase(), path.resolve('.').toLowerCase());
const output = path.join(root, 'artifacts/timeline-studio-panels', 'editor-' + randomUUID().slice(0, 8));
const file = path.join(output, 'project/project.vns.json'), profile = path.join(output, 'profile');
const checks: string[] = [], errors: string[] = [], screenshots: Record<string, number> = {};
const report: Record<string, unknown> = { status: 'running', checks, errors, screenshots };
const { project, media } = createTimelineCompoundFixture();
project.name = '沿岸手记';
let app: ElectronApplication | undefined, page!: Page;

const panel = (name: 'library' | 'preview' | 'timeline' | 'inspector') => page.locator(`.performance-dock-panel[data-dock-panel="${name}"]`);
const button = (name: string) => page.getByRole('button', { name, exact: true });
const field = (name: string) => page.getByLabel(name, { exact: true });
const asset = (name: string) => panel('library').getByRole('button', { name: '添加素材 ' + name, exact: true });
const main = () => field('时间轴画布'), clips = () => main().locator('.timeline-clip[data-node-id]');
const clip = (id: string) => main().locator(`.timeline-clip[data-node-id="${id}"]`);
const head = () => page.getByRole('slider', { name: '时间轴播放头', exact: true });
const player = () => panel('preview').locator('.story-preview-content.timeline-player:visible');
const frame = () => player().locator('.preview-stage-frame'), viewport = () => frame().locator('.preview-stage-viewport');
const transport = () => player().locator('.timeline-player-transport');
const time = () => transport().getByLabel('当前预览时间', { exact: true });
const tall = () => button('属性栏通高');
const right = (box: Box) => box.x + box.width, bottom = (box: Box) => box.y + box.height;
type Box = NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>;
const box = async (locator: Locator) => { const rectangle = await locator.boundingBox(); assert.ok(rectangle, '找不到界面区域：' + locator); return rectangle; };
const near = (actual: number, expected: number, tolerance: number, label: string) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：实际 ${actual}，期望 ${expected} ± ${tolerance}`);
const check = async (name: string, body: () => Promise<void>) => { report.phase = name; await body(); checks.push(name); console.log('通过：' + name); };

async function shot(name: string) {
  for (const quality of [87, 73, 56, 38]) {
    const bytes = await page.screenshot({ type: 'jpeg', quality, scale: 'css', timeout: 9000 });
    if (bytes.length >= 1_000_000) continue;
    await fs.writeFile(path.join(output, name + '.jpg'), bytes); screenshots[name] = bytes.length; return;
  }
  throw new Error('整窗截图超过 1 MB：' + name);
}

async function appearance(theme: 'codexDark' | 'codexLight', width: number, height: number) {
  await app!.evaluate(({ BrowserWindow }, size) => {
    const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize();
    window.setContentSize(size.width, size.height); window.webContents.setBackgroundThrottling(false);
  }, { width, height });
  await page.evaluate(theme => { localStorage.setItem('vns:editor-theme', theme); window.dispatchEvent(new StorageEvent('storage', { key: 'vns:editor-theme' })); }, theme);
  await expect(page.locator('html')).toHaveAttribute('data-editor-theme', theme);
  await expect.poll(() => page.evaluate(size => Math.abs(innerWidth - size.width) < 8 && innerHeight >= size.height * .86, { width, height })).toBe(true);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)).toBe(true);
}

async function openCut() {
  await page.locator('[data-workspace-tab="assets"]').click(); await field('资源显示范围').selectOption('all');
  await field('搜索资源和蓝图').fill(media.cut.name); await page.locator(`[data-content-key="timeline:${media.cut.id}"]`).dblclick();
  await expect(main()).toBeVisible(); await expect(clip(media.imageId)).toBeVisible(); await expect(player()).toBeVisible();
}

async function select(id: string, toggle = false) {
  const item = clip(id);
  await item.scrollIntoViewIfNeeded();
  const position = await item.evaluate(element => {
    const bounds = element.getBoundingClientRect(), canvas = element.closest('.timeline-scroll')!.getBoundingClientRect();
    const rowLabel = element.parentElement!.querySelector('.timeline-track-name')!.getBoundingClientRect();
    const left = Math.max(bounds.left, canvas.left, rowLabel.right), right = Math.min(bounds.right, canvas.right);
    if (right - left < 13) throw new Error('片段没有可以单击的区域');
    return { x: left - bounds.left + Math.min(30, (right - left) / 2) - element.clientLeft, y: bounds.height / 2 - element.clientTop };
  });
  await item.click({ position, modifiers: toggle ? ['Control'] : [] }); await expect(item).toHaveAttribute('aria-pressed', 'true');
}

async function seek(seconds: number) {
  await head().press('Home');
  for (let second = 0; second < seconds; second++) await head().press('Shift+ArrowRight');
  await expect(head()).toHaveAttribute('aria-valuenow', String(seconds));
  await expect(time()).toHaveText('00:' + String(seconds).padStart(2, '0') + '.00');
}

async function stageGeometry() {
  const area = await box(frame()), stage = await box(viewport()), bar = await box(transport());
  const ratio = project.width / project.height, width = Math.min(area.width, area.height * ratio);
  assert.ok(stage.width > 260 && stage.height > 120, '舞台应占据可用的监看区域');
  near(stage.width / stage.height, ratio, .016, '工程画幅'); near(stage.width, width, 4, '最大完整画幅');
  near(stage.x + stage.width / 2, area.x + area.width / 2, 3, '水平居中'); near(stage.y + stage.height / 2, area.y + area.height / 2, 3, '垂直居中');
  assert.ok(bar.y >= bottom(stage) - 2, '监看控制不能盖住画面');
  const play = await box(transport().getByRole('button', { name: /^(播放|暂停)预览$/ })), clock = await box(time());
  assert.ok(clock.x + clock.width <= play.x + 1, '时间码和播放键重叠');
  return { area, stage, bar };
}

async function cardGeometry() {
  const cards = await panel('library').locator('[data-library-kind]').evaluateAll(items => items.map(item => {
    const rect = item.getBoundingClientRect(), art = item.querySelector('.library-art')!.getBoundingClientRect(), meta = item.querySelector('small')!.getBoundingClientRect();
    return { name: item.getAttribute('aria-label'), top: rect.top, bottom: rect.bottom, artTop: art.top, artBottom: art.bottom, metaBottom: meta.bottom };
  }));
  assert.equal(cards.length, 4);
  for (const card of cards) {
    assert.ok(card.artTop >= card.top - .5 && Math.max(card.artBottom, card.metaBottom) <= card.bottom + .5, '素材卡裁切缩略图或元信息：' + JSON.stringify(card));
    const following = cards.find(other => other.top > card.top + 1);
    assert.ok(!following || following.top >= card.bottom - .5, '下一行盖住上一个素材：' + card.name);
  }
  return cards;
}

async function sky(locator: Locator) {
  const image = PNG.sync.read(await locator.screenshot({ type: 'png', scale: 'css', timeout: 9000 }));
  let warm = 0, brightness = 0, count = 0;
  for (let row = Math.floor(image.height * .16); row < image.height * .29; row += 2) {
    for (let column = Math.floor(image.width * .14); column < image.width * .86; column += 2) {
      const offset = (row * image.width + column) * 4;
      warm += image.data[offset] - image.data[offset + 2]; brightness += image.data[offset] + image.data[offset + 1] + image.data[offset + 2]; count++;
    }
  }
  assert.ok(count > 4); return { tint: warm / count, light: brightness / (3 * count) };
}

async function layout(tallMode: boolean) {
  const [dock, library, preview, inspector, timeline] = await Promise.all([page.locator('.performance-timeline.performance-dock'), panel('library'), panel('preview'), panel('inspector'), panel('timeline')].map(box));
  for (const top of [library, preview, inspector]) near(top.y, dock.y, 4, '面板顶部');
  assert.ok(preview.x >= right(library) - 1 && inspector.x >= right(preview) - 1, '上方面板重叠或次序错误');
  near(timeline.x, dock.x, 4, '时间轴左边缘'); near(bottom(timeline), bottom(dock), 4, '时间轴底边');
  if (tallMode) {
    near(bottom(inspector), bottom(timeline), 4, '右栏通高');
    assert.ok(right(timeline) <= inspector.x + 1 && right(timeline) > inspector.x - 14, '时间轴没有贴着右栏分隔线结束');
  } else {
    near(right(timeline), right(dock), 4, '通栏时间轴右边缘'); assert.ok(bottom(inspector) <= timeline.y + 1, '属性面板盖住通栏时间轴');
  }
  return { dock, library, preview, inspector, timeline };
}

async function tidyDesk() {
  const divider = page.getByRole('separator', { name: '调整预览与时间轴高度', exact: true });
  for (let step = 0; step < 14; step++) {
    const row = await box(main().locator('[data-track-id="score"]')), surface = await box(main());
    if (bottom(row) <= bottom(surface) - 6) break;
    await divider.press('ArrowUp');
  }
  await button('适合窗口').click(); await expect(button('适合窗口')).toHaveAttribute('aria-pressed', 'true');
  await expect(main().locator('.lifetime-track')).toHaveCount(0); await expect(clip(media.groupId).locator('.lane-member-count')).toHaveText('2 层');
}

await fs.mkdir(output, { recursive: true });
try {
  await writeCompoundMedia(path.dirname(file)); await saveProject(file, project); const original = await fs.readFile(file);
  app = await launchDesktopFixture({ root, profile, projectFile: file }); page = await app.firstWindow(); page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message)); await page.evaluate('globalThis.__name = value => value');
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
  assert.equal(path.resolve(fileURLToPath(page.url())).toLowerCase(), path.join(root, 'dist/index.html').toLowerCase());
  await appearance('codexDark', 1440, 900); await openCut(); await tidyDesk();

  await check('素材实图、影片首帧和时长来自真实文件，筛选、搜索与清空可恢复', async () => {
    const library = panel('library'), search = field('搜索演出素材'), filter = field('筛选素材类型');
    const items = library.getByRole('button', { name: /^添加素材 / }); await expect(items).toHaveCount(4);
    const dawn = asset('朝霞中的船').locator('img'), night = asset('入夜的灯塔').locator('img');
    for (const image of [dawn, night]) await expect.poll(() => image.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBe(240);
    const morning = await sky(dawn), evening = await sky(night);
    const movie = asset('横渡海峡'); await movie.scrollIntoViewIfNeeded();
    const cover = movie.locator('canvas[data-source-time]'); await expect(cover).toBeVisible({ timeout: 18000 });
    const film = await sky(cover);
    assert.ok(morning.tint > 20 && evening.tint < -15 && film.tint > 20 && film.light > 50, '海岸昼夜或影片真实首帧未绘制：' + JSON.stringify({ morning, evening, film }));
    await expect(movie).toContainText('00:06'); await asset('潮汐序曲').scrollIntoViewIfNeeded(); await expect(asset('潮汐序曲')).toContainText('00:12');
    await filter.selectOption('video'); await expect(items).toHaveCount(1); await expect(movie).toBeVisible();
    await filter.selectOption('all'); await search.fill('灯塔'); await expect(items).toHaveCount(1); await expect(asset('入夜的灯塔')).toBeVisible();
    await search.fill('没有这个项目素材_271'); await expect(items).toHaveCount(0); await expect(library.getByText('没有匹配的内容', { exact: true })).toBeVisible();
    await button('清空素材搜索').click(); await expect(search).toHaveValue(''); await expect(items).toHaveCount(4);
    await library.getByRole('button', { name: '打开文件夹 BGM', exact: true }).click();
    await expect(items).toHaveCount(1); await expect(asset('潮汐序曲')).toBeVisible();
    await library.getByRole('button', { name: '全部素材', exact: true }).click(); await expect(items).toHaveCount(4);
    const tabs = library.getByRole('tablist', { name: '演出素材分类' }); await tabs.getByRole('tab', { name: '素材' }).press('ArrowRight');
    await expect(tabs.getByRole('tab', { name: '角色' })).toHaveAttribute('aria-selected', 'true');
    await tabs.getByRole('tab', { name: '素材' }).click(); await expect(items).toHaveCount(4);
    await expect(page.locator('.dirty-dot')).toHaveCount(0); report.libraryPixels = { morning, evening, film };
  });

  await check('素材卡键盘添加到时间轴，一次撤销恢复全部片段', async () => {
    const snapshot = () => clips().evaluateAll(nodes => nodes.map(element => [element.getAttribute('data-node-id'), element.getAttribute('data-start'), element.getAttribute('data-duration')]));
    const originalClips = await snapshot(); await seek(1); await asset('入夜的灯塔').press('Enter');
    await expect(clips()).toHaveCount(originalClips.length + 1); await expect(main().getByRole('button', { name: /^入夜的灯塔，开始 / })).toHaveCount(1);
    await button('撤销').click(); await expect.poll(snapshot).toEqual(originalClips);
  });

  await check('完整项目画幅、舞台定位、播放器与时间轴同钟；放大还原保留停点', async () => {
    await select(media.imageId); await seek(1); const normal = await stageGeometry();
    const dawn = await sky(viewport()); assert.ok(dawn.tint > 20 && dawn.light > 50, '舞台没有显示朝霞图像');
    await expect(transport().getByLabel('项目画幅', { exact: true })).toBeVisible();
    await expect(transport().getByLabel('预览总时长', { exact: true })).toHaveText('00:12.00');
    await button('播放预览').click(); await expect.poll(async () => Number(await head().getAttribute('aria-valuenow'))).toBeGreaterThan(1.20);
    await button('暂停预览').click(); await expect(player()).toHaveAttribute('data-preview-phase', 'paused');
    const paused = await time().innerText(); await expect(time()).toHaveText(paused); const current = Number(await head().getAttribute('aria-valuenow'));
    near(Number(paused.split(':').at(-1)), current, .012, '暂停时监看与主轴同钟');
    await button('放大预览').click(); await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
    await expect(time()).toHaveText(paused); await expect.poll(async () => (await box(viewport())).width).toBeGreaterThan(normal.stage.width + 50);
    const fullscreenSeek = transport().getByRole('slider', { name: '全屏预览进度', exact: true });
    await fullscreenSeek.press('End'); await expect(time()).toHaveText('00:12.00');
    await fullscreenSeek.press('ArrowLeft'); await expect(time()).toHaveText('00:11.99');
    await button('还原预览').click(); await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false); await expect(time()).toHaveText('00:11.99'); await expect(head()).toHaveAttribute('aria-valuenow', '11.99');
    await seek(10); const night = await sky(viewport()); assert.ok(night.tint < -15 && night.light > 30, '定位后舞台没有切到夜航图像');
    await button('停止预览').click(); await expect(head()).toHaveAttribute('aria-valuenow', '0'); await expect(time()).toHaveText('00:00.00');
    report.player = { normal, paused, dawn, night };
  });

  await check('默认通栏、属性通高、恢复、换位与切回时间轴保留本机布局', async () => {
    await expect(tall()).toHaveAttribute('aria-pressed', 'false'); const defaultLayout = await layout(false);
    await tall().click(); await expect(tall()).toHaveAttribute('aria-pressed', 'true'); const tallLayout = await layout(true);
    await tall().click(); await layout(false); await tall().click(); await openCut(); await expect(tall()).toHaveAttribute('aria-pressed', 'true'); await layout(true);
    await panel('inspector').locator(':scope > header').dragTo(panel('library').locator(':scope > header'), { sourcePosition: { x: 9, y: 10 }, targetPosition: { x: 9, y: 10 } });
    await expect(panel('inspector')).toHaveAttribute('data-dock-slot', 'left'); await expect(panel('library')).toHaveAttribute('data-dock-slot', 'right');
    await select(media.imageId); await expect(panel('inspector').getByLabel('片段名称', { exact: true })).toHaveValue('启航 · 晨光');
    const moved = await box(panel('inspector')), track = await box(panel('timeline'));
    await expect(tall()).toHaveAttribute('aria-pressed', 'true'); near(bottom(moved), bottom(track), 4, '换位后属性贯穿左侧');
    assert.ok(right(moved) <= track.x + 1 && right(moved) > track.x - 14, '换位后时间轴未贴着左侧通高栏开始');
    const swapWithPreview = () => panel('inspector').locator(':scope > header').dragTo(panel('preview').locator(':scope > header'), { sourcePosition: { x: 9, y: 10 }, targetPosition: { x: 9, y: 10 } });
    await swapWithPreview(); await expect(panel('inspector')).toHaveAttribute('data-dock-slot', 'top'); await expect(tall()).toBeHidden();
    await swapWithPreview(); await expect(panel('inspector')).toHaveAttribute('data-dock-slot', 'left'); await expect(tall()).toHaveAttribute('aria-pressed', 'true');
    await button('恢复默认演出布局').click(); await expect(tall()).toHaveAttribute('aria-pressed', 'false'); await layout(false);
    report.layout = { defaultLayout, tallLayout, swapped: { inspector: moved, timeline: track } };
  });

  await check('图片与音频显示自己的属性，展开区包住关键帧，改名可撤销，多选不残留单选字段', async () => {
    await tall().click(); await tidyDesk(); await select(media.imageId); await seek(1);
    const inspector = panel('inspector'), name = inspector.getByLabel('片段名称', { exact: true });
    await expect(inspector.locator('[data-inspector-kind="image"]')).toBeVisible(); await expect(name).toHaveValue('启航 · 晨光');
    await name.fill('启航 · 试排'); await name.press('Tab'); await expect(clip(media.imageId)).toHaveAccessibleName(/^启航 · 试排，开始 /);
    await button('撤销').click(); await expect(name).toHaveValue('启航 · 晨光'); await expect(clip(media.imageId)).toHaveAccessibleName(/^启航 · 晨光，开始 /);
    const group = inspector.locator('details').filter({ has: page.locator(':scope > summary', { hasText: '画面与变换' }) });
    const summary = group.locator(':scope > summary'), axis = inspector.getByLabel('水平位置 %', { exact: true });
    await expect(axis).toBeVisible(); await expect(group.getByRole('button', { name: '关键帧：水平位置 %', exact: true })).toBeEnabled();
    const bounds = await group.evaluate(element => {
      const style = getComputedStyle(element), rect = element.getBoundingClientRect();
      const end = element.querySelector('[aria-label="不透明度 %"]')!.getBoundingClientRect();
      const after = element.closest('.visual-clip-inspector')!.querySelector('.visual-retime')!.getBoundingClientRect();
      const marker = getComputedStyle(element.querySelector('summary')!, '::after').content;
      return { bottom: rect.bottom, controlBottom: end.bottom, followingTop: after.top, leftPixels: parseFloat(style.borderInlineStartWidth) * devicePixelRatio, bottomPixels: parseFloat(style.borderBottomWidth) * devicePixelRatio, edge: style.borderInlineStartColor, marker };
    });
    assert.ok(bounds.bottom >= bounds.controlBottom - 1 && bounds.followingTop >= bounds.bottom - 1 && bounds.leftPixels >= 1 && bounds.bottomPixels >= 1, '展开范围没有包住字段并在下一项之前结束：' + JSON.stringify(bounds));
    assert.equal(bounds.marker, '""', '展开箭头不得叠加旧的“收起”文字');
    await summary.click(); await expect(axis).toBeHidden(); await expect(inspector.getByLabel('同步缩放动画', { exact: true })).toBeVisible(); await summary.click(); await expect(axis).toBeVisible();
    await select(media.musicId); await expect(inspector.locator('[data-inspector-kind="audio"]')).toBeVisible(); await expect(inspector.getByLabel('音频片段音量', { exact: true })).toBeVisible();
    const audioName = inspector.getByLabel('音频片段名称', { exact: true }), longName = '潮汐序曲'.repeat(35);
    await audioName.fill(longName); await audioName.press('Tab'); await expect(audioName).toHaveValue(longName);
    await button('撤销').click(); await expect(audioName).toHaveValue('潮汐序曲');
    await select(media.imageId, true); await expect(inspector.locator('[data-inspector-kind="multiple"]')).toBeVisible(); await expect(name).toHaveCount(0); await expect(inspector.getByLabel('音频片段音量', { exact: true })).toHaveCount(0);
    await select(media.firstTitle); await select(media.imageId); report.propertyGroup = bounds;
  });

  await check('沿岸实景深色整窗和浅色窄窗四栏可用，组合只显示一块并可进入返回', async () => {
    await tidyDesk(); await seek(1); await layout(true); await stageGeometry(); report.wideCards = await cardGeometry();
    const inspector = panel('inspector'), properties = inspector.locator('.timeline-inspector'); await properties.evaluate(element => { element.scrollTop = 0; });
    await panel('library').locator('.performance-library-items').evaluate(element => { element.scrollTop = 0; });
    await page.mouse.move(4, 4); await shot('01-沿岸手记-深色剪辑工作台');
    await appearance('codexLight', 1040, 780); await tidyDesk(); await select(media.nightId); await seek(10); await layout(true); const narrow = await stageGeometry(); report.narrowCards = await cardGeometry();
    await expect(field('片段名称')).toHaveValue('靠岸 · 入夜'); await properties.evaluate(element => { element.scrollTop = 0; });
    for (const name of ['library', 'preview', 'inspector'] as const) {
      const sizes = await panel(name).evaluate(element => ({ width: element.clientWidth, scroll: element.scrollWidth }));
      assert.ok(sizes.scroll <= sizes.width + 2, name + ' 窄栏横向溢出：' + JSON.stringify(sizes));
    }
    for (const target of [field('搜索演出素材'), button('播放预览'), field('片段名称')]) {
      const hit = await target.evaluate(element => { const rect = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)); });
      assert.ok(hit, '窄窗操作被遮挡：' + target);
    }
    await page.mouse.move(4, 4); await shot('02-沿岸手记-浅色窄窗');
    await select(media.groupId); await expect(clips()).toHaveCount(8); await expect(main().locator('.lifetime-track')).toHaveCount(0);
    await button('进入组合').click(); await expect(field('组合轨道画布').locator('.composition-track-row[data-instance-id]')).toHaveCount(2);
    await expect(field('筛选素材类型')).toBeVisible(); await expect(field('筛选素材类型').locator('option[value="audio"]')).toHaveCount(0); await expect(player()).toBeVisible();
    const localHead = page.getByRole('slider', { name: '组合播放头', exact: true }); await localHead.press('Home'); await localHead.press('Shift+ArrowRight');
    await expect(localHead).toHaveAttribute('aria-valuenow', '1'); await expect(time()).toHaveText('00:05.20');
    await button('返回上层').click(); await expect(clip(media.groupId)).toHaveCount(1); await expect(main().locator('.lifetime-track')).toHaveCount(0);
    assert.deepEqual(await fs.readFile(file), original); report.narrow = narrow;
  });
  assert.deepEqual(errors, []); report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); process.exitCode = 1; console.error(report.error);
  if (page) { await shot('failure').catch(() => undefined); await fs.writeFile(path.join(output, 'failure-ui.txt'), await page.locator('body').innerText().catch(() => '')).catch(() => undefined); }
} finally {
  try {
    if (app) {
      const child = app.process(); await app.close(); await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 10000 }).toBe(true);
      report.exit = { code: child.exitCode, signal: child.signalCode }; assert.equal(child.exitCode, 0);
    }
  } catch (error) { report.status = 'failed'; report.exitError = String(error); process.exitCode = 1; }
  try { const cleanup = await cleanVerificationDirectories(output, ['project', 'profile']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []); }
  catch (error) { report.status = 'failed'; report.cleanupError = String(error); process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output);
}
