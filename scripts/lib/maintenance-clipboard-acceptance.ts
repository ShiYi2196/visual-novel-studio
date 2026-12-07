import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../../src/core/model';
import { applyTextScript } from '../../src/core/text-script';
import type { DesktopAcceptanceModule } from './modular-desktop-context';
import { openStoryMode } from './story-workspace';
import { assertPopoverItemsReachable } from './popover-acceptance';

type PendingClipboard = { operation: 'read' | 'write'; resolve: (text: string) => void; text?: string };
declare global { interface Window { qaPendingClipboard?: PendingClipboard[] } }
const input = (page: Page) => page.getByRole('textbox', { name: '中文文本剧本', exact: true });
const menu = (page: Page) => page.getByRole('menu', { name: '文本编辑菜单', exact: true });
const source = '# 章节：剪贴板验证\n# 小章节：主线\n# 段落：开始\n旁白：原始文字。\n@返回标题界面';

async function selectText(page: Page, text = '原始文字') {
  await input(page).evaluate((element: HTMLTextAreaElement, text) => {
    const start = element.value.indexOf(text);
    if (start < 0) throw new Error('缺少选区文本：' + text);
    element.focus(); element.setSelectionRange(start, start + text.length);
    element.dispatchEvent(new Event('select', { bubbles: true }));
  }, text);
}
async function requestClipboard(page: Page, operation: '剪切' | '粘贴') {
  const box = await input(page).boundingBox();
  assert.ok(box);
  await input(page).dispatchEvent('contextmenu', { clientX: box.x + 60, clientY: box.y + 80 });
  await menu(page).getByRole('menuitem', { name: operation, exact: true }).click();
}
async function resolveClipboard(page: Page, index: number, text: string) {
  await page.evaluate(({ index, text }) => {
    const pending = window.qaPendingClipboard?.[index];
    if (!pending) throw new Error('剪贴板请求尚未发起。');
    pending.resolve(text);
  }, { index, text });
}

export const maintenanceClipboardAcceptance: DesktopAcceptanceModule = {
  fixture: () => applyTextScript(createProject('异步编辑保护'), source).project,
  run: async context => {
    const page = context.page;
    await openStoryMode(page, 'text');
    await page.evaluate(() => {
      window.qaPendingClipboard = [];
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        readText: () => new Promise<string>(resolve => window.qaPendingClipboard!.push({ operation: 'read', resolve })),
        writeText: (text: string) => new Promise<void>(resolve => window.qaPendingClipboard!.push({ operation: 'write', text, resolve: () => resolve() })),
      } });
    });
    const original = await input(page).inputValue();
    await context.check('正常菜单粘贴、剪切按一次操作撤销，原文与隐藏标识保留', async () => {
      await selectText(page); await requestClipboard(page, '粘贴');
      await resolveClipboard(page, 0, '替换后的文字');
      await expect(input(page)).toHaveValue(original.replace('原始文字', '替换后的文字'));
      await input(page).press('Control+z'); await expect(input(page)).toHaveValue(original);
      await selectText(page); await requestClipboard(page, '剪切');
      assert.equal(await page.evaluate(() => window.qaPendingClipboard![1].text), '原始文字');
      await resolveClipboard(page, 1, '');
      await expect(input(page)).toHaveValue(original.replace('原始文字', ''));
      await input(page).press('Control+z'); await expect(input(page)).toHaveValue(original);
    });
    await context.check('等待粘贴期间的新输入不能被旧结果覆盖', async () => {
      await selectText(page); await requestClipboard(page, '粘贴');
      const current = original.replace('原始文字', '正在继续编辑的新文字');
      await input(page).fill(current);
      await resolveClipboard(page, 2, '不应写入的旧结果');
      await expect(page.getByText('编辑内容或页面已改变，请重新选择后重试。', { exact: true })).toBeVisible();
      await expect(input(page)).toHaveValue(current);
      await context.capture('01-stale-paste-rejected', page, undefined, async () => { await expect(input(page)).toHaveValue(current); });
      await input(page).press('Control+z'); await expect(input(page)).toHaveValue(original);
    });
    await context.check('等待剪切期间编辑再撤销回原文仍使旧请求失效', async () => {
      await selectText(page); await requestClipboard(page, '剪切');
      await input(page).fill(original.replace('原始文字', '临时修改'));
      await input(page).press('Control+z'); await expect(input(page)).toHaveValue(original);
      await resolveClipboard(page, 3, '');
      await expect(input(page)).toHaveValue(original);
    });
    await context.check('倒序完成的剪贴板请求只有最后一次可提交', async () => {
      await selectText(page); await requestClipboard(page, '粘贴');
      await selectText(page); await requestClipboard(page, '粘贴');
      await resolveClipboard(page, 5, '最后一次请求');
      await expect(input(page)).toHaveValue(original.replace('原始文字', '最后一次请求'));
      await resolveClipboard(page, 4, '早先请求');
      await expect(input(page)).toHaveValue(original.replace('原始文字', '最后一次请求'));
      await input(page).press('Control+z'); await expect(input(page)).toHaveValue(original);
    });
    await context.check('离开文本页再返回后旧异步回调不提交也不弹旧提示', async () => {
      await context.save();
      await expect(page.getByText('编辑内容或页面已改变，请重新选择后重试。', { exact: true })).toBeHidden();
      await selectText(page); await requestClipboard(page, '粘贴');
      await context.design('main');
      await resolveClipboard(page, 6, '来自旧编辑页的错误内容');
      await openStoryMode(page, 'text');
      await expect(input(page)).toHaveValue(original);
      await expect(page.getByText('编辑内容或页面已改变，请重新选择后重试。', { exact: true })).toBeHidden();
      const saved = await context.save();
      const retained = applyTextScript(saved, source).project;
      assert.deepEqual(saved.nodes.filter(node => node.kind === 'passage').map(node => node.lines.map(line => line.text)), retained.nodes.filter(node => node.kind === 'passage').map(node => node.lines.map(line => line.text)));
    });
    await context.check('真实文本菜单首末项可达，浅色缩窗截图前重新确认状态', async () => {
      await context.setTheme('codexLight'); await context.setWindowWidth(1052);
      await selectText(page);
      const box = await input(page).boundingBox(); assert.ok(box);
      await input(page).dispatchEvent('contextmenu', { clientX: box.x + box.width - 4, clientY: box.y + box.height - 4 });
      const items = menu(page).getByRole('menuitem');
      await context.assertPopoverFits('真实文本菜单', menu(page));
      await assertPopoverItemsReachable(menu(page), [items.first(), items.last()]);
      await context.capture('02-light-menu-reachable', page, undefined, async () => {
        await expect(menu(page)).toBeVisible(); await assertPopoverItemsReachable(menu(page), [items.last()]);
      });
      await page.keyboard.press('Escape');
    });
    context.evidence.clipboard = { delayedApiOnly: true, systemClipboardUntouched: true, requests: await page.evaluate(() => window.qaPendingClipboard!.length) };
  },
};

