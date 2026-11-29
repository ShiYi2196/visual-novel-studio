import assert from 'node:assert/strict';
import { behaviorScriptPins, compileBehaviorScript } from '../../src/core/behavior-script';
import type { UiBehaviorDefinitionV2, UiScriptBehavior } from '../../src/core/behavior-script-schema';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, effectiveUiComponents, type BlueprintGraph, type BlueprintNode, type UiComponent } from '../../src/core/model';
import { latestProjectFormat } from '../../src/core/project-format';
import { confirmationMessageParameter } from '../../src/core/ui-confirmation';
import { buildUiConfirmationLayout } from '../../src/core/ui-confirmation-layout';
import { previewUiLogic, type UiPreviewEvent } from '../../src/core/ui-logic-preview';
import { insertUiObjectRecipe } from '../../src/core/ui-object-recipes';
import { uiPageOpeningPresets } from '../../src/core/ui-page-opening';

export const reviewPage = 'qa_review_dialog';
export const reviewWaitPage = 'qa_review_wait_dialog';
export const reviewWaitInterval = .3, reviewWaitDuration = 1, reviewAutoClose = 4.5;
export const reviewAutoOnly = 1.6;
export const reviewInterval = 1.25;
export const reviewTexts = ['核对组件默认值和定时顺序。', '第二个检查点。'];
export const reviewDefaults = { amount: 3, caption: '', flag: false, items: [], motion: {}, tint: '#ffffff', choice: 'first', icon: '', target: '', object: '', variable: '' };
export function reviewWaitingHosts(view: ReturnType<typeof previewUiLogic>) {
  return view.layers.filter(layer => layer.pageId === reviewWaitPage).map(layer => {
    const instance = Object.values(view.componentRuntime.instances).find(instance => instance.identity.hostId === 'review_wait_host' && instance.identity.pageToken === layer.instance);
    return { kind: layer.mode === 'shown' ? 'page' : layer.mode === 'confirm' ? 'native' : layer.mode, input: layer.inputs.marker, output: layer.outputs.owner, started: instance?.state.started, finished: instance?.state.finished };
  });
}
const reviewFields: NonNullable<UiBehaviorDefinitionV2['fields']> = {
  amount: { type: 'number', min: 3 }, caption: { type: 'string' }, flag: { type: 'boolean' }, items: { type: 'list', itemType: 'number' }, motion: { type: 'uiTransform' },
  tint: { type: 'color' }, choice: { type: 'enum', options: [{ value: 'first', label: '首项' }, { value: 'second', label: '次项' }] }, icon: { type: 'asset' },
  target: { type: 'component' }, object: { type: 'object' }, variable: { type: 'variable' },
};

function script(id: string, source: string, definition: UiBehaviorDefinitionV2): BlueprintGraph {
  const graph = createBlueprintGraph('function', id);
  return { ...graph, id, nodes: [], links: [], script: { version: 2, language: 'vns-ts', source }, ...behaviorScriptPins(compileBehaviorScript(source, { version: 2 })), componentDefinition: definition };
}

function logicHost(id: string, graph: BlueprintGraph, inputs: UiScriptBehavior['inputs'], page: UiComponent['page']): UiComponent {
  return { id, page, kind: 'panel', objectRoot: true, name: id, x: 0, y: 0, width: 0, height: 0, text: '', scriptBehaviors: [{ id: 'mount', event: 'show', definition: true, version: 2, graphId: graph.id, inputs }] };
}

