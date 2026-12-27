import type { Project, UiComponent } from '../core/model';
import type { UiHierarchyRow } from '../core/ui-hierarchy';
import { uiClipPolygon, uiLayoutDefaults, uiLayoutValues, uiPolygonBounds, uiRectPolygon, uiTransformPoint, type UiMatrix, type UiPixelRect, type UiPoint } from '../core/ui-layout';
import { projectUiObjectComponents, uiHierarchyDepthLimit } from '../core/ui-object-projection';
import { godotLayoutFields, type GodotUiBindings, type GodotUiValue } from './godot-ui-bindings';

interface LayoutNode {
  id: string;
  parent?: string;
  background?: boolean;
  rank: number;
  values: UiPixelRect & Partial<ReturnType<typeof uiLayoutValues>>;
  bindings?: Record<string, GodotUiValue>;
}

export interface Frame {
  matrix: UiMatrix;
  width: number;
  height: number;
  clip: UiPixelRect;
  polygon?: UiPoint[];
  layoutId?: string;
}

export function compileGodotLayout(pageId: string, components: UiComponent[], byId: Map<string, UiHierarchyRow>,
  sources: ReadonlyMap<string, GodotUiBindings>, force = false, visibility?: ReadonlyMap<string, GodotUiValue>) {
  const projected = projectUiObjectComponents(components, { independentInput: item => !byId.get(item.id)?.visible });
  const ranks = new Map([...byId.keys()].map((id, rank) => [id, rank]));
  const roots = new Map<string, string>();
  const dynamic = new Set<string>();
  const nodes = new Map<string, LayoutNode>();
  const key = (id: string) => `${pageId}/${id}`;
  for (const item of projected) {
    const { id, parentId, x, y, width, height } = item;
    if (!byId.get(id)?.geometry?.visible) continue;
    let root = id;
    for (let depth = 0; depth <= uiHierarchyDepthLimit; depth++) {
      const parent = byId.get(root)?.component.parentId;
      if (!parent || !byId.has(parent)) break;
      root = parent;
    }
    roots.set(id, root);
    const layout = uiLayoutValues(item);
    const fields = Object.fromEntries(Object.entries(layout).filter(([field, value]) => value !== uiLayoutDefaults[field as keyof typeof uiLayoutDefaults]));
    const bindings: Record<string, GodotUiValue> = {};
    const condition = visibility?.get(id);
    if (condition) bindings.visibleWhen = condition;
    for (const [property, source] of Object.entries(sources.get(id) ?? {})) {
      if (property === 'visible' || property === 'active') bindings[property] = source;
      else if (Object.hasOwn(godotLayoutFields, property)) bindings[godotLayoutFields[property as keyof typeof godotLayoutFields]] = source;
    }
    const background = item.childLayer === 'background' || !!item.objectId;
    const bound = Object.keys(bindings);
    const flow = parentId && byId.get(parentId)?.component.layout?.flow;
    if (force || layout.scroll !== 'none' || bound.some(field => field !== 'visible' && field !== 'active' && field !== 'visibleWhen')
      || (bound.length && !background && flow && flow !== 'absolute')) dynamic.add(root);
    nodes.set(id, { id: key(id), parent: parentId && byId.has(parentId) ? key(parentId) : undefined,
      background: background || undefined, rank: ranks.get(id)!, values: { x, y, width, height, ...fields },
      bindings: bound.length ? bindings : undefined });
  }
  const ids = new Map<string, string>();
  const selected: LayoutNode[] = [];
  for (const [id, node] of nodes) {
    if (!dynamic.has(roots.get(id)!)) continue;
    ids.set(id, node.id);
    selected.push(node);
  }
  return { ids, layout: selected.length ? { nodes: selected } : undefined };
}

function precise(value: number) {
  const rounded = Math.round(value);
  return Math.abs(value - rounded) < 1e-8 ? rounded : value;
}

export function visibleFrame(project: Project, row: UiHierarchyRow, layoutId?: string): Frame | undefined {
  const { component, geometry, visible } = row;
  if (!visible || !geometry?.visible || component.style?.opacity === 0) return;
  const { renderMatrix, inverse } = geometry;
  const width = precise(geometry.width), height = precise(geometry.height);
  if (layoutId) {
    const initialWidth = width >= .5 && width <= 2 ** 23 ? width : 1;
    const initialHeight = height >= .5 && height <= 2 ** 23 ? height : 1;
    return { matrix: inverse ? renderMatrix : [1, 0, 0, 1, 0, 0], width: initialWidth, height: initialHeight, layoutId,
      clip: { x: 0, y: 0, width: initialWidth, height: initialHeight } };
  }
  if (!inverse || geometry.clippedOut || ![width, height].every(value => value >= 0.5 && value <= 2 ** 23)) return;
  const viewport = uiRectPolygon({ x: 0, y: 0, width: project.width, height: project.height });
  const polygon = uiClipPolygon(geometry.visiblePolygon, viewport).map(point => uiTransformPoint(inverse, point));
  const bounds = uiPolygonBounds(polygon);
  const clip = { x: precise(bounds.x), y: precise(bounds.y), width: precise(bounds.width), height: precise(bounds.height) };
  if (clip.width < 0.5 || clip.height < 0.5) return;
  const rectangular = uiRectPolygon(clip).every(corner => polygon.some(point =>
    Math.abs(corner.x - point.x) < 1e-7 && Math.abs(corner.y - point.y) < 1e-7));
  return { matrix: renderMatrix, width, height, clip, ...(!rectangular ? { polygon } : {}) };
}
