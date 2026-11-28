import { editableUiComponent, effectiveUiComponents, localUiComponents, makeId, uiComponentLimit, type Project, type UiComponent } from './model';
import { requireProjectFormat } from './project-format';
import { extraPreferenceSlot, preferenceInfo, preferenceSliderSlot, replacesPreferenceSlider, replacesStandardPreferences } from './preferences';
import { changeUiControlBinding } from './ui-control-authoring';
import { uiPage } from './ui-pages';
import { uiPageTheme } from './ui-page-settings';
import { silentUiSounds } from './ui-button-behavior-state';
import { uiPropertyControlFor, uiPropertyControlProblem } from './ui-property-control';
import { uiPartNames, uiPartComponentKinds, type UiPartKind } from './ui-component-catalog';
import { uiObjectParentId } from './ui-object-projection';
export { uiPartNames, uiPartComponentKinds, type UiPartKind } from './ui-component-catalog';

export type UiTemplateKind = NonNullable<UiComponent['template']>['kind'];
export const uiTemplateNames = { imageButton: '图文按钮', volumeRow: '音量设置行' } satisfies Record<UiTemplateKind, string>;
export const uiVolumeChannels = ['musicVolume', 'soundVolume', 'voiceVolume', 'masterVolume', 'ambientVolume'] as const;
export type UiVolumeChannel = typeof uiVolumeChannels[number];
const isVolumeChannel = (value: unknown): value is UiVolumeChannel => uiVolumeChannels.some(key => key === value);
export const uiSharedTemplateFontSize = (project: Project, kind: UiTemplateKind) => project.ui.componentTemplates?.[kind]?.fontSize ?? 24;
export const volumeSliderGeometry = (hasTitle: boolean) => ({ x: hasTitle ? .31 : .02, y: .07, width: hasTitle ? .67 : .96, height: .86 });

export function nextUiVolumeChannel(components: readonly UiComponent[]) {
  return uiVolumeChannels.find(key => !components.some(component => component.kind === 'preference' && component.preference === key)) ?? 'musicVolume';
}

export interface TemplatePage { page: UiComponent['page']; local: UiComponent[]; components: UiComponent[] }
export function templatePage(project: Project, pageId: string): TemplatePage | undefined {
  const page = uiPage(project, pageId);
  if (!page) return;
  if (!page.template) {
    const components = project.ui.customPages.find(page => page.id === pageId)?.components;
    if (components) return { page: 'custom', local: components, components };
    return;
  }
  if (project.ui.activeInstanceId && !project.ui.instances?.some(scheme => scheme.id === project.ui.activeInstanceId)) return;
  return { page: page.kind, local: localUiComponents(project.ui), components: effectiveUiComponents(project.ui).filter(component => component.page === page.kind) };
}

function insertionProblem(page: TemplatePage | undefined, kind: UiTemplateKind) {
  if (!page) return '页面或界面方案已不存在，请重新选择。';
  if (kind === 'volumeRow' && page.page !== 'preferences' && page.page !== 'voiceSettings') return '音量设置行可添加到设置页或角色音量页。';
  const needed = kind === 'volumeRow' ? 3 : 2;
  if (page.local.length + needed > uiComponentLimit) return `此模板需要 ${needed} 个控件，当前方案仅剩 ${uiComponentLimit - page.local.length} 个位置。`;
}

export function uiTemplateInsertProblem(project: Project, pageId: string, kind: UiTemplateKind) {
  return insertionProblem(templatePage(project, pageId), kind);
}

