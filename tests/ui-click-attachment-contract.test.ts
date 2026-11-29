import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintPin, createBlueprintGraph } from '../src/core/blueprint';
import { applyBlueprintInterfaceChange, type BlueprintInterfaceChange } from '../src/core/blueprint-interface';
import { createProject, type MinigameDefinition, type UiComponent } from '../src/core/model';
import { stageObjectPreviewBindings } from '../src/core/stage-object-preview';
import { createUiActionModule } from '../src/core/ui-action-module';
import { isUiBehaviorDefinition, setUiBehaviorDefinition, uiBehaviorDefinitions } from '../src/core/ui-behavior-definition';
import { uiAttachableBuiltinDescriptions, uiBuiltinAcceptsHost, uiBuiltinDescription, uiBuiltinFieldProblem } from '../src/core/ui-builtin-components';
import { uiClickPlanComponentProblems } from '../src/core/ui-click-steps-validation';
import { uiClickStepsBuiltinType } from '../src/core/ui-interaction-stack-schema';
import { buildUiObjectInventory } from '../src/core/ui-object-inventory';
import { uiScriptBehaviorProblems } from '../src/core/ui-script-behaviors';
import { addUiScriptBehavior, reconnectUiBehavior } from '../src/renderer/ui-behavior-authoring';

function button(): UiComponent {
  return { id: 'shop_button', kind: 'button', page: 'main', text: '购买', x: 0, y: 0, width: .2, height: .1 };
}

test('按钮的点击步骤有正式描述，但不出现在通用添加组件列表中', () => {
  const project = createProject('按钮挂载'), host = button();
  const description = uiBuiltinDescription(uiClickStepsBuiltinType)!;
  assert.equal(description.name, '点击步骤');
  assert.equal(description.minimumProjectFormat, 25);
  assert.equal(uiBuiltinAcceptsHost(description, host), true);
  assert.equal(uiBuiltinAcceptsHost(description, { ...host, kind: 'image' }), false);
  assert.ok(!uiAttachableBuiltinDescriptions.includes(description));
  assert.ok(uiAttachableBuiltinDescriptions.some(item => item.type === 'ui.cornerBadge'));
  const mount = { type: uiClickStepsBuiltinType, version: 1 as const, fields: { plan: 'shop_plan' } };
  host.scriptBehaviors = [{ id: 'shop_click', graphId: '', event: 'click', inputs: {}, builtin: mount }];
  project.ui.clickPlans = [{ id: 'shop_plan', name: '购买步骤', version: 1, steps: [] }];
  project.ui.components.push(host);
  assert.deepEqual(uiScriptBehaviorProblems(project, host, [host]), []);
  assert.deepEqual(uiClickPlanComponentProblems(project, 'ui:main', host), []);
  assert.equal(buildUiObjectInventory(project, 'ui:main', [host]).get(host.id)?.entries.find(item => item.id === 'shop_click')?.name, description.name);
  assert.match(uiBuiltinFieldProblem(project, host, { ...mount, fields: {} }) ?? '', /指定步骤方案/);
  assert.match(uiBuiltinFieldProblem(project, host, { ...mount, fields: { plan: ' ', spare: 'extra' } }) ?? '', /不在内置组件/);
  delete project.ui.clickPlans;
  assert.match(uiClickPlanComponentProblems(project, 'ui:main', host)[0]?.message ?? '', /已不存在/);
});

