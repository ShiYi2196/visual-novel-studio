import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { callablePins } from '../src/core/blueprint';
import { gamePresetCall } from '../src/core/game-presets';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { extensionManifestFile } from '../src/desktop/extension-library';
import { PROJECT_FILENAME } from '../src/desktop/project-store';
import { capabilityPackage, capabilityPackageId, capabilityProject } from '../tests/fixtures/extension-capabilities';
import { expectCandidate, install } from '../tests/helpers/extension-packages';
import { openEngineComponentMenu } from './lib/engine-component-menu-editor';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import type { DesktopAcceptanceContext, DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { assertPopoverItemsReachable } from './lib/popover-acceptance';
import { openStoryMode } from './lib/story-workspace';

const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const toggle = (extension: Page) => extension.getByRole('checkbox', { name: '在添加菜单中显示', exact: true });
const card = (extension: Page) => extension.locator(`[data-extension-id="${capabilityPackageId}"]`);
const addStory = (page: Page) => page.getByRole('combobox', { name: '添加剧情节点', exact: true });
const packageDirectory = (directory: string) => path.join(directory, 'harbor-tools');

async function openExtensions(context: DesktopAcceptanceContext, installed = true) {
  const opened = context.app.waitForEvent('window');
  await button(context.page, '扩展').click();
  const extension = await opened;
  await extension.waitForURL('**#extensions');
  if (installed) {
    await button(extension, '本项目使用').click();
    await extension.getByRole('searchbox', { name: '搜索扩展' }).fill('港口 货舱容量');
    await card(extension).click();
    await expect(toggle(extension)).toBeVisible();
  }
  return extension;
}

async function closeExtensions(context: DesktopAcceptanceContext, extension: Page) {
  await Promise.all([extension.waitForEvent('close'), button(extension, '关闭扩展').click()]);
  await context.page.bringToFront();
}

async function openNodePicker(page: Page) {
  await page.locator('[data-workspace-tab="blueprint"]').click();
  const resource = page.getByLabel('蓝图资源', { exact: true });
  await resource.selectOption('graph:local_flow');
  await expect(resource).toHaveValue('graph:local_flow');
  await expect(page.locator('.react-flow__node[data-id="local_start"]')).toBeVisible();
  await button(page, '添加节点').click();
  const picker = page.getByRole('dialog', { name: '添加蓝图节点', exact: true });
  const search = picker.getByLabel('搜索要添加的节点', { exact: true });
  await expect(search).toBeFocused();
  await search.fill(capabilityPackageId);
  return { picker, search };
}

async function checkPageMenu(page: Page, pageId: string, shown: boolean) {
  await button(page, '添加页面').click();
  const menu = page.getByRole('dialog', { name: '添加页面', exact: true });
  await expect(menu).toBeVisible();
  await menu.getByLabel('搜索编辑页', { exact: true }).fill('港口 码头寻物');
  await expect(menu.locator(`[data-editor-page="editor-page:${pageId}"]`)).toHaveCount(shown ? 1 : 0);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
}

const authoring: DesktopAcceptanceModule = {
  fixture: ({ name }) => capabilityProject(name),
  async prepare({ fixtureDirectory }) {
    const source = capabilityPackage(), directory = packageDirectory(fixtureDirectory);
    await fs.mkdir(directory);
    await fs.writeFile(path.join(directory, PROJECT_FILENAME), JSON.stringify(source.project), { flag: 'wx' });
    await fs.writeFile(path.join(directory, extensionManifestFile), JSON.stringify(source.manifest), { flag: 'wx' });
  },
  async run(context) {
    await context.check('从隔离目录安装声明式扩展，核对实际接口和组件属性', async () => {
      await openStoryMode(context.page, 'script');
      const extension = await openExtensions(context, false);
      const manifest = path.join(packageDirectory(context.fixtureDirectory), extensionManifestFile);
      await context.app.evaluate(({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
      }, manifest);
      await button(extension, '选择本地扩展…').click();
      await card(extension).click();
      await button(extension, '添加到项目').click();
      await button(extension, '确认添加').click();
      await expect(toggle(extension)).toBeChecked();
      const catalog = extension.getByRole('region', { name: '已安装扩展能力' });
      await expect(catalog).toContainText('蓝图节点 2 项');
      await expect(catalog).toContainText('对象组件 1 项');
      await expect(catalog).toContainText('玩法预设 1 项');
      await expect(catalog).toContainText('编辑页 1 项');
      await context.capture('01-catalog-dark', extension);
      const details = extension.getByRole('region', { name: '扩展详情', exact: true });
      await openExtensionDisclosure(details, '内容与单项操作');
      const signal = details.locator('[data-extension-resource="signal"]');
      await signal.locator('summary').click();
      await expect(signal.getByText('输入 · 航标强度', { exact: true })).toBeVisible();
      await expect(signal.getByText('输出 · 接收强度', { exact: true })).toBeVisible();
      await expect(details.locator('[data-extension-resource="internal"]')).toContainText('随附依赖');
      const component = details.locator('[data-extension-resource="counter"]');
      await component.getByText('组件参数与属性', { exact: true }).click();
      const capacity = component.locator('dl');
      await expect(capacity).toContainText('货舱容量');
      await expect(capacity).toContainText('最大 20');
      await expect(capacity).toContainText('默认 4');
      await capacity.scrollIntoViewIfNeeded();
      await expect(capacity).toBeInViewport();
      await context.capture('02-interfaces-dark', extension);
      await closeExtensions(context, extension);
      await context.save();
    });

    const saved = await context.read();
    const source = saved.extensions?.installed.find(record => record.id === capabilityPackageId);
    assert.ok(source);
    const ids = source.idMap;
    assert.notEqual(ids.signal, 'signal');
    context.evidence.projectIds = { signal: ids.signal, counter: ids.counter, template: ids.harbor_template, page: ids.harbor_editor };
    const storyOption = () => addStory(context.page).locator(`option[value="preset:${ids.harbor_template}"]`);
    await context.check('扩展窗隐藏新增入口，主窗实时同步，重开后保留本机选择', async () => {
      await expect(storyOption()).toHaveText('码头寻物 · 港口工具包');
      await checkPageMenu(context.page, ids.harbor_editor, true);
      const extension = await openExtensions(context);
      await toggle(extension).uncheck();
      await expect(storyOption()).toHaveCount(0);
      await expect(extension.locator('[data-extension-capability="node"]')).toHaveText(['已隐藏新增入口', '已隐藏新增入口']);
      await closeExtensions(context, extension);
      await checkPageMenu(context.page, ids.harbor_editor, false);
      await expect(context.page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
      await context.reopen();
      await openStoryMode(context.page, 'script');
      await expect(addStory(context.page)).toBeVisible();
      await expect(storyOption()).toHaveCount(0);
      const { picker, search } = await openNodePicker(context.page);
      await expect(picker.locator('[data-node-picker-item]')).toHaveCount(0);
      await search.press('Escape');
      await context.design('local_page');
      await context.selectObject('local_host');
      const component = await openEngineComponentMenu(context.page, 'local_host');
      await component.search.fill('货舱容量');
      await expect(component.menu.locator('[data-ui-add-option]')).toHaveCount(0);
      await component.search.press('Escape');
      assert.deepEqual(await context.read(), saved);
    });
    await context.check('恢复显示后从已有节点选择器按来源与输出引脚搜索，保存真实调用节点', async () => {
      await context.setTheme('codexLight');
      const extension = await openExtensions(context);
      await expect(toggle(extension)).not.toBeChecked();
      await toggle(extension).check();
      await context.capture('03-catalog-light', extension);
      await closeExtensions(context, extension);
      const { picker, search } = await openNodePicker(context.page);
      const signal = picker.locator(`[data-node-picker-item="${ids.signal}"]`);
      const macro = picker.locator(`[data-node-picker-item="${ids.reset}"]`);
      await expect(picker.locator('[data-node-picker-item]')).toHaveCount(2);
      await assertPopoverItemsReachable(picker, [signal, macro]);
      await expect(signal).toContainText('港口工具包');
      await search.fill('接收强度');
      await expect(picker.locator('[data-node-picker-item]')).toHaveCount(1);
      await context.capture('04-node-picker-light');
      await signal.click();
      await expect(picker).toBeHidden();
      const project = await context.save();
      const target = project.blueprints.find(item => item.id === ids.signal);
      const call = project.blueprints.find(item => item.id === 'local_flow')?.nodes.find(node => node.type === 'callFunction');
      assert.ok(target && call);
      assert.equal(call.properties.graphId, ids.signal);
      assert.deepEqual(call.pins, callablePins(target));
      await expect(context.page.locator(`.react-flow__node[data-id="${call.id}"]`)).toBeVisible();
      await context.capture('05-call-light');
    });
    await context.check('按字段搜索组件、挂载、修改实例值并从保存工程读取生效的私有状态', async () => {
      await context.design('local_page');
      await context.selectObject('local_host');
      const { cards, menu, search } = await openEngineComponentMenu(context.page, 'local_host');
      await search.fill('货舱容量');
      const installed = menu.locator(`[data-ui-add-option="definition:${ids.counter}"]`);
      await expect(installed).toContainText('港口工具包');
      await assertPopoverItemsReachable(menu, [installed]);
      await context.capture('06-component-menu-light');
      await installed.click();
      await expect(menu).toBeHidden();
      const value = cards.getByLabel('货舱容量 值', { exact: true });
      await expect(value).toHaveValue('4');
      await value.fill('12');
      await value.press('Tab');
      await expect(value).toHaveValue('12');
      await value.scrollIntoViewIfNeeded();
      await expect(value).toBeInViewport();
      await context.capture('07-component-field-light');
      const project = await context.save();
      const page = project.ui.customPages.find(item => item.id === 'local_page')!;
      const instance = page.components.find(item => item.id === 'local_host')?.scriptBehaviors?.find(item => item.graphId === ids.counter);
      assert.deepEqual(instance?.inputs.capacity, { source: 'constant', value: 12 });
      const result = previewUiLogic(project, page.components, page.id, {}, [], { timed: true });
      assert.equal(result.incomplete, false);
      assert.equal(Object.values(result.componentRuntime.instances).find(item => item.identity.hostId === 'local_host')?.state.remaining, 12);
    });
    await context.check('插入扩展模板，隐藏入口后原调用、组件和蓝图仍保留', async () => {
      await openStoryMode(context.page, 'script');
      const passage = saved.nodes.find(node => node.kind === 'passage')!;
      await context.page.locator(`#node-${passage.id} .dialogue-input`).first().click();
      await expect(storyOption()).toHaveCount(1);
      await addStory(context.page).selectOption('preset:' + ids.harbor_template);
      const current = context.page.getByLabel('调用玩法预设', { exact: true });
      await expect(current).toHaveValue(ids.harbor_template);
      const project = await context.save();
      const call = project.nodes.find(node => node.kind === 'minigame');
      assert.ok(call?.kind === 'minigame' && call.presetId === ids.harbor_template);
      assert.equal(gamePresetCall(project, call).pageId, ids.harbor_scene);
      const extension = await openExtensions(context);
      await toggle(extension).uncheck();
      await expect(storyOption()).toHaveCount(0);
      await expect(current).toHaveValue(ids.harbor_template);
      await openExtensionDisclosure(extension.getByRole('dialog', { name: '扩展', exact: true }), '管理已添加的内容');
      await button(extension, '移除扩展').click();
      await expect(button(extension, '确认移除')).toBeDisabled();
      await context.capture('08-protected-reference', extension);
      await button(extension, '返回详情').click();
      await closeExtensions(context, extension);
      await context.reopen();
      assert.deepEqual(await context.read(), project);
      await context.design('local_page');
      await context.selectObject('local_host');
      await expect(context.page.getByLabel('货舱容量 值', { exact: true })).toHaveValue('12');
    });
  },
};

const removal: DesktopAcceptanceModule = {
  fixture: ({ name }) => expectCandidate(install(capabilityProject(name), capabilityPackage())),
  async run(context) {
    const project = await context.read();
    const ids = project.extensions!.installed[0].idMap;
    await context.check('移除无人引用的扩展后所有新增入口消失，撤销恢复原标识，重做后保存重开', async () => {
      await openStoryMode(context.page, 'script');
      const option = addStory(context.page).locator(`option[value="preset:${ids.harbor_template}"]`);
      await expect(option).toHaveCount(1);
      const extension = await openExtensions(context);
      await openExtensionDisclosure(extension.getByRole('dialog', { name: '扩展', exact: true }), '管理已添加的内容');
      await button(extension, '移除扩展').click();
      await expect(button(extension, '确认移除')).toBeEnabled();
      await context.capture('01-remove', extension);
      await button(extension, '确认移除').click();
      await expect(button(extension, '确认移除')).toBeHidden();
      await closeExtensions(context, extension);
      await expect(option).toHaveCount(0);
      await button(context.page, '撤销').click();
      await expect(option).toHaveCount(1);
      await button(context.page, '重做').click();
      await expect(option).toHaveCount(0);
      const removed = await context.save();
      assert.deepEqual(removed.extensions?.installed ?? [], []);
      assert.deepEqual(removed.blueprints.map(graph => graph.id), ['local_flow']);
      assert.deepEqual(removed.gamePresets ?? [], []);
      assert.deepEqual(removed.editorPages ?? [], []);
      await context.reopen();
      await checkPageMenu(context.page, ids.harbor_editor, false);
      const { picker, search } = await openNodePicker(context.page);
      await expect(picker.locator('[data-node-picker-item]')).toHaveCount(0);
      await context.capture('02-removed-picker');
      await search.press('Escape');
      await context.design('local_page');
      await context.selectObject('local_host');
      const components = await openEngineComponentMenu(context.page, 'local_host');
      await expect(components.menu.locator(`[data-ui-add-option="definition:${ids.counter}"]`)).toHaveCount(0);
      await components.search.press('Escape');
    });
  },
};

await runDesktopAcceptance({ label: '扩展能力目录', artifactFolder: 'extension-capabilities', modules: { authoring, removal } });
