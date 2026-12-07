import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { gameRuntimeVolumeRows } from '../src/core/game-runtime-volume-authoring';
import { gameRuntimeSlots } from '../src/core/game-runtime';
import { characterVolumeManagerFixture } from './lib/character-volume-manager-fixture';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import type { DesktopAcceptanceModule } from './lib/modular-desktop-context';

const acceptance: DesktopAcceptanceModule = {
  fixture: ({ name }) => characterVolumeManagerFixture(name).project,
  async run(context) {
    const workspace = () => context.page.locator('[data-game-runtime-editor]');
    const panel = () => workspace().locator('.ui-inspector-shell .inspector-scroll:visible');
    const list = () => workspace().locator('[data-runtime-volume-list]');
    const button = (name: string) => context.page.getByRole('button', { name, exact: true });
    const initial = await context.read(), object = initial.gameRuntime!.objects[0], rootId = object.uiObjectId!;
    const open = async () => {
      const tab = context.page.locator('[data-workspace-tab="gameRuntime"]');
      if (!await tab.count()) {
        await button('添加页面').click();
        const menu = context.page.getByRole('dialog', { name: '添加页面', exact: true });
        await menu.getByLabel('搜索编辑页').fill('游戏运行时常驻对象');
        await menu.getByRole('button', { name: '游戏运行时常驻对象', exact: true }).click();
      } else await tab.click();
      await expect(workspace()).toBeVisible();
      await context.selectObject(rootId);
    };
    await context.check('旧角色卡合并为一张列表，读取不改变绑定与停用状态', async () => {
      await open();
      await expect(list()).toHaveCount(1);
      await expect(list().locator('[data-volume-row]')).toHaveCount(2);
      await expect(list().getByLabel('启用阿岚音量', { exact: true })).not.toBeChecked();
      await expect(list().getByLabel('小明音量来源', { exact: true })).toHaveValue('parameter:qa_voice');
      await expect(workspace().locator('[data-ui-card-row="runtime-owner"]')).toHaveCount(0);
      await expect(workspace().locator(`[data-ui-hierarchy-summary="${rootId}"]`)).toHaveText('角色音量管理');
      const saved = await context.save();
      assert.deepEqual(saved.gameRuntime, initial.gameRuntime);
      assert.equal(saved.schemaVersion, 39);
      await context.capture('01-legacy-list');
    });
    await context.check('批量添加未配置角色、删除和撤销不丢参数，只有一个新列表组件', async () => {
      await list().getByRole('button', { name: '添加全部', exact: true }).click();
      await expect(list().locator('[data-volume-row]')).toHaveCount(5);
      let saved = await context.save();
      assert.equal(saved.gameRuntime!.objects[0].components.length, 3);
      assert.equal(saved.gameRuntime!.objects[0].components[2].builtin?.entries?.length, 3);
      assert.equal(saved.schemaVersion, 40);
      await button('撤销').click();
      await expect(list().locator('[data-volume-row]')).toHaveCount(2);
      await button('重做').click();
      await list().getByRole('button', { name: '移除小明音量', exact: true }).click();
      saved = await context.save();
      assert.ok(saved.variables.some(variable => variable.id === 'qa_voice'));
      await button('撤销').click();
      await expect(list().getByLabel('小明音量来源', { exact: true })).toHaveValue('parameter:qa_voice');
      await list().getByLabel('向导音量来源', { exact: true }).selectOption('parameter:qa_other_voice');
      saved = await context.save();
      const slot = gameRuntimeSlots(saved).find(slot => slot.characterId === 'qa_actor_2');
      assert.deepEqual(slot?.binding, { source: 'parameter', parameterId: 'qa_other_voice' });
      const position = panel().locator('details').filter({ has: context.page.locator(':scope > summary').filter({ hasText: '位置与大小' }) }).first();
      if (await position.getAttribute('open') !== null) await position.locator(':scope > summary').click();
      await list().scrollIntoViewIfNeeded();
      await context.capture('02-managed-list');
    });
    await context.check('统一对象启停开关，解除关联移至更多菜单并可撤销', async () => {
      await panel().getByLabel('启用对象', { exact: true }).uncheck();
      let saved = await context.save();
      assert.equal(saved.ui.customPages.find(page => page.id === saved.gameRuntime!.pageId)!.components.find(item => item.id === rootId)!.active, false);
      const hierarchy = workspace().locator(`[data-hierarchy-id="${rootId}"]`);
      const toggle = hierarchy.locator('input[type="checkbox"]').first();
      await expect(toggle).not.toBeChecked();
      await toggle.check();
      await expect(panel().getByLabel('启用对象', { exact: true })).toBeChecked();
      await panel().locator('summary[aria-label="更多设置"]').click();
      await workspace().getByRole('menuitem', { name: '解除常驻逻辑与画布关联', exact: true }).click();
      saved = await context.save();
      assert.equal(saved.gameRuntime!.objects[0].uiObjectId, undefined);
      assert.equal(gameRuntimeVolumeRows(saved.gameRuntime!.objects[0]).length, 5);
      await button('撤销').click();
      await expect(list()).toBeVisible();
    });
    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`角色音量列表${theme}199px`, async () => {
      await context.setTheme(theme);
      await context.narrowTo199(panel());
      await context.assertNoHorizontalOverflow(theme, panel(), 199);
      await list().locator('[data-volume-row]').first().scrollIntoViewIfNeeded();
      await context.capture('03-list-' + theme, panel());
      await context.restoreWidth();
    });
    await context.check('保存重开保留列表、旧行和参数，删除整组仍可撤销', async () => {
      const before = await context.save();
      await context.reopen();
      await open();
      await expect(list().locator('[data-volume-row]')).toHaveCount(5);
      assert.deepEqual((await context.read()).gameRuntime, before.gameRuntime);
      await list().getByRole('button', { name: '移除角色音量管理', exact: true }).click();
      await expect(list()).toHaveCount(0);
      await button('撤销').click();
      await expect(list().locator('[data-volume-row]')).toHaveCount(5);
      await context.save();
    });
  },
};

await runDesktopAcceptance({ artifactFolder: 'character-volume-manager-2026-12-04', label: '角色音量管理', modules: { volumes: acceptance } });
