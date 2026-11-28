import { completionScore } from '../core/text-completion';

interface PickerEntry { id: string; name: string; category: string; hint: string; keywords?: readonly string[]; disabled?: boolean }

export function nodePickerResults<Item extends PickerEntry>(items: readonly Item[], query: string, collapsed: ReadonlySet<string>, rankNames = true) {
  const term = query.trim();
  const candidates = items.map(item => ({ item, score: term ? completionScore(item.name, term, [item.id, item.hint, item.category, ...(item.keywords ?? [])]) : 1 })).filter(candidate => candidate.score > 0);
  if (term && rankNames) candidates.sort((left, right) => right.score - left.score);
  const groups = new Map<string, Item[]>();
  for (const { item } of candidates) {
    const members = groups.get(item.category); if (members) members.push(item); else groups.set(item.category, [item]);
  }
  const available = [...groups].flatMap(([group, members]) => !term && collapsed.has(group) ? [] : members.filter(item => !item.disabled));
  return { groups, available, positions: new Map(available.map((item, position) => [item.id, position])), count: candidates.length };
}
