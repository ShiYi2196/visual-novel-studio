import { actorKey, type ShowActor } from './actor-instance';
import { combinedActorMotionDuration, previewActorMotions, previewFocusDuration } from './actor-motion';
import { actorTransitionSeconds, sameActorPose } from './actor-transitions';
import { hasBoundBlueprintInputs } from './blueprint-input-bindings';
import { lineCueGroup, orderedLineCues } from './line-performance';
import { lineStoryCueProblem } from './line-story-cue';
import type { LineCueAction, LinePerformance, LinePerformanceCue, Project, StageAction, StoryLine } from './model';
import { actionTiming } from './performance-timing';
import type { PreviewActionContext, PreviewActionIterator } from './preview-actions';
import { advancePreviewVisual, previewVisualAction, type PreviewVisual } from './preview-visuals';
import { projectGraphs } from './project-resources';
import { expandStageActions } from './stage-action-expansion';
import { maxScheduledStageCues } from './stage-playback';
import { objectEventBlueprintCandidate, storyBlueprintLiteralProblem } from './story-event-blueprint';
import { updatePreviewGameData } from './ui-preview-game-data';

type Clock = NonNullable<PreviewActionContext['storyObjects']>;
type Call = Extract<StageAction, { kind: 'blueprint' }>;
type Run = (action: Call, context: PreviewActionContext) => { iterator: PreviewActionIterator; failed: () => boolean };
type Timing = {
  steps: { action: StageAction; at: number; order: number }[];
  end: number; hold: number; cursor: number; unknownOrder?: number;
};
type Expansion = { actions: StageAction[]; unknown: boolean; timing?: Timing };
type Pending = { at: number; resume: () => void; reject: () => void };
export type PreviewLineSource = { nodeId: string; line: StoryLine; visuals?: ReadonlyMap<string, PreviewVisual>; selected?: boolean };

const expansions = new WeakMap<LinePerformanceCue, Expansion>();
const sequence = new WeakMap<StageAction, { order: number; wait: number }>();
export const previewLineCueExpansion = (cue: LinePerformanceCue) => expansions.get(cue);
export const previewLineActionTiming = (action: StageAction) => sequence.get(action);

export function preparePreviewCues(project: Project, sheet: LinePerformance, prepare: (entry: LineCueAction) => LineCueAction) {
  for (const cue of sheet.cues) {
    const result: Expansion = { actions: [], unknown: false };
    expansions.set(cue, result);
    try {
      const expanded = cue.action.kind === 'effect' || cue.action.kind === 'characterFeature'
        ? expandStageActions(project, [cue.action], '本句预演') : { actions: [cue.action], problems: [] };
      if (expanded.problems.length) { result.unknown = true; continue; }
      for (const entry of expanded.actions) {
        if (entry.kind === 'linePerformance') { result.unknown = true; break; }
        result.actions.push(prepare(entry));
      }
    } catch { result.unknown = true; }
  }
}

function changes<Value>(current: Record<string, Value> | undefined, next: Record<string, Value> | undefined) {
  const result: Record<string, Value> = {};
  if (next) for (const [id, value] of Object.entries(next)) if (current?.[id] !== value) result[id] = value;
  return result;
}

const seconds = (value: number) => value < 4096 ? Math.round(value * 1e12) / 1e12 : value;
const missingMediaTime = (action: StageAction) => action.kind === 'visual' && action.content === 'video'
  && !action.persistent && !action.loop && action.duration > 0 && action.sourceDuration === undefined;

export function previewLineActor(context: PreviewActionContext, action: StageAction) {
  if (action.kind === 'show' || action.kind === 'hide' || action.kind === 'animate' || action.kind === 'playActorMotion') return context.actors.get(actorKey(action));
}

