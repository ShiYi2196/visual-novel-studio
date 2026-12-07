import { uiAnimationProperties, type UiAnimationProperty } from './ui-animation';
import type { UiMotionPose, UiMotionPoseOverride } from './ui-animation-page-sampler';
import { uiAnimationPresetNeutral, uiAnimationPresetProperties } from './ui-animation-presets';

export interface UiMotionDragPreview {
  readonly trackId: string;
  readonly keyId: string;
  readonly originalTime: number;
  readonly previewTime: number;
}

type TimedKey = { time: number; id?: string };
export interface UiMotionDragHandle { move(time: number): void; finish(): void }
export type UiMotionCanvasPose = Readonly<UiMotionPoseOverride & { time: number }>;
export interface UiMotionCanvasPoseHandle { move(values: Readonly<UiMotionPose>): void; finish(): void }

export function uiMotionCanvasValue(pose: UiMotionCanvasPose | undefined, componentId: string | undefined, time: number, property: UiAnimationProperty | undefined): number | undefined {
  return pose && pose.componentId === componentId && pose.time === time && property ? pose.values[property] : undefined;
}

export function uiMotionPresetCanvasValue(property: UiAnimationProperty | undefined, base: number | undefined, absolute: number | undefined): number | undefined {
  if (absolute === undefined || base === undefined || !Number.isFinite(base) || !Number.isFinite(absolute)) return;
  const relativeProperty = uiAnimationPresetProperties.find(item => item === property);
  if (!relativeProperty) return;
  const value = uiAnimationPresetNeutral(relativeProperty) === 1 ? absolute / base : absolute - base;
  return Number.isFinite(value) ? value : undefined;
}

export function previewUiMotionKeys<Key extends TimedKey>(trackId: string, keys: Key[], preview: UiMotionDragPreview | undefined): Key[];
export function previewUiMotionKeys<Key extends TimedKey>(trackId: string, keys: readonly Key[], preview: UiMotionDragPreview | undefined): readonly Key[];
export function previewUiMotionKeys<Key extends TimedKey>(trackId: string, keys: readonly Key[], preview: UiMotionDragPreview | undefined): readonly Key[] {
  if (!preview || preview.trackId !== trackId || preview.originalTime === preview.previewTime || !Number.isFinite(preview.previewTime) || preview.previewTime < 0) return keys;
  const original = keys.find(key => key.time === preview.originalTime && (key.id ?? String(key.time)) === preview.keyId);
  if (!original || keys.some(key => key.time === preview.previewTime)) return keys;
  return keys.map(key => key === original ? { ...key, time: preview.previewTime } : key).sort((left, right) => left.time - right.time);
}

function createPreviewChannel<Value>() {
  let snapshot: Value | undefined;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    publish(next?: Value) { if (snapshot !== next) { snapshot = next; listeners.forEach(listener => listener()); } },
  };
}

export function createUiMotionDragSession() {
  const retime = createPreviewChannel<UiMotionDragPreview>(), pose = createPreviewChannel<UiMotionCanvasPose>();
  let owner: symbol | undefined, poseOwner: symbol | undefined;
  return {
    getSnapshot: retime.getSnapshot, subscribe: retime.subscribe,
    getPoseSnapshot: pose.getSnapshot, subscribePose: pose.subscribe,
    begin(trackId: string, key: TimedKey & { id: string }, keys: readonly TimedKey[], duration: number): UiMotionDragHandle {
      const token = Symbol(), keyId = key.id, originalTime = key.time, occupied = new Set(keys.map(item => item.time));
      owner = token; retime.publish();
      return {
        move(previewTime: number) {
          if (owner !== token) return;
          if (originalTime === previewTime || !Number.isFinite(previewTime) || previewTime < 0 || previewTime > duration || occupied.has(previewTime)) retime.publish();
          else if (retime.getSnapshot()?.previewTime !== previewTime) retime.publish({ trackId, keyId, originalTime, previewTime });
        },
        finish() { if (owner === token) { owner = undefined; retime.publish(); } },
      };
    },
    beginPose(componentId: string, time: number): UiMotionCanvasPoseHandle {
      const token = Symbol();
      poseOwner = token; pose.publish();
      return {
        move(input) {
          if (poseOwner !== token || !componentId || !Number.isFinite(time) || time < 0) return;
          const previous = pose.getSnapshot()?.values, values: UiMotionPose = {};
          let hasValue = false, changed = false;
          for (const property of uiAnimationProperties) {
            const value = input[property];
            if (value !== undefined && Number.isFinite(value)) { values[property] = value; hasValue = true; }
            if (values[property] !== previous?.[property]) changed = true;
          }
          if (!hasValue) pose.publish();
          else if (changed) pose.publish(Object.freeze({ componentId, time, values: Object.freeze(values) }));
        },
        finish() { if (poseOwner === token) { poseOwner = undefined; pose.publish(); } },
      };
    },
  };
}
