import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { createProject } from '../src/core/model';
import { createContentFolder, moveContentSelection } from '../src/core/content-browser';
import { draftWorkspaceDirectory } from '../src/desktop/project-working-directory';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';

await runDesktopAcceptance({ artifactFolder: 'resource-location-2026-12-05', label: '实际文件定位', modules: {
  location: {
    fixture({ name }) {
      const project = createProject(name);
      const folder = createContentFolder(project, '界面与参数')!;
      project.ui.customPages.push({ id: 'history_fixture', name: '对话历史', modal: true, components: [] });
      project.parameterSets = [{ id: 'history_params', name: '历史参数', kind: 'story' }];
      moveContentSelection(project, ['ui-page:history_fixture', 'parameterSet:history_params'], folder);
      return project;
    },
    async run(context) {
      let page = context.page;
      const browser = () => page.getByRole('region', { name: '资源管理器', exact: true });
      const card = (key: string) => browser().locator(`[data-content-key="${key}"]`);
      const position = () => browser().locator('.content-file-location');
      const inspect = () => position().getByRole('button', { name: '查看磁盘位置', exact: true }).click();
      const project = await context.read(), folder = project.contentBrowser!.folders.find(item => item.name === '界面与参数')!;
      const original = path.join(path.dirname(context.projectFile), 'assets', '界面与参数', '历史参数.vnsres.json');
      const renamed = path.join(path.dirname(original), '对话记录参数.vnsres.json');
      const mainBytes = await fs.readFile(context.projectFile), originalBytes = await fs.readFile(original);
      const userData = await context.app.evaluate(({ app }) => app.getPath('userData'));
      assert.equal(path.dirname(userData), path.dirname(context.fixtureDirectory));
      const snapshots = path.join(draftWorkspaceDirectory(userData, project.id), 'resource-snapshots');
      await page.locator('[data-workspace-tab="assets"]').click();
      await card('folder:' + folder.id).dblclick();

      await context.check('已保存界面定位到工程内同目录同名文件', async () => {
        await card('ui-page:history_fixture').click(); await inspect();
        const expected = path.join(path.dirname(original), '对话历史.vnsui.json');
        await expect(position().locator('code')).toHaveText([expected]);
        await expect(position()).toContainText('项目文件');
        assert.equal(JSON.parse(await fs.readFile(expected, 'utf8')).pageId, 'history_fixture');
        await context.capture('01-saved-page');
      });

      await context.check('未保存改名仍打开原件，复制和右键定位交给系统的也是原件', async () => {
        await card('parameterSet:history_params').click(); await page.keyboard.press('F2');
        const dialog = page.getByRole('dialog', { name: '重命名', exact: true });
        await dialog.getByRole('textbox').fill('对话记录参数');
        await dialog.getByRole('button', { name: '确定', exact: true }).click(); await inspect();
        await expect(position().locator('code')).toHaveText([original, renamed]);
        await expect(position()).toContainText('有未保存修改');
        await expect(position()).toContainText('保存后位置');
        await expect(position()).not.toContainText('未保存副本');
        await context.app.evaluate(({ shell }) => {
          const state = globalThis as typeof globalThis & { resourceLocationReveals: string[] };
          state.resourceLocationReveals = [];
          shell.showItemInFolder = file => { state.resourceLocationReveals.push(file); };
        });
        await card('parameterSet:history_params').click({ button: 'right' });
        await browser().getByRole('menuitem', { name: '复制文件路径', exact: true }).click();
        await expect.poll(() => context.app.evaluate(({ clipboard }) => clipboard.readText())).toBe(original);
        await card('parameterSet:history_params').click({ button: 'right' });
        await browser().getByRole('menuitem', { name: '在文件资源管理器中查看', exact: true }).click();
        await expect.poll(() => context.app.evaluate(() => (globalThis as typeof globalThis & { resourceLocationReveals: string[] }).resourceLocationReveals)).toEqual([original]);
        await position().getByRole('button', { name: '打开所在文件夹', exact: true }).click();
        await expect.poll(() => context.app.evaluate(() => (globalThis as typeof globalThis & { resourceLocationReveals: string[] }).resourceLocationReveals)).toEqual([original, original]);
        assert.deepEqual(await fs.readFile(context.projectFile), mainBytes);
        assert.deepEqual(await fs.readFile(original), originalBytes);
        await assert.rejects(fs.stat(renamed), { code: 'ENOENT' });
        await assert.rejects(fs.stat(snapshots), { code: 'ENOENT' });
        context.evidence.shellHandoff = { paths: [original, original], mocked: '仅拦截系统文件管理器调用；真实菜单、IPC、文件校验和剪贴板均执行' };
      });

      for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme}窄窗区分磁盘原件和保存后位置`, async () => {
        await context.setTheme(theme); await context.setWindowWidth(1052);
        await context.assertNoHorizontalOverflow(theme + '实际位置', position());
        await context.capture('02-' + theme + '-pending-location', undefined, undefined, async () => {
          await expect(position().locator('code')).toHaveText([original, renamed]);
          await expect(position()).toContainText('有未保存修改');
        });
      });

      await context.check('保存后定位新名，撤销重做与重开不丢失对应关系', async () => {
        await context.save(); await inspect();
        await expect(position().locator('code')).toHaveText([renamed]);
        await expect(position()).not.toContainText('有未保存修改');
        await assert.rejects(fs.stat(original), { code: 'ENOENT' });
        await page.keyboard.press('Control+z'); await expect(card('parameterSet:history_params')).toContainText('历史参数'); await inspect();
        await expect(position().locator('code')).toHaveText([renamed, original]);
        await page.keyboard.press('Control+y'); await expect(card('parameterSet:history_params')).toContainText('对话记录参数');
        await context.save(); await context.reopen(); page = context.page;
        await page.locator('[data-workspace-tab="assets"]').click();
        await browser().getByLabel('资源显示范围', { exact: true }).selectOption('all');
        await browser().getByLabel('搜索资源和蓝图', { exact: true }).fill('对话记录参数');
        await card('parameterSet:history_params').click(); await inspect();
        await expect(position().locator('code')).toHaveText([renamed]);
        await context.capture('03-saved-renamed');
      });

      await context.check('全新界面副本无需保存即可定位，同时明确标示临时与最终路径', async () => {
        await browser().getByLabel('搜索资源和蓝图', { exact: true }).fill('对话历史');
        await card('ui-page:history_fixture').click();
        await browser().getByRole('button', { name: '复制界面蓝图', exact: true }).click();
        await page.locator('[data-workspace-tab="assets"]').click();
        await browser().getByLabel('资源显示范围', { exact: true }).selectOption('all');
        await browser().getByLabel('搜索资源和蓝图', { exact: true }).fill('对话历史 副本');
        await browser().locator('[data-content-key^="ui-page:"]').click(); await inspect();
        await expect(position()).toContainText('未保存副本');
        await expect(position()).toContainText('尚无对应的已保存文件');
        await expect(position()).toContainText('保存后位置');
        const [temporary, future] = await position().locator('code').allTextContents();
        assert.ok(temporary.startsWith(snapshots + path.sep));
        assert.ok(future.startsWith(path.dirname(context.projectFile) + path.sep));
        assert.equal(path.basename(future), '对话历史 副本.vnsui.json');
        await assert.rejects(fs.stat(future), { code: 'ENOENT' });
        assert.equal(JSON.parse(await fs.readFile(temporary, 'utf8')).custom.name, '对话历史 副本');
        await context.assertNoHorizontalOverflow('新资源临时与最终位置', position());
        await context.capture('04-new-page-snapshot');
        await context.save(); await inspect();
        await expect(position().locator('code')).toHaveText([future]);
        await expect(position()).not.toContainText('未保存副本');
        context.evidence.newResource = { temporary, future };
      });
      await context.check('文件夹详情也显示实际目录，未保存改名不跳到临时目录', async () => {
        await browser().getByLabel('搜索资源和蓝图', { exact: true }).fill('');
        await browser().locator('.content-tree').getByRole('button', { name: /^项目资源/u }).click();
        await card('folder:' + folder.id).click(); await page.keyboard.press('F2');
        const dialog = page.getByRole('dialog', { name: '重命名', exact: true });
        await dialog.getByRole('textbox').fill('整理后的界面');
        await dialog.getByRole('button', { name: '确定', exact: true }).click(); await inspect();
        await expect(position().locator('code')).toHaveText([path.dirname(original), path.join(path.dirname(path.dirname(original)), '整理后的界面')]);
        await expect(position()).toContainText('有未保存修改');
        await expect(position()).not.toContainText('未保存副本');
        await context.assertNoHorizontalOverflow('文件夹实际位置', position());
        await context.capture('05-folder-location');
        await page.keyboard.press('Control+z');
        await expect(card('folder:' + folder.id)).toContainText('界面与参数');
        await context.save();
      });
    },
  },
} });
