import { createProject, type Project, type UiClickPlan, type UiClickStep, type UiComponent, type UiValueStack } from '../../src/core/model';
import { pageAndBindingFormat } from '../../src/core/project-format';
import { uiPageComponents } from '../../src/core/ui-logic';
import { insertUiObjectRecipe } from '../../src/core/ui-object-recipes';
import { uiObjectMembers } from '../../src/core/ui-objects';

export const actionSlotPage = 'slot_dialog';
export const actionNumber = (value: number): UiValueStack => ({ version: 1, type: 'number', base: { kind: 'literal', value } });
export const actionAdd = (id: string, variableId = 'total', amount = 1): UiClickStep => ({ id, kind: 'setVariable', variableId, value: { version: 1, type: 'number', base: { kind: 'variable', variableId }, modifiers: [{ id: 'add', kind: 'number', operation: 'add', value: amount }] } });

export function addActionSlotButton(project: Project, pageId: string, id: string, name: string, x: number, y: number) {
  const owner = insertUiObjectRecipe(project, pageId, 'button', {
    name, text: name, action: undefined, x, y, width: .24, height: .085,
    style: { background: '#385e70', hoverBackground: '#537c8c', textColor: '#ffffff', fontSize: 24 },
  });
  const members = uiObjectMembers(uiPageComponents(project, pageId), owner.id);
  const button = members.find(member => member.kind === 'button');
  if (!button) throw new Error(`按钮对象缺少点击交互组件：${id}`);
  owner.id = `${id}_root`;
  for (const member of members) {
    member.objectId = owner.id;
    member.id = member === button ? id : `${id}_${member.kind}`;
  }
  button.name = name;
  return { owner, button };
}

export function mountActionSlots(project: Project, button: UiComponent, steps: UiClickStep[], id = 'plan_' + button.id): UiClickPlan {
  const plan: UiClickPlan = { id, version: 1, name: button.name || button.id, steps };
  (project.ui.clickPlans ??= []).push(plan);
  delete button.action;
  button.scriptBehaviors = [{ id: 'mount_' + button.id, graphId: '', event: 'click', inputs: {}, builtin: { type: 'clickSteps', version: 1, fields: { plan: id } } }];
  return plan;
}

