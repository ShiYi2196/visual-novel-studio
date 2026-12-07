import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { createAuthoringProject, createProject, projectSchema, uiPageParameterSchema, type BlueprintValue, type Project, type UiComponent, type UiPageParameter } from '../src/core/model';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { audioSourceProjectFormat, pageAndBindingFormat, projectContentVersionProblem, uiConfirmationProjectFormat } from '../src/core/project-format';
import { baseConfirmationInterface, confirmationPageInterface, confirmationPageOptions, confirmationPageProblem, defaultConfirmationPageId, systemUsesConfirmationPage } from '../src/core/ui-confirmation';
import { changeUiPageParameter, removeUiPageParameter, sameUiPageParameterContract, uiPageInputValues, uiPageInterface, uiPageInterfaceUsages, uiPageNodePins, uiPageOutputDefaults, validUiPageParameterValue } from '../src/core/ui-page-interface';
import { uiPageCompletion } from '../src/core/ui-page-session';
import { equalBlueprintValues, uiTransformSchema } from '../src/core/ui-transform-value';
import { actionText, textCommandAction } from '../src/core/text-script';

function addDialog(project: Project, id = 'purchase') {
  project.ui.customPages.push({ id, name: '购买确认', modal: true, background: '#101010', components: [], opening: { presentation: 'overlay', wait: true, input: 'block', closeOnEscape: true } });
  return id;
}

const parameter = (id: string, dataType: UiPageParameter['dataType'], defaultValue?: BlueprintValue, direction: UiPageParameter['direction'] = 'input'): UiPageParameter => ({ id, dataType, name: id, required: false, direction, ...(defaultValue !== undefined ? { defaultValue } : {}) });
const component = (id: string, kind: UiComponent['kind'] = 'button'): UiComponent => ({ id, name: id, kind, page: 'main', text: '', x: 0, y: 0, width: .2, height: .1 });

test('system base ports are effective without writing to old projects and cannot be deleted or retyped', () => {
  const project = createProject(), before = structuredClone(project), pageId = defaultConfirmationPageId;
  const definition = uiPageInterface(project, pageId)!;
  assert.deepEqual(definition, baseConfirmationInterface());
  assert.deepEqual(uiPageInputValues(project, pageId, { message: '' }), { message: '' });
  assert.deepEqual(uiPageOutputDefaults(project, pageId), { confirmed: false });
  assert.throws(() => removeUiPageParameter(project, pageId, 'inputs', 'message'), /固定/);
  assert.throws(() => removeUiPageParameter(project, pageId, 'outputs', 'confirmed'), /固定/);
  assert.throws(() => changeUiPageParameter(project, pageId, 'inputs', { ...definition.inputs[0], dataType: 'number', defaultValue: 0 }), /固定/);
  assert.throws(() => changeUiPageParameter(project, pageId, 'inputs', { ...parameter('price', 'number'), required: true }, true), /系统打开需要接口默认值/);
  assert.deepEqual(project, before);
  changeUiPageParameter(project, pageId, 'inputs', parameter('price', 'number', 0), true);
  changeUiPageParameter(project, pageId, 'outputs', parameter('skip_next', 'boolean', false, 'output'), true);
  const restored = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(uiPageInputValues(restored, pageId, { message: '购买？' }, true), { message: '购买？', price: 0 });
  assert.deepEqual(uiPageOutputDefaults(restored, pageId), { confirmed: false, skip_next: false });
});

test('custom dialog injections are virtual; system default requirements apply only to active routes', () => {
  const project = createProject(), pageId = addDialog(project);
  project.ui.customPages.push({ id: 'hud', name: '常驻提示', modal: false, background: '#111111', opening: { presentation: 'overlay', wait: false, input: 'controls' }, components: [] });
  assert.deepEqual(confirmationPageOptions(project).map(page => page.id), [defaultConfirmationPageId, pageId]);
  assert.equal(uiPageInterface(project, pageId), undefined);
  assert.deepEqual(confirmationPageInterface(project, pageId).inputs.map(port => port.id), ['message']);
  const price = changeUiPageParameter(project, pageId, 'inputs', { ...parameter('price', 'number'), required: true }, true);
  assert.equal(confirmationPageProblem(project, pageId), undefined);
  assert.deepEqual(uiPageInputValues(project, pageId, { message: '购买？', price: 0 }, false, true), { message: '购买？', price: 0 });
  assert.equal(project.ui.pageInterfaces![pageId].inputs.length, 1);
  project.ui.confirmation = { routes: { quit: { enabled: false, pageId }, loadSave: { enabled: false, pageId } } };
  assert.equal(systemUsesConfirmationPage(project, pageId), false);
  project.ui.confirmation.routes!.loadSave!.enabled = true;
  assert.equal(systemUsesConfirmationPage(project, pageId), true);
  delete project.ui.confirmation.routes!.loadSave!.enabled;
  assert.equal(systemUsesConfirmationPage(project, pageId), true);
  assert.equal(uiPageInterfaceUsages(project, pageId).find(use => use.kind === 'system' && use.key === 'confirm-route/loadSave')?.label, '系统确认项 · 读取存档');
  assert.match(confirmationPageProblem(project, pageId, true)!, /price.*默认值/);
  changeUiPageParameter(project, pageId, 'inputs', { ...price, defaultValue: 0 });
  assert.equal(confirmationPageProblem(project, pageId, true), undefined);
  assert.match(confirmationPageProblem(project, 'hud')!, /叠加弹窗/);
});

