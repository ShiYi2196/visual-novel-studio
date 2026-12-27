import { memo, useMemo, type CSSProperties } from 'react';
import type { Project } from '../core/model';
import type { ResolvedSceneEntity } from '../core/scene-world';
import { previewSceneObjects } from '../core/scene-world-preview';
import type { AssetUrl } from './StageEditor';

export function sceneObjectStyle(project: Project, object: ResolvedSceneEntity, offset?: { dx: number; dy: number }): CSSProperties {
  return {
    position: 'absolute',
    left: (object.worldX + (offset?.dx ?? 0)) / project.width * 100 + '%',
    top: (object.worldY + (offset?.dy ?? 0)) / project.height * 100 + '%',
    width: object.width * object.worldScale / project.width * 100 + '%',
    height: object.height * object.worldScale / project.height * 100 + '%',
    transform: 'translate(-50%, -50%) rotate(' + object.worldRotation + 'deg)',
  };
}

export const SceneObjectPreview = memo(function SceneObjectPreview({ project, sceneId, assetUrl }: {
  project: Project; sceneId?: string; assetUrl: AssetUrl;
}) {
  const objects = useMemo(() => previewSceneObjects(project, sceneId).sort((left, right) => left.layer - right.layer), [project, sceneId]);
  if (!objects.length) return null;
  return <div aria-hidden="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', isolation: 'isolate' }}>
    {objects.map(item => {
      const src = item.assetId ? assetUrl(item.assetId) : undefined;
      const style = sceneObjectStyle(project, item);
      return src ? <img key={item.id} src={src} alt="" draggable={false} style={style} />
        : <span key={item.id} style={{ ...style, backgroundColor: item.color }} />;
    })}
  </div>;
});
