import { effectiveUiComponents, type Project, type UiComponent, type UiTheme, type VariableValue } from './model';
import { uiValueStackUsesContent } from './ui-value-stack-schema';
import { matches } from './preview-route';
import { dialogueLayout, uiPageBackgroundOpacity } from './ui';
import { uiActionAvailable } from './ui-availability';
import { resolveUiComponentStates, uiComponentStateParentId, uiHierarchyDepthLimit } from './ui-component-state';
import { resolveUiDesignControllerPage, uiDesignPageSnapshot } from './ui-design-page-preview';
import { resolveUiHierarchy, uiSubtreeIds } from './ui-hierarchy';
import { nativeMainButtons } from './ui-native-main';
import { uiMenuButtons, uiQuickButtons } from './ui-page-catalog';
import { uiTitleBackgroundSlot } from './ui-page-media';
import { uiBuiltinPagePreviewProject } from './ui-page-settings';
import { uiPreviewGameValues, uiPreviewStorySample } from './ui-preview-game-data';
import { uiHasSystemRepeat, uiRepeatProblem } from './ui-repeat';
import { uiHistoryRepeatRecords, uiSystemRepeatPreviewRecords, type UiRepeatPreviewRecord } from './ui-repeat-preview';
import { isUiStageDisplayActive } from './ui-stage-display';
import { uiStagePlan, uiStageStorySample } from './ui-stage-preview';

export type ReferencePage = 'say' | 'main' | 'save';

type ReferenceRepeat = { row: UiComponent; components: UiComponent[]; records: UiRepeatPreviewRecord[] };

function referenceRepeats(project: Project, components: UiComponent[], values: Record<string, VariableValue>, nodeId?: string) {
  const lists = new Map<string, ReferenceRepeat>(), memberIds = new Set<string>();
  let replacesLoadSlots = false;
  if (components.some(component => component.repeat)) {
    const byId = new Map(components.map(component => [component.id, component]));
    const ancestors = (component: UiComponent) => {
      const parents: UiComponent[] = [];
      let parentId = uiComponentStateParentId(component);
      while (parentId && parents.length <= uiHierarchyDepthLimit) {
        const parent = byId.get(parentId);
        if (!parent) break;
        parents.push(parent); parentId = uiComponentStateParentId(parent);
      }
      return parents;
    };
    const groups = new Map<UiComponent, UiComponent[]>();
    for (const component of components) {
      for (const row of [component, ...ancestors(component)].filter(part => part.repeat)) {
        const members = groups.get(row);
        if (members) members.push(component); else groups.set(row, [component]);
      }
    }
    for (const [row, members] of groups) {
      const family = [...ancestors(row).reverse(), ...members];
      if (uiRepeatProblem(family, row)) continue;
      const source = row.repeat!.source;
      if (source !== 'saveSlots' && source !== 'history') continue;
      if (source === 'saveSlots') replacesLoadSlots ||= uiHasSystemRepeat(family, 'saveSlots', 'load');
      const records = source === 'saveSlots' ? uiSystemRepeatPreviewRecords(project, row, 0, { saveMode: 'load', values }) : uiHistoryRepeatRecords(project, { nodeId });
      lists.set(row.id, { row, components: family, records });
      for (const member of members) if (member.id !== row.id) memberIds.add(member.id);
    }
  }
  return { lists, memberIds, replacesLoadSlots };
}

function nativeReferenceComponents(project: Project, page: ReferencePage, theme: UiTheme, authored: UiComponent[], replacesLoadSlots: boolean) {
  const components: UiComponent[] = [], top: UiComponent[] = [];
  const occupied = new Set(authored.map(component => component.id));
  const add = (key: string, patch: Partial<UiComponent>, plane = components) => {
    let id = '__overlay_reference_' + key;
    while (occupied.has(id)) id += '_';
    occupied.add(id);
    plane.push({ id, page, kind: 'text', text: '', x: 0, y: 0, width: 1, height: 1, ...patch });
  };
  const custom = theme.pages?.[page]?.layout === 'custom';
  const { width, height } = project, layout = dialogueLayout(width, height, theme);
  if (page === 'main' && !custom) {
    components.push(...nativeMainButtons(project, authored));
    if (!authored.some(component => component.binding === 'title' || uiValueStackUsesContent(component.propertyControls?.text?.stack, 'title'))) add('title', { binding: 'title', y: .085, x: layout.margin / width, width: layout.contentWidth / width, height: .14, style: { fontSize: Math.min(48, Math.max(28, theme.fontSize + 8)) } });
    add('version', { text: project.version, x: .65, y: .91, width: .32, height: .05, style: { fontSize: Math.min(18, theme.fontSize), align: 'right' } });
  } else if (page === 'say') {
    const hasDialogue = authored.some(component => component.binding === 'dialogue'), hasSpeaker = authored.some(component => component.binding === 'speaker');
    if (!custom && (!hasSpeaker || !hasDialogue)) add('dialogue_surface', { kind: 'image', y: layout.top / height, height: layout.dialogueHeight / height, style: { background: theme.background, opacity: theme.dialogueOpacity, playerOpacity: true } });
    if (!custom && !hasSpeaker) add('speaker', { binding: 'speaker', x: layout.margin / width, y: (layout.top + layout.paddingTop) / height, width: layout.contentWidth / width, height: (layout.speakerSize + layout.spacing) / height, style: { fontSize: layout.speakerSize, textColor: theme.accent } });
    if (!custom && !hasDialogue) add('dialogue', { binding: 'dialogue', x: layout.margin / width, y: (layout.top + layout.paddingTop + layout.speakerSize + layout.spacing) / height, width: layout.contentWidth / width, height: Math.max(1, layout.dialogueHeight - layout.paddingTop - layout.speakerSize - layout.spacing) / height });
    if (layout.quickHeight) add('quick', { text: uiQuickButtons.filter(([action]) => uiActionAvailable(theme, action)).map(([, name]) => name).join('　'), y: 1 - layout.quickHeight / height, height: layout.quickHeight / height, style: { fontSize: 18, align: 'center' } }, top);
  } else if (page === 'save' && !custom) {
    add('save_heading', { text: '读档', x: layout.margin / width, y: 22 / height, width: .6, height: .08, style: { fontSize: Math.min(32, theme.fontSize + 4) } });
    add('save_return', { text: '返回游戏', x: .70, y: 22 / height, width: .3 - layout.margin / width, height: .08, style: { fontSize: 18, align: 'right' } });
    add('save_menu', { text: uiMenuButtons.filter(([action]) => uiActionAvailable(theme, action)).map(([, name]) => name).join('　'), x: layout.margin / width, y: .13, width: layout.contentWidth / width, height: .06, style: { fontSize: 18 } });
    if (!authored.some(component => component.kind === 'saveSlots') && !replacesLoadSlots) add('save_slots', { kind: 'saveSlots', x: layout.margin / width, y: .21, width: layout.contentWidth / width, height: .72 });
  }
  return { components, top };
}

