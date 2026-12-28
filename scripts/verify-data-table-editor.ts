import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { createContentFolder, createDataTableResource, createItemTableResource } from '../src/core/content-browser';
import { createTableRow } from '../src/core/data-table';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { createCustomUiPage } from '../src/core/game-flow';
import { makeGamePreset, saveGamePreset } from '../src/core/game-presets';
import { createProject, newNode } from '../src/core/model';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { compileGodotStory } from '../src/runtime/godot-story';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { closeReviewChild } from './lib/review-child-close';
import { createUiDesignObject, expectWorkbenchSaved, workbenchSaveState } from './lib/ui-design-controls';
import { uiGodotCanvas } from './lib/ui-godot-canvas';
import { addRewardLookup } from './lib/data-table-reference-fixture';

const rowGap = 12;

async function saveTable(field: Locator) {
  await field.press('Control+s');
  // 对话框打开时标题栏按钮不可访问，等工程索引与分文件一并发布后再从磁盘读取。
  await expect(workbenchSaveState(field.page())).toHaveText('已保存', { timeout: 15_000 });
}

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
        await editor().getByLabel('类别选项 2', { exact: true }).fill('任务道具');
        await context.capture('01-columns-dark');
        await editor().getByRole('button', { name: /数据行/ }).click();
        await expect(editor().getByLabel('第 2 行 · 类别').locator('option:checked')).toHaveText('任务道具');
        await context.capture('02-items-dark');
        await saveTable(field());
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
        const shop = result.ui.customPages[0];
        const row = shop.components.find(item => item.tableRepeat)!;
        const navigation = shop.components.find(item => item.tableControl?.role === 'next')!;
        assert.equal(result.schemaVersion, 63);
        assert.deepEqual(row.tableRepeat, { tableId, gap: 10, pageSize: 3, filterFieldId: 'category' });
        await context.design(shop.id);
        await context.selectObject(navigation.objectId!);
        const member = context.page.locator('.ui-inspector-shell [data-ui-object-component="' + navigation.id + '"]');
        const group = member.locator(':scope > details');
        if (await group.getAttribute('open') === null) await group.locator(':scope > summary').click();
        const control = member.getByLabel('列表控件', { exact: true });
        await expect(control).toHaveValue(row.id + ':next');
        await control.selectOption(row.id + ':previous');
        await expect(control).toHaveValue(row.id + ':previous');
        await control.selectOption(row.id + ':next');
        await expect(control).toHaveValue(row.id + ':next');
        await context.save();
        await context.capture('04-shop-controls');
      });
      await context.check('重开商店默认绘制三行商品、类别和范围，点击后续行选中模板', async () => {
        await context.reopen();
        const { page } = context;
        const project = await context.read();
        const shop = project.ui.customPages[0];
        await context.design(shop.id);
        const { surface, expectPage } = uiGodotCanvas(page);
        await expectPage(shop.id);
        await context.capture('05-shop-canvas');
        const counts = await surface.evaluate((canvas: HTMLCanvasElement) => {
          const { width, height } = canvas;
          const context = canvas.getContext('2d')!;
          // 只统计各文字区域的亮色字形，排除行底色与按钮。
          function glyphs(x: number, y: number, w: number, h: number) {
            const { data } = context.getImageData(x * width, y * height, w * width, h * height);
            let count = 0;
            for (let i = 0; i < data.length; i += 4) {
              if (data[i] > 150 && data[i + 1] > 150 && data[i + 2] > 150) count++;
            }
            return count;
          }
          return {
            names: [0, 1, 2].map(index => glyphs(.1, .3 + index * (.13 + 10 / height), .18, .13)),
            category: glyphs(.45, .085, .205, .08), range: glyphs(.48, .835, .16, .08),
          };
        });
        context.evidence.shopCanvas = counts;
        assert.ok([...counts.names, counts.category, counts.range].every(count => count > 40));
        assert.equal(new Set(counts.names).size, 3);
        const row = shop.components.find(item => item.tableRepeat)!;
        assert.equal(row.tableRepeat?.gap, 10);
        const stride = row.height + row.tableRepeat.gap / project.height;
        for (const [index, fieldId] of [[1, 'title'], [2, 'price']] as const) {
          const member = shop.components.find(item => item.tableFieldId === fieldId)!;
          const template = shop.components.find(item => item.id === member.objectId)!;
          assert.equal(template.parentId, row.id);
          const box = (await surface.boundingBox())!;
          const x = row.x + row.width * (template.x + template.width / 2);
          const y = row.y + row.height / 2 + index * stride;
          await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
          await expect(page.locator('[data-hierarchy-id="' + template.id + '"]')).toHaveAttribute('aria-selected', 'true');
          await expect(page.locator('[data-transform-id="' + template.id + '"]')).toBeVisible();
          await expectPage(shop.id);
          await context.capture('06-shop-' + fieldId);
        }
        await expectWorkbenchSaved(page);
        await resources();
        await expect(surface).toHaveCount(0);
      });
    },
  },
  blank: {
    fixture: async () => {
      const project = createProject('卡牌数据');
      createContentFolder(project, '玩法数据');
      return project;
    },
    run: async context => {
      const editor = () => context.page.getByRole('dialog', { name: '数据表编辑器' });
      const resources = () => context.page.locator('[data-workspace-tab="assets"]').click();
      const createBlank = async (browser: Locator) => {
        await browser.getByRole('button', { name: '新建', exact: true }).click();
        await browser.getByRole('group', { name: '新建资源' }).getByRole('button', { name: '空白数据表', exact: true }).click();
        await expect(editor().getByRole('button', { name: '数据行 (0)', exact: true })).toBeVisible();
        await expect(editor().getByRole('button', { name: '生成商店玩法' })).toHaveCount(0);
      };
      const folder = '.content-item.folder-item';
      let tableId = '';
      await context.check('在主窗口的项目文件夹创建空白表，定义枚举并填写数据行', async () => {
        await context.setTheme('codexDark');
        await resources();
        const browser = context.page.locator('.content-browser:visible');
        await browser.locator(folder).filter({ hasText: '玩法数据' }).dblclick();
        await createBlank(browser);
        await context.capture('01-blank');
        await editor().getByLabel('表名', { exact: true }).fill('卡牌');
        await editor().getByRole('button', { name: '列定义 (1)', exact: true }).click();
        await editor().getByLabel('第 1 列名称').fill('卡名');
        await editor().getByLabel('新列类型').selectOption('enum');
        await editor().getByRole('button', { name: '添加列' }).click();
        await editor().getByLabel('第 2 列名称').fill('稀有度');
        await editor().getByLabel('稀有度选项 1', { exact: true }).fill('常见');
        await editor().getByRole('button', { name: '添加选项' }).click();
        await editor().getByLabel('稀有度选项 2', { exact: true }).fill('稀有');
        await editor().getByRole('button', { name: '数据行 (0)', exact: true }).click();
        await editor().getByRole('button', { name: '添加行' }).click();
        const card = editor().getByLabel('第 1 行 · 卡名');
        await card.fill('烛光');
        await editor().getByLabel('第 1 行 · 稀有度').selectOption({ label: '稀有' });
        await saveTable(card);
        await expect.poll(async () => (await context.read()).dataTables?.[0]?.name).toBe('卡牌');
        const project = await context.read(), table = project.dataTables![0];
        tableId = table.id;
        assert.equal(project.contentBrowser?.assignments['dataTable:' + table.id], project.contentBrowser?.folders.find(item => item.name === '玩法数据')?.id);
        assert.equal(table.rows[0].cells[table.structure.columns[0].id], '烛光');
        assert.equal(table.rows[0].cells[table.structure.columns[1].id], table.structure.columns[1].enumeration!.options[1].id);
        await context.capture('02-card-table');
        await editor().press('Escape');
      });
      await context.check('从独立资源窗口创建第二张表，主窗口接收焦点，保存重开核对两张表', async () => {
        const [child] = await Promise.all([
          context.app.waitForEvent('window', { timeout: 20_000 }),
          context.page.getByRole('button', { name: /在独立资源窗口中打开/ }).click(),
        ]);
        await child.waitForURL(url => url.protocol === 'file:' && url.hash === '#content-browser');
        const browser = child.getByRole('region', { name: '资源管理器', exact: true });
        await createBlank(browser);
        const owner = await context.app.browserWindow(context.page);
        try {
          await expect.poll(() => owner.evaluate(native => native.isFocused())).toBe(true);
        } finally {
          await owner.dispose();
        }
        const name = editor().getByLabel('表名', { exact: true });
        await name.fill('玩家数据');
        await saveTable(name);
        await expect.poll(async () => (await context.read()).dataTables?.[1]?.name).toBe('玩家数据');
        await editor().press('Escape');
        await closeReviewChild(child, context.page, () => child.keyboard.press('Control+Space'));
        await context.reopen();
        await context.setTheme('codexLight');
        await resources();
        await context.page.locator('.content-browser:visible').locator(folder).filter({ hasText: '玩法数据' }).dblclick();
        await context.page.locator('[data-content-key="dataTable:' + tableId + '"]').dblclick();
        await expect(editor().getByLabel('第 1 行 · 卡名')).toHaveValue('烛光');
        await expect(editor().getByLabel('第 1 行 · 稀有度').locator('option:checked')).toHaveText('稀有');
        assert.deepEqual((await context.read()).dataTables?.map(table => [table.name, table.rows.length]), [['卡牌', 1], ['玩家数据', 0]]);
        await context.capture('03-reopened-light');
      });
      await context.check('已有普通表首次添加关联行时按需升级格式并重开', async () => {
        const before = await context.read();
        assert.equal(before.schemaVersion, 60);
        await editor().getByRole('button', { name: /列定义/ }).click();
        await editor().getByLabel('新列类型').selectOption('tableRow');
        await editor().getByLabel('新列目标表').selectOption(before.dataTables![1].id);
        await editor().getByRole('button', { name: '添加列' }).click();
        await editor().getByLabel('第 3 列名称').fill('持有人');
        await saveTable(editor().getByLabel('第 3 列名称'));
        await expect.poll(async () => (await context.read()).schemaVersion).toBe(62);
        await editor().press('Escape');
        await context.reopen();
        const saved = (await context.read()).dataTables![0].structure.columns[2];
        assert.deepEqual([saved.name, saved.type, saved.targetTableId, saved.defaultValue], ['持有人', 'tableRow', before.dataTables![1].id, '']);
      });
    },
  },
  references: {
    fixture: () => {
      const project = createProject('卡牌奖励');
      createDataTableResource(project, 'blank');
      createItemTableResource(project);
      const [cards, items] = project.dataTables!;
      cards.name = '探索卡牌';
      for (const title of ['古堡', '营地', '森林']) {
        const row = createTableRow(cards);
        row.cells[cards.structure.columns[0].id] = title;
        cards.rows.push(row);
      }
      cards.structure.columns.push({ id: 'reward', name: '奖励', type: 'tableRow', targetTableId: items.id, state: false, defaultValue: '' });
      addRewardLookup(project, cards, items);
      return withAuthorWorkflowFormat(project);
    },
    run: async context => {
      const [cards, items] = (await context.read()).dataTables!;
      const dialog = () => context.page.getByRole('dialog', { name: '数据表编辑器' });
      const open = async (id: string) => {
        await context.page.locator('[data-workspace-tab="assets"]').click();
        await context.page.locator('[data-content-key="dataTable:' + id + '"]').dblclick();
        await expect(dialog()).toBeVisible();
      };
      const item = (name: string) => dialog().getByLabel(name, { exact: true });
      await context.check('定义跨表奖励和本表后继卡牌，区分继承、空引用和指定行', async () => {
        await open(cards.id);
        await dialog().getByRole('button', { name: /列定义/ }).click();
        await item('奖励默认值').selectOption(items.rows[1].id);
        await item('新列类型').selectOption('tableRow');
        await item('新列目标表').selectOption(cards.id);
        await dialog().getByRole('button', { name: '添加列' }).click();
        await item('第 3 列名称').fill('后继卡牌');
        await item('后继卡牌随存档').check();
        await expect(item('后继卡牌目标表')).toHaveValue(cards.id);
        await context.capture('01-reference-columns');
        await dialog().getByRole('button', { name: /数据行/ }).click();
        await item('第 2 行 · 奖励').selectOption('');
        await item('第 3 行 · 奖励').selectOption(items.rows[2].id);
        await item('第 1 行 · 后继卡牌').selectOption(cards.rows[1].id);
        await item('第 2 行 · 后继卡牌').selectOption(cards.rows[0].id);
        await expect(item('第 1 行 · 奖励').locator('option:checked')).toHaveText('默认 · 2 · 铜钥匙');
        await context.capture('02-reference-rows');
        await dialog().getByRole('button', { name: /列定义/ }).click();
        await item('奖励目标表').selectOption(cards.id);
        await expect(item('奖励默认值')).toHaveValue('');
        await item('奖励目标表').press('Control+z');
        await expect(item('奖励目标表')).toHaveValue(items.id);
        await expect(item('奖励默认值')).toHaveValue(items.rows[1].id);
        await dialog().getByRole('button', { name: /数据行/ }).click();
        await expect(item('第 3 行 · 奖励')).toHaveValue(items.rows[2].id);
        await saveTable(item('第 2 行 · 后继卡牌'));
        await expect.poll(async () => (await context.read()).dataTables?.[0].rows[1].cells.reward).toBe('');
        await dialog().press('Escape');
      });
      await context.check('拦截删除及停用被引用行，修改目标显示名后保存重开', async () => {
        await open(items.id);
        await dialog().locator('tbody tr').nth(1).getByRole('button', { name: '删除' }).click();
        await expect(dialog().getByRole('alert')).toContainText('默认值');
        await item('启用第 3 行').click();
        await expect(item('启用第 3 行')).toBeChecked();
        await expect(dialog().getByRole('alert')).toContainText('探索卡牌');
        await context.capture('03-reference-protection');
        await item('第 2 行 · 物品名称').fill('黄铜钥匙');
        await item('表名').fill('冒险物品');
        await saveTable(item('表名'));
        await expect.poll(async () => (await context.read()).dataTables?.[1].name).toBe('冒险物品');
        await dialog().press('Escape');
        await context.reopen();
        await context.setTheme('codexLight');
        await open(cards.id);
        await expect(item('第 1 行 · 奖励').locator('option:checked')).toHaveText('默认 · 2 · 黄铜钥匙');
        await expect(item('第 2 行 · 奖励')).toHaveValue('');
        await expect(item('第 3 行 · 奖励')).toHaveValue(items.rows[2].id);
        await expect(item('第 1 行 · 后继卡牌')).toHaveValue(cards.rows[1].id);
        await context.capture('04-reopened-light');
        await dialog().press('Escape');
      });
      await context.check('桌面蓝图试算从卡牌行引用读取改名后的物品名称', async () => {
        const project = await context.read();
        const graph = project.blueprints.find(graph => graph.name === '读取奖励')!;
        await context.page.locator('[data-workspace-tab="blueprint"]').click();
        await context.page.getByLabel('蓝图资源', { exact: true }).selectOption('graph:' + graph.id);
        const inspector = context.page.locator('aside[aria-label="蓝图属性"]:visible');
        await inspector.getByRole('button', { name: '输入与输出', exact: true }).click();
        await inspector.getByRole('button', { name: '试算蓝图', exact: true }).click();
        const trial = context.page.getByRole('region', { name: '蓝图试算', exact: true });
        await trial.getByRole('button', { name: '运行一次', exact: true }).click();
        await expect(trial.getByLabel('试算结果 · 奖励名称')).toHaveText('黄铜钥匙');
        await context.capture('05-reference-trial');
        context.evidence.lookup = { graphId: graph.id, result: '黄铜钥匙', tableId: items.id, rowId: items.rows[1].id };
      });
    },
  },
  structure: {
    fixture() {
      const project = createProject('卡牌与物品');
      createItemTableResource(project);
      return project;
    },
    async run(context) {
      const editor = () => context.page.getByRole('dialog', { name: '数据表编辑器' });
      const open = async (id: string) => {
        await context.page.locator('[data-workspace-tab="assets"]').click();
        await context.page.locator('[data-content-key="dataTable:' + id + '"]').dblclick();
      };
      const source = (await context.read()).dataTables![0];
      let created = '';
      await context.check('按行结构新建空表，从另一张表复用枚举，独立修改选项', async () => {
        await context.setTheme('codexDark');
        await open(source.id);
        await editor().getByRole('button', { name: /列定义/ }).click();
        await editor().getByLabel('行结构名称').fill('道具定义');
        await editor().getByLabel('类别枚举名称').fill('物品分类');
        await editor().getByRole('button', { name: '按此结构新建表' }).click();
        await expect(editor().getByLabel('表名', { exact: true })).toHaveValue('物品表 2');
        await expect(editor().getByRole('button', { name: '数据行 (0)' })).toBeVisible();
        await editor().getByLabel('表名', { exact: true }).fill('配方');
        await editor().getByRole('button', { name: /列定义/ }).click();
        await expect(editor().getByLabel('行结构名称')).toHaveValue('道具定义');
        await editor().getByLabel('新列类型').selectOption('enum');
        await editor().getByLabel('枚举来源').selectOption({ label: '复制自 物品表 / 类别' });
        await editor().getByRole('button', { name: '添加列' }).click();
        await expect(editor().getByLabel('类别 2枚举名称')).toHaveValue('物品分类');
        await editor().getByLabel('类别 2选项 1', { exact: true }).fill('药材');
        await expect(editor().getByLabel('类别选项 1', { exact: true })).toHaveValue('补给');
        await context.capture('01-structure');
        await editor().getByRole('button', { name: '数据行 (0)' }).click();
        await editor().getByRole('button', { name: '添加行' }).click();
        const row = editor().getByLabel('第 1 行 · 物品名称');
        await row.fill('清心露');
        await saveTable(row);
        await expect.poll(async () => (await context.read()).dataTables?.[1]?.rows[0]?.cells.title).toBe('清心露');
        const [first, second] = (await context.read()).dataTables!;
        created = second.id;
        assert.notEqual(first.structure.id, second.structure.id);
        assert.equal(first.rows.length, 3);
        assert.equal(first.structure.columns[2].enumeration!.options[0].name, '补给');
      });
      await context.check('重开保留两张表和独立枚举', async () => {
        await context.reopen();
        await context.setTheme('codexLight');
        await open(created);
        await expect(editor().getByLabel('第 1 行 · 物品名称')).toHaveValue('清心露');
        await expect(editor().getByLabel('第 1 行 · 类别 2').locator('option:checked')).toHaveText('药材');
        await context.capture('02-reopened');
      });
    },
  },
  rows: {
    fixture() {
      const project = createProject('配方目录');
      createItemTableResource(project);
      createItemTableResource(project);
      const [table, rewards] = project.dataTables!;
      table.name = '料理配方';
      table.structure.columns.push({ id: 'reward', name: '奖励', type: 'tableRow', targetTableId: rewards.id, state: false, defaultValue: '' });
      while (table.rows.length < 102) {
        const row = createTableRow(table);
        row.cells.title = '料理 ' + (table.rows.length + 1);
        table.rows.push(row);
      }
      table.rows[55].enabled = false;
      table.rows[55].cells.reward = rewards.rows[2].id;
      return withAuthorWorkflowFormat(project);
    },
    async run(context) {
      const [table, rewards] = (await context.read()).dataTables!;
      const editor = () => context.page.getByRole('dialog', { name: '数据表编辑器', exact: true });
      const item = (name: string) => editor().getByLabel(name, { exact: true });
      const button = (name: string) => editor().getByRole('button', { name, exact: true });
      const rows = () => editor().locator('.table-rows tbody tr');
      const open = async () => {
        await context.page.locator('[data-workspace-tab="assets"]').click();
        await context.page.locator('[data-content-key="dataTable:' + table.id + '"]').dblclick();
        await expect(editor()).toBeVisible();
      };
      await context.check('超过百行按页挂载，按原序号搜索、筛选和持续改名', async () => {
        await context.setTheme('codexDark');
        await open();
        await expect(rows()).toHaveCount(50);
        await button('下一页').click();
        await expect(item('第 51 行 · 物品名称')).toHaveValue('料理 51');
        await item('行状态').selectOption('disabled');
        await item('搜索数据行').fill('药水');
        await expect(rows()).toHaveCount(1);
        await expect(rows().first()).toHaveAttribute('data-table-row', table.rows[55].id);
        await item('行状态').selectOption('all');
        await item('搜索数据行').fill('关键道具');
        await expect(item('第 2 行 · 物品名称')).toHaveValue('铜钥匙');
        await item('搜索数据行').fill('料理 88');
        const name = item('第 88 行 · 物品名称');
        await name.fill('青');
        await name.press('End');
        await context.page.keyboard.insertText('梅');
        await expect(name).toHaveValue('青梅');
        await item('搜索数据行').focus();
        await expect(rows()).toHaveCount(0);
        await button('清除筛选').click();
        await expect(rows()).toHaveCount(50);
        await context.capture('01-row-tools');
      });
      await context.check('复制行生成独立标识，跨页移动与撤销保留原行', async () => {
        const last = rows().last();
        await last.getByRole('button', { name: '复制行' }).click();
        await expect(item('第 51 行 · 物品名称')).toHaveValue('料理 50');
        const id = await rows().first().getAttribute('data-table-row');
        assert.ok(id && id !== table.rows[49].id);
        await rows().first().getByRole('button', { name: '上移' }).click();
        await expect(last).toHaveAttribute('data-table-row', id);
        await editor().press('Control+z');
        await expect(last).toHaveAttribute('data-table-row', table.rows[49].id);
        await editor().press('Control+z');
        await expect(button('数据行 (102)')).toBeVisible();
      });
      await context.check('批量粘贴错误定位、Esc 取消、预览名称匹配与整批撤销重做', async () => {
        await button('批量粘贴').click();
        const paste = () => context.page.getByRole('dialog', { name: '批量粘贴', exact: true });
        const text = () => paste().getByLabel('粘贴表格内容');
        const apply = () => paste().getByRole('button', { name: '追加到表尾' });
        await text().fill('物品名称\t价格\n青柠\t15\n茶叶\t坏值');
        await expect(paste().getByRole('alert')).toContainText('第 3 行「价格」');
        await expect(apply()).toBeDisabled();
        await saveTable(text());
        const current = (await context.read()).dataTables![0];
        assert.equal(current.rows.length, 102);
        assert.equal(current.rows[87].cells.title, '青梅');
        await text().press('Escape');
        await expect(paste()).toHaveCount(0);
        await expect(button('数据行 (102)')).toBeVisible();
        await button('批量粘贴').click();
        await text().fill('物品名称\t价格\t类别\t任务物品\t奖励\n"青柠\n薄荷"\t15\t补给\t否\t面包\n茶叶\t28\t关键道具\t是\t铜钥匙');
        await expect(paste().getByRole('table')).toContainText('铜钥匙');
        await context.capture('02-paste');
        await apply().click();
        await expect(item('第 104 行 · 奖励')).toHaveValue(rewards.rows[1].id);
        await editor().press('Control+z');
        await expect(button('数据行 (102)')).toBeVisible();
        await editor().press('Control+y');
        await expect(button('数据行 (104)')).toBeVisible();
        await saveTable(item('第 104 行 · 奖励'));
        await editor().press('Escape');
      });
      await context.check('重开校验原行及新增行、跨表关联和 Godot 编译顺序', async () => {
        await context.reopen();
        await context.setTheme('codexLight');
        await context.setWindowWidth(1050);
        await open();
        await item('数据页码').selectOption('2');
        await expect(item('第 103 行 · 物品名称')).toHaveValue('青柠\n薄荷');
        await expect(item('第 104 行 · 任务物品')).toBeChecked();
        await expect(item('第 104 行 · 奖励')).toHaveValue(rewards.rows[1].id);
        await context.capture('03-rows-light');
        const saved = await context.read();
        const result = saved.dataTables![0];
        assert.deepEqual(result.rows.slice(0, 102).map(row => row.id), table.rows.map(row => row.id));
        assert.equal(result.rows[87].cells.title, '青梅');
        assert.equal(result.rows[103].cells.category, 'key');
        const { book, diagnostics } = compileGodotStory(saved, {}, 'table-rows');
        assert.deepEqual(diagnostics, []);
        assert.deepEqual(book.dataTables![table.id].order, result.rows.filter(row => row.enabled).map(row => row.id));
        assert.equal(book.dataTables![table.id].rows[result.rows[103].id].reward, rewards.rows[1].id);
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
      insertUiObject(project, page.id, 'text', { name: '列表进度', text: '原文', x: .08, y: .12, width: .2, height: .08 });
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
      await context.check('分页、枚举筛选和行外文字可编辑、撤销、保存重开，窄栏双主题可用', async () => {
        const label = components.find(item => item.kind === 'text' && item.name === '列表进度')!;
        const enabled = () => rowGroup().getByLabel('分页浏览', { exact: true });
        const size = () => rowGroup().getByLabel('每页行数', { exact: true });
        const filter = () => rowGroup().getByLabel('筛选字段', { exact: true });
        const control = () => card(label.id).getByLabel('列表控件', { exact: true });
        await selectRow();
        await enabled().check();
        await size().fill('2');
        await size().press('Tab');
        await filter().selectOption('category');
        await selectMember(label.objectId!, label.id);
        await control().selectOption(row.id + ':filterLabel');
        await expect(card(label.id).getByRole('textbox', { name: '文字', exact: true })).toHaveCount(0);
        await selectRow();
        await filter().selectOption('');
        await selectMember(label.objectId!, label.id);
        await expect(control()).toHaveValue('');
        await undo();
        await expect(control()).toHaveValue(row.id + ':filterLabel');
        for (const theme of ['codexDark', 'codexLight'] as const) {
          await context.setTheme(theme);
          await selectRow();
          await context.narrowTo199();
          await filter().scrollIntoViewIfNeeded();
          await context.assertNoHorizontalOverflow(theme + ' pagination', panel(), 199);
          await context.capture(theme + '-list-199');
          await selectMember(label.objectId!, label.id);
          await control().scrollIntoViewIfNeeded();
          await context.assertNoHorizontalOverflow(theme + ' control', panel(), 199);
          await context.capture(theme + '-control-199');
          await context.restoreWidth();
        }
        await context.save();
        await context.reopen();
        await context.design(pageId);
        await selectRow();
        await expect(enabled()).toBeChecked();
        await expect(size()).toHaveValue('2');
        await expect(filter()).toHaveValue('category');
        await selectMember(label.objectId!, label.id);
        await expect(control()).toHaveValue(row.id + ':filterLabel');
        const reopened = await context.read();
        assert.equal(reopened.schemaVersion, 63);
        const { book, diagnostics, warnings } = compileGodotStory(reopened, {}, 'paged-table-bindings');
        assert.deepEqual([...diagnostics, ...warnings], []);
        const compiled = book.nodes[reopened.nodes.find(node => node.kind === 'minigame')!.id];
        assert.equal(compiled?.kind, 'gamePage');
        const list = compiled.page.layers.find(layer => layer.id === text.id)?.tableRepeat?.list;
        assert.deepEqual([list?.ownerId, list?.pageSize, list?.filterFieldId], [row.id, 2, 'category']);
        assert.deepEqual(compiled.page.layers.find(layer => layer.id === label.id)?.tableControl, { ownerId: row.id, role: 'filterLabel' });
      });
      await context.check('从界面中新建普通按钮，解除默认返回操作，绑定下一页并保存', async () => {
        const ownerId = await createUiDesignObject(context.page, 'button');
        const created = await context.save();
        const button = created.ui.customPages[0].components.find(item => item.objectId === ownerId && item.kind === 'button')!;
        await selectMember(ownerId, button.id);
        const action = card(button.id).getByLabel('点击动作', { exact: true });
        const control = card(button.id).getByLabel('列表控件', { exact: true });
        await expect(action).toHaveValue('return');
        await expect(control).toHaveCount(0);
        await action.selectOption('');
        await control.selectOption(row.id + ':next');
        await expect(control).toHaveValue(row.id + ':next');
        const saved = await context.save();
        const { book, diagnostics, warnings } = compileGodotStory(saved, {}, 'manual-table-button');
        assert.deepEqual([...diagnostics, ...warnings], []);
        const compiled = book.nodes[saved.nodes.find(node => node.kind === 'minigame')!.id];
        assert.equal(compiled?.kind, 'gamePage');
        const next = compiled.page.layers.find(layer => layer.id === button.id);
        assert.deepEqual(next?.tableControl, { ownerId: row.id, role: 'next' });
        assert.equal(next?.button?.action, 'tableControl');
      });
    },
  },
} });
