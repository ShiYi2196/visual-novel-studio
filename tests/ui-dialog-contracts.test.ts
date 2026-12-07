import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createConfirmationPage } from '../src/core/game-flow';
import { createAuthoringProject, createProject, projectSchema, type UiPageInterface } from '../src/core/model';
import { audioSourceProjectFormat, editableDialogProjectFormat, pageAndBindingFormat } from '../src/core/project-format';
import { mutateProject } from '../src/core/project-mutation';
import { rewriteScopedProjectIdentity } from '../src/core/project-references';
import { confirmationInputPinId, confirmationPageInterface, confirmationPageProblem, dataDialogInterface, dataDialogPageProblem, defaultConfirmationPageId, isFixedConfirmationParameter } from '../src/core/ui-confirmation';
import { prepareSystemConfirmation, systemConfirmationRouteProblem } from '../src/core/ui-confirmation-validation';
import { changeConfirmationAdapter, enableEditableDialogInterface } from '../src/core/ui-dialog-authoring';
import { editableConfirmationInterface } from '../src/core/ui-dialog-contract';
import { changeUiPageParameter, removeUiPageParameter, uiPageInputValues, uiPageInterface, uiPageNodePins } from '../src/core/ui-page-interface';
import { dataDialogCompletion } from '../src/core/ui-popup-results';
import { placeSystemUiPrefab } from '../src/core/ui-system-prefab-placement';
import { confirmationMessageReceiver, nativeConfirmationSlots } from '../src/core/ui-native-confirmation';
import { createUiConfirmationLayout } from '../src/core/ui-native-text-authoring';
import { validateProject } from '../src/core/validate';

const pageId = defaultConfirmationPageId;

function authoredContract(): UiPageInterface {
  return {
    version: 1,
    inputs: [{ id: 'question', name: '问题', direction: 'input', dataType: 'string', required: true }],
    outputs: [{ id: 'allowed', name: '放行', direction: 'output', dataType: 'boolean', required: false, defaultValue: false }],
    dialogActions: [{ id: 'buy', label: '购买', role: 'accept' }, { id: 'later', label: '稍后', role: 'cancel' }],
    confirmationAdapter: { version: 1, messageInputId: 'question', confirmedOutputId: 'allowed' },
  };
}

test('旧默认接口保持虚拟固定定义，查看与无关编辑不隐式转换', () => {
  const project = createProject(), before = structuredClone(project);
  const definition = uiPageInterface(project, pageId)!;
  assert.equal(isFixedConfirmationParameter(pageId, 'inputs', 'message', definition), true);
  assert.equal(isFixedConfirmationParameter(pageId, 'outputs', 'confirmed', definition), true);
  assert.throws(() => removeUiPageParameter(project, pageId, 'inputs', 'message'), /固定/);
  assert.throws(() => rewriteScopedProjectIdentity(project, { kind: 'pageInput', id: 'message', owner: { kind: 'page', id: pageId } }, 'question'), /固定/);
  assert.deepEqual(project, before);
  assert.equal(dataDialogCompletion(project, pageId, 'confirm', 'completed', { confirmed: false }).outputs.confirmed, true);
});

test('显式转换保留原接口与调用，形成单次可撤销修改并且幂等', () => {
  const original = createProject(), before = structuredClone(original);
  const project = mutateProject(original, draft => { enableEditableDialogInterface(draft, pageId); });
  assert.deepEqual(original, before);
  assert.deepEqual(confirmationPageInterface(project).inputs, confirmationPageInterface(original).inputs);
  assert.deepEqual(confirmationPageInterface(project).outputs, confirmationPageInterface(original).outputs);
  assert.deepEqual(project.ui.pageInterfaces![pageId].confirmationAdapter, { version: 1, messageInputId: 'message', confirmedOutputId: 'confirmed' });
  assert.equal(project.schemaVersion, editableDialogProjectFormat);
  const converted = structuredClone(project);
  enableEditableDialogInterface(project, pageId);
  assert.deepEqual(project, converted);
  assert.equal(isFixedConfirmationParameter(pageId, 'inputs', 'message', uiPageInterface(project, pageId)), false);
  assert.deepEqual(projectSchema.parse(JSON.parse(JSON.stringify(project))).ui.pageInterfaces, project.ui.pageInterfaces);
});

