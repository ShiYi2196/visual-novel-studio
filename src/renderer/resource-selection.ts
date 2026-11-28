import { useSyncExternalStore } from 'react';
import { useStoryAssetSession } from './story-asset-transfer';
const selected = new Map<string, string>();
const listeners = new Set<() => void>();
export function selectBrowserAsset(session: string, assetId?: string) {
  if (selected.get(session) === assetId) return;
  if (assetId) selected.set(session, assetId); else selected.delete(session);
  listeners.forEach(listener => listener());
}
export function reconcileBrowserAsset(session: string, assets: readonly { id: string }[]) {
  const current = selected.get(session);
  if (current && !assets.some(asset => asset.id === current)) selectBrowserAsset(session);
}
export function useBrowserAsset(projectId: string) {
  const session = useStoryAssetSession({ id: projectId });
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => selected.get(session));
}
