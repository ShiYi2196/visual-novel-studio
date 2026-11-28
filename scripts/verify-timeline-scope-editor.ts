import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { exposePerformanceInputs, performanceInputs, rawSavedBlueprintAction } from '../src/core/blueprint-authoring';
import { connectBlueprintPins } from '../src/core/blueprint';
import { projectSchema } from '../src/core/model';
import { projectGraphs } from '../src/core/project-resources';
import { saveProject } from '../src/desktop/project-store';
import { colorContrast } from '../src/renderer/editor-theme';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { createTimelineEditingSurfaceFixture } from './lib/timeline-editing-surface-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('仅验收当前工作区的源码开发版。');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(root.toLowerCase(), path.resolve('.').toLowerCase());
const output = path.join(root, 'artifacts/timeline-disclosure-scope', 'editor-' + randomUUID().slice(0, 8));
const projectFile = path.join(output, 'project/project.vns.json'), profile = path.join(output, 'profile');
const checks: string[] = [], errors: string[] = [], images: Record<string, number> = {}, widths: Record<string, number> = {};
const report: Record<string, unknown> = { status: 'running', checks, errors, images, widths };
let app: ElectronApplication | undefined, page: Page;
const field = (name: string) => page.getByLabel(name, { exact: true });
const inspector = () => page.locator('.performance-dock-panel[data-dock-panel="inspector"]');
const button = (name: string) => page.getByRole('button', { name, exact: true });
const tab = (name: string) => page.getByRole('tab', { name, exact: true });
const check = async (name: string, work: () => Promise<void>) => { report.phase = name; await work(); checks.push(name); console.log('通过：' + name); };
const rect = async (element: Locator) => { const result = await element.boundingBox(); assert.ok(result, '找不到可见边界'); return result; };
type Rect = Awaited<ReturnType<typeof rect>>;
const bottom = (box: Rect) => box.y + box.height;
const endPixels = [0, .5, 1, 1.5, 2];

async function capture(name: string, area: Rect) {
  const left = Math.floor(area.x), top = Math.floor(area.y);
  const clip = { x: left, y: top, width: Math.ceil(area.x + area.width) - left, height: Math.ceil(bottom(area)) - top };
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  assert.ok(clip.x >= 0 && clip.y >= 0 && clip.x + clip.width <= viewport.width && clip.y + clip.height <= viewport.height, `${name} 超出视口`);
  const bytes = await page.screenshot({ clip, scale: 'device', type: 'png' });
  assert.ok(bytes.length < 1_000_000, `${name} 截图过大：${bytes.length} 字节`);
  await fs.writeFile(path.join(output, name + '.png'), bytes); images[name] = bytes.length;
  const image = PNG.sync.read(bytes);
  return (column: number, row: number) => {
    const imageX = Math.floor((column - left) * image.width / clip.width);
    const imageY = Math.floor((row - top) * image.height / clip.height);
    assert.ok(imageX >= 0 && imageX < image.width && imageY >= 0 && imageY < image.height, `${name} 采样越界`);
    const offset = (imageY * image.width + imageX) * 4;
    return '#' + image.data.subarray(offset, offset + 3).toString('hex');
  };
}

