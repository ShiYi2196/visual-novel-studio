import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { projectSchema, type BlueprintGraph, type Project } from '../src/core/model';
import { latestProjectFormat } from '../src/core/project-format';
import { createUiEventGraph } from '../src/core/ui-logic';
import { validateProject } from '../src/core/validate';
import { loadProject } from '../src/desktop/project-store';
import { captureAuthorUiPage, closeAuthorUiElectron, createAuthorUiRun, launchAuthorUiElectron, readyAuthorUiWindow, saveAuthorUiFixture,
  type AuthorUiFixture, type AuthorUiProcess, type AuthorUiShot, type AuthorUiTheme } from './lib/author-ui-desktop-fixture';
import { fitBlueprintCanvas, setBlueprintOption } from './lib/blueprint-canvas';
import { assertPopoverItemsReachable } from './lib/popover-acceptance';
import { expectWorkbenchSaved, workbenchSaveState } from './lib/ui-design-controls';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const pageId = 'wire_insert_page', ordinaryId = 'wire_insert_graph', eventsId = 'wire_insert_events';
const canvas = (page: Page) => page.locator('[aria-label="蓝图节点画布"]:visible');
const graphOf = (project: Project, id: string) => {
  const graph = project.blueprints.find(item => item.id === id);
  assert.ok(graph, `缺少隔离蓝图：${id}`); return graph;
};

function checked(project: Project) {
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return parsed;
}

async function readSavedProject(fixture: AuthorUiFixture) {
  const session = await loadProject(fixture.projectFile, fixture.project.id, null);
  assert.equal(session.recovered, false, '验收必须读取隔离工程的主文件，不能使用恢复稿或备份。');
  return checked(session.project);
}

function prepare({ project }: AuthorUiFixture) {
  project.schemaVersion = latestProjectFormat;
  const ordinary = createBlueprintGraph('function', '执行线中间加一步'); ordinary.id = ordinaryId;
  project.blueprints.push(ordinary);
  project.ui.customPages.push({ id: pageId, name: '插入节点验收页', modal: false, components: [] });
  const events = createUiEventGraph(project, pageId, '插入节点验收页'); events.id = eventsId;
  for (const graph of [ordinary, events]) {
    const distance = graph === ordinary ? 720 : 370;
    const entry = graph.nodes[0]; Object.assign(entry, { x: 0, y: 0 });
    const delay = { ...blueprintNodeDefaults('delay'), name: '原有等待', x: distance, y: 0 };
    const finish = { ...blueprintNodeDefaults('return'), x: distance + 410, y: 0 };
    const seconds = { ...blueprintNodeDefaults('literal'), name: '等待秒数', x: 0, y: 360 };
    seconds.properties.value = 2; seconds.pins[0].dataType = 'number';
    graph.nodes.push(delay, finish, seconds);
    assert.equal(connectBlueprintPins(graph, entry.id, 'exec', delay.id, 'exec_in'), undefined);
    assert.equal(connectBlueprintPins(graph, delay.id, 'exec_out', finish.id, 'exec_in'), undefined);
    assert.equal(connectBlueprintPins(graph, seconds.id, 'value', delay.id, 'seconds'), undefined);
  }
  synchronizeBlueprintSignatures(project); ensureAssetAssignments(project);
  return checked(project);
}

async function openGraph(page: Page, id: string) {
  if (id === eventsId) {
    await page.locator('[data-workspace-tab="ui"]').click();
    await page.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '事件图', exact: true }).click();
    await page.getByLabel('事件图页面', { exact: true }).selectOption(pageId);
  } else {
    await page.locator('[data-workspace-tab="blueprint"]').click();
    await page.getByLabel('蓝图资源', { exact: true }).selectOption('graph:' + id);
  }
  await expect(canvas(page)).toHaveAttribute('data-graph-id', id);
  await fitBlueprintCanvas(page);
}

