import type { UiComponent, UiSkin } from './model';
import type { ComponentValue } from './component-v2-schema';

export const uiScrollbarType = 'ui.scrollbar';
export const uiScrollbarStates = ['idle', 'hover', 'pressed', 'disabled'] as const;
export const uiScrollbarColors = { track: '#282e2c', idle: '#d4cbb5', hover: '#fff5de', pressed: '#c9c0aa', disabled: '#626b68' };

export function uiScrollbarTargetSupports(component: UiComponent, vertical: boolean): boolean {
  if (component.repeat) return vertical;
  return !component.objectRoot && (component.kind === 'flowchart' && component.list?.layout === 'flow' || vertical && component.kind === 'historyList');
}

export function uiScrollbarMount(component: UiComponent) {
  return component.scriptBehaviors?.find(mount => mount.enabled !== false && mount.builtin?.type === uiScrollbarType && mount.builtin.version === 1);
}

export function uiScrollbarAppearance(fields: Readonly<Record<string, ComponentValue>>) {
  const trackId = typeof fields.track_image === 'string' ? fields.track_image : undefined;
  const fit = fields.fit === 'nineSlice' || fields.fit === 'contain' ? fields.fit : 'stretch';
  const borders = { left: 12, top: 12, right: 12, bottom: 12 };
  if (typeof fields.border === 'number') for (const edge of Object.keys(borders) as (keyof typeof borders)[]) borders[edge] = fields.border;
  const skin: UiSkin = { fit, borders };
  const colors = { ...uiScrollbarColors };
  for (const state of uiScrollbarStates) {
    const asset = fields[`${state}_image`], color = fields[`${state}_color`];
    if (typeof asset === 'string' && asset) skin[state] = asset;
    if (typeof color === 'string' && color) colors[state] = color;
  }
  if (typeof fields.track_color === 'string' && fields.track_color) colors.track = fields.track_color;
  const trackThickness = typeof fields.track_thickness === 'number' ? fields.track_thickness : 8;
  return { trackId, skin, colors, trackThickness };
}

export function uiScrollbarGeometry(length: number, page: number, range: number, value: number, minThumb = 16) {
  const thumbSize = range > 0 ? Math.min(length, Math.max(minThumb, Math.floor(length * page / (page + range)))) : length;
  const travel = length - thumbSize;
  const position = range > 0 ? Math.floor(Math.max(0, Math.min(1, value / range)) * travel) : 0;
  return { thumbSize, travel, position };
}
