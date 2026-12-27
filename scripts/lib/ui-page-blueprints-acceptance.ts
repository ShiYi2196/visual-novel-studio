import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { z } from 'zod';
import { createBlueprintGraph } from '../../src/core/blueprint';
import { uiPageContentKey } from '../../src/core/content-browser';
import { createProject, type CustomUiPage, type Project, type UiAnimationClip, type UiComponent } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { projectGraphs } from '../../src/core/project-resources';
import { addUiAnimationTrack, createUiAnimationClip } from '../../src/core/ui-animation-clips';
import { uiPageAssetDocumentSchema, uiPageAssetOrderSchema } from '../../src/core/ui-page-asset-document';
import { builtinUiPages } from '../../src/core/ui-page-catalog';
import { createUiEventGraph, ensureUiClickEvent } from '../../src/core/ui-logic';
import { MAX_PROJECT_BYTES } from '../../src/desktop/project-disk-revision';
import { fitBlueprintCanvas } from './blueprint-canvas';
import { readPlain, serialized, sha256 } from './game-template-files';
import type { DesktopAcceptanceContext, DesktopAcceptanceFixture, DesktopAcceptanceModule } from './modular-desktop-context';
import { workbenchSaveState } from './ui-design-controls';
import { copyUiPageBlueprintDisk } from './ui-page-blueprints-disk-handoff';
import { indexedProjectDocuments } from '../../src/desktop/ui-page-asset-store';
import { link, node, stationButton } from './page-blueprint-fixtures';

const weather = { id: 'qa_weather_observatory', name: '海雾气象台', text: '海雾标牌 · 等待测量', measured: '海雾标牌 · 测量完成', clip: '海风横移', background: '#172f44', color: '#a85736' };
const estuary = { id: 'qa_estuary_observatory', name: '河口观测室', text: '河口标牌 · 等待测量', measured: '河口标牌 · 测量完成', clip: '潮汐横移', background: '#1f373b', color: '#368578' };
const storyText = '观测员正在整理两座观测站的记录。';
const revisedClip = '海风横移 · 副本复核';
const sharedName = '通用观测工具';
type PageView = 'design' | 'events';
const tabs: Record<PageView, string> = { design: '设计', events: '事件图' };
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const label = (scope: Page | Locator, name: string) => scope.getByLabel(name, { exact: true });
const card = (scope: Locator, id: string) => scope.locator(`[data-content-key="${uiPageContentKey(id)}"]`);
const shelf = (page: Page) => page.getByRole('region', { name: '动画时间轴', exact: true });

function fixture({ name }: DesktopAcceptanceFixture): Project {
  const project = createProject(name);
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  const passage = project.nodes.find(item => item.kind === 'passage');
  assert.ok(passage);
  passage.lines[0].text = storyText;
  project.blueprints.push(createBlueprintGraph('function', sharedName));
  project.ui.pageInterfaces = {};
  project.ui.pageVariables = {};
  for (const specification of [weather, estuary]) {
    const { id, name, text, measured, color, background } = specification;
    const page: CustomUiPage = { id, name, modal: true, background, components: [] };
    project.ui.customPages.push(page);
    const { root, caption, receiver } = stationButton(page, id + '_button', text, .17, .39, color);
    root.name = '观测标牌';
    caption.name = '观测状态文字';
    project.ui.pageInterfaces[id] = { version: 1, inputs: [{ id: id + '_unit', name: '观测单位', direction: 'input', dataType: 'string', required: false, defaultValue: '米每秒' }], outputs: [] };
    project.ui.pageVariables[id] = [{ id: id + '_count', name: '初始观测次数', type: 'number', initial: 7 }];
    const animation = createUiAnimationClip(project, id);
    animation.name = specification.clip;
    animation.duration = .55;
    addUiAnimationTrack(animation, root, 'x').keys[1].value = .52;
    const graph = createUiEventGraph(project, id, id === weather.id ? '海风测量' : '潮汐测量');
    const click = ensureUiClickEvent(project, graph, receiver.id, id);
    click.x = 72; click.y = 210;
    const play = node(graph, 'playUiAnimation', { animationId: animation.id });
    play.x = 370; play.y = 210;
    const change = node(graph, 'setUiProperty', { componentId: caption.id, property: 'text', value: measured, writeMode: 'override' });
    change.x = 680; change.y = 210;
    link(project, graph, click, 'exec', play);
    link(project, graph, play, 'exec_out', change);
  }
  requireProjectFormat(project, pageAndBindingFormat(project));
  return project;
}

