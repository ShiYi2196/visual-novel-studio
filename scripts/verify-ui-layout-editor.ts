import assert from 'node:assert/strict';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import type { BlueprintNode, Project, UiComponent } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { insertUiAuthoringObject } from '../src/core/ui-object-recipes';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { validateProject } from '../src/core/validate';
import { readSavedProjectSource } from './lib/saved-project-data';
import { uiImageFixturePng } from './lib/ui-image-fixture';
import { createUiLayoutFixture, uiLayoutFixtureExpectations } from './lib/ui-layout-fixture';
import { resolveUiLayout, uiTransformPoint, type UiLayoutGeometry } from '../src/core/ui-layout';
import { applyUiPropertySnapshot, uiProperties, type UiProperty } from '../src/core/ui-properties';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { fitBlueprintCanvas } from './lib/blueprint-canvas';
import { expectWorkbenchSaved, saveWorkbenchProject } from './lib/ui-design-controls';
import { openUiPreviewWindow, showUiPreviewTestData } from './lib/ui-preview-window';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('布局验收只允许启动隔离的仓库构建版。');
const root = path.resolve('.'), output = path.resolve('artifacts/ui-layout-editor', new Date().toISOString().replaceAll(':', '-'));
const f = createUiLayoutFixture(), projectFile = path.join(output, 'project/project.vns.json');
const profile = path.join(output, 'profile'), previousContent = process.env.VNS_CONTENT_ROOT;
let app: ElectronApplication | undefined, page!: Page, preview: Page | undefined, phase = '准备隔离工程';
const checks: string[] = [], errors: string[] = [], processes: { pid?: number; exited: boolean }[] = [];
const report: Record<string, unknown> = { status: 'running', checks, errors, processes };
const read = async () => parseProject((await readSavedProjectSource(projectFile)).value).project;
const designComponents = (project: Project) => project.ui.customPages.find(item => item.id === f.page.id)!.components;
const memberId = (id: string, kind: UiComponent['kind'] = 'button') => `${id}_${kind.toLowerCase()}`;
function createEditorProject() {
  const project = structuredClone(f.project);
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  const addObjects = (pageId: string, components: UiComponent[]) => {
    const sources = components.splice(0);
    for (const source of sources) {
      const { id, kind, ...fields } = source;
      const memberKind = kind === 'panel' ? 'image' : kind;
      const owner = insertUiAuthoringObject(project, pageId, memberKind, {
        ...fields, name: source.name || source.text || id, action: source.action,
        ...(kind === 'panel' ? { imageMode: 'color' as const } : {}),
        ...(id === 'layout_popup' ? { layer: 100 } : {}),
      });
      const members = components.filter(item => item.objectId === owner.id);
      for (const member of members) {
        member.id = memberId(id, member.kind);
        member.objectId = id;
      }
      owner.id = id;
      assert.equal(members.filter(item => item.kind === memberKind).length, 1, `${id} 应有唯一的${memberKind}成员`);
    }
  };
  assert.ok(project.ui.components.every(item => item.page === 'preferences'));
  addObjects('ui:preferences', project.ui.components);
  for (const custom of project.ui.customPages) addObjects(custom.id, custom.components);
  for (const graph of project.blueprints) for (const node of graph.nodes) {
    if (node.type !== 'eventClick' && node.type !== 'focusUiComponent' && node.type !== 'eventTextCommitted') continue;
    const ownerId = String(node.properties.componentId);
    node.properties.componentId = memberId(ownerId, node.type === 'eventClick' ? 'button' : 'preferenceChoice');
    const pin = node.pins.find(item => item.id === 'componentId' && item.direction === 'input');
    if (pin?.defaultValue === ownerId) pin.defaultValue = node.properties.componentId;
  }
  const editing = project.blueprints.find(graph => graph.id === f.editGraph.id)!;
  editing.nodes.forEach((node, index) => { node.x = 60 + index * 400; node.y = 100; });
  synchronizeBlueprintSignatures(project);
  ensureAssetAssignments(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  return project;
}
const inspector = () => page.getByRole('complementary', { name: '蓝图属性', exact: true });
const card = (id: string) => page.locator('.react-flow__node[data-id="' + id + '"]');
async function save() {
  await saveWorkbenchProject(page);
  return read();
}
async function size(width: number, height: number) {
  await app!.evaluate(({ BrowserWindow }, dimensions) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window.isMaximized()) window.unmaximize();
    window.webContents.setZoomFactor(1);
    window.setContentSize(dimensions.width, dimensions.height);
  }, { width, height });
  await expect.poll(() => page.evaluate(expected => Math.max(Math.abs(innerWidth - expected.width), Math.abs(innerHeight - expected.height)), { width, height })).toBeLessThanOrEqual(1);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}
