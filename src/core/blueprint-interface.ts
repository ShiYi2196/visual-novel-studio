import { blueprintGraphSchema, type BlueprintGraph, type BlueprintPin, type Project } from './model';
import { blueprintResolvedPinType, blueprintTypesCompatible, blueprintTypeNames, synchronizeBlueprintSignatures } from './blueprint';
import { validBlueprintInput as valueValid } from './blueprint-input';
import { cloneData, mutateProject, projectEditSnapshot } from './project-mutation';
import { projectGraphs } from './project-resources';
import { scopedReferenceUses } from './project-references';
import { blueprintUsages, type BlueprintUsageLocation } from './blueprint-usages';

export { isReusableBlueprint as supportsBlueprintParameterPromotion } from './project-resources';

export type BlueprintInterfaceChange =
  | { kind: 'update'; direction: BlueprintPin['direction']; pinId: string; patch: Partial<Pick<BlueprintPin, 'name' | 'description' | 'dataType' | 'required' | 'defaultValue'>> }
  | { kind: 'remove'; direction: BlueprintPin['direction']; pinId: string }
  | { kind: 'add'; direction: BlueprintPin['direction']; pin: BlueprintPin };
export interface BlueprintInterfaceImpact {
  key: string; label: string; message: string; location: BlueprintUsageLocation; linkId?: string;
  kind: 'removedLink' | 'invalidLink' | 'removedValue' | 'invalidValue' | 'missingParameter';
}
export interface BlueprintInterfacePlan {
  graphId: string; change: BlueprintInterfaceChange; impacts: BlueprintInterfaceImpact[];
  callCount: number; confirmationKey: string; requiresConfirmation: boolean;
}

function changeInterface(graph: BlueprintGraph, change: BlueprintInterfaceChange) {
  const key = change.direction === 'input' ? 'exposedInputs' : 'exposedOutputs';
  if (change.kind === 'add') {
    if (graph.exposedInputs.some(pin => pin.id === change.pin.id) || graph.exposedOutputs.some(pin => pin.id === change.pin.id)) throw new Error('参数标识重复，未修改接口。');
    graph[key].push(cloneData({ ...change.pin, direction: change.direction }));
  } else {
    const pin = graph[key].find(pin => pin.id === change.pinId);
    if (!pin) throw new Error('参数已删除或接口已改变，请重新选择。');
    if (change.direction === 'output' && graph.actionModule?.passOutputId === pin.id && (change.kind === 'remove' || change.patch.dataType !== undefined && change.patch.dataType !== 'boolean' || change.patch.defaultValue !== undefined)) throw new Error('此输出决定按钮步骤是否继续。要删除、改类型或设置默认值，请先解除动作模块的放行条件。');
    if (change.kind === 'remove') graph[key] = graph[key].filter(pin => pin.id !== change.pinId);
    else Object.assign(pin, change.patch);
  }
  const pins = [...graph.exposedInputs, ...graph.exposedOutputs];
  if (pins.some(pin => pin.dataType === 'exec')) throw new Error('公开参数不能使用执行引脚类型。');
  if (pins.some(pin => !pin.name.trim())) throw new Error('公开参数名称不能为空。');
  const parsed = blueprintGraphSchema.safeParse(graph);
  if (!parsed.success) throw new Error('接口内容不合法或参数数量超过上限，未修改接口。');
}
function invalidLink(project: Project, graph: BlueprintGraph, fromId: string, fromPin: string, toId: string, toPin: string) {
  const from = graph.nodes.find(node => node.id === fromId), to = graph.nodes.find(node => node.id === toId);
  const a = from?.pins.find(pin => pin.id === fromPin), b = to?.pins.find(pin => pin.id === toPin);
  return !!(from && to && a && b && !blueprintTypesCompatible(blueprintResolvedPinType(graph, from, a, project), blueprintResolvedPinType(graph, to, b, project)));
}

