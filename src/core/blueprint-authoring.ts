import { cloneData } from "./project-mutation";
import { graphResourceKey, projectGraphs } from './project-resources';
import { createBlueprintInputReader, placeInputReader } from './blueprint-input-reader';
import { applyAudioClipInputs, audioClipFields, syncAudioClipPins, patchAudioClipNode } from './audio-clip';
import { maxBlueprintInputs, actionSchema, effectiveCharacter, makeId, type BlueprintGraph, type BlueprintNode, type BlueprintPin, type Project, type StageAction, type BlueprintValue, type VariableValue } from './model';
import { blueprintInputValue, blueprintNodeDefaults, blueprintPin, callablePins, connectBlueprintPins, createBlueprintGraph, defaultBlueprintValue } from './blueprint';
import { createContentFolder, folderTrail, moveContent } from './content-browser';
import { readPerformanceSnapshot, readTextObjectEvent, textCommandAction } from './text-script';
import { scanTextComments } from './text-comments';
import { boundInputsMessage, hasBoundBlueprintInputs } from './blueprint-input-bindings';
import { boundResultsMessage, hasBlueprintResults } from './blueprint-result-uses';
import { expandObjectEvent, isObjectEventAction } from './object-event-actions';
import { applyVisualInputs, syncVisualPins, visualInputFields, updateVisualNodeObject } from './visual-object';

export { availablePerformanceBlueprints, installPerformanceBlueprint } from './builtin-performances';
export interface PerformanceInput { nodeId: string; pinId: string; name: string; defaultValue: BlueprintValue; dataType: BlueprintPin['dataType'] }

export function performanceFromText(project: Project, source: string, selectedSourceLines?: ReadonlySet<number>): StageAction[] {
  const actions: StageAction[] = [];
  const comments = scanTextComments(source);
  if (comments.unterminated !== undefined) {
    const start = source.slice(0, comments.unterminated).split(/\r\n?|\n/).length;
    if (!selectedSourceLines || [...selectedSourceLines].some(line => line >= start)) throw new Error('块注释尚未结束，请添加 */。');
  }
  let owner: StageAction | undefined;
  for (const [index, row] of comments.masked.split(/\r\n?|\n/).entries()) {
    const selected = !selectedSourceLines || selectedSourceLines.has(index + 1);
    if (!selected && !selectedSourceLines?.has(index)) continue;
    const line = row.trim();
    if (/^[@／/]\s*传入参数(?:\s*[:：]|\s+[^:：]*[=＝]|$)/.test(line)) throw new Error(boundInputsMessage);
    if (/^[@／/]\s*接收结果(?:\s*[:：]|\s+[^:：]*[=＝]|$)/.test(line)) throw new Error(boundResultsMessage);
    if (!selected) continue;
    if (!line) { owner = undefined; continue; }
    const match = line.match(/^[@／/]\s*([^：:]+?)\s*(?:[:：]\s*(.*))?$/);
    if (!match) throw new Error('请选择完整的 @ 演出指令；台词、目录和跳转不参与封装。');
    const [, name, value = ''] = match;
    if (name === '独立演出') { owner = undefined; continue; }
    if (name === '对象事件') {
      if (!isObjectEventAction(owner) || owner.afterBlueprintId) throw new Error('请连同对象事件前的角色或视觉对象指令一起封装，并检查蓝图引用。');
      readTextObjectEvent(project, owner, value);
      continue;
    }
    if (name === '演出实例') {
      const snapshot = readPerformanceSnapshot(project, value);
      if (snapshot.actions.some(hasBoundBlueprintInputs)) throw new Error(boundInputsMessage);
      if (snapshot.actions.some(hasBlueprintResults)) throw new Error(boundResultsMessage);
      for (const action of snapshot.actions) if (isObjectEventAction(action) && action.afterBlueprintId) readTextObjectEvent(project, action);
      actions.push(...snapshot.actions);
      owner = snapshot.actions.at(-1);
      continue;
    }
    const action = textCommandAction(project, line, true);
    if (!action) throw new Error(`“${name}”不是可封装的演出，或引用的资源不存在。`);
    actions.push(action);
    owner = action;
  }
  if (!actions.length) throw new Error('先选中要封装的演出指令。');
  if (actions.length > 64) throw new Error('一次最多封装 64 个演出。');
  return actions;
}

