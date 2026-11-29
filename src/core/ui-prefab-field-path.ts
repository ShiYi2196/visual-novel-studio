const reserved = new Set(['__proto__', 'prototype', 'constructor']);
const records = new Set(['confirmBeforeClick.inputs', 'propertyControls', 'list.galleryUnlockWhen', 'list.flowPositions', 'list.flowContent.custom.positions']);
const viewRecords = ['list.flowContent.scriptViews', 'list.flowContent.custom.views'];

export const reservedUiPrefabFieldKey = (key: string) => reserved.has(key);

export function validUiPrefabFieldKey(parent: string, key: string): boolean {
  if (reserved.has(key)) return false;
  if (/^[a-zA-Z][a-zA-Z0-9]*$/.test(key)) return true;
  const record = records.has(parent) || viewRecords.some(prefix => parent === prefix || parent.startsWith(prefix + '.') && !parent.slice(prefix.length + 1).includes('.'));
  return record && /^[a-z][a-z0-9_]{0,63}$/.test(key);
}

export function validUiPrefabFieldPath(path: string): boolean {
  let parent = '';
  for (const key of path.split('.')) {
    if (!validUiPrefabFieldKey(parent, key)) return false;
    parent = parent ? `${parent}.${key}` : key;
  }
  return true;
}
