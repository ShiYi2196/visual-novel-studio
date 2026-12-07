export interface SummaryKeyframeGroup<T> {
  at: number;
  entries: T[];
}

export function groupSummaryKeyframes<T>(items: readonly { at: number; entry: T }[], epsilon = 1e-7): SummaryKeyframeGroup<T>[] {
  const sorted = [...items].filter(item => Number.isFinite(item.at)).sort((left, right) => left.at - right.at);
  const groups: SummaryKeyframeGroup<T>[] = [];
  for (const item of sorted) {
    const previous = groups.at(-1);
    if (previous && Math.abs(item.at - previous.at) <= epsilon) previous.entries.push(item.entry);
    else groups.push({ at: item.at, entries: [item.entry] });
  }
  return groups;
}
