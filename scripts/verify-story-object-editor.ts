import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { createBlueprintGraph } from '../src/core/blueprint';
import { defaultShowCharacter } from '../src/core/character-presets';
import { addGameRuntimeObject } from '../src/core/game-runtime';
import { createGameRuntimeBlueprint } from '../src/core/game-runtime-blueprint-authoring';
import { projectSchema, type Project } from '../src/core/model';
import { latestProjectFormat } from '../src/core/project-format';
import { sameProjectValue } from '../src/core/project-history';
import { storyObjectLinks } from '../src/core/story-object-link';
import { storyObjectKey, type StoryObjectTarget } from '../src/core/story-object-schema';
import { storyObjectDefinitions, storyObjectProblems } from '../src/core/story-objects';
import { validateProject } from '../src/core/validate';
import { createVisualObject } from '../src/core/visual-object';
import { loadProject } from '../src/desktop/project-store';
import {
  captureAuthorUiPage, closeAuthorUiElectron, createAuthorUiRun, launchAuthorUiElectron, readyAuthorUiWindow, saveAuthorUiFixture,
  type AuthorUiFixture, type AuthorUiProcess, type AuthorUiShot, type AuthorUiTheme,
} from './lib/author-ui-desktop-fixture';
import { fitBlueprintCanvas } from './lib/blueprint-canvas';
import { openStoryMode } from './lib/story-workspace';
import { workbenchSaveState } from './lib/ui-design-controls';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const actor = { kind: 'actor', characterId: 'keeper', instanceId: '2' } as const;
const paper = { kind: 'visual', instanceId: 'note' } as const;
const yard = { kind: 'scene', sceneId: 'courtyard' } as const;
const button = (scope: Locator | Page, name: string) => scope.getByRole('button', { name, exact: true });
const region = (scope: Locator | Page, name: string) => scope.getByRole('region', { name, exact: true });
const dialogOn = (page: Page) => page.getByRole('dialog', { name: '在场组件', exact: true });

async function prepare({ project, fixtureDirectory }: AuthorUiFixture) {
  project.schemaVersion = latestProjectFormat;
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  const portrait = new PNG({ width: 120, height: 220 });
  portrait.data.fill(255);
  await fs.mkdir(path.join(fixtureDirectory, 'assets'), { recursive: true });
  await fs.writeFile(path.join(fixtureDirectory, 'assets', 'keeper.png'), PNG.sync.write(portrait), { flag: 'wx' });
  project.assets.push({ id: 'keeper_img', kind: 'image', name: '守灯人立绘', path: 'assets/keeper.png', width: 120, height: 220 });
  project.characters.push({ id: actor.characterId, name: '守灯人', color: '#8cbbd2', expressions: [{ id: 'pose', name: '通常', assetId: 'keeper_img' }] });
  const show = (instanceId?: string) => defaultShowCharacter({
    characterId: actor.characterId, expressionId: 'pose', instanceId, presetId: instanceId ? 'right' : 'left',
    lifetime: 'persistent', transition: 'none', duration: 0, wait: false,
  });
  const note = createVisualObject('text');
  Object.assign(note, { instanceId: paper.instanceId, name: '纸条', text: '黄昏再见', width: .24, height: .12, persistent: true });
  Object.assign(note.keyframes[0], { x: .5, y: .26 });
  const passage = project.nodes.find(node => node.kind === 'passage');
  const ending = project.nodes.find(node => node.kind === 'end');
  assert.ok(passage && ending);
  passage.lines = [
    { id: 'arrival', text: '灯亮了，窗户上映出守灯人的影子。', actions: [show(), show(actor.instanceId), note, { kind: 'pause', seconds: 1.25 }] },
    { id: 'waiting', text: '他拿起桌上的纸条。', actions: [] },
    { id: 'departure', text: '他收起了纸条。', actions: [{ kind: 'pause', seconds: .25 }, { kind: 'hideVisual', instanceId: paper.instanceId, wait: false }] },
  ];
  project.scenes.push({ id: yard.sceneId, name: '庭院', chapterId: project.scenes[0].chapterId });
  ending.sceneId = yard.sceneId;
  const clock = addGameRuntimeObject(project, '钟楼');
  createGameRuntimeBlueprint(project, clock.id, 'blueprint');
  const script = createBlueprintGraph('function', '脚本组件');
  const source = 'function shown(): void { setState("count", 1); }';
  script.nodes = [];
  script.script = { language: 'vns-ts', version: 2, source };
  Object.assign(script, behaviorScriptPins(compileBehaviorScript(source, { version: 2 })));
  script.componentDefinition = {
    version: 2, events: [{ id: 'shown', event: 'show', scriptFunction: 'shown' }],
    state: [{ id: 'count', name: '次数', type: 'number', initial: 0 }],
  };
  project.blueprints.push(script, createBlueprintGraph('function', '普通函数'));
  return projectSchema.parse(project);
}

function owner(project: Project, target: StoryObjectTarget) {
  const key = storyObjectKey(target);
  const object = project.storyObjects?.find(item => storyObjectKey(item.target) === key);
  assert.ok(object, `缺少在场对象 ${key}`);
  return object;
}

