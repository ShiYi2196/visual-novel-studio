import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { applyTextScript } from '../src/core/text-script';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openStoryMode } from './lib/story-workspace';

const input = (page: Page) => page.getByRole('textbox', { name: '中文文本剧本', exact: true });
const hint = (page: Page) => page.getByRole('note', { name: '目录参数提示', exact: true });
const entry = (page: Page, name: string) => hint(page).getByRole('button', { name: `填写${name}`, exact: true });
async function chooseChapter(page: Page, name: string) {
  const chapter = page.locator('.story-directory .chapter-tree').filter({ has: page.locator('.chapter-label', { hasText: name }) });
  const label = chapter.locator('.chapter-label');
  if (await label.getAttribute('aria-expanded') === 'false') await label.click();
  await chapter.locator('.scene-row > button').first().click();
  await expect.poll(() => input(page).inputValue()).toContain('：' + name);
}
async function doubleClickHeading(page: Page, prefix: string) {
  await input(page).evaluate((field: HTMLTextAreaElement, prefix) => {
    const start = field.value.indexOf(prefix);
    if (start < 0) throw Error('找不到目录行：' + prefix);
    const row = field.value.slice(0, start).split('\n').length - 1;
    field.focus(); field.setSelectionRange(start, start);
    field.scrollTop = Math.max(0, row * parseFloat(getComputedStyle(field).lineHeight) - field.clientHeight / 3);
    field.dispatchEvent(new Event('scroll')); field.dispatchEvent(new Event('select', { bubbles: true }));
  }, prefix);
  const row = page.locator('.text-code-line').filter({ hasText: prefix }).first();
  await expect(row).toBeVisible();
  const bounds = await row.boundingBox(); assert.ok(bounds);
  await page.mouse.dblclick(bounds.x + 45, bounds.y + bounds.height / 2);
  await expect(hint(page)).toBeVisible();
}

