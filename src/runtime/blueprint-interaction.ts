import type { BlueprintGraph, BlueprintNode } from '../core/model';
import { pythonLiteral as py } from './literals';

export function blueprintInteractionArguments(graph: BlueprintGraph, node: BlueprintNode, read: (id: string) => string | undefined) {
  const prefix = node.type === 'finishDataDialog' ? 'out_' : 'arg_';
  const wired = new Set(graph.links.filter(link => link.toNodeId === node.id).map(link => link.toPinId));
  const pairs = node.pins.flatMap(pin => {
    if (pin.direction !== 'input' || !pin.id.startsWith(prefix) || !wired.has(pin.id) && !Object.hasOwn(node.properties, pin.id)) return [];
    const expression = read(pin.id);
    return expression === undefined ? [] : [py(pin.id.slice(prefix.length)) + ': ' + expression];
  });
  return '{' + pairs.join(', ') + '}';
}

export function blueprintInteractionCall(node: BlueprintNode, args: string, scenePageId?: string): string {
  if (node.type === 'runClickPlan') return `vn_ui_click_plan_begin(vn_bp_interaction_plan(${py(node.properties.planId)}, vn_bp_task${scenePageId ? ', ' + py(scenePageId) : ''}), ${args}, task=vn_bp_task)`;
  const page = py(node.properties.pageId || 'ui:messageBox');
  return node.type === 'finishDataDialog' ? `vn_ui_dialog_finish(${page}, ${py(node.properties.actionId)}, ${args}, task=vn_bp_task)` : `vn_ui_dialog_begin(${page}, ${args}, task=vn_bp_task)`;
}

export function blueprintInteractionOutputIds(node: BlueprintNode): string[] {
  return node.pins.filter(pin => pin.direction === 'output' && pin.id.startsWith('out_')).map(pin => pin.id.slice(4));
}

export function blueprintInteractionSlot(nodeId: string, pin: string) { return 'vn_bp_interaction_' + pin + '_' + nodeId; }
