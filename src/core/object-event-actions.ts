import type { StageAction } from './model';

export type ObjectEventAction = Extract<StageAction, { kind: 'show' | 'hide' | 'animate' | 'playActorMotion' | 'visual' | 'hideVisual' }>;

export function isObjectEventAction(action?: StageAction): action is ObjectEventAction {
  return action?.kind === 'show' || action?.kind === 'hide' || action?.kind === 'animate' || action?.kind === 'playActorMotion'
    || action?.kind === 'visual' || action?.kind === 'hideVisual';
}

export function expandObjectEvent(action: StageAction): StageAction[] {
  if (!isObjectEventAction(action) || !action.afterBlueprintId) return [action];
  const { afterBlueprintId, afterBlueprintInputs, ...command } = action;
  return [command, { kind: 'blueprint', blueprintId: afterBlueprintId, ...(afterBlueprintInputs && { inputs: afterBlueprintInputs }) }];
}