export function uiOverlayReferenceScene(project: Project, page: ReferencePage) {
  const pageId = 'ui:' + page;
  const source = effectiveUiComponents(project.ui).filter(component => component.page === page);
  const pageProject = uiBuiltinPagePreviewProject(project, page, source), theme = pageProject.ui, settings = theme.pages?.[page];
  const authored = resolveUiDesignControllerPage(project, source, pageId).components;
  const story = uiPreviewStorySample(project);
  const values = { ...Object.fromEntries(project.variables.map(variable => [variable.id, variable.initial])), ...uiPreviewGameValues(project, story) };
  const repeats = referenceRepeats(project, authored, values, story.nodeId);
  const native = nativeReferenceComponents(project, page, theme, authored, repeats.replacesLoadSlots);
  const snapshots = new Map(authored.map(component => [component.id, uiDesignPageSnapshot(pageProject, component)]));
  const design = [...snapshots.values()].map(snapshot => snapshot.component);
  const options = { viewport: project, playerOpacity: Number(project.playerDefaults?.dialogueOpacity ?? 1) };
  const rows = resolveUiHierarchy(design, { ...options, visible: component => (page !== 'save' || !component.saveMode || component.saveMode === 'load') &&
    (snapshots.get(component.id)?.values.visible ?? (!component.visibleWhen || matches(component.visibleWhen, values))) === true,
    state: component => component.disabled || snapshots.get(component.id)?.values.enabled === undefined && component.enabledWhen && !matches(component.enabledWhen, values) ? 'disabled'
      : (snapshots.get(component.id)?.values.selected ?? (component.selectedWhen && matches(component.selectedWhen, values))) ? 'selected' : 'idle' });
  const rowsById = new Map(rows.map(row => [row.component.id, row]));
  const nativeMain = page === 'main' && settings?.layout !== 'custom';
  const backgroundOwner = nativeMain ? authored.find(component => {
    const owner = component.objectId && snapshots.get(component.objectId)?.component;
    return component.nativeSlot === uiTitleBackgroundSlot && component.kind === 'image' && owner && owner.objectRoot && !owner.parentId;
  })?.objectId : undefined;
  const backgroundTree = backgroundOwner ? uiSubtreeIds(authored, backgroundOwner) : new Set<string>();
  const visible = rows.filter(row => row.visible && !row.geometry?.clippedOut && !repeats.memberIds.has(row.component.id));
  const background = page === 'say' ? { color: '#000000', opacity: 1, imageId: undefined, shade: false }
    : nativeMain ? { color: theme.background, opacity: 1, imageId: backgroundOwner ? undefined : theme.menuBackgroundId, shade: true }
    : { color: settings?.background ?? theme.background, opacity: uiPageBackgroundOpacity(theme, page), imageId: settings?.backgroundId, shade: false };
  return { pageProject, background, values, story, snapshots, states: resolveUiComponentStates(design), repeats: repeats.lists, rowsById,
    backgroundRows: visible.filter(row => backgroundTree.has(row.component.id)), rows: visible.filter(row => !backgroundTree.has(row.component.id)),
    nativeRows: resolveUiHierarchy(native.components, options), topRows: resolveUiHierarchy(native.top, options),
    stageTarget: page === 'say' ? design.find(isUiStageDisplayActive)?.id : undefined,
    stage: page === 'say' ? uiStagePlan([], 0, uiStageStorySample(project)).sample : undefined };
}
