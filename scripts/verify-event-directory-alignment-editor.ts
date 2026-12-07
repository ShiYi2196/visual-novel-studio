import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { createProject } from '../src/core/model';
import { createCustomUiPage } from '../src/core/game-flow';
import { createBlueprintVariable } from '../src/core/blueprint-state';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createUiPageParameter } from '../src/core/ui-page-interface';
import { withStoredTextFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openUiPageSettings } from './lib/ui-design-controls';

const ids = { empty: '', page: '', graph: '', variable: '', local: '', input: '', output: '' };
await runDesktopAcceptance({ artifactFolder: 'event-parameter-groups-2026-12-07', label: '事件图目录', modules: { directory: {
  fixture({ name }) {
    const project = createProject(name);
    ids.empty = createCustomUiPage(project, '空白目录').id;
    ids.page = createCustomUiPage(project, '商店页面').id;
    ids.graph = project.blueprints.find(graph => graph.uiPageId === ids.page)!.id;
    ids.input = createUiPageParameter(project, ids.page, 'inputs', '数量', 'number').id;
    ids.output = createUiPageParameter(project, ids.page, 'outputs', '数量', 'number').id;
    ids.variable = createBlueprintVariable(project, { scope: 'page', pageId: ids.page }, '数量', 'number', 1).id;
    ids.local = createBlueprintVariable(project, { scope: 'call', graphId: ids.graph }, '数量', 'number', 2).id;
    project.variables = [
      { id: 'qa_quantity', name: '数量', type: 'number', initial: 3, persistent: false, parameterSetId: 'parameters_story' },
      { id: 'qa_unlocked', name: '已解锁', type: 'boolean', initial: true, persistent: true, parameterSetId: 'parameters_story' },
    ];
    synchronizeBlueprintSignatures(project);
    return withStoredTextFormat(project);
  },
  async run(context) {
    let page = context.page;
    const button = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true });
    const directory = () => page.getByLabel('我的界面', { exact: true });
    const group = (key: string) => directory().locator(`[data-page-data-group="${key}"]`);
    const local = () => directory().getByLabel('蓝图变量', { exact: true });
    const parameters = () => directory().getByLabel('引用参数', { exact: true });
    const detail = () => page.locator('.ui-event-details .ui-event-detail:visible');
    const toggle = (name: string) => directory().locator('.ui-library-toggle').filter({ has: page.locator('span', { hasText: new RegExp('^' + name + '$') }) });
    const fold = async (name: string, collapsed: boolean) => {
      const control = toggle(name);
      if (await control.getAttribute('aria-expanded') !== String(!collapsed)) await control.click();
    };
    const open = async (pageId = ids.page) => {
      await context.design(pageId);
      await page.getByLabel('界面编辑模式').getByRole('button', { name: '事件图', exact: true }).click();
      await expect(directory()).toBeVisible();
      for (const name of ['对象', '事件', '动画']) await fold(name, true);
      for (const name of ['输入', '页面变量', '输出', '蓝图变量', '引用参数']) await fold(name, false);
    };
    const aligned = async (label: string) => {
      const rows = await directory().locator('.ui-library-heading').evaluateAll(elements => elements.map(element => {
        const toggle = element.querySelector<HTMLElement>('.ui-library-toggle')!;
        const name = toggle.querySelector<HTMLElement>('span')!, count = toggle.querySelector<HTMLElement>('small')!;
        const box = element.getBoundingClientRect(), text = name.getBoundingClientRect(), number = count.getBoundingClientRect();
        const action = element.querySelector<HTMLElement>('.ui-library-actions > button')?.getBoundingClientRect();
        return { name: name.textContent, left: box.left, right: box.right, height: box.height, label: text.left, count: number.right, action: action?.right };
      }));
      assert.deepEqual(rows.map(row => row.name), ['对象', '事件', '动画', '输入', '页面变量', '输出', '蓝图变量', '引用参数']);
      for (const key of ['left', 'right', 'height', 'label', 'count'] as const) assert.ok(Math.max(...rows.map(row => row[key])) - Math.min(...rows.map(row => row[key])) <= 1, label + ':' + key + ':' + JSON.stringify(rows));
      const actions = rows.flatMap(row => row.action === undefined ? [] : [row.action]);
      assert.ok(Math.max(...actions) - Math.min(...actions) <= 1, label + ':action');
      context.evidence[label] = rows;
      await context.assertNoHorizontalOverflow(label, directory());
    };
    const initial = await context.read();
    assert.deepEqual(validateProject(initial), []);

    await context.check('空目录无数据外层、重复来源或空提示，全部分组同级对齐', async () => {
      await open(ids.empty);
      await expect(toggle('数据')).toHaveCount(0);
      await expect(directory().getByText('引用其他数据', { exact: true })).toHaveCount(0);
      await expect(directory().getByLabel('变量数据来源', { exact: true })).toHaveCount(0);
      await expect(directory().locator('.blueprint-member-empty')).toHaveCount(0);
      for (const key of ['inputs', 'variables', 'outputs']) await expect(group(key).locator('.ui-library-toggle small')).toHaveText('0');
      await aligned('empty-dark');
      await context.capture('01-empty-dark', page.locator('.ui-event-directory'));
      assert.deepEqual(await context.save(), initial);
    });

    await context.check('同名输入、页面变量、输出、蓝图变量只各出现一次，搜索保留详情', async () => {
      await open();
      await button(group('inputs'), '编辑页面输入 数量').click();
      await expect(detail().getByLabel('数量 · 默认值', { exact: true })).toBeVisible();
      await button(group('variables'), '编辑变量 数量').click();
      await expect(detail().getByLabel('状态初始值 数量', { exact: true })).toHaveValue('1');
      await button(group('outputs'), '编辑页面输出 数量').click();
      await expect(detail()).toContainText('页面输出');
      await button(local(), '编辑变量 数量').click();
      await expect(detail().getByLabel('状态初始值 数量', { exact: true })).toHaveValue('2');
      await expect(directory().locator('[data-state-details-id]')).toHaveCount(0);
      await fold('蓝图变量', true);
      await directory().getByRole('textbox', { name: '搜索我的界面', exact: true }).fill('数量');
      await expect(button(local(), '编辑变量 数量')).toBeVisible();
      await directory().getByRole('textbox', { name: '搜索我的界面', exact: true }).fill('不存在');
      await expect(detail().getByLabel('状态初始值 数量', { exact: true })).toHaveValue('2');
      await button(directory(), '清除目录搜索').click();
      await expect(button(local(), '编辑变量 数量')).toBeHidden();
      await fold('蓝图变量', false);
    });

    await context.check('草稿折叠与切换后保留，新增蓝图变量可一次撤销重做', async () => {
      await button(local(), '新建蓝图变量').click();
      await detail().getByLabel('变量名称', { exact: true }).fill('临时结果');
      await fold('蓝图变量', true);
      await button(group('variables'), '编辑变量 数量').click();
      await fold('蓝图变量', false);
      await button(local(), '新建蓝图变量').click();
      await expect(detail().getByLabel('变量名称', { exact: true })).toHaveValue('临时结果');
      await button(detail(), '创建变量').click();
      await expect(button(local(), '编辑变量 临时结果')).toBeVisible();
      await page.getByRole('button', { name: '撤销', exact: true }).click();
      await expect(button(local(), '编辑变量 临时结果')).toHaveCount(0);
      await page.getByRole('button', { name: '重做', exact: true }).click();
      await expect(button(local(), '编辑变量 临时结果')).toBeVisible();
    });

    await context.check('共享与本机参数共用引用目录，读取和真实拖入保留各自作用域', async () => {
      await expect(parameters().locator('.blueprint-member-select')).toHaveCount(2);
      await button(parameters(), '编辑变量 数量').click();
      await expect(detail()).toContainText('随存档保存');
      await expect(detail().getByRole('textbox')).toHaveCount(0);
      await button(detail(), '读取 数量').click();
      await button(parameters(), '编辑变量 已解锁').click();
      await expect(detail()).toContainText('保存在本机');
      await button(detail(), '设置 已解锁').click();
      const row = button(parameters(), '编辑变量 已解锁'); await row.scrollIntoViewIfNeeded();
      const origin = await row.boundingBox(), canvas = await page.locator('.ui-event-canvas .react-flow__pane').boundingBox();
      assert.ok(origin && canvas);
      await page.keyboard.down('Control');
      try {
        await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2); await page.mouse.down();
        await page.mouse.move(origin.x + origin.width / 2 - 12, origin.y + origin.height / 2 + 2, { steps: 3 });
        await page.mouse.move(canvas.x + canvas.width * .65, canvas.y + canvas.height * .65, { steps: 16 }); await page.mouse.up();
      } finally { await page.keyboard.up('Control'); }
      const saved = await context.save(), nodes = saved.blueprints.find(graph => graph.id === ids.graph)!.nodes;
      for (const [type, scope, variableId] of [['getVariable', 'project', 'qa_quantity'], ['setVariable', 'player', 'qa_unlocked'], ['getVariable', 'player', 'qa_unlocked']]) assert.ok(nodes.some(node => node.type === type && node.properties.scope === scope && node.properties.variableId === variableId));
      assert.deepEqual(saved.variables, initial.variables);
      await button(parameters(), '编辑变量 已解锁').click();
      await button(detail(), '定位参数定义').click();
      await expect(page.locator('[data-workspace-tab="variables"]')).toHaveAttribute('aria-pressed', 'true');
      await open();
      await aligned('populated-dark');
      await context.capture('02-populated-dark');
    });

    await context.check('深浅主题窄目录中标题、计数和加号对齐，键盘与分组折叠可用', async () => {
      const divider = page.getByRole('separator', { name: '调整事件图目录宽度', exact: true });
      await divider.press('Home');
      await expect(divider).toHaveAttribute('aria-valuenow', await divider.getAttribute('aria-valuemin') ?? '');
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme);
        await button(local(), '编辑变量 数量').focus(); await button(local(), '编辑变量 数量').press('Enter');
        await expect(detail().getByLabel('状态初始值 数量', { exact: true })).toHaveValue('2');
        await aligned(theme + '-narrow');
        await context.capture('03-' + theme + '-narrow', page.locator('.ui-event-directory'));
      }
      await divider.dblclick();
      await open(ids.empty); await aligned('empty-light');
      await context.capture('04-empty-light', page.locator('.ui-event-directory'));
    });

    await context.check('保存重开保留引用与折叠，页面设置仍能定位同一页面变量', async () => {
      await open(); await fold('输出', true);
      const saved = await context.save();
      await context.reopen(); page = context.page;
      await context.design(ids.page);
      await page.getByLabel('界面编辑模式').getByRole('button', { name: '事件图', exact: true }).click();
      await expect(toggle('输出')).toHaveAttribute('aria-expanded', 'false');
      const restored = await context.read();
      assert.deepEqual(restored.blueprints, saved.blueprints);
      assert.deepEqual(restored.ui.pageInterfaces, saved.ui.pageInterfaces);
      assert.deepEqual(restored.ui.pageVariables, saved.ui.pageVariables);
      assert.deepEqual(restored.variables, saved.variables);
      await context.design(ids.page); await openUiPageSettings(page, '数据');
      const settings = page.getByLabel('当前页面设置', { exact: true }).filter({ visible: true });
      await button(settings, '编辑变量 数量').click();
      await button(settings, '在事件图中使用页面数据').click();
      await expect(detail().getByLabel('状态初始值 数量', { exact: true })).toHaveValue('1');
      await expect(toggle('数据')).toHaveCount(0);
      context.evidence.identities = ids;
    });
  },
} } });
