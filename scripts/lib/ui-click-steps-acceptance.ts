import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { expect, type Locator } from '@playwright/test';
import { buildExtension } from '../../src/core/extension-authoring';
import { planExtension } from '../../src/core/extensions';
import { createProject, type Project } from '../../src/core/model';
import { uiInteractionProjectFormat } from '../../src/core/project-format';
import { createUiActionModule } from '../../src/core/ui-action-module';
import { uiButtonClickPlan } from '../../src/core/ui-click-steps';
import type { UiClickPlan } from '../../src/core/ui-interaction-stack-schema';
import type { PagePresetsDesktopModule } from './page-presets-desktop-context';
import { openDisclosureAncestors } from './ui-disclosures';

const editorPage = 'ui:main', simpleButton = 'qa_click_simple', secondButton = 'qa_click_other', legacyButton = 'qa_click_legacy';
const dataDialog = 'qa_click_dialog', quantity = 'qa_click_quantity', name = '多结果数量组合';
const bundledPlan = 'qa_install_plan', bundledPlanName = '试玩记录示例', packageId = 'qa.click-steps';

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
    );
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
    source.ui.clickPlans = [provided];
    source.schemaVersion = uiInteractionProjectFormat;
    const release = buildExtension(source, { pages: [], blueprints: [], clickPlans: [bundledPlan] }, { id: packageId, name: '桌面点击步骤夹具', author: '验收', license: 'CC0', version: '1.0.0' }, {});
    assert.deepEqual(release.problems, []);
    assert.ok(release.project && release.manifest);
    const projectHash = createHash('sha256').update(JSON.stringify(release.project)).digest('hex');
    const installed = planExtension(project, { kind: 'install', packageId }, { project: release.project, manifest: { ...release.manifest, project: projectHash } });
    assert.deepEqual(installed.problems, []);
    assert.ok(installed.canApply && installed.changed && installed.candidate);
    return installed.candidate;
  },
  async run(context) {
    const { check, capture } = context;
    const page = () => context.page;
    const inspector = () => page().locator('.ui-inspector:visible'), panel = () => page().locator('.ui-inspector-shell .inspector-scroll:visible');
    const group = (componentId = simpleButton) => inspector().locator(`details[data-ui-inspector-group="click-steps-${componentId}"]:visible`);
    const stack = (componentId = simpleButton) => group(componentId).locator('[data-ui-click-steps]');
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
      const node = group(componentId);
      await expect(node).toHaveCount(1);
      return node;
    };
    const openSteps = async (componentId = simpleButton) => {
      const fold = await scope(componentId);
      if (await fold.getAttribute('open') === null) await fold.locator(':scope > summary').click();
      await expect(stack(componentId)).toBeVisible();
      return stack(componentId);
    };
    const addTrigger = (list: Locator) => option('添加步骤', list.locator(':scope > [data-ui-click-add-step]'));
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
    let dialogId = '', presetId = '', sourcePlanId = '';

    await check('简单按钮维持旧动作；显式添加确认步骤与导入主操作可一次撤销', async () => {
      await scope();
      await expect(inspector().getByLabel('点击动作', { exact: true })).toHaveValue('preferences');
      await expect(group()).not.toHaveAttribute('open');
      assert.equal(getPlan(await context.read()), undefined);
      await openSteps();
      await option('添加执行前确认', stack()).click();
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
      const enabled = stack().getByLabel('启用点击步骤堆栈', { exact: true });
      await enabled.uncheck();
      await expect(inspector().getByLabel('点击动作', { exact: true })).toHaveCount(0);
      await expect(stack()).toContainText('若要恢复原点击动作，请移除堆栈。');
      const order = inspector().locator('[data-ui-inspector-group="interaction-click-order"]');
      await order.locator(':scope > summary').click();
      const orderStep = order.locator('[data-click-source="clickPlan"]');
      await expect(orderStep).toContainText('原主操作不会自动恢复');
      await expect(order.locator('[data-click-source="action"]')).toHaveCount(0);
      const heading = group().locator(':scope > summary');
      await heading.click();
      await expect(stack()).toBeHidden();
      await orderStep.getByRole('button', { name: /^编辑：/u }).click();
      await expect(stack()).toBeVisible();
      await expect(heading).toBeFocused();
      await option('移除堆栈并恢复原点击动作…', stack()).click();
      await option('确认移除', stack()).click();
      await expect(inspector().getByLabel('点击动作', { exact: true })).toHaveValue('preferences');
      await undo();
      await expect(enabled).not.toBeChecked();
      await undo();
      await expect(enabled).toBeChecked();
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
      await dialog.getByLabel('选择要处理的结果', { exact: true }).selectOption('inspect');
      await option('添加结果分支', dialog).click();
      const detailBranch = dialog.locator('[data-ui-click-branch="inspect"]');
      await add(detailBranch.locator('[data-ui-click-list="branch"]'), '条件拦截');
      await expect(detailBranch.locator('[data-ui-click-step-kind="condition"]')).toBeVisible();
      await expect(detailBranch.getByLabel('选择要处理的结果', { exact: true })).toHaveCount(0);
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
      const rowEnabled = (index: number) => mainRows().nth(index).locator(':scope > .ui-click-steps-row-head > [data-ui-click-step-enabled]');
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

    await check('深浅主题 199 px 栏：多结果分支和展开来源不溢出，菜单按来源分组并搜索说明', async () => {
      const installed = (await context.read()).extensions?.installed.find(item => item.id === packageId);
      const extensionPreset = installed?.resources.find(item => item.kind === 'clickPlan' && item.id === bundledPlan);
      assert.ok(extensionPreset?.kind === 'clickPlan');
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
        await expect(menu().locator('[data-ui-click-add-group="extension"]')).toContainText(bundledPlanName);
        await context.assertPopoverFits(`${theme} · 步骤添加`, menu());
        const query = menu().getByLabel('搜索步骤名称或说明', { exact: true });
        await expect(query).toBeFocused();
        await query.fill('门槛计算购物');
        await expect(option('计算门槛动作', menu().locator('[data-ui-click-add-group="local"]'))).toBeVisible();
        await expect(menu().locator('section')).toHaveCount(1);
        await query.fill('扩展步骤中的目录说明');
        const filtered = option(bundledPlanName, menu().locator('[data-ui-click-add-group="extension"]'));
        await expect(filtered).toHaveAttribute('data-ui-click-add-option', `plan:${extensionPreset.projectId}`);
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
        await query.fill('扩展步骤中的目录说明');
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

    await check('另存组合后跨按钮调用，复用不会联带改写源；旧确认完整兼容', async () => {
      await option('另存为步骤预设…', stack()).click();
      await stack().getByLabel('步骤预设名称', { exact: true }).fill(name);
      await option('保存步骤预设', stack()).click();
      let saved = await context.save();
      const preset = saved.ui.clickPlans?.find(plan => plan.name === name && plan.reusable);
      assert.ok(preset); presetId = preset.id;
      assert.notEqual(preset.id, sourcePlanId);
      assert.deepEqual(preset.steps, getPlan(saved)?.steps);
      const target = await openSteps(secondButton);
      await option('启用点击步骤', target).click();
      await add(mainStack(secondButton), name);
      saved = await context.save();
      assert.equal(getPlan(saved, secondButton)?.steps[0]?.kind, 'plan');
      const reused = getPlan(saved, secondButton)!.steps[0];
      if (reused.kind === 'plan') assert.equal(reused.planId, presetId);
      assert.equal(getPlan(saved)?.id, sourcePlanId);
      await scope(legacyButton);
      const legacy = inspector().locator(`details[data-ui-inspector-group="confirm-before-click-${legacyButton}"]`);
      await openDisclosureAncestors(legacy);
      if (await legacy.getAttribute('open') === null) await legacy.locator(':scope > summary').click();
      await expect(legacy.getByLabel('启用执行前二次确认', { exact: true })).toBeChecked();
      await expect(legacy.getByLabel('提示文字', { exact: true })).toHaveValue('仍使用旧确认。');
      assert.equal(getPlan(saved, legacyButton), undefined);
      await context.reopen();
      await context.design(editorPage);
      await openSteps(secondButton);
      await expect(mainRows(secondButton).nth(0)).toContainText(name);
    });

    await check('转事件图生成真正的弹窗、分支与参数写入节点；撤销恢复堆栈', async () => {
      await openSteps();
      const convert = option('转为事件图蓝图', stack());
      await expect(convert).toBeEnabled();
      await convert.click();
      const canvas = page().locator('.generic-blueprint-workspace:visible');
      await expect(canvas.locator('.node-kind-openDataDialog')).toHaveCount(1);
      await expect(canvas.locator('.node-kind-switchValue').first()).toBeAttached();
      await undo();
      await context.design(editorPage);
      await openSteps();
      await expect(mainRows()).toHaveCount(3);
      const restored = await context.read();
      assert.equal(getPlan(restored)?.id, sourcePlanId);
      assert.equal(restored.blueprints.some(item => item.nodes.some(node => node.type === 'openDataDialog')), false);
      assert.ok(restored.ui.clickPlans?.some(plan => plan.id === presetId && plan.reusable));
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
      context.evidence.clickSteps = { sourcePlanId, presetId, dialogStepId: dialogId, convertedGraphId: graph.id, narrowWidth: 199 };
    });
  },
};
