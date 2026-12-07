import { effectiveCharacter, type Character, type Project } from './model';
import { actorKey, type ShowActor } from './actor-instance';

export const nonSpeakerModes = ['none', 'expression', 'color'] as const;
export type NonSpeakerMode = typeof nonSpeakerModes[number];
export type NonSpeakerAppearance = {
  mode: NonSpeakerMode;
  expressionId?: string;
  tint?: string;
  opacity?: number;
};

export interface LineActorAppearance {
  speakerId?: string;
  settings: ReadonlyMap<string, NonSpeakerAppearance>;
  explicit: ReadonlyMap<string, string>;
}

const implicitExpressions = new WeakSet<ShowActor>();
export function noteImplicitActorExpression(action: ShowActor) { implicitExpressions.add(action); }
export function explicitlyShowsExpression(action: ShowActor): boolean { return !!action.expressionId && !implicitExpressions.has(action); }

export function characterNonSpeakerAppearance(project: Project, characterId: string): NonSpeakerAppearance {
  const character = effectiveCharacter(project, characterId) as Character | undefined;
  const appearance = character?.nonSpeakerAppearance;
  if (!appearance || appearance.mode === 'none') return { mode: 'none' };
  if (appearance.mode === 'expression') {
    const expressionId = appearance.expressionId && character?.expressions.some(item => item.id === appearance.expressionId)
      ? appearance.expressionId : character?.expressions[0]?.id;
    return expressionId ? { mode: 'expression', expressionId } : { mode: 'none' };
  }
  return {
    mode: 'color',
    tint: appearance.tint ?? '#ffffff',
    opacity: Math.max(0, Math.min(1, appearance.opacity ?? 1)),
  };
}

export function previewActorLook(actor: ShowActor & { opacity: number; appearanceKey?: string }, context?: LineActorAppearance) {
  const appearance = context && context.speakerId !== actor.characterId && context.explicit.get(actor.appearanceKey ?? actorKey(actor)) !== actor.characterId
    ? context.settings.get(actor.characterId) : undefined;
  return {
    expressionId: appearance?.mode === 'expression' ? appearance.expressionId ?? actor.expressionId : actor.expressionId,
    tint: appearance?.mode === 'color' ? appearance.tint : undefined,
    opacity: actor.opacity * (appearance?.mode === 'color' ? appearance.opacity ?? 1 : 1),
  };
}

export function nonSpeakerAppearanceProblem(project: Project, character: Character): string | undefined {
  const appearance = character.nonSpeakerAppearance;
  if (!appearance || appearance.mode === 'none') return undefined;
  if (appearance.mode === 'expression') {
    if (!appearance.expressionId) return '非发言表情模式需要选择表情。';
    const effective = effectiveCharacter(project, character.id);
    if (!effective?.expressions.some(item => item.id === appearance.expressionId)) return '非发言时表情不属于当前角色。';
    return undefined;
  }
  if (!/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(appearance.tint ?? '')) return '非发言乘色必须是六位或八位十六进制颜色。';
  if (appearance.opacity !== undefined && (!Number.isFinite(appearance.opacity) || appearance.opacity < 0 || appearance.opacity > 1)) return '非发言透明度必须在 0～1 之间。';
  return undefined;
}