test('uiTransform is a finite sparse dictionary and cannot enter a scalar parameter or persistent variable', () => {
  const valid = { x: -.3, y: 0, width: 0, height: 1.25, anchorX: 1, anchorY: 0, pivotX: .5, pivotY: .5, scaleX: -1, scaleY: 0, rotation: 180, opacity: 0 };
  for (const value of [{}, { opacity: 0 }, valid]) assert.deepEqual(uiTransformSchema.parse(value), value);
  for (const value of [null, [], new Date(), 0, { x: null }, { opacity: false }, { opacity: 1.1 }, { width: -.1 }, { anchorY: -1 }, { scaleY: NaN }, { rotation: Infinity }, { unsupported: 0 }]) {
    assert.equal(validUiPageParameterValue('uiTransform', value), false);
  }
  assert.ok(equalBlueprintValues({ x: 0, y: 1 }, { y: 1, x: 0 }));
  assert.equal(equalBlueprintValues({ opacity: 0 }, {}), false);
  assert.equal(uiPageParameterSchema.safeParse(parameter('invalid', 'uiTransform', 'not a transform')).success, false);
  assert.equal(uiPageParameterSchema.safeParse(parameter('invalid', 'string', {})).success, false);
  const project = createProject();
  assert.equal(projectSchema.safeParse({ ...project, schemaVersion: 22, variables: [{ id: 'persisted', name: '存档变量', type: 'string', initial: valid, persistent: true }] }).success, false);
});

test('transform defaults, call inputs and closed outputs are separate snapshots, including empty and zero overrides', () => {
  const project = createProject(), pageId = addDialog(project), layout = { x: .2, opacity: 0 };
  const input = changeUiPageParameter(project, pageId, 'inputs', parameter('layout', 'uiTransform', layout), true);
  changeUiPageParameter(project, pageId, 'outputs', parameter('saved', 'uiTransform', { x: 0 }, 'output'), true);
  assert.equal(project.schemaVersion, uiConfirmationProjectFormat);
  assert.ok(sameUiPageParameterContract(input, { ...input, defaultValue: { opacity: 0, x: .2 } }));
  layout.x = .7;
  assert.deepEqual(uiPageInputValues(project, pageId), { layout: { x: .2, opacity: 0 } });
  const supplied = { opacity: 0 }, received = uiPageInputValues(project, pageId, { layout: supplied });
  const completed = uiPageCompletion(project, pageId, '确定', 'completed', { saved: supplied });
  supplied.opacity = .8;
  assert.deepEqual(received.layout, { opacity: 0 });
  assert.deepEqual(completed.outputs?.saved, { opacity: 0 });
  assert.deepEqual(uiPageCompletion(project, pageId, '', 'cancelled', { saved: supplied }).outputs?.saved, { x: 0 });
  assert.deepEqual(uiPageInputValues(project, pageId, { layout: {} }), { layout: {} });
  assert.deepEqual(projectSchema.parse(JSON.parse(JSON.stringify(project))).ui.pageInterfaces, project.ui.pageInterfaces);
});

