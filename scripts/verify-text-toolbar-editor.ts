import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { colorContrast } from '../src/renderer/editor-theme';
import { applyTextScript } from '../src/core/text-script';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openStoryMode } from './lib/story-workspace';
import { textCommentsNavigationFixture } from './lib/text-comments-navigation-fixture';

const names = ['自动换行', '隐藏演出', '彩色标注'] as const;
const hex = (color: string) => {
  const channels = color.match(/^rgb\((\d+), (\d+), (\d+)\)$/);
  assert.ok(channels, '按钮应使用不透明的主题颜色：' + color);
  return '#' + channels.slice(1).map(value => Number(value).toString(16).padStart(2, '0')).join('');
};
const colors = (button: Locator) => button.evaluate(element => {
  const style = getComputedStyle(element);
  return { background: style.backgroundColor, foreground: style.color, border: style.borderColor };
});

await runDesktopAcceptance({ label: '文本工具栏边框开关', artifactFolder: 'chapter-parameter-hints-2026-12-03', modules: {
  toolbar: {
    fixture: () => {
      const project = textCommentsNavigationFixture();
      const source = project.scriptText!.content.replace('旁白：启程前的台词。', '@等待：0.25\n旁白：启程前的台词。');
      const parsed = applyTextScript(project, source);
      assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
      return parsed.project;
    },
    run: async context => {
      let page = context.page;
      await openStoryMode(page, 'text');
      const input = () => page.getByRole('textbox', { name: '中文文本剧本', exact: true });
      const button = (name: string) => page.locator('.text-source-panel > .text-panel-heading').getByRole('button', { name, exact: true });
      const setToggle = async (name: string, enabled: boolean) => {
        if (await button(name).getAttribute('aria-pressed') !== String(enabled)) await button(name).click();
        await expect(button(name)).toHaveAttribute('aria-pressed', String(enabled));
      };
      const initial = await context.save();
      const measurements: unknown[] = [];
      context.evidence.toggleColors = measurements;
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.check(`${theme}：边框区分、原底色、悬停、功能和未修改正文`, async () => {
          await context.setTheme(theme);
          for (const name of names) await setToggle(name, false);
          const original = await input().inputValue();
          await expect(page.locator('.text-editor-toolbar').getByRole('button', { name: '插入指令', exact: true })).toHaveCount(0);
          await page.mouse.move(8, 8);
          const off = await Promise.all(names.map(name => colors(button(name))));
          await context.capture(`01-${theme}-off`);
          for (const [index, name] of names.entries()) {
            await setToggle(name, true);
            await page.mouse.move(8, 8);
            const on = await colors(button(name));
            const distinction = colorContrast(hex(on.border), hex(on.background));
            const readability = colorContrast(hex(on.foreground), hex(on.background));
            assert.equal(on.background, off[index].background, `${name}开启不应改成白色填充`);
            assert.notEqual(on.border, off[index].border, `${name}开启需要独立边框`);
            assert.ok(distinction >= 3, `${name}开启边框需清楚区分：${distinction}`);
            assert.ok(readability >= 4.5, `${name}开启后文字对比度不足：${readability}`);
            assert.ok(colorContrast(hex(off[index].foreground), hex(off[index].background)) >= 4.5);
            await button(name).hover();
            assert.deepEqual(await colors(button(name)), on, '悬停不能覆盖已开启的高亮');
            measurements.push({ theme, name, off: off[index], on, distinction, readability });
          }
          await expect(page.locator('.text-code-surface')).toHaveClass(/soft-wrap/);
          await expect(page.locator('.text-code-surface')).toHaveClass(/colorful-text/);
          assert.ok((await input().inputValue()).length < original.length, '隐藏演出需要实际收起指令');
          await page.mouse.move(8, 8);
          await context.capture(`02-${theme}-on`);
          for (const name of names) await setToggle(name, false);
          await expect(input()).toHaveValue(original);
          await expect(page.locator('.text-code-surface')).not.toHaveClass(/soft-wrap|colorful-text/);
          const saved = await context.save();
          assert.deepEqual(saved.scriptText, initial.scriptText);
          assert.deepEqual(saved.nodes, initial.nodes);
        });
      }
      await context.check('键盘切换、画面与结构选中态、窄窗口可操作', async () => {
        await context.setWindowWidth(1052);
        await button('自动换行').focus();
        await button('自动换行').press('Space');
        await expect(button('自动换行')).toHaveAttribute('aria-pressed', 'true');
        await expect(button('自动换行')).toBeFocused();
        await expect(button('自动换行')).toHaveCSS('outline-style', 'solid');
        const modes = page.getByRole('group', { name: '预览内容', exact: true });
        for (const mode of ['结构', '画面']) {
          await modes.getByRole('button', { name: mode, exact: true }).click();
          const selected = modes.locator('[aria-pressed=true]'), other = modes.locator('[aria-pressed=false]');
          await expect(selected).toHaveText(mode);
          const on = await colors(selected), off = await colors(other);
          assert.ok(colorContrast(hex(on.foreground), hex(on.background)) >= 4.5);
          assert.notEqual(on.background, off.background);
        }
        await context.assertNoHorizontalOverflow('文本标题开关栏', page.locator('.text-source-panel > .text-panel-heading'));
        for (const name of names) await expect(button(name)).toBeInViewport();
        await context.capture('03-light-narrow-mixed');
        await context.restoreWidth();
      });
      await context.check('移除顶部入口后，斜杠插入及@补全仍可用', async () => {
        const before = await input().inputValue();
        await input().press('Control+End'); await input().press('Enter');
        await page.keyboard.type('/');
        const picker = page.getByRole('dialog', { name: '中文指令面板', exact: true });
        await expect(picker).toBeVisible();
        await picker.getByRole('textbox', { name: '筛选中文指令', exact: true }).fill('等待');
        await picker.locator('[data-node-picker-item="wait"]').click();
        const parameters = page.getByRole('dialog', { name: '命令参数', exact: true });
        await parameters.getByLabel('秒数', { exact: true }).fill('0.2');
        await parameters.getByRole('button', { name: '插入指令', exact: true }).click();
        await expect.poll(() => input().inputValue()).toContain('@等待');
        await input().press('Control+End'); await input().press('Enter');
        await page.keyboard.type('@');
        await expect(page.getByRole('listbox', { name: '文本补全建议', exact: true })).toBeVisible();
        await context.capture('04-command-completion');
        await input().press('Escape'); await input().fill(before);
        const saved = await context.save();
        assert.deepEqual(saved.scriptText, initial.scriptText);
      });
      await context.check('保存重开后保留开关偏好，不向工程写入显示设置', async () => {
        await setToggle('自动换行', true); await setToggle('隐藏演出', false); await setToggle('彩色标注', true);
        await context.save(); await context.reopen(); page = context.page;
        await openStoryMode(page, 'text');
        for (const name of names) await expect(button(name)).toHaveAttribute('aria-pressed', String(name !== '隐藏演出'));
        await expect(page.locator('.text-editor-toolbar').getByRole('button', { name: '插入指令', exact: true })).toHaveCount(0);
        assert.deepEqual((await context.read()).scriptText, initial.scriptText);
        await context.capture('05-reopened-preferences');
      });
    },
  },
} });
