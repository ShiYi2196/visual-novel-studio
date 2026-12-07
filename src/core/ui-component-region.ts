import type { UiComponent } from './model';

export const uiComponentRegionDefaults = { x: 0, y: 0, width: 1, height: 1 } as const;
export const uiComponentRegionFields = { regionX: 'x', regionY: 'y', regionWidth: 'width', regionHeight: 'height' } as const;

export function uiComponentHasRegion(component: UiComponent): boolean {
  return !!component.objectId && !component.objectRoot && !component.audioSource && !component.dialogueIndicator;
}

export function uiComponentRegion(component: UiComponent) {
  return uiComponentHasRegion(component) && component.region?.mode === 'custom' ? component.region : uiComponentRegionDefaults;
}