test('confirmation pins track the selected page and protect whole-card and explicit button argument references', () => {
  const project = createProject(), pageId = addDialog(project), graph = createBlueprintGraph('ui', '标题按钮');
  graph.uiPageId = 'ui:main'; project.blueprints.push(graph);
  const call = blueprintNodeDefaults('confirmMessage'); graph.nodes.push(call);
  assert.deepEqual(uiPageNodePins(project, graph, call)?.map(pin => pin.id), ['exec_in', 'message', 'yes', 'no', 'out_confirmed']);
  call.properties.pageId = pageId;
  const layout = changeUiPageParameter(project, pageId, 'inputs', parameter('window', 'uiTransform'), true);
  changeUiPageParameter(project, pageId, 'outputs', parameter('skip_next', 'boolean', false, 'output'), true);
  call.pins = uiPageNodePins(project, graph, call)!;
  assert.deepEqual(call.pins.map(pin => pin.id), ['exec_in', 'message', 'arg_window', 'yes', 'no', 'out_skip_next']);
  const maker = blueprintNodeDefaults('makeUiTransform'); graph.nodes.push(maker);
  graph.links.push({ id: 'layout_wire', fromNodeId: maker.id, fromPinId: maker.pins.find(pin => pin.direction === 'output')!.id, toNodeId: call.id, toPinId: 'arg_window' });
  const owner: UiComponent = { ...component('window_object', 'panel'), page: 'custom', objectRoot: true, transformInput: { pageId, parameterId: layout.id } };
  project.ui.customPages[0].components.push(owner);
  const button = component('purchase_button'); button.confirmBeforeClick = { pageId, inputs: { window: {} } }; project.ui.components.push(button);
  const uses = uiPageInterfaceUsages(project, pageId, 'inputs', layout.id);
  assert.equal(uses.find(use => use.kind === 'node')?.links, 1);
  assert.ok(uses.some(use => use.kind === 'transform')); assert.ok(uses.some(use => use.kind === 'button' && use.supplied));
  assert.throws(() => removeUiPageParameter(project, pageId, 'inputs', layout.id), /引用/);
  delete button.confirmBeforeClick;
  assert.throws(() => changeUiPageParameter(project, pageId, 'inputs', { ...layout, dataType: 'number', defaultValue: 0 }), /解除位置与大小/);
  assert.ok(uiPageInterface(project, pageId)?.inputs.some(pin => pin.dataType === 'uiTransform'));
});

test('a legacy three-argument confirm call does not raise its format until it consumes typed results or selects a custom dialog', () => {
  const project = createProject(), graph = createBlueprintGraph('effect', '确认选择'), call = blueprintNodeDefaults('confirmMessage');
  project.blueprints.push(graph); graph.nodes.push(call); delete call.properties.pageId;
  call.pins = uiPageNodePins(project, graph, call)!.filter(pin => pin.id !== 'out_confirmed');
  assert.equal(pageAndBindingFormat(project), 1);
  call.pins = uiPageNodePins(project, graph, call)!;
  call.properties.pageId = defaultConfirmationPageId;
  assert.equal(pageAndBindingFormat(project), 1);
  const branch = blueprintNodeDefaults('branch'); graph.nodes.push(branch);
  graph.links.push({ id: 'use_result', fromNodeId: call.id, fromPinId: 'out_confirmed', toNodeId: branch.id, toPinId: branch.pins.find(pin => pin.dataType === 'boolean')!.id });
  assert.equal(pageAndBindingFormat(project), 22);
  assert.match(projectContentVersionProblem(project)!, /格式 22/);
  graph.links = []; call.properties.pageId = addDialog(project);
  assert.equal(pageAndBindingFormat(project), 22);
});

test('authored projects use direct message and button sources; old native-only files stay native', () => {
  const project = createAuthoringProject(), settings = project.ui.pages?.messageBox;
  const restored = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.equal(restored.schemaVersion, audioSourceProjectFormat);
  assert.equal(settings?.layout, 'custom');
  const window = restored.ui.components.find(component => component.name === '弹窗窗口' && component.objectRoot);
  assert.ok(window); assert.equal(window.controller, undefined); assert.equal(settings?.dialogMotion, undefined);
  assert.equal(restored.ui.components.filter(component => component.page === 'messageBox' && component.objectRoot).length, 5);
  const children = restored.ui.components.filter(component => component.parentId === window.id);
  assert.deepEqual(children.map(child => child.name).sort(), ['提示文字', '确定按钮', '取消按钮'].sort());
  assert.ok(restored.ui.components.some(component => component.propertyControls?.text?.stack?.base.kind === 'pageInput'
    && component.propertyControls.text.stack.base.parameterId === 'message'));
  assert.deepEqual(restored.ui.components.filter(component => component.page === 'messageBox' && component.action).map(component => component.action).sort(), ['confirmNo', 'confirmYes']);
  const old = projectSchema.parse(JSON.parse(JSON.stringify(createProject())));
  assert.equal(old.schemaVersion, 1); assert.equal(old.ui.pages?.messageBox, undefined); assert.deepEqual(old.ui.components, []);
});

