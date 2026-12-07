import type { Project, UiAnimationClip, UiComponent } from '../core/model';
import type { UiAnimationProperty } from '../core/ui-animation';
import { uiAnimationInitial, uiClipComponents } from '../core/ui-animation-clips';
import { addUiPresetTrack } from '../core/ui-animation-preset-authoring';
import { applyUiPresetSample, finiteUiGeometry, presetGeometryProblem, uiAnimationPresetProbeTimes } from '../core/ui-animation-preset-geometry';
import { applyUiAnimationPresetValue, sampleUiAnimationPreset, uiAnimationPresetNeutral, type UiAnimationPreset } from '../core/ui-animation-presets';
import { animationEditTime, recordUiPresetKey } from '../core/ui-animation-timeline';
import { uiOffersDisplayState } from '../core/ui-author-state';
import { confirmationMessageInputId, confirmationPageInterface, isConfirmationPage } from '../core/ui-confirmation';
import { resolveUiDesignControllerPage, uiDesignPageSnapshot } from '../core/ui-design-page-preview';
import { resolveUiHierarchy, uiAncestors, uiSubtreeIds, type UiHierarchyRow } from '../core/ui-hierarchy';
import { resolveUiLayout, uiPolygonBounds } from '../core/ui-layout';
import { isUiPageMedia } from '../core/ui-page-media-kind';

export const presetCanvasProperties = ['x', 'y', 'scaleX', 'scaleY', 'layoutRotation'] as const;

export function uiPresetOpeningTime(preset: UiAnimationPreset) {
  const opacity = preset.tracks.find(track => track.property === 'opacity');
  if (opacity?.keys[0]?.time !== 0 || opacity.keys[0].value !== 0) return 0;
  return opacity.keys.find(frame => frame.value > 0)?.time ?? 0;
}
type CanvasProperty = typeof presetCanvasProperties[number];
type CanvasPose = Readonly<Partial<Record<UiAnimationProperty, number>>>;

export function uiPresetPreviewPage(project: Project, pageId: string) {
  const uiInstanceId = pageId.startsWith('ui:') ? project.ui.activeInstanceId ?? 'base' : undefined;
  const source = uiClipComponents(project, { pageId, uiInstanceId });
  const messageId = confirmationMessageInputId(project, pageId);
  const initial = isConfirmationPage(project, pageId) ? confirmationPageInterface(project, pageId).inputs.find(input => input.id === messageId && input.dataType === 'string')?.defaultValue : undefined;
  const overlay = pageId === 'ui:messageBox' || project.ui.customPages.find(page => page.id === pageId)?.opening?.presentation === 'overlay';
  const confirmation = typeof initial === 'string' && initial.trim() ? initial : overlay ? '确定要继续吗？' : undefined;
  const components = resolveUiDesignControllerPage(project, source, pageId).components.map(component => uiDesignPageSnapshot(project, component, confirmation === undefined || !messageId ? undefined : { [messageId]: confirmation }).component);
  const rows = resolveUiHierarchy(components, { design: true, viewport: project, playerOpacity: Number(project.playerDefaults?.dialogueOpacity ?? 1), visible: component => component.page !== 'save' || component.saveMode !== 'load' });
  const byRow = new Map(rows.map(row => [row.component.id, row])), visual = uiOffersDisplayState(project, components);
  const targets = components.filter(component => !component.objectId && !isUiPageMedia(component) && visual(component) && byRow.get(component.id)?.visible);
  const onCanvas = ({ component, visible, geometry }: UiHierarchyRow) => {
    if (!visible || !geometry || geometry.clippedOut || (component.style?.opacity ?? 1) <= 0) return false;
    const bounds = uiPolygonBounds(geometry.visiblePolygon);
    return bounds.width > 0 && bounds.height > 0 && bounds.x < project.width && bounds.y < project.height && bounds.x + bounds.width > 0 && bounds.y + bounds.height > 0;
  };
  const painted = new Set(rows.filter(row => !isUiPageMedia(row.component) && onCanvas(row) && (!row.component.objectRoot || row.component.stageDisplay || row.component.template || row.component.repeat)).map(({ component }) => component.objectId ?? component.id));
  const defaultTarget = targets.find(component => painted.has(component.id) && (component.width < 1 || component.height < 1)) ?? targets.find(component => painted.has(component.id)) ?? targets[0];
  const byId = new Map(components.map(component => [component.id, component]));
  const targetFor = (id?: string) => { const owner = id && byId.get(id)?.objectId; return targets.find(component => component.id === (owner || id)) ?? defaultTarget; };
  return { source, components, targets, targetFor, uiInstanceId };
}

