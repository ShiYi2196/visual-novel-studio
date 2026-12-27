import type { IrExpr, IrValue } from './ir';
import {
  flowBackgroundMode, flowScopeMusicTrack, flowStageDefinition, isFlowStageNode, type FlowBackgroundMode, type FlowStageEffect, type FlowStageNode,
} from './stage-flow-contracts';
import { validStageScalar } from './stage-registry';

type AssetTable = { readonly assets: readonly { readonly id: string; readonly kind: string }[] };
const deferred = Symbol('nonliteral flow input');
type FlowStageCommand =
  | { kind: 'background'; assetId: string; transition: FlowBackgroundMode; duration: number; wait: boolean }
  | { kind: 'music'; assetId: string; track: number; loop: boolean; fade: number }
  | { kind: 'stopMusic'; track: number; fade: number }
  | { kind: 'stopChannel'; channel: 'sound' | 'ambient'; fade: number };

function problem(project: AssetTable, type: FlowStageEffect, scope: string | undefined, args: readonly unknown[]): string | undefined {
  const definition = flowStageDefinition(type);
  if (!definition) return '未知剧情舞台动作。';
  const { route, inputs } = definition;
  if (args.length !== inputs.length) return '剧情舞台动作的参数数量无效。';
  if (route.kind === 'transition' && !flowBackgroundMode(scope)) return route.invalid;
  if (route.kind === 'music' && flowScopeMusicTrack(scope) === undefined) return '播放音乐的轨道无效。';
  if (route.kind === 'channel' && (typeof scope !== 'string' || !Object.hasOwn(route.select.options, scope))) {
    if (!route.musicTrack) return route.invalid;
    if (flowScopeMusicTrack(scope) === undefined) return '停止声音的频道或轨道无效。';
  }
  for (const [index, input] of inputs.entries()) {
    const value = args[index];
    if (value === deferred) continue;
    if (input.dataType === 'asset') {
      if (value === '') {
        if (input.resource.empty === 'skip') continue;
        return input.invalid;
      }
      if (typeof value !== 'string' || !project.assets.some(asset => asset.id === value && asset.kind === input.resource.kind)) return input.invalid;
    } else if (!validStageScalar(input, value)) return input.invalid;
  }
}

export function flowStageLiteralProblem(project: AssetTable, type: FlowStageEffect, scope: string | undefined, args: readonly IrExpr[]): string | undefined {
  return problem(project, type, scope, args.map(expr => expr.kind === 'const' ? expr.value : deferred));
}

export function readFlowStageCommand(project: AssetTable, type: FlowStageNode, scope: string | undefined, args: readonly IrValue[]): FlowStageCommand {
  if (!isFlowStageNode(type)) throw new Error('未知剧情舞台动作。');
  const error = problem(project, type, scope, args);
  if (error) throw new Error(error);
  if (type === 'showBackground') return { kind: 'background', transition: scope as FlowBackgroundMode, assetId: args[0] as string, duration: args[1] as number, wait: args[2] as boolean };
  if (type === 'playMusic') return { kind: 'music', track: flowScopeMusicTrack(scope)!, assetId: args[0] as string, loop: args[1] as boolean, fade: args[2] as number };
  if (type === 'stopMusic') {
    if (scope === 'ambient' || scope === 'sound') return { kind: 'stopChannel', channel: scope, fade: args[0] as number };
    return { kind: 'stopMusic', track: flowScopeMusicTrack(scope)!, fade: args[0] as number };
  }
  throw new Error(`未知剧情舞台动作：${type satisfies never}。`);
}