test('explicit activation and visibility survive draft and saved schemas with current component instances', () => {
  const project = createProject(); project.schemaVersion = 23;
  const root: UiComponent = { ...component('root', 'panel'), objectRoot: true, visible: false, active: true, controller: { version: 1, enabled: false, routes: [] } };
  const input = { ...component('input'), objectId: root.id, width: 1, height: 1, disabled: false, active: false, scriptBehaviors: [{ id: 'behavior', graphId: 'user_graph', definition: true as const, version: 2 as const, event: 'click' as const, enabled: false, inputs: {} }] };
  project.ui.components = [root, input];
  for (const schema of [projectSchema, projectDraftSchema]) {
    const reopened = schema.parse(JSON.parse(JSON.stringify(project)));
    assert.equal(reopened.ui.components[0].visible, false); assert.equal(reopened.ui.components[0].active, true);
    assert.equal(reopened.ui.components[0].controller?.enabled, false); assert.equal(reopened.ui.components[1].active, false);
    assert.equal(reopened.ui.components[1].disabled, false); assert.equal(reopened.ui.components[1].scriptBehaviors?.[0].enabled, false);
    assert.equal(schema.safeParse({ ...project, schemaVersion: 21 }).success, false);
  }
  for (const source of [root, input]) assert.equal(source.editor?.hidden, undefined);
});

test('each new status field and implicit system bindings are independently gated, while explicit legacy bindings still work at their old format', () => {
  for (const edit of [
    (owner: UiComponent) => { owner.active = false; }, (owner: UiComponent) => { owner.visible = false; },
    (owner: UiComponent) => { owner.controller = { version: 1, enabled: false, routes: [] }; },
  ]) {
    const project = createProject(), owner: UiComponent = { ...component('object', 'panel'), objectRoot: true };
    project.ui.components.push(owner); assert.equal(pageAndBindingFormat(project), 13);
    edit(owner); assert.equal(pageAndBindingFormat(project), 22);
  }
  const project = createProject();
  project.ui.components = [{ ...component('owner', 'panel'), objectRoot: true, page: 'messageBox', controller: { version: 1, routes: [], openSlots: [{ kind: 'pageInput', pageId: defaultConfirmationPageId, parameterId: 'message', property: 'text' }] } }];
  assert.equal(pageAndBindingFormat(project), 22);
  project.ui.pageInterfaces = { [defaultConfirmationPageId]: { version: 1, inputs: [parameter('message', 'string', '')], outputs: [] } };
  assert.equal(pageAndBindingFormat(project), 15);
});

test('story text serializes typed transform arguments without converting them to strings or changing scalar commands', () => {
  const project = createProject(), graph = createBlueprintGraph('effect', '购买提示'); project.blueprints.push(graph);
  graph.exposedInputs = [parameter('window', 'uiTransform'), parameter('price', 'number')];
  for (const window of [{ opacity: 0, rotation: 90 }, {}]) {
    const action = { kind: 'blueprint' as const, blueprintId: graph.id, inputs: { window, price: 0 } };
    assert.deepEqual(textCommandAction(project, actionText(project, action), true), action);
  }
  assert.throws(() => textCommandAction(project, '@购买提示：window={"width":-1}', true), /界面变换/);
});

test('flow and story call-site values and newly animatable tracks opt into version 22 independently', () => {
  const edits: ((project: Project) => void)[] = [
    project => { project.gameFlow = { schemaVersion: 1, beforeNewGame: [], beforeTitle: { repeat: 'launch', revision: '1', steps: [{ id: 'call', kind: 'blueprint', graphId: 'setup', allowSkip: false, inputs: { layout: { width: 0 } } }] } }; },
    project => { project.scenes[0].entryActions = [{ kind: 'blueprint', blueprintId: 'setup', inputs: { layout: {} } }]; },
    project => { project.ui.animations = [{ id: 'enter', name: '进场', pageId: defaultConfirmationPageId, duration: .2, tracks: [{ id: 'rotate', componentId: 'window', property: 'layoutRotation', keys: [{ id: 'key', time: 0, value: 0, easing: 'linear' }] }] }]; },
    project => { project.ui.components = [{ ...component('go'), confirmBeforeClick: { inputs: { message: '' } } }]; },
  ];
  for (const edit of edits) {
    const project = createProject(); edit(project); assert.equal(pageAndBindingFormat(project), 22);
    assert.equal(projectDraftSchema.safeParse(project).success, false);
    project.schemaVersion = 22; assert.equal(projectSchema.safeParse(project).success, true);
  }
});
