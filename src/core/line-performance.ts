import { actorKey } from './actor-instance';
import { resolveActorClip, resolvePreviewActorMotions } from './actor-motion';
import { makeId, type LineCueAction, type LinePerformance, type LinePerformanceCue, type LinePerformanceTrack, type Project, type StageAction } from './model';
import { actionTiming } from './performance-timing';
import { lineStoryCueProblem } from './line-story-cue';
import { expandStageActions } from './stage-action-expansion';

export const lineTrackLabels = { actor: '角色', image: '图片', sound: '音效', command: '指令', dialogue: '台词', voice: '配音' } as const;
export const lineCueTime = (seconds: number) => Number.isFinite(seconds) ? Math.max(0, Math.round(seconds * 1000) / 1000) : 0;

export function createLinePerformance(id = makeId('sheet')): LinePerformance {
  return { kind: 'linePerformance', id, name: '本句演出', waitForEnd: false, tracks: [], cues: [] };
}

export function orderedLineCues(sheet: LinePerformance): LinePerformanceCue[] {
  return [...sheet.cues].sort((left, right) => left.at - right.at);
}

function stepDuration(project: Project | undefined, action: StageAction): number {
  if (!project) return actionTiming(action).duration;
  try {
    if (action.kind === 'playActorMotion') return resolveActorClip(project, action).duration;
    if (action.kind === 'show' || action.kind === 'hide') resolvePreviewActorMotions(project, action);
  } catch { return 0; }
  return actionTiming(action).duration;
}

export function holdsLineCursor(waitForEnd: boolean, kind: string, wait: boolean) {
  return waitForEnd || kind === 'chapter' && wait;
}

export function lineCueGroup(project: Project | undefined, cue: Pick<LinePerformanceCue, 'at' | 'action'>, waitForEnd: boolean, expanded?: readonly StageAction[]) {
  const actions = expanded ?? (project && (cue.action.kind === 'effect' || cue.action.kind === 'characterFeature')
    ? expandStageActions(project, [cue.action]).actions : [cue.action]);
  let cursor = cue.at, end = cursor, hold = waitForEnd ? cursor : 0;
  const steps = actions.map(source => {
    const at = cursor, duration = stepDuration(project, source), { wait } = actionTiming(source);
    end = Math.max(end, at + duration);
    if (holdsLineCursor(waitForEnd, source.kind, wait)) hold = Math.max(hold, at + duration);
    if (wait) cursor += duration;
    const action = source.kind === 'chapter' && wait ? { ...source, wait: false } : source;
    return { at, action, duration, wait };
  });
  return { steps, end, hold, cursor };
}

export function lineCueDuration(project: Project, action: LineCueAction): number {
  if (action.kind !== 'effect' && action.kind !== 'characterFeature') return stepDuration(project, action);
  return lineCueGroup(project, { at: 0, action }, false).end;
}

export function linePerformanceDuration(project: Project, sheet: LinePerformance): number {
  return sheet.cues.reduce((end, cue) => Math.max(end, cue.at + lineCueDuration(project, cue.action)), 0);
}

export function addLineTrack(sheet: LinePerformance, kind: LinePerformanceTrack['kind'], options: Partial<Pick<LinePerformanceTrack, 'name' | 'characterId' | 'instanceId'>> = {}): LinePerformanceTrack {
  if (kind === 'dialogue' || kind === 'voice') {
    const existing = sheet.tracks.find(track => track.kind === kind);
    if (existing) return existing;
  }
  if (sheet.tracks.length >= 128) throw new Error('每个本句演出最多可添加 128 条轨道。');
  const track = { id: makeId('track'), kind, ...options, name: options.name || lineTrackLabels[kind] };
  sheet.tracks.push(track);
  return track;
}

