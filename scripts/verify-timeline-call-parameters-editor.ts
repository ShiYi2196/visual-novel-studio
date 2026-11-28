import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { exposePerformanceInputs, performanceInputs } from '../src/core/blueprint-authoring';
import { createProject, projectSchema, type BlueprintGraph } from '../src/core/model';
import { insertTimelineAction, performanceTimeline, timelinePath } from '../src/core/performance-timeline';
import { addProjectGraphs, projectGraphs } from '../src/core/project-resources';
import { createTimelinePreset } from '../src/core/timeline-component';
import { createVisualObject } from '../src/core/visual-object';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('仅验收当前源码构建。');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(path.resolve('.').toLowerCase(), root.toLowerCase());
const output = path.join(root, 'artifacts/timeline-studio-panels', 'parameters-' + randomUUID().slice(0, 8));
const file = path.join(output, 'project/project.vns.json'), profile = path.join(output, 'profile');
const defaults = '共享预设中的原题字', variable = '来自作品变量的晨间题字', literal = '这一次调用的夜间题字', edited = '仅第二次调用的新题字';
const project = createProject('时间轴调用参数验收');
project.variables.push({ id: 'call_text', name: '晨间题字变量', type: 'string', initial: variable, persistent: false }, { id: 'call_size', name: '标题字号变量', type: 'number', initial: 64, persistent: false });
const child = createTimelinePreset(project, '可复用题字'), owner = createTimelinePreset(project, '两处调用'); addProjectGraphs(project, child, owner);
const text = Object.assign(createVisualObject('text'), { text: defaults, name: '题字图层', fontSize: 38, duration: 3 });
const caption = insertTimelineAction(project, child, text, 0);
const expose = performanceInputs(child).find(item => item.nodeId === caption && item.pinId === 'object_text'); assert.ok(expose);
exposePerformanceInputs(child, [{ ...expose, name: '题字内容', defaultValue: defaults }]);
const pin = child.exposedInputs[0], arg = 'arg_' + pin.id;
function wire(graph: BlueprintGraph, variableId: string, type: 'string' | 'number', target: string, input: string) {
  const read = blueprintNodeDefaults('getVariable'); read.properties.variableId = variableId; read.pins[0].dataType = type;
  graph.nodes.push(read); assert.equal(connectBlueprintPins(graph, read.id, 'value', target, input), undefined);
}
wire(child, 'call_size', 'number', caption, 'object_fontSize');
const first = insertTimelineAction(project, owner, { kind: 'blueprint', blueprintId: child.id }, 0);
const second = insertTimelineAction(project, owner, { kind: 'blueprint', blueprintId: child.id, inputs: { [pin.id]: literal } }, 4);
wire(owner, 'call_text', 'string', first, arg); synchronizeBlueprintSignatures(project);

