import { firstMusicTrack, validMusicTrack } from '../music-track-id';
import { stageTransitionModes, type FlowBackgroundMode, type FlowStageEffect, type FlowStageNode, type StageRoute } from './stage-contracts';
import { stageNodeDefinition } from './stage-registry';

export type { FlowBackgroundMode, FlowStageEffect, FlowStageNode } from './stage-contracts';
export const isFlowStageNode = (value: string): value is FlowStageNode => stageNodeDefinition(value)?.flow === 'stage';
export const flowBackgroundMode = (value: unknown): value is FlowBackgroundMode => typeof value === 'string' && Object.hasOwn(stageTransitionModes, value);

export function flowStageDefinition(type: string) {
  const definition = stageNodeDefinition(type);
  return definition?.flow === 'unavailable' ? undefined : definition;
}

type Properties = Readonly<Record<string, unknown>>;

function usesTrack(route: StageRoute) {
  return route.kind === 'music' || route.kind === 'track' || route.kind === 'channel' && route.musicTrack;
}

export function stageTrackVisible(route: StageRoute, properties: Properties) {
  return usesTrack(route) && (route.kind !== 'channel' || (properties.channel ?? route.select.defaultValue) === 'music');
}

export function stageRouteProblems(route: StageRoute, properties: Properties) {
  const issues: { message: string; authoring: string }[] = [];
  if (usesTrack(route) && properties.track !== undefined && !validMusicTrack(properties.track)) {
    issues.push({ message: '背景音乐轨道需要填写从 1 开始的安全整数。', authoring: '背景音乐轨道需要填写从 1 开始的整数。' });
  }
  if (route.kind === 'music' && properties.channel !== undefined && properties.channel !== 'music') {
    issues.push({ message: route.invalid, authoring: route.invalid });
  }
  if ('select' in route) {
    const value = properties[route.select.id];
    if (value !== undefined && !(route.kind === 'transition' ? flowBackgroundMode(value) : typeof value === 'string' && Object.hasOwn(route.select.options, value))) {
      issues.push({ message: route.invalid, authoring: route.invalidChoice });
    }
  }
  return issues;
}

/** Scopes are author-declared topology, not data expressions or mixer bus grants. */
export function flowStageScope(type: FlowStageEffect, properties: Properties): { ok: true; value: string } | { ok: false; message: string } {
  const route = flowStageDefinition(type)?.route;
  if (!route) return { ok: false, message: '未知剧情舞台动作。' };
  return stageRouteScope(route, properties);
}

export function stageRouteScope(route: StageRoute, properties: Properties): { ok: true; value: string } | { ok: false; message: string } {
  const [problem] = stageRouteProblems(route, properties);
  if (problem) return { ok: false, message: problem.message };
  if ('select' in route) {
    const scope = properties[route.select.id] ?? route.select.defaultValue;
    if (typeof scope !== 'string') return { ok: false, message: route.invalid };
    if (scope !== 'music') return { ok: true, value: scope };
  }
  const track = properties.track ?? firstMusicTrack;
  return { ok: true, value: track === firstMusicTrack ? 'music' : `music:${track}` };
}

/** Only decode scopes that flowStageScope can produce; no string-to-number fallbacks. */
export function flowScopeMusicTrack(scope: string | undefined): number | undefined {
  if (scope === 'music') return firstMusicTrack;
  if (typeof scope !== 'string' || !scope.startsWith('music:')) return;
  const track = Number(scope.slice(6));
  return validMusicTrack(track) && track !== firstMusicTrack && `music:${track}` === scope ? track : undefined;
}
