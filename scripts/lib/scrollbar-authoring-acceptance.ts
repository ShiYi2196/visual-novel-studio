import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import type { DesktopAcceptanceModule } from './modular-desktop-context';
import { scrollbarFixture, scrollbarIds } from './scrollbar-authoring-fixture';

export const scrollbarAuthoringAcceptance: DesktopAcceptanceModule = {
  fixture: ({ name }) => scrollbarFixture(name),
  async run(context) {
    const { page } = context, panel = page.locator('.ui-inspector-shell .inspector-scroll:visible');
    const bar = (id: string) => page.locator(`.ui-canvas [data-ui-linked-scrollbar="${id}"]`).getByRole('scrollbar');
    const viewport = page.locator(`.ui-canvas [data-ui-scroll-viewport="${scrollbarIds.flow}"]`);
    await context.design('ui:flowchart');
    await context.selectObject(scrollbarIds.horizontal);
    await context.check('添加滚动条并连接同页流程图', async () => {
      await panel.locator('.ui-object-add-full').click();
      await page.locator('.ui-component-add-menu:popover-open [data-ui-add-option="ui.scrollbar"]').click();
      const card = panel.locator('[data-ui-builtin-type="ui.scrollbar"]');
      await expect(card).toBeVisible();
      await card.getByLabel('滚动方向', { exact: true }).selectOption('horizontal');
      await card.getByLabel('滚动目标', { exact: true }).selectOption(scrollbarIds.flow);
      const project = await context.save();
      const mount = project.ui.components.find(component => component.id === scrollbarIds.horizontal)?.scriptBehaviors?.find(item => item.builtin?.type === 'ui.scrollbar');
      assert.equal(mount?.builtin?.fields.target, scrollbarIds.flow);
      assert.equal(mount?.builtin?.fields.orientation, 'horizontal');
    });
    await context.check('视觉比例、横纵滚动联动和满长禁用', async () => {
      const horizontal = bar(scrollbarIds.horizontal), vertical = bar(scrollbarIds.vertical), empty = bar(scrollbarIds.empty);
      await expect(horizontal).toHaveAttribute('aria-disabled', 'false');
      await expect(vertical).toHaveAttribute('aria-disabled', 'false');
      await expect(empty).toHaveAttribute('aria-disabled', 'true');
      const width = async (locator: typeof horizontal) => (await locator.boundingBox())!.width;
      assert.ok(await width(horizontal.locator('[data-flow-scrollbar-thumb]')) < await width(horizontal) * .8);
      assert.ok(Math.abs(await width(empty.locator('[data-flow-scrollbar-thumb]')) - await width(empty)) < 1);
      const thumb = (await horizontal.locator('[data-flow-scrollbar-thumb]').boundingBox())!, rail = (await horizontal.boundingBox())!;
      await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2);
      await page.mouse.down();
      await page.mouse.move(rail.x + rail.width - 1, rail.y + rail.height / 2, { steps: 16 });
      await page.mouse.up();
      await expect.poll(() => viewport.evaluate(element => element.scrollLeft / (element.scrollWidth - element.clientWidth))).toBeGreaterThan(.8);
      await viewport.evaluate(element => element.scrollTo({ left: 0, top: element.scrollHeight }));
      await expect(horizontal).toHaveAttribute('aria-valuenow', '0');
      const end = await vertical.getAttribute('aria-valuemax');
      assert.ok(end && Number(end) > 0);
      await expect(vertical).toHaveAttribute('aria-valuenow', end);
      await viewport.evaluate(element => element.scrollTo({ left: 0, top: 0 }));
      await expect(vertical).toHaveAttribute('aria-valuenow', '0');
      await context.capture('linked-scrollbars');
    });
    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme} 199px 滚动条属性`, async () => {
      await context.setTheme(theme);
      await context.selectObject(scrollbarIds.horizontal);
      await context.narrowTo199(panel);
      await context.assertNoHorizontalOverflow('滚动条属性', panel, 199);
      await context.capture(`scrollbar-inspector-${theme}`);
      await context.restoreWidth();
    });
  },
};
