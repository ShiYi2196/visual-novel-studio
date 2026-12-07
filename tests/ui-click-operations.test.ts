import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { createConfirmationPage } from '../src/core/game-flow';
import { createProject, projectSchema, type Project, type UiClickPlan, type UiClickStep, type UiComponent, type UiValueStack } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { appendUiButtonClickStep, clearUiButtonClickOperations, convertUiLegacyClickConfirmation, duplicateUiButtonClickStep, removeUiButtonClickStep, setUiButtonClickPlanEnabled, uiClickLiteral, uiClickStepsAppendProblem, uiLegacyClickConfirmationProblem, updateUiButtonClickPlan, updateUiClickPlanPreset } from '../src/core/ui-click-steps-authoring';
import { findUiClickPlan, uiButtonClickPlan } from '../src/core/ui-click-steps';
import { uiClickPlanComponentProblems } from '../src/core/ui-click-steps-validation';
import { uiClickStepsBuiltinType } from '../src/core/ui-interaction-stack-schema';
import { createUiEventGraph, ensureUiClickEvent, uiPageComponents } from '../src/core/ui-logic';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { uiPageFlowEvents } from '../src/core/ui-page-flow';
import { buildUiConfirmationLayout } from '../src/core/ui-confirmation-layout';
import { baseConfirmationInterface } from '../src/core/ui-confirmation-schema';
import { uiPageOpeningPresets } from '../src/core/ui-page-opening';

const main = 'ui:main', launchId = 'launcher', otherId = 'other_launcher';
const launch = (project: Project, id = launchId) => uiPageComponents(project, main).find(component => component.id === id)!;
const attachment = (project: Project, id = launchId) => uiButtonClickPlan(project.ui, launch(project, id));
const click = (componentId = launchId): UiPreviewEvent => ({ kind: 'click', componentId });
const view = (project: Project, ...events: UiPreviewEvent[]) => previewUiLogic(project, project.ui.components, main, {}, events, { host: 'title', timed: true });
const emitValue = (stepId: string): Extract<UiValueStack['base'], { kind: 'stepOutput' }> => ({ kind: 'stepOutput', stepId, outputId: 'value' });
const write = (id: string, value = uiClickLiteral('number', 5), variableId = 'counter'): Extract<UiClickStep, { kind: 'setVariable' }> => ({ id, kind: 'setVariable', variableId, value });
const numberFrom = (stepId: string): UiValueStack => ({ version: 1, type: 'number', base: emitValue(stepId) });

function fixture(action: UiComponent['action'] = 'mute') {
  const project = createProject('点击操作创作');
  project.ui.pages = { main: { layout: 'custom' } };
  project.ui.components.push({ id: launchId, page: 'main', kind: 'button', text: '购买', action, x: .1, y: .2, width: .3, height: .15 });
  project.variables.push({ id: 'counter', name: '计数', type: 'number', initial: 0, persistent: false }, { id: 'caption', name: '提示', type: 'string', initial: '', persistent: false });
  return project;
}

function legacyConfirmationPage(project: Project, name: string) {
  const pageId = 'legacy_confirmation';
  const layout = buildUiConfirmationLayout({ pageId, colors: project.ui, makeId: role => 'legacy_confirm_' + role, imageMode: 'color' });
  const page = { id: pageId, name, modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, components: layout.components };
  project.ui.customPages.push(page);
  (project.ui.pageInterfaces ??= {})[pageId] = baseConfirmationInterface();
  return { ...layout, page };
}

function assignedPlan(project: Project, plan: UiClickPlan, button = launch(project)) {
  if (!findUiClickPlan(project.ui, plan.id)) (project.ui.clickPlans ??= []).push(plan);
  (button.scriptBehaviors ??= []).push({ id: 'click_mount', graphId: '', event: 'click', inputs: {}, builtin: { type: uiClickStepsBuiltinType, version: 1, fields: { plan: plan.id } } });
}

