import { effectiveUiComponents, makeId, uiComponentLimit, type Project, type UiComponent } from './model';
import { mutateProject, projectReadSnapshot } from './project-mutation';
import { managedUiListFormat, pageAndBindingFormat, requireProjectFormat } from './project-format';
import { projectGraphs } from './project-resources';
import { blueprintInputValue } from './blueprint';
import { blueprintUiPropertyDefinition } from './blueprint-ui-property-batch';
import { uiAncestors, uiHierarchyDepthLimit } from './ui-hierarchy';
import { hideInheritedUiObject, removeUiObject } from './ui-hierarchy-edit';
import { preferenceInfo } from './preferences';
import { uiLayoutProblem } from './ui-layout';
import { uiProperties, uiPropertyApplies, type UiProperty } from './ui-properties';
import { preserveUiButtonTooltipDefault, silentUiSounds } from './ui-button-behavior-state';
import { assertUnlocked, editTarget, intrinsicUiPart, nextUiVolumeChannel, templatePage, uiPartComponentKinds, uiPartNames, uiSharedTemplateFontSize, volumeSliderGeometry, type TemplatePage, type UiPartKind } from './ui-component-templates';
import { createUiComponent, uiAttachedPartCatalog, uiPartKinds } from './ui-component-catalog';
import { uiComponentEvents } from './ui-component-registry';
import { componentName } from './ui-names';
import { uiPageMediaChangeProblems } from './ui-page-media-transfer';
import { uiBehaviorReferencesComponents } from './component-v2-references';

export { uiPartNames, type UiPartKind } from './ui-component-templates';
export interface UiPartOption { kind: UiPartKind; name: string; component?: UiComponent; removable: boolean; problem?: string; restoring?: boolean }
export function uiPartParameterCandidates(project: Project) {
  return project.variables.filter(variable => variable.type !== 'asset' && !variable.source);
}
const titleGeometry = (slider: boolean, icon: boolean) => {
  const x = icon ? .23 : .02;
  return { x, y: 0, width: slider ? (icon ? .075 : .27) : (icon ? .75 : .96), height: 1 };
};

function installedPart(root: UiComponent, children: readonly UiComponent[], kind: UiPartKind): Pick<UiPartOption, 'component' | 'problem' | 'removable'> {
  const intrinsic = intrinsicUiPart(root, kind);
  const matches = children.filter(item => item.templatePart === kind);
  if (matches.length > 1 || intrinsic && matches.length) return { problem: `有多个“${uiPartNames[kind]}”部件，请先在子对象中整理。`, removable: false };
  if (intrinsic) return { component: root, removable: true };
  if (matches.length === 1) return matches[0].kind === uiPartComponentKinds[kind] ? { component: matches[0], removable: true }
    : { problem: `“${uiPartNames[kind]}”的控件类型不匹配，请检查子对象。`, removable: false };
  return { removable: false };
}

function rootCapability(root: UiComponent, kind: UiPartKind) {
  return root.kind === 'button' && kind === 'title' || root.template?.kind === 'imageButton' && (kind === 'title' || kind === 'button');
}

function hiddenPart(project: Project, page: TemplatePage, root: UiComponent, kind: UiPartKind) {
  const scheme = page.page !== 'custom' && project.ui.instances?.find(s => s.id === project.ui.activeInstanceId);
  if (!scheme) return;
  const restored = effectiveUiComponents({ ...project.ui, instances: project.ui.instances!.map(item => ({ ...item, hiddenComponentIds: undefined })) });
  const matches = restored.filter(item => item.parentId === root.id && item.page === root.page && item.templatePart === kind);
  if (matches.length > 1) throw new Error(`继承方案中存在多个“${uiPartNames[kind]}”，请先整理父级方案的部件。`);
  if (matches[0] && matches[0].kind !== uiPartComponentKinds[kind]) throw new Error(`继承部件的类型已改变，请先检查层级。`);
  return matches[0];
}

