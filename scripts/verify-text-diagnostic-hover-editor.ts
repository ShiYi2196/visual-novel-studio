import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { applyTextScript } from '../src/core/text-script';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openStoryMode } from './lib/story-workspace';

const original = '# 章节：悬停验收\n# 小章节：庭院\n# 段落：开始\n旁白：正常台词。\n@返回标题界面';
const longCommand = '@缺失的长指令：' + '很长的参数用于检查自动换行。'.repeat(16);
const source = [
  '# 章节：悬停验收', '# 小章节：庭院', '# 段落：开始', '旁白：正常台词。',
  '@缺失的指令：正文错误', longCommand, '@剧本跳转：结束', '# 段落：折叠检查',
  '@缺失的指令：折叠内错误', '旁白：折叠内部台词。',
  ...Array.from({ length: 42 }, (_, index) => `旁白：滚动填充第${index + 1}句。`),
  '@缺失的指令：滚动后的错误', '# 段落：结束', '旁白：结束台词。', '@返回标题界面',
].join('\n');
const field = (page: Page) => page.getByRole('textbox', { name: '中文文本剧本', exact: true });
const tip = (page: Page) => page.getByRole('tooltip', { name: '文本问题', exact: true });
const paintedRow = (page: Page, needle: string) => page.locator('.text-code-line').filter({ hasText: needle }).first();

async function reveal(page: Page, needle: string) {
  await page.mouse.move(8, 8);
  await field(page).evaluate((input: HTMLTextAreaElement, needle) => {
    const at = input.value.indexOf(needle);
    if (at < 0) throw new Error('缺少目标行：' + needle);
    input.focus(); input.setSelectionRange(at, at);
    input.scrollTop = Math.max(0, (input.value.slice(0, at).split('\n').length - 3) * parseFloat(getComputedStyle(input).lineHeight));
    input.scrollLeft = 0;
    input.dispatchEvent(new Event('scroll')); input.dispatchEvent(new Event('select', { bubbles: true }));
  }, needle);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(paintedRow(page, needle)).toBeAttached();
}

async function hoverRow(page: Page, needle: string, lastWrappedLine = false) {
  const point = await paintedRow(page, needle).evaluate((row, lastWrappedLine) => {
    const input = row.closest('.text-code-surface')!.querySelector('textarea')!;
    const bounds = row.getBoundingClientRect(), box = input.getBoundingClientRect();
    const lineHeight = parseFloat(getComputedStyle(input).lineHeight);
    const y = lastWrappedLine ? bounds.bottom - lineHeight / 2 : bounds.top + lineHeight / 2;
    if (y < box.top || y >= box.top + input.clientHeight) throw new Error('目标行不在可交互视口内。');
    return { x: box.left + 35, y, line: Number((row as HTMLElement).dataset.textRow) };
  }, lastWrappedLine);
  await page.mouse.move(point.x, point.y);
  return point;
}

async function assertFits(page: Page) {
  const bounds = await tip(page).evaluate(element => {
    const box = element.getBoundingClientRect(), parent = element.closest('.text-code-surface')!.getBoundingClientRect();
    return { left: box.left - parent.left, right: parent.right - box.right, top: box.top - parent.top, bottom: parent.bottom - box.bottom, width: element.clientWidth, scrollWidth: element.scrollWidth };
  });
  assert.ok(Math.min(bounds.left, bounds.right, bounds.top, bounds.bottom) >= 7, JSON.stringify(bounds));
  assert.equal(bounds.scrollWidth, bounds.width);
  return bounds;
}

