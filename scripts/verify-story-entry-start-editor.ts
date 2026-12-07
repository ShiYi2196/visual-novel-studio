import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';
import { storyEntryStartFixture, storyEntryStartIds } from '../tests/fixtures/story-entry-start';
import { uiButtonClickPlan } from '../src/core/ui-click-plan-structure';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { fitBlueprintCanvas } from './lib/blueprint-canvas';
import { openUiPreviewWindow } from './lib/ui-preview-window';

const openGraph = async (page: Page, id: string) => {
  await page.locator('[data-workspace-tab="assets"]').click();
  const browser = page.getByLabel('资源管理器', { exact: true }).filter({ visible: true });
  await browser.getByLabel('资源显示范围', { exact: true }).selectOption('all');
  await browser.getByLabel('搜索资源和蓝图', { exact: true }).fill('');
  await browser.locator(`[data-content-key="blueprint:${id}"]`).dblclick();
};
await runDesktopAcceptance({ artifactFolder: 'story-entry-and-new-game-2026-12-06', label: '剧情入口与新游戏', modules: { authoring: {
  fixture: ({ name }) => storyEntryStartFixture(name),
  async run(context) {
    let page = context.page;
    const inspector = () => page.locator('.ui-inspector-shell .inspector-scroll:visible');
    const properties = () => page.getByRole('complementary', { name: '蓝图属性', exact: true });
    const selectButton = async (id: string) => {
      await context.selectObject(id);
      const interaction = inspector().locator('[data-ui-inspector-group="interaction"]');
      if (await interaction.getAttribute('open') === null) await interaction.locator(':scope > summary').click();
    };
    const selectNode = async (id: string) => {
      await fitBlueprintCanvas(page);
      await page.locator(`.react-flow__node[data-id="${id}"]`).getByRole('button', { name: '编辑节点参数', exact: true }).click();
      await expect(properties()).toBeVisible();
    };
    await context.check('标题按钮原地配置初始化与目标，修改可以单次撤销', async () => {
      await context.design('main'); await selectButton('title_main');
      await expect(inspector().getByLabel('新游戏初始化蓝图')).toHaveValue(storyEntryStartIds.initializer);
      await expect(inspector().getByLabel('剧情目录目标')).toHaveValue('main_chapter');
      const coins = inspector().getByLabel('初始化输入 初始金币', { exact: true });
      await coins.fill('64'); await coins.press('Tab');
      assert.equal((await context.save()).ui.components.find(component => component.id === 'title_main')!.newGame!.inputs!.seed, 64);
      await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect(coins).toHaveValue('42');
      await page.getByRole('button', { name: '重做', exact: true }).click(); await expect(coins).toHaveValue('64');
      await context.capture('01-button-initializer-and-entry'); await context.save();
    });
    await context.check('实际独立预演从标题进入剧情，再调用番外首句', async () => {
      const preview = await openUiPreviewWindow(context.app, page);
      try {
        const frame = preview.getByLabel('参数联动预演画面', { exact: true });
        await preview.locator('[data-preview-component="title_main"]').click();
        await expect(frame).toContainText('主线第一句。');
        await preview.locator('[data-preview-component="call_side"]').click();
        await expect(frame).toContainText('番外第一句。'); await context.capture('02-preview-story-call', preview);
      } finally { await preview.close(); }
    });
    await context.check('进入剧情共用目录选择，跳转无出口，调用显示返回后继续', async () => {
      await openGraph(page, storyEntryStartIds.entryGraph); await selectNode(storyEntryStartIds.entryNode);
      const card = page.locator(`.react-flow__node[data-id="${storyEntryStartIds.entryNode}"]`);
      await expect(properties().getByLabel('剧情播放方式')).toHaveValue('jump');
      await expect(card.locator('[data-pin-id="exec_out"]')).toHaveCount(0);
      await properties().getByLabel('剧情播放方式').selectOption('call');
      await expect(card.locator('[data-pin-id="exec_out"]')).toContainText('返回后继续');
      await properties().getByLabel('剧情目标范围').selectOption('scene');
      await properties().getByLabel('剧情目录目标').selectOption('side_scene');
      await context.capture('03-unified-entry-call');
      const node = (await context.save()).blueprints.find(graph => graph.id === storyEntryStartIds.entryGraph)!.nodes.find(node => node.id === storyEntryStartIds.entryNode)!;
      assert.equal(node.properties.sceneId, 'side_scene'); assert.equal(node.properties.mode, 'call');
    });
    await context.check('新增菜单只保留进入剧情，并提供独立开始新游戏节点', async () => {
      await page.getByRole('button', { name: '添加节点', exact: true }).click();
      const picker = page.getByRole('dialog', { name: '添加蓝图节点', exact: true }), search = picker.getByLabel('搜索要添加的节点');
      await search.fill('剧情'); await expect(picker.getByText('进入剧情', { exact: true })).toBeVisible();
      await expect(picker.getByText('切换场景', { exact: true })).toHaveCount(0); await expect(picker.getByText('播放剧情', { exact: true })).toHaveCount(0);
      await search.fill('开始新游戏'); await expect(picker.getByText('开始新游戏', { exact: true })).toBeVisible();
      await context.capture('04-start-game-node-menu'); await search.press('Escape');
      await openGraph(page, storyEntryStartIds.titleGraph); await selectNode(storyEntryStartIds.startNode);
      await expect(properties().getByLabel('新游戏初始化蓝图')).toHaveValue(storyEntryStartIds.initializer);
      await expect(page.locator(`.react-flow__node[data-id="${storyEntryStartIds.startNode}"] [data-pin-id="exec_out"]`)).toHaveCount(0);
      await context.capture('05-start-game-typed-node');
    });
    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme}199px下初始化参数与目录没有横向裁切`, async () => {
      await context.setTheme(theme); await context.design('main'); await selectButton('title_side'); await context.narrowTo199();
      const settings = inspector().locator('[data-new-game-fields]'); await settings.scrollIntoViewIfNeeded();
      await expect(settings.getByLabel('新游戏初始化蓝图')).toHaveValue(storyEntryStartIds.initializer);
      await expect(settings.getByLabel('剧情目录目标')).toHaveValue('side_scene');
      await context.assertNoHorizontalOverflow(theme, inspector(), 199); await context.capture('06-' + theme + '-199'); await context.restoreWidth();
    });
    await context.check('保存重开保留按钮配置和统一剧情节点，旧节点没有重写', async () => {
      const before = await context.save(); await context.reopen(); page = context.page;
      const after = await context.read(); assert.deepEqual(after.blueprints, before.blueprints); assert.deepEqual(after.ui.components, before.ui.components);
      assert.equal(after.blueprints.find(graph => graph.id === 'qa_legacy_switch')!.nodes.some(node => node.type === 'switchScene'), true);
      assert.equal(uiButtonClickPlan(after.ui, after.ui.components.find(component => component.id === 'title_main')!), undefined);
      context.evidence.saved = { schema: after.schemaVersion, main: after.ui.components.find(component => component.id === 'title_main')!.newGame,
        entry: after.blueprints.find(graph => graph.id === storyEntryStartIds.entryGraph)!.nodes.find(node => node.id === storyEntryStartIds.entryNode)!.properties };
      await context.design('main'); await selectButton('title_main'); await context.capture('07-reopened');
    });
  },
} } });