async function readSavedProject(fixture: AuthorUiFixture) {
  assert.equal(path.relative(fixture.projectFile, await fs.realpath(fixture.projectFile)), '');
  const session = await loadProject(fixture.projectFile, fixture.project.id, null);
  assert.equal(session.recovered, false, '应读取隔离工程主文件。');
  const project = session.project;
  assert.equal(project.id, fixture.project.id);
  assert.deepEqual(storyObjectProblems(project), []);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  assert.ok(sameProjectValue(project.nodes, fixture.project.nodes), '挂载组件不应修改本句指令或事件。');
  assert.ok(sameProjectValue(project.gameRuntime, fixture.project.gameRuntime), '常驻对象的挂载发生了变化。');
  assert.ok(sameProjectValue(project.ui, fixture.project.ui), '页面内容发生了变化。');
  return project;
}

async function saveAndRead(page: Page, fixture: AuthorUiFixture) {
  const state = workbenchSaveState(page);
  await expect(state).toHaveAttribute('data-unsaved', 'true');
  const file = await page.evaluate(async () => (await window.studio?.getInitial())?.path);
  assert.ok(file && path.isAbsolute(file) && path.relative(fixture.projectFile, file) === '', '仅允许保存本轮隔离工程。');
  assert.equal(path.relative(fixture.projectFile, await fs.realpath(file)), '');
  await page.keyboard.press('Control+s');
  await expect(state).toHaveAttribute('data-unsaved', 'false', { timeout: 30_000 });
  await expect(state).toHaveText('已保存');
  return readSavedProject(fixture);
}

