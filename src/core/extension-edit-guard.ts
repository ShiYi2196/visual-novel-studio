import { resourceFolderTrail } from './asset-library';
import type { ExtensionAdoption, ManagedExtensionResource } from './extension-state';
import { readThemeSetting } from './extension-theme';
import { adoptedPage, extensionResourceModified } from './extensions';
import { selfContainedGamePage } from './extension-package';
import type { BlueprintGraph, Project, UiPageSettings } from './model';
import { sameProjectValue } from './project-history';
import { graphResourceKey, isTimelineResource, projectGraphs } from './project-resources';

export interface ExtensionEditImpact {
  packageId: string;
  packageName: string;
  resourceId: string;
  resourceName: string;
  resourceKind: ManagedExtensionResource['kind'];
  resourceKindName: string;
  baselineVersion: string;
  contentChanged: boolean;
  locationChanged: boolean;
  contentRetainedByDefault?: boolean;
}

export interface ExtensionEditOptions { bypassExtensionEditGuard?: boolean }
export interface ExtensionEditGuard {
  allow: (before: Project, next: Project) => boolean;
  reset: () => void;
}
export type ExtensionEditConfirmation = (message: string, impacts: readonly ExtensionEditImpact[]) => boolean;

type ManagedPage = Extract<ManagedExtensionResource, { kind: 'page' }>;
const contentPermission = 1, locationPermission = 2, allPermissions = contentPermission | locationPermission;

function sameReferences<Value>(first: readonly Value[] | undefined, second: readonly Value[] | undefined) {
  return first === second || (first?.length ?? 0) === (second?.length ?? 0) && (first ?? []).every((value, index) => value === second?.[index]);
}

function graphBranchesChanged(before: Project, next: Project) {
  return before.blueprints !== next.blueprints || before.timelinePresets !== next.timelinePresets;
}

function folderBranchesChanged(before: Project, next: Project) {
  return before.contentBrowser?.assignments !== next.contentBrowser?.assignments || before.contentBrowser?.folders !== next.contentBrowser?.folders;
}

function guardBranchesChanged(before: Project, next: Project) {
  return before.extensions !== next.extensions || before.assets !== next.assets || before.ui !== next.ui || before.dataTables !== next.dataTables || before.gamePresets !== next.gamePresets || before.editorPages !== next.editorPages
    || graphBranchesChanged(before, next) || folderBranchesChanged(before, next);
}

function pageAdoptions(project: Project, packageId: string, resourceId: string): ExtensionAdoption[] {
  return (project.extensions?.adoptions.filter(item => item.packageId === packageId && item.resourceId === resourceId) ?? [])
    .sort((first, second) => first.schemeId.localeCompare(second.schemeId));
}

function pageOwnerBranches(project: Project, schemeId: string, slot: ManagedPage['slot']) {
  const owners: { id: string; components: Project['ui']['components']; settings?: UiPageSettings; hidden?: string[] }[] = [
    { id: 'base', components: project.ui.components, settings: project.ui.pages?.[slot] },
  ];
  const seen = new Set<string>();
  let scheme = schemeId === 'base' ? undefined : project.ui.instances?.find(instance => instance.id === schemeId);
  while (scheme && !seen.has(scheme.id)) {
    seen.add(scheme.id);
    owners.push({ id: scheme.id, components: scheme.components, settings: scheme.pages?.[slot], hidden: scheme.hiddenComponentIds });
    scheme = project.ui.instances?.find(instance => instance.id === scheme!.baseUiId);
  }
  return owners;
}

