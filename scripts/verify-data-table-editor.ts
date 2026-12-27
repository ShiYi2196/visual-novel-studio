import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { createItemTableResource } from '../src/core/content-browser';
import { createCustomUiPage } from '../src/core/game-flow';
import { makeGamePreset, saveGamePreset } from '../src/core/game-presets';
import { createProject, newNode } from '../src/core/model';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { compileGodotStory } from '../src/runtime/godot-story';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { expectWorkbenchSaved } from './lib/ui-design-controls';

const rowGap = 12;

await runDesktopAcceptance({ label: '数据表编辑与绑定', artifactFolder: 'game-data', modules: {
  shop: {
    fixture: async () => createProject('旅行商店'),
    run: async context => {
      const editor = () => context.page.getByRole('dialog', { name: '数据表编辑器' });
      const resources = () => context.page.locator('[data-workspace-tab="assets"]').click();
      const field = () => editor().getByLabel('第 2 行 · 价格', { exact: true });
      let tableId = '', rowId = '';
      await context.check('在资源浏览器新建物品表并修改单价、列定义与枚举', async () => {
        await resources();
        await context.page.locator('.content-browser:visible').getByRole('button', { name: '新建', exact: true }).click();
        await context.page.getByRole('group', { name: '新建资源' }).getByRole('button', { name: '物品表' }).click();
        await expect(field()).toHaveValue('30');
        await field().fill('24');
        await editor().getByLabel('表名', { exact: true }).fill('旅行用品');
        await editor().getByRole('button', { name: /列定义/ }).click();
        await editor().getByLabel('类别选项 2').fill('任务道具');
        await context.capture('01-columns-dark');
        await editor().getByRole('button', { name: /数据行/ }).click();
        await expect(editor().getByLabel('第 2 行 · 类别').locator('option:checked')).toHaveText('任务道具');
        await context.capture('02-items-dark');
        await field().press('Control+s');
        await expect.poll(async () => (await context.read()).dataTables?.[0]?.rows[1].cells.price).toBe(24);
        const table = (await context.read()).dataTables![0];
        tableId = table.id;
        rowId = table.rows[1].id;
        await editor().press('Escape');
      });
      await context.check('重开工程后按资源 ID 再次编辑，生成可运行的页面和玩法', async () => {
        await context.reopen();
        await context.setTheme('codexLight');
        await resources();
        await context.page.locator('[data-content-key="dataTable:' + tableId + '"]').dblclick();
        await expect(field()).toHaveValue('24');
        await expect(editor().getByLabel('表名', { exact: true })).toHaveValue('旅行用品');
        await editor().getByLabel('新游戏时打开').check();
        await context.capture('03-reopened-light');
        await editor().getByRole('button', { name: '生成商店玩法' }).click();
        await expect(editor()).toHaveCount(0);
        const result = await context.save();
        assert.equal(result.dataTables![0].rows[1].id, rowId);
        assert.equal(result.gamePresets?.length, 1);
        const { book, diagnostics, warnings } = compileGodotStory(result, {}, 'shop');
        assert.deepEqual([...diagnostics, ...warnings], []);
        assert.equal(book.dataTables![tableId].rows[rowId].price, 24);
        assert.ok(book.uiEvents?.entries.length);
      });
    },
  },
  bindings: {
    fixture: () => {
      const project = createProject('手动绑定练习');
      createItemTableResource(project);
      createItemTableResource(project);
      const [first, second] = project.dataTables!;
      first.name = '库存表';
      second.name = '陈列表';
      Object.assign(second.structure.columns.find(column => column.id === 'title')!, { name: '陈列名称' });
      Object.assign(second.structure.columns.find(column => column.id === 'icon')!, { id: 'picture', name: '陈列图片' });
      const page = createCustomUiPage(project, '陈列页');
      const row = insertUiObject(project, page.id, undefined, { name: '条目行', x: .2, y: .35, width: .6, height: .125 });
      addUiObjectComponent(project, page.id, row.id, 'text', { name: '条目名称', text: '固定名称', x: .2, y: 0, width: .8, height: 1 });
      const nested = insertUiObject(project, page.id, undefined, { name: '图标对象', parentId: row.id, x: 0, y: 0, width: .18, height: 1 });
      addUiObjectComponent(project, page.id, nested.id, 'image', { name: '条目图标', imageMode: 'image' });
      const preset = makeGamePreset(page.id, page.name);
      saveGamePreset(project, preset);
      const start = project.nodes.find(node => node.kind === 'start')!;
      const call = newNode('minigame', start.sceneId);
      assert.equal(call.kind, 'minigame');
      project.nodes.push({ ...call, template: 'preset', presetId: preset.id, success: start.next, failure: start.next, cancel: start.next });
      start.next = call.id;
      return project;
    },
    run: async context => {
      const initial = await context.read();
      const [first, second] = initial.dataTables!;
      const [{ id: pageId, components }] = initial.ui.customPages;
      const component = (name: string) => components.find(item => item.name === name)!;
      const row = component('条目行'), nested = component('图标对象');
      const text = component('条目名称'), image = component('条目图标');
      assert.equal(row.tableRepeat, undefined);
      assert.deepEqual([text.tableFieldId, image.tableFieldId], [undefined, undefined]);

      const panel = () => context.page.locator('.ui-inspector-shell .inspector-scroll:visible');
      const rowGroup = () => panel().locator('[data-ui-inspector-group="table-repeat"]');
      const card = (id: string) => panel().locator('[data-ui-object-component="' + id + '"]');
      const table = () => rowGroup().getByLabel('重复行数据表', { exact: true });
      const field = (id: string) => card(id).getByLabel('重复行字段', { exact: true });
      const undo = () => context.page.getByRole('button', { name: '撤销', exact: true }).click();
      const options = (select: Locator) => select.locator('option').evaluateAll(items => items.map(item => (item as HTMLOptionElement).value));
      const open = async (group: Locator) => {
        await expect(group).toBeVisible();
        if (await group.getAttribute('open') === null) await group.locator(':scope > summary').click();
        await expect(group).toHaveJSProperty('open', true);
      };
      const selectRow = async () => {
        await context.selectObject(row.id);
        await open(rowGroup());
      };
      const selectMember = async (ownerId: string, memberId: string) => {
        await context.selectObject(ownerId);
        await open(card(memberId).locator(':scope > details'));
      };

      await context.design(pageId);
      await context.check('从普通自定义页的对象属性栏选表，为直属文字与嵌套图片筛选字段', async () => {
        await selectRow();
        await expect(table()).toHaveValue('');
        await table().selectOption(first.id);
        const gap = rowGroup().getByLabel('数据表行间距', { exact: true });
        await gap.fill(String(rowGap));
        await gap.press('Tab');
        await selectMember(row.id, text.id);
        assert.deepEqual(await options(field(text.id)), ['', 'title', 'price', 'category', 'quest', 'quantity']);
        await field(text.id).selectOption('title');
        await selectMember(nested.id, image.id);
        await expect(rowGroup()).toHaveCount(0);
        assert.deepEqual(await options(field(image.id)), ['', 'icon']);
        await field(image.id).selectOption('icon');
      });
      await context.check('换表保留同名标识的适用字段，清理缺失字段并可整笔撤销', async () => {
        await selectRow();
        await table().selectOption(second.id);
        await selectMember(row.id, text.id);
        await expect(field(text.id).locator('option:checked')).toHaveText('陈列名称');
        await selectMember(nested.id, image.id);
        await expect(field(image.id)).toHaveValue('');
        assert.deepEqual(await options(field(image.id)), ['', 'picture']);
        await undo();
        await expect(field(image.id)).toHaveValue('icon');
        await selectRow();
        await expect(table()).toHaveValue(first.id);
        await table().selectOption(second.id);
        await selectMember(nested.id, image.id);
        await field(image.id).selectOption('picture');
      });
      await context.check('单独解除字段恢复固定文字，取消重复清理直属及嵌套绑定并可整笔撤销', async () => {
        await selectMember(row.id, text.id);
        await expect(card(text.id).getByRole('textbox', { name: '文字', exact: true })).toHaveCount(0);
        await field(text.id).selectOption('');
        await expect(card(text.id).getByRole('textbox', { name: '文字', exact: true })).toHaveValue('固定名称');
        await undo();
        await expect(field(text.id)).toHaveValue('title');
        await selectRow();
        await table().selectOption('');
        await expect(table()).toHaveValue('');
        await selectMember(row.id, text.id);
        await expect(field(text.id)).toHaveCount(0);
        await selectMember(nested.id, image.id);
        await expect(field(image.id)).toHaveCount(0);
        await undo();
        await expect(field(image.id)).toHaveValue('picture');
        await selectMember(row.id, text.id);
        await expect(field(text.id)).toHaveValue('title');
      });
      for (const theme of ['codexDark', 'codexLight'] as const) await context.check(theme + ' 在 199px 属性栏中完整显示数据表与字段选择', async () => {
        await context.setTheme(theme);
        await selectRow();
        await context.narrowTo199();
        await table().scrollIntoViewIfNeeded();
        await context.assertNoHorizontalOverflow(theme + ' table', panel(), 199);
        await context.capture(theme + '-table-199');
        await selectMember(nested.id, image.id);
        await field(image.id).scrollIntoViewIfNeeded();
        await context.assertNoHorizontalOverflow(theme + ' field', panel(), 199);
        await context.capture(theme + '-field-199');
        await context.restoreWidth();
      });
      await context.check('Ctrl+S 保存并重开后保留表、行间距和字段，Godot 编译产物一致', async () => {
        await context.page.keyboard.press('Control+s');
        await expectWorkbenchSaved(context.page);
        const saved = await context.read();
        const authored = (id: string) => saved.ui.customPages[0].components.find(item => item.id === id)!;
        assert.equal(saved.schemaVersion, initial.schemaVersion);
        assert.deepEqual(authored(row.id).tableRepeat, { tableId: second.id, gap: rowGap });
        assert.deepEqual([authored(text.id).tableFieldId, authored(image.id).tableFieldId], ['title', 'picture']);
        await context.reopen();
        await context.design(pageId);
        await selectRow();
        await expect(table()).toHaveValue(second.id);
        await expect(rowGroup().getByLabel('数据表行间距', { exact: true })).toHaveValue(String(rowGap));
        await selectMember(row.id, text.id);
        await expect(field(text.id)).toHaveValue('title');
        await selectMember(nested.id, image.id);
        await expect(field(image.id)).toHaveValue('picture');
        const reopened = await context.read();
        const { book, diagnostics, warnings } = compileGodotStory(reopened, {}, 'manual-table-bindings');
        assert.deepEqual([...diagnostics, ...warnings], []);
        const compiled = book.nodes[reopened.nodes.find(node => node.kind === 'minigame')!.id];
        assert.equal(compiled?.kind, 'gamePage');
        const bindings = [text, image].map(({ id }) => compiled.page.layers.find(layer => layer.id === id)?.tableRepeat);
        const stride = row.height * initial.height + rowGap;
        assert.deepEqual(bindings, ['title', 'picture'].map(fieldId => ({ tableId: second.id, stride, fieldId })));
        context.evidence.bindings = bindings;
        await context.capture('reopened');
      });
    },
  },
} });
