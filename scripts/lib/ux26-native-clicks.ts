import assert from 'node:assert/strict';
import { appendUiButtonClickStep, duplicateUiButtonClickStep, removeUiButtonClickStep, uiClickLiteral } from '../../src/core/ui-click-steps-authoring';
import type { UiClickStep } from '../../src/core/ui-interaction-stack-schema';
import { previewUiLogic, type UiPreviewEvent } from '../../src/core/ui-logic-preview';
import { nativeHeader, nativeSuite, nativeWidget } from './ui-preset-native-cases';
import { openPage, startStory, stationButton, stationPage, stationProject, trace, variable, type Ux26NativeSuite } from './ux26-native-shared';

export function ux26ClickCases(directory: string): Ux26NativeSuite {
  const { project } = stationProject('clicks'), page = stationPage(project, 'tide_log', '潮位记录簿');
  const current = stationButton(page, 'current_record', '添加当前记录', .15, .35), imported = stationButton(page, 'old_record', '使用已有记录格式', .60, .35, '#935c3f');
  variable(project, 'latest_count', 0); variable(project, 'old_count', 0);
  const add = (id: string, variableId: string, amount: number): UiClickStep => ({ id, kind: 'setVariable', variableId,
    value: { version: 1, type: 'number', base: { kind: 'variable', variableId }, modifiers: [{ id: 'increment', kind: 'number', operation: 'add', value: amount }] } });
  page.components.push({ id: 'log_caption', page: 'custom', kind: 'text', text: '潮位', x: .1, y: .62, width: .8, height: .1, style: { align: 'center', fontSize: 26 },
    propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'template', parts: ['当前记录 ', { kind: 'variable', variableId: 'latest_count' }, ' · 已有记录 ', { kind: 'variable', variableId: 'old_count' }] } } } } });
  project.ui.clickPlans = [
    { id: 'existing_shared', name: '既有共享格式', version: 1, reusable: true, steps: [add('remember', 'old_count', 10)] },
    { id: 'original_log', name: '旧按钮', version: 1, steps: [{ id: 'reuse', kind: 'plan', planId: 'existing_shared' }, add('tail', 'old_count', 1)] },
  ];
  imported.receiver.scriptBehaviors = [{ id: 'saved_mount', graphId: '', event: 'click', inputs: {}, builtin: { type: 'clickSteps', version: 1, fields: { plan: 'original_log' } } }];
  const originalPlans = structuredClone(project.ui.clickPlans);
  const privatePlan = appendUiButtonClickStep(project, page.id, current.receiver.id, add('take_one', 'latest_count', 1));
  duplicateUiButtonClickStep(project, page.id, current.receiver.id, 'take_one', undefined, privatePlan.id);
  appendUiButtonClickStep(project, page.id, current.receiver.id, { id: 'draft_only', kind: 'setVariable', variableId: 'latest_count', value: uiClickLiteral('number', 999) }, undefined, privatePlan.id);
  removeUiButtonClickStep(project, page.id, current.receiver.id, 'draft_only', undefined, privatePlan.id);
  assert.deepEqual(project.ui.clickPlans.filter(plan => originalPlans.some(original => original.id === plan.id)), originalPlans);
  const edited = project.ui.customPages.find(item => item.id === page.id)!;
  const cases: [string, string[]][] = [['simplified_click_authoring_and_saved_plan_calls', [...startStory, ...openPage(page.id), nativeWidget(current.receiver.id),
    'pause until eval not vn_ui_click_active() and vn_var_latest_count == 2', 'assert eval vn_var_old_count == 0', nativeWidget(imported.receiver.id),
    'pause until eval not vn_ui_click_active() and vn_var_old_count == 11', 'assert eval vn_var_latest_count == 2', nativeWidget(current.receiver.id),
    'pause until eval "当前记录 4 · 已有记录 11" in vns_test_rendered_texts("vn_blueprint_pages")', 'assert eval vn_var_latest_count == 4 and vn_var_old_count == 11',
    '$ qa_trace("click-counts", current=vn_var_latest_count, imported=vn_var_old_count)', 'move pos (8,8)', 'screenshot "click-records"']]];
  return { project, minimumFormat: 25, ...nativeSuite(cases, nativeHeader(directory)), compare: async output => {
    const events: UiPreviewEvent[] = [current, imported, current].flatMap(item => [{ kind: 'click' as const, componentId: item.receiver.id }, { kind: 'advance' as const, seconds: .35 }]);
    const preview = previewUiLogic(project, edited.components, edited.id, {}, events, { host: 'story', timed: true, trace: true }); assert.equal(preview.incomplete, false);
    const editor = { current: preview.variables.latest_count, imported: preview.variables.old_count }, native = await trace(output, 'click-counts');
    assert.deepEqual(editor, { current: 4, imported: 11 }); assert.deepEqual(native, editor); return [{ name: '按钮操作与已存步骤预设', native, editor }];
  } };
}
