import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import { behaviorScriptPins, compileBehaviorScript } from '../../src/core/behavior-script';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import type { ComponentValue } from '../../src/core/component-v2-schema';
import { createProject, type Project, type UiComponent } from '../../src/core/model';
import { requireProjectFormat, uiInteractionProjectFormat } from '../../src/core/project-format';
import { createUiActionModule } from '../../src/core/ui-action-module';
import { uiButtonClickPlan, uiClickPlanRows } from '../../src/core/ui-click-steps';
import type { UiClickPlan, UiClickStep } from '../../src/core/ui-interaction-stack-schema';
import { ensureUiPageEvent } from '../../src/core/ui-logic';
import { uiPageOpeningPresets } from '../../src/core/ui-page-opening';
import type { UiValueSource, UiValueStack } from '../../src/core/ui-value-stack-schema';
import type { PagePresetsDesktopContext, PagePresetsDesktopModule } from './page-presets-desktop-context';
import { openDisclosureAncestors } from './ui-disclosures';
import { openUiPreviewForTest } from './ui-preview-window';

const titlePage = 'ui:main', dialogPage = 'qa_stack_dialog', dialogName = '灯塔夜航通行证';
const quotePlan = 'qa_stack_quote', takePlan = 'qa_stack_booking', calibrationPlan = 'qa_stack_calibration';
const sourcePrice = 'qa_stack_raw_price', status = 'qa_stack_status', amount = 'qa_stack_amount', deliveries = 'qa_stack_deliveries', calibration = 'qa_stack_reading';
const launcher = 'qa_stack_launcher', source = 'qa_stack_calibrator', recipient = 'qa_stack_receiver', resultLabel = 'qa_stack_result_label';
const portAmount = 'receipt', captionId = 'qa_stack_caption', surface = 'qa_stack_window_face';
const presetName = '灯塔快速校准', moduleName = '新脚本动作模块';
const accept = '签发通行证', other = '预留通行证', cancel = '取消申请';
const stack = (type: UiValueStack['type'], base: UiValueSource, modifiers?: UiValueStack['modifiers']): UiValueStack => ({ version: 1, type, base, ...(modifiers ? { modifiers } : {}) });
const literal = (type: UiValueStack['type'], value: ComponentValue) => stack(type, { kind: 'literal', value });
const previous = (type: UiValueStack['type'], stepId: string, outputId: string) => stack(type, { kind: 'stepOutput', stepId, outputId });
const variable = (variableId: string) => ({ kind: 'variable' as const, variableId });
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });

function buttonObject(id: string, name: string, page: UiComponent['page'], x: number, y: number, width: number, height: number, parentId?: string): UiComponent[] {
  return [
    { id, kind: 'panel', page, objectRoot: true, name, text: '', x, y, width, height, parentId },
    { id: `${id}_click`, objectId: id, kind: 'button', page, name: '点击交互', text: name, x: 0, y: 0, width: 1, height: 1,
      style: { background: '#206457', hoverBackground: '#28796a', textColor: '#ffffff', borderWidth: 1, borderColor: '#64baaa', radius: 10, fontSize: 20 } },
  ];
}

function attach(components: UiComponent[], identity: string, plan: string) {
  const click = components.find(component => component.id === `${identity}_click`);
  assert.ok(click);
  click.scriptBehaviors = [{ id: `${identity}_mount`, graphId: '', event: 'click', inputs: {}, builtin: { type: 'clickSteps', version: 1, fields: { plan } } }];
}

function currentPlan(project: Project, object: string) {
  const component = project.ui.components.find(item => item.id === `${object}_click`);
  assert.ok(component?.kind === 'button');
  return uiButtonClickPlan(project.ui, component)?.plan;
}

