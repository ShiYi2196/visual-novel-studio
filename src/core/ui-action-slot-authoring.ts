import { makeId } from './model';
import { cloneData } from './clone-data';
import type { UiClickPlan, UiClickStep } from './ui-interaction-stack-schema';
import { uiClickPlanRows } from './ui-click-plan-structure';

export function uiActionSlotRoot(plan: Pick<UiClickPlan, 'steps'>): UiClickStep | undefined {
  return plan.steps.length > 1 ? { id: '@root', kind: 'sequence', steps: plan.steps } : plan.steps[0];
}

export function uiActionSlotReplacement(previous: UiClickStep | undefined, selected: UiClickStep): UiClickStep {
  if (!previous || previous.kind === 'noop') return selected;
  if (selected.kind === 'sequence') return previous.kind === 'sequence' ? previous : { ...selected, steps: [cloneData(previous)] };
  if (selected.kind === 'condition' && previous.kind !== 'condition' && previous.kind !== 'dialog') return { ...selected, branches: [{ value: true, steps: [cloneData(previous)] }, { value: false, steps: [{ id: makeId('step'), kind: 'stop' }] }] };
  return selected;
}

export function setUiActionSlot(plan: UiClickPlan, identity: string | undefined, next: UiClickStep | undefined) {
  if (!identity || identity === '@root') { plan.steps = next ? [cloneData(next)] : []; return; }
  const lists = [plan.steps, ...[...uiClickPlanRows(plan)].flatMap(step => step.kind === 'sequence' ? [step.steps] : step.kind === 'condition' || step.kind === 'dialog' ? step.branches?.map(branch => branch.steps) ?? [] : [])];
  const list = lists.find(rows => rows.some(step => step.id === identity));
  if (!list) throw new Error('原动作已不存在，请重新选择。');
  list.splice(list.findIndex(step => step.id === identity), 1, ...(next ? [cloneData(next)] : []));
}

export function uiActionTerminates(step: UiClickStep): boolean {
  if (step.enabled === false) return false;
  if (step.kind === 'stop' || step.kind === 'playStory' && step.mode === 'jump') return true;
  if (step.kind === 'builtin') return ['start', 'quit', 'mainMenu'].includes(step.action);
  if (step.kind === 'sequence') return step.steps.some(uiActionTerminates);
  if (step.kind === 'condition' && step.branches?.length === 2) return step.branches.every(branch => branch.steps.some(uiActionTerminates));
  return false;
}
