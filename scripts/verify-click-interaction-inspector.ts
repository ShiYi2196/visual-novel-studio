import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { createProject } from '../src/core/model';
import { uiActionSlotsProjectFormat } from '../src/core/project-format';
import { createUiBuiltinMount, uiBuiltinCornerBadge } from '../src/core/ui-builtin-components';
import { uiButtonClickPlan } from '../src/core/ui-click-steps';
import { uiClickExecutionSteps } from '../src/core/ui-component-click-order';
import { uiPageComponents } from '../src/core/ui-logic';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { attachRouteComponent } from './lib/route-component-fixture';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { expectWorkbenchSaved } from './lib/ui-design-controls';

const pageId = 'ui:main';
async function open(details: Locator) {
  await openDisclosureAncestors(details.locator(':scope > summary'));
}

async function openRemovalMenu(card: Locator) {
  const menu = card.locator(':scope > .ui-card-header-menu .ui-card-menu');
  await expect(card.locator('.ui-card-menu-reason')).toHaveCount(0);
  await menu.locator(':scope > summary').click();
  const remove = menu.getByRole('menuitem', { name: '移除点击交互组件', exact: true });
  await expect(remove).toBeDisabled();
  await expect(remove).toHaveAccessibleDescription(/仍引用/);
  const reason = menu.locator('.ui-card-menu-reason').filter({ hasText: '仍引用' });
  await expect(reason).toBeVisible();
  await reason.scrollIntoViewIfNeeded();
  await expect(reason).toBeInViewport();
  return menu;
}