function option(root: UiComponent, children: readonly UiComponent[], ancestors: readonly UiComponent[], kind: UiPartKind): UiPartOption {
  const result = { kind, name: uiPartNames[kind], ...installedPart(root, children, kind) };
  if (result.problem) return result;
  const locked = [result.component, root, ...ancestors].find(item => item?.editor?.locked);
  if (locked) return { ...result, problem: `请先解锁“${locked.name || locked.text || '控件'}”。` };
  if (result.component || rootCapability(root, kind)) return result;
  if (uiAttachedPartCatalog[kind].input && [root, ...ancestors].some(item => ['button', 'preference', 'preferenceChoice'].includes(item.kind))) return { ...result, problem: '请把独立输入控件放在容器中，避免与上级的点击或拖动重叠。' };
  if (!root.width || !root.height || ancestors.length + 1 >= uiHierarchyDepthLimit || [root, ...ancestors].some(item => uiLayoutProblem(item))) return { ...result, problem: '请先检查宿主的大小、布局或层级深度。' };
  return result;
}

export function uiPartOptions(project: Project, pageId: string, rootId: string): UiPartOption[] {
  const page = templatePage(project, pageId);
  const root = page?.components.find(item => item.id === rootId);
  if (!page || !root) return [];
  const children = page.components.filter(item => item.parentId === rootId);
  const ancestors = uiAncestors(page.components, rootId);
  return uiPartKinds.map(kind => {
    const result = option(root, children, ancestors, kind);
    if (!result.component && !result.problem) {
      try { if (hiddenPart(project, page, root, kind)) return { ...result, restoring: true }; }
      catch (error) { return { ...result, problem: error instanceof Error ? error.message : String(error) }; }
    }
    if (!result.component && !result.problem && kind === 'parameterControl' && !uiPartParameterCandidates(project).length) return { ...result, problem: '请先创建一个可写的数值、开关或文字变量，再选择要控制的变量。' };
    return result;
  });
}

function createPart(project: Project, page: TemplatePage, root: UiComponent, kind: UiPartKind, parameterId?: string): UiComponent {
  const base = { id: makeId('ui'), name: uiPartNames[kind], page: root.page, parentId: root.id, templatePart: kind, childLayer: 'foreground' as const, text: '' };
  if (kind === 'parameterControl') {
    const parameter = uiPartParameterCandidates(project).find(variable => variable.id === parameterId);
    if (!parameter) throw new Error('请选择要控制的数值、开关或文字变量；游戏提供的数据不能由玩家写入。');
    return { ...base, kind: 'preference', parameterId: parameter.id, x: .02, y: .07, width: .96, height: .86, slider: { showLabel: false } };
  }
  if (kind === 'progress') return { ...base, kind: 'progress', x: .02, y: .35, width: .96, height: .3, value: .5, style: { background: '#283133', selectedBackground: project.ui.accent } };
  if (kind === 'video' || kind === 'spine') {
    const created = createUiComponent(project, root.page, kind, base.id, page.components);
    return { ...created, ...base, x: 0, y: 0, width: 1, height: 1 };
  }
  if (kind === 'icon') return { ...base, kind: 'image', imageMode: 'image', x: .055, y: .16, width: .16, height: .68, inheritState: true, style: { imageFit: 'contain' } };
  if (kind === 'button') return { ...base, kind: 'button', childLayer: 'background', x: 0, y: 0, width: 1, height: 1,
    skin: { hideText: true }, ...silentUiSounds, buttonBehaviors: { tooltip: false, shortcut: false },
    style: { background: '#00000000', hoverBackground: '#00000000', pressedBackground: '#00000000', selectedBackground: '#00000000', disabledBackground: '#00000000' } };
  const siblings = page.components.filter(item => item.parentId === root.id);
  if (kind === 'slider') return { ...base, kind: 'preference', preference: nextUiVolumeChannel(page.components), slider: { showLabel: false }, ...volumeSliderGeometry(!!installedPart(root, siblings, 'title').component) };
  const slider = siblings.find(item => item.templatePart === 'slider');
  const compact = root.template?.kind === 'volumeRow' || !!slider;
  const text = compact && slider?.preference ? preferenceInfo(project, slider.preference).name : '文字';
  const fontSize = root.template && uiSharedTemplateFontSize(project, root.template.kind);
  return { ...base, kind: 'text', text, name: '标题', ...titleGeometry(compact, !!installedPart(root, siblings, 'icon').component), inheritState: true,
    style: { align: 'left', ...(fontSize ? { fontSize } : {}) }, ...(fontSize ? { templateFontSize: fontSize } : {}) };
}

