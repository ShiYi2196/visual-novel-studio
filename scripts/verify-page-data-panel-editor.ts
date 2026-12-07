import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { createProject } from '../src/core/model';
import { createCustomUiPage } from '../src/core/game-flow';
import { createBlueprintVariable } from '../src/core/blueprint-state';
import { blueprintNodeDefaults, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { changeUiPageParameter, createUiPageParameter, uiPageInterface } from '../src/core/ui-page-interface';
import { withStoredTextFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { expectWorkbenchSaved, openUiPageSettings } from './lib/ui-design-controls';

const ids = { page: '', other: '', future: '', input: '', variable: '', output: '', graph: '', reader: '' };
await runDesktopAcceptance({ artifactFolder: 'event-directory-alignment-2026-12-07', label: '页面数据面板', modules: { data: {
  fixture({ name }) {
    const project = createProject(name);
    ids.page = createCustomUiPage(project, '商店数据').id;
    ids.other = createCustomUiPage(project, '独立页面').id;
    ids.future = createCustomUiPage(project, '未知接口页面').id;
    const input = createUiPageParameter(project, ids.page, 'inputs', '数量', 'number'); ids.input = input.id;
    changeUiPageParameter(project, ids.page, 'inputs', { ...input, defaultValue: 0 });
    createUiPageParameter(project, ids.page, 'inputs', '提示文字', 'string');
    ids.variable = createBlueprintVariable(project, { scope: 'page', pageId: ids.page }, '数量', 'number', 1).id;
    createBlueprintVariable(project, { scope: 'page', pageId: ids.page }, '已经选中商品', 'boolean', false);
    ids.output = createUiPageParameter(project, ids.page, 'outputs', '数量', 'number').id;
    createUiPageParameter(project, ids.page, 'outputs', '确认购买', 'boolean');
    const graph = project.blueprints.find(graph => graph.uiPageId === ids.page)!; ids.graph = graph.id;
    createBlueprintVariable(project, { scope: 'call', graphId: graph.id }, '本次计算', 'number', 0);
    const reader = blueprintNodeDefaults('getPageInput'); ids.reader = reader.id;
    Object.assign(reader.properties, { pageId: ids.page, parameterId: input.id }); graph.nodes.push(reader);
    project.ui.pageInterfaces![ids.future] = { version: 999, inputs: [], outputs: [] };
    synchronizeBlueprintSignatures(project);
    return withStoredTextFormat(project);
  },
  async run(context) {
    let page = context.page;
    const button = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true });
    const settings = () => page.getByLabel('当前页面设置', { exact: true }).filter({ visible: true });
    const panel = () => settings().getByLabel('页面数据', { exact: true });
    const group = (key: string) => panel().locator(`[data-page-data-group="${key}"]`);
    const detail = () => panel().locator('.ui-event-detail:visible');
    const open = async (id = ids.page) => { await context.design(id); await openUiPageSettings(page, '数据'); };
    const chooseType = async (scope: Locator, label: string, name: string) => {
      await scope.getByRole('combobox', { name: label, exact: true }).click();
      const menu = page.getByRole('listbox', { name: label + '选项', exact: true });
      await context.assertPopoverFits('数据类型选项', menu);
      await menu.getByRole('option', { name, exact: true }).click();
    };
    const initial = await context.read();
    context.evidence.fixtureDiagnostics = validateProject(initial).map(issue => ({ severity: issue.severity, message: issue.message }));

    await context.check('三组数据统一目录，独立折叠与搜索不修改工程', async () => {
      await open();
      assert.deepEqual(await panel().locator('[data-page-data-group]').evaluateAll(elements => elements.map(element => element.getAttribute('data-page-data-group'))), ['inputs', 'variables', 'outputs']);
      await expect(button(group('inputs'), '编辑页面输入 数量')).toHaveAttribute('title', /默认：0/);
      await expect(button(group('variables'), '编辑变量 数量')).toHaveAttribute('title', /初始值：1/);
      await expect(button(group('outputs'), '编辑页面输出 确认购买')).toHaveAttribute('title', /默认：否/);
      const toggle = group('variables').locator('.ui-library-toggle');
      await toggle.click(); await expect(button(group('variables'), '编辑变量 数量')).toBeHidden();
      await panel().getByRole('searchbox', { name: '搜索页面数据' }).fill('数量');
      await expect(button(group('variables'), '编辑变量 数量')).toBeVisible();
      await expect(panel().locator('.blueprint-member-select')).toHaveCount(3);
      await button(panel(), '清除页面数据搜索').click(); await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await toggle.click(); await expectWorkbenchSaved(page);
      await button(group('variables'), '编辑变量 数量').click();
      await expect(detail().getByLabel('状态初始值 数量', { exact: true })).toHaveValue('1');
      await expect(detail().locator(':scope > header').getByRole('button', { name: '删除变量', exact: true })).toBeVisible();
      assert.ok(await panel().locator('.ui-page-data-catalog').evaluate(element => element.clientHeight <= 260));
      await context.capture('01-unified-data-dark');
    });

    await context.check('新增草稿取消、切换与折叠不串页；一项变量可一次撤销重做', async () => {
      await button(group('variables'), '新建页面变量').click();
      await detail().getByLabel('变量名称', { exact: true }).fill('尚未提交');
      await button(group('inputs'), '编辑页面输入 数量').click();
      await button(group('variables'), '新建页面变量').click();
      await expect(detail().getByLabel('变量名称', { exact: true })).toHaveValue('尚未提交');
      await detail().getByLabel('变量名称', { exact: true }).press('Escape');
      await expect(panel().getByRole('form')).toHaveCount(0); await expectWorkbenchSaved(page);
      await button(group('variables'), '新建页面变量').click(); await detail().getByLabel('变量名称', { exact: true }).fill('不带到另一页');
      await open(ids.other); await expect(panel().getByRole('form')).toHaveCount(0);
      await open(); await button(group('variables'), '新建页面变量').click();
      await detail().getByLabel('变量名称', { exact: true }).fill('购买数量');
      await chooseType(detail(), '变量类型', '数值');
      await button(detail(), '创建变量').click();
      await expect(button(group('variables'), '编辑变量 购买数量')).toBeVisible();
      await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect(button(group('variables'), '编辑变量 购买数量')).toHaveCount(0);
      await page.getByRole('button', { name: '重做', exact: true }).click(); await expect(button(group('variables'), '编辑变量 购买数量')).toBeVisible();
      const saved = await context.save();
      assert.equal(saved.blueprints.length, initial.blueprints.length);
      assert.equal(saved.variables.length, initial.variables.length);
      assert.equal(saved.ui.pageVariables?.[ids.other], undefined);
      assert.equal(saved.ui.pageVariables?.[ids.page]?.find(variable => variable.name === '购买数量')?.initial, 0);
    });

    await context.check('接口类型影响保留真实引用，变量与同名输入输出互不混淆', async () => {
      await button(group('inputs'), '编辑页面输入 数量').click();
      await detail().getByLabel('数量 · 默认值', { exact: true }).fill('12'); await detail().getByLabel('数量 · 默认值', { exact: true }).press('Tab');
      await chooseType(detail(), '数量 · 类型', '开关');
      const impact = detail().getByRole('alertdialog', { name: '修改页面接口影响', exact: true });
      await expect(impact).toContainText('商店数据');
      await context.capture('02-interface-impact');
      await button(impact, '保留原定义').click();
      await chooseType(detail(), '数量 · 类型', '开关'); await button(impact, '确认修改页面接口').click();
      let saved = await context.save();
      assert.equal(saved.blueprints.find(graph => graph.id === ids.graph)!.nodes.find(node => node.id === ids.reader)!.pins.find(pin => pin.id === 'value')!.dataType, 'boolean');
      await page.getByRole('button', { name: '撤销', exact: true }).click();
      saved = await context.save();
      assert.equal(uiPageInterface(saved, ids.page)?.inputs.find(input => input.id === ids.input)?.defaultValue, 12);
      assert.equal(saved.ui.pageVariables![ids.page].find(variable => variable.id === ids.variable)?.initial, 1);
      assert.equal(uiPageInterface(saved, ids.page)?.outputs.find(output => output.id === ids.output)?.defaultValue, 0);
      await button(group('variables'), '编辑变量 数量').click();
      await detail().getByLabel('状态初始值 数量', { exact: true }).fill('3'); await detail().getByLabel('状态初始值 数量', { exact: true }).press('Tab');
      await context.save();
    });

    await context.check('从设置定位同一页面变量，事件图读取与真实拖动保持引用身份', async () => {
      await button(panel(), '在事件图中使用页面数据').click();
      const directory = page.getByLabel('我的界面', { exact: true });
      const eventDetail = page.locator('.ui-event-details .ui-event-detail:visible');
      await expect(eventDetail.getByLabel('状态初始值 数量', { exact: true })).toHaveValue('3');
      await expect(directory.locator('[data-page-data-group]')).toHaveCount(3);
      await expect(directory.getByLabel('蓝图变量', { exact: true }).getByRole('button', { name: '编辑变量 数量', exact: true })).toHaveCount(0);
      await button(eventDetail, '读取 数量').click();
      let saved = await context.save();
      assert.ok(saved.blueprints.find(graph => graph.id === ids.graph)!.nodes.some(node => node.type === 'getVariable' && node.properties.scope === 'page' && node.properties.variableId === ids.variable));
      const target = directory.getByRole('button', { name: '编辑页面输入 提示文字', exact: true });
      await target.scrollIntoViewIfNeeded();
      const source = await target.boundingBox(), canvas = await page.locator('.ui-event-canvas .react-flow__pane').boundingBox();
      assert.ok(source && canvas);
      await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2); await page.mouse.down();
      await page.mouse.move(source.x + source.width / 2 - 12, source.y + source.height / 2 + 2, { steps: 3 });
      await page.mouse.move(canvas.x + canvas.width * .7, canvas.y + canvas.height * .65, { steps: 16 }); await page.mouse.up();
      await expect(page.locator('.react-flow__node').filter({ hasText: '提示文字' })).not.toHaveCount(0);
      saved = await context.save();
      const text = uiPageInterface(saved, ids.page)!.inputs.find(input => input.name === '提示文字')!;
      assert.ok(saved.blueprints.find(graph => graph.id === ids.graph)!.nodes.some(node => node.type === 'getPageInput' && node.properties.parameterId === text.id));
      await directory.getByRole('button', { name: '编辑页面输出 确认购买', exact: true }).click();
      await eventDetail.getByLabel('确认购买 · 默认值', { exact: true }).selectOption('true');
      await context.capture('03-event-data-directory');
      await open(); await button(group('outputs'), '编辑页面输出 确认购买').click();
      await expect(detail().getByLabel('确认购买 · 默认值', { exact: true })).toHaveValue('true');
    });

    await context.check('新增输出、删除与撤销，未知接口保留定义并可编辑页面变量', async () => {
      await button(group('outputs'), '新增页面输出').click(); await detail().getByLabel('页面参数名称', { exact: true }).fill('购买备注');
      await button(detail(), '创建参数').click();
      await button(detail(), '删除页面参数 购买备注').click(); await button(detail().getByRole('alertdialog'), '确认修改页面接口').click();
      await expect(button(group('outputs'), '编辑页面输出 购买备注')).toHaveCount(0);
      await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect(button(group('outputs'), '编辑页面输出 购买备注')).toBeVisible();
      await open(ids.future); await expect(panel()).toContainText('999');
      await button(group('variables'), '新建页面变量').click(); await detail().getByLabel('变量名称', { exact: true }).fill('独立变量'); await button(detail(), '创建变量').click();
      assert.equal((await context.save()).ui.pageInterfaces![ids.future].version, 999);
      await open('ui:messageBox');
      await button(group('inputs'), '编辑页面输入 提示文字').click();
      await expect(detail()).toContainText('系统固定');
      await expect(detail().getByRole('textbox')).toHaveCount(0);
      await button(panel(), '弹窗调用设置…').click(); await expect(detail()).toContainText('弹窗调用设置');
      await context.capture('04-dialog-contract-details');
    });

    await context.check('深浅主题199px窄栏的目录与详情清楚，键盘可选择成员', async () => {
      await open();
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme); await context.narrowTo199();
        const row = button(group('variables'), '编辑变量 数量'); await row.focus(); await row.press('Enter');
        await expect(detail().getByLabel('状态初始值 数量', { exact: true })).toHaveValue('3');
        await detail().getByLabel('状态初始值 数量', { exact: true }).scrollIntoViewIfNeeded();
        await context.assertNoHorizontalOverflow(theme, settings());
        await context.capture('05-' + theme + '-199');
      }
      await context.restoreWidth();
      await button(group('inputs'), '编辑页面输入 数量').click();
      await panel().getByRole('searchbox', { name: '搜索页面数据' }).scrollIntoViewIfNeeded();
      await context.capture('06-data-light');
    });

    await context.check('宽栏目录与详情并排，搜索隐藏成员不丢当前编辑对象', async () => {
      await context.setWindowWidth(1800);
      const divider = page.getByRole('separator', { name: '调整右侧面板宽度', exact: true });
      const bounds = await divider.boundingBox(); assert.ok(bounds);
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2); await page.mouse.down();
      await page.mouse.move(1800 - 610, bounds.y + bounds.height / 2, { steps: 15 }); await page.mouse.up();
      await expect.poll(() => panel().locator('.ui-page-data-layout').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length)).toBe(2);
      await panel().getByRole('searchbox', { name: '搜索页面数据' }).fill('不存在的成员');
      await expect(detail().getByLabel('数量 · 默认值', { exact: true })).toHaveValue('12');
      await button(panel(), '清除页面数据搜索').click();
      await context.assertNoHorizontalOverflow('并排页面数据', panel());
      await context.capture('07-wide-data');
      await context.restoreWidth();
    });

    await context.check('保存重开保留定义与节点，页面数据和本次蓝图变量仍独立', async () => {
      const saved = await context.save(); await context.reopen(); page = context.page; await open();
      await button(group('variables'), '编辑变量 数量').click(); await expect(detail().getByLabel('状态初始值 数量', { exact: true })).toHaveValue('3');
      const restored = await context.read();
      assert.deepEqual(restored.ui.pageVariables, saved.ui.pageVariables);
      assert.deepEqual(restored.ui.pageInterfaces, saved.ui.pageInterfaces);
      assert.deepEqual(restored.blueprints, saved.blueprints);
      assert.equal(restored.blueprints.find(graph => graph.id === ids.graph)!.localVariables?.[0].name, '本次计算');
      context.evidence.identities = ids;
    });
  },
} } });