function pageData(project: Project, id: string) {
  const page = project.ui.customPages.find(item => item.id === id);
  const graphs = projectGraphs(project).filter(item => item.uiPageId === id), clips = (project.ui.animations ?? []).filter(item => item.pageId === id);
  assert.ok(page, `缺少自定义页面 ${id}`);
  assert.equal(graphs.length, 1, `${id} 应当有唯一事件图`);
  assert.equal(clips.length, 1, `${id} 应当有唯一页面动画`);
  const graph = graphs[0], clip = clips[0];
  const root = page.components.find(item => item.objectRoot), caption = page.components.find(item => item.kind === 'text'), receiver = page.components.find(item => item.kind === 'button');
  const click = graph.nodes.find(item => item.type === 'eventClick'), play = graph.nodes.find(item => item.type === 'playUiAnimation'), change = graph.nodes.find(item => item.type === 'setUiProperty');
  const contract = project.ui.pageInterfaces?.[id], state = project.ui.pageVariables?.[id];
  assert.ok(root && caption && receiver && click && play && change && contract && state);
  assert.equal(caption.objectId, root.id);
  assert.equal(receiver.objectId, root.id);
  assert.equal(click.properties.componentId, receiver.id);
  assert.equal(play.properties.animationId, clip.id);
  assert.equal(change.properties.componentId, caption.id);
  assert.equal(clip.tracks.length, 1);
  assert.equal(clip.tracks[0].componentId, root.id);
  assert.deepEqual(graph.links.map(edge => [edge.fromNodeId, edge.fromPinId, edge.toNodeId, edge.toPinId]), [
    [click.id, 'exec', play.id, 'exec_in'], [play.id, 'exec_out', change.id, 'exec_in'],
  ]);
  return { page, graph, clip, root, caption, receiver, click, play, change, contract, state };
}
type PageData = ReturnType<typeof pageData>;

const withoutIdentity = <Value extends { id: string }>(value: Value) => {
  const { id: _id, ...body } = value;
  return body;
};

function assertCopy(source: PageData, copy: PageData) {
  assert.notEqual(copy.page.id, source.page.id);
  assert.notEqual(copy.page.name, source.page.name);
  assert.equal(copy.page.background, source.page.background);
  assert.equal(copy.page.components.length, source.page.components.length);
  assert.equal(copy.caption.text, source.caption.text);
  assert.equal(copy.change.properties.value, source.change.properties.value);
  assert.equal(copy.clip.name, source.clip.name);
  assert.equal(copy.clip.duration, source.clip.duration);
  assert.deepEqual(copy.clip.tracks[0].keys.map(withoutIdentity), source.clip.tracks[0].keys.map(withoutIdentity));
  assert.deepEqual(copy.contract, source.contract, '页面输入 ID 是调用方契约，在新页面作用域内应保留。');
  assert.deepEqual(copy.state.map(withoutIdentity), source.state.map(withoutIdentity));
  const identities = (data: PageData) => [data.page.id, ...data.page.components.map(item => item.id), data.graph.id,
    ...data.graph.nodes.map(item => item.id), ...data.graph.links.map(item => item.id), ...data.state.map(item => item.id),
    data.clip.id, ...data.clip.tracks.flatMap(track => [track.id, ...track.keys.map(item => item.id)])];
  const previous = new Set(identities(source));
  const copied = identities(copy);
  assert.equal(copied.length, previous.size);
  assert.equal(new Set(copied).size, copied.length);
  assert.ok(copied.every(id => !previous.has(id)), '复制必须更新对象、图、节点、连线、页面状态和动画标识，不能误用源页的资源。');
}

