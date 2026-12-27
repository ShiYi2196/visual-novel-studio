import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import { createProject, targets, type Project } from '../src/core/model';
import { addStoryParameter } from '../src/core/parameter-sets';
import { explorationProjectFormat } from '../src/core/project-format';
import { addSceneObject, resolveSceneObjects } from '../src/core/scene-world';
import { explorationProblems } from '../src/core/scene-exploration';
import { prepareExplorationScene } from '../src/core/scene-exploration-authoring';
import type { DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openStoryMode } from './lib/story-workspace';
import { expectWorkbenchSaved } from './lib/ui-design-controls';

const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const fields = (page: Page) => page.getByRole('region', { name: '自由探索设置' });

async function openFlow(page: Page) {
  await button(page.locator('.view-tabs'), '剧本').click();
  await button(page.getByRole('group', { name: '剧本编辑模式' }), '流程编辑').click();
  return page.getByRole('region', { name: '剧本流程编辑', exact: true });
}

const exploration: DesktopAcceptanceModule = {
  fixture({ name }) {
    const project = createProject(name);
    const first = project.nodes.find(node => node.kind === 'passage');
    assert.ok(first?.kind === 'passage');
    first.name = '码头来信';
    first.lines[0].text = '船靠岸了。';
    return project;
  },
  async run(context) {
    const original = await context.read();
    const target = original.nodes.find(node => node.kind === 'passage')!;
    let savedId = '';
    let exitId = '';
    await context.check('从普通剧本添加节点，一键布置玩家、触发区和故事开关', async () => {
      const { page } = context;
      await context.setTheme('codexDark');
      const flow = await openFlow(page);
      const directory = page.getByRole('complementary', { name: '剧情目录', exact: true });
      const search = directory.getByLabel('搜索剧情目录');
      await search.fill('船靠岸了。');
      await directory.locator('.story-search-result').filter({ hasText: '船靠岸了。' }).click();
      await expect(flow.locator('.react-flow__node[data-id="' + target.id + '"]')).toHaveClass(/selected/);
      await search.clear();
      const add = flow.getByRole('combobox', { name: '添加剧情节点', exact: true });
      await expect(add).toBeVisible();
      await add.selectOption('exploration');
      const panel = fields(page);
      await expect(panel).toContainText('0 个可移动对象');
      await button(panel, '场景布置').click();
      const world = page.getByRole('dialog', { name: '场景布置', exact: true });
      await button(world, '创建玩家和触发区').click();
      await expect(world.getByRole('treeitem')).toHaveCount(2);
      await expect(world.getByRole('alert')).toHaveCount(0);
      await context.capture('01-创建玩家和触发区');
      await button(world, '关闭场景布置').click();
      await expect(panel).toContainText('1 个可移动对象 · 1 个触发区');
      await button(flow, '撤销流程修改').click();
      await expect(panel).toContainText('0 个可移动对象 · 0 个触发区');
      await button(flow, '重做流程修改').click();
      await expect(panel).toContainText('1 个可移动对象 · 1 个触发区');
    });
    await context.check('出口连接已有段落，保存后读盘核对稳定端口和开关', async () => {
      const panel = fields(context.page);
      await panel.getByLabel('添加出口', { exact: true }).selectOption({ index: 1 });
      const follow = panel.getByLabel('后续剧情', { exact: true });
      await expect(follow).toHaveValue('');
      await follow.selectOption(target.id);
      await expect(follow).toHaveValue(target.id);
      await context.assertNoHorizontalOverflow('探索设置', panel);
      await context.capture('02-深色出口接线');
      const saved = await context.save();
      const node = saved.nodes.find(item => item.kind === 'exploration');
      assert.ok(node?.kind === 'exploration');
      assert.equal(saved.schemaVersion, explorationProjectFormat);
      assert.equal(saved.entryId, original.entryId);
      assert.deepEqual(saved.nodes.filter(item => item.id !== node.id), original.nodes);
      assert.equal(saved.variables.length, original.variables.length + 1);
      assert.deepEqual(explorationProblems(saved, node), []);
      const objects = resolveSceneObjects(saved, saved.scenes.find(scene => scene.id === node.sceneId)!);
      assert.equal(objects.length, 2);
      assert.equal(node.exits.length, 1);
      assert.equal(node.exits[0].target, target.id);
      const zone = objects.find(item => item.id === node.exits[0].objectId);
      assert.ok(zone?.triggerVariableId && saved.variables.some(value => value.id === zone.triggerVariableId && value.type === 'boolean'));
      savedId = node.id;
      exitId = node.exits[0].id;
    });
    await context.check('重开工程，浅色面板定位出口并从探索节点启动真实试玩', async () => {
      await context.reopen();
      const { page } = context;
      await context.setTheme('codexLight');
      await openFlow(page);
      const directory = page.getByRole('complementary', { name: '剧情目录', exact: true });
      await directory.getByLabel('搜索剧情目录').fill('自由探索');
      await directory.locator('.story-search-result').filter({ hasText: '自由探索' }).first().click();
      const panel = fields(page);
      await expect(panel).toHaveAttribute('data-exploration-node', savedId);
      await expect(panel.locator('[data-exploration-exit]')).toHaveAttribute('data-exploration-exit', exitId);
      const follow = panel.getByLabel('后续剧情', { exact: true });
      await expect(follow).toHaveValue(target.id);
      await follow.scrollIntoViewIfNeeded();
      await context.capture('03-浅色重开出口');
      await button(page, '试玩探索').click();
      const workspace = page.locator('.play-workspace');
      await expect(workspace).toHaveAttribute('data-preview-state', /^(running|failed)$/, { timeout: 40000 });
      try {
        assert.equal(await workspace.getAttribute('data-preview-state'), 'running', await workspace.innerText());
        const toggle = button(workspace, '运行状态');
        if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click();
        const watch = workspace.getByRole('region', { name: '场景对象监视器' });
        await watch.getByRole('button', { name: /场景对象/ }).click({ timeout: 15000 });
        await expect(watch).toContainText('仅自由探索时可移动');
        await expect(watch).toContainText('出口触发区');
        await context.capture('04-试玩运行状态', watch);
      } finally {
        await button(workspace, '停止试玩（Shift+F5）').click();
      }
    });
  },
};

