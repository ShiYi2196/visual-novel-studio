import type { Project, UiButtonState, UiComponent } from './model';
import { uiControlDefinition } from './ui-control-properties';
import { collectionSupports } from './ui-collection-layout';
import { uiControlKindName } from './ui-control-authoring';
import { uiValueStackContentBinding } from './ui-value-stack-schema';
import { uiInspectorImageMode, uiInspectorTextProperties, uiInspectorTextStateProperties, uiInspectorUsesTextSection } from './ui-inspector-content';
import { uiDesignPropertyApplies } from './ui-design-properties';
import type { UiProperty } from './ui-properties';

export const uiInspectorStateNames: Record<UiButtonState, string> = { idle: '普通', hover: '鼠标经过', pressed: '按住', selected: '开启', disabled: '不可用' };
export const uiInspectorStateImages = { idle: 'idleImage', hover: 'hoverImage', pressed: 'pressedImage', selected: 'selectedImage', disabled: 'disabledImage' } as const satisfies Record<UiButtonState, UiProperty>;
export const uiInspectorTextColors = { idle: 'textColor', hover: 'hoverTextColor', pressed: 'hoverTextColor', selected: 'selectedTextColor', disabled: 'disabledTextColor' } as const satisfies Record<UiButtonState, UiProperty>;
export const uiInspectorBackgrounds = { idle: 'background', hover: 'hoverBackground', pressed: 'pressedBackground', selected: 'selectedBackground', disabled: 'disabledBackground' } as const satisfies Record<UiButtonState, UiProperty>;
export const uiInspectorSlicingLabels = ['九宫格边距', '四角', '切片', '源图像素', '图片左边距', '图片上边距', '图片右边距', '图片下边距'];

export const uiInteractionIconLabels = { hover: '悬停图标', pressed: '按下图标', selected: '选中图标', disabled: '禁用图标' } as const;
export const uiInteractionIconSearch = ['交互图标', ...Object.values(uiInteractionIconLabels), '鼠标经过图标', '按住图标', '开启图标', '不可用图标'];

export function uiInspectorStyleSection(project: Project, component: UiComponent) {
  if (component.kind === 'button') return { owner: 'interaction', title: '按钮底图与边框' } as const;
  if (component.kind === 'image') return { owner: 'content', title: uiInspectorImageMode(component) === 'color' ? '色块颜色与边框' : '边框与图片效果' } as const;
  if (component.kind === 'progress') return { owner: 'content', title: '轨道与填充' } as const;
  if (component.kind === 'panel') return undefined;
  if (component.kind === 'text' || component.kind === 'staffRoll' || component.kind === 'video' || component.kind === 'spine') {
    return { owner: 'visibility', title: component.kind === 'staffRoll' ? '背景颜色' : '背景与边框' } as const;
  }
  if (collectionSupports(component)) return { owner: 'special', title: '条目与部件样式' } as const;
  const controlKind = uiControlKindName(project, component);
  return { owner: 'special', title: controlKind ? `${controlKind}样式` : '内置部件样式' } as const;
}

/** Authoring surface support is shared by appearance fields and search. */
export function uiInspectorSkinApplies(project: Project, component: UiComponent): boolean {
  return component.kind === 'button' || component.binding === 'tooltip' || uiValueStackContentBinding(component.propertyControls?.text?.stack) === 'tooltip' || collectionSupports(component) || component.kind === 'pauseMenu'
    || component.kind === 'image' && !!component.parentId && !!component.inheritState
    || component.kind === 'preferenceChoice' && !component.parameterId && uiControlDefinition(project, component)?.choice === true;
}

export function editableTextStyleProperties(project: Project, component: UiComponent, states: readonly UiButtonState[]) {
  return uiInspectorTextProperties.filter(property => uiDesignPropertyApplies(component, property, project)
    && (!uiInspectorTextStateProperties.some(key => key === property) || states.some(state => uiInspectorTextColors[state] === property)));
}

export function uiInspectorStyleCapabilities(project: Project, component: UiComponent) {
  const states = uiInspectorAppearanceStates(project, component);
  const imageMode = uiInspectorImageMode(component);
  const repeated = collectionSupports(component) || component.kind === 'pauseMenu';
  const skin = uiInspectorSkinApplies(project, component);
  const textInAppearance = !uiInspectorUsesTextSection(component) && component.kind !== 'button' && uiDesignPropertyApplies(component, 'textColor', project);
  const hasFill = imageMode !== 'image' && uiDesignPropertyApplies(component, 'background', project);
  const hasBorder = uiDesignPropertyApplies(component, 'borderWidth', project);
  const supportedStateColor = hasFill && !repeated && uiDesignPropertyApplies(component, 'hoverBackground', project) && component.kind !== 'progress';
  return { states, imageMode, repeated, skin, textInAppearance, hasFill, hasBorder, supportedStateColor };
}

export function uiInspectorAppearanceStates(project: Project, component: UiComponent): readonly UiButtonState[] {
  if (component.binding === 'tooltip' || uiValueStackContentBinding(component.propertyControls?.text?.stack) === 'tooltip' || component.kind === 'historyList') return ['idle'];
  if (component.kind === 'choiceList') return ['idle', 'hover', 'pressed'];
  if (component.kind === 'saveSlots' || component.kind === 'preferenceChoice' && uiInspectorSkinApplies(project, component)) return ['idle', 'hover', 'pressed', 'disabled'];
  if (uiInspectorSkinApplies(project, component) || component.parentId && component.inheritState && component.kind === 'text') return ['idle', 'hover', 'pressed', 'selected', 'disabled'];
  return ['idle'];
}