async function clickWire(page: Page, id: string, button: 'left' | 'right' = 'left') {
  const edge = canvas(page).locator(`.react-flow__edge[data-id="${id}"]`);
  const point = await edge.locator('.react-flow__edge-path').evaluate(element => {
    const curve = element as SVGPathElement, matrix = curve.getScreenCTM();
    if (!matrix) throw new Error('连线尚未绘制。');
    for (const fraction of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      const local = curve.getPointAtLength(curve.getTotalLength() * fraction);
      const position = new DOMPoint(local.x, local.y).matrixTransform(matrix);
      if (document.elementFromPoint(position.x, position.y)?.closest('.react-flow__edge') === curve.closest('.react-flow__edge')) return { x: position.x, y: position.y };
    }
    throw new Error('连线被遮挡，无法实际点击。');
  });
  await page.mouse.click(point.x, point.y, { button });
  await expect(edge).toHaveClass(/selected/);
}

const renderedIds = (locator: Locator) => locator.evaluateAll(elements => elements.map(element => element.getAttribute('data-id')).sort());

async function expectCanvas(page: Page, graph: BlueprintGraph) {
  const elements = canvas(page);
  await expect.poll(() => renderedIds(elements.locator('.react-flow__node'))).toEqual(graph.nodes.map(node => node.id).sort());
  await expect.poll(() => renderedIds(elements.locator('.react-flow__edge'))).toEqual(graph.links.map(link => link.id).sort());
}

async function verifyInsertion(page: Page, fixture: AuthorUiFixture, shot: AuthorUiShot, original: BlueprintGraph, screenshot: string) {
  const flow = canvas(page), edges = flow.locator('.react-flow__edge');
  await expect(flow.locator('.react-flow__node')).toHaveCount(original.nodes.length + 1);
  await expect(edges).toHaveCount(original.links.length + 1);
  await expect(flow.locator('.react-flow__edge.selected')).toHaveCount(0);
  const selected = flow.locator('.react-flow__node.selected'); await expect(selected).toHaveCount(1);
  const insertedId = await selected.getAttribute('data-id'); assert.ok(insertedId && !original.nodes.some(node => node.id === insertedId));
  const edgeIds = await renderedIds(edges);
  const outgoingId = edgeIds.find(id => !original.links.some(link => link.id === id));
  assert.ok(outgoingId, '缺少新出线。');
  assert.deepEqual(edgeIds, [...original.links.map(link => link.id), outgoingId].sort());
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
  await fitBlueprintCanvas(page);
  assert.ok(await selected.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return [...element.closest('.react-flow')!.querySelectorAll('.react-flow__node')].every(other => {
      const box = other.getBoundingClientRect();
      return other === element || rect.left >= box.right || rect.right <= box.left || rect.top >= box.bottom || rect.bottom <= box.top;
    });
  }), '插入节点与原节点重叠。');
  await shot(screenshot);
  await flow.focus(); await page.keyboard.press('Control+z');
  await expectCanvas(page, original); await expectWorkbenchSaved(page);
  await page.keyboard.press('Control+y');
  await expect(flow.locator(`.react-flow__node[data-id="${insertedId}"]`)).toBeVisible();
  await expect.poll(() => renderedIds(edges)).toEqual(edgeIds);
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
  await page.keyboard.press('Control+s'); await expectWorkbenchSaved(page, 30_000);
  const saved = await readSavedProject(fixture), graph = graphOf(saved, original.id);
  assert.deepEqual(graph.nodes.filter(node => node.id !== insertedId), original.nodes);
  assert.equal(new Set(graph.links.map(item => item.id)).size, graph.links.length);
  assert.deepEqual(saved.blueprints.filter(item => item.id !== original.id), fixture.project.blueprints.filter(item => item.id !== original.id));
  await expectCanvas(page, graph);
  return { saved, graph, insertedId, outgoingId };
}

