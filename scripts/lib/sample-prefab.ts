import { uiPrefabInternalIds, type Project, type UiComponent } from '../../src/core/model';
import { projectIdentities, projectShape, referenceContext, rewriteReferences, uiPrefabShape } from '../../src/core/project-references';
import { uiSubtreeIds } from '../../src/core/ui-hierarchy';
import { insertUiAuthoringObject } from '../../src/core/ui-object-recipes';
import { createUiPrefab, instantiateUiPrefab } from '../../src/core/ui-prefab';
import { bundledUiObjectId } from './bundled-ui-objects';

type SampleObject = Pick<UiComponent, 'page' | 'kind'> & Partial<UiComponent>;

export function addSampleObject(project: Project, { id, page, kind, ...patch }: SampleObject) {
  const owner = insertUiAuthoringObject(project, `ui:${page}`, kind, patch);
  const members = project.ui.components.filter(component => component.objectId === owner.id);
  const member = members.find(component => component.kind === kind)!;
  if (id) {
    owner.id = bundledUiObjectId(id, 'owner');
    for (const part of members) {
      part.objectId = owner.id;
      part.id = part === member ? id : bundledUiObjectId(id, part.kind === 'text' ? 'text' : 'visual');
    }
  }
  return { owner, member };
}

export function createSamplePrefab(project: Project, pageId: string, rootId: string, name: string, id: string) {
  const original = createUiPrefab(project, pageId, [rootId], name);
  const identities = new Map<string, string>([[original.id, id], ...uiPrefabInternalIds(original).map((internalId, index): [string, string] => [internalId, `${id}_part_${index}`])]);
  const prefab = rewriteReferences(original, uiPrefabShape, found => identities.get(found.id), referenceContext(projectIdentities(project), project.variables));
  project.ui.prefabs = project.ui.prefabs!.map(item => item.id === original.id ? prefab : item);
  const sourceIds = uiSubtreeIds(project.ui.components, rootId);
  project.ui.components = project.ui.components.filter(component => !sourceIds.has(component.id));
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
