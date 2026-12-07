import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { expect, type Locator } from '@playwright/test';
import { ensureUiInspectorEvent } from '../../src/core/ui-inspector-interaction';
import { buildExtension } from '../../src/core/extension-authoring';
import { planExtension } from '../../src/core/extensions';
import { createProject, type Project } from '../../src/core/model';
import { uiInteractionProjectFormat } from '../../src/core/project-format';
import { createUiActionModule } from '../../src/core/ui-action-module';
import { uiButtonClickPlan } from '../../src/core/ui-click-steps';
import type { UiClickPlan } from '../../src/core/ui-interaction-stack-schema';
import type { PagePresetsDesktopModule } from './page-presets-desktop-context';
import { openDisclosureAncestors } from './ui-disclosures';

const editorPage = 'ui:main', simpleButton = 'qa_click_simple', emptyButton = 'qa_click_empty', secondButton = 'qa_click_other', legacyButton = 'qa_click_legacy', guardedEvent = 'qa_click_guard_event';
const dataDialog = 'qa_click_dialog', quantity = 'qa_click_quantity';
const bundledPlan = 'qa_install_plan', bundledPlanName = '旧步骤资源样例', packageId = 'qa.click-steps';
const bundledModule = '扩展侧动作模块', moduleDescription = '从扩展导入并校准购物阈值';

function getPlan(project: Project, componentId = simpleButton) {
  const component = project.ui.components.find(component => component.id === componentId)!;
  return uiButtonClickPlan(project.ui, component)?.plan;
}

function option(name: string, locator: Locator) { return locator.getByRole('button', { name, exact: true }); }

