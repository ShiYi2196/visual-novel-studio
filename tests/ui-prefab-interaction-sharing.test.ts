import assert from 'node:assert/strict';
import test from 'node:test';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { uiClickStepsMount } from '../src/core/ui-click-steps';
import type { UiClickPlan } from '../src/core/ui-interaction-stack-schema';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { createUiPrefab, instantiateUiPrefab } from '../src/core/ui-prefab';
import { control, graphOf, pageProject } from './helpers/extension-packages';

function fixture() {
  const root = control('card', 'main', 'panel', { objectRoot: true, name: '卡片' });
  const button = control('card_button', 'main', 'button', { parentId: root.id, text: '继续' });
  const project = pageProject([root, button]);
  const plan: UiClickPlan = { version: 1, id: 'move_self', name: '本按钮动效', reusable: true, steps: [
    { id: 'move', kind: 'animation', presetId: 'builtin_fade_in', wait: true },
  ] };
  project.ui.clickPlans = [plan];
  button.scriptBehaviors = [{ id: 'move_steps', graphId: '', event: 'click', inputs: {}, builtin: { type: 'clickSteps', version: 1, fields: { plan: plan.id } } }];
  return { project, root, button, plan };
}

test('同一计划随预制体和复制保留；两个按钮的等待、挂载与执行地址独立', () => {
  const { project, root, button, plan } = fixture();
  const prefab = createUiPrefab(project, 'ui:main', [root.id], '步骤卡片');
  const [first, second] = [instantiateUiPrefab(project, prefab.id, 'ui:main', {}), instantiateUiPrefab(project, prefab.id, 'ui:main', {})];
  const component = (id: string) => project.ui.components.find(item => item.id === id)!;
  const instance = (id: string) => project.ui.prefabInstances!.find(item => item.rootId === id)!;
  const template = prefab.components.find(item => item.kind === 'button')!;
  const buttons = [first, second].map(id => component(instance(id).ids[template.id]));
  const [firstButton, secondButton] = buttons;
  assert.notEqual(firstButton.id, secondButton.id);
  assert.notEqual(uiClickStepsMount(firstButton)?.id, uiClickStepsMount(secondButton)?.id);
  assert.deepEqual(buttons.map(item => uiClickStepsMount(item)?.builtin?.fields.plan), [plan.id, plan.id]);

  const events: UiPreviewEvent[] = buttons.map(item => ({ kind: 'click', componentId: item.id }));
  const preview = previewUiLogic(project, project.ui.components, 'ui:main', {}, events, { host: 'title', timed: true, trace: true });
  assert.deepEqual(preview.clickPlanSessions.map(session => session.componentId).sort(), buttons.map(item => item.id).sort());
  assert.equal(new Set(preview.clickPlanSessions.map(session => session.id)).size, 2);
  assert.ok(preview.clickPlanSessions.every(session => session.frames[0].planId === plan.id && session.frames[0].stepId === 'move'));
  assert.deepEqual(previewUiLogic(project, project.ui.components, 'ui:main', {}, [...events, { kind: 'advance', seconds: 2 }], { host: 'title', timed: true }).clickPlanSessions, []);

  const [copied] = pasteUiSelection(project, captureUiSelection(project, 'ui:main', [first]), 'ui:preferences');
  const placed = component(instance(copied).ids[template.id]);
  assert.equal(uiClickStepsMount(placed)?.builtin?.fields.plan, plan.id);
  assert.notEqual(uiClickStepsMount(placed)?.id, uiClickStepsMount(firstButton)?.id);
  assert.deepEqual(project.ui.clickPlans, [plan]);
  assert.equal(uiClickStepsMount(button)?.builtin?.fields.plan, plan.id);
});

test('固定原对象的共享步骤不能进入预制体或对象副本，失败前后原工程不变', () => {
  const { project, root, plan } = fixture();
  const step = plan.steps[0];
  if (step.kind !== 'animation') throw new Error('测试应包含动画步骤。');
  step.targetId = root.id;
  const before = structuredClone(project), selection = captureUiSelection(project, 'ui:main', [root.id]);
  assert.throws(() => createUiPrefab(project, 'ui:main', [root.id], '会写回原卡片'), /固定控件/);
  assert.throws(() => pasteUiSelection(project, selection, 'ui:main'), /固定控件/);
  assert.throws(() => pasteUiSelection(project, selection, 'ui:preferences'), /固定控件/);
  assert.deepEqual(project, before);
});

test('步骤不能在预制体实例中间接继续使用被一起复制的原蓝图', () => {
  const { project, root, button, plan } = fixture();
  const callback = graphOf(project, 'local_card_callback', '卡片局部操作', [{ id: 'start', type: 'event' }]);
  button.action = 'blueprint'; button.blueprintId = callback.id;
  plan.steps = [{ id: 'callback', kind: 'blueprint', graphId: callback.id }];
  const before = structuredClone(project);
  assert.throws(() => createUiPrefab(project, 'ui:main', [root.id], '带回调的卡片'), /会被复制的本地蓝图/);
  assert.deepEqual(project, before);
});