const fileEntry = z.object({ id: z.string(), file: z.string(), bytes: z.number().int().positive().max(MAX_PROJECT_BYTES), sha256: z.string().regex(/^[a-f0-9]{64}$/u) });
const diskPage = uiPageAssetDocumentSchema.extend({ kind: z.literal('vns-ui-blueprint'), version: z.literal(1) });
const diskIndex = z.object({
  schemaVersion: z.literal(27), pageBlueprintStorageVersion: z.literal(2), id: z.string(), name: z.string(), version: z.string(),
  pageBlueprints: z.strictObject({ contentVersion: z.number().int(), pages: z.array(fileEntry).min(1).max(128), order: uiPageAssetOrderSchema }),
  resourceAssets: z.object({ entries: z.array(z.object({ key: z.string(), file: z.string(), bytes: z.number().positive(), sha256: z.string() })) }),
  ui: z.object({ customPages: z.array(z.never()), animations: z.array(z.object({ pageId: z.string() })).optional(),
    pageInterfaces: z.record(z.string(), z.unknown()).optional(), pageVariables: z.record(z.string(), z.unknown()).optional() }),
  blueprints: z.array(z.object({ id: z.string(), name: z.string() })),
});

async function inspectDisk(context: DesktopAcceptanceContext, project: Project) {
  const directory = path.dirname(context.projectFile), file = path.basename(context.projectFile);
  const bytes = await readPlain(directory, file, MAX_PROJECT_BYTES), raw = bytes.toString('utf8');
  const decodedIndex: unknown = JSON.parse(raw), index = diskIndex.parse(decodedIndex);
  assert.ok(indexedProjectDocuments(decodedIndex, bytes.length).reduce((total, { entry }) => total + entry.bytes, bytes.length) <= MAX_PROJECT_BYTES);
  assert.deepEqual([index.id, index.name, index.version], [project.id, project.name, project.version]);
  assert.equal(index.pageBlueprints.contentVersion, project.schemaVersion);
  assert.deepEqual(index.blueprints, [], '共享蓝图正文独立保存。');
  const sharedEntry = index.resourceAssets.entries.find(entry => entry.key === `blueprint:${project.blueprints.find(graph => graph.name === sharedName)?.id}`);
  assert.ok(sharedEntry);
  const sharedBody = await readPlain(directory, sharedEntry.file, sharedEntry.bytes);
  assert.equal(sha256(sharedBody), sharedEntry.sha256);
  assert.equal(JSON.parse(sharedBody.toString('utf8')).data.name, sharedName);
  assert.ok(raw.includes(storyText), '非页面的剧本正文仍应在主索引内。');
  const builtin = Object.keys(builtinUiPages).map(slot => `ui:${slot}`);
  const pageIds = [...builtin, ...project.ui.customPages.map(page => page.id)];
  assert.deepEqual(index.pageBlueprints.order.pageIds, pageIds);
  assert.deepEqual(index.pageBlueprints.pages.map(item => item.id).sort(), [...pageIds].sort(), '当前发布版本中每页必须恰有一个正文。');
  assert.equal(new Set(index.pageBlueprints.pages.map(item => item.file)).size, pageIds.length);
  assert.deepEqual(index.ui.animations ?? [], []);
  assert.deepEqual(index.ui.pageInterfaces ?? {}, {});
  assert.deepEqual(index.ui.pageVariables ?? {}, {});

  const revisions: Record<string, string[]> = {};
  for (const entry of index.pageBlueprints.pages) {
    assert.equal(path.posix.basename(entry.file), `${entry.sha256}.vnsui.json`);
    const body = await readPlain(directory, entry.file, entry.bytes);
    assert.equal(body.length, entry.bytes);
    assert.equal(sha256(body), entry.sha256);
    const decoded: unknown = JSON.parse(body.toString('utf8'));
    const document = diskPage.parse(decoded);
    assert.equal(document.pageId, entry.id);
    const filenames = (await fs.readdir(path.join(directory, path.posix.dirname(entry.file)))).sort();
    assert.ok(filenames.includes(path.basename(entry.file)) && filenames.every(name => /^[a-f0-9]{64}\.vnsui\.json$/u.test(name)), '页面正文目录须包含当前版本且不留下临时文件。');
    revisions[entry.id] = filenames;
    if (builtin.includes(entry.id)) continue;
    const actual = pageData(project, entry.id);
    assert.deepEqual(document.custom, actual.page);
    assert.deepEqual(document.animations, [actual.clip]);
    assert.deepEqual(document.blueprints, [actual.graph]);
    assert.deepEqual(document.pageInterface, actual.contract);
    assert.deepEqual(document.pageVariables, actual.state);
    for (const value of [actual.caption.text, String(actual.change.properties.value), actual.clip.id, actual.graph.id, ...actual.page.components.map(component => component.id)]) {
      assert.ok(!raw.includes(JSON.stringify(value)), `主索引仍有页面专属正文或内部 ID：${value}`);
    }
  }
  return { index: { file, bytes: bytes.length, sha256: sha256(bytes) }, diskVersion: index.schemaVersion, contentVersion: index.pageBlueprints.contentVersion,
    projectVersion: index.version, pages: index.pageBlueprints.pages, revisions };
}
type DiskEvidence = Awaited<ReturnType<typeof inspectDisk>>;

