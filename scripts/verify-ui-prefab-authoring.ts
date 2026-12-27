import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, type BlueprintGraph, type Project, type UiPrefab } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { createUiEventGraph, ensureUiClickEvent } from '../src/core/ui-logic';
import { insertUiObjectRecipe } from '../src/core/ui-object-recipes';
import type { DesktopAcceptanceModule, DesktopAcceptanceTheme } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { expectWorkbenchSaved, openUiPrefabLibrary } from './lib/ui-design-controls';
import { openDisclosureAncestors } from './lib/ui-disclosures';

const pageId = 'ui:main';
const prefabName = '通用计分卡';
const independentName = '第一张卡的分数';
const sourceTitle = '原始计分卡', firstTitle = '第一张卡', secondTitle = '第二张卡', editedTitle = '个人成绩';
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const scoreField = (scope: Locator) => scope.getByLabel('预制体变量 分数', { exact: true });
const titleField = (scope: Locator) => scope.getByLabel('公开字段 卡片标题', { exact: true });

function cardState({ ui, blueprints, variables, parameterSets }: Project) {
  return {
    pages: ui.pages, components: ui.components, prefabs: ui.prefabs ?? [], instances: ui.prefabInstances ?? [],
    blueprints, variables, parameterSets: parameterSets ?? [],
  };
}

function checkClick(graph: BlueprintGraph, buttonId: string, variableId: string) {
  const click = graph.nodes.find(node => node.type === 'eventClick');
  const write = graph.nodes.find(node => node.type === 'setVariable');
  assert.ok(click && write, '计分卡缺少点击或写入参数节点');
  assert.equal(click.properties.componentId, buttonId);
  assert.equal(click.properties.uiInstanceId, graph.uiInstanceId);
  assert.equal(write.properties.variableId, variableId);
  assert.equal(write.properties.scope, 'project');
  assert.equal(write.properties.value, 3);
  assert.deepEqual(graph.links.map(link => [link.fromNodeId, link.fromPinId, link.toNodeId, link.toPinId]),
    [[click.id, 'exec', write.id, 'exec_in']]);
}

function checkInstance(project: Project, prefab: UiPrefab, variableId: string, title: string) {
  const instance = project.ui.prefabInstances?.find(item => item.prefabId === prefab.id && item.bindings.score === variableId);
  assert.ok(instance, `“${title}”未绑定目标参数 ${variableId}`);
  assert.equal(instance.pageId, pageId);
  assert.deepEqual(instance.baseline.bindings, prefab.bindings);
  assert.deepEqual(instance.baseline.exposed, prefab.exposed);
  assert.deepEqual(instance.baseline.components, prefab.components);
  const textId = instance.ids[prefab.exposed[0].componentId];
  const text = project.ui.components.find(item => item.id === textId);
  const trigger = project.ui.components.find(item => item.objectId === instance.rootId && item.kind === 'button');
  const templateGraph = prefab.graphs[0];
  const graph = project.blueprints.find(item => item.id === instance.ids[templateGraph.id]);
  assert.ok(text && trigger && graph);
  assert.equal(text.objectId, instance.rootId);
  assert.equal(text.text, title);
  assert.equal(trigger.id, instance.ids[prefab.components.find(item => item.kind === 'button')!.id]);
  assert.equal(graph.uiPageId, pageId);
  assert.equal(graph.uiInstanceId, 'base');
  checkClick(graph, trigger.id, variableId);
  assert.deepEqual(graph.nodes.map(node => node.id), templateGraph.nodes.map(node => instance.ids[node.id]));
  assert.equal(graph.links[0].id, instance.ids[templateGraph.links[0].id]);
  return { rootId: instance.rootId, textId, variableId, title };
}

