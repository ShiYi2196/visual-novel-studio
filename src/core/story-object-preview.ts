import {
  advanceComponentRuntimeTimers, componentMessageBudget, componentRuntimeKey, componentRuntimeLease, componentTimerBudget,
  createComponentRuntimeSnapshot, finishComponentRuntimeTimer, mountComponentRuntime, nextComponentRuntimeTimer,
  shiftComponentRuntimeMessage, type ComponentRuntimeIdentity,
} from './component-v2-state';
import { gameRuntimePreviewEnabled } from './game-runtime-preview';
import { lineCueGroup, orderedLineCues } from './line-performance';
import { lineStoryCueProblem, previewLineParameter } from './line-story-cue';
import type { ComponentValue, LinePerformanceCue, Project, StageAction, VariableValue } from './model';
import { actionTiming } from './performance-timing';
import { previewFocusDuration } from './actor-motion';
import { actorKey, type ShowActor } from './actor-instance';
import type { PlayerPreference } from './preferences';
import { hasStorySceneLifecycle } from './story-scene';
import { createRuntimeComponentExecutor, type RuntimeComponentInvocation } from './runtime-component-transaction';
import { stageObjectId } from './stage-object-schema';
import { storyObjectKey, type StoryObject } from './story-object-schema';
import type { StoryObjectTraceRecorder } from './story-object-trace';
import { visualLifetime, visualRule, visualTransitionSeconds } from './visual-transitions';

type Context = {
  variables: Record<string, VariableValue>; incomplete: boolean; actors?: Map<string, ShowActor>;
  preferences?: Partial<Record<PlayerPreference, VariableValue>>; characterVolumes?: Record<string, number>;
};
type CueEffect = { action: StageAction; fromCall?: boolean } | Pick<Context, 'variables' | 'preferences' | 'characterVolumes'>;
type TimedAction = { at: number; effect?: CueEffect };
type Expansion = (cue: LinePerformanceCue) => { actions: StageAction[]; unknown: boolean } | undefined;
type Lifetime = { line: boolean; persistent: boolean; remaining: number; exit: number };
type Prepared = ReturnType<typeof prepare>;
type Variables = Context['variables'];
type Capture = { initial: Variables; writes: { at: number; values: Variables }[] };

const residentDomain = '@game_runtime';
const storyDomain = '@story_objects';

function prepare(project: Project) {
  const executor = createRuntimeComponentExecutor(project);
  const prepared = executor.mounts.map(({ scope, hostId, id, events, binding, state }) => {
    const identity = { pageId: scope === 'story' ? storyDomain : residentDomain, pageToken: 1, hostId, mountId: id };
    const timers = Object.fromEntries(events.flatMap(event => event.event === 'timer' ? [[event.id, event.interval!]] : []));
    return { identity, graph: binding.graph, state, events, timers };
  });
  const residents = new Map((project.gameRuntime?.objects ?? []).filter(object => object.enabled !== false).map(object => [object.id, object]));
  const permanent = prepared.filter(item => item.identity.pageId === residentDomain);
  const mounted = new Map<string, typeof prepared>();
  for (const item of prepared) if (item.identity.pageId === storyDomain) {
    const group = mounted.get(item.identity.hostId) ?? [];
    group.push(item);
    mounted.set(item.identity.hostId, group);
  }
  const enabled = gameRuntimePreviewEnabled(project);
  const hosts = new Map((project.storyObjects ?? []).map(object => {
    const mounts = mounted.get(object.id) ?? [];
    return [storyObjectKey(object.target), { object, mounts }] as const;
  }));
  const subscriptions = new Map<string, { identity: ComponentRuntimeIdentity; eventId: string }[]>();
  for (const item of prepared) {
    for (const event of item.events) if (event.event === 'message' && event.message) {
      const listeners = subscriptions.get(event.message) ?? [];
      listeners.push({ identity: item.identity, eventId: event.id });
      subscriptions.set(event.message, listeners);
    }
  }
  return { executor, hosts, project, permanent, residents, enabled, subscriptions };
}

export function createStoryObjectPreview(project: Project, timeline = false) {
  if (!timeline && !hasStorySceneLifecycle(project)
    && !project.gameRuntime?.objects.some(object => object.enabled !== false && object.components.some(component =>
      component.enabled !== false && component.behavior && component.behavior.enabled !== false))) return;
  return new StoryObjectPreview(prepare(project));
}

class StoryObjectPreview {
  private snapshot = createComponentRuntimeSnapshot();
  private active = new Map<string, Lifetime>();
  private scheduled: TimedAction[] = [];
  private journal?: TimedAction[];
  private cursor = 0;
  private failed = false;
  private started = false;
  private budget = componentTimerBudget;
  private capture?: Capture;
  private trace?: StoryObjectTraceRecorder;