async function exercise(page: Page, fixture: AuthorUiFixture, shot: AuthorUiShot, id: string) {
  const original = graphOf(fixture.project, id), events = id === eventsId, label = events ? '浅色-事件图' : '深色-普通蓝图';
  const [wire, following, data] = original.links;
  await openGraph(page, id); await expectCanvas(page, original);
  await setBlueprintOption(page, '自动接线', false);
  if (events) await setBlueprintOption(page, '仅当前环境可用', false);
  const flow = canvas(page), selection = page.getByRole('group', { name: '所选连线操作' });
  const insert = selection.getByRole('button', { name: '插入节点', exact: true });
  const menu = flow.getByRole('dialog', { name: '在执行线上插入节点' });
  const search = menu.getByRole('textbox', { name: '搜索要添加的节点' });
  const dataMenu = flow.getByRole('dialog', { name: '在数据线上插入节点', exact: true });
  const dataSearch = dataMenu.getByRole('textbox', { name: '搜索要添加的节点', exact: true });
  const dataItems = dataMenu.locator('button[data-node-picker-item]'), round = dataMenu.locator('[data-node-picker-item="round"]');
  const beforeCancel = await readSavedProject(fixture);
  await clickWire(page, data.id, 'right');
  await expect(selection).toBeVisible(); await expect(insert).toBeEnabled(); await expect(menu).toHaveCount(0);
  await expect(dataSearch).toBeFocused(); await expect(dataSearch).toHaveValue('');
  await expect(dataMenu.getByRole('button', { name: '粘贴蓝图片段' })).toHaveCount(0);
  await expect(round).toBeEnabled(); await expect(round.getByText('取整（Round）', { exact: true })).toBeVisible();
  for (const type of ['new_timeline_component', 'event', 'delay', 'not', 'branch', 'inRange', 'literal', 'return']) {
    await expect(dataMenu.locator(`[data-node-picker-item="${type}"]`)).toHaveCount(0);
  }
  await assertPopoverItemsReachable(dataMenu, [dataItems.first(), dataItems.last(), dataItems.first()]);
  await shot(label + '-数据线可插入节点');
  await dataSearch.fill('除法');
  await expect(dataMenu.locator('[data-node-picker-item="math_divide"]')).toHaveAttribute('data-active', 'true');
  await dataSearch.fill('等待'); await expect(dataSearch).toHaveValue('等待');
  await expect(round).toHaveCount(0); await expect(dataMenu.locator('[data-node-picker-item="delay"]')).toHaveCount(0);
  await dataSearch.press('Escape'); await expect(dataMenu).toHaveCount(0); await expect(flow).toBeFocused();
  await expectCanvas(page, original); await expectWorkbenchSaved(page);
  assert.deepEqual(await readSavedProject(fixture), beforeCancel, '取消数据线插入不应改变工程。');

  await page.keyboard.down('Control');
  try { await clickWire(page, following.id); } finally { await page.keyboard.up('Control'); }
  await expect(flow.locator('.react-flow__edge.selected')).toHaveCount(2); await expect(insert).toHaveCount(0);
  await clickWire(page, wire.id); await expect(flow).toBeFocused();
  await expect(insert).toBeEnabled(); await shot(label + '-选中执行线');
  await insert.click(); await expect(search).toBeFocused();
  await expect(menu.getByRole('button', { name: '粘贴蓝图片段' })).toHaveCount(0);
  for (const type of ['new_timeline_component', 'event', 'literal', 'branch', 'sequence', 'gate', 'return', 'startGame', 'callFunction', ...(events ? ['startDialogue'] : [])]) {
    await expect(menu.locator(`[data-node-picker-item="${type}"]`)).toHaveCount(0);
  }
  const items = menu.locator('button[data-node-picker-item]');
  await assertPopoverItemsReachable(menu, [items.first(), items.last(), items.first()]);
  await shot(label + '-可插入节点');
  await search.fill('条件分支'); await expect(menu.locator('[data-node-picker-item="branch"]')).toHaveCount(0);
  await search.press('Escape'); await expect(menu).toHaveCount(0); await expect(flow).toBeFocused();
  await expectCanvas(page, original); await expectWorkbenchSaved(page);
  if (events) await clickWire(page, wire.id, 'right');
  else await page.keyboard.press('Space');
  await expect(search).toBeFocused(); await search.fill('等待');
  const delay = menu.locator('[data-node-picker-item="delay"]');
  await expect(delay).toBeEnabled();
  if (events) await delay.click();
  else { await expect(delay).toHaveAttribute('data-active', 'true'); await search.press('Enter'); }
  await expect(menu).toHaveCount(0);
  const { saved, graph, insertedId, outgoingId } = await verifyInsertion(page, fixture, shot, original, label + '-插入后');
  const inserted = graph.nodes.find(node => node.id === insertedId);
  assert.equal(inserted?.type, 'delay');
  assert.deepEqual(graph.links, [
    { ...wire, toNodeId: insertedId, toPinId: 'exec_in' },
    { ...wire, id: outgoingId, fromNodeId: insertedId, fromPinId: 'exec_out' }, following, data,
  ]);
  fixture.project = saved;

  await fitBlueprintCanvas(page); await clickWire(page, data.id);
  await expect(flow).toBeFocused(); await expect(flow.locator('.react-flow__edge.selected')).toHaveCount(1);
  await expect(insert).toBeEnabled(); await insert.click();
  await expect(dataSearch).toBeFocused(); await expect(dataSearch).toHaveValue(''); await expect(round).toBeEnabled();
  await dataSearch.press('Escape'); await expect(dataMenu).toHaveCount(0); await expect(flow).toBeFocused();
  await expectCanvas(page, graph); await expectWorkbenchSaved(page);
  await page.keyboard.press('Space'); await expect(dataSearch).toBeFocused();
  await dataSearch.fill('取整'); await expect(dataSearch).toHaveValue('取整');
  await expect(dataItems).toHaveCount(1);
  await expect(round).toBeEnabled(); await expect(round).toHaveAttribute('data-active', 'true');
  if (events) await round.click();
  else await dataSearch.press('Enter');
  await expect(dataMenu).toHaveCount(0);
  const result = await verifyInsertion(page, fixture, shot, graph, label + '-数据线插入后');
  assert.equal(result.graph.nodes.find(node => node.id === result.insertedId)?.type, 'round');
  assert.deepEqual(result.graph.links, [
    ...graph.links.filter(link => link.id !== data.id),
    { ...data, toNodeId: result.insertedId, toPinId: 'value' },
    { ...data, id: result.outgoingId, fromNodeId: result.insertedId, fromPinId: 'result' },
  ]);
  fixture.project = result.saved;
  console.log(`通过：${label}，执行线与数据线的过滤、取消、插入、避让、撤销、重做和保存读盘。`);
}

