import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { projectAssetRootId, resourceFolderTrail } from '../../src/core/asset-library';
import { createBlueprintGraph } from '../../src/core/blueprint';
import { createProject, type Project } from '../../src/core/model';
import { exportResourceShare } from '../../src/desktop/resource-share';
import type { DesktopAcceptanceModule } from './modular-desktop-context';
import { reviewDialogs } from './review-native-dialog';

const folderId = 'workbench_drop_folder', folderName = '自选落点';
const destinationName = `配音 / ${folderName}`;
const nested = '外部素材', child = '子目录';
const names = { direct: '单独拖入', nested: '目录内图片', root: '根目录图片', picked: '选择的素材', folder: '选择的文件夹', folderItem: '选择目录内图片', spine: '测试骨骼', package: '验收资源包蓝图' };
const sources = (fixtureDirectory: string) => path.join(fixtureDirectory, 'resource-sources');
const button = (parent: Locator | Page, name: string) => parent.getByRole('button', { name, exact: true });
const tile = (browser: Locator, name: string) => browser.locator('.content-item').filter({ has: browser.page().getByText(name, { exact: true }) });

function image(tone: number) {
  const png = new PNG({ width: 8, height: 8 });
  png.data.fill(tone);
  return PNG.sync.write(png);
}

async function dropFiles(page: Page, target: Locator, files: string[], verifyTarget: () => Promise<void>) {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  assert.ok(box);
  const cdp = await page.context().newCDPSession(page);
  const position = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2), data: { items: [], files, dragOperationsMask: 1 } };
  try {
    await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', ...position });
    await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', ...position });
    await verifyTarget();
    await cdp.send('Input.dispatchDragEvent', { type: 'drop', ...position });
  } finally { await cdp.detach(); }
}

function locate(project: Project, name: string) {
  const asset = project.assets.find(item => item.name === name);
  assert.ok(asset, name);
  const assignment = project.contentBrowser?.assignments[`asset:${asset.id}`];
  return { asset, assignment, trail: resourceFolderTrail(project, assignment).map(folder => folder.name).join(' / ') };
}