const row = (page: Page, id: string) => page.locator('#node-' + id);
const moduleMenu = (page: Page) => page.getByRole('menu', { name: '模块菜单', exact: true });

async function moduleAction(page: Page, id: string, name: string) {
  await button(row(page, id), '模块操作').click();
  await moduleMenu(page).getByRole('menuitem', { name, exact: true }).click();
}

function addedExploration(before: Project, after: Project) {
  const added = after.nodes.filter(node => !before.nodes.some(previous => previous.id === node.id));
  assert.equal(added.length, 1);
  const [node] = added;
  assert.ok(node.kind === 'exploration');
  assert.equal(after.schemaVersion, explorationProjectFormat);
  assert.equal(after.entryId, before.entryId);
  assert.deepEqual(after.scenes, before.scenes);
  assert.deepEqual(explorationProblems(after, node), []);
  return node;
}

const wiring: DesktopAcceptanceModule = {
  fixture({ name }) {
    const project = createProject(name);
    const [scene] = project.scenes;
    scene.name = '码头';
    project.scenes.push({ id: 'lighthouse', name: '灯塔', chapterId: scene.chapterId });
    const passage = project.nodes.find(node => node.kind === 'passage');
    const ending = project.nodes.find(node => node.kind === 'end');
    assert.ok(passage && ending);
    passage.name = '靠岸';
    passage.lines[0].text = '沿着栈桥前往灯塔。';
    ending.sceneId = 'lighthouse';
    const prepared = prepareExplorationScene(project, scene.id);
    const triggerVariableId = addStoryParameter(prepared, '到达灯塔', 'boolean');
    return addSceneObject(prepared, scene.id, { id: 'pier_gate', name: '灯塔入口', x: 640, y: 180,
      overrides: { collision: 'trigger', triggerVariableId } });
  },
  async run(context) {
    const original = await context.read();
    const [start, passage, ending] = original.nodes;
    assert.ok(start.kind === 'start' && passage.kind === 'passage' && ending.kind === 'end');
    assert.equal(start.next, passage.id);
    assert.equal(passage.next, ending.id);
    assert.ok(original.schemaVersion < explorationProjectFormat);
    const gate = original.scenes[0].objects!.find(object => object.name === '出口触发区')!;
    const selectScene = (name: string) => context.page.locator('.story-directory .scene-row').getByTitle(name, { exact: true }).click();
    await context.check('模块编辑新建探索，无出口副本粘贴到开始上方时保留原故事入口', async () => {
      const { page } = context;
      await openStoryMode(page, 'script');
      await selectScene('码头');
      await page.locator('.story-module-actions').getByLabel('添加剧情节点').selectOption('exploration');
      await expect(page.locator('.passage-section[data-node-kind="exploration"]')).toHaveCount(1);
      const created = await context.save();
      const empty = addedExploration(original, created);
      assert.deepEqual(empty.exits, []);
      assert.deepEqual(created.nodes.filter(node => node.id !== empty.id), original.nodes);
      await moduleAction(page, empty.id, '复制模块');
      await moduleAction(page, start.id, '粘贴到模块上方');
      const pasted = await context.save();
      const copy = addedExploration(created, pasted);
      assert.deepEqual(copy.exits, []);
      assert.deepEqual(pasted.nodes, [copy, ...created.nodes]);
      await moduleAction(page, copy.id, '删除模块');
      await expect(row(page, copy.id)).toHaveCount(0);
      await row(page, empty.id).locator('.node-summary').click();
      const panel = fields(page);
      await panel.getByLabel('添加出口', { exact: true }).selectOption(gate.id);
      await panel.getByLabel('后续剧情', { exact: true }).selectOption(passage.id);
      await expect(panel.getByLabel('后续剧情', { exact: true })).toHaveValue(passage.id);
      await context.save();
    });
    const base = await context.read();
    const source = addedExploration(original, base);
    assert.deepEqual(base.nodes.filter(node => node.id !== source.id), original.nodes);
    assert.deepEqual(source.exits.map(exit => [exit.objectId, exit.target]), [[gate.id, passage.id]]);

    await context.check('跨场景粘贴提示触发区失效，回到原场景仍可粘贴，保留不同去向的后续', async () => {
      const { page } = context;
      await moduleAction(page, source.id, '复制模块');
      await selectScene('灯塔');
      await moduleAction(page, ending.id, '粘贴到模块上方');
      await expect(moduleMenu(page).getByRole('alert')).toContainText('原小章节的触发区');
      await expectWorkbenchSaved(page);
      await expect(page.locator('.passage-section[data-node-kind="exploration"]')).toHaveCount(0);
      await context.capture('01-跨场景粘贴保护');
      await page.keyboard.press('Escape');
      await selectScene('码头');
      await moduleAction(page, passage.id, '粘贴到模块下方');
      const saved = await context.save();
      const copy = addedExploration(base, saved);
      assert.deepEqual(saved.nodes.filter(node => node.id !== copy.id), base.nodes);
      assert.notEqual(copy.exits[0].id, source.exits[0].id);
      assert.deepEqual(copy.exits, [{ ...source.exits[0], id: copy.exits[0].id }]);
      await moduleAction(page, copy.id, '删除模块');
      await expect(row(page, copy.id)).toHaveCount(0);
    });

    await context.check('上方粘贴接入两个前驱，剪切恢复原路，再粘贴到开始下方并配置第二出口', async () => {
      const { page } = context;
      await moduleAction(page, source.id, '复制模块');
      await moduleAction(page, passage.id, '粘贴到模块上方');
      const inserted = await context.save();
      const copy = addedExploration(base, inserted);
      assert.equal(targets(inserted.nodes.find(node => node.id === start.id)!)[0].target, copy.id);
      assert.deepEqual(targets(inserted.nodes.find(node => node.id === source.id)!), [{ port: source.exits[0].id, target: copy.id }]);
      assert.equal(copy.exits[0].target, passage.id);
      await moduleAction(page, copy.id, '剪切模块');
      await expect(row(page, copy.id)).toHaveCount(0);
      const cut = await context.save();
      assert.deepEqual(cut.nodes, base.nodes);
      await moduleAction(page, start.id, '粘贴到模块下方');
      const pasted = await context.save();
      const active = addedExploration(base, pasted);
      assert.notEqual(active.id, copy.id);
      assert.notEqual(active.exits[0].id, copy.exits[0].id);
      assert.equal(targets(pasted.nodes.find(node => node.id === start.id)!)[0].target, active.id);
      const module = row(page, active.id);
      await module.locator('.passage-header').dblclick();
      const name = module.getByLabel('模块名称', { exact: true });
      await name.fill('双出口码头');
      await name.press('Enter');
      await expect(module.locator('.passage-header')).toHaveText('双出口码头');
      await module.locator('.node-summary').click();
      const panel = fields(page);
      await expect(panel).toHaveAttribute('data-exploration-node', active.id);
      await panel.getByLabel('添加出口', { exact: true }).selectOption('pier_gate');
      await expect(panel.getByLabel('出口触发区', { exact: true })).toHaveValue('pier_gate');
      await panel.getByLabel('后续剧情', { exact: true }).selectOption(ending.id);
      await expect(panel.getByLabel('后续剧情', { exact: true })).toHaveValue(ending.id);
      await context.capture('02-粘贴后配置双出口');
      await context.save();
    });
    const saved = await context.read();
    const active = addedExploration(base, saved);
    assert.deepEqual(saved.nodes, [{ ...start, next: active.id }, active, passage, ending, source]);
    assert.deepEqual(active.exits.map(exit => [exit.objectId, exit.target]), [[gate.id, passage.id], ['pier_gate', ending.id]]);
    assert.equal(new Set([...source.exits, ...active.exits].map(exit => exit.id)).size, 3);
    const warning = '多个后续去向';
    await context.check('剧本剪切和删除均提示多个后续，保留已保存状态和原接线', async () => {
      const { page } = context;
      for (const action of ['剪切模块', '删除模块']) {
        await moduleAction(page, active.id, action);
        await expect(moduleMenu(page).getByRole('alert')).toContainText(warning);
        await expect(row(page, active.id).locator('.choice-summary')).toHaveCount(2);
        await expectWorkbenchSaved(page);
        if (action === '删除模块') await context.capture('03-剧本多出口删除保护');
        await page.keyboard.press('Escape');
        await expect(moduleMenu(page)).toBeHidden();
      }
      const retained = await context.save();
      assert.deepEqual(retained.nodes, saved.nodes);
    });

    await context.check('重开核对两个稳定端口、触发区和目标，流程图删除键与属性删除均受保护', async () => {
      await context.reopen();
      const { page } = context;
      await context.setTheme('codexLight');
      const flow = await openFlow(page);
      const directory = page.getByRole('complementary', { name: '剧情目录', exact: true });
      await directory.getByLabel('搜索剧情目录').fill(active.name);
      await directory.getByTitle(active.name, { exact: true }).click();
      const card = flow.locator('.react-flow__node[data-id="' + active.id + '"]');
      await expect(card).toHaveClass(/selected/);
      const panel = fields(page);
      await expect(panel).toHaveAttribute('data-exploration-node', active.id);
      for (const exit of active.exits) {
        await panel.getByLabel('当前出口', { exact: true }).selectOption(exit.id);
        await expect(panel.locator('[data-exploration-exit]')).toHaveAttribute('data-exploration-exit', exit.id);
        await expect(panel.getByLabel('出口触发区', { exact: true })).toHaveValue(exit.objectId);
        await expect(panel.getByLabel('后续剧情', { exact: true })).toHaveValue(exit.target!);
      }
      await panel.getByLabel('后续剧情', { exact: true }).scrollIntoViewIfNeeded();
      await context.capture('04-重开核对双出口');
      await card.focus();
      await page.keyboard.press('Delete');
      await expect(flow.locator('.flow-edit-error')).toContainText(warning);
      await expect(card).toHaveClass(/selected/);
      await expectWorkbenchSaved(page);
      await context.capture('05-流程图删除键保护');
      await button(flow, '关闭流程图提示').click();
      const inspector = flow.locator('.flow-story-inspector-stack .inspector');
      await button(inspector.locator('.inspector-footer-actions'), '删除').click();
      const alert = inspector.getByRole('alert').filter({ hasText: warning });
      await expect(alert).toBeVisible();
      await alert.scrollIntoViewIfNeeded();
      await expectWorkbenchSaved(page);
      await context.capture('06-属性删除保护');
      const retained = await context.save();
      assert.deepEqual(retained.nodes, saved.nodes);
      assert.equal(retained.entryId, original.entryId);
      context.evidence.wiring = { entry: start.id, original: source.id, pasted: active.id, exits: active.exits };
    });
    await context.check('流程图复制双出口节点分配独立端口，删除独立副本后原图完整', async () => {
      const { page } = context;
      const actions = page.locator('.flow-story-inspector-stack .inspector-footer-actions');
      await button(actions, '复制').click();
      const duplicated = await context.save();
      const copy = addedExploration(saved, duplicated);
      assert.deepEqual(duplicated.nodes.filter(node => node.id !== copy.id), saved.nodes);
      assert.deepEqual(copy.exits.map(({ name, objectId, target }) => [name, objectId, target]),
        active.exits.map(({ name, objectId, target }) => [name, objectId, target]));
      assert.equal(new Set([...source.exits, ...active.exits, ...copy.exits].map(exit => exit.id)).size, 5);
      await expect(fields(page)).toHaveAttribute('data-exploration-node', copy.id);
      await button(actions, '删除').click();
      const restored = await context.save();
      assert.deepEqual(restored.nodes, saved.nodes);
      assert.equal(restored.entryId, saved.entryId);
    });
  },
};

await runDesktopAcceptance({ artifactFolder: 'exploration', label: '自由探索', modules: { exploration, wiring } });