await runDesktopAcceptance({ label: '目录参数记忆', artifactFolder: 'chapter-parameter-hints-2026-12-03', modules: {
  headings: {
    fixture: () => {
      const parsed = applyTextScript(createProject('目录参数记忆'), '#章节：前章【hint_chapter_a】\n#小章节：白天【hint_scene_a】\n#段落：开场【hint_passage_a】\n旁白：海上的光。\n#章节：后章【hint_chapter_b】\n#小章节：夜色【hint_scene_b】\n#段落：相遇【hint_passage_b】\n旁白：远处的灯。');
      assert.deepEqual(parsed.issues, []); return parsed.project;
    },
    run: async context => {
      let page = context.page;
      await openStoryMode(page, 'text');
      await chooseChapter(page, '前章');
      let emptyChapter = '';
      await context.check('直接填写自定义文字、数值、开关，无需预先定义或绑定组件', async () => {
        const before = await input(page).inputValue();
        await input(page).fill(before.replace('#章节：', '#章节(类型="主线",等级=3,隐藏=否)：'));
        await expect(page.locator('.story-text-draft-note')).toHaveAttribute('data-has-errors', 'false');
        await doubleClickHeading(page, '#章节(');
        await expect(entry(page, '类型')).toHaveAttribute('data-configured', 'true');
        await expect(entry(page, '等级')).toHaveAttribute('data-configured', 'true');
        await expect(entry(page, '隐藏')).toHaveAttribute('data-configured', 'true');
        await expect(hint(page).locator('.text-parameter-button svg')).toHaveCount(0);
        await context.capture('01-first-authored-parameters');
        await input(page).press('Escape');
      });
      await context.check('跨章双击无括号标题提供作品内参数，选择与取消不改正文', async () => {
        await chooseChapter(page, '后章');
        emptyChapter = await input(page).inputValue();
        await doubleClickHeading(page, '#章节：');
        await expect(entry(page, '类型')).toBeVisible();
        await expect(entry(page, '类型')).toHaveAttribute('data-configured', 'false');
        await context.capture('02-remembered-name');
        await entry(page, '类型').click();
        await expect(page.getByRole('option', { name: /^主线\s/ })).toBeVisible();
        assert.equal(await input(page).inputValue(), emptyChapter);
        await context.capture('03-remembered-value');
        await hint(page).getByRole('button', { name: '取消参数编辑', exact: true }).click();
        assert.equal(await input(page).inputValue(), emptyChapter);
      });
      await context.check('选值一次提交、一次撤销重做，标题与隐藏身份不变', async () => {
        await doubleClickHeading(page, '#章节：'); await entry(page, '类型').click();
        await page.getByRole('option', { name: /^主线\s/ }).click();
        await expect(input(page)).toHaveValue(/#章节\(类型="主线"\)：后章/);
        await input(page).press('Escape'); await input(page).press('Control+z');
        await expect(input(page)).toHaveValue(emptyChapter);
        await input(page).press('Control+y');
        await expect(input(page)).toHaveValue(/类型="主线"/);
        await doubleClickHeading(page, '#章节(');
        await expect(entry(page, '类型')).toHaveAttribute('data-configured', 'true');
        await context.capture('04-committed-highlight');
        await input(page).press('Escape');
        const saved = await context.save();
        const parsed = applyTextScript(saved, saved.scriptText!.content);
        assert.deepEqual(parsed.issues, []);
        assert.deepEqual(parsed.project.chapters.find(chapter => chapter.id === 'hint_chapter_b')?.headingParameters, { 类型: '主线' });
      });
      await context.check('小章节/段落复用相同参数，可填写新值和逗号文字', async () => {
        await doubleClickHeading(page, '#小章节：'); await entry(page, '类型').click();
        await hint(page).getByRole('textbox', { name: '类型参数值', exact: true }).fill('回忆, 傍晚');
        await hint(page).getByRole('button', { name: '确认类型', exact: true }).click();
        await expect(page.locator('.story-text-draft-note')).toHaveAttribute('data-has-errors', 'false');
        await input(page).press('Escape');
        await doubleClickHeading(page, '#段落：'); await entry(page, '隐藏').click();
        await page.getByRole('option', { name: /^否\s/ }).click();
        await expect(input(page)).toHaveValue(/#段落\(隐藏=否\)：相遇/);
        await input(page).press('Escape');
        const saved = await context.save(), parsed = applyTextScript(saved, saved.scriptText!.content);
        assert.equal(parsed.project.scenes.find(scene => scene.id === 'hint_scene_b')?.headingParameters?.类型, '回忆, 傍晚');
        assert.equal(parsed.project.nodes.find(node => node.id === 'hint_passage_b')?.headingParameters?.隐藏, false);
      });
      await context.check('保存重开、深浅窄窗与候选原地填写', async () => {
        await context.reopen(); page = context.page; await openStoryMode(page, 'text');
        await chooseChapter(page, '后章'); await context.setWindowWidth(1052);
        for (const theme of ['codexDark', 'codexLight'] as const) {
          await context.setTheme(theme);
          await doubleClickHeading(page, '#小章节('); await entry(page, '类型').click();
          await expect(page.getByRole('option', { name: /^回忆, 傍晚\s/ })).toBeVisible();
          await expect(page.getByRole('option', { name: /^主线\s/ })).toBeVisible();
          await context.assertPopoverFits(`目录提示-${theme}`, page.locator('.text-assistance'));
          await context.assertNoHorizontalOverflow(`目录参数-${theme}`, hint(page));
          await context.capture(`05-${theme}-reopened-hints`);
          await hint(page).getByRole('button', { name: '取消参数编辑', exact: true }).click();
        }
        const saved = await context.read();
        assert.ok(saved.scriptText?.content.includes('后章【hint_chapter_b】'));
        assert.ok(saved.scriptText?.content.includes('夜色【hint_scene_b】'));
        assert.ok(saved.scriptText?.content.includes('相遇【hint_passage_b】'));
      });
    },
  },
} });
