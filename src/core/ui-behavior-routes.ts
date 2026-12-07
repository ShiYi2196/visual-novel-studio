import type { BlueprintGraph, Project, UiComponent } from './model';
import { projectGraphs } from './project-resources';
import { uiControllerRouteSchema, type UiControllerRoute } from './ui-controller-schema';
import { uiBehaviorDefinitionProblem, uiBehaviorTargetMatches } from './ui-behavior-definition';
import { componentNames, uiStageDisplayName } from './ui-names';

export interface UiBehaviorRouteLocation { behaviorId: string; pinId: string }
export type UiBehaviorRoute = UiBehaviorRouteLocation & { route: UiControllerRoute };
export type UiBehaviorRouteProblem = UiBehaviorRouteLocation & { message: string };

const projectedRoutes = Symbol('projectedRoutes');
type ProjectedOwner = UiComponent & { [projectedRoutes]?: true };

export function areUiRoutesProjected(owner: UiComponent) {
  return (owner as ProjectedOwner)[projectedRoutes] === true;
}

export function withUiRoutesProjected(owner: UiComponent): UiComponent {
  const projected: ProjectedOwner = { ...owner, [projectedRoutes]: true };
  return projected;
}

export function hasUiBehaviorRoutes(project: Project, components: readonly UiComponent[]) {
  const graphIds = new Set<string>();
  for (const component of components) if (!areUiRoutesProjected(component)) {
    for (const behavior of component.scriptBehaviors ?? []) if (behavior.definition) graphIds.add(behavior.graphId);
  }
  return graphIds.size > 0 && projectGraphs(project).some(graph => graphIds.has(graph.id) && !graph.actionModule && !!Object.keys(graph.componentDefinition?.routes ?? {}).length);
}

export function collectUiBehaviorRoutes(graphs: ReadonlyMap<string, BlueprintGraph>, owner: UiComponent, targets: ReadonlyMap<string, UiComponent>) {
  const routes: UiBehaviorRoute[] = [], problems: UiBehaviorRouteProblem[] = [];
  if (areUiRoutesProjected(owner)) return { routes, problems };
  const counts = new Map<string, number>();
  for (const behavior of owner.scriptBehaviors ?? []) counts.set(behavior.id, (counts.get(behavior.id) ?? 0) + 1);
  for (const behavior of owner.scriptBehaviors ?? []) {
    if (!behavior.definition) continue;
    const graph = graphs.get(behavior.graphId);
    if (!graph || graph.actionModule || !graph.componentDefinition?.routes) continue;
    const { routes: definitions, targets: kinds } = graph.componentDefinition;
    const invalid = (counts.get(behavior.id) ?? 0) > 1 ? '同一对象上的组件实例标识重复，未应用联动。' : uiBehaviorDefinitionProblem(graph);
    for (const [pinId, source] of Object.entries(definitions)) {
      const where = { behaviorId: behavior.id, pinId };
      if (invalid) { problems.push({ ...where, message: invalid }); continue; }
      const pin = graph.exposedInputs.find(pin => pin.id === pinId)!;
      const input = behavior.inputs[pinId];
      if (!input) {
        if (pin.required && behavior.enabled !== false && graph.componentDefinition.version === 2) problems.push({ ...where, message: `请选择“${pin.name}”的同页目标。` });
        continue;
      }
      if (input.source !== 'component') {
        problems.push({ ...where, message: `“${pin.name}”只能连接当前页面的具体组件。` });
        continue;
      }
      const target = targets.get(input.componentId), kind = kinds?.[pinId];
      if (target?.page === owner.page && kind && !uiBehaviorTargetMatches(target, kind)) {
        problems.push({ ...where, message: `“${pin.name}”需要${kind === 'stageDisplay' ? uiStageDisplayName : componentNames[kind]}组件；请选择具备相应功能的目标。` });
        continue;
      }
      const checked = uiControllerRouteSchema.safeParse({ ...source, targetId: input.componentId });
      if (!checked.success) problems.push({ ...where, message: `“${pin.name}”的声明式联动无效。` });
      else routes.push({ ...where, route: checked.data });
    }
  }
  return { routes, problems };
}
