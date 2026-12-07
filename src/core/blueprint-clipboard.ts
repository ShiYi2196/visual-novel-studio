import { z } from 'zod';
import { nodeHasActorMotion, nodeUsesUniversalMotion } from './actor-motion-format';
import { blueprintPinsCompatible } from './blueprint';
import { uiObjectBlueprintShapeProblem, uiObjectBlueprintWireProblem } from './blueprint-ui-object-nodes';
import { rawSavedBlueprintAction } from './blueprint-authoring';
import { blueprintAnimationPresetsMatchNodes, captureBlueprintAnimationPresets } from './blueprint-clipboard-animation-presets';
import { blueprintComponentReferencesSchema, captureBlueprintComponentReferences, componentReferencesMatchNodes } from './blueprint-clipboard-component-references';
import { blueprintInteractionAnimationIds, blueprintInteractionFragmentSchema, blueprintInteractionMatches, captureBlueprintInteraction, usesBlueprintInteractionFragment } from './blueprint-clipboard-interaction';
import { blueprintFragmentReferenceNames } from './blueprint-clipboard-references';
import { blueprintExecutionCycleNode } from './blueprint-execution-ports';
import { blueprintGraphSchema, blueprintLinkSchema, blueprintNodeSchema, blueprintPinSchema, makeId, parameterAssetKinds, variableAssetKind, type BlueprintGraph, type BlueprintNode, type BlueprintPin, type ParameterAssetKind, type Project } from './model';
import { usesExtendedMusicNode } from './music-tracks';
import { blueprintNodeUsesActiveProperty } from './project-format';
import { isTimelineResource } from './project-resources';
import { uiAnimationPresetLibrarySchema } from './ui-animation-preset-schema';

const format = 'vns.blueprint-fragment';
const maxTextLength = 1_048_576, maxNodes = 512, maxLinks = 2048;
const sizeProblem = '蓝图片段文本过长，请减少所选节点后分批复制。';
const safeKey = (key: string) => key !== 'prototype' && !Object.hasOwn(Object.prototype, key);
const safeId = blueprintNodeSchema.shape.id.refine(safeKey);
const safePinId = blueprintPinSchema.shape.id.refine(safeKey);
const pinSchema = blueprintPinSchema.extend({ id: safePinId, required: blueprintPinSchema.shape.required.unwrap() }).strict();
const nodeSchema = blueprintNodeSchema.extend({
  id: safeId, pins: z.array(pinSchema).max(4096), properties: blueprintNodeSchema.shape.properties.unwrap(),
  pageOpening: blueprintNodeSchema.shape.pageOpening.unwrap().strict().optional(), collapsed: z.boolean(),
}).strict();
const fragmentV1Schema = z.object({
  format: z.literal(format), version: z.literal(1),
  source: z.object({ projectId: safeId, graphId: safeId, pageId: blueprintGraphSchema.shape.uiPageId }).strict(),
  nodes: z.array(nodeSchema).min(1).max(maxNodes), links: z.array(blueprintLinkSchema.strict()).max(maxLinks),
  omittedEntry: z.boolean(), boundaryLinks: z.number().int().min(0).max(maxLinks),
  referenceNames: z.record(z.string().min(1).max(150).regex(/^[a-zA-Z0-9_:]+$/), z.string().min(1).max(120)).optional(),
}).strict();
const assetVariableKindsSchema = z.record(safeId, z.enum(parameterAssetKinds));
const fragmentSchema = z.discriminatedUnion('version', [fragmentV1Schema,
  fragmentV1Schema.extend({ version: z.literal(2), assetVariableKinds: assetVariableKindsSchema }),
  fragmentV1Schema.extend({ version: z.literal(3), assetVariableKinds: assetVariableKindsSchema.optional() }),
  fragmentV1Schema.extend({ version: z.literal(4), assetVariableKinds: assetVariableKindsSchema.optional() }),
  fragmentV1Schema.extend({ version: z.literal(5), assetVariableKinds: assetVariableKindsSchema.optional(), componentReferences: blueprintComponentReferencesSchema }),
  fragmentV1Schema.extend({ version: z.literal(6), assetVariableKinds: assetVariableKindsSchema.optional(), componentReferences: blueprintComponentReferencesSchema.optional(), animationPresets: uiAnimationPresetLibrarySchema }),
  fragmentV1Schema.extend({ version: z.literal(7), assetVariableKinds: assetVariableKindsSchema.optional(), componentReferences: blueprintComponentReferencesSchema.optional(), animationPresets: uiAnimationPresetLibrarySchema, interaction: blueprintInteractionFragmentSchema }),
]);
export type BlueprintFragment = z.infer<typeof fragmentSchema>;

