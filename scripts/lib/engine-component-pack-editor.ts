import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import type { ExtensionMetadata, ExtensionSelection } from '../../src/core/extension-authoring';
import { componentCapabilityLabels } from '../../src/core/extensions';
import { packageContents, type ExtensionSource } from '../../src/core/extension-package';
import { createProject, type Project } from '../../src/core/model';
import { componentV2ProjectFormat } from '../../src/core/project-format';
import { projectContent } from '../../src/core/content-browser';
import { addProjectGraphs } from '../../src/core/project-resources';
import { exportExtension } from '../../src/desktop/extension-export';
import { extensionManifestFile, readExtensionFolder } from '../../src/desktop/extension-library';
import { saveProject } from '../../src/desktop/project-store';
import { openEngineComponentMenu } from './engine-component-menu-editor';

export const engineComponentPackMetadata: ExtensionMetadata = {
  id: 'verification.engine-component-pack', name: '组件扩展独立分类验收', version: '1.0.0',
  author: '本机验收', license: '仅本机隔离验收', description: '包含一个声明并实际调用辅助蓝图的可移植组件。',
};
export const engineComponentPackIds = { component: 'pack_timer', helper: 'pack_helper' } as const;
export const engineComponentPackNames = { component: '可移植计时组件', helper: '组件能力辅助流程' } as const;

export interface EngineComponentPackEditorFixture {
  directory: string;
  manifestFile: string;
  source: ExtensionSource;
  selection: ExtensionSelection;
  componentId: string;
  componentName: string;
  helperName: string;
}

function componentPackAuthor(): Project {
  const project = createProject('组件扩展隔离制作工程');
  project.id = 'qa_engine_component_pack_author';
  project.schemaVersion = componentV2ProjectFormat;

  const helper = createBlueprintGraph('function', engineComponentPackNames.helper);
  helper.id = engineComponentPackIds.helper;
  const helperReturn = blueprintNodeDefaults('return', 1);
  helper.nodes.push(helperReturn);
  assert.equal(connectBlueprintPins(helper, helper.nodes[0].id, 'exec', helperReturn.id, 'exec_in'), undefined);
  addProjectGraphs(project, helper);

  const component = createBlueprintGraph('function', engineComponentPackNames.component);
  component.id = engineComponentPackIds.component;
  const entry = component.nodes[0];
  const call = blueprintNodeDefaults('callFunction', 1);
  call.properties.graphId = helper.id;
  component.nodes.push(call);
  addProjectGraphs(project, component);
  synchronizeBlueprintNodeValuePins(project, component, call);
  assert.equal(connectBlueprintPins(component, entry.id, 'exec', call.id, 'exec_in'), undefined);
  component.componentDefinition = {
    version: 2,
    fields: {},
    events: [{ id: 'shown', event: 'show', entryNodeId: entry.id }],
    capabilities: { functions: [helper.id] },
  };
  synchronizeBlueprintSignatures(project);
  return project;
}

export async function createEngineComponentPackEditorFixture(root: string, output: string): Promise<EngineComponentPackEditorFixture> {
  const relativeOutput = path.relative(path.resolve(root), path.resolve(output));
  assert.ok(relativeOutput && relativeOutput !== '..' && !relativeOutput.startsWith(`..${path.sep}`) && !path.isAbsolute(relativeOutput), '扩展验收包必须写在仓库内的本轮隔离证据目录。');
  const directory = path.join(output, 'component-package'), authorDirectory = path.join(directory, 'author'), packageParent = path.join(directory, 'packages');
  await Promise.all([fs.mkdir(authorDirectory, { recursive: true }), fs.mkdir(packageParent, { recursive: true })]);
  const author = componentPackAuthor(), authorFile = path.join(authorDirectory, 'project.vns.json');
  const saved = (await saveProject(authorFile, author)).project;
  const selection: ExtensionSelection = { pages: [], blueprints: [], components: [engineComponentPackIds.component] };
  const packageDirectory = await exportExtension(saved, authorDirectory, packageParent, selection, engineComponentPackMetadata);
  const source = await readExtensionFolder(packageDirectory);
  const contents = packageContents(source);
  assert.deepEqual(contents.problems, [], contents.problems.join('\n'));
  assert.deepEqual(source.manifest.provides.map(resource => resource.kind), ['component']);
  const component = contents.resources.find(resource => resource.kind === 'blueprint' && resource.id === engineComponentPackIds.component);
  assert.ok(component?.kind === 'blueprint' && component.graph.componentDefinition?.version === 2);
  const calls = component.graph.nodes.filter(node => node.type === 'callFunction').map(node => String(node.properties.graphId ?? ''));
  assert.deepEqual(calls, component.graph.componentDefinition.capabilities?.functions);
  assert.ok(source.project.blueprints.some(graph => graph.id === engineComponentPackIds.helper), '作为组件能力实际调用的辅助蓝图必须随扩展打包。');
  assert.equal(source.project.schemaVersion, componentV2ProjectFormat);
  return {
    directory: packageDirectory,
    manifestFile: path.join(packageDirectory, extensionManifestFile),
    source,
    selection,
    componentId: engineComponentPackIds.component,
    componentName: engineComponentPackNames.component,
    helperName: engineComponentPackNames.helper,
  };
}

