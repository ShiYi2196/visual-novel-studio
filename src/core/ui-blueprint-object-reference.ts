import { effectiveUiComponents, type BlueprintGraph, type BlueprintNode, type Project, type UiComponent } from './model';
import { uiRepeatRow } from './ui-repeat';
import { isUiObjectBlueprintNode, uiObjectBlueprintShapeProblem } from './blueprint-ui-object-nodes';

export function resolveUiBlueprintObject(peers: readonly UiComponent[], id: unknown): UiComponent | undefined {
  const found = peers.find(peer => peer.id === id);
  return found?.objectRoot && found.kind === 'panel' && !found.objectId && !uiRepeatRow(peers, found) ? found : undefined;
}

export function resolveUiBlueprintMember(peers: readonly UiComponent[], ownerId: unknown, memberId: unknown, memberKind: unknown): UiComponent | undefined {
  const owner = resolveUiBlueprintObject(peers, ownerId), member = peers.find(peer => peer.id === memberId);
  return owner && member && member.objectId === owner.id && member.page === owner.page && !member.objectRoot && member.kind === memberKind && !uiRepeatRow(peers, member) ? member : undefined;
}

export function uiBlueprintObjectPage(project: Project, graph: BlueprintGraph): UiComponent[] {
  const page = graph.uiPageId;
  if (!page || graph.kind !== 'ui' || graph.componentDefinition) return [];
  if (!page.startsWith('ui:')) return project.ui.customPages.find(item => item.id === page)?.components ?? [];
  if (graph.uiInstanceId && graph.uiInstanceId !== 'base' && !project.ui.instances?.some(instance => instance.id === graph.uiInstanceId)) return [];
  const activeInstanceId = graph.uiInstanceId === 'base' ? undefined : graph.uiInstanceId ?? project.ui.activeInstanceId;
  return effectiveUiComponents(activeInstanceId === project.ui.activeInstanceId ? project.ui : { ...project.ui, activeInstanceId }).filter(peer => 'ui:' + peer.page === page);
}

export function uiBlueprintObjectInput(graph: BlueprintGraph, node: BlueprintNode, pinId: string) {
  const links = graph.links.filter(link => link.toNodeId === node.id && link.toPinId === pinId);
  if (links.length !== 1) return;
  const link = links[0], source = graph.nodes.find(item => item.id === link.fromNodeId);
  if (source && !uiObjectBlueprintShapeProblem(source) && (source.type === 'getUiObject' && link.fromPinId === 'object' || source.type === 'getUiObjectComponent' && link.fromPinId === 'component')) return source;
}

export function uiBlueprintObjectTarget(project: Project, graph: BlueprintGraph, node: BlueprintNode, peers = uiBlueprintObjectPage(project, graph)) {
  if (!graph.uiPageId || node.properties.pageId !== graph.uiPageId || uiObjectBlueprintShapeProblem(node)) return;
  if (node.type === 'getUiObject') return resolveUiBlueprintObject(peers, node.properties.objectId);
  if (node.type !== 'getUiObjectComponent') return;
  const owner = uiBlueprintObjectInput(graph, node, 'object');
  if (owner?.type === 'getUiObject' && owner.properties.pageId === graph.uiPageId) return resolveUiBlueprintMember(peers, owner.properties.objectId, node.properties.memberId, node.properties.memberKind);
}

export function uiBlueprintObjectProblems(project: Project, graph: BlueprintGraph, node: BlueprintNode): string[] {
  const shape = uiObjectBlueprintShapeProblem(node);
  if (shape) return [shape];
  if (!isUiObjectBlueprintNode(node.type)) return [];
  if (graph.kind !== 'ui' || graph.componentDefinition || !graph.uiPageId || node.properties.pageId !== graph.uiPageId) return ['对象引用必须属于当前页面的事件图；请在目标页面重新选择对象。'];
  if (node.type === 'getUiObjectComponent' && uiBlueprintObjectInput(graph, node, 'object')?.type !== 'getUiObject') return ['请将“获取界面对象”的对象输出连接到所属对象输入。'];
  if (!uiBlueprintObjectTarget(project, graph, node)) return [node.type === 'getUiObject' ? '此页面和方案中的对象不存在或属于重复记录，不能按单一对象引用。' : '所选组件不再是接线对象的直接成员，或组件种类已改变；请重新选择。'];
  return [];
}
