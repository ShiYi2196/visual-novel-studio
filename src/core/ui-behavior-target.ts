import type { UiComponent } from './model';
import type { uiBehaviorTargetKinds } from './behavior-script-schema';

export type UiBehaviorTargetKind = typeof uiBehaviorTargetKinds[number];
const authoredTargetKind = Symbol('authoredTargetKind');
type ProjectedTarget = UiComponent & { [authoredTargetKind]?: UiComponent['kind'] };

export function withUiBehaviorAuthoredTargetKind(component: UiComponent, original: UiComponent): UiComponent {
  if (component.kind === original.kind) return component;
  const projected: ProjectedTarget = { ...component, [authoredTargetKind]: (original as ProjectedTarget)[authoredTargetKind] ?? original.kind };
  return projected;
}

export function uiBehaviorTargetMatches(component: UiComponent, kind?: string): boolean {
  if (!kind) return true;
  const authoredKind = (component as ProjectedTarget)[authoredTargetKind] ?? component.kind;
  if (kind === 'stageDisplay') return !!component.objectId && !component.objectRoot && authoredKind === 'panel' && !!component.stageDisplay;
  return !component.objectRoot && !component.stageDisplay && authoredKind === kind;
}
