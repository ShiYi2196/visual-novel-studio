import { actorInstanceLabel, actorKey, actorReference, type ActorReference } from './actor-instance';
import { characterActorMotions, resolveActorClip, type PlayActorMotion } from './actor-motion';
import { addActorMotionStarter } from './actor-motion-starters';
import { linePreviewSnapshot, type PreviewSelection } from './line-preview';
import type { ActorMotionDefinition, Project, StoryLine } from './model';
import { lineAuthoringProjectFormat, requireProjectFormat } from './project-format';
import { sameProjectValue } from './project-history';
import { cloneData, projectReadSnapshot } from './project-mutation';
import { storyAssetLine } from './story-asset-drop';

export type PassageActorMotion = {
  projectId: string; selection: PreviewSelection; speakerId?: string;
  actor: ActorReference; key: string; label: string; motions: ActorMotionDefinition[]; canCreate: boolean;
  index: number; current?: PlayActorMotion; problem?: string;
};

export type PassageActorMotionChange =
  | { kind: 'set'; motionId: string; wait: boolean }
  | { kind: 'starter'; starterId: string; wait: boolean }
  | { kind: 'remove' };

const missingLine = '找不到这句对白，请重新选择台词。';
const changed = '在场角色或播放指令已改变，请重新选择。';
const complexLine = '这句含有时间轴或共享演出，请在对白上方的演出指令中调整动画。';
const manualMotion = '这个角色实例已使用手动关键帧，请在对白上方的演出指令中调整。';

function motionSlot(line: StoryLine, actor: ActorReference, insertAt: number): Pick<PassageActorMotion, 'index' | 'current' | 'problem'> {
  const key = actorKey(actor);
  let index = insertAt, current: PlayActorMotion | undefined;
  for (const [position, action] of line.actions.entries()) {
    if (action.kind !== 'playActorMotion' && action.kind !== 'animate') continue;
    if (actorKey(action) !== key) continue;
    if (action.characterId !== actor.characterId) return { index, problem: '这个实例名还用于其他角色，请在演出指令中核对。' };
    if (action.kind === 'animate' || action.motion.source === 'inline') return { index, problem: manualMotion };
    if (current) return { index, problem: '这个角色实例有多条播放指令，请在对白上方逐条调整。' };
    current = action;
    index = position;
  }
  const replaced = line.actions.slice(index + 1).some(action => action.kind === 'background'
    || (action.kind === 'show' || action.kind === 'hide') && actorKey({ characterId: action.characterId || line.speakerId || '', instanceId: action.instanceId }) === key);
  if (replaced || current && index >= insertAt) {
    return { index, problem: '台词开始后还有动画，或播放后又切换了场景、立绘。请在演出指令中核对顺序。' };
  }
  return { index, current: current && cloneData(current) };
}

export function passageActorMotions(project: Project, selection: PreviewSelection, read = linePreviewSnapshot) {
  const line = storyAssetLine(project, selection);
  if (!line) throw new Error(missingLine);
  const start = line.actions.findIndex(action => action.kind === 'startDialogue');
  const insertAt = start < 0 ? line.actions.length : start;
  const snapshot = read(project, selection, insertAt);
  if (!snapshot.line) throw new Error(missingLine);
  const complex = line.actions.some(action => ['blueprint', 'effect', 'characterFeature', 'linePerformance', 'storyCue', 'lineText', 'lineVoice'].includes(action.kind));
  const { nodeId, lineId, routeChoices } = selection;
  const source = { projectId: project.id, selection: { nodeId, lineId, routeChoices: routeChoices && { ...routeChoices } }, speakerId: line.speakerId };
  const actors: PassageActorMotion[] = [];
  for (const [key, visible] of snapshot.after.actors) {
    if (snapshot.after.pendingActorExits?.has(key)) continue;
    const actor = actorReference(visible);
    const character = project.characters.find(item => item.id === actor.characterId);
    if (!character) continue;
    const namesakes = project.characters.filter(item => item.name === character.name);
    const suffix = namesakes.length > 1 ? `（同名 ${namesakes.indexOf(character) + 1}）` : '';
    const label = `${character.name}${suffix} · ${actorInstanceLabel(actor.instanceId)}`;
    const slot = motionSlot(line, actor, insertAt);
    actors.push({ ...source, actor, key, label, motions: characterActorMotions(project, actor.characterId), canCreate: (character.actorMotions?.length ?? 0) < 64, ...slot,
      problem: complex ? complexLine : slot.problem });
  }
  const absent = line.actions.some(action => action.kind === 'playActorMotion' && !actors.some(item => item.key === actorKey(action) && item.actor.characterId === action.characterId));
  const notice = absent ? '本句还有不在场角色的播放指令，请在对白上方查看。'
    : !actors.length && complex ? complexLine
    : snapshot.context.incomplete ? '预览未能还原全部演出，仅列出可确认的在场角色。'
    : snapshot.routeDecisions.length ? '在场角色按当前预览分支列出，其他分支仍共用这句指令。' : undefined;
  return { actors, notice };
}

export function changePassageActorMotion(project: Project, expected: PassageActorMotion, change: PassageActorMotionChange) {
  if (expected.projectId !== project.id || actorKey(expected.actor) !== expected.key) throw new Error(changed);
  const snapshot = projectReadSnapshot(project);
  const { actors } = passageActorMotions(snapshot, expected.selection);
  const target = actors.find(item => item.key === expected.key && item.actor.characterId === expected.actor.characterId);
  if (!target) throw new Error(changed);
  if (target.problem) throw new Error(target.problem);
  if (expected.problem || target.index !== expected.index || target.speakerId !== expected.speakerId || !sameProjectValue(target.current, expected.current)) throw new Error(changed);
  const line = storyAssetLine(project, expected.selection)!;
  const { current, index, actor } = target;
  if (change.kind === 'remove') {
    if (!current) throw new Error('这个角色实例在本句没有播放指令。');
    if (current.afterBlueprintId || current.afterBlueprintInputs) throw new Error('请先在「对象事件」中解除这条指令的绑定，再移除动画。');
    line.actions.splice(index, 1);
    return;
  }
  if (typeof change.wait !== 'boolean') throw new Error('请选择是否等待动画结束。');
  let motion: ActorMotionDefinition;
  if (change.kind === 'starter') {
    motion = addActorMotionStarter(project, actor.characterId, change.starterId);
  } else {
    const matches = target.motions.filter(motion => motion.id === change.motionId);
    if (matches.length !== 1 || !sameProjectValue(matches[0], expected.motions.find(motion => motion.id === change.motionId))) {
      throw new Error('角色动画不可用或已改变，请重新选择。');
    }
    motion = matches[0];
  }
  const previous = current?.motion.source === 'preset' ? current.motion : undefined;
  const next: PlayActorMotion = {
    kind: 'playActorMotion', ...actor, ...current, wait: change.wait,
    motion: { ...previous, source: 'preset', id: motion.id },
  };
  if (change.kind === 'set') resolveActorClip(snapshot, next);
  if (sameProjectValue(current, next)) return;
  line.actions.splice(index, current ? 1 : 0, next);
  requireProjectFormat(project, lineAuthoringProjectFormat);
}