function fixture(name: string) {
  const project = createProject(name);
  project.resourceSettings = { importMode: 'copy', directory: 'assets', ...project.resourceSettings, syncFolders: false };
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
  project.variables.push(
    { id: sourcePrice, name: '原始港币', type: 'number', initial: 5, persistent: false },
    { id: status, name: '收件状态', type: 'string', initial: '尚未处理', persistent: false },
    { id: amount, name: '回执金额', type: 'number', initial: -99, persistent: false },
    { id: deliveries, name: '已交付次数', type: 'number', initial: 0, persistent: false },
    { id: calibration, name: '校准读数', type: 'number', initial: 0, persistent: false },
  );
  project.ui.components.push(...buttonObject(launcher, '申请夜航', 'main', .1, .22, .24, .12),
    ...buttonObject(source, '校准模板源按钮', 'main', .1, .42, .24, .12), ...buttonObject(recipient, '复用校准按钮', 'main', .1, .62, .24, .12),
    { id: resultLabel, kind: 'text', page: 'main', name: '快照结果', text: '设计态回执', x: .45, y: .22, width: .46, height: .14,
      style: { background: '#294559', textColor: '#ffffff', fontSize: 25, align: 'center', radius: 10 },
      propertyControls: { text: { mode: 'follow', stack: stack('string', { kind: 'template', parts: ['回执：', variable(status), ' / 金额：', variable(amount), ' / 次数：', variable(deliveries)] }) } } });
  attach(project.ui.components, launcher, takePlan);
  attach(project.ui.components, source, calibrationPlan);

  const windowId = 'qa_stack_window';
  const actionLabels = [
    { id: 'issue', label: accept, role: 'accept' }, { id: 'reserve', label: other, role: 'other' }, { id: 'dismiss', label: cancel, role: 'cancel' },
  ] as const;
  const components: UiComponent[] = [
    { id: 'qa_stack_scrim', kind: 'image', page: 'custom', name: '夜航幕布', text: '', x: 0, y: 0, width: 1, height: 1, layer: -1, style: { background: '#070f18bb' } },
    { id: windowId, kind: 'panel', page: 'custom', objectRoot: true, name: '通行证窗口', text: '', x: 0, y: 0, width: .64, height: .48,
      layout: { version: 1, anchorX: .5, anchorY: .5, pivotX: .5, pivotY: .5 } },
    { id: surface, kind: 'image', page: 'custom', objectId: windowId, name: '窗口底图', text: '', x: 0, y: 0, width: 1, height: 1, style: { background: '#23445a', borderColor: '#81a7bf', borderWidth: 2, radius: 14 } },
    { id: captionId, kind: 'text', page: 'custom', parentId: windowId, name: '动态报价', text: '使用设计值时没有来宾报价', x: .06, y: .15, width: .88, height: .32,
      style: { textColor: '#ffffff', align: 'center', fontSize: 30 },
      propertyControls: { text: { mode: 'follow', stack: stack('string', { kind: 'template', parts: ['夜航报价：', { kind: 'pageInput', pageId: dialogPage, parameterId: 'quote' }, ' 枚港币'] }) } } },
    ...actionLabels.flatMap(({ id, label }, index) => buttonObject(`qa_stack_${id}`, label, 'custom', .055 + index * .31, .62, .27, .22, windowId)),
  ];
  project.ui.customPages.push({ id: dialogPage, name: dialogName, modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, cancellation: { escape: true, backdrop: false }, components });
  project.ui.pageInterfaces = { ...project.ui.pageInterfaces, [dialogPage]: { version: 1,
    inputs: [{ id: 'quote', name: '本实例报价', direction: 'input', dataType: 'number', required: true }],
    outputs: [{ id: portAmount, name: '实付回执', direction: 'output', dataType: 'number', required: false, defaultValue: -1 }],
    dialogActions: actionLabels.map(action => ({ ...action })),
  } };
  const quoteSource: UiValueSource = { kind: 'pageInput', pageId: dialogPage, parameterId: 'quote' };
  const resultPlans = actionLabels.map(({ id }): UiClickPlan => {
    const planId = `qa_stack_finish_${id}`;
    attach(components, `qa_stack_${id}`, planId);
    return { version: 1, id: planId, name: `夜航结果 ${id}`, steps: [{ id: 'finish', kind: 'finishDialog', actionId: id,
      outputs: { [portAmount]: id === 'dismiss' ? literal('number', 999) : stack('number', quoteSource, id === 'reserve' ? [{ id: 'reserve_fee', kind: 'number', operation: 'add', value: 1 }] : undefined) } }] };
  });

  const moduleId = createUiActionModule(project, 'script');
  const module = project.blueprints.find(item => item.id === moduleId);
  assert.ok(module?.script && module.actionModule);
  module.name = '夜航费结算模块';
  module.script.source = 'function on_click(paid: number): number {\n  return paid + 2;\n}';
  Object.assign(module, behaviorScriptPins(compileBehaviorScript(module.script.source, { version: 2 })));
  delete module.actionModule.passOutputId;

  const remember = (): UiClickStep => ({ id: 'record_action', kind: 'setVariable', variableId: status, value: previous('string', 'ask', 'actionId') });
  const recordAmount = (value = previous('number', 'ask', portAmount)): UiClickStep => ({ id: 'record_amount', kind: 'setVariable', variableId: amount, value });
  project.ui.clickPlans = [
    { version: 1, id: quotePlan, name: '计算夜航报价', reusable: true, description: '将港币快照先加 2 再乘 3，供弹窗和校准共用。',
      inputs: [{ id: 'base_price', name: '未调价港币', type: 'number' }],
      outputs: [{ id: 'total', name: '最终报价', type: 'number', value: stack('number', { kind: 'planInput', inputId: 'base_price' },
        [{ id: 'tax_add', kind: 'number', operation: 'add', value: 2 }, { id: 'rate_mul', kind: 'number', operation: 'multiply', value: 3 }]) }], steps: [] },
    { version: 1, id: takePlan, name: '夜航通行证作业', steps: [
      { id: 'quote', kind: 'plan', planId: quotePlan, inputs: { base_price: stack('number', variable(sourcePrice)) } },
      { id: 'ask', kind: 'dialog', pageId: dialogPage, inputs: { quote: previous('number', 'quote', 'total') }, branches: [
        { value: 'issue', steps: [{ id: 'charge', kind: 'module', graphId: moduleId, inputs: { paid: previous('number', 'ask', portAmount) } },
          { ...remember(), id: 'issue_status' }, { ...recordAmount(previous('number', 'charge', 'result')), id: 'issue_amount' }] },
        { value: 'reserve', steps: [{ ...remember(), id: 'reserve_status' }, { ...recordAmount(), id: 'reserve_amount' }] },
        { value: 'dismiss', steps: [{ ...remember(), id: 'dismiss_status' }, { ...recordAmount(), id: 'dismiss_amount' }] },
      ] },
      { id: 'increment', kind: 'setVariable', variableId: deliveries, value: stack('number', variable(deliveries), [{ id: 'once', kind: 'number', operation: 'add', value: 1 }]) },
    ] },
    { version: 1, id: calibrationPlan, name: '快速校准作业', steps: [
      { id: 'calibrate', kind: 'plan', planId: quotePlan, inputs: { base_price: literal('number', 4) } },
      { id: 'readout', kind: 'setVariable', variableId: calibration, value: previous('number', 'calibrate', 'total') },
    ] },
    ...resultPlans,
  ];

  project.ui.animationPresets = [{ id: 'qa_stack_exit', name: '夜航窗口退场', duration: 2, tracks: [
    { property: 'x', keys: [{ time: 0, value: 0, easing: 'linear' }, { time: 2, value: .12, easing: 'linear' }] },
    { property: 'opacity', keys: [{ time: 0, value: 1, easing: 'linear' }, { time: 2, value: .2, easing: 'linear' }] },
  ] }];
  const lifecycle = ensureUiPageEvent(project, dialogPage, dialogName, 'closeRequested');
  const exit = blueprintNodeDefaults('playUiAnimationPreset', lifecycle.graph.nodes.length);
  Object.assign(exit.properties, { componentId: windowId, presetId: 'qa_stack_exit', wait: true });
  lifecycle.graph.nodes.push(exit);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(lifecycle.graph, lifecycle.node.id, 'exec', exit.id, 'exec_in'), undefined);
  requireProjectFormat(project, uiInteractionProjectFormat);
  return project;
}