export function createLineCuePreview(project: Project, owner: PreviewActionContext, initialClock: Clock, initialOrder: number, run: Run, source?: PreviewLineSource) {
  let context = owner, clock = initialClock, order = initialOrder, stopped = false, deadline = clock.seconds, budget = 4096;
  let displayed = false;
  let timedText = source?.line.actions.some(action => action.kind === 'linePerformance' && action.cues.some(cue => cue.action.kind === 'lineText'));
  const pending: Pending[] = [];
  const live = new Set<PreviewActionIterator>();
  const visuals = new Map<string, { item: PreviewVisual; at: number }>();
  for (const [id, item] of source?.visuals ?? []) visuals.set(id, { item, at: clock.seconds });
  const stageWait = (action: StageAction, wait: number, previousActor?: ShowActor) => {
    if ((action.kind === 'hide' || action.kind === 'animate' || action.kind === 'playActorMotion') && !previousActor) return 0;
    if (action.kind === 'show' && action.wait !== false && action.actorTransitions && previewFocusDuration(action) === undefined) {
      const retained = previousActor?.characterId === action.characterId;
      const motion = previewActorMotions(action)?.motion;
      if (retained && !motion?.replay && sameActorPose(previousActor, action)) return 0;
      const rule = action.actorTransitions[retained ? 'expression' : 'enter'];
      if (rule) {
        const duration = actorTransitionSeconds(rule);
        return motion && (!retained || motion.replay) ? combinedActorMotionDuration(motion, duration) : duration;
      }
    }
    if (action.kind === 'background') visuals.clear();
    if (action.kind !== 'visual' && action.kind !== 'hideVisual') return wait;
    const previous = visuals.get(action.instanceId);
    const state = previous && advancePreviewVisual(previous.item, clock.seconds - previous.at);
    const transition = previewVisualAction(state, action);
    if (transition.item) visuals.set(action.instanceId, { item: transition.item, at: clock.seconds });
    else visuals.delete(action.instanceId);
    if (action.kind === 'hideVisual') return action.wait !== false ? transition.seconds : 0;
    const timing = actionTiming(action);
    return timing.wait ? timing.duration : action.transitionWait ? transition.seconds : 0;
  };
  const dialogue = () => {
    if (displayed || !source || source.line.silent) return;
    displayed = true;
    const data = { variables: {}, gameData: context.gameData };
    updatePreviewGameData(project, data, source.nodeId, source.line);
    context.gameData = data.gameData;
    if (Object.keys(data.variables).length) clock.cue(context, { variables: data.variables });
  };
  const schedule = (at: number, resume: () => void, reject: () => void) => {
    if (!Number.isFinite(at) || pending.length >= maxScheduledStageCues) { reject(); return; }
    at = seconds(at);
    let left = 0, right = pending.length;
    while (left < right) {
      const middle = (left + right) >>> 1;
      if (pending[middle].at <= at) left = middle + 1;
      else right = middle;
    }
    pending.splice(left, 0, { at, resume, reject });
  };
  const advance = (until: number) => {
    deadline = seconds(until);
    while (!stopped && pending.length && pending[0].at <= deadline) {
      const next = pending.shift()!;
      if (!clock.advanceTo(context, next.at)) { next.reject(); break; }
      if (--budget < 0) { next.reject(); break; }
      try { next.resume(); } catch { next.reject(); }
    }
    if (!stopped && Number.isFinite(deadline) && !clock.advanceTo(context, deadline)) stopped = true;
  };
  const register = (sheet: LinePerformance) => {
    const start = clock.seconds;
    let hold = 0;
    for (const cue of orderedLineCues(sheet)) {
      const prepared = expansions.get(cue)!;
      const group = lineCueGroup(project, cue, sheet.waitForEnd, prepared.actions);
      if (group.steps.some(step => step.action.kind === 'lineText')) timedText = true;
      const timing: Timing = { steps: [], end: group.end, hold: group.hold, cursor: cue.at };
      const result: Expansion = { actions: [], unknown: false, timing };
      expansions.set(cue, result);
      hold = Math.max(hold, group.hold);
      const relativeTime = () => seconds(clock.seconds - start);
      const reject = () => {
        result.unknown = context.incomplete = stopped = true;
        timing.cursor = relativeTime();
        timing.unknownOrder = order++;
        clock.interrupt();
      };
      const present = (action: StageAction, fromCall = false) => {
        const at = relativeTime();
        if (missingMediaTime(action) && (actionTiming(action).wait || !fromCall && sheet.waitForEnd)) { reject(); return 0; }
        const previous = previewLineActor(context, action);
        const wait = stageWait(action, clock.cue(context, { action, fromCall }), previous);
        if (clock.unavailable || !Number.isFinite(wait)) { reject(); return 0; }
        if (action.kind === 'lineText' || action.kind === 'startDialogue' && !timedText) dialogue();
        const displayed = action.kind === 'chapter' && wait > 0 ? { ...action, wait: false } : action;
        result.actions.push(displayed);
        timing.steps.push({ action: displayed, at, order: order++ });
        const duration = actionTiming(action);
        timing.end = Math.max(timing.end, seconds(at + (fromCall && duration.wait ? wait : Math.max(wait, duration.duration))));
        return wait;
      };
      const launch = (action: Call) => {
        const graph = projectGraphs(project).find(candidate => candidate.id === action.blueprintId);
        if (!graph || !objectEventBlueprintCandidate(graph) || storyBlueprintLiteralProblem(project, graph, action.inputs)
          || hasBoundBlueprintInputs(action) || Object.keys(action.outputs ?? {}).length) { reject(); return; }
        const branch: PreviewActionContext = { variables: {}, actors: new Map(), incomplete: false, yieldStageActions: true,
          speakerId: context.speakerId, time: () => clock.seconds };
        const runner = run(action, branch);
        live.add(runner.iterator);
        const resume = () => {
          timing.cursor = Math.max(timing.cursor, relativeTime());
          while (!stopped) {
            branch.variables = { ...context.variables };
            branch.actors = new Map(context.actors);
            branch.preferences = { ...context.preferences };
            branch.characterVolumes = { ...context.characterVolumes };
            branch.gameData = context.gameData;
            const step = runner.iterator.next();
            const stage = !step.done && step.value.kind === 'stage' ? step.value.action : undefined;
            if (branch.incomplete || runner.failed() || !step.done && !stage
              || stage && ['linePerformance', 'storyCue', 'lineText', 'lineVoice'].includes(stage.kind)) { reject(); return; }
            const variables = changes(context.variables, branch.variables);
            const preferences = changes(context.preferences, branch.preferences);
            const characterVolumes = changes(context.characterVolumes, branch.characterVolumes);
            if (Object.keys(variables).length || Object.keys(preferences).length || Object.keys(characterVolumes).length) {
              clock.cue(context, { variables, preferences, characterVolumes });
            }
            if (!stage) { live.delete(runner.iterator); return; }
            const wait = present(stage, true);
            if (wait > 0) {
              const next = seconds(clock.seconds + wait);
              if (sheet.waitForEnd) {
                timing.hold = Math.max(timing.hold, seconds(next - start));
                deadline = Math.max(deadline, next);
              }
              schedule(next, resume, reject);
              return;
            }
          }
        };
        resume();
      };
      if (prepared.unknown) { schedule(start + cue.at, reject, reject); continue; }
      for (const { action, at } of group.steps) schedule(start + at, () => {
        if (action.kind === 'blueprint') { launch(action); return; }
        if (action.kind === 'storyCue' && lineStoryCueProblem(project, action)) { reject(); return; }
        present(action);
        if (action.kind === 'storyCue' && action.command.operation === 'route') stopped = true;
      }, reject);
    }
    advance(start + hold);
  };
  return {
    stopped: () => stopped,
    action(action: StageAction, previous?: ShowActor) {
      const timing = { order: order++, wait: 0 };
      sequence.set(action, timing);
      if (action.kind === 'linePerformance') register(action);
      else {
        if (action.kind === 'startDialogue' && !timedText) dialogue();
        if (missingMediaTime(action) && actionTiming(action).wait) { context.incomplete = stopped = true; return; }
        timing.wait = stageWait(action, clock.present(context, action), previous);
        if (!Number.isFinite(timing.wait)) { context.incomplete = stopped = true; return; }
        advance(clock.seconds + timing.wait);
      }
    },
    finish(interrupted: boolean) {
      try {
        if (!stopped && !interrupted && !timedText) dialogue();
        if (!stopped && !interrupted && pending.length) {
          if (!source?.line.silent) {
            context = { ...owner, variables: { ...owner.variables }, actors: new Map(owner.actors),
              preferences: { ...owner.preferences }, characterVolumes: { ...owner.characterVolumes } };
            clock = initialClock.future();
          }
          advance(Infinity);
          if (context.incomplete && source?.selected !== false) owner.incomplete = true;
        }
      } finally {
        for (const iterator of live) iterator.return();
        live.clear();
        pending.length = 0;
      }
    },
  };
}
