import type { UiScriptBehavior } from './behavior-script-schema';
import type { UiComponent, UiTheme } from './model';
import { uiClickStepsBuiltinType, type UiClickLeafStep, type UiClickPlan, type UiClickStep } from './ui-interaction-stack-schema';

export function isUiClickStepsMount(behavior: UiScriptBehavior) {
  return behavior.builtin?.type === uiClickStepsBuiltinType;
}

export function uiClickStepsMount(component: Pick<UiComponent, 'scriptBehaviors'>) {
  return component.scriptBehaviors?.find(isUiClickStepsMount);
}

export function uiClickMountPlanId(mount: UiScriptBehavior | undefined): string | undefined {
  if (mount?.builtin?.type !== uiClickStepsBuiltinType) return;
  const identity = mount.builtin.fields.plan;
  return typeof identity === 'string' && identity !== '' ? identity : undefined;
}

export function findUiClickPlan(theme: Pick<UiTheme, 'clickPlans'>, planId: string): UiClickPlan | undefined {
  return theme.clickPlans?.find(plan => plan.id === planId);
}

export function uiButtonClickPlan(theme: Pick<UiTheme, 'clickPlans'>, component: Pick<UiComponent, 'scriptBehaviors'>) {
  const mount = uiClickStepsMount(component);
  if (!mount) return;
  const planId = uiClickMountPlanId(mount);
  return { mount, planId, plan: planId && mount.builtin?.version === 1 ? findUiClickPlan(theme, planId) : undefined };
}

export const uiClickStepBranches = (step: UiClickStep | UiClickLeafStep): readonly { value: string | boolean; steps: UiClickLeafStep[] }[] => 'branches' in step ? step.branches ?? [] : [];

export function* uiClickPlanRows(plan: Pick<UiClickPlan, 'steps'>, includeDisabled = true): IterableIterator<UiClickStep> {
  for (const step of plan.steps) {
    if (!includeDisabled && step.enabled === false) continue;
    yield step;
    if (step.kind === 'sequence') yield* uiClickPlanRows(step, includeDisabled);
    for (const branch of uiClickStepBranches(step)) yield* uiClickPlanRows(branch, includeDisabled);
  }
}
