import { makeId, uiComponentSchema, type Project, type UiAnimationClip, type UiAnimationKey, type UiComponent } from './model';
import { pageAndBindingFormat, requireProjectFormat } from './project-format';
import { projectReadSnapshot } from './project-mutation';
import { uiAnimationClipProblems, uiAnimationInitial, uiPageAnimations } from './ui-animation-clips';
import { prepareUiPageMotion } from './ui-animation-page-sampler';
import { finiteUiGeometry, presetGeometryProblem, uiAnimationPresetProbeTimes } from './ui-animation-preset-geometry';
import { applyUiAnimationPresetValue, customUiAnimationPresetSchema, isBuiltinUiAnimationPresetId, uiAnimationPresets, uiAnimationPresetSchema, type UiAnimationPreset, type UiAnimationPresetTrack } from './ui-animation-presets';
import { uiOffersDisplayState } from './ui-author-state';
import { assertUnlocked, templatePage } from './ui-component-templates';
import { uiControllerPageInputs } from './ui-controller-page-ports';
import { resolveUiDesignControllerPage, uiDesignPageSnapshot } from './ui-design-page-preview';
import { uiAncestors, uiHierarchyProblems, uiSubtreeIds } from './ui-hierarchy';
import { uiLayoutProblem } from './ui-layout';
import { isUiPageMedia } from './ui-page-media-kind';
import { listUiParameterBindings } from './ui-parameter-links';
import { uiProperties, uiPropertyApplies, uiPropertyValueProblem } from './ui-properties';
import { uiPropertyControlFor } from './ui-property-control';

const storedNumber = (value: number) => value === 0 ? 0 : value;

function checkAnimationScope(project: Project, pageId: string, familyIds: ReadonlySet<string>) {
  if (!pageId.startsWith('ui:')) {
    if (project.ui.customPages.filter(page => page.id === pageId).length !== 1) throw new Error('页面编号重复，无法确定动画归属。');
    return;
  }
  const checkLayer = (components: UiComponent[]) => {
    const ids = new Set<string>();
    for (const { id } of components) if (familyIds.has(id)) {
      if (ids.has(id)) throw new Error('同一界面方案内有重复的对象编号，无法确定动画目标。');
      ids.add(id);
    }
  };
  checkLayer(project.ui.components);
  const visited = new Set<string>();
  for (let id: string | undefined = project.ui.activeInstanceId; id && id !== 'base';) {
    const variants = project.ui.instances?.filter(instance => instance.id === id);
    if (variants?.length !== 1 || visited.has(id)) throw new Error('界面方案的继承来源缺失、重复或循环，无法确定设计基值。');
    visited.add(id);
    checkLayer(variants[0].components);
    id = variants[0].baseUiId;
  }
}

function clipName(project: Project, pageId: string, base: string) {
  const names = new Set(uiPageAnimations(project, pageId).map(clip => clip.name));
  let name = base;
  for (let index = 2; names.has(name); index++) {
    const suffix = ` ${index}`;
    name = base.slice(0, 120 - suffix.length).replace(/[\uD800-\uDBFF]$/u, '').trimEnd() + suffix;
  }
  return name;
}

function absoluteKeys(project: Project, target: UiComponent, { property, keys }: UiAnimationPresetTrack): UiAnimationKey[] {
  const base = storedNumber(uiAnimationInitial(target, property));
  const baseProblem = uiPropertyValueProblem(project, property, base);
  if (baseProblem) throw new Error(baseProblem);
  const needsStart = keys[0].time > 0;
  if (needsStart && keys.length >= 1024) throw new Error(`“${uiProperties[property].name}”还需要记录零点设计值，复制后会超过 1024 帧上限。`);
  const result: UiAnimationKey[] = needsStart ? [{ id: makeId('ui_key'), time: 0, value: base, easing: 'linear' }] : [];
  let previous = base;
  for (const { time, value: relative, easing } of keys) {
    const value = storedNumber(applyUiAnimationPresetValue(property, base, relative));
    if (!Number.isFinite(value) || time > 0 && !Number.isFinite(value - previous)) throw new Error(presetGeometryProblem);
    const problem = uiPropertyValueProblem(project, property, value);
    if (problem) throw new Error(problem);
    result.push({ id: makeId('ui_key'), time: storedNumber(time), value, easing });
    previous = value;
  }
  return result;
}