async function launch() {
  app = await launchDesktopFixture({ root, profile, projectFile, devUrl: '' });
  page = await app.firstWindow(); page.setDefaultTimeout(18000); page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(false));
  await expect(page.locator('.project-title strong')).toHaveText(f.project.name, { timeout: 45000 });
  await expect(page.locator('.project-title')).toHaveAttribute('title', projectFile);
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
  report.rendererUrl = page.url();
  await page.evaluate('globalThis.__name ??= value => value');
  await size(1700, 1000);
  await expectWorkbenchSaved(page);
}
async function close() {
  const problems: string[] = [];
  if (preview && !preview.isClosed()) {
    try {
      await preview.getByRole('button', { name: '关闭预览', exact: true }).click();
      await expect.poll(() => preview!.isClosed()).toBe(true);
    } catch (error) { problems.push('预览窗口未正常关闭：' + String(error)); }
  }
  if (!app) { preview = undefined; if (problems.length) throw new Error(problems.join('\n')); return; }
  const owned = app, child = owned.process();
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  // Keep ownership until the child really exits. A failed preview or save prompt
  // cannot prevent cleanup of this isolated fixture, or lose the retry handle.
  // Quit through the editor's normal path (unsaved fixture edits are discarded by the fixture).
  // app.exit() after a closed UI preview window crashes Electron during shutdown on Windows.
  if (!exited()) await owned.evaluate(({ app }) => app.quit()).catch(() => undefined);
  try {
    await expect.poll(exited, { timeout: 15000 }).toBe(true);
  } catch (error) {
    problems.push('隔离编辑器未正常退出，需要强制终止：' + String(error));
    if (!exited()) child.kill();
    try { await expect.poll(exited, { timeout: 15000 }).toBe(true); }
    catch (exitError) { problems.push(String(exitError)); }
  }
  const state = processes.find(record => record.pid === child.pid);
  if (state) state.exited = exited(); else processes.push({ pid: child.pid, exited: exited() });
  if (exited()) { if (app === owned) app = undefined; preview = undefined; }
  else problems.push('隔离编辑器进程仍在运行，暂时保留本次临时目录。');
  if (problems.length) throw new Error(problems.join('\n'));
}
async function openGraph() {
  await page.locator('[data-workspace-tab="blueprint"]').click(); await page.getByLabel('蓝图资源', { exact: true }).selectOption('graph:' + f.editGraph.id);
  if (!await inspector().isVisible()) await page.getByRole('button', { name: '展开蓝图属性', exact: true }).click();
  await expect(card(f.editorSet.id)).toBeVisible();
}
async function select(node: BlueprintNode) {
  await fitBlueprintCanvas(page); await card(node.id).locator('.graph-node-title strong').click();
  await inspector().getByRole('button', { name: '节点参数', exact: true }).click();
  await expect(card(node.id)).toHaveClass(/selected/);
}
async function enterDesign() {
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('界面编辑模式').getByRole('button', { name: '设计', exact: true }).click();
  await page.getByLabel('设计页面', { exact: true }).selectOption(f.page.id);
  await expect(page.locator('.ui-canvas [data-component-id="layout_panel"]')).toBeVisible();
  await page.getByLabel('画面缩放比例', { exact: true }).selectOption('fit');
  const snap = page.getByRole('button', { name: '智能吸附', exact: true });
  if (await snap.getAttribute('aria-pressed') === 'true') await snap.click();
  await expect(snap).toHaveAttribute('aria-pressed', 'false');
}
const near = (actual: number, expected: number, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' != ' + expected);
const component = (saved: Project, id: string) => designComponents(saved).find(item => item.id === id)!;
const geometry = (saved: Project, id: string) => resolveUiLayout(designComponents(saved), saved).get(id)!;
const objectInspector = () => page.locator('.ui-inspector .ui-inspector-view:not([hidden])');
const numeric = (label: string) => objectInspector().getByRole('spinbutton', { name: label, exact: true });
async function numberField(label: string, value: number) {
  const field = numeric(label);
  await field.fill(String(value)); await field.press('Tab');
  await expect(field).toHaveValue(String(value));
}
async function expandGroup(id: string) {
  const group = objectInspector().locator(`details[data-ui-inspector-group="${id}"]`);
  if (await group.getAttribute('open') === null) await group.locator(':scope > summary').click();
  await expect(group).toHaveJSProperty('open', true);
}
async function designTarget(id: string) {
  const row = page.locator(`[data-hierarchy-id="${id}"]`);
  await row.locator('.ui-hierarchy-caption').click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.ui-inspector')).toHaveAttribute('data-ui-object-root', 'true');
  await expandGroup('layout');
  await expandGroup('layout-transform');
}
async function surface(host: Page, planeSelector: string, selector: string, g: UiLayoutGeometry) {
  const plane = await host.locator(planeSelector).boundingBox(); assert.ok(plane && plane.width > 0 && plane.height > 0);
  const scale = plane.width / f.project.width;
  const actual = await host.locator(selector).evaluate(element => {
    const style = getComputedStyle(element), m = new DOMMatrixReadOnly(style.transform);
    return { matrix: [m.a, m.b, m.c, m.d, m.e, m.f], width: parseFloat(style.width), height: parseFloat(style.height), visibility: style.visibility, clip: style.clipPath };
  });
  g.renderMatrix.forEach((value, i) => near(actual.matrix[i], value * (i >= 4 ? scale : 1), i >= 4 ? .05 : .00001));
  near(actual.width, g.width * scale, 1); near(actual.height, g.height * scale, 1);
  assert.equal(actual.visibility, g.clippedOut ? 'hidden' : 'visible', `${selector} 裁剪后的可见性不符`);
  if (!g.clippedOut && g.clipPolygons.length) assert.match(actual.clip, /^polygon\(/);
  return actual;
}
async function designSurface(saved: Project, id: string) { return surface(page, '.ui-canvas', '.ui-canvas [data-component-id="' + id + '"]', geometry(saved, id)); }
async function designSnapshot(id: string) {
  return page.locator('.ui-canvas [data-component-id="' + id + '"]').evaluate(element => {
    const style = getComputedStyle(element);
    return { transform: style.transform, width: style.width, height: style.height };
  });
}
try {
  process.env.VNS_CONTENT_ROOT = path.join(profile, 'content');
  for (const folder of ['templates', 'extensions']) await fs.mkdir(path.join(profile, 'content', folder), { recursive: true });
  const initial = createEditorProject();
  await fs.mkdir(path.join(output, 'project/assets'), { recursive: true });
  await fs.writeFile(path.join(output, 'project/assets/layout-grid.png'), uiImageFixturePng());
  await saveProject(projectFile, initial);
  await launch(); await openGraph();
  const field = (node: BlueprintNode, name: string) => inspector().getByLabel(node.name + ' · ' + name, { exact: true });
  const savedNode = (saved: Awaited<ReturnType<typeof read>>, id: string) => saved.blueprints.find(g => g.id === f.editGraph.id)!.nodes.find(n => n.id === id)!;

  phase = '布局属性引脚和只读观察值'; await select(f.editorSet);
  const entry = inspector().locator('.blueprint-property-entry[data-property-row-id="value"]');
  const property = entry.locator('.blueprint-property-select');
  await expect(property).toHaveValue('layoutRotation');
  for (const id of ['scrollMaximumY', 'contentHeight', 'screenWidth']) await expect(property.locator('option[value="' + id + '"]')).toHaveCount(0);
  await property.selectOption('layoutFlow'); await expect(entry).toHaveAttribute('data-property-id', 'layoutFlow');
  await field(f.editorSet, uiProperties.layoutFlow.name).selectOption('horizontal'); let saved = await save();
  assert.equal(savedNode(saved, f.editorSet.id).properties.property, 'layoutFlow');
  assert.equal(savedNode(saved, f.editorSet.id).properties.value, 'horizontal'); assert.equal(savedNode(saved, f.editorSet.id).pins.find(p => p.id === 'value')!.dataType, 'string');
  await property.selectOption('layoutRotation'); await expect(entry).toHaveAttribute('data-property-id', 'layoutRotation');
  const value = field(f.editorSet, uiProperties.layoutRotation.name);
  await value.fill('27'); await value.press('Tab'); saved = await save();
  assert.equal(savedNode(saved, f.editorSet.id).properties.property, 'layoutRotation');
  assert.equal(savedNode(saved, f.editorSet.id).properties.value, 27); assert.equal(savedNode(saved, f.editorSet.id).pins.find(p => p.id === 'value')!.dataType, 'number');
  await select(f.editorGet);
  const observation = field(f.editorGet, '组件属性');
  await expect(observation).toHaveValue('scrollMaximumY');
  for (const id of ['scrollMaximumY', 'contentHeight', 'screenWidth']) await expect(observation.locator(`option[value="${id}"]`)).toHaveCount(1);
  await observation.selectOption('contentHeight'); saved = await save();
  assert.equal(savedNode(saved, f.editorGet.id).properties.property, 'contentHeight');
  await page.getByRole('button', { name: '撤销', exact: true }).click(); saved = await save(); assert.equal(savedNode(saved, f.editorGet.id).properties.property, 'scrollMaximumY');
  await page.getByRole('button', { name: '重做', exact: true }).click(); saved = await save(); assert.equal(savedNode(saved, f.editorGet.id).properties.property, 'contentHeight');
  checks.push('布局枚举/数值引脚、只读观察权限和一次撤销重做。');

  phase = '编辑仿射变换、拖动、缩放和更换父对象'; await enterDesign(); await designTarget(f.panel.id);
  await objectInspector().getByLabel('位置尺寸单位', { exact: true }).selectOption('percent');
  for (const [property, value] of Object.entries({ pivotX: .5, pivotY: .5, layoutRotation: 18, scaleX: .9, scaleY: .9 })) await numberField(uiProperties[property as UiProperty].name, value);
  await numberField('横向位置 %', 30); await numberField('纵向位置 %', 40); saved = await save();
  await designSurface(saved, f.panel.id); await designSurface(saved, f.items[0].id);
  await expandGroup('scroll'); await expandGroup('layout-scroll-range');
  const readout = objectInspector().getByLabel('容器设计滚动范围', { exact: true });
  await expect(readout).toContainText('有效位置 0.0, 0.0 px');
  await expect(readout).toContainText(`纵向 0.0～${geometry(saved, f.panel.id).scrollMaximumY.toFixed(1)} px`);
  await designTarget(f.items[0].id);
  const beforeDrag = geometry(saved, f.items[0].id), canvas = await page.locator('.ui-canvas').boundingBox(); assert.ok(canvas);
  const beforeDragView = await designSnapshot(f.items[0].id), beforeDragBytes = await fs.readFile(projectFile, 'utf8');
  const startPoint = uiTransformPoint(beforeDrag.renderMatrix, { x: beforeDrag.width * .45, y: beforeDrag.height * .45 }), scale = canvas.width / f.project.width;
  await page.mouse.move(canvas.x + startPoint.x * scale, canvas.y + startPoint.y * scale); await page.mouse.down();
  await page.mouse.move(canvas.x + startPoint.x * scale + 18, canvas.y + startPoint.y * scale + 10, { steps: 8 }); await page.mouse.up();
  await expect.poll(() => designSnapshot(f.items[0].id)).not.toEqual(beforeDragView);
  const draggedView = await designSnapshot(f.items[0].id);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect.poll(() => designSnapshot(f.items[0].id)).toEqual(beforeDragView);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expect.poll(() => designSnapshot(f.items[0].id)).toEqual(draggedView);
  assert.equal(await fs.readFile(projectFile, 'utf8'), beforeDragBytes); assert.deepEqual(await read(), saved); saved = await save();
  const afterDrag = geometry(saved, f.items[0].id); near(afterDrag.matrix[4] - beforeDrag.matrix[4], 18 / scale, .1); near(afterDrag.matrix[5] - beforeDrag.matrix[5], 10 / scale, .1);
  await designSurface(saved, f.items[0].id);
  await designSurface(saved, memberId(f.items[0].id));
  const resizeBefore = geometry(saved, f.items[0].id), handle = await page.locator('[data-transform-id="layout_item_0"] [data-resize-handle="se"]').boundingBox(); assert.ok(handle);
  const beforeResizeView = await designSnapshot(f.items[0].id), beforeResizeBytes = await fs.readFile(projectFile, 'utf8');
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2); await page.mouse.down(); await page.mouse.move(handle.x + handle.width / 2 + 15, handle.y + handle.height / 2 + 8, { steps: 8 }); await page.mouse.up();
  await expect.poll(() => designSnapshot(f.items[0].id)).not.toEqual(beforeResizeView);
  const resizedView = await designSnapshot(f.items[0].id);
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect.poll(() => designSnapshot(f.items[0].id)).toEqual(beforeResizeView);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expect.poll(() => designSnapshot(f.items[0].id)).toEqual(resizedView);
  assert.equal(await fs.readFile(projectFile, 'utf8'), beforeResizeBytes); assert.deepEqual(await read(), saved); saved = await save();
  const resized = geometry(saved, f.items[0].id); near(resized.matrix[4], resizeBefore.matrix[4], .1); near(resized.matrix[5], resizeBefore.matrix[5], .1); assert.notEqual(resized.width, resizeBefore.width); await designSurface(saved, f.items[0].id);
  const reparentBefore = geometry(saved, f.items[0].id);
  await expandGroup('layout'); await expandGroup('layout-transform');
  const parentField = objectInspector().getByLabel('父对象', { exact: true });
  await expect(parentField).toHaveValue(f.panel.id);
  await parentField.selectOption(''); await expect(parentField).toHaveValue('');
  await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect(parentField).toHaveValue(f.panel.id); await designSurface(saved, f.items[0].id);
  await page.getByRole('button', { name: '重做', exact: true }).click(); await expect(parentField).toHaveValue('');
  saved = await save(); assert.equal(component(saved, f.items[0].id).parentId, undefined);
  const detached = geometry(saved, f.items[0].id); reparentBefore.matrix.forEach((v, i) => near(detached.matrix[i], v)); near(detached.width, reparentBefore.width); near(detached.height, reparentBefore.height);
  await parentField.selectOption(f.panel.id); saved = await save(); assert.equal(component(saved, f.items[0].id).parentId, f.panel.id);
  await designTarget(f.panel.id); await page.screenshot({ path: path.join(output, 'layout-affine-authoring.png') });
  await close(); await launch(); await enterDesign(); await designTarget(f.panel.id);
  assert.deepEqual(await read(), saved);
  await expect(numeric(uiProperties.layoutRotation.name)).toHaveValue('18'); await expect(numeric(uiProperties.scaleX.name)).toHaveValue('0.9');
  await expect(numeric(uiProperties.pivotY.name)).toHaveValue('0.5');
  for (const [width, height] of [[1700, 1000], [1024, 768]]) {
    await size(width, height);
    await expect(async () => { await designSurface(saved, f.panel.id); await designSurface(saved, f.items[0].id); }).toPass({ timeout: 5000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true); await page.screenshot({ path: path.join(output, 'layout-authoring-' + width + '.png') });
  }
  await size(1700, 1000);
  for (const [property, value] of Object.entries({ pivotX: 0, pivotY: 0, layoutRotation: 0, scaleX: 1, scaleY: 1 })) await numberField(uiProperties[property as UiProperty].name, value);
  await numberField('横向位置 %', 4); await numberField('纵向位置 %', 6); saved = await save(); await designSurface(saved, f.panel.id);
  checks.push('真实非轴对齐拖动、固定对角缩放、保形重新设父级、撤销/重做、保存重开及两个窗口尺寸。');

  // Authoring deliberately changed child rectangles. The independent preview
  // assertions start from their canonical fixture, not those edited rectangles.
  await close(); saved.ui.customPages.find(item => item.id === f.page.id)!.components = structuredClone(designComponents(initial));
  await saveProject(projectFile, saved); saved = await read(); await launch(); await enterDesign();

  phase = '真实滚轮、旋转裁剪和预演矩阵'; const beforePreview = await fs.readFile(projectFile, 'utf8');
  const expected = uiLayoutFixtureExpectations(f); await fs.writeFile(path.join(output, 'layout-expectations.json'), JSON.stringify(expected, null, 2));
  preview = await openUiPreviewWindow(app!, page); preview.setDefaultTimeout(18000); preview.on('pageerror', error => errors.push(error.message));
  await app!.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL().endsWith('#ui-preview'))!;
    if (window.isMaximized()) window.unmaximize();
    window.webContents.setBackgroundThrottling(false);
    window.setContentSize(1440, 1000);
  });
  assert.equal(path.resolve(fileURLToPath(preview.url())), path.join(root, 'dist/index.html'));
  await expect(preview.getByLabel('当前预演页面', { exact: true })).toHaveText(f.page.name);
  await showUiPreviewTestData(preview); await preview.getByLabel('画面缩放比例', { exact: true }).selectOption('fit');
  const target = (id: string) => preview!.locator('[data-preview-component="' + id + '"]');
  const button = (id: string) => target(memberId(id));
  const act = (name: string) => button('layout_action_' + name).click();
  const offsetY = (id: string) => target(id).evaluate(element => new DOMMatrixReadOnly(getComputedStyle(element).transform).f);
  const parameter = (name: string) => preview!.getByLabel('预演参数 ' + name, { exact: true });
  const planeSelector = '[aria-label="参数联动预演画面"]';
  const checkPreviewSurface = (id: string, expectedGeometry: UiLayoutGeometry) => surface(preview!, planeSelector, '[data-preview-component="' + id + '"]', expectedGeometry);
  const previewSurface = async (name: string, id: string) => {
    const components = structuredClone(f.page.components), changes = expected[name].changes;
    for (const entry of changes) applyUiPropertySnapshot(components.find(c => c.id === entry.componentId)!, entry.property, entry.value);
    const visible = new Map(changes.filter(entry => entry.property === 'visible').map(entry => [entry.componentId, Boolean(entry.value)]));
    const geometry = resolveUiLayout(components, f.project, item => visible.get(item.id) ?? true).get(id)!;
    await checkPreviewSurface(id, geometry);
    if (components.find(item => item.id === id)?.kind === 'button') await checkPreviewSurface(memberId(id), geometry);
  };
  const observe = async (name: string) => {
    await act('observe');
    const row = expected[name].rows.layout_panel;
    const [screenX, screenY, screenWidth, screenHeight] = row.bounds;
    const readings: Partial<Record<UiProperty, number>> = { screenX, screenY, screenWidth, screenHeight,
      scrollX: row.scrollX, scrollY: row.scrollY, scrollMaximumY: row.scrollMaximumY, contentHeight: row.contentHeight };
    for (const [property, variableId] of f.observations) {
      const reading = readings[property];
      assert.ok(reading !== undefined, '缺少独立预期：' + property);
      await expect.poll(async () => parseFloat(await parameter(variableId).inputValue()), { message: `${name}：${variableId}` }).toBeCloseTo(reading, 2);
    }
  };
  const at = async (point: number[] | null, click = true) => { assert.ok(point); const box = await preview!.locator(planeSelector).boundingBox(); assert.ok(box); const x = box.x + point[0] * box.width / f.project.width, y = box.y + point[1] * box.height / f.project.height; if (click) await preview!.mouse.click(x, y); else await preview!.mouse.move(x, y); };
  await expect(async () => { await previewSurface('initial', f.panel.id); await previewSurface('initial', f.items[2].id); }).toPass({ timeout: 5000 });
  await expect(button('layout_item_2')).toHaveRole('button');
  await expect(parameter('layout_hit')).toHaveValue('0'); await at(expected.initial.outsideThird); await expect(parameter('layout_hit')).toHaveValue('0');
  await at(expected.initial.insideThird); await expect(parameter('layout_hit')).toHaveValue('3');
  await act('apply'); await observe('transformed');
  await previewSurface('transformed', f.panel.id); await previewSurface('transformed', f.items[0].id);
  await button('layout_item_0').click(); await expect(parameter('layout_hit')).toHaveValue('1');
  await at(expected.transformed.outsideThird); await expect(parameter('layout_hit')).toHaveValue('1');
  await at(expected.transformed.insideThird); await expect(parameter('layout_hit')).toHaveValue('3');
  await preview.screenshot({ path: path.join(output, 'layout-preview-transformed.png') });
  await act('scroll'); await observe('scrolled');
  await previewSurface('scrolled', f.items[0].id); await previewSurface('scrolled', f.items[2].id);
  await preview.screenshot({ path: path.join(output, 'layout-preview-scrolled.png') });
  await act('reset'); await act('apply'); await previewSurface('transformed', f.items[0].id);
  const beforeWheel = await offsetY(f.items[0].id);
  await at(expected.transformed.wheel, false); await preview.mouse.wheel(0, 300);
  await expect.poll(() => offsetY(f.items[0].id)).toBeLessThan(beforeWheel - .1);
  await act('observe');
  await expect.poll(async () => Number(await parameter('layout_scroll_y').inputValue())).toBeGreaterThan(0);
  near(Number(await parameter('layout_scroll_y').inputValue()), Math.min(40, expected.transformed.rows.layout_panel.scrollMaximumY), .01);
  await act('scroll'); await act('hide'); await observe('hidden');
  await expect(button('layout_item_0')).toHaveCount(0); await previewSurface('hidden', f.items[1].id);
  checks.push('真实鼠标滚轮、旋转后裁剪外点击拒绝/裁剪内点击成功、滚动夹紧、隐藏项不占槽位及截图。');

  phase = '模态子页和系统模板的实例、弹层与滚动'; await act('reset'); await act('child');
  const childToken = await target('layout_child_panel').evaluate(element => element.closest('[data-preview-instance]')?.getAttribute('data-preview-instance'));
  const parentBefore = await target(f.panel.id).getAttribute('style'), parentItemBefore = await offsetY(f.items[0].id);
  const childBefore = await offsetY('layout_child_tall');
  assert.ok(childToken);
  // Passive panels do not receive pointer events; their layout plane routes
  // real wheel input by geometry, just as it does in the running game.
  const childBox = await target('layout_child_panel').boundingBox(); assert.ok(childBox);
  await expect(preview.locator(planeSelector)).toBeVisible();
  assert.equal(await preview.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.hasAttribute('data-ui-layout-plane'), { x: childBox.x + childBox.width / 2, y: childBox.y + childBox.height / 2 }), true);
  await preview.mouse.move(childBox.x + childBox.width / 2, childBox.y + childBox.height / 2); await preview.mouse.wheel(0, 300);
  await expect.poll(() => offsetY('layout_child_tall')).toBeLessThan(childBefore - .1);
  near(await offsetY(f.items[0].id), parentItemBefore, .05);
  assert.equal(await target(f.panel.id).getAttribute('style'), parentBefore); await preview.screenshot({ path: path.join(output, 'layout-modal-scroll.png') });
  const closeChild = async () => {
    await button('layout_child_close').click();
    await expect(target('layout_child_panel')).toHaveCount(0);
    await expect(preview!.getByLabel('当前预演页面', { exact: true })).toHaveText(f.page.name);
  };
  await closeChild(); await act('child');
  assert.notEqual(await target('layout_child_panel').evaluate(element => element.closest('[data-preview-instance]')?.getAttribute('data-preview-instance')), childToken);
  near(await offsetY('layout_child_tall'), childBefore, .05);
  await closeChild(); await act('native');
  const popupId = memberId('layout_popup', 'preferenceChoice');
  const popupGeometry = resolveUiLayout(f.project.ui.components, f.project).get('layout_popup')!;
  await checkPreviewSurface('layout_popup', popupGeometry); await checkPreviewSurface(popupId, popupGeometry);
  const trigger = target(popupId).getByRole('combobox', { name: '变换后的标准弹层', exact: true });
  await expect(trigger).toHaveText('关闭'); await trigger.click();
  const list = target(popupId).getByRole('listbox', { name: '变换后的标准弹层选项', exact: true });
  await expect(list).toBeVisible(); await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  const anchor = await trigger.boundingBox(), popup = await list.boundingBox(); assert.ok(anchor && popup);
  near(popup.x, anchor.x, 1); near(popup.width, anchor.width, 1);
  assert.ok(popup.y >= anchor.y + anchor.height - 1, '标准弹层应避开变换后的控件边界');
  await list.getByRole('option', { name: '开启', exact: true }).click();
  await expect(trigger).toHaveText('开启'); await expect(list).toBeHidden();
  await button('layout_native_item_0').click(); await expect(parameter('layout_hit')).toHaveValue('10');
  const nativeBefore = await offsetY('layout_native_item_0');
  await button('layout_native_item_0').hover(); await preview.mouse.wheel(0, 300);
  await expect.poll(() => offsetY('layout_native_item_0')).toBeLessThan(nativeBefore - .1);
  await preview.screenshot({ path: path.join(output, 'layout-template-scroll.png') }); await button('layout_native_close').click();
  await expect(target('layout_native_panel')).toHaveCount(0);
  checks.push('父页在模态子页输入期间不滚动；子页重开使用新实例；系统模板实际展开旋转下拉菜单、点击选项和滚动列表。');

  phase = '控件移出可见区域时清理输入焦点';
  await preview.getByLabel('按时间预演', { exact: true }).check(); await preview.getByRole('button', { name: '播放计时', exact: true }).click(); await act('controls');
  const inputMember = target(memberId('layout_input', 'preferenceChoice'));
  const input = inputMember.locator('input[data-ui-text-input]');
  await expect(input).toHaveValue('初始文字');
  await button('layout_controls_animate').click(); await expect(input).toBeFocused();
  await expect(inputMember).toHaveAttribute('data-ui-clipped', 'true', { timeout: 10000 });
  await expect(input).not.toBeFocused(); await expect(parameter('layout_committed')).toHaveValue('0');
  await button('layout_controls_reset').click(); await expect(input).toBeVisible();
  await button('layout_controls_focus').click(); await expect(input).toBeFocused();
  const controlsBox = await target('layout_controls_panel').boundingBox(); assert.ok(controlsBox);
  await preview.mouse.move(controlsBox.x + controlsBox.width - 20, controlsBox.y + controlsBox.height - 20);
  for (let tick = 0; tick < 5; tick++) {
    const before = await offsetY('layout_input');
    await preview.mouse.wheel(0, 120);
    await expect.poll(() => offsetY('layout_input')).toBeLessThan(before - .1);
  }
  await expect(inputMember).toHaveAttribute('data-ui-clipped', 'true');
  await expect(input).not.toBeFocused(); await expect(parameter('layout_committed')).toHaveValue('0'); await preview.screenshot({ path: path.join(output, 'layout-clipped-input-focus.png') });
  await button('layout_controls_reset').click(); await expect(input).toBeVisible();
  await input.click(); await input.press('Enter'); await expect(parameter('layout_committed')).toHaveValue('1');
  await button('layout_controls_close').click(); await expect(target('layout_controls_panel')).toHaveCount(0);
  await act('background'); await expect(parameter('layout_background_done')).toHaveValue('1'); await act('observe'); await expect(parameter('layout_scroll_y')).toHaveValue('80');
  await preview.getByRole('button', { name: '暂停计时', exact: true }).click(); await preview.screenshot({ path: path.join(output, 'layout-background-task.png') });
  checks.push('实际输入焦点被几何动画/滚动清理而不提交；后台任务与用户滚轮使用相同有效滚动属性。');
  assert.equal(await fs.readFile(projectFile, 'utf8'), beforePreview); assert.deepEqual(await read(), saved);
  await close(); assert.deepEqual(await read(), saved);
  assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []); assert.deepEqual(errors, []); report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
  await preview?.screenshot({ path: path.join(output, 'failure-preview.png') }).catch(() => undefined);
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined); process.exitCode = 1;
} finally {
  try { await close(); } catch (error) { report.status = 'failed'; report.closeError = String(error); process.exitCode = 1; }
  if (previousContent === undefined) delete process.env.VNS_CONTENT_ROOT;
  else process.env.VNS_CONTENT_ROOT = previousContent;
  try {
    if (app) throw new Error('隔离编辑器仍在运行，不能删除本轮工程。');
    if (await fs.stat(output).catch(() => undefined)) {
      const cleanup = await cleanVerificationDirectories(output, ['project', 'profile']); report.cleanup = cleanup;
      if (cleanup.errors.length) throw new Error('本轮临时目录清理未完成。');
    }
  } catch (error) { report.status = 'failed'; report.cleanupError = String(error); process.exitCode = 1; }
  report.phase = phase; await fs.mkdir(output, { recursive: true }); await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json')); if (report.error) console.error(report.error);
}
