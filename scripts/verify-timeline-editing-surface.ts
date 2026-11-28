import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { projectSchema, type Project, type VisualObject } from '../src/core/model';
import { rawSavedBlueprintAction } from '../src/core/blueprint-authoring';
import { projectGraphs } from '../src/core/project-resources';
import { performanceTimeline } from '../src/core/performance-timeline';
import { visualPose } from '../src/core/visual-object';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { createTimelineEditingSurfaceFixture } from './lib/timeline-editing-surface-fixture';

if (process.env.VNS_INSTALLED_EXE) throw new Error('仅验收当前工作区的源码开发版。');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(root.toLowerCase(), path.resolve('.').toLowerCase());
const output = path.join(root, 'artifacts/timeline-editing-surface', 'editor-' + randomUUID().slice(0, 8));
const file = path.join(output, 'project/project.vns.json'), profile = path.join(output, 'profile');
const checks: string[] = [], errors: string[] = [], images: Record<string, number> = {};
const report: Record<string, unknown> = { status: 'running', checks, errors, images };
let app: ElectronApplication | undefined, fixture: Awaited<ReturnType<typeof createTimelineEditingSurfaceFixture>>;
let page!: Page;
const owned: ReturnType<ElectronApplication['process']>[] = [];
const field = (name: string) => page.getByLabel(name, { exact: true });
const rootCanvas = () => field('时间轴画布');
const button = (name: string) => page.getByRole('button', { name, exact: true });
const tab = (name: string) => page.getByRole('tab', { name, exact: true });
const clip = (id: string) => page.locator(`.timeline-clip[data-node-id="${id}"]`);
const child = (id: string) => page.locator(`.composition-track-clip[data-instance-id="${id}"]`);
const box = async (locator: Locator) => { const result = await locator.boundingBox(); assert.ok(result); return result; };
const number = async (target: Locator, value: string) => { await target.fill(value); await target.press('Tab'); };
const check = async (name: string, work: () => Promise<void>) => { report.phase = name; await work(); checks.push(name); console.log('通过：' + name); };
const graph = (project: Project) => { const result = projectGraphs(project).find(item => item.id === fixture.graphId); assert.ok(result); return result; };
const rawVisual = (project: Project, id: string): VisualObject => { const value = rawSavedBlueprintAction(graph(project).nodes.find(item => item.id === id)!); assert.ok(value?.kind === 'visual'); return value; };
const variableMenu = () => page.getByRole('menu', { name: '属性操作', exact: true });
const createVariable = () => variableMenu().getByRole('menuitem', { name: '设为变量', exact: true });
function boundVariable(project: Project, nodeId: string, pinId: string) {
  const timeline = graph(project), links = timeline.links.filter(link => link.toNodeId === nodeId && link.toPinId === pinId);
  assert.equal(links.length, 1);
  const reader = timeline.nodes.find(node => node.id === links[0].fromNodeId); assert.equal(reader?.type, 'getInput');
  const input = timeline.exposedInputs.find(pin => pin.id === reader?.properties.inputId); assert.ok(input); return input;
}
async function exerciseTextClipboard(input: Locator) {
  const isolated = await page.evaluateHandle(() => {
    const commandProperty = Object.getOwnPropertyDescriptor(document, 'execCommand'), clipboardProperty = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const execute = document.execCommand.bind(document); let text = '';
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: async () => text } });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: (command: string, showUI?: boolean, value?: string) => {
      if (command === 'paste') return false;
      if (command === 'copy' || command === 'cut') {
        const editor = document.activeElement; if (!(editor instanceof HTMLInputElement)) throw new Error('文字菜单未返回输入框');
        text = editor.value.slice(editor.selectionStart!, editor.selectionEnd!); return command === 'copy' || execute('delete');
      }
      return execute(command, showUI, value);
    } });
    return { read: () => text, restore: () => {
      if (commandProperty) Object.defineProperty(document, 'execCommand', commandProperty); else Reflect.deleteProperty(document, 'execCommand');
      if (clipboardProperty) Object.defineProperty(navigator, 'clipboard', clipboardProperty); else Reflect.deleteProperty(navigator, 'clipboard');
    } };
  });
  const command = async (selection: string, label: string) => {
    await input.evaluate((field: HTMLInputElement, selection) => {
      const start = field.value.indexOf(selection); if (start < 0) throw new Error('找不到选区：' + selection);
      field.focus(); field.setSelectionRange(start, start + selection.length);
    }, selection);
    await input.press('Shift+F10'); await variableMenu().getByRole('menuitem', { name: label, exact: true }).click();
  };
  try {
    await input.fill('共用的【开场】标题'); await command('开场', '复制'); assert.equal(await isolated.evaluate(clipboard => clipboard.read()), '开场');
    await expect(input).toHaveValue('共用的【开场】标题'); await command('开场', '剪切'); await expect(input).toHaveValue('共用的【】标题');
    await command('【】', '粘贴'); await expect(input).toHaveValue('共用的开场标题'); await input.press('Tab');
  } finally { await isolated.evaluate(clipboard => clipboard.restore()); await isolated.dispose(); }
}
const read = async () => projectSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
const save = async () => { const saveButton = button('保存工程'); if (await saveButton.isEnabled()) await saveButton.click(); await expect(page.locator('.dirty-dot')).toHaveCount(0); return read(); };
const undo = () => button('撤销').click();
const dock = (name: string) => page.locator(`.performance-dock-panel[data-dock-panel="${name}"]`);
async function shot(name: string, region?: Locator) {
  for (const quality of [76, 50, 28]) {
    const options = { type: 'jpeg', quality, scale: 'css', timeout: 6000 } as const;
    const bytes = region ? await region.screenshot(options) : await page.screenshot(options);
    if (bytes.length >= 1_000_000) continue;
    await fs.writeFile(path.join(output, name + '.jpg'), bytes); images[name] = bytes.length; return;
  }
  throw new Error('截图超过 1 MB，未写入：' + name);
}
async function open() {
  app = await launchDesktopFixture({ root, profile, projectFile: file }); owned.push(app.process());
  page = await app.firstWindow(); page.setDefaultTimeout(12000); page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; if (win.isMaximized()) win.unmaximize(); win.setContentSize(1340, 900); win.webContents.setBackgroundThrottling(false); });
  await page.evaluate('globalThis.__name = value => value');
  await expect(page.locator('.project-title strong')).toHaveText(fixture.name, { timeout: 45000 });
  assert.equal(path.resolve(fileURLToPath(page.url())).toLowerCase(), path.join(root, 'dist/index.html').toLowerCase());
  await page.locator('[data-workspace-tab="assets"]').click(); await field('资源显示范围').selectOption('all'); await field('搜索资源和蓝图').fill(fixture.graphName);
  await page.locator(`[data-content-key="timeline:${fixture.graphId}"]`).dblclick(); await expect(rootCanvas()).toBeVisible();
  await field('轨道缩放').selectOption('60');
}
async function close() {
  if (!app) return;
  const current = app, process = current.process(); await current.close();
  await expect.poll(() => process.exitCode !== null || process.signalCode !== null, { timeout: 10000 }).toBe(true); app = undefined;
}
async function select(id: string, multiple = false, nested = false) {
  const item = nested ? child(id) : clip(id); await item.scrollIntoViewIfNeeded(); const bounds = await box(item);
  await item.click({ position: { x: Math.min(40, Math.floor(bounds.width / 2)), y: Math.floor(bounds.height / 2) }, modifiers: multiple ? ['Control'] : [] });
  await expect(item).toHaveAttribute('aria-pressed', 'true');
}
async function openDetails(locator: Locator) {
  if (!await locator.evaluate(element => (element as HTMLDetailsElement).open)) await locator.locator(':scope > summary').click();
  await expect(locator).toHaveJSProperty('open', true);
}
async function seekInside(id: string, offset: number) {
  const item = clip(id), ruler = field('时间标尺'); await ruler.scrollIntoViewIfNeeded();
  const bounds = await box(item), ticks = await box(ruler), zoom = Number(await rootCanvas().getAttribute('data-zoom'));
  const at = Number(await item.getAttribute('data-start')) + offset;
  await page.mouse.click(bounds.x + offset * zoom, ticks.y + ticks.height / 2);
  await expect.poll(async () => Math.abs(parseFloat(await field('当前时间').innerText()) - at)).toBeLessThan(.03);
}
const childRows = () => page.locator('.composition-track-clip').evaluateAll(elements => elements.map(element => ({ id: element.getAttribute('data-instance-id')!, at: Number(element.getAttribute('data-start')), duration: Number(element.getAttribute('data-duration')) })));

