import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { componentRuntimeKey } from '../src/core/component-v2-state';
import { addGameRuntimeObject, gameRuntimeVisualPage } from '../src/core/game-runtime';
import { addGameRuntimeUiObject } from '../src/core/game-runtime-ui';
import { createProject, declaredUiComponents, projectSchema, type BlueprintGraph, type Project } from '../src/core/model';
import { parameterSetFor, storyParametersId } from '../src/core/parameter-sets';
import { latestProjectFormat } from '../src/core/project-format';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { validateProject } from '../src/core/validate';
import { loadProject } from '../src/desktop/project-store';
import {
  captureAuthorUiPage, closeAuthorUiElectron, createAuthorUiRun, launchAuthorUiElectron, readyAuthorUiWindow, saveAuthorUiFixture,
  type AuthorUiFixture, type AuthorUiProcess, type AuthorUiShot, type AuthorUiTheme,
} from './lib/author-ui-desktop-fixture';
import { fitBlueprintCanvas } from './lib/blueprint-canvas';
import { assertPopoverItemsReachable } from './lib/popover-acceptance';
import { expectWorkbenchSaved, workbenchSaveState } from './lib/ui-design-controls';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const timerName = '常驻计时器';
const parameterName = '计时秒数';

function prepare(fixture: AuthorUiFixture, logicOnly: boolean) {
  const project = createProject(fixture.project.name);
  project.schemaVersion = latestProjectFormat;
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  if (logicOnly) addGameRuntimeObject(project, '钟楼');
  else addGameRuntimeUiObject(project, '钟楼');
  return projectSchema.parse(project);
}

function clockTower(project: Project) {
  const canvas = gameRuntimeVisualPage(project);
  assert.ok(project.gameRuntime, '隔离工程缺少常驻对象。');
  assert.equal(project.gameRuntime.objects.length, 1);
  const object = project.gameRuntime.objects[0];
  assert.equal(object.name, '钟楼');
  if (!canvas) {
    assert.equal(object.uiObjectId, undefined);
    return { object, pageId: '', rootId: '' };
  }
  const owner = canvas.components.find(item => item.id === object.uiObjectId);
  assert.ok(owner?.objectRoot && !owner.parentId, '钟楼应关联常驻画布的顶层对象。');
  return { object, rootId: owner.id, pageId: canvas.id };
}

async function readSavedProject(fixture: AuthorUiFixture) {
  assert.equal(path.relative(fixture.projectFile, await fs.realpath(fixture.projectFile)), '');
  const session = await loadProject(fixture.projectFile, fixture.project.id, null);
  assert.equal(session.recovered, false, '验收需直接读取隔离工程主文件。');
  const project = session.project;
  assert.equal(project.id, fixture.project.id);
  assert.deepEqual(declaredUiComponents(project).flatMap(item => item.scriptBehaviors ?? []), [], '页面组件上出现了额外挂载。');
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  return project;
}

async function saveAndRead(page: Page, fixture: AuthorUiFixture) {
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
  const current = await page.evaluate(async () => (await window.studio?.getInitial())?.path);
  assert.ok(current && path.isAbsolute(current) && path.relative(fixture.projectFile, current) === '', '保存前需确认主窗口仍指向本轮隔离工程。');
  assert.equal(path.relative(fixture.projectFile, await fs.realpath(current)), '', '隔离工程路径发生变化。');
  await page.keyboard.press('Control+s');
  await expectWorkbenchSaved(page, 30_000);
  return readSavedProject(fixture);
}

