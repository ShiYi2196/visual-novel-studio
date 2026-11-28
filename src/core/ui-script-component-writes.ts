import type { ScriptWrite } from './behavior-script';
import type { BlueprintUiPropertyAssignment } from './blueprint-ui-property-batch';

export interface UiPropertyWriteGroup {
  id: string;
  assignments: readonly BlueprintUiPropertyAssignment[];
}

export function uiScriptComponentWriteGroups(writes: readonly ScriptWrite[], targets: ReadonlySet<string>): UiPropertyWriteGroup[] {
  const grouped = new Map<string, Map<ScriptWrite['property'], BlueprintUiPropertyAssignment>>();
  for (const { componentId, property, value } of writes) {
    if (!targets.has(componentId)) throw new Error('脚本只能写入本次实例公开的目标组件。');
    const assignments = grouped.get(componentId) ?? new Map<ScriptWrite['property'], BlueprintUiPropertyAssignment>();
    assignments.set(property, { property, value, writeMode: 'override' });
    grouped.set(componentId, assignments);
  }
  return [...grouped].map(([id, assignments]) => ({ id, assignments: [...assignments.values()] }));
}
