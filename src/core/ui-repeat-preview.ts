import type { GameDataKey, GameListKey, Project, UiButtonState, UiComponent, VariableValue } from './model';
import { historyPreviewEntries, type HistoryPreviewSource } from './history-preview';
import { matches } from './preview-route';
import { uiRepeatExtent, uiRepeatGrowingText, uiRepeatGrowthChain, uiRepeatPageSize, uiRepeatParts, uiRepeatRow } from './ui-repeat';
import { galleryEntries, galleryUnlockedAssets } from './gallery';
import { uiAncestors, resolveUiHierarchy, type UiHierarchyRow } from './ui-hierarchy';
import { uiPropertyControlSnapshot } from './ui-property-control-snapshot';
import type { UiValueSourceContext } from './ui-value-source';
import { resolveUiLayout, uiContentRect, uiLayoutValues, uiRectPolygon, uiTransformPoint } from './ui-layout';
import { projectUiObjectComponents, uiObjectStateSources, uiVisualStateResolver } from './ui-object-projection';
import { uiButtonAccessibleName } from './ui-names';

export interface UiRepeatPreviewRecord {
  key: string;
  rowId?: string;
  values: Partial<Record<GameDataKey, VariableValue>>;
  enabled: boolean;
  selected?: boolean;
  targetId?: string;
  thumbnailAssetId?: string;
  saveSample?: boolean;
  assetIds?: string[];
}

export type UiRepeatPage = number | 'auto' | 'quick';
export function uiSystemRepeatPreviewRecords(project: Project, row: UiComponent, page: UiRepeatPage, options: {
  saveMode?: 'save' | 'load'; filled?: boolean; unlocks?: readonly string[]; values?: Record<string, VariableValue>;
} = {}): UiRepeatPreviewRecord[] {
  const size = uiRepeatPageSize(row);
  if (!size) return [];
  return uiCollectionSampleRecords(project, row, row.repeat?.source === 'saveSlots' ? 'saveSlots' : 'galleryEntries', size, page, options);
}

export function uiCollectionSampleRecords(project: Project, row: UiComponent, source: 'saveSlots' | 'galleryEntries',
  size: number, page: UiRepeatPage, options: { saveMode?: 'save' | 'load'; filled?: boolean; unlocks?: readonly string[]; values?: Record<string, VariableValue> }): UiRepeatPreviewRecord[] {
  if (source === 'saveSlots') return Array.from({ length: size }, (_, index) => {
    const slot = index + 1, label = String(slot).padStart(2, '0'), filled = options.filled !== false && index % 3 === 0;
    const enabled = filled || options.saveMode === 'save' && page !== 'auto';
    return { key: `${options.saveMode ?? 'load'}:${page}:${slot}`, rowId: row.id, saveSample: filled, enabled,
      values: { saveSlotLabel: label, saveSlotTime: filled ? '2026-11-26 12:00' : '空存档', saveSlotEmpty: !filled, saveSlotEnabled: enabled } };
  });
  const entries = galleryEntries(project, row), index = typeof page === 'number' ? Math.max(0, Math.min(page, Math.ceil(entries.length / size) - 1)) : 0;
  return entries.slice(index * size, (index + 1) * size).map(entry => {
    const assetIds = galleryUnlockedAssets(row, entry, options.unlocks, options.values), enabled = assetIds.length > 0, cover = entry.thumbnailAssetId;
    const thumbnailAssetId = enabled ? cover && (!entry.assetIds.includes(cover) || assetIds.includes(cover)) ? cover : assetIds[0] : row.list?.lockedAssetId;
    return { key: entry.id, rowId: row.id, enabled, assetIds, thumbnailAssetId,
      values: { galleryTitle: enabled ? entry.name : '未解锁', galleryLocked: !enabled, galleryVariantCount: assetIds.length } };
  });
}

export function uiChoicePreviewRecords(project: Project, values: Readonly<Record<string, VariableValue>>, nodeId?: string): UiRepeatPreviewRecord[] {
  const node = project.nodes.find(node => node.kind === 'choice' && (!nodeId || node.id === nodeId));
  if (node?.kind !== 'choice') return [];
  return node.choices.filter(choice => !choice.condition || matches(choice.condition, { ...values })).map(choice => ({
    key: `${node.id}:${choice.id}`, targetId: choice.target, enabled: true,
    values: { choiceText: choice.text, choiceEnabled: true, choiceSelected: false },
  }));
}