const authoring = (theme: DesktopAcceptanceTheme, width: number): DesktopAcceptanceModule => ({
  fixture({ name }) {
    const project = createProject(name);
    project.ui.pages = { main: { layout: 'custom' } };
    project.variables.push({ id: 'score', name: '分数', type: 'number', initial: 0, persistent: false });
    const root = insertUiObjectRecipe(project, pageId, 'button', {
      name: '计分卡片', text: sourceTitle, action: undefined, x: .16, y: .25, width: .32, height: .15,
    });
    const trigger = project.ui.components.find(item => item.objectId === root.id && item.kind === 'button')!;
    const graph = createUiEventGraph(project, pageId, '点击计分卡');
    const click = ensureUiClickEvent(project, graph, trigger.id, pageId);
    const write = blueprintNodeDefaults('setVariable', 1);
    write.y = click.y;
    write.properties = { variableId: 'score', value: 3, scope: 'project' };
    graph.nodes.push(write);
    assert.equal(connectBlueprintPins(graph, click.id, 'exec', write.id, 'exec_in'), undefined);
    synchronizeBlueprintSignatures(project);
    project.schemaVersion = pageAndBindingFormat(project);
    return project;
  },
  async run(context) {
    const { page } = context;
    const initial = await context.read();
    const source = initial.ui.components.find(item => item.objectRoot)!;
    const sourceText = initial.ui.components.find(item => item.kind === 'text')!;
    const tree = page.getByRole('tree', { name: '界面对象树', exact: true });
    const dialog = page.getByRole('dialog', { name: '制作预制体', exact: true });
    const library = page.getByRole('dialog', { name: '预制体库', exact: true });
    const undo = button(page, '撤销'), redo = button(page, '重做');
    const panel = () => context.page.locator('.ui-inspector-shell .inspector-scroll:visible');

    async function prepareCard() {
      await context.selectObject(source.id);
      await tree.locator(`[data-hierarchy-id="${source.id}"] .ui-hierarchy-caption`).click({ button: 'right' });
      const menu = page.getByRole('menu', { name: '对象右键菜单', exact: true });
      await menu.getByRole('menuitem', { name: '制成预制体…', exact: true }).click();
      await dialog.getByLabel('新预制体名称', { exact: true }).fill(prefabName);
      await dialog.locator(`[data-prefab-source="${sourceText.id}"][data-prefab-path="text"]`).check();
      await dialog.getByRole('textbox', { name: '公开字段名称', exact: true }).fill('卡片标题');
    }

    async function prepareIndependentCard() {
      await scoreField(library).selectOption({ label: '新建独立参数' });
      await library.getByLabel('新参数名称 分数', { exact: true }).fill(independentName);
      await titleField(library).fill(firstTitle);
    }

    async function inspect(card: ReturnType<typeof checkInstance>) {
      await context.selectObject(card.rootId);
      const group = panel().locator('[data-ui-inspector-group="prefab"]');
      await openDisclosureAncestors(group);
      if (await group.getAttribute('open') === null) await group.locator(':scope > summary').click();
      await expect(scoreField(group)).toHaveValue(card.variableId);
      const title = titleField(group);
      await expect(title).toHaveValue(card.title);
      await title.scrollIntoViewIfNeeded();
      return title;
    }

    await context.setTheme(theme);
    await context.design(pageId);
    await context.setWindowWidth(width);
    await context.check('取消制作后工程和撤销记录保持干净', async () => {
      await prepareCard();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(library).toBeHidden();
      await expectWorkbenchSaved(page);
      await expect(undo).toBeDisabled();
      assert.deepEqual(await context.read(), initial);
    });

    await context.check('从层级公开卡片标题，在自动选中的预制体上创建独立参数并放置', async () => {
      await prepareCard();
      await context.assertPopoverFits('制作预制体', dialog);
      await context.capture('01-author');
      await button(dialog, '保存预制体').click();
      await expect(dialog).toBeHidden();
      await expect(library.locator('[data-prefab-id][aria-pressed="true"]')).toContainText(prefabName);
      await prepareIndependentCard();
      await context.assertPopoverFits('预制体库', library);
      await context.capture('02-place');
      await button(library, '放入当前页面').click();
      await expect(library).toBeHidden();
    });

    const placed = await context.save();
    const prefab = placed.ui.prefabs?.[0];
    const independent = placed.variables.find(item => item.name === independentName);
    assert.ok(prefab && independent && independent.id !== 'score');
    assert.equal(independent.type, 'number');
    assert.equal(independent.source, undefined);
    assert.deepEqual(placed.variables.filter(item => item.id !== independent.id), initial.variables);
    assert.equal(prefab.name, prefabName);
    assert.deepEqual(prefab.bindings, [{ id: 'score', name: '分数', type: 'number', access: 'readWrite' }]);
    const templateText = prefab.components.find(item => item.kind === 'text')!;
    const templateButton = prefab.components.find(item => item.kind === 'button')!;
    assert.equal(templateText.text, sourceTitle);
    assert.notEqual(templateText.id, sourceText.id);
    assert.deepEqual(prefab.exposed.map(field => [field.name, field.componentId, field.path]), [['卡片标题', templateText.id, 'text']]);
    assert.equal(prefab.graphs.length, 1);
    assert.equal(prefab.graphs[0].uiPageId, undefined);
    assert.equal(prefab.graphs[0].uiInstanceId, undefined);
    checkClick(prefab.graphs[0], templateButton.id, 'score');
    assert.equal(placed.ui.prefabInstances?.length, 1);
    const first = checkInstance(placed, prefab, independent.id, firstTitle);
    const openCard = async () => {
      await openUiPrefabLibrary(page);
      await library.locator(`[data-prefab-id="${prefab.id}"]`).click();
    };

    await context.check('一次撤销移除整次放置和独立参数，取消放置后仍能完整重做', async () => {
      await inspect(first);
      await undo.click();
      await expect(tree.locator(`[data-hierarchy-id="${first.rootId}"]`)).toHaveCount(0);
      assert.deepEqual(cardState(await context.save()), { ...cardState(initial), prefabs: [prefab] });
      await openCard();
      await prepareIndependentCard();
      await button(library, '关闭预制体库').click();
      await expect(library).toBeHidden();
      await expectWorkbenchSaved(page);
      await redo.click();
      assert.deepEqual(cardState(await context.save()), cardState(placed));
    });

    await context.check('第二份卡片绑定已有分数，属性栏只修改第一份标题并支持撤销重做', async () => {
      await openCard();
      await scoreField(library).selectOption('score');
      await titleField(library).fill(secondTitle);
      await button(library, '放入当前页面').click();
      await expect(library).toBeHidden();
      const both = await context.save();
      assert.deepEqual(both.variables, placed.variables);
      assert.deepEqual(both.ui.prefabs, placed.ui.prefabs);
      assert.deepEqual(both.ui.pages, initial.ui.pages);
      for (const original of initial.ui.components) assert.deepEqual(both.ui.components.find(item => item.id === original.id), original);
      assert.deepEqual(both.blueprints.find(graph => graph.id === initial.blueprints[0].id), initial.blueprints[0]);
      assert.equal(both.ui.prefabInstances?.length, 2);
      assert.equal(both.blueprints.length, initial.blueprints.length + 2);
      await inspect(checkInstance(both, prefab, 'score', secondTitle));
      const title = await inspect(first);
      await title.fill(editedTitle);
      await title.press('Tab');
      await expect(title).toHaveValue(editedTitle);
      await undo.click();
      await expect(title).toHaveValue(firstTitle);
      await expectWorkbenchSaved(page);
      await redo.click();
      await expect(title).toHaveValue(editedTitle);
      const components = both.ui.components.map(item => item.id === first.textId ? { ...item, text: editedTitle } : item);
      assert.deepEqual(cardState(await context.save()), { ...cardState(both), components });
    });

    await context.check('重开后两份卡片标题和点击蓝图独立，常规与窄属性栏可用', async () => {
      await context.reopen();
      await context.setTheme(theme);
      await context.design(pageId);
      const reopened = await context.read();
      await inspect(checkInstance(reopened, prefab, 'score', secondTitle));
      await context.assertNoHorizontalOverflow('常规属性栏', panel());
      await context.narrowTo199();
      const title = await inspect(checkInstance(reopened, prefab, independent.id, editedTitle));
      await expect(title).toBeInViewport();
      await context.assertNoHorizontalOverflow('窄属性栏', panel(), 199);
      await context.capture('03-inspector-199', panel());
    });
  },
});

await runDesktopAcceptance({
  label: '通用界面预制体', artifactFolder: 'ui-prefab-authoring',
  modules: { dark: authoring('codexDark', 1440), light: authoring('codexLight', 1080) },
});
