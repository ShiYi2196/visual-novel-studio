import type { Project, UiComponent } from './model';
import { projectGraphs } from './project-resources';
import { collectUiBehaviorRoutes, type UiBehaviorRouteLocation } from './ui-behavior-routes';
import { resolveUiControllerPage, type UiControllerPage } from './ui-controller-routes';
import type { UiControllerRoute } from './ui-controller-schema';

export interface UiAuthorRouteLink { owner: UiComponent; target: UiComponent; route: UiControllerRoute; behavior?: UiBehaviorRouteLocation }

export function indexUiAuthorRoutes(project: Project, peers: readonly UiComponent[], pageId?: string, projection?: UiControllerPage) {
  const byTarget = new Map<string, UiAuthorRouteLink[]>();
  const owners = peers.filter(peer => peer.controller?.routes.length || peer.scriptBehaviors?.some(instance => instance.definition));
  if (!owners.length) return byTarget;
  const { problems } = projection ?? resolveUiControllerPage(project, peers, pageId);
  const blocked = new Set(problems.map(problem => problem.behavior ? `behavior/${problem.ownerId}/${problem.behavior.behaviorId}/${problem.behavior.pinId}` : `controller/${problem.ownerId}/${problem.routeIndex ?? '*'}`));
  const byId = new Map(peers.map(peer => [peer.id, peer]));
  const graphs = owners.some(owner => owner.scriptBehaviors?.some(instance => instance.definition)) ? new Map(projectGraphs(project).map(graph => [graph.id, graph])) : undefined;
  const add = (owner: UiComponent, route: UiControllerRoute, behavior?: UiBehaviorRouteLocation) => {
    const target = byId.get(route.targetId);
    if (!target) return;
    const link = { owner, target, route, behavior };
    const group = byTarget.get(target.id);
    if (group) group.push(link); else byTarget.set(target.id, [link]);
  };
  for (const owner of owners) {
    if (owner.controller && !blocked.has(`controller/${owner.id}/*`)) owner.controller.routes.forEach((route, index) => {
      if (!blocked.has(`controller/${owner.id}/${index}`)) add(owner, route);
    });
    if (graphs && owner.scriptBehaviors?.length) for (const { route, ...behavior } of collectUiBehaviorRoutes(graphs, owner, byId).routes) {
      if (!blocked.has(`behavior/${owner.id}/${behavior.behaviorId}/${behavior.pinId}`)) add(owner, route, behavior);
    }
  }
  return byTarget;
}