async function disclosureScope(name: string, group: Locator, last: Locator, neighbor: Locator, direction: 'before' | 'after', context = group) {
  await context.evaluate(element => {
    element.scrollIntoView({ block: 'center', inline: 'nearest' });
    const pane = element.closest<HTMLElement>('.timeline-inspector, .timeline-public-inputs');
    if (!pane) return;
    const stickyBottom = Math.max(pane.getBoundingClientRect().top,
      ...Array.from(pane.querySelectorAll(':scope > header, .visual-inspector-tabs'))
        .filter(header => getComputedStyle(header).position === 'sticky').map(header => header.getBoundingClientRect().bottom));
    const obscured = stickyBottom + 7 - element.getBoundingClientRect().top;
    if (obscured > 0) pane.scrollTop -= Math.ceil(obscured);
  });
  const [box, member, outside, frame] = await Promise.all([group, last, neighbor, context].map(rect));
  assert.ok(member.x > box.x && bottom(member) < bottom(box), `${name} 末项在组外`);
  assert.ok(direction === 'before' ? bottom(outside) <= box.y : outside.y >= bottom(box), `${name} 普通内容落入展开组`);
  assert.ok(await group.evaluate(element => element.scrollWidth <= element.clientWidth + 1), `${name} 展开区域横向溢出`);
  const pixel = await capture(name, { x: frame.x - 5, y: frame.y - 4, width: frame.width + 8, height: frame.height + 9 });
  const middle = box.y + box.height / 2, outsideX = box.x - 2;
  const contrast = (first: string, second: string) => colorContrast(first, second) >= 3;
  for (const row of [box.y + 7, middle, bottom(box) - 6]) {
    assert.ok([.5, 1.5].some(offset => contrast(pixel(box.x + offset, row), pixel(outsideX, row))), `${name} 左线不清楚`);
  }
  assert.ok(endPixels.some(offset => contrast(pixel(box.x + 12, bottom(box) - offset), pixel(outsideX, bottom(box) - 3))), `${name} 底线不清楚`);
  assert.notEqual(pixel(box.x + 4, bottom(box) - 4), pixel(outsideX, bottom(box) - 4), `${name} 缺少展开浅底`);
  assert.ok(!contrast(pixel(box.x + 1, bottom(box) + 2), pixel(outsideX, bottom(box) + 2)), `${name} 左线延伸到组外`);
}

async function propertyScope(name: string, owner: Locator, rows: Locator, next: Locator) {
  await expect(rows).toHaveCount(2);
  await owner.scrollIntoViewIfNeeded(); await next.scrollIntoViewIfNeeded();
  const [parent, first, last, ordinary] = await Promise.all([owner, rows.first(), rows.last(), next].map(rect));
  assert.ok(Math.abs(bottom(parent) - first.y) <= 1 && Math.abs(bottom(first) - last.y) <= 1 && Math.abs(bottom(last) - ordinary.y) <= 1, `${name} 属性子轨未紧随所属轨道`);
  const pixel = await capture(name, { x: first.x, y: first.y - 15, width: Math.min(first.width, 490), height: bottom(last) - first.y + 32 });
  const leftEdge = pixel(first.x + 1, first.y + 14), inner = pixel(first.x + 6, first.y + 14);
  assert.ok(colorContrast(leftEdge, inner) >= 3, `${name} 属性轨左线不清楚`);
  assert.equal(pixel(last.x + 1, last.y + 14), leftEdge);
  assert.notEqual(pixel(parent.x + 1, first.y - 6), leftEdge);
  assert.notEqual(pixel(ordinary.x + 1, ordinary.y + 6), leftEdge);
  const hasEnd = (box: Rect) => endPixels.some(offset => colorContrast(pixel(box.x + 8, bottom(box) - offset), inner) >= 3);
  assert.ok(hasEnd(last) && !hasEnd(first), `${name} 属性组应只在最后一轨收口`);
  assert.notEqual(pixel(first.x + 255, first.y + 14), pixel(ordinary.x + 255, ordinary.y + 2), `${name} 属性轨和普通轨道底色相同`);
}

