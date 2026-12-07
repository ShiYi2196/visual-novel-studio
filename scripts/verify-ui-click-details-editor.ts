import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createUiEventGraph, ensureUiClickEvent } from '../src/core/ui-logic';
import { insertUiObjectRecipe } from '../src/core/ui-object-recipes';
import { projectSchema } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { pageAndBindingFormat } from '../src/core/project-format';
import { uiButtonClickPlan } from '../src/core/ui-click-steps';
import { actionSlotsFixture, actionSlotPage, mountActionSlots } from '../tests/fixtures/ui-action-slots';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { expectWorkbenchSaved } from './lib/ui-design-controls';

let simpleOwner = '', simpleClick = '', linkedOwner = '', linkedClick = '', dialogOwner = '', dialogClick = '', entryId = '';
await runDesktopAcceptance({ artifactFolder: 'ui-click-details-2026-12-06', label: '点击动作连续表格', modules: { details: {
  fixture: ({ name }) => {
    const project = actionSlotsFixture(name);
    const simple = insertUiObjectRecipe(project, 'ui:main', 'button', { name: '剧情图按钮', text: '剧情图', action: 'flowchart', x: .12, y: .30 });
    simpleOwner = simple.id; simpleClick = project.ui.components.find(component => component.objectId === simple.id && component.kind === 'button')!.id;
    const linked = insertUiObjectRecipe(project, 'ui:main', 'button', { name: '计数并打开设置', text: '设置', action: 'preferences', x: .12, y: .45 });
    linkedOwner = linked.id; linkedClick = project.ui.components.find(component => component.objectId === linked.id && component.kind === 'button')!.id;
    const graph = createUiEventGraph(project, 'ui:main', '按钮事件');
    ensureUiClickEvent(project, graph, simpleClick, 'ui:main');
    const event = ensureUiClickEvent(project, graph, linkedClick, 'ui:main'); entryId = event.id;
    const setter = blueprintNodeDefaults('setVariable'); setter.properties = { variableId: 'total', value: 2 }; graph.nodes.push(setter);
    assert.equal(connectBlueprintPins(graph, event.id, 'exec', setter.id, 'exec_in'), undefined);
    const dialog = insertUiObjectRecipe(project, 'ui:main', 'button', { name: '询问后执行', text: '询问', x: .48, y: .30 });
    dialogOwner = dialog.id;
    const receiver = project.ui.components.find(component => component.objectId === dialog.id && component.kind === 'button')!; dialogClick = receiver.id;
    mountActionSlots(project, receiver, [{ id: 'ask', kind: 'dialog', pageId: actionSlotPage, inputs: { prompt: { version: 1, type: 'string', base: { kind: 'literal', value: '确认重新开始？' } } }, branches: [
      { value: 'accept', steps: [{ id: 'write', kind: 'setVariable', variableId: 'total', value: { version: 1, type: 'number', base: { kind: 'literal', value: 3 } } }] },
      { value: 'later', steps: [{ id: 'skip', kind: 'noop' }] }, { value: 'cancel', steps: [{ id: 'stop', kind: 'stop' }] },
    ] }]);
    synchronizeBlueprintSignatures(project);
    project.schemaVersion = pageAndBindingFormat(project); projectSchema.parse(project);
    assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
    return project;
  },
  async run(context) {
    let page = context.page;
    const panel = () => page.locator('.ui-inspector-shell .inspector-scroll:visible');
    const inspect = async (owner: string, click: string) => {
      await context.design('ui:main'); await context.selectObject(owner);
      const target = page.locator(`[data-ui-click-steps="${click}"]`);
      await openDisclosureAncestors(target); await target.scrollIntoViewIfNeeded();
      return target;
    };
    const more = async (click: string, label = '点击时') => {
      await page.locator(`[data-ui-click-steps="${click}"]`).getByRole('button', { name: label + '更多操作', exact: true }).click();
      const menu = page.getByRole('menu', { name: label + '更多操作', exact: true });
      await expect(menu).toBeVisible(); await context.assertPopoverFits('根动作菜单', menu); return menu;
    };
    const alignment = async (click: string) => {
      const boundaries = await page.locator(`[data-ui-click-steps="${click}"]`).locator('.ui-action-slot-head > .ui-action-slot-label, .ui-click-steps-field > span:first-child, .ui-click-steps-value > .ui-click-steps-field-label').evaluateAll(elements => elements.filter(element => element.getBoundingClientRect().height > 0).map(element => element.getBoundingClientRect().right));
      assert.ok(boundaries.length >= 8); assert.ok(Math.max(...boundaries) - Math.min(...boundaries) < 2, JSON.stringify(boundaries));
      context.evidence.columnBoundaries = boundaries;
    };
    const widen = async (click: string) => {
      const divider = page.getByRole('separator', { name: '调整右侧面板宽度', exact: true });
      for (let attempt = 0; attempt < 12 && Number(await divider.getAttribute('aria-valuenow')) < 32; attempt++) await divider.press('ArrowLeft');
      await expect(divider).toHaveAttribute('aria-valuenow', '32');
      const target = page.locator(`[data-ui-click-steps="${click}"]`);
      await expect.poll(() => target.evaluate(element => element.clientWidth)).toBeGreaterThan(380);
      await target.scrollIntoViewIfNeeded();
      return target;
    };
    const branchLabels = async (click: string) => {
      const lines = await page.locator(`[data-ui-click-steps="${click}"] .ui-action-slot-branch > .ui-action-slot > .ui-action-slot-head > .ui-action-slot-label > span`).evaluateAll(elements => elements.map(element => {
        const range = document.createRange(); range.selectNodeContents(element);
        return { text: element.textContent, lines: new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size };
      }));
      assert.ok(lines.length >= 3); assert.ok(lines.every(row => row.lines === 1), JSON.stringify(lines));
    };
    const initial = await context.read();
    await context.check('空点击事件不制造第二入口和执行摘要，仍能通过更多菜单定位', async () => {
      const target = await inspect(simpleOwner, simpleClick);
      await expect(target.getByRole('button', { name: '选择点击时动作', exact: true })).toContainText('打开剧情流程图');
      await expect(target.locator('[data-ui-click-external]')).toHaveCount(0);
      await expect(page.locator('[data-ui-inspector-group="interaction-click-order"]')).toHaveCount(0);
      await expect(target.getByText('点击操作', { exact: true })).toHaveCount(0);
      await expect(target.getByText('添加点击事件', { exact: true })).toHaveCount(0);
      await expectWorkbenchSaved(page); assert.deepEqual(await context.read(), initial);
      await context.capture('01-simple-with-empty-event', panel());
      await (await more(simpleClick)).getByRole('menuitem', { name: '编辑点击事件图', exact: true }).click();
      await expect(page.locator('.ui-logic-editor:visible')).toBeVisible();
      if (await page.locator('.workbench-save-state').getAttribute('data-unsaved') === 'true') {
        const current = await context.save();
        const differences: string[] = [];
        const compare = (before: unknown, after: unknown, path: string) => {
          if (JSON.stringify(before) === JSON.stringify(after)) return;
          if (before && after && typeof before === 'object' && typeof after === 'object') {
            const left = before as Record<string, unknown>, right = after as Record<string, unknown>;
            for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) compare(left[key], right[key], path + '.' + key);
          } else differences.push(path + ': ' + JSON.stringify(before) + ' -> ' + JSON.stringify(after));
        };
        compare(initial, current, 'project'); context.evidence.unexpectedNavigationEdits = differences;
        assert.fail('定位已有事件产生编辑：' + differences.join('\n'));
      }
      await expectWorkbenchSaved(page); assert.deepEqual(await context.read(), initial);
    });
    await context.check('真实点击事件只显示一次，后续动作有明确位置并定位原节点', async () => {
      const target = await inspect(linkedOwner, linkedClick);
      await expect(target.locator('[data-ui-click-external="event"]')).toHaveCount(1);
      await expect(target.getByRole('button', { name: '选择随后执行动作', exact: true })).toContainText('设置');
      await context.capture('02-linked-action-source', panel());
      await target.locator('.ui-click-source-link').click();
      await expect(page.locator(`.react-flow__node[data-id="${entryId}"]`)).toHaveClass(/selected/);
      await expectWorkbenchSaved(page); assert.deepEqual(await context.read(), initial);
    });
    await context.check('弹窗输入和所有结果共用列线，修改撤销及折叠不丢配置', async () => {
      const target = await inspect(dialogOwner, dialogClick);
      await expect(target.getByLabel('判断来源', { exact: true })).toHaveCount(1);
      await expect(target.getByLabel('判断来源', { exact: true })).toHaveValue(actionSlotPage);
      await expect(target.locator('input[type="checkbox"]')).toHaveCount(0);
      const prompt = target.getByRole('textbox', { name: '提示', exact: true });
      await prompt.fill('确认这次操作？'); await prompt.press('Tab');
      let saved = await context.save();
      const plan = uiButtonClickPlan(saved.ui, saved.ui.components.find(component => component.id === dialogClick)!)!.plan!;
      assert.equal(plan.steps[0].kind, 'dialog');
      await page.getByRole('button', { name: '撤销', exact: true }).click(); await expect(prompt).toHaveValue('确认重新开始？');
      await page.getByRole('button', { name: '重做', exact: true }).click(); await expect(prompt).toHaveValue('确认这次操作？');
      saved = await context.save();
      await target.getByRole('button', { name: '收起点击时', exact: true }).click();
      await target.getByRole('button', { name: '展开点击时', exact: true }).click();
      await expectWorkbenchSaved(page); assert.deepEqual(await context.read(), saved);
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme); await alignment(dialogClick); await branchLabels(dialogClick); await context.assertNoHorizontalOverflow('动作表格', panel());
        await context.capture('03-table-' + theme, target);
      }
      await widen(dialogClick);
      await alignment(dialogClick); await context.capture('03b-table-wide', target);
      await context.restoreWidth();
    });
    await context.check('199px深浅主题自动换行保持输入宽度，更多菜单可用且无步骤启用按钮', async () => {
      const target = await inspect(dialogOwner, dialogClick); await context.narrowTo199(panel());
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme); await context.assertNoHorizontalOverflow('窄栏动作表格', panel(), 199);
        const widths = await target.locator('.ui-action-slot-select, .ui-click-steps-value-control').evaluateAll(elements => elements.filter(element => element.getBoundingClientRect().height > 0).map(element => element.getBoundingClientRect().width));
        assert.ok(widths.every(width => width >= 100), JSON.stringify(widths)); context.evidence.narrowControlWidths = widths;
        await expect(target.getByLabel(/^启用第/)).toHaveCount(0);
        await context.capture('04-narrow-' + theme, target);
        const menu = await more(dialogClick); await expect(menu.getByRole('menuitem', { name: '编辑点击事件图', exact: true })).toBeInViewport();
        await page.keyboard.press('Escape'); await expect(target.getByRole('button', { name: '点击时更多操作', exact: true })).toBeFocused();
      }
      await context.restoreWidth();
    });
    await context.check('分支可改顺序并保留第一步，更多菜单不串到子项，新游戏参数仍可调整', async () => {
      const target = await inspect(dialogOwner, dialogClick);
      const yes = target.locator('[data-action-branch="accept"] > .ui-action-slot');
      const menu = () => page.getByRole('dialog', { name: '可添加的点击步骤' });
      await yes.locator(':scope > .ui-action-slot-head .ui-action-slot-select').click();
      await menu().getByRole('button', { name: '按顺序执行', exact: true }).click();
      await expect(yes).toHaveAttribute('data-action-kind', 'sequence');
      await expect(yes.locator('.ui-action-sequence-item')).toHaveCount(1);
      await yes.getByRole('button', { name: '＋ 添加操作', exact: true }).click();
      const second = yes.locator('.ui-action-sequence-item').nth(1);
      await second.getByRole('button', { name: '选择第2项动作', exact: true }).click();
      await menu().getByRole('button', { name: '开始新游戏', exact: true }).click();
      await expect(second.getByLabel('重置本局参数', { exact: true })).toBeChecked();
      await second.getByLabel('重置本局参数', { exact: true }).uncheck();
      await expect(second.getByLabel(/^启用第/)).toHaveCount(0);
      await second.getByRole('button', { name: '第2项更多操作', exact: true }).click();
      const operations = page.getByRole('menu', { name: '第2项更多操作', exact: true });
      await expect(operations.getByRole('menuitem', { name: '编辑点击事件图', exact: true })).toHaveCount(0);
      await expect(operations.getByRole('menuitem', { name: '删除操作', exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
      await widen(dialogClick);
      await branchLabels(dialogClick);
      await yes.scrollIntoViewIfNeeded();
      const bounds = await yes.boundingBox(), visible = await panel().boundingBox();
      assert.ok(bounds && visible && bounds.y >= visible.y - 1 && bounds.y + bounds.height <= visible.y + visible.height + 1, JSON.stringify({ bounds, visible }));
      await context.capture('05-sequence-and-new-game', yes);
      await page.getByRole('button', { name: '撤销', exact: true }).click();
      await expect(second.getByLabel('重置本局参数', { exact: true })).toBeChecked();
      await context.restoreWidth();
    });
    await context.check('保存重开保留所有事件连线和弹窗输入，空事件仍不重复展示', async () => {
      const saved = await context.save(); await context.reopen(); page = context.page;
      const target = await inspect(dialogOwner, dialogClick);
      await expect(target.getByRole('textbox', { name: '提示', exact: true })).toHaveValue('确认这次操作？');
      assert.deepEqual((await context.read()).blueprints, initial.blueprints);
      assert.deepEqual(await context.read(), saved);
      const simple = await inspect(simpleOwner, simpleClick);
      await expect(simple.locator('[data-ui-click-external]')).toHaveCount(0); await expectWorkbenchSaved(page);
    });
  },
} } });
