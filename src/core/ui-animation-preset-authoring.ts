import { makeId, type Project } from './model';
import { sameProjectValue } from './project-history';
import { creatorWorkflowProjectFormat, requireProjectFormat, uiAnimationPresetProjectFormat } from './project-format';
import { usesStepEasing } from './step-easing-format';
import { cloneData } from './project-mutation';
import { projectReferences } from './project-references';
import { builtinUiAnimationPresets, customUiAnimationPresetSchema, sampleUiAnimationPreset, uiAnimationPresetNeutral, uiAnimationPresets, type UiAnimationPreset, type UiAnimationPresetProperty } from './ui-animation-presets';

export const presetPropertyLabels: Record<UiAnimationPresetProperty, string> = {
  opacity: '不透明度倍率', scaleX: '横向缩放倍率', scaleY: '纵向缩放倍率', x: '水平偏移（父宽比例）', y: '垂直偏移（父高比例）', layoutRotation: '旋转偏移（度）',
};

export function newUiAnimationPresetDraft(project: Project, source?: UiAnimationPreset): UiAnimationPreset {
  const names = new Set(uiAnimationPresets(project.ui).map(preset => preset.name));
  const base = source ? source.name.slice(0, 100) + ' 副本' : '新动画预设';
  let name = base;
  for (let index = 2; names.has(name); index++) name = `${base} ${index}`;
  return { ...cloneData(source ?? builtinUiAnimationPresets[0]), name, id: makeId('uipreset') };
}

export function uiAnimationPresetDraftProblem(project: Project, preset: UiAnimationPreset): string | undefined {
  if (!preset.name.trim()) return '请填写预设名称。';
  if (uiAnimationPresets(project.ui).some(other => other.id !== preset.id && other.name === preset.name.trim())) return '已有同名动画预设，请换一个名称。';
  const result = customUiAnimationPresetSchema.safeParse(preset);
  if (!result.success) return result.error.issues.map(issue => issue.message).join(' ');
}

export function saveUiAnimationPresetDraft(project: Project, preset: UiAnimationPreset, original?: UiAnimationPreset) {
  const problem = uiAnimationPresetDraftProblem(project, preset);
  if (problem) throw new Error(problem);
  const saved = project.ui.animationPresets?.find(item => item.id === preset.id);
  if (original ? original.id !== preset.id || !saved || !sameProjectValue(original, saved) : !!saved) throw new Error('此预设已在其他操作中更改，请保留草稿或重新选择再编辑。');
  const presets = project.ui.animationPresets ?? [];
  if (!saved && presets.length >= 256) throw new Error('作品最多可保存 256 个自定义动画预设。');
  const next = customUiAnimationPresetSchema.parse(preset);
  project.ui.animationPresets = saved ? presets.map(item => item.id === next.id ? next : item) : [...presets, next];
  requireProjectFormat(project, usesStepEasing({ ui: { animationPresets: [next] } }) ? creatorWorkflowProjectFormat : uiAnimationPresetProjectFormat);
  return next;
}

export function removeUiAnimationPreset(project: Project, original: UiAnimationPreset) {
  const presets = project.ui.animationPresets;
  if (!presets?.some(preset => preset.id === original.id && sameProjectValue(preset, original))) throw new Error('官方预设不能删除，已变化的预设请重新选择。');
  const references = projectReferences(project).filter(ref => ref.id === original.id);
  const uses = references.filter(ref => ref.kind === 'uiAnimationPreset' && ref.role === 'use' && !(ref.path[0] === 'extensions' && ref.path[1] === 'credits' && ref.path[3] === 'resourceIds'));
  if (uses.length) throw new Error(`仍有 ${uses.length} 处引用「${original.name}」，请先移除或更换调用。`);
  const next = presets.filter(preset => preset.id !== original.id);
  if (next.length) project.ui.animationPresets = next;
  else delete project.ui.animationPresets;
  const state = project.extensions;
  if (state?.credits?.some(credit => credit.resourceIds.includes(original.id)) && !references.some(ref => ref.role === 'define' && ['asset', 'graph', 'component', 'uiAnimation', 'flowStyle', 'uiPrefab', 'customPage', 'gamePreset'].includes(ref.kind))) {
    state.credits = state.credits.flatMap(credit => {
      if (!credit.resourceIds.includes(original.id)) return [credit];
      const resourceIds = credit.resourceIds.filter(id => id !== original.id);
      return resourceIds.length || credit.pages?.length || credit.themes?.length ? [{ ...credit, resourceIds }] : [];
    });
    if (!state.credits.length) delete state.credits;
    if (!state.credits && !state.installed.length && !state.adoptions.length) delete project.extensions;
  }
}

export function addUiPresetTrack(preset: UiAnimationPreset, property: UiAnimationPresetProperty) {
  if (preset.tracks.some(track => track.property === property)) return false;
  const value = uiAnimationPresetNeutral(property);
  preset.tracks.push({ property, keys: [{ time: 0, value, easing: 'linear' }, ...(preset.duration === 0 ? [] : [{ time: preset.duration, value, easing: 'ease' as const }])] });
  return true;
}

export function addUiPresetKey(preset: UiAnimationPreset, property: UiAnimationPresetProperty, at: number) {
  const track = preset.tracks.find(item => item.property === property);
  if (!track || !Number.isFinite(at) || at < 0 || at > preset.duration || track.keys.some(key => key.time === at) || track.keys.length >= 1024) return false;
  track.keys.push({ time: at, value: sampleUiAnimationPreset(preset, at)[property] ?? uiAnimationPresetNeutral(property), easing: 'linear' });
  track.keys.sort((left, right) => left.time - right.time);
  return true;
}

export function resizeUiPresetDuration(preset: UiAnimationPreset, seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds === preset.duration) return;
  const before = preset.duration;
  if (seconds === 0 && preset.tracks.some(track => track.keys.length > 1)) throw new Error('多关键帧曲线不能压缩到同一时刻。立即完成可在调用处把时长设为 0。');
  for (const track of preset.tracks) for (const key of track.keys) key.time = before ? key.time / before * seconds : 0;
  preset.duration = seconds;
}