async function savedBackupDigest({ projectFile }: DesktopAcceptanceContext) {
  return sha256(await readPlain(path.dirname(projectFile), path.basename(projectFile) + '.previous', MAX_PROJECT_BYTES));
}

function samePages(previous: DiskEvidence, current: DiskEvidence, ignored: string[] = []) {
  for (const entry of previous.pages) if (!ignored.includes(entry.id)) {
    assert.deepEqual(current.pages.find(item => item.id === entry.id), entry, `未改动页 ${entry.id} 不应产生新版正文。`);
    assert.deepEqual(current.revisions[entry.id], previous.revisions[entry.id], `未改动页 ${entry.id} 的物理文件集合改变。`);
  }
}

async function openDock(page: Page) {
  const dock = page.locator('.content-browser.content-dock');
  if (!await dock.isVisible()) await page.keyboard.press('Control+Space');
  await expect(dock).toBeVisible();
  return dock;
}

async function searchPage(scope: Locator, query: string, id: string) {
  await label(scope, '资源显示范围').selectOption('all');
  await label(scope, '搜索资源和蓝图').fill(query);
  const found = card(scope, id);
  await expect(found).toBeVisible();
  await expect(found.getByText('界面蓝图', { exact: true })).toBeVisible();
  return found;
}

async function assertPageView(page: Page, id: string, view: PageView) {
  const header = page.locator('.ui-editor-header:visible');
  await expect(header).toHaveAttribute('data-ui-page-blueprint', uiPageContentKey(id));
  await expect(header).toHaveAttribute('data-ui-page-view', view);
  const modes = label(header, '界面编辑模式');
  await expect(modes.getByRole('button')).toHaveText(Object.values(tabs));
  await expect(button(modes, tabs[view])).toHaveAttribute('aria-pressed', 'true');
  await expect(label(header, view === 'events' ? '事件图页面' : '设计页面')).toHaveValue(id);
  return header;
}

async function switchPageView(page: Page, id: string, view: PageView) {
  await button(label(page.locator('.ui-editor-header:visible'), '界面编辑模式'), tabs[view]).click();
  await assertPageView(page, id, view);
}

async function designCanvas(page: Page, data: PageData, other: UiComponent) {
  await assertPageView(page, data.page.id, 'design');
  const canvas = label(page, '界面设计画布');
  await expect(canvas.locator(`[data-component-id="${data.caption.id}"] .ui-text-content`)).toHaveText(data.caption.text);
  await expect(canvas.locator(`[data-component-id="${other.id}"]`)).toHaveCount(0);
  const tree = page.getByRole('tree', { name: '界面对象树', exact: true });
  await expect(tree.locator(`[data-hierarchy-id="${data.root.id}"]`)).toBeVisible();
}

async function eventCanvas(page: Page, data: PageData, other: PageData) {
  await assertPageView(page, data.page.id, 'events');
  await expect(label(page, '当前页面事件图')).toHaveValue(data.graph.id);
  const canvas = label(page, '事件图画布');
  await fitBlueprintCanvas(page);
  for (const entry of [data.click, data.play, data.change]) await expect(canvas.locator(`.react-flow__node[data-id="${entry.id}"]`)).toBeVisible();
  await expect(canvas.locator(`.react-flow__node[data-id="${other.click.id}"]`)).toHaveCount(0);
}

