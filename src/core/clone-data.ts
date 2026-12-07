import { current, isDraft, type Draft } from 'immer';

export function cloneData<T>(value: T): T {
  if (isDraft(value)) return structuredClone(current<T>(value as Draft<T>));
  try { return structuredClone(value); }
  catch (error) {
    if (!(error instanceof Error) || error.name !== 'DataCloneError') throw error;
    let foundDraft = false;
    const seen = new Map<object, unknown>();
    const unwrap = (item: any): any => {
      if (isDraft(item)) { foundDraft = true; return current(item); }
      if (!item || typeof item !== 'object') return item;
      if (seen.has(item)) return seen.get(item);
      if (item instanceof Map) {
        const result = new Map(); seen.set(item, result);
        for (const [key, value] of item) result.set(unwrap(key), unwrap(value));
        return result;
      }
      if (item instanceof Set) {
        const result = new Set(); seen.set(item, result);
        for (const value of item) result.add(unwrap(value));
        return result;
      }
      if (!Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype) return item;
      const result: any = Array.isArray(item) ? [] : {}; seen.set(item, result);
      for (const key of Object.keys(item)) result[key] = unwrap(item[key]);
      return result;
    };
    const plain = unwrap(value);
    if (!foundDraft) throw error;
    return structuredClone(plain);
  }
}
