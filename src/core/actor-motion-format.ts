import type { BlueprintNode, Character, StageAction } from './model';
import { commandSignature } from './command-parameters';
import { bindArguments } from './text-arguments';

export function characterUsesUniversalMotion(character: Pick<Character, 'actorMotions' | 'defaultActorMotions'>) {
  return !!character.actorMotions?.some(motion => motion.phase === 'any' || Object.values(motion.curves).some(frames => frames?.some(frame => frame.mode !== undefined))) || Object.entries(character.defaultActorMotions ?? {}).some(([phase, call]) => !!call && (call.blend !== undefined || character.actorMotions?.some(item => item.id === call.id && item.phase !== phase)));
}

export function actionUsesUniversalMotion(action: StageAction) {
  return action.kind === 'playActorMotion' || (action.kind === 'show' || action.kind === 'hide') && !!action.actorMotion && action.actorMotion.blend !== undefined || action.kind === 'show' && !!action.actorExitMotion && action.actorExitMotion.blend !== undefined;
}

export function nodeUsesUniversalMotion(node: Pick<BlueprintNode, 'type' | 'properties'>): boolean {
  if (node.type === 'sceneAction') return commandUsesUniversalMotion(String(node.properties.command ?? ''));
  if (node.type === 'savedAction' && typeof node.properties.action === 'string') { try { return actionUsesUniversalMotion(JSON.parse(node.properties.action) as StageAction); } catch { return false; } }
  if (node.type !== 'showCharacter' && node.type !== 'hideCharacter') return false;
  return [node.properties.actorMotion, node.properties.actorExitMotion].some(raw => { try { const call = typeof raw === 'string' && raw ? JSON.parse(raw) : raw; return !!call && typeof call === 'object' && 'blend' in call; } catch { return false; } });
}

export function commandUsesUniversalMotion(command: string) {
  const parts = command.trim().match(/^[@／/]?\s*([^\s:：]+)(?:[:：]\s*|\s+)(.*)$/);
  if (!parts) return false;
  const signature = commandSignature(parts[1]);
  if (signature?.name === '播放角色动画') return true;
  if (signature?.name !== '显示角色' && signature?.name !== '隐藏角色') return false;
  const { values } = bindArguments(parts[2], signature.parameters, true);
  return signature.parameters.some((field, index) => /动画关系$/.test(field.name) && !!values[index]);
}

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
