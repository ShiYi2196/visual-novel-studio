import { createContext, useContext } from 'react';
import type { Project } from '../core/model';
import { resourceDragSessionType } from '../core/resource-session';

export const storyAssetDragType = 'application/vnd.vns.story-asset';
const windowId = globalThis.crypto.randomUUID();
export const StoryAssetSessionContext = createContext('');

export function isStoryAssetDrag(transfer: DataTransfer) {
  return transfer.types.includes(storyAssetDragType);
}

export function useStoryAssetSession(project: Pick<Project, 'id'>) {
  return resourceProjectSession(useContext(StoryAssetSessionContext), project.id);
}

export function resourceProjectSession(session: string, projectId: string) { return JSON.stringify([session || windowId, projectId]); }

export function writeStoryAssetDrag(transfer: DataTransfer, session: string, assetId: string) {
  transfer.setData(resourceDragSessionType, session);
  transfer.setData(storyAssetDragType, JSON.stringify({ session, assetId }));
}

export function readStoryAssetDrag(transfer: DataTransfer, session: string): string {
  try {
    const value: unknown = JSON.parse(transfer.getData(storyAssetDragType));
    if (value && typeof value === 'object' && 'session' in value && value.session === session && 'assetId' in value && typeof value.assetId === 'string') return value.assetId;
  } catch { /* A stale or external transfer is not a project resource. */ }
  throw new Error('不能拖入其他作品的素材，请先将素材导入当前作品。');
}