function pageBranchesChanged(before: Project, next: Project, packageId: string, resource: ManagedPage) {
  const adoptions = pageAdoptions(before, packageId, resource.id);
  if (before.extensions?.adoptions !== next.extensions?.adoptions && !sameReferences(adoptions, pageAdoptions(next, packageId, resource.id))) return true;
  const schemes = new Set(adoptions.map(adoption => adoption.schemeId)), pageId = 'ui:' + resource.slot;
  if (graphBranchesChanged(before, next) && !sameReferences(pageGraphs(before, packageId, resource), pageGraphs(next, packageId, resource))) return true;
  if (before.ui === next.ui) return false;
  if (before.ui.prefabInstances !== next.ui.prefabInstances && !sameReferences(before.ui.prefabInstances?.filter(instance => instance.pageId === pageId && schemes.has(instance.uiInstanceId ?? 'base')), next.ui.prefabInstances?.filter(instance => instance.pageId === pageId && schemes.has(instance.uiInstanceId ?? 'base')))) return true;
  if (before.ui.pageVariables?.[pageId] !== next.ui.pageVariables?.[pageId] || before.ui.pageInterfaces?.[pageId] !== next.ui.pageInterfaces?.[pageId]) return true;
  if (before.ui.animations !== next.ui.animations && !sameReferences(
    before.ui.animations?.filter(clip => clip.pageId === pageId && schemes.has(clip.uiInstanceId ?? 'base')),
    next.ui.animations?.filter(clip => clip.pageId === pageId && schemes.has(clip.uiInstanceId ?? 'base')),
  )) return true;
  if (before.ui.components === next.ui.components && before.ui.pages === next.ui.pages && before.ui.instances === next.ui.instances) return false;
  for (const adoption of adoptions) {
    const owners = pageOwnerBranches(before, adoption.schemeId, resource.slot), incoming = pageOwnerBranches(next, adoption.schemeId, resource.slot);
    if (owners.length !== incoming.length || owners.some((owner, index) => {
      const replacement = incoming[index];
      return owner.id !== replacement.id || owner.settings !== replacement.settings || !sameReferences(owner.hidden, replacement.hidden)
        || owner.components !== replacement.components && !sameReferences(owner.components.filter(control => control.page === resource.slot), replacement.components.filter(control => control.page === resource.slot));
    })) return true;
  }
  return false;
}

function resourceBranchesChanged(before: Project, next: Project, packageId: string, resource: ManagedExtensionResource, replacement: ManagedExtensionResource) {
  if (resource !== replacement) return true;
  if (resource.kind === 'page') return pageBranchesChanged(before, next, packageId, resource);
  if (resource.kind === 'theme') return resource.previous !== undefined && before.ui !== next.ui && !sameProjectValue(readThemeSetting(before.ui, resource.slot), readThemeSetting(next.ui, resource.slot));
  if (resource.kind === 'asset') return before.assets !== next.assets && before.assets.find(asset => asset.id === resource.projectId) !== next.assets.find(asset => asset.id === resource.projectId);
  if (resource.kind === 'flowStyle') return before.ui.flowStyles !== next.ui.flowStyles && before.ui.flowStyles?.find(style => style.id === resource.projectId) !== next.ui.flowStyles?.find(style => style.id === resource.projectId);
  if (resource.kind === 'animationPreset') return before.ui.animationPresets !== next.ui.animationPresets && before.ui.animationPresets?.find(preset => preset.id === resource.projectId) !== next.ui.animationPresets?.find(preset => preset.id === resource.projectId);
  if (resource.kind === 'clickPlan') return before.ui.clickPlans !== next.ui.clickPlans && before.ui.clickPlans?.find(plan => plan.id === resource.projectId) !== next.ui.clickPlans?.find(plan => plan.id === resource.projectId);
  if (resource.kind === 'prefab') return before.ui.prefabs !== next.ui.prefabs && before.ui.prefabs?.find(prefab => prefab.id === resource.projectId) !== next.ui.prefabs?.find(prefab => prefab.id === resource.projectId);
  if (resource.kind === 'dataTable') return before.dataTables?.find(item => item.id === resource.projectId) !== next.dataTables?.find(item => item.id === resource.projectId);
  if (resource.kind === 'gamePreset') return before.gamePresets?.find(item => item.id === resource.projectId) !== next.gamePresets?.find(item => item.id === resource.projectId);
  if (resource.kind === 'editorPage') return before.editorPages?.find(page => page.id === resource.projectId) !== next.editorPages?.find(page => page.id === resource.projectId);
  if (resource.kind === 'gamePage') return before.ui !== next.ui || graphBranchesChanged(before, next);
  return graphBranchesChanged(before, next) && projectGraphs(before).find(graph => graph.id === resource.projectId) !== projectGraphs(next).find(graph => graph.id === resource.projectId);
}

function pageValue(project: Project, packageId: string, resource: ManagedPage) {
  const variableIds = new Set([...(resource.baseline.logic?.variables ?? []), ...(resource.local?.logic?.variables ?? [])].map(variable => variable.id));
  const adopted = pageAdoptions(project, packageId, resource.id).map(adoption => {
    const exists = adoption.schemeId === 'base' || project.ui.instances?.some(scheme => scheme.id === adoption.schemeId) === true;
    const content = exists ? adoptedPage(project, resource, adoption) : undefined;
    for (const variable of content?.logic?.variables ?? []) variableIds.add(variable.id);
    return { schemeId: adoption.schemeId, exists, content };
  });
  const variables = project.ui.pageVariables?.['ui:' + resource.slot] ?? [];
  return {
    local: resource.local ?? resource.baseline,
    adopted,
    variables: [...variableIds].sort().map(id => ({ id, value: variables.find(variable => variable.id === id) })),
  };
}

