import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject } from '../src/core/model';
import { graphResourceKey } from '../src/core/project-resources';
import { createUiPrefab } from '../src/core/ui-prefab';
import { resourceAssetStorageVersion } from '../src/desktop/resource-asset-store';
import type { DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';

const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAQpP26sAAAAASUVORK5CYII=', 'base64');
const assetPath = 'assets/qa-resource.png';
const selection = {
  page: 'ui-page:share_page', set: 'parameterSet:parameters_story', character: 'character:share_character',
  blueprint: 'blueprint:share_blueprint', component: 'blueprint:share_component', timeline: 'timeline:share_timeline',
  media: 'asset:share_media', folder: 'folder:share_folder',
};
type OpenedPath = { file: string; directory: boolean };
const beneath = (directory: string, file: string) => {
  const relative = path.relative(directory, file);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

const acceptance: DesktopAcceptanceModule = {
  fixture: ({ name }) => {
    const project = createProject(name);
    project.resourceSettings!.syncFolders = false;
    project.assets.push({ id: 'share_media', name: '共享素材', kind: 'image', path: assetPath });
    project.characters.push({ id: 'share_character', name: '共享角色', color: '#abcdee', expressions: [] });
    project.variables.push({ id: 'share_parameter', name: '共享状态', type: 'boolean', initial: false, persistent: false });
    const blueprint = { ...createBlueprintGraph('function', '共享蓝图'), id: 'share_blueprint' };
    const component = { ...createBlueprintGraph('function', '共享组件'), id: 'share_component', componentDefinition: { version: 2 as const } };
    const timeline = { ...createBlueprintGraph('effect', '共享时间轴'), id: 'share_timeline', timelineComponent: true };
    project.blueprints.push(blueprint, component);
    project.timelinePresets = [timeline];
    project.ui.customPages.push({ id: 'share_page', name: '共享界面', modal: false, components: [{ id: 'share_label', name: '界面文字', kind: 'text', page: 'custom', text: '磁盘正文', x: 0, y: 0, width: 1, height: .2 }] });
    createUiPrefab(project, 'share_page', ['share_label'], '共享预制体');
    project.contentBrowser = { folders: [{ id: 'share_folder', name: '归档练习' }], assignments: { [graphResourceKey(component)]: 'share_folder' }, favorites: [] };
    return project;
  },
  prepare: async ({ projectFile }) => {
    const file = path.join(path.dirname(projectFile), assetPath);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, image, { flag: 'wx' });
  },
  async run(context) {
    const { app, page, projectFile } = context;
    const root = path.dirname(projectFile), boundary = path.dirname(context.fixtureDirectory);
    await app.evaluate(({ shell }) => {
      const state = globalThis as typeof globalThis & { resourceStorageOpened?: OpenedPath[] };
      const targets: OpenedPath[] = [];
      state.resourceStorageOpened = targets;
      shell.openPath = async file => { targets.push({ file, directory: true }); return ''; };
      shell.showItemInFolder = file => { targets.push({ file, directory: false }); };
    });
    const opened = () => app.evaluate(() => (globalThis as typeof globalThis & { resourceStorageOpened?: OpenedPath[] }).resourceStorageOpened ?? []);
    await page.locator('[data-workspace-tab="assets"]').click();
    const browser = page.getByRole('region', { name: '资源管理器' });
    const scope = browser.getByLabel('资源显示范围');
    const search = browser.getByLabel('搜索资源和蓝图');
    const menu = browser.getByRole('menu', { name: '资源操作' });
    const card = (key: string) => browser.locator(`[data-content-key="${key}"]`);
    const locate = async (key: string, screenshot?: string) => {
      const count = (await opened()).length;
      await card(key).click({ button: 'right' });
      const action = menu.getByRole('menuitem', { name: /打开所在位置|在文件资源管理器中查看/ });
      await expect(action).toBeEnabled();
      if (screenshot) await context.capture(screenshot);
      await action.click();
      await expect.poll(async () => (await opened()).length).toBe(count + 1);
      const hit = (await opened()).at(-1)!;
      assert.ok(beneath(boundary, hit.file));
      const info = await fs.lstat(hit.file);
      assert.equal(info.isSymbolicLink(), false);
      assert.equal(info.isDirectory(), hit.directory);
      return hit;
    };
    const raw = await fs.readFile(projectFile);
    await context.check('已保存资源均可从上下文菜单定位到当前工程中的正文或实物', async () => {
      const project = await context.read();
      assert.equal(JSON.parse(raw.toString('utf8')).pageBlueprintStorageVersion, resourceAssetStorageVersion);
      await scope.selectOption('all');
      for (const [name, key, searchValue] of [
        ['界面', selection.page, '共享界面'], ['参数集', selection.set, '故事状态'], ['角色', selection.character, '共享角色'],
        ['蓝图', selection.blueprint, '共享蓝图'], ['组件', selection.component, '共享组件'], ['时间轴', selection.timeline, '共享时间轴'],
        ['预制体', `prefab:${project.ui.prefabs![0].id}`, '共享预制体'], ['素材', selection.media, '共享素材'],
      ] as const) {
        await search.fill(searchValue);
        const hit = await locate(key);
        assert.ok(beneath(root, hit.file));
        if (key !== selection.media) {
          assert.equal(path.basename(hit.file), searchValue + (key === selection.page ? '.vnsui.json' : '.vnsres.json'), '文件名只用资源名称');
          assert.match(path.basename(path.dirname(hit.file)), /^版本-[a-f0-9]{16}$/u);
        }
        context.evidence[name] = path.relative(root, hit.file);
      }
      assert.equal(context.evidence.素材, path.normalize(assetPath));
      await search.fill(''); await scope.selectOption('folder');
      const folder = await locate(selection.folder);
      assert.equal(folder.directory, true);
      assert.ok(beneath(folder.file, path.join(root, context.evidence.组件 as string)));
      context.evidence.归档文件夹 = path.relative(root, folder.file);
    });
    await context.check('尚未保存的角色名称定位到隔离正文，工程主文件无写入', async () => {
      await scope.selectOption('all'); await search.fill('共享角色');
      await card(selection.character).click({ button: 'right' });
      await menu.getByRole('menuitem', { name: /重命名/ }).click();
      const dialog = browser.getByRole('dialog', { name: '重命名' });
      await dialog.getByRole('textbox').fill('尚未保存的角色名');
      await dialog.getByRole('button', { name: '确定', exact: true }).click();
      await search.fill('尚未保存的角色名');
      const hit = await locate(selection.character, 'resource-location-context-menu');
      assert.equal(beneath(root, hit.file), false);
      const document = JSON.parse(await fs.readFile(hit.file, 'utf8'));
      assert.equal(document.data.name, '尚未保存的角色名');
      assert.equal(path.basename(hit.file), '尚未保存的角色名.vnsres.json');
      assert.deepEqual(await fs.readFile(projectFile), raw);
      context.evidence.草稿资源文件 = path.relative(boundary, hit.file);
      await page.getByRole('button', { name: '撤销', exact: true }).click();
    });
    await context.check('明确保存后名称可读且重开仍定位同一磁盘资源', async () => {
      await scope.selectOption('all'); await search.fill('共享界面');
      await card(selection.page).click({ button: 'right' });
      await menu.getByRole('menuitem', { name: /重命名/ }).click();
      const dialog = browser.getByRole('dialog', { name: '重命名' });
      await dialog.getByRole('textbox').fill('夜潮：界面');
      await dialog.getByRole('button', { name: '确定', exact: true }).click();
      await context.save();
      await search.fill('夜潮：界面');
      const saved = await locate(selection.page, 'readable-page-file-context');
      assert.ok(beneath(root, saved.file));
      assert.equal(path.basename(saved.file), '夜潮：界面.vnsui.json');
      context.evidence.更名界面文件 = path.relative(root, saved.file);
      const disk = await fs.readFile(projectFile);
      await context.reopen();
      const current = context.page;
      await current.locator('[data-workspace-tab="assets"]').click();
      const resources = current.getByRole('region', { name: '资源管理器' });
      await resources.getByLabel('资源显示范围').selectOption('all');
      await resources.getByLabel('搜索资源和蓝图').fill('夜潮：界面');
      await expect(resources.locator(`[data-content-key="${selection.page}"]`)).toBeVisible();
      const source = await context.read();
      const located = await current.evaluate(({ project, key }) => {
        if (!window.studio?.locateContent) throw new Error('资源定位接口不可用');
        return window.studio.locateContent(project, key, false);
      }, { project: source, key: selection.page });
      assert.ok(located);
      assert.equal(located.file, saved.file);
      assert.deepEqual(await fs.readFile(projectFile), disk);
      await context.capture('readable-page-reopened');
    });
  },
};

await runDesktopAcceptance({ artifactFolder: process.env.VNS_RESOURCE_STORAGE_ARTIFACT_FOLDER ?? 'resource-sharing-2026-12-03', label: '资源文件定位', modules: { 'resource-storage': acceptance } });