function requiresModernFragment(node: BlueprintNode) {
  try { return usesExtendedMusicNode(node) || nodeHasActorMotion(node) || nodeUsesUniversalMotion(node); }
  catch { return false; }
}

function requiresV4Fragment(node: BlueprintNode) {
  return node.type === 'makeUiTransform' || blueprintNodeUsesActiveProperty(node) || node.pins.some(pin => pin.dataType === 'uiTransform' || typeof pin.defaultValue === 'object') || Object.values(node.properties).some(value => typeof value === 'object')
    || node.type === 'confirmMessage' && (!!node.properties.pageId || node.pins.some(pin => pin.id.startsWith('arg_') || pin.id.startsWith('out_')));
}

function normalGraph(graph: BlueprintGraph) {
  if (isTimelineResource(graph) || graph.visualComposition || graph.compositionContainer) throw new Error('请在逻辑蓝图中复制或粘贴节点；时间轴和组合请在各自的编辑器中操作。');
}

function record(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }

function isAssetVariableReference(node: BlueprintNode): boolean {
  return (node.type === 'getVariable' || node.type === 'setVariable') && (node.properties.scope === 'project' || node.properties.scope === 'player') &&
    safeId.safeParse(node.properties.variableId).success && node.pins.some(pin => pin.id === 'value' && pin.dataType === 'asset' && pin.direction === (node.type === 'getVariable' ? 'output' : 'input'));
}

function checkKeys(value: unknown, limit: number, depth = 0): void {
  if (value === null || typeof value !== 'object') return;
  if (depth > limit) throw new Error('蓝图片段的数据层级不正确。');
  for (const key of Object.keys(value)) {
    if (!safeKey(key)) throw new Error('蓝图片段包含不支持的字段名。');
    checkKeys((value as Record<string, unknown>)[key], limit, depth + 1);
  }
}

