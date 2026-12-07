export function preferredItemOrder(available: readonly string[], preference: unknown): string[] {
  const remaining = new Set(available);
  const order: string[] = [];
  if (Array.isArray(preference)) {
    for (const id of preference) {
      if (typeof id === 'string' && remaining.delete(id)) order.push(id);
    }
  }
  return [...order, ...remaining];
}

export function moveOrderedItem(order: string[], source: string, target: string, edge?: 'before' | 'after'): string[] {
  const from = order.indexOf(source);
  const to = order.indexOf(target);
  if (from < 0 || to < 0 || from === to) return order;
  const position = edge ? to - Number(from < to) + Number(edge === 'after') : to;
  if (position === from) return order;
  const result = [...order];
  result.splice(from, 1);
  result.splice(position, 0, source);
  return result;
}