function resourceValue(project: Project, packageId: string, resource: ManagedExtensionResource): unknown {
  if (resource.kind === 'page') return pageValue(project, packageId, resource);
  if (resource.kind === 'theme') return resource.previous !== undefined ? readThemeSetting(project.ui, resource.slot) : resource.local ?? resource.baseline;
  if (resource.kind === 'asset') return project.assets.find(asset => asset.id === resource.projectId);
  if (resource.kind === 'flowStyle') return project.ui.flowStyles?.find(style => style.id === resource.projectId);
  if (resource.kind === 'animationPreset') return project.ui.animationPresets?.find(preset => preset.id === resource.projectId);
  if (resource.kind === 'clickPlan') return project.ui.clickPlans?.find(plan => plan.id === resource.projectId);
  if (resource.kind === 'prefab') return project.ui.prefabs?.find(prefab => prefab.id === resource.projectId);
  if (resource.kind === 'dataTable') return project.dataTables?.find(item => item.id === resource.projectId);
  if (resource.kind === 'gamePreset') return project.gamePresets?.find(preset => preset.id === resource.projectId);
  if (resource.kind === 'editorPage') return project.editorPages?.find(page => page.id === resource.projectId);
  if (resource.kind === 'gamePage') return selfContainedGamePage(project, resource.projectId);
  return projectGraphs(project).find(graph => graph.id === resource.projectId);
}

function pageGraphs(project: Project, packageId: string, resource: ManagedPage): BlueprintGraph[] {
  const schemes = new Set(pageAdoptions(project, packageId, resource.id).map(adoption => adoption.schemeId));
  return projectGraphs(project).filter(graph => graph.uiPageId === 'ui:' + resource.slot && schemes.has(graph.uiInstanceId ?? ''));
}

function resourceLocations(project: Project, packageId: string, resource: ManagedExtensionResource) {
  const keys = resource.kind === 'page' ? pageGraphs(project, packageId, resource).map(graphResourceKey)
    : resource.kind === 'gamePage' ? projectGraphs(project).filter(graph => graph.uiPageId === resource.projectId).map(graphResourceKey)
    : resource.kind === 'blueprint' ? [graphResourceKey(projectGraphs(project).find(graph => graph.id === resource.projectId) ?? resource.baseline)]
    : resource.kind === 'asset' || resource.kind === 'flowStyle' || resource.kind === 'prefab' || resource.kind === 'dataTable' || resource.kind === 'editorPage' ? [`${resource.kind}:${resource.projectId}`] : [];
  return keys.sort().map(key => {
    const folderId = project.contentBrowser?.assignments[key];
    return { key, folderId, trail: resourceFolderTrail(project, folderId).map(folder => ({ id: folder.id, name: folder.name, parentId: folder.parentId })) };
  });
}

function resourceLocationsChanged(before: Project, next: Project, packageId: string, resource: ManagedExtensionResource, replacement: ManagedExtensionResource) {
  if (!folderBranchesChanged(before, next)) return false;
  const first = new Map(resourceLocations(before, packageId, resource).map(location => [location.key, location]));
  const second = new Map(resourceLocations(next, packageId, replacement).map(location => [location.key, location]));
  const location = (project: Project, key: string) => {
    const folderId = project.contentBrowser?.assignments[key];
    return { key, folderId, trail: resourceFolderTrail(project, folderId).map(folder => ({ id: folder.id, name: folder.name, parentId: folder.parentId })) };
  };
  return [...new Set([...first.keys(), ...second.keys()])].some(key => !sameProjectValue(first.get(key) ?? location(before, key), second.get(key) ?? location(next, key)));
}

function resourceKindName(resource: ManagedExtensionResource) {
  if (resource.kind === 'blueprint') return isTimelineResource(resource.baseline) ? '时间轴预设' : '蓝图';
  return { asset: '素材', page: '页面', theme: '基础主题', flowStyle: '节点外观预设', animationPreset: '界面动画预设', clickPlan: '点击步骤预设', prefab: '预制体', gamePage: '游戏页面', dataTable: '数据表', gamePreset: '玩法预设', editorPage: '编辑页' }[resource.kind];
}