/** Only move factory geometry. Position controls, authored layouts and animation tracks own their positions. */
function reflowPart(project: Project, page: TemplatePage, root: UiComponent, part: UiComponent | undefined, from: ReturnType<typeof titleGeometry>, to: typeof from) {
  if (!part || part.id === root.id || part.layout || part.editor?.locked || root.layout?.flow && root.layout.flow !== 'absolute') return;
  const dimensions = ['x', 'y', 'width', 'height'] as const;
  if (!dimensions.some(key => from[key] !== to[key]) || dimensions.some(key => part[key] !== from[key] || part.propertyControls?.[key])) return;
  if (project.ui.animations?.some(clip => clip.tracks.some(track => track.componentId === part.id && dimensions.some(key => key === track.property)))) return;
  if (!page.local.some(item => item.id === part.id) && page.local.length >= uiComponentLimit) return;
  Object.assign(editTarget(project, page, part), to);
}

function reflowParts(project: Project, pageId: string, rootId: string, changed: UiPartKind, added: boolean) {
  const page = templatePage(project, pageId), root = page?.components.find(item => item.id === rootId);
  if (!page || !root) return;
  const siblings = page.components.filter(item => item.parentId === rootId);
  const part = (kind: UiPartKind) => installedPart(root, siblings, kind).component;
  if (changed === 'title') reflowPart(project, page, root, part('slider'), volumeSliderGeometry(!added), volumeSliderGeometry(added));
  if (changed === 'icon' || changed === 'slider') {
    const row = root.template?.kind === 'volumeRow', slider = !!part('slider'), icon = !!part('icon');
    reflowPart(project, page, root, part('title'), titleGeometry(row || (changed === 'slider' ? !added : slider), changed === 'icon' ? !added : icon), titleGeometry(row || slider, icon));
  }
}

