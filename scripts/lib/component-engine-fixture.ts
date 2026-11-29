import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { behaviorScriptPins, behaviorScriptProblem, compileBehaviorScript } from '../../src/core/behavior-script';
import type { UiScriptBehavior } from '../../src/core/behavior-script-schema';
import type { ExtensionMetadata, ExtensionSelection } from '../../src/core/extension-authoring';
import { componentV2ProjectFormat, latestProjectFormat } from '../../src/core/project-format';
import { stageObjectId } from '../../src/core/stage-object-schema';
import { createProject, newNode, projectSchema, type BlueprintGraph, type BlueprintNode, type Project, type UiComponent } from '../../src/core/model';
import { uiPageOpeningPresets } from '../../src/core/ui-page-opening';
import { componentFieldValueProblem, componentV2DefinitionProblem } from '../../src/core/component-v2-contract';
import { createUiBuiltinMount, uiBuiltinCornerBadge } from '../../src/core/ui-builtin-components';
import { addUiObjectComponent, addUiObjectStageDisplay, insertUiObject } from '../../src/core/ui-objects';

export const componentEngineEvidenceRoot = 'artifacts/component-engine-2026-11-29';
export const componentEngineIds = {
  page: 'ui:say',
  countdownGraph: 'qa_countdown_component',
  itemGraph: 'qa_inventory_slot',
  eventsGraph: 'qa_multi_event_component',
  messageGraph: 'qa_component_page_message',
  oldProjectGraph: 'qa_legacy_component',
  mainPassage: 'qa_component_entry',
  continueButton: 'qa_countdown_continue',
  shortCountdown: 'qa_countdown_short',
  longCountdown: 'qa_countdown_long',
  itemSlots: Array.from({ length: 12 }, (_, index) => `qa_inventory_slot_${String(index + 1).padStart(2, '0')}`),
  stagePortrait: 'qa_stage_portrait',
  stageMinigame: 'qa_stage_pilot',
  stagePage: 'qa_component_stage_game',
  stageOutlet: 'qa_stage_display_outlet',
  stageSuccess: 'qa_stage_success',
  stageNode: 'qa_stage_node',
  stageResult: 'qa_stage_result',
  openingLine: 'qa_component_opening',
  secondLine: 'qa_component_checkpoint',
  legacyLabel: 'qa_legacy_component_text',
} as const;

export const componentStory = {
  opening: '组件引擎原生验收已开始。',
  second: '倒计时已通过，准备进入舞台热点。',
  result: '舞台热点通过，已回到普通剧情。',
  legacy: '旧版定义可读取',
} as const;

export const componentEngineStage = {
  original: { x: .5, y: .83, scale: 1, rotation: 0, opacity: 1 },
  moved: { x: .74, opacity: .8, duration: 1.6 },
  outlet: { x: .13, y: .08, width: .72, height: .67 },
  badge: { x: .73, y: .075, width: .21, height: .12, scale: .35, label: '新到', mountId: 'qa_stage_badge_mount' },
} as const;

export const componentVariables = {
  text: 'qa_component_text_input', slider: 'qa_component_slider_value', shown: 'qa_component_shown', hidden: 'qa_component_hidden',
} as const;

export const componentEngineMetadata: ExtensionMetadata = {
  id: 'qa.component-engine', name: '组件引擎验收', version: '1.0.0', author: '验收夹具', license: '仅限隔离验收',
  description: '用于组件引擎编辑器和 Ren’Py 8.5.3 真机隔离验收。',
};
export const componentEngineSelection: ExtensionSelection = { pages: ['say'], blueprints: [], components: [componentEngineIds.countdownGraph, componentEngineIds.itemGraph, componentEngineIds.eventsGraph] };

function scriptGraph(id: string, name: string, source: string, version: 1 | 2 = 2): BlueprintGraph {
  const program = compileBehaviorScript(source, { version });
  const graph = createBlueprintGraph('function', name);
  Object.assign(graph, { id, nodes: [], links: [], script: { language: 'vns-ts' as const, version, source }, ...behaviorScriptPins(program) });
  return graph;
}

function component(graph: BlueprintGraph, definition: NonNullable<BlueprintGraph['componentDefinition']>) {
  graph.componentDefinition = definition;
  const problem = componentV2DefinitionProblem(graph) ?? behaviorScriptProblem(graph);
  if (problem) throw new Error(`组件夹具 ${graph.name} 无效：${problem}`);
  return graph;
}

const v2Mount = (id: string, graphId: string, inputs: UiScriptBehavior['inputs'], eventSources?: Record<string, string>): UiScriptBehavior => ({
  id, graphId, version: 2, definition: true, event: 'show', inputs, ...(eventSources ? { eventSources } : {}),
});

function root(project: Project, id: string, name: string, rect: Pick<UiComponent, 'x' | 'y' | 'width' | 'height'>, page = componentEngineIds.page as string, parentId?: string): UiComponent {
  const object = insertUiObject(project, page, undefined, { name, ...rect, parentId });
  object.id = id;
  return object;
}