function collectExtensionEditImpacts(before: Project, next: Project, permissions?: (packageId: string, resource: ManagedExtensionResource) => number): ExtensionEditImpact[] {
  if (before === next || !before.extensions?.installed.length || !guardBranchesChanged(before, next)) return [];
  const impacts: ExtensionEditImpact[] = [];
  for (const record of before.extensions.installed) {
    const incoming = next.extensions?.installed.find(item => item.id === record.id);
    for (const resource of record.resources) {
      const allowed = permissions?.(record.id, resource) ?? 0;
      if (allowed === allPermissions) continue;
      const needsContent = !(allowed & contentPermission), needsLocation = !(allowed & locationPermission) && folderBranchesChanged(before, next);
      if (!needsContent && !needsLocation) continue;
      const replacement = incoming?.resources.find(item => item.id === resource.id && item.kind === resource.kind);
      const contentChanged = needsContent && (!replacement || resourceBranchesChanged(before, next, record.id, resource, replacement)
        && !sameProjectValue(resourceValue(before, record.id, resource), resourceValue(next, record.id, replacement)));
      const locationChanged = needsLocation && resourceLocationsChanged(before, next, record.id, resource, replacement ?? resource);
      if (contentChanged || locationChanged) impacts.push({
        packageId: record.id, packageName: record.name, resourceId: resource.id, resourceName: resource.name,
        resourceKind: resource.kind, resourceKindName: resourceKindName(resource), baselineVersion: resource.baselineVersion,
        contentChanged, locationChanged, contentRetainedByDefault: contentChanged ? extensionResourceModified(next, record.id, resource.id) : undefined,
      });
    }
  }
  return impacts;
}

export function extensionEditImpacts(before: Project, next: Project): ExtensionEditImpact[] {
  return collectExtensionEditImpacts(before, next);
}

export function extensionEditConfirmationMessage(impacts: readonly ExtensionEditImpact[]): string {
  const hasContent = impacts.some(impact => impact.contentChanged), hasLocation = impacts.some(impact => impact.locationChanged);
  const retained = impacts.some(impact => impact.contentChanged && impact.contentRetainedByDefault), unretained = impacts.some(impact => impact.contentChanged && !impact.contentRetainedByDefault);
  const details = impacts.slice(0, 12).map(impact => {
    const retention = impact.contentChanged ? impact.contentRetainedByDefault ? '，更新默认保留' : '，不保证保留' : '';
    return `「${impact.packageName}」· ${impact.resourceKindName}「${impact.resourceName}」（基准 v${impact.baselineVersion}${retention}${impact.locationChanged ? '，移动位置' : ''}）`;
  });
  if (impacts.length > details.length) details.push(`以及另外 ${impacts.length - details.length} 项资源`);
  const consequences = [
    ...(retained ? [unretained ? '标为“更新默认保留”的内容将作为当前作品的本地修改。以后更新默认保留；选择新版替换会覆盖。' : '修改的内容将作为当前作品的本地修改。以后更新默认保留；选择新版替换会覆盖。'] : []),
    ...(unretained ? [retained ? '标为“不保证保留”的调整不计入需要保留的本地内容。以后更新可能采用新版并覆盖这些调整。' : '这次改动按当前更新规则不计入需要保留的本地内容。以后更新可能采用新版并覆盖这些改动。'] : []),
    ...(hasLocation ? ['本次移动只调整当前作品资源管理器中的位置，不移动共享原文件。以后更新仍保留这个位置。'] : []),
  ];
  const title = hasContent ? hasLocation ? '确认修改或移动扩展内容？' : '确认修改扩展内容？' : '确认调整扩展资源位置？';
  return `${title}\n\n${details.join('\n')}\n\n${consequences.join('\n')}\n\n是否继续？`;
}

export function createExtensionEditGuard(confirm: ExtensionEditConfirmation): ExtensionEditGuard {
  const confirmed = new Map<string, number>();
  let projectId: string | undefined;
  return {
    allow: (before, next) => {
      if (projectId !== before.id) { confirmed.clear(); projectId = before.id; }
      const resourceKey = (packageId: string, resourceId: string, baselineVersion: string) => JSON.stringify([before.id, packageId, resourceId, baselineVersion]);
      const pending = collectExtensionEditImpacts(before, next, (packageId, resource) => confirmed.get(resourceKey(packageId, resource.id, resource.baselineVersion)) ?? 0);
      if (!pending.length) return true;
      if (!confirm(extensionEditConfirmationMessage(pending), pending)) return false;
      pending.forEach(impact => {
        const key = resourceKey(impact.packageId, impact.resourceId, impact.baselineVersion);
        confirmed.set(key, (confirmed.get(key) ?? 0) | (impact.contentChanged ? contentPermission : 0) | (impact.locationChanged ? locationPermission : 0));
      });
      return true;
    },
    reset: () => { confirmed.clear(); projectId = undefined; },
  };
}
