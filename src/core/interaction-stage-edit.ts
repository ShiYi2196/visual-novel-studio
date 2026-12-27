import { commandSignature } from './command-parameters';
import { setStoryTransition, storyTransition, storyTransitionPorts } from './flow-transitions';
import { sceneInteractionTargetProblem } from './interaction-objects';
import type { InteractionHotspot, Project, StoryNode } from './model';
import { sameProjectValue } from './project-history';
import { interactionObjectProjectFormat, requireProjectFormat, sceneInteractionObjectProjectFormat } from './project-format';
import { storyObjectKey, type InteractionObjectTarget } from './story-object-schema';
import { argumentText, bindArguments } from './text-arguments';
import { rewriteCommentedRows } from './text-comments';
import { presetArgumentReference } from './text-script';

export type InteractionNode = Extract<StoryNode, { kind: 'interaction' }>;
export type HotspotRect = Pick<InteractionHotspot, 'x' | 'y' | 'width' | 'height'>;
export const hotspotLimit = 64;

export function changeInteractionRequirement(node: InteractionNode, before: InteractionHotspot, change: Pick<InteractionHotspot, 'condition' | 'characterId'>) {
  const hotspot = node.hotspots.find(item => item.id === before.id);
  if (!hotspot || !sameProjectValue(hotspot.condition, before.condition) || hotspot.characterId !== before.characterId) return;
  if ('characterId' in change) {
    if (change.characterId) hotspot.characterId = change.characterId;
    else delete hotspot.characterId;
  }
  if ('condition' in change) {
    if (change.condition) hotspot.condition = change.condition;
    else delete hotspot.condition;
  }
}

export function bindStageHotspot(project: Project, node: InteractionNode, before: InteractionHotspot, target?: InteractionObjectTarget) {
  const hotspot = node.hotspots.find(item => item.id === before.id);
  const identity = (object?: InteractionObjectTarget) => object && storyObjectKey(object);
  if (!hotspot || identity(hotspot.objectTarget) !== identity(before.objectTarget) || identity(target) === identity(before.objectTarget)) return;
  if (!target) { delete hotspot.objectTarget; return; }
  if (target.kind === 'scene' && sceneInteractionTargetProblem(project, node.sceneId, target)) return;
  hotspot.objectTarget = { ...target };
  requireProjectFormat(project, target.kind === 'scene' ? sceneInteractionObjectProjectFormat : interactionObjectProjectFormat);
}

export function addStageHotspot(node: InteractionNode, id: string, rect: HotspotRect) {
  if (node.hotspots.length >= hotspotLimit || node.hotspots.some(item => item.id === id)) return;
  const names = new Set(node.hotspots.map(item => item.name));
  let ordinal = node.hotspots.length + 1;
  while (names.has(`互动区域 ${ordinal}`)) ordinal++;
  node.hotspots.push({ id, name: `互动区域 ${ordinal}`, x: rect.x, y: rect.y, width: rect.width, height: rect.height });
}

function updateTransitionSource(project: Project, node: InteractionNode, hotspot: InteractionHotspot, name?: string) {
  if (!project.scriptText || !storyTransition(node, hotspot.id)) return;
  const parameters = commandSignature('连线过渡')!.parameters;
  const markedId = (text: string) => text.match(/【([a-z][a-z0-9_]{0,63})】$/)?.[1];
  project.scriptText.content = rewriteCommentedRows(project.scriptText.content, row => {
    const prefix = row.match(/^\s*[@／/]\s*连线过渡(?:\s*[:：]\s*|\s+)/)?.[0];
    if (!prefix) return [row];
    const { values, bindings } = bindArguments(row.slice(prefix.length), parameters);
    const owner = argumentText(values[0]).trim();
    const ownerId = markedId(owner) ?? project.nodes.find(item => item.id === owner)?.id;
    if (ownerId ? ownerId !== node.id : owner !== node.name) return [row];
    const port = argumentText(values[1]).trim();
    const portId = markedId(port) ?? storyTransitionPorts(node).find(item => item.port === port)?.port;
    if (portId ? portId !== hotspot.id : port !== hotspot.name) return [row];
    if (!name) return [];
    const { token } = bindings.find(binding => binding.index === 1)!;
    const start = prefix.length + token.valueStart;
    return [row.slice(0, start) + presetArgumentReference(name, hotspot.id) + row.slice(start + token.raw.length)];
  });
}

export function renameStageHotspot(project: Project, node: InteractionNode, before: InteractionHotspot, value: string) {
  const name = value.trim();
  if (!name || name === before.name) return;
  const hotspot = node.hotspots.find(item => item.id === before.id);
  if (!hotspot || hotspot.name !== before.name) return;
  updateTransitionSource(project, node, hotspot, name);
  hotspot.name = name;
}

export function connectStageHotspot(project: Project, node: InteractionNode, before: InteractionHotspot, target?: string) {
  if (target === before.target || target && !project.nodes.some(item => item.id === target)) return;
  const hotspot = node.hotspots.find(item => item.id === before.id);
  if (!hotspot || hotspot.target !== before.target) return;
  if (target) hotspot.target = target;
  else delete hotspot.target;
}

export function removeStageHotspot(project: Project, node: InteractionNode, id: string) {
  const index = node.hotspots.findIndex(item => item.id === id);
  if (index < 0 || node.hotspots.length <= 1) return;
  updateTransitionSource(project, node, node.hotspots[index]);
  setStoryTransition(project, node.id, id, undefined);
  node.hotspots.splice(index, 1);
}
