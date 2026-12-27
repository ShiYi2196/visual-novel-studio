import type { Project, UiComponent } from './model';
import { uiAssetBinding } from './ui-asset-binding';
import { uiBuiltinAdapter } from './ui-builtin-components';
import { collectionSupports } from './ui-collection-layout';
import { uiControlBindingName } from './ui-control-authoring';
import { uiControlDefinition, uiControlPrimaryProperty } from './ui-control-properties';
import { uiImageAuthoringMode, uiImageModeNames } from './ui-image';
import { uiInspectorCollection } from './ui-inspector-collection';
import { bindingNames } from './ui-names';
import { uiPropertyControlFor, uiPropertyControlSourceName } from './ui-property-control';
import { uiRepeatRow, uiRepeatSource, uiSystemRepeat } from './ui-repeat';
import type { UiProperty } from './ui-properties';

/** Formatting stays with the installed text component. Content and source
 * changes keep their dedicated fields and are not part of formatting resets. */
export const uiInspectorTextEffectProperties = [
  'outlineWidth', 'outlineColor', 'outlineOpacity',
  'shadowX', 'shadowY', 'shadowColor', 'shadowOpacity', 'shadowBlur', 'shadowSpread',
] as const satisfies readonly UiProperty[];

/** Pressed text shares the hover color; it does not have a separate field. */
export const uiInspectorTextStateProperties = [
  'hoverTextColor', 'selectedTextColor', 'disabledTextColor',
] as const satisfies readonly UiProperty[];

export const uiInspectorTextProperties = [
  'font', 'fontSize', 'align', 'textColor', ...uiInspectorTextStateProperties,
  ...uiInspectorTextEffectProperties,
] as const satisfies readonly UiProperty[];

/** Name the source section after the function it edits. Hidden button captions
 * remain restoration data and do not represent an installed text component. */
export function uiInspectorContentTitle(component: UiComponent): string | undefined {
  if (uiInspectorUsesTextSection(component)) return '文字';
  if (component.kind === 'button') return;
  if (component.kind === 'image') return '图像';
  if (component.kind === 'video') return '视频';
  if (component.kind === 'spine') return '骨骼动画';
  if (component.kind === 'progress') return '进度';
  if (collectionSupports(component)) return '列表内容';
  return '内容';
}

/** Native and collection controls keep their shared text defaults in appearance. */
export function uiInspectorUsesTextSection(component: UiComponent): boolean {
  return component.kind === 'text' || component.kind === 'staffRoll' || component.kind === 'button' && !component.skin?.hideText;
}

export function uiInspectorIsInput(component: UiComponent) {
  return uiBuiltinAdapter(component.kind)?.editor.route === 'input';
}

export function uiInspectorImageMode(component: UiComponent) {
  return component.kind === 'image' ? uiImageAuthoringMode(component) : undefined;
}

export function uiInspectorContentFields(project: Project, component: UiComponent, driven: readonly UiProperty[] = [], peers?: readonly UiComponent[]) {
  const imageMode = uiInspectorImageMode(component);
  const textDriven = driven.includes('text');
  const mediaDriven = driven.includes('image') || driven.includes('video');
  const row = imageMode === 'image' && !mediaDriven ? peers ? uiRepeatRow(peers, component)?.repeat?.source : uiRepeatSource(project, component) : undefined;
  const thumbnail = imageMode === 'image' && !mediaDriven && (!!component.recordImage || uiSystemRepeat(row));
  return {
    imageMode, mediaDriven, thumbnail,
    text: component.kind === 'text' && !textDriven,
    textLayout: component.kind === 'text' && !component.binding,
    title: uiInspectorIsInput(component) && !textDriven && !component.binding,
    progress: component.kind === 'progress' && !driven.includes('value'),
  };
}

export type UiInspectorContentFields = ReturnType<typeof uiInspectorContentFields>;

export function uiInspectorSourceSummary(project: Project, component: UiComponent, property: UiProperty) {
  const source = uiPropertyControlFor(project, component, property)?.control;
  if (source) return (source.mode === 'sync' ? '同步：' : '跟随：') + uiPropertyControlSourceName(project, source);
}

const sourceProperties: Partial<Record<UiComponent['kind'], UiProperty>> = {
  text: 'text', button: 'text', image: 'image', video: 'video', progress: 'value',
};

export function uiInspectorContentSummary(project: Project, component: UiComponent): string {
  if (uiInspectorImageMode(component) === 'color') {
    const color = uiInspectorSourceSummary(project, component, 'background') ?? component.style?.background;
    return color ? uiImageModeNames.color + ' · ' + color : uiImageModeNames.color;
  }
  const collection = uiInspectorCollection(project, component);
  if (collection) return collection.source;
  const control = uiControlDefinition(project, component);
  const property = control ? uiControlPrimaryProperty(control) : sourceProperties[component.kind];
  const source = property && uiInspectorSourceSummary(project, component, property);
  if (source) return source;
  if (component.binding) return bindingNames[component.binding];
  if (uiInspectorIsInput(component)) return uiControlBindingName(project, component);
  if (component.kind === 'text' || component.kind === 'button') return component.text || '固定文字';
  if (component.kind === 'staffRoll') return component.text.split(/\r?\n/).filter(line => line.trim()).length + ' 行名单';
  if (component.recordImage) return '本行缩略图';
  if (component.assetParameterId) return uiAssetBinding(project, component)?.name ?? '素材参数失效';
  if (component.assetId) return project.assets.find(asset => asset.id === component.assetId)?.name ?? '素材已移除';
  if (component.kind === 'image') return '未设置图片';
  if (component.kind === 'progress') return Math.round((component.value ?? 0) * 100) + '%';
  return component.text || '内容来源';
}
