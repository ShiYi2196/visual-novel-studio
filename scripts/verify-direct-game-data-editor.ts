import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { directGameDataFixture, directGameDataPage } from './lib/direct-game-data-fixture';
import { openDisclosureAncestors } from './lib/ui-disclosures';

await runDesktopAcceptance({ artifactFolder: 'direct-game-data-2026-12-07', label: '直接游戏数据', modules: { data: {
  fixture: ({ name }) => directGameDataFixture(name),
  async run(context) {
    let page = context.page;
    const directory = () => page.getByLabel('我的界面', { exact: true });
    const gameData = () => directory().getByLabel('游戏数据', { exact: true });
    const openGraph = async () => {
      await context.design(directGameDataPage);
      await page.getByLabel('界面编辑模式').getByRole('button', { name: '事件图', exact: true }).click();
      const heading = gameData().locator('.ui-library-toggle');
      if (await heading.getAttribute('aria-expanded') === 'false') await heading.click();
    };
    await context.check('参数集不再提供游戏数据创建，普通参数保持可编辑', async () => {
      await page.locator('[data-workspace-tab="variables"]').click();
      const workspace = page.locator('.parameter-sets-workspace');
      await workspace.locator('[data-parameter-set-id="parameters_story"]').click();
      await expect(workspace.locator('[data-parameter-id="qa_read_result"]')).toBeVisible();
      await expect(workspace.locator('summary').filter({ hasText: '游戏数据' })).toHaveCount(0);
      await context.capture('01-author-parameters', workspace);
    });
    await context.check('事件图分组可折叠、搜索并直接添加读取节点，不新增参数', async () => {
      await openGraph();
      const group = gameData().getByRole('group', { name: '游戏数据 当前对白', exact: true });
      const toggle = group.locator(':scope > button');
      if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
      await toggle.click(); await expect(group.getByRole('button', { name: '读取游戏数据 当前台词', exact: true })).toHaveCount(0);
      await toggle.click();
      await directory().getByLabel('搜索我的界面', { exact: true }).fill('快进');
      await expect(gameData().getByRole('button', { name: '读取游戏数据 正在快进', exact: true })).toBeVisible();
      const playback = gameData().getByRole('group', { name: '游戏数据 播放状态', exact: true });
      await playback.locator(':scope > button').click();
      await expect(playback.getByRole('button', { name: '读取游戏数据 正在快进', exact: true })).toHaveCount(0);
      await directory().getByLabel('搜索我的界面', { exact: true }).fill('');
      await expect(playback.getByRole('button', { name: '读取游戏数据 正在快进', exact: true })).toBeVisible();
      const before = await context.read();
      await group.getByRole('button', { name: '读取游戏数据 当前台词', exact: true }).click();
      let saved = await context.save();
      assert.deepEqual(saved.variables, before.variables);
      assert.equal(saved.blueprints.find(graph => graph.uiPageId === directGameDataPage)!.nodes.filter(node => node.type === 'getGameData').length, 1);
      await page.keyboard.press('Control+z'); saved = await context.save();
      assert.equal(saved.blueprints.find(graph => graph.uiPageId === directGameDataPage)!.nodes.filter(node => node.type === 'getGameData').length, 0);
      await page.keyboard.press('Control+y'); await context.save();
      await gameData().scrollIntoViewIfNeeded();
      await context.capture('02-game-data-directory');
    });
    await context.check('属性来源直接读取并保存，不创建只读参数或重复接线', async () => {
      await context.design(directGameDataPage); await context.selectObject('qa_owner');
      const card = page.locator('[data-ui-object-component="qa_words"]');
      const field = card.locator('[data-ui-property="text"]').first();
      await openDisclosureAncestors(field);
      await field.locator('.field-label').click({ button: 'right' });
      await page.getByRole('menuitem', { name: '关联参数…', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: '属性控制设置', exact: true });
      await expect(dialog.getByLabel('来源参数', { exact: true })).toHaveValue('gamedata:dialogue');
      await dialog.getByLabel('来源参数', { exact: true }).selectOption('gamedata:speaker');
      await dialog.getByRole('checkbox', { name: '设置显示格式', exact: true }).check();
      await dialog.getByLabel('显示文字前缀', { exact: true }).fill('说话人：');
      await dialog.getByLabel('显示文字前缀', { exact: true }).press('Tab');
      await context.capture('03-property-game-data', dialog);
      await dialog.getByRole('button', { name: '应用设置', exact: true }).click();
      const saved = await context.save();
      assert.equal(saved.variables.length, 1);
      assert.deepEqual(saved.ui.customPages.find(item => item.id === directGameDataPage)!.components.find(item => item.id === 'qa_words')!.propertyControls?.text.stack?.base, { kind: 'gameData', field: 'speaker' });
      await field.locator('.field-label').click({ button: 'right' });
      await page.getByRole('menuitem', { name: '关联参数…', exact: true }).click();
      await expect(dialog.getByLabel('显示文字前缀', { exact: true })).toHaveValue('说话人：');
      await dialog.getByRole('button', { name: '取消', exact: true }).click();
    });
    await context.check('深浅主题窄目录可读，保存重开保留来源与读取节点', async () => {
      await openGraph();
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme); await context.setWindowWidth(1120);
        await gameData().scrollIntoViewIfNeeded();
        await context.assertNoHorizontalOverflow(theme, directory());
        const geometry = await gameData().evaluate(element => {
          const bounds = element.getBoundingClientRect();
          const titles = [...element.querySelectorAll('.blueprint-parameter-group-toggle > span')].map(title => {
            const box = title.getBoundingClientRect();
            return { text: title.textContent, width: box.width, height: box.height };
          });
          return { top: bounds.top, bottom: bounds.bottom, viewport: innerHeight, titles };
        });
        assert.ok(geometry.top >= 0 && geometry.bottom <= geometry.viewport, JSON.stringify(geometry));
        assert.equal(geometry.titles.length, 3);
        assert.ok(geometry.titles.every(title => title.width >= 100 && title.height <= 24), JSON.stringify(geometry));
        context.evidence[theme + 'GameDataTitles'] = geometry;
        await context.capture('04-' + theme);
      }
      const before = await context.save();
      await context.reopen(); page = context.page;
      const after = await context.read();
      assert.deepEqual(after.variables, before.variables);
      assert.deepEqual(after.ui.customPages, before.ui.customPages);
      assert.deepEqual(after.blueprints, before.blueprints);
    });
  },
} } });
