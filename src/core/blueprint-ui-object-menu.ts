import { blueprintCatalog, blueprintNodeDefaults } from './blueprint';
import { prepareBlueprintInsertion, type BlueprintWireOrigin } from './blueprint-insertion';
import { isUiObjectBlueprintNode } from './blueprint-ui-object-nodes';
import { uiPlaybackActions } from './blueprint-ui-playback';
import type { BlueprintGraph, BlueprintNode, BlueprintValue, Project, UiComponent } from './model';
import { resolveUiBlueprintMember, uiBlueprintObjectPage, uiBlueprintObjectTarget } from './ui-blueprint-object-reference';
import { uiOffersDisplayState } from './ui-author-state';
import { uiControlDefinition } from './ui-control-properties';
import { componentName, uiInstalledComponentType } from './ui-names';
import { uiPlaybackRowProblem } from './ui-player-capabilities';
import { uiProperties, uiPropertyApplies, type UiProperty } from './ui-properties';
import { uiRepeatRow } from './ui-repeat';

interface ObjectWireChoice { id: string; category: string; name: string; hint: string; type: BlueprintNode['type']; properties: Record<string, BlueprintValue> }
export interface UiBlueprintMemberOperation { memberId: string; memberKind: UiComponent['kind']; operationId: string }
interface MemberWireChoice extends ObjectWireChoice { via: UiBlueprintMemberOperation }
interface MemberWireGroup { id: string; category: string; items(): MemberWireChoice[] }

function objectOperations(project: Project, target: UiComponent, peers: UiComponent[]): ObjectWireChoice[] {
  const choices: ObjectWireChoice[] = [], targetName = componentName(target);
  const operation = (type: BlueprintNode['type'], properties: Record<string, BlueprintValue> = {}) => choices.push({ id: type, category: '可用操作', name: blueprintCatalog[type].name, hint: targetName, type, properties });
  const control = uiControlDefinition(project, target);
  if (target.objectRoot && uiOffersDisplayState(project, peers)(target)) operation('playUiAnimationPreset');
  const playback = uiPlaybackActions(project, target);
  if (playback.length && !uiPlaybackRowProblem(project, peers, target)) {
    for (const action of playback) choices.push({ ...action, category: '可用操作', hint: targetName });
  }
  if (control?.textInput) operation('focusUiComponent');
  if (control?.range) { operation('setUiControlRange', { minimum: control.range.min, maximum: control.range.max, step: control.range.step }); operation('resetUiControlRange'); }
  if (control?.choice) { operation('getUiControlOption', { valueType: control.type }); operation('editUiControlOptions', { valueType: control.type, value: control.initial }); }
  operation('resetUiComponent');
  for (const property of Object.keys(uiProperties) as UiProperty[]) {
    if (!uiPropertyApplies(target, property, project, control)) continue;
    const info = uiProperties[property];
    const add = (type: BlueprintNode['type'], category: string, label: string, override = false) => choices.push({ id: `${type}:${property}`, category, name: `${label} · ${info.name}`, hint: targetName, type, properties: { property, ...(override ? { value: property === 'optionIndex' ? 0 : info.initial } : {}) } });
    if (info.readable) add('getUiProperty', '读取属性', '读取');
    if (info.writable) { add('setUiProperty', '设置属性', '设置', true); add('resetUiProperty', '恢复属性', '重置'); }
    if (info.reset !== 'none') add('getUiDefault', '设计默认值', '读取默认值');
    if (info.animated) { add('animateUiProperty', '属性动画', '播放动画', true); add('stopUiAnimation', '属性动画', '停止动画'); }
  }
  return choices;
}