const checks: string[] = [], errors: string[] = [], exits: number[] = [];
const report: Record<string, unknown> = { status: 'running', checks, errors, exits };
let app: ElectronApplication | undefined, page!: Page;
const field = (name: string) => page.getByLabel(name, { exact: true });
const button = (name: string) => page.getByRole('button', { name, exact: true });
const clip = (id: string) => field('时间轴画布').locator(`.timeline-clip[data-node-id="${id}"]`);
const inspector = () => page.locator('[data-dock-panel="inspector"]');
const check = async (name: string, run: () => Promise<void>) => { report.phase = name; await run(); checks.push(name); console.log('通过：' + name); };
const read = async () => projectSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
const seek = async () => { const head = page.getByRole('slider', { name: '时间轴播放头', exact: true }); await head.press('Home'); await head.press('Shift+ArrowRight'); await expect(head).toHaveAttribute('aria-valuenow', '1'); };
async function stage(expected: string) {
  await expect(field('时间轴预设')).toHaveValue('graph:' + child.id); await expect(clip(caption)).toBeVisible(); await seek();
  const content = page.locator('[data-dock-panel="preview"] .preview-stage-viewport:visible [data-visual-text]:visible');
  await expect(content).toHaveText(expected); await expect(content).toHaveCSS('font-size', '64px');
}
async function enter(id: string, expected: string) {
  await clip(id).dblclick({ position: { x: 28, y: 14 } }); await stage(expected);
}
async function back() { await button('返回上层时间轴').click(); await expect(field('时间轴预设')).toHaveValue('graph:' + owner.id); }
async function caller(id: string) {
  await clip(id).click({ position: { x: 28, y: 14 } }); const section = inspector().locator('details.timeline-clip-parameters');
  await expect(section.locator(':scope > summary')).toHaveText(/变量/);
  if (await section.getAttribute('open') === null) await section.locator('summary').first().click();
  const row = section.locator(`[data-parameter-key="${arg}"]`); await expect(row).toBeVisible(); return row;
}
function comparableOwner(graph: BlueprintGraph) {
  const chain = timelinePath(graph, project); assert.equal(chain.reason, undefined);
  const waits = new Map(chain.nodes.filter(node => node.type === 'delay' && node.id !== graph.timeline?.tailNodeId).map((node, index) => [node.id, 'generated-wait-' + index]));
  const stable = (id: string) => waits.get(id) ?? id;
  const nodes = graph.nodes.map(node => ({ ...node, id: stable(node.id) })).sort((left, right) => left.id.localeCompare(right.id));
  const links = graph.links.map(link => {
    const from = graph.nodes.find(node => node.id === link.fromNodeId)?.pins.find(pin => pin.id === link.fromPinId); assert.ok(from);
    if (from.dataType !== 'exec') return link;
    const { id: generatedId, ...endpoints } = link; assert.ok(generatedId);
    return { ...endpoints, fromNodeId: stable(link.fromNodeId), toNodeId: stable(link.toNodeId) };
  }).sort((left, right) => left.fromNodeId.localeCompare(right.fromNodeId) || left.fromPinId.localeCompare(right.fromPinId) || left.toNodeId.localeCompare(right.toNodeId) || left.toPinId.localeCompare(right.toPinId));
  return { ...graph, nodes, links };
}
async function openOwner() {
  app = await launchDesktopFixture({ root, profile, projectFile: file }); page = await app.firstWindow(); page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message)); await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
  assert.equal(path.resolve(fileURLToPath(page.url())).toLowerCase(), path.join(root, 'dist/index.html').toLowerCase());
  await page.locator('[data-workspace-tab="assets"]').click(); await field('资源显示范围').selectOption('all'); await field('搜索资源和蓝图').fill(owner.name);
  await page.locator(`[data-content-key="timeline:${owner.id}"]`).dblclick(); await expect(clip(first)).toBeVisible(); await button('适合窗口').click();
}
async function closeApp() {
  if (!app) return;
  const process = app.process(); await app.close(); await expect.poll(() => process.exitCode !== null || process.signalCode !== null).toBe(true);
  assert.equal(process.exitCode, 0); exits.push(process.exitCode); app = undefined;
}

