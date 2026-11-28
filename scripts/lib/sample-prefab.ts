import { uiPrefabInternalIds, type Project } from '../../src/core/model';
import { projectIdentities, projectShape, referenceContext, rewriteReferences, uiPrefabShape } from '../../src/core/project-references';
import { createUiPrefab, instantiateUiPrefab } from '../../src/core/ui-prefab';

export function createSamplePrefab(project: Project, pageId: string, rootId: string, name: string, id: string) {
  const original = createUiPrefab(project, pageId, [rootId], name);
  const identities = new Map<string, string>([[original.id, id], ...uiPrefabInternalIds(original).map((internalId, index): [string, string] => [internalId, `${id}_part_${index}`])]);
  const prefab = rewriteReferences(original, uiPrefabShape, found => identities.get(found.id), referenceContext(projectIdentities(project), project.variables));
  project.ui.prefabs = project.ui.prefabs!.map(item => item.id === original.id ? prefab : item);
  return prefab;
}

export function placeSamplePrefab(project: Project, prefabId: string, pageId: string, bindings: Record<string, string>, id: string) {
  const rootId = instantiateUiPrefab(project, prefabId, pageId, bindings);
  const instance = project.ui.prefabInstances!.find(item => item.rootId === rootId)!;
  const identities = new Map<string, string>([[instance.id, id], ...Object.values(instance.ids).map((internalId, index): [string, string] => [internalId, `${id}_part_${index}`])]);
  const rewritten = rewriteReferences(project, projectShape, found => identities.get(found.id), referenceContext(projectIdentities(project), project.variables));
  Object.assign(project, rewritten);
  return project.ui.prefabInstances!.find(item => item.id === id)!;
}