/** Roots and children are ordinary page objects. Every insertion owns new identities. */
export function insertUiTemplate(project: Project, pageId: string, kind: UiTemplateKind): UiComponent {
  const target = templatePage(project, pageId);
  const problem = insertionProblem(target, kind);
  if (problem || !target) throw new Error(problem);
  const { page, components } = target;
  const fontSize = uiSharedTemplateFontSize(project, kind);
  const count = components.filter(component => component.template?.kind === kind).length;
  const id = makeId('ui');
  let root: UiComponent;
  let children: UiComponent[];
  if (kind === 'imageButton') {
    root = { id, page, kind: 'button', name: '图文按钮', text: '按钮', template: { kind }, ...silentUiSounds,
      x: .30 + (Math.floor(count / 5) % 3) * .035, y: .26 + count % 5 * .12, width: .28, height: .09,
      style: { fontSize, align: 'center', background: '#283133' }, templateFontSize: fontSize };
    children = [{ id: makeId('ui'), page, kind: 'image', name: '图标', text: '', parentId: id, templatePart: 'icon',
      childLayer: 'foreground', inheritState: true, x: .055, y: .16, width: .16, height: .68, style: { imageFit: 'contain' } }];
  } else {
    const channel = nextUiVolumeChannel(components);
    const text = preferenceInfo(project, channel).name;
    root = { id, page, kind: 'panel', name: text, text: '', template: { kind },
      x: .24 + (Math.floor(count / 5) % 3) * .035, y: .25 + count % 5 * .12, width: .52, height: .095, style: { background: '#00000000' } };
    children = [
      { id: makeId('ui'), page, kind: 'text', name: '标题', text, parentId: id, templatePart: 'title',
        x: .02, y: 0, width: .27, height: 1, style: { fontSize, align: 'left' }, templateFontSize: fontSize },
      { id: makeId('ui'), page, kind: 'preference', name: '音量滑条', text: '', parentId: id, templatePart: 'slider',
        ...volumeSliderGeometry(true), preference: channel, slider: { showLabel: false } },
    ];
  }
  requireProjectFormat(project, 2);
  target.local.push(root, ...children);
  return root;
}

export function intrinsicUiPart(root: UiComponent, kind: UiPartKind) {
  if (kind === 'title' && root.kind === 'button') return !root.skin?.hideText;
  if (kind === 'slider') return root.kind === 'preference' && isVolumeChannel(root.preference) && !root.parameterId;
  if (kind === 'parameterControl') return ['preference', 'preferenceChoice'].includes(root.kind) && !!root.parameterId;
  return root.kind === uiPartComponentKinds[kind];
}
function readParts(root: UiComponent, children: readonly UiComponent[]) {
  const kind = root.template!.kind;
  const problems: string[] = [];
  const part = (role: UiPartKind) => {
    const matches = children.filter(child => child.templatePart === role && child.page === root.page);
    const builtin = intrinsicUiPart(root, role);
    if (!matches.length) return builtin ? root : undefined;
    if (!builtin && matches.length === 1 && matches[0].kind === uiPartComponentKinds[role]) return matches[0];
    const issue = matches.length > 1 || builtin ? '有多个' : '类型已改变';
    problems.push(`“${uiPartNames[role]}”${issue}，请检查内部结构。`);
  };
  return { kind, root, title: part('title'), icon: part('icon'), slider: part('slider'), button: part('button'), problems };
}

/** Reading the instance also recognizes edits made directly to a child outside this panel. */
function instanceView(project: Project, pageId: string, page: TemplatePage | undefined, rootId: string) {
  const root = page?.components.find(component => component.id === rootId);
  if (!page || !root?.template) return;
  const parts = readParts(root, page.components.filter(component => component.parentId === root.id));
  const { title, slider, kind } = parts;
  const linkedFont = title && uiPropertyControlFor(project, title, 'fontSize');
  const parameter = linkedFont && project.variables.find(variable => variable.id === linkedFont.control.parameterId);
  const sharedFontSize = uiSharedTemplateFontSize(project, kind);
  const fontMode = linkedFont ? 'controlled' as const : title?.templateFontSize !== undefined && title.style?.fontSize === title.templateFontSize ? 'shared' as const : 'local' as const;
  const controlledFont = title && linkedFont && typeof parameter?.initial === 'number' && !uiPropertyControlProblem(project, title, 'fontSize', linkedFont.control) ? parameter.initial : undefined;
  const fontSize = controlledFont ?? title?.style?.fontSize ?? uiPageTheme(project, pageId).fontSize;
  const channel = slider && !slider.parameterId && !uiPropertyControlFor(project, slider, 'numberValue') && isVolumeChannel(slider.preference) ? slider.preference : undefined;
  const slot = uiVolumeChannels.find(channel => slider?.nativeSlot === preferenceSliderSlot(channel));
  return { ...parts, fontMode, fontSize, sharedFontSize, channel, slot };
}