function setRootCapability(project: Project, page: TemplatePage, root: UiComponent, kind: UiPartKind, on: boolean) {
  const originalKind = root.kind;
  let targetKind = root.kind;
  if (kind === 'button') targetKind = on ? 'button' : root.skin?.hideText ? 'panel' : 'text';
  else if (root.kind !== 'button') targetKind = on ? 'text' : 'panel';
  if (targetKind !== root.kind) {
    const next = { ...root, kind: targetKind };
    const lost = (key: string) => Object.hasOwn(uiProperties, key) && uiPropertyApplies(root, key as UiProperty, project) && !uiPropertyApplies(next, key as UiProperty, project);
    for (const key of Object.keys(root.propertyControls ?? {})) {
      if (lost(key)) throw new Error(`请先解除“${uiProperties[key as UiProperty].name}”的参数控制。`);
    }
    if (!on) {
      const allowedEvents = new Set(uiComponentEvents(project, next).map(event => event.type));
      const authored = page.page === 'custom' ? page.components : [...project.ui.components, ...(project.ui.instances ?? []).flatMap(instance => instance.components)];
      const scriptOwner = authored.find(component => component.scriptBehaviors?.some(behavior => (behavior.sourceId ?? component.id) === root.id || uiBehaviorReferencesComponents(behavior, new Set([root.id]))));
      if (scriptOwner) throw new Error(`“${componentName(scriptOwner)}”上的挂载项仍使用“${componentName(root)}”的${uiPartNames[kind]}，请先在组件或旧版脚本挂载中更换目标。`);
      for (const graph of projectGraphs(project)) {
        const reference = graph.nodes.find(node => {
          const link = graph.links.find(link => link.toNodeId === node.id && link.toPinId === 'componentId');
          const target = link ? graph.nodes.find(source => source.id === link.fromNodeId && source.type === 'literal')?.properties.value : node.properties.componentId || blueprintInputValue(node, 'componentId');
          if (target !== root.id) return false;
          if (node.type === 'setUiProperty') return blueprintUiPropertyDefinition(node).rows?.some(row => lost(row.property));
          if (typeof node.properties.property === 'string' && lost(node.properties.property)) return true;
          return ['eventClick', 'eventButton', 'eventValueChanged', 'eventTextCommitted', 'eventImage', 'eventVideo', 'eventSpine'].includes(node.type) && !allowedEvents.has(node.type as ReturnType<typeof uiComponentEvents>[number]['type'])
            || (kind === 'slider' || kind === 'parameterControl') && ['setUiControlRange', 'resetUiControlRange', 'focusUiComponent', 'getUiControlOption', 'editUiControlOptions'].includes(node.type)
            || kind === 'video' && ['playUiVideo', 'pauseUiVideo', 'stopUiVideo'].includes(node.type)
            || kind === 'spine' && ['playSpine', 'pauseSpine', 'setSpineSpeed'].includes(node.type);
        });
        if (reference) throw new Error(`蓝图“${graph.name}”中的“${reference.name}”仍使用此${uiPartNames[kind]}组件，请先调整引用。`);
      }
      const clip = project.ui.animations?.find(clip => clip.tracks.some(track => track.componentId === root.id && lost(track.property)));
      if (clip) throw new Error(`动画“${clip.name}”仍使用此${uiPartNames[kind]}组件，请先调整轨道。`);
    }
  }
  const edited = editTarget(project, page, root);
  const nextHideText = kind === 'title' ? !on && (targetKind === 'button' || edited.template?.kind === 'imageButton') : !!edited.skin?.hideText;
  preserveUiButtonTooltipDefault(edited, targetKind, nextHideText);
  edited.kind = targetKind;
  if (on && kind === 'button' && originalKind !== 'button') Object.assign(edited, silentUiSounds);
  if (!on && targetKind !== originalKind && edited.templatePart && uiPartComponentKinds[edited.templatePart] !== targetKind) delete edited.templatePart;
  if (!on && targetKind !== 'button' && kind === 'button') {
    for (const key of ['action', 'blueprintId', 'clickMode', 'tooltip', 'shortcut', 'hoverSoundId', 'clickSoundId', 'buttonBehaviors', 'flowEvent', 'nativeSlot', 'preference', 'preferenceValue', 'preferenceCharacterId'] as const) delete edited[key];
    if (edited.events) {
      delete edited.events.beforeClick; delete edited.events.onClick;
      if (!Object.keys(edited.events).length) delete edited.events;
    }
  }
  if (!on && kind === 'icon') { delete edited.assetId; delete edited.assetParameterId; delete edited.imageEffects; delete edited.skin; }
  if (!on && (kind === 'slider' || kind === 'parameterControl')) {
    for (const key of ['preference', 'preferenceValue', 'preferenceCharacterId', 'slider', 'controlRange', 'readOnly', 'nativeSlot', 'parameterId'] as const) delete edited[key];
    delete edited.input;
    delete edited.selector;
  }
  if (!on && (kind === 'video' || kind === 'spine')) for (const key of ['assetId', 'assetParameterId', 'posterId', 'loop', 'spine'] as const) delete edited[key];
  if (!on && kind === 'progress') delete edited.value;
  if (targetKind === 'panel' && !edited.style?.background) (edited.style ??= {}).background = '#00000000';
  if (kind === 'title') {
    if (!on && targetKind === 'panel') { edited.text = ''; delete edited.binding; delete edited.templateFontSize; }
    if (!on && (targetKind === 'button' || edited.template?.kind === 'imageButton')) (edited.skin ??= {}).hideText = true;
    else if (edited.skin) delete edited.skin.hideText;
    if (on && edited.template && edited.templateFontSize !== undefined && edited.style?.fontSize === edited.templateFontSize) {
      const size = uiSharedTemplateFontSize(project, edited.template.kind);
      (edited.style ??= {}).fontSize = size;
      edited.templateFontSize = size;
    }
  }
}

