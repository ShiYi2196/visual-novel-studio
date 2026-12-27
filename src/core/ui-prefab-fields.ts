import { makeId, type UiComponent, type UiPrefab } from './model';
import { uiBuiltinPrefabPublicFields } from './ui-builtin-components';
import { uiButtonTooltipFollowsText } from './ui-button-behavior-state';
import { uiImageAuthoringMode } from './ui-image';
import { uiProperties, uiPropertyApplies, type UiProperty } from './ui-properties';

export type UiPrefabFieldRequest = Omit<UiPrefab['exposed'][number], 'id'>;

const editableProperties = [
  'text', 'image', 'video', 'value', 'tooltip', 'fontSize', 'textColor', 'background', 'align',
  'width', 'height', 'opacity', 'visible',
] as const satisfies readonly UiProperty[];

export function uiPrefabProperty(component: UiComponent, path: string) {
  return editableProperties.find(property => uiProperties[property].path.join('.') === path && uiPropertyApplies(component, property));
}

function available(component: UiComponent, property: UiProperty) {
  if (!uiPropertyApplies(component, property) || component.propertyControls?.[property]) return false;
  if (component.kind === 'button' && component.objectId && !['tooltip', 'visible'].includes(property)) return false;
  if (property === 'text') return !component.binding && !component.skin?.hideText;
  if (property === 'image') return uiImageAuthoringMode(component) === 'image' && !component.recordImage && !component.assetParameterId;
  if (property === 'background' && component.kind === 'image') return uiImageAuthoringMode(component) === 'color';
  if (property === 'video') return !component.assetParameterId;
  if (property === 'tooltip') return !uiButtonTooltipFollowsText(component);
  if (property === 'visible') return !component.visibleWhen;
  if (property === 'value') return !component.parameterId;
  return true;
}

export function uiPrefabFieldChoices(component: UiComponent) {
  const fields = editableProperties.filter(property => available(component, property)).map(property => {
    const info = uiProperties[property];
    return { path: info.path.join('.'), name: info.name, common: ['text', 'image', 'video', 'value'].includes(property) };
  });
  for (const field of uiBuiltinPrefabPublicFields(component)) fields.push({ path: field.path, name: field.name, common: false });
  return fields;
}

export function prefabPublicFields(components: readonly UiComponent[], requests: readonly UiPrefabFieldRequest[]): UiPrefab['exposed'] {
  const members = new Map(components.map(component => [component.id, component]));
  const names = new Set<string>(), targets = new Set<string>();
  if (requests.length > 256) throw new Error('每个预制体最多公开 256 项。');
  return requests.map(({ componentId, path, name }) => {
    const member = members.get(componentId);
    if (!member || !uiPrefabFieldChoices(member).some(field => field.path === path)) throw new Error('所选属性已变化，请重新选择要公开的内容。');
    const label = name.trim();
    if (!label || label.length > 120) throw new Error('请为每个公开字段填写 1 到 120 字的名称。');
    if (names.has(label)) throw new Error('公开字段「' + label + '」重名了，请区分用途。');
    const target = JSON.stringify([componentId, path]);
    if (targets.has(target)) throw new Error('同一个属性只能公开一次。');
    names.add(label);
    targets.add(target);
    return { id: makeId('prefab_field'), componentId, path, name: label };
  });
}
