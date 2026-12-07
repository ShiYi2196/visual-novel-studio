import type { ComponentValue } from './component-v2-schema';
import { declaredUiComponents, type Asset, type GameListKey, type Project } from './model';
import { uiPage } from './ui-pages';
import { uiValueResourceTypes, uiValueTypeMatches, type UiValueAtom, type UiValueItemType, type UiValueType } from './ui-value-stack-schema';
import { uiTransformFields, type UiTransform } from './ui-transform-value';

export type UiValueResourceType = typeof uiValueResourceTypes[number];
export type UiValueSystemField = Extract<UiValueAtom, {kind: 'system'}>['field'];
export type UiValueRowField = Extract<UiValueAtom, {kind: 'row'}>['field'];
export interface UiValueSourcePort { type: UiValueType | 'any'; itemType?: UiValueItemType; assetKind?: Asset['kind'] }
export interface UiValueSourceScope {
  pageId?: string;
  designType?: UiValueType;
  assetKind?: Asset['kind'];
  rowList?: GameListKey;
  stepOutputs?: Readonly<Record<string, Readonly<Record<string, UiValueSourcePort>>>>;
  planInputs?: Readonly<Record<string, UiValueSourcePort>>;
  systemFields?: readonly UiValueSystemField[];
  confirmation?: boolean;
}
export const uiValueSystemTypes = {
  operation: 'string', message: 'string', slot: 'string', slotName: 'string', slotPage: 'string', slotIndex: 'number', slotOccupied: 'boolean', slotTime: 'string', slotTitle: 'string',
} as const satisfies Record<UiValueSystemField, UiValueType>;

export function uiValueResourceType(type: string): type is UiValueResourceType { return (uiValueResourceTypes as readonly string[]).includes(type); }

export function uiValueResourceExists(project: Project, type: UiValueResourceType, id: string): boolean {
  switch (type) {
    case 'asset': return project.assets.some(item => item.id === id);
    case 'scene': return project.scenes.some(item => item.id === id);
    case 'story': return project.nodes.some(item => item.kind === 'passage' && item.id === id);
    case 'character': return project.characters.some(item => item.id === id);
    case 'ui': return !!uiPage(project, id);
    case 'object': case 'component': return declaredUiComponents(project).some(item => item.id === id && (type === 'component' || item.objectRoot));
    case 'variable': return project.variables.some(item => item.id === id);
  }
}

export function ownUiValue(table: Readonly<Record<string, unknown>> | undefined, key: string): unknown {
  if (!table || key === '__proto__' || key === 'constructor' || key === 'prototype') return;
  const descriptor = Object.getOwnPropertyDescriptor(table, key);
  return descriptor && 'value' in descriptor ? descriptor.value : undefined;
}

export function flatUiTransform(value: unknown): value is UiTransform {
  if (typeof value !== 'object' || !value || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return (prototype === null || prototype === Object.prototype) && Reflect.ownKeys(value).every(key => {
    const field = typeof key === 'string' && (uiTransformFields as string[]).includes(key) && ownUiValue(value as Record<string, unknown>, key);
    return typeof field === 'number' && Number.isFinite(field);
  });
}

export function uiValueData(value: unknown): value is ComponentValue {
  if (typeof value === 'boolean' || typeof value === 'string' && value.length <= 32768 || typeof value === 'number' && Number.isFinite(value)) return true;
  if (!Array.isArray(value)) return flatUiTransform(value) && uiValueTypeMatches('uiTransform', value);
  if (value.length > 1024 || Object.getPrototypeOf(value) !== Array.prototype || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index++) {
    const item = Object.getOwnPropertyDescriptor(value, index);
    if (!item || !('value' in item) || Array.isArray(item.value) || !uiValueData(item.value)) return false;
  }
  return true;
}

export function checkedUiValue(project: Project, type: UiValueType, value: unknown, itemType?: UiValueItemType): ComponentValue {
  if (!uiValueData(value) || !uiValueTypeMatches(type, value, itemType)) throw new Error('计算结果与声明类型或范围不符：' + type + '。');
  const resource = type === 'list' ? itemType : type;
  if (resource && uiValueResourceType(resource)) {
    const items = new Set(Array.isArray(value) ? value : [value]);
    for (const item of items) if (typeof item === 'string' && item && !uiValueResourceExists(project, resource, item)) throw new Error('计算结果引用的资源不存在：' + item + '。');
  }
  return Array.isArray(value) ? value.map(item => typeof item === 'object' ? { ...item } : item) : typeof value === 'object' ? { ...value } : value;
}
