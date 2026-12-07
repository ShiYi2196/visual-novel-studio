import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintGraphSchema, createProject, projectSchema, uiComponentSchema, uiPropertyControlSchema, type BlueprintGraph, type UiClickPlan, type UiClickStep, type UiComponent, type UiValueStack } from '../src/core/model';
import { projectDraftSchema, projectRecoveryOptionsSchema } from '../src/core/project-draft-schema';
import { checkProjectFormatError, pageAndBindingFormat, uiInteractionProjectFormat, UnsupportedProjectFormatError, withAuthorWorkflowFormat } from '../src/core/project-format';
import { uiClickPlanLibrarySchema, uiClickPlanSchema, uiDialogActionsSchema, uiInteractionConfirmationSchema } from '../src/core/ui-interaction-stack-schema';
import { uiValueStackSchema, uiValueTypeMatches } from '../src/core/ui-value-stack-schema';

const condition: UiValueStack = { version: 1, type: 'boolean', base: { kind: 'literal', value: true } };
const number: UiValueStack = { version: 1, type: 'number', base: { kind: 'literal', value: 17 } };
const plan = (id: string, steps: UiClickStep[] = []): UiClickPlan => ({ version: 1, id, name: id, steps });
const priorValue = (stepId: string): UiValueStack => ({ version: 1, type: 'number', base: { kind: 'stepOutput', stepId, outputId: 'value' } });
const writeValue = (id: string, value = number): UiClickStep => ({ id, kind: 'setVariable', variableId: 'balance', value });
const button = (patch: Partial<UiComponent> = {}): UiComponent => ({ id: 'button', kind: 'button', page: 'main', text: '购买', x: 0, y: 0, width: .2, height: .1, ...patch });
const clickMount = { id: 'click_mount', event: 'click' as const, graphId: '', inputs: {}, builtin: { type: 'clickSteps', version: 1, fields: { plan: 'buy' } } };

test('空目录、旧确认与直连设置不使用格式 25；新的确认路由、接口、挂载或计划单独使用时均需升版', () => {
  const legacy = createProject();
  legacy.ui.clickPlans = [];
  legacy.ui.pageInterfaces = { popup: { version: 1, inputs: [], outputs: [], dialogActions: [] } };
  assert.equal(pageAndBindingFormat(legacy), 1);
  legacy.ui.confirmation = { routes: { quit: { message: '退出吗？', inputs: {} } } };
  legacy.ui.components = [button({ confirmBeforeClick: { inputs: { message: '确认？' } } })];
  assert.equal(pageAndBindingFormat(legacy), 22);
  const candidates = [
    { clickPlans: [plan('buy')] },
    { confirmation: { routes: { quit: { when: condition } } } },
    { confirmation: { routes: { loadSave: { acceptActionId: 'load_now' } } } },
    { confirmation: { routes: { deleteSave: { inputs: { index: { version: 1 as const, type: 'number' as const, base: { kind: 'system' as const, field: 'slotIndex' as const } } } } } } },
    { pageInterfaces: { popup: { version: 1, inputs: [], outputs: [], dialogActions: [{ id: 'later', label: '稍后' }] } } },
    { components: [button({ scriptBehaviors: [clickMount] })] },
    { instances: [{ id: 'night', name: '夜色', components: [button({ propertyControls: { x: { mode: 'follow', stack: number } } })] }] },
  ];
  for (const additions of candidates) {
    const project = { ...legacy, ui: { ...legacy.ui, ...additions } };
    assert.equal(pageAndBindingFormat(project), uiInteractionProjectFormat);
    assert.equal(projectSchema.safeParse(project).success, false);
    assert.equal(projectDraftSchema.safeParse(project).success, false);
    const upgraded = withAuthorWorkflowFormat(project, legacy);
    assert.equal(upgraded.schemaVersion, 25);
    assert.equal(upgraded.ui, project.ui);
    assert.deepEqual(projectSchema.parse(upgraded).ui, upgraded.ui);
    assert.equal(projectDraftSchema.parse(upgraded).schemaVersion, 25);
  }
});

