import type { BlueprintGraph, Project, UiComponent } from './model';
import { resolveUiBlueprintObject, uiBlueprintObjectPage } from './ui-blueprint-object-reference';
import { uiEventObjectDirectory } from './ui-event-objects';
import { builtinUiPages } from './ui-page-catalog';

export const UI_EVENT_OBJECT_MIME = 'application/vns-ui-object';

export interface UiEventObjectDragReference {
  version: 1;
  projectId: string;
  pageId: string;
  instanceId: string;
  objectId: string;
}

const instanceIdFor = (project: Project, pageId: string) => pageId.startsWith('ui:') ? project.ui.activeInstanceId ?? 'base' : 'custom';
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(value);
const validPageId = (value: unknown) => typeof value === 'string' && (value.startsWith('ui:') ? Object.hasOwn(builtinUiPages, value.slice(3)) : validId(value));

export function uiEventObjectDragReference(project: Project, pageId: string, objectId: string): UiEventObjectDragReference {
  return { version: 1, projectId: project.id, pageId, instanceId: instanceIdFor(project, pageId), objectId };
}

export function readUiObjectDrop(project: Project, pageId: string, raw: string): string {
  let parsed: unknown;
  try { if (raw.length <= 512) parsed = JSON.parse(raw); } catch { parsed = undefined; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('无法读取对象拖动数据，请从当前页面重新拖出对象。');
  const reference = parsed as Partial<UiEventObjectDragReference>;
  if (reference.version !== 1 || !validId(reference.projectId) || !validId(reference.objectId) || !validId(reference.instanceId) || !validPageId(reference.pageId)) throw new Error('对象拖动数据的版本或标识无效。');
  if (reference.projectId !== project.id) throw new Error('不能使用其他作品中的对象。');
  if (reference.pageId !== pageId) throw new Error('请选择所属页面中的对象。');
  if (reference.instanceId !== instanceIdFor(project, pageId)) throw new Error('请选择当前方案中的对象。');
  return reference.objectId;
}

export function uiReferenceTargets(peers: readonly UiComponent[], hitId: string, allowed: ReadonlySet<string>, fromCanvas = false): string[] {
  const { ownerByComponentId } = uiEventObjectDirectory(peers);
  const row = ownerByComponentId.get(hitId);
  if (!row) return [];
  if (row.object.id !== hitId) {
    if (!fromCanvas) return [];
    if (allowed.has(hitId)) return [hitId];
  }
  return peers.filter(component => ownerByComponentId.get(component.id) === row && allowed.has(component.id)).map(component => component.id);
}

export function resolveUiEventObjectDrop(project: Project, graph: BlueprintGraph, pageId: string, raw: string): UiComponent {
  const id = readUiObjectDrop(project, pageId, raw);
  if (graph.uiPageId !== pageId || graph.kind !== 'ui' || graph.componentDefinition) throw new Error('对象只能拖入所属页面的事件图。');
  const graphInstanceId = pageId.startsWith('ui:') ? graph.uiInstanceId : 'custom';
  if (graphInstanceId !== instanceIdFor(project, pageId)) throw new Error('对象只能拖入当前方案的页面事件图。');
  const peers = uiBlueprintObjectPage(project, graph);
  const object = uiEventObjectDirectory(peers).rows.has(id) && resolveUiBlueprintObject(peers, id);
  if (!object) throw new Error('对象已不存在、不是对象根，或属于重复记录，不能作为单一对象引用。');
  return object;
}
