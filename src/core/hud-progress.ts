import type { Project, UiComponent, VariableValue } from './model';
import { applyUiValueModifier } from './ui-value-source-operations';
import type { UiValueModifier } from './ui-value-stack-schema';

export type HudNumberModifier = Extract<UiValueModifier, { kind: 'clamp' | 'number' }>;
export interface HudProgressBinding { parameterId: string; modifiers: HudNumberModifier[] }

export function hudProgressBinding(project: Project, component: UiComponent): HudProgressBinding | undefined {
  const source = component.propertyControls?.value;
  if (component.kind !== 'progress' || source?.mode !== 'follow') return;
  const stack = source.stack;
  if (stack && (stack.type !== 'number' || stack.base.kind !== 'variable')) return;
  const parameterId = stack?.base.kind === 'variable' ? stack.base.variableId : source.parameterId;
  if (!parameterId || !project.variables.some(item => item.id === parameterId && item.type === 'number' && !item.source && !item.persistent)) return;
  const modifiers: HudNumberModifier[] = [];
  for (const row of stack?.modifiers ?? []) {
    if (row.enabled === false) continue;
    if (row.kind !== 'number' && row.kind !== 'clamp') return;
    modifiers.push(row);
  }
  return { parameterId, modifiers };
}

export function hudProgressValue(binding: HudProgressBinding, values: Readonly<Record<string, VariableValue>>) {
  const initial = values[binding.parameterId];
  if (typeof initial !== 'number' || !Number.isFinite(initial)) return 0;
  try {
    let result = initial;
    for (const row of binding.modifiers) {
      const next = applyUiValueModifier(result, row);
      if (typeof next !== 'number') return 0;
      result = next;
    }
    return Math.max(0, Math.min(1, result));
  } catch {
    return 0;
  }
}