test('映射支持任意稳定标识，系统实参和旧确认蓝图共用真实类型接口', () => {
  const project = createProject(); project.ui.pageInterfaces = { [pageId]: authoredContract() }; project.schemaVersion = pageAndBindingFormat(project);
  project.ui.confirmation = { routes: { quit: { acceptActionId: 'buy' } } };
  assert.equal(confirmationPageProblem(project, pageId, true), undefined);
  assert.equal(systemConfirmationRouteProblem(project, 'quit', project.ui.confirmation.routes!.quit), undefined);
  const prepared = prepareSystemConfirmation(project, 'quit', '是否结束？');
  assert.equal(prepared.kind, 'prompt');
  if (prepared.kind !== 'prompt') throw new Error('未打开确认');
  assert.deepEqual(prepared.inputs, { question: '是否结束？' });
  assert.equal(prepared.acceptActionId, 'buy');
  assert.equal(confirmationInputPinId('question', authoredContract()), 'message');
  const graph = createBlueprintGraph('function', '旧确认调用'), node = blueprintNodeDefaults('confirmMessage'); node.properties.pageId = pageId;
  const pins = uiPageNodePins(project, graph, node)!;
  assert.equal(pins.find(pin => pin.id === 'message')?.name, '问题');
  assert.equal(pins.some(pin => pin.id === 'arg_question'), false);
  assert.deepEqual(uiPageInputValues(project, pageId, prepared.inputs, true, true), prepared.inputs);
});

test('普通弹窗的同名confirmed输出不被确认适配器覆盖，取消仍使用默认值', () => {
  const project = createProject(); enableEditableDialogInterface(project, pageId);
  assert.equal(dataDialogCompletion(project, pageId, 'confirm', 'completed', { confirmed: false }).outputs.confirmed, false);
  assert.equal(dataDialogCompletion(project, pageId, 'cancel', 'cancelled', { confirmed: true }).outputs.confirmed, false);
  project.ui.pageInterfaces![pageId] = { ...editableConfirmationInterface(), outputs: [{ id: 'confirmed', name: '用户数据', direction: 'output', dataType: 'string', required: false, defaultValue: '空' }] };
  assert.equal(dataDialogCompletion(project, pageId, 'confirm', 'completed', { confirmed: '原样' }).outputs.confirmed, '原样');
});

test('映射自身保护类型和删除，解除后是可自由编辑的普通接口', () => {
  const project = createProject(); enableEditableDialogInterface(project, pageId);
  const definition = uiPageInterface(project, pageId)!;
  changeUiPageParameter(project, pageId, 'inputs', { ...definition.inputs[0], name: '询问正文' });
  assert.equal(uiPageInterface(project, pageId)!.inputs[0].name, '询问正文');
  assert.throws(() => removeUiPageParameter(project, pageId, 'inputs', 'message'), /映射/);
  assert.throws(() => changeUiPageParameter(project, pageId, 'outputs', { ...definition.outputs[0], dataType: 'number', defaultValue: 0 }), /映射/);
  const before = structuredClone(project);
  assert.throws(() => changeConfirmationAdapter(project, pageId, { version: 1, messageInputId: 'missing' }), /已不存在/);
  assert.deepEqual(project, before);
  changeConfirmationAdapter(project, pageId, { version: 1 });
  removeUiPageParameter(project, pageId, 'inputs', 'message');
  removeUiPageParameter(project, pageId, 'outputs', 'confirmed');
  assert.deepEqual(confirmationPageInterface(project).inputs, []);
  assert.deepEqual(confirmationPageInterface(project).outputs, []);
  assert.equal(confirmationPageProblem(project, pageId, true), undefined);
});

test('接口身份重命名同步改写映射和调用实参，缺失映射明确诊断', () => {
  let project = createProject(); enableEditableDialogInterface(project, pageId);
  const graph = createBlueprintGraph('function', '数据调用'), node = blueprintNodeDefaults('openDataDialog');
  Object.assign(node.properties, { pageId, arg_message: '你好' }); graph.nodes.push(node); project.blueprints.push(graph); synchronizeBlueprintSignatures(project);
  project = rewriteScopedProjectIdentity(project, { kind: 'pageInput', id: 'message', owner: { kind: 'page', id: pageId } }, 'question');
  assert.equal(project.ui.pageInterfaces![pageId].confirmationAdapter?.messageInputId, 'question');
  assert.equal(project.blueprints.find(item => item.id === graph.id)!.nodes.find(item => item.id === node.id)!.properties.arg_question, '你好');
  project = rewriteScopedProjectIdentity(project, { kind: 'pageOutput', id: 'confirmed', owner: { kind: 'page', id: pageId } }, 'allowed');
  assert.equal(project.ui.pageInterfaces![pageId].confirmationAdapter?.confirmedOutputId, 'allowed');
  project.ui.pageInterfaces![pageId].confirmationAdapter!.messageInputId = 'missing';
  assert.match(dataDialogPageProblem(project, pageId)!, /已不存在/);
});