export function actionSlotsFixture(name = '统一点击动作'): Project {
  const project = createProject(name);
  project.id = 'qa_action_slots'; project.width = 1280; project.height = 720;
  project.variables = [
    { id: 'total', name: '执行次数', type: 'number', initial: 0, persistent: false },
    { id: 'before', name: '请求次数', type: 'number', initial: 0, persistent: false },
    { id: 'gate', name: '允许执行', type: 'boolean', initial: true, persistent: false },
    { id: 'shown', name: '按钮可见', type: 'boolean', initial: true, persistent: false },
  ];
  const passage = project.nodes.find(node => node.kind === 'passage');
  if (passage?.kind === 'passage') passage.lines = [{ id: 'slot_line', text: '动作可以等待、分支，再按顺序继续。', actions: [] }];
  const { button: blank } = addActionSlotButton(project, 'ui:main', 'slot_blank', '编辑此按钮', .1, .2);
  blank.action = 'preferences';
  const { owner: askOwner, button: ask } = addActionSlotButton(project, 'ui:say', 'slot_ask', '执行嵌套动作', .06, .12);
  askOwner.propertyControls = { visible: { mode: 'follow', stack: { version: 1, type: 'boolean', base: { kind: 'variable', variableId: 'shown' } } } };
  const { button: confirmation } = addActionSlotButton(project, 'ui:say', 'slot_confirm', '两次恢复设置', .36, .12);
  project.ui.customPages.push({ id: actionSlotPage, name: '处理请求', modal: true, opening: { presentation: 'overlay', input: 'block', wait: true }, background: '#182d3ce8', components: [
    { id: 'slot_mask', kind: 'panel', objectRoot: true, page: 'custom', name: '遮罩', text: '', x: 0, y: 0, width: 1, height: 1, layer: -2 },
    { id: 'slot_mask_image', objectId: 'slot_mask', kind: 'image', page: 'custom', name: '遮罩颜色', text: '', x: 0, y: 0, width: 1, height: 1, imageMode: 'color', style: { background: '#000000a6' } },
    { id: 'slot_frame', kind: 'panel', objectRoot: true, page: 'custom', name: '弹窗底板', text: '', x: .08, y: .28, width: .86, height: .39, layer: -1 },
    { id: 'slot_frame_image', objectId: 'slot_frame', kind: 'image', page: 'custom', name: '底板颜色', text: '', x: 0, y: 0, width: 1, height: 1, imageMode: 'color', style: { background: '#182d3c', borderColor: '#72909a', borderWidth: 1, radius: 8 } },
    { id: 'slot_prompt_root', kind: 'panel', objectRoot: true, page: 'custom', name: '请求提示', text: '', x: .12, y: .34, width: .76, height: .1 },
    { id: 'slot_prompt', objectId: 'slot_prompt_root', kind: 'text', page: 'custom', x: 0, y: 0, width: 1, height: 1, text: '请选择处理方式', style: { textColor: '#ffffff', fontSize: 30, align: 'center' }, propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'pageInput', pageId: actionSlotPage, parameterId: 'prompt' } } } } },
  ] });
  project.ui.pageInterfaces = { [actionSlotPage]: { version: 1, inputs: [{ id: 'prompt', name: '提示', direction: 'input', dataType: 'string', required: false, defaultValue: '请选择处理方式' }], outputs: [{ id: 'receipt', name: '回执', direction: 'output', dataType: 'number', required: false, defaultValue: 0 }], dialogActions: [
    { id: 'accept', label: '同意', role: 'accept' }, { id: 'later', label: '稍后', role: 'other' }, { id: 'cancel', label: '取消', role: 'cancel' },
  ] } };
  const { button: yes } = addActionSlotButton(project, actionSlotPage, 'slot_yes', '同意', .12, .53);
  const { button: other } = addActionSlotButton(project, actionSlotPage, 'slot_other', '稍后', .39, .53);
  const { button: cancel } = addActionSlotButton(project, actionSlotPage, 'slot_cancel', '取消', .66, .53);
  for (const [target, actionId] of [[yes, 'accept'], [other, 'later'], [cancel, 'cancel']] as const) mountActionSlots(project, target, [{ id: 'result', kind: 'finishDialog', actionId, outputs: { receipt: actionNumber(9) } }]);
  project.ui.components.push(
    { id: 'slot_total_root', kind: 'panel', objectRoot: true, name: '执行计数', text: '', page: 'say', x: .08, y: .28, width: .6, height: .1 },
    { id: 'slot_total', objectId: 'slot_total_root', kind: 'text', text: '已执行：0', page: 'say', x: 0, y: 0, width: 1, height: 1, style: { textColor: '#ffffff', fontSize: 28 }, propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'template', parts: ['已执行：', { kind: 'variable', variableId: 'total' }] } } } } },
  );
  mountActionSlots(project, ask, [{ id: 'ordered', kind: 'sequence', steps: [actionAdd('before_request', 'before'), { id: 'gate_check', kind: 'condition', condition: { version: 1, type: 'boolean', base: { kind: 'variable', variableId: 'gate' } }, branches: [
    { value: true, steps: [{ id: 'ask_dialog', kind: 'dialog', pageId: actionSlotPage, branches: [
      { value: 'accept', steps: [{ id: 'accepted', kind: 'sequence', steps: [{ id: 'pause_motion', kind: 'animation', targetId: askOwner.id, presetId: 'builtin_shake', duration: actionNumber(.4), wait: true }, actionAdd('read_receipt', 'total', 9)] }] },
      { value: 'later', steps: [{ id: 'skip_item', kind: 'noop' }] }, { value: 'cancel', steps: [{ id: 'cancel_click', kind: 'stop' }] },
    ] }] }, { value: false, steps: [{ id: 'refused', kind: 'stop' }] },
  ] }, actionAdd('tail')] }]);
  mountActionSlots(project, confirmation, [{ id: 'confirm_then_twice', kind: 'sequence', steps: [
    { id: 'ask_reset', kind: 'dialog', pageId: actionSlotPage, confirms: 'resetPreferences' },
    { id: 'first_reset', kind: 'builtin', action: 'resetPreferences' }, { id: 'second_reset', kind: 'builtin', action: 'resetPreferences' }, actionAdd('after_resets'),
  ] }]);
  project.schemaVersion = pageAndBindingFormat(project);
  return project;
}
