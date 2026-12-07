import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openStoryMode } from './lib/story-workspace';
import { textCommentsNavigationFixture } from './lib/text-comments-navigation-fixture';

const input = (page: Page) => page.getByRole('textbox', { name: '中文文本剧本', exact: true });
const chapterView = (page: Page) => page.locator('.text-editor-view');
const chooseChapter = async (page: Page, name: string) => {
  const chapter = page.locator('.story-directory .chapter-tree').filter({ has: page.locator('.chapter-label', { hasText: name }) });
  const label = chapter.locator('.chapter-label');
  if (await label.getAttribute('aria-expanded') === 'false') await label.click();
  await chapter.locator('.scene-row > button').first().click();
  await expect.poll(() => input(page).inputValue()).toContain('# 章节：' + name);
};
const sourceLink = (page: Page) => page.locator('.text-command-link').filter({ hasText: '同名' }).first();
async function reveal(page: Page, text: string) {
  await input(page).evaluate((field: HTMLTextAreaElement, text) => {
    const start = field.value.indexOf(text); if (start < 0) throw new Error('缺少文本：' + text);
    const row = field.value.slice(0, start).split('\n').length - 1;
    field.focus(); field.setSelectionRange(start, start);
    field.scrollTop = Math.max(0, row * parseFloat(getComputedStyle(field).lineHeight) - field.clientHeight / 3);
    field.dispatchEvent(new Event('scroll')); field.dispatchEvent(new Event('select', { bubbles: true }));
  }, text);
}
async function pointAtLink(page: Page) {
  const point = await sourceLink(page).evaluate(element => {
    const rect = element.getClientRects()[0]; return { x: rect.left + Math.min(6, rect.width / 2), y: rect.top + rect.height / 2 };
  });
  await page.mouse.move(point.x, point.y); return point;
}