export function performanceNode(project: Project, action: StageAction): BlueprintNode {
  if (hasBoundBlueprintInputs(action)) throw new Error(boundInputsMessage);
  if (hasBlueprintResults(action)) throw new Error(boundResultsMessage);
  const types: Partial<Record<StageAction['kind'], BlueprintNode['type']>> = { background: 'showBackground', show: 'showCharacter', hide: 'hideCharacter', music: 'playMusic', sound: 'playSound', stopMusic: 'stopMusic', musicVolume: 'setMusicVolume', pause: 'delay', startDialogue: 'startDialogue', chapter: 'showChapter', camera: 'camera', shake: 'shake', effect: 'effect', blueprint: 'callFunction' };
  const node = blueprintNodeDefaults(action.kind === 'camera' && action.curves ? 'savedAction' : types[action.kind] ?? 'savedAction');
  if (action.kind === 'blueprint') {
    node.properties = { graphId: action.blueprintId, ...Object.fromEntries(Object.entries(action.inputs ?? {}).map(([id, value]) => [`arg_${id}`, value])) };
    node.pins = callablePins(projectGraphs(project).find(graph => graph.id === action.blueprintId));
  } else if (node.type === 'savedAction') node.properties.action = JSON.stringify(action);
  else for (const [key, value] of Object.entries(action)) if (key !== 'kind' && value !== undefined) node.properties[key] = value as VariableValue;
  if (action.kind === 'show') { if (action.afterOffsets) node.properties.afterOffsets = JSON.stringify(action.afterOffsets); if (action.moveOffsets) node.properties.moveOffsets = JSON.stringify(action.moveOffsets); node.properties.presetId = action.presetId ?? ''; if (action.framingId) node.properties.framingId = action.framingId; node.properties.lifetime = action.lifetime ?? ''; }
  if ('transition' in action && action.duration === undefined) node.properties.duration = action.transition === 'fade' ? 1 : .5;
  if (action.kind === 'audioClip') syncAudioClipPins(node, action);
  if (action.kind === 'playActorMotion') node.name = '播放角色动画';
  if (action.kind === 'hideInterface') node.name = '隐藏界面';
  if (action.kind === 'showInterface') node.name = '显示界面';
  if ((action.kind === 'show' || action.kind === 'blueprint') && action.actorTransitions) node.properties.actorTransitions = JSON.stringify(action.actorTransitions);
  if ((action.kind === 'show' || action.kind === 'hide') && action.actorMotion !== undefined) node.properties.actorMotion = JSON.stringify(action.actorMotion);
  if (action.kind === 'show' && action.actorExitMotion !== undefined) node.properties.actorExitMotion = JSON.stringify(action.actorExitMotion);
  if (action.kind === 'visual') syncVisualPins(node, action);
  return node;
}

export function blueprintFromPerformance(project: Project, actions: StageAction[], name = '新的演出'): BlueprintGraph {
  const graph = createBlueprintGraph('effect', name);
  let previous = graph.nodes[0]; previous.x = 360; previous.y = 40;
  for (const [index, action] of actions.flatMap(expandObjectEvent).entries()) {
    const node = performanceNode(project, action); node.x = 360 + index * 350; node.y = 220;
    graph.nodes.push(node);
    connectBlueprintPins(graph, previous.id, previous.type === 'event' ? 'exec' : 'exec_out', node.id, 'exec_in'); previous = node;
  }
  return graph;
}

export function performanceInputs(graph: BlueprintGraph): PerformanceInput[] {
  return graph.nodes.flatMap(node => node.pins.filter(pin => pin.direction === 'input' && pin.dataType !== 'exec').map(pin => ({ nodeId: node.id, pinId: pin.id, name: pin.name, dataType: pin.dataType, defaultValue: blueprintInputValue(node, pin.id) ?? defaultBlueprintValue(pin.dataType) })));
}