function part(project: Project, id: string, name: string, kind: UiComponent['kind'], rect: Pick<UiComponent, 'x' | 'y' | 'width' | 'height'>, patch: Partial<UiComponent>, parent?: UiComponent, page = componentEngineIds.page as string) {
  const owner = root(project, id + '_object', name, rect, page, parent?.id);
  const member = addUiObjectComponent(project, page, owner.id, kind, { name, ...patch });
  member.id = id;
  return member;
}

const caption = (text: string, fontSize = 24): Partial<UiComponent> => ({ text, style: { fontSize, textColor: '#ffffff', align: 'center' } });
const control = (text: string, action?: UiComponent['action']): Partial<UiComponent> => ({ text, action, skin: { hideText: false }, style: { fontSize: 19, background: '#355768', hoverBackground: '#49788b', selectedBackground: '#527c89', disabledBackground: '#3f4347', textColor: '#ffffff' } });

function graphNode(graph: BlueprintGraph, type: string, properties: BlueprintNode['properties'] = {}): BlueprintNode {
  const node = blueprintNodeDefaults(type as BlueprintNode['type'], graph.nodes.length);
  Object.assign(node.properties, properties);
  graph.nodes.push(node);
  return node;
}

function wire(graph: BlueprintGraph, from: BlueprintNode, fromPin: string, to: BlueprintNode, toPin: string) {
  const problem = connectBlueprintPins(graph, from.id, fromPin, to.id, toPin);
  assert.equal(problem, undefined, `${graph.name}: ${from.type}.${fromPin} -> ${to.type}.${toPin}`);
}