test('直接追加把旧主操作和新步骤写进同一个历史版本，仍只执行一次', () => {
  const project = fixture('setPlayerPreference'), button = launch(project);
  Object.assign(button, { preference: 'fullscreen', preferenceValue: false, clickMode: 'replace' });
  assert.equal(uiClickStepsAppendProblem(project, main, launchId), undefined);
  const checked = structuredClone(project);
  const added = mutateProject(project, draft => { appendUiButtonClickStep(draft, main, launchId, write('write_new')); });
  assert.deepEqual(project, checked);
  assert.equal(launch(added).clickMode, 'replace');
  assert.deepEqual(attachment(added)?.plan?.steps.map(step => step.kind), ['builtin', 'setVariable']);
  assert.deepEqual(attachment(added)?.plan?.steps[0], { id: attachment(added)?.plan?.steps[0].id, kind: 'builtin', action: 'setPlayerPreference', preference: 'fullscreen', value: uiClickLiteral('boolean', false) });
  assert.equal(view(added, click()).variables.counter, 5);
  assert.equal(projectSchema.safeParse(added).success, true);

  const toggle = fixture();
  appendUiButtonClickStep(toggle, main, launchId, write('add_value'));
  assert.equal(view(toggle, click()).muted, true);
  assert.equal(view(toggle, click(), click()).muted, false);
});

test('第一次追加若无法保留旧蓝图或达到容量，完全不改工程', () => {
  const project = fixture('blueprint');
  const graph = createBlueprintGraph('ui', '特殊调用'); graph.uiPageId = main; project.blueprints.push(graph);
  launch(project).blueprintId = graph.id;
  const old = structuredClone(project);
  assert.match(uiClickStepsAppendProblem(project, main, launchId)!, /无损/);
  assert.throws(() => appendUiButtonClickStep(project, main, launchId, write('new_operation')), /无损/);
  assert.deepEqual(project, old);

  delete launch(project).blueprintId; launch(project).action = 'mute';
  launch(project).scriptBehaviors = Array.from({ length: 16 }, (_, index) => ({ id: `legacy_${index}`, graphId: graph.id, event: 'show', inputs: {} }));
  const full = structuredClone(project);
  assert.match(uiClickStepsAppendProblem(project, main, launchId)!, /16 个组件/);
  assert.throws(() => appendUiButtonClickStep(project, main, launchId, write('new_operation')), /16 个组件/);
  assert.deepEqual(project, full);
});

test('编辑旧步骤计划按按钮分叉；现有预设调用执行，不允许新增或复制预设调用', () => {
  const project = fixture();
  const other = { ...launch(project), id: otherId };
  project.ui.components.push(other);
  const shared = { id: 'shared_old', version: 1, name: '共享原计划', reusable: true, steps: [write('old_write')] } satisfies UiClickPlan;
  const caller = { id: 'local_old', version: 1, name: '旧调用计划', steps: [{ id: 'old_call', kind: 'plan', planId: shared.id }] } satisfies UiClickPlan;
  assignedPlan(project, shared, launch(project)); assignedPlan(project, caller, other);
  const edited = appendUiButtonClickStep(project, main, launchId, write('mine', uiClickLiteral('number', 27)), undefined, shared.id);
  assert.notEqual(edited.id, shared.id);
  assert.deepEqual(findUiClickPlan(project.ui, shared.id), shared);
  assert.equal(attachment(project, otherId)?.planId, caller.id);
  assert.equal(view(project, click()).variables.counter, 27);
  assert.equal(view(project, click(otherId)).variables.counter, 5);
  const snapshot = structuredClone(project);
  assert.throws(() => appendUiButtonClickStep(project, main, launchId, { id: 'new_call', kind: 'plan', planId: shared.id }), /不再添加步骤预设/);
  assert.throws(() => updateUiButtonClickPlan(project, main, launchId, plan => { plan.steps.push({ id: 'new_call', kind: 'plan', planId: shared.id }); }), /不再添加步骤预设/);
  assert.throws(() => duplicateUiButtonClickStep(project, main, otherId, 'old_call'), /不再添加步骤预设/);
  assert.throws(() => appendUiButtonClickStep(project, main, launchId, write('stale'), undefined, shared.id), /已变化/);
  assert.deepEqual(project, snapshot);
});