export function readUiTemplate(project: Project, pageId: string, rootId: string) {
  return instanceView(project, pageId, templatePage(project, pageId), rootId);
}

/** Shared value behind the advanced appearance inspector's reset button. */
export function templateTitleDefault(project: Project, component: UiComponent): number | undefined {
  if (component.template && intrinsicUiPart(component, 'title')) return uiSharedTemplateFontSize(project, component.template.kind);
  if (component.templatePart !== 'title' || component.kind !== 'text' || !component.parentId) return;
  const peers = component.page === 'custom' ? project.ui.customPages.find(page => page.components.some(item => item.id === component.id))?.components : effectiveUiComponents(project.ui);
  const parent = peers?.find(item => item.id === component.parentId);
  if (!parent?.template || !peers) return;
  const { title } = readParts(parent, peers.filter(item => item.parentId === parent.id));
  if (title?.id === component.id) return uiSharedTemplateFontSize(project, parent.template.kind);
}

function instanceForEdit(project: Project, pageId: string, rootId: string) {
  const page = templatePage(project, pageId);
  const instance = instanceView(project, pageId, page, rootId);
  if (!page || !instance) throw new Error('模板实例已移除或不在当前页面，请重新选择。');
  return { page, instance };
}

export function assertUnlocked(page: TemplatePage, component: UiComponent) {
  let current: UiComponent | undefined = component;
  const visited = new Set<string>();
  while (current) {
    if (current.editor?.locked) throw new Error(`请先解锁“${current.name || current.text || '控件'}”。`);
    const parentId = uiObjectParentId(current);
    if (!parentId) return;
    if (visited.has(current.id)) throw new Error('控件层级存在循环，请先修复层级。');
    visited.add(current.id);
    current = page.components.find(item => item.id === parentId);
    if (!current) throw new Error('控件父级不存在，请先修复层级。');
  }
}

export function editTarget(project: Project, page: TemplatePage, component: UiComponent) {
  assertUnlocked(page, component);
  const target = page.page === 'custom' ? component : editableUiComponent(project.ui, component.id);
  if (!target) throw new Error('当前方案控件数量已达上限，无法修改继承的部件。');
  return target;
}

function requirePart(component: UiComponent | undefined, role: UiPartKind) {
  if (!component) throw new Error(`请先安装或定位唯一的“${uiPartNames[role]}”部件，确保只有一个。`);
  return component;
}

export function resolveUiTemplateTitleForEdit(project: Project, pageId: string, rootId: string, expected: Pick<UiComponent, 'id' | 'kind'>) {
  const { page, instance } = instanceForEdit(project, pageId, rootId);
  const title = requirePart(instance.title, 'title');
  if (title.id !== expected.id || title.kind !== expected.kind) throw new Error('标题已替换，请重新选择。');
  assertUnlocked(page, title);
  return { page, title };
}

export function setUiTemplateTitle(project: Project, pageId: string, rootId: string, text: string) {
  const { page, instance } = instanceForEdit(project, pageId, rootId);
  const title = requirePart(instance.title, 'title');
  if (uiPropertyControlFor(project, title, 'text')) throw new Error('标题由属性关联控制，请在标题字段的右键菜单恢复默认设置。');
  if (title.binding) throw new Error('标题沿用旧绑定。如需手写，请先解除旧绑定。');
  if (title.text === text) return;
  // The hierarchy can follow the caption until the author gives this row its own name.
  const root = instance.root;
  const rename = instance.kind === 'volumeRow' && root.name === (title.text.trim().slice(0, 120) || uiTemplateNames.volumeRow) && page.local.some(item => item.id === root.id);
  editTarget(project, page, title).text = text;
  if (rename) root.name = text.trim().slice(0, 120) || uiTemplateNames.volumeRow;
}

export function resolveUiTemplateIconForEdit(project: Project, pageId: string, rootId: string, expectedId?: string) {
  const { page, instance } = instanceForEdit(project, pageId, rootId);
  const icon = requirePart(instance.icon, 'icon');
  if (expectedId !== undefined && icon.id !== expectedId) throw new Error('图标已替换，请重新选择。');
  assertUnlocked(page, icon);
  return { page, icon };
}