export function uiPresetPreviewClip(pageId: string, preset: UiAnimationPreset, target?: UiComponent, uiInstanceId?: string): UiAnimationClip {
  return { id: 'preset_preview', pageId, uiInstanceId, name: preset.name, duration: preset.duration, tracks: target ? preset.tracks.map(({ property, keys }) => {
    const base = uiAnimationInitial(target, property);
    let previous = base;
    return { id: property, componentId: target.id, property, keys: keys.map(key => {
      const value = applyUiAnimationPresetValue(property, base, key.value);
      if (!Number.isFinite(value) || key.time > 0 && !Number.isFinite(value - previous)) throw new Error(presetGeometryProblem);
      previous = value;
      return { ...key, id: String(key.time), value };
    }) };
  }) : [] };
}

export function checkUiPresetCanvasGeometry(preset: UiAnimationPreset, target: UiComponent, components: readonly UiComponent[], viewport: { width: number; height: number }) {
  if (!preset.tracks.some(track => track.property !== 'opacity')) return;
  const root = uiAncestors(components, target.id).at(-1) ?? target, ids = uiSubtreeIds(components, root.id);
  const family = components.filter(component => ids.has(component.id));
  for (const at of uiAnimationPresetProbeTimes(preset)) {
    const displayed = applyUiPresetSample(target, sampleUiAnimationPreset(preset, at));
    const geometry = resolveUiLayout(family.map(component => component.id === target.id ? displayed : component), viewport);
    for (const value of geometry.values()) if (!finiteUiGeometry(value)) throw new Error(presetGeometryProblem);
  }
}

const samePoseValue = (before: number, after: number) => before === after || Math.abs(before - after) <= Number.EPSILON * 4 * Math.max(Math.abs(before), Math.abs(after));

export function uiPresetCanvasEdits(preset: UiAnimationPreset, target: UiComponent, pose: CanvasPose, time: number) {
  if (!Number.isFinite(time) || time < 0 || time > preset.duration) throw new Error('预设播放头不在动画范围内。');
  const sample = sampleUiAnimationPreset(preset, time), edits: { property: CanvasProperty; value: number }[] = [];
  for (const property of presetCanvasProperties) {
    const displayed = pose[property];
    if (displayed === undefined) continue;
    const base = uiAnimationInitial(target, property), before = applyUiAnimationPresetValue(property, base, sample[property] ?? uiAnimationPresetNeutral(property));
    if (!Number.isFinite(displayed) || !Number.isFinite(before)) throw new Error(presetGeometryProblem);
    if (samePoseValue(before, displayed)) continue;
    const multiply = uiAnimationPresetNeutral(property) === 1;
    if (multiply && base === 0) throw new Error('该方向的设计缩放为 0，无法从画布反推倍率。');
    const value = multiply ? displayed / base : displayed - base;
    const restored = applyUiAnimationPresetValue(property, base, value);
    if (!Number.isFinite(value) || !Number.isFinite(restored) || Math.abs(restored - displayed) > Number.EPSILON * 4 * Math.max(1, Math.abs(displayed))) throw new Error(presetGeometryProblem);
    edits.push({ property, value });
  }
  return edits;
}

export function recordUiPresetCanvasPose(draft: UiAnimationPreset, target: UiComponent, pose: CanvasPose, time: number) {
  const edits = uiPresetCanvasEdits(draft, target, pose, time);
  for (const { property } of edits) {
    const track = draft.tracks.find(item => item.property === property);
    if (track && track.keys.length >= 1024 && !track.keys.some(key => key.time === animationEditTime(time, draft.duration, track.keys))) throw new Error('轨道已达 1024 帧上限。');
  }
  return edits.map(({ property, value }) => {
    addUiPresetTrack(draft, property);
    return { property, time: recordUiPresetKey(draft, property, time, value).time };
  });
}