export function componentEngineFixture() {
  const project = createProject('组件引擎验收 · 原创隔离工程');
  project.id = 'qa_component_engine_2026_11_29';
  project.schemaVersion = latestProjectFormat;
  project.width = 1280;
  project.height = 720;
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.ui.pages = { ...project.ui.pages, say: { layout: 'custom', showQuickMenu: false } };
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  const start = project.nodes.find(node => node.kind === 'start');
  assert.ok(start?.kind === 'start');
  const previousPassageId = passage.id;
  passage.id = componentEngineIds.mainPassage;
  if (start.next === previousPassageId) start.next = passage.id;
  passage.lines = [
    { id: componentEngineIds.openingLine, text: componentStory.opening, actions: [], textPresentation: { speed: 'instant' } },
    { id: componentEngineIds.secondLine, text: componentStory.second, actions: [], textPresentation: { speed: 'instant' } },
  ];
  part(project, 'qa_component_dialogue', '验收剧情对白', 'text', { x: .07, y: .025, width: .86, height: .075 }, { ...caption('', 27), binding: 'dialogue' });

  const imageAssets = Array.from({ length: 12 }, (_, index) => {
    const id = `qa_item_art_${String(index + 1).padStart(2, '0')}`;
    project.assets.push({ id, name: `物品格 ${index + 1} 图像`, kind: 'image', category: 'ui', path: `assets/${id}.png`, width: 8, height: 8 });
    return id;
  });
  const countdown = component(scriptGraph(componentEngineIds.countdownGraph, '验收组件 · 独立倒计时', [
    'function initialize(seconds: number, target: component, count: number): void { setState("remaining", seconds); setText(target, String(seconds)); }',
    'function tick(seconds: number, target: component, count: number): void { let previous = getStateNumber("remaining"); let next = max(0, seconds - count); if (next !== previous) { setState("remaining", next); setText(target, String(next)); if (next === 0) { emitMessage("countdown.finished", next); } } }',
  ].join('\n')), {
    version: 2,
    fields: {
      seconds: { type: 'number', description: '本实例从指定秒数开始倒数。', min: 2, max: 60, defaultValue: 4, width: 'half' },
      target: { type: 'component', description: '将可见倒计时文字写入此文本组件。', targetKind: 'text' },
      count: { type: 'number', description: '定时事件的累计触发次数；页面显示时留用默认值。', min: 0, defaultValue: 0 },
    },
    events: [
      { id: 'on_show', event: 'show', scriptFunction: 'initialize' },
      { id: 'every_second', event: 'timer', intervalSeconds: 1, scriptFunction: 'tick' },
    ],
    state: [{ id: 'remaining', name: '剩余秒数', type: 'number', initial: 0 }],
    messages: [{ name: 'countdown.finished', payloadType: 'number', description: '倒计时自然归零时发布。' }],
    capabilities: { objects: [{ fieldId: 'target', access: 'write' }], emits: ['countdown.finished'] },
  });

  const itemCell = createBlueprintGraph('function', '验收组件 · 物品格');
  Object.assign(itemCell, { id: componentEngineIds.itemGraph, description: '把独立的图像素材、稀有度及数量组合成物品格。', nodes: [], links: [] });
  itemCell.exposedInputs = [
    blueprintPin('icon', '物品图像', 'input', 'asset'), blueprintPin('quantity', '物品数量', 'input', 'number'),
    blueprintPin('image_target', '图像目标', 'input', 'component'), blueprintPin('label', '数量文字目标', 'input', 'component'),
    blueprintPin('flavor', '稀有度', 'input', 'string'),
  ];
  const itemShow = graphNode(itemCell, 'event'), itemClick = graphNode(itemCell, 'event'), itemTimer = graphNode(itemCell, 'event');
  const itemCellDefinition = {
    version: 2,
    fields: {
      icon: { type: 'asset', description: '物品格显示的图片。', assetKind: 'image', defaultValue: imageAssets[0] },
      quantity: { type: 'number', description: '显示及存入私有状态的初始数量。', min: 0, max: 999, defaultValue: 1 },
      image_target: { type: 'component', description: '由蓝图把图像字段赋值给此控件。', targetKind: 'image' },
      label: { type: 'component', description: '数量显示的文本组件。', targetKind: 'text' },
      flavor: { type: 'enum', description: '物品稀有度。', options: [{ value: 'normal', label: '普通' }, { value: 'rare', label: '稀有' }], defaultValue: 'normal' },
    },
    events: [
      { id: 'on_show', event: 'show', entryNodeId: itemShow.id },
      { id: 'on_click', event: 'click', entryNodeId: itemClick.id },
      { id: 'on_timer', event: 'timer', entryNodeId: itemTimer.id, intervalSeconds: 2 },
    ],
    state: [{ id: 'quantity', name: '当前数量', type: 'number', initial: 0 }, { id: 'ticks', name: '定时入口独立计数', type: 'number', initial: 0 }],
    messages: [{ name: 'inventory.selected', payloadType: 'number', description: '点击格子时发送物品数量。' }],
    capabilities: { objects: [{ fieldId: 'label', access: 'write' }, { fieldId: 'image_target', access: 'write' }], emits: ['inventory.selected'] },
  } as NonNullable<BlueprintGraph['componentDefinition']>;
  itemCell.componentDefinition = itemCellDefinition;
  const itemInput = (inputId: string) => graphNode(itemCell, 'getInput', { inputId });
  const iconInput = itemInput('icon'), quantityInput = itemInput('quantity'), imageInput = itemInput('image_target'), labelInput = itemInput('label');
  const writeQuantity = graphNode(itemCell, 'setComponentState', { stateId: 'quantity' });
  const writeImage = graphNode(itemCell, 'setUiProperty', { property: 'image', writeMode: 'override' });
  const formatQuantity = graphNode(itemCell, 'formatText');
  const writeLabel = graphNode(itemCell, 'setUiProperty', { property: 'text', writeMode: 'override' });
  const readQuantity = graphNode(itemCell, 'getComponentState', { stateId: 'quantity' });
  const sendQuantity = graphNode(itemCell, 'sendComponentMessage', { message: 'inventory.selected' });
  const writeTicks = graphNode(itemCell, 'setComponentState', { stateId: 'ticks' });
  synchronizeBlueprintSignatures({ ...project, blueprints: [...project.blueprints, itemCell] });
  const problem = componentV2DefinitionProblem(itemCell);
  if (problem) throw new Error(`组件夹具 ${itemCell.name} 无效：${problem}`);
  wire(itemCell, itemShow, 'exec', writeQuantity, 'exec_in');
  wire(itemCell, quantityInput, 'value', writeQuantity, 'value');
  wire(itemCell, writeQuantity, 'exec_out', writeImage, 'exec_in');
  wire(itemCell, iconInput, 'value', writeImage, 'value');
  wire(itemCell, imageInput, 'value', writeImage, 'componentId');
  wire(itemCell, writeImage, 'exec_out', writeLabel, 'exec_in');
  wire(itemCell, readQuantity, 'value', formatQuantity, 'value');
  wire(itemCell, formatQuantity, 'text', writeLabel, 'value');
  wire(itemCell, labelInput, 'value', writeLabel, 'componentId');
  wire(itemCell, itemClick, 'exec', sendQuantity, 'exec_in');
  wire(itemCell, readQuantity, 'value', sendQuantity, 'value');
  wire(itemCell, itemTimer, 'exec', writeTicks, 'exec_in');
  wire(itemCell, itemTimer, 'count', writeTicks, 'value');

  const eventMatrix = component(scriptGraph(componentEngineIds.eventsGraph, '验收组件 · 多事件来源与多入口', [
    'function onShow(target: component, timer_target: component, numeric_value: number, text_value: string, message_value: number, shown: string, hidden: string): void { setText(target, "show:页面显示"); setText(timer_target, "timer:0"); setVariable("shown", getVariableNumber("shown") + 1); }',
    'function onHide(target: component, hidden: string): void { setText(target, "hide:页面关闭"); setVariable("hidden", getVariableNumber("hidden") + 1); }',
    'function onClick(target: component): void { setText(target, "click:按钮点击"); }',
    'function onValue(numeric_value: number, target: component): void { setText(target, "value:" + String(numeric_value)); }',
    'function onText(text_value: string, target: component): void { setText(target, "text:" + text_value); }',
    'function onTimer(timer_target: component): void { setText(timer_target, "timer:" + String(getStateNumber("timer_ticks") + 1)); setState("timer_ticks", getStateNumber("timer_ticks") + 1); }',
    'function onMessage(message_value: number, target: component): void { setText(target, "message:" + String(message_value)); }',
  ].join('\n')), {
    version: 2,
    fields: {
      target: { type: 'component', description: '多事件到达时写入不同文本。', targetKind: 'text' },
      timer_target: { type: 'component', description: '显示独立定时事件次数。', targetKind: 'text' },
      numeric_value: { type: 'number', description: '数字变化事件载荷。', defaultValue: 0 },
      text_value: { type: 'string', description: '文字提交事件载荷。', defaultValue: '' },
      message_value: { type: 'number', description: '组件消息事件载荷。', defaultValue: 0 },
      shown: { type: 'variable', description: '单独记录页面显示次数。', variableType: 'number', access: 'readWrite' },
      hidden: { type: 'variable', description: '单独记录页面关闭次数。', variableType: 'number', access: 'readWrite' },
    },
    events: [
      { id: 'on_show', event: 'show', scriptFunction: 'onShow' },
      { id: 'on_hide', event: 'hide', scriptFunction: 'onHide' },
      { id: 'on_click', event: 'click', scriptFunction: 'onClick' },
      { id: 'on_value', event: 'valueChanged', scriptFunction: 'onValue' },
      { id: 'on_text', event: 'textCommitted', scriptFunction: 'onText' },
      { id: 'on_timer', event: 'timer', intervalSeconds: 1, scriptFunction: 'onTimer' },
      { id: 'on_message', event: 'message', message: 'inventory.selected', scriptFunction: 'onMessage' },
    ],
    state: [{ id: 'timer_ticks', name: '定时次数', type: 'number', initial: 0 }],
    messages: [{ name: 'inventory.selected', payloadType: 'number' }],
    capabilities: { objects: [{ fieldId: 'target', access: 'write' }, { fieldId: 'timer_target', access: 'write' }], variables: [{ fieldId: 'shown', access: 'readWrite' }, { fieldId: 'hidden', access: 'readWrite' }], receives: ['inventory.selected'] },
  });

  project.blueprints.push(countdown, eventMatrix, itemCell);
  const shortRoot = root(project, componentEngineIds.shortCountdown, '短倒计时组件实例 · 4 秒', { x: .12, y: .13, width: .32, height: .16 });
  const longRoot = root(project, componentEngineIds.longCountdown, '长倒计时组件实例 · 7 秒', { x: .56, y: .13, width: .32, height: .16 });
  part(project, 'qa_countdown_short_caption', '短计时标题', 'text', { x: 0, y: 0, width: 1, height: .38 }, caption('短倒计时 · 4 秒'), shortRoot);
  part(project, 'qa_countdown_long_caption', '长计时标题', 'text', { x: 0, y: 0, width: 1, height: .38 }, caption('长倒计时 · 7 秒'), longRoot);
  const shortLabel = part(project, 'qa_countdown_short_label', '短倒计时数值', 'text', { x: 0, y: .38, width: 1, height: .62 }, caption('未开始', 34), shortRoot);
  const longLabel = part(project, 'qa_countdown_long_label', '长倒计时数值', 'text', { x: 0, y: .38, width: 1, height: .62 }, caption('未开始', 34), longRoot);
  shortRoot.scriptBehaviors = [v2Mount('qa_short_timer_mount', countdown.id, {
    seconds: { source: 'constant', value: 4 }, target: { source: 'component', componentId: shortLabel.id }, count: { source: 'count' },
  })];
  longRoot.scriptBehaviors = [v2Mount('qa_long_timer_mount', countdown.id, {
    seconds: { source: 'constant', value: 7 }, target: { source: 'component', componentId: longLabel.id }, count: { source: 'count' },
  })];
  const continueButton = part(project, componentEngineIds.continueButton, '倒计时结束后继续', 'button', { x: .31, y: .335, width: .38, height: .075 }, control('倒计时完成后继续', 'advanceDialogue'));
  continueButton.disabled = true;

  project.variables.push(
    { id: componentVariables.text, name: '验收 · 组件文本输入', type: 'string', initial: '', persistent: false },
    { id: componentVariables.slider, name: '验收 · 数字变化参数', type: 'number', initial: 0, persistent: false, setting: { min: 0, max: 100, step: 1 } },
    { id: componentVariables.shown, name: '验收 · 页面显示次数', type: 'number', initial: 0, persistent: false },
    { id: componentVariables.hidden, name: '验收 · 页面关闭次数', type: 'number', initial: 0, persistent: false },
  );
  const eventRoot = root(project, 'qa_multi_event_host', '多事件组件实例', { x: .09, y: .47, width: .82, height: .17 });
  const eventLabel = part(project, 'qa_multi_event_label', '多事件观测文字', 'text', { x: 0, y: .02, width: .7, height: .42 }, caption('等待事件'), eventRoot);
  const eventTimerLabel = part(project, 'qa_multi_event_timer_label', '定时事件观测文字', 'text', { x: .70, y: .02, width: .29, height: .42 }, caption('等待定时', 19), eventRoot);
  const eventButton = part(project, 'qa_multi_event_button', '触发组件点击事件', 'button', { x: .025, y: .52, width: .22, height: .42 }, control('触发点击'), eventRoot);
  const eventSlider = part(project, 'qa_multi_event_slider', '触发数值变化事件', 'preference', { x: .29, y: .52, width: .24, height: .42 }, { text: '', parameterId: componentVariables.slider }, eventRoot);
  const eventTextInput = part(project, 'qa_multi_event_text_input', '触发文字提交事件', 'preference', { x: .57, y: .52, width: .38, height: .42 }, { text: '', parameterId: componentVariables.text, input: { placeholder: '输入并按 Enter', maxLength: 80 } }, eventRoot);
  eventRoot.scriptBehaviors = [v2Mount('qa_multi_event_mount', eventMatrix.id, {
    target: { source: 'component', componentId: eventLabel.id },
    shown: { source: 'variable', variableId: componentVariables.shown, access: 'readWrite' }, hidden: { source: 'variable', variableId: componentVariables.hidden, access: 'readWrite' },
    timer_target: { source: 'component', componentId: eventTimerLabel.id },
    numeric_value: { source: 'value' }, text_value: { source: 'value' }, message_value: { source: 'message' },
  }, { on_click: eventButton.id, on_value: eventSlider.id, on_text: eventTextInput.id })];

  const inventoryRoots = componentEngineIds.itemSlots.map((id, index) => {
    const x = .06 + index % 6 * .15, y = .70 + Math.floor(index / 6) * .14;
    const owner = root(project, id, `物品格 ${index + 1}`, { x, y, width: .13, height: .12 });
    const art = part(project, `${id}_image`, `物品格 ${index + 1} 图像`, 'image', { x: .04, y: .04, width: .48, height: .58 }, { text: '', assetId: undefined }, owner);
    delete art.assetId;
    const quantity = part(project, `${id}_quantity`, `物品格 ${index + 1} 数量`, 'text', { x: .55, y: .16, width: .4, height: .39 }, caption('0', 21), owner);
    const trigger = part(project, `${id}_click`, `选择物品格 ${index + 1}`, 'button', { x: .05, y: .66, width: .9, height: .33 }, control(`选择 ${index + 1}`), owner);
    if (index === 0) {
      for (const [host, mountId, label] of [
        [art, 'qa_builtin_badge_image_mount', 'IMAGE'],
        [quantity, 'qa_builtin_badge_text_mount', 'TEXT'],
        [trigger, 'qa_builtin_badge_button_mount', 'BUTTON'],
      ] as const) {
        const mount = createUiBuiltinMount(uiBuiltinCornerBadge, mountId);
        mount.builtin.fields = { asset: imageAssets[1], label, position: 'topRight', scale: .35 };
        host.scriptBehaviors = [...(host.scriptBehaviors ?? []), mount];
      }
    }
    owner.scriptBehaviors = [v2Mount(`${id}_mount`, itemCell.id, {
      icon: { source: 'asset', assetId: imageAssets[index] }, quantity: { source: 'constant', value: index + 1 },
      image_target: { source: 'component', componentId: art.id }, label: { source: 'component', componentId: quantity.id },
      flavor: { source: 'constant', value: index % 4 === 0 ? 'rare' : 'normal' },
    }, { on_click: trigger.id })];
    return { owner, art, quantity, trigger, assetId: imageAssets[index], count: index + 1 };
  });

  const messageGraph = createBlueprintGraph('ui', '页面收到完成消息 · 解锁继续按钮');
  messageGraph.id = componentEngineIds.messageGraph;
  messageGraph.uiPageId = componentEngineIds.page;
  messageGraph.uiInstanceId = 'base';
  messageGraph.nodes = [];
  const shortFinish = graphNode(messageGraph, 'eventComponentMessage', { pageId: componentEngineIds.page, message: 'countdown.finished' });
  const unlock = graphNode(messageGraph, 'setUiProperty', { property: 'enabled', value: true, writeMode: 'override' });
  wire(messageGraph, shortFinish, 'exec', unlock, 'exec_in');
  const targetInput = unlock.pins.find(pin => pin.id === 'componentId');
  assert.ok(targetInput);
  targetInput.defaultValue = componentEngineIds.continueButton;
  project.blueprints.push(messageGraph);

  const legacyGraph = scriptGraph(componentEngineIds.oldProjectGraph, '旧版组件契约 · 原行为继续可读', `function old(text: component): void { setText(text, ${JSON.stringify(componentStory.legacy)}); }`, 1);
  legacyGraph.componentDefinition = { version: 1, targets: { text: 'text' } };
  const legacyOwner = root(project, 'qa_legacy_component_host', '旧版组件挂载 · 兼容边界', { x: .05, y: .425, width: .4, height: .038 });
  const legacyText = part(project, componentEngineIds.legacyLabel, '旧版组件文字', 'text', { x: 0, y: 0, width: 1, height: 1 }, caption('legacy', 17), legacyOwner);
  legacyOwner.scriptBehaviors = [{ id: 'qa_legacy_component_mount', graphId: legacyGraph.id, definition: true, event: 'show', inputs: { text: { source: 'component', componentId: legacyText.id } } }];
  project.blueprints.push(legacyGraph);
  const oldFormat = structuredClone(project);
  oldFormat.schemaVersion = 22;
  oldFormat.blueprints = [structuredClone(legacyGraph)];
  const oldUiIds = new Set([legacyOwner.id, legacyText.id, legacyText.objectId, 'qa_component_dialogue', 'qa_component_dialogue_object']);
  oldFormat.ui.components = oldFormat.ui.components.filter(item => oldUiIds.has(item.id));
  oldFormat.variables = [];
  oldFormat.assets = [];

  const shortMount = shortRoot.scriptBehaviors![0];
  const longMount = longRoot.scriptBehaviors![0];
  assert.deepEqual(componentFieldValueProblem({ type: 'asset' }, imageAssets[0]), undefined);
  assert.equal(componentV2DefinitionProblem(countdown), undefined);
  assert.equal(componentV2DefinitionProblem(itemCell), undefined);
  assert.equal(componentV2ProjectFormat, 23);

  const stagePageId = componentEngineIds.stagePage;
  const stageActor = { kind: 'actor' as const, characterId: 'qa_stage_character', instanceId: 'qa_stage_actor' };
  const stageSettings = componentEngineStage;
  const stageGraph = component(scriptGraph('qa_stage_hotspot_component', '舞台组件 · 热区触发消息', 'function clicked(): void { emitMessage("stage.hotspot.clicked", true); }'), {
    version: 2, events: [{ id: 'hotspot_click', event: 'click', scriptFunction: 'clicked' }],
    messages: [{ name: 'stage.hotspot.clicked', payloadType: 'boolean' }], capabilities: { emits: ['stage.hotspot.clicked'] },
  });
  const stageInit = createBlueprintGraph('minigame', '舞台热点小游戏初始化');
  stageInit.id = 'qa_stage_component_flow';
  project.ui.customPages.push({ id: stagePageId, name: '舞台热点组件验收', modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, components: [] });
  const stageOutletRoot = root(project, 'qa_stage_outlet_object', '缩放舞台出口', stageSettings.outlet, stagePageId);
  const stageOutlet = addUiObjectStageDisplay(project, stagePageId, stageOutletRoot.id);
  stageOutlet.id = componentEngineIds.stageOutlet;
  stageOutletRoot.controller = { version: 1, routes: [{ kind: 'stageDisplay', targetId: stageOutlet.id }] };
  part(project, 'qa_stage_prompt', '舞台操作提示', 'text', { x: .12, y: .08, width: .76, height: .09 }, caption('点按角色触发舞台组件热区。'), undefined, stagePageId);
  const stageStatus = part(project, 'qa_stage_status', '舞台接收消息状态', 'text', { x: .22, y: .2, width: .56, height: .09 }, caption('没有收到热区消息'), undefined, stagePageId);
  const stagePosition = part(project, 'qa_stage_position', '显示蓝图读到的舞台属性', 'text', { x: .11, y: .3, width: .78, height: .06 }, caption('待读舞台位置', 22), undefined, stagePageId);
  const stageMove = part(project, 'qa_stage_move', '写入透明度并动画移动角色', 'button', { x: .15, y: .38, width: .32, height: .065 }, control('动画移动角色'), undefined, stagePageId);
  const stageRead = part(project, 'qa_stage_read', '读取角色当前舞台位置', 'button', { x: .53, y: .38, width: .32, height: .065 }, control('读取角色位置'), undefined, stagePageId);
  const stageCamera = part(project, 'qa_stage_camera', '移动镜头并重投影热区', 'button', { x: .34, y: .49, width: .32, height: .065 }, control('移动镜头测试热区'), undefined, stagePageId);
  const stageBadge = part(project, 'qa_stage_badge', '内置图标角标样例', 'image', stageSettings.badge, { text: '', assetId: imageAssets[0] }, undefined, stagePageId);
  const badge = createUiBuiltinMount(uiBuiltinCornerBadge, stageSettings.badge.mountId);
  badge.builtin.fields = { asset: imageAssets[1], label: stageSettings.badge.label, position: 'bottomLeft', scale: stageSettings.badge.scale };
  stageBadge.scriptBehaviors = [badge];
  const stageSuccess = part(project, componentEngineIds.stageSuccess, '舞台成功返回', 'button', { x: .33, y: .9, width: .34, height: .075 }, { ...control('完成小游戏', 'minigameSuccess'), disabled: true }, undefined, stagePageId);
  const stageMessageGraph = createBlueprintGraph('ui', '舞台组件热区消息接收');
  stageMessageGraph.id = 'qa_stage_hotspot_message'; stageMessageGraph.uiPageId = stagePageId; stageMessageGraph.nodes = [];
  const stageMessage = graphNode(stageMessageGraph, 'eventComponentMessage', { pageId: stagePageId, message: 'stage.hotspot.clicked' });
  const stageSet = graphNode(stageMessageGraph, 'setMinigameValue', { key: 'stage_hotspot_clicked', value: true });
  const stageLabel = graphNode(stageMessageGraph, 'setUiProperty', { componentId: stageStatus.id, property: 'text', value: '收到热区消息', writeMode: 'override' });
  const stageUnlock = graphNode(stageMessageGraph, 'setUiProperty', { componentId: stageSuccess.id, property: 'enabled', value: true, writeMode: 'override' });
  const stageIdentity = graphNode(stageMessageGraph, 'getStageObject', { stageObjectId: stageObjectId(stageActor) });
  const readPosition = graphNode(stageMessageGraph, 'eventClick', { pageId: stagePageId, componentId: stageRead.id });
  const readStageX = graphNode(stageMessageGraph, 'getStageObjectProperty', { property: 'x' });
  const showStageX = graphNode(stageMessageGraph, 'formatText', { format: '舞台横向位置: {value}' });
  const setPositionText = graphNode(stageMessageGraph, 'setUiProperty', { componentId: stagePosition.id, property: 'text', writeMode: 'override' });
  const moveStageObject = graphNode(stageMessageGraph, 'eventClick', { pageId: stagePageId, componentId: stageMove.id });
  const setStageOpacity = graphNode(stageMessageGraph, 'setStageObjectProperty', { property: 'opacity', value: stageSettings.moved.opacity });
  const animateStageX = graphNode(stageMessageGraph, 'animateStageObject', { property: 'x', value: stageSettings.moved.x, duration: stageSettings.moved.duration, easing: 'linear' });
  const moveCamera = graphNode(stageMessageGraph, 'eventClick', { pageId: stagePageId, componentId: stageCamera.id });
  const cameraTransform = graphNode(stageMessageGraph, 'camera', { x: .05, y: 0, zoom: 1, rotation: 0, duration: 1.6, easing: 'linear', wait: true });
  const restoreCamera = graphNode(stageMessageGraph, 'camera', { x: 0, y: 0, zoom: 1, rotation: 0, duration: .25, easing: 'linear', wait: true });
  project.blueprints.push(stageInit, stageGraph, stageMessageGraph);
  synchronizeBlueprintSignatures(project);
  wire(stageMessageGraph, stageMessage, 'exec', stageSet, 'exec_in');
  wire(stageMessageGraph, stageMessage, 'value', stageSet, 'value');
  wire(stageMessageGraph, stageSet, 'exec_out', stageLabel, 'exec_in');
  wire(stageMessageGraph, stageLabel, 'exec_out', stageUnlock, 'exec_in');
  wire(stageMessageGraph, readPosition, 'exec', setPositionText, 'exec_in');
  wire(stageMessageGraph, stageIdentity, 'object', readStageX, 'object');
  wire(stageMessageGraph, readStageX, 'value', showStageX, 'value');
  wire(stageMessageGraph, showStageX, 'text', setPositionText, 'value');
  wire(stageMessageGraph, moveStageObject, 'exec', setStageOpacity, 'exec_in');
  wire(stageMessageGraph, stageIdentity, 'object', setStageOpacity, 'object');
  wire(stageMessageGraph, setStageOpacity, 'exec_out', animateStageX, 'exec_in');
  wire(stageMessageGraph, stageIdentity, 'object', animateStageX, 'object');
  wire(stageMessageGraph, moveCamera, 'exec', cameraTransform, 'exec_in');
  wire(stageMessageGraph, stageUnlock, 'exec_out', restoreCamera, 'exec_in');
  const art = componentEngineIds.stagePortrait;
  project.assets.push({ id: art, name: '舞台可见热区轮廓', kind: 'image', category: 'portrait', path: `assets/${art}.png`, width: 360, height: 360 });
  project.characters.push({ id: 'qa_stage_character', name: '舞台热区验收角色', color: '#c8d9ea', expressions: [{ id: 'neutral', name: '默认表情', assetId: art }], defaultExpressionId: 'neutral' });
  passage.lines[1].actions.push({ ...stageSettings.original, kind: 'show', characterId: stageActor.characterId, expressionId: 'neutral', instanceId: stageActor.instanceId, layer: 10, transition: 'none' });
  const minigame = {
    id: componentEngineIds.stageMinigame, name: '舞台组件热点试点', mode: 'blueprint' as const,
    blueprintId: stageInit.id, uiPageId: stagePageId,
    stageObjects: [{ target: stageActor, hotspot: { x: -.105, y: -.42, width: .21, height: .38 }, components: [v2Mount('qa_stage_component_mount', stageGraph.id, {})] }],
  };
  project.minigames.push(minigame);
  const stageNode = newNode('minigame', passage.sceneId);
  assert.equal(stageNode.kind, 'minigame');
  const stageResult = newNode('passage', passage.sceneId);
  assert.equal(stageResult.kind, 'passage');
  stageResult.id = componentEngineIds.stageResult;
  stageResult.name = '舞台热点成功出口';
  stageResult.lines = [{ id: 'qa_stage_result_line', text: componentStory.result, actions: [], textPresentation: { speed: 'instant' } }];
  stageResult.next = passage.next;
  Object.assign(stageNode, { id: componentEngineIds.stageNode, name: '舞台热点组件验收入口', template: 'custom', title: '舞台热点组件验收', prompt: '点击角色可见范围', minigameId: minigame.id, success: stageResult.id, failure: stageResult.next });
  passage.next = stageNode.id;
  project.nodes.push(stageNode, stageResult);
  synchronizeBlueprintSignatures(project);
  for (const graph of [countdown, itemCell, eventMatrix, stageGraph]) {
    const problem = componentV2DefinitionProblem(graph) ?? behaviorScriptProblem(graph);
    if (problem) throw new Error(`${graph.name} 脚本／组件接口校验失败：${problem}`);
  }
  projectSchema.parse(project);
  projectSchema.parse(oldFormat);
  return {
    project, oldFormat, graphs: { countdown, itemCell, eventMatrix, messageGraph, legacyGraph },
    page: componentEngineIds.page, shortRoot, longRoot, shortLabel, longLabel, continueButton, eventRoot, eventLabel, eventTimerLabel, eventButton, eventSlider, eventTextInput,
    inventoryRoots, imageAssets, shortMount, longMount, oldFormatGraphId: legacyGraph.id,
    minigame, stageObjectId: stageObjectId(stageActor), stageActor, stageOutletRoot, stageOutlet, stageStatus, stageSuccess, stageMove, stageRead, stageCamera, stagePosition, stageBadge,
  };
}

