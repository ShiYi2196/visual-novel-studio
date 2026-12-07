import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { createProject } from '../src/core/model';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { attachRouteComponent } from './lib/route-component-fixture';
import { uiClickExecutionSteps } from '../src/core/ui-component-click-order';
import { createUiBuiltinMount, uiBuiltinCornerBadge } from '../src/core/ui-builtin-components';
import { uiPageComponents } from '../src/core/ui-logic';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { expectWorkbenchSaved } from './lib/ui-design-controls';

const pageId = 'ui:main';
async function open(details: Locator) {
  await openDisclosureAncestors(details);
  if (!await details.evaluate(element => (element as HTMLDetailsElement).open)) await details.locator(':scope > summary').click();
}

await runDesktopAcceptance({
  artifactFolder: 'inspector-action-sources-2026-12-02', label: '点击操作与来源', modules: { inspector: {
    fixture({ name }) {
      const project = createProject(name);
      const addButton = (label: string) => {
        const root = insertUiObject(project, pageId, undefined, { name: label });
        return { root, click: addUiObjectComponent(project, pageId, root.id, 'button') };
      };
      const start = addButton('标题入口'), modern = addButton('返回入口'), paused = addButton('暂停来源的按钮');
      const other = addButton('帮助入口');
      start.root.controller = { version: 1, routes: [{ kind: 'action', action: 'preferences', targetId: other.click.id }, { kind: 'action', action: 'start', targetId: start.click.id }] };
      const host = insertUiObject(project, pageId, undefined, { name: '菜单行为' });
      host.controller = { version: 1, routes: [{ kind: 'action', action: 'preferences', targetId: modern.click.id }] };
      attachRouteComponent(project, host, host.controller!.routes); delete host.controller;
      paused.click.action = 'start';
      paused.root.controller = { version: 1, enabled: false, routes: [{ kind: 'action', action: 'quit', targetId: paused.click.id }] };
      addButton('普通按钮').click.action = 'preferences';
      return project;
    },
    async run(context) {
      const { page, check, capture } = context;
      await context.design(pageId);
      const before = await context.save();
      const panel = page.locator('.ui-inspector-shell .inspector-scroll:visible');
      const group = (id: string) => panel.locator(`details[data-ui-inspector-group="${id}"]`);
      const owner = (name: string) => before.ui.components.find(item => item.objectRoot && item.name === name)!;
      const select = async (name: string) => {
        const root = owner(name), click = before.ui.components.find(item => item.objectId === root.id && item.kind === 'button')!;
        await context.selectObject(root.id);
        const card = panel.locator(`[data-ui-object-component="${click.id}"]`);
        await open(group(`member-${click.id}`));
        return { card, root, click };
      };
      await check('开始游戏直达当前接线，可改接、撤销并返回按钮', async () => {
        const { card, root, click } = await select('标题入口');
        await expect(card.getByText('开始游戏', { exact: true }).filter({ visible: true })).toHaveCount(1);
        await expect(card.getByRole('note', { name: '控制器来源' })).toHaveCount(0);
        await expect(card.getByRole('button', { name: '添加操作' })).toHaveCount(0);
        await expect(panel.locator('[data-ui-inspector-group^="legacy-component-"]')).toHaveCount(0);
        await expect(panel.getByText('旧版配置', { exact: true })).toHaveCount(0);
        await capture('01-点击时-开始游戏', card);
        const trigger = card.getByRole('button', { name: '查看开始游戏的来源' });
        const dialog = page.getByRole('dialog', { name: '页面接线' });
        await trigger.click();
        const target = dialog.getByRole('combobox', { name: '开始游戏目标组件' });
        await expect(target).toBeFocused(); await expect(target).toHaveValue(click.id);
        await expect(dialog.locator('[data-ui-controller-route]')).toHaveCount(1);
        await capture('02-开始游戏接线', dialog);
        await dialog.getByRole('button', { name: '管理全部接线' }).click();
        await expect(dialog.locator('[data-ui-controller-route]')).toHaveCount(2);
        await page.keyboard.press('Escape'); await expect(trigger).toBeFocused();
        assert.deepEqual(await context.save(), before);
        await trigger.click();
        const replacement = before.ui.components.find(item => item.objectId === owner('普通按钮').id && item.kind === 'button')!;
        await target.selectOption(replacement.id);
        await expect(dialog.getByRole('combobox', { name: '开始游戏目标组件' })).toHaveValue(replacement.id);
        await dialog.getByRole('button', { name: '关闭页面接线' }).click();
        const changed = await context.save();
        assert.equal(changed.ui.components.find(item => item.id === root.id)!.controller!.routes[1].targetId, replacement.id);
        await page.getByRole('button', { name: '撤销', exact: true }).click();
        assert.deepEqual(await context.save(), before);
      });
      await check('对象菜单的接线转换沿用原目标并能一次撤销', async () => {
        const { root } = await select('标题入口');
        const menu = panel.locator('.ui-inspector-title-row .ui-card-menu');
        await menu.locator('summary').click();
        await menu.getByRole('menuitem', { name: '将接线转为组件' }).click();
        const converted = (await context.save()).ui.components.find(item => item.id === root.id)!;
        assert.equal(converted.controller, undefined);
        assert.deepEqual(Object.values(converted.scriptBehaviors![0].inputs).map(input => input.source === 'component' && input.componentId), root.controller!.routes.map(route => route.targetId));
        await page.getByRole('button', { name: '撤销', exact: true }).click();
        assert.deepEqual(await context.save(), before);
      });
      await check('组件接管的按钮可直接定位其他对象的具体实例并查看定义', async () => {
        const { card } = await select('返回入口');
        const host = owner('菜单行为'), instance = host.scriptBehaviors![0];
        await card.getByRole('button', { name: '查看打开设置界面的来源' }).click();
        await expect(panel.getByLabel('控件显示名称', { exact: true })).toHaveValue(host.name!);
        const source = group(`script-behavior-${instance.id}`);
        await expect(source.locator(':scope > summary')).toBeFocused();
        await open(group(`script-behavior-settings-${instance.id}`));
        await source.getByRole('button', { name: '打开定义', exact: true }).click();
        await expect(page.getByLabel('蓝图资源', { exact: true })).toHaveValue(`graph:${instance.graphId}`);
        await context.design(pageId);
        assert.deepEqual(await context.save(), before);
      });
      await check('停用来源时显示原操作，移除原因只随菜单出现', async () => {
        const { card } = await select('暂停来源的按钮');
        await expect(card.locator('.ui-click-route strong')).toHaveText('开始游戏');
        await expect(card.locator('.ui-click-route small')).toContainText('停用');
        await expect(card.locator('.ui-card-menu-reason')).toHaveCount(0);
        await card.locator('.ui-card-menu > summary').click();
        const remove = card.getByRole('menuitem', { name: /移除.*组件/ });
        await expect(remove).toBeDisabled();
        await expect(remove).toHaveAccessibleDescription(/仍引用/);
        await expect(card.locator('.ui-card-menu-reason')).toBeVisible();
        await capture('03-点开菜单查看删除原因', card.locator('.ui-card-menu-items'));
        await page.keyboard.press('Escape');
        await expect(remove).toBeHidden();
      });
      await check('普通按钮原地选动作和追加，管理按钮在更多中直接添加点击事件', async () => {
        const plain = await select('普通按钮');
        await expect(plain.card.getByLabel('点击动作', { exact: true })).toHaveValue('preferences');
        await plain.card.getByRole('button', { name: '添加操作' }).click();
        await expect(page.getByRole('dialog', { name: '可添加的点击步骤' })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(plain.card.getByRole('button', { name: '添加操作' })).toBeFocused();
        const { card, click } = await select('标题入口');
        await open(group(`interaction-more-${click.id}`));
        await card.getByRole('button', { name: '添加点击事件' }).click();
        await expect(page.getByLabel('当前页面事件图', { exact: true })).toBeVisible();
        const edited = await context.save();
        assert.ok(edited.blueprints.some(graph => graph.nodes.some(node => node.type === 'eventClick' && node.properties.componentId === click.id)));
        await page.getByRole('button', { name: '撤销', exact: true }).click();
        assert.deepEqual(await context.save(), before);
        await context.design(pageId);
      });
      for (const theme of ['codexDark', 'codexLight'] as const) await check(`${theme} 199px 点击设置与移除菜单完整可读`, async () => {
        await context.setTheme(theme);
        const { card, click } = await select('标题入口');
        const more = group(`interaction-more-${click.id}`);
        if (await more.evaluate(element => (element as HTMLDetailsElement).open)) await more.locator(':scope > summary').click();
        await context.narrowTo199(panel);
        await expect(card.getByRole('button', { name: '查看开始游戏的来源' })).toBeVisible();
        await context.assertNoHorizontalOverflow(`点击组件 ${theme}`, panel, 199);
        const labelsShareRow = await card.locator('.ui-click-route').evaluate(element => {
          const action = element.querySelector('strong')!.getBoundingClientRect();
          const source = element.querySelector('button')!.getBoundingClientRect();
          return action.top < source.bottom && source.top < action.bottom;
        });
        assert.ok(labelsShareRow, '窄栏的短动作和来源链接应在同一行');
        await capture(`04-${theme}-窄栏`, card);
        await card.locator('.ui-card-menu > summary').click();
        await expect(card.locator('.ui-card-menu-reason')).toBeVisible();
        await context.assertNoHorizontalOverflow(`移除原因 ${theme}`, panel, 199);
        await page.keyboard.press('Escape');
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
      root.controller = { version: 1, routes: [{ kind: 'action', action: 'start', targetId: click.id }] };
      attachRouteComponent(project, root, root.controller!.routes); delete root.controller;
      insertUiObject(project, pageId, 'text', { name: '单组件对象' });
      return project;
    },
    async run(context) {
      const before = await context.save();
      const owner = before.ui.components.find(item => item.name === '排序示例' && item.objectRoot)!;
      const other = before.ui.components.find(item => item.name === '单组件对象' && item.objectRoot)!;
      const member = (kind: string) => before.ui.components.find(item => item.objectId === owner.id && item.kind === kind)!;
      const mountId = `mount:${owner.scriptBehaviors![0].id}`;
      const panel = () => context.page.locator('.ui-inspector-shell .inspector-scroll:visible');
      const list = () => panel().locator(`[data-ui-card-list="${owner.id}"]`);
      const rows = () => list().locator(':scope > [data-ui-card-row]');
      const row = (id: string) => list().locator(`:scope > [data-ui-card-row="${id}"]`);
      const header = (id: string) => row(id).locator(':scope > .ui-card-shell > details > summary');
      const grip = (id: string) => header(id).getByRole('button', { name: /^排列/ });
      const readOrder = () => rows().evaluateAll(elements => elements.map(element => element.getAttribute('data-ui-card-row')!));
      const foldCards = async () => {
        for (const id of await readOrder()) {
          if (await header(id).locator('..').evaluate(details => (details as HTMLDetailsElement).open)) await header(id).locator('.ui-group-title').click();
        }
      };
      await context.design(pageId); await context.selectObject(owner.id);
      await expect(rows()).toHaveCount(4);
      const initial = await readOrder();
      const rest = initial.filter(id => id !== mountId);
      const expected = [rest[0], mountId, ...rest.slice(1)];
      const actions = uiClickExecutionSteps(before, pageId, member('button').id);
      assert.ok(actions.some(action => action.source === 'pageLogic'));

      await context.check('拖动自定义组件穿过图文和点击组件，键盘移动保留焦点与折叠状态', async () => {
        await foldCards();
        await grip(mountId).dragTo(header(rest[0]), { targetPosition: { x: 30, y: 4 } });
        await expect.poll(readOrder).toEqual([mountId, ...rest]);
        await grip(mountId).focus(); await context.page.keyboard.press('ArrowDown');
        await expect.poll(readOrder).toEqual(expected); await expect(grip(mountId)).toBeFocused();
        await expect(header(mountId).locator('..')).toHaveJSProperty('open', false);
        await expectWorkbenchSaved(context.page);
        const status = list().locator(':scope > [role="status"]');
        await expect(status).toContainText('第 2 项');
        assert.ok(await status.evaluate(element => element.getBoundingClientRect().height <= 1));
        await context.capture('05-混合组件卡片排序', list());
      });
      await context.check('不能向嵌套挂载列表拖入组件，单组件对象独立，重开保留排列', async () => {
        const imageId = `member:${member('image').id}`;
        await open(header(imageId).locator('..'));
        const nested = row(imageId).locator(`[data-ui-card-list="${member('image').id}"]`);
        await expect(nested.locator(':scope > [data-ui-card-row]')).toHaveCount(1);
        await grip(mountId).dragTo(nested.locator('summary').first());
        assert.deepEqual(await readOrder(), expected);
        await context.selectObject(other.id);
        await expect(panel().locator(`[data-ui-card-list="${other.id}"] .ui-component-card-grip`)).toHaveCount(0);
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
        await grip(mountId).focus();
        await context.assertNoHorizontalOverflow(`${theme} 排序卡片`, panel(), 199);
        await context.capture(`06-${theme}-窄栏排序`, list());
        await context.restoreWidth();
      });
    },
  } },
});