export function exposePerformanceInputs(graph: BlueprintGraph, inputs: PerformanceInput[]) {
  if (graph.exposedInputs.length + inputs.length > maxBlueprintInputs) throw new Error(`一张蓝图最多公开 ${maxBlueprintInputs} 个输入。`);
  const names = new Set(graph.exposedInputs.map(pin => pin.name));
  inputs.forEach(input => {
    const name = input.name.trim();
    if (!name || /[\n，,=：:【】]/.test(name) || names.has(name)) throw new Error('输入名称不能为空、重复或包含逗号、冒号与等号。');
    names.add(name);
    const pin = blueprintPin(makeId('input'), name, 'input', input.dataType, input.defaultValue);
    graph.exposedInputs.push(pin);
    const read = createBlueprintInputReader(pin);
    placeInputReader(graph, read, input.nodeId);
    graph.nodes.push(read);
    const error = connectBlueprintPins(graph, read.id, 'value', input.nodeId, input.pinId);
    if (error) throw new Error(error);
  });
}

export function blueprintGroup(project: Project, id: string) {
  const graph = projectGraphs(project).find(graph => graph.id === id);
  return folderTrail(project, graph && project.contentBrowser?.assignments[graphResourceKey(graph)]).map(folder => folder.name).join(' / ');
}
export function assignBlueprintGroup(project: Project, id: string, path: string) {
  let parentId: string | undefined;
  for (const part of path.split(/[/\\]/).map(part => part.trim()).filter(Boolean)) {
    parentId = project.contentBrowser?.folders.find(folder => folder.name === part && folder.parentId === parentId)?.id ?? createContentFolder(project, part, parentId);
    if (!parentId) throw new Error('分组创建失败，名称最多 80 字，文件夹总数最多 512 个。');
  }
  const graph = projectGraphs(project).find(graph => graph.id === id);
  if (!graph || moveContent(project, [graphResourceKey(graph)], parentId) !== 1) throw new Error('资源已不存在，无法移动到文件夹。');
}

export function blueprintInputTarget(graph: BlueprintGraph, id: string, project?: Pick<Project, 'blueprints' | 'timelinePresets'>): { node?: BlueprintNode; pinId?: string } {
  const visited = new Set<string>();
  while (!visited.has(graph.id + '/' + id)) {
    visited.add(graph.id + '/' + id);
    const read = graph.nodes.find(node => node.type === 'getInput' && node.properties.inputId === id);
    const link = graph.links.find(link => link.fromNodeId === read?.id);
    const node = graph.nodes.find(node => node.id === link?.toNodeId);
    const child = node && ['callFunction', 'callMacro', 'startTask', 'debounce'].includes(node.type) && link?.toPinId.startsWith('arg_') ? projectGraphs(project).find(item => item.id === node.properties.graphId) : undefined;
    if (!child) return { node, pinId: link?.toPinId };
    graph = child; id = link!.toPinId.slice(4);
  }
  return {};
}

/** Find every actor-number consumer, including shared readers and nested calls.
 * This does not change the first-target resource pickers or evaluate graph data. */