async function openFromLine(page: Page, lineId = 'waiting') {
  await openStoryMode(page, 'script');
  await page.locator(`#line-${lineId} .dialogue-input`).click();
  const quick = region(page, '本句快捷操作');
  await expect(button(quick, '对象事件')).toBeVisible();
  await button(quick, '在场组件').click();
  const dialog = dialogOn(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

async function narrowWindow(app: ElectronApplication, page: Page, target: Locator, shot: AuthorUiShot, name = '02-窄窗参数') {
  const handle = await app.browserWindow(page);
  try {
    const before = await handle.evaluate(window => ({ minimum: window.getMinimumSize(), size: window.getContentSize() }));
    try {
      await handle.evaluate(window => { window.setMinimumSize(480, 540); window.setContentSize(550, 760); });
      await expect.poll(() => page.evaluate(() => Math.abs(innerWidth - 550))).toBeLessThanOrEqual(2);
      const dialog = dialogOn(page);
      await expect(dialog.getByRole('searchbox')).toBeInViewport();
      await target.scrollIntoViewIfNeeded();
      await expect(target).toBeInViewport({ ratio: .95 });
      const panels = dialog.locator('.story-object-dialog, .story-object-list, .story-object-inspector');
      await expect(panels).toHaveCount(3);
      await expect.poll(() => panels.evaluateAll(items => items.every(item => item.scrollWidth <= item.clientWidth + 1))).toBe(true);
      await shot(name);
    } finally {
      await handle.evaluate((window, bounds) => {
        window.setMinimumSize(bounds.minimum[0], bounds.minimum[1]);
        window.setContentSize(bounds.size[0], bounds.size[1]);
      }, before);
      await expect.poll(() => page.evaluate(width => Math.abs(innerWidth - width), before.size[0])).toBeLessThanOrEqual(2);
    }
  } finally {
    await handle.dispose();
  }
}

async function checkTimer(app: ElectronApplication, page: Page, fixture: AuthorUiFixture, original: Project, shot: AuthorUiShot) {
  const dialog = await openFromLine(page);
  const current = region(dialog, '本句在场');
  await expect(button(current, '场景 · 第一章 / 开场')).toHaveAttribute('aria-pressed', 'true');
  for (const label of ['角色 · 守灯人 · 第 1 个', '角色 · 守灯人 · 第 2 个', '道具 · 纸条']) await expect(button(current, label)).toBeVisible();
  await expect(button(region(dialog, '场景'), '场景 · 第一章 / 庭院')).toBeVisible();
  const reuse = dialog.getByLabel('复用已有蓝图', { exact: true });
  await expect(reuse.locator('option')).toHaveText(['复用已有蓝图…', '常驻蓝图']);
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
  const add = button(dialog, '新建在场计时器');
  await add.click();
  const card = dialog.getByRole('article', { name: '在场计时器', exact: true });
  await expect(card.getByLabel('在场组件事件')).toContainText('定时 · 每 1 秒');
  const created = await saveAndRead(page, fixture);
  assert.equal(created.storyObjects?.length, 1);
  assert.equal(created.blueprints.length, original.blueprints.length + 1);
  assert.equal(created.variables.length, 1);
  const scene = { kind: 'scene', sceneId: original.scenes[0].id } as const;
  const [component] = owner(created, scene).components;
  const graph = created.blueprints.find(item => item.id === component.graphId);
  assert.ok(graph && !graph.script && graph.name === '在场计时器' && graph.componentDefinition?.version === 2);
  const tick = graph.componentDefinition.events?.find(event => event.event === 'timer');
  assert.ok(tick?.entryNodeId && tick.intervalSeconds === 1);
  const write = graph.nodes.find(node => node.type === 'setComponentVariable' && node.properties.fieldId === 'seconds');
  assert.ok(write);
  for (const [source, target] of [['exec', 'exec_in'], ['elapsed', 'value']]) {
    assert.ok(graph.links.some(link => link.fromNodeId === tick.entryNodeId && link.fromPinId === source && link.toNodeId === write.id && link.toPinId === target));
  }
  const [seconds] = created.variables;
  assert.equal(seconds.name, '计时秒数');
  assert.deepEqual(component.inputs.seconds, { source: 'variable', variableId: seconds.id, access: 'readWrite' });
  const binding = card.locator('[data-ui-behavior-pin="seconds"] select[data-parameter-reference-search]');
  await expect(binding).toHaveValue(seconds.id);
  await shot('01-场景计时器');
  await narrowWindow(app, page, binding, shot);
  await add.press('Control+z');
  await expect(card).toHaveCount(0);
  const undone = await saveAndRead(page, fixture);
  assert.deepEqual(undone.storyObjects, original.storyObjects);
  assert.deepEqual(undone.variables, original.variables);
  assert.deepEqual(undone.blueprints, original.blueprints);
  await add.press('Control+y');
  await expect(binding).toHaveValue(seconds.id);
  const search = dialog.getByRole('searchbox', { name: '搜索在场对象' });
  await search.fill('守灯人 第2个');
  await expect(current.getByRole('button')).toHaveCount(1);
  await button(current, '角色 · 守灯人 · 第 2 个').click();
  await search.clear();
  await reuse.selectOption(graph.id);
  await button(dialog, '添加组件').click();
  const create = button(card, '新建并关联「计时秒数」参数');
  await create.click();
  await expect(binding.locator('option:checked')).toHaveText('计时秒数 2');
  await add.press('Control+z');
  await expect(create).toBeVisible();
  await add.press('Control+y');
  await expect(binding.locator('option:checked')).toHaveText('计时秒数 2');
  await binding.selectOption(seconds.id);
  await expect(binding).toHaveValue(seconds.id);
  await add.press('Control+z');
  await expect(binding.locator('option:checked')).toHaveText('计时秒数 2');
  const enabled = card.getByRole('checkbox', { name: '启用在场计时器' });
  await enabled.uncheck();
  const reused = await saveAndRead(page, fixture);
  assert.deepEqual(reused.blueprints, created.blueprints);
  assert.deepEqual(owner(reused, scene), owner(created, scene));
  assert.equal(reused.storyObjects?.length, 2);
  assert.equal(reused.variables.length, 2);
  const [copy] = owner(reused, actor).components;
  assert.equal(copy.graphId, graph.id);
  assert.equal(copy.enabled, false);
  assert.deepEqual(copy.inputs.seconds, { source: 'variable', variableId: reused.variables[1].id, access: 'readWrite' });
  await shot('03-第二个角色复用');
  const toggle = button(dialog, '预演记录');
  await toggle.click();
  await expect(region(dialog, '预演记录')).toContainText('在场计时器 · 已停用');
  await expect(region(dialog, '预演记录').getByRole('list', { name: '触发顺序' })).toHaveCount(0);
  await toggle.click();
  await enabled.press('Control+z');
  await expect(enabled).toBeChecked();
  await button(card, '移除在场计时器').click();
  await expect(card).toHaveCount(0);
  const removed = await saveAndRead(page, fixture);
  assert.deepEqual(removed.storyObjects, created.storyObjects);
  assert.deepEqual(removed.variables, reused.variables);
  assert.deepEqual(removed.blueprints, created.blueprints);
  await add.press('Control+z');
  await expect(enabled).toBeChecked();
  await expect(card).toHaveAttribute('data-story-component', copy.id);
  await expect(binding).toHaveValue(reused.variables[1].id);
}

async function inspectBlueprint(page: Page, graphId: string, title: string, definition: string) {
  const canvas = page.getByLabel('蓝图节点画布', { exact: true });
  await expect(canvas).toHaveAttribute('data-graph-id', graphId, { timeout: 30_000 });
  await fitBlueprintCanvas(page);
  await expect(canvas.locator('.react-flow__node .graph-node-title > strong')).toHaveText(title);
  await expect(canvas.locator('[data-pin-id="exec"] .blueprint-pin-label')).toHaveText(`${title} · 开始`);
  const events = region(region(page, definition), '组件多事件');
  await expect(events.locator('legend')).toHaveText(title);
  return { canvas, events };
}

async function checkBlueprint(page: Page, fixture: AuthorUiFixture, shot: AuthorUiShot) {
  const dialog = dialogOn(page);
  await button(dialog, '道具 · 纸条').click();
  await button(dialog, '新建在场蓝图').click();
  const card = dialog.getByRole('article', { name: '在场蓝图', exact: true });
  await expect(card.getByLabel('在场组件事件')).toHaveText('对象进入');
  const created = await saveAndRead(page, fixture);
  const object = owner(created, paper);
  const [component] = object.components;
  assert.equal(component.event, 'show');
  await button(card, '打开蓝图').click();
  const { canvas, events } = await inspectBlueprint(page, component.graphId, '对象进入', '在场组件定义');
  await button(events, '添加事件').click();
  const trigger = events.locator('fieldset.component-v2-event').last().getByLabel('触发时机', { exact: true });
  await trigger.selectOption('hide');
  await expect(events.locator('legend')).toHaveText(['对象进入', '对象离开']);
  await fitBlueprintCanvas(page);
  await expect(canvas.locator('.graph-node-title > strong')).toHaveText(['对象进入', '对象离开']);
  await expect(canvas.locator('[data-pin-id="exec"] .blueprint-pin-label')).toHaveText(['对象进入 · 开始', '对象离开 · 开始']);
  const edited = await saveAndRead(page, fixture);
  const graph = edited.blueprints.find(item => item.id === component.graphId);
  assert.ok(graph?.componentDefinition?.version === 2 && !graph.script);
  assert.deepEqual(graph.componentDefinition.events?.map(event => event.event), ['show', 'hide']);
  await shot('04-对象进入和离开');
  await region(page, '模块调用位置').getByRole('button', { name: /在场组件.*道具.*纸条/u }).click();
  await expect(region(dialog, '在场组件设置')).toHaveAttribute('data-story-object', object.id);
  await expect(card).toHaveAttribute('data-story-component', component.id);
  await expect(card).toBeFocused();
  await expect(button(dialog, '预演记录')).toHaveCount(0);
  await expect(card.getByLabel('在场组件事件').locator('li')).toHaveText(['对象进入', '对象离开']);
  await shot('05-用法定位');
  await button(dialog, '关闭在场组件').click();
}

async function removePaperAndOpen(page: Page) {
  await openStoryMode(page, 'script');
  const row = page.locator('#line-arrival');
  await row.locator('.dialogue-input').click();
  const chip = row.locator('.line-effect-chip[data-action-kind="visual"]');
  await chip.click();
  await button(row, '删除动作').click();
  await expect(chip).toHaveCount(0);
  await page.locator('#line-waiting .dialogue-input').click();
  await button(region(page, '本句快捷操作'), '在场组件').click();
  const dialog = dialogOn(page);
  const missing = button(region(dialog, '目标缺失'), '道具已移除 · note');
  await missing.click();
  return { dialog, missing };
}

async function checkMissingAndShared(page: Page, fixture: AuthorUiFixture, shot: AuthorUiShot) {
  const { dialog, missing } = await removePaperAndOpen(page);
  await expect(region(dialog, '在场组件设置').getByRole('status')).toContainText('目标已不存在');
  await expect(button(dialog, '新建在场蓝图')).toHaveCount(0);
  const toggle = button(dialog, '预演记录');
  await toggle.click();
  await expect(region(dialog, '预演记录')).toContainText('预演不完整');
  await expect(region(dialog, '预演记录')).toContainText('目标已不存在');
  await shot('06-缺失目标');
  await toggle.click();
  await button(dialog, '移除在场蓝图').click();
  await expect(missing).toHaveCount(0);
  const close = button(dialog, '关闭在场组件');
  await close.press('Control+z');
  await expect(missing).toHaveAttribute('aria-pressed', 'true');
  await close.press('Control+z');
  await expect(button(region(dialog, '本句在场'), '道具 · 纸条')).toHaveAttribute('aria-pressed', 'true');
  const yardLabel = '场景 · 第一章 / 庭院';
  await button(dialog, yardLabel).click();
  const shared = fixture.project.blueprints.find(graph => graph.name === '常驻蓝图');
  assert.ok(shared);
  await dialog.getByLabel('复用已有蓝图').selectOption(shared.id);
  await button(dialog, '添加组件').click();
  await expect(button(region(dialog, '已挂载'), yardLabel)).toHaveAttribute('aria-pressed', 'true');
  const saved = await saveAndRead(page, fixture);
  assert.equal(saved.storyObjects?.length, 4);
  assert.equal(owner(saved, yard).components[0].graphId, shared.id);
  assert.equal(owner(saved, paper).components.length, 1);
  assert.ok(sameProjectValue(saved.blueprints.find(graph => graph.id === shared.id), shared));
  await button(dialog, '打开蓝图').click();
  const { events } = await inspectBlueprint(page, shared.id, '组件启动', '常驻与在场组件定义');
  await expect(events.getByLabel('触发时机', { exact: true }).locator('option[value="hide"]')).toHaveText('组件停止');
  await shot('07-常驻与在场共用');
}

async function checkPresenceAndRetarget(page: Page, fixture: AuthorUiFixture, shot: AuthorUiShot) {
  const dialog = await openFromLine(page);
  await button(dialog, '道具 · 纸条').click();
  const create = button(dialog, '新建在场开关');
  const card = dialog.getByRole('article', { name: '在场开关', exact: true });
  await create.click();
  await expect(card.getByLabel('在场组件事件').locator('li')).toHaveText(['对象进入', '对象离开']);
  const binding = card.locator('[data-ui-behavior-pin="present"] select[data-parameter-reference-search]');
  await expect(binding.locator('option:checked')).toHaveText('是否在场');
  await create.press('Control+z');
  await expect(card).toHaveCount(0);
  await create.press('Control+y');
  const saved = await saveAndRead(page, fixture);
  const object = owner(saved, paper);
  assert.equal(object.components.length, 2);
  const parameter = saved.variables.find(variable => variable.name === '是否在场');
  assert.ok(parameter && parameter.type === 'boolean' && parameter.initial === false);
  assert.deepEqual(object.components[1].inputs.present, { source: 'variable', variableId: parameter.id, access: 'readWrite' });
  const close = button(dialog, '关闭在场组件');
  await close.click();
  const { missing } = await removePaperAndOpen(page);
  const target = dialog.getByLabel('重新指定目标', { exact: true });
  const confirm = button(dialog, '确认重新指定');
  await expect(confirm).toBeDisabled();
  const first = '角色 · 守灯人 · 第 1 个';
  await expect(target.locator('option')).toHaveText(['选择尚未挂载组件的目标…', first]);
  await target.selectOption({ label: first });
  await shot('08-重新指定目标');
  await confirm.click();
  await expect(missing).toHaveCount(0);
  await expect(button(dialog, first)).toHaveAttribute('aria-pressed', 'true');
  await expect(region(dialog, '在场组件设置')).toHaveAttribute('data-story-object', object.id);
  for (const component of object.components) await expect(dialog.locator(`[data-story-component="${component.id}"]`)).toBeVisible();
  await expect(binding).toHaveValue(parameter.id);
  await close.press('Control+z');
  await expect(missing).toHaveAttribute('aria-pressed', 'true');
  await expect(binding).toHaveValue(parameter.id);
  await close.press('Control+z');
  await expect(button(dialog, '道具 · 纸条')).toHaveAttribute('aria-pressed', 'true');
  await close.click();
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
  return saved;
}

async function checkTrace(app: ElectronApplication, page: Page, saved: Project, shot: AuthorUiShot) {
  const scene = owner(saved, { kind: 'scene', sceneId: saved.scenes[0].id });
  const object = owner(saved, paper);
  const presence = object.components[1];
  const graph = saved.blueprints.find(item => item.id === presence.graphId);
  assert.ok(graph?.componentDefinition?.version === 2);
  const leave = graph.componentDefinition.events?.find(event => event.event === 'hide');
  assert.ok(leave?.entryNodeId && graph.nodes.some(node => node.id === leave.entryNodeId));
  const dialog = await openFromLine(page);
  const toggle = button(dialog, '预演记录');
  const trace = region(dialog, '预演记录');
  const states = trace.getByRole('list', { name: '当前状态', exact: true });
  const events = trace.getByRole('list', { name: '触发顺序', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(trace).toHaveCount(0);
  await toggle.click();
  await expect(trace).toHaveAttribute('data-trace-host', scene.id);
  await expect(trace).toContainText('前文只累计明确等待');
  await expect(trace).toContainText('第 2 句');
  await expect(states).toHaveText('在场计时器 · 活跃');
  await expect(events.getByRole('listitem')).toHaveAttribute('data-trace-mount', scene.components[0].id);
  await expect(events).toContainText('第 1 句');
  await expect(events).toContainText('+1 秒');
  await expect(events).toContainText('第 1 次触发 · 累计 1 秒');
  await expect(events.locator('.story-trace-change')).toHaveText('参数「计时秒数」0 → 1');
  await shot('09-前文等待与计时');
  await button(dialog, '角色 · 守灯人 · 第 2 个').click();
  await expect(trace).toHaveAttribute('data-trace-host', owner(saved, actor).id);
  await expect(events.locator('.story-trace-change')).toHaveText('参数「计时秒数 2」0 → 1');
  await button(dialog, '道具 · 纸条').click();
  await expect(trace).toHaveAttribute('data-trace-host', object.id);
  await expect(states.getByRole('listitem')).toHaveText(['在场蓝图 · 活跃', '在场开关 · 活跃']);
  await expect(events.getByRole('button')).toHaveText(['在场蓝图 · 对象进入', '在场开关 · 对象进入']);
  const change = events.locator('.story-trace-change');
  await expect(change).toHaveText('参数「是否在场」假 → 真');
  await change.scrollIntoViewIfNeeded();
  await expect(change).toBeInViewport({ ratio: .95 });
  await shot('10-纸条进入与参数写入');
  await narrowWindow(app, page, change, shot, '11-窄窗预演记录');
  await toggle.click();
  await expect(trace).toHaveCount(0);
  await button(dialog, '关闭在场组件').click();
  await openFromLine(page, 'departure');
  await button(region(dialog, '已挂载'), '道具 · 纸条').click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(states.getByRole('listitem')).toHaveText(['在场蓝图 · 未激活', '在场开关 · 未激活']);
  await expect(events.getByRole('button')).toHaveText(['在场蓝图 · 对象进入', '在场开关 · 对象进入', '在场蓝图 · 对象离开', '在场开关 · 对象离开']);
  await expect(change).toHaveText(['参数「是否在场」假 → 真', '参数「是否在场」真 → 假']);
  const last = events.getByRole('listitem').last();
  await expect(last).toHaveAttribute('data-trace-mount', presence.id);
  await expect(last).toContainText('第 3 句「他收起了纸条。」 · +0.25 秒');
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: .95 });
  await shot('12-纸条退场与参数复原');
  await button(last, '在场开关 · 对象离开').click();
  await expect(dialog).toHaveCount(0);
  const canvas = page.getByLabel('蓝图节点画布', { exact: true });
  await expect(canvas).toHaveAttribute('data-graph-id', graph.id, { timeout: 30_000 });
  const selected = canvas.locator('.react-flow__node.selected');
  await expect(selected).toHaveAttribute('data-id', leave.entryNodeId);
  await expect(selected.locator('.graph-node-title > strong')).toHaveText('对象离开');
  await expect(selected).toBeInViewport();
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
  await shot('13-预演定位离开入口');
}

function inspectLink(before: Project, saved: Project, scene: StoryObjectTarget) {
  assert.equal(saved.blueprints.length, before.blueprints.length + 2);
  assert.equal(saved.variables.length, before.variables.length + 1);
  assert.deepEqual(saved.blueprints.filter(graph => before.blueprints.some(item => item.id === graph.id)), before.blueprints);
  assert.deepEqual(saved.variables.filter(variable => before.variables.some(item => item.id === variable.id)), before.variables);
  const variable = saved.variables.find(item => !before.variables.some(previous => previous.id === item.id));
  assert.ok(variable && variable.type === 'number' && variable.initial === 0 && !variable.persistent && !variable.source);
  const definitions = storyObjectDefinitions(saved);
  const added = (target: StoryObjectTarget) => {
    const object = owner(saved, target), previous = owner(before, target);
    assert.equal(object.id, previous.id);
    assert.equal(object.components.length, previous.components.length + 1);
    assert.deepEqual(object.components.slice(0, -1), previous.components);
    const behavior = object.components.at(-1)!;
    const graph = definitions.find(item => item.id === behavior.graphId);
    assert.ok(graph && !graph.script && graph.componentDefinition?.version === 2);
    assert.ok(!before.blueprints.some(item => item.id === graph.id));
    return { object, behavior, graph };
  };
  const sender = added(paper), receiver = added(scene);
  assert.notEqual(sender.graph.id, receiver.graph.id);
  const [outgoing] = storyObjectLinks(saved, paper), [incoming] = storyObjectLinks(saved, scene);
  assert.ok(outgoing?.name && outgoing.direction === 'send' && incoming?.direction === 'receive');
  const { name } = outgoing;
  assert.equal(incoming.name, name);
  assert.equal(outgoing.mountId, sender.behavior.id);
  assert.equal(incoming.mountId, receiver.behavior.id);
  assert.deepEqual(outgoing.peers, [{ objectId: receiver.object.id, graphId: receiver.graph.id, mountId: receiver.behavior.id }]);
  assert.deepEqual(incoming.peers, [{ objectId: sender.object.id, graphId: sender.graph.id, mountId: sender.behavior.id }]);
  const enter = sender.graph.componentDefinition?.events?.find(event => event.event === 'show');
  const receive = receiver.graph.componentDefinition?.events?.find(event => event.event === 'message' && event.message === name);
  assert.ok(enter?.entryNodeId && receive?.entryNodeId);
  const send = sender.graph.nodes.find(node => node.type === 'sendComponentMessage' && node.properties.message === name);
  const write = receiver.graph.nodes.find(node => node.type === 'setComponentVariable');
  assert.ok(send && write);
  assert.ok(sender.graph.componentDefinition?.capabilities?.emits?.includes(name));
  assert.ok(receiver.graph.componentDefinition?.capabilities?.receives?.includes(name));
  assert.ok(sender.graph.links.some(link => link.fromNodeId === enter.entryNodeId && link.toNodeId === send.id && link.fromPinId === 'exec'));
  assert.ok(receiver.graph.links.some(link => link.fromNodeId === receive.entryNodeId && link.toNodeId === write.id && link.fromPinId === 'exec'));
  const read = receiver.graph.nodes.find(node => node.type === 'getComponentVariable' && node.properties.fieldId === write.properties.fieldId);
  const sum = receiver.graph.nodes.find(node => node.type === 'math' && node.properties.operation === 'add' && node.properties.b === 1);
  assert.ok(read && sum);
  assert.ok(receiver.graph.links.some(link => link.fromNodeId === read.id && link.toNodeId === sum.id && link.toPinId === 'a'));
  assert.ok(receiver.graph.links.some(link => link.fromNodeId === sum.id && link.toNodeId === write.id && link.toPinId === 'value'));
  assert.deepEqual(receiver.behavior.inputs[String(write.properties.fieldId)], { source: 'variable', variableId: variable.id, access: 'readWrite' });
  return { sender, receiver, variable, name, entryNodeId: receive.entryNodeId };
}

async function checkLink(app: ElectronApplication, page: Page, fixture: AuthorUiFixture, before: Project, shot: AuthorUiShot) {
  const scene = { kind: 'scene', sceneId: before.scenes[0].id } as const;
  const dialog = await openFromLine(page);
  const current = region(dialog, '本句在场');
  await button(current, '道具 · 纸条').click();
  const toggle = button(dialog, '对象联动'), panel = region(dialog, '对象联动');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(panel).toHaveCount(0);
  await toggle.click();
  const field = (name: string) => panel.getByLabel(name, { exact: true });
  const event = field('发送时机'), receiver = field('接收方'), operation = field('收到后');
  const variable = field('联动参数'), name = field('联动名称'), create = button(panel, '创建联动');
  const links = panel.getByRole('list', { name: '收发关系' });
  await expect(panel).toContainText('接收方须已在场');
  await expect(event).toHaveValue('show');
  await expect(receiver).toHaveValue(storyObjectKey(scene));
  await expect(receiver.locator('optgroup[label="本句在场"] option')).toHaveText([
    '场景 · 第一章 / 开场', '角色 · 守灯人 · 第 1 个', '角色 · 守灯人 · 第 2 个',
  ]);
  await expect(receiver.locator('option').last()).toHaveText('场景 · 第一章 / 庭院');
  await expect(receiver.locator('option', { hasText: '纸条' })).toHaveCount(0);
  await expect(operation).toHaveValue('increment');
  await expect(variable).toHaveValue('');
  await expect(variable.locator('option')).toHaveText(['新建数值参数', '计时秒数', '计时秒数 2']);
  await name.fill('纸条 入场！');
  await expect(create).toBeDisabled();
  await expect(panel.getByRole('alert')).toContainText('名称只能使用');
  const custom = '纸条.定时:关灯_1-a';
  await name.fill(custom);
  await event.selectOption('timer');
  const interval = field('联动间隔（秒）');
  await interval.fill('0');
  await expect(create).toBeDisabled();
  await interval.fill('0.5');
  await operation.selectOption('enable');
  await expect(variable.locator('option')).toHaveText(['新建开关参数', '是否在场']);
  await variable.selectOption({ label: '是否在场' });
  await operation.selectOption('disable');
  await expect(variable.locator('option:checked')).toHaveText('是否在场');
  await expect(create).toBeEnabled();
  await narrowWindow(app, page, create, shot, '14-窄窗联动与已有开关');
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
  await create.click();
  await expect(links).toContainText(`发送「${custom}」`);
  await expect(links).toContainText('关联参数「是否在场」');
  const timed = await saveAndRead(page, fixture);
  assert.deepEqual(timed.variables, before.variables);
  const sending = owner(timed, paper).components.at(-1)!;
  const receiving = owner(timed, scene).components.at(-1)!;
  assert.ok(timed.blueprints.find(graph => graph.id === sending.graphId)?.componentDefinition?.events?.some(item => item.event === 'timer' && item.intervalSeconds === .5));
  assert.ok(timed.blueprints.find(graph => graph.id === receiving.graphId)?.nodes.some(node => node.type === 'setComponentVariable' && node.properties.value === false));
  assert.deepEqual(receiving.inputs.result, { source: 'variable', variableId: before.variables.find(item => item.name === '是否在场')!.id, access: 'readWrite' });
  await toggle.press('Control+z');
  await expect(links).toHaveCount(0);
  const reset = await saveAndRead(page, fixture);
  assert.deepEqual(reset.storyObjects, before.storyObjects);
  assert.deepEqual(reset.blueprints, before.blueprints);
  await event.selectOption('hide');
  await expect(interval).toHaveCount(0);
  await event.selectOption('show');
  await operation.selectOption('increment');
  await expect(variable).toHaveValue('');
  await expect(name).toHaveValue('');
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
  await create.click();
  await expect(links.getByRole('listitem')).toHaveCount(1);
  const saved = await saveAndRead(page, fixture);
  const link = inspectLink(before, saved, scene);
  const outgoing = links.locator(`[data-link-mount="${link.sender.behavior.id}"]`);
  await expect(outgoing).toContainText(`发送「${link.name}」`);
  await expect(outgoing).toContainText(`关联参数「${link.variable.name}」`);
  await outgoing.scrollIntoViewIfNeeded();
  await expect(outgoing).toBeInViewport({ ratio: .95 });
  await shot('15-入场联动与自动命名');
  await toggle.press('Control+z');
  await expect(links).toHaveCount(0);
  const undone = await saveAndRead(page, fixture);
  assert.deepEqual(undone.storyObjects, before.storyObjects);
  assert.deepEqual(undone.blueprints, before.blueprints);
  assert.deepEqual(undone.variables, before.variables);
  await toggle.press('Control+y');
  await expect(outgoing).toContainText(link.name);
  const restored = await saveAndRead(page, fixture);
  assert.deepEqual(restored.storyObjects, saved.storyObjects);
  assert.deepEqual(restored.blueprints, saved.blueprints);
  assert.deepEqual(restored.variables, saved.variables);
  await button(current, '角色 · 守灯人 · 第 2 个').click();
  await expect(links).toHaveCount(0);
  await button(current, '道具 · 纸条').click();
  await dialog.getByRole('searchbox', { name: '搜索在场对象' }).fill('纸条');
  await button(outgoing, '查看接收方 · 场景 · 第一章 / 开场').click();
  const receiverCard = dialog.locator(`[data-story-component="${link.receiver.behavior.id}"]`);
  await expect(receiverCard).toBeFocused();
  await expect(receiverCard.locator('[data-ui-behavior-pin="result"] select[data-parameter-reference-search]')).toHaveValue(link.variable.id);
  await expect(button(current, '场景 · 第一章 / 开场')).toHaveAttribute('aria-pressed', 'true');
  const incoming = links.locator(`[data-link-mount="${link.receiver.behavior.id}"]`);
  await expect(incoming).toContainText(`接收「${link.name}」`);
  await button(receiverCard, `移除${link.receiver.graph.name}`).click();
  await expect(receiverCard).toHaveCount(0);
  await button(current, '道具 · 纸条').click();
  await expect(outgoing).toContainText('未找到接收方');
  await toggle.press('Control+z');
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
  await button(outgoing, '查看接收方 · 场景 · 第一章 / 开场').click();
  await expect(receiverCard).toBeFocused();
  await button(incoming, '查看发送方 · 道具 · 纸条').click();
  await expect(dialog.locator(`[data-story-component="${link.sender.behavior.id}"]`)).toBeFocused();
  await button(outgoing, '打开发送蓝图').click();
  await expect(dialog).toHaveCount(0);
  const canvas = page.getByLabel('蓝图节点画布', { exact: true });
  await expect(canvas).toHaveAttribute('data-graph-id', link.sender.graph.id, { timeout: 30_000 });
  await fitBlueprintCanvas(page);
  await shot('16-联动发送蓝图');

  await openFromLine(page);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await button(current, '道具 · 纸条').click();
  await button(dialog, '预演记录').click();
  const trace = region(dialog, '预演记录');
  await expect(trace.locator(`[data-trace-mount="${link.sender.behavior.id}"]`)).toContainText(`发送消息「${link.name}」`);
  await button(current, '场景 · 第一章 / 开场').click();
  await expect(trace).toHaveAttribute('data-trace-host', link.receiver.object.id);
  await expect(trace).not.toContainText('预演不完整');
  const received = trace.locator(`[data-trace-mount="${link.receiver.behavior.id}"]`);
  await expect(received).toHaveCount(1);
  await expect(received).toContainText(`收到消息「${link.name}」`);
  await expect(received).toContainText('消息来自「道具 · 纸条」');
  await expect(received).toContainText('第 1 句');
  await expect(received.locator('.story-trace-change')).toHaveText(`参数「${link.variable.name}」0 → 1`);
  await received.scrollIntoViewIfNeeded();
  await expect(received).toBeInViewport({ ratio: .95 });
  await shot('17-预演收到消息并计数');
  await received.getByRole('button').click();
  await expect(dialog).toHaveCount(0);
  await expect(canvas).toHaveAttribute('data-graph-id', link.receiver.graph.id, { timeout: 30_000 });
  const entry = canvas.locator('.react-flow__node.selected');
  await expect(entry).toHaveAttribute('data-id', link.entryNodeId);
  await expect(entry.locator('[data-pin-id="exec"] .blueprint-pin-label')).toHaveText('收到消息 · 开始');
  await expect(entry).toBeInViewport();
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
  await shot('18-定位联动接收入口');
  const { missing } = await removePaperAndOpen(page);
  await button(current, '场景 · 第一章 / 开场').click();
  await toggle.click();
  await button(incoming, '重新指定发送方 · 道具已移除 · note').click();
  await expect(missing).toHaveAttribute('aria-pressed', 'true');
  await expect(panel).toContainText('原有收发关系会保留');
  const firstActor = '角色 · 守灯人 · 第 1 个';
  await dialog.getByLabel('重新指定目标', { exact: true }).selectOption({ label: firstActor });
  await button(dialog, '确认重新指定').click();
  await expect(button(dialog, firstActor)).toHaveAttribute('aria-pressed', 'true');
  await button(outgoing, '查看接收方 · 场景 · 第一章 / 开场').click();
  await expect(receiverCard).toBeFocused();
  await expect(button(incoming, `查看发送方 · ${firstActor}`)).toBeVisible();
  const close = button(dialog, '关闭在场组件');
  await close.press('Control+z');
  await expect(button(incoming, '重新指定发送方 · 道具已移除 · note')).toBeVisible();
  await close.press('Control+z');
  await expect(button(incoming, '查看发送方 · 道具 · 纸条')).toBeVisible();
  await close.click();
  await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
  return restored;
}

assert.deepEqual(process.argv.slice(2), []);
assert.ok(!process.env.VNS_INSTALLED_EXE && !process.env.VNS_DEV_URL, '只验收本仓库开发构建。');
const output = await createAuthorUiRun(root);
const scratch = path.join(output, 'scratch');
const environment = new Map<string, string | undefined>();
const records: AuthorUiProcess[] = [];

async function run(theme: AuthorUiTheme) {
  const label = theme === 'codexDark' ? '深色' : '浅色';
  const fixture = await saveAuthorUiFixture(path.join(scratch, theme), `${label}在场组件`, prepare);
  const original = await readSavedProject(fixture);
  const display = { width: 1440, height: 900, scale: 1, theme };
  const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
  records.push(record);
  const app = await launchAuthorUiElectron(root, fixture, display, record);
  const errors: string[] = [];
  let saved: Project;
  try {
    app.context().on('weberror', event => errors.push(event.error().message));
    const page = await app.firstWindow({ timeout: 30_000 });
    await readyAuthorUiWindow(app, page, root, fixture, display, record);
    const shot = async (name: string) => {
      const { png } = await captureAuthorUiPage(app, page, page, root, fixture);
      await fs.writeFile(path.join(output, `${label}-${name}.png`), png, { flag: 'wx' });
    };
    await checkTimer(app, page, fixture, original, shot);
    await checkBlueprint(page, fixture, shot);
    await checkMissingAndShared(page, fixture, shot);
    saved = await checkPresenceAndRetarget(page, fixture, shot);
    await checkTrace(app, page, saved, shot);
    saved = await checkLink(app, page, fixture, saved, shot);
  } finally {
    await closeAuthorUiElectron(app, record);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(await readSavedProject(fixture), saved, '退出后应保留在场对象、组件、参数和蓝图。');
  console.log(`${label}主题通过在场组件创作、对象联动、预演记录、窄窗、撤销重做、定位和读盘检查。`);
}

try {
  for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) {
    environment.set(key, process.env[key]);
    const directory = path.join(scratch, key);
    await fs.mkdir(directory, { recursive: true });
    process.env[key] = directory;
  }
  for (const theme of ['codexDark', 'codexLight'] as const) await run(theme);
} finally {
  for (const [key, value] of environment) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  assert.ok(records.every(record => record.pid === undefined || record.closeObserved), '进程尚未确认退出，保留临时目录 ' + scratch);
  assert.equal(path.relative(output, await fs.realpath(output)), '', '验收目录发生变化，拒绝清理。');
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  assert.deepEqual(cleanup.errors, []);
  console.log('在场组件截图目录 ' + output);
}
