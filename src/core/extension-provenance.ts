import { allUiComponents, type Project } from './model';
import type { ExtensionCredit, ExtensionOrigin, ExtensionPageContent, ExtensionPageSlot, InstalledExtension, ManagedExtensionResource, ProjectExtensions } from './extension-state';
import type { PackageResource } from './extension-package';
import { pageSettings, visiblePage } from './extension-pages';
import { projectGraphs } from './project-resources';
import { extensionThemeSlots, type ExtensionThemeSlot } from './extension-theme';
import { builtinUiPages } from './ui-page-catalog';

export const extensionOriginKey = (origin: ExtensionOrigin) => JSON.stringify([origin.id, origin.version, origin.name, origin.author, origin.license]);

export function uniqueExtensionOrigins(origins: readonly ExtensionOrigin[]): ExtensionOrigin[] {
  return [...new Map(origins.map(({ id, name, version, author, license }) => {
    const origin = { id, name, version, author, license };
    return [extensionOriginKey(origin), origin];
  })).values()];
}

export function managedResourceOrigins(record: InstalledExtension, resource: ManagedExtensionResource): ExtensionOrigin[] {
  const { name, author, license } = resource.attribution ?? record.manifest;
  return uniqueExtensionOrigins([{ id: record.id, name, author, license, version: resource.baselineVersion }, ...(resource.sources ?? [])]);
}

export function pageContentIdentities(content: ExtensionPageContent): string[] {
  return [...content.components, ...(content.logic?.graphs ?? []), ...(content.logic?.animations ?? [])].map(item => item.id);
}

function pageLineage(project: Project, schemeId: string): string[] {
  const result: string[] = [];
  let current = schemeId;
  while (current !== 'base' && !result.includes(current)) {
    const scheme = project.ui.instances?.find(item => item.id === current);
    if (!scheme) return result;
    result.push(current);
    current = scheme.baseUiId ?? 'base';
  }
  if (current === 'base') result.push('base');
  return result;
}

function inheritedPageContributes(project: Project, lineage: string[], index: number, slot: ExtensionPageSlot, current?: ExtensionPageContent, sourceContent?: ExtensionPageContent): boolean {
  if (index === 0) return true;
  const content = current ?? visiblePage(project, lineage[0], slot);
  const inherited = visiblePage(project, lineage[index], slot);
  const identities = new Set(pageContentIdentities(content));
  if (pageContentIdentities(inherited).some(id => identities.has(id))) return true;
  const descendants = lineage.slice(0, index).map(id => project.ui.instances?.find(scheme => scheme.id === id));
  const overrides = descendants.map(scheme => pageSettings(scheme?.pages?.[slot]));
  const inheritedControls = new Set(inherited.components.map(control => control.id));
  if (descendants.every((scheme, index) => !scheme?.components.some(control => control.page === slot)
    && !Object.keys(overrides[index]).length
    && !scheme?.hiddenComponentIds?.some(id => inheritedControls.has(id)))) return true;
  for (const key of Object.keys(inherited.settings) as (keyof typeof inherited.settings)[]) {
    if (key === 'layout' || inherited.settings[key] === undefined) continue;
    if (key === 'appearance' || key === 'cancellation') {
      if (Object.keys(inherited.settings[key] ?? {}).some(field => !overrides.some(settings => Object.hasOwn(settings[key] ?? {}, field)))) return true;
    } else if (!overrides.some(settings => settings[key] !== undefined)) return true;
  }
  const contract = project.ui.pageInterfaces?.['ui:' + slot];
  if (!contract) return false;
  if (sourceContent) return (['inputs', 'outputs'] as const).some(direction => sourceContent.pageInterface?.[direction].some(port => contract[direction].some(current => current.id === port.id)));
  return content.components.length === 0 && content.settings.layout !== 'custom' && !!(contract.inputs.length || contract.outputs.length);
}

export function pageAddressOrigins(project: Project, schemeId: string, slot: ExtensionPageSlot, content?: ExtensionPageContent): ExtensionOrigin[] {
  const state = project.extensions;
  const lineage = pageLineage(project, schemeId);
  for (const [index, address] of lineage.entries()) {
    const adoption = state?.adoptions.find(item => item.schemeId === address && item.slot === slot);
    if (adoption) {
      const record = state!.installed.find(item => item.id === adoption.packageId);
      const resource = record?.resources.find(item => item.id === adoption.resourceId && item.kind === 'page');
      return record && resource?.kind === 'page' && inheritedPageContributes(project, lineage, index, slot, content, resource.local ?? resource.baseline) ? managedResourceOrigins(record, resource) : [];
    }
    const credits = state?.credits?.filter(item => item.pages?.some(page => page.schemeId === address && page.slot === slot)) ?? [];
    if (credits.length) return inheritedPageContributes(project, lineage, index, slot, content) ? uniqueExtensionOrigins(credits) : [];
  }
  return [];
}

function themeOrigins(project: Project, slot: ExtensionThemeSlot): ExtensionOrigin[] {
  for (const record of project.extensions?.installed ?? []) {
    const resource = record.resources.find(item => item.kind === 'theme' && item.slot === slot && item.previous !== undefined);
    if (resource) return managedResourceOrigins(record, resource);
  }
  return uniqueExtensionOrigins(project.extensions?.credits?.filter(credit => credit.themes?.includes(slot)) ?? []);
}