export function putLineCue(sheet: LinePerformance, trackId: string, seconds: number, action: LineCueAction): LinePerformanceCue {
  if (!sheet.tracks.some(track => track.id === trackId)) throw new Error('找不到触发点所属轨道。');
  const at = lineCueTime(seconds);
  if (action.kind === 'lineText' || action.kind === 'lineVoice') {
    const existing = sheet.cues.find(cue => cue.action.kind === action.kind);
    if (existing) { existing.trackId = trackId; existing.at = at; return existing; }
  }
  if (sheet.cues.length >= 1024) throw new Error('每个本句演出最多可添加 1024 个触发点。');
  const cue = { id: makeId('cue'), trackId, at, action };
  sheet.cues.push(cue);
  return cue;
}

export function shiftLineCueOrder(sheet: LinePerformance, id: string, direction: -1 | 1): boolean {
  const index = sheet.cues.findIndex(cue => cue.id === id);
  if (index < 0) return false;
  for (let other = index + direction; other >= 0 && other < sheet.cues.length; other += direction) {
    if (sheet.cues[other].at !== sheet.cues[index].at) continue;
    [sheet.cues[other], sheet.cues[index]] = [sheet.cues[index], sheet.cues[other]];
    return true;
  }
  return false;
}

export function linePerformanceOwnerProblems(actions: readonly StageAction[]): string[] {
  const ids = new Set<string>(), markers = new Set<string>(), problems = new Set<string>();
  for (const action of actions) if (action.kind === 'linePerformance') {
    if (ids.has(action.id)) problems.add('同一句中存在两个标识相同的本句演出。请保留其中一张或重新创建副本。');
    ids.add(action.id);
    const kinds = new Set(action.cues.map(cue => cue.action.kind));
    for (const [kind, label] of [['lineText', '台词'], ['lineVoice', '配音']] as const) if (kinds.has(kind)) {
      if (markers.has(kind)) problems.add(`本句${label}不能在不同演出中重复触发。请只保留一个触发点。`);
      markers.add(kind);
    }
  }
  return [...problems];
}

export function linePerformanceProblems(project: Project, sheet: LinePerformance): string[] {
  const problems = new Set<string>();
  for (const track of sheet.tracks) if (track.kind === 'actor' && (!track.characterId || !project.characters.some(character => character.id === track.characterId))) problems.add(`“${track.name}”没有有效的角色。`);
  for (const [kind, label] of [['lineText', '台词'], ['lineVoice', '配音']] as const) if (sheet.cues.filter(cue => cue.action.kind === kind).length > 1) problems.add(`本句${label}不能设置两个触发点。`);
  const tracks = new Map(sheet.tracks.map(track => [track.id, track]));
  const intervals = new Map<string, Map<string, number>>();
  for (const cue of orderedLineCues(sheet)) {
    const action = cue.action, track = tracks.get(cue.trackId);
    if (!track) { problems.add('存在没有所属轨道的触发点。'); continue; }
    if (action.kind === 'storyCue') {
      if (track.kind !== 'command') problems.add('剧情指令只能放在指令轨上。');
      const problem = lineStoryCueProblem(project, action);
      if (problem) problems.add(problem);
    }
    if (track.kind === 'actor' && 'characterId' in action && action.characterId && (action.characterId !== track.characterId || 'instanceId' in action && actorKey(action as { characterId: string; instanceId?: string }) !== actorKey({ characterId: track.characterId!, instanceId: track.instanceId }))) problems.add(`“${track.name}”中的角色指令指向了其他实例。`);
    if (action.kind !== 'playActorMotion') continue;
    let clip: ReturnType<typeof resolveActorClip>;
    try { clip = resolveActorClip(project, action); } catch (error) { problems.add(error instanceof Error ? error.message : '角色动画不存在。'); continue; }
    const owner = actorKey(action), ends = intervals.get(owner) ?? new Map<string, number>();
    intervals.set(owner, ends);
    for (const [property, frames] of Object.entries(clip.curves)) if (frames?.length) {
      if ((ends.get(property) ?? -1) > cue.at + .000001) problems.add(`“${track.name}”在 ${cue.at} 秒有两个片段同时控制角色的${({ x: '横向位置', y: '纵向位置', scale: '缩放', rotation: '旋转', opacity: '不透明度' } as Record<string, string>)[property] ?? property}。`);
      ends.set(property, Math.max(ends.get(property) ?? 0, cue.at + clip.duration));
    }
  }
  return [...problems];
}
