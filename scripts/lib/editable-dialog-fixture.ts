import { blueprintNodeDefaults, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createAuthoringProject, projectSchema, type BlueprintGraph, type BlueprintNode, type UiComponent, type UiPageParameter } from '../../src/core/model';
import { editableDialogProjectFormat, requireProjectFormat } from '../../src/core/project-format';
import { confirmationMessageParameter, defaultConfirmationPageId } from '../../src/core/ui-confirmation';
import { buildUiConfirmationLayout } from '../../src/core/ui-confirmation-layout';
import { ensureUiPageEvent } from '../../src/core/ui-logic';
import { uiPageOpeningPresets } from '../../src/core/ui-page-opening';
import { validateProject } from '../../src/core/validate';

export const editableDialogIds = {
  dialog: 'editable_dialog', legacy: 'legacy_dialog', hub: 'dialog_lab',
  start: 'qa_dialog_start', launch: 'qa_dialog_launch', open: 'qa_dialog_open', binary: 'qa_dialog_binary', guard: 'qa_dialog_guard',
  default: 'qa_dialog_default', legacyOpen: 'qa_dialog_legacy', hubClose: 'qa_dialog_hub_close',
  prompt: 'prompt', amount: 'amount', slotText: 'slot_text', receipt: 'receipt', accepted: 'accepted', ordinaryConfirmed: 'confirmed',
  accept: 'accept', later: 'later', cancel: 'cancel',
} as const;
export const editableDialogLines = ['弹窗接口验收起点。', '这里可以打开同一弹窗的不同实例。', '弹窗关闭后的剧情继续。'];

const parameter = (id: string, direction: 'input' | 'output', value: string | number | boolean, name = id): UiPageParameter => ({
  id, name, direction, dataType: typeof value === 'string' ? 'string' : typeof value === 'number' ? 'number' : 'boolean', required: false, defaultValue: value,
});

