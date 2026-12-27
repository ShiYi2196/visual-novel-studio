import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';
import type { Manifest } from 'vite';
import { createBlueprintGraph } from '../src/core/blueprint';
import { saveGamePreset } from '../src/core/game-presets';
import { createProject, newNode } from '../src/core/model';
import { insertUiObject } from '../src/core/ui-objects';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import type { DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { openGamePresetLibrary, openStoryMode } from './lib/story-workspace';
import { openBlueprintOptions } from './lib/blueprint-canvas';
import { openUiPageSettings } from './lib/ui-design-controls';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const manifest: Manifest = JSON.parse(await readFile(new URL('../dist/.vite/manifest.json', import.meta.url), 'utf8'));
const presetModules = ['GamePresetCallFields', 'GamePresetFields', 'GamePresetHotspotCanvas', 'GamePresetLayoutDesigner', 'GamePresetLibrary', 'InvestigationSceneEditor', 'investigation-scene', 'UiPageStagePlay'];

function moduleKey(name: string) {
  const matches = Object.keys(manifest).filter(key => manifest[key].isDynamicEntry && manifest[key].name === name);
  assert.equal(matches.length, 1, `构建清单应包含唯一的按需入口 ${name}`);
  return matches[0];
}

function checkStaticImports() {
  const deferred = new Set(presetModules.map(name => manifest[moduleKey(name)].file));
  const roots = ['EditorStartup', 'App', 'UiEditor', 'ExtensionManager', 'EditorPageCreate', 'EditorPageWorkspace', 'GamePresetLibrary', 'GamePresetCallFields', 'GamePresetFields'];
  const visited = new Set<string>();
  const visit = (key: string) => {
    if (visited.has(key)) return;
    visited.add(key);
    const chunk = manifest[key];
    assert.ok(chunk, `构建清单缺少 ${key}`);
    for (const dependency of chunk.imports ?? []) {
      assert.ok(!deferred.has(manifest[dependency].file), `${key} 静态引入了 ${dependency}`);
      visit(dependency);
    }
  };
  visit('index.html');
  roots.map(moduleKey).forEach(visit);
}

async function checkLoadedModules(page: Page, expected: string[]) {
  const session = await page.context().newCDPSession(page);
  const parsed = new Set<string>();
  session.on('Debugger.scriptParsed', script => parsed.add(script.url));
  try {
    await session.send('Debugger.enable');
    await session.send('Runtime.getIsolateId');
  } finally { await session.detach(); }
  const loaded = (name: string) => parsed.has(new URL(manifest[moduleKey(name)].file, page.url()).href);
  assert.ok(loaded('App'), '应能在当前窗口读取主工作台脚本。');
  const modules = presetModules.filter(loaded);
  assert.deepEqual(modules, expected);
  return modules;
}

const ordinary: DesktopAcceptanceModule = {
  fixture({ name }) {
    const project = createProject(name);
    project.ui.customPages.push({ id: 'notes', name: '收件箱', modal: true, components: [] });
    project.blueprints.push(createBlueprintGraph('function', '开场演出'));
    return project;
  },
  async run(context) {
    const page = context.page;
    await context.check('默认剧本和通用入口的静态依赖与实际加载均隔离玩法编辑器', async () => {
      checkStaticImports();
      context.evidence.initialPresetModules = await checkLoadedModules(page, []);
    });
    await context.check('普通页面没有专用玩法入口，剧本仍可添加通用热区', async () => {
      await openStoryMode(page, 'script');
      const add = page.getByLabel('添加剧情节点', { exact: true });
      await expect(add.locator('option[value="interaction"]')).toHaveCount(1);
      await expect(add.locator('option[value^="preset:"], option[value^="custom:"], option[value="minigame"]')).toHaveCount(0);
      await button(page, '添加页面').click();
      const menu = page.getByRole('dialog', { name: '添加页面', exact: true });
      await expect(menu).toBeVisible();
      await expect(menu).not.toContainText(/场景交互|全部玩法/);
      await expect(menu.getByRole('button', { name: '新建编辑页…' })).toBeEnabled();
      await context.capture('01-ordinary-pages');
      await menu.getByRole('button', { name: '新建编辑页…' }).click();
      const create = page.getByRole('dialog', { name: '新建编辑页', exact: true });
      await expect(create.getByLabel('编辑页起步内容')).toHaveValue('page');
      context.evidence.createPresetModules = await checkLoadedModules(page, []);
      await page.keyboard.press('Escape');
      await expect(create).not.toBeVisible();
    });
    await context.check('通用蓝图示例可单步撤销，不新增演示玩法的页面、状态或定义', async () => {
      const initial = await context.read();
      await page.locator('.view-tabs').getByRole('button', { name: '蓝图', exact: true }).click();
      const options = await openBlueprintOptions(page);
      await expect(options).not.toContainText(/限时点亮/);
      const example = options.getByRole('button', { name: '添加示例 · 镜头与震动同播', exact: true });
      await expect(example).toBeVisible();
      await context.capture('02-blueprint-options');
      await example.click();
      const saved = await context.save();
      assert.equal(saved.blueprints.length, initial.blueprints.length + 1);
      const motion = saved.blueprints.find(graph => graph.name === '镜头震动同播');
      assert.ok(motion);
      assert.equal(motion.nodes.find(node => node.type === 'camera')?.properties.wait, false);
      assert.equal(motion.nodes.find(node => node.type === 'shake')?.properties.wait, true);
      assert.deepEqual(saved.variables, initial.variables);
      assert.deepEqual(saved.ui.customPages, initial.ui.customPages);
      assert.deepEqual(saved.minigames, initial.minigames);
      await button(page, '撤销').click();
      assert.deepEqual((await context.save()).blueprints, initial.blueprints);
      await button(page, '重做').click();
      assert.deepEqual((await context.save()).blueprints, saved.blueprints);
    });
    await context.check('普通页面仅在选择舞台玩法开发后加载专用工具，查看和收起不创建玩法', async () => {
      const before = await context.read();
      await context.design('notes');
      const settings = await openUiPageSettings(page);
      await expect(settings.getByLabel('自定义页面名称', { exact: true })).toHaveValue('收件箱');
      context.evidence.pageModules = await checkLoadedModules(page, []);
      await settings.getByRole('button', { name: '页面更多设置', exact: true }).click();
      await page.getByRole('dialog', { name: '页面更多设置', exact: true }).getByRole('button', { name: '舞台玩法开发', exact: true }).click();
      const create = settings.getByRole('button', { name: '创建独立舞台玩法', exact: true });
      await expect(create).toBeVisible();
      context.evidence.stageModules = await checkLoadedModules(page, ['UiPageStagePlay']);
      await create.scrollIntoViewIfNeeded();
      await context.capture('03-stage-tools');
      await settings.getByRole('button', { name: '收起开发入口', exact: true }).click();
      await expect(create).toHaveCount(0);
      assert.deepEqual(await context.save(), before);
    });
  },
};

const existing: DesktopAcceptanceModule = {
  fixture({ name }) {
    const project = createProject(name);
    const passage = project.nodes[1], end = project.nodes[2];
    assert.ok(passage.kind === 'passage');
    passage.lines[0].text = '书架上留着一张借阅记录。';
    const old = newNode('minigame', passage.sceneId);
    assert.ok(old.kind === 'minigame');
    passage.next = 'old_game';
    project.nodes.splice(2, 0, { ...old, id: 'old_game', name: '限时借阅', template: 'timedClicks', title: '借阅', prompt: '点击确认', targetClicks: 8, timeLimit: 25, success: end.id, failure: passage.id, cancel: end.id });
    project.ui.customPages.push({ id: 'reader', name: '借阅记录', modal: true, components: [] });
    insertUiObject(project, 'reader', 'button', { action: 'minigameSuccess', text: '确认', x: .4, y: .8, width: .2, height: .1 });
    saveGamePreset(project, { id: 'book', name: '书目预设', pageId: 'reader' });
    const graph = createBlueprintGraph('minigame', '借阅蓝图');
    project.blueprints.push(graph);
    project.minigames.push({ id: 'loan', name: '借阅定义', mode: 'blueprint', blueprintId: graph.id, uiPageId: 'reader' });
    return project;
  },
  async run(context) {
    let page = context.page;
    const selectOld = async () => {
      await openStoryMode(page, 'script');
      await page.locator('#node-old_game .node-summary').click();
    };
    const target = () => page.getByLabel('当前玩法', { exact: true });
    const readOld = async () => {
      const node = (await context.save()).nodes.find(item => item.id === 'old_game');
      assert.ok(node?.kind === 'minigame');
      return node;
    };
    await context.check('旧玩法保持可编辑，取消替换不改数据，确认替换保留全部连线', async () => {
      await selectOld();
      await expect(target().locator('option:checked')).toHaveText('限时点击');
      context.evidence.legacyModules = await checkLoadedModules(page, ['GamePresetCallFields']);
      const inspector = page.locator('[data-module-inline-inspector="old_game"]');
      await expect(inspector).toContainText('目标点击次数');
      await expect(inspector).not.toContainText('正确密码');
      const title = inspector.getByLabel('小游戏标题', { exact: true });
      await title.fill('确认借阅');
      await title.blur();
      const initial = await readOld();
      assert.equal(initial.title, '确认借阅');
      await context.capture('03-existing-game');
      page.once('dialog', dialog => dialog.dismiss());
      await target().selectOption('book');
      assert.deepEqual(await readOld(), initial);
      page.once('dialog', dialog => dialog.accept());
      await target().selectOption('book');
      await expect(page.getByLabel('调用玩法预设', { exact: true })).toHaveValue('book');
      await expect(inspector.locator('.game-preset-fields')).toBeVisible();
      context.evidence.callModules = await checkLoadedModules(page, ['GamePresetCallFields', 'GamePresetFields']);
      await expect(inspector).not.toContainText('目标点击次数');
      const updated = await readOld();
      assert.equal(updated.template, 'preset');
      assert.equal(updated.name, initial.name);
      assert.equal(updated.title, initial.title);
      assert.deepEqual([updated.success, updated.failure, updated.cancel], [initial.success, initial.failure, initial.cancel]);
      await button(page, '撤销').click();
      assert.deepEqual(await readOld(), initial);
      await button(page, '重做').click();
      assert.deepEqual(await readOld(), updated);
      await context.reopen(); page = context.page;
      await selectOld();
      await expect(page.getByLabel('调用玩法预设', { exact: true })).toHaveValue('book');
      await expect(page.locator('[data-module-inline-inspector="old_game"] .game-preset-fields')).toBeVisible();
      await context.capture('04-reopened-preset');
    });
    await context.check('预设与自定义定义分别添加，剧本自动续接，流程图手动放置', async () => {
      await context.setTheme('codexLight');
      const initial = await context.read(), passage = initial.nodes[1];
      assert.ok(passage.kind === 'passage');
      await page.locator(`#node-${passage.id} .dialogue-input`).first().click();
      const add = page.getByLabel('添加剧情节点', { exact: true });
      await expect(add.locator('option[value="preset:book"]')).toHaveText('书目预设');
      await expect(add.locator('option[value="custom:loan"]')).toHaveText('借阅定义');
      await add.selectOption('custom:loan');
      await expect(page.getByLabel('小游戏定义', { exact: true })).toHaveValue('custom:loan');
      const saved = await context.save();
      const call = saved.nodes.find(item => !initial.nodes.some(original => original.id === item.id));
      assert.ok(call?.kind === 'minigame' && call.template === 'custom' && call.minigameId === 'loan' && !call.presetId);
      assert.deepEqual([call.success, call.failure, call.cancel], ['old_game', 'old_game', 'old_game']);
      const linked = saved.nodes.find(item => item.id === passage.id);
      assert.ok(linked?.kind === 'passage' && linked.next === call.id);
      await context.capture('05-custom-call');
      await add.selectOption('preset:book');
      const placed = (await context.save()).nodes.find(item => !saved.nodes.some(original => original.id === item.id));
      assert.ok(placed?.kind === 'minigame' && placed.template === 'preset' && placed.presetId === 'book' && !placed.minigameId);
      assert.deepEqual([placed.success, placed.failure, placed.cancel], [undefined, undefined, undefined]);
      await button(page, '撤销').click();
      assert.deepEqual((await context.save()).nodes, saved.nodes);
      await button(page, '撤销').click();
      assert.deepEqual((await context.save()).nodes, initial.nodes);
    });
    await context.check('普通表单编辑页和预设库按需加载，不引入热区或场景工具', async () => {
      await openGamePresetLibrary(page);
      const library = page.getByRole('dialog', { name: '玩法预设', exact: true });
      await library.getByRole('button', { name: '编辑预设', exact: true }).click();
      await expect(library.locator('.game-preset-fields')).toBeVisible();
      await expect(library.locator('.workspace-load-status')).toHaveCount(0);
      context.evidence.libraryModules = await checkLoadedModules(page, ['GamePresetCallFields', 'GamePresetFields', 'GamePresetLayoutDesigner', 'GamePresetLibrary']);
      await library.getByRole('button', { name: '取消编辑', exact: true }).click();
      await library.getByRole('button', { name: '关闭玩法预设', exact: true }).click();
    });
  },
};

await runDesktopAcceptance({ label: '玩法调用边界', artifactFolder: 'game-call-boundaries', modules: { ordinary, existing } });
