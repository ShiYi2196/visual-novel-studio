import type { VariableValue, VisualObject } from './model';
import { visualInstancePath } from './visual-selection';

export type VisualPath = (string | number)[];
export interface VisualValueEntry { path: VisualPath; value: VariableValue }

export function visualParameterEntries(root: VisualObject, entries: VisualValueEntry[], includeDefaults = true): VisualValueEntry[] {
  const values = new Map(entries.map(entry => [JSON.stringify(entry.path), entry]));
  const visit = (object: VisualObject, prefix: VisualPath) => {
    for (const parameter of object.parameters ?? []) {
      const path = [...prefix, 'parameterValues', parameter.id];
      const key = JSON.stringify(path);
      if (!includeDefaults && !values.has(key)) continue;
      const value = values.get(key)?.value ?? object.parameterValues?.[parameter.id] ?? parameter.defaultValue;
      values.set(key, { path, value });
      for (const target of parameter.targets) {
        const relative = visualInstancePath(object, target.instanceId);
        if (!relative) continue;
        const targetPath = [...prefix, ...relative.flatMap(index => ['children', index]), ...target.path];
        values.set(JSON.stringify(targetPath), { path: targetPath, value });
      }
    }
    object.children?.forEach((child, index) => visit(child, [...prefix, 'children', index]));
  };
  visit(root, []);
  return [...values.values()].sort((first, second) => second.path.length - first.path.length);
}