export function editableDialogFixture(name = '可编辑弹窗接口验收') {
  const project = createAuthoringProject(name), ids = editableDialogIds;
  project.id = 'qa_editable_dialog';
  let nextNode = 0;
  const add = (graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties'] = {}) => {
    const node = blueprintNodeDefaults(type); node.id = 'editable_node_' + type.toLowerCase() + '_' + nextNode++;
    node.properties = { ...node.properties, ...properties }; graph.nodes.push(node); return node;
  };
  const graph = (id: string, title: string) => {
    const value = createBlueprintGraph('function', title); value.id = id; project.blueprints.push(value); return value;
  };
  const link = (owner: BlueprintGraph, from: BlueprintNode, pin: string, to: BlueprintNode, input = 'exec_in') => {
    owner.links.push({ id: owner.id + '_wire_' + owner.links.length, fromNodeId: from.id, fromPinId: pin, toNodeId: to.id, toPinId: input });
  };
  const chain = (owner: BlueprintGraph, ...nodes: BlueprintNode[]) => {
    nodes.slice(1).forEach((node, index) => link(owner, nodes[index], nodes[index].type.startsWith('event') ? 'exec' : 'exec_out', node));
  };
  const increment = (owner: BlueprintGraph, start: BlueprintNode, variableId: string) => {
    const read = add(owner, 'getVariable', { variableId }), sum = add(owner, 'math', { operation: 'add', b: 1 }), write = add(owner, 'setVariable', { variableId });
    link(owner, read, 'value', sum, 'a'); link(owner, sum, 'result', write, 'value'); chain(owner, start, write); return write;
  };
  const values = { dialog_receipt: '', dialog_choice: '', dialog_confirmed_text: '', dialog_allowed: false, dialog_returns: 0, dialog_binary: '', dialog_legacy: '', dialog_guarded: 0 };
  for (const [id, initial] of Object.entries(values)) project.variables.push({ id, name: id, initial, type: typeof initial === 'number' ? 'number' : typeof initial === 'boolean' ? 'boolean' : 'string', persistent: false });
  const layout = buildUiConfirmationLayout({ pageId: ids.dialog, colors: project.ui, makeId: role => 'editable_' + role, imageMode: 'color' });
  const dialog = { id: ids.dialog, name: '可编辑数据弹窗', modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, cancellation: { escape: true, backdrop: true }, components: layout.components };
  const legacyLayout = buildUiConfirmationLayout({ pageId: ids.legacy, colors: project.ui, makeId: role => 'legacy_' + role, imageMode: 'color' });
  const legacy = { id: ids.legacy, name: '旧确认兼容', modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, components: legacyLayout.components, dialogMotion: { preset: 'fade' as const, duration: .3, windowId: legacyLayout.windowRootId } };
  const hub = { id: ids.hub, name: '弹窗验收台', modal: false, opening: { presentation: 'page' as const, wait: false, input: 'block' as const }, background: '#172b38', components: [] as UiComponent[] };
  project.ui.customPages.push(dialog, legacy, hub);
  project.ui.pageInterfaces ??= {};
  project.ui.pageInterfaces[ids.dialog] = {
    version: 1,
    inputs: [parameter(ids.prompt, 'input', '默认说明', '说明文字'), parameter(ids.amount, 'input', 3, '数量'), parameter(ids.slotText, 'input', '', '存档上下文')],
    outputs: [parameter(ids.receipt, 'output', '未交付', '回执文字'), parameter(ids.accepted, 'output', false, '兼容确认结果'), parameter(ids.ordinaryConfirmed, 'output', '普通文字默认', '自定义文字')],
    dialogActions: [{ id: ids.accept, label: '办理', role: 'accept' }, { id: ids.later, label: '稍后处理', role: 'other' }, { id: ids.cancel, label: '取消', role: 'cancel' }],
    confirmationAdapter: { version: 1, messageInputId: ids.prompt, confirmedOutputId: ids.accepted },
  };
  project.ui.pageInterfaces[ids.legacy] = { version: 1, inputs: [confirmationMessageParameter()], outputs: [parameter('confirmed', 'output', false)] };
  const caption = layout.components.find(component => component.id === layout.textId)!;
  caption.propertyControls = { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'content', binding: 'confirmation' } } } };
  layout.components.find(component => component.id === 'editable_yes')!.x = .05;
  layout.components.find(component => component.id === 'editable_yes')!.width = .27;
  layout.components.find(component => component.id === 'editable_no')!.x = .68;
  layout.components.find(component => component.id === 'editable_no')!.width = .27;
  const later: UiComponent = { id: 'editable_later', page: 'custom', kind: 'button', parentId: layout.windowRootId, name: '稍后处理', text: '稍后处理', x: .365, y: .705, width: .27, height: .19, style: { fontSize: 22, align: 'center', background: '#435463' } };
  layout.components.push(later, { id: 'editable_context', page: 'custom', kind: 'text', parentId: layout.windowRootId, text: '', x: .08, y: .51, width: .84, height: .13, style: { fontSize: 18, align: 'center' },
    propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'template', parts: ['数量 ', { kind: 'pageInput', pageId: ids.dialog, parameterId: ids.amount }, '  ', { kind: 'pageInput', pageId: ids.dialog, parameterId: ids.slotText }] } } } } });
  const accept = layout.components.find(component => component.id === layout.buttonIds.confirmYes)!, cancel = layout.components.find(component => component.id === layout.buttonIds.confirmNo)!;
  for (const [button, actionId, receipt] of [[accept, ids.accept, '已办理'], [later, ids.later, '已预约'], [cancel, ids.cancel, '未办理']] as const) {
    const finish = graph('editable_finish_' + actionId, '弹窗返回 ' + actionId), request = add(finish, 'finishDataDialog', { pageId: ids.dialog, actionId, out_receipt: receipt, out_accepted: false, out_confirmed: '作者的普通文字' });
    chain(finish, finish.nodes[0], request); button.action = 'blueprint'; button.blueprintId = finish.id;
  }
  const close = ensureUiPageEvent(project, ids.dialog, dialog.name, 'closeRequested'), exit = add(close.graph, 'playUiAnimationPreset', { componentId: layout.windowRootId, presetId: 'builtin_fade_out', duration: .55, wait: true });
  chain(close.graph, close.node, exit);
  const dataGraph = graph('editable_data_call', '取得弹窗数据'), open = add(dataGraph, 'openDataDialog', { pageId: ids.dialog, arg_prompt: '本次委托：纯数据输入', arg_amount: 7 });
  let previous = open; chain(dataGraph, dataGraph.nodes[0], open);
  for (const [outputId, variableId] of [['actionId', 'dialog_choice'], ['out_receipt', 'dialog_receipt'], ['out_confirmed', 'dialog_confirmed_text'], ['out_accepted', 'dialog_allowed']]) {
    const write = add(dataGraph, 'setVariable', { variableId }); chain(dataGraph, previous, write); link(dataGraph, open, outputId, write, 'value'); previous = write;
  }
  increment(dataGraph, previous, 'dialog_returns');
  const binaryGraph = graph('editable_binary_call', '旧调用读取新接口'), binaryPrompt = add(binaryGraph, 'confirmMessage', { pageId: ids.dialog, message: '旧确认调用映射到说明文字', arg_amount: 9 });
  chain(binaryGraph, binaryGraph.nodes[0], binaryPrompt);
  for (const branch of ['yes', 'no']) link(binaryGraph, binaryPrompt, branch, add(binaryGraph, 'setVariable', { variableId: 'dialog_binary', value: branch }));
  const legacyGraph = graph('editable_legacy_call', '旧接口保持兼容'), legacyPrompt = add(legacyGraph, 'confirmMessage', { pageId: ids.legacy, message: '旧接口仍接收 message 并返回 confirmed' });
  chain(legacyGraph, legacyGraph.nodes[0], legacyPrompt);
  for (const branch of ['yes', 'no']) link(legacyGraph, legacyPrompt, branch, add(legacyGraph, 'setVariable', { variableId: 'dialog_legacy', value: branch }));
  const guardedGraph = graph('editable_guarded_action', '确认后累计一次'); increment(guardedGraph, guardedGraph.nodes[0], 'dialog_guarded');
  const button = (id: string, text: string, page: UiComponent['page'], x: number, y: number, action?: UiComponent['action'], blueprintId?: string): UiComponent => ({ id, name: text, kind: 'button', page, text, x, y, width: .34, height: .09, action, blueprintId, style: { background: '#28596a', textColor: '#ffffff', hoverBackground: '#32768c', fontSize: 23, align: 'center', radius: 8 } });
  hub.components.push(button(ids.open, '打开数据弹窗', 'custom', .12, .22, 'blueprint', dataGraph.id), button(ids.binary, '旧确认调用新接口', 'custom', .54, .22, 'blueprint', binaryGraph.id),
    button(ids.default, '默认系统确认', 'custom', .12, .37, 'resetPreferences'), button(ids.legacyOpen, '旧确认接口', 'custom', .54, .37, 'blueprint', legacyGraph.id),
    { ...button(ids.guard, '执行前确认一次', 'custom', .12, .52, 'blueprint', guardedGraph.id), confirmBeforeClick: { pageId: ids.dialog, inputs: { prompt: '是否执行按钮原动作？', amount: 1 } } }, button(ids.hubClose, '回到剧情', 'custom', .54, .52, 'return'));
  hub.components.push({ id: 'editable_status', kind: 'text', page: 'custom', name: '返回结果', text: '', x: .1, y: .7, width: .8, height: .17, style: { fontSize: 23, align: 'center', textColor: '#ffffff' },
    propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'template', parts: ['结果：', { kind: 'variable', variableId: 'dialog_choice' }, ' / ', { kind: 'variable', variableId: 'dialog_receipt' }, '\n完成次数：', { kind: 'variable', variableId: 'dialog_returns' }] } } } } });
  const openHub = graph('editable_hub_open', '打开弹窗验收台'), showHub = add(openHub, 'showUiPage', { pageId: ids.hub, wait: false }); chain(openHub, openHub.nodes[0], showHub);
  for (const component of project.ui.components) if (component.page === 'main') component.active = false;
  project.ui.components.push(button(ids.start, '开始接口验收', 'main', .33, .44, 'start'), button('qa_dialog_main_open', '直接查看弹窗验收台', 'main', .33, .59, 'blueprint', openHub.id),
    { id: 'qa_dialog_title', page: 'main', kind: 'text', text: name, x: .1, y: .15, width: .8, height: .18, style: { fontSize: 42, align: 'center', textColor: '#ffffff' } },
    button(ids.launch, '弹窗验收台', 'say', .65, .08, 'blueprint', openHub.id));
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom', background: '#14242d' } };
  project.ui.confirmation = { ...project.ui.confirmation, routes: { overwriteSave: { pageId: ids.dialog, acceptActionId: ids.later, inputs: {
    amount: { version: 1, type: 'number', base: { kind: 'system', field: 'slotIndex' } },
    [ids.slotText]: { version: 1, type: 'string', base: { kind: 'template', parts: [{ kind: 'system', field: 'operation' }, ' ', { kind: 'system', field: 'slotPage' }, '/', { kind: 'system', field: 'slotName' }, ' ', { kind: 'system', field: 'slotTitle' }] } },
  } } } };
  const passage = project.nodes.find(node => node.kind === 'passage');
  if (passage?.kind === 'passage') passage.lines = editableDialogLines.map((text, index) => ({ id: 'editable_story_line_' + index, text, actions: [] }));
  synchronizeBlueprintSignatures(project); requireProjectFormat(project, editableDialogProjectFormat);
  projectSchema.parse(project);
  const problems = validateProject(project).filter(issue => issue.severity === 'error');
  if (problems.length) throw new Error(JSON.stringify(problems));
  const defaultButtons = project.ui.components.filter(component => component.page === 'messageBox' && component.kind === 'button');
  return { project, ids, dialog, legacy, hub, layout, legacyLayout, accept, later, cancel, dataGraph, open, binaryGraph, binaryPrompt, legacyGraph, legacyPrompt,
    defaultYes: defaultButtons.find(component => component.nativeSlot === 'messageBox:confirmYes')?.id,
    defaultNo: defaultButtons.find(component => component.nativeSlot === 'messageBox:confirmNo')?.id,
    add, graph, link, chain, defaultPageId: defaultConfirmationPageId };
}

export type EditableDialogFixture = ReturnType<typeof editableDialogFixture>;
