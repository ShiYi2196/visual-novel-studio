import type { Project, UiComponent, UiTransformInput } from '../core/model';
import { uiPropertyControlDesignSnapshot } from '../core/ui-property-control-snapshot';
import { uiRepeatSource } from '../core/ui-repeat';
import { uiTransformDesignValue, uiTransformInputStack } from '../core/ui-transform-input';
import { UiValueSourceEditor } from './UiValueSourceEditor';

export function UiLayoutTransformSource({ project, component, pageId, disabled, apply }: {
  project: Project; component: UiComponent; pageId: string; disabled?: boolean;
  apply: (binding?: UiTransformInput) => boolean;
}) {
  const value = component.transformInput && uiTransformInputStack(component.transformInput);
  return <UiValueSourceEditor inline project={project} pageId={pageId} rowList={uiRepeatSource(project, component)} label="界面变换" type="uiTransform" value={value}
    staticValue={uiTransformDesignValue(project, component)} allowDesign disabled={disabled} onChange={stack => apply(stack ? { stack } : undefined)} preview={stack => {
      const snapshot = uiPropertyControlDesignSnapshot(project, { ...component, transformInput: { stack } });
      return { value: uiTransformDesignValue(project, snapshot.component), problem: snapshot.problems?.find(problem => problem.property === 'transformInput')?.message };
    }} />;
}