await fs.mkdir(path.dirname(file), { recursive: true });
try {
  await saveProject(file, project); const baseline = await read();
  const template = projectGraphs(baseline).find(graph => graph.id === child.id)!, originalOwner = projectGraphs(baseline).find(graph => graph.id === owner.id)!;
  await openOwner();
  await check('同一预设分别显示作品变量值和本次调用值；时间轴变量可查，蓝图接线字号只读', async () => {
    const linked = await caller(first); await expect(linked.locator('[data-source="computed"]')).toHaveText('只读 · 作品状态 · 晨间题字变量');
    await expect(linked.getByRole('button', { name: '查看蓝图连线' })).toBeVisible(); await expect(linked.getByRole('textbox')).toHaveCount(0);
    await enter(first, variable); await clip(caption).click({ position: { x: 28, y: 14 } });
    await expect(field('片段字号')).toBeDisabled();
    const lockedLabel = inspector().getByText('字号', { exact: true }); await lockedLabel.scrollIntoViewIfNeeded();
    const bounds = await lockedLabel.boundingBox(); assert.ok(bounds);
    await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, { button: 'right' });
    await expect(page.getByRole('menuitem', { name: '设为变量', exact: true })).toHaveCount(0); await page.keyboard.press('Escape');
    await inspector().getByRole('tab', { name: '变量', exact: true }).click();
    const size = inspector().locator('[data-parameter-key="fontSize"]'), title = inspector().locator('[data-parameter-key="text"]');
    await expect(title.locator('[data-source="public"]')).toContainText('时间轴变量 · 题字内容'); await expect(title.getByRole('textbox')).toHaveValue(defaults);
    const sources = field('属性来源筛选'); await expect(sources).toHaveValue('public'); await expect(size).toHaveCount(0); await title.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, '公开默认与本次调用预览.jpg'), quality: 82 });
    await sources.selectOption('computed'); await expect(title).toHaveCount(0); await size.scrollIntoViewIfNeeded();
    await expect(size.locator('[data-source="computed"]')).toHaveText('只读 · 作品状态 · 标题字号变量'); await expect(size.locator('[aria-label^="属性值 "]')).toBeDisabled();
    await page.screenshot({ path: path.join(output, '字号蓝图连线.jpg'), quality: 82 });
    await back(); await enter(second, literal); await back(); await expect(page.locator('.dirty-dot')).toHaveCount(0);
  });
  await check('只改第二处调用并保存重开，原数据连线、时序、兄弟和共享模板不变', async () => {
    const parameter = await caller(second); await expect(parameter.locator('[data-source="local"]')).toHaveText('本次调用值');
    const value = parameter.getByRole('textbox'); await expect(value).toHaveValue(literal); await value.fill(edited); await value.press('Tab');
    await button('保存工程').click(); await expect(page.locator('.dirty-dot')).toHaveCount(0);
    const saved = await read(), graphs = projectGraphs(saved), outer = graphs.find(graph => graph.id === owner.id)!;
    assert.deepEqual(graphs.find(graph => graph.id === child.id), template); assert.deepEqual(saved.variables, baseline.variables);
    const expected = structuredClone(originalOwner); expected.nodes.find(node => node.id === second)!.properties[arg] = edited;
    assert.deepEqual(comparableOwner(outer), comparableOwner(expected));
    const before = performanceTimeline(baseline, originalOwner), after = performanceTimeline(saved, outer); assert.equal(after.reason, undefined);
    assert.deepEqual(after.tracks, before.tracks); assert.deepEqual(after.clips, before.clips); assert.equal(after.until, before.until);
    const savedBytes = await fs.readFile(file); await closeApp(); await openOwner();
    await enter(first, variable); await back(); await enter(second, edited); await back();
    await field('时间轴预设').selectOption('graph:' + child.id); await stage(defaults); await expect(button('返回上层时间轴')).toHaveCount(0);
    await expect(page.locator('.dirty-dot')).toHaveCount(0); assert.deepEqual(await fs.readFile(file), savedBytes);
    report.values = { shared: defaults, variable, literal, edited, fontSize: 64 }; report.timing = { clips: after.clips, until: after.until };
  });
  assert.deepEqual(errors, []); report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); console.error(report.error); process.exitCode = 1;
  if (page) { await fs.writeFile(path.join(output, 'failure-ui.txt'), await page.locator('body').innerText().catch(() => '')).catch(() => undefined); }
} finally {
  try { await closeApp(); }
  catch (error) { report.exitError = String(error); report.status = 'failed'; process.exitCode = 1; }
  try { const cleanup = await cleanVerificationDirectories(output, ['project', 'profile']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []); }
  catch (error) { report.cleanupError = String(error); report.status = 'failed'; process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(output);
}