async function pickPackagePath(app: ElectronApplication, title: string, file: string) {
  await app.evaluate(({ dialog }, choice) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async (...args: unknown[]) => {
      dialog.showOpenDialog = original;
      const options = args.at(-1) as { title?: string } | undefined;
      if (options?.title !== choice.title) throw new Error(`非预期文件对话框：${options?.title ?? ''}`);
      return { canceled: false, filePaths: [choice.file] };
    };
  }, { title, file: path.resolve(file) });
}

export function selectEngineComponentPackManifest(app: ElectronApplication, manifestFile: string) {
  return pickPackagePath(app, '选择扩展清单', manifestFile);
}

export function assertEngineComponentPackInstalled(project: Project, fixture: EngineComponentPackEditorFixture) {
  const installed = project.extensions?.installed.find(record => record.id === fixture.source.manifest.id);
  assert.ok(installed, '通过扩展窗口安装的组件包必须进入当前作品。');
  const managed = installed.resources.find(resource => resource.kind === 'blueprint' && resource.id === fixture.componentId);
  assert.ok(managed?.kind === 'blueprint' && managed.baseline.componentDefinition?.version === 2, '安装清单必须仍以原图资源承载组件定义。');
  const component = project.blueprints.find(graph => graph.id === managed.projectId);
  assert.ok(component, '安装后可调用的组件图必须进入作品蓝图集合。');
  assert.equal(component.name, fixture.componentName);
  const definition = component.componentDefinition;
  if (definition?.version !== 2) throw new Error('安装后的组件必须保留第二版定义。');
  const key = `blueprint:${component.id}`;
  const item = projectContent(project).find(resource => resource.key === key);
  assert.equal(item?.kind, 'component', '资源管理器按 componentDefinition 展示组件，且保留 blueprint 图键。');
  const functionIds = definition.capabilities?.functions ?? [];
  const callIds = component.nodes.filter(node => node.type === 'callFunction').map(node => String(node.properties.graphId ?? ''));
  assert.ok(functionIds.length > 0);
  assert.deepEqual(callIds, functionIds, '组件图的实际函数调用必须符合已声明能力。');
  for (const id of functionIds) assert.ok(project.blueprints.some(graph => graph.id === id), `已声明并调用的辅助蓝图 ${id} 必须一并安装。`);
  assert.ok(componentCapabilityLabels(component, project.blueprints).includes(`调用蓝图“${fixture.helperName}”`));
  return { installed, component, item };
}

interface EngineComponentPackEditorCheck {
  app: ElectronApplication;
  fixture: EngineComponentPackEditorFixture;
  objectId: string;
  save: () => Promise<Project>;
  design: () => Promise<void>;
  select: (id: string) => Promise<void>;
  capture: (name: string, target: Page) => Promise<void>;
}

