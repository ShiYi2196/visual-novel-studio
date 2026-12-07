import { effectiveUiComponents, inheritanceReaches, type Project, type UiComponent } from './model';
import { resolveUiControllerPage } from './ui-controller-routes';
import { componentName } from './ui-names';
import { hasUiBehaviorRoutes } from './ui-behavior-routes';
import { projectGraphs } from './project-resources';

export function uiStageDisplayTransferProblems(project: Project, pageId: string, next: readonly UiComponent[], previous: readonly UiComponent[] = []): string[] {
  const problems = (components: readonly UiComponent[]) => {
    const hasMounted = hasUiBehaviorRoutes(project, components);
    if (!hasMounted && !components.some(component => component.stageDisplay || component.controller?.routes.some(route => route.kind === 'stageDisplay'))) return [];
    const byId = new Map(components.map(component => [component.id, component]));
    const graphs = hasMounted ? new Map(projectGraphs(project).map(graph => [graph.id, graph])) : undefined;
    return resolveUiControllerPage(project, components, pageId).problems.flatMap(problem => {
      const owner = byId.get(problem.ownerId);
      if (!owner) return [];
      const routes = owner.controller?.routes ?? [];
      const attachment = problem.behavior;
      const related = attachment && graphs ? owner.scriptBehaviors?.some(behavior => {
        if (!behavior.definition || behavior.id !== attachment.behaviorId) return false;
        const kind = graphs.get(behavior.graphId)?.componentDefinition?.routes?.[attachment.pinId]?.kind;
        return kind === 'stageDisplay' || kind === 'stage';
      })
          : owner.stageDisplay?.source === 'story' || (problem.routeIndex === undefined ? owner.stageDisplay || routes.some(route => route.kind === 'stageDisplay') : routes[problem.routeIndex]?.kind === 'stageDisplay');
      return related ? [{ id: problem.ownerId, index: problem.routeIndex, behavior: attachment, message: problem.message, owner }] : [];
    });
  };
  const key = (problem: ReturnType<typeof problems>[number]) => JSON.stringify([problem.id, problem.index, problem.behavior, problem.message]);
  const existing = new Set(problems(previous).map(key));
  return problems(next).filter(problem => !existing.has(key(problem))).map(problem => `“${componentName(problem.owner)}”：${problem.message}`);
}

export function uiStageDisplayPlacementProblems(project: Project, pageId: string, incoming: readonly UiComponent[], replaced?: ReadonlySet<string>): string[] {
  if (!hasUiBehaviorRoutes(project, incoming) && !incoming.some(component => component.stageDisplay || component.controller?.routes.some(route => route.kind === 'stageDisplay' || route.kind === 'stage'))) return [];
  const provisional = (components: readonly UiComponent[]) => [...components.filter(component => !replaced?.has(component.id)), ...incoming];
  if (!pageId.startsWith('ui:')) {
    const peers = project.ui.customPages.find(page => page.id === pageId)?.components ?? [];
    return uiStageDisplayTransferProblems(project, pageId, provisional(peers), peers);
  }
  const { ui } = project, active = ui.activeInstanceId, instances = ui.instances ?? [];
  const next = active ? { ...ui, instances: instances.map(instance => instance.id === active ? { ...instance, components: provisional(instance.components) } : instance) }
    : { ...ui, components: provisional(ui.components) };
  const affected = instances.filter(instance => !active || inheritanceReaches(instances, instance.id, active, item => item.baseUiId));
  return [...(!active ? [undefined] : []), ...affected].flatMap(instance => {
    const peers = (theme: Project['ui']) => effectiveUiComponents({ ...theme, activeInstanceId: instance?.id }).filter(component => component.page === pageId.slice(3));
    return uiStageDisplayTransferProblems(project, pageId, peers(next), peers(ui)).map(problem => instance ? `方案“${instance.name}”${problem}` : problem);
  });
}
