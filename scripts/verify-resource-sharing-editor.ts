import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import type { IpcMainInvokeEvent } from 'electron';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { createProject, type Project } from '../src/core/model';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { createUiEventGraph, ensureUiClickEvent } from '../src/core/ui-logic';
import { PROJECT_FILENAME, saveProject } from '../src/desktop/project-store';
import { readResourceShare } from '../src/desktop/resource-share';
import type { DesktopAcceptanceContext, DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { uiFixturePng } from './lib/ui-fixture-image';

const sourceIds = { page: 'sharing_page', picture: 'sharing_picture', asset: 'sharing_texture', group: 'sharing_group', parameter: 'sharing_variable' };
const sourceLabels = { page: '分享演示页', picture: '演示图像', asset: '供方测试图片', group: '分享参数集', parameter: '仅存在于参数集的计数', graph: '分享演示页点击图' };
const targetLabel = '资源包收件作品', targetAssetId = 'receiver_match', targetAssetLabel = '收件方对应图片';
const assetPath = 'assets/resource-sharing.png', matchPath = 'assets/match.png';
const receiverFile = (fixture: string) => path.join(fixture, 'receiver', PROJECT_FILENAME);
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const browserOf = (page: Page) => page.getByRole('region', { name: '资源管理器', exact: true });
const card = (browser: Locator, key: string) => browser.locator(`[data-content-key="${key}"]`);
const menu = (browser: Locator, name: string) => browser.getByRole('menu', { name: '资源操作', exact: true }).getByRole('menuitem', { name, exact: true });
const stage = (page: Page) => page.locator('.workbench-save-state');

function donor(name: string) {
  const project = createProject(name);
  project.resourceSettings!.syncFolders = false;
  project.assets.push({ id: sourceIds.asset, name: sourceLabels.asset, kind: 'image', category: 'ui', path: assetPath, width: 8, height: 8 });
  project.parameterSets = [{ id: sourceIds.group, name: sourceLabels.group, kind: 'story' }];
  project.variables.push({ id: sourceIds.parameter, name: sourceLabels.parameter, type: 'number', initial: 0, persistent: false, parameterSetId: sourceIds.group });
  const receiver = { id: 'sharing_button', name: '增加计数', text: '增加计数', page: 'custom' as const, kind: 'button' as const, x: .35, y: .63, width: .30, height: .11 };
  project.ui.customPages.push({ id: sourceIds.page, name: sourceLabels.page, modal: true, components: [receiver,
    { id: sourceIds.picture, name: sourceLabels.picture, kind: 'image', page: 'custom', assetId: sourceIds.asset, imageMode: 'image', text: '', x: .35, y: .20, width: .30, height: .30 }] });
  const graph = createUiEventGraph(project, sourceIds.page, sourceLabels.graph);
  const click = ensureUiClickEvent(project, graph, receiver.id, sourceIds.page);
  const write = blueprintNodeDefaults('setVariable', graph.nodes.length);
  write.properties = { scope: 'project', variableId: sourceIds.parameter, value: 1 };
  graph.nodes.push(write);
  assert.equal(connectBlueprintPins(graph, click.id, 'exec', write.id, 'exec_in'), undefined);
  return withAuthorWorkflowFormat(project);
}

async function writeImage(projectFile: string, relative: string) {
  const texture = path.join(path.dirname(projectFile), relative);
  await fs.mkdir(path.dirname(texture), { recursive: true });
  await fs.writeFile(texture, uiFixturePng(), { flag: 'wx' });
}

async function chooseNextFile(context: DesktopAcceptanceContext, kind: 'open' | 'save', title: string, file: string) {
  const relative = path.relative(context.fixtureDirectory, file);
  assert.ok(path.isAbsolute(file) && relative && !relative.startsWith('..') && !path.isAbsolute(relative));
  await context.app.evaluate(({ dialog }, choice) => {
    if (choice.kind === 'open') {
      const original = dialog.showOpenDialog;
      dialog.showOpenDialog = async (...args: unknown[]) => {
        dialog.showOpenDialog = original;
        if ((args.at(-1) as { title?: string })?.title !== choice.title) throw new Error('本轮未预期此打开文件对话框。');
        return { canceled: false, filePaths: [choice.file] };
      };
    } else {
      const original = dialog.showSaveDialog;
      dialog.showSaveDialog = async (...args: unknown[]) => {
        dialog.showSaveDialog = original;
        if ((args.at(-1) as { title?: string })?.title !== choice.title) throw new Error('本轮未预期此保存文件对话框。');
        return { canceled: false, filePath: choice.file };
      };
    }
  }, { kind, title, file });
}

async function search(browser: Locator, text: string) {
  await browser.getByLabel('资源显示范围', { exact: true }).selectOption('all');
  await browser.getByLabel('搜索资源和蓝图', { exact: true }).fill(text);
}

async function exportThroughMenu(context: DesktopAcceptanceContext, page: Page, selected: Locator, file: string, includeAssets: boolean, screenshot?: string) {
  const browser = browserOf(page);
  await selected.click({ button: 'right' });
  await menu(browser, '导出资源包…').click();
  const dialog = page.getByRole('dialog', { name: '导出资源包', exact: true });
  const assets = dialog.getByRole('checkbox', { name: '附带用到的素材', exact: true });
  await expect(assets).toBeChecked();
  if (!includeAssets) {
    await assets.uncheck();
    await expect(dialog.getByText('导入时需要为 1 项素材选择收件作品中的文件。')).toBeVisible();
  }
  if (screenshot) await context.capture(screenshot, page);
  await chooseNextFile(context, 'save', '导出资源包', file);
  await button(dialog, '选择位置并导出').click();
  await expect(dialog).toBeHidden();
  return readResourceShare(file);
}

async function openImportPreview(context: DesktopAcceptanceContext, page: Page, file: string) {
  await chooseNextFile(context, 'open', '导入资源包', file);
  await button(browserOf(page), '导入').click();
  await button(browserOf(page), '导入资源包').click();
  const dialog = page.getByRole('dialog', { name: '导入资源包', exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function holdImportedAutosave(context: DesktopAcceptanceContext) {
  type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
  return context.app.evaluateHandle(({ ipcMain }, assetName) => {
    const channel = 'studio:autosave';
    const handlers = (ipcMain as typeof ipcMain & { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
    const original = handlers.get(channel);
    if (!original) throw new Error('未找到真实的自动恢复处理器。');
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let started = 0, completed = 0;
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, ...args) => {
      const project = args[0] as { assets?: { name?: string }[] } | undefined;
      if (!project?.assets?.some(asset => asset.name === assetName)) return original(event, ...args);
      started++;
      try { await gate; return await original(event, ...args); }
      finally { completed++; }
    });
    return { read: () => ({ started, completed }), restore: () => {
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, original);
      release();
    } };
  }, sourceLabels.asset);
}

function verifyPage(project: Project, name: string, linkedAssetId: string, sourceGraphId: string) {
  const page = project.ui.customPages.find(item => item.name === name);
  assert.ok(page && page.id !== sourceIds.page);
  const picture = page.components.find(item => item.name === sourceLabels.picture);
  assert.ok(picture && picture.id !== sourceIds.picture);
  assert.equal(picture.assetId, linkedAssetId);
  const graph = project.blueprints.find(item => item.uiPageId === page.id);
  assert.ok(graph && graph.id !== sourceGraphId);
  const click = graph.nodes.find(item => item.type === 'eventClick');
  assert.equal(click?.properties.componentId, page.components.find(item => item.kind === 'button')?.id);
  const parameterId = graph.nodes.find(item => item.type === 'setVariable')?.properties.variableId;
  const parameter = project.variables.find(item => item.id === parameterId);
  assert.ok(parameter && parameter.id !== sourceIds.parameter && parameter.name.startsWith(sourceLabels.parameter));
  assert.ok(project.parameterSets?.some(group => group.id === parameter.parameterSetId && group.id !== sourceIds.group));
  return { page: page.id, picture: picture.id, graph: graph.id, parameter: parameter.id };
}

const acceptance: DesktopAcceptanceModule = {
  fixture: ({ name }) => donor(name),
  async prepare({ projectFile, fixtureDirectory }) {
    await writeImage(projectFile, assetPath);
    const file = receiverFile(fixtureDirectory), target = createProject(targetLabel);
    target.resourceSettings!.syncFolders = false;
    target.assets.push({ id: targetAssetId, name: targetAssetLabel, kind: 'image', category: 'ui', path: matchPath, width: 8, height: 8 });
    target.variables.push({ id: sourceIds.parameter, name: '收件方原有同编号参数', type: 'number', initial: 99, persistent: false });
    await writeImage(file, matchPath);
    await saveProject(file, target);
  },
  async run(context) {
    const { page, projectFile, fixtureDirectory } = context;
    const receiver = receiverFile(fixtureDirectory);
    const withAssets = path.join(fixtureDirectory, 'with-assets.vnsresource');
    const withoutAssets = path.join(fixtureDirectory, 'without-assets.vnsresource');
    const detachedExport = path.join(fixtureDirectory, 'detached.vnsresource');
    const donorBefore = await fs.readFile(projectFile), receiverBefore = await fs.readFile(receiver);
    const storedSource = await context.read(projectFile);
    const sourceGraphId = storedSource.blueprints.find(graph => graph.uiPageId === sourceIds.page)!.id;
    await context.setTheme('codexDark');
    await page.locator('[data-workspace-tab="assets"]').click();
    const browser = browserOf(page);

    await context.check('资源列表显示参数集卡片，搜索成员名称不产生单参数资源', async () => {
      await search(browser, sourceLabels.group);
      await expect(card(browser, 'parameterSet:' + sourceIds.group)).toBeVisible();
      await expect(browser.locator('[data-content-key^="variable:"]')).toHaveCount(0);
      await search(browser, sourceLabels.parameter);
      await expect(card(browser, 'variable:' + sourceIds.parameter)).toHaveCount(0);
      await expect(browser.locator('[data-content-key^="variable:"]')).toHaveCount(0);
    });

    await context.check('右键导出同一页面的带素材包和不带素材包，供方主文件不写入', async () => {
      await search(browser, sourceLabels.page);
      const selected = card(browser, 'ui-page:' + sourceIds.page);
      const full = await exportThroughMenu(context, page, selected, withAssets, true, '01-dark-export-with-media');
      const stripped = await exportThroughMenu(context, page, selected, withoutAssets, false, '02-dark-export-without-media');
      assert.deepEqual(full.assets.map(asset => asset.id), [sourceIds.asset]);
      assert.ok(full.dependencies.some(item => item.key === 'parameterSet:' + sourceIds.group));
      assert.deepEqual(full.data.body.blueprints?.map(graph => graph.id), [sourceGraphId]);
      assert.deepEqual(stripped.assets, []);
      assert.deepEqual(stripped.missingAssets.map(asset => asset.id), [sourceIds.asset]);
      assert.deepEqual(await fs.readFile(projectFile), donorBefore);
      await expect(stage(page)).toHaveAttribute('data-unsaved', 'false');
      context.evidence.packages = { withAssets: full.digest, withoutAssets: stripped.digest };
    });

    await context.check('切换收件作品，缺失素材必须选定映射，导入可一次撤销并重做', async () => {
      await chooseNextFile(context, 'open', '打开作品', receiver);
      await button(page, '打开工程').click();
      await expect(page.locator('.project-title')).toHaveAttribute('title', receiver);
      await page.locator('[data-workspace-tab="assets"]').click();
      await search(browser, sourceLabels.page);
      const pages = browser.locator('[data-content-key^="ui-page:"]');
      await expect(pages).toHaveCount(0);
      const dialog = await openImportPreview(context, page, withoutAssets);
      const mapping = dialog.getByRole('combobox', { name: `匹配素材 ${sourceLabels.asset}`, exact: true });
      await expect(mapping).toHaveValue('');
      await expect(button(dialog, '导入')).toBeDisabled();
      await context.capture('03-dark-import-needs-mapping');
      await mapping.selectOption(targetAssetId);
      await expect(button(dialog, '导入')).toBeEnabled();
      await button(dialog, '导入').click();
      await expect(dialog).toBeHidden();
      await expect(pages).toHaveCount(1);
      const importedKey = await pages.first().getAttribute('data-content-key');
      assert.ok(importedKey && importedKey !== 'ui-page:' + sourceIds.page);
      await expect(stage(page)).toHaveAttribute('data-unsaved', 'true');
      assert.deepEqual(await fs.readFile(receiver), receiverBefore);
      await button(page, '撤销').click();
      await expect(pages).toHaveCount(0);
      await expect(stage(page)).toHaveAttribute('data-unsaved', 'false');
      await button(page, '重做').click();
      await expect(card(browser, importedKey)).toBeVisible();
      await expect(stage(page)).toHaveAttribute('data-unsaved', 'true');
      const saved = await context.save();
      const result = verifyPage(saved, sourceLabels.page, targetAssetId, sourceGraphId);
      assert.equal(importedKey, 'ui-page:' + result.page);
      assert.equal(saved.variables.find(item => item.id === sourceIds.parameter)?.initial, 99);
      assert.deepEqual(saved.assets.map(item => item.id), [targetAssetId]);
      context.evidence.mappedImport = result;
    });

    await context.check('浅色独立资源窗口导入完整包、定位暂存图片并重导出页面', async () => {
      await context.setTheme('codexLight');
      await context.app.evaluate(({ shell }) => {
        const state = globalThis as typeof globalThis & { shareAcceptanceLocation?: string };
        shell.showItemInFolder = file => { state.shareAcceptanceLocation = file; };
      });
      const getLocation = () => context.app.evaluate(() => (globalThis as typeof globalThis & { shareAcceptanceLocation?: string }).shareAcceptanceLocation);
      const [detached] = await Promise.all([context.app.waitForEvent('window'), button(browser, '在独立资源窗口中打开（Ctrl+空格）').click()]);
      let detachedFailure: unknown;
      try {
        await expect(detached.getByRole('main', { name: '独立资源窗口', exact: true })).toBeVisible();
        assert.equal(new URL(detached.url()).hash, '#content-browser');
        await expect(detached.locator('html')).toHaveAttribute('data-editor-theme', 'codexLight');
        const independent = browserOf(detached);
        const dialog = await openImportPreview(context, detached, withAssets);
        await expect(dialog.locator('select')).toHaveCount(0);
        await context.capture('04-light-detached-import', detached);
        const media = independent.locator('[data-content-key^="asset:"]').filter({ hasText: sourceLabels.asset });
        const autosave = await holdImportedAutosave(context);
        try {
          await button(dialog, '导入').click();
          await expect(dialog).toBeHidden();
          await expect(stage(page)).toHaveAttribute('data-unsaved', 'true');
          await search(independent, sourceLabels.asset);
          await expect(media).toBeVisible();
          const thumbnail = media.locator('.content-thumbnail img');
          await expect.poll(() => thumbnail.evaluate((img: HTMLImageElement) => ({ complete: img.complete, width: img.naturalWidth, height: img.naturalHeight })))
            .toEqual({ complete: true, width: 8, height: 8 });
          const image = await thumbnail.evaluate(async (img: HTMLImageElement) => {
            const response = await fetch(img.currentSrc, { cache: 'no-store' });
            return { url: img.currentSrc, status: response.status, mime: response.headers.get('content-type'), bytes: Array.from(new Uint8Array(await response.arrayBuffer())), width: img.naturalWidth, height: img.naturalHeight };
          });
          assert.equal(new URL(image.url).protocol, 'studio-asset:');
          assert.equal(image.status, 200);
          assert.equal(image.mime, 'image/png');
          assert.deepEqual(Buffer.from(image.bytes), uiFixturePng());
          await expect.poll(() => autosave.evaluate(tap => tap.read().started)).toBeGreaterThan(0);
          await context.capture('04b-light-detached-media-before-autosave', detached);
          const held = await autosave.evaluate(tap => tap.read());
          assert.equal(held.completed, 0);
          context.evidence.previewBeforeAutosave = { status: image.status, mime: image.mime, width: image.width, height: image.height, sha256: sha256(Buffer.from(image.bytes)), autosave: held };
        } finally {
          try { await autosave.evaluate(tap => tap.restore()); }
          finally { await autosave.dispose(); }
        }
        await expect(media).toBeVisible();
        await media.click({ button: 'right' });
        await menu(independent, '在文件资源管理器中查看').click();
        await expect.poll(getLocation).toBeTruthy();
        const file = (await getLocation())!;
        assert.ok(path.isAbsolute(file) && file.includes(`${path.sep}shared-imports${path.sep}`));
        const local = path.relative(path.dirname(fixtureDirectory), file);
        assert.ok(local && !local.startsWith('..') && !path.isAbsolute(local));
        assert.deepEqual(await fs.readFile(file), uiFixturePng());
        await search(independent, sourceLabels.page + ' 2');
        const imported = independent.locator('[data-content-key^="ui-page:"]').filter({ has: detached.getByText(sourceLabels.page + ' 2', { exact: true }) });
        const reexported = await exportThroughMenu(context, detached, imported, detachedExport, true, '05-light-detached-reexport');
        assert.equal(reexported.items[0].name, sourceLabels.page + ' 2');
        assert.deepEqual(reexported.assets.map(asset => asset.name), [sourceLabels.asset]);
        context.evidence.detached = { digest: reexported.digest, stagedTextureSha256: sha256(await fs.readFile(file)) };
      } catch (error) {
        detachedFailure = error;
        context.evidence.detachedFailure = error instanceof Error ? error.stack : String(error);
        if (!detached.isClosed()) await context.capture('detached-failure', detached);
        throw error;
      } finally {
        if (!detached.isClosed()) {
          try { await Promise.all([detached.waitForEvent('close'), button(detached, '关闭独立资源窗口（Ctrl+空格）').click()]); }
          catch (error) {
            context.evidence.detachedCloseFailure = String(error);
            if (!detachedFailure) throw error;
          }
        }
      }
    });

    await context.check('显式保存、重开后整包素材位于作品目录，页面引用继续有效', async () => {
      const saved = await context.save();
      const asset = saved.assets.find(item => item.name === sourceLabels.asset);
      assert.ok(asset && asset.id !== sourceIds.asset && asset.id !== targetAssetId);
      assert.equal(asset.externalPath, undefined);
      assert.ok(!Object.keys(asset.externalFiles ?? {}).length);
      const file = path.resolve(path.dirname(receiver), asset.path);
      const relative = path.relative(path.dirname(receiver), file);
      assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
      assert.deepEqual(await fs.readFile(file), uiFixturePng());
      const result = verifyPage(saved, sourceLabels.page + ' 2', asset.id, sourceGraphId);
      await context.reopen({ file: receiver });
      const reopened = await context.read(receiver);
      assert.deepEqual(verifyPage(reopened, sourceLabels.page + ' 2', asset.id, sourceGraphId), result);
      assert.deepEqual(await fs.readFile(projectFile), donorBefore);
      const next = context.page;
      await next.locator('[data-workspace-tab="assets"]').click();
      const resources = browserOf(next);
      await search(resources, sourceLabels.asset);
      await expect(card(resources, 'asset:' + asset.id)).toBeVisible();
      await context.capture('06-light-reopened-media');
      context.evidence.savedImport = { ...result, assetId: asset.id, file: relative, sha256: sha256(await fs.readFile(file)) };
    });
  },
};

await runDesktopAcceptance({ artifactFolder: 'resource-sharing-2026-12-03', label: '资源分享和独立窗口', modules: { 'resource-sharing': acceptance } });
