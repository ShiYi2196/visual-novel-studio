export const editorSelectSearchThreshold = 9;
export const editorSelectRowHeight = 32;

export interface EditorSelectOption {
  index: number; label: string; value: string; group: string; disabled: boolean;
  description?: string;
}

/** Count only choices the author can make. Short enums don't need a search index. */
export function hasSearchableSelectChoices<T>(items: ArrayLike<T>, selectable: (item: T) => boolean): boolean {
  const length = items.length;
  if (length < editorSelectSearchThreshold) return false;
  let count = 0;
  for (let i = 0; i < length; i++) if (selectable(items[i]) && ++count === editorSelectSearchThreshold) return true;
  return false;
}

const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase();

/** Keep source order and option identity, including repeated labels and values. */
export function indexEditorSelectOptions<T extends EditorSelectOption>(options: readonly T[]) {
  const names = new Map<string, number>(), identities = new Map<string, number>();
  const keyed = options.map(option => {
    const label = option.label.trim() || option.value || '（空值）';
    const name = JSON.stringify([normalize(option.group), normalize(label)]), id = JSON.stringify([name, option.value]);
    names.set(name, (names.get(name) ?? 0) + 1); identities.set(id, (identities.get(id) ?? 0) + 1);
    return { option, label, name, id };
  });
  return keyed.map(({ option, label, name, id }) => {
    const sameName = names.get(name)! > 1;
    const details = [option.group, sameName && option.value && option.value !== label && option.value,
      sameName && (identities.get(id)! > 1 || !option.value) && `第 ${option.index + 1} 项`].filter(Boolean).join(' · ');
    return { ...option, label, details, search: normalize([label, option.group, option.value, option.description].filter(Boolean).join('\n')) };
  });
}

export function filterEditorSelectOptions<T extends { search: string }>(options: readonly T[], query: string): readonly T[] {
  const terms = normalize(query).split(/\s+/u).filter(Boolean);
  return terms.length ? options.filter(option => terms.every(term => option.search.includes(term))) : options;
}

/** Return a position in the filtered list, skipping disabled options without wrapping. */
export function moveEditorSelectOption(rows: readonly { disabled: boolean }[], from: number, step: number): number {
  if (!step) return from;
  const direction = Math.sign(step);
  let next = from, remaining = Math.abs(step);
  for (let i = from + direction; i >= 0 && i < rows.length; i += direction) {
    if (rows[i].disabled) continue;
    next = i; if (!--remaining) break;
  }
  return next >= 0 && next < rows.length ? next : -1;
}

/** Leave room for the search field and use the nearest side that fits. */
export function editorSelectPlacement(anchor: { left: number; width: number; top: number; bottom: number }, width: number, height: number, options: number, descriptionHeight = 0) {
  const margin = 6, gap = 3, desired = 44 + Math.min(10, options) * editorSelectRowHeight + descriptionHeight;
  const panelWidth = Math.max(1, Math.min(width - margin * 2, Math.max(Math.min(480, anchor.width), 272)));
  const below = height - anchor.bottom - gap - margin, above = anchor.top - gap - margin;
  const upwards = below < desired && above > below;
  const room = upwards ? above : below;
  const left = Math.max(margin, Math.min(anchor.left, width - margin - panelWidth));
  if (room < Math.min(desired, 44 + editorSelectRowHeight * 2 + descriptionHeight)) {
    const maxHeight = Math.max(1, Math.min(desired, height - margin * 2));
    return { width: panelWidth, left, top: Math.max(margin, Math.min(anchor.top, height - margin - maxHeight)), bottom: undefined, maxHeight };
  }
  return {
    width: panelWidth, left,
    top: upwards ? undefined : Math.max(margin, anchor.bottom + gap), bottom: upwards ? Math.max(margin, height - anchor.top + gap) : undefined,
    maxHeight: Math.max(1, Math.min(desired, room)),
  };
}
