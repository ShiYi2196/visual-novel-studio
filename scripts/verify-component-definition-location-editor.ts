import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { planExtension } from '../src/core/extensions';
import { addGameRuntimeUiObject } from '../src/core/game-runtime-ui';
import { readOfficialBasePackage } from '../src/desktop/official-base-package';
import { addUiScriptBehavior } from '../src/renderer/ui-behavior-authoring';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { assertPopoverItemsReachable } from './lib/popover-acceptance';

const repository = process.cwd();
const { source } = await readOfficialBasePackage(path.join(repository, 'resources'));
const browser = (page: Page) => page.locator('.content-browser:visible');
const button = (page: Page, name: string) => name.endsWith('组件操作') ? page.locator(`summary[aria-label="${name}"]`) : page.getByRole('button', { name, exact: true });
const componentMenu = (page: Page, name: string) => page.getByRole('menu', { name: `${name}组件操作`, exact: true });
const localScriptId = 'studio_click_counter', localBlueprintId = 'qa_component_blueprint';
let scriptOwnerId = '', graphOwnerId = '', extensionOwnerId = '', memberOwnerId = '', missingOwnerId = '', runtimeOwnerId = '', extensionGraphId = '';

await runDesktopAcceptance({ artifactFolder: 'component-definition-location-2026-12-05', label: '组件定义定位', modules: {
  location: {
    fixture: ({ name }) => {
      let project = createProject(name);
      const script = structuredClone(source.project.blueprints.find(graph => graph.id === localScriptId)!);
      script.name = '本地计数';
      const graph = createBlueprintGraph('function', '本地联动'); graph.id = localBlueprintId;
      graph.componentDefinition = { version: 2, events: [{ id: 'started', event: 'show', entryNodeId: graph.nodes[0].id }], fields: {} };
      project.blueprints.push(script, graph);
      const plan = planExtension(project, { kind: 'install', packageId: source.manifest.id }, source);
      assert.deepEqual(plan.problems, []); assert.ok(plan.candidate); project = plan.candidate;
      const installed = project.extensions!.installed.find(entry => entry.id === 'studio.base')!;
      extensionGraphId = installed.resources.find(resource => resource.kind === 'blueprint' && resource.id === localScriptId)!.projectId;
      assert.notEqual(extensionGraphId, localScriptId);
      const scriptOwner = insertUiObject(project, 'ui:main', undefined, { name: '本地脚本对象' }); scriptOwnerId = scriptOwner.id;
      const scriptText = addUiObjectComponent(project, 'ui:main', scriptOwnerId, 'text', { name: '计数文字', text: '0' });
      addUiObjectComponent(project, 'ui:main', scriptOwnerId, 'button');
      const mount = addUiScriptBehavior(project, 'ui:main', scriptOwnerId, localScriptId);
      scriptOwner.scriptBehaviors!.find(item => item.id === mount)!.inputs.target = { source: 'component', componentId: scriptText.id };
      scriptOwner.editor = { locked: true };
      const graphOwner = insertUiObject(project, 'ui:main', undefined, { name: '本地蓝图对象' }); graphOwnerId = graphOwner.id;
      addUiScriptBehavior(project, 'ui:main', graphOwnerId, localBlueprintId);
      const extensionOwner = insertUiObject(project, 'ui:main', undefined, { name: '扩展对象' }); extensionOwnerId = extensionOwner.id;
      const extensionText = addUiObjectComponent(project, 'ui:main', extensionOwnerId, 'text', { text: '0' });
      addUiObjectComponent(project, 'ui:main', extensionOwnerId, 'button');
      const extensionMount = addUiScriptBehavior(project, 'ui:main', extensionOwnerId, extensionGraphId);
      extensionOwner.scriptBehaviors!.find(item => item.id === extensionMount)!.inputs.target = { source: 'component', componentId: extensionText.id };
      const memberOwner = insertUiObject(project, 'ui:main', undefined, { name: '成员脚本对象' }); memberOwnerId = memberOwner.id;
      const member = addUiObjectComponent(project, 'ui:main', memberOwnerId, 'image', { name: '图片' });
      addUiScriptBehavior(project, 'ui:main', member.id, localBlueprintId);
      const missing = insertUiObject(project, 'ui:main', undefined, { name: '缺失定义对象' }); missingOwnerId = missing.id;
      missing.scriptBehaviors = [{ id: 'qa_missing_mount', name: '失效组件', definition: true, version: 2, graphId: 'qa_deleted_graph', event: 'show', inputs: {} }];
      const runtime = addGameRuntimeUiObject(project, '常驻服务'); runtimeOwnerId = runtime.root.id;
      runtime.object.components.push({ id: 'qa_runtime_mount', behavior: { id: 'qa_runtime_mount', graphId: localBlueprintId, definition: true, version: 2, event: 'show', inputs: {} } });
      project.contentBrowser = { folders: [{ id: 'qa_logic', name: '我的组件' }, { id: 'qa_nested', name: '运行逻辑', parentId: 'qa_logic' }], assignments: { ['blueprint:' + localScriptId]: 'qa_nested', ['blueprint:' + localBlueprintId]: 'qa_logic' }, favorites: [] };
      synchronizeBlueprintSignatures(project);
      return project;
    },
    async prepare({ fixtureDirectory }) {
      const target = path.join(path.dirname(fixtureDirectory), 'content/extensions/studio.base-1.0.0');
      await fs.mkdir(target);
      for (const file of ['extension.vns.json', 'project.vns.json', 'README.md']) await fs.copyFile(path.join(repository, 'resources/extensions/studio.base-1.0.0', file), path.join(target, file));
    },
    async run(context) {
      let page = context.page;
      const initial = await context.save();
      const located = async (id: string) => {
        await expect(page.locator('[data-workspace-tab="assets"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(browser(page).locator(`[data-content-key="blueprint:${id}"]`)).toHaveAttribute('aria-pressed', 'true');
        await expect(browser(page).getByRole('textbox', { name: '搜索资源和蓝图' })).toHaveValue('');
        await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
      };
      await context.check('锁定对象仍可在更多菜单定位实际脚本副本，打开嵌套文件夹且不跳到同ID内置原件', async () => {
        await context.design('main'); await context.selectObject(scriptOwnerId);
        await button(page, '本地计数组件操作').click();
        const menu = componentMenu(page, '本地计数');
        const action = menu.getByRole('menuitem', { name: '定位组件脚本' });
        await expect(action).toBeEnabled(); await assertPopoverItemsReachable(menu, [action]);
        await context.capture('01-script-more-menu'); await action.click(); await located(localScriptId);
        await expect(browser(page).locator('.content-breadcrumb')).toContainText('运行逻辑');
        await context.capture('02-project-script-location');
        await browser(page).locator(`[data-content-key="blueprint:${localScriptId}"]`).dblclick();
        await expect(page.getByRole('textbox', { name: '脚本源码' })).toBeVisible();
      });
      await context.check('清除旧搜索和类型筛选后定位蓝图，返回界面保留对象和未修改状态', async () => {
        await page.locator('[data-workspace-tab="assets"]').click();
        await browser(page).getByRole('textbox', { name: '搜索资源和蓝图' }).fill('不存在的搜索');
        await button(page, '类型筛选').click(); await page.getByRole('checkbox', { name: '筛选图片', exact: true }).check(); await button(page, '类型筛选').click();
        await context.design('main'); await context.selectObject(graphOwnerId);
        await button(page, '本地联动组件操作').click(); await componentMenu(page, '本地联动').getByRole('menuitem', { name: '定位组件蓝图' }).click();
        await located(localBlueprintId); await context.capture('03-blueprint-location');
        await page.locator('[data-workspace-tab="ui"]').click(); await expect(page.locator(`[data-hierarchy-id="${graphOwnerId}"]`)).toHaveAttribute('aria-selected', 'true');
      });
      await context.check('已安装扩展挂载定位到实际包定义，项目副本与内置原件不混淆', async () => {
        await context.selectObject(extensionOwnerId); await button(page, '点击计数组件操作').click();
        await componentMenu(page, '点击计数').getByRole('menuitem', { name: '定位组件脚本' }).click(); await located(extensionGraphId);
        await expect(browser(page).locator('[data-content-package-id="studio.base"]')).toHaveClass(/active/);
        await expect(browser(page).locator('[data-content-package-id="builtin:studio.base"]')).not.toHaveClass(/active/);
        await context.capture('04-extension-definition-location');
      });
      await context.check('引擎实现与缺失定义给出明确禁用原因，成员附加蓝图仍可定位', async () => {
        await context.design('main'); await context.selectObject(memberOwnerId);
        await button(page, '图片组件操作').click();
        await expect(componentMenu(page, '图片').getByRole('menuitem', { name: '定位组件定义' })).toBeDisabled();
        await expect(componentMenu(page, '图片')).toContainText('由引擎实现'); await page.keyboard.press('Escape');
        await button(page, '本地联动组件操作').click(); await componentMenu(page, '本地联动').getByRole('menuitem', { name: '定位组件蓝图' }).click(); await located(localBlueprintId);
        await context.design('main'); await context.selectObject(missingOwnerId); await button(page, '失效组件组件操作').click();
        const menu = componentMenu(page, '失效组件'); await expect(menu.getByRole('menuitem', { name: '定位组件定义' })).toBeDisabled();
        await expect(menu).toContainText('组件定义已缺失'); await context.capture('05-missing-definition'); await page.keyboard.press('Escape');
      });
      for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme}的199px组件更多菜单完整可点，定位不需要启用组件开关`, async () => {
        await context.setTheme(theme); await context.design('main'); await context.selectObject(graphOwnerId); await context.narrowTo199();
        await button(page, '本地联动组件操作').click();
        const menu = componentMenu(page, '本地联动'), action = menu.getByRole('menuitem', { name: '定位组件蓝图' });
        await context.assertPopoverFits('定义定位-' + theme, menu); await assertPopoverItemsReachable(menu, [action]);
        await context.assertNoHorizontalOverflow('组件属性-' + theme, page.locator('.ui-inspector-shell .inspector-scroll:visible'), 199);
        await context.capture('06-' + theme + '-199-menu'); await action.click(); await located(localBlueprintId); await context.restoreWidth();
      });
      await context.check('常驻对象组件也可定位，保存重开后功能可用且工程数据不变', async () => {
        await browser(page).getByLabel('资源显示范围').selectOption('all');
        await browser(page).getByRole('textbox', { name: '搜索资源和蓝图' }).fill('游戏运行时常驻对象');
        await browser(page).locator('[data-content-key="gameRuntime:game_runtime"]').dblclick();
        await context.selectObject(runtimeOwnerId); await button(page, '本地联动组件操作').click();
        await componentMenu(page, '本地联动').getByRole('menuitem', { name: '定位组件蓝图' }).click(); await located(localBlueprintId);
        assert.deepEqual(await context.save(), initial);
        await context.reopen(); page = context.page; await context.design('main'); await context.selectObject(graphOwnerId);
        await button(page, '本地联动组件操作').click(); await componentMenu(page, '本地联动').getByRole('menuitem', { name: '定位组件蓝图' }).click(); await located(localBlueprintId);
        assert.deepEqual(await context.save(), initial); await context.capture('07-reopened-location');
      });
    },
  },
} });
