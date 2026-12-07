import type { Project } from './model';
import { builtinUiPages, type BuiltinUiPage } from './ui-page-catalog';
import { uiPages } from './ui-pages';
import { projectReferences } from './project-references';

function containsAddress(value: unknown, addresses: ReadonlySet<string>, field?: string): boolean {
  if (typeof value === 'string') return !!field && ['page', 'pageId', 'uiPageId', 'screen', 'screenName', 'action', 'menuShortcutPage', 'slot'].includes(field) && addresses.has(value);
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, child]) => containsAddress(child, addresses, Array.isArray(value) ? field : key));
}

export function storedUiPagesInUse(project: Project, candidates: readonly BuiltinUiPage[]): ReadonlySet<BuiltinUiPage> {
  const retained = new Set<BuiltinUiPage>();
  const themes = [project.ui, ...(project.ui.instances ?? [])];
  for (const page of candidates) {
    if (themes.some(theme => theme.components?.some(component => component.page === page) || theme.pages?.[page])
      || project.ui.systemPageDefaults?.[page] || project.ui.systemPageNames?.[page]) retained.add(page);
  }
  if (candidates.some(page => !retained.has(page))) for (const reference of projectReferences(project)) {
    if (reference.role === 'use' && reference.kind === 'builtinPage' && candidates.includes(reference.id as BuiltinUiPage)) retained.add(reference.id as BuiltinUiPage);
  }
  for (const page of candidates) {
    if (retained.has(page)) continue;
    const addresses = new Set([page, 'ui:' + page, ...builtinUiPages[page].hosts]);
    const { disabledPages, ...authoredUi } = project.ui;
    if ([authoredUi, project.blueprints, project.timelinePresets, project.nodes, project.gameFlow, project.variables, project.gamePresets, project.extensions, project.gameRuntime].some(source => containsAddress(source, addresses))) retained.add(page);
  }
  return retained;
}

export function retiredUiPagesInUse(project: Project) {
  return storedUiPagesInUse(project, (Object.keys(builtinUiPages) as BuiltinUiPage[]).filter(page => builtinUiPages[page].authoringRetired));
}

export function uiAuthoringPages(project: Project) {
  const optional = (Object.keys(builtinUiPages) as BuiltinUiPage[]).filter(page => builtinUiPages[page].authoringRetired || project.ui.disabledPages?.includes(page));
  const retained = storedUiPagesInUse(project, optional);
  return uiPages(project).filter(page => !page.template || !optional.includes(page.kind as BuiltinUiPage) || retained.has(page.kind as BuiltinUiPage));
}
