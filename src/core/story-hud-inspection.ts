import { conditionDescription, conditionParameterIds } from './condition-description';
import type { Project, UiComponent, VariableValue } from './model';
import { matches } from './preview-route';
import { uiComponentStateParentId, uiHierarchyDepthLimit } from './ui-component-state';
import type { UiHierarchyRow } from './ui-hierarchy';
import { uiClipPolygon, uiPolygonBounds, uiRectPolygon } from './ui-layout';
import { componentName, uiInstalledComponentType } from './ui-names';
import { formatUiText } from './ui-text-format';

interface HudSnapshot {
  rows: readonly UiHierarchyRow[];
  components: readonly UiComponent[];
  variables: Readonly<Record<string, VariableValue>>;
  disabled: ReadonlySet<string>;
  problems: ReadonlyMap<string, string>;
}

export function inspectStoryHud(project: Project, scene: HudSnapshot, painted: readonly UiHierarchyRow[]) {
  const members = new Map(scene.components.map(item => [item.id, item]));
  const rows = new Map(scene.rows.map(row => [row.component.id, row]));
  const parameters = new Map(project.variables.map(item => [item.id, item]));
  const drawn = new Set(painted.map(row => row.component.id));
  const viewport = uiRectPolygon({ x: 0, y: 0, width: project.width, height: project.height });
  const gates = new Map<string, { message: string; blocking: boolean }[]>();
  function reasons(part: UiComponent) {
    const known = gates.get(part.id);
    if (known) return known;
    const result: { message: string; blocking: boolean }[] = [];
    const add = (message: string, blocking = true) => result.push({ message, blocking });
    const problem = scene.problems.get(part.id);
    if (scene.disabled.has(part.id)) add('常驻对象已停用');
    else if (problem) add(problem);
    else {
      for (const key of ['active', 'visible'] as const) {
        const control = part.propertyControls?.[key];
        const off = part[key] === false;
        if (control) {
          const parameter = control.parameterId && parameters.get(control.parameterId);
          const source = control.stack ? '公式结果为' : '开关' + (parameter ? '「' + parameter.name + '」' : '') + '已';
          add((key === 'active' ? '激活' : '显示') + source + (off ? '关闭' : '开启'), off);
        } else if (off) add(key === 'active' ? '已停用' : '已关闭显示');
      }
      if (part.visibleWhen) {
        const condition = part.visibleWhen;
        const ids = conditionParameterIds(condition);
        const current = ids.length === 1 ? '，当前' + formatUiText(scene.variables[ids[0]]) : '';
        const expected = condition.kind === 'compare' && typeof condition.value === 'boolean'
          ? '「' + parameters.get(condition.variableId)?.name + '」' + formatUiText(condition.operator === 'eq' ? condition.value : !condition.value)
          : conditionDescription(project, condition);
        add('需要' + expected + current, !matches(condition, scene.variables));
      }
      if (part.style?.opacity === 0) add('不透明度为 0');
    }
    gates.set(part.id, result);
    return result;
  }

  return scene.components.flatMap(component => {
    if (component.objectRoot || component.audioSource || component.dialogueIndicator) return [];
    const row = rows.get(component.id);
    const geometry = row?.geometry;
    const owner = component.objectId && members.get(component.objectId);
    const details: { message: string; blocking: boolean }[] = [];
    let part = members.get(component.id);
    for (let depth = 0; part && depth <= uiHierarchyDepthLimit; depth++) {
      const prefix = depth && part.id !== component.objectId ? '「' + componentName(part) + '」' : '';
      for (const reason of reasons(part)) details.push({ ...reason, message: prefix + reason.message });
      const parentId = uiComponentStateParentId(part);
      part = parentId ? members.get(parentId) : undefined;
    }
    let visible = drawn.has(component.id);
    if (visible && geometry) {
      const bounds = uiPolygonBounds(uiClipPolygon(geometry.visiblePolygon, viewport));
      if (!bounds.width || !bounds.height) {
        visible = false;
        details.push({ message: '在画布范围外', blocking: true });
      }
    }
    if (!visible && !details.some(detail => detail.blocking)) {
      const message = row?.component.style?.opacity === 0 ? '不透明度为 0' : geometry?.clippedOut ? '已被裁切或尺寸为 0' : '本句无法预览此组件';
      details.push({ message, blocking: true });
    }
    if (visible && component.kind === 'button' && row?.state === 'disabled') details.push({ message: '按钮不可用', blocking: false });
    const name = component.name || (owner && componentName(owner)) || componentName(component);
    return [{ id: component.id, name, kind: uiInstalledComponentType(component), visible,
      details: details.filter(detail => visible || detail.blocking).map(detail => detail.message) }];
  });
}
