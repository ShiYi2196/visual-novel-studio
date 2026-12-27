import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { createProject } from '../src/core/model';
import { projectContent } from '../src/core/content-browser';
import { splitResourceAssetDocuments } from '../src/core/resource-asset-document';
import { saveProject } from '../src/desktop/project-store';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { draftWorkspaceDirectory } from '../src/desktop/project-working-directory';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { templateResourceLocationFixture } from './lib/template-resource-location-fixture';

await runDesktopAcceptance({ artifactFolder: 'template-resource-location-2026-12-05', label: '模板资源目录', modules: {
  template: {
    templateFixtures: true,
    fixture: ({ name }) => createProject(name),
    async prepare({ fixtureDirectory }) {
      const profile = path.join(path.dirname(fixtureDirectory), 'profile');
      const source = templateResourceLocationFixture('旧单文件模板验收');
      const file = path.join(profile, 'templates', 'aihong@current', 'project.vns.json');
      await saveProject(file, source.project, undefined, undefined, null, undefined, { portable: true });
    },
    async run(context) {
      let page = context.page;
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const browser = () => page.getByRole('region', { name: '资源管理器', exact: true });
      const card = (key: string) => browser().locator(`[data-content-key="${key}"]`);
      const position = () => browser().locator('.content-file-location');
      const inspect = () => position().getByRole('button', { name: '查看磁盘位置', exact: true }).click();
      const profile = await context.app.evaluate(({ app }) => app.getPath('userData'));
      const file = path.join(profile, 'templates', 'aihong@current', 'project.vns.json');
      const raw = await fs.readFile(file);
      const source = JSON.parse(raw.toString('utf8')) as ReturnType<typeof templateResourceLocationFixture>['project'];
      assert.equal((JSON.parse(raw.toString('utf8')) as { pageBlueprintStorageVersion?: number }).pageBlueprintStorageVersion, undefined);
      const folder = source.contentBrowser!.folders.find(item => item.name === '界面与逻辑')!;
      const visibleKeys = new Set(projectContent(source).map(item => item.key));
      const descriptors = [...splitResourceAssetDocuments(source).entries.values()].filter(item => item.folderId === folder.id && visibleKeys.has(item.document.key));
      assert.equal(descriptors.length, 9);
      const snapshots = path.join(draftWorkspaceDirectory(profile, source.id), 'resource-snapshots');
      const savedLocations: Record<string, string> = {};
      await context.save();

      await context.check('模板库真实打开单文件模板，首个界面定位展开到模板自身目录', async () => {
        await button('项目窗口').click(); await button('模板库').click();
        await page.getByRole('article', { name: '模板 旧单文件模板验收', exact: true }).getByRole('button', { name: '打开编辑', exact: true }).click();
        await expect(page.locator('.project-title')).toHaveAttribute('title', file);
        await page.locator('[data-workspace-tab="assets"]').click();
        await card('folder:' + folder.id).dblclick();
        await card('ui-page:confirmation_fixture').click(); await inspect();
        const expected = path.join(path.dirname(file), 'assets', '界面与逻辑', '确认对话框.vnsui.json');
        await expect(position().locator('code')).toHaveText([expected]);
        await expect(position()).toContainText('由旧工程已保存内容展开');
        await expect(position()).not.toContainText('未保存副本');
        assert.equal(JSON.parse(await fs.readFile(expected, 'utf8')).custom.components.find((item: { id: string }) => item.id === 'confirm_label').text, '磁盘中的确认文字');
        assert.deepEqual(await fs.readFile(file), raw);
        await context.capture('01-template-page-location');
      });

      await context.check('九类可见资源及文件夹实际复制路径和系统定位一致，不产生草稿快照', async () => {
        await context.app.evaluate(({ shell }) => {
          const state = globalThis as typeof globalThis & { templateResourceReveals: string[] };
          state.templateResourceReveals = [];
          shell.showItemInFolder = file => { state.templateResourceReveals.push(file); };
        });
        for (const descriptor of descriptors) {
          const key = descriptor.document.key;
          await card(key).click(); await inspect();
          await expect(position()).toContainText('由旧工程已保存内容展开');
          const actual = await position().locator('code').innerText();
          assert.equal(path.dirname(actual), path.join(path.dirname(file), 'assets', '界面与逻辑'), key);
          assert.equal(path.basename(actual), descriptor.name + (descriptor.document.type === 'uiPage' ? '.vnsui.json' : '.vnsres.json'));
          assert.ok((await fs.stat(actual)).isFile());
          const document = JSON.parse(await fs.readFile(actual, 'utf8'));
          assert.equal(document.type ?? 'uiPage', descriptor.document.type);
          await card(key).click({ button: 'right' });
          await browser().getByRole('menuitem', { name: '复制文件路径', exact: true }).click();
          await expect.poll(() => context.app.evaluate(({ clipboard }) => clipboard.readText())).toBe(actual);
          await card(key).click({ button: 'right' });
          await browser().getByRole('menuitem', { name: '在文件资源管理器中查看', exact: true }).click();
          savedLocations[key] = actual;
          await expect.poll(() => context.app.evaluate(() => (globalThis as typeof globalThis & { templateResourceReveals: string[] }).templateResourceReveals.length)).toBe(Object.keys(savedLocations).length);
        }
        await browser().locator('.content-tree').getByRole('button', { name: /^项目资源/u }).click();
        await card('folder:' + folder.id).click(); await inspect();
        await expect(position().locator('code')).toHaveText([path.join(path.dirname(file), 'assets', '界面与逻辑')]);
        assert.deepEqual(await fs.readFile(file), raw);
        await assert.rejects(fs.stat(snapshots), { code: 'ENOENT' });
        context.evidence.resourceLocations = savedLocations;
        context.evidence.shellHandoff = '真实右键菜单、IPC、文件和剪贴板；系统文件管理器最终调用仅记录路径';
        await context.capture('02-template-folder-location');
        await card('folder:' + folder.id).dblclick();
      });

      await context.check('模板内未保存改名仍指向已保存原件，草稿不写进展开文件', async () => {
        await card('parameterSet:shared_params').click(); await page.keyboard.press('F2');
        const dialog = page.getByRole('dialog', { name: '重命名', exact: true });
        await dialog.getByRole('textbox').fill('新的共享参数');
        await dialog.getByRole('button', { name: '确定', exact: true }).click(); await inspect();
        await expect(position()).toContainText('有未保存修改');
        await expect(position().locator('code')).toHaveText([savedLocations['parameterSet:shared_params'], path.join(path.dirname(file), 'assets', '界面与逻辑', '新的共享参数.vnsres.json')]);
        assert.equal(JSON.parse(await fs.readFile(savedLocations['parameterSet:shared_params'], 'utf8')).data.set.name, '共享参数');
        assert.deepEqual(await fs.readFile(file), raw);
        await assert.rejects(fs.stat(snapshots), { code: 'ENOENT' });
      });

      for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme}窄窗清晰区分已保存文件和改名后的路径`, async () => {
        await context.setTheme(theme); await context.setWindowWidth(1052);
        await context.assertNoHorizontalOverflow(theme + '模板资源位置', position());
        await context.capture('03-' + theme + '-unsaved-name', undefined, undefined, async () => {
          await expect(position()).toContainText('有未保存修改');
          await expect(position()).toContainText('保存后位置');
          await expect(position()).not.toContainText('未保存副本');
        });
      });

      await context.check('保存模板采用资源索引并接续目录，重新打开仍定位同一文件', async () => {
        await page.keyboard.press('Control+s');
        await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
        await expect.poll(async () => JSON.parse(await fs.readFile(file, 'utf8')).pageBlueprintStorageVersion).toBe(6);
        await inspect();
        const renamed = path.join(path.dirname(file), 'assets', '界面与逻辑', '新的共享参数.vnsres.json');
        await expect(position().locator('code')).toHaveText([renamed]);
        await expect(position()).not.toContainText('由旧工程已保存内容展开');
        await assert.rejects(fs.stat(savedLocations['parameterSet:shared_params']), { code: 'ENOENT' });
        assert.deepEqual(await fs.readFile(file + '.previous'), raw);
        await button('返回模板库').click();
        await page.getByRole('article', { name: '模板 旧单文件模板验收', exact: true }).getByRole('button', { name: '打开编辑', exact: true }).click();
        await expect(page.locator('.project-title')).toHaveAttribute('title', file);
        await page.locator('[data-workspace-tab="assets"]').click();
        await browser().getByLabel('资源显示范围', { exact: true }).selectOption('all');
        await browser().getByLabel('搜索资源和蓝图', { exact: true }).fill('新的共享参数');
        await card('parameterSet:shared_params').click(); await inspect();
        await expect(position().locator('code')).toHaveText([renamed]);
        await context.capture('04-template-saved-reopened');
        const saved = (await readPublishedProjectSource(file)).value;
        await fs.writeFile(path.join(context.output, 'saved-template.json'), JSON.stringify(saved, null, 2));
        context.evidence.templateFile = file;
      });

      await context.check('新建个人模板直接有资源文件，不再默认生成单文件模板', async () => {
        await button('返回模板库').click(); await button('新建模板').click();
        const dialog = page.getByRole('dialog', { name: '新建模板', exact: true });
        await dialog.getByLabel('模板名称', { exact: true }).fill('新资源模板');
        await dialog.getByRole('button', { name: '创建并编辑模板', exact: true }).click();
        await expect(page.locator('.project-title strong')).toHaveText('新资源模板');
        const newFile = await page.locator('.project-title').getAttribute('title');
        assert.ok(newFile && newFile.startsWith(path.join(profile, 'templates') + path.sep));
        assert.equal(JSON.parse(await fs.readFile(newFile, 'utf8')).pageBlueprintStorageVersion, 6);
        await page.locator('[data-workspace-tab="assets"]').click();
        await browser().getByLabel('资源显示范围', { exact: true }).selectOption('all');
        await browser().getByLabel('搜索资源和蓝图', { exact: true }).fill('');
        const newProject = (await readPublishedProjectSource(newFile)).value as typeof source;
        const parameters = projectContent(newProject).find(item => item.kind === 'parameterSet')!;
        await card(parameters.key).click(); await inspect();
        await expect(position()).not.toContainText('未保存副本');
        await expect(position()).not.toContainText('由旧工程已保存内容展开');
        assert.ok((await position().locator('code').innerText()).startsWith(path.dirname(newFile) + path.sep));
        await context.capture('05-new-template-resource');
        await button('返回模板库').click(); await button('最近项目').click();
        await page.locator('.recent-project-open').filter({ hasText: context.projectFile }).click();
        await expect(page.locator('.project-title')).toHaveAttribute('title', context.projectFile);
        await context.reopen(); page = context.page;
      });
    },
  },
} });
