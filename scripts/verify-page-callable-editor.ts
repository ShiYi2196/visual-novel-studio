import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { pageCallableFixture } from './lib/page-callable-fixture';
import { editableDialogIds as ids } from './lib/editable-dialog-fixture';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openUiPageSettings } from './lib/ui-design-controls';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { assertPopoverItemsReachable } from './lib/popover-acceptance';

let fixture: ReturnType<typeof pageCallableFixture>;
await runDesktopAcceptance({ artifactFolder: 'page-callable-blueprints-2026-12-06', label: '可调用界面蓝图', modules: { callable: {
  fixture: ({ name }) => { fixture = pageCallableFixture(name); return fixture.project; },
  async run(context) {
    let page = context.page;
    const caller = async () => {
      await context.design(ids.hub); await context.selectObject(ids.open);
      const interaction = page.locator('.ui-inspector [data-ui-inspector-group="interaction"]');
      await openDisclosureAncestors(interaction);
      if (await interaction.getAttribute('open') === null) await interaction.locator(':scope > summary').click();
      const operations = page.locator(`[data-ui-click-steps="${ids.open}"]`);
      await openDisclosureAncestors(operations); await expect(operations).toBeVisible(); return operations;
    };
    const settings = async () => {
      await context.design(fixture.pageId);
      const panel = await openUiPageSettings(page, '输入与输出');
      const details = panel.locator('.ui-page-call-settings');
      if (await details.getAttribute('open') === null) await details.locator('summary').click();
      return panel;
    };
    await context.check('页面设置直接管理分类与说明，撤销不影响输入输出或稳定引用', async () => {
      const panel = await settings();
      await panel.getByLabel('界面调用分类', { exact: true }).fill('商店与奖励');
      await panel.getByLabel('界面调用说明', { exact: true }).click();
      assert.equal((await context.save()).ui.pageInterfaces![fixture.pageId].callable?.category, '商店与奖励');
      await page.getByRole('button', { name: '撤销', exact: true }).click();
      await expect(panel.getByLabel('界面调用分类')).toHaveValue('商店');
      await page.getByRole('button', { name: '重做', exact: true }).click();
      await expect(panel.getByLabel('界面调用分类')).toHaveValue('商店与奖励');
      await context.capture('01-call-settings');
    });
    await context.check('调用菜单按功能分类，页面直接按名称选择且来源独立；取消不改工程', async () => {
      const operations = await caller(); await context.save();
      const before = await context.read();
      await operations.getByRole('button', { name: '选择点击时动作', exact: true }).click();
      const menu = page.getByRole('dialog', { name: '可添加的点击步骤', exact: true });
      const choices = menu.locator('section > button:not(:disabled)');
      await assertPopoverItemsReachable(menu, [choices.first(), choices.last()]);
      await menu.getByLabel('搜索步骤名称或说明').fill('领取赠品');
      await expect(menu.getByRole('region', { name: '商店与奖励', exact: true })).toBeVisible();
      await expect(menu.getByRole('button', { name: '领取赠品', exact: true })).toContainText('本项目 · 界面蓝图');
      await context.assertPopoverFits('分类调用菜单', menu); await context.capture('02-direct-page-choice');
      await menu.getByLabel('搜索步骤名称或说明').press('Escape');
      assert.deepEqual(await context.read(), before);
      await operations.getByRole('button', { name: '选择点击时动作', exact: true }).click();
      await menu.getByLabel('搜索步骤名称或说明').fill('领取赠品');
      await menu.getByRole('button', { name: '领取赠品', exact: true }).click();
      await expect(menu).toBeHidden();
      assert.deepEqual((await context.save()).ui.clickPlans, before.ui.clickPlans);
      await expect(operations.locator('.ui-action-slot-head').first().locator('.ui-action-kind-icon')).toHaveCount(0);
    });
    await context.check('调用处定位本页事件图，真实编辑返回值，一次撤销重做且保存到原图', async () => {
      const operations = await caller();
      await operations.getByRole('button', { name: '编辑界面蓝图', exact: true }).click();
      const editor = page.locator('[data-ui-event-graph-id]');
      await expect(editor).toHaveAttribute('data-ui-event-graph-id', fixture.graphId);
      const result = page.locator(`.react-flow__node[data-id="${fixture.resultId}"]`);
      await expect(result).toBeVisible();
      const amount = result.getByLabel('返回 · 领取 1 份 · 数量', { exact: true });
      await amount.fill('7'); await amount.press('Tab');
      assert.equal((await context.save()).blueprints.find(graph => graph.id === fixture.graphId)!.nodes.find(node => node.id === fixture.resultId)!.properties.out_quantity, 7);
      await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect(amount).toHaveValue('1');
      await page.getByRole('button', { name: '重做', exact: true }).click(); await expect(amount).toHaveValue('7');
      await context.capture('03-editable-return-graph');
    });
    await context.check('独立预览实际按已修改蓝图返回7，不同调用输入与取消独立结算', async () => {
      await context.design(ids.hub);
      const preview = await openUiPreviewWindow(context.app, page);
      try {
        const part = (id: string) => preview.locator(`[data-preview-component="${id}"]`);
        await part(ids.open).click(); await expect(preview.getByText('入口甲：请选择赠品。', { exact: true })).toBeVisible();
        await context.capture('04-actual-dialog', preview);
        await part(fixture.one.id).click(); await expect(part('editable_status')).toContainText('数量 7');
        await expect(part('editable_status')).toContainText('完成次数：1');
        await part(ids.binary).click(); await expect(preview.getByText('入口乙：不同的调用输入。', { exact: true })).toBeVisible();
        await part(fixture.cancel.id).click(); await expect(part('editable_status')).toContainText('cancel · 数量 0');
        await expect(part('editable_status')).toContainText('完成次数：2');
        await context.capture('05-returned-results', preview);
      } finally { await preview.close(); }
    });
    await context.check('深浅主题199像素窄栏可编辑调用信息且无水平溢出', async () => {
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme); const panel = await settings();
        const inspector = page.locator('.ui-inspector-shell .inspector-scroll:visible');
        await context.narrowTo199(inspector);
        await panel.locator('.ui-page-call-settings').scrollIntoViewIfNeeded();
        await context.assertNoHorizontalOverflow('调用设置 ' + theme, inspector, 199);
        const labels = await panel.locator('.ui-page-call-settings .blueprint-member-field > span').evaluateAll(elements => elements.map(element => {
          const range = document.createRange(); range.selectNodeContents(element);
          return { text: element.textContent, lines: new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size };
        }));
        assert.ok(labels.length === 2 && labels.every(label => label.lines === 1), JSON.stringify(labels));
        await expect(panel.getByLabel('界面调用分类')).toHaveValue('商店与奖励');
        await context.capture('06-' + theme + '-narrow-settings');
      }
      await context.restoreWidth(); await context.setTheme('codexDark');
    });
    await context.check('保存重开仍可从调用处打开同一返回图，分类和结果不会丢失', async () => {
      const saved = await context.save(); await context.reopen(); page = context.page;
      assert.deepEqual(await context.read(), saved);
      const operations = await caller(); await operations.getByRole('button', { name: '编辑界面蓝图', exact: true }).click();
      await expect(page.locator('[data-ui-event-graph-id]')).toHaveAttribute('data-ui-event-graph-id', fixture.graphId);
      assert.equal((await context.read()).blueprints.find(graph => graph.id === fixture.graphId)!.nodes.find(node => node.id === fixture.resultId)!.properties.out_quantity, 7);
      context.evidence.pageId = fixture.pageId; context.evidence.graphId = fixture.graphId;
      await context.capture('07-reopened-blueprint');
    });
  },
} } });
