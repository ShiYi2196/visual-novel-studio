import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { createProject } from '../../src/core/model';
import { createBlueprintGraph } from '../../src/core/blueprint';
import { addGameRuntimeBuiltin, addGameRuntimeObject } from '../../src/core/game-runtime';
import { uiPageContentKey } from '../../src/core/ui-pages';
import type { DesktopAcceptanceModule } from './modular-desktop-context';

const graphId = 'qa_workbench_local_graph';
const parameterId = 'qa_workbench_music';
const parameterName = '全局音乐等级';
const graphName = '计算当前步骤';
const localName = '本次已完成';

export const workbenchShellAcceptance: DesktopAcceptanceModule = {
  fixture: ({ name }) => {
    const project = createProject(name);
    project.variables.push({ id: parameterId, name: parameterName, type: 'number', initial: .45, persistent: false });
    project.blueprints.push({ ...createBlueprintGraph('function', graphName), id: graphId });
    const object = addGameRuntimeObject(project, '音频服务');
    const audio = addGameRuntimeBuiltin(project, object.id, 'audioSettings');
    audio.builtin!.fields = { musicVolume: { source: 'parameter', parameterId } };
    return project;
  },
  async run(context) {
    const page = () => context.page;
    const button = (name: string) => page().getByRole('button', { name, exact: true });
    const row = () => page().getByRole('group', { name: '创作工作区' });
    const tabs = () => row().locator('[data-workspace-tab]');
    const tab = (id: string) => row().locator(`[data-workspace-tab="${id}"]`);
    const state = () => page().locator('.workbench-save-state');
    const open = async (name: string) => {
      await button('添加页面').click();
      const menu = page().getByRole('dialog', { name: '添加页面', exact: true });
      await menu.getByLabel('搜索编辑页').fill(name);
      await menu.getByRole('button').filter({ has: page().locator('span').filter({ hasText: new RegExp(`^${name}$`, 'u') }) }).click();
      await expect(menu).toBeHidden();
    };

    await context.check('顶部页签可关闭与重开，未保存内容及撤销历史完整保留', async () => {
      await expect(tabs()).toHaveCount(7);
      await open('游戏运行时常驻对象');
      const placement = await tab('gameRuntime').evaluate(element => {
        const selected = element.parentElement!.getBoundingClientRect(), row = element.closest('.reorderable-tabs')!;
        const bounds = row.getBoundingClientRect(), left = bounds.left + row.clientLeft;
        return { left: selected.left - left, right: left + row.clientWidth - selected.right, label: element.textContent };
      });
      assert.ok(placement.left >= -1 && placement.right >= -1, JSON.stringify(placement));
      assert.equal(placement.label, '游戏运行时常驻对象');
      context.evidence.longTabPlacement = placement;
      await button('关闭游戏运行时常驻对象页面').click();
      await tab('script').click();
      const initial = await context.read();
      await button('作品设置').click();
      const settings = page().getByRole('dialog', { name: '作品设置', exact: true });
      await settings.getByRole('textbox', { name: '作品名称', exact: true }).fill(initial.name + '·未保存改名');
      await settings.getByRole('button', { name: '完成', exact: true }).click();
      await expect(state()).toHaveText('未保存');
      await button('关闭资源页面').click();
      await expect(tab('assets')).toHaveCount(0);
      await expect(tab('script')).toHaveAttribute('aria-pressed', 'true');
      await button('关闭剧本页面').click();
      await expect(tab('script')).toHaveCount(0);
      await expect(page().getByRole('dialog', { name: /未保存|保存界面/u })).toHaveCount(0);
      assert.equal((await context.read()).name, initial.name);
      await open('剧本');
      await expect(state()).toHaveText('未保存');
      await button('撤销').click();
      await expect(page().locator('.project-title strong')).toHaveText(initial.name);
      await expect(state()).toHaveText('已保存');
      await button('重做').click();
      await expect(state()).toHaveText('未保存');
      await context.save();
      await context.capture('01-workspace-close-retains-content');
    });

    await context.check('页签排序后按可见相邻页关闭，拖动取消与键盘导航不会误切页', async () => {
      await open('资源');
      await tab('script').click();
      await tab('script').press('ArrowRight');
      await expect(tab('flowchart')).toBeFocused();
      await expect(tab('script')).toHaveAttribute('aria-pressed', 'true');
      await tab('assets').focus();
      await tab('assets').press('Alt+ArrowLeft');
      const order = () => tabs().evaluateAll(elements => elements.map(element => element.getAttribute('data-workspace-tab')));
      const before = await order();
      const origin = await tab('script').boundingBox(), target = await tab('characters').boundingBox();
      assert.ok(origin && target);
      await page().mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
      await page().mouse.down();
      try {
        await expect(tab('script')).toHaveClass(/tab-dragging/u);
        await page().mouse.move(target.x + target.width / 2, target.y + target.height / 2);
        await expect.poll(order).not.toEqual(before);
        await page().keyboard.press('Escape');
      } finally { await page().mouse.up(); }
      await expect.poll(order).toEqual(before);
      await tab('assets').click();
      await button('关闭资源页面').click();
      await expect(tab('ui')).toHaveAttribute('aria-pressed', 'true');
      assert.equal((await context.read()).name, (await page().locator('.project-title strong').textContent()));
    });

    await context.check('关闭最后一页显示空工作区，可由加号重开且重启保留关闭偏好', async () => {
      while (await tabs().count()) {
        const first = row().locator('.workspace-tab-close').first();
        await first.click();
      }
      await expect(page().locator('.workspace-closed-state')).toContainText('从顶部 ＋ 打开工作区');
      await expect(button('添加页面')).toBeFocused();
      await open('剧本');
      await expect(tabs()).toHaveCount(1);
      await expect(tab('script')).toHaveAttribute('aria-pressed', 'true');
      await context.reopen();
      await expect(tabs()).toHaveCount(1);
      await expect(tab('script')).toHaveAttribute('aria-pressed', 'true');
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme); await context.setWindowWidth(1024);
        await button('添加页面').click();
        await context.assertPopoverFits(`工作区加号-${theme}`, page().getByRole('dialog', { name: '添加页面', exact: true }));
        await context.capture(`02-workspace-menu-${theme}`);
        await page().keyboard.press('Escape');
        await expect(button('添加页面')).toBeFocused();
      }
      await context.restoreWidth();
    });

    await context.check('关闭最后一个界面视图后，资源定位仍能重开同一工作区', async () => {
      await open('界面');
      await button('关闭剧本页面').click();
      await button('关闭界面页面').click();
      await expect(page().locator('.workspace-closed-state')).toBeVisible();
      await page().keyboard.press('Control+Space');
      const browser = page().getByRole('region', { name: '资源管理器', exact: true });
      await expect(browser).toBeVisible();
      await browser.getByLabel('资源显示范围', { exact: true }).selectOption('all');
      await browser.getByLabel('搜索资源和蓝图', { exact: true }).fill('标题');
      await browser.locator(`[data-content-key="${uiPageContentKey('ui:main')}"]`).dblclick();
      await expect(tab('ui')).toHaveAttribute('aria-pressed', 'true');
      await expect(page().locator('.workspace-closed-state')).toHaveCount(0);
      await expect(page().getByLabel('设计页面', { exact: true })).toHaveValue('main');
    });

    await context.check('蓝图新变量只属于当前蓝图，共享参数通过引用入口读取', async () => {
      const before = await context.read();
      await open('蓝图');
      await button('蓝图变量').click();
      const variables = page().getByRole('region', { name: '蓝图变量', exact: true });
      await expect(variables.getByLabel('变量数据来源')).toBeHidden();
      await button('新建蓝图变量').click();
      await variables.getByLabel('变量名称', { exact: true }).fill(localName);
      await variables.getByLabel('变量初始值', { exact: true }).selectOption('true');
      await variables.getByRole('button', { name: '创建变量', exact: true }).click();
      await expect(variables.getByRole('button', { name: '编辑变量 ' + localName, exact: true })).toBeVisible();
      const saved = await context.save();
      assert.deepEqual(saved.variables, before.variables);
      assert.deepEqual(saved.blueprints.find(graph => graph.id === graphId)?.localVariables?.map(item => ({ name: item.name, type: item.type, initial: item.initial })), [{ name: localName, type: 'boolean', initial: true }]);
      await variables.locator('.blueprint-data-source > summary').click();
      await variables.getByLabel('变量数据来源').selectOption('project');
      await variables.getByRole('button', { name: '编辑变量 ' + parameterName, exact: true }).click();
      await expect(variables.getByRole('button', { name: '读取 ' + parameterName, exact: true })).toBeEnabled();
      await variables.getByRole('button', { name: '定位参数定义', exact: true }).click();
      await expect(page().getByLabel('参数名称', { exact: true })).toHaveValue(parameterName);
      await context.capture('03-blueprint-parameter-location');
    });

    await context.check('参数使用位置标明实际常驻对象和组件，未试玩不伪造运行值', async () => {
      const inspector = page().getByRole('complementary', { name: '参数设置', exact: true });
      await inspector.locator('summary').filter({ hasText: /^运行值/u }).click();
      await expect(inspector.locator('.parameter-runtime-values')).toContainText('尚无采样');
      await expect(inspector.locator('.parameter-runtime-values')).toContainText('0.45');
      await inspector.locator('summary').filter({ hasText: /^使用位置/u }).click();
      const usage = inspector.getByRole('button', { name: '游戏运行时常驻对象 / 音频服务 / 音频设置', exact: true });
      await expect(usage).toBeVisible();
      await context.capture('04-parameter-uses-and-runtime-empty');
      const windowHandle = await context.app.browserWindow(page());
      try {
        await windowHandle.evaluate((native, parameterId) => {
          native.webContents.send('studio:runtime', { kind: 'preview', phase: 'compiling', message: '隔离采样呈现验收', sessionId: 'qa_observation_current' });
          native.webContents.send('studio:runtime', { kind: 'position', message: '', sessionId: 'qa_observation_current', variables: { [parameterId]: .72 } });
        }, parameterId);
        await expect(inspector.locator('.parameter-runtime-values')).toContainText('0.72');
        await windowHandle.evaluate((native, parameterId) => {
          native.webContents.send('studio:runtime', { kind: 'position', message: '', sessionId: 'qa_observation_retired', variables: { [parameterId]: .99 } });
          native.webContents.send('studio:runtime', { kind: 'preview', phase: 'idle', message: '隔离采样呈现结束', sessionId: 'qa_observation_current' });
        }, parameterId);
        await expect(inspector.locator('.parameter-runtime-values')).toContainText('0.72');
        await expect(inspector.locator('.parameter-runtime-values')).not.toContainText('0.99');
        assert.equal((await context.read()).variables.find(item => item.id === parameterId)?.initial, .45);
        context.evidence.runtimeValuePresentation = { injectedMainProcessPackets: true, nativeProcessStarted: false, accepted: .72, retiredSessionRejected: .99, designInitial: .45 };
        await context.capture('05-runtime-sample-is-readonly');
      } finally { await windowHandle.dispose(); }
      await usage.click();
      await expect(tab('gameRuntime')).toHaveAttribute('aria-pressed', 'true');
      await expect(page().locator('[data-game-runtime-editor]')).toBeVisible();
      await button('关闭游戏运行时常驻对象页面').click();
      await expect(tab('gameRuntime')).toHaveCount(0);
      await open('游戏运行时常驻对象');
      await expect(tab('gameRuntime')).toHaveAttribute('aria-pressed', 'true');
      await context.save();
    });
  },
};
