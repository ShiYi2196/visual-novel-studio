import type { Project, UiPageInterface } from './model';
import { dataDialogInterface, dataDialogPageProblem } from './ui-confirmation';
import { uiClickDialogPageOptions } from './ui-click-steps';
import { uiPageCallableSchema } from './ui-interaction-stack-schema';
import { pageCallableProjectFormat, requireProjectFormat } from './project-format';

export function uiCallablePageOptions(project: Project, callerPageId?: string) {
  return uiClickDialogPageOptions(project).filter(page => page.id !== callerPageId).map(page => {
    const definition = dataDialogInterface(project, page.id);
    const owners = project.extensions?.installed.filter(extension => extension.resources.some(resource =>
      resource.kind === 'gamePage' && resource.projectId === page.id
      || resource.kind === 'page' && project.extensions?.adoptions.some(adoption => adoption.packageId === extension.id && adoption.resourceId === resource.id && 'ui:' + adoption.slot === page.id))) ?? [];
    return { ...page, category: definition.callable?.category ?? '界面弹窗',
      description: definition.callable?.description || '打开界面，等待返回结果后继续。',
      group: owners.length ? 'extension' as const : 'local' as const,
      detail: owners.length ? owners.map(owner => owner.name).join(' · ') : '本项目 · 界面蓝图' };
  });
}

export function changeUiPageCallable(project: Project, pageId: string, value: NonNullable<UiPageInterface['callable']>) {
  const problem = dataDialogPageProblem(project, pageId);
  if (problem) throw new Error(problem);
  if (project.extensions?.adoptions.some(adoption => 'ui:' + adoption.slot === pageId)) throw new Error('此页面仍关联扩展原件，请先保留内容并解除关联，再修改调用信息。');
  const callable = uiPageCallableSchema.parse({ category: value.category?.trim() || undefined, description: value.description?.trim() || undefined });
  const definition = { ...dataDialogInterface(project, pageId) };
  if (callable.category || callable.description) definition.callable = callable;
  else delete definition.callable;
  (project.ui.pageInterfaces ??= {})[pageId] = definition;
  if (definition.callable) requireProjectFormat(project, pageCallableProjectFormat);
}
