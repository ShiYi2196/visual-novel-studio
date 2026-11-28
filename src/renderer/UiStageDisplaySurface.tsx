import type { ReactNode, Ref } from 'react';
import type { Project, UiComponent } from '../core/model';
import { isUiStageDisplayActive } from '../core/ui-stage-display';

export function UiStageDisplaySurface({ project, component, width, height, children, surfaceRef }: {
  project: Pick<Project, 'width' | 'height'>; component: UiComponent; width: number; height: number; children: ReactNode; surfaceRef?: Ref<HTMLDivElement>;
}) {
  if (!isUiStageDisplayActive(component) || ![project.width, project.height, width, height].every(size => Number.isFinite(size) && size > 0)) return null;
  const fit = component.stageDisplay!.fit;
  const factor = (fit === 'cover' ? Math.max : Math.min)(width / project.width, height / project.height);
  const contentWidth = project.width * factor / width * 100, contentHeight = project.height * factor / height * 100;
  return <div data-stage-display-surface={component.id} data-stage-display-fit={fit} style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
    <div ref={surfaceRef} style={{ position: 'absolute', left: (100 - contentWidth) / 2 + '%', top: (100 - contentHeight) / 2 + '%', width: contentWidth + '%', height: contentHeight + '%', overflow: 'hidden' }}>{children}</div>
  </div>;
}