  constructor(private readonly prepared: Prepared) {}

  observe(trace: StoryObjectTraceRecorder) {
    this.trace = trace;
  }

  traceResult(incomplete: boolean, routeNote: string) {
    return this.trace?.finish(this.snapshot, incomplete, routeNote);
  }

  fork() {
    const branch = new StoryObjectPreview(this.prepared);
    branch.snapshot = this.snapshot;
    branch.active = new Map(this.active);
    branch.scheduled = [...this.scheduled];
    branch.cursor = this.cursor;
    branch.started = this.started;
    branch.failed = this.failed;
    branch.budget = this.budget;
    return branch;
  }

  future() {
    const sample = this.fork();
    sample.journal = this.scheduled;
    return sample;
  }

  get seconds() { return this.cursor; }
  get unavailable() { return this.failed; }

  interrupt() {
    this.journal?.push({ at: this.cursor });
  }

  advanceTo(context: Context, seconds: number) {
    this.run(context, () => this.advance(context, Math.max(this.cursor, seconds)));
    return !this.failed;
  }

  present(context: Context, action: StageAction) {
    let wait = 0;
    this.run(context, () => { wait = this.update(context, action); });
    return wait;
  }

  cue(context: Context, effect: CueEffect) {
    if (this.failed) return 0;
    this.journal?.push({ at: this.cursor, effect });
    if ('action' in effect) {
      const { action } = effect;
      if (context.actors) {
        if (action.kind === 'background' || action.kind === 'show' && previewFocusDuration(action) !== undefined) {
          for (const [id, actor] of context.actors) if (actor.lifetime !== 'persistent') context.actors.delete(id);
        }
        if (action.kind === 'show') context.actors.set(actorKey(action), action);
        if (action.kind === 'hide') context.actors.delete(actorKey(action));
      }
      return this.present(context, action);
    }
    Object.assign(context.variables, effect.variables);
    this.record(effect.variables);
    if (effect.preferences) Object.assign(context.preferences ??= {}, effect.preferences);
    if (effect.characterVolumes) Object.assign(context.characterVolumes ??= {}, effect.characterVolumes);
    return 0;
  }

  signature() {
    return [this.failed, this.started, [...this.active], this.snapshot.instances];
  }

  beginCapture(context: Context) {
    this.capture = { initial: { ...context.variables }, writes: [] };
  }

  record(values: Variables) {
    if (!this.capture || !Object.keys(values).length) return;
    const at = Math.round(this.cursor * 1000);
    const last = this.capture.writes.at(-1);
    if (last?.at === at) Object.assign(last.values, values);
    else this.capture.writes.push({ at, values: { ...values } });
  }

  prepareSample(context: Context, seconds: number) {
    if (!this.capture || seconds <= this.cursor || !Number.isFinite(seconds)) return;
    if (this.trace) {
      this.run(context, () => this.advance(context, seconds));
      return;
    }
    const sample = this.fork();
    sample.capture = this.capture;
    const copy = { variables: { ...context.variables }, incomplete: false };
    sample.run(copy, () => sample.advance(copy, seconds));
    if (copy.incomplete) context.incomplete = true;
  }

  sampleIndex(milliseconds: number) {
    if (!this.capture) return -1;
    let left = 0, right = this.capture.writes.length;
    while (left < right) {
      const middle = (left + right) >>> 1;
      if (this.capture.writes[middle].at <= milliseconds) left = middle + 1;
      else right = middle;
    }
    return left;
  }

  sampleVariables(index: number, current: Variables): Variables {
    if (!this.capture || index < 0) return current;
    const result = { ...current };
    for (let position = this.capture.writes.length - 1; position >= 0; position--) {
      const { values } = this.capture.writes[position];
      if (position >= index) for (const id of Object.keys(values)) result[id] = this.capture.initial[id];
    }
    for (let position = 0; position < index; position++) Object.assign(result, this.capture.writes[position].values);
    return result;
  }

  private run(context: Context, operation: () => void) {
    if (this.failed) return;
    try {
      if (this.prepared.executor.problems.length) throw new Error(this.prepared.executor.problems[0]);
      if (!this.started) {
        this.started = true;
        this.start(context, this.prepared.permanent);
      }
      operation();
    } catch (cause) {
      this.trace?.fail(cause);
      context.incomplete = true;
      this.failed = true;
    }
  }