test('只归扩展所有的非公共计划也不被原地更新或回收，其他引用保持原字节', () => {
  const project = fixture();
  const managed = { id: 'ext_private', version: 1, name: '扩展计划', steps: [write('old_write')] } satisfies UiClickPlan;
  const publicPlan = { ...managed, id: 'ext_reusable', reusable: true } satisfies UiClickPlan;
  assignedPlan(project, managed);
  project.ui.clickPlans!.push(publicPlan);
  const provenance = { id: 'legacy.extension', name: '旧版扩展', version: '1.0.0' };
  const resources = [managed, publicPlan].map(plan => ({ id: plan.id, name: plan.name, kind: 'clickPlan' as const }));
  project.extensions = { formatVersion: 2, installed: [{ ...provenance, manifest: { ...provenance, format: 'vns-extension', formatVersion: 2, author: '作者', license: '示例', description: '', dependencies: [], bindings: [], provides: [resources[1]], project: '0'.repeat(64), files: [] },
    bindings: {}, idMap: Object.fromEntries(resources.map(resource => [resource.id, resource.id])), resources: resources.map((resource, index) => ({ ...resource, projectId: resource.id, baselineVersion: provenance.version, baseline: structuredClone([managed, publicPlan][index]) })) }], adoptions: [] };
  const snapshot = structuredClone(project.extensions);
  const edited = appendUiButtonClickStep(project, main, launchId, write('mine'));
  assert.notEqual(edited.id, managed.id);
  assert.equal(edited.reusable, undefined);
  assert.deepEqual(findUiClickPlan(project.ui, managed.id), managed);
  assert.throws(() => updateUiClickPlanPreset(project, publicPlan.id, plan => { plan.name = '覆盖扩展'; }, true), /扩展/);
  assert.deepEqual(project.extensions, snapshot);
  assert.equal(projectSchema.safeParse(project).success, true);
});

test('复制操作树重写分支父级及局部结果，保留真正的前序输出和原路径', () => {
  const project = fixture();
  appendUiButtonClickStep(project, main, launchId, write('earlier'));
  const parent: UiClickStep = { id: 'choose', kind: 'condition', condition: uiClickLiteral('boolean', true), branches: [{ value: true, steps: [write('local', numberFrom('earlier')),
    write('consume', { version: 1, type: 'number', base: { kind: 'select', condition: emitValue('choose'), whenTrue: emitValue('local'), whenFalse: emitValue('earlier') } }),
    write('label', { version: 1, type: 'string', base: { kind: 'template', parts: ['总计：', emitValue('local')] } }, 'caption'),
  ] }, { value: false, steps: [{ id: 'halt', kind: 'stop' }] }] };
  appendUiButtonClickStep(project, main, launchId, parent);
  appendUiButtonClickStep(project, main, launchId, write('tail', numberFrom('earlier')));
  const planId = attachment(project)!.plan!.id;
  const duplicateId = duplicateUiButtonClickStep(project, main, launchId, parent.id, undefined, planId);
  const plan = attachment(project)!.plan!;
  assert.deepEqual(plan.steps.map(step => step.id).slice(-3), [parent.id, duplicateId, 'tail']);
  assert.deepEqual(plan.steps.find(step => step.id === parent.id), parent);
  const copied = plan.steps.find((step): step is Extract<UiClickStep, { kind: 'condition' }> => step.id === duplicateId && step.kind === 'condition')!;
  const [producer, consumer, label] = copied.branches![0].steps;
  assert.notEqual(producer.id, 'local');
  assert.deepEqual(producer.kind === 'setVariable' && producer.value, numberFrom('earlier'));
  assert.deepEqual(consumer.kind === 'setVariable' && consumer.value.base, { kind: 'select', condition: emitValue(duplicateId), whenTrue: emitValue(producer.id), whenFalse: emitValue('earlier') });
  assert.deepEqual(label.kind === 'setVariable' && label.value.base, { kind: 'template', parts: ['总计：', emitValue(producer.id)] });
  assert.notEqual(copied.branches![1].steps[0].id, 'halt');
  assert.deepEqual(uiClickPlanComponentProblems(project, main, launch(project)), []);
  assert.equal(view(project, click()).variables.caption, '总计：5');
  assert.equal(view(project, click()).variables.counter, 5);
});

