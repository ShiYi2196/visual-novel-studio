import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { createProject } from '../src/core/model';
import { createCustomUiPage } from '../src/core/game-flow';
import { createBlueprintVariable } from '../src/core/blueprint-state';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { withStoredTextFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';

const ids = { page: '', graph: '' };
await runDesktopAcceptance({ artifactFolder: 'event-parameter-groups-2026-12-07', label: '引用参数分组', modules: { groups: {
  fixture({ name }) {
    const project = createProject(name);
    ids.page = createCustomUiPage(project, '商店页面').id;
    ids.graph = project.blueprints.find(graph => graph.uiPageId === ids.page)!.id;
    createBlueprintVariable(project, { scope: 'page', pageId: ids.page }, '选中商品', 'number', 0);
    createBlueprintVariable(project, { scope: 'call', graphId: ids.graph }, '本次价格', 'number', 0);
    project.parameterSets = [
      { id: 'qa_bag', name: '背包属性', kind: 'story' },
      { id: 'qa_long', name: '跨周目收藏与探索解锁参数', kind: 'story' },
      { id: 'qa_empty', name: '空参数集', kind: 'story' },
    ];
    project.variables = [
      { id: 'qa_gold', name: '金币', type: 'number', initial: 10, persistent: false, parameterSetId: 'qa_bag' },
      { id: 'qa_unlocked', name: '背包解锁', type: 'boolean', initial: false, persistent: true, parameterSetId: 'qa_bag' },
      { id: 'qa_chapter', name: '章节进度', type: 'number', initial: 1, persistent: false },
      { id: 'qa_volume', name: '主音量', type: 'number', initial: 0.8, persistent: true, parameterSetId: 'parameters_game' },
      { id: 'qa_collection', name: '收藏数量', type: 'number', initial: 0, persistent: true, parameterSetId: 'qa_long' },
    ];
    synchronizeBlueprintSignatures(project);
    return withStoredTextFormat(project);
  },
  async run(context) {
    let page = context.page;
    const button = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true });
    const directory = () => page.getByLabel('我的界面', { exact: true });
    const references = () => directory().getByLabel('引用参数', { exact: true });
    const group = (id: string) => references().locator(`[data-parameter-set-id="${id}"]`);
    const toggle = (id: string) => group(id).locator('.blueprint-parameter-group-toggle');
    const detail = () => page.locator('.ui-event-details .ui-event-detail:visible');
    const search = () => directory().getByRole('textbox', { name: '搜索我的界面', exact: true });
    const fold = async (id: string, collapsed: boolean) => {
      if (await toggle(id).getAttribute('aria-expanded') !== String(!collapsed)) await toggle(id).click();
    };
    const open = async () => {
      await context.design(ids.page);
      await page.getByLabel('界面编辑模式').getByRole('button', { name: '事件图', exact: true }).click();
      for (const name of ['对象', '事件', '动画']) {
        const heading = directory().locator('.ui-library-toggle').filter({ has: page.locator('span', { hasText: new RegExp('^' + name + '$') }) });
        if (await heading.getAttribute('aria-expanded') === 'true') await heading.click();
      }
      await expect(references()).toBeVisible();
    };
    const initial = await context.read();
    assert.deepEqual(validateProject(initial), []);

    await context.check('引用目录按原参数集分组，同组保留不同保存方式，浏览不改工程', async () => {
      await open();
      await expect(references().locator('.blueprint-parameter-group')).toHaveCount(4);
      await expect(group('qa_empty')).toHaveCount(0);
      await expect(group('qa_bag').locator('.blueprint-member-select')).toHaveCount(2);
      await expect(toggle('qa_bag').locator('small')).toHaveText('2');
      await button(group('qa_bag'), '编辑变量 金币').click();
      await expect(detail()).toContainText('随存档保存');
      await button(group('qa_bag'), '编辑变量 背包解锁').click();
      await expect(detail()).toContainText('保存在本机');
      await expect(directory().getByText('引用其他数据', { exact: true })).toHaveCount(0);
      assert.deepEqual(await context.save(), initial);
      await toggle('qa_long').scrollIntoViewIfNeeded();
      await context.capture('01-groups-dark');
    });

    await context.check('分组独立折叠，搜索参数集或成员临时展开，清空恢复浏览状态和详情', async () => {
      await fold('qa_bag', true);
      await expect(button(group('qa_bag'), '编辑变量 金币')).toHaveCount(0);
      await expect(detail()).toContainText('保存在本机');
      await search().fill('金币');
      await expect(references().locator('.blueprint-parameter-group')).toHaveCount(1);
      await expect(toggle('qa_bag').locator('small')).toHaveText('1/2');
      await expect(button(group('qa_bag'), '编辑变量 金币')).toBeVisible();
      await fold('qa_bag', true);
      await search().fill('背包属性');
      await expect(group('qa_bag').locator('.blueprint-member-select')).toHaveCount(2);
      await search().fill('没有这个参数');
      await expect(references().getByText('无匹配项', { exact: true })).toBeVisible();
      await expect(detail()).toContainText('背包解锁');
      await search().fill('');
      await expect(toggle('qa_bag')).toHaveAttribute('aria-expanded', 'false');
      await search().fill('金币');
      await expect(toggle('qa_bag')).toHaveAttribute('aria-expanded', 'true');
      await toggle('qa_bag').scrollIntoViewIfNeeded();
      await context.capture('02-group-search');
      await search().fill('');
      assert.deepEqual(await context.save(), initial);
    });

    await context.check('折叠组不参与成员键盘导航，读取与真实拖入保持原参数作用域', async () => {
      await fold('qa_bag', true);
      const volume = button(group('parameters_game'), '编辑变量 主音量');
      await volume.focus(); await volume.press('ArrowDown');
      await expect(button(group('qa_long'), '编辑变量 收藏数量')).toBeFocused();
      await fold('qa_bag', false);
      await button(group('qa_bag'), '编辑变量 金币').click();
      await button(detail(), '读取 金币').click();
      const row = button(group('qa_bag'), '编辑变量 背包解锁');
      await row.scrollIntoViewIfNeeded();
      const origin = await row.boundingBox(), canvas = await page.locator('.ui-event-canvas .react-flow__pane').boundingBox();
      assert.ok(origin && canvas);
      await page.keyboard.down('Control');
      try {
        await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2); await page.mouse.down();
        await page.mouse.move(origin.x + origin.width / 2 - 12, origin.y + origin.height / 2 + 2, { steps: 3 });
        await page.mouse.move(canvas.x + canvas.width * .65, canvas.y + canvas.height * .65, { steps: 16 }); await page.mouse.up();
      } finally { await page.keyboard.up('Control'); }
      const saved = await context.save(), nodes = saved.blueprints.find(graph => graph.id === ids.graph)!.nodes;
      for (const [scope, variableId] of [['project', 'qa_gold'], ['player', 'qa_unlocked']]) assert.ok(nodes.some(node => node.type === 'getVariable' && node.properties.scope === scope && node.properties.variableId === variableId));
      assert.deepEqual(saved.variables, initial.variables);
      await button(group('qa_bag'), '编辑变量 背包解锁').click();
      await button(detail(), '设置 背包解锁').click();
      await page.getByRole('button', { name: '撤销', exact: true }).click();
      await page.getByRole('button', { name: '重做', exact: true }).click();
      const afterRedo = await context.save();
      assert.ok(afterRedo.blueprints.find(graph => graph.id === ids.graph)!.nodes.some(node => node.type === 'setVariable' && node.properties.variableId === 'qa_unlocked' && node.properties.scope === 'player'));
    });

    await context.check('定位原定义后重命名参数集，目录同步名称且按稳定ID保留折叠', async () => {
      await button(group('qa_bag'), '编辑变量 金币').click();
      await fold('qa_bag', true);
      await button(detail(), '定位参数定义').click();
      await expect(page.locator('[data-workspace-tab="variables"]')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByLabel('参数设置', { exact: true })).toContainText('金币');
      const name = page.getByRole('textbox', { name: '参数集名称', exact: true });
      await name.fill('旅行背包'); await name.press('Enter');
      await open();
      await expect(toggle('qa_bag')).toHaveAttribute('aria-label', '参数集 旅行背包');
      await expect(toggle('qa_bag')).toHaveAttribute('aria-expanded', 'false');
      const saved = await context.save();
      assert.deepEqual(saved.variables, initial.variables);
      assert.equal(saved.parameterSets!.find(set => set.id === 'qa_bag')!.name, '旅行背包');
      await fold('qa_bag', false);
    });

    await context.check('深浅主题窄目录保留层级、长组名和计数，折叠按钮可键盘操作', async () => {
      const divider = page.getByRole('separator', { name: '调整事件图目录宽度', exact: true });
      await divider.press('Home');
      await expect(divider).toHaveAttribute('aria-valuenow', await divider.getAttribute('aria-valuemin') ?? '');
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme);
        await toggle('qa_bag').focus(); await toggle('qa_bag').press('Enter');
        await expect(toggle('qa_bag')).toHaveAttribute('aria-expanded', 'false');
        await toggle('qa_bag').press('Enter');
        await expect(toggle('qa_bag')).toHaveAttribute('aria-expanded', 'true');
        await context.assertNoHorizontalOverflow(theme, directory());
        const geometries = await references().locator('.blueprint-parameter-group-toggle').evaluateAll(elements => elements.map(element => {
          const box = element.getBoundingClientRect(), label = element.querySelector('span')!.getBoundingClientRect(), count = element.querySelector('small')!.getBoundingClientRect();
          return { left: box.left, right: box.right, label: label.left, count: count.right, overlap: label.right > count.left };
        }));
        for (const key of ['left', 'right', 'label', 'count'] as const) assert.ok(Math.max(...geometries.map(row => row[key])) - Math.min(...geometries.map(row => row[key])) <= 1);
        assert.ok(geometries.every(row => !row.overlap));
        context.evidence[theme] = geometries;
        await toggle('qa_long').scrollIntoViewIfNeeded();
        await expect(toggle('qa_long')).toBeInViewport();
        await context.capture('03-' + theme + '-narrow', page.locator('.ui-event-directory'));
      }
      await divider.dblclick();
      await toggle('qa_long').scrollIntoViewIfNeeded();
      await context.capture('04-groups-light');
    });

    await context.check('保存重开保留分组折叠、原参数、页面变量与蓝图变量', async () => {
      await fold('qa_bag', true);
      const saved = await context.save();
      await context.reopen(); page = context.page;
      await open();
      await expect(toggle('qa_bag')).toHaveAttribute('aria-expanded', 'false');
      const restored = await context.read();
      assert.deepEqual(restored.variables, saved.variables);
      assert.deepEqual(restored.parameterSets, saved.parameterSets);
      assert.deepEqual(restored.ui.pageVariables, saved.ui.pageVariables);
      assert.deepEqual(restored.blueprints, saved.blueprints);
      context.evidence.identities = ids;
    });
  },
} } });
