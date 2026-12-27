import { editableUiComponent, effectiveUiComponents, localUiComponents, type Project, type UiComponent } from './model';
import { extraPreferenceSlot, preferenceInfo, preferenceSliderSlot, replacesPreferenceSlider, replacesStandardPreferences } from './preferences';
import { uiObjectParentId } from './ui-object-projection';
import { uiPageTheme } from './ui-page-settings';
import { uiPage } from './ui-pages';

export const uiVolumeChannels = ['musicVolume', 'soundVolume', 'voiceVolume', 'masterVolume', 'ambientVolume'] as const;
export type UiVolumeChannel = typeof uiVolumeChannels[number];
export const uiSharedTemplateFontSize = (project: Project, kind: 'imageButton' | 'volumeRow') => project.ui.componentTemplates?.[kind]?.fontSize ?? 24;
export const volumeSliderGeometry = { x: .31, y: .07, width: .67, height: .86 } as const;

export function nextUiVolumeChannel(components: readonly UiComponent[]) {
  return uiVolumeChannels.find(key => !components.some(component => component.kind === 'preference' && component.preference === key)) ?? 'musicVolume';
}

export interface TemplatePage { page: UiComponent['page']; local: UiComponent[]; components: UiComponent[] }
export function templatePage(project: Project, pageId: string): TemplatePage | undefined {
  const page = uiPage(project, pageId);
  if (!page) return;
  if (!page.template) {
    const components = project.ui.customPages.find(item => item.id === pageId)?.components;
    if (components) return { page: 'custom', local: components, components };
    return;
  }
  if (project.ui.activeInstanceId && !project.ui.instances?.some(scheme => scheme.id === project.ui.activeInstanceId)) return;
  return { page: page.kind, local: localUiComponents(project.ui), components: effectiveUiComponents(project.ui).filter(component => component.page === page.kind) };
}

export function assertUnlocked(page: TemplatePage, component: UiComponent) {
  const visited = new Set<string>();
  let current = component;
  while (true) {
    if (current.editor?.locked) throw new Error(`请先解锁“${current.name || current.text || '控件'}”。`);
    const parentId = uiObjectParentId(current);
    if (!parentId) return;
    if (visited.has(current.id)) throw new Error('控件层级存在循环，请先修复层级。');
    visited.add(current.id);
    const parent = page.components.find(item => item.id === parentId);
    if (!parent) throw new Error('控件父级不存在，请先修复层级。');
    current = parent;
  }
}

export function editTarget(project: Project, page: TemplatePage, component: UiComponent) {
  assertUnlocked(page, component);
  const target = page.page === 'custom' ? component : editableUiComponent(project.ui, component.id);
  if (!target) throw new Error('当前方案控件数量已达上限，无法修改继承的部件。');
  return target;
}

export function uiSliderSlotProblem(project: Project, pageId: string, sliderId: string | undefined, channel: UiVolumeChannel) {
  const page = templatePage(project, pageId);
  const slider = page?.components.find(component => component.id === sliderId);
  if (page?.page !== 'preferences' || slider?.kind !== 'preference') return '仅设置页的音量行可替换系统行。';
  if (!uiVolumeChannels.includes(channel)) return '请选择系统音量行。';
  if (uiPageTheme(project, pageId).pages?.preferences?.layout === 'custom' || replacesStandardPreferences(page.components, project)) return '当前设置页使用自定义布局，没有系统行。';
  if (!preferenceInfo(project, channel).visible) return '该系统行已在玩家设置中隐藏。';
  const changed = { ...slider, nativeSlot: preferenceSliderSlot(channel) };
  const claimed = (components: readonly UiComponent[]) => components.some(item => item.id !== changed.id && replacesPreferenceSlider(item, channel, project));
  if (claimed(page.components)) return '已有其他控件替换了这个系统行。';
  if (!project.ui.instances?.length) return;
  const local = page.local.some(item => item.id === changed.id) ? page.local.map(item => item.id === changed.id ? changed : item) : [...page.local, changed];
  const active = project.ui.activeInstanceId;
  const proposed = active ? { ...project.ui, instances: project.ui.instances.map(scheme => scheme.id === active ? { ...scheme, components: local } : scheme) }
    : { ...project.ui, components: local };
  for (const scheme of project.ui.instances) {
    if (scheme.id === active) continue;
    const components = effectiveUiComponents({ ...proposed, activeInstanceId: scheme.id });
    if (components.includes(changed) && claimed(components)) return `方案“${scheme.name}”已有其他控件替换了这个系统行。`;
  }
}

export function setUiObjectSliderSlot(project: Project, sliderId: string, channel?: UiVolumeChannel) {
  const pageId = 'ui:preferences', page = templatePage(project, pageId);
  const slider = page?.components.find(component => component.id === sliderId);
  if (!page || !slider?.objectId || slider.kind !== 'preference') throw new Error('请选择设置页对象上的输入组件。');
  if (channel) {
    const problem = uiSliderSlotProblem(project, pageId, sliderId, channel);
    if (problem) throw new Error(problem);
  }
  const slot = channel ? preferenceSliderSlot(channel) : extraPreferenceSlot;
  if (slot !== slider.nativeSlot) editTarget(project, page, slider).nativeSlot = slot;
}
