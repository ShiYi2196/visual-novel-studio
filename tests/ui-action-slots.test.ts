import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import { createProject, projectSchema, type UiClickPlan, type UiClickStep } from '../src/core/model';
import { uiClickPlanLibrarySchema, uiClickPlanSchema, uiClickStepSchema } from '../src/core/ui-interaction-stack-schema';
import { uiActionSlotReplacement } from '../src/core/ui-action-slot-authoring';
import { uiClickPlanRows, uiButtonClickPlan } from '../src/core/ui-click-steps';
import { uiClickPlanProblems } from '../src/core/ui-click-steps-validation';
import { duplicateUiButtonClickStep, removeUiButtonClickStep } from '../src/core/ui-click-steps-authoring';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { pageAndBindingFormat, withAuthorWorkflowFormat } from '../src/core/project-format';
import { rewriteScopedProjectIdentity, projectReferences } from '../src/core/project-references';
import { usesUiAnimationPresets } from '../src/runtime/ui-animation-preset-runtime';
import { compileProject } from '../src/runtime/compiler';
import { validateProject } from '../src/core/validate';
import { actionSlotsFixture, actionSlotPage, actionAdd, actionNumber } from './fixtures/ui-action-slots';
import { storyEntryStartFixture } from './fixtures/story-entry-start';

test('嵌套动作使用格式46，旧一层不升级，超深和重复标识在解析时拒绝', () => {
  const project = actionSlotsFixture(); projectSchema.parse(project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  assert.equal(pageAndBindingFormat(project), 46);
  const old = createProject(); old.ui.clickPlans = [{ id: 'old', name: '旧操作', version: 1, steps: [{ id: 'gate', kind: 'condition', condition: { version: 1, type: 'boolean', base: { kind: 'literal', value: true } }, branches: [{ value: true, steps: [{ id: 'stop', kind: 'stop' }] }] }] }];
  assert.equal(pageAndBindingFormat(old), 25);
  let nested: UiClickStep = { id: 'leaf', kind: 'noop' };
  for (let level = 0; level < 16; level++) nested = { id: 'depth_' + level, kind: 'sequence', steps: [nested] };
  assert.equal(uiClickStepSchema.safeParse(nested).success, true);
  for (let level = 16; level < 2000; level++) nested = { id: 'depth_' + level, kind: 'sequence', steps: [nested] };
  assert.equal(uiClickStepSchema.safeParse(nested).success, false);
  assert.equal(uiClickPlanSchema.safeParse({ id: 'p', name: '重复', version: 1, steps: [{ id: 'same', kind: 'sequence', steps: [{ id: 'same', kind: 'noop' }] }] }).success, false);
});

test('递归动作接口可导出有限JSON Schema供资源检查和工具读取', () => {
  const schema = z.toJSONSchema(uiClickPlanSchema, { io: 'input', unrepresentable: 'any', cycles: 'ref' });
  const text = JSON.stringify(schema);
  assert.ok(text.includes('sequence') && text.includes('$ref'));
  let sequences = 0;
  const visit = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    const record = value as { properties?: { kind?: { const?: string }; steps?: { items?: { $ref?: string } } } };
    if (record.properties?.kind?.const === 'sequence') {
      sequences++; assert.equal(typeof record.properties.steps?.items?.$ref, 'string');
    }
    Object.values(value).forEach(visit);
  };
  visit(schema); assert.ok(sequences >= 1 && sequences <= 2);
});

