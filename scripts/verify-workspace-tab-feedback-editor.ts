import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { createProject } from '../src/core/model';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';

const appearance = (target: Locator) => target.evaluate(element => {
  const style = getComputedStyle(element);
  return { background: style.backgroundColor, border: style.borderBottomColor, shadow: style.boxShadow, outline: style.outlineStyle, outlineWidth: style.outlineWidth, opacity: style.opacity };
});

await runDesktopAcceptance({
  artifactFolder: 'workspace-tab-feedback-2026-12-04', label: '页签选中与关闭按钮反馈',
  modules: {
    tabs: {
      fixture: ({ name }) => createProject(name),
      async run(context) {
        const { page, check, capture, evidence } = context;
        const row = page.getByRole('group', { name: '创作工作区' }), header = page.locator('.app-header');
        const tab = (id: string) => row.locator(`[data-workspace-tab="${id}"]`);
        const whole = (id: string) => tab(id).locator('..');
        const close = (name: string) => row.getByRole('button', { name: `关闭${name}页面`, exact: true });
        const noInnerHighlight = async (id: string) => {
          const style = await appearance(tab(id));
          assert.equal(style.background, 'rgba(0, 0, 0, 0)');
          assert.equal(style.outline, 'none'); assert.equal(style.shadow, 'none');
          return style;
        };
        const initial = await context.read();
        for (const theme of ['codexDark', 'codexLight'] as const) {
          await context.setTheme(theme); await context.setWindowWidth(1024);
          await check(`${theme}文字悬停与点击不叠加选中框，仅关闭按钮单独高亮`, async () => {
            await tab('script').click(); await page.mouse.move(8, 160);
            const selected = await appearance(whole('script')), idleClose = await appearance(close('剧本'));
            assert.notEqual(selected.background, 'rgba(0, 0, 0, 0)'); assert.notEqual(selected.shadow, 'none');
            await tab('script').hover(); await noInnerHighlight('script');
            assert.deepEqual(await appearance(whole('script')), selected);
            await page.mouse.down();
            try { await noInnerHighlight('script'); assert.deepEqual(await appearance(whole('script')), selected); }
            finally { await page.mouse.up(); }
            await capture(`01-selected-text-${theme}`, header);
            await close('剧本').hover();
            const hoverClose = await appearance(close('剧本'));
            assert.notEqual(hoverClose.background, idleClose.background); assert.equal(hoverClose.opacity, '1');
            assert.deepEqual(await appearance(whole('script')), selected); await noInnerHighlight('script');
            await capture(`02-close-hover-${theme}`, header);
            await tab('flowchart').hover(); await noInnerHighlight('flowchart');
            await expect(tab('flowchart')).toHaveAttribute('aria-pressed', 'false');
            evidence[`${theme}-pointer`] = { selected, idleClose, hoverClose };
          });
          await check(`${theme}键盘焦点使用整页签边界，关闭按钮可独立聚焦并关闭重开`, async () => {
            await tab('script').click(); await page.mouse.move(8, 160);
            const inactiveBorder = (await appearance(whole('flowchart'))).border;
            await tab('script').press('ArrowRight');
            await expect(tab('flowchart')).toBeFocused(); await expect(tab('script')).toHaveAttribute('aria-pressed', 'true');
            await noInnerHighlight('flowchart');
            const focused = await appearance(whole('flowchart')); assert.notEqual(focused.border, inactiveBorder);
            await capture(`03-keyboard-target-${theme}`, header);
            await tab('flowchart').press('ArrowLeft');
            await expect(tab('script')).toBeFocused(); await noInnerHighlight('script');
            await page.keyboard.press('Tab'); await expect(close('剧本')).toBeFocused();
            const closeFocus = await appearance(close('剧本'));
            assert.equal(closeFocus.outline, 'solid');
            const outlinePixels = Number.parseFloat(closeFocus.outlineWidth) * await page.evaluate(() => devicePixelRatio);
            assert.ok(outlinePixels >= 1 && Number.parseFloat(closeFocus.outlineWidth) <= 1, JSON.stringify({ closeFocus, outlinePixels }));
            await noInnerHighlight('script'); await capture(`04-keyboard-close-${theme}`, header);
            await page.keyboard.press('Enter'); await expect(tab('script')).toHaveCount(0);
            await page.getByRole('button', { name: '添加页面', exact: true }).click();
            const menu = page.getByRole('dialog', { name: '添加页面', exact: true });
            await menu.getByLabel('搜索编辑页').fill('剧本');
            await menu.getByRole('button').filter({ has: page.locator('span').filter({ hasText: /^剧本$/u }) }).click();
            await expect(tab('script')).toHaveAttribute('aria-pressed', 'true'); await expect(menu).toBeHidden();
            const scrollStyle = await row.evaluate(element => ({ scrollbar: getComputedStyle(element).scrollbarWidth, overflowY: getComputedStyle(element).overflowY }));
            assert.deepEqual(scrollStyle, { scrollbar: 'none', overflowY: 'hidden' });
            assert.deepEqual(await context.read(), initial); await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
            evidence[`${theme}-keyboard`] = { focused, closeFocus };
          });
        }
      },
    },
  },
});