/** Build an exact read-only impact preview using the same synchronizer as the edit. */
export function inspectBlueprintInterfaceChange(project: Project, graphId: string, change: BlueprintInterfaceChange): BlueprintInterfacePlan {
  const original = projectGraphs(project).find(graph => graph.id === graphId);
  if (!original) throw new Error('蓝图已不存在，未修改接口。');
  const changed = cloneData(original); changeInterface(changed, change);
  if (change.kind !== 'add') {
    const input = change.direction === 'input';
    const originalPin = (input ? original.exposedInputs : original.exposedOutputs).find(pin => pin.id === change.pinId);
    if (change.kind === 'remove' || change.patch.dataType !== undefined && change.patch.dataType !== originalPin?.dataType) {
      const references = scopedReferenceUses(project, { kind: input ? 'graphInput' : 'graphOutput', id: change.pinId, owner: { kind: 'graph', id: graphId } });
      const field = input ? 'inputBindings' : 'outputs';
      const pinName = originalPin?.name ?? change.pinId;
      const blocker = input ? '仍在为输入「' + pinName + '」传入故事参数。请先解除输入绑定，再删除输入或修改类型。'
        : '仍在接收输出「' + pinName + '」。请先解除接收，再删除输出或修改类型。';
      const story = references.find(reference => reference.path[0] === 'nodes' && reference.path[2] === 'lines' && reference.path[4] === 'actions' && reference.path[6] === field);
      if (story) {
        const owner = project.nodes[Number(story.path[1])];
        throw new Error('剧情「' + owner.name + '」第 ' + (Number(story.path[3]) + 1) + ' 行' + blocker);
      }
      const startup = references.find(reference => reference.path[0] === 'gameFlow' && reference.path.at(-2) === field);
      if (startup) {
        const beforeTitle = startup.path[1] === 'beforeTitle';
        const step = beforeTitle ? project.gameFlow?.beforeTitle.steps[Number(startup.path[3])] : project.gameFlow?.beforeNewGame[Number(startup.path[2])];
        throw new Error((beforeTitle ? '标题前' : '新游戏前') + '的「' + (step?.name || original.name) + '」' + blocker);
      }
      const consumer = input ? undefined : references.find(reference => reference.path[0] === 'ui' && reference.path[1] === 'clickPlans' && typeof reference.path[2] === 'number');
      const plan = consumer && project.ui.clickPlans?.[Number(consumer.path[2])];
      if (plan) throw new Error(`点击步骤「${plan.name}」仍在读取输出「${originalPin?.name ?? change.pinId}」。请先更改该处来源，再删除输出或修改类型。`);
    }
  }
  const candidate = mutateProject(project, draft => {
    const graph = projectGraphs(draft).find(graph => graph.id === graphId)!;
    graph.exposedInputs = changed.exposedInputs; graph.exposedOutputs = changed.exposedOutputs;
    synchronizeBlueprintSignatures(draft, project);
  });
  const impacts: BlueprintInterfaceImpact[] = [], graphs = projectGraphs(candidate);
  for (const before of projectGraphs(project)) {
    const after = graphs.find(graph => graph.id === before.id)!;
    for (const link of before.links) {
      const current = after.links.find(item => item.id === link.id);
      const from = before.nodes.find(node => node.id === link.fromNodeId), to = before.nodes.find(node => node.id === link.toNodeId);
      if (current && (!invalidLink(candidate, after, current.fromNodeId, current.fromPinId, current.toNodeId, current.toPinId) || invalidLink(project, before, link.fromNodeId, link.fromPinId, link.toNodeId, link.toPinId))) continue;
      if (!current || current.fromPinId === link.fromPinId && current.toPinId === link.toPinId) impacts.push({
        key: 'link:' + before.id + ':' + link.id, kind: current ? 'invalidLink' : 'removedLink', linkId: link.id,
        label: before.name + ' / ' + (from?.name ?? '缺失节点') + ' → ' + (to?.name ?? '缺失节点'),
        message: current ? '引脚类型改变后不兼容；连线保留并显示诊断，需手动修复。' : '参数被删除后，这条连线将断开；可撤销恢复。',
        location: { kind: 'blueprint', graphId: before.id, nodeId: to?.id ?? link.fromNodeId },
      });
    }
  }
  const uses = blueprintUsages(project, graphId);
  const changedId = change.kind === 'add' ? change.pin.id : change.pinId;
  const beforePin = original[change.direction === 'input' ? 'exposedInputs' : 'exposedOutputs'].find(pin => pin.id === changedId);
  const afterPin = changed[change.direction === 'input' ? 'exposedInputs' : 'exposedOutputs'].find(pin => pin.id === changedId);
  if (change.direction === 'input') for (const use of uses) {
    if (use.outputOnly) continue;
    const explicit = use.inputs?.[changedId];
    if (!afterPin && explicit !== undefined) impacts.push({ key: use.key + ':value:' + changedId, kind: 'removedValue', label: use.label, location: use.location, message: '已填写的参数“' + (beforePin?.name ?? changedId) + '”不再属于接口；调用将忽略它，支持清理的调用会同步移除。' });
    else if (afterPin && !use.linkedInputs?.includes(changedId) && !valueValid(candidate, afterPin, explicit ?? afterPin.defaultValue)
      && (!beforePin || valueValid(project, beforePin, explicit ?? beforePin.defaultValue))) impacts.push({
        key: use.key + ':value:' + changedId, kind: 'invalidValue', label: use.label, location: use.location,
        message: '“' + afterPin.name + '”需要' + blueprintTypeNames[afterPin.dataType] + '；此调用的填写值或默认值不再有效，保留原值并要求修复。',
      });
  }
  if (!afterPin) for (const node of original.nodes) if (change.direction === 'input' && node.type === 'getInput' && node.properties.inputId === changedId || change.direction === 'output' && node.type === 'setOutput' && node.properties.outputId === changedId) impacts.push({
    key: 'node:' + original.id + ':' + node.id, kind: 'missingParameter', label: original.name + ' / ' + node.name,
    message: '此节点引用的参数将不存在；节点保留并显示诊断，请重新绑定或删除。', location: { kind: 'blueprint', graphId: original.id, nodeId: node.id },
  });
  return { graphId, change, impacts, callCount: uses.length, requiresConfirmation: impacts.length > 0,
    confirmationKey: JSON.stringify([graphId, original.exposedInputs, original.exposedOutputs, change, impacts, uses]) };
}

/** Recheck against the current transaction so a stale confirmation cannot remove a newly added wire. */
export function applyBlueprintInterfaceChange(project: Project, graphId: string, change: BlueprintInterfaceChange, confirmationKey?: string): BlueprintInterfacePlan {
  const plan = inspectBlueprintInterfaceChange(project, graphId, change);
  if (plan.requiresConfirmation && plan.confirmationKey !== confirmationKey) throw new Error('接口修改会影响已有调用，请查看最新影响后确认。');
  const graph = projectGraphs(project).find(graph => graph.id === graphId)!;
  const before = projectEditSnapshot(project);
  changeInterface(graph, change); synchronizeBlueprintSignatures(project, before); return plan;
}
