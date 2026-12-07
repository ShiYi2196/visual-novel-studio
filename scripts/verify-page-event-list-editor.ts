import assert from 'node:assert/strict';
import path from 'node:path';
import { expect } from '@playwright/test';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { pageEventListFixture, pageEventListPage, writePageEventListAssets } from './lib/page-event-list-fixture';
import { openUiPageSettings, expectWorkbenchSaved } from './lib/ui-design-controls';
import { openUiPreviewWindow } from './lib/ui-preview-window';
import { assertPopoverItemsReachable } from './lib/popover-acceptance';
import { validateProject } from '../src/core/validate';

await runDesktopAcceptance({ artifactFolder: 'page-event-list-2026-12-07', label: '页面事件列表', modules: { events: {
  fixture: ({ name }) => pageEventListFixture(name),
  prepare: async ({ projectFile }, project) => writePageEventListAssets(path.dirname(projectFile), project),
  async run(context) {
    let page = context.page;
    const settings = () => page.getByLabel('当前页面设置', { exact: true }).filter({ visible: true });
    const show = () => settings().locator('[data-page-event-phase="show"]');
    const music = () => show().locator('[data-event-type="playMusic"]');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const open = async (pageId = pageEventListPage) => { await context.design(pageId); await openUiPageSettings(page, '页面事件'); };

    await context.check('浏览显示时音乐与条件分支不写工程；空页面首次操作可一次撤销', async () => {
      await open(); await expect(music()).toBeVisible(); await expect(show().locator('[data-event-type="branch"]')).toBeVisible();
      await expectWorkbenchSaved(page); await show().scrollIntoViewIfNeeded(); await context.capture('01-page-event-list');
      await open('qa_empty_events'); await expectWorkbenchSaved(page);
      await show().getByRole('button', { name: '为本页显示时添加操作', exact: true }).click();
      const menu = page.getByRole('dialog', { name: '添加页面操作', exact: true });
      await context.assertPopoverFits('操作分类菜单', menu);
      await menu.locator('[data-node-picker-item="delay"]').click();
      await expect(show().locator('[data-event-type="delay"]')).toHaveCount(1);
      await button('撤销').click(); await expect(show().locator('[data-event-type="delay"]')).toHaveCount(0); await expectWorkbenchSaved(page);
      await button('重做').click(); await expect(show().locator('[data-event-type="delay"]')).toHaveCount(1);
      await context.save();
    });

    await context.check('音乐参数直接修改，定位事件图看到同一节点，图中修改回列表可见', async () => {
      await open(); await music().getByRole('button', { name: '展开播放音乐', exact: true }).click();
      const fade = music().getByRole('spinbutton', { name: '播放音乐 · 淡入秒数', exact: true });
      await fade.fill('0.6'); await fade.press('Tab');
      let saved = await context.save(); const graph = saved.blueprints.find(graph => graph.uiPageId === pageEventListPage)!;
      const node = graph.nodes.find(node => node.type === 'playMusic')!;
      assert.equal(node.properties.fade, .6);
      await context.capture('02-inline-music-fields');
      await music().getByRole('button', { name: '定位播放音乐节点', exact: true }).click();
      const card = page.locator(`.react-flow__node[data-id="${node.id}"]`);
      await expect(card).toHaveClass(/selected/);
      const cardFade = card.getByRole('spinbutton', { name: '播放音乐 · 淡入秒数', exact: true });
      await cardFade.fill('0.8'); await cardFade.press('Tab');
      await open(); await music().getByRole('button', { name: '展开播放音乐', exact: true }).click();
      await expect(music().getByRole('spinbutton', { name: '播放音乐 · 淡入秒数', exact: true })).toHaveValue('0.8');
      saved = await context.save(); assert.equal(saved.blueprints.find(item => item.id === graph.id)!.nodes.find(item => item.id === node.id)?.properties.fade, .8);
    });

    await context.check('菜单分类折叠搜索和边缘定位，添加复制排序删除保持同一事件图', async () => {
      await open('qa_empty_events');
      await show().getByRole('button', { name: '添加操作', exact: true }).click();
      const menu = page.getByRole('dialog', { name: '添加页面操作', exact: true });
      const category = menu.getByRole('button', { name: /^音频/ }).first();
      await category.click(); await expect(category).toHaveAttribute('aria-expanded', 'false');
      await menu.getByRole('textbox', { name: '搜索要添加的节点', exact: true }).fill('播放音频');
      await expect(menu.locator('[data-node-picker-item="playAudio"]')).toBeVisible();
      await menu.getByRole('textbox', { name: '搜索要添加的节点', exact: true }).fill('');
      await assertPopoverItemsReachable(menu, [menu.locator('[data-node-picker-item="playMusic"]'), menu.locator('[data-node-picker-item="return"]')]);
      await context.capture('03-action-menu');
      await menu.locator('[data-node-picker-item="setVariable"]').click();
      const setters = show().locator('[data-event-type="setVariable"]');
      await setters.getByRole('button', { name: '展开设置状态', exact: true }).click();
      await setters.getByLabel('设置状态 · 状态变量', { exact: true }).selectOption('qa_event_count');
      await setters.getByRole('button', { name: '收起设置状态', exact: true }).click();
      await setters.getByRole('button', { name: '设置状态更多操作', exact: true }).click(); await page.getByRole('menuitem', { name: '复制操作', exact: true }).click();
      await expect(setters).toHaveCount(2);
      await setters.first().getByRole('button', { name: '设置状态更多操作', exact: true }).click(); await page.getByRole('menuitem', { name: '上移', exact: true }).click();
      await expect(show().locator('[data-event-operation]').first()).toHaveAttribute('data-event-type', 'setVariable');
      await setters.last().getByRole('button', { name: '设置状态更多操作', exact: true }).click(); await page.getByRole('menuitem', { name: '删除操作', exact: true }).click();
      await expect(setters).toHaveCount(1);
      await button('撤销').click(); await expect(setters).toHaveCount(2);
      await button('重做').click(); await expect(setters).toHaveCount(1);
    });

    await context.check('深浅主题199px面板可编辑参数，关闭和焦点事件分组可独立折叠', async () => {
      await open(); await music().getByRole('button', { name: '展开播放音乐', exact: true }).click();
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme); await context.narrowTo199();
        await music().scrollIntoViewIfNeeded(); await context.assertNoHorizontalOverflow(theme, settings());
        await context.capture(`04-${theme}-narrow`);
      }
      await context.restoreWidth(); await context.setTheme('codexDark');
      const heading = show().locator(':scope > summary');
      assert.equal(await heading.evaluate(element => getComputedStyle(element).borderRadius), '0px');
      const closed = settings().locator('[data-page-event-phase="closed"]');
      await closed.locator(':scope > summary').click(); await expect(closed).not.toHaveAttribute('open');
      await closed.locator(':scope > summary').click(); await expect(closed).toHaveAttribute('open');
    });

    await context.check('条件来源可切换固定值和参数，真实独立预览按页面显示执行', async () => {
      await open(); const branch = show().locator('[data-event-type="branch"]');
      await branch.getByRole('button', { name: '展开条件分支', exact: true }).click();
      const source = branch.getByLabel('条件分支 · 条件来源', { exact: true });
      await source.selectOption('');
      await branch.getByLabel('条件分支 · 条件', { exact: true }).selectOption('false');
      await source.selectOption('parameter:qa_event_allowed');
      await context.save(); await context.capture('05-conditional-operations');
      const preview = await openUiPreviewWindow(context.app, page);
      await expect(preview.locator('.ui-logic-preview-frame').getByText('页面操作工作台', { exact: true })).toBeVisible();
      await preview.getByRole('checkbox', { name: '按时间预演' }).check();
      await preview.getByRole('button', { name: '播放计时', exact: true }).click();
      await expect.poll(() => preview.locator('audio').evaluateAll(elements => elements.some(element => element instanceof HTMLAudioElement && !element.paused && element.currentTime > 0))).toBe(true);
      await context.capture('06-independent-preview', preview);
      await preview.getByRole('button', { name: '关闭预览', exact: true }).click();
      const saved = await context.save();
      assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
      await context.reopen(); page = context.page; await open();
      await music().getByRole('button', { name: '展开播放音乐', exact: true }).click();
      await expect(music().getByRole('spinbutton', { name: '播放音乐 · 淡入秒数', exact: true })).toHaveValue('0.8');
    });
  },
} } });