function editPart(project: Project, pageId: string, rootId: string, kind: UiPartKind, add: boolean, parameterId?: string) {
  let resultId: string | undefined;
  // The inspector passes an active draft. Capture pending edits before the
  // atomic part transaction so inherited overrides never copy nested proxies.
  const before = projectReadSnapshot(project);
  const next = mutateProject(before, draft => {
    const page = templatePage(draft, pageId);
    const root = page?.components.find(item => item.id === rootId);
    if (!page || !root) throw new Error('当前控件已移除或页面已切换，请重新选择。');
    const children = page.components.filter(item => item.parentId === root.id);
    const state = option(root, children, uiAncestors(page.components, root.id), kind);
    const part = state.component;
    if (add && part) { resultId = part.id; return; }
    if (state.problem) throw new Error(state.problem);
    if (!add && !part) return;
    assertUnlocked(page, root);
    if (part?.id === root.id || !part && rootCapability(root, kind)) {
      setRootCapability(draft, page, root, kind, add);
      resultId = rootId;
    } else if (add) {
      const active = page.page !== 'custom' && draft.ui.instances?.find(scheme => scheme.id === draft.ui.activeInstanceId);
      const hidden = active && hiddenPart(draft, page, root, kind);
      if (active && hidden) {
        if (active.hiddenComponentIds?.includes(hidden.id)) active.hiddenComponentIds = active.hiddenComponentIds.filter(id => id !== hidden.id);
        const restored = effectiveUiComponents(draft.ui).find(item => item.id === hidden.id);
        if (!restored && !page.local.some(item => item.id === hidden.id)) {
          if (page.local.length >= uiComponentLimit) throw new Error('当前方案已达控件数量上限。');
          page.local.push({ ...hidden });
        }
        resultId = hidden.id;
      } else {
        if (page.local.length >= uiComponentLimit) throw new Error('当前方案已达控件数量上限。');
        const created = createPart(draft, page, root, kind, parameterId);
        page.local.push(created);
        if (created.imageMode) requireProjectFormat(draft, managedUiListFormat);
        resultId = created.id;
      }
    } else if (part) {
      assertUnlocked(page, part);
      const active = page.page !== 'custom' && draft.ui.instances?.find(scheme => scheme.id === draft.ui.activeInstanceId);
      const inherited = active && effectiveUiComponents({ ...draft.ui, activeInstanceId: active.baseUiId }).some(item => item.id === part.id);
      if (inherited) hideInheritedUiObject(draft, part.id);
      else removeUiObject(draft, part.id);
    }
    requireProjectFormat(draft, uiAttachedPartCatalog[kind].minimumProjectFormat);
    reflowParts(draft, pageId, rootId, kind, add);
    requireProjectFormat(draft, pageAndBindingFormat(draft));
    if (add) {
      const mediaProblems = uiPageMediaChangeProblems(before.ui, draft.ui, pageId);
      if (mediaProblems.length) throw new Error(`不能添加或恢复部件：${mediaProblems.join('；')}`);
    }
  });
  if (next !== before) {
    project.schemaVersion = next.schemaVersion;
    project.ui = next.ui;
    project.blueprints = next.blueprints;
    project.timelinePresets = next.timelinePresets;
  }
  return resultId;
}

export function addUiPart(project: Project, pageId: string, rootId: string, kind: UiPartKind, parameterId?: string): UiComponent {
  const id = editPart(project, pageId, rootId, kind, true, parameterId);
  return templatePage(project, pageId)!.components.find(item => item.id === id)!;
}

export function removeUiPart(project: Project, pageId: string, rootId: string, kind: UiPartKind): void {
  editPart(project, pageId, rootId, kind, false);
}
