export { preferredItemOrder as visibleWorkspaceOrder, moveOrderedItem as moveWorkspaceTab } from './preferred-item-order';
import { preferredItemOrder } from './preferred-item-order';

export const workspaceTabOrderKey = 'vns-workspace-tab-order';

export function readWorkspaceOrder(available: string[]): string[] {
  try { return preferredItemOrder(available, JSON.parse(localStorage.getItem(workspaceTabOrderKey) ?? '[]')); }
  catch { return available; }
}

export function workspaceCloseNeighbor(order: readonly string[], id: string): string | undefined {
  const index = order.indexOf(id);
  return index < 0 ? undefined : order[index + 1] ?? order[index - 1];
}