function checkTimer(project: Project, original: Project) {
  const { object, pageId, rootId } = clockTower(project);
  const before = clockTower(original);
  assert.equal(pageId, before.pageId);
  assert.equal(rootId, before.rootId);
  assert.equal(object.id, before.object.id);
  assert.equal(object.components.length, 1, '钟楼应仅新增一个常驻挂载。');
  assert.equal(project.blueprints.length, 1, '应只创建一张组件蓝图。');
  assert.equal(project.variables.length, 1, '应只创建一个故事参数。');
  const [graph] = project.blueprints;
  const [parameter] = project.variables;
  const [mount] = object.components;
  assert.equal(graph.name, timerName);
  assert.equal(graph.kind, 'function');
  assert.equal(graph.script, undefined);
  const definition = graph.componentDefinition;
  assert.ok(definition?.version === 2);
  const timer = definition.events?.find(event => event.event === 'timer');
  assert.ok(timer && timer.entryNodeId, '计时事件缺少蓝图入口。');
  assert.equal(timer.intervalSeconds, 1);
  const field = definition.fields?.seconds;
  assert.ok(field?.type === 'variable', 'seconds 应为作品变量引用字段。');
  assert.equal(field.variableType, 'number');
  assert.equal(field.access, 'readWrite');
  assert.ok(definition.capabilities?.variables?.some(item => item.fieldId === 'seconds' && item.access === 'readWrite'));
  assert.equal(parameter.name, parameterName);
  assert.equal(parameter.type, 'number');
  assert.equal(parameterSetFor(project, parameter).id, storyParametersId);
  assert.equal(parameter.persistent, false);
  assert.equal(parameter.initial, 0);
  const behavior = mount.behavior;
  assert.ok(behavior?.definition && behavior.version === 2);
  assert.equal(behavior.id, mount.id);
  assert.equal(behavior.graphId, graph.id);
  assert.equal(behavior.event, 'timer');
  assert.deepEqual(behavior.inputs.seconds, { source: 'variable', variableId: parameter.id, access: 'readWrite' });

  const entry = graph.nodes.find(node => node.id === timer.entryNodeId && node.type === 'event');
  const write = graph.nodes.find(node => node.type === 'setComponentVariable' && node.properties.fieldId === 'seconds');
  assert.ok(entry && write, '需要定时事件入口和计时秒数写入节点。');
  for (const [source, target] of [['exec', 'exec_in'], ['elapsed', 'value']]) {
    assert.ok(graph.links.some(link => link.fromNodeId === entry.id && link.fromPinId === source
      && link.toNodeId === write.id && link.toPinId === target), `缺少计时器连线 ${source} → ${target}`);
  }
  const key = componentRuntimeKey({ pageId: '@game_runtime', pageToken: 0, hostId: object.id, mountId: mount.id });
  for (const seconds of [0.99, 1, 2]) {
    const preview = previewUiLogic(project, [], 'ui:main', {}, [{ kind: 'advance', seconds }], { timed: true });
    assert.equal(preview.incomplete, false, preview.stopReason);
    const instance = preview.componentRuntime.instances[key];
    assert.equal(instance?.graphId, graph.id);
    assert.equal(instance.timers[timer.id]?.count, Math.floor(seconds), `预演 ${seconds} 秒时的触发次数`);
    assert.equal(preview.variables[parameter.id], Math.floor(seconds), `预演 ${seconds} 秒时的计时秒数`);
  }
  return { graph, mount, parameter };
}

async function addTimer(workspace: Locator, shot: AuthorUiShot) {
  await workspace.getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
  const menu = workspace.locator('.ui-component-add-menu:popover-open');
  const blueprint = menu.locator('button[data-ui-add-option="runtime:new-blueprint"]');
  await expect(blueprint).toHaveAccessibleName('新建常驻蓝图');
  await expect(blueprint).toBeEnabled();
  await assertPopoverItemsReachable(menu, [blueprint]);
  const search = menu.getByRole('searchbox', { name: '搜索对象组件', exact: true });
  await search.fill(timerName);
  await expect(search).toHaveValue(timerName);
  await expect(blueprint).toHaveCount(0);
  const timer = menu.locator('button[data-ui-add-option="runtime:new-timer"]');
  await expect(timer).toHaveAttribute('aria-label', '新建常驻计时器');
  await expect(timer).toBeEnabled();
  await assertPopoverItemsReachable(menu, [timer]);
  await shot('01-搜索常驻计时器');
  await timer.click();
  await expect(menu).toHaveCount(0);
  await expect(workspace.locator('[data-runtime-mount] > details'), '新建后应自动展开常驻组件卡片。').toHaveJSProperty('open', true);
}