export const workbenchResourcesAcceptance: DesktopAcceptanceModule = {
  fixture({ name }) {
    const project = createProject(name);
    project.contentBrowser = { folders: [{ id: 'workbench_voice_root', name: '配音', category: 'voice' }, { id: folderId, name: folderName, parentId: 'workbench_voice_root' }], assignments: {}, favorites: [] };
    project.resourceSettings!.syncFolders = true;
    return project;
  },
  async prepare({ fixtureDirectory }) {
    const source = sources(fixtureDirectory), sourceChild = path.join(source, nested, child), pickedFolder = path.join(source, names.folder);
    await fs.mkdir(sourceChild, { recursive: true });
    await fs.mkdir(pickedFolder);
    for (const [directory, name, tone] of [[source, names.direct, 120], [source, names.root, 180], [sourceChild, names.nested, 190], [source, names.picked, 200], [pickedFolder, names.folderItem, 210], [source, 'spine-page', 255]] as const) {
      await fs.writeFile(path.join(directory, `${name}.png`), image(tone), { flag: 'wx' });
    }
    const skeleton = { skeleton: { spine: '4.2.43', x: 0, y: 0, width: 8, height: 8 }, bones: [{ name: 'root' }], slots: [{ name: 'body', bone: 'root', attachment: 'tile' }],
      skins: [{ name: 'default', attachments: { body: { tile: { type: 'region', width: 8, height: 8 } } } }], animations: { idle: {} } };
    await fs.writeFile(path.join(source, `${names.spine}.json`), JSON.stringify(skeleton), { flag: 'wx' });
    await fs.writeFile(path.join(source, `${names.spine}.atlas`), 'spine-page.png\nsize:8,8\nfilter:Linear,Linear\npma:false\ntile\nbounds:0,0,8,8\n', { flag: 'wx' });
    const donor = createProject('验收资源包来源'), graph = createBlueprintGraph('function', names.package);
    donor.blueprints.push(graph);
    await exportResourceShare(path.join(source, 'fixture.vnsresource'), donor, source, [`blueprint:${graph.id}`]);
  },
  async run(context) {
    const { check, capture, save, reopen, evidence } = context;
    let page = context.page;
    let browser = page.locator('.content-workspace'), tree = browser.getByRole('navigation', { name: '资源文件夹', exact: true });
    const source = sources(context.fixtureDirectory);
    let status = page.locator('.status-message');
    const openBrowser = () => button(page.getByRole('navigation', { name: '工作区', exact: true }), '资源').click();
    let root = tree.locator('button').filter({ has: page.getByText('项目资源', { exact: true }) });
    let folderTile = browser.locator(`[data-content-key="folder:${folderId}"]`);
    let voiceTree = button(tree, '配音');
    let menu = browser.getByRole('group', { name: '导入资源', exact: true });
    const chooseMenu = async (name: string) => { await button(browser, '导入').click(); await button(menu, name).click(); };
    await openBrowser();
    await expect(browser).toBeVisible();
    await check('同一个导入入口与三种蓝图用途', async () => {
      await expect(button(browser, '导入素材')).toHaveCount(0);
      await button(browser, '导入').click();
      await expect(menu.getByRole('button')).toHaveText(['导入素材', '导入文件夹', '导入骨骼动画', '导入资源包']);
      await context.assertPopoverFits('统一导入菜单', menu);
      await capture('resource-import-menu');
      await button(browser, '新建').click();
      const create = browser.getByRole('group', { name: '新建资源', exact: true });
      await expect(button(create, '通用蓝图')).toHaveAccessibleDescription('编排可调用的逻辑流程');
      await expect(button(create, '演出蓝图')).toHaveAccessibleDescription('用于剧本演出，可等待播完');
      await expect(button(create, '用户节点')).toHaveAccessibleDescription('封装为节点，供其他蓝图复用');
      await context.assertPopoverFits('明确的蓝图新建选项', create);
      await capture('resource-create-menu');
      await button(browser, '新建').press('Escape');
    });
    await check('目录卡片收下跨分类文件，并保留拖入目录结构', async () => {
      await voiceTree.click();
      await dropFiles(page, folderTile, [path.join(source, `${names.direct}.png`), path.join(source, nested)], async () => {
        await expect(folderTile).toHaveAttribute('data-drop-target', 'true');
        await expect(browser.getByText(`导入到 ${destinationName}`, { exact: true })).toBeVisible();
        await capture('resource-drop-target');
      });
      await expect(status).toContainText('已导入 2 项');
      const saved = await save();
      assert.equal(locate(saved, names.direct).assignment, folderId);
      assert.equal(locate(saved, names.nested).trail, `${destinationName} / ${nested} / ${child}`);
      assert.equal(path.posix.dirname(locate(saved, names.direct).asset.path), `assets/配音/${folderName}`);
    });
    await check('拖入工程根，保存重开仍在根目录', async () => {
      await dropFiles(page, root, [path.join(source, `${names.root}.png`)], async () => {
        await expect(root).toHaveAttribute('data-drop-target', 'true');
        await expect(browser.getByText('导入到 项目资源', { exact: true })).toBeVisible();
      });
      await expect(status).toContainText('已导入 1 项');
      const saved = await save();
      assert.equal(locate(saved, names.root).assignment, projectAssetRootId);
      assert.equal(locate(saved, names.root).asset.path, `assets/${names.root}.png`);
      await reopen();
      page = context.page;
      browser = page.locator('.content-workspace');
      tree = browser.getByRole('navigation', { name: '资源文件夹', exact: true });
      status = page.locator('.status-message');
      root = tree.locator('button').filter({ has: page.getByText('项目资源', { exact: true }) });
      folderTile = browser.locator(`[data-content-key="folder:${folderId}"]`);
      voiceTree = button(tree, '配音');
      menu = browser.getByRole('group', { name: '导入资源', exact: true });
      await openBrowser();
      await root.click();
      await expect(tile(browser, names.root)).toBeVisible();
    });
    await check('从统一入口导入素材、文件夹、骨骼动画及资源包', async () => {
      const dialogs = await reviewDialogs(context);
      await voiceTree.click();
      await folderTile.dblclick();
      await dialogs.queue({ kind: 'open', path: path.join(source, `${names.picked}.png`) });
      await chooseMenu('导入素材');
      await expect(status).toContainText('已导入 1 项');
      assert.equal(locate(await save(), names.picked).assignment, folderId);
      await dialogs.queue({ kind: 'open', path: path.join(source, names.folder) });
      await chooseMenu('导入文件夹');
      await expect(status).toContainText('已导入 1 项');
      assert.equal(locate(await save(), names.folderItem).trail, `${destinationName} / ${names.folder}`);
      await voiceTree.click();
      await folderTile.dblclick();
      await dialogs.queue({ kind: 'open', path: path.join(source, `${names.spine}.json`) }, { kind: 'open', path: path.join(source, 'spine-page.png') });
      await chooseMenu('导入骨骼动画');
      await expect(status).toContainText('已导入 1 项');
      const spine = locate(await save(), names.spine);
      assert.equal(spine.assignment, folderId);
      assert.equal(spine.asset.kind, 'spine');
      assert.ok(spine.asset.path.startsWith(`assets/配音/${folderName}/`));
      await dialogs.queue({ kind: 'open', path: path.join(source, 'fixture.vnsresource') });
      await chooseMenu('导入资源包');
      const share = page.getByRole('dialog', { name: '导入资源包', exact: true });
      await expect(share.getByText(names.package, { exact: true })).toBeVisible();
      await button(share, '导入').click();
      await expect(share).toBeHidden();
      const saved = await save(), graph = saved.blueprints.find(item => item.name === names.package);
      assert.ok(graph);
      assert.equal(saved.contentBrowser?.assignments[`blueprint:${graph.id}`], folderId);
      const records = await dialogs.records();
      assert.deepEqual(records.map(record => record.title), ['导入素材', '导入素材文件夹（保留子文件夹）', '导入骨骼动画：选择 Spine 4.2 JSON 数据', '为图集“spine-page.png”选择对应图片', '导入资源包']);
      assert.ok(records.every(record => !record.unexpected));
      evidence.resourceImports = { nativeDialogs: records, dropped: [names.direct, names.nested, names.root].map(name => locate(saved, name)), spine };
      await capture('resource-imported-target');
    });
  },
};