export function uiHistoryRepeatRecords(project: Project, source: HistoryPreviewSource): UiRepeatPreviewRecord[] {
  return historyPreviewEntries(project, source).map(line => {
    const speaker = project.characters.find(character => character.id === line.speakerId)?.name ?? '';
    return { key: `${line.nodeId}:${line.id}`, enabled: false, values: { historySpeaker: speaker, historyHasSpeaker: !!speaker, historyDialogue: line.text } };
  });
}

export function uiRepeatRecordValues(project: Project, values: Readonly<Record<string, VariableValue>>, record: UiRepeatPreviewRecord): Record<string, VariableValue> {
  return { ...values, ...Object.fromEntries(project.variables.flatMap(variable => variable.source && Object.hasOwn(record.values, variable.source) ? [[variable.id, record.values[variable.source]!]] : [])) };
}

export function indexUiRepeatPreviewRecord(parts: readonly UiHierarchyRow[]) {
  const byId = new Map(parts.map(part => [part.component.id, part])), titles = new Map<string, string>(), buttonLabels = new Map<string, string>();
  for (const { component } of parts) {
    if (component.kind === 'text' && component.objectId && !titles.has(component.objectId)) titles.set(component.objectId, component.text);
  }
  for (const { component } of parts) {
    if (component.kind !== 'button') continue;
    const owner = component.objectId;
    buttonLabels.set(component.id, uiButtonAccessibleName(component, owner ? titles.get(owner) : undefined, owner ? byId.get(owner)?.component.name : undefined));
  }
  const components = new Map(parts.map(part => [part.component.id, part.component])), sources = uiObjectStateSources([...components.values()]);
  const appearance = (pointer: Readonly<Record<string, UiButtonState>>) => uiVisualStateResolver(components, sources, component => {
    const state = byId.get(component.id)!.state;
    return state === 'disabled' ? state : pointer[component.id] ?? state;
  }, component => byId.get(component.id)!.visible, new Map());
  return { byId, buttonLabels, appearance };
}

export function uiRepeatRecordCanActivate(project: Project, components: readonly UiComponent[], componentId: string, record: UiRepeatPreviewRecord, values: Readonly<Record<string, VariableValue>>, source: GameListKey = 'choices', context?: UiValueSourceContext): boolean {
  const button = components.find(component => component.id === componentId);
  if (!record.enabled || button?.kind !== 'button' || button.recordAction !== 'activate') return false;
  const row = uiRepeatRow(components, button);
  if (row?.repeat?.source !== source || (source === 'saveSlots' || source === 'galleryEntries') && record.rowId !== row.id) return false;
  const current = uiRepeatRecordValues(project, values, record);
  return [button, ...uiAncestors(components, button.id)].every(authored => {
    const snapshot = uiPropertyControlSnapshot(project, authored, current, undefined, { ...context, row: record.values });
    if (authored.transformInput?.stack) {
      const { scaleX, scaleY } = uiLayoutValues(snapshot.component);
      if (scaleX === 0 || scaleY === 0 || authored.id !== row.id && (!snapshot.component.width || !snapshot.component.height)) return false;
    }
    const visible = snapshot.values.visible === undefined ? !authored.visibleWhen || matches(authored.visibleWhen, current) : snapshot.values.visible === true;
    return !snapshot.component.disabled && visible && (snapshot.values.enabled !== undefined || !authored.enabledWhen || matches(authored.enabledWhen, current));
  });
}

