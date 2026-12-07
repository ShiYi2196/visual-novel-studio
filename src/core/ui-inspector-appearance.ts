import type { Project, UiButtonState, UiComponent } from './model';
import { uiControlDefinition } from './ui-control-properties';
import { collectionSupports } from './ui-collection-layout';
import { uiControlKindName } from './ui-control-authoring';
import { uiValueStackContentBinding } from './ui-value-stack-schema';

export const uiInspectorStateNames: Record<UiButtonState, string> = { idle: '普通', hover: '鼠标经过', pressed: '按住', selected: '开启', disabled: '不可用' };

export const uiInteractionIconLabels = { hover: '悬停图标', pressed: '按下图标', selected: '选中图标', disabled: '禁用图标' } as const;
export const uiInteractionIconSearch = ['交互图标', ...Object.values(uiInteractionIconLabels), '鼠标经过图标', '按住图标', '开启图标', '不可用图标'];

export function uiInspectorStyleSection(project: Project, component: UiComponent) {
  if (component.kind === 'button') return { owner: 'interaction', title: '按钮底图与边框' } as const;
  if (component.kind === 'image') return { owner: 'content', title: '颜色、边框与图片效果' } as const;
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

export function uiInspectorAppearanceStates(project: Project, component: UiComponent): readonly UiButtonState[] {
  if (component.binding === 'tooltip' || uiValueStackContentBinding(component.propertyControls?.text?.stack) === 'tooltip' || component.kind === 'historyList') return ['idle'];
  if (component.kind === 'choiceList') return ['idle', 'hover', 'pressed'];
  if (component.kind === 'saveSlots' || component.kind === 'preferenceChoice' && uiInspectorSkinApplies(project, component)) return ['idle', 'hover', 'pressed', 'disabled'];
  if (uiInspectorSkinApplies(project, component) || component.parentId && component.inheritState && component.kind === 'text') return ['idle', 'hover', 'pressed', 'selected', 'disabled'];
  return ['idle'];
}
