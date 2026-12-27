import { parameterSuits } from './game-data';
import type { ExtensionCapabilityRegistry } from './extension-capabilities';
import type { GamePresetStoryNode } from './game-presets';
import { makeId, newNode, type NodeKind, type Project, type StoryNode } from './model';

export type GameCallTarget = { template: 'preset' | 'custom'; id: string };
export type StoryNodeCreation = Exclude<NodeKind, 'minigame'> | GameCallTarget;

export function gameCallTargets(project: Project, registry?: ExtensionCapabilityRegistry) {
  return [
    ...(project.gamePresets ?? []).filter(preset => !registry || registry.canAdd(preset.id)).map(preset => ({ template: 'preset' as const, id: preset.id, name: preset.name })),
    ...(project.minigames ?? []).map(game => ({ template: 'custom' as const, id: game.id, name: game.name })),
  ];
}

export function gameCallResource(project: Project, target: GameCallTarget) {
  const resources = target.template === 'preset' ? project.gamePresets : project.minigames;
  return resources?.find(item => item.id === target.id);
}

export function bindGameCall(project: Project, node: GamePresetStoryNode, target: GameCallTarget) {
  const resource = gameCallResource(project, target);
  if (!resource) throw new Error('选中的玩法已不存在，请重新选择。');
  if (node.template === target.template && (target.template === 'preset' ? node.presetId : node.minigameId) === resource.id) return;
  const previous = node.template === 'preset' ? project.gamePresets?.find(item => item.id === node.presetId)
    : node.template === 'custom' ? project.minigames?.find(item => item.id === node.minigameId) : undefined;
  if (!node.name || node.name === previous?.name || node.name === '自定义小游戏') node.name = resource.name;
  if (!node.title || node.title === previous?.name || node.title === '自定义小游戏') node.title = resource.name;
  if (node.template === 'password' || node.template === 'timedClicks') {
    node.prompt = '';
    node.password = '';
    node.caseSensitive = false;
    node.attempts = 3;
    node.targetClicks = 5;
    node.timeLimit = 10;
  }
  node.template = target.template;
  delete node.presetId;
  delete node.presetInputs;
  delete node.presetOutputs;
  delete node.minigameId;
  if (target.template === 'preset') node.presetId = resource.id;
  else node.minigameId = resource.id;
}

export function createStoryNode(project: Project, sceneId: string, choice: StoryNodeCreation): StoryNode {
  if (typeof choice === 'object') {
    const node = newNode('minigame', sceneId);
    if (node.kind !== 'minigame') throw new Error('无法创建玩法调用。');
    bindGameCall(project, node, choice);
    node.prompt = '';
    return node;
  }
  if (choice === 'chapterTitle') return { ...newNode('passage', sceneId), kind: 'passage', name: '独立演出',
    lines: [{ id: makeId('line'), text: '', silent: true, actions: [] }] };
  const variable = project.variables.find(item => parameterSuits(item, choice === 'set' ? 'write' : 'read'));
  return newNode(choice, sceneId, variable?.id);
}