export async function checkEngineComponentPack(page: Page, { app, fixture, objectId, save, design, select, capture }: EngineComponentPackEditorCheck) {
  const original = await save(), manifest = fixture.source.manifest;
  assert.notEqual(original.id, fixture.source.project.id, '必须把组件包安装到另一部隔离作品。');
  assert.ok(!original.extensions?.installed.some(item => item.id === manifest.id));
  const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
  const opened = app.waitForEvent('window');
  await button(page, '扩展').click();
  const extension = await opened;
  extension.setDefaultTimeout(15_000);
  await extension.waitForURL('**#extensions');
  const manager = extension.getByRole('dialog', { name: '扩展', exact: true });
  const detail = manager.getByRole('region', { name: '扩展详情', exact: true });
  const review = manager.getByRole('region', { name: '影响预览', exact: true });
  const filters = manager.getByRole('group', { name: '扩展内容类型', exact: true });
  const card = manager.locator(`[data-extension-id="${manifest.id}"]`);
  await expect(manager).toBeVisible();

  await selectEngineComponentPackManifest(app, fixture.manifestFile);
  await button(manager, '选择本地扩展…').click();
  await expect(card).toBeVisible();
  await button(filters, '组件').click();
  await expect(card).toBeVisible();
  await expect(card.locator('.extension-card-kinds')).toHaveText('组件 1');
  await capture('component-pack-catalog', extension);
  await button(filters, '蓝图').click();
  await expect(card).toHaveCount(0);
  await button(filters, '组件').click();
  await card.click();

  await expect(detail.getByRole('heading', { name: manifest.name, exact: true })).toBeVisible();
  await expect(detail.locator(`[data-extension-resource="${fixture.componentId}"] .extension-resource-info > span`).first()).toHaveText('组件');
  await button(detail, '添加到项目').click();
  await expect(review).toBeVisible();
  await capture('component-pack-impact-preview', extension);
  assert.equal(await review.locator('.extension-problems').count(), 0, await review.innerText());
  await expect(button(review, '确认添加')).toBeEnabled();
  await expect(review.locator('.extension-impact-list')).toContainText(`组件“${fixture.componentName}”声明的能力：调用蓝图“${fixture.helperName}”`);
  await expect(review.locator('.extension-impact-list')).toContainText('不会自动将组件挂载');
  const sourceDetails = review.locator(`[data-extension-component-preview="${fixture.componentId}"]`);
  await expect(sourceDetails).toBeVisible();
  await expect(sourceDetails).toContainText(`声明能力：调用蓝图“${fixture.helperName}”`);
  await expect(sourceDetails).not.toContainText(engineComponentPackIds.helper);
  await sourceDetails.scrollIntoViewIfNeeded();
  await capture('component-pack-capability', extension);
  await button(review, '确认添加').click();
  await expect(review).toBeHidden();
  await expect(manager.locator('.extension-feedback').getByRole('status')).toContainText(/可撤销.*尚未保存/);
  await page.bringToFront();
  const saved = await save(), { component, installed } = assertEngineComponentPackInstalled(saved, fixture);
  assert.equal(saved.id, original.id);
  assert.deepEqual(saved.nodes, original.nodes);
  assert.deepEqual(saved.ui, original.ui, '安装组件包不自动改变界面或挂载组件。');

  await extension.bringToFront();
  await button(manager, '本项目使用').click();
  await button(filters, '组件').click();
  await expect(card).toBeVisible();
  await card.click();
  await expect(detail.locator(`[data-extension-resource="${fixture.componentId}"] .extension-resource-info > span`).first()).toHaveText('组件');
  await expect(detail.locator('[data-extension-component-preview]')).toContainText('蓝图实现');
  const helper = installed.resources.find(resource => resource.kind === 'blueprint' && resource.id === engineComponentPackIds.helper);
  assert.ok(helper?.kind === 'blueprint');
  assert.notEqual(helper.projectId, engineComponentPackIds.helper);
  const installedDetails = detail.locator(`[data-extension-component-preview="${component.id}"]`);
  await expect(installedDetails).toBeVisible();
  await expect(installedDetails).toContainText(`声明能力：调用蓝图“${fixture.helperName}”`);
  await expect(installedDetails).not.toContainText(engineComponentPackIds.helper);
  await expect(installedDetails).not.toContainText(helper.projectId);
  await installedDetails.scrollIntoViewIfNeeded();
  await capture('component-pack-installed-capability', extension);
  await button(manager, '制作扩展…').click();
  const author = extension.getByRole('dialog', { name: '制作扩展', exact: true });
  const components = author.locator('[role="group"][aria-label="要分享的组件"]');
  const blueprints = author.locator('[role="group"][aria-label="要分享的蓝图"]');
  await expect(components.getByRole('checkbox', { name: new RegExp(fixture.componentName) })).toBeVisible();
  await expect(blueprints.getByRole('checkbox', { name: fixture.componentName, exact: true })).toHaveCount(0);
  await expect(blueprints.getByRole('checkbox', { name: fixture.helperName, exact: true })).toBeVisible();
  await capture('component-pack-authoring-categories', extension);
  await components.getByRole('checkbox', { name: new RegExp(fixture.componentName) }).check();
  await author.getByLabel('扩展名称', { exact: true }).fill('验收用组件重导出');
  await author.getByLabel('作者', { exact: true }).fill('隔离验收');
  await author.getByLabel('许可', { exact: true }).fill('仅用于本次本机隔离验收');
  await author.locator('.extension-author-advanced > summary').click();
  const repackId = `${manifest.id}-reshared`;
  await author.getByLabel('扩展编号', { exact: true }).fill(repackId);
  await button(author, '检查内容').click();
  const authorReview = author.getByRole('region', { name: '导出预览', exact: true });
  await expect(authorReview).toContainText('包含 1 个组件和 1 张蓝图');
  await pickPackagePath(app, '选择扩展保存位置', path.dirname(fixture.directory));
  await button(authorReview, '选择文件夹并保存').click();
  await expect(author.getByRole('heading', { name: '扩展已保存', exact: true })).toBeVisible();
  await button(author, '完成').click();
  const repacked = await readExtensionFolder(path.join(path.dirname(fixture.directory), `${repackId}-1.0.0`));
  assert.deepEqual(repacked.manifest.provides.map(item => [item.kind, item.name]), [['component', fixture.componentName]]);
  assert.ok(repacked.project.blueprints.some(graph => graph.name === fixture.helperName));
  assert.deepEqual(packageContents(repacked).problems, []);
  await button(manager, '关闭扩展').click();

  await page.bringToFront();
  await page.locator('[data-workspace-tab="assets"]').click();
  const browser = page.locator('.content-workspace[aria-label="资源管理器"]');
  await browser.locator(`[data-content-package-id="${manifest.id}"]`).click();
  await browser.getByLabel('资源显示范围', { exact: true }).selectOption('all');
  await browser.getByLabel('搜索资源和蓝图', { exact: true }).fill(fixture.componentName);
  const tile = browser.locator(`[data-content-key="blueprint:${component.id}"]`);
  const typeToggle = button(browser, '类型筛选');
  await typeToggle.click();
  const types = browser.getByRole('group', { name: '资源类型筛选（可多选）', exact: true });
  await types.getByRole('checkbox', { name: '筛选组件', exact: true }).check();
  await expect(tile).toHaveClass(/\bcomponent\b/);
  await expect(tile).toHaveAttribute('data-content-from-package', 'true');
  await capture('component-pack-resource-classification', page);
  await types.getByRole('checkbox', { name: '筛选蓝图', exact: true }).check();
  await types.getByRole('checkbox', { name: '筛选组件', exact: true }).uncheck();
  await expect(tile).toHaveCount(0);
  await types.getByRole('checkbox', { name: '筛选蓝图', exact: true }).uncheck();
  await typeToggle.click();
  await expect(tile).toBeVisible();
  await tile.dblclick();
  await expect(page.getByLabel('蓝图资源', { exact: true })).toHaveValue(`graph:${component.id}`);
  await capture('component-pack-opened-from-resources', page);

  await design();
  await select(objectId);
  const { cards, menu, search } = await openEngineComponentMenu(page, objectId);
  await search.fill(fixture.componentName);
  const mount = button(menu.locator('[data-ui-add-group="extension"]'), `添加自定义组件：${fixture.componentName}`);
  await expect(mount).toHaveAttribute('data-ui-add-option', `definition:${component.id}`);
  await expect(mount).toContainText(manifest.name);
  await mount.click();
  await expect(menu).toBeHidden();
  const afterMount = await save();
  const owner = afterMount.ui.components.find(item => item.id === objectId);
  assert.ok(owner?.objectRoot);
  const attached = owner.scriptBehaviors?.find(behavior => behavior.graphId === component.id);
  assert.ok(attached?.definition && attached.version === 2);
  const instance = cards.locator(`[data-ui-behavior-instance="${attached.id}"]`);
  await expect(instance).toBeVisible();
  await instance.scrollIntoViewIfNeeded();
  await capture('component-pack-mounted', page);
  const definition = component.componentDefinition;
  return { id: installed.id, version: installed.version, componentId: component.id, declaredFunctions: definition?.version === 2 ? definition.capabilities?.functions : undefined, repackId };
}