try {
  fixture = await createTimelineEditingSurfaceFixture(file); const { ids, children } = fixture; await open();
  const density = button('紧凑轨道'), row = page.locator(`.timeline-track[data-track-id="${fixture.titleTrack}"]`);
  await check('普通与紧凑轨高、短片段和所属属性轨，重排预览稳定且取消不写工程', async () => {
    await expect(page.locator('.timeline-clip[data-node-id]')).toHaveCount(6); await expect(rootCanvas()).toHaveAttribute('data-lane-density', 'standard');
    const standard = (await box(row)).height;
    for (const [id, kind] of [[ids.title, 'text'], [ids.group, 'group'], [ids.audio, 'audio'], [ids.plain, 'particles']]) await expect(clip(id)).toHaveAttribute('data-clip-kind', kind);
    await expect(clip(ids.short)).toHaveAttribute('data-clip-size', 'mark'); await expect(clip(ids.title).locator('.lane-caption')).toContainText('开场题字');
    await density.click(); await expect(rootCanvas()).toHaveAttribute('data-lane-density', 'compact'); assert.ok((await box(row)).height < standard - 5);
    await select(ids.title); const propertyRow = row.locator('xpath=following-sibling::*[1]');
    await expect(propertyRow).toHaveAttribute('data-lane-owner', fixture.titleTrack); await expect(propertyRow).toHaveAttribute('aria-label', '属性轨道 不透明度 %'); await expect(propertyRow).toContainText('开场题字');
    const lanes = rootCanvas().locator('.timeline-track[data-track-id]');
    const order = () => lanes.evaluateAll(elements => elements.map(element => element.getAttribute('data-track-id')!));
    const original = await order(); assert.equal(original[0], fixture.titleTrack);
    const grip = await box(button('拖动轨道 题字')), destination = await box(lanes.nth(1));
    const gripX = grip.x + grip.width / 2, destinationY = destination.y + destination.height / 2;
    await page.mouse.move(gripX, grip.y + grip.height / 2); await page.mouse.down(); await page.mouse.move(gripX, destinationY, { steps: 6 });
    const swapped = [original[1], original[0], ...original.slice(2)]; await expect.poll(order).toEqual(swapped);
    await page.mouse.move(gripX + 2, destinationY); await expect.poll(order).toEqual(swapped); await expect(propertyRow).toHaveAttribute('data-lane-owner', fixture.titleTrack);
    await page.keyboard.press('Escape'); await page.mouse.up(); await expect.poll(order).toEqual(original);
    await expect(page.locator('.dirty-dot')).toHaveCount(0); await shot('01-剪辑轨道-紧凑', dock('timeline'));
    await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1040, 760));
    await page.evaluate(() => { localStorage.setItem('vns:editor-theme', 'codexLight'); window.dispatchEvent(new StorageEvent('storage', { key: 'vns:editor-theme' })); });
    await expect(page.locator('html')).toHaveAttribute('data-editor-theme', 'codexLight'); await expect(density).toBeVisible();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)); await shot('01-剪辑轨道-亮色窄窗', dock('timeline'));
    await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1340, 900));
    await page.evaluate(() => { localStorage.setItem('vns:editor-theme', 'codexDark'); window.dispatchEvent(new StorageEvent('storage', { key: 'vns:editor-theme' })); });
    await select(ids.short); const before = Number(await clip(ids.short).getAttribute('data-start'));
    await clip(ids.short).press('ArrowRight'); await expect.poll(async () => Number(await clip(ids.short).getAttribute('data-start'))).toBeCloseTo(before + .1, 5);
    await undo(); await expect.poll(async () => Number(await clip(ids.short).getAttribute('data-start'))).toBe(before);
  });
  await check('音频可裁切与分割，入点连续，外侧淡化保留，剪切一次可撤销', async () => {
    await select(ids.audio); await field('时间轴吸附').uncheck(); await clip(ids.audio).hover(); const handle = await box(clip(ids.audio).locator('.timeline-resize-right'));
    const handleX = handle.x + handle.width / 2, handleY = handle.y + handle.height / 2;
    await page.mouse.move(handleX, handleY); await page.mouse.down(); await page.mouse.move(handleX - 30, handleY, { steps: 5 }); await page.mouse.up();
    await expect.poll(async () => Number(await clip(ids.audio).getAttribute('data-duration'))).toBeCloseTo(5.5, 1); await undo(); await expect(clip(ids.audio)).toHaveAttribute('data-duration', '6');
    await select(ids.audio); await seekInside(ids.audio, 3);
    const split = button('在播放头处分割'); await expect(split).toBeEnabled(); const before = graph(await save()); await split.click(); await expect(page.locator('.timeline-clip[data-node-id]')).toHaveCount(7);
    const saved = await save(), model = performanceTimeline(saved, graph(saved));
    const segments = model.clips.flatMap(clip => { const item = rawSavedBlueprintAction(graph(saved).nodes.find(node => node.id === clip.nodeId)!); return item?.kind === 'audioClip' ? [{ at: clip.at, trackId: clip.trackId, ...item }] : []; }).sort((left, right) => left.at - right.at);
    assert.equal(segments.length, 2); const [left, right] = segments; assert.equal(left.trackId, right.trackId); assert.equal(left.at, 0); assert.ok(Math.abs(right.at - 3) < .03);
    assert.equal(left.at + left.duration, right.at); assert.equal(right.at + right.duration, 6); assert.equal(left.offset + left.duration, right.offset);
    assert.equal(left.offset, .75); assert.equal(left.fadeIn, .25); assert.equal(left.fadeOut, 0); assert.equal(right.fadeIn, 0); assert.equal(right.fadeOut, .5); assert.equal(right.volume, left.volume); assert.notEqual(left.instanceId, right.instanceId);
    await undo(); await expect(page.locator('.timeline-clip[data-node-id]')).toHaveCount(6); assert.deepEqual(graph(await save()), before);
    await select(ids.title); await seekInside(ids.title, 2); await expect(split).toBeDisabled();
  });
  await check('组合继承紧凑模式；多选跨层移动保留间距，Esc 取消和一次撤销', async () => {
    await clip(ids.group).dblclick({ position: { x: 36, y: 12 } }); const canvas = field('组合轨道画布'); await expect(canvas).toHaveAttribute('data-lane-density', 'compact');
    await field('组合时间轴吸附').uncheck(); await select(children[0], false, true); await select(children[1], true, true);
    const original = await childRows(), before = graph(await save()); assert.deepEqual(original.map(item => item.id), children);
    const move = async (cancel: boolean) => {
      await child(children[0]).scrollIntoViewIfNeeded(); const primary = await box(child(children[0])), secondary = await box(child(children[1]));
      const zoom = Number(await canvas.getAttribute('data-zoom')), startX = primary.x + 38, startY = primary.y + primary.height / 2;
      await page.mouse.move(startX, startY); await page.mouse.down(); await page.mouse.move(startX + .75 * zoom, secondary.y + secondary.height / 2, { steps: 8 });
      await expect.poll(async () => (await childRows()).find(item => item.id === children[0])!.at).toBeGreaterThan(original[0].at + .5);
      if (cancel) await page.keyboard.press('Escape'); await page.mouse.up();
    };
    await move(true); await expect.poll(childRows).toEqual(original); await expect(page.locator('.composition-track-clip[aria-pressed="true"]')).toHaveCount(2); await expect(page.locator('.dirty-dot')).toHaveCount(0);
    await move(false); const moved = await childRows(); assert.deepEqual(moved.map(item => item.id), [children[2], children[0], children[1]]);
    assert.deepEqual(moved[0], original[2]); const firstDelta = moved[1].at - original[0].at, secondDelta = moved[2].at - original[1].at;
    assert.ok(Math.abs(firstDelta - .75) < .025 && Math.abs(secondDelta - firstDelta) < .0001); assert.equal(moved[1].duration, original[0].duration); assert.equal(moved[2].duration, original[1].duration);
    await shot('02-组合多选', dock('timeline')); await undo(); await expect.poll(childRows).toEqual(original); assert.deepEqual(graph(await save()), before);
    await button('返回上层').click(); await expect(rootCanvas()).toBeVisible();
  });
  await check('片段属性按名称和来源筛选，变量默认值与片段值互不覆盖', async () => {
    await select(ids.title); const baseline = graph(await save());
    const text = field('片段文字内容'); await text.click({ button: 'right' }); await expect(createVariable()).toBeVisible();
    for (const name of ['剪切', '复制', '粘贴', '全选']) await expect(variableMenu().getByRole('menuitem', { name, exact: true })).toBeVisible();
    await variableMenu().getByRole('menuitem', { name: '全选', exact: true }).click();
    await expect.poll(() => text.evaluate((input: HTMLTextAreaElement) => input.value.slice(input.selectionStart, input.selectionEnd))).toBe('山间来信');
    await expect(page.locator('.dirty-dot')).toHaveCount(0); assert.deepEqual(graph(await save()), baseline);
    await tab('变量').click(); const sources = field('属性来源筛选'); await expect(sources).toHaveValue('public');
    await expect(page.locator('[data-parameter-key]')).toHaveCount(0); await expect(dock('inspector')).toContainText('此片段还没有变量');
    await button('查看全部属性').click(); await expect(sources).toHaveValue('all');
    const search = field('搜索片段属性'); await search.fill('对象文字');
    const target = page.locator('[data-parameter-key="text"]'), value = target.getByLabel('属性值 对象文字', { exact: true }); await expect(value).toHaveValue('山间来信');
    await expect(sources.locator('option[value="local"]')).toHaveText('片段值'); await expect(sources.locator('option[value="public"]')).toHaveText('已设为变量'); await expect(sources.locator('option[value="computed"]')).toHaveText('蓝图连线');
    await expect(target.locator('[data-source="local"]')).toContainText('片段值');
    await number(value, '片段局部替换'); await expect(target.locator('[data-source="local"]')).toContainText('片段覆盖值');
    await target.getByRole('button', { name: '恢复片段原值', exact: true }).click(); await expect(value).toHaveValue('山间来信'); await expect(target.locator('[data-source="local"]')).toContainText('片段值');
    await expect(target.getByRole('button', { name: '设为时间轴变量', exact: true })).toBeVisible();
    await target.locator('.timeline-parameter-origin').click({ button: 'right' }); await createVariable().click();
    await expect(target.locator('[data-source="public"]')).toContainText('时间轴变量 · 对象文字');
    await sources.selectOption('local'); await expect(target).toHaveCount(0); await sources.selectOption('public'); await expect(value).toHaveValue('山间来信');
    await exerciseTextClipboard(value); const saved = await save(); assert.equal(boundVariable(saved, ids.title, 'object_text').defaultValue, '共用的开场标题');
    assert.equal(rawVisual(saved, ids.title).text, '山间来信'); await button('时间轴设置').click(); await openDetails(page.locator('.timeline-resource-parameters'));
    await field('搜索时间轴变量').fill('对象文字'); const exposed = page.locator('.timeline-public-parameter'); await expect(exposed).toHaveCount(1); await expect(exposed).toContainText('开场题字');
    await expect(exposed.getByLabel('变量名称 对象文字', { exact: true })).toHaveValue('对象文字'); await shot('03-时间轴变量', dock('inspector'));
    await field('搜索时间轴变量').fill('没有匹配的变量'); await expect(exposed).toHaveCount(0); await button('清除搜索').click(); await expect(exposed).toHaveCount(1);
  });
  await check('字号名称旁空白和数值框均可右键，取消不写入、绑定不重复', async () => {
    await button('返回片段属性').click(); await tab('基础').click();
    const font = field('片段字号'), label = dock('inspector').locator('.field').filter({ has: font }).locator('.field-label');
    const before = graph(await save()); await label.scrollIntoViewIfNeeded();
    const blank = await label.evaluate(element => {
      const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode()!, range = document.createRange(); range.selectNodeContents(text);
      const bounds = element.getBoundingClientRect(), glyphs = range.getBoundingClientRect();
      return { x: (glyphs.right + bounds.right) / 2 - bounds.left, y: bounds.height / 2, gap: bounds.right - glyphs.right };
    });
    assert.ok(blank.gap > 4, '需实际命中字号名称旁空白，而不是文字本身');
    await label.click({ button: 'right', position: { x: blank.x, y: blank.y } }); await expect(createVariable()).toBeVisible(); await shot('03-右键字号', dock('inspector'));
    await page.keyboard.press('Escape'); await expect(variableMenu()).toHaveCount(0); await expect(page.locator('.dirty-dot')).toHaveCount(0); assert.deepEqual(graph(await save()), before);
    await font.click({ button: 'right' }); await createVariable().click();
    const created = await save(); assert.equal(graph(created).exposedInputs.length, before.exposedInputs.length + 1);
    assert.equal(boundVariable(created, ids.title, 'object_fontSize').defaultValue, rawVisual(created, ids.title).fontSize);
    await label.click({ button: 'right' }); await expect(createVariable()).toHaveCount(0); await page.keyboard.press('Escape');
    await tab('变量').click(); await expect(field('属性来源筛选')).toHaveValue('public');
    await expect(page.locator('[data-parameter-key="fontSize"] [data-source="public"]')).toHaveText('时间轴变量 · 对象字号');
    await expect(page.locator('[data-parameter-key]')).toHaveCount(2); assert.deepEqual(graph(await save()), graph(created));
  });
  await check('右键为嵌套视觉属性创建组合变量，并保留变量命名与数值', async () => {
    await clip(ids.group).dblclick({ position: { x: 36, y: 12 } }); await expect(field('组合轨道画布')).toBeVisible();
    await select(children[0], false, true);
    await dock('inspector').getByText('字号', { exact: true }).click({ button: 'right' }); await createVariable().click();
    await tab('变量').click(); await expect(page.locator('[data-parameter-key="fontSize"] [data-source="public"]')).toHaveText('组合变量 · 对象字号');
    const nestedSaved = await save(), savedGroup = rawVisual(nestedSaved, ids.group), nestedTitle = savedGroup.children!.find(item => item.instanceId === children[0])!;
    const variable = savedGroup.parameters?.find(item => item.name === '对象字号'); assert.ok(variable); assert.equal(variable.defaultValue, nestedTitle.fontSize);
    assert.deepEqual(variable.targets, [{ instanceId: nestedTitle.instanceId, path: ['fontSize'] }]); assert.equal(graph(nestedSaved).exposedInputs.filter(pin => pin.name === '对象字号').length, 1);
    await button('返回上层').click(); await select(ids.group); await tab('变量').click();
    const groupVariable = page.locator('.visual-parameter-row').filter({ has: page.getByLabel('组合变量名称 对象字号', { exact: true }) });
    await expect(groupVariable).toHaveCount(1); await expect(groupVariable.getByLabel('属性值 对象字号', { exact: true })).toHaveValue(String(variable.defaultValue));
  });
  await check('静态水平位置可从数值框设为变量，集中改值不影响已有不透明度动画', async () => {
    await select(ids.title); await tab('基础').click(); await seekInside(ids.title, .5);
    const before = await save(), original = rawVisual(before, ids.title), input = field('水平位置 %'); await expect(input).toHaveValue('50');
    await field('不透明度 %').click({ button: 'right' }); await expect(createVariable()).toHaveCount(0); await page.keyboard.press('Escape');
    await input.click({ button: 'right' }); await createVariable().click();
    const bound = await save(), position = boundVariable(bound, ids.title, 'object_pose_x'); assert.equal(position.defaultValue, .5);
    assert.equal(graph(bound).exposedInputs.length, graph(before).exposedInputs.length + 1);
    await tab('变量').click(); const row = page.locator('[data-parameter-key="pose_x"]'), value = row.getByRole('spinbutton');
    await expect(field('属性来源筛选')).toHaveValue('public'); await expect(row.locator('[data-source="public"]')).toHaveText('时间轴变量 · ' + position.name);
    await expect(value).toHaveValue('50'); await number(value, '73'); await tab('基础').click(); await expect(input).toHaveValue('73');
    await expect(button('关键帧：水平位置 %')).toBeDisabled(); await expect(button('关键帧：不透明度 %')).toBeEnabled();
    const saved = await save(); assert.equal(boundVariable(saved, ids.title, 'object_pose_x').defaultValue, .73);
    const raw = rawVisual(saved, ids.title), resolved = performanceTimeline(saved, graph(saved)).actionsByNode.get(ids.title)?.find(action => action.kind === 'visual');
    assert.deepEqual(raw.keyframes, original.keyframes); assert.deepEqual(raw.curves, original.curves); assert.ok(resolved?.kind === 'visual');
    assert.equal(visualPose(resolved, .5).x, .73); assert.equal(visualPose(resolved, .5).opacity, visualPose(original, .5).opacity);
  });
  await check('粒子模块：发射值可撤销，按模式显示字段，曲线按通道启用', async () => {
    await select(ids.plain); await tab('粒子').click(); await expect(tab('粒子')).toHaveAttribute('aria-selected', 'true'); const panel = page.getByRole('region', { name: '粒子参数', exact: true });
    const region = panel.locator('[data-particle-module="region"]'), emission = panel.locator('[data-particle-module="emission"]');
    const shape = region.getByLabel('区域形状', { exact: true }), count = emission.getByLabel('粒子数量', { exact: true });
    await expect(shape).toHaveValue('plain'); await expect(region.getByLabel('区域宽度 %', { exact: true })).toHaveValue('100');
    const original = await count.inputValue(); await number(count, '117'); await undo(); await expect(count).toHaveValue(original); await number(count, '117');
    const lifetime = panel.locator('[data-particle-module="lifetime"]');
    await openDetails(lifetime); await field('寿命曲线属性').selectOption('size'); await field('粒子大小寿命曲线').check();
    await button('粒子大小时间轴帧 2').press('ArrowRight'); await expect(field('粒子大小帧 2 寿命比例')).toHaveValue('1');
    await field('寿命曲线属性').selectOption('speed'); await expect(field('粒子大小寿命曲线')).toHaveCount(0); await field('粒子速度寿命曲线').check();
    await openDetails(panel.locator('[data-particle-module="motion"]')); await expect(field('粒子速度')).toBeDisabled();
    await expect(lifetime).toHaveCSS('border-inline-start-style', 'solid');
    const scoped = await lifetime.evaluate(element => { const style = getComputedStyle(element); return { bottom: style.borderBottomColor, left: style.borderLeftColor, background: style.backgroundColor, fits: element.scrollWidth <= element.clientWidth + 1 }; });
    for (const color of [scoped.bottom, scoped.left, scoped.background]) assert.notEqual(color, 'rgba(0, 0, 0, 0)');
    assert.ok(scoped.fits);
    await shot('04-粒子曲线', dock('inspector'));
    const saved = await save(); assert.equal(rawVisual(saved, ids.plain).particles?.count, 117); assert.ok(rawVisual(saved, ids.plain).particles?.lifeCurves?.size?.length);
    await shape.selectOption('text'); await expect(count).toBeHidden(); await expect(emission.getByLabel('字形粒子数量', { exact: true })).toBeVisible();
    await expect(region.getByLabel('发射用文字', { exact: true })).toBeVisible(); await region.getByRole('button', { name: '字体与排版', exact: true }).click(); await expect(field('片段字号')).toBeVisible(); await tab('粒子').click();
    await shape.selectOption('image'); await expect(region.getByRole('button', { name: '浏览发射用图片', exact: true })).toContainText('字形样例'); await expect(field('发射用文字')).toHaveCount(0);
    assert.equal(rawVisual(await save(), ids.plain).glyphParticles?.assetId, 'fixture_particle_image');
    await shape.selectOption('plain'); await region.getByRole('group', { name: '确认更换区域形状', exact: true }).getByRole('button', { name: '确认切换', exact: true }).click(); await expect(count).toHaveValue('117');
    const restored = rawVisual(await save(), ids.plain); assert.equal(restored.glyphParticles, undefined); assert.ok(restored.particles?.lifeCurves?.size?.length && restored.particles?.lifeCurves?.speed?.length); await shot('04-粒子参数', dock('inspector'));
  });
  await check('受蓝图控制的字形种子只读，改发射量不烘入计算值，来源筛选准确', async () => {
    await select(ids.glyph); const seed = field('字形随机种子'); await expect(seed).toHaveValue('73'); await expect(seed).toBeDisabled();
    const region = page.locator('[data-particle-module="region"]'), shape = region.getByLabel('区域形状', { exact: true });
    await shape.selectOption('plain'); await expect(region.getByRole('alert')).toContainText('请先解除关联'); await expect(shape).toHaveValue('text');
    await number(field('字形粒子数量'), '48'); const saved = await save(); const raw = rawVisual(saved, ids.glyph); assert.equal(raw.glyphParticles?.count, 48); assert.equal(raw.glyphParticles?.seed, 13);
    assert.ok(graph(saved).links.some(link => link.fromNodeId === fixture.seedReader && link.toNodeId === ids.glyph && link.toPinId === 'object_glyphSeed'));
    await tab('变量').click(); await field('搜索片段属性').fill('字形随机种子'); await field('属性来源筛选').selectOption('computed');
    const row = page.locator('[data-parameter-key="glyphSeed"]'); await expect(row).toContainText('只读 · 常量 · 73'); await expect(row.getByLabel('属性值 字形随机种子', { exact: true })).toBeDisabled(); await expect(row.getByRole('button', { name: '设为时间轴变量' })).toHaveCount(0);
  });
  await check('粒子数量从模块内右键设为变量，变量栏改值并保留原发射器', async () => {
    await select(ids.plain); await tab('粒子').click(); const count = field('粒子数量'); await expect(count).toHaveValue('117');
    const before = await save(); await count.click({ button: 'right' }); await createVariable().click();
    await tab('变量').click(); const row = page.locator('[data-parameter-key="particleCount"]');
    await expect(page.locator('[data-parameter-key]')).toHaveCount(1); await expect(row.locator('[data-source="public"]')).toHaveText('时间轴变量 · 粒子数量');
    await expect(row.getByRole('spinbutton')).toHaveValue('117'); await number(row.getByRole('spinbutton'), '139');
    await tab('粒子').click(); await expect(count).toHaveValue('139');
    const saved = await save(); assert.equal(graph(saved).exposedInputs.length, graph(before).exposedInputs.length + 1);
    assert.equal(boundVariable(saved, ids.plain, 'object_particleCount').defaultValue, 139);
    assert.deepEqual(rawVisual(saved, ids.plain).particles, rawVisual(before, ids.plain).particles);
    const resolved = performanceTimeline(saved, graph(saved)).actionsByNode.get(ids.plain)?.find(action => action.kind === 'visual'); assert.ok(resolved?.kind === 'visual'); assert.equal(resolved.particles?.count, 139);
  });
  await check('关闭重开仍区分普通与受控粒子，保留公开值和本机轨道密度', async () => {
    const saved = await save(); await close(); await open(); await expect(rootCanvas()).toHaveAttribute('data-lane-density', 'compact');
    await select(ids.title); await expect(field('片段文字内容')).toHaveValue('共用的开场标题'); await expect(field('水平位置 %')).toHaveValue('73'); await tab('变量').click(); await field('搜索片段属性').fill('对象文字');
    const reopenedTitle = page.locator('[data-parameter-key="text"]'); await expect(reopenedTitle.getByLabel('属性值 对象文字', { exact: true })).toHaveValue('共用的开场标题');
    await expect(reopenedTitle.locator('[data-source="public"]')).toContainText('时间轴变量 · 对象文字');
    await select(ids.plain); await tab('粒子').click(); await expect(field('粒子数量')).toHaveValue('139');
    await select(ids.glyph); await tab('粒子').click(); await expect(field('字形粒子数量')).toHaveValue('48'); await expect(field('字形随机种子')).toHaveValue('73'); await expect(field('字形随机种子')).toBeDisabled();
    await tab('变量').click(); await field('搜索片段属性').fill('字形随机种子'); await field('属性来源筛选').selectOption('computed');
    await expect(page.locator('[data-parameter-key="glyphSeed"] [data-source="computed"]')).toContainText('只读 · 常量 · 73');
    await expect(page.locator('.dirty-dot')).toHaveCount(0); assert.deepEqual(graph(await read()), graph(saved)); assert.deepEqual(errors, []);
  });
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); process.exitCode = 1;
  if (app && page) { await shot('failure').catch(() => undefined); await fs.writeFile(path.join(output, 'failure-ui.txt'), await page.locator('body').innerText().catch(() => '')).catch(() => undefined); }
} finally {
  try { await close(); } catch (error) { report.closeError = String(error); report.status = 'failed'; process.exitCode = 1; }
  await fs.mkdir(output, { recursive: true }); report.exited = owned.every(child => child.exitCode !== null || child.signalCode !== null);
  if (report.exited) { const cleanup = await cleanVerificationDirectories(output, ['profile', 'project']); report.cleanup = cleanup; if (cleanup.errors.length) { report.status = 'failed'; process.exitCode = 1; } }
  else { report.status = 'failed'; process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output); if (report.error) console.error(report.error);
}