test('脚本动作模块不能用旧挂载或普通组件入口注册成常驻事件', () => {
  const project = createProject('动作与组件分开'), host = button();
  project.ui.components.push(host);
  const ordinary = createBlueprintGraph('function', '普通组件');
  ordinary.componentDefinition = { version: 1 };
  project.blueprints.push(ordinary);
  const moduleId = createUiActionModule(project, 'script');
  const graph = project.blueprints.find(item => item.id === moduleId)!;
  assert.equal(isUiBehaviorDefinition(graph), false);
  assert.ok(uiBehaviorDefinitions(project).some(item => item.id === ordinary.id));
  assert.ok(!uiBehaviorDefinitions(project).some(item => item.id === moduleId));
  assert.throws(() => addUiScriptBehavior(project, 'ui:main', host.id, moduleId));
  assert.equal(host.scriptBehaviors, undefined);
  const instance = { id: 'legacy', graphId: ordinary.id, event: 'click' as const, inputs: {} };
  assert.throws(() => reconnectUiBehavior(project, instance, moduleId));
  assert.equal(instance.graphId, ordinary.id);
  const legacy: UiComponent = { ...host, scriptBehaviors: [{ ...instance, graphId: moduleId }] };
  assert.match(uiScriptBehaviorProblems(project, legacy, [legacy])[0] ?? '', /只能在点击步骤/);
  const game: MinigameDefinition = { id: 'stage', uiPageId: 'shop_page', name: '商店', mode: 'blueprint', stageObjects: [{ target: { kind: 'visual', instanceId: 'shop' }, components: [{ ...instance, graphId: moduleId, definition: true, version: 2 }] }] };
  assert.deepEqual(stageObjectPreviewBindings(project, game), []);
  const before = structuredClone(project);
  assert.throws(() => setUiBehaviorDefinition(project, moduleId, false), /动作模块/);
  assert.deepEqual(project, before);
});

test('放行引脚允许改显示名称，拒绝删除、改变类型和使用默认值且不改工程', () => {
  const project = createProject('明确放行'), graphId = createUiActionModule(project, 'blueprint');
  const graph = project.blueprints.find(item => item.id === graphId)!, pinId = graph.actionModule!.passOutputId!;
  const before = structuredClone(project);
  const changes: BlueprintInterfaceChange[] = [
    { kind: 'remove', direction: 'output', pinId },
    { kind: 'update', direction: 'output', pinId, patch: { dataType: 'string' } },
    { kind: 'update', direction: 'output', pinId, patch: { defaultValue: false } },
  ];
  for (const change of changes) {
    assert.throws(() => applyBlueprintInterfaceChange(project, graphId, change), /放行条件/);
    assert.deepEqual(project, before);
  }
  applyBlueprintInterfaceChange(project, graphId, { kind: 'update', direction: 'output', pinId, patch: { name: '允许购买' } });
  assert.equal(graph.exposedOutputs.find(pin => pin.id === pinId)?.name, '允许购买');
  assert.equal(graph.actionModule?.passOutputId, pinId);
});

test('改删前序输出提示真正使用它的步骤，同名的其他模块不受影响', () => {
  const project = createProject('步骤输出引用');
  const first = createUiActionModule(project, 'blueprint'), second = createUiActionModule(project, 'blueprint');
  for (const id of [first, second]) project.blueprints.find(graph => graph.id === id)!.exposedOutputs.push(blueprintPin('price', '售价', 'output', 'number'));
  project.ui.clickPlans = [{ id: 'shopping', version: 1, name: '结算', steps: [{ id: 'calculate', kind: 'module', graphId: first }], outputs: [
    { id: 'total', name: '金额', type: 'number', value: { version: 1, type: 'number', base: { kind: 'stepOutput', stepId: 'calculate', outputId: 'price' } } },
  ] }];
  const remove = { kind: 'remove', direction: 'output', pinId: 'price' } as const;
  const before = structuredClone(project);
  assert.throws(() => applyBlueprintInterfaceChange(project, first, remove), /结算.*售价/);
  assert.throws(() => applyBlueprintInterfaceChange(project, first, { kind: 'update', direction: 'output', pinId: 'price', patch: { dataType: 'string' } }), /结算/);
  assert.deepEqual(project, before);
  applyBlueprintInterfaceChange(project, second, remove);
  assert.ok(!project.blueprints.find(graph => graph.id === second)?.exposedOutputs.some(pin => pin.id === 'price'));
});
