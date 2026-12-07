import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { assetFiles, projectSchema } from '../src/core/model';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { componentResponsibilitiesFixture, responsibilitiesSnapshot } from './lib/component-responsibilities-fixture';
import { assertPopoverItemsReachable } from './lib/popover-acceptance';
import { officialBasePackageFolder } from '../src/core/official-base-contract';
import { validateProject } from '../src/core/validate';

const root = path.resolve('artifacts/component-responsibilities-2026-12-05');
let ids: ReturnType<typeof componentResponsibilitiesFixture>;
await runDesktopAcceptance({ artifactFolder: 'component-responsibilities-2026-12-05', label: '组件职责整理', modules: {
  authoring: {
    fixture: ({ name }) => { ids = componentResponsibilitiesFixture(name); return ids.project; },
    async prepare({ fixtureDirectory }) {
      const target = path.join(path.dirname(fixtureDirectory), 'content/extensions', officialBasePackageFolder);
      await fs.mkdir(target);
      for (const file of ['extension.vns.json', 'project.vns.json', 'README.md']) await fs.copyFile(path.resolve('resources/extensions', officialBasePackageFolder, file), path.join(target, file));
    },
    async run(context) {
      let page = context.page;
      const inspector = () => page.locator('.ui-inspector-shell .inspector-scroll:visible');
      const menu = () => page.getByRole('menu', { name: '弹窗窗口 · 组件组件操作', exact: true });
      const openMenu = async () => { await page.locator('summary[aria-label="弹窗窗口 · 组件组件操作"]').click(); };
      const initial = await context.save();
      assert.deepEqual(validateProject(initial), []);
      await context.check('旧挂载不再出现页面联动说明，更多菜单支持一次整理', async () => {
        await context.design(ids.pageId); await context.selectObject(ids.ownerId);
        await expect(inspector()).not.toContainText('页面联动');
        await openMenu(); const action = menu().getByRole('menuitem', { name: '整理到各组件', exact: true });
        await expect(action).toBeEnabled(); await assertPopoverItemsReachable(menu(), [action]); await context.capture('01-convert-menu');
        await action.click(); await expect(page.locator('summary[aria-label="弹窗窗口 · 组件组件操作"]')).toHaveCount(0);
        const saved = await context.save();
        assert.deepEqual(responsibilitiesSnapshot(saved), responsibilitiesSnapshot(initial));
        const components = saved.ui.customPages.find(item => item.id === ids.pageId)!.components;
        assert.equal(components.find(item => item.id === ids.ownerId)!.scriptBehaviors, undefined);
        assert.equal(components.find(item => item.id === ids.yesId)!.action, 'confirmYes');
        assert.deepEqual(components.find(item => item.id === ids.textId)!.propertyControls!.text.stack!.base, { kind: 'pageInput', pageId: ids.pageId, parameterId: 'message' });
      });
      await context.check('一次撤销和重做恢复整组挂载，定义、外观及正文不变', async () => {
        await page.keyboard.press('Control+z'); const undone = await context.save();
        assert.ok(undone.ui.customPages.find(item => item.id === ids.pageId)!.components.find(item => item.id === ids.ownerId)!.scriptBehaviors?.some(item => item.id === ids.mount));
        await page.keyboard.press('Control+y'); const redone = await context.save();
        assert.equal(redone.ui.customPages.find(item => item.id === ids.pageId)!.components.find(item => item.id === ids.ownerId)!.scriptBehaviors, undefined);
      });
      for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme}199px下文字输入和按钮结果各在自身组件设置`, async () => {
        await context.setTheme(theme); await context.design(ids.pageId); await context.selectObject(ids.textOwner); await context.narrowTo199();
        await expect(inspector()).not.toContainText('页面联动'); await context.assertNoHorizontalOverflow(theme + '-文字', inspector(), 199);
        await context.capture('02-' + theme + '-text');
        const saved = await context.read(), button = saved.ui.customPages.find(item => item.id === ids.pageId)!.components.find(item => item.id === ids.yesId)!;
        await context.selectObject(button.objectId!); await expect(inspector()).toContainText('返回弹窗结果');
        const resultWidth = await inspector().getByLabel('点击动作', { exact: true }).evaluate(select => {
          const element = select as HTMLSelectElement, style = getComputedStyle(element), canvas = document.createElement('canvas'), drawing = canvas.getContext('2d')!;
          drawing.font = style.font;
          const padding = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight), borders = Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.borderRightWidth);
          return { width: element.getBoundingClientRect().width, required: drawing.measureText(element.selectedOptions[0].textContent ?? '').width + padding + borders + 24, padding, borders };
        });
        assert.ok(resultWidth.width >= resultWidth.required, JSON.stringify(resultWidth));
        context.evidence[theme + '-result-width'] = resultWidth;
        await context.assertNoHorizontalOverflow(theme + '-按钮', inspector(), 199); await context.capture('03-' + theme + '-button'); await context.restoreWidth();
      });
      await context.check('停用旧组件不能丢失启停语义，新空白页面不再生成转发挂载', async () => {
        await context.design('main'); await context.selectObject(ids.disabledId);
        const summary = page.locator('summary[aria-label$="组件操作"]').filter({ hasText: '' });
        const graph = initial.blueprints.find(item => item.id === initial.ui.components.find(item => item.id === ids.disabledId)!.scriptBehaviors![0].graphId)!;
        await page.locator(`summary[aria-label="${graph.name}组件操作"]`).click();
        const disabled = page.getByRole('menu', { name: graph.name + '组件操作', exact: true });
        await expect(disabled.getByRole('menuitem', { name: '整理到各组件', exact: true })).toBeDisabled(); await expect(disabled).toContainText('已停用');
        await context.capture('04-disabled-refusal'); await page.keyboard.press('Escape');
        assert.ok(await summary.count());
        const saved = await context.save();
        assert.equal(saved.ui.components.some(item => item.controller), false);
        assert.deepEqual(validateProject(saved), []);
        assert.ok(saved.ui.components.filter(item => item.page === 'messageBox').every(item => !item.scriptBehaviors?.length));
        assert.ok(saved.ui.components.some(item => item.stageDisplay?.source === 'story'));
      });
      await context.check('保存重开仍为独立组件，内置目录显示新版实际资源', async () => {
        const saved = await context.save(); await context.reopen(); page = context.page;
        assert.deepEqual(await context.read(), saved);
        await context.design(ids.pageId); await context.selectObject(ids.ownerId); await expect(inspector()).not.toContainText('页面联动');
        await page.locator('[data-workspace-tab="assets"]').click();
        await page.locator('[data-content-package-id="builtin:studio.base"]').click();
        const browser = page.locator('.content-browser:visible');
        await expect(browser.locator('[data-content-package-id="builtin:studio.base"]')).toContainText('23');
        const toggle = browser.getByRole('button', { name: /^(展开|折叠)内置目录$/ });
        if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
        await browser.locator('[data-builtin-folder="组件"]').click();
        await expect(browser.locator('[data-content-key^="builtin:studio.base/blueprint:"]')).toHaveCount(3);
        await context.capture('05-builtin-current');
      });
    },
  },
  aihong: {
    saveTimeoutMs: 30_000,
    async fixture({ projectFile }) {
      const directory = path.join(root, 'candidate'), project = projectSchema.parse((await readPublishedProjectSource(path.join(directory, 'project.vns.json'))).value);
      for (const file of new Set(project.assets.flatMap(assetFiles))) { await fs.mkdir(path.dirname(path.join(path.dirname(projectFile), file)), { recursive: true }); await fs.copyFile(path.join(directory, file), path.join(path.dirname(projectFile), file)); }
      return project;
    },
    async run(context) {
      await context.check('哀鸿真实候选保留原画面，窗口和提示组件各自接收输入', async () => {
        const project = await context.save();
        assert.equal(project.ui.components.find(item => item.id === 'ai_confirm_window')!.scriptBehaviors, undefined);
        assert.equal(project.ui.components.find(item => item.id === 'ai_confirm_yes')!.action, 'confirmYes');
        await context.design('messageBox'); await context.selectObject('ai_confirm_window');
        await expect.poll(() => context.page.locator('img[data-ui-image-probe]').evaluateAll(images => images.length > 0 && images.every(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0))).toBe(true);
        await context.capture('06-aihong-window');
        await context.selectObject('ai_confirm_message_owner'); await context.capture('07-aihong-message');
        await context.design('say'); await context.selectObject('ai_dialogue_tooltip_owner');
        const tooltipCard = context.page.locator('.ui-inspector-shell .ui-inline-component-card').filter({ hasText: '当前悬停提示' });
        await expect(tooltipCard.locator(':scope > summary')).toContainText('跟随：当前悬停提示');
        await expect(tooltipCard).not.toContainText('参数已删除');
        await context.capture('08-aihong-tooltip');
        const title = project.ui.components.find(item => item.id === 'ai_title_start'); assert.equal(title?.action, 'start');
        await context.reopen(); assert.deepEqual(await context.read(), project);
      });
    },
  },
} });
