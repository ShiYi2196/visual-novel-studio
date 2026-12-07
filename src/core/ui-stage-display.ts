import { z } from 'zod';
import type { UiComponent } from './model';

export const uiStageDisplaySchema = z.strictObject({ version: z.literal(1), fit: z.enum(['contain', 'cover']), source: z.literal('story').optional() });
export type UiStageDisplay = z.infer<typeof uiStageDisplaySchema>;

const activeStageDisplay = Symbol('activeStageDisplay');
type ProjectedComponent = UiComponent & { [activeStageDisplay]?: true };

export function isUiStageDisplayActive(component?: UiComponent): boolean {
  return !!component?.stageDisplay && (component as ProjectedComponent)[activeStageDisplay] === true;
}

export function withUiStageDisplayActive(component: UiComponent): UiComponent {
  if (!component.stageDisplay || isUiStageDisplayActive(component)) return component;
  const projected: ProjectedComponent = { ...component, [activeStageDisplay]: true };
  return projected;
}

export function uiStageDisplayAttachmentProblem(component: { stageDisplay?: UiStageDisplay; kind: string; objectId?: string; objectRoot?: boolean; repeat?: unknown }): string | undefined {
  if (!component.stageDisplay) return;
  if (component.kind !== 'panel' || !component.objectId || component.objectRoot) return '演出显示只能添加到空对象上，不能作为空对象本身或其他组件。';
  if (component.repeat) return '演出显示不能按数据重复。';
}