  private enabled(context: Context, identity: ComponentRuntimeIdentity) {
    const resident = identity.pageId === residentDomain && this.prepared.residents.get(identity.hostId);
    return !resident || this.prepared.enabled(resident, context.variables);
  }

  private dispatch(context: Context, identity: ComponentRuntimeIdentity, eventId: string, payload?: RuntimeComponentInvocation['payload']) {
    if (!this.enabled(context, identity)) return;
    const lease = componentRuntimeLease(this.snapshot, identity);
    if (!lease) return;
    if (--this.budget < 0) throw new Error('在场事件超过本句预演上限。');
    const before = this.trace && { snapshot: this.snapshot, variables: context.variables };
    let result: ReturnType<Prepared['executor']['execute']>;
    try {
      result = this.prepared.executor.execute({ snapshot: this.snapshot, lease, eventId, payload, getVariable: id => context.variables[id] });
    } catch (cause) {
      if (before) this.trace?.event(this.cursor, identity, eventId, payload, before, undefined, cause);
      throw cause;
    }
    if (before) this.trace?.event(this.cursor, identity, eventId, payload, before, result);
    this.snapshot = result.snapshot;
    Object.assign(context.variables, result.variables);
    this.record(result.variables);
  }

  private drain(context: Context) {
    let remaining = componentMessageBudget;
    while (this.snapshot.messages.length) {
      if (--remaining < 0) throw new Error('在场消息超过预演上限。');
      const { snapshot, message } = shiftComponentRuntimeMessage(this.snapshot);
      this.snapshot = snapshot;
      if (!message) break;
      for (const listener of this.prepared.subscriptions.get(message.name) ?? []) {
        if (listener.identity.pageId !== message.pageId) continue;
        this.dispatch(context, listener.identity, listener.eventId, { messageName: message.name, message: message.payload as ComponentValue | null, source: message.sender?.hostId });
      }
    }
  }

  private start(context: Context, mounts: Prepared['permanent']) {
    for (const mount of mounts) this.snapshot = mountComponentRuntime(this.snapshot, mount.identity, mount.graph.id, mount.state, mount.timers);
    for (const mount of mounts) for (const event of mount.events) if (event.event === 'show') this.dispatch(context, mount.identity, event.id);
    this.drain(context);
  }

  private enter(context: Context, key: string, life: Lifetime) {
    const host = this.prepared.hosts.get(key);
    if (!host?.mounts.length) return;
    const present = this.active.has(key);
    this.active.set(key, life);
    if (present) return;
    this.start(context, host.mounts);
  }

  private leave(context: Context, matches: (object: StoryObject, life: Lifetime) => boolean) {
    const leaving = [...this.active].filter(([key, life]) => matches(this.prepared.hosts.get(key)!.object, life));
    if (!leaving.length) return;
    for (const [key] of leaving) for (const mount of this.prepared.hosts.get(key)!.mounts) {
      for (const event of mount.events) if (event.event === 'hide') this.dispatch(context, mount.identity, event.id);
    }
    this.drain(context);
    const instances = { ...this.snapshot.instances };
    for (const [key] of leaving) {
      this.active.delete(key);
      for (const mount of this.prepared.hosts.get(key)!.mounts) delete instances[componentRuntimeKey(mount.identity)];
    }
    this.snapshot = { ...this.snapshot, instances };
  }

  scene(context: Context, sceneId: string) {
    this.run(context, () => {
      this.leave(context, ({ target }) => target.kind === 'scene' && target.sceneId !== sceneId);
      const entering: Prepared['permanent'] = [];
      for (const [key, { object, mounts }] of this.prepared.hosts) {
        if (object.target.kind !== 'scene' || object.target.sceneId !== sceneId || !mounts.length || this.active.has(key)) continue;
        this.active.set(key, { line: false, persistent: true, remaining: Infinity, exit: 0 });
        entering.push(...mounts);
      }
      if (entering.length) this.start(context, entering);
    });
  }