test('动作模块和三种新蓝图节点在预制体还原基线中也按需升版，不伪造旧主稿修改', () => {
  const base = createProject();
  const graph = blueprintGraphSchema.parse({ id: 'module', name: '付款', kind: 'function', componentDefinition: { version: 2, events: [{ id: 'click', event: 'click' }] },
    actionModule: { version: 1, eventId: 'click', passOutputId: 'allow' }, exposedOutputs: [{ id: 'allow', name: '继续', dataType: 'boolean', direction: 'output' }] });
  const root = button({ id: 'root', objectRoot: true, kind: 'panel' });
  const graphs: BlueprintGraph[] = [graph, ...(['openDataDialog', 'finishDataDialog', 'runClickPlan'] as const).map(type => blueprintGraphSchema.parse({ id: 'flow', name: '调用', kind: 'ui', nodes: [{ id: 'call', name: '调用', type, x: 0, y: 0 }] }))];
  for (const entry of graphs) {
    const project = structuredClone(base);
    const baseline = { version: 1 as const, id: 'logic', revision: 1, rootId: root.id, name: '模板', components: [root], graphs: [entry], animations: [], exposed: [], bindings: [] };
    const ids = Object.fromEntries([root.id, entry.id, ...entry.nodes.map(node => node.id)].map(identity => [identity, `old_${identity}`]));
    project.ui.prefabInstances = [{ id: 'previous', pageId: 'ui:main', prefabId: baseline.id, rootId: ids.root, baseline, ids, bindings: {} }];
    assert.equal(pageAndBindingFormat(project), 25);
    assert.equal(projectSchema.safeParse(withAuthorWorkflowFormat(project, base)).success, true);
  }
  assert.equal(base.schemaVersion, 1);
  assert.equal(blueprintGraphSchema.safeParse({ ...graph, actionModule: { version: 1, passOutputId: 'missing' } }).success, false);
  assert.equal(blueprintGraphSchema.safeParse({ ...graph, componentDefinition: { version: 1 } }).success, false);
});

test('点击挂载和来源只接受结构化数据，不将用户字符串、回调、非法双向叠加当作可执行配置', () => {
  assert.ok(uiComponentSchema.safeParse(button({ scriptBehaviors: [clickMount] })).success);
  for (const builtin of [
    { ...clickMount.builtin, fields: { plan: '[{"kind":"stop"}]' } }, { ...clickMount.builtin, fields: { plan: 'constructor' } },
    { ...clickMount.builtin, fields: { ...clickMount.builtin.fields, callback: 'run' } }, { ...clickMount.builtin, version: 2 },
  ]) assert.equal(uiComponentSchema.safeParse(button({ scriptBehaviors: [{ ...clickMount, builtin }] })).success, false);
  assert.equal(uiPropertyControlSchema.safeParse({ mode: 'sync', parameterId: 'balance' }).success, true);
  for (const invalid of [{ mode: 'sync', stack: number }, { mode: 'follow', parameterId: 'balance', stack: number }, { mode: 'follow', stack: priorValue('other') }]) assert.equal(uiPropertyControlSchema.safeParse(invalid).success, false);
  for (const base of [{ kind: 'literal', value: () => 1 }, { kind: 'variable', variableId: '__proto__' }, { kind: 'select', condition: condition.base, whenTrue: number.base, whenFalse: { kind: 'template', parts: ['隐藏嵌套'] } }]) assert.equal(uiValueStackSchema.safeParse({ ...number, base }).success, false);
  assert.equal(uiValueTypeMatches('list', Array(2), 'number'), false);
  assert.equal(uiValueStackSchema.safeParse({ ...number, modifiers: [{ id: 'op', kind: 'number', operation: 'divide', value: 0 }] }).success, false);
});