function validateWires({ nodes, links, source }: BlueprintFragment): void {
  const pins = new Map<string, Map<string, BlueprintPin>>();
  const nodesById = new Map(nodes.map(node => [node.id, node]));
  for (const node of nodes) {
    if (node.type === 'event') throw new Error('蓝图片段不能包含原图的“事件开始”入口。');
    if (pins.has(node.id)) throw new Error('蓝图片段中的节点标识重复。');
    const local = new Map(node.pins.map(pin => [pin.id, pin]));
    if (local.size !== node.pins.length) throw new Error(`“${node.name}”中存在重复的引脚。`);
    const shapeProblem = uiObjectBlueprintShapeProblem(node);
    if (shapeProblem) throw new Error('蓝图片段中的对象引用无效：' + shapeProblem);
    pins.set(node.id, local);
  }
  const linkIds = new Set<string>(), occupied = new Set<string>(), dataRoutes = new Map<string, string[]>();
  let hasExecution = false;
  for (const link of links) {
    if (linkIds.has(link.id)) throw new Error('蓝图片段中的连线标识重复。');
    linkIds.add(link.id);
    const from = pins.get(link.fromNodeId)?.get(link.fromPinId), to = pins.get(link.toNodeId)?.get(link.toPinId);
    if (!from || !to) throw new Error('蓝图片段中有连线找不到对应的节点或引脚。');
    if (!blueprintPinsCompatible(from, to)) throw new Error('蓝图片段中有方向或类型不匹配的连线。');
    const objectProblem = uiObjectBlueprintWireProblem(nodesById.get(link.fromNodeId)!, from, nodesById.get(link.toNodeId)!, to);
    if (objectProblem) throw new Error('蓝图片段中有无效的对象引用连线：' + objectProblem);
    const key = from.dataType === 'exec' ? `${link.fromNodeId}:${from.id}` : `${link.toNodeId}:${to.id}`;
    if (occupied.has(key)) throw new Error('蓝图片段中的一个执行出口或数据输入连接了多条线。');
    occupied.add(key);
    if (from.dataType === 'exec') hasExecution = true;
    else {
      const outgoing = dataRoutes.get(link.fromNodeId) ?? [];
      outgoing.push(link.toNodeId); dataRoutes.set(link.fromNodeId, outgoing);
    }
  }
  if (hasExecution && blueprintExecutionCycleNode({ id: source.graphId, kind: 'function', name: '蓝图片段', exposedInputs: [], exposedOutputs: [], nodes, links })) throw new Error('蓝图片段中的执行线形成了循环。');
  const active = new Set<string>(), visited = new Set<string>();
  const visit = (id: string): void => {
    if (active.has(id)) throw new Error('蓝图片段中的数据线互相依赖。');
    if (visited.has(id)) return;
    active.add(id);
    for (const target of dataRoutes.get(id) ?? []) visit(target);
    active.delete(id); visited.add(id);
  };
  for (const id of dataRoutes.keys()) visit(id);
}

function checkedFragment(value: unknown): BlueprintFragment {
  if (!record(value) || value.format !== format) throw new Error('这不是叙事工坊的蓝图片段，请复制完整的片段文本。');
  if (value.version !== 1 && value.version !== 2 && value.version !== 3 && value.version !== 4 && value.version !== 5 && value.version !== 6 && value.version !== 7) throw new Error('不支持这个蓝图片段版本，请确认双方使用的编辑器版本。');
  if (!Array.isArray(value.nodes) || !value.nodes.length || value.nodes.length > maxNodes || !Array.isArray(value.links) || value.links.length > maxLinks) throw new Error('蓝图片段的节点或连线数量无效。');
  if (value.nodes.some(node => record(node) && Array.isArray(node.pins) && node.pins.length > 4096)) throw new Error('蓝图片段中的节点引脚过多。');
  if (value.version === 2 || value.version !== 1 && value.assetVariableKinds !== undefined) {
    const count = record(value.assetVariableKinds) ? Object.keys(value.assetVariableKinds).length : 0;
    if (!count || count > value.nodes.length) throw new Error('蓝图片段的素材变量类型表不完整或包含多余条目。');
  }
  if (value.version === 5 || (value.version === 6 || value.version === 7) && value.componentReferences !== undefined) {
    const count = record(value.componentReferences) ? Object.keys(value.componentReferences).length : 0;
    if (!count || count > value.nodes.length) throw new Error('蓝图片段的组件引用表不完整或包含多余条目。');
  }
  checkKeys(value, value.version === 7 ? 16 : 6);
  const parsed = fragmentSchema.safeParse(value);
  if (!parsed.success) throw new Error('蓝图片段的数据不完整或含有无法识别的字段、节点或引脚。');
  if ((parsed.data.version === 5 || parsed.data.version === 6 || parsed.data.version === 7) && !componentReferencesMatchNodes(parsed.data.componentReferences ?? {}, parsed.data.nodes, parsed.data.source)) throw new Error('蓝图片段的组件契约与引用节点不对应，请重新复制。');
  if (parsed.data.version < 5 && (parsed.data.version === 4) !== parsed.data.nodes.some(requiresV4Fragment)) throw new Error('蓝图片段版本与确认框、界面变换或组件启停能力不匹配，请重新复制。');
  if ((parsed.data.version === 7) !== usesBlueprintInteractionFragment(parsed.data.nodes)
    || parsed.data.version === 7 && !blueprintInteractionMatches(parsed.data)) throw new Error('蓝图片段的点击步骤预设或弹窗契约与引用节点不对应，请重新复制。');
  if (parsed.data.version !== 7 && (parsed.data.version === 6) !== parsed.data.nodes.some(node => node.type === 'playUiAnimationPreset')
    || (parsed.data.version === 6 || parsed.data.version === 7) && !blueprintAnimationPresetsMatchNodes(parsed.data.animationPresets, parsed.data.nodes,
      parsed.data.version === 7 ? blueprintInteractionAnimationIds(parsed.data.interaction.clickPlans) : [])) throw new Error('蓝图片段携带的界面动画预设与引用节点不对应，请重新复制。');
  if (parsed.data.version === 3 && !parsed.data.nodes.some(requiresModernFragment)) throw new Error('蓝图片段版本与节点内容不匹配，请重新复制。');
  if (parsed.data.version !== 1 && parsed.data.assetVariableKinds) {
    const assetNodes = new Set(parsed.data.nodes.filter(isAssetVariableReference).map(node => node.id));
    if (Object.keys(parsed.data.assetVariableKinds).some(id => !assetNodes.has(id))) throw new Error('蓝图片段的素材变量类型与节点不对应。');
  }
  validateWires(parsed.data);
  return parsed.data;
}