async function clickCard(context: PagePresetsDesktopContext, id: string) {
  await context.design(titlePage);
  await context.selectObject(id);
  const components = context.page.locator(`.ui-inspector-view:not([hidden]) [data-ui-object-components="${id}"]`);
  await openDisclosureAncestors(components);
  await expect(components).toBeVisible();
  const card = components.locator(`[data-ui-object-component="${id}_click"] > details.ui-inline-component-card`);
  await expect(card).toBeVisible();
  if (await card.getAttribute('open') === null) await card.locator(':scope > summary').click();
  const details = card.locator(`details[data-ui-inspector-group="click-steps-${id}_click"]`);
  await expect(details).toBeVisible();
  if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  const body = details.locator('[data-ui-click-steps]');
  await expect(body).toBeVisible();
  return body;
}

async function verifyDataDialog(context: PagePresetsDesktopContext) {
  const original = await context.read();
  await context.design(titlePage);
  const preview = await openUiPreviewForTest(context.app, context.page);
  const frame = preview.getByLabel('参数联动预演画面', { exact: true });
  const overlay = frame.locator(`[data-preview-page="${dialogPage}"]`);
  const title = frame.locator('[data-preview-page="ui:main"]');
  const readout = title.locator(`[data-preview-component="${resultLabel}"]`);
  const face = overlay.locator(`[data-preview-component="${surface}"]`);
  const price = preview.getByLabel('预演参数 原始港币', { exact: true });
  const seconds = preview.getByLabel('预演时间', { exact: true });
  const instant = async () => Number.parseFloat(await seconds.innerText());
  const advance = async () => {
    const start = await instant();
    await button(preview, '推进 1 秒').click();
    await expect(seconds).toHaveText(`${(start + 1).toFixed(2)} 秒`);
  };
  const read = (action: string, receipt: number, count: number) => expect(readout).toHaveText(`回执：${action} / 金额：${receipt} / 次数：${count}`);
  const caption = (expected: number) => expect(overlay.locator(`[data-preview-component="${captionId}"]`)).toHaveText(`夜航报价：${expected} 枚港币`);
  const geometry = () => face.evaluate(element => {
    const bounds = element.getBoundingClientRect(), page = element.closest('[data-preview-page]')!.getBoundingClientRect();
    return { x: (bounds.left + bounds.width / 2 - page.left) / page.width, opacity: Number(getComputedStyle(element).opacity) };
  });
  const open = async (value: number) => {
    await button(title, '申请夜航').click();
    await expect(overlay).toBeVisible();
    await expect(preview.getByLabel('当前预演页面', { exact: true })).toHaveText(dialogName);
    await expect(title).toHaveAttribute('inert', '');
    await caption(value);
    const instance = await overlay.getAttribute('data-preview-instance');
    assert.ok(instance);
    return instance;
  };
  try {
    await preview.getByLabel('按时间预演', { exact: true }).check();
    await read('尚未处理', -99, 0);
    const first = await open(21);
    await context.capture('01-多结果弹窗与动态报价', frame);
    await price.fill('9');
    await price.press('Tab');
    await expect(price).toHaveValue('9');
    await caption(21);
    const before = await geometry();
    await button(overlay, accept).click();
    await expect(overlay).toHaveAttribute('inert', '');
    await read('尚未处理', -99, 0);
    await advance();
    await expect(overlay).toBeVisible();
    const middle = await geometry();
    assert.ok(Math.abs(middle.x - before.x - .06) < .012 && Math.abs(before.opacity - 1) < .01 && Math.abs(middle.opacity - .6) < .03, JSON.stringify({ before, middle }));
    await read('尚未处理', -99, 0);
    await context.capture('02-关闭请求等待退场且未交付', frame);
    await frame.press('Escape');
    await advance();
    await expect(overlay).toHaveCount(0);
    await read('issue', 23, 1);
    await advance();
    await read('issue', 23, 1);

    const second = await open(33);
    await button(overlay, other).click();
    await advance();
    await read('issue', 23, 1);
    await advance();
    await expect(overlay).toHaveCount(0);
    await read('reserve', 34, 2);
    await context.capture('03-第三选项正常返回本次回执', frame);

    const third = await open(33);
    await button(overlay, cancel).click();
    await advance();
    await read('reserve', 34, 2);
    await advance();
    await expect(overlay).toHaveCount(0);
    await read('dismiss', -1, 3);
    assert.equal(new Set([first, second, third]).size, 3);
    const results = preview.locator('.ui-preview-page-results');
    await results.locator(':scope > summary').click();
    await expect(results.locator(':scope > div')).toHaveCount(3);
    await expect(results.locator(':scope > div').last()).toContainText('cancelled');
    await expect(results.locator(':scope > div').last()).toContainText('实付回执：-1');
    await expect(results).not.toContainText('实付回执：999');
    await context.capture('04-取消快照不泄漏上次输出', preview);
    assert.deepEqual(await context.read(), original);
    context.evidence.dialogComposition = { instances: [first, second, third], during: { before, middle }, outcomes: [['issue', 23, 1], ['reserve', 34, 2], ['dismiss', -1, 3]] };
  } catch (error) {
    if (!preview.isClosed()) await context.capture('组合预演失败现场', preview).catch(() => undefined);
    throw error;
  } finally {
    await preview.close();
  }
}