test('删除、复制失败时不留下悬空的步骤输出，也不修改原计划', () => {
  const project = fixture();
  appendUiButtonClickStep(project, main, launchId, write('first'));
  appendUiButtonClickStep(project, main, launchId, write('uses', numberFrom('first')));
  const snapshot = structuredClone(project);
  assert.throws(() => removeUiButtonClickStep(project, main, launchId, 'first'), /先前启用/);
  assert.deepEqual(project, snapshot);

  const broken = fixture();
  const graph = createBlueprintGraph('function', '旧结果接口'); broken.blueprints.push(graph);
  const damaged: UiClickPlan = { id: 'damaged_plan', version: 1, name: '残缺旧计划', steps: [{ id: 'producer', kind: 'blueprint', graphId: graph.id }, write('uses', numberFrom('producer'))] };
  assignedPlan(broken, damaged);
  const before = structuredClone(broken);
  assert.throws(() => duplicateUiButtonClickStep(broken, main, launchId, 'uses'), /前序结果/);
  assert.deepEqual(broken, before);
});

test('删除末步和清除旧动作保持空接管，不回退旧主操作', () => {
  const project = fixture(), original = structuredClone(project);
  assert.equal(view(project, click()).muted, true);
  const cleared = mutateProject(project, draft => { assert.equal(clearUiButtonClickOperations(draft, main, launchId), true); });
  assert.deepEqual(project, original);
  assert.deepEqual(attachment(cleared)?.plan?.steps, []);
  assert.equal(view(cleared, click()).muted, false);
  appendUiButtonClickStep(cleared, main, launchId, write('new_action'));
  assert.equal(view(cleared, click()).variables.counter, 5);
  assert.equal(view(cleared, click()).muted, false);
  removeUiButtonClickStep(cleared, main, launchId, 'new_action');
  assert.deepEqual(attachment(cleared)?.plan?.steps, []);
  assert.equal(view(cleared, click()).muted, false);
  const loaded = projectSchema.parse(JSON.parse(JSON.stringify(cleared)));
  assert.equal(view(loaded, click()).muted, false);
  assert.equal(uiPageFlowEvents(loaded, main).find(event => event.componentId === launchId)?.editable, false);
});

test('仅显式转换可等价的旧确认，保留消息和类型输入，取消仍不触发旧操作', () => {
  const project = fixture(), confirmation = createConfirmationPage(project, '购买确认'), pageId = confirmation.page.id;
  project.ui.pageInterfaces![pageId].outputs = [];
  project.ui.pageInterfaces![pageId].inputs.push({ id: 'cost', name: '金额', dataType: 'number', direction: 'input', required: false, defaultValue: 0 },
    { id: 'offset', name: '窗口变换', dataType: 'uiTransform', direction: 'input', required: false });
  launch(project).confirmBeforeClick = { pageId, inputs: { message: '扣除积分？', cost: 9, offset: { x: .1, scaleX: .8 } } };
  assert.equal(uiLegacyClickConfirmationProblem(project, main, launchId), undefined);
  const snapshot = structuredClone(project);
  const converted = mutateProject(project, draft => { convertUiLegacyClickConfirmation(draft, main, launchId); });
  assert.deepEqual(project, snapshot);
  assert.equal(launch(converted).confirmBeforeClick, undefined);
  const [ask, primary] = attachment(converted)!.plan!.steps;
  assert.deepEqual(ask, { id: ask.id, kind: 'dialog', pageId, passActionId: 'confirm', inputs: {
    message: uiClickLiteral('string', '扣除积分？'), cost: uiClickLiteral('number', 9), offset: uiClickLiteral('uiTransform', { x: .1, scaleX: .8 }),
  } });
  assert.ok(primary.kind === 'builtin' && primary.action === 'mute');
  for (const openedProject of [project, converted]) {
    const open = view(openedProject, click()).layers.at(-1)!;
    assert.equal(open.pageId, pageId);
    assert.deepEqual(open.inputs, { message: '扣除积分？', cost: 9, offset: { x: .1, scaleX: .8 } });
    assert.equal(view(openedProject, click(), click(confirmation.buttonIds.confirmYes!)).muted, true);
    assert.equal(view(openedProject, click(), click(confirmation.buttonIds.confirmNo!)).muted, false);
    assert.equal(view(openedProject, click(), { kind: 'key', key: 'K_ESCAPE' }).muted, false);
  }
});