export function captureBlueprintFragment(project: Project, graph: BlueprintGraph, ids: readonly string[]): BlueprintFragment {
  normalGraph(graph);
  const selection = new Set(ids), selected = graph.nodes.filter(node => selection.has(node.id));
  if (!selection.size) throw new Error('请先选中要复制的蓝图节点。');
  if (selected.length !== selection.size) throw new Error('所选节点已变化，请重新选择后复制。');
  const assetVariableKinds: Record<string, ParameterAssetKind> = Object.create(null);
  const projectVariables = new Map(project.variables.map(variable => [variable.id, variable]));
  const nodes = selected.filter(node => node.type !== 'event').map(node => {
    if (node.type === 'finishDataDialog' && !node.properties.pageId && graph.uiPageId) return { ...node, properties: { ...node.properties, pageId: graph.uiPageId } };
    if (node.type !== 'getVariable' && node.type !== 'setVariable' || typeof node.properties.variableId !== 'string') return node;
    const variable = projectVariables.get(node.properties.variableId);
    if (!variable) return node;
    const scope = variable.persistent ? 'player' : 'project';
    const implicit = node.properties.scope === undefined || node.properties.scope === '';
    if (!implicit && node.properties.scope !== scope) return node;
    const shared = implicit ? { ...node, properties: { ...node.properties, scope } } : node;
    const kind = variableAssetKind(variable);
    if (kind && isAssetVariableReference(shared)) assetVariableKinds[node.id] = kind;
    return shared;
  });
  const included = new Set(nodes.map(node => node.id));
  if (!nodes.length) throw new Error('“事件开始”属于当前蓝图，请选择它后面要分享的节点。');
  const links = graph.links.filter(link => included.has(link.fromNodeId) && included.has(link.toNodeId));
  const referenceNames = blueprintFragmentReferenceNames(project, graph, nodes);
  const assetKinds = Object.keys(assetVariableKinds).length ? { assetVariableKinds } : {};
  const components = captureBlueprintComponentReferences(project, graph, nodes);
  const componentRefs = Object.keys(components).length ? { componentReferences: components } : {};
  const interaction = usesBlueprintInteractionFragment(nodes) ? captureBlueprintInteraction(project, graph, nodes, links) : undefined;
  const animationPresetData = interaction || nodes.some(node => node.type === 'playUiAnimationPreset') ? { animationPresets: captureBlueprintAnimationPresets(project, nodes, interaction ? blueprintInteractionAnimationIds(interaction.clickPlans) : []) } : {};
  const version = interaction ? 7 : 'animationPresets' in animationPresetData ? 6 : 'componentReferences' in componentRefs ? 5 : nodes.some(requiresV4Fragment) ? 4 : nodes.some(requiresModernFragment) ? 3 : 'assetVariableKinds' in assetKinds ? 2 : 1;
  return checkedFragment({ format, version, ...assetKinds, ...componentRefs, ...animationPresetData, ...(interaction ? { interaction } : {}), source: { projectId: project.id, graphId: graph.id, ...(graph.uiPageId ? { pageId: graph.uiPageId } : {}) },
    nodes, links, omittedEntry: selected.length !== nodes.length, ...(Object.keys(referenceNames).length ? { referenceNames } : {}),
    boundaryLinks: graph.links.filter(link => included.has(link.fromNodeId) !== included.has(link.toNodeId)).length });
}