  private update(context: Context, action: StageAction) {
    if (action.kind === 'storyCue' && action.command.operation === 'set' && !lineStoryCueProblem(this.prepared.project, action)) {
      const id = action.command.variableId;
      const value = previewLineParameter(action.command, context.variables[id]);
      if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('本句演出计算的参数值超出有效范围。');
      context.variables[id] = value;
      this.record({ [id]: context.variables[id] });
    } else if (action.kind === 'show' || action.kind === 'hide') {
      const target = { kind: 'actor' as const, characterId: action.characterId, instanceId: action.instanceId };
      const slot = stageObjectId(target);
      const focus = previewFocusDuration(action) !== undefined;
      this.leave(context, (object, life) => object.target.kind === 'actor' && (stageObjectId(object.target) === slot
        ? action.kind === 'hide' || object.target.characterId !== target.characterId : focus && !life.persistent));
      if (action.kind === 'show') this.enter(context, storyObjectKey(target), { line: action.lifetime === 'line', persistent: action.lifetime === 'persistent', remaining: Infinity, exit: 0 });
    } else if (action.kind === 'background') {
      this.leave(context, (object, life) => object.target.kind === 'visual' || (object.target.kind === 'actor' && !life.persistent));
    } else if (action.kind === 'visual') {
      const key = storyObjectKey({ kind: 'visual', instanceId: action.instanceId });
      const previous = this.active.get(key);
      const seconds = visualTransitionSeconds(visualRule(action, previous ? 'replace' : 'enter'));
      this.enter(context, key, { line: action.lifetime === 'line', persistent: !!action.persistent, remaining: visualLifetime(action), exit: visualTransitionSeconds(visualRule(action, 'exit')) });
      if (!action.wait && action.transitionWait) return seconds;
    } else if (action.kind === 'hideVisual') {
      const key = storyObjectKey({ kind: 'visual', instanceId: action.instanceId });
      const previous = this.active.get(key);
      this.leave(context, object => storyObjectKey(object.target) === key);
      if (action.wait !== false && !action.exitTransition) return previous?.exit ?? 0;
    }
    const timing = actionTiming(action);
    return timing.wait ? previewFocusDuration(action) ?? timing.duration : 0;
  }

  private elapse(context: Context, seconds: number) {
    let left = seconds;
    const enabled = (identity: ComponentRuntimeIdentity) => this.enabled(context, identity);
    for (let iteration = 0; left > 1e-9; iteration++) {
      if (iteration >= componentTimerBudget) throw new Error('在场计时超过本句预演上限。');
      let delta = Math.min(left, nextComponentRuntimeTimer(this.snapshot, enabled));
      for (const life of this.active.values()) delta = Math.min(delta, life.remaining);
      if (delta > 0) {
        this.cursor += delta;
        const result = advanceComponentRuntimeTimers(this.snapshot, delta, enabled);
        this.snapshot = result.snapshot;
        for (const delivery of result.deliveries) {
          const lease = componentRuntimeLease(this.snapshot, delivery.identity);
          if (!lease) continue;
          this.dispatch(context, delivery.identity, delivery.eventId, { count: delivery.count, elapsed: delivery.elapsed });
          this.snapshot = finishComponentRuntimeTimer(this.snapshot, lease, delivery.eventId);
          this.drain(context);
        }
        for (const [key, life] of this.active) if (Number.isFinite(life.remaining)) this.active.set(key, { ...life, remaining: life.remaining - delta });
        left -= delta;
      }
      this.leave(context, (_object, life) => life.remaining <= 1e-9);
    }
  }

  private advance(context: Context, until: number) {
    while (this.scheduled.length && this.scheduled[0].at <= until + 1e-9) {
      const next = this.scheduled.shift()!;
      this.elapse(context, next.at - this.cursor);
      this.cursor = next.at;
      if (!next.effect) { context.incomplete = true; return; }
      this.cue(context, next.effect);
    }
    this.elapse(context, until - this.cursor);
    this.cursor = until;
  }

  action(context: Context, action: StageAction, expansion: Expansion) {
    this.run(context, () => {
      if (action.kind === 'linePerformance') {
        let hold = 0;
        for (const cue of orderedLineCues(action)) {
          const prepared = expansion(cue);
          if (prepared?.unknown) context.incomplete = true;
          const group = lineCueGroup(this.prepared.project, cue, action.waitForEnd, prepared?.actions);
          hold = Math.max(hold, group.hold);
          for (const step of group.steps) this.scheduled.push({ at: this.cursor + step.at, effect: { action: step.action } });
        }
        this.scheduled.sort((first, second) => first.at - second.at);
        this.advance(context, this.cursor + hold);
      } else this.advance(context, this.cursor + this.update(context, action));
    });
  }

  finishLine(context: Context, silent: boolean, seconds: number, cancelPending = false) {
    this.run(context, () => {
      this.advance(context, Math.max(this.cursor, seconds));
      if (!cancelPending) for (const { effect } of this.scheduled) {
        if (effect && 'action' in effect && !effect.fromCall && effect.action.kind !== 'storyCue') this.cue(context, effect);
      }
      this.leave(context, (object, life) => life.line && (!silent || object.target.kind === 'visual'));
      this.scheduled = [];
      this.cursor = 0;
      this.budget = componentTimerBudget;
    });
  }
}
