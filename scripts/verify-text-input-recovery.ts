import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator } from '@playwright/test';
import { chapterImagePerformanceId } from '../src/core/chapter-performances';
import { createProject } from '../src/core/model';
import { textCommandAction } from '../src/core/text-script';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openStoryMode } from './lib/story-workspace';

const diagnose = process.argv.includes('--diagnose');
const selectEnd = (field: Locator) => field.evaluate((input: HTMLTextAreaElement) => {
  input.focus();
  const row = input.value.indexOf('第二句。');
  if (row < 0) throw new Error('缺少测试台词');
  const newline = input.value.indexOf('\n', row), end = newline < 0 ? input.value.length : newline;
  input.setSelectionRange(end, end);
});

await runDesktopAcceptance({ label: '文本输入恢复', artifactFolder: 'resource-sharing-2026-12-03', requested: [], modules: {
  textInput: {
    prepare: diagnose ? async ({ projectFile }, project) => {
      await fs.writeFile(projectFile, JSON.stringify(project, null, 2) + '\n');
    } : undefined,
    fixture: () => {
      const project = createProject('文本输入恢复');
      const passage = project.nodes.find(node => node.kind === 'passage')!;
      passage.name = '输入检查';
      passage.lines = [{ id: 'first_line', text: '第一句。', actions: [] }, { id: 'second_line', text: '第二句。', actions: [] }];
      return project;
    },
    run: async context => {
      const { page, app, evidence } = context;
      const results: { name: string; edited: boolean; focus?: unknown }[] = [];
      evidence.diagnostic = diagnose;
      evidence.results = results;
      await openStoryMode(page, 'text');
      const text = page.getByRole('textbox', { name: '中文文本剧本', exact: true });
      const verifyTyped = async (field: Locator, token: string, name: string) => {
        await selectEnd(field);
        const before = await field.inputValue();
        const caret = await field.evaluate((input: HTMLTextAreaElement) => input.selectionStart);
        await page.keyboard.type(token);
        const edited = (await field.inputValue()) === before.slice(0, caret) + token + before.slice(caret);
        const focus = await field.evaluate(input => ({ active: input.ownerDocument.activeElement === input, document: input.ownerDocument.hasFocus() }));
        results.push({ name, edited, focus });
        if (!diagnose) assert.ok(edited, name);
        return edited;
      };
      await context.check('普通输入与原生窗口失焦后恢复', async () => {
        await verifyTyped(text, 'a', '普通输入');
        await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].blurWebView(); });
        await text.click({ position: { x: 40, y: 30 } });
        await verifyTyped(text, 'b', '点击恢复页面焦点');
      });
      await context.check('浏览器确认框取消后继续输入', async () => {
        const dismissed = page.waitForEvent('dialog').then(dialog => dialog.dismiss());
        await Promise.all([page.evaluate(() => window.confirm('隔离测试：取消后继续编辑。')), dismissed]);
        await text.click({ position: { x: 40, y: 30 } });
        await verifyTyped(text, 'c', '确认框取消后输入');
        await context.capture('01-text-after-dialog');
      });
      await context.check('文本模式窗口失焦后恢复行选择', async () => {
        await selectEnd(text);
        await expect.poll(() => page.locator('.text-code-line.active').getAttribute('data-text-row')).not.toBeNull();
        await text.evaluate(input => {
          input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
          window.dispatchEvent(new Event('blur'));
          window.dispatchEvent(new Event('focus'));
          const offset = (input as HTMLTextAreaElement).value.indexOf('第一句。');
          (input as HTMLTextAreaElement).setSelectionRange(offset, offset);
          input.dispatchEvent(new Event('select', { bubbles: true }));
        });
        const expectedRow = await text.evaluate((input: HTMLTextAreaElement) => input.value.slice(0, input.selectionStart).split('\n').length);
        if (!diagnose) await expect(page.locator('.text-code-line.active')).toHaveAttribute('data-text-row', String(expectedRow));
        const actualRow = await page.locator('.text-code-line.active').getAttribute('data-text-row');
        evidence.interruptedSelection = { expectedRow, actualRow };
        results.push({ name: '窗口失焦后行选择恢复', edited: actualRow === String(expectedRow) });
        await page.getByRole('button', { name: '作品设置', exact: true }).focus();
        await text.focus();
      });
      await context.check('流程文本在中断的输入法会话后恢复提交', async () => {
        await page.getByRole('group', { name: '剧本编辑模式' }).getByRole('button', { name: '流程编辑', exact: true }).click();
        const chapter = page.locator('.react-flow__node-storyContainer .graph-node-title strong').first();
        await expect(chapter).toBeVisible();
        await chapter.dblclick();
        const field = page.getByRole('textbox', { name: '段落台词', exact: true }).first();
        await expect(field).toBeVisible();
        await selectEnd(field);
        await field.evaluate(input => {
          input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
        });
        await page.getByRole('button', { name: '撤销流程修改', exact: true }).focus();
        await field.click();
        await verifyTyped(field, 'recover', '输入法中断后正常按键');
        const expected = await field.inputValue();
        await page.getByRole('group', { name: '剧本编辑模式' }).getByRole('button', { name: '文本编辑', exact: true }).click();
        const persisted = (await text.inputValue()).includes('recover');
        results.push({ name: '输入法中断后内容写入工程', edited: persisted });
        evidence.interruptedInput = { displayed: expected, persisted };
        if (!diagnose) assert.ok(persisted, '文本看似可输入但未提交工程');
        await context.capture('02-text-after-interrupted-ime');
      });
      if (!diagnose) await context.check('流程输入法冲突恢复后可继续选行、编辑和撤销', async () => {
        await page.getByRole('group', { name: '剧本编辑模式' }).getByRole('button', { name: '流程编辑', exact: true }).click();
        const field = page.getByRole('textbox', { name: '段落台词', exact: true }).first();
        await expect(field).toBeVisible();
        await verifyTyped(field, 'atomic', '冲突前写入');
        await field.evaluate(input => input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' })));
        await page.getByRole('button', { name: '撤销流程修改', exact: true }).evaluate(button => (button as HTMLButtonElement).click());
        await field.evaluate(input => input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' })));
        await expect(page.getByText('修改未写入工程。', { exact: true })).toBeVisible();
        await expect(field).not.toHaveValue(/atomic/);
        await verifyTyped(field, 'afterConflict', '冲突恢复后输入');
        await expect(page.getByText('修改未写入工程。', { exact: true })).toHaveCount(0);
        await field.press('Control+Home');
        await expect(field).toHaveAttribute('data-active-line-id', 'first_line');
        await selectEnd(field);
        const client = await page.context().newCDPSession(page);
        try {
          await client.send('Input.imeSetComposition', { text: '流程', selectionStart: 2, selectionEnd: 2 });
          await client.send('Input.insertText', { text: '流程输入完成' });
        } finally { await client.detach(); }
        await expect(field).toHaveValue(/流程输入完成/);
        await page.getByRole('group', { name: '剧本编辑模式' }).getByRole('button', { name: '文本编辑', exact: true }).click();
        await expect(text).toHaveValue(/afterConflict.*流程输入完成/);
        await context.capture('03-flow-composition-recovered');
      });
      await context.check('完整输入法会话及保存重开', async () => {
        await selectEnd(text);
        const client = await page.context().newCDPSession(page);
        try {
          await client.send('Input.imeSetComposition', { text: '输入', selectionStart: 2, selectionEnd: 2 });
          await client.send('Input.insertText', { text: '输入完成' });
        } finally { await client.detach(); }
        await expect(text).toHaveValue(/输入完成/);
        const saved = await context.save();
        assert.ok(saved.scriptText?.content.includes('输入完成'));
        await context.reopen();
        await openStoryMode(context.page, 'text');
        await expect(context.page.getByRole('textbox', { name: '中文文本剧本', exact: true })).toHaveValue(/输入完成/);
        await context.capture('04-text-reopened');
      });
    },
  },
  ...diagnose ? {} : { phases: {
    fixture: async ({ projectFile }: { projectFile: string }) => {
      const project = createProject('角色阶段名称');
      const portrait = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="400"><rect x="40" y="100" width="120" height="300" rx="40" fill="#81b6c9"/><circle cx="100" cy="70" r="60" fill="#ebc08d"/></svg>';
      await fs.mkdir(path.dirname(projectFile), { recursive: true });
      await fs.writeFile(path.join(path.dirname(projectFile), 'portrait.svg'), portrait, { flag: 'wx' });
      project.assets.push({ id: 'portrait', name: '阶段立绘', kind: 'image', path: 'portrait.svg', width: 200, height: 400 });
      project.characters.push({ id: 'actor', name: '晓岚', color: '#ccbbaa', expressions: [{ id: 'normal', name: '普通', assetId: 'portrait' }] });
      project.scriptText = { format: 'vns-text-1' as const, content: '# 章节：第一章\n# 小章节：开场\n# 段落：阶段\n@显示角色：角色=晓岚【actor】，表情切换过渡=渐变，表情切换秒数=0.3\n晓岚：阶段设置。' };
      return project;
    },
    run: async (context: import('./lib/modular-desktop-context').DesktopAcceptanceContext) => {
      await openStoryMode(context.page, 'text');
      const page = context.page, field = page.getByRole('textbox', { name: '中文文本剧本', exact: true });
      await context.check('旧表情切换参数按入场、更新、离场呈现；确认输出新名称', async () => {
        const hidden = page.getByRole('button', { name: '隐藏演出', exact: true });
        if (await hidden.getAttribute('aria-pressed') === 'true') await hidden.click();
        await field.evaluate((input: HTMLTextAreaElement) => {
          input.focus(); const start = input.value.indexOf('@显示角色'), end = input.value.indexOf('\n', start);
          input.setSelectionRange(end, end); input.dispatchEvent(new Event('select', { bubbles: true }));
        });
        await field.press('Control+Shift+Space');
        const menu = page.getByRole('note', { name: '指令参数提示', exact: true });
        const phases = menu.getByRole('button', { name: /^填写(?:入场|更新|离场)$/ });
        assert.deepEqual(await phases.evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))), ['填写入场', '填写更新', '填写离场']);
        await expect(menu.getByRole('button', { name: '填写更新', exact: true })).toHaveAttribute('data-configured', 'true');
        await menu.getByRole('button', { name: '填写更新', exact: true }).click();
        const group = menu.getByRole('group', { name: '更新参数', exact: true });
        await expect(group.getByLabel('更新：时长（秒）', { exact: true })).toHaveValue('0.3');
        await group.getByLabel('更新：时长（秒）', { exact: true }).fill('0.6');
        await group.getByRole('button', { name: '确认更新', exact: true }).click();
        await expect(field).toHaveValue(/更新秒数=0.6/); await expect(field).not.toHaveValue(/表情切换/);
        await context.capture('phase-names-dark');
        const saved = await context.save(), action = textCommandAction(saved, saved.scriptText!.content.split('\n').find(line => line.startsWith('@显示角色'))!);
        assert.equal(action?.kind, 'show'); if (action?.kind === 'show') assert.equal(action.actorTransitions?.expression?.duration, .6);
        await context.setTheme('codexLight');
        await field.focus(); await field.press('Control+Shift+Space');
        await context.capture('phase-names-light');
      });
      await context.check('图片章节调用提示必填题图，选择素材后按编号保存', async () => {
        await field.press('Escape');
        const placeCaret = (marker: string, after: boolean) => field.evaluate((input: HTMLTextAreaElement, target) => {
          const start = input.value.indexOf(target.marker);
          if (start < 0) throw new Error('缺少指令 ' + target.marker);
          const offset = start + (target.after ? target.marker.length : 0);
          input.focus();
          input.setSelectionRange(offset, offset);
          input.dispatchEvent(new Event('select', { bubbles: true }));
        }, { marker, after });
        await placeCaret('@显示角色', false);
        await page.keyboard.insertText('@章节进入演出：\n');
        await expect(field).toHaveValue(/@章节进入演出：\n@显示角色/);
        await placeCaret('@章节进入演出：', true);
        await field.press('Control+Shift+Space');
        const menu = page.getByRole('note', { name: '指令参数提示', exact: true });
        const title = menu.getByRole('button', { name: '填写章节题图', exact: true });
        await expect(title).toHaveAttribute('aria-description', /必填/);
        await title.click();
        await expect(menu.getByLabel('章节题图参数值', { exact: true })).toBeVisible();
        const options = page.getByRole('listbox', { name: '文本补全建议', exact: true });
        const image = options.getByRole('option', { name: '阶段立绘', exact: true });
        await expect(image).toBeVisible();
        await expect(options.getByRole('option', { name: /^无/ })).toHaveCount(0);
        await context.capture('chapter-image-required');
        await image.click();
        await expect(field).toHaveValue(/@章节进入演出：章节题图=阶段立绘\n@显示角色/);
        await expect(page.locator('.text-issue.error')).toHaveCount(0);
        const saved = await context.save();
        const command = saved.scriptText!.content.split('\n').find(line => line.startsWith('@章节进入演出'))!;
        assert.match(command, /章节题图【title_image】=阶段立绘【portrait】/);
        assert.deepEqual(textCommandAction(saved, command, true), {
          kind: 'blueprint', blueprintId: chapterImagePerformanceId, inputs: { title_image: 'portrait' },
        });
      });
    },
  } },
} });