async function inspectTimer(workspace: Locator, timer: ReturnType<typeof checkTimer>) {
  const card = workspace.locator(`[data-runtime-component="${timer.mount.id}"]`);
  await expect(card).toBeVisible();
  await expect(card.getByRole('checkbox', { name: '启用常驻计时器', exact: true })).toBeChecked();
  const events = card.getByLabel('常驻组件事件', { exact: true });
  await expect(events).toContainText(/定时\s*·\s*1\s*秒/u);
  const binding = card.locator('[data-ui-behavior-pin="seconds"] select[data-parameter-reference-search]');
  await expect(binding).toBeVisible();
  await expect(binding).toHaveValue(timer.parameter.id);
  await expect(binding.locator('option:checked')).toHaveText(parameterName);
  const open = card.getByRole('button', { name: '打开常驻计时器定义', exact: true });
  await card.scrollIntoViewIfNeeded();
  await expect(open).toBeInViewport();
  await expect(events).toBeInViewport();
  await expect(binding).toBeInViewport({ ratio: .95 });
  return open;
}

async function inspectCanvas(page: Page, graph: BlueprintGraph) {
  const canvas = page.getByLabel('蓝图节点画布', { exact: true });
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await expect(canvas).toHaveAttribute('data-graph-id', graph.id);
  await expect(canvas.locator('.react-flow__node')).toHaveCount(graph.nodes.length);
  await fitBlueprintCanvas(page);
  for (const node of graph.nodes) {
    const card = canvas.locator(`.react-flow__node[data-id="${node.id}"]`);
    await expect(card).toBeVisible();
    await expect(card).toBeInViewport({ ratio: .95 });
  }
  await expect(canvas.locator('.react-flow__edge')).toHaveCount(graph.links.length);
  for (const link of graph.links) {
    const wire = canvas.locator(`.react-flow__edge[data-id="${link.id}"] .react-flow__edge-path`);
    await expect.poll(() => wire.evaluate(curve => {
      if (!(curve instanceof SVGPathElement)) return false;
      const matrix = curve.getScreenCTM();
      const bounds = curve.closest('.react-flow')?.getBoundingClientRect();
      const length = curve.getTotalLength();
      if (!matrix || !bounds || length <= 0) return false;
      const midpoint = curve.getPointAtLength(length / 2).matrixTransform(matrix);
      const style = getComputedStyle(curve);
      return style.visibility === 'visible' && style.stroke !== 'none' && Number(style.strokeOpacity) > 0
        && parseFloat(style.strokeWidth) > 0 && curve.checkVisibility({ opacityProperty: true })
        && midpoint.x > bounds.left && midpoint.x < bounds.right && midpoint.y > bounds.top && midpoint.y < bounds.bottom;
    }), { message: `画布应显示连线 ${link.fromPinId} → ${link.toPinId}` }).toBe(true);
  }
}