export const maintenanceMenuAcceptance: DesktopAcceptanceModule = {
  fixture: () => createProject('验收反例'),
  run: async context => {
    const page = context.page;
    await context.check('菜单助手拒绝裁切末项和遮挡，通过真实滚动容器及动态末项', async () => {
      await page.evaluate(() => {
        const fixture = document.createElement('section');
        fixture.id = 'qa-menu-fixture'; fixture.setAttribute('aria-label', '菜单验收反例');
        fixture.style.cssText = 'position:fixed;left:100px;top:120px;width:280px;height:120px;overflow:hidden;z-index:2147483645;background:var(--editor-bg);border:1px solid var(--editor-border)';
        for (let index = 0; index < 12; index++) {
          const button = document.createElement('button'); button.textContent = `操作 ${index + 1}`;
          button.style.cssText = 'display:block;width:100%;height:34px;flex-shrink:0'; fixture.append(button);
        }
        document.body.append(fixture);
      });
      const fixture = page.locator('#qa-menu-fixture'), actions = fixture.getByRole('button');
      await context.assertPopoverFits('仅外框检查会通过', fixture);
      await assert.rejects(assertPopoverItemsReachable(fixture, [actions.first(), actions.last()], 250), /裁切/);
      await fixture.evaluate(element => { element.style.overflowY = 'auto'; });
      await assertPopoverItemsReachable(fixture, [actions.first(), actions.last()]);
      await fixture.evaluate(element => {
        const next = document.createElement('button'); next.textContent = '动态新增的操作'; next.style.cssText = 'display:block;width:100%;height:34px'; element.append(next);
      });
      await assertPopoverItemsReachable(fixture, [actions.last()]);
      await page.evaluate(() => {
        const overlay = document.createElement('div'); overlay.id = 'qa-menu-cover';
        overlay.style.cssText = 'position:fixed;left:100px;top:120px;width:280px;height:120px;background:#888;z-index:2147483646'; document.body.append(overlay);
      });
      await assert.rejects(assertPopoverItemsReachable(fixture, [actions.last()], 250), /遮挡/);
      await page.locator('#qa-menu-cover').evaluate(element => element.remove());
      await context.capture('01-menu-test-fixture', page, undefined, async () => { await assertPopoverItemsReachable(fixture, [actions.last()]); });
      await fixture.evaluate(element => element.remove());
    });
  },
};
