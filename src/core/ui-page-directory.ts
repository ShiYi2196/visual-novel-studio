import type { Project } from './model';
import { managedResourceOrigins, pageAddressOrigins } from './extension-provenance';
import type { BuiltinUiPage } from './ui-page-catalog';
import type { UiPageDescriptor } from './ui-pages';
import { uiPickerPages } from './ui-page-authoring';
import type { UiPageUsage } from './ui-page-usages';

export interface UiPageDirectoryGroup {
  id: string;
  name: string;
  pages: UiPageDescriptor[];
}

export function uiPageDirectory(project: Project, pages: readonly UiPageDescriptor[]): UiPageDirectoryGroup[] {
  const groups = new Map<string, UiPageDirectoryGroup>();
  const customSources = new Map<string, { id: string; name: string }>();
  for (const record of project.extensions?.installed ?? []) for (const resource of record.resources) {
    if (resource.kind === 'gamePage') customSources.set(resource.projectId, managedResourceOrigins(record, resource)[0]);
  }
  for (const credit of project.extensions?.credits ?? []) for (const id of credit.resourceIds) {
    if (!customSources.has(id)) customSources.set(id, credit);
  }
  for (const page of pages) {
    const source = page.template && project.extensions
      ? pageAddressOrigins(project, project.ui.activeInstanceId ?? 'base', page.kind as BuiltinUiPage)[0]
      : customSources.get(page.id);
    const id = source?.id ?? '@local';
    let group = groups.get(id);
    if (!group) {
      group = { id, name: source ? source.name.endsWith('扩展') ? source.name : `${source.name}扩展` : '本机', pages: [] };
      groups.set(id, group);
    }
    group.pages.push(page);
  }
  return [...groups.values()].sort((left, right) => Number(right.id === '@local') - Number(left.id === '@local') || left.name.localeCompare(right.name, 'zh-CN') || left.id.localeCompare(right.id));
}

export function uiPickerDirectory(project: Project, available: UiPageDescriptor[], selectedId: string | undefined, usages: ReadonlyMap<string, readonly UiPageUsage[]>) {
  return uiPageDirectory(project, uiPickerPages(project, selectedId, usages, available));
}

export function searchUiPageDirectory(groups: readonly UiPageDirectoryGroup[], query: string): readonly UiPageDirectoryGroup[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  if (!terms.length) return groups;
  return groups.flatMap(group => {
    const pages = group.pages.filter(page => {
      const text = [group.id, group.name, page.name, page.id, page.disabled ? '已停用' : ''].join(' ').toLocaleLowerCase();
      return terms.every(term => text.includes(term));
    });
    return pages.length ? [{ ...group, pages }] : [];
  });
}
