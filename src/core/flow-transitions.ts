import { targets, type PerformancePlayback, type Project, type SceneTransition, type StoryNode } from './model';
import { flowTransitionSchema, type FlowTransition } from './flow-transition-schema';
import { performancePlayback } from './standalone-performance';

export { flowTransitionSchema, flowTransitionsSchema, type FlowTransition } from './flow-transition-schema';

export function sceneFlowTransition(transition: SceneTransition): FlowTransition {
  if (transition.mode === 'none') return { mode: 'none' };
  if (transition.mode === 'dissolve') return { mode: 'dissolve', duration: transition.duration };
  const half = transition.duration / 2;
  return { mode: 'color', outDuration: half, hold: 0, inDuration: transition.duration - half, color: transition.color };
}

export function performanceFlowTransition(transition: NonNullable<PerformancePlayback['transition']>): FlowTransition {
  if (transition.mode === 'none') return { mode: 'none' };
  if (transition.mode === 'dissolve') return { mode: 'dissolve', duration: transition.outDuration };
  const { color, outDuration, hold, inDuration } = transition;
  return { mode: 'color', color, outDuration, hold, inDuration };
}

export function flowTransitionDuration(transition?: FlowTransition): number {
  if (!transition || transition.mode === 'none') return 0;
  return transition.mode === 'dissolve' ? transition.duration : transition.outDuration + transition.hold + transition.inDuration;
}

export function flowTransitionName(transition?: FlowTransition): string {
  if (!transition) return '不单独设置';
  if (transition.mode === 'none') return '直接切换';
  return transition.mode === 'dissolve' ? '叠化' : transition.color.toLowerCase() === '#000000' ? '淡黑' : transition.color.toLowerCase() === '#ffffff' ? '淡白' : '经过颜色';
}

/** Format display values without rounding the stored time or hiding tiny positive durations. */
export function flowTransitionSecondsText(seconds: number): string {
  const rounded = Number(seconds.toPrecision(12));
  // Rounding Number.MAX_VALUE upwards must not turn a valid input into Infinity.
  return String(Number.isFinite(rounded) ? rounded : seconds);
}

export function flowTransitionSummary(transition?: FlowTransition): string {
  const name = flowTransitionName(transition);
  if (!transition || transition.mode === 'none') return name;
  return `${name} · ${flowTransitionSecondsText(flowTransitionDuration(transition))} 秒`;
}

export function defaultFlowTransition(mode: FlowTransition['mode']): FlowTransition {
  if (mode === 'none') return { mode };
  if (mode === 'dissolve') return { mode, duration: 0.8 };
  return { mode, outDuration: 0.4, hold: 0, inDuration: 0.4, color: '#000000' };
}

/** Changing total duration preserves the authored balance between color phases. */
export function flowTransitionWithDuration(transition: FlowTransition, duration: number): FlowTransition {
  if (!Number.isFinite(duration) || duration < 0) throw new Error('过渡时长需要是不小于 0 的有限数值。');
  const valid = flowTransitionSchema.parse(transition);
  if (valid.mode === 'none') return valid;
  if (valid.mode === 'dissolve') return { ...valid, duration };
  const total = flowTransitionDuration(valid);
  if (!total) return { ...valid, outDuration: duration / 2, hold: 0, inDuration: duration - duration / 2 };
  const phases = [valid.outDuration, valid.hold, valid.inDuration];
  const longest = phases.indexOf(Math.max(...phases)), factor = duration / total;
  // Multiply first when the scale has normal precision, preserving tiny phases
  // next to large ones; ratio-first avoids overflowing or subnormal scales.
  const scaled = phases.map(phase => factor >= 2 ** -1022 && Number.isFinite(factor) ? phase * factor : phase / total * duration);
  // Compensate the longest phase rather than subtracting a tiny final phase
  // from the total. Group the other two additions to avoid cancellation noise.
  const others = scaled.reduce((sum, phase, index) => index === longest ? sum : sum + phase, 0);
  scaled[longest] = Math.max(0, duration - others);
  return { ...valid, outDuration: scaled[0], hold: scaled[1], inDuration: scaled[2] };
}

/** Disconnected real ports retain their settings for a later reconnection. */
export function storyTransitionPorts(node: StoryNode, project?: Project): { port: string; target?: string }[] {
  if (project && node.kind === 'passage' && node.lines.some(line => line.silent && performancePlayback(project, line).onComplete === 'title')) return [];
  return targets(node);
}

export function storyTransition(node: StoryNode, port: string): FlowTransition | undefined {
  return node.transitions && Object.hasOwn(node.transitions, port) ? node.transitions[port] : undefined;
}

/** A conservative lookahead for deferring legacy performance endings only.
 * Conditions still run in the story; this never chooses an exit. */
