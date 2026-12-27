import assert from 'node:assert/strict';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { compileBehaviorScript, behaviorScriptPins } from '../../src/core/behavior-script';
import type { BlueprintGraph, BlueprintNode, CustomUiPage, Project, UiComponent } from '../../src/core/model';
import { insertUiObjectRecipe } from '../../src/core/ui-object-recipes';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';
import { addUiAudioSource } from '../../src/core/ui-audio-source';
import { uiPageOpeningPresets } from '../../src/core/ui-page-opening';

export const activityAudio = 'qa_activity_audio';
export const activitySurface = '#b96d35';
export const activityBackground = '#182738';

export function activityTone() {
  const rate = 8000, samples = rate * 4, audio = Buffer.alloc(44 + samples * 2);
  audio.write('RIFF'); audio.writeUInt32LE(audio.length - 8, 4); audio.write('WAVEfmt ', 8); audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22); audio.writeUInt32LE(rate, 24); audio.writeUInt32LE(rate * 2, 28);
  audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34); audio.write('data', 36); audio.writeUInt32LE(samples * 2, 40);
  for (let sample = 0; sample < samples; sample++) audio.writeInt16LE(Math.round(Math.sin(sample * Math.PI * 2 * 220 / rate) * 256), 44 + sample * 2);
  return audio;
}

