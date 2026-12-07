import type { Project, UiComponent } from '../../src/core/model';
import { managedListDescendants } from '../../src/core/ui-managed-list';
import { buildManagedUiList } from '../../src/core/ui-managed-list-build';

export type TemplateRect = readonly [left: number, top: number, width: number, height: number];
type VoiceRow = { characterId?: string; label?: string; left: number; top: number };

export function templateBounds([left, top, width, height]: TemplateRect) {
  return { x: left / 1920, y: top / 1080, width: width / 1920, height: height / 1080 };
}

export function relativeTemplateBounds([left, top, width, height]: TemplateRect, parent: TemplateRect) {
  return { x: (left - parent[0]) / parent[2], y: (top - parent[1]) / parent[3], width: width / parent[2], height: height / parent[3] };
}

export const templateVoiceRowArt = {
  size: [548, 132], caption: [64.893, 22.171, 429.71, 51.357], slider: [60.5, 92, 477, 26],
} as const;

export function buildTemplateVoiceRows(project: Project, host: UiComponent, viewport: TemplateRect, rows: VoiceRow[], art: {
  ink: string; label: UiComponent['style']; slider: NonNullable<UiComponent['slider']>; gridRows: number; gapY: number;
}) {
  const entries = rows.map(row => row.characterId ? { id: `entry_${row.characterId}`, characterId: row.characterId, label: row.label } : { id: 'entry_other', narrator: true as const, label: row.label ?? '其他' });
  let nextId = 0;
  const nodes = buildManagedUiList(project, host, 'voice', entries, { makeId: prefix => `${host.id}_${prefix}_${++nextId}`, columns: 2, rows: art.gridRows, gapX: 160 / viewport[2], gapY: art.gapY / viewport[3] });
  const list = host.scriptBehaviors!.find(behavior => behavior.builtin?.list)!.builtin!.list!;
  const byId = new Map(nodes.map(node => [node.id, node]));
  const full = { x: 0, y: 0, width: 1, height: 1 };
  Object.assign(byId.get(list.viewportId)!, full);
  const sourceRow: TemplateRect = [0, 0, ...templateVoiceRowArt.size];
  const removals = new Set<string>();
  const rowMaps = [Object.fromEntries(managedListDescendants(nodes, list.templateRootId).map(node => [node.id, node.id])), ...list.items.map(entry => entry.row!.parts)];
  const removeControl = (partId: string) => {
    const node = byId.get(partId)!;
    for (const child of managedListDescendants(nodes, node.objectId ?? node.id)) removals.add(child.id);
  };
  for (const [role, partId] of Object.entries(list.chrome)) if (partId) {
    removeControl(partId);
    delete list.chrome[role as keyof typeof list.chrome];
  }
  const activate = list.slots.activate;
  delete list.slots.activate;
  for (const [index, mapping] of rowMaps.entries()) {
    const row = byId.get(mapping[list.templateRootId])!;
    if (activate) {
      removeControl(mapping[activate]);
      for (const [source, target] of Object.entries(mapping)) if (removals.has(target)) delete mapping[source];
    }
    if (index) {
      const { left, top } = rows[index - 1];
      Object.assign(row, relativeTemplateBounds([left, top, ...templateVoiceRowArt.size], viewport));
    }
    const label = byId.get(mapping[list.slots.label!])!, bar = byId.get(mapping[list.slots.slider!])!;
    label.style = structuredClone(art.label);
    bar.slider = { ...structuredClone(art.slider), showPercentage: false };
    Object.assign(byId.get(label.objectId!)!, relativeTemplateBounds(templateVoiceRowArt.caption, sourceRow));
    Object.assign(byId.get(bar.objectId!)!, relativeTemplateBounds(templateVoiceRowArt.slider, sourceRow));
    const image: UiComponent = { id: `${host.id}_ink_${index}`, page: host.page, kind: 'image', imageMode: 'image', name: '图像', text: '', objectId: row.id, childLayer: 'background', assetId: art.ink, style: { imageFit: 'stretch' }, ...full };
    nodes.push(image);
    if (index) mapping[`${host.id}_ink_0`] = image.id;
  }
  return nodes.filter(node => !removals.has(node.id));
}
