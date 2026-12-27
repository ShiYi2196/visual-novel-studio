import type { Project, UiComponent } from './model';
import { applyUiDesignProperty, resetUiDesignProperty } from './ui-design-properties';
import { uiLayoutProblem, uiLayoutPropertyFields, uiLayoutValues } from './ui-layout';
import { collectionSupports } from './ui-collection-layout';

export type UiInspectorLayoutProperty = keyof typeof uiLayoutPropertyFields;
export const uiInspectorTransformProperties = ['layoutRotation', 'scaleX', 'scaleY', 'anchorX', 'anchorY', 'pivotX', 'pivotY'] as const;
export const uiInspectorPaddingProperties = ['paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom'] as const;
export const uiInspectorArrangeProperties = ['layoutFlow', 'childGap', ...uiInspectorPaddingProperties] as const;
export const uiInspectorScrollProperties = ['clipChildren', 'scrollMode', 'scrollX', 'scrollY'] as const;
export const uiInspectorContainerProperties = [...uiInspectorArrangeProperties, ...uiInspectorScrollProperties] as const;
export const uiAnchorPresets = [
  { x: 0, y: 0, label: '左上' }, { x: 0.5, y: 0, label: '上中' }, { x: 1, y: 0, label: '右上' },
  { x: 0, y: 0.5, label: '左中' }, { x: 0.5, y: 0.5, label: '居中' }, { x: 1, y: 0.5, label: '右中' },
  { x: 0, y: 1, label: '左下' }, { x: 0.5, y: 1, label: '下中' }, { x: 1, y: 1, label: '右下' },
] as const;

export interface UiAnchorPresetResult {
  applied: boolean;
  skippedAxes: ('x' | 'y')[];
  reason?: string;
}

export function applyUiAnchorPreset(project: Project, component: UiComponent, anchorX: number, anchorY: number): UiAnchorPresetResult {
  const problem = uiLayoutProblem(component);
  if (problem) return { applied: false, skippedAxes: [], reason: problem };
  if (component.propertyControls?.anchorX || component.propertyControls?.anchorY) {
    return { applied: false, skippedAxes: [], reason: '位置参照点已关联参数，请先解除关联后再切换九宫格。' };
  }
  const current = uiLayoutValues(component);
  const deltaX = current.anchorX - anchorX;
  const deltaY = current.anchorY - anchorY;
  if (Math.abs(deltaX) < 1e-9 && Math.abs(deltaY) < 1e-9) {
    return { applied: false, skippedAxes: [] };
  }
  if (anchorX === 0) resetUiDesignProperty(component, 'anchorX');
  else applyUiDesignProperty(project, component, 'anchorX', anchorX);
  if (anchorY === 0) resetUiDesignProperty(component, 'anchorY');
  else applyUiDesignProperty(project, component, 'anchorY', anchorY);
  const skippedAxes: ('x' | 'y')[] = [];
  if (Math.abs(deltaX) >= 1e-9) {
    if (component.propertyControls?.x) skippedAxes.push('x');
    else applyUiDesignProperty(project, component, 'x', Number((component.x + deltaX).toFixed(6)));
  }
  if (Math.abs(deltaY) >= 1e-9) {
    if (component.propertyControls?.y) skippedAxes.push('y');
    else applyUiDesignProperty(project, component, 'y', Number((component.y + deltaY).toFixed(6)));
  }
  return { applied: true, skippedAxes };
}

export function hasUiArrangeSettings(component: UiComponent): boolean {
  const layout = uiLayoutValues(component);
  return layout.flow !== 'absolute'
    || hasUiInspectorLayoutValue(component, 'childGap')
    || uiInspectorPaddingProperties.some(property => hasUiInspectorLayoutValue(component, property));
}

export function hasUiScrollSettings(component: UiComponent): boolean {
  const layout = uiLayoutValues(component);
  return layout.clip
    || layout.scroll !== 'none'
    || hasUiInspectorLayoutValue(component, 'scrollX')
    || hasUiInspectorLayoutValue(component, 'scrollY');
}

export function hasUiInspectorLayoutValue(component: UiComponent, property: UiInspectorLayoutProperty) {
  return component.layout?.[uiLayoutPropertyFields[property]] !== undefined;
}

/** Visibility only; authored coordinates and dormant layout values remain intact. */
export function uiInspectorLayoutContext(component: UiComponent, components: readonly UiComponent[]) {
  const parent = components.find(candidate => candidate.id === component.parentId && candidate.page === component.page);
  const children = components.filter(candidate => candidate.parentId === component.id && candidate.page === component.page);
  const layout = uiLayoutValues(component), parentLayout = parent && uiLayoutValues(parent);
  const background = !!parent && component.childLayer === 'background';
  const arranged = !!parentLayout && !background && parentLayout.flow !== 'absolute';
  return {
    parent, children, layout, parentLayout, background, arranged,
    container: component.kind === 'panel' || children.length > 0 || uiInspectorContainerProperties.some(property => hasUiInspectorLayoutValue(component, property)),
    showOrder: arranged || hasUiInspectorLayoutValue(component, 'layoutOrder'),
    showGap: layout.flow !== 'absolute' || hasUiInspectorLayoutValue(component, 'childGap'),
    scrollXEnabled: layout.scroll === 'horizontal' || layout.scroll === 'both',
    scrollYEnabled: layout.scroll === 'vertical' || layout.scroll === 'both',
    showScrollX: layout.scroll === 'horizontal' || layout.scroll === 'both' || hasUiInspectorLayoutValue(component, 'scrollX'),
    showScrollY: layout.scroll === 'vertical' || layout.scroll === 'both' || hasUiInspectorLayoutValue(component, 'scrollY'),
  };
}

export function uiInspectorChildScope(component: UiComponent): string | undefined {
  if (component.kind === 'flowchart') return '这里的子对象属于整个剧情图，不会复制到每个剧情节点。';
  if (component.kind === 'keyboard') return '这里的子对象属于整个键盘，不会复制到每个按键。';
  if (component.kind === 'staffRoll') return '这里的子对象属于整个名单，不会复制到每行内容。';
  if (component.kind === 'pauseMenu') return '这里的子对象属于整个菜单，不会复制到每个菜单按钮。';
  if (collectionSupports(component)) {
    return '这里的子对象属于整个列表，不会复制到每个条目；条目内部请使用“编辑条目部件”。';
  }
}