export function uiRepeatPreviewRows(project: Project, components: readonly UiComponent[], row: UiComponent, records: readonly UiRepeatPreviewRecord[], values: Readonly<Record<string, VariableValue>>, width: number, rowWidth: number, rowHeight: number, measure?: (component: UiComponent, width: number, height: number) => number, saveMode?: 'save' | 'load', context?: UiValueSourceContext) {
  components = projectUiObjectComponents(components);
  const parts = uiRepeatParts(components, row), limited = row.repeat?.limit ? records.slice(-row.repeat.limit) : records;
  const growId = uiRepeatGrowingText(project, components, row)?.id, extent = uiRepeatExtent(components, row, project);
  const result: { record: UiRepeatPreviewRecord; top: number; height: number; components: UiHierarchyRow[] }[] = [];
  let top = 0;
  for (const record of limited) {
    const current = uiRepeatRecordValues(project, values, record), visible = new Map<string, boolean>(), selected = new Map<string, boolean>();
    const outerDisabled = uiAncestors(components, row.id).some(ancestor => {
      const snapshot = uiPropertyControlSnapshot(project, ancestor, current, undefined, { ...context, row: record.values });
      const visible = snapshot.values.visible === undefined ? !ancestor.visibleWhen || matches(ancestor.visibleWhen, current) : snapshot.values.visible === true;
      return snapshot.component.disabled || !visible || snapshot.values.enabled === undefined && !!ancestor.enabledWhen && !matches(ancestor.enabledWhen, current);
    });
    const prepared = parts.map(authored => {
      const snapshot = uiPropertyControlSnapshot(project, authored, current, undefined, { ...context, row: record.values }), component = authored.recordImage && record.thumbnailAssetId ? { ...snapshot.component, assetId: record.thumbnailAssetId } : snapshot.component;
      visible.set(component.id, !(saveMode && authored.saveMode && authored.saveMode !== saveMode) && (snapshot.values.visible === undefined ? !authored.visibleWhen || matches(authored.visibleWhen, current) : snapshot.values.visible === true));
      selected.set(component.id, snapshot.values.selected === undefined ? component.selectedWhen ? matches(component.selectedWhen, current) : record.selected ?? record.values.choiceSelected === true : snapshot.values.selected === true);
      const disabled = outerDisabled || component.disabled || snapshot.values.enabled === undefined && !!authored.enabledWhen && !matches(authored.enabledWhen, current) || component.kind === 'button' && (!component.recordAction || !record.enabled);
      if (component.id !== row.id) return { ...component, disabled };
      return { ...component, disabled, parentId: undefined, x: 0, y: 0, width: Math.max(1, Math.min(rowWidth, width)) / project.width, height: rowHeight / project.height, layout: { ...component.layout, version: 1, anchorX: 0, anchorY: 0 } } as UiComponent;
    });
    if (!visible.get(row.id)) continue;
    const base = resolveUiLayout(prepared, project, component => visible.get(component.id) ?? true);
    const pixels = new Map<string, number>(), contents = new Map<string, { before: number; after: number }>();
    const grown = (component: UiComponent, height: number) => {
      pixels.set(component.id, height);
      contents.set(component.id, { before: base.get(component.id)!.content.height, after: uiContentRect(base.get(component.id)!.width, height, uiLayoutValues(component)).height });
    };
    const resolvedParts = () => prepared.map(component => {
      if (component.id === row.id) return { ...component, height: (pixels.get(row.id) ?? rowHeight) / project.height };
      if (component.objectId) return component;
      const parent = component.parentId!, background = component.childLayer === 'background', parentContent = background ? undefined : contents.get(parent);
      const basis = background && pixels.has(parent) ? pixels.get(parent)! : parentContent?.after ?? base.get(component.id)!.basis.height;
      const height = pixels.has(component.id) ? pixels.get(component.id)! / Math.max(1e-6, basis) : parentContent ? component.height * parentContent.before / Math.max(1e-6, parentContent.after) : component.height;
      const anchor = uiLayoutValues(component).anchorY;
      const y = parentContent ? (component.y + anchor) * parentContent.before / Math.max(1e-6, parentContent.after) - anchor : component.y;
      return { ...component, height, y };
    });
    let fitted = prepared, layout = base;
    const growing = prepared.find(component => component.id === growId);
    if (measure && growing && base.get(growing.id)?.visible) {
      const geometry = base.get(growing.id)!;
      const natural = measure(growing, geometry.width, geometry.height);
      if (natural > geometry.height) {
        const extra = natural - geometry.height;
        for (const component of uiRepeatGrowthChain(prepared, prepared.find(component => component.id === row.id)!, growing)) grown(component, base.get(component.id)!.height + extra);
        fitted = resolvedParts();
        layout = resolveUiLayout(fitted, project, component => visible.get(component.id) ?? true);
      }
    }
    let bottom = 0;
    for (const component of fitted.filter(component => component.parentId === row.id && component.childLayer !== 'background')) {
      const geometry = layout.get(component.id)!;
      if (geometry.visible) for (const point of uiRectPolygon(geometry.overflow)) bottom = Math.max(bottom, uiTransformPoint(geometry.localMatrix, point).y);
    }
    const targetHeight = Math.max(1, bottom + rowHeight * (1 - extent));
    if (Math.abs(targetHeight - layout.get(row.id)!.height) > .5) { grown(prepared.find(component => component.id === row.id)!, targetHeight); fitted = resolvedParts(); }
    const snapshot = resolveUiHierarchy(fitted, { viewport: project, visible: component => visible.get(component.id) ?? true, state: component => component.disabled ? 'disabled' : component.kind === 'button' && selected.get(component.id) ? 'selected' : 'idle' });
    const height = snapshot.find(item => item.component.id === row.id)?.geometry?.height ?? rowHeight;
    result.push({ record, top, height, components: snapshot });
    top += height + (row.repeat?.gap ?? 0);
  }
  return { rows: result, height: Math.max(1, top - (result.length ? row.repeat?.gap ?? 0 : 0)) };
}