export function blueprintActorInstanceTargets(graph: BlueprintGraph, id: string, project?: Pick<Project, 'blueprints' | 'timelinePresets'>): BlueprintNode[] {
  const graphs = new Map(projectGraphs(project).map(item => [item.id, item]));
  const visited = new Map<BlueprintGraph, Set<string>>(), targets = new Set<BlueprintNode>();
  const visit = (current: BlueprintGraph, inputId: string) => {
    const inputs = visited.get(current) ?? new Set<string>();
    if (inputs.has(inputId)) return;
    inputs.add(inputId); visited.set(current, inputs);
    const readers = new Set(current.nodes.filter(node => node.type === 'getInput' && node.properties.inputId === inputId).map(node => node.id));
    const nodes = new Map(current.nodes.map(node => [node.id, node]));
    for (const link of current.links) {
      if (!readers.has(link.fromNodeId) || link.fromPinId !== 'value') continue;
      const node = nodes.get(link.toNodeId);
      if (!node) continue;
      if (link.toPinId === 'instanceId' && (node.type === 'showCharacter' || node.type === 'hideCharacter')) targets.add(node);
      else if (['callFunction', 'callMacro', 'startTask', 'debounce'].includes(node.type) && link.toPinId.startsWith('arg_')) {
        const child = graphs.get(String(node.properties.graphId));
        if (child) visit(child, link.toPinId.slice(4));
      }
    }
  };
  visit(graph, id);
  return [...targets];
}
export function speakerExpression(project: Project, speakerId: string | undefined, override?: VariableValue) {
  const character = effectiveCharacter(project, speakerId ?? '');
  if (!character?.expressions.length) return;
  return override ? character.expressions.find(expression => expression.id === override || expression.name === override) : character.expressions.find(expression => expression.id === character.defaultExpressionId) ?? character.expressions[0];
}
export function addPerformanceToLines(project: Project, action: StageAction, ids?: Set<string>, includeNarration = false) {
  let count = 0;
  for (const node of project.nodes) if (node.kind === 'passage') for (const line of node.lines) {
    if (line.silent || (ids && !ids.has(line.id)) || (!includeNarration && !line.speakerId)) continue;
    if (line.actions.some(existing => action.kind === 'blueprint' && existing.kind === 'blueprint' ? existing.blueprintId === action.blueprintId : JSON.stringify(existing) === JSON.stringify(action))) continue;
    line.actions.push(cloneData(action)); count++;
  }
  return count;
}
export function savedBlueprintAction(node: BlueprintNode, timeScales?: Map<string, number>): StageAction | undefined {
  try {
    let action = JSON.parse(String(node.properties.action));
    const readOverrides = (prefix: string, fields: readonly { key: string }[]) => {
      const values: Record<string, VariableValue> = {};
      for (const { key } of fields) {
        const value = node.properties[prefix + key];
        if (typeof value === 'object') throw new Error('演出字段不能使用界面变换。');
        if (value !== undefined) values[key] = value;
      }
      return values;
    };
    if (action.kind === 'visual') action = applyVisualInputs(action, readOverrides('object_', visualInputFields(action)), timeScales);
    if (action.kind === 'audioClip') action = applyAudioClipInputs(action, readOverrides('clip_', audioClipFields(action)));
    return actionSchema.parse(action);
  } catch { return undefined; }
}
/** Template before input resolution; execution must apply all overrides together once. */
export function rawSavedBlueprintAction(node: BlueprintNode): StageAction | undefined {
  // Preview and validation inspect ordinary logic nodes too. Most have no
  // serialized action: avoid building and catching a JSON exception for each.
  if (node.type !== 'savedAction' || typeof node.properties.action !== 'string' || !node.properties.action) return undefined;
  try { return actionSchema.parse(JSON.parse(String(node.properties.action))); } catch { return undefined; }
}

/** Edit the authored action, preserving unrelated input overrides and their clocks. */
export function updateSavedBlueprintAction(node: BlueprintNode, action: StageAction) {
  const before = rawSavedBlueprintAction(node), next = actionSchema.parse(action);
  if (!before || before.kind !== next.kind) throw new Error('不能更改已保存演出的类型。');
  const candidate = cloneData(node);
  if (next.kind === 'visual') updateVisualNodeObject(candidate, next);
  else if (next.kind === 'audioClip' && before.kind === 'audioClip') {
    const keys = new Set([...Object.keys(before), ...Object.keys(next)]) as Set<keyof typeof next>;
    const patch = Object.fromEntries([...keys].filter(key => before[key] !== next[key]).map(key => [key, next[key]]));
    patchAudioClipNode(candidate, patch);
  } else candidate.properties.action = JSON.stringify(next);
  Object.assign(node, candidate);
}
