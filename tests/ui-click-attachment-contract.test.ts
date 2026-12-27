import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintPin } from '../src/core/blueprint';
import { applyBlueprintInterfaceChange, type BlueprintInterfaceChange } from '../src/core/blueprint-interface';
import { createProject, type MinigameDefinition } from '../src/core/model';
import { stageObjectPreviewBindings } from '../src/core/stage-object-preview';
import { createUiActionModule } from '../src/core/ui-action-module';
import { isUiBehaviorDefinition, setUiBehaviorDefinition, uiBehaviorDefinitions } from '../src/core/ui-behavior-definition';
import { uiAttachableBuiltinDescriptions, uiBuiltinAcceptsHost, uiBuiltinDescription, uiBuiltinFieldProblem } from '../src/core/ui-builtin-components';
import { uiClickStepsMount } from '../src/core/ui-click-steps';
import { ensureUiClickPlan } from '../src/core/ui-click-steps-authoring';
import { uiClickPlanComponentProblems } from '../src/core/ui-click-steps-validation';
import { uiClickStepsBuiltinType } from '../src/core/ui-interaction-stack-schema';
import { buildUiObjectInventory } from '../src/core/ui-object-inventory';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { uiScriptBehaviorProblems } from '../src/core/ui-script-behaviors';
import { addUiScriptBehavior, createUiBehaviorResource, reconnectUiBehavior } from '../src/renderer/ui-behavior-authoring';

function shopButton() {
  const project = createProject('商店按钮'), pageId = 'ui:main';
  const owner = insertUiObject(project, pageId, undefined, { name: '购买' });
  const click = addUiObjectComponent(project, pageId, owner.id, 'button');
  return { project, pageId, owner, click };
}

test('点击步骤挂在点击交互成员上，随所属对象入库，通用添加组件列表不提供该步骤', () => {
  const { project, pageId, owner, click } = shopButton();
  const description = uiBuiltinDescription(uiClickStepsBuiltinType)!;
  assert.equal(description.name, '点击步骤');
  assert.equal(description.minimumProjectFormat, 25);
  assert.equal(uiBuiltinAcceptsHost(description, click), true);
  assert.equal(uiBuiltinAcceptsHost(description, owner), false);
  assert.equal(uiBuiltinAcceptsHost(description, { ...click, kind: 'image' }), false);
  assert.ok(!uiAttachableBuiltinDescriptions.includes(description));
  assert.ok(uiAttachableBuiltinDescriptions.some(item => item.type === 'ui.cornerBadge'));
  const plan = ensureUiClickPlan(project, pageId, click.id, 'empty');
  const host = project.ui.components.find(component => component.id === click.id);
  assert.ok(host);
  const instance = uiClickStepsMount(host);
  assert.ok(instance?.builtin);
  const mount = instance.builtin;
  assert.equal(mount.fields.plan, plan.id);
  assert.deepEqual(uiScriptBehaviorProblems(project, host, project.ui.components), []);
  assert.deepEqual(uiClickPlanComponentProblems(project, pageId, host), []);
  const inventory = buildUiObjectInventory(project, pageId, project.ui.components);
  assert.deepEqual([...inventory.keys()], [owner.id]);
  assert.deepEqual(inventory.get(owner.id)?.entries.map(entry => [entry.id, entry.hostId, entry.name]), [
    [click.id, owner.id, '点击交互'], [instance.id, click.id, description.name],
  ]);
  assert.match(uiBuiltinFieldProblem(project, host, { ...mount, fields: {} }) ?? '', /指定步骤方案/);
  assert.match(uiBuiltinFieldProblem(project, host, { ...mount, fields: { plan: ' ', spare: 'extra' } }) ?? '', /不在内置组件/);
  delete project.ui.clickPlans;
  assert.match(uiClickPlanComponentProblems(project, pageId, host)[0]?.message ?? '', /已不存在/);
});

test('点击成员无法直接挂载或重连脚本动作模块，舞台预演也跳过错误挂载', () => {
  const { project, pageId, owner, click } = shopButton();
  const ordinaryId = createUiBehaviorResource(project, 'blueprint');
  const moduleId = createUiActionModule(project, 'script');
  const graph = project.blueprints.find(item => item.id === moduleId)!;
  assert.equal(isUiBehaviorDefinition(graph), false);
  assert.ok(uiBehaviorDefinitions(project).some(item => item.id === ordinaryId));
  assert.ok(!uiBehaviorDefinitions(project).some(item => item.id === moduleId));
  const beforeAttach = structuredClone(project.ui.components);
  assert.throws(() => addUiScriptBehavior(project, pageId, click.id, moduleId));
  assert.deepEqual(project.ui.components, beforeAttach);
  const instanceId = addUiScriptBehavior(project, pageId, click.id, ordinaryId);
  const instance = click.scriptBehaviors?.find(item => item.id === instanceId);
  assert.ok(instance);
  assert.throws(() => reconnectUiBehavior(project, instance, moduleId));
  assert.equal(instance.graphId, ordinaryId);
  const invalidMount = { ...instance, graphId: moduleId };
  const invalidClick = { ...click, scriptBehaviors: [invalidMount] };
  assert.match(uiScriptBehaviorProblems(project, invalidClick, [owner, invalidClick])[0] ?? '', /只能在点击步骤/);
  const game: MinigameDefinition = { id: 'stage', uiPageId: 'shop_page', name: '商店', mode: 'blueprint', stageObjects: [{ target: { kind: 'visual', instanceId: 'shop' }, components: [invalidMount] }] };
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