test('嵌套弹窗、动画等待与空操作正确续执行，结束与隐藏中止整次点击', () => {
  const project = actionSlotsFixture();
  const view = (events: UiPreviewEvent[]) => previewUiLogic(project, project.ui.components.filter(component => component.page === 'say'), 'ui:say', {}, events, { host: 'story', timed: true });
  const click = (componentId: string): UiPreviewEvent => ({ kind: 'click', componentId });
  const opening = [click('slot_ask'), click('slot_ask')];
  assert.equal(view(opening).variables.before, 1);
  const accepted = [...opening, click('slot_yes')];
  assert.equal(view(accepted).variables.total, 0);
  const completed = view([...accepted, { kind: 'advance', seconds: .6 }]);
  assert.equal(completed.variables.total, 10); assert.equal(completed.incomplete, false);
  assert.equal(completed.clickPlanSessions.length, 0);
  assert.equal(view([...opening, click('slot_other')]).variables.total, 1);
  assert.equal(view([...opening, click('slot_cancel')]).variables.total, 0);
  assert.equal(view([{ kind: 'parameter', id: 'gate', value: false }, ...opening]).variables.total, 0);
  const closed = view([...opening, { kind: 'parameter', id: 'shown', value: false }, click('slot_yes'), { kind: 'advance', seconds: 1 }]);
  assert.equal(closed.variables.total, 0); assert.equal(closed.clickPlanSessions.length, 0);
});

test('顺序与分支结果保持局部作用域，复制后内部输出重新映射，删除被引用项拒绝', () => {
  const project = actionSlotsFixture(), button = project.ui.components.find(component => component.id === 'slot_ask')!;
  const plan = uiButtonClickPlan(project.ui, button)!.plan!;
  plan.steps = [{ id: 'group', kind: 'sequence', steps: [actionAdd('producer'), { id: 'consumer', kind: 'setVariable', variableId: 'total', value: { version: 1, type: 'number', base: { kind: 'stepOutput', stepId: 'producer', outputId: 'value' } } }] }];
  const copyId = duplicateUiButtonClickStep(project, 'ui:say', button.id, 'group');
  const updated = uiButtonClickPlan(project.ui, project.ui.components.find(component => component.id === button.id)!)!.plan!;
  const copy = updated.steps.find(step => step.id === copyId)!; assert.ok(copy.kind === 'sequence');
  assert.notEqual(copy.steps[0].id, 'producer');
  assert.ok(copy.steps[1].kind === 'setVariable' && copy.steps[1].value.base.kind === 'stepOutput');
  assert.equal(copy.steps[1].value.base.stepId, copy.steps[0].id);
  const before = structuredClone(project);
  assert.throws(() => removeUiButtonClickStep(project, 'ui:say', button.id, copy.steps[0].id, { parentId: copyId }), /先前|前序/);
  assert.deepEqual(project, before);
  const leak: UiClickPlan = { ...updated, steps: [...updated.steps, { id: 'outside', kind: 'setVariable', variableId: 'total', value: { version: 1, type: 'number', base: { kind: 'stepOutput', stepId: 'producer', outputId: 'value' } } }] };
  assert.equal(uiClickPlanSchema.safeParse(leak).success, false);
});

test('实际接口引用深入嵌套重映射，内置动画仅位于顺序内部仍生成运行时', () => {
  let project = actionSlotsFixture();
  assert.ok(projectReferences(project).some(reference => reference.id === actionSlotPage && reference.role === 'use' && reference.path.filter(part => part === 'steps').length >= 3));
  project = rewriteScopedProjectIdentity(project, { kind: 'pageInput', id: 'prompt', owner: { kind: 'page', id: actionSlotPage } }, 'question');
  assert.ok(project.ui.pageInterfaces![actionSlotPage].inputs.some(port => port.id === 'question'));
  assert.equal(usesUiAnimationPresets(project), true);
  const invalid = project.ui.clickPlans!.find(plan => plan.id === 'plan_slot_ask')!;
  const animation = [...uiClickPlanRows(invalid)].find(step => step.kind === 'animation')!;
  assert.ok(animation.kind === 'animation'); animation.presetId = 'missing';
  const issue = uiClickPlanProblems(project, invalid, { pageId: 'ui:say' }).find(issue => issue.stepId === animation.id);
  assert.ok(issue); assert.ok(issue.message.includes('预设不存在')); assert.ok(issue.path.filter(part => part === 'steps').length >= 4);
});