await runDesktopAcceptance({ label: '文本注释与Ctrl定位', artifactFolder: 'text-comments-navigation-2026-12-03', modules: {
  text: {
    fixture: textCommentsNavigationFixture,
    run: async context => {
      let page = context.page;
      await openStoryMode(page, 'text');
      await chooseChapter(page, '开篇');
      await context.check('行尾和块注释灰显，注释内目录与引用保持可编辑原文', async () => {
        const field = input(page);
        const value = await field.inputValue();
        assert.ok(value.includes('不会创建的章节【comment_disabled_chapter】'));
        assert.ok(value.includes('/* 暂时关闭的片段'));
        const options = await page.locator('.story-directory .chapter-label').allTextContents();
        assert.ok(!options.includes('不会创建的章节'));
        await reveal(page, '/*');
        await expect(page.locator('.text-comment-token').filter({ hasText: '幽灵角色' })).toBeVisible();
        await expect(page.locator('.text-command-link')).toHaveCount(1);
        await context.capture('01-dark-comments');
      });
      await context.check('Ctrl悬停高亮有效目标，松开恢复；普通点击不跳转', async () => {
        await reveal(page, '@跳转：目标');
        const before = await input(page).inputValue(), point = await pointAtLink(page);
        await expect(sourceLink(page)).not.toHaveClass(/active/);
        await page.keyboard.down('Control');
        await expect(sourceLink(page)).toHaveClass(/active/);
        await expect(input(page)).toHaveCSS('cursor', 'pointer');
        await context.capture('02-dark-ctrl-target');
        await page.keyboard.up('Control');
        await expect(sourceLink(page)).not.toHaveClass(/active/);
        await page.mouse.click(point.x, point.y);
        await expect(chapterView(page)).toHaveAttribute('data-chapter-key', 'chapter:comment_chapter_a:0');
        assert.equal(await input(page).inputValue(), before);
      });
      await context.check('Ctrl点击按稳定身份跨章节定位并选中目标行，不改工程', async () => {
        const before = await context.save();
        await reveal(page, '@跳转：目标');
        const point = await pointAtLink(page); await page.keyboard.down('Control');
        await page.mouse.click(point.x, point.y); await page.keyboard.up('Control');
        await expect(chapterView(page)).toHaveAttribute('data-chapter-key', 'chapter:comment_chapter_b:0');
        await expect.poll(() => input(page).evaluate((field: HTMLTextAreaElement) => field.value.slice(field.selectionStart, field.selectionEnd))).toBe('# 段落：同名');
        assert.deepEqual((await context.save()).scriptText, before.scriptText);
        await context.capture('03-jump-destination');
      });
      await context.check('软换行与浅色高亮；Ctrl键盘定位展开已折叠目标', async () => {
        await context.setTheme('codexLight');
        const wrap = page.getByRole('button', { name: '自动换行', exact: true });
        if (await wrap.getAttribute('aria-pressed') !== 'true') await wrap.click();
        await reveal(page, '# 段落：同名');
        await page.getByRole('button', { name: '折叠同名', exact: true }).click();
        await chooseChapter(page, '开篇');
        await reveal(page, '@跳转：目标'); await pointAtLink(page); await page.keyboard.down('Control');
        await expect(sourceLink(page)).toHaveClass(/active/); await context.capture('04-light-ctrl-target');
        await page.keyboard.up('Control');
        await input(page).evaluate((field: HTMLTextAreaElement) => {
          const start = field.value.indexOf('@跳转：目标="同名') + '@跳转：目标="'.length;
          field.focus(); field.setSelectionRange(start, start + 2); field.dispatchEvent(new Event('select', { bubbles: true }));
        });
        await input(page).press('Control+Enter');
        await expect.poll(() => input(page).evaluate((field: HTMLTextAreaElement) => field.value.slice(field.selectionStart, field.selectionEnd))).toBe('# 段落：同名');
        await expect(page.getByRole('button', { name: '折叠同名', exact: true })).toBeVisible();
      });
      await context.check('注释编辑、撤销、保存重开；模式切换后注释仍保留', async () => {
        await chooseChapter(page, '开篇');
        const before = await input(page).inputValue();
        await input(page).fill(before.replace('作者的行尾备注', '已修改的行尾备注'));
        await input(page).press('Control+z'); await expect(input(page)).toHaveValue(before);
        await input(page).press('Control+y'); await expect(input(page)).toHaveValue(before.replace('作者的行尾备注', '已修改的行尾备注'));
        const saved = await context.save(); assert.ok(saved.scriptText?.content.includes('已修改的行尾备注'));
        await openStoryMode(page, 'script');
        await page.locator('.story-directory .tree-node').filter({ hasText: '出发' }).click();
        await page.getByRole('button', { name: '重命名模块', exact: true }).click();
        const nodeName = page.getByRole('textbox', { name: '模块名称', exact: true });
        await nodeName.fill('出发修订'); await nodeName.press('Enter');
        await openStoryMode(page, 'text');
        assert.ok((await input(page).inputValue()).includes('/* 暂时关闭的片段'));
        await context.save();
        await context.reopen(); page = context.page; await openStoryMode(page, 'text');
        await chooseChapter(page, '开篇');
        assert.ok((await input(page).inputValue()).includes('已修改的行尾备注'));
        await reveal(page, '/*'); await context.capture('05-reopened-comments');
      });
      await context.check('未闭合注释显示诊断，修正后正常编辑且保留其他内容', async () => {
        await input(page).press('Control+End'); await input(page).press('Enter');
        await page.keyboard.type('/* 尚未结束');
        await expect(input(page)).toBeFocused();
        await expect(page.getByRole('dialog', { name: '中文指令面板', exact: true })).toHaveCount(0);
        await expect(page.locator('.story-text-draft-note')).toHaveAttribute('data-has-errors', 'true');
        await page.keyboard.type(' */');
        await expect(page.locator('.story-text-draft-note')).toHaveAttribute('data-has-errors', 'false');
        await input(page).press('Enter'); await page.keyboard.type('// 键入的行注释');
        await expect(input(page)).toBeFocused();
        await expect(page.getByRole('dialog', { name: '中文指令面板', exact: true })).toHaveCount(0);
        const saved = await context.save();
        assert.ok(saved.scriptText?.content.includes('/* 尚未结束 */'));
        assert.ok(saved.scriptText?.content.includes('// 键入的行注释'));
        assert.equal(saved.chapters.length, 2);
        assert.ok(saved.nodes.some(node => node.id === 'comment_remote'));
        await context.capture('06-typed-comments');
      });
    },
  },
} });
