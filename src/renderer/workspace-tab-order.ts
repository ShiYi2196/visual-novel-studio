export function visibleWorkspaceOrder(available: readonly string[], preferred: unknown): string[] {
  const saved = Array.isArray(preferred) ? preferred.filter((id): id is string => typeof id === 'string' && available.includes(id)) : [];
  return [...new Set([...saved, ...available])];
}

export function moveWorkspaceTab(order: string[], source: string, target: string): string[] {
  const from = order.indexOf(source), to = order.indexOf(target);
  if (from < 0 || to < 0 || from === to) return order;
  const result = [...order];
  result.splice(from, 1);
  result.splice(to, 0, source);
  return result;
}
