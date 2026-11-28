import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { rawSavedBlueprintAction } from '../src/core/blueprint-authoring';
import { compositionTimeline } from '../src/core/composition-timeline';
import { projectSchema } from '../src/core/model';
import { performanceTimeline } from '../src/core/performance-timeline';
import { projectGraphs } from '../src/core/project-resources';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { createTimelineEditingSurfaceFixture } from './lib/timeline-editing-surface-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(path.resolve('.').toLowerCase(), root.toLowerCase());
assert.ok(!process.env.VNS_INSTALLED_EXE, '只验收统一构建后的开发版。');
const family = path.join(root, 'artifacts/editor-stutter-2026-11-28/timeline');
await fs.mkdir(family, { recursive: true });
assert.equal((await fs.realpath(family)).toLowerCase(), family.toLowerCase());
const output = await fs.mkdtemp(path.join(family, 'run-'));
const fixture = path.join(output, 'fixture'), profile = path.join(output, 'profile'), file = path.join(fixture, 'workload', 'project.vns.json');
const environment = { VNS_TEST_ROOT: fixture, VNS_CONTENT_ROOT: path.join(fixture, 'content'), TEMP: path.join(profile, 'temp'), TMP: path.join(profile, 'temp') };
const previousEnvironment = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
const checks: string[] = [], screenshots: string[] = [], errors: string[] = [], saves: Record<string, unknown>[] = [], gestures: Record<string, unknown>[] = [];
const report: Record<string, unknown> = { status: 'running', phase: '准备隔离工程', checks, gestures, saves, screenshots, errors };
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const describe = (error: unknown) => error instanceof Error ? error.stack ?? error.message : String(error);
let app: ElectronApplication | undefined, page!: Page, ids: Awaited<ReturnType<typeof createTimelineEditingSurfaceFixture>>;
const field = (name: string) => page.getByLabel(name, { exact: true });
const button = (name: string) => page.getByRole('button', { name, exact: true });
const dirty = () => page.locator('.dirty-dot');
const stageObject = (id: string) => page.locator(`[data-dock-panel="preview"] svg[data-visual-instance="${id}"]`);
const numberAt = async (element: Locator, attribute: string) => { const value = await element.getAttribute(attribute); assert.notEqual(value, null); return Number(value); };
const near = (element: Locator, attribute: string, value: number, tolerance = .035) => expect.poll(async () => Math.abs(await numberAt(element, attribute) - value)).toBeLessThan(tolerance);
async function shot(label: string) { const name = `${label}.png`; await page.screenshot({ path: path.join(output, name), scale: 'css' }); screenshots.push(name); }
async function snapshot(label: string) {
  const bytes = await fs.readFile(file), project = projectSchema.parse(JSON.parse(bytes.toString('utf8')));
  const graph = projectGraphs(project).find(item => item.id === ids.graphId)!;
  const visual = (id: string) => { const action = rawSavedBlueprintAction(graph.nodes.find(node => node.id === id)!); assert.ok(action?.kind === 'visual'); return action; };
  const clips = performanceTimeline(project, graph).clips.sort((first, second) => first.nodeId.localeCompare(second.nodeId));
  const group = visual(ids.ids.group), groupClip = clips.find(item => item.nodeId === ids.ids.group)!;
  const layers = compositionTimeline(project, graph, ids.ids.group, group.instanceId, groupClip).children.map(layer => ({ id: layer.object.instanceId, at: layer.at - groupClip.at, duration: layer.action.duration }));
  const sha256 = hash(bytes);
  saves.push({ label, sha256, clips, layers });
  return { sha256, project, graph, clips, layers, groupAt: groupClip.at, groupId: group.instanceId, titleId: visual(ids.ids.title).instanceId };
}
async function save(label: string) { await expect(dirty()).toHaveCount(1); await button('保存工程').click(); await expect(dirty()).toHaveCount(0); return snapshot(label); }

