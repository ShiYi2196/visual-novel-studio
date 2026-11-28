import type { BlueprintNode, Character, StageAction } from './model';
import { commandSignature } from './command-parameters';
import { bindArguments } from './text-arguments';

export function characterHasActorMotion(character: Pick<Character, 'actorMotions' | 'defaultActorMotions'>): boolean {
  return !!character.actorMotions?.length || character.defaultActorMotions?.enter !== undefined || character.defaultActorMotions?.exit !== undefined;
}

export function actionHasActorMotion(action: StageAction): boolean {
  return action.kind === 'show' ? action.actorMotion !== undefined || action.actorExitMotion !== undefined : action.kind === 'hide' && action.actorMotion !== undefined;
}

export function nodeHasActorMotion(node: Pick<BlueprintNode, 'type' | 'properties'>): boolean {
  const { actorMotion, actorExitMotion, action, command } = node.properties;
  const present = (value: unknown) => value !== undefined && value !== null && value !== '';
  if (node.type === 'showCharacter') return present(actorMotion) || present(actorExitMotion);
  if (node.type === 'hideCharacter') return present(actorMotion);
  if (node.type === 'sceneAction' && typeof command === 'string') {
    const parts = command.trim().match(/^[@／/]?\s*([^:：]+?)\s*[:：]\s*(.*)$/) ?? command.trim().match(/^[@／/]?\s*([^\s:：]+)\s+(.*)$/);
    if (!parts) return false;
    const signature = commandSignature(parts[1]);
    if (signature?.name !== '显示角色' && signature?.name !== '隐藏角色') return false;
    const { values } = bindArguments(parts[2], signature.parameters, true);
    return signature.parameters.some((parameter, index) => /^(?:入场|离场)动画/.test(parameter.name) && !!values[index]);
  }
  if (node.type !== 'savedAction' || typeof action !== 'string' || !/"actor(?:Exit)?Motion"/.test(action)) return false;
  try {
    const saved = JSON.parse(action) as StageAction | null;
    return !!saved && actionHasActorMotion(saved);
  } catch { return false; }
}
