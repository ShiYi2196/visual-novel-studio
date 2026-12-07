import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { createProject } from '../src/core/model';
import { createContentFolder, moveContentSelection } from '../src/core/content-browser';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { uiFixturePng } from './lib/ui-fixture-image';

await runDesktopAcceptance({ artifactFolder: 'resource-directory-unification-2026-12-04', label: '资源目录与磁盘一致', modules: {
  directory: {
    async fixture({ projectFile, name }) {
      const project = createProject(name);
      const folder = createContentFolder(project, '背包资源')!;
      project.ui.customPages.push({ id: 'inventory', name: '背包界面', modal: true, components: [] });
      project.parameterSets = [{ id: 'inventory_params', name: '背包参数', kind: 'story' }];
      project.assets.push({ id: 'cover', name: '背包封面', kind: 'image', category: 'ui', path: 'input.png', width: 8, height: 8 });
      moveContentSelection(project, ['ui-page:inventory', 'parameterSet:inventory_params', 'asset:cover'], folder);
      await fs.mkdir(path.dirname(projectFile), { recursive: true });
      await fs.writeFile(path.join(path.dirname(projectFile), 'input.png'), uiFixturePng());
      return project;
    },
    async run(context) {
      let page = context.page;
      const browser = () => page.getByRole('region', { name: '资源管理器', exact: true });
      const card = (key: string) => browser().locator(`[data-content-key="${key}"]`);
      const position = () => browser().locator('.content-file-location');
      await page.locator('[data-workspace-tab="assets"]').click();
      const original = await context.read();
      const folder = original.contentBrowser!.folders.find(item => item.name === '背包资源')!;
      await context.check('真实目录混放图片、界面和参数集且不出现版本文件夹', async () => {
        await card('folder:' + folder.id).dblclick();
        for (const key of ['asset:cover', 'ui-page:inventory', 'parameterSet:inventory_params']) await expect(card(key)).toBeVisible();
        assert.deepEqual((await fs.readdir(path.join(path.dirname(context.projectFile), 'assets', '背包资源'))).sort(), ['背包封面.png', '背包界面.vnsui.json', '背包参数.vnsres.json'].sort());
        await card('ui-page:inventory').click();
        await position().getByRole('button', { name: '查看磁盘位置', exact: true }).click();
        await expect(position()).toContainText('项目文件');
        await expect(position().locator('code')).toHaveText(path.join(path.dirname(context.projectFile), 'assets', '背包资源', '背包界面.vnsui.json'));
        await context.capture('01-dark-shared-directory');
      });
      await context.check('重命名未保存定位原件，并标明保存后位置', async () => {
        await card('parameterSet:inventory_params').click(); await page.keyboard.press('F2');
        const dialog = page.getByRole('dialog').filter({ has: page.getByRole('textbox') });
        await dialog.getByRole('textbox').fill('物品参数'); await dialog.getByRole('button', { name: '确定', exact: true }).click();
        await position().getByRole('button', { name: '查看磁盘位置', exact: true }).click();
        await expect(position()).toContainText('有未保存修改');
        await expect(position().locator('code').first()).toContainText('背包参数.vnsres.json');
        await expect(position().locator('code').last()).toContainText('物品参数.vnsres.json');
        assert.ok((await fs.stat(path.join(path.dirname(context.projectFile), 'assets', '背包资源', '背包参数.vnsres.json'))).isFile());
        await context.capture('02-unsaved-location');
      });
      await context.check('保存移动可见文件并保留备份，撤销重做仍可重开', async () => {
        await context.save();
        await position().getByRole('button', { name: '查看磁盘位置', exact: true }).click();
        await expect(position()).toContainText('项目文件');
        await assert.rejects(fs.stat(path.join(path.dirname(context.projectFile), 'assets', '背包资源', '背包参数.vnsres.json')), { code: 'ENOENT' });
        await page.keyboard.press('Control+z'); await expect(card('parameterSet:inventory_params')).toContainText('背包参数');
        await page.keyboard.press('Control+y'); await expect(card('parameterSet:inventory_params')).toContainText('物品参数');
        await context.save(); await context.reopen(); page = context.page;
        await page.locator('[data-workspace-tab="assets"]').click();
        await browser().getByLabel('资源显示范围', { exact: true }).selectOption('all');
        await browser().getByLabel('搜索资源和蓝图', { exact: true }).fill('物品参数');
        await expect(card('parameterSet:inventory_params')).toBeVisible();
      });
      for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme}窄窗实际路径可读、右键定位与复制入口保留`, async () => {
        await context.setTheme(theme); await context.setWindowWidth(1052);
        await card('parameterSet:inventory_params').click();
        await position().getByRole('button', { name: '查看磁盘位置', exact: true }).click();
        await expect(position()).toContainText('项目文件');
        await context.assertNoHorizontalOverflow('资源路径详情', position());
        const colors = await browser().locator('.content-details').evaluate(element => {
          const panel = getComputedStyle(element), title = getComputedStyle(element.querySelector('strong')!), detail = getComputedStyle(element.querySelector(':scope > span')!);
          const channels = (value: string) => value.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(channel => { const scaled = channel / 255; return scaled <= .04045 ? scaled / 12.92 : ((scaled + .055) / 1.055) ** 2.4; });
          const light = (value: string) => { const [red, green, blue] = channels(value); return red * .2126 + green * .7152 + blue * .0722; };
          const contrast = (value: string) => { const foreground = light(value), background = light(panel.backgroundColor); return (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05); };
          return { title: contrast(title.color), detail: contrast(detail.color) };
        });
        assert.ok(colors.title >= 4.5 && colors.detail >= 4.5, JSON.stringify(colors));
        context.evidence[theme + 'Contrast'] = colors;
        await context.capture('03-' + theme + '-location');
        await card('parameterSet:inventory_params').click({ button: 'right' });
        await expect(browser().getByRole('menuitem', { name: '在文件资源管理器中查看', exact: true })).toBeVisible();
        await expect(browser().getByRole('menuitem', { name: '复制文件路径', exact: true })).toBeVisible();
        await page.keyboard.press('Escape');
      });
      context.evidence.directory = path.join(path.dirname(context.projectFile), 'assets', '背包资源');
    },
  },
} });