export function setUiTemplateIcon(project: Project, pageId: string, rootId: string, assetId?: string, expectedId?: string) {
  const { page, icon } = resolveUiTemplateIconForEdit(project, pageId, rootId, expectedId);
  if (icon.assetParameterId || uiPropertyControlFor(project, icon, 'image')) throw new Error('图标由素材参数控制，请先调整图标的素材来源。');
  if (assetId !== undefined && !project.assets.some(asset => asset.kind === 'image' && asset.id === assetId)) throw new Error('请选择工程中的图片素材。');
  if (icon.assetId === assetId) return;
  const target = editTarget(project, page, icon);
  if (assetId === undefined) delete target.assetId;
  else target.assetId = assetId;
}

export function setUiTemplateChannel(project: Project, pageId: string, rootId: string, channel: UiVolumeChannel) {
  const { page, instance } = instanceForEdit(project, pageId, rootId);
  const slider = requirePart(instance.slider, 'slider');
  if (!isVolumeChannel(channel) || (page.page !== 'preferences' && page.page !== 'voiceSettings')) throw new Error('请选择设置页或角色音量页支持的音量。');
  if (slider.parameterId || uiPropertyControlFor(project, slider, 'numberValue')) throw new Error('当前音量由作品参数提供，请先在滑条中调整数值来源。');
  if (slider.preference === channel) return;
  const next = { ...slider };
  changeUiControlBinding(project, next, channel);
  // An explicit range or a linked property must never be silently lost by a shortcut.
  if (slider.controlRange && !next.controlRange) throw new Error('此声道不支持滑条当前的范围，请先在滑条中调整范围。');
  for (const [property, link] of Object.entries(next.propertyControls ?? {})) {
    const problem = uiPropertyControlProblem(project, next, property, link);
    if (problem && problem !== uiPropertyControlProblem(project, slider, property, link)) throw new Error(problem);
  }
  const target = editTarget(project, page, slider);
  changeUiControlBinding(project, target, channel);
}

export function uiTemplateSlotProblem(project: Project, pageId: string, rootId: string, channel: UiVolumeChannel) {
  const page = templatePage(project, pageId);
  const instance = instanceView(project, pageId, page, rootId);
  return uiSliderSlotProblem(project, pageId, instance?.slider?.id, channel);
}

export function uiSliderSlotProblem(project: Project, pageId: string, sliderId: string | undefined, channel: UiVolumeChannel) {
  const page = templatePage(project, pageId);
  const slider = page?.components.find(component => component.id === sliderId);
  if (page?.page !== 'preferences' || slider?.kind !== 'preference') return '仅设置页的音量行可替换系统行。';
  if (!isVolumeChannel(channel)) return '请选择系统音量行。';
  if (uiPageTheme(project, pageId).pages?.preferences?.layout === 'custom' || replacesStandardPreferences(page.components)) return '当前设置页使用自定义布局，没有系统行。';
  if (!preferenceInfo(project, channel).visible) return '该系统行已在玩家设置中隐藏。';
  const changed = { ...slider, nativeSlot: preferenceSliderSlot(channel) };
  const claimed = (components: readonly UiComponent[]) => components.some(item => item.id !== changed.id && replacesPreferenceSlider(item, channel));
  if (claimed(page.components)) return '已有其他控件替换了这个系统行。';
  if (!project.ui.instances?.length) return;
  // Changing an inherited slider in the base can claim an already occupied slot in a child scheme.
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

export function setUiTemplateSlot(project: Project, pageId: string, rootId: string, channel?: UiVolumeChannel) {
  const { page, instance } = instanceForEdit(project, pageId, rootId);
  const slider = requirePart(instance.slider, 'slider');
  if (channel) {
    const problem = uiTemplateSlotProblem(project, pageId, rootId, channel);
    if (problem) throw new Error(problem);
  }
  const slot = channel && preferenceSliderSlot(channel);
  if (slot === slider.nativeSlot) return;
  const target = editTarget(project, page, slider);
  if (slot) target.nativeSlot = slot;
  else delete target.nativeSlot;
}

function checkSize(value: number) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error('标题字号需要填写大于 0 的整数。');
}