test('只允许读取当前分支及主线先前已执行步骤的输出，弹窗自己的结果可供分支使用', () => {
  const dialog: UiClickStep = { id: 'pick', kind: 'dialog', pageId: 'shop', branches: [{ value: 'buy', steps: [
    { id: 'track', kind: 'setVariable', variableId: 'last', value: { version: 1, type: 'string', base: { kind: 'stepOutput', stepId: 'pick', outputId: 'actionId' } } }, writeValue('inner'), writeValue('inner_next', priorValue('inner')),
  ] }] };
  const okay = plan('ask', [writeValue('first'), dialog, writeValue('last', priorValue('first'))]);
  assert.ok(uiClickPlanSchema.safeParse(okay).success);
  assert.equal(uiClickPlanSchema.safeParse({ ...okay, steps: [...okay.steps, writeValue('leak', priorValue('inner'))] }).success, false);
  assert.equal(uiClickPlanSchema.safeParse(plan('ask', [writeValue('first', priorValue('later')), writeValue('later')])).success, false);
  assert.equal(uiClickPlanSchema.safeParse(plan('ask', [{ ...writeValue('off'), enabled: false }, writeValue('leak', priorValue('off'))])).success, false);
});

test('预设依赖允许嵌套分支，拒绝循环和超长调用链，结果不依赖资源顺序', () => {
  const call = (planId: string): UiClickStep => ({ id: 'invoke', kind: 'plan', planId });
  const conditional = (child: UiClickStep): UiClickStep => ({ id: 'gate', kind: 'condition', condition, branches: [{ value: true, steps: [child] }] });
  const preset = (id: string, step: UiClickStep): UiClickPlan => ({ ...plan(id, [step]), reusable: true });
  const end = preset('deep', conditional({ id: 'halt', kind: 'stop' })), mid = preset('middle', call('deep'));
  assert.ok(uiClickPlanLibrarySchema.safeParse([end, mid, preset('shallow', call('middle'))]).success);
  const nested = [end, mid, preset('top', conditional(call('middle')))];
  assert.equal(uiClickPlanLibrarySchema.safeParse(nested).success, true);
  const cycle = [preset('first', call('last')), preset('last', call('first'))];
  const chain = Array.from({ length: 33 }, (_, index) => preset(`plan_${index}`, index === 32 ? { id: 'halt', kind: 'stop' } : call(`plan_${index + 1}`)));
  for (const resources of [cycle, chain]) {
    assert.equal(uiClickPlanLibrarySchema.safeParse(resources).success, false);
    assert.equal(uiClickPlanLibrarySchema.safeParse([...resources].reverse()).success, false);
  }
});

test('系统路由无槽位时不能读取槽位，错误版本或不可识别的新结构不降级还原主文件', () => {
  const rule = { inputs: { slot: { version: 1, type: 'string', base: { kind: 'system', field: 'slotName' } } } };
  assert.ok(uiInteractionConfirmationSchema.safeParse({ routes: { loadSave: rule } }).success);
  assert.equal(uiInteractionConfirmationSchema.safeParse({ routes: { quit: rule } }).success, false);
  assert.equal(uiDialogActionsSchema.safeParse([{ id: 'later', label: '稍后', role: 'cancel' }, { id: 'never', label: '不再询问', role: 'cancel' }]).success, false);
  assert.equal(uiDialogActionsSchema.safeParse([{ id: 'cancel', label: '同意', role: 'accept' }]).success, false);
  const source = createProject(), document = { ...source, schemaVersion: 25, ui: { ...source.ui, clickPlans: [{ ...plan('ask'), version: 3 }] } };
  const parsed = projectSchema.safeParse(document);
  assert.equal(parsed.success, false);
  if (!parsed.success) assert.throws(() => checkProjectFormatError(parsed.error), UnsupportedProjectFormatError);
});