await runDesktopAcceptance({
  artifactFolder: 'inspector-action-sources-2026-12-02', label: '点击操作与来源', modules: { inspector: {
    fixture({ name }) {
      const project = createProject(name);
      const addButton = (label: string, parentId?: string) => {
        const root = insertUiObject(project, pageId, undefined, { name: label, parentId });
        return { root, click: addUiObjectComponent(project, pageId, root.id, 'button') };
      };
      const start = addButton('标题入口'), modern = addButton('返回入口'), paused = addButton('暂停来源的按钮');
      const other = addButton('帮助入口', start.root.id);
      start.root.controller = { version: 1, routes: [{ kind: 'action', action: 'preferences', targetId: other.click.id }, { kind: 'action', action: 'start', targetId: start.click.id }] };
      const host = insertUiObject(project, pageId, undefined, { name: '菜单行为' });
      attachRouteComponent(project, host, [{ kind: 'action', action: 'preferences', targetId: modern.click.id }]);
      paused.click.action = 'start';
      paused.root.controller = { version: 1, enabled: false, routes: [{ kind: 'action', action: 'quit', targetId: paused.click.id }] };
      addButton('普通按钮').click.action = 'preferences';
      return project;
    },
    async run(context) {
      const { page, check, capture } = context;
      await context.design(pageId);
      const before = await context.save();
      const afterSequence = { ...before, schemaVersion: uiActionSlotsProjectFormat };
      const panel = page.locator('.ui-inspector-shell .inspector-scroll:visible');
      const group = (id: string) => panel.locator(`details[data-ui-inspector-group="${id}"]`);
      const dialog = page.getByRole('dialog', { name: '页面接线', exact: true });
      const undo = page.getByRole('button', { name: '撤销', exact: true });
      const peers = uiPageComponents(before, pageId);
      const owner = (name: string) => peers.find(item => item.objectRoot && item.name === name)!;
      const receiver = (rootId: string) => peers.find(item => item.objectId === rootId && item.kind === 'button')!;
      const select = async (name: string) => {
        const root = owner(name), click = receiver(root.id);
        await context.selectObject(root.id);
        const card = panel.locator(`[data-ui-object-components="${root.id}"] [data-ui-object-component="${click.id}"]`);
        await open(group(`member-${click.id}`));
        await expect(card.locator(`[data-ui-click-steps="${click.id}"]`)).toBeVisible();
        return { card, root, click };
      };
      await check('开始新游戏直达当前接线，可改接、撤销并返回按钮', async () => {
        const { card, root, click } = await select('标题入口');
        await expect(card.getByText('开始新游戏', { exact: true }).filter({ visible: true })).toHaveCount(1);
        await expect(card.locator('[data-ui-click-external="pageLogic"] strong')).toHaveText('开始新游戏');
        await expect(card.getByRole('note', { name: '控制器来源' })).toHaveCount(0);
        await expect(card.getByRole('button', { name: '添加操作' })).toHaveCount(0);
        await expect(card.getByRole('button', { name: '选择点击时动作' })).toHaveCount(0);
        await expect(panel.locator('[data-ui-inspector-group^="legacy-component-"]')).toHaveCount(0);
        await expect(panel.getByText('旧版配置', { exact: true })).toHaveCount(0);
        await capture('01-点击时-开始新游戏', card);
        const trigger = card.getByRole('button', { name: '查看开始新游戏的来源', exact: true });
        await trigger.click();
        const wiring = dialog.locator(`[data-ui-page-controller="${root.id}"]`);
        const target = wiring.getByRole('combobox', { name: '开始新游戏目标组件', exact: true });
        await expect(target).toBeFocused(); await expect(target).toHaveValue(click.id);
        await expect(dialog.locator('[data-ui-controller-route]')).toHaveCount(1);
        await capture('02-开始新游戏接线', dialog);
        await dialog.getByRole('button', { name: '管理全部接线' }).click();
        await expect(dialog.locator('[data-ui-controller-route]')).toHaveCount(2);
        await expect(wiring.getByRole('combobox', { name: '打开设置界面目标组件', exact: true })).toHaveValue(receiver(owner('帮助入口').id).id);
        await page.keyboard.press('Escape'); await expect(trigger).toBeFocused();
        assert.deepEqual(await context.save(), before);
        await trigger.click();
        const replacement = receiver(owner('普通按钮').id);
        await target.selectOption(replacement.id);
        await expect(target).toHaveValue(replacement.id);
        await dialog.getByRole('button', { name: '关闭页面接线' }).click();
        const changed = await context.save();
        const expected = structuredClone(before);
        expected.ui.components.find(item => item.id === root.id)!.controller!.routes[1].targetId = replacement.id;
        assert.deepEqual(changed, expected);
        await undo.click();
        assert.deepEqual(await context.save(), before);
      });
      await check('对象菜单整理接线到原目标点击组件，并能一次撤销', async () => {
        const { root, card } = await select('标题入口');
        const menu = panel.locator('.ui-inspector-title-row .ui-card-menu');
        await menu.locator('summary').click();
        await menu.getByRole('menuitem', { name: '编辑页面接线…', exact: true }).click();
        await expect(dialog.locator('[data-ui-controller-route]')).toHaveCount(2);
        await dialog.getByRole('button', { name: '整理到各组件', exact: true }).click();
        await expect(dialog).toBeHidden();
        await expect(card.getByRole('button', { name: '选择点击时动作', exact: true })).toHaveText('开始新游戏');
        const expected = structuredClone(before);
        delete expected.ui.components.find(item => item.id === root.id)!.controller;
        for (const route of root.controller!.routes) {
          assert.ok(route.kind === 'action');
          expected.ui.components.find(item => item.id === route.targetId)!.action = route.action;
        }
        assert.deepEqual(await context.save(), expected);
        await undo.click();
        await expect(card.getByRole('button', { name: '查看开始新游戏的来源', exact: true })).toBeVisible();
        assert.deepEqual(await context.save(), before);
      });
      await check('组件接管的按钮可直接定位其他对象的具体实例并查看定义', async () => {
        const { card, click } = await select('返回入口');
        const host = owner('菜单行为'), instance = host.scriptBehaviors![0];
        await card.getByRole('button', { name: '查看打开设置界面的来源' }).click();
        await expect(panel.getByLabel('控件显示名称', { exact: true })).toHaveValue(host.name!);
        const source = group(`script-behavior-${instance.id}`);
        await expect(source.locator(':scope > summary')).toBeFocused();
        await expect(source.getByRole('combobox', { name: '目标 1', exact: true })).toHaveValue(click.id);
        await open(group(`script-behavior-settings-${instance.id}`));
        await source.getByRole('button', { name: '打开定义', exact: true }).click();
        await expect(page.getByLabel('蓝图资源', { exact: true })).toHaveValue(`graph:${instance.graphId}`);
        await context.design(pageId);
        assert.deepEqual(await context.save(), before);
      });
      await check('停用来源时显示原操作，移除原因只随菜单出现', async () => {
        const { card } = await select('暂停来源的按钮');
        await expect(card.locator('.ui-click-route strong')).toHaveText('开始新游戏');
        await expect(card.locator('.ui-click-route small')).toContainText('停用');
        const menu = await openRemovalMenu(card);
        await capture('03-点开菜单查看删除原因', menu.getByRole('menu'));
        await page.keyboard.press('Escape');
        await expect(menu.getByRole('menu')).toBeHidden();
        await expect(card.locator('.ui-card-menu-reason')).toHaveCount(0);
      });
      await check('普通按钮改为顺序执行，追加动作保留原操作，取消选择恢复焦点', async () => {
        const { card, click } = await select('普通按钮');
        assert.equal(click.action, 'preferences');
        const choose = card.getByRole('button', { name: '选择点击时动作', exact: true });
        const picker = card.getByRole('dialog', { name: '可添加的点击步骤', exact: true });
        await expect(choose).toHaveText('打开设置界面');
        await choose.click();
        await picker.getByRole('button', { name: '按顺序执行', exact: true }).click();
        const sequence = card.getByRole('group', { name: '点击时顺序操作', exact: true });
        await expect(sequence.getByRole('button', { name: '选择第1项动作', exact: true })).toHaveText('打开设置界面');
        await sequence.getByRole('button', { name: '＋ 添加操作', exact: true }).click();
        const second = sequence.getByRole('button', { name: '选择第2项动作', exact: true });
        await second.click();
        await expect(picker).toBeVisible();
        await expect(picker.getByRole('searchbox', { name: '搜索步骤名称或说明', exact: true })).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(picker).toBeHidden();
        await expect(second).toBeFocused();
        await expect(second).toHaveText('无操作');
        await second.click();
        await picker.getByRole('button', { name: '开始新游戏', exact: true }).click();
        await expect(second).toHaveText('开始新游戏');
        const edited = await context.save();
        const button = edited.ui.components.find(item => item.id === click.id)!;
        assert.equal(edited.schemaVersion, uiActionSlotsProjectFormat);
        const action = uiButtonClickPlan(edited.ui, button)?.plan?.steps[0];
        assert.ok(action?.kind === 'sequence');
        assert.deepEqual(action.steps.map(step => step.kind === 'builtin' && step.action), ['preferences', 'start']);
        await undo.click();
        await expect(second).toHaveText('无操作');
        await undo.click();
        await expect(sequence.locator('.ui-action-sequence-item')).toHaveCount(1);
        await undo.click();
        await expect(choose).toHaveText('打开设置界面');
        assert.deepEqual(await context.save(), afterSequence);
      });
      await check('接线管理的按钮从更多交互设置创建自身点击事件，一次撤销还原', async () => {
        const { click } = await select('标题入口');
        const more = group(`interaction-more-${click.id}`);
        await open(more);
        await more.getByRole('button', { name: '编辑点击事件图', exact: true }).click();
        const editor = page.locator('.ui-logic-editor:visible');
        await expect(editor).toBeVisible();
        const edited = await context.save();
        const graphId = await editor.getAttribute('data-ui-event-graph-id');
        const graph = edited.blueprints.find(item => item.id === graphId);
        assert.ok(graph && graph.uiPageId === pageId);
        const events = graph.nodes.filter(node => node.type === 'eventClick' && node.properties.componentId === click.id);
        assert.equal(events.length, 1);
        await expect(editor.locator(`.react-flow__node[data-id="${events[0].id}"]`)).toBeVisible();
        await undo.click();
        assert.deepEqual(await context.save(), afterSequence);
        await context.design(pageId);
        const { card } = await select('标题入口');
        await expect(card.getByRole('button', { name: '查看开始新游戏的来源', exact: true })).toBeVisible();
      });
      for (const theme of ['codexDark', 'codexLight'] as const) await check(`${theme} 199px 点击设置与移除菜单完整可读`, async () => {
        await context.setTheme(theme);
        const { card, click } = await select('标题入口');
        const more = group(`interaction-more-${click.id}`);
        if (await more.evaluate(element => (element as HTMLDetailsElement).open)) await more.locator(':scope > summary').click();
        await context.narrowTo199(panel);
        await expect(card.getByRole('button', { name: '查看开始新游戏的来源', exact: true })).toBeVisible();
        await context.assertNoHorizontalOverflow(`点击组件 ${theme}`, panel, 199);
        const labelsShareRow = await card.locator('.ui-click-route').evaluate(element => {
          const action = element.querySelector('strong')!.getBoundingClientRect();
          const source = element.querySelector('button')!.getBoundingClientRect();
          return action.top < source.bottom && source.top < action.bottom;
        });
        assert.ok(labelsShareRow, '窄栏的短动作和来源链接应在同一行');
        await capture(`04-${theme}-窄栏`, card);
        const menu = await openRemovalMenu(card);
        await context.assertNoHorizontalOverflow(`移除原因 ${theme}`, panel, 199);
        await page.keyboard.press('Escape');
        await expect(menu.getByRole('menu')).toBeHidden();
        await context.restoreWidth();
      });
    },
  }, ordering: {
    fixture({ name }) {
      const project = createProject(name);
      const root = insertUiObject(project, pageId, undefined, { name: '排序示例' });
      const image = addUiObjectComponent(project, pageId, root.id, 'image');
      image.scriptBehaviors = [createUiBuiltinMount(uiBuiltinCornerBadge, 'badge')];
      addUiObjectComponent(project, pageId, root.id, 'text');
      const click = addUiObjectComponent(project, pageId, root.id, 'button');
      attachRouteComponent(project, root, [{ kind: 'action', action: 'start', targetId: click.id }]);
      insertUiObject(project, pageId, 'text', { name: '单组件对象' });
      return project;
    },
    async run(context) {
      const before = await context.save();
      const owner = before.ui.components.find(item => item.name === '排序示例' && item.objectRoot)!;
      const other = before.ui.components.find(item => item.name === '单组件对象' && item.objectRoot)!;
      const member = (kind: string) => before.ui.components.find(item => item.objectId === owner.id && item.kind === kind)!;
      const mount = owner.scriptBehaviors![0];
      const mountId = `mount:${mount.id}`;
      const panel = () => context.page.locator('.ui-inspector-shell .inspector-scroll:visible');
      const list = () => panel().locator(`[data-ui-card-list="${owner.id}"]`);
      const rows = () => list().locator(':scope > [data-ui-card-row]');
      const row = (id: string) => list().locator(`:scope > [data-ui-card-row="${id}"]`);
      const cardGroup = (id: string) => {
        const groupId = id === mountId ? `script-behavior-${mount.id}` : id.replace(/^member:/, 'member-');
        return row(id).locator(`details[data-ui-inspector-group="${groupId}"]`);
      };
      const header = (id: string) => cardGroup(id).locator(':scope > summary');
      const grip = (id: string) => header(id).getByRole('button', { name: /^排列/ });
      const readOrder = () => rows().evaluateAll(elements => elements.map(element => element.getAttribute('data-ui-card-row')!));
      const foldCards = async () => {
        for (const id of await readOrder()) {
          const details = cardGroup(id);
          if (await details.getAttribute('open') !== null) await header(id).locator('.ui-group-title').click();
          await expect(details).toHaveJSProperty('open', false);
        }
      };
      await context.design(pageId); await context.selectObject(owner.id);
      await expect(rows()).toHaveCount(4);
      const initial = await readOrder();
      assert.equal(initial.at(-1), mountId);
      const rest = initial.filter(id => id !== mountId);
      assert.deepEqual(new Set(rest), new Set(['image', 'text', 'button'].map(kind => `member:${member(kind).id}`)));
      const expected = [rest[0], mountId, ...rest.slice(1)];
      const actions = uiClickExecutionSteps(before, pageId, member('button').id);
      assert.ok(actions.some(action => action.source === 'pageLogic' && action.instanceId === mount.id && action.ownerId === owner.id));

      await context.check('拖动自定义组件穿过图文和点击组件，键盘移动保留焦点与折叠状态', async () => {
        await foldCards();
        await grip(mountId).dragTo(header(rest[0]), { targetPosition: { x: 30, y: 4 } });
        await expect.poll(readOrder).toEqual([mountId, ...rest]);
        await grip(mountId).focus(); await context.page.keyboard.press('ArrowDown');
        await expect.poll(readOrder).toEqual(expected); await expect(grip(mountId)).toBeFocused();
        await expect(cardGroup(mountId)).toHaveJSProperty('open', false);
        await expectWorkbenchSaved(context.page);
        const status = list().locator(':scope > [role="status"]');
        await expect(status).toContainText('第 2 项');
        assert.ok(await status.evaluate(element => element.getBoundingClientRect().height <= 1));
        await context.capture('05-混合组件卡片排序', list());
      });
      await context.check('不能向嵌套挂载列表拖入组件，单组件对象独立，重开保留排列', async () => {
        const image = member('image'), badge = image.scriptBehaviors![0];
        const imageGroup = cardGroup(`member:${image.id}`);
        await open(imageGroup);
        const nested = imageGroup.locator(`[data-ui-card-list="${image.id}"] > [data-ui-card-row]`);
        await expect(nested).toHaveCount(1);
        await expect(nested).toHaveAttribute('data-ui-card-row', `mount:${badge.id}`);
        const badgeHeader = nested.locator(`details[data-ui-inspector-group="builtin-component-${badge.id}"] > summary`);
        await grip(mountId).dragTo(badgeHeader);
        assert.deepEqual(await readOrder(), expected);
        await expect(nested).toHaveCount(1);
        await expect(nested).toHaveAttribute('data-ui-card-row', `mount:${badge.id}`);
        await context.selectObject(other.id);
        const single = panel().locator(`[data-ui-card-list="${other.id}"]`);
        await expect(single.locator(':scope > [data-ui-card-row]')).toHaveCount(1);
        await expect(single.locator('.ui-component-card-grip')).toHaveCount(0);
        await context.selectObject(owner.id); await expect.poll(readOrder).toEqual(expected);
        assert.deepEqual(await context.save(), before);
        await context.reopen(); await context.design(pageId); await context.selectObject(owner.id);
        await expect.poll(readOrder).toEqual(expected);
        assert.deepEqual(uiClickExecutionSteps(await context.read(), pageId, member('button').id), actions);
      });
      await context.check('只有显式显示层级命令调整图文叠放，撤销可还原，卡片排序独立', async () => {
        const orderOfPaint = async () => {
          const ordinal = async (kind: string) => Number(await panel().locator(`[data-ui-object-component="${member(kind).id}"]`).getAttribute('data-ui-object-paint-order'));
          return [await ordinal('image'), await ordinal('text')];
        };
        const positions = await orderOfPaint();
        assert.deepEqual([...positions].sort(), [1, 2]);
        const backKind = positions[0] < positions[1] ? 'image' : 'text';
        const menu = row(`member:${member(backKind).id}`).locator(':scope > .ui-card-shell > .ui-card-header-menu .ui-card-menu');
        await menu.locator('summary').click();
        await menu.getByRole('menuitem', { name: '显示层级上移', exact: true }).click();
        await expect.poll(orderOfPaint).toEqual([...positions].reverse());
        assert.deepEqual(await readOrder(), expected);
        const changed = await context.save();
        assert.deepEqual(uiClickExecutionSteps(changed, pageId, member('button').id), actions);
        await context.page.getByRole('button', { name: '撤销', exact: true }).click();
        assert.deepEqual(await context.save(), before);
        await expect.poll(orderOfPaint).toEqual(positions);
      });
      for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme} 199px 组件排序手柄可见并可操作`, async () => {
        await context.setTheme(theme); await foldCards(); await context.narrowTo199(panel());
        const handle = grip(mountId);
        await handle.scrollIntoViewIfNeeded();
        await expect(handle).toBeInViewport();
        await handle.press('ArrowUp');
        await expect.poll(readOrder).toEqual([mountId, ...rest]);
        await handle.press('ArrowDown');
        await expect.poll(readOrder).toEqual(expected);
        await expect(handle).toBeFocused();
        await expectWorkbenchSaved(context.page);
        await context.assertNoHorizontalOverflow(`${theme} 排序卡片`, panel(), 199);
        await context.capture(`06-${theme}-窄栏排序`, list());
        await context.restoreWidth();
      });
    },
  } },
});