export const uiClickStepsAcceptance: PagePresetsDesktopModule = {
  fixture({ name }) {
    const project = createProject(name);
    project.schemaVersion = uiInteractionProjectFormat;
    project.variables.push({ id: quantity, name: '选购数量', type: 'number', initial: 1, persistent: false });
    project.ui.pages = { main: { layout: 'custom' } };
    project.ui.components.push(
      { id: simpleButton, name: '选择货物并设置数量', kind: 'button', page: 'main', text: '选购', x: .1, y: .15, width: .3, height: .08, action: 'preferences' },
      { id: secondButton, name: '另一套操作', kind: 'button', page: 'main', text: '再次选购', x: .1, y: .27, width: .3, height: .08 },
      { id: legacyButton, name: '旧式退出按钮', kind: 'button', page: 'main', text: '退出', x: .1, y: .39, width: .3, height: .08, action: 'quit', confirmBeforeClick: { inputs: { message: '仍使用旧确认。' } } },
      { id: guardedEvent, name: '旧确认保护独立事件', kind: 'button', page: 'main', text: '保护事件', x: .1, y: .51, width: .3, height: .08, action: 'preferences', confirmBeforeClick: { inputs: { message: '确认后才发出点击事件。' } } },
      { id: emptyButton, name: '空按钮', kind: 'button', page: 'main', text: '空按钮', x: .1, y: .63, width: .3, height: .08 },
    );
    ensureUiInspectorEvent(project, project.ui.components.find(component => component.id === guardedEvent)!, 'click', editorPage);
    project.ui.customPages.push({ id: dataDialog, name: '选择购买方式', modal: true, opening: { presentation: 'overlay', wait: true, input: 'block', lifetime: 'owner' }, components: [] });
    project.ui.pageInterfaces = { [dataDialog]: { version: 1, inputs: [
      { id: 'title', name: '购买标题', dataType: 'string', direction: 'input', required: false, defaultValue: '选购商品' },
      { id: 'window', name: '购买窗口变换', dataType: 'uiTransform', direction: 'input', required: false },
    ], outputs: [
      { id: 'quantity', name: '购买数量', dataType: 'number', direction: 'output', required: false, defaultValue: 2 },
    ], dialogActions: [{ id: 'buy', label: '购买', role: 'accept' }, { id: 'inspect', label: '查看详情', role: 'other' }, { id: 'leave', label: '离开', role: 'cancel' }] } };
    const localId = createUiActionModule(project, 'blueprint');
    const local = project.blueprints.find(graph => graph.id === localId)!;
    local.name = '计算门槛动作'; local.description = '以作者配置的门槛计算购物逻辑。';
    const source = createProject('步骤扩展制作夹具');
    const provided: UiClickPlan = { id: bundledPlan, version: 1, name: bundledPlanName, reusable: true, description: '扩展步骤中的目录说明', steps: [{ id: 'pause_step', kind: 'condition', condition: { version: 1, type: 'boolean', base: { kind: 'literal', value: true } } }] };
    const bundledId = createUiActionModule(source, 'blueprint'), bundled = source.blueprints.find(graph => graph.id === bundledId)!;
    bundled.name = bundledModule; bundled.description = moduleDescription;
    source.ui.clickPlans = [provided];
    source.schemaVersion = uiInteractionProjectFormat;
    const release = buildExtension(source, { pages: [], blueprints: [], components: [bundledId], clickPlans: [bundledPlan] }, { id: packageId, name: '桌面点击步骤夹具', author: '验收', license: 'CC0', version: '1.0.0' }, {});
    assert.deepEqual(release.problems, []);
    assert.ok(release.project && release.manifest);
    const projectHash = createHash('sha256').update(JSON.stringify(release.project)).digest('hex');
    const installed = planExtension(project, { kind: 'install', packageId }, { project: release.project, manifest: { ...release.manifest, project: projectHash } });
    assert.deepEqual(installed.problems, []);
    assert.ok(installed.canApply && installed.changed && installed.candidate);
    const candidate = installed.candidate;
    const legacyPreset = candidate.extensions?.installed.find(item => item.id === packageId)?.resources.find(resource => resource.kind === 'clickPlan' && resource.id === bundledPlan);
    assert.ok(legacyPreset?.kind === 'clickPlan');
    const second = candidate.ui.components.find(component => component.id === secondButton)!;
    second.scriptBehaviors = [{ id: 'qa_click_legacy_mount', graphId: '', event: 'click', inputs: {}, builtin: { type: 'clickSteps', version: 1, fields: { plan: 'qa_click_legacy_reuse' } } }];
    (candidate.ui.clickPlans ??= []).push({ id: 'qa_click_legacy_reuse', version: 1, name: '旧预设调用', steps: [{ id: 'qa_click_legacy_call', kind: 'plan', planId: legacyPreset.projectId }] });
    return candidate;
  },
  async run(context) {
    const { check, capture } = context;
    const page = () => context.page;
    const inspector = () => page().locator('.ui-inspector:visible'), panel = () => page().locator('.ui-inspector-shell .inspector-scroll:visible');
    const stack = (componentId = simpleButton) => inspector().locator(`[data-ui-click-steps="${componentId}"]`);
    const mainStack = (componentId = simpleButton) => stack(componentId).locator('[data-ui-click-list="main"]');
    const mainRows = (componentId = simpleButton) => mainStack(componentId).locator(':scope > ol > [data-ui-click-step-id]');
    const undo = () => page().getByRole('button', { name: '撤销', exact: true }).click();
    const redo = () => page().getByRole('button', { name: '重做', exact: true }).click();
    const menu = () => page().getByRole('dialog', { name: '可添加的点击步骤', exact: true });
    const scope = async (componentId = simpleButton) => {
      await context.selectObject(componentId);
      const interaction = inspector().locator('details[data-ui-inspector-group="interaction"]:visible');
      await openDisclosureAncestors(interaction);
      if (await interaction.getAttribute('open') === null) await interaction.locator(':scope > summary').click();
      const node = stack(componentId);
      await expect(node).toHaveCount(1);
      await expect(stack(componentId)).toBeVisible();
      return node;
    };
    const addTrigger = (list: Locator) => option('添加操作', list.locator(':scope > [data-ui-click-add-step]'));
    const add = async (container: Locator, label: string, target?: string) => {
      await addTrigger(container).click();
      await expect(menu()).toBeVisible();
      await option(label, menu()).click();
      if (target) {
        await menu().getByLabel('选择步骤目标', { exact: true }).selectOption(target);
        await option('添加选定步骤', menu()).click();
      }
      await expect(menu()).toBeHidden();
    };
    await context.design(editorPage);
    let dialogId = '', sourcePlanId = '';

    await check('空按钮直接添加单项、删除回空态，添加与删除可分别撤销', async () => {
      await scope(emptyButton);
      await expect(stack(emptyButton).getByLabel('点击动作', { exact: true })).toHaveValue('');
      await expect(mainRows(emptyButton)).toHaveCount(0);
      await add(mainStack(emptyButton), '条件拦截');
      await expect(mainRows(emptyButton)).toHaveCount(1);
      await expect(mainRows(emptyButton).first().getByRole('button', { name: /排序第/u })).toHaveCount(0);
      await mainRows(emptyButton).first().getByRole('button', { name: /^删除第 1 步/u }).click();
      await expect(mainRows(emptyButton)).toHaveCount(0);
      await expect(stack(emptyButton).getByText('无操作', { exact: true })).toBeVisible();
      await expect(addTrigger(mainStack(emptyButton))).toBeFocused();
      const cleared = await context.save();
      assert.equal(getPlan(cleared, emptyButton)?.steps.length ?? 0, 0);
      assert.equal(cleared.ui.components.find(component => component.id === emptyButton)?.action, undefined);
      await undo(); await expect(mainRows(emptyButton)).toHaveCount(1);
      await undo(); await expect(stack(emptyButton).getByLabel('点击动作', { exact: true })).toHaveValue('');
      assert.equal(getPlan(await context.save(), emptyButton), undefined);
    });

    await check('单一点击操作列表保留原动作，直接添加确认且一次撤销', async () => {
      await scope();
      await expect(inspector().getByLabel('点击动作', { exact: true })).toHaveValue('preferences');
      await expect(inspector().getByRole('group', { name: '点击操作', exact: true })).toHaveCount(1);
      await expect(inspector().locator('[data-ui-confirm-before-click], [data-ui-inspector-group="interaction-click-order"]')).toHaveCount(0);
      assert.equal(getPlan(await context.read()), undefined);
      await add(mainStack(), '添加执行前确认');
      await expect(mainRows()).toHaveCount(2);
      await expect(inspector().locator('[data-ui-builtin-type="clickSteps"], [data-ui-builtin-instance] [role="alert"]')).toHaveCount(0);
      await expect(mainRows().nth(0)).toHaveAttribute('data-ui-click-step-kind', 'dialog');
      await expect(mainRows().nth(1)).toHaveAttribute('data-ui-click-step-kind', 'builtin');
      await expect(inspector().getByLabel('点击动作', { exact: true })).toHaveCount(0);
      await undo();
      await expect(inspector().getByLabel('点击动作', { exact: true })).toHaveValue('preferences');
      await expect(mainRows()).toHaveCount(0);
      await redo();
      await expect(mainRows()).toHaveCount(2);
      await expect(inspector().locator('[data-ui-inspector-group="interaction-click-order"]')).toHaveCount(0);
      await expect(stack().getByRole('button', { name: /另存为步骤预设|移除堆栈|启用点击步骤/u })).toHaveCount(0);
      await expect(stack().getByLabel('启用点击步骤堆栈', { exact: true })).toHaveCount(0);
      const current = await context.save();
      assert.equal(current.ui.components.find(component => component.id === simpleButton)?.action, 'preferences');
      assert.equal(current.ui.components.find(component => component.id === simpleButton)?.confirmBeforeClick, undefined);
      assert.equal(getPlan(current)?.steps.length, 2);
      assert.equal(getPlan(current)?.steps[0]?.kind, 'dialog');
      dialogId = getPlan(current)!.steps[0].id;
    });

    await check('多结果弹窗展开单层树，后续步骤按稳定标识接收类型化结果', async () => {
      const dialog = mainRows().nth(0);
      const fields = dialog.getByLabel('叠加弹窗页面', { exact: true });
      if (!await fields.isVisible()) await dialog.getByRole('button', { name: /^编辑第 1 步/ }).click();
      await fields.selectOption(dataDialog);
      await expect(dialog.getByLabel('继续执行的弹窗结果', { exact: true })).toHaveValue('buy');
      const windowInput = dialog.locator('[data-ui-click-input="window"]');
      await expect(windowInput).toBeVisible();
      await windowInput.locator('summary[aria-label="购买窗口变换"]').click();
      await windowInput.getByLabel('覆盖横向位置', { exact: true }).check();
      await windowInput.getByLabel('横向位置', { exact: true }).fill('0.2');
      await dialog.getByLabel('购买标题', { exact: true }).fill('夜间商店购买选项');
      const clearTitle = dialog.getByRole('button', { name: '清除购买标题的实参', exact: true });
      await expect(clearTitle).toHaveClass(/icon-button/u);
      await clearTitle.click();
      await expect(dialog.getByLabel('购买标题', { exact: true })).toHaveValue('选购商品');
      await undo();
      await expect(dialog.getByLabel('购买标题', { exact: true })).toHaveValue('夜间商店购买选项');
      await dialog.getByLabel('选择要处理的结果', { exact: true }).selectOption('inspect');
      await option('添加结果分支', dialog).click();
      const detailBranch = dialog.locator('[data-ui-click-branch="inspect"]');
      const detailList = detailBranch.locator('[data-ui-click-list="branch"]');
      await add(detailList, '条件拦截');
      await expect(detailBranch.locator('[data-ui-click-step-kind="condition"]')).toBeVisible();
      await expect(detailBranch.getByLabel('选择要处理的结果', { exact: true })).toHaveCount(0);
      await detailBranch.getByRole('button', { name: /^删除第 1 步/u }).click();
      await expect(detailBranch.locator('[data-ui-click-step-id]')).toHaveCount(0);
      await expect(addTrigger(detailList)).toBeFocused();
      await undo(); await expect(detailBranch.locator('[data-ui-click-step-kind="condition"]')).toBeVisible();
      await dialog.getByLabel('选择要处理的结果', { exact: true }).selectOption('buy');
      await option('添加结果分支', dialog).click();
      const primary = mainRows().nth(1);
      await primary.getByRole('button', { name: /^删除第 2 步/ }).click();
      await add(mainStack(), '修改作品参数', quantity);
      const write = mainRows().nth(1);
      const value = write.getByLabel('写入的值', { exact: true });
      await value.click({ button: 'right' });
      await page().getByRole('menu', { name: '写入的值来源菜单', exact: true }).getByRole('menuitem', { name: '设置属性来源与叠加…', exact: true }).click();
      const base = write.locator('[data-ui-value-base]');
      await expect(base.locator('optgroup[label="前面步骤的输出"] option')).toHaveCount(1);
      await base.selectOption(`stepOutput:${dialogId}:quantity`);
      const persisted = getPlan(await context.save());
      assert.ok(persisted);
      const [prompt, writeStep] = persisted.steps;
      assert.ok(prompt?.kind === 'dialog' && writeStep?.kind === 'setVariable');
      assert.deepEqual(writeStep.value.base, { kind: 'stepOutput', stepId: dialogId, outputId: 'quantity' });
      assert.deepEqual(prompt.branches?.map(branch => branch.value), ['inspect', 'buy']);
      assert.equal(prompt.inputs?.title?.base.kind, 'literal');
      assert.deepEqual(prompt.inputs?.window?.base, { kind: 'literal', value: { x: .2 } });
      sourcePlanId = persisted.id;
    });

    await check('可用的排序和启停可撤销；破坏前序来源的排序或停用会拒绝', async () => {
      await add(mainStack(), '条件拦截');
      await mainRows().nth(2).getByRole('button', { name: '排序第 3 步', exact: true }).press('ArrowUp');
      await expect(mainRows().nth(1)).toHaveAttribute('data-ui-click-step-kind', 'condition');
      await undo(); await expect(mainRows().nth(2)).toHaveAttribute('data-ui-click-step-kind', 'condition');
      await redo(); await expect(mainRows().nth(1)).toHaveAttribute('data-ui-click-step-kind', 'condition');
      const rowEnabled = (index: number) => mainRows().nth(index).locator(':scope > .ui-click-steps-row-head > .ui-click-steps-row-tools > [data-ui-click-step-enabled]');
      await rowEnabled(1).uncheck();
      await expect(rowEnabled(1)).not.toBeChecked();
      await rowEnabled(0).click();
      await expect(rowEnabled(0)).toBeChecked();
      await expect(stack().getByRole('alert')).toContainText('先前启用的步骤');
      await mainRows().nth(2).getByRole('button', { name: '排序第 3 步', exact: true }).press('ArrowUp');
      await expect(mainRows().nth(1)).toHaveAttribute('data-ui-click-step-kind', 'setVariable');
      await mainRows().nth(1).getByRole('button', { name: '排序第 2 步', exact: true }).press('ArrowUp');
      await expect(mainRows().nth(0)).toHaveAttribute('data-ui-click-step-kind', 'dialog');
      const result = await context.save();
      assert.deepEqual(getPlan(result)?.steps.map(step => [step.kind, step.enabled ?? true]), [['dialog', true], ['setVariable', true], ['condition', false]]);
    });

    await check('复制独立操作和分支，保留可用前序值并为子步骤生成新标识', async () => {
      const before = getPlan(await context.read());
      assert.ok(before);
      await mainRows().nth(1).getByRole('button', { name: /^复制第 2 步/u }).click();
      await expect(mainRows()).toHaveCount(4);
      const copied = getPlan(await context.save());
      assert.ok(copied?.steps[2]?.kind === 'setVariable' && before.steps[1]?.kind === 'setVariable');
      assert.notEqual(copied.steps[2].id, before.steps[1].id);
      assert.deepEqual(copied.steps[2].value, before.steps[1].value);
      await undo();
      await mainRows().nth(0).getByRole('button', { name: /^复制第 1 步/u }).click();
      await expect(mainRows()).toHaveCount(4);
      const after = getPlan(await context.save());
      assert.ok(after?.steps[1]?.kind === 'dialog' && before.steps[0]?.kind === 'dialog');
      assert.notEqual(after.steps[1].id, before.steps[0].id);
      assert.notEqual(after.steps[1].branches?.[0].steps[0].id, before.steps[0].branches?.[0].steps[0].id);
      await undo();
      await expect(mainRows()).toHaveCount(3);
    });

    await check('深浅主题 199 px 栏：多结果分支和展开来源不溢出，菜单按来源分组并搜索说明', async () => {
      await context.narrowTo199(panel());
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme);
        const dialog = mainRows().nth(0), branch = dialog.locator('[data-ui-click-branch="inspect"]');
        if (!await branch.isVisible()) await dialog.getByRole('button', { name: /^编辑第 1 步/ }).click();
        await expect(branch).toBeVisible();
        await branch.scrollIntoViewIfNeeded();
        await context.assertNoHorizontalOverflow(`${theme} · 多结果分支`, panel(), 199);
        await capture(`click-branches-199-${theme}`, panel());
        const write = mainRows().nth(1), badge = write.getByRole('button', { name: '写入的值来源与叠加', exact: true });
        if (!await badge.isVisible()) await write.getByRole('button', { name: /^编辑第 2 步/ }).click();
        if (await badge.getAttribute('aria-expanded') !== 'true') await badge.click();
        await expect(write.locator('[data-ui-value-source-editor]')).toBeVisible();
        await context.assertNoHorizontalOverflow(`${theme} · 前序结果来源`, panel(), 199);
        await capture(`click-value-source-199-${theme}`, panel());
        const trigger = addTrigger(mainStack());
        await trigger.click();
        await expect(menu().locator('section')).toHaveCount(3);
        await expect(menu().locator('[data-ui-click-add-group="extension"]')).toContainText(bundledModule);
        await expect(option(bundledPlanName, menu())).toHaveCount(0);
        await context.assertPopoverFits(`${theme} · 步骤添加`, menu());
        const query = menu().getByLabel('搜索步骤名称或说明', { exact: true });
        await expect(query).toBeFocused();
        await query.fill('门槛计算购物');
        await expect(option('计算门槛动作', menu().locator('[data-ui-click-add-group="local"]'))).toBeVisible();
        await expect(menu().locator('section')).toHaveCount(1);
        await query.fill(moduleDescription);
        const filtered = option(bundledModule, menu().locator('[data-ui-click-add-group="extension"]'));
        await expect(filtered).toHaveAttribute('data-ui-click-add-option', /^module:/u);
        await expect(menu().locator('section')).toHaveCount(1);
        await capture(`click-menu-199-${theme}`, menu());
        await query.press('Escape');
        await expect(menu()).toBeHidden();
        await expect(trigger).toHaveAttribute('aria-expanded', 'false');
        await expect(trigger).toBeFocused();

        await trigger.press('Enter');
        await expect(menu()).toBeVisible();
        await expect(query).toBeFocused();
        await expect(query).toHaveValue('');
        await query.fill(moduleDescription);
        await query.press('ArrowDown');
        await expect(filtered).toBeFocused();
        await page().keyboard.press('Escape');
        await expect(menu()).toBeHidden();
        await expect(trigger).toHaveAttribute('aria-expanded', 'false');
        await expect(trigger).toBeFocused();
      }
      await context.restoreWidth();
      await context.setTheme('codexDark');
    });

    await check('已有预设调用仅查看；旧确认可无损转换，保护独立事件时不提供转换', async () => {
      const legacy = (id: string) => stack(id).locator('[data-ui-confirm-before-click]');
      await scope(guardedEvent);
      await expect(stack(guardedEvent).locator('[data-ui-click-external="event"]')).toHaveCount(1);
      const order = inspector().locator('[data-ui-inspector-group="interaction-click-order"]');
      await order.locator(':scope > summary').click();
      await expect(order.locator('[data-click-source]')).toHaveCount(2);
      await legacy(guardedEvent).locator('summary').click();
      await expect(legacy(guardedEvent)).toContainText('提前执行');
      await expect(option('转换为确认操作', legacy(guardedEvent))).toHaveCount(0);

      await scope(legacyButton);
      await legacy(legacyButton).locator('summary').click();
      await expect(legacy(legacyButton)).toContainText('仍使用旧确认。');
      await option('转换为确认操作', legacy(legacyButton)).click();
      await expect(legacy(legacyButton)).toHaveCount(0);
      await expect(mainRows(legacyButton)).toHaveCount(2);
      const converted = await context.save();
      const [guard, action] = getPlan(converted, legacyButton)!.steps;
      assert.ok(guard?.kind === 'dialog' && action?.kind === 'builtin');
      assert.deepEqual(guard.inputs?.message?.base, { kind: 'literal', value: '仍使用旧确认。' });
      assert.equal(action.action, 'quit');
      assert.equal(converted.ui.components.find(item => item.id === legacyButton)?.confirmBeforeClick, undefined);
      await undo();
      await expect(legacy(legacyButton)).toBeVisible();
      await context.save();

      await context.reopen();
      await context.design(editorPage);
      await scope(secondButton);
      const reused = mainRows(secondButton).first();
      await expect(reused).toContainText(bundledPlanName);
      await reused.getByRole('button', { name: /^编辑第 1 步/u }).click();
      await expect(reused.locator('[data-ui-legacy-click-plan]')).toHaveText(bundledPlanName);
      await expect(reused.getByRole('button', { name: /^复制第/u })).toHaveCount(0);
    });

    await check('转事件图生成真正的弹窗、分支与参数写入节点；撤销恢复堆栈', async () => {
      await scope();
      const convert = option('转为事件图蓝图', stack());
      await expect(convert).toBeEnabled();
      await convert.click();
      const canvas = page().locator('.generic-blueprint-workspace:visible');
      await expect(canvas.locator('.node-kind-openDataDialog')).toHaveCount(1);
      await expect(canvas.locator('.node-kind-switchValue').first()).toBeAttached();
      await undo();
      await context.design(editorPage);
      await scope();
      await expect(mainRows()).toHaveCount(3);
      const restored = await context.read();
      assert.equal(getPlan(restored)?.id, sourcePlanId);
      assert.equal(restored.blueprints.some(item => item.nodes.some(node => node.type === 'openDataDialog')), false);
      assert.ok(restored.ui.clickPlans?.some(plan => plan.name === bundledPlanName && plan.reusable));
      await redo();
      const saved = await context.save();
      const component = saved.ui.components.find(component => component.id === simpleButton)!;
      assert.equal(component.action, 'blueprint');
      assert.equal(getPlan(saved), undefined);
      const graph = saved.blueprints.find(graph => graph.id === component.blueprintId);
      assert.ok(graph);
      const opens = graph.nodes.find(node => node.type === 'openDataDialog'), writes = graph.nodes.find(node => node.type === 'setVariable');
      assert.ok(opens && writes);
      assert.ok(graph.nodes.some(node => node.type === 'switchValue'));
      assert.ok(graph.links.some(link => link.fromNodeId === opens.id && link.fromPinId === 'out_quantity' && link.toNodeId === writes.id));
      context.evidence.clickSteps = { sourcePlanId, dialogStepId: dialogId, convertedGraphId: graph.id, narrowWidth: 199 };
    });
  },
};
