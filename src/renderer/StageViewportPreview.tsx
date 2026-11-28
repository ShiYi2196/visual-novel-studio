import { useMemo, type ReactNode, type Ref } from 'react';
import type { Project } from '../core/model';
import { stageViewportMapping } from '../core/stage-viewport';

export function StageViewportPreview({ project, children, surfaceRef, enabled = true }: {
  project: Project; children: ReactNode; surfaceRef?: Ref<HTMLDivElement>; enabled?: boolean;
}) {
  const { width, height } = project;
  const mapping = useMemo(() => enabled ? stageViewportMapping(project) : undefined, [project, enabled]);
  const viewport = mapping?.viewport;
  const mapped = viewport && (viewport.x !== 0 || viewport.y !== 0 || viewport.width !== width || viewport.height !== height) ? mapping : undefined;
  return <div style={mapped ? { position: 'absolute', left: mapped.viewport.x / width * 100 + '%', top: mapped.viewport.y / height * 100 + '%', width: mapped.viewport.width / width * 100 + '%', height: mapped.viewport.height / height * 100 + '%', overflow: 'hidden' } : { display: 'contents' }}>
    <div ref={surfaceRef} style={mapped ? { position: 'absolute', left: (mapped.offsetX - mapped.viewport.x) / mapped.viewport.width * 100 + '%', top: (mapped.offsetY - mapped.viewport.y) / mapped.viewport.height * 100 + '%', width: mapped.content.width / mapped.viewport.width * 100 + '%', height: mapped.content.height / mapped.viewport.height * 100 + '%', overflow: 'hidden' } : { position: 'absolute', inset: 0 }}>
      {children}
    </div>
  </div>;
}
