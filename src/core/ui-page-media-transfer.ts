import { effectiveUiComponents, inheritanceReaches, localUiComponents, type Project, type UiComponent } from './model';
import { isUiPageMedia, uiPageMediaProblems } from './ui-page-media';

function introducedMediaProblems(previous: readonly UiComponent[], candidate: readonly UiComponent[]): string[] {
  const key = ({ componentId, message }: ReturnType<typeof uiPageMediaProblems>[number]) => `${componentId}\0${message}`;
  const existing = new Set(uiPageMediaProblems(previous).map(key));
  return [...new Set(uiPageMediaProblems(candidate).filter(problem => !existing.has(key(problem))).map(problem => problem.message))];
}

export function uiPageMediaChangeProblems(before: Project['ui'], after: Project['ui'], pageId?: string, scope = before.activeInstanceId ?? 'base', includeHidden = false): string[] {
  if (pageId !== undefined && !pageId.startsWith('ui:')) {
    const components = (ui: Project['ui']) => ui.customPages.find(page => page.id === pageId)?.components ?? [];
    return introducedMediaProblems(components(before), components(after));
  }
  const instances = before.instances ?? [];
  const affected = instances.filter(instance => scope === 'base' || inheritanceReaches(instances, instance.id, scope, item => item.baseUiId));
  const components = (ui: Project['ui'], activeInstanceId?: string) => effectiveUiComponents({ ...ui, activeInstanceId,
    ...(includeHidden ? { instances: ui.instances?.map(instance => ({ ...instance, hiddenComponentIds: undefined })) } : {}),
  }).filter(component => pageId === undefined || 'ui:' + component.page === pageId);
  return [...(scope === 'base' ? introducedMediaProblems(components(before), components(after)) : []),
    ...affected.flatMap(scheme => introducedMediaProblems(components(before, scheme.id), components(after, scheme.id)).map(message => `方案“${scheme.name}”：${message}`))];
}

export function uiPageMediaPlacementProblems(project: Project, pageId: string, incoming: readonly UiComponent[], replaced?: ReadonlySet<string>, includeHidden = false): string[] {
  if (incoming.some(component => component.audioSource?.background)) {
    if (pageId !== project.gameRuntime?.pageId) return ['默认背景音乐源只能放入游戏常驻画布；请先取消默认背景音乐标记。'];
    const retained = project.ui.customPages.find(page => page.id === pageId)?.components.filter(component => !replaced?.has(component.id)) ?? [];
    if ([...retained, ...incoming].filter(component => component.audioSource?.background).length > 1) return ['游戏常驻画布已经有默认背景音乐源。'];
  }
  if (!incoming.some(isUiPageMedia) && !replaced?.size) return [];
  const { ui } = project, active = ui.activeInstanceId;
  const provisional = (components: readonly UiComponent[]) => [...components.filter(component => !replaced?.has(component.id)), ...incoming];
  const next = !pageId.startsWith('ui:') ? { ...ui, customPages: ui.customPages.map(page => page.id === pageId ? { ...page, components: provisional(page.components) } : page) }
    : active ? { ...ui, instances: ui.instances?.map(instance => instance.id === active ? { ...instance, components: provisional(instance.components) } : instance) }
      : { ...ui, components: provisional(localUiComponents(ui)) };
  return [...new Set([...uiPageMediaChangeProblems(ui, next, pageId), ...(includeHidden ? uiPageMediaChangeProblems(ui, next, pageId, active ?? 'base', true) : [])])];
}

export function restoreHiddenUiObject(project: Project, componentId: string): void {
  const { ui } = project, instances = ui.instances ?? [];
  const target = instances.find(instance => instance.id === ui.activeInstanceId);
  if (!target?.hiddenComponentIds?.includes(componentId)) return;
  const hiddenComponentIds = target.hiddenComponentIds.filter(id => id !== componentId);
  const next = { ...ui, instances: instances.map(instance => instance.id === target.id ? { ...instance, hiddenComponentIds } : instance) };
  const problems = uiPageMediaChangeProblems(ui, next);
  if (problems.length) throw new Error(`不能恢复显示：${problems.join('；')}`);
  target.hiddenComponentIds = hiddenComponentIds;
}
