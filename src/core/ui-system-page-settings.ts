import type { Project } from './model';
import { requireProjectFormat, systemPagesProjectFormat } from './project-format';
import { builtinUiPages, type BuiltinUiPage } from './ui-page-catalog';
import { pageSupportsSystemRole } from './ui-system-presenters';

export const systemPageRoles = Object.keys(builtinUiPages) as BuiltinUiPage[];

export function systemPageAssignmentProblem(project: Project, role: BuiltinUiPage, pageId: string): string | undefined {
  const page = project.ui.customPages.find(item => item.id === pageId);
  if (!page) return `「${builtinUiPages[role].name}」指定的界面已不存在，请在全局界面设置中重新选择。`;
  if (!pageSupportsSystemRole(project, pageId, role)) return `「${page.name}」没有启用「${builtinUiPages[role].name}」的呈现组件，请调整组件或恢复内置界面。`;
}

export function assignSystemPage(project: Project, role: BuiltinUiPage, pageId?: string): void {
  if (!Object.hasOwn(builtinUiPages, role)) throw new Error('系统页面用途不存在。');
  if (pageId && pageId !== 'ui:' + role) {
    const problem = systemPageAssignmentProblem(project, role, pageId);
    if (problem) throw new Error(problem);
    if (project.ui.systemPageDefaults?.[role] === pageId) return;
    (project.ui.systemPageDefaults ??= {})[role] = pageId;
    requireProjectFormat(project, systemPagesProjectFormat);
  } else if (project.ui.systemPageDefaults?.[role]) {
    delete project.ui.systemPageDefaults[role];
    if (!Object.keys(project.ui.systemPageDefaults).length) delete project.ui.systemPageDefaults;
  }
}

export function assignedSystemRoles(project: Project, pageId: string): BuiltinUiPage[] {
  return systemPageRoles.filter(role => project.ui.systemPageDefaults?.[role] === pageId);
}
