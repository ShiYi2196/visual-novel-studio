import { makeId, type Project, type UiAnimationClip, type UiAnimationTrack, type UiComponent } from './model';
import { uiAnimationProperties, type UiAnimationProperty } from './ui-animation';
import { uiAnimationInitial } from './ui-animation-clips';
import type { UiMotionPose } from './ui-animation-page-sampler';
import { prepareUiMotionSampler } from './ui-animation-timeline';
import { uiControllerPageInputs } from './ui-controller-page-ports';
import { uiAncestors } from './ui-hierarchy';
import { previewUiMotionKeys, type UiMotionDragPreview } from './ui-motion-drag-preview';
import { isUiPageMedia } from './ui-page-media-kind';
import { uiProperties, uiPropertyApplies } from './ui-properties';
import { uiPropertyControlFor, uiPropertyControlSourceProblem } from './ui-property-control';

export type UiPagePose = UiMotionPose;
export interface UiPagePoseField {
  property: UiAnimationProperty; target: UiComponent; track?: UiAnimationTrack; initial: number; blocked?: string; sample(time: number): number;
}

export function uiPagePoseFields(project: Project, clip: UiAnimationClip, components: readonly UiComponent[], selectedId?: string, preview = components): UiPagePoseField[] {
  const selected = components.find(item => item.id === selectedId);
  if (!selected || isUiPageMedia(selected)) return [];
  const owner = selected.objectId && components.find(item => item.id === selected.objectId && item.page === selected.page && item.kind === 'panel' && item.objectRoot && !item.objectId);
  const locked = [selected, ...uiAncestors(components, selected.id)].find(item => item.editor?.locked);
  return uiAnimationProperties.flatMap(property => {
    const spatial = property !== 'opacity' && property !== 'value';
    const target = selected.objectId && spatial ? owner : selected;
    if (!target || !uiPropertyApplies(target, property, project)) return [];
    const source = preview.find(item => item.id === target.id) ?? target, control = uiPropertyControlFor(project, source, property);
    const blocked = locked ? `“${locked.name || locked.text || '对象'}”已锁定。` : control ? uiPropertyControlSourceProblem(project, source, control.property, control.control)
      ?? (control.control.mode === 'follow' ? '此属性单向跟随来源，不能录制动画。' : undefined)
      : Object.hasOwn(uiControllerPageInputs(source) ?? {}, property) ? '此属性跟随页面输入，不能录制动画。' : undefined;
    const track = clip.tracks.find(row => row.componentId === target.id && row.property === property);
    const initial = uiAnimationInitial(source, property);
    return [{ property, target, track, initial, blocked, sample: track ? prepareUiMotionSampler(track.keys, initial) : () => initial }];
  });
}

export function previewUiPagePoseRetime(fields: readonly UiPagePoseField[], drag?: UiMotionDragPreview) {
  if (!drag) return;
  const field = fields.find(item => item.track?.id === drag.trackId), track = field?.track;
  if (!field || !track) return;
  const keys = previewUiMotionKeys(track.id, track.keys, drag);
  if (keys !== track.keys) return { field, keys, sample: prepareUiMotionSampler(keys, field.initial) };
}

export function uiPagePoseFieldProblem(field: UiPagePoseField, time: number, trackCount: number) {
  if (field.blocked) return field.blocked;
  if (!field.track && trackCount >= 128) return '动画已达 128 条轨道上限。';
  if (field.track && field.track.keys.length >= 1024 && !field.track.keys.some(key => key.time === time)) return '轨道已达 1024 帧上限。';
}

export function uiPagePoseChanges(clip: UiAnimationClip, fields: readonly UiPagePoseField[], time: number, values: Readonly<UiPagePose>, anchor?: UiAnimationProperty) {
  if (!Number.isFinite(time) || time < 0 || time > clip.duration) throw new Error('播放头不在当前动画的有效时间内。');
  const changes: { field: UiPagePoseField; value: number }[] = [];
  for (const [property, value] of Object.entries(values)) {
    const field = fields.find(item => item.property === property);
    if (!field) throw new Error('此对象或组件不支持该动画属性。');
    const { name, min, max } = uiProperties[field.property];
    if (typeof value !== 'number' || !Number.isFinite(value) || min !== undefined && value < min || max !== undefined && value > max) throw new Error(`${name}超出有效范围。`);
    const sample = field.sample(time), unchanged = Math.abs(sample - value) <= Number.EPSILON * 8 * Math.max(1, Math.abs(sample), Math.abs(value));
    if (unchanged && (anchor !== property || field.track?.keys.some(key => key.time === time))) continue;
    const problem = uiPagePoseFieldProblem(field, time, clip.tracks.length);
    if (problem) throw new Error(problem);
    changes.push({ field, value });
  }
  if (clip.tracks.length + changes.filter(({ field }) => !field.track).length > 128) throw new Error('本次姿态需要的轨道超过 128 条上限。');
  return changes;
}

export function recordUiPagePose(clip: UiAnimationClip, fields: readonly UiPagePoseField[], time: number, values: Readonly<UiPagePose>, anchor?: UiAnimationProperty) {
  const changes = uiPagePoseChanges(clip, fields, time, values, anchor);
  if (!changes.length) return;
  const tracks = [...clip.tracks];
  const keys = changes.map(({ field: { track, property, target }, value }) => {
    const index = track ? tracks.indexOf(track) : -1;
    if (track && index < 0) throw new Error('动画轨道已改变，请重新选择播放头。');
    const existing = track?.keys.find(key => key.time === time);
    const key = existing ? { ...existing, value } : { id: makeId('ui_key'), time, value, easing: 'linear' as const };
    const next: UiAnimationTrack = track ? { ...track, keys: existing ? track.keys.map(item => item === existing ? key : item) : [...track.keys, key].sort((before, after) => before.time - after.time) }
      : { id: makeId('ui_track'), componentId: target.id, property, keys: [key] };
    if (index < 0) tracks.push(next); else tracks[index] = next;
    return { trackId: next.id, keyId: key.id, property };
  });
  return { clip: { ...clip, tracks }, keys };
}
