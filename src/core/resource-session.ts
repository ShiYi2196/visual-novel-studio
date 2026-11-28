export const resourceDragSessionType = 'application/vnd.vns.resource-session';

export function isResourceDrag(types: readonly string[]) {
  return types.some(type => type !== resourceDragSessionType && (type.startsWith('application/vns-') || type.startsWith('application/x-vns-') || type.startsWith('application/vnd.vns.') || type.startsWith('application/vnd.vns-')));
}

export function resourceDropMatches(transfer: Pick<DataTransfer, 'types' | 'getData'>, session: string) {
  return !isResourceDrag(transfer.types) || !!session && transfer.getData(resourceDragSessionType) === session;
}

export interface BrowserResourceSelection { session: string; assetId: string | null }
export function checkedBrowserResourceSelection(project: { assets: readonly { id: string }[] }, current: string, packet: BrowserResourceSelection) {
  return current === packet.session && (packet.assetId === null || project.assets.some(asset => asset.id === packet.assetId));
}