function assignSize(title: UiComponent, value: number, shared: boolean) {
  (title.style ??= {}).fontSize = value;
  if (shared) title.templateFontSize = value;
  else delete title.templateFontSize;
}

export function setUiTemplateFontSize(project: Project, pageId: string, rootId: string, fontSize?: number) {
  const { page, instance } = instanceForEdit(project, pageId, rootId);
  const title = requirePart(instance.title, 'title');
  if (instance.fontMode === 'controlled') throw new Error('标题字号由参数控制，请先调整字号来源。');
  const value = fontSize ?? instance.sharedFontSize;
  checkSize(value);
  if (instance.fontSize === value && (fontSize === undefined ? instance.fontMode === 'shared' : instance.fontMode === 'local')) return;
  assignSize(editTarget(project, page, title), value, fontSize === undefined);
}

/** Count identities once across schemes, but update each distinct authored title that still follows. */
function followingTitles(project: Project, kind: UiTemplateKind) {
  const instances = new Set<string>();
  const targets = new Set<UiComponent>();
  const collect = (components: readonly UiComponent[], count = true) => {
    const children = new Map<string, UiComponent[]>();
    for (const component of components) if (component.parentId && component.templatePart) {
      const siblings = children.get(component.parentId);
      if (siblings) siblings.push(component);
      else children.set(component.parentId, [component]);
    }
    for (const root of components) {
      if (root.template?.kind !== kind) continue;
      const { title } = readParts(root, children.get(root.id) ?? []);
      if (title?.templateFontSize === undefined || title.style?.fontSize !== title.templateFontSize) continue;
      targets.add(title);
      // Parameter-controlled titles still need their fallback refreshed when a link is removed.
      if (count && !uiPropertyControlFor(project, title, 'fontSize')) instances.add(root.id);
    }
  };
  collect(project.ui.components);
  const schemes = project.ui.instances ?? [];
  const withHidden = schemes.some(scheme => scheme.hiddenComponentIds?.length)
    ? schemes.map(scheme => ({ ...scheme, hiddenComponentIds: undefined })) : undefined;
  for (const scheme of schemes) {
    collect(effectiveUiComponents({ ...project.ui, activeInstanceId: scheme.id }));
    if (withHidden) collect(effectiveUiComponents({ ...project.ui, activeInstanceId: scheme.id, instances: withHidden }), false);
  }
  for (const page of project.ui.customPages) collect(page.components);
  return { instances, targets };
}

export function uiTemplateFontFollowers(project: Project, kind: UiTemplateKind): number {
  return followingTitles(project, kind).instances.size;
}

export function setUiSharedTemplateFontSize(project: Project, kind: UiTemplateKind, size: number) {
  checkSize(size);
  if (size === uiSharedTemplateFontSize(project, kind)) return;
  const { targets } = followingTitles(project, kind);
  const templates = project.ui.componentTemplates ??= {};
  templates[kind] = { ...templates[kind], fontSize: size };
  requireProjectFormat(project, 2);
  for (const title of targets) assignSize(title, size, true);
}

/** A concurrent UI draft can introduce a new follower after a shared size changed. The merge
 * reuses unchanged objects from both branches, so copy only stale followers before returning. */
export function refreshUiTemplateFontSizes(project: Project): Project {
  if (project.schemaVersion < 2) return project;
  const replacements = new Map<UiComponent, UiComponent>();
  for (const kind of ['imageButton', 'volumeRow'] as const) {
    const size = uiSharedTemplateFontSize(project, kind);
    for (const title of followingTitles(project, kind).targets) {
      if (title.templateFontSize !== size) replacements.set(title, { ...title, style: { ...title.style, fontSize: size }, templateFontSize: size });
    }
  }
  if (!replacements.size) return project;
  const refresh = <T extends { components: UiComponent[] }>(owner: T): T => owner.components.some(title => replacements.has(title))
    ? { ...owner, components: owner.components.map(title => replacements.get(title) ?? title) } : owner;
  const ui = refresh(project.ui);
  return { ...project, ui: { ...ui, instances: ui.instances?.map(refresh), customPages: ui.customPages.map(refresh) } };
}