export function addActivityFixture(project: Project) {
  const page: CustomUiPage = { id: 'qa_activity', name: '站房设备台', modal: true, background: activityBackground, opening: { ...uiPageOpeningPresets.page.value }, components: [] };
  project.ui.customPages.push(page);
  project.assets.push({ id: activityAudio, name: '站房提示音', kind: 'audio', path: 'assets/activity.wav' });
  project.variables.push({ id: 'qa_root_active', name: '站房设备启用', type: 'boolean', persistent: false, initial: true });
  for (const variableId of ['qa_live_hits', 'qa_child_hits', 'qa_controller_calls', 'qa_disabled_calls', 'qa_delayed_started', 'qa_delayed_done']) {
    project.variables.push({ id: variableId, name: variableId, type: 'number', persistent: false, initial: 0 });
  }
  const makeGraph = (name: string) => { const graph = createBlueprintGraph('function', name); project.blueprints.push(graph); return graph; };
  const append = (graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties']) => {
    const node = blueprintNodeDefaults(type, graph.nodes.length); Object.assign(node.properties, properties); graph.nodes.push(node); return node;
  };
  const connect = (graph: BlueprintGraph, previous: BlueprintNode, output: string, next: BlueprintNode, input = 'exec_in') => {
    synchronizeBlueprintSignatures(project); assert.equal(connectBlueprintPins(graph, previous.id, output, next.id, input), undefined, `${graph.name}: ${previous.type}.${output} → ${next.type}.${input}`);
  };
  const increment = (graph: BlueprintGraph, variableId: string, previous = graph.nodes[0]) => {
    const field: BlueprintNode['properties'] = graph.componentDefinition ? { fieldId: variableId } : { variableId };
    const read = append(graph, graph.componentDefinition ? 'getComponentVariable' : 'getVariable', field);
    const add = append(graph, 'math', { b: 1 }), write = append(graph, graph.componentDefinition ? 'setComponentVariable' : 'setVariable', field);
    connect(graph, read, 'value', add, 'a'); connect(graph, add, 'result', write, 'value'); connect(graph, previous, previous.type === 'event' ? 'exec' : 'exec_out', write); return write;
  };
  const counter = (name: string, id: string) => { const graph = makeGraph(name); increment(graph, id); return graph; };
  const command = (name: string, type: BlueprintNode['type'], properties: BlueprintNode['properties']) => {
    const graph = makeGraph(name); connect(graph, graph.nodes[0], 'exec', append(graph, type, properties)); return graph;
  };
  const makeButton = (name: string, x: number, y: number, graph?: BlueprintGraph) => {
    const root = insertUiObjectRecipe(project, page.id, 'button', { name, text: name, x, y, width: .205, height: .078, action: graph ? 'blueprint' : undefined, blueprintId: graph?.id });
    const click = page.components.find(component => component.objectId === root.id && component.kind === 'button')!;
    if (!graph) { delete click.action; delete click.blueprintId; }
    return click;
  };
  const root = insertUiObject(project, page.id, undefined, { name: '站台设备', x: .08, y: .19, width: .36, height: .34 });
  root.propertyControls = { active: { mode: 'sync', parameterId: 'qa_root_active' } };
  const image = addUiObjectComponent(project, page.id, root.id, 'image', { name: '图像', imageMode: 'color', style: { background: activitySurface } });
  const text = addUiObjectComponent(project, page.id, root.id, 'text', { name: '文字', text: '站台开门', style: { fontSize: 27, textColor: '#d8ffbd', align: 'center', textBox: 'caption' } });
  const click = addUiObjectComponent(project, page.id, root.id, 'button', { name: '点击交互', action: 'blueprint', blueprintId: counter('设备计次', 'qa_live_hits').id });
  const child = insertUiObjectRecipe(project, page.id, 'button', { parentId: root.id, name: '验票器', text: '验票器', x: .54, y: .64, width: .4, height: .27, layer: 2,
    action: 'blueprint', blueprintId: counter('子设备计次', 'qa_child_hits').id });
  const childClick = page.components.find(component => component.objectId === child.id && component.kind === 'button')!;
  const music = addUiAudioSource(project, page.id, root.id);
  Object.assign(music.audioSource!, { assetId: activityAudio, mixer: 'music', autoplay: true, fadeIn: 0, fadeOut: 0, loop: true, volume: .3 });
  const source = makeButton('外部控制', .52, .08), disabledSource = makeButton('备用控制', .76, .08);
  const idleOwner = insertUiObject(project, page.id, undefined, { name: '备用逻辑', x: .44, y: .92, width: .02, height: .02 });
  root.controller = { version: 1, routes: [{ kind: 'action', action: 'blueprint', blueprintId: counter('控制器记录', 'qa_controller_calls').id, targetId: source.id }] };
  idleOwner.controller = { version: 1, enabled: false, routes: [{ kind: 'action', action: 'blueprint', blueprintId: counter('备用控制器记录', 'qa_disabled_calls').id, targetId: disabledSource.id }] };
  const delayedSource = makeButton('启动延时任务', .52, .21);
  const probe = (label: string, top: number): UiComponent => {
    const owner = insertUiObject(project, page.id, undefined, { name: label, x: .08, y: top, width: .39, height: .075 });
    return addUiObjectComponent(project, page.id, owner.id, 'text', { name: label, text: label, style: { fontSize: 19 } });
  };
  const liveProbe = probe('设备日志', .6), inactiveProbe = probe('停用日志', .7), spareProbe = probe('备用日志', .8);
  const script = makeGraph('记录一次触发'), body = 'function record(target: component): void { setText(target, getText(target) + "!"); }';
  Object.assign(script, behaviorScriptPins(compileBehaviorScript(body, { version: 2 })), {
    nodes: [], links: [], script: { language: 'vns-ts', version: 2, source: body },
    componentDefinition: {
      version: 2, fields: { target: { type: 'component', targetKind: 'text' } },
      events: [{ id: 'record', event: 'click', scriptFunction: 'record' }], capabilities: { objects: [{ fieldId: 'target', access: 'write' }] },
    },
  });
  const instance = (id: string, name: string, sourceId: string, probeId: string) => ({ version: 2 as const, id, name, definition: true as const, event: 'show' as const, graphId: script.id, eventSources: { record: sourceId }, inputs: { target: { source: 'component' as const, componentId: probeId } } });
  const liveScript = instance('qa_live_script', '设备日志脚本', source.id, liveProbe.id), disabledScript = { ...instance('qa_disabled_script', '停用日志脚本', source.id, inactiveProbe.id), enabled: false };
  const delayGraph = makeGraph('延时验票');
  const countField = { type: 'variable', variableType: 'number', access: 'readWrite' } as const;
  delayGraph.exposedInputs = [blueprintPin('started', '开始次数', 'input', 'string'), blueprintPin('done', '完成次数', 'input', 'string')];
  delayGraph.componentDefinition = {
    version: 2, fields: { started: countField, done: countField },
    events: [{ id: 'verify', event: 'click', entryNodeId: delayGraph.nodes[0].id }],
    capabilities: { variables: [{ fieldId: 'started', access: 'readWrite' }, { fieldId: 'done', access: 'readWrite' }] },
  };
  const begin = increment(delayGraph, 'started'), delay = append(delayGraph, 'delay', { seconds: 2 });
  connect(delayGraph, begin, 'exec_out', delay); increment(delayGraph, 'done', delay);
  root.scriptBehaviors = [liveScript, disabledScript, {
    version: 2, id: 'qa_delayed_script', name: '延时验票', definition: true, event: 'show', graphId: delayGraph.id, eventSources: { verify: delayedSource.id },
    inputs: {
      started: { source: 'variable', variableId: 'qa_delayed_started', access: 'readWrite' },
      done: { source: 'variable', variableId: 'qa_delayed_done', access: 'readWrite' },
    },
  }];
  idleOwner.scriptBehaviors = [instance('qa_spare_script', '备用日志脚本', disabledSource.id, spareProbe.id)];
  const makeControl = (name: string, x: number, y: number, id: string, property: string, value: boolean, writeMode = 'override') => makeButton(name, x, y, command(name, 'setUiProperty', { componentId: id, property, value, writeMode }));
  const imageOff = makeControl('停用图像', .52, .35, image.id, 'active', false), imageOn = makeControl('启用图像', .76, .35, image.id, 'active', true);
  const hide = makeControl('隐藏设备', .52, .48, root.id, 'visible', false), show = makeControl('显示设备', .76, .48, root.id, 'visible', true);
  const deactivate = makeControl('停用并同步', .52, .61, root.id, 'active', false, 'source');
  const activate = makeButton('打开设备参数', .76, .61, command('打开设备参数', 'setVariable', { variableId: 'qa_root_active', value: true }));
  const noInput = makeControl('暂停玩家操作', .52, .74, click.id, 'enabled', false), allowInput = makeControl('允许玩家操作', .76, .74, click.id, 'enabled', true);
  const clickOff = makeControl('停用点击组件', .52, .86, click.id, 'active', false), clickOn = makeControl('启用点击组件', .76, .86, click.id, 'active', true);
  const call = command('前往站房设备台', 'showUiPage', { pageId: page.id, wait: true });
  const portalRoot = insertUiObjectRecipe(project, 'ui:say', 'button', { name: '进入站房', text: '进入站房', action: 'blueprint', blueprintId: call.id, x: .74, y: .38, width: .2, height: .085, layer: 20 });
  const portal = project.ui.components.find(component => component.objectId === portalRoot.id && component.kind === 'button')!;
  return { page, root, image, text, click, child, childClick, music, liveScript, disabledScript, idleOwner, liveProbe, inactiveProbe, spareProbe, source, disabledSource, delayedSource, imageOff, imageOn, hide, show, deactivate, activate, noInput, allowInput, clickOff, clickOn, portal };
}

export type ActivityFixture = ReturnType<typeof addActivityFixture>;