assert.deepEqual(process.argv.slice(2), []);
assert.ok(!process.env.VNS_INSTALLED_EXE && !process.env.VNS_DEV_URL, '只验收本仓库的开发构建。');
const output = await createAuthorUiRun(root), scratch = path.join(output, 'scratch');
const environment = new Map<string, string | undefined>();
const records: AuthorUiProcess[] = [];
const errors: string[] = [];
async function run(fixture: AuthorUiFixture, theme: AuthorUiTheme) {
  const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
  const display = { width: 1440, height: 900, scale: 1, theme };
  let app: ElectronApplication | undefined;
  try {
    records.push(record);
    app = await launchAuthorUiElectron(root, fixture, display, record);
    app.context().on('weberror', event => errors.push(event.error().message));
    const page = await app.firstWindow({ timeout: 30_000 });
    await readyAuthorUiWindow(app, page, root, fixture, display, record);
    const shot = async (name: string) => {
      const capture = await captureAuthorUiPage(app!, page, page, root, fixture);
      await fs.writeFile(path.join(output, name + '.png'), capture.png, { flag: 'wx' });
    };
    if (theme === 'codexLight') {
      await openGraph(page, ordinaryId); await expectCanvas(page, graphOf(fixture.project, ordinaryId));
    }
    await exercise(page, fixture, shot, theme === 'codexDark' ? ordinaryId : eventsId);
    assert.deepEqual(errors, []);
  } finally {
    if (app) await closeAuthorUiElectron(app, record);
  }
}

try {
  for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) {
    environment.set(key, process.env[key]);
    const directory = path.join(scratch, key);
    await fs.mkdir(directory, { recursive: true }); process.env[key] = directory;
  }
  const fixture = await saveAuthorUiFixture(scratch, '蓝图连线插入', prepare);
  await run(fixture, 'codexDark'); await run(fixture, 'codexLight');
  assert.deepEqual(errors, []);
} finally {
  for (const [key, value] of environment) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
  assert.ok(records.every(record => record.pid === undefined || record.closeObserved), '尚未确认隔离进程退出，保留本轮临时目录：' + scratch);
  assert.equal(path.relative(output, await fs.realpath(output)), '', '本轮验收目录发生变化，拒绝清理。');
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  assert.deepEqual(cleanup.errors, []);
  console.log('请目检深浅主题截图：' + output);
}
