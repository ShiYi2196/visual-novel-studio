import type { InstalledExtension, ManagedExtensionResource } from './extension-state';
import type { Project } from './model';
import { pageName } from './extension-pages';
import { extensionThemeNames } from './extension-theme';

export type ExtensionAppearanceResource = Extract<ManagedExtensionResource, { kind: 'page' | 'theme' }>;

export function extensionAppearanceGroups(installed: InstalledExtension): { key: string; name: string; resources: ExtensionAppearanceResource[] }[] {
  const groups = new Map<string, { key: string; name: string; resources: ExtensionAppearanceResource[] }>();
  for (const resource of installed.resources) {
    if (resource.kind !== 'page' && resource.kind !== 'theme') continue;
    const key = `${resource.kind}:${resource.slot}`;
    const group = groups.get(key) ?? { key, name: resource.kind === 'page' ? pageName(resource.slot) : extensionThemeNames[resource.slot], resources: [] };
    group.resources.push(resource);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function extensionAppearanceActive(project: Project, installed: InstalledExtension, resource: ExtensionAppearanceResource): boolean {
  return resource.kind === 'theme' ? resource.previous !== undefined : !!project.extensions?.adoptions.some(adoption =>
    adoption.packageId === installed.id && adoption.resourceId === resource.id && adoption.schemeId === (project.ui.activeInstanceId ?? 'base'));
}

export function extensionAppearanceSelection(project: Project, installed: InstalledExtension): string[] {
  return extensionAppearanceGroups(installed).map(group => (group.resources.find(resource => extensionAppearanceActive(project, installed, resource)) ?? group.resources[0]).id);
}

export function checkedExtensionAppearance(project: Project, installed: InstalledExtension, schemeId: string, resourceIds: readonly string[]): ExtensionAppearanceResource[] {
  if (schemeId !== (project.ui.activeInstanceId ?? 'base')) throw new Error('当前界面方案已切换，请重新预览整套界面的替换范围。');
  if (!resourceIds.length || new Set(resourceIds).size !== resourceIds.length) throw new Error('请为整套界面选择至少一项不重复的内容。');
  const slots = new Set<string>();
  return resourceIds.map(id => {
    const resource = installed.resources.find(item => item.id === id);
    if (!resource || resource.kind !== 'page' && resource.kind !== 'theme') throw new Error('整套替换只能采用此扩展提供的页面和配套主题。');
    const key = `${resource.kind}:${resource.slot}`;
    if (slots.has(key)) throw new Error(`同一位置只能采用一项${resource.kind === 'page' ? pageName(resource.slot) : extensionThemeNames[resource.slot]}，请先选择要使用的版本。`);
    slots.add(key);
    return resource;
  });
}