try {
  const fixture = await createTimelineEditingSurfaceFixture(projectFile), { ids, children } = fixture;
  const project = projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
  const graph = projectGraphs(project).find(entry => entry.id === fixture.graphId);
  assert.ok(graph, '保存后的夹具缺少目标时间轴');
  const titleNode = graph.nodes.find(entry => entry.id === ids.title), groupNode = graph.nodes.find(entry => entry.id === ids.group);
  assert.ok(titleNode && groupNode, '时间轴夹具缺少题字或组合片段');
  const title = rawSavedBlueprintAction(titleNode), group = rawSavedBlueprintAction(groupNode);
  assert.ok(title?.kind === 'visual' && title.curves?.opacity && group?.kind === 'visual' && group.children?.[0]);
  title.curves.x = title.curves.opacity;
  group.children[0].curves = { opacity: title.curves.opacity, y: title.curves.opacity };
  titleNode.properties.action = JSON.stringify(title); groupNode.properties.action = JSON.stringify(group);
  const inputs = performanceInputs(graph);
  const exposedNames = { object_text: '共用题字', object_color: '题字颜色', object_fontSize: '题字大小' };
  exposePerformanceInputs(graph, Object.entries(exposedNames).map(([key, name]) => {
    const entry = inputs.find(input => input.nodeId === ids.title && input.pinId === key); assert.ok(entry);
    return { ...entry, name };
  }));
  const reader = graph.nodes.find(entry => entry.type === 'getInput' && entry.properties.inputId === graph.exposedInputs[0].id);
  assert.ok(reader, '多目标关联夹具缺少公开参数读取节点');
  assert.equal(connectBlueprintPins(graph, reader.id, 'value', ids.glyph, 'object_text'), undefined);
  await saveProject(projectFile, project);
  const original = await fs.readFile(projectFile, 'utf8');
  app = await launchDesktopFixture({ root, profile, projectFile });
  page = await app.firstWindow(); page.setDefaultTimeout(12000); page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; if (win.isMaximized()) win.unmaximize(); win.setContentSize(1320, 900); win.webContents.setBackgroundThrottling(false); });
  await expect(page.locator('.project-title strong')).toHaveText(fixture.name, { timeout: 45000 });
  assert.equal(path.resolve(fileURLToPath(page.url())).toLowerCase(), path.join(root, 'dist/index.html').toLowerCase());
  await page.locator('[data-workspace-tab="assets"]').click(); await field('资源显示范围').selectOption('all'); await field('搜索资源和蓝图').fill(fixture.graphName);
  await page.locator(`[data-content-key="timeline:${fixture.graphId}"]`).dblclick(); await expect(field('时间轴画布')).toBeVisible();
  await field('轨道缩放').selectOption('60');
  const clip = (id: string) => page.locator(`.timeline-clip[data-node-id="${id}"]`);
  const resize = page.getByRole('separator', { name: '调整右侧面板宽度', exact: true });
  const categories = () => inspector().locator('.timeline-parameter-browser');
  const category = (name: string) => categories().locator('.timeline-parameter-group').filter({ has: page.getByText(name, { exact: true }) });
  const heading = (group: Locator) => group.locator(':scope > .timeline-parameter-group-title');
  const content = (group: Locator) => group.locator(':scope > .timeline-parameter-group-content');
  const summary = (group: Locator) => group.locator(':scope > summary');
  await resize.press('Home');
  for (let step = 0; step < 4; step++) await resize.press('ArrowRight');
  await expect(resize).toHaveAttribute('aria-valuenow', '16');

  for (const theme of ['codexDark', 'codexLight'] as const) {
    await page.evaluate(value => { localStorage.setItem('vns:editor-theme', value); window.dispatchEvent(new StorageEvent('storage', { key: 'vns:editor-theme' })); }, theme);
    await expect(page.locator('html')).toHaveAttribute('data-editor-theme', theme);
    widths[theme] = (await rect(inspector())).width; assert.ok(widths[theme] >= 175 && widths[theme] <= 225, '未使用实际窄栏');

    await check(`${theme}：片段参数分类与所在轨道，关闭、搜索及恢复的边界`, async () => {
      await clip(ids.title).click({ position: { x: 34, y: 14 } });
      const placement = inspector().locator('details.timeline-clip-placement');
      if (!await placement.evaluate(element => (element as HTMLDetailsElement).open)) await summary(placement).click();
      await expect(placement).toHaveJSProperty('open', true);
      await disclosureScope(`01-${theme}-placement`, placement, field('片段所在轨道'), inspector().locator('.timeline-timing-fields'), 'before');
      await summary(placement).press('Space'); await expect(field('片段所在轨道')).toBeHidden();
      await tab('变量').click(); await field('属性来源筛选').selectOption('all');
      const dimensions = category('尺寸与时长'), sibling = category('素材与外观');
      await expect(heading(dimensions)).toHaveAttribute('aria-expanded', 'true');
      expect(await heading(dimensions).getAttribute('aria-controls')).toBe(await content(dimensions).getAttribute('id'));
      await disclosureScope(`02-${theme}-clip-categories`, dimensions, content(dimensions).locator('[data-parameter-key]').last(), sibling, 'after');
      await heading(dimensions).press('Space'); await expect(content(dimensions)).toBeHidden(); await expect(heading(sibling)).toBeVisible();
      await expect(dimensions).toHaveCSS('border-left-color', 'rgba(0, 0, 0, 0)');
      await field('搜索片段属性').fill('宽度'); await expect(content(dimensions).locator('[data-parameter-key]')).toHaveCount(1);
      await expect(heading(dimensions)).toHaveAttribute('aria-expanded', 'true'); await expect(content(dimensions)).toBeVisible();
      await button('清除搜索').click(); await expect(content(dimensions)).toBeHidden();
      await heading(dimensions).press('Enter'); await expect(content(dimensions).locator('[data-parameter-key]')).toHaveCount(3);
    });
    await check(`${theme}：公开参数及多目标关联嵌套，不框入邻接提示和下一参数`, async () => {
      await button('时间轴设置').click();
      const disclosure = inspector().locator('.timeline-resource-parameters');
      await expect(summary(disclosure)).toHaveText(/时间轴变量/); await summary(disclosure).click(); await expect(disclosure).toHaveJSProperty('open', true);
      const text = category('文字'), number = category('数值');
      await field('搜索时间轴变量').fill(exposedNames.object_fontSize);
      await expect(number.locator('.timeline-public-parameter')).toHaveCount(1);
      await disclosureScope(`03-${theme}-public`, disclosure, number, inspector().locator('.timeline-editing-hint'), 'before');
      await button('清除搜索').click();
      const shared = text.locator('.timeline-public-parameter').filter({ has: field('变量名称 ' + exposedNames.object_text) });
      const sibling = text.locator('.timeline-public-parameter').filter({ has: field('变量名称 ' + exposedNames.object_color) });
      const destinations = shared.locator('details.timeline-parameter-destinations');
      await summary(destinations).click(); await expect(destinations).toHaveJSProperty('open', true); await expect(destinations.locator('li')).toHaveCount(2);
      await disclosureScope(`04-${theme}-public-nested`, destinations, destinations.locator('li').last(), sibling, 'after', shared);
      await summary(destinations).press('Space'); await expect(destinations).toHaveJSProperty('open', false);
      await expect(sibling).toBeVisible(); await expect(heading(text)).toHaveAttribute('aria-expanded', 'true');
      await summary(disclosure).press('Enter'); await expect(categories()).toHaveCount(0);
      await button('返回片段属性').click();
    });
    await check(`${theme}：根和组合属性子轨的连线、收口及非属性轨道`, async () => {
      const rootCanvas = field('时间轴画布');
      await expect(field('显示实例生命周期')).not.toBeChecked();
      const rootOwner = rootCanvas.locator(`[data-track-id="${fixture.titleTrack}"]`);
      await propertyScope(`05-${theme}-root-lanes`, rootOwner, rootCanvas.locator(`[data-property-owner][data-lane-owner="${fixture.titleTrack}"]`), rootCanvas.locator('[data-track-id]').nth(1));
      const audio = clip(ids.audio);
      await audio.scrollIntoViewIfNeeded();
      const audioBefore = await rect(audio);
      await audio.click({ position: { x: 34, y: 14 } });
      await expect(audio).toHaveAttribute('aria-pressed', 'true');
      await expect(rootCanvas.locator('[data-property-owner]')).toHaveCount(2);
      assert.ok(Math.abs((await rect(audio)).y - audioBefore.y) <= 1, '点选后鼠标下的目标片段跳动');
      await inspector().locator(':scope > header').hover();
      await expect(rootCanvas.locator('[data-property-owner]')).toHaveCount(0);
      const clipDisclosure = inspector().locator('.timeline-clip-parameters');
      await summary(clipDisclosure).click(); await field('属性来源筛选').selectOption('all'); await field('搜索片段属性').fill('音量'); await expect(categories().locator('.timeline-parameter')).toHaveCount(2);
      await field('搜索片段属性').fill('片段音量'); await expect(categories().locator('.timeline-parameter')).toHaveCount(1);
      await disclosureScope(`06-${theme}-audio-parameters`, clipDisclosure, categories().locator('.timeline-parameter').last(), inspector().locator('.timeline-audio-properties'), 'before');
      await summary(clipDisclosure).press('Space'); await expect(categories()).toHaveCount(0);
      await clip(ids.title).click({ position: { x: 34, y: 14 } });
      await expect(rootCanvas.locator('[data-property-owner]')).toHaveCount(2);
      await clip(ids.group).dblclick({ position: { x: 35, y: 14 } });
      const canvas = field('组合轨道画布'); await expect(canvas).toBeVisible();
      await button('选择片段 题字层').click(); await field('显示组合关键帧').check();
      const compositionOwner = canvas.locator(`.composition-track-row[data-instance-id="${children[0]}"]`);
      const compositionNext = canvas.locator(`.composition-track-row[data-instance-id="${children[1]}"]`);
      const compositionProperties = canvas.locator('.composition-property-row');
      await propertyScope(`07-${theme}-composition-lanes`, compositionOwner, compositionProperties, compositionNext);
      await field('显示组合关键帧').uncheck(); await expect(compositionProperties).toHaveCount(0);
      await button('返回上层').click(); await expect(rootCanvas).toBeVisible();
    });
    await check(`${theme}：发射区域和发射独立标示范围，折叠只隐藏本组属性`, async () => {
      await clip(ids.plain).click({ position: { x: 34, y: 14 } });
      const panel = inspector().getByRole('region', { name: '粒子参数', exact: true });
      const region = panel.locator('[data-particle-module="region"]'), emission = panel.locator('[data-particle-module="emission"]');
      const shape = region.getByLabel('区域形状', { exact: true }), height = region.getByLabel('区域高度 %', { exact: true });
      const lifetime = emission.getByLabel('粒子寿命 秒', { exact: true });
      await expect(region).toHaveJSProperty('open', true); await expect(emission).toHaveJSProperty('open', true);
      await expect(shape).toHaveValue('plain');
      await disclosureScope(`08-${theme}-particle-region`, region, height, summary(emission), 'after');
      await summary(region).press('Space'); await expect(region).toHaveJSProperty('open', false);
      await expect(shape).toBeHidden(); await expect(height).toBeHidden(); await expect(lifetime).toBeVisible();
      await expect(region).toHaveCSS('border-left-color', 'rgba(0, 0, 0, 0)');
      await disclosureScope(`08-${theme}-particle-emission`, emission, lifetime, summary(region), 'before');
      await summary(region).press('Enter'); await expect(region).toHaveJSProperty('open', true);
      await summary(emission).press('Space'); await expect(emission).toHaveJSProperty('open', false);
      await expect(lifetime).toBeHidden(); await expect(shape).toBeVisible(); await expect(height).toBeVisible();
      await expect(emission).toHaveCSS('border-left-color', 'rgba(0, 0, 0, 0)');
    });
  }
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  assert.equal(await fs.readFile(projectFile, 'utf8'), original); assert.deepEqual(errors, []);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
  process.exitCode = 1;
} finally {
  try {
    if (app) {
      const child = app.process(); await app.close();
      await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 10000 }).toBe(true);
    }
    await fs.mkdir(output, { recursive: true });
    const cleanup = await cleanVerificationDirectories(output, ['profile', 'project']); report.cleanup = cleanup;
    if (cleanup.errors.length) { report.status = 'failed'; process.exitCode = 1; }
  } catch (error) { report.finalizeError = String(error); report.status = 'failed'; process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(output); if (report.error) console.error(report.error);
}