export type ComponentEngineFixture = ReturnType<typeof componentEngineFixture>;

export function readOnlyComponentProbe(outputDirectory: string) {
  const output = outputDirectory.replaceAll('\\', '/');
  return `init 100 python:
    import json as qa_component_json
    import os as qa_component_os
    import time as qa_component_clock
    def qa_component_records(host_id=None):
        return [record for record in globals().get("vn_component_instances", {}).values() if record.get("task", {}).get("page") == "ui:say" and (host_id is None or record.get("host") == host_id)]
    def qa_component_record(host_id):
        rows = qa_component_records(host_id)
        if len(rows) != 1: raise AssertionError((host_id, "expected one mounted instance", len(rows)))
        return rows[0]
    def qa_component_state(host_id, name="remaining"):
        return qa_component_record(host_id)["state"][name]
    def qa_component_image_asset(component_id):
        return vn_ui_get(component_id, "image")
    def qa_component_trace(name, **values):
        directory = ${JSON.stringify(output)}
        qa_component_os.makedirs(directory, exist_ok=True)
        with open(qa_component_os.path.join(directory, name + ".json"), "w", encoding="utf-8") as file:
            qa_component_json.dump(dict(name=name, values=values), file, ensure_ascii=False, indent=2)
`;
}

export async function writeComponentEngineAssets(project: Project, directory: string) {
  for (const asset of project.assets.filter(item => item.id.startsWith('qa_item_art_') || item.id === componentEngineIds.stagePortrait)) {
    const image = new PNG({ width: asset.width!, height: asset.height! });
    if (asset.id === componentEngineIds.stagePortrait) {
      for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
        if (x < 6 || x >= 354 || y < 6 || y >= 354) continue;
        const index = (y * image.width + x) * 4;
        const trim = y < 26 || y > 333 || x < 26 || x > 333;
        const accent = (x - 180) ** 2 + (y - 164) ** 2 < 91 ** 2;
        image.data.set(trim ? [28, 46, 65, 255] : accent ? [255, 211, 99, 255] : [72, 166, 190, 255], index);
      }
    } else {
      const seed = Number(asset.id.slice(-2));
      for (let index = 0; index < image.data.length; index += 4) {
        const color = componentEngineItemColor(seed);
        image.data.set([...color, 255], index);
      }
    }
    const target = path.join(directory, asset.path);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, PNG.sync.write(image));
  }
}

export const componentEngineItemColor = (seed: number) => [40 + seed * 13 % 190, 60 + seed * 29 % 175, 80 + seed * 41 % 160] as const;