test('确认许可仅在本次调用消费一次，取消或未声明确认角色不能放行', () => {
  const project = actionSlotsFixture();
  const view = (events: UiPreviewEvent[]) => previewUiLogic(project, project.ui.components.filter(component => component.page === 'say'), 'ui:say', {}, events, { host: 'story' });
  const events: UiPreviewEvent[] = [{ kind: 'click', componentId: 'slot_confirm' }, { kind: 'click', componentId: 'slot_yes' }];
  const pending = view(events);
  assert.equal(pending.variables.total, 0);
  const request = pending.layers.at(-1)!; assert.equal(request.pageId, 'ui:messageBox');
  const done = view([...events, { kind: 'confirm', requestId: request.instance, value: true }]);
  assert.equal(done.variables.total, 1); assert.equal(done.incomplete, false);
  assert.equal(view([{ kind: 'click', componentId: 'slot_confirm' }, { kind: 'click', componentId: 'slot_cancel' }]).variables.total, 0);
  project.ui.pageInterfaces![actionSlotPage].dialogActions![0].role = 'other';
  const plan = project.ui.clickPlans!.find(plan => plan.id === 'plan_slot_confirm')!;
  assert.ok(uiClickPlanProblems(project, plan, { pageId: 'ui:say' }).some(problem => problem.path.at(-1) === 'confirms'));
});

test('单动作改顺序和条件保留原配置，原内容不变', () => {
  const original: UiClickStep = { id: 'start', kind: 'builtin', action: 'start', newGame: { resetParameters: false } };
  const before = structuredClone(original), sequence = uiActionSlotReplacement(original, { id: 'ordered', kind: 'sequence', steps: [] });
  assert.ok(sequence.kind === 'sequence'); assert.deepEqual(sequence.steps, [before]);
  const condition = uiActionSlotReplacement(original, { id: 'guard', kind: 'condition', condition: { version: 1, type: 'boolean', base: { kind: 'literal', value: true } } });
  assert.ok(condition.kind === 'condition'); assert.deepEqual(condition.branches?.[0].steps, [before]);
  assert.deepEqual(original, before);
});

test('新游戏可带入本局参数，初始化看到带入值且最后覆盖，旧默认仍重置', () => {
  let project = storyEntryStartFixture();
  project.ui.components.find(component => component.id === 'title_main')!.newGame!.resetParameters = false;
  project = withAuthorWorkflowFormat(project);
  assert.equal(project.schemaVersion, 46);
  const view = previewUiLogic(project, project.ui.components.filter(component => component.page === 'main'), 'ui:main', { coins: 313, after_call: 5 }, [{ kind: 'click', componentId: 'title_main' }], { host: 'title' });
  assert.equal(view.variables.reset_observed, 313); assert.equal(view.variables.coins, 42); assert.equal(view.variables.after_call, 5); assert.equal(view.variables.custom_count, 1);
  assert.equal(view.incomplete, false);
  delete project.ui.components.find(component => component.id === 'title_main')!.newGame!.resetParameters;
  const reset = previewUiLogic(project, project.ui.components.filter(component => component.page === 'main'), 'ui:main', { coins: 313, after_call: 5 }, [{ kind: 'click', componentId: 'title_main' }], { host: 'title' });
  assert.equal(reset.variables.reset_observed, 7); assert.equal(reset.variables.after_call, 0);
  const compiled = compileProject(project); assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  const source = compiled.files['game/story.rpy'], start = source.slice(source.indexOf('label start:'));
  assert.ok(start.indexOf('vn_parameter_set_many(_vn_new_game_request.get("carried", {}))') < start.indexOf('call vn_new_game_initialize'));
});

test('跨预设展开的深度不能绕过上限，诊断与资源顺序无关', () => {
  const library: UiClickPlan[] = Array.from({ length: 18 }, (_, index) => ({ id: 'plan_' + index, name: '嵌套', version: 1, reusable: true, steps: [{ id: 'group', kind: 'sequence', steps: index === 17 ? [{ id: 'empty', kind: 'noop' }] : [{ id: 'invoke', kind: 'plan', planId: 'plan_' + (index + 1) }] }] }));
  assert.equal(uiClickPlanLibrarySchema.safeParse(library).success, false);
  assert.equal(uiClickPlanLibrarySchema.safeParse([...library].reverse()).success, false);
});