export const uiInteractionCompositionAcceptance: PagePresetsDesktopModule = {
  fixture: ({ name }) => fixture(name),
  async run(context) {
    await context.check('真实预演串接修改器、预设、多结果、动作模块与等待退场', () => verifyDataDialog(context));

    const addMenu = () => context.page.locator('.ui-click-steps-menu:popover-open');
    let savedPreset = '', createdModule = '', convertedGraph = '';
    await context.check('另存独立步骤预设，在第二按钮真实调用和创建受限脚本模块', async () => {
      const before = await context.read();
      const card = await clickCard(context, source);
      await button(card, '另存为步骤预设…').click();
      const preset = card.getByRole('group', { name: '另存为步骤预设', exact: true });
      await preset.getByLabel('步骤预设名称', { exact: true }).fill(presetName);
      await button(preset, '保存步骤预设').click();
      await expect(card.getByRole('status').filter({ hasText: presetName })).toBeVisible();
      const saved = await context.save();
      const result = saved.ui.clickPlans?.find(plan => plan.reusable && plan.name === presetName);
      assert.ok(result && result.id !== calibrationPlan);
      savedPreset = result.id;
      assert.deepEqual(currentPlan(saved, source), currentPlan(before, source));
      assert.deepEqual(result.steps, currentPlan(saved, source)?.steps);

      const second = await clickCard(context, recipient);
      await button(second, '启用点击步骤').click();
      await button(second, '添加步骤').click();
      await addMenu().getByRole('searchbox', { name: '搜索步骤名称或说明', exact: true }).fill(presetName);
      await expect(addMenu().locator('[data-ui-click-add-group="local"]')).toContainText(presetName);
      await addMenu().locator(`[data-ui-click-add-option="plan:${savedPreset}"]`).click();
      await expect(addMenu()).toHaveCount(0);
      await expect(second.locator('[data-ui-click-step-kind="plan"]').getByLabel('步骤预设', { exact: true })).toHaveValue(savedPreset);
      await button(second, '添加步骤').click();
      await addMenu().locator('[data-ui-click-add-option="create:script"]').click();
      const row = second.locator('[data-ui-click-step-kind="module"]');
      await expect(row).toHaveCount(1);
      await expect(row.getByLabel('动作模块', { exact: true }).locator('option:checked')).toHaveText(moduleName);
      await expect(row.getByRole('button', { name: '打开动作模块', exact: true })).toBeEnabled();
      await context.capture('05-第二按钮调用预设与自制动作模块');
      const latest = await context.save();
      const linked = currentPlan(latest, recipient);
      assert.ok(linked);
      assert.deepEqual(linked.steps.map(step => step.kind), ['plan', 'module']);
      const module = latest.blueprints.find(item => linked.steps.some(step => step.kind === 'module' && step.graphId === item.id));
      assert.ok(module?.script && module.actionModule);
      createdModule = module.id;
      assert.equal(module.script.version, 2);
      assert.equal(module.actionModule.passOutputId, 'result');
      assert.deepEqual(currentPlan(latest, source), currentPlan(before, source));
      await button(row, '打开动作模块').click();
      const generator = context.page.locator(`[data-ui-action-module="${createdModule}"]`);
      await expect(generator.getByLabel('动作模块放行条件', { exact: true })).toHaveValue('result');
      await generator.locator('summary').filter({ hasText: '输入和结果设置' }).click();
      const outputName = generator.getByLabel('结果 result 的显示名称', { exact: true });
      await outputName.fill('校准许可');
      await outputName.press('Enter');
      await expect(generator.getByLabel('动作模块结果', { exact: true })).toContainText('校准许可');
      await context.capture('06-打开自制受限脚本模块');
      assert.equal((await context.save()).blueprints.find(graph => graph.id === createdModule)?.exposedOutputs[0]?.name, '校准许可');
    });

    await context.check('199px 深浅配色的结果分支与添加步骤菜单不横向溢出', async () => {
      const panel = context.page.locator('.ui-inspector-shell .inspector-scroll:visible');
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme);
        const card = await clickCard(context, launcher);
        const ask = card.locator('[data-ui-click-step-id="ask"]');
        const expand = ask.getByRole('button', { name: /^编辑第 \d+ 步 打开叠加弹窗/u });
        if (await expand.getAttribute('aria-expanded') !== 'true') await expand.click();
        const branch = ask.locator('[data-ui-click-branch="issue"]');
        await expect(branch).toBeVisible();
        await context.narrowTo199(panel);
        await branch.locator('[data-ui-click-step-id="charge"]').scrollIntoViewIfNeeded();
        await context.assertNoHorizontalOverflow(`组合步骤展开 ${theme}`, panel, 199);
        await context.capture(`07-结果分支展开-${theme}-199px`, panel);
        await branch.getByRole('button', { name: '添加步骤', exact: true }).click();
        await context.assertPopoverFits(`分支添加步骤 ${theme}`, addMenu());
        await expect(addMenu().getByRole('searchbox')).toBeFocused();
        await context.capture(`08-分支添加菜单-${theme}-199px`);
        await addMenu().getByRole('searchbox').press('Escape');
        await expect(addMenu()).toHaveCount(0);
        await context.restoreWidth();
      }
    });

    await context.check('转图生成真实分支、预设数据引脚与可追溯步骤资源，单次撤销重做', async () => {
      const card = await clickCard(context, launcher);
      await expect(card).toHaveAttribute('data-ui-click-plan', takePlan);
      await expect(card.getByLabel('启用点击步骤堆栈', { exact: true })).toBeChecked();
      const convert = button(card, '转为事件图蓝图');
      await expect(convert).toBeEnabled();
      await convert.click();
      const graph = context.page.locator('.generic-blueprint-workspace:visible');
      await expect(graph.locator('.node-kind-openDataDialog')).toHaveCount(1);
      await expect(graph.locator('.node-kind-switchValue')).toHaveCount(1);
      const callout = graph.locator('.node-kind-runClickPlan').filter({ hasText: '计算夜航报价' });
      await expect(callout.locator('[data-pin-id="out_total"][data-pin-type="number"]')).toHaveCount(1);
      await button(graph, '框选全部节点').click();
      await expect(graph.locator('.node-kind-switchValue')).toBeInViewport();
      await context.capture('09-点击步骤转换为可编辑事件图');
      await button(context.page, '撤销').click();
      await expect(await clickCard(context, launcher)).toHaveAttribute('data-ui-click-plan', takePlan);
      await button(context.page, '重做').click();
      const latest = await context.save();
      assert.equal(latest.schemaVersion, uiInteractionProjectFormat);
      assert.equal(currentPlan(latest, launcher), undefined);
      assert.ok(!latest.ui.clickPlans?.some(plan => plan.id === takePlan));
      const original = latest.ui.components.find(component => component.id === `${launcher}_click`);
      assert.equal(original?.action, 'blueprint');
      const converted = latest.blueprints.find(item => item.id === original?.blueprintId);
      assert.ok(converted);
      convertedGraph = converted.id;
      const ask = converted.nodes.find(node => node.type === 'openDataDialog'), choose = converted.nodes.find(node => node.type === 'switchValue');
      const call = converted.nodes.find(node => node.type === 'runClickPlan' && node.properties.planId === quotePlan);
      assert.ok(ask && choose && call);
      assert.equal(ask.properties.pageId, dialogPage);
      assert.ok(['exec_in', 'exec_out', 'aborted', 'arg_base_price', 'out_total'].every(id => call.pins.some(pin => pin.id === id)));
      assert.ok(converted.links.some(link => link.fromNodeId === call.id && link.fromPinId === 'out_total' && link.toNodeId === ask.id && link.toPinId === 'arg_quote'));
      assert.ok(converted.links.some(link => link.fromNodeId === ask.id && link.fromPinId === 'actionId' && link.toNodeId === choose.id && link.toPinId === 'key'));
      for (const identity of ['issue', 'reserve', 'dismiss']) assert.match(String(choose.properties.cases), new RegExp(`"key":"${identity}"`, 'u'));
      const retained = converted.nodes.filter(node => node.type === 'runClickPlan' && node.properties.planId !== quotePlan);
      assert.ok(retained.some(node => latest.ui.clickPlans?.some(plan => plan.id === node.properties.planId && plan.reusable && [...uiClickPlanRows(plan)].some(step => step.kind === 'module'))));
      assert.ok(currentPlan(latest, recipient)?.steps.some(step => step.kind === 'plan' && step.planId === savedPreset));
      assert.ok(latest.blueprints.some(item => item.id === createdModule && item.actionModule));
      context.evidence.conversion = { id: converted.id, quote: call.id, dialog: ask.id, branch: choose.id, helperPlanIds: retained.map(node => node.properties.planId), reusedPreset: savedPreset, scriptModule: createdModule };
    });

    await context.check('保存重开后实际运行另存预设与转图后的弹窗分支', async () => {
      await context.reopen();
      const second = await clickCard(context, recipient);
      const row = second.locator('[data-ui-click-step-kind="plan"]');
      await expect(row).toContainText(presetName);
      const expand = row.getByRole('button', { name: /^编辑第 \d+ 步 插入步骤预设/u });
      if (await expand.getAttribute('aria-expanded') !== 'true') await expand.click();
      await expect(row.getByLabel('步骤预设', { exact: true })).toHaveValue(savedPreset);
      const saved = await context.read();
      assert.equal(saved.ui.components.find(item => item.id === `${launcher}_click`)?.blueprintId, convertedGraph);
      const preview = await openUiPreviewForTest(context.app, context.page);
      try {
        const frame = preview.getByLabel('参数联动预演画面', { exact: true });
        await button(frame, '复用校准按钮').click();
        await expect(preview.getByLabel('预演参数 校准读数', { exact: true })).toHaveValue('18');
        await expect(preview.getByLabel('预演参数 已交付次数', { exact: true })).toHaveValue('0');
        await context.capture('10-保存重开后实点复用预设并读回18', preview);
        await preview.getByLabel('按时间预演', { exact: true }).check();
        await button(frame, '申请夜航').click();
        const overlay = frame.locator(`[data-preview-page="${dialogPage}"]`);
        await expect(overlay).toContainText('夜航报价：21 枚港币');
        await button(overlay, accept).click();
        await button(preview, '推进 1 秒').click();
        await expect(overlay).toBeVisible();
        await expect(preview.getByLabel('预演参数 已交付次数', { exact: true })).toHaveValue('0');
        await button(preview, '推进 1 秒').click();
        await expect(overlay).toHaveCount(0);
        await expect(frame.locator(`[data-preview-component="${resultLabel}"]`)).toHaveText('回执：issue / 金额：23 / 次数：1');
        await context.capture('11-转图后节点调用仍完成等待和回执', frame);
      } finally {
        await preview.close();
      }
      assert.deepEqual(await context.read(), saved);
    });
  },
};
