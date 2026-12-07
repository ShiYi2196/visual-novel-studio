import assert from 'node:assert/strict';
import path from 'node:path';
import { expect } from '@playwright/test';
import type { DesktopAcceptanceModule } from './modular-desktop-context';
import { fixtureList, managedListFixture, writeManagedListAssets } from './managed-lists-fixture';

export const managedListsAcceptance: DesktopAcceptanceModule = {
  fixture: async fixture => { await writeManagedListAssets(path.dirname(fixture.projectFile)); return managedListFixture(fixture.name); },
  async run(context) {
    const { page } = context, panel = page.locator('.ui-inspector-shell .inspector-scroll:visible');
    const open = async (host: string, kind: string) => { await context.selectObject(host); const card = panel.locator(`[data-managed-list-kind="${kind}"]`); await expect(card).toBeVisible(); return card; };
    await context.design('ui:main');
    await context.check('加入角色与调整顺序只变更名单及关联行', async () => {
      const before = await context.read(), card = await open('voice_host', 'voice');
      await card.getByLabel('添加角色', { exact: true }).selectOption('wen'); await card.getByTitle('添加所选条目', { exact: true }).click();
      await card.getByTitle('上移条目', { exact: true }).click();
      const saved = await context.save(), list = fixtureList(saved, 'voice_host');
      assert.deepEqual(list.items.map(item => item.characterId), ['lin','wen','yu']);
      assert.equal(list.items[2].row!.rootId, fixtureList(before, 'voice_host').items[1].row!.rootId);
      context.evidence.voiceRows = list.items.map(item => [item.id, item.row!.rootId, item.characterId]);
    });
    for (const theme of ['codexDark','codexLight'] as const) await context.check(`${theme} 199px 行模板接线和预演`, async () => {
      await context.setTheme(theme); await context.design('ui:main'); const card = await open('gallery_left', 'gallery');
      await context.narrowTo199(panel);
      for (const name of ['行预制体与接线','排列与预演']) { const summary = card.getByText(name, { exact: true }); if (await summary.locator('..').getAttribute('open') === null) await summary.click(); }
      await card.getByRole('button', { name: '锁定', exact: true }).click();
      context.evidence[`overflow-${theme}`] = await panel.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        return [...element.querySelectorAll<HTMLElement>('*')].filter(child => {
          const rect = child.getBoundingClientRect();
          return rect.width && rect.height && (rect.right > bounds.left + element.clientWidth + 1 || child.scrollWidth > child.clientWidth + 1);
        }).map(child => ({ tag: child.tagName, class: child.className, width: child.clientWidth, scrollWidth: child.scrollWidth, text: child.textContent?.slice(0, 100), position: getComputedStyle(child).position }));
      });
      await context.assertNoHorizontalOverflow('画廊组件字段', panel, 199);
      await context.capture(`gallery-locked-${theme}`); await card.getByRole('button', { name: '已解锁', exact: true }).click(); await context.capture(`gallery-open-${theme}`);
      await card.getByRole('button',{name:'长名单',exact:true}).click(); await card.getByTitle('样例下一页').click(); await expect(card.getByLabel('长名单样例')).toContainText('2/120'); await context.assertNoHorizontalOverflow('长名单预演',panel,199);
      await context.restoreWidth();
    });
    await context.check('卸载保留各角色滑条与对象，一次撤销恢复原名单和接线', async () => {
      const before = await context.read(), list = fixtureList(before,'voice_host'); await context.design('ui:main'); await open('voice_host','voice');
      await panel.getByTitle('移除角色音量列表',{exact:true}).click(); await expect(panel.locator('[data-managed-list-kind="voice"]')).toHaveCount(0);
      const removed = await context.save(); assert.equal(removed.ui.components.length,before.ui.components.length);
      for (const item of list.items) { const slider = removed.ui.components.find(node => node.id === item.row!.parts[list.slots.slider!]); assert.equal(slider?.active,false); assert.equal(slider?.readOnly,true); assert.equal(slider?.preference,undefined); }
      await page.keyboard.press('Control+z'); await expect(panel.locator('[data-managed-list-kind="voice"]')).toBeVisible(); const restored = await context.save();
      assert.deepEqual(fixtureList(restored,'voice_host'),list); await context.capture('restore-uninstalled-list');
    });
    await context.check('为第二项建立独立外观、定位模板与大图查看器、保存重开', async () => {
      let card = await open('gallery_left','gallery'); await card.getByLabel('内容名单', { exact: true }).selectOption('second'); await card.getByTitle('定位并编辑本行外观', { exact: true }).click();
      const saved = await context.save(), list = fixtureList(saved, 'gallery_left'); assert.ok(list.items[1].row); assert.equal(fixtureList(saved, 'gallery_right').items[1].row, undefined);
      await expect(page.locator(`[data-hierarchy-id="${list.items[1].row!.rootId}"]`)).toHaveAttribute('aria-selected','true'); await context.capture('private-appearance');
      card = await open('gallery_left','gallery'); const summary = card.getByText('行预制体与接线', { exact:true }); if (await summary.locator('..').getAttribute('open') === null) await summary.click();
      await card.getByRole('button',{name:'编辑大图查看器', exact:true}).click(); await expect(page.locator(`[data-hierarchy-id="${list.chrome.viewerRoot}"]`)).toHaveAttribute('aria-selected','true'); await context.capture('editable-viewer');
      await context.reopen(); assert.deepEqual(fixtureList(await context.read(), 'gallery_left').items[1].row, list.items[1].row);
    });
  },
};