async function exercise(page: Page, fixture: AuthorUiFixture, original: Project, shot: AuthorUiShot) {
  const { object, pageId, rootId } = clockTower(original);
  assert.deepEqual(object.components, []);
  assert.deepEqual(original.blueprints, []);
  assert.deepEqual(original.variables, []);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('添加页面').click();
  const pages = page.getByRole('dialog', { name: '添加页面', exact: true });
  await pages.getByLabel('搜索编辑页', { exact: true }).fill('游戏运行时常驻对象');
  await pages.getByRole('button', { name: '游戏运行时常驻对象', exact: true }).click();
  const workspace = page.locator('[data-game-runtime-editor]');
  await expect(workspace).toBeVisible({ timeout: 30_000 });
  if (!pageId) {
    const add = workspace.getByRole('combobox', { name: '添加常驻组件', exact: true });
    const attach = workspace.getByRole('button', { name: '挂载常驻组件', exact: true });
    await add.selectOption({ label: '新建常驻计时器' });
    await attach.click();
    const saved = await saveAndRead(page, fixture);
    const timer = checkTimer(saved, original);
    await inspectTimer(workspace, timer);
    await add.selectOption({ label: '新建常驻蓝图' });
    await attach.click();
    const both = await saveAndRead(page, fixture);
    const blank = both.blueprints.find(graph => graph.name === '常驻蓝图');
    assert.ok(blank);
    assert.deepEqual(both.variables, saved.variables);
    const mounts = clockTower(both).object.components;
    assert.equal(mounts.length, 2);
    assert.equal(mounts[1].behavior?.graphId, blank.id);
    assert.equal(mounts[1].behavior?.event, 'show');
    await expect(workspace.getByRole('article', { name: '常驻蓝图', exact: true })).toContainText('游戏启动');
    await shot('独立逻辑对象');
    await workspace.getByRole('button', { name: '添加常驻对象', exact: true }).click();
    await add.selectOption(`graph:${timer.graph.id}`);
    await attach.click();
    const create = workspace.getByRole('button', { name: '新建并关联「计时秒数」参数', exact: true });
    await expect(create).toBeVisible();
    await shot('复用时选择参数');
    await create.click();
    const reference = workspace.locator('[data-ui-behavior-pin="seconds"] select[data-parameter-reference-search]');
    await expect(reference.locator('option:checked')).toHaveText('计时秒数 2');
    await button('撤销').click();
    await expect(create).toBeVisible();
    await button('重做').click();
    await expect(reference.locator('option:checked')).toHaveText('计时秒数 2');
    const shared = await saveAndRead(page, fixture);
    assert.deepEqual(shared.blueprints, both.blueprints);
    assert.equal(shared.variables.length, 2);
    const owners = shared.gameRuntime!.objects;
    assert.equal(owners.length, 2);
    assert.deepEqual(owners[0], both.gameRuntime!.objects[0]);
    const copy = owners[1].components[0].behavior;
    assert.equal(copy?.graphId, timer.graph.id);
    assert.deepEqual(copy?.inputs.seconds, { source: 'variable', variableId: shared.variables[1].id, access: 'readWrite' });
    const values = previewUiLogic(shared, [], 'ui:main', {}, [{ kind: 'advance', seconds: 1.1 }], { timed: true });
    assert.equal(values.incomplete, false);
    assert.deepEqual(shared.variables.map(variable => values.variables[variable.id]), [1, 1]);
    await shot('同图独立参数');
    return shared;
  }
  await expect(workspace).toHaveAttribute('data-runtime-page', pageId);
  const row = workspace.locator(`[data-hierarchy-id="${rootId}"]`);
  const summary = row.locator('[data-ui-hierarchy-summary]');
  await row.locator('.ui-hierarchy-caption').click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await expect(summary).toHaveText('未添加组件');
  await expectWorkbenchSaved(page);

  await addTimer(workspace, shot);
  await expect(summary).toContainText(timerName);
  const created = await saveAndRead(page, fixture);
  const timer = checkTimer(created, original);
  await inspectTimer(workspace, timer);
  await shot('02-自动展开与参数绑定');

  await button('撤销').click();
  await expect(summary).toHaveText('未添加组件');
  await expect(workspace.locator('[data-runtime-mount]')).toHaveCount(0);
  const undone = await saveAndRead(page, fixture);
  assert.deepEqual(undone.gameRuntime, original.gameRuntime);
  assert.deepEqual(undone.blueprints, original.blueprints);
  assert.deepEqual(undone.variables, original.variables);
  await shot('03-撤销常驻计时器');

  await button('重做').click();
  await expect(summary).toContainText(timerName);
  const restored = await saveAndRead(page, fixture);
  assert.deepEqual(restored.gameRuntime, created.gameRuntime);
  assert.deepEqual(restored.blueprints, created.blueprints);
  assert.deepEqual(restored.variables, created.variables);
  await openDisclosureAncestors(workspace.locator(`[data-runtime-component="${timer.mount.id}"]`));
  const open = await inspectTimer(workspace, timer);
  await shot('04-重做常驻计时器');
  await open.click();
  await inspectCanvas(page, timer.graph);
  const definition = page.getByLabel('常驻组件定义', { exact: true });
  await expect(definition).toContainText('已挂载到「钟楼」');
  const interval = definition.getByLabel('间隔秒数', { exact: true });
  await expect(interval).toBeInViewport();
  await expect(interval).toHaveValue('1');
  const timerLabel = page.getByLabel('蓝图节点画布', { exact: true }).locator('[data-pin-id="exec"] .blueprint-pin-label');
  await expect(timerLabel).toHaveText('每 1 秒');
  await expectWorkbenchSaved(page);
  await shot('05-常驻计时器蓝图画布');
  await interval.focus();
  await interval.press('Control+a');
  await interval.pressSequentially('0.5');
  await interval.press('Tab');
  await expect(timerLabel).toHaveText('每 0.5 秒');
  const edited = await saveAndRead(page, fixture);
  const halfSecond = previewUiLogic(edited, [], 'ui:main', {}, [{ kind: 'advance', seconds: .75 }], { timed: true });
  assert.equal(halfSecond.incomplete, false);
  assert.equal(halfSecond.variables[timer.parameter.id], .5);
  await shot('06-半秒定时');

  await page.locator('[data-workspace-tab="gameRuntime"]').click();
  await row.locator('.ui-hierarchy-caption').click();
  await workspace.getByRole('button', { name: '为当前对象添加组件', exact: true }).click();
  const menu = workspace.locator('.ui-component-add-menu:popover-open');
  await menu.getByRole('searchbox', { name: '搜索对象组件', exact: true }).fill('新建常驻蓝图');
  await menu.getByRole('button', { name: '新建常驻蓝图', exact: true }).click();
  const openBlank = workspace.getByRole('button', { name: '打开常驻蓝图定义', exact: true });
  await expect(openBlank).toBeVisible();
  const both = await saveAndRead(page, fixture);
  assert.deepEqual(both.variables, restored.variables);
  assert.equal(both.blueprints.length, 2);
  const blank = both.blueprints.find(graph => graph.name === '常驻蓝图');
  assert.ok(blank && blank.nodes.length === 1 && blank.nodes[0].type === 'event');
  const mounts = clockTower(both).object.components;
  assert.equal(mounts.length, 2);
  assert.equal(mounts.find(mount => mount.behavior?.graphId === blank.id)?.behavior?.event, 'show');
  await openBlank.click();
  await inspectCanvas(page, blank);
  await expect(page.getByLabel('蓝图节点画布', { exact: true }).locator('[data-pin-id="exec"] .blueprint-pin-label')).toHaveText('游戏启动 · 开始');
  await expectWorkbenchSaved(page);
  await shot('07-常驻蓝图启动入口');
  return both;
}