export function reviewComponentsFixture() {
  const project = createProject('组件语义复核');
  project.id = 'qa_review_components'; project.schemaVersion = latestProjectFormat; project.width = 1280; project.height = 720;
  const passage = project.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines = reviewTexts.map((text, index) => ({ id: `qa_review_line_${index + 1}`, text, actions: [], textPresentation: { speed: 'instant' } }));
  project.variables.push({ id: 'review_flag', name: '同批观测', type: 'boolean', initial: false, persistent: false },
    { id: 'review_trace', name: '派发轨迹', type: 'string', initial: '', persistent: false }, { id: 'review_return', name: '上层返回值', type: 'string', initial: '', persistent: false });
  const defaults = script('qa_review_defaults', 'function defaults(amount: number, caption: string, flag: boolean, items: list, motion: uiTransform, tint: string, choice: string, icon: asset, target: component, object: component, variable: string): void { setState("amount", amount); setState("caption", caption); setState("flag", flag); setState("items", items); setState("motion", motion); setState("tint", tint); setState("choice", choice); setState("icon", icon); setState("target", target); setState("object", object); setState("variable", variable); }', {
    version: 2, fields: reviewFields, events: [{ id: 'start', event: 'show' }], state: Object.entries(reviewDefaults).map(([id, value]) => ({ id, name: id,
      ...(Array.isArray(value) ? { type: 'list' as const, itemType: 'number' as const, initial: [-1] } : typeof value === 'object' ? { type: 'uiTransform' as const, initial: { x: 1 } }
        : typeof value === 'boolean' ? { type: 'boolean' as const, initial: true } : typeof value === 'number' ? { type: 'number' as const, initial: -1 } : { type: 'string' as const, initial: '未执行' }) })),
  });
  for (const pin of defaults.exposedInputs) { delete pin.defaultValue; pin.required = false; }
  const traceField = { type: 'variable' as const, variableType: 'string' as const, access: 'readWrite' as const };
  const flagField = { type: 'variable' as const, variableType: 'boolean' as const, access: 'readWrite' as const };
  const traceRight = { fieldId: 'log', access: 'readWrite' as const }, flagRight = { fieldId: 'flag', access: 'readWrite' as const };
  const timer = (id: string) => ({ id, event: 'timer' as const, intervalSeconds: reviewInterval });
  const sender = script('qa_review_sender', 'function tick(flag: string, log: string, count: number): void { setState("ticks", count); setVariable("flag", false); setVariable("log", getVariableString("log") + "A"); emitMessage("review.first"); }', {
    version: 2, fields: { flag: flagField, log: traceField, count: { type: 'number' } }, events: [timer('first')], state: [{ id: 'ticks', name: '次数', type: 'number', initial: 0 }], messages: [{ name: 'review.first' }], capabilities: { variables: [flagRight, traceRight], emits: ['review.first'] },
  });
  const relay = script('qa_review_relay', 'function first(log: string): void { setVariable("log", getVariableString("log") + "M"); emitMessage("review.second"); }', {
    version: 2, fields: { log: traceField }, events: [{ id: 'receive', event: 'message', message: 'review.first' }], messages: [{ name: 'review.first' }, { name: 'review.second' }], capabilities: { variables: [traceRight], receives: ['review.first'], emits: ['review.second'] },
  });
  const observer = script('qa_review_observer', 'function tick(log: string, flag: string): void { const seen = getVariableBoolean("flag"); setState("seen", seen); setVariable("log", getVariableString("log") + (seen ? "B" : "!")); }\nfunction receive(): void { setVariable("flag", true); setVariable("log", getVariableString("log") + "N"); }', {
    version: 2, fields: { log: traceField, flag: flagField }, state: [{ id: 'seen', name: '后发定时器读取值', type: 'boolean', initial: false }], events: [{ ...timer('last'), scriptFunction: 'tick' }, { id: 'second', event: 'message', message: 'review.second', scriptFunction: 'receive' }], messages: [{ name: 'review.second' }], capabilities: { variables: [flagRight, traceRight], receives: ['review.second'] },
  });
  const writable = (variableId: string) => ({ source: 'variable' as const, variableId, access: 'readWrite' as const });
  const flag = writable('review_flag'), log = writable('review_trace');
  const timerHosts = [logicHost('review_sender', sender, { flag, log, count: { source: 'count' } }, 'say'), logicHost('review_relay', relay, { log }, 'say'), logicHost('review_observer', observer, { flag, log }, 'say')];
  project.ui.components.push(...timerHosts, logicHost('review_defaults', defaults, {}, 'say'));
  const layout = buildUiConfirmationLayout({ pageId: reviewPage, colors: project.ui, makeId: role => 'review_dialog_' + role });
  const publish = script('qa_review_owned', 'function publish(marker: string): void { if (!getStateBoolean("sent")) { setState("sent", true); emitMessage("review.owner", marker); } }', {
    version: 2, fields: { marker: { type: 'string' } }, state: [{ id: 'sent', name: '已发布', type: 'boolean', initial: false }], messages: [{ name: 'review.owner', payloadType: 'string' }], events: [timer('owner')], capabilities: { emits: ['review.owner'] },
  });
  const publisher = logicHost('review_owner', publish, { marker: { source: 'pageInput', pageId: reviewPage, parameterId: 'marker' } }, 'custom');
  project.ui.customPages.push({ id: reviewPage, name: '同模板双宿主', modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, components: [...layout.components, publisher] });
  project.ui.pageInterfaces = { ...project.ui.pageInterfaces, [reviewPage]: { version: 1, inputs: [confirmationMessageParameter(), { id: 'marker', name: '当前宿主', direction: 'input', dataType: 'string', required: false, defaultValue: '--' }], outputs: [{ id: 'owner', name: '结果所属宿主', direction: 'output', dataType: 'string', required: false, defaultValue: '--' }] } };
  const pageGraph = createBlueprintGraph('ui', '消息回写所属实例'); pageGraph.id = 'qa_review_page_message'; pageGraph.uiPageId = reviewPage; pageGraph.nodes = [];
  const openGraph = createBlueprintGraph('function', '打开同页的普通叠加和确认框'); openGraph.id = 'qa_review_open_pair';
  const add = (graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties']) => {
    const node = blueprintNodeDefaults(type, graph.nodes.length); node.properties = { ...node.properties, ...properties }; graph.nodes.push(node); return node;
  };
  const received = add(pageGraph, 'eventComponentMessage', { pageId: reviewPage, message: 'review.owner' });
  const write = add(pageGraph, 'setPageOutput', { pageId: reviewPage, parameterId: 'owner' });
  const opened = add(openGraph, 'showUiPage', { pageId: reviewPage, wait: false, modalMode: 'modeless', arg_message: '普通叠加页', arg_marker: 'lower' });
  const confirm = add(openGraph, 'confirmMessage', { pageId: reviewPage, message: '独立的上层确认框', arg_marker: 'upper' });
  const remember = add(openGraph, 'setVariable', { variableId: 'review_return' });
  const autoPair = createBlueprintGraph('function', '下层到期不关闭上层确认框'); autoPair.id = 'review_auto_only';
  const autoLower = add(autoPair, 'showUiPage', { ...opened.properties }); autoLower.pageOpening = { autoClose: reviewAutoOnly };
  const autoUpper = add(autoPair, 'confirmMessage', { ...confirm.properties }), autoRemember = add(autoPair, 'setVariable', { ...remember.properties });
  const waitLayout = buildUiConfirmationLayout({ pageId: reviewWaitPage, colors: project.ui, makeId: role => 'review_wait_' + role });
  const waitGraph = createBlueprintGraph('function', '同编号宿主的等待回调'); waitGraph.id = 'review_wait_callback';
  waitGraph.exposedInputs = [blueprintPin('marker', '宿主标记', 'input', 'string')];
  waitGraph.componentDefinition = { version: 2, fields: { marker: { type: 'string' } }, events: [{ id: 'tick', event: 'timer', intervalSeconds: reviewWaitInterval, entryNodeId: waitGraph.nodes[0].id }],
    state: [{ id: 'started', name: '已开始', type: 'boolean', initial: false }, { id: 'finished', name: '回调所属实例', type: 'string', initial: '--' }],
    messages: [{ name: 'review.waited', payloadType: 'string' }], capabilities: { emits: ['review.waited'] } };
  const didStart = add(waitGraph, 'getComponentState', { stateId: 'started' }), firstTick = add(waitGraph, 'branch', {});
  const markStart = add(waitGraph, 'setComponentState', { stateId: 'started', value: true }), pause = add(waitGraph, 'delay', { seconds: reviewWaitDuration });
  const identity = add(waitGraph, 'getInput', { inputId: 'marker' }), markEnd = add(waitGraph, 'setComponentState', { stateId: 'finished' });
  const send = add(waitGraph, 'sendComponentMessage', { message: 'review.waited' });
  const waitHost = logicHost('review_wait_host', waitGraph, { marker: { source: 'pageInput', pageId: reviewWaitPage, parameterId: 'marker' } }, 'custom');
  project.ui.customPages.push({ id: reviewWaitPage, name: '等待与自动关闭', modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, components: [...waitLayout.components, waitHost] });
  project.ui.pageInterfaces[reviewWaitPage] = structuredClone(project.ui.pageInterfaces[reviewPage]);
  const waitMessages = createBlueprintGraph('ui', '等待回调结果'); waitMessages.id = 'review_wait_messages'; waitMessages.uiPageId = reviewWaitPage; waitMessages.nodes = [];
  const waitReceived = add(waitMessages, 'eventComponentMessage', { pageId: reviewWaitPage, message: 'review.waited' }), waitOutput = add(waitMessages, 'setPageOutput', { pageId: reviewWaitPage, parameterId: 'owner' });
  const waitPair = createBlueprintGraph('function', '打开下层限时的双宿主'); waitPair.id = 'review_open_wait_pair';
  const temporary = add(waitPair, 'showUiPage', { pageId: reviewWaitPage, wait: false, modalMode: 'modeless', arg_message: '定时关闭下层', arg_marker: 'lower' }); temporary.pageOpening = { autoClose: reviewAutoClose };
  const upper = add(waitPair, 'confirmMessage', { pageId: reviewWaitPage, message: '下层结束后仍可确认', arg_marker: 'upper' });
  const saveUpper = add(waitPair, 'setVariable', { variableId: 'review_return' });
  project.blueprints.push(defaults, sender, relay, observer, publish, pageGraph, openGraph, autoPair, waitGraph, waitMessages, waitPair);
  const buttonRoot = insertUiObjectRecipe(project, 'ui:say', 'button', { name: '同时打开两个宿主', text: '同时打开两个宿主', x: .07, y: .09, width: .32, height: .09, action: 'blueprint', blueprintId: openGraph.id, layer: 30 });
  const button = effectiveUiComponents(project.ui).find(component => component.kind === 'button' && component.objectId === buttonRoot.id);
  assert.ok(button, '同模板双宿主验收需要真实的按钮交互组件。');
  const waitRoot = insertUiObjectRecipe(project, 'ui:say', 'button', { name: '等待与自动关闭', text: '等待与自动关闭', x: .57, y: .09, width: .32, height: .09, action: 'blueprint', blueprintId: waitPair.id, layer: 30 });
  const waitButton = effectiveUiComponents(project.ui).find(component => component.kind === 'button' && component.objectId === waitRoot.id); assert.ok(waitButton);
  const autoRoot = insertUiObjectRecipe(project, 'ui:say', 'button', { name: '仅定时关闭下层', text: '仅定时关闭下层', x: .07, y: .24, width: .32, height: .09, action: 'blueprint', blueprintId: autoPair.id, layer: 30 });
  const autoButton = effectiveUiComponents(project.ui).find(component => component.kind === 'button' && component.objectId === autoRoot.id); assert.ok(autoButton);
  synchronizeBlueprintSignatures(project);
  const wire = (graph: BlueprintGraph, source: BlueprintNode, output: string, target: BlueprintNode, input = 'exec_in') => assert.equal(connectBlueprintPins(graph, source.id, output, target.id, input), undefined);
  wire(pageGraph, received, 'exec', write); wire(pageGraph, received, 'value', write, 'value');
  wire(openGraph, openGraph.nodes[0], 'exec', opened); wire(openGraph, opened, 'exec_out', confirm); wire(openGraph, confirm, 'yes', remember); wire(openGraph, confirm, 'out_owner', remember, 'value');
  wire(autoPair, autoPair.nodes[0], 'exec', autoLower); wire(autoPair, autoLower, 'exec_out', autoUpper); wire(autoPair, autoUpper, 'yes', autoRemember); wire(autoPair, autoUpper, 'out_owner', autoRemember, 'value');
  wire(waitGraph, waitGraph.nodes[0], 'exec', firstTick); wire(waitGraph, didStart, 'value', firstTick, 'condition'); wire(waitGraph, firstTick, 'false', markStart);
  wire(waitGraph, markStart, 'exec_out', pause); wire(waitGraph, pause, 'exec_out', markEnd); wire(waitGraph, identity, 'value', markEnd, 'value');
  wire(waitGraph, markEnd, 'exec_out', send); wire(waitGraph, identity, 'value', send, 'value');
  wire(waitMessages, waitReceived, 'exec', waitOutput); wire(waitMessages, waitReceived, 'value', waitOutput, 'value');
  wire(waitPair, waitPair.nodes[0], 'exec', temporary); wire(waitPair, temporary, 'exec_out', upper); wire(waitPair, upper, 'yes', saveUpper); wire(waitPair, upper, 'out_owner', saveUpper, 'value');
  const preview = (events: UiPreviewEvent[]) => previewUiLogic(project, effectiveUiComponents(project.ui).filter(component => component.page === 'say'), 'ui:say', {}, events, { timed: true, trace: true, host: 'story' });
  return { project, button: button.id, yes: layout.buttonIds.confirmYes!, no: layout.buttonIds.confirmNo!, autoButton: autoButton.id, waitButton: waitButton.id, waitYes: waitLayout.buttonIds.confirmYes!, defaults, timerHosts, preview };
}