function checkClipGeometry(project: Project, family: UiComponent[], clip: UiAnimationClip, preset: UiAnimationPreset) {
  if (![project.width, project.height].every(size => Number.isFinite(size) && size > 0)) throw new Error(presetGeometryProblem);
  const motion = prepareUiPageMotion(family, clip.tracks, { design: true, viewport: project });
  const times = preset.tracks.some(track => track.property !== 'opacity') ? uiAnimationPresetProbeTimes(preset) : [0];
  for (const time of times) {
    const rows = motion.sample(time);
    if (rows.length !== family.length || rows.some(row => !row.geometry || !finiteUiGeometry(row.geometry))) throw new Error(presetGeometryProblem);
  }
}

export function createPageClipFromPreset(project: Project, pageId: string, componentId: string, presetId: string): UiAnimationClip {
  const before = projectReadSnapshot(project), page = templatePage(before, pageId);
  if (!page) throw new Error('页面或当前界面方案已不存在，请重新选择。');
  if ((before.ui.animations?.length ?? 0) >= 256) throw new Error('作品最多可保存 256 段页面动画。');
  const matching = uiAnimationPresets(before.ui).filter(item => item.id === presetId);
  if (matching.length !== 1) throw new Error('动画预设不存在或编号重复，请重新选择。');
  const parsed = (isBuiltinUiAnimationPresetId(presetId) ? uiAnimationPresetSchema : customUiAnimationPresetSchema).safeParse(matching[0]);
  if (!parsed.success) throw new Error('动画预设的标识、时长或关键帧无效：' + parsed.error.issues[0].message);
  const preset = parsed.data, { components } = page;
  const selected = components.find(item => item.id === componentId && item.page === page.page);
  if (!selected) throw new Error('所选对象不在当前页面或方案中，请重新选择。');
  assertUnlocked(page, selected);
  const target = selected.objectId ? components.find(item => item.id === selected.objectId && item.page === page.page && item.objectRoot && !item.objectId && item.kind === 'panel') : selected;
  if (!target || isUiPageMedia(target) || !uiOffersDisplayState(before, components)(target)) throw new Error('请选择有可动画外观的对象或独立控件。');
  if (!uiComponentSchema.safeParse(selected).success || selected !== target && !uiComponentSchema.safeParse(target).success) throw new Error('所选对象或组件配置无效，请先修复再复制。');
  const root = uiAncestors(components, target.id).at(-1) ?? target;
  const familyIds = uiSubtreeIds(components, root.id), authoredFamily = components.filter(item => familyIds.has(item.id));
  checkAnimationScope(before, pageId, familyIds);
  const hierarchyProblem = uiHierarchyProblems(authoredFamily)[0]?.message;
  if (authoredFamily.length !== familyIds.size || hierarchyProblem) throw new Error(hierarchyProblem ?? '对象层级的编号重复，请先修复。');
  const layoutProblem = authoredFamily.map(uiLayoutProblem).find(Boolean);
  if (layoutProblem) throw new Error(layoutProblem);
  const projected = resolveUiDesignControllerPage(before, components, pageId).components;
  const family = projected.filter(item => familyIds.has(item.id)).map(item => uiDesignPageSnapshot(before, item).component);
  const design = family.find(item => item.id === target.id)!;
  const linked = listUiParameterBindings(before, target.id, pageId).filter(binding => binding.origin !== 'custom');
  const clip: UiAnimationClip = { id: makeId('ui_animation'), name: clipName(before, pageId, preset.name), pageId,
    ...(page.page !== 'custom' && { uiInstanceId: before.ui.activeInstanceId ?? 'base' }), duration: storedNumber(preset.duration),
    tracks: preset.tracks.map(track => {
      const { property } = track, label = uiProperties[property].name;
      if (!uiProperties[property].animated || !uiPropertyApplies(target, property, before) || !uiPropertyApplies(design, property, before)) throw new Error(`所选对象不支持“${label}”动画。`);
      if (target.transformInput || uiPropertyControlFor(before, design, property) || Object.hasOwn(uiControllerPageInputs(design) ?? {}, property) || linked.some(binding => binding.property === property)) throw new Error(`“${label}”由属性关联、页面输入或整组变换控制，请先解除该关联。`);
      if (target.repeat && (property === 'scaleX' || property === 'scaleY' || property === 'layoutRotation')) throw new Error('重复列表的一行不能缩放或旋转；请选择其中的对象。');
      return { id: makeId('ui_track'), componentId: target.id, property, keys: absoluteKeys(before, design, track) };
    }),
  };
  const problem = uiAnimationClipProblems(before, clip)[0];
  if (problem) throw new Error(problem);
  checkClipGeometry(before, family, clip, preset);
  const minimum = pageAndBindingFormat({ ui: { animations: [clip] } });
  (project.ui.animations ??= []).push(clip);
  requireProjectFormat(project, minimum);
  return clip;
}