async function pointerPoint(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  return target.evaluate(element => {
    const canvas = element.closest<HTMLElement>('.timeline-scroll')!, view = canvas.getBoundingClientRect(), box = element.getBoundingClientRect();
    const head = canvas.classList.contains('composition-scroll') ? 200 : 130;
    const left = Math.max(view.left + canvas.clientLeft + head, box.left), right = Math.min(view.right, box.right);
    const x = left + Math.min(40, (right - left) / 2), y = (Math.max(box.top, view.top) + Math.min(box.bottom, view.bottom)) / 2;
    if (right <= left || !element.contains(document.elementFromPoint(x, y))) throw new Error('鼠标无法命中片段或裁剪手柄：' + element.outerHTML.slice(0, 160));
    return { x, y, zoom: Number(canvas.dataset.zoom), right: view.right, left: view.left + head };
  });
}
async function seek(canvas: Locator, seconds: number, nested: boolean) {
  const point = await canvas.evaluate((element, { seconds, nested }) => {
    const view = element as HTMLElement; view.scrollLeft = 0; view.scrollTop = 0;
    const bounds = view.getBoundingClientRect(), ruler = view.querySelector(nested ? '.composition-ruler-main' : '.timeline-ruler')!, rail = ruler.getBoundingClientRect();
    const x = bounds.left + view.clientLeft + (nested ? 200 : 130) + seconds * Number(view.dataset.zoom), y = (Math.max(bounds.top, rail.top) + Math.min(bounds.bottom, rail.bottom)) / 2;
    if (!ruler.contains(document.elementFromPoint(x, y))) throw new Error('鼠标无法命中预定时间标尺。');
    return { x, y };
  }, { seconds, nested });
  await page.mouse.click(point.x, point.y);
  await near(canvas.getByRole('slider', { name: nested ? '组合播放头' : '时间轴播放头', exact: true }), 'aria-valuenow', seconds, .08);
}
type Scenario = { label: string; bar: Locator; handle: Locator; attribute: string; baseline: number; stage: Locator; witness: Locator; disk: string };
async function frame(scenario: Scenario, value: number, present: boolean) {
  await near(scenario.bar, scenario.attribute, value);
  await expect(scenario.witness).toHaveCount(1);
  await expect(scenario.stage).toHaveCount(present ? 1 : 0);
}
async function drag(scenario: Scenario, delta: number, cancel: boolean) {
  const point = await pointerPoint(scenario.handle), offset = Math.round(delta * point.zoom), requested = scenario.baseline + offset / point.zoom;
  assert.ok(point.x + offset > point.left && point.x + offset < point.right - 35, '拖动路径必须位于同一轨道可见区。');
  await page.mouse.move(point.x, point.y); await page.mouse.down();
  let commit = false, measured = 0;
  try {
    await page.mouse.move(point.x + offset, point.y, { steps: 12 });
    await frame(scenario, requested, false); measured = await numberAt(scenario.bar, scenario.attribute);
    await expect(dirty()).toHaveCount(0); assert.equal(hash(await fs.readFile(file)), scenario.disk);
    if (cancel) await shot(`${scenario.label}-held`);
    commit = !cancel;
  } finally {
    try { if (!commit) await page.keyboard.press('Escape'); } finally { await page.mouse.up(); }
  }
  await frame(scenario, cancel ? scenario.baseline : measured, cancel);
  await expect(dirty()).toHaveCount(cancel ? 0 : 1);
  const disk = hash(await fs.readFile(file));
  assert.equal(disk, scenario.disk, '取消或尚未保存的操作不能写工程文件。');
  gestures.push({ scenario: scenario.label, cancel, baseline: scenario.baseline, held: measured, released: await numberAt(scenario.bar, scenario.attribute), sha256AfterRelease: disk });
  return measured;
}