export function uiBlueprintObjectWireMenu(project: Project, graph: BlueprintGraph, wire?: BlueprintWireOrigin): { choices: ObjectWireChoice[]; groups: MemberWireGroup[] } | undefined {
  if (wire?.direction !== 'output') return;
  const source = graph.nodes.find(item => item.id === wire.nodeId);
  if (!source || !isUiObjectBlueprintNode(source.type) || wire.pinId !== (source.type === 'getUiObject' ? 'object' : 'component')) return;
  const peers = uiBlueprintObjectPage(project, graph), target = uiBlueprintObjectTarget(project, graph, source, peers), choices: ObjectWireChoice[] = [], groups: MemberWireGroup[] = [];
  if (!target || !graph.uiPageId) return { choices, groups };
  if (target.objectRoot) {
    const members = peers.filter(peer => peer.objectId === target.id && peer.page === target.page && !peer.objectRoot && !peer.repeat && (!peer.parentId || peer.parentId === target.id || !uiRepeatRow(peers, peer)));
    const totals = new Map<string, number>(), seen = new Map<string, number>(), categories = new Set<string>();
    for (const member of members) { const name = componentName(member); totals.set(name, (totals.get(name) ?? 0) + 1); }
    for (const member of members) {
      const label = componentName(member), kind = uiInstalledComponentType(member), number = (seen.get(label) ?? 0) + 1;
      seen.set(label, number);
      const name = totals.get(label)! > 1 ? `${label} (${number})` : label;
      let category = `组件操作 · ${name}${kind !== label ? ' · ' + kind : ''}`;
      while (categories.has(category)) category += ` [${member.id}]`;
      categories.add(category);
      choices.push({ id: 'member:' + member.id, category: '实挂组件', name: `获取组件 · ${name}`, hint: `${componentName(target)} · ${kind}`, type: 'getUiObjectComponent', properties: { pageId: graph.uiPageId, memberId: member.id, memberKind: member.kind } });
      let items: MemberWireChoice[] | undefined;
      groups.push({ id: member.id, category, items: () => items ??= objectOperations(project, member, peers).map(operation => ({ ...operation, id: `via:${member.id}:${operation.id}`, category, hint: `${name} · ${operation.category}`, via: { memberId: member.id, memberKind: member.kind, operationId: operation.id } })) });
    }
  }
  choices.push(...objectOperations(project, target, peers));
  return { choices, groups };
}

export function prepareUiBlueprintMemberOperation(project: Project, graph: BlueprintGraph, origin: BlueprintWireOrigin, choice: UiBlueprintMemberOperation) {
  if (graph.nodes.length + 2 > 512 || graph.links.length + 2 > 2048) throw new Error('此操作需要两个节点和两条数据线，已超过本图容量。');
  const source = graph.nodes.find(node => node.id === origin.nodeId), peers = uiBlueprintObjectPage(project, graph);
  const root = origin.direction === 'output' && origin.pinId === 'object' && source?.type === 'getUiObject' ? uiBlueprintObjectTarget(project, graph, source, peers) : undefined;
  const member = root && resolveUiBlueprintMember(peers, root.id, choice.memberId, choice.memberKind);
  if (!member || !graph.uiPageId) throw new Error('对象或实挂组件已改变，请重新选择。');
  const operation = objectOperations(project, member, peers).find(item => item.id === choice.operationId);
  if (!operation) throw new Error('当前组件不支持这项操作，请重新选择。');
  const get = blueprintNodeDefaults('getUiObjectComponent'), action = blueprintNodeDefaults(operation.type);
  Object.assign(get.properties, { pageId: graph.uiPageId, memberId: member.id, memberKind: member.kind });
  Object.assign(action.properties, operation.properties);
  const first = prepareBlueprintInsertion(project, graph, get, origin);
  if (first.problem || first.destination?.id !== 'object') throw new Error(first.problem ?? '无法连接所属对象。');
  const second = prepareBlueprintInsertion(project, first.graph, action, { nodeId: first.node.id, pinId: 'component', direction: 'output' });
  if (second.problem || second.destination?.id !== 'componentId') throw new Error(second.problem ?? '无法连接操作的目标组件。');
  return { graph: second.graph, member: first.node, operation: second.node, links: second.graph.links.slice(graph.links.length) };
}