test('旧确认仍早于独立事件；派生方案上的监听也阻止转换而不妨碍追加', () => {
  const project = fixture(), confirmation = createConfirmationPage(project, '购买确认');
  project.ui.pageInterfaces![confirmation.page.id].outputs = [];
  launch(project).confirmBeforeClick = { pageId: confirmation.page.id };
  project.ui.instances = [{ id: 'child', name: '派生方案', baseUiId: 'base', components: [] }];
  project.ui.activeInstanceId = 'child';
  const graph = createUiEventGraph(project, main, '派生点击');
  const entry = ensureUiClickEvent(project, graph, launchId, main), variable = blueprintNodeDefaults('setVariable');
  variable.properties = { variableId: 'counter', value: 18 }; graph.nodes.push(variable);
  assert.equal(connectBlueprintPins(graph, entry.id, 'exec', variable.id, 'exec_in'), undefined);
  delete project.ui.activeInstanceId;
  const snapshot = structuredClone(project);
  assert.match(uiLegacyClickConfirmationProblem(project, main, launchId)!, /独立点击/);
  assert.throws(() => convertUiLegacyClickConfirmation(project, main, launchId), /独立点击/);
  assert.deepEqual(project, snapshot);
  appendUiButtonClickStep(project, main, launchId, write('after_event', uiClickLiteral('number', 77)));
  assert.deepEqual(launch(project).confirmBeforeClick, snapshot.ui.components[0].confirmBeforeClick);
  project.ui.activeInstanceId = 'child';
  assert.equal(view(project, click()).variables.counter, 0);
  assert.equal(view(project, click(), click(confirmation.buttonIds.confirmNo!)).variables.counter, 0);
  assert.equal(view(project, click(), click(confirmation.buttonIds.confirmYes!)).variables.counter, 77);
});

test('自定义确认依赖旧宿主写入的固定结果时，不转换也不清除旧确认', () => {
  const project = fixture(), confirmation = legacyConfirmationPage(project, '购买确认');
  launch(project).confirmBeforeClick = { pageId: confirmation.page.id };
  assert.equal(project.ui.pageInterfaces![confirmation.page.id].confirmationAdapter, undefined);
  assert.deepEqual(project.ui.pageInterfaces![confirmation.page.id].outputs.map(port => port.id), ['confirmed']);
  const accepted = view(project, click(), click(confirmation.buttonIds.confirmYes!));
  assert.equal(accepted.muted, true);
  assert.deepEqual(accepted.pageResults.at(-1)?.outputs, { confirmed: true });
  assert.equal(view(project, click(), click(confirmation.buttonIds.confirmNo!)).muted, false);
  const snapshot = structuredClone(project);
  assert.match(uiLegacyClickConfirmationProblem(project, main, launchId)!, /确认结果.*协议不同/);
  assert.throws(() => convertUiLegacyClickConfirmation(project, main, launchId), /确认结果.*协议不同/);
  assert.deepEqual(project, snapshot);
});

test('旧确认若会改变点击音效顺序、未声明提示语或主操作停用，保留原样', () => {
  const project = fixture(), confirmation = legacyConfirmationPage(project, '购买确认');
  const pageId = confirmation.page.id;
  launch(project).confirmBeforeClick = { pageId };
  const definition = project.ui.pageInterfaces![pageId], inputs = definition.inputs;
  definition.outputs = [];
  project.ui.clickSoundId = 'guarded_click';
  assert.match(uiLegacyClickConfirmationProblem(project, main, launchId)!, /点击音效/);
  launch(project).clickSoundId = null;
  definition.inputs = [];
  const missingInput = structuredClone(project);
  assert.match(uiLegacyClickConfirmationProblem(project, main, launchId)!, /未声明.*提示输入/);
  assert.throws(() => convertUiLegacyClickConfirmation(project, main, launchId), /未声明.*提示输入/);
  assert.deepEqual(project, missingInput);
  definition.inputs = inputs;
  appendUiButtonClickStep(project, main, launchId, write('new_action'));
  setUiButtonClickPlanEnabled(project, main, launchId, false);
  const snapshot = structuredClone(project);
  assert.throws(() => convertUiLegacyClickConfirmation(project, main, launchId), /停用或失效/);
  assert.deepEqual(project, snapshot);
});