await runDesktopAcceptance({ label: '文本诊断悬停', artifactFolder: 'text-diagnostic-hover-2026-12-05', requested: process.argv.slice(2), modules: {
  hover: {
    fixture: () => applyTextScript(createProject('文本诊断悬停'), original).project,
    run: async context => {
      const page = context.page;
      await openStoryMode(page, 'text');
      await field(page).fill(source);
      const expected = applyTextScript(createProject(), source).issues.find(issue => issue.sourceLine === 5)?.message;
      assert.ok(expected, '夹具必须产生真实解析错误。');
      await context.check('正文与行号悬停显示同一真实错误，不移动光标或改变选择', async () => {
        await reveal(page, '@缺失的指令：正文错误');
        await expect(paintedRow(page, '@缺失的指令：正文错误')).toHaveClass(/has-issue/);
        const before = await field(page).evaluate((input: HTMLTextAreaElement) => [input.selectionStart, input.selectionEnd, document.activeElement === input]);
        const point = await hoverRow(page, '@缺失的指令：正文错误');
        await expect(tip(page)).toBeHidden();
        await expect(tip(page)).toContainText(expected);
        await expect(tip(page)).toContainText(`第 ${point.line} 行`);
        assert.deepEqual(await field(page).evaluate((input: HTMLTextAreaElement) => [input.selectionStart, input.selectionEnd, document.activeElement === input]), before);
        context.evidence.darkBounds = await assertFits(page);
        await context.capture('01-dark-body-diagnostic');
        await page.mouse.move(8, 8);
        await page.getByRole('button', { name: `转到第 ${point.line} 行`, exact: true }).hover();
        await expect(tip(page)).toContainText(expected);
        await context.capture('02-dark-gutter-diagnostic');
        await hoverRow(page, '旁白：正常台词。');
        await expect(tip(page)).toBeHidden();
      });
      await context.check('输入、选字、Esc和输入法合成取消提示，修正错误后没有旧提示', async () => {
        const point = await hoverRow(page, '@缺失的指令：正文错误');
        await expect(tip(page)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(tip(page)).toBeHidden();
        await page.mouse.move(point.x + 2, point.y);
        await expect(tip(page)).toBeVisible();
        await field(page).dispatchEvent('compositionstart', { data: '' });
        await expect(tip(page)).toBeHidden();
        await page.mouse.move(point.x + 3, point.y); await page.waitForTimeout(600);
        await expect(tip(page)).toBeHidden();
        await field(page).dispatchEvent('compositionend', { data: '' });
        await page.mouse.move(point.x, point.y); await page.mouse.down();
        await page.mouse.move(point.x + 70, point.y, { steps: 4 }); await page.mouse.up();
        assert.ok(await field(page).evaluate((input: HTMLTextAreaElement) => input.selectionEnd > input.selectionStart));
        await expect(tip(page)).toBeHidden();
        await field(page).fill(source.replace('@缺失的指令：正文错误', '旁白：错误已修正。'));
        await reveal(page, '旁白：错误已修正。');
        await hoverRow(page, '旁白：错误已修正。');
        await page.waitForTimeout(600);
        await expect(tip(page)).toBeHidden();
        await expect(paintedRow(page, '旁白：错误已修正。')).not.toHaveClass(/has-issue/);
        await field(page).fill(source);
      });
      await context.check('纵横滚动和字体缩放正确定位错误行并清除旧提示', async () => {
        await reveal(page, '@缺失的指令：滚动后的错误');
        await expect(paintedRow(page, '@缺失的指令：滚动后的错误')).toHaveClass(/has-issue/);
        const point = await hoverRow(page, '@缺失的指令：滚动后的错误');
        await expect(tip(page)).toBeVisible();
        await expect(tip(page)).toContainText(`第 ${point.line} 行`);
        await context.capture('03-scrolled-diagnostic');
        await field(page).evaluate((input: HTMLTextAreaElement) => { input.scrollTop -= 22; input.dispatchEvent(new Event('scroll')); });
        await expect(tip(page)).toBeHidden();
        await reveal(page, '@缺失的指令：正文错误');
        await hoverRow(page, '@缺失的指令：正文错误');
        await page.keyboard.down('Control'); await page.mouse.wheel(0, -180); await page.keyboard.up('Control');
        await expect(page.locator('.text-code-surface')).not.toHaveAttribute('data-text-font-size', '13');
        await hoverRow(page, '@缺失的指令：正文错误');
        await expect(tip(page)).toContainText(expected);
        await field(page).press('Control+0');
        await reveal(page, '@缺失的长指令');
        await field(page).evaluate((input: HTMLTextAreaElement) => { input.scrollLeft = 120; input.dispatchEvent(new Event('scroll')); });
        await hoverRow(page, '@缺失的长指令');
        await expect(tip(page)).toContainText('缺失的长指令');
      });
      await context.check('浅色窄窗和自动换行后续行仍显示正确报错，提示不超出编辑区', async () => {
        await context.setWindowWidth(1052); await context.setTheme('codexLight');
        await reveal(page, '@缺失的长指令');
        const wrap = page.getByRole('button', { name: '自动换行', exact: true });
        if (await wrap.getAttribute('aria-pressed') !== 'true') await wrap.click();
        await expect.poll(() => paintedRow(page, '@缺失的长指令').evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThan(44);
        await hoverRow(page, '@缺失的长指令', true);
        await expect(tip(page)).toContainText('缺失的长指令');
        context.evidence.lightWrappedBounds = await assertFits(page);
        await context.capture('04-light-wrapped-diagnostic');
        await wrap.click(); await context.restoreWidth();
      });
      await context.check('折叠段落仍能查看内部错误，展开后恢复对应正文行', async () => {
        await reveal(page, '# 段落：折叠检查');
        await page.getByRole('button', { name: '折叠折叠检查', exact: true }).click();
        await expect(page.locator('#text-completion-list')).toBeHidden();
        await hoverRow(page, '# 段落：折叠检查');
        await expect(tip(page)).toContainText('缺失的指令');
        await context.capture('05-folded-diagnostic');
        await page.getByRole('button', { name: '展开折叠检查', exact: true }).click();
        await expect(page.locator('#text-completion-list')).toBeHidden();
        await expect(paintedRow(page, '@缺失的指令：折叠内错误')).toHaveClass(/has-issue/);
        await hoverRow(page, '@缺失的指令：折叠内错误');
        await expect(tip(page)).toContainText('缺失的指令');
      });
      await context.check('Ctrl高亮与跳转仍可用，恢复正常文本后保存重开无陈旧提示', async () => {
        await reveal(page, '@剧本跳转：结束');
        const link = page.locator('.text-command-link').filter({ hasText: '结束' }).first();
        const point = await link.evaluate(element => { const bounds = element.getClientRects()[0]; return { x: bounds.left + 6, y: bounds.top + bounds.height / 2 }; });
        await page.mouse.move(point.x, point.y); await page.keyboard.down('Control');
        await expect(link).toHaveClass(/active/); await expect(tip(page)).toBeHidden();
        await page.mouse.click(point.x, point.y); await page.keyboard.up('Control');
        assert.match(await field(page).evaluate((input: HTMLTextAreaElement) => input.value.slice(input.selectionStart, input.selectionEnd)), /段落：结束/);
        await field(page).fill(original); await context.save(); await context.reopen();
        await openStoryMode(context.page, 'text');
        await expect(tip(context.page)).toBeHidden();
        await expect(context.page.locator('.text-code-line.has-issue')).toHaveCount(0);
      });
    },
  },
  navigation: {
    fixture: () => {
      const parsed = applyTextScript(createProject('剧情导航'), [
        '# 章节：主线', '# 小章节：庭院', '# 段落：出发', '旁白：在庭院出发。',
        '@剧本调用：店铺', '@剧本跳转：终点', '# 段落：店铺', '旁白：商店台词。',
        '# 小章节：码头', '# 段落：终点', '旁白：到达码头。', '@返回标题界面',
      ].join('\n'));
      assert.deepEqual(parsed.issues, []); return parsed.project;
    },
    run: async context => {
      const page = context.page;
      const saved = await context.read(), courtyard = saved.scenes.find(scene => scene.name === '庭院')!, dock = saved.scenes.find(scene => scene.name === '码头')!;
      const scene = (id: string) => page.locator(`[data-story-directory-scene="${id}"]`);
      const mode = (name: string) => page.getByRole('group', { name: '剧本编辑模式', exact: true }).getByRole('button', { name, exact: true });
      await openStoryMode(page, 'text');
      await context.check('当前和非当前小章节独立展开收起，折叠不切换正文且跨段落输入保持', async () => {
        const before = await field(page).inputValue();
        const hideCourtyard = page.getByRole('button', { name: '收起小章节：庭院', exact: true });
        if (await hideCourtyard.count()) await hideCourtyard.click();
        await expect(scene(courtyard.id).locator('.tree-node')).toHaveCount(0);
        await expect(field(page)).toHaveValue(before);
        const hideDock = page.getByRole('button', { name: '收起小章节：码头', exact: true });
        if (await hideDock.count()) await hideDock.click();
        await page.getByRole('button', { name: '展开小章节：码头', exact: true }).click();
        await expect(scene(dock.id).locator('.tree-node')).not.toHaveCount(0);
        await expect(scene(courtyard.id).locator('.tree-node')).toHaveCount(0);
        await reveal(page, '# 段落：店铺');
        await expect(scene(courtyard.id).locator('.tree-node')).toHaveCount(0);
        await context.capture('06-independent-scene-folding');
        await page.getByRole('button', { name: '展开小章节：庭院', exact: true }).click();
        await expect(scene(courtyard.id).locator('.tree-node')).not.toHaveCount(0);
        await expect(field(page)).toHaveValue(before);
      });
      await context.check('流程编辑双击段落和调用节点打开文本并定位对应源行', async () => {
        const targets = [saved.nodes.find(node => node.name === '出发')!, saved.nodes.find(node => node.kind === 'call')!];
        assert.ok(targets.every(Boolean));
        for (const target of targets) {
          await mode('流程编辑').click();
          const entry = scene(courtyard.id).locator('.tree-node').filter({ hasText: target.name }).first();
          await entry.click();
          const card = page.locator(`.story-flow-editor .react-flow__node[data-id="${target.id}"]`);
          await expect(card).toBeVisible();
          await card.locator('.graph-node-title strong').dblclick();
          await expect(mode('文本编辑')).toHaveAttribute('aria-pressed', 'true');
          const selected = await field(page).evaluate((input: HTMLTextAreaElement) => input.value.slice(input.selectionStart, input.selectionEnd));
          assert.match(selected, target.kind === 'call' ? /剧本调用/ : /段落：出发/);
        }
        await context.capture('07-flow-to-text-location');
      });
      await context.check('深浅主题文本右键菜单按真实尺寸避让，窗口缩小后全部操作仍可访问', async () => {
        for (const theme of ['codexDark', 'codexLight'] as const) {
          await context.setTheme(theme);
          const bounds = await field(page).boundingBox(); assert.ok(bounds);
          await page.mouse.click(bounds.x + bounds.width - 22, bounds.y + bounds.height - 28, { button: 'right' });
          const menu = page.getByRole('menu', { name: '文本编辑菜单', exact: true });
          await context.assertPopoverFits('文本菜单边缘-' + theme, menu);
          await context.setWindowWidth(1052);
          await context.assertPopoverFits('缩窗文本菜单-' + theme, menu);
          await menu.getByRole('menuitem').last().scrollIntoViewIfNeeded();
          await expect(menu.getByRole('menuitem').last()).toBeInViewport();
          await context.capture('08-edge-menu-' + theme);
          await page.keyboard.press('Escape'); await expect(menu).toBeHidden(); await context.restoreWidth();
        }
      });
      await context.check('流程右键菜单在右下边缘完整显示，关闭菜单保留画布选择', async () => {
        await mode('流程编辑').click();
        const pane = page.locator('.story-flow-editor .react-flow__pane');
        await page.locator('.story-flow-editor .react-flow__viewport').evaluate(element => new Promise<void>((resolve, reject) => {
          const started = performance.now();
          let previous = '', stableSince = started;
          const frame = () => {
            const current = getComputedStyle(element).transform, now = performance.now();
            if (current !== previous) { previous = current; stableSince = now; }
            if (now - stableSince >= 200) resolve();
            else if (now - started > 3000) reject(new Error('流程画布定位动画未稳定。'));
            else requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        }));
        const point = await pane.evaluate(element => {
          const bounds = element.getBoundingClientRect();
          for (const deltaY of [18, 42, 66, 90, 114, 138, 162, 186]) for (const deltaX of [14, 26, 38, 50, 62]) {
            const x = Math.round(bounds.right - deltaX), y = Math.round(bounds.bottom - deltaY);
            if ([-4, 0, 4].every(offsetX => [-4, 0, 4].every(offsetY => document.elementFromPoint(x + offsetX, y + offsetY) === element))) return { x, y };
          }
          throw new Error('画布右下角没有可用空白位置。');
        });
        context.evidence.flowMenuPoint = point;
        await page.mouse.click(point.x, point.y, { button: 'right' });
        const menu = page.getByRole('menu', { name: '剧情流程菜单', exact: true });
        await context.assertPopoverFits('流程菜单边缘', menu); await context.capture('09-flow-edge-menu');
        await page.keyboard.press('Escape'); await expect(menu).toBeHidden();
        const after = await context.save(); assert.deepEqual(after.nodes, saved.nodes); assert.deepEqual(after.scenes, saved.scenes);
      });
    },
  },
} });