async function animationCanvas(page: Page, data: PageData, other: UiAnimationClip) {
  await assertPageView(page, data.page.id, 'design');
  const timeline = shelf(page), pick = label(timeline, '当前页面动画');
  await expect(button(timeline, '动画')).toHaveAttribute('aria-expanded', 'true');
  await expect(pick).toHaveValue(data.clip.id);
  await expect(pick.locator(`option[value="${other.id}"]`)).toHaveCount(0);
  await expect(label(page, '界面动画名称')).toHaveValue(data.clip.name);
  await expect(timeline.locator(`[data-animation-track="${data.clip.tracks[0].id}"]`)).toBeVisible();
  await expect(timeline.locator(`[data-animation-track="${other.tracks[0].id}"]`)).toHaveCount(0);
  await expect(page.locator('[data-ui-zoom-surface]:visible')).toHaveCount(1);
  const surface = label(page, '界面设计画布').locator('[data-ui-zoom-surface]');
  await expect(surface.locator(`[data-animation-preview="${data.caption.id}"] .ui-text-content`)).toHaveText(data.caption.text);
  await expect(page.getByRole('tree', { name: '界面对象树', exact: true }).locator(`[data-hierarchy-id="${data.root.id}"]`)).toBeVisible();
}

async function animationFromResource(page: Page, dock: Locator, found: Locator, data: PageData, other: UiAnimationClip) {
  await found.click({ button: 'right' });
  await dock.getByRole('menu', { name: '资源操作', exact: true }).getByRole('menuitem', { name: '打开动画', exact: true }).click();
  await expect(dock).toBeHidden();
  await animationCanvas(page, data, other);
}

async function animationFromNode(page: Page, data: PageData, other: UiAnimationClip) {
  await label(page, '事件图画布').locator(`.react-flow__node[data-id="${data.play.id}"] .graph-node-title strong`).dblclick();
  await animationCanvas(page, data, other);
}

