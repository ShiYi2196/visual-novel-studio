import { effectiveCharacter, makeId, type ActorMotionDefinition, type Character, type Project } from './model';
import { lineAuthoringProjectFormat, requireProjectFormat } from './project-format';

function movement(points: readonly [number, number][]) {
  return points.map(([at, value]) => ({ at, value, mode: 'add' as const, easing: 'ease' as const }));
}

const starters = [
  { id: 'nod', name: '点头', duration: .48, curves: () => ({
    y: movement([[0, 0], [.42, .027], [.86, -.003], [1, 0]]), scale: movement([[0, 0], [.42, -.012], [1, 0]]),
  }) },
  { id: 'shake', name: '摇头', duration: .62, curves: () => ({
    rotation: movement([[0, 0], [.18, -1.4], [.43, 1.4], [.68, -.9], [.88, .4], [1, 0]]),
  }) },
  { id: 'hop', name: '轻跳', duration: .56, curves: () => ({
    y: movement([[0, 0], [.14, .01], [.46, -.058], [.81, .006], [1, 0]]),
  }) },
  { id: 'lean', name: '歪头', duration: .92, curves: () => ({
    rotation: movement([[0, 0], [.3, 3], [.65, 3], [1, 0]]), x: movement([[0, 0], [.3, -.012], [.65, -.012], [1, 0]]),
  }) },
  { id: 'surprise', name: '吃惊', duration: .44, curves: () => ({
    y: movement([[0, 0], [.24, -.028], [.7, .005], [1, 0]]), scale: movement([[0, 0], [.24, .035], [1, 0]]),
  }) },
];

export const actorMotionStarters: readonly { id: string; name: string; duration: number }[] = starters.map(({ id, name, duration }) => ({ id, name, duration }));

export function createActorMotionStarter(character: Pick<Character, 'actorMotions'>, starterId: string): ActorMotionDefinition {
  const starter = starters.find(item => item.id === starterId);
  if (!starter) throw new Error('找不到这个常用动作，请重新选择。');
  const names = new Set(character.actorMotions?.map(item => item.name.trim()));
  let name = starter.name;
  for (let number = 2; names.has(name); number++) name = `${starter.name} ${number}`;
  return { id: makeId('actor_motion'), name, duration: starter.duration, amount: 1, phase: 'any', curves: starter.curves() };
}

export function addActorMotionStarter(project: Project, characterId: string, starterId: string) {
  const character = project.characters.find(item => item.id === characterId);
  if (!character) throw new Error('这个角色已不存在，请重新选择。');
  if ((character.actorMotions?.length ?? 0) >= 64) throw new Error('该角色已有 64 段动画，请选择已有动画或先整理角色动画库。');
  const motion = createActorMotionStarter(effectiveCharacter(project, characterId)!, starterId);
  (character.actorMotions ??= []).push(motion);
  requireProjectFormat(project, lineAuthoringProjectFormat);
  return motion;
}