assert.deepEqual(process.argv.slice(2), []);
assert.ok(!process.env.VNS_INSTALLED_EXE && !process.env.VNS_DEV_URL, '只验收本仓库开发构建。');
const output = await createAuthorUiRun(root);
const scratch = path.join(output, 'scratch');
const environment = new Map<string, string | undefined>();
const records: AuthorUiProcess[] = [];

async function run(theme: AuthorUiTheme, logicOnly = false) {
  const label = theme === 'codexDark' ? '深色' : '浅色';
  const fixture = await saveAuthorUiFixture(path.join(scratch, theme + (logicOnly ? '-list' : '')), `${label}常驻组件`, input => prepare(input, logicOnly));
  const original = await readSavedProject(fixture);
  assert.equal(!!gameRuntimeVisualPage(original), !logicOnly);
  const display = { width: 1440, height: 900, scale: 1, theme };
  const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
  const errors: string[] = [];
  records.push(record);
  const app = await launchAuthorUiElectron(root, fixture, display, record);
  let saved: Project;
  try {
    app.context().on('weberror', event => errors.push(event.error().message));
    const page = await app.firstWindow({ timeout: 30_000 });
    await readyAuthorUiWindow(app, page, root, fixture, display, record);
    saved = await exercise(page, fixture, original, async name => {
      const { png } = await captureAuthorUiPage(app, page, page, root, fixture);
      await fs.writeFile(path.join(output, `${label}-${name}.png`), png, { flag: 'wx' });
    });
  } finally {
    await closeAuthorUiElectron(app, record);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(await readSavedProject(fixture), saved, '打开定义并退出后应保留两张蓝图和挂载。');
  console.log(logicOnly ? `${label}主题通过独立对象列表新建、挂载、读盘和计时检查。` : `${label}主题通过常驻计时器创建、撤销重做、读盘、计时预演及蓝图画布检查。`);
}

try {
  for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) {
    environment.set(key, process.env[key]);
    const directory = path.join(scratch, key);
    await fs.mkdir(directory, { recursive: true });
    process.env[key] = directory;
  }
  for (const theme of ['codexDark', 'codexLight'] as const) {
    await run(theme);
    await run(theme, true);
  }
} finally {
  for (const [key, value] of environment) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  assert.ok(records.every(record => record.pid === undefined || record.closeObserved), '隔离进程尚未确认退出，保留临时目录 ' + scratch);
  assert.equal(path.relative(output, await fs.realpath(output)), '', '验收目录发生变化，拒绝清理。');
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  assert.deepEqual(cleanup.errors, []);
  console.log('常驻组件截图目录 ' + output);
}