export function createFlowTransitionLookahead(project: Project): (node: StoryNode) => boolean {
  const byId = new Map(project.nodes.map(node => [node.id, node]));
  const explicit = (node: StoryNode, port: string, target?: string) => !!target && storyTransition(node, port) !== undefined;
  if (!project.nodes.some(node => targets(node).some(exit => explicit(node, exit.port, exit.target)))) return () => false;
  const callers = project.nodes.filter(node => node.kind === 'call');
  const cache = new Map<string, boolean>();
  const transparent = (node: StoryNode) => ['start', 'set', 'condition', 'jump', 'call', 'return'].includes(node.kind)
    || node.kind === 'passage' && !node.lines.length;
  // Only a callee that can return without presenting content allows its caller's
  // continuation to affect this boundary. A normal dialogue stops the search.
  const canReturn = new Set(project.nodes.filter(node => node.kind === 'return').map(node => node.id));
  const parents = new Map<string, StoryNode[]>();
  for (const node of project.nodes.filter(transparent)) for (const exit of targets(node)) {
    if (exit.target) parents.set(exit.target, [...(parents.get(exit.target) ?? []), node]);
  }
  const returning = [...canReturn];
  while (returning.length) for (const parent of parents.get(returning.pop()!) ?? []) {
    if (canReturn.has(parent.id)) continue;
    const returns = parent.kind === 'call'
      ? !!parent.target && canReturn.has(parent.target) && !!parent.next && canReturn.has(parent.next)
      : targets(parent).some(exit => !!exit.target && canReturn.has(exit.target));
    if (returns) { canReturn.add(parent.id); returning.push(parent.id); }
  }
  const mayFollow = (entry: string): boolean => {
    const cached = cache.get(entry);
    if (cached !== undefined) return cached;
    const visited = new Set<string>();
    const pending = [entry];
    while (pending.length) {
      const id = pending.pop()!;
      if (visited.has(id)) continue;
      visited.add(id);
      const node = byId.get(id);
      if (!node || !transparent(node)) continue;
      if (node.kind === 'return') {
        // A performance can end inside a story call. Its actual caller is a
        // runtime stack frame, so only the lookahead considers all continuations.
        for (const caller of callers) {
          if (explicit(caller, 'next', caller.next)) { cache.set(entry, true); return true; }
          if (caller.next) pending.push(caller.next);
        }
      }
      for (const exit of targets(node)) {
        if (node.kind === 'call' && exit.port === 'next' && (!node.target || !canReturn.has(node.target))) continue;
        if (explicit(node, exit.port, exit.target)) { cache.set(entry, true); return true; }
        if (exit.target) pending.push(exit.target);
      }
    }
    cache.set(entry, false);
    return false;
  };
  return node => 'next' in node && !!node.next && (explicit(node, 'next', node.next) || mayFollow(node.next));
}

/** Validate the whole edit before mutating, so one history entry is sufficient. */
export function setStoryTransition(project: Project, nodeId: string, port: string, transition: FlowTransition | undefined): boolean {
  const node = project.nodes.find(item => item.id === nodeId);
  if (!node) throw new Error('找不到需要设置过渡的剧情模块。');
  let parsed: FlowTransition | undefined;
  if (transition !== undefined) {
    if (!storyTransitionPorts(node, project).some(item => item.port === port)) throw new Error('这个剧情模块没有可用的该出口，无法设置连线过渡。');
    const result = flowTransitionSchema.safeParse(transition);
    if (!result.success) throw new Error('连线过渡无效：时长必须是不小于 0 的有限数值，纯色必须使用六位颜色。');
    parsed = result.data;
  }
  const before = storyTransition(node, port);
  if (before === undefined && parsed === undefined) return false;
  if (before?.mode === 'none' && parsed?.mode === 'none'
    || before?.mode === 'dissolve' && parsed?.mode === 'dissolve' && before.duration === parsed.duration
    || before?.mode === 'color' && parsed?.mode === 'color' && before.outDuration === parsed.outDuration && before.hold === parsed.hold && before.inDuration === parsed.inDuration && before.color === parsed.color) return false;
  const transitions = { ...node.transitions };
  if (parsed === undefined) delete transitions[port];
  else transitions[port] = parsed;
  if (Object.keys(transitions).length) node.transitions = transitions;
  else delete node.transitions;
  return true;
}

/** Copies preserve settings, but branch settings follow their new stable IDs. */
export function remapStoryTransitionPorts(node: StoryNode, ports: ReadonlyMap<string, string>): void {
  if (!node.transitions || !ports.size) return;
  node.transitions = Object.fromEntries(Object.entries(node.transitions).map(([port, transition]) => [ports.get(port) ?? port, transition]));
}