test('新确认页面提供实际可编辑点击接线，创建失败不留下半个页面', () => {
  const project = createProject(), created = createConfirmationPage(project, '通用询问');
  assert.equal(project.schemaVersion, editableDialogProjectFormat);
  assert.deepEqual(uiPageInterface(project, created.page.id)?.outputs, []);
  const graph = project.blueprints.find(item => item.uiPageId === created.page.id)!;
  const buttons = Object.values(created.buttonIds);
  for (const id of buttons) {
    assert.equal(created.page.components.find(component => component.id === id)!.action, undefined);
    const event = graph.nodes.find(node => node.type === 'eventClick' && node.properties.componentId === id)!;
    const link = graph.links.find(link => link.fromNodeId === event.id)!;
    assert.equal(graph.nodes.find(node => node.id === link.toNodeId)!.type, 'finishDataDialog');
  }
  assert.deepEqual(graph.nodes.filter(node => node.type === 'finishDataDialog').map(node => node.properties.actionId).sort(), ['cancel', 'confirm']);
  assert.doesNotThrow(() => projectSchema.parse(project));
  const full = createProject(); full.blueprints = Array.from({ length: 256 }, (_, index) => ({ ...createBlueprintGraph('function', '流程' + index), id: 'graph_' + index }));
  const before = structuredClone(full);
  assert.throws(() => createConfirmationPage(full, '超限'), /蓝图数量/);
  assert.deepEqual(full, before);
});

test('新空白作品使用普通弹窗接口，不给旧种子工程自动升级', () => {
  const legacy = createProject(), modern = createAuthoringProject();
  assert.equal(legacy.ui.pageInterfaces?.[pageId]?.confirmationAdapter, undefined);
  assert.deepEqual(dataDialogInterface(modern, pageId).outputs, []);
  assert.equal(dataDialogInterface(modern, pageId).confirmationAdapter?.messageInputId, 'message');
  assert.equal(pageAndBindingFormat(modern), audioSourceProjectFormat);
  assert.doesNotThrow(() => projectSchema.parse(modern));
});

test('确认预制体沿用目标映射，不恢复固定message接口或改变页面路由', () => {
  const project = createProject(), target = 'ordinary_confirmation';
  project.ui.customPages.push({ id: target, name: '自定义询问', modal: true, opening: { presentation: 'overlay', wait: true, input: 'block' }, components: [] });
  project.ui.pageInterfaces = { [target]: authoredContract() };
  const before = structuredClone(project.ui.pageInterfaces);
  placeSystemUiPrefab(project, 'messageBox', target, { linked: false });
  assert.deepEqual(project.ui.pageInterfaces, before);
  const page = project.ui.customPages.find(page => page.id === target)!;
  const text = page.components.find(component => component.kind === 'text' && component.propertyControls?.text?.stack?.base.kind === 'pageInput');
  const source = text?.propertyControls?.text?.stack?.base;
  assert.equal(source?.kind, 'pageInput');
  assert.equal(source?.kind === 'pageInput' && source.parameterId, 'question');
  assert.equal(page.components.some(component => component.scriptBehaviors?.some(behavior => behavior.builtin?.type === 'systemPresenter')), false);
});

test('原生提示识别和布局创建按实际输入映射，现代无提示页面不伪造固定接口', () => {
  const project = createProject(); project.ui.components = project.ui.components.filter(component => component.page !== 'messageBox');
  project.ui.pageInterfaces = { [pageId]: { ...authoredContract(), inputs: authoredContract().inputs.map(input => ({ ...input, required: false, defaultValue: '' })) } };
  project.schemaVersion = editableDialogProjectFormat;
  const layout = createUiConfirmationLayout(project);
  const text = project.ui.components.find(component => component.id === layout.textId)!;
  assert.deepEqual(text.propertyControls?.text?.stack?.base, { kind: 'pageInput', pageId, parameterId: 'question' });
  assert.equal(confirmationMessageReceiver(text, pageId, uiPageInterface(project, pageId)), true);
  assert.equal(nativeConfirmationSlots(project.ui.components, uiPageInterface(project, pageId)).message, false);
  const before = structuredClone(project);
  assert.deepEqual(createUiConfirmationLayout(project), layout);
  assert.deepEqual(project, before);
  project.ui.components = project.ui.components.filter(component => component.page !== 'messageBox');
  project.ui.pageInterfaces[pageId] = { version: 1, inputs: [], outputs: [], confirmationAdapter: { version: 1 } };
  assert.equal(nativeConfirmationSlots([], project.ui.pageInterfaces[pageId]).message, false);
  assert.equal(validateProject(project).some(issue => /自定义确认对话框需要/.test(issue.message)), false);
  delete project.ui.pageInterfaces[pageId].confirmationAdapter;
  assert.equal(validateProject(project).some(issue => /自定义确认对话框需要/.test(issue.message)), true);
});