export const acceptance: DesktopAcceptanceModule = {
  fixture,
  async run(context) {
    const baseline = await context.read(), source = pageData(baseline, weather.id), other = pageData(baseline, estuary.id);
    let beforeDisk: DiskEvidence, copiedDisk: DiskEvidence, finalDisk: DiskEvidence, duplicated: Project, edited: Project, copy: PageData;

    await context.check('初保存磁盘主索引与所有页面正文逐字节对账：整页内容没有留在主工程', async () => {
      beforeDisk = await inspectDisk(context, baseline);
      context.evidence.initialDisk = beforeDisk;
    });

    await context.check('资源管理器按类型和名称搜索；双击卡片打开同一页面的真实设计对象', async () => {
      const page = context.page, dock = await openDock(page);
      await button(dock, '类型筛选').click();
      await dock.getByRole('checkbox', { name: '筛选界面蓝图', exact: true }).check();
      await button(dock, '类型筛选').click();
      const found = await searchPage(dock, weather.name, source.page.id);
      await expect(dock.locator('[data-content-key^="ui-page:"]')).toHaveCount(1);
      await expect(card(dock, estuary.id)).toHaveCount(0);
      await found.click();
      const details = label(dock, '资源预览');
      await expect(details).toContainText(source.page.name);
      for (const view of [...Object.values(tabs), '动画']) { await expect(button(details, view)).toBeVisible(); await expect(button(details, view)).toBeEnabled(); }
      await context.capture('01-resource-search-page-blueprint');
      await found.dblclick();
      await expect(dock).toBeHidden();
      await designCanvas(page, source, other.caption);
      await context.capture('02-page-design');
    });

    await context.check('设计与事件图只有两种顶栏模式，双击播放节点打开同一页实际片段，收起后恢复静态设计', async () => {
      const page = context.page;
      await switchPageView(page, source.page.id, 'events');
      await eventCanvas(page, source, other);
      await context.capture('03-page-events');
      await animationFromNode(page, source, other.clip);
      await context.capture('04-page-animation');
      await button(shelf(page), '动画').press('Enter');
      await expect(button(shelf(page), '动画')).toHaveAttribute('aria-expanded', 'false');
      await designCanvas(page, source, other.caption);
      await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
      assert.deepEqual(await context.read(), baseline);
    });

    await context.check('独立资源窗口的右键事件图入口切换到另一页，再从停靠资源管理器直接返回原页动画', async () => {
      const page = context.page, dock = await openDock(page);
      const [window] = await Promise.all([context.app.waitForEvent('window'), dock.getByRole('button', { name: /在独立资源窗口中打开/u }).click()]);
      const detached = window.getByRole('main', { name: '独立资源窗口', exact: true });
      await expect(detached).toBeVisible();
      assert.equal(new URL(window.url()).hash, '#content-browser');
      const found = await searchPage(detached, other.page.name, other.page.id);
      await found.click({ button: 'right' });
      const menu = detached.getByRole('menu', { name: '资源操作', exact: true });
      await expect(menu.getByRole('menuitem', { name: '打开事件图', exact: true })).toBeVisible();
      await context.capture('05-detached-page-actions', window);
      await menu.getByRole('menuitem', { name: '打开事件图', exact: true }).click();
      await eventCanvas(page, other, source);
      await Promise.all([window.waitForEvent('close'), button(detached, '停靠到主编辑器').click().catch(error => { if (!window.isClosed()) throw error; })]);
      await expect(dock).toBeVisible();
      const sourceCard = await searchPage(await openDock(page), source.page.name, source.page.id);
      await animationFromResource(page, dock, sourceCard, source, other.clip);
      await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
    });

    await context.check('选中实际按钮可用点击触发预设，查看对应事件图后单步撤销，不改原页正文', async () => {
      const page = context.page, timeline = shelf(page);
      await context.selectObject(source.root.id);
      await button(timeline, '应用预设').click();
      const presets = label(timeline, '选择动画预设'), trigger = label(timeline, '触发时机');
      await presets.selectOption('builtin_shake');
      await expect(trigger.locator('option[value="click"]')).toBeEnabled();
      await trigger.selectOption({ label: '点击对象时' });
      await button(timeline, '在事件图使用').click();
      await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
      await button(timeline, '查看事件图').click();
      await assertPageView(page, source.page.id, 'events');
      const graph = label(page, '当前页面事件图'), canvas = label(page, '事件图画布');
      await expect(graph).not.toHaveValue(source.graph.id);
      await fitBlueprintCanvas(page);
      await expect(canvas.locator('.node-kind-eventClick')).toContainText('点击对象时');
      await expect(canvas.locator('.node-kind-playUiAnimationPreset')).toBeVisible();
      await expect(canvas.locator('.react-flow__edge')).toHaveCount(1);
      await context.capture('10-click-trigger-animation-preset');
      await button(page, '撤销').click();
      await expect(graph).toHaveValue(source.graph.id);
      await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
      assert.deepEqual(await context.read(), baseline);
    });

    await context.check('从资源卡复制界面蓝图，实际保存并核对重映射以及源页、别页正文原样复用', async () => {
      const page = context.page, dock = await openDock(page);
      const found = await searchPage(dock, source.page.name, source.page.id);
      await found.click({ button: 'right' });
      const menu = dock.getByRole('menu', { name: '资源操作', exact: true });
      await menu.getByRole('menuitem', { name: '复制界面蓝图', exact: true }).click();
      await expect(dock).toBeHidden();
      await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
      duplicated = await context.save();
      const existing = new Set(baseline.ui.customPages.map(item => item.id));
      const additions = duplicated.ui.customPages.filter(item => !existing.has(item.id));
      assert.equal(additions.length, 1);
      copy = pageData(duplicated, additions[0].id);
      await designCanvas(page, copy, source.caption);
      assertCopy(source, copy);
      assert.deepEqual(pageData(duplicated, source.page.id), source);
      assert.deepEqual(pageData(duplicated, other.page.id), other);
      copiedDisk = await inspectDisk(context, duplicated);
      samePages(beforeDisk, copiedDisk);
      assert.equal(copiedDisk.pages.length, beforeDisk.pages.length + 1);
      assert.equal(copiedDisk.revisions[copy.page.id].length, 1);
      context.evidence.copyDisk = copiedDisk;
    });

    await context.check('从副本资源卡打开动画并改名，保存后只更换该页当前正文，作品版本不变', async () => {
      const page = context.page, dock = await openDock(page);
      const found = await searchPage(dock, copy.page.name, copy.page.id);
      await animationFromResource(page, dock, found, copy, source.clip);
      const field = label(page, '界面动画名称');
      await field.fill(revisedClip);
      await field.press('Tab');
      await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
      edited = await context.save();
      assert.deepEqual(pageData(edited, source.page.id), source);
      assert.deepEqual(pageData(edited, other.page.id), other);
      const changed = pageData(edited, copy.page.id);
      assert.deepEqual(changed, { ...copy, clip: { ...copy.clip, name: revisedClip } });
      finalDisk = await inspectDisk(context, edited);
      samePages(copiedDisk, finalDisk, [copy.page.id]);
      assert.equal(await savedBackupDigest(context), copiedDisk.index.sha256, '编辑后应保留可恢复的上一版主索引。');
      const editedEntry = finalDisk.pages.find(item => item.id === copy.page.id);
      assert.ok(editedEntry);
      assert.notEqual(editedEntry.sha256, copiedDisk.pages.find(item => item.id === copy.page.id)?.sha256);
      assert.deepEqual(finalDisk.revisions[copy.page.id], [...copiedDisk.revisions[copy.page.id], path.basename(editedEntry.file)].sort());
      assert.deepEqual([finalDisk.diskVersion, finalDisk.contentVersion, finalDisk.projectVersion], [beforeDisk.diskVersion, beforeDisk.contentVersion, beforeDisk.projectVersion]);
      context.evidence.editedDisk = finalDisk;
      await context.setTheme('codexLight');
      await context.capture('06-copy-animation-edited');
    });

    await context.check('正常关闭后重新打开：资源搜索、设计、事件和动画恢复；无改动重存不新增同版正文', async () => {
      await context.reopen();
      const page = context.page, reopened = await context.read(), restored = pageData(reopened, copy.page.id);
      assert.deepEqual(reopened, edited);
      assert.deepEqual(await inspectDisk(context, reopened), finalDisk, '打开工程不能重写磁盘索引或页面文件。');
      const dock = await openDock(page), found = await searchPage(dock, copy.page.name, copy.page.id);
      await found.dblclick();
      await designCanvas(page, restored, source.caption);
      await context.capture('07-reopened-copy-design');
      await switchPageView(page, copy.page.id, 'events');
      await eventCanvas(page, restored, source);
      await context.capture('08-reopened-copy-events');
      await animationFromNode(page, restored, source.clip);
      await context.capture('09-reopened-copy-animation');
      await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
      const resaved = await context.save();
      assert.deepEqual(resaved, reopened);
      const disk = await inspectDisk(context, resaved);
      assert.deepEqual(disk, finalDisk, '无修改重存不能产生新的当前索引或正文文件。');
      assert.equal(await savedBackupDigest(context), finalDisk.index.sha256, '无修改重存也应真实发布，从而轮换上一版索引。');
      const handoff = await copyUiPageBlueprintDisk(context.projectFile, path.join(context.output, 'saved-disk'));
      assert.deepEqual(handoff, { id: resaved.id, index: disk.index, pages: disk.pages });
      await fs.writeFile(path.join(context.output, 'page-storage-evidence.json'), serialized({ baseline: beforeDisk, afterCopy: copiedDisk, afterEdit: finalDisk, afterResave: disk }), { flag: 'wx' });
      context.evidence.nativeHandoff = { file: 'saved-project.json', diskProject: 'saved-disk/project.vns.json', manifestSha256: handoff.index.sha256, sharedAssets: [], storyText,
        pages: [source, restored].map(item => ({ pageId: item.page.id, rootId: item.root.id, graphId: item.graph.id, buttonId: item.receiver.id, captionId: item.caption.id, animationId: item.clip.id, duration: item.clip.duration,
          initialText: item.caption.text, completedText: item.change.properties.value, startX: item.clip.tracks[0].keys[0].value, finalX: item.clip.tracks[0].keys[1].value })) };
    });
  },
};