export function serializeBlueprintFragment(fragment: BlueprintFragment): string {
  const text = JSON.stringify(checkedFragment(fragment));
  if (text.length > maxTextLength) throw new Error(sizeProblem);
  return text;
}

export function parseBlueprintFragment(text: string): BlueprintFragment {
  if (text.length > maxTextLength + 64) throw new Error(sizeProblem);
  let json = text.trim();
  if (json.startsWith('```')) {
    const block = /^```(?:json|text|plaintext)?[ \t]*\r?\n([\s\S]*)\r?\n```$/i.exec(json);
    if (!block) throw new Error('蓝图片段的代码块不完整，请复制整段文本。');
    json = block[1].trim();
  }
  if (json.length > maxTextLength) throw new Error(sizeProblem);
  let value: unknown;
  try { value = JSON.parse(json); } catch { throw new Error('不是完整的蓝图片段 JSON，请检查消息是否被截断。'); }
  return checkedFragment(value);
}

export function pasteBlueprintFragment(graph: BlueprintGraph, fragment: BlueprintFragment, position: { x: number; y: number }): { nodeIds: string[]; linkIds: string[] } {
  if (graph.native) throw new Error('高级代码入口不能粘贴节点；请把节点粘贴到普通蓝图，再调用该入口。');
  if (graph.script) throw new Error('文本行为不能粘贴节点；请导入源码，或把节点粘贴到普通蓝图。');
  normalGraph(graph);
  const { nodes, links } = checkedFragment(fragment);
  if (graph.nodes.length + nodes.length > maxNodes || graph.links.length + links.length > maxLinks) throw new Error('粘贴后会超过每张蓝图 512 个节点或 2048 条连线的上限。');
  const minX = Math.min(...nodes.map(node => node.x)), minY = Math.min(...nodes.map(node => node.y));
  const moved = new Map<string, string>();
  const used = new Set([...graph.nodes, ...graph.links, ...nodes, ...links].map(item => item.id));
  const freshId = (prefix: string) => {
    const id = makeId(prefix);
    if (used.has(id)) throw new Error('新的节点或连线标识发生冲突，请重新粘贴。');
    used.add(id); return id;
  };
  for (const node of nodes) {
    const importedAction = rawSavedBlueprintAction(node);
    if (importedAction) node.properties.action = JSON.stringify(importedAction);
    node.x = node.x - minX + position.x; node.y = node.y - minY + position.y;
    if (!(Math.abs(node.x) <= Number.MAX_SAFE_INTEGER && Math.abs(node.y) <= Number.MAX_SAFE_INTEGER)) throw new Error('节点位置超出画布坐标范围。');
    const id = freshId('bpnode'); moved.set(node.id, id); node.id = id;
  }
  for (const link of links) {
    link.id = freshId('bplink'); link.fromNodeId = moved.get(link.fromNodeId)!; link.toNodeId = moved.get(link.toNodeId)!;
  }
  graph.nodes.push(...nodes); graph.links.push(...links);
  return { nodeIds: nodes.map(node => node.id), linkIds: links.map(link => link.id) };
}