try {
  await Promise.all([environment.VNS_CONTENT_ROOT, environment.TEMP].map(directory => fs.mkdir(directory, { recursive: true })));
  Object.assign(process.env, environment);
  ids = await createTimelineEditingSurfaceFixture(file);
  const initial = await snapshot('操作前');
  app = await launchDesktopFixture({ root, profile, projectFile: file, devUrl: '' });
  page = await app.firstWindow({ timeout: 60000 }); page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(describe(error)));
  await page.evaluate('globalThis.__name = value => value');
  await expect(page.locator('.project-title strong')).toHaveText(ids.name, { timeout: 45000 });
  assert.equal(path.resolve(fileURLToPath(page.url())).toLowerCase(), path.join(root, 'dist/index.html').toLowerCase());
  report.build = await page.locator('script[src], link[rel="stylesheet"]').evaluateAll(elements => elements.map(element => element.getAttribute('src') ?? element.getAttribute('href')));
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize(); window.setContentSize(1500, 940); window.webContents.setBackgroundThrottling(false); window.show(); window.focus(); });
  await page.locator('[data-workspace-tab="assets"]').click(); await field('资源显示范围').selectOption('all'); await field('搜索资源和蓝图').fill(ids.graphName);
  await page.locator(`[data-content-key="timeline:${ids.graphId}"]`).dblclick();
  const canvas = field('时间轴画布'), groupBar = canvas.locator(`.timeline-clip[data-node-id="${ids.ids.group}"]`);
  await expect(canvas).toBeVisible(); await field('轨道缩放').selectOption('60'); await field('时间轴吸附').uncheck();
  const groupPoint = await pointerPoint(groupBar); await page.mouse.click(groupPoint.x, groupPoint.y); await expect(groupBar).toHaveAttribute('aria-pressed', 'true');
  const top: Scenario = { label: '01-root', bar: groupBar, handle: groupBar, attribute: 'data-start', baseline: initial.groupAt, stage: stageObject(initial.groupId), witness: stageObject(initial.titleId), disk: initial.sha256 };
  await seek(canvas, .6, false); await frame(top, initial.groupAt, true);
  report.phase = '顶层片段：按住预览、Esc 取消';
  await drag(top, 1, true); await expect(button('撤销')).toBeDisabled(); checks.push(String(report.phase));
  report.phase = '顶层片段：一次提交、一次撤销、重做后保存';
  const moved = await drag(top, 1.5, false);
  await button('撤销').click(); await frame(top, top.baseline, true); await expect(dirty()).toHaveCount(0);
  await button('重做').click(); await frame(top, moved, false);
  const savedMove = await save('顶层重做后保存');
  assert.deepEqual(savedMove.clips, initial.clips.map(clip => clip.nodeId === ids.ids.group ? { ...clip, at: moved } : clip));
  assert.deepEqual(savedMove.layers, initial.layers); assert.notEqual(savedMove.sha256, initial.sha256); checks.push(String(report.phase));

  const enter = await pointerPoint(groupBar); await page.mouse.dblclick(enter.x, enter.y);
  await expect(field('组合剪辑工作区')).toHaveAttribute('data-group-id', initial.groupId);
  const nested = field('组合轨道画布'), childId = ids.children[0], childBar = nested.locator(`.composition-track-clip[data-instance-id="${childId}"]`);
  await field('组合时间轴吸附').uncheck();
  const childPoint = await pointerPoint(childBar); await page.mouse.click(childPoint.x, childPoint.y); await expect(childBar).toHaveAttribute('aria-pressed', 'true');
  const child: Scenario = { label: '02-child', bar: childBar, handle: childBar.locator('[data-trim="end"]'), attribute: 'data-duration', baseline: initial.layers.find(layer => layer.id === childId)!.duration, stage: stageObject(childId), witness: stageObject(ids.children[2]), disk: savedMove.sha256 };
  await seek(nested, 3.1, true); await frame(child, child.baseline, true);
  report.phase = '组合裁剪：按住预览、Esc 恢复旧时长和舞台';
  await drag(child, -.75, true); checks.push(String(report.phase));
  report.phase = '组合裁剪：提交保存、一次撤销后保存并复核';
  const shortened = await drag(child, -1, false), savedTrim = await save('组合裁剪后保存');
  assert.deepEqual(savedTrim.clips, savedMove.clips);
  assert.deepEqual(savedTrim.layers, savedMove.layers.map(layer => layer.id === childId ? { ...layer, duration: shortened } : layer));
  assert.notEqual(savedTrim.sha256, savedMove.sha256);
  await button('撤销').click(); await frame(child, child.baseline, true);
  const restored = await save('组合一次撤销后保存');
  assert.deepEqual(restored.graph, savedMove.graph); assert.deepEqual(restored.project.nodes, initial.project.nodes); assert.deepEqual(restored.project.ui, initial.project.ui);
  await shot('03-restored'); checks.push(String(report.phase));
} catch (error) {
  errors.push(describe(error));
  if (page && !page.isClosed()) await shot('failure').catch(reason => errors.push(describe(reason)));
} finally {
  const child = app?.process(), exited = () => !child || child.exitCode !== null || child.signalCode !== null;
  if (app && child) {
    let normalClose = false;
    try {
      assert.ok(!exited(), '验收窗口在正常关闭前已经退出。');
      await app.evaluate(({ BrowserWindow }) => { setImmediate(() => BrowserWindow.getAllWindows().forEach(window => window.close())); });
      await expect.poll(exited, { timeout: 15000 }).toBe(true);
      normalClose = child.exitCode === 0 && child.signalCode === null; assert.ok(normalClose, '独立 Electron 未正常退出 0。');
    } catch (error) { errors.push(describe(error)); if (!exited()) await app.close().catch(reason => errors.push(describe(reason))); }
    report.process = { pid: child.pid, normalClose, exitCode: child.exitCode, signal: child.signalCode };
  }
  for (const [key, value] of Object.entries(previousEnvironment)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  try { assert.ok(exited(), '隔离进程仍在，保留现场。'); const cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []); }
  catch (error) { errors.push(describe(error)); }
  report.status = errors.length ? 'failed' : 'passed';
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`${report.status}: ${path.join(output, 'report.json')}`);
  if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
}
