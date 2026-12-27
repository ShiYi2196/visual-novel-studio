import type { VariableValue, VisualObject } from './model';
import { visualInstancePath } from './visual-selection';

export type VisualPath = (string | number)[];
export interface VisualValueEntry<V = VariableValue> { path: VisualPath; value: V }

const forbiddenVisualKeys = new Set<string | number>(['__proto__', 'prototype', 'constructor']);
export function assertSafeVisualParameterPath(path: VisualPath): void {
  if (!path.length || path.some(part => forbiddenVisualKeys.has(part))) throw new Error('视觉参数路径包含禁止的原型键或为空。');
}

export function visualParameterEntries<V = VariableValue>(root: VisualObject, entries: VisualValueEntry<V>[], includeDefaults = true): VisualValueEntry<V | VariableValue>[] {
  const values = new Map<string, VisualValueEntry<V | VariableValue>>(entries.map(entry => { assertSafeVisualParameterPath(entry.path); return [JSON.stringify(entry.path), entry] as const; }));
  const visit = (object: VisualObject, prefix: VisualPath) => {
    for (const parameter of object.parameters ?? []) {
      const path = [...prefix, 'parameterValues', parameter.id];
      assertSafeVisualParameterPath(path);
      for (const target of parameter.targets) assertSafeVisualParameterPath(target.path);
      const key = JSON.stringify(path);
      if (!includeDefaults && !values.has(key)) continue;
      const authored = object.parameterValues && Object.hasOwn(object.parameterValues, parameter.id) ? object.parameterValues[parameter.id] : undefined;
      const value = values.get(key)?.value ?? authored ?? parameter.defaultValue;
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
