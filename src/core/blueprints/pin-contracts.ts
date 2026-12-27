export const blueprintPinTypes = Object.freeze([
  'exec', 'boolean', 'number', 'string', 'asset', 'scene', 'character', 'story', 'ui', 'uiObject', 'component', 'uiTransform', 'list', 'tableRow', 'stageObject', 'any',
] as const);

export type BlueprintPinType = typeof blueprintPinTypes[number];
interface TypedPin { readonly direction: 'input' | 'output'; readonly dataType: BlueprintPinType }

export function blueprintTypesCompatible(from: BlueprintPinType, to: BlueprintPinType): boolean {
  if (from === 'exec' || to === 'exec' || from === 'tableRow' || to === 'tableRow') return from === to;
  if (from === 'uiObject' || to === 'uiObject') return from === 'uiObject' && (to === 'uiObject' || to === 'component');
  if (to === 'story') return from === 'story';
  return from === to || from === 'any' || to === 'any';
}

export function blueprintPinsCompatible(from: TypedPin, to: TypedPin): boolean {
  return from.direction === 'output' && to.direction === 'input' && blueprintTypesCompatible(from.dataType, to.dataType);
}