export function packageResourceOrigins(project: Project, resource: PackageResource, schemeId = 'base'): ExtensionOrigin[] {
  if (resource.kind === 'theme') return themeOrigins(project, resource.slot);
  const identities = new Set(resource.kind === 'page' ? pageContentIdentities(resource.content) : [resource.id]);
  if (resource.kind === 'page') for (const instance of project.ui.prefabInstances ?? []) if (instance.pageId === 'ui:' + resource.slot && (instance.uiInstanceId ?? 'base') === schemeId && identities.has(instance.rootId)) identities.add(instance.prefabId);
  const sources = resource.kind === 'page' ? pageAddressOrigins(project, schemeId, resource.slot, resource.content) : [];
  for (const record of project.extensions?.installed ?? []) for (const managed of record.resources) {
    const matches = managed.kind === 'page' ? [...pageContentIdentities(managed.baseline), ...(managed.local ? pageContentIdentities(managed.local) : [])].some(id => identities.has(id))
      : managed.kind !== 'theme' && identities.has(managed.projectId);
    if (matches) sources.push(...managedResourceOrigins(record, managed));
  }
  for (const credit of project.extensions?.credits ?? []) if (credit.resourceIds.some(id => identities.has(id))) sources.push(credit);
  return uniqueExtensionOrigins(sources);
}

export type ExtensionCreditTargets = Pick<ExtensionCredit, 'resourceIds' | 'pages' | 'themes'>;

export function retainExtensionOrigins(state: ProjectExtensions, origins: readonly ExtensionOrigin[], targets: ExtensionCreditTargets) {
  if (!targets.resourceIds.length && !targets.pages?.length && !targets.themes?.length) return;
  for (const origin of uniqueExtensionOrigins(origins)) {
    const key = extensionOriginKey(origin);
    let credit = state.credits?.find(item => extensionOriginKey(item) === key);
    if (!credit) {
      credit = { ...origin, resourceIds: [] };
      (state.credits ??= []).push(credit);
    }
    credit.resourceIds = [...new Set([...credit.resourceIds, ...targets.resourceIds])];
    if (targets.pages?.length) credit.pages = [...new Map([...(credit.pages ?? []), ...targets.pages].map(page => [JSON.stringify([page.schemeId, page.slot]), { ...page }])).values()];
    if (targets.themes?.length) credit.themes = [...new Set([...(credit.themes ?? []), ...targets.themes])];
  }
}

export function clearExtensionCreditTarget(state: ProjectExtensions, target: { schemeId: string; slot: ExtensionPageSlot } | ExtensionThemeSlot) {
  for (const credit of state.credits ?? []) {
    if (typeof target === 'string') {
      credit.themes = credit.themes?.filter(slot => slot !== target);
      if (!credit.themes?.length) delete credit.themes;
    } else {
      credit.pages = credit.pages?.filter(page => page.schemeId !== target.schemeId || page.slot !== target.slot);
      if (!credit.pages?.length) delete credit.pages;
    }
  }
  state.credits = state.credits?.filter(credit => credit.resourceIds.length || credit.pages?.length || credit.themes?.length);
  if (!state.credits?.length) delete state.credits;
}

export function retainResourceOrigins(project: Project, resource: PackageResource, schemeId = 'base') {
  if (!resource.sources?.length) return;
  const state = project.extensions ??= { formatVersion: 2, installed: [], adoptions: [] };
  const targets: ExtensionCreditTargets = resource.kind === 'page' ? { resourceIds: pageContentIdentities(resource.content), pages: [{ schemeId, slot: resource.slot }] }
    : resource.kind === 'theme' ? { resourceIds: [], themes: [resource.slot] } : { resourceIds: [resource.id] };
  retainExtensionOrigins(state, resource.sources, targets);
}

export function shippedExtensionOrigins(project: Project): ExtensionOrigin[] {
  const shipped = new Set([...project.assets, ...projectGraphs(project), ...allUiComponents(project), ...project.ui.customPages, ...(project.dataTables ?? []), ...(project.gamePresets ?? []), ...(project.editorPages ?? []), ...(project.ui.flowStyles ?? []), ...(project.ui.animations ?? []), ...(project.ui.animationPresets ?? []), ...(project.ui.clickPlans ?? [])].map(item => item.id));
  for (const instance of project.ui.prefabInstances ?? []) if (shipped.has(instance.rootId)) shipped.add(instance.prefabId);
  const sources: ExtensionOrigin[] = [];
  for (const record of project.extensions?.installed ?? []) for (const resource of record.resources) {
    const used = resource.kind === 'page' ? [...pageContentIdentities(resource.baseline), ...(resource.local ? pageContentIdentities(resource.local) : [])].some(id => shipped.has(id))
      : resource.kind !== 'theme' && shipped.has(resource.projectId);
    if (used) sources.push(...managedResourceOrigins(record, resource));
  }
  for (const credit of project.extensions?.credits ?? []) if (credit.resourceIds.some(id => shipped.has(id))) sources.push(credit);
  for (const slot of Object.keys(builtinUiPages) as ExtensionPageSlot[]) {
    if (project.ui.disabledPages?.includes(slot)) continue;
    const schemeId = project.ui.activeInstanceId ?? 'base';
    const content = visiblePage(project, schemeId, slot);
    sources.push(...packageResourceOrigins(project, { kind: 'page', id: slot, name: slot, slot, content }, schemeId));
  }
  for (const slot of extensionThemeSlots) sources.push(...themeOrigins(project, slot));
  return uniqueExtensionOrigins(sources);
}
