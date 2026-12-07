import type { Project, UiComponent, UiValueStack } from './model';
import { uiClickPlanRows } from './ui-click-plan-structure';
import { uiClickStepValues } from './ui-interaction-stack-schema';
import { dialogPagePlanIds } from './ui-popup-results';
import { uiValueSourceAtoms } from './ui-value-stack-schema';

export type PopupPortUsage = { kind: 'stack'; key: string; label: string; links: 0; supplied: boolean; callArgument?: boolean };

export function popupPortUsages(project: Project, pageId: string, direction?: 'inputs' | 'outputs', parameterId?: string): PopupPortUsage[] {
  const usages: PopupPortUsage[] = [];
  const add = (key: string, label: string, supplied = true, callArgument = false) => usages.push({ kind: 'stack', key, label, links: 0, supplied, callArgument });
  const reads = (stack?: UiValueStack) => stack && uiValueSourceAtoms(stack.base).some(atom => atom.kind === 'pageInput' && atom.pageId === pageId && (!parameterId || atom.parameterId === parameterId));
  if (direction !== 'outputs') {
    const scan = (components: readonly UiComponent[], scope: string) => {
      for (const component of components) {
        if (reads(component.transformInput?.stack)) add(`transform/${scope}/${component.id}`, `对象「${component.name || component.id}」的位置与大小整卡来源`);
        for (const [property, control] of Object.entries(component.propertyControls ?? {})) {
          if (reads(control.stack)) add(`source/${scope}/${component.id}/${property}`, `对象「${component.name || component.id}」的属性来源（${property}）`);
        }
      }
    };
    scan(project.ui.components, 'base');
    for (const scheme of project.ui.instances ?? []) scan(scheme.components, 'scheme/' + scheme.id);
    for (const page of project.ui.customPages) scan(page.components, 'page/' + page.id);
    for (const prefab of project.ui.prefabs ?? []) scan(prefab.components, 'prefab/' + prefab.id);
    for (const instance of project.ui.prefabInstances ?? []) scan(instance.baseline.components, 'baseline/' + instance.id);
  }
  if (!project.ui.clickPlans?.length) return usages;
  const local = direction === 'inputs' ? undefined : dialogPagePlanIds(project, pageId);
  for (const plan of project.ui.clickPlans) {
    const rows = [...uiClickPlanRows(plan)], sources = new Set(rows.filter(row => row.kind === 'dialog' && row.pageId === pageId).map(row => row.id));
    const inputsOrOutputs = (stack: UiValueStack) => direction !== 'outputs' && reads(stack) || direction !== 'inputs' && uiValueSourceAtoms(stack.base).some(atom => atom.kind === 'stepOutput' && sources.has(atom.stepId) && (!parameterId || atom.outputId === parameterId));
    const label = `按钮步骤「${plan.name}」`;
    for (const row of rows) {
      const key = `steps/${plan.id}/${row.id}`;
      if (direction !== 'outputs' && row.kind === 'dialog' && row.pageId === pageId) add(`${key}/input`, label + '的弹窗实参', parameterId ? Object.hasOwn(row.inputs ?? {}, parameterId) : !!Object.keys(row.inputs ?? {}).length, true);
      if (direction !== 'inputs' && row.kind === 'finishDialog' && local?.has(plan.id) && (parameterId ? Object.hasOwn(row.outputs ?? {}, parameterId) : !!Object.keys(row.outputs ?? {}).length)) add(`${key}/output`, label + '的返回弹窗结果');
      for (const [path, stack] of uiClickStepValues(row)) if (inputsOrOutputs(stack)) add(`${key}/${path.join('/')}`, label + '的参数来源');
    }
    for (const output of plan.outputs ?? []) if (inputsOrOutputs(output.value)) add(`planOutput/${plan.id}/${output.id}`, label + `的输出「${output.name}」`);
  }
  return usages;
}
