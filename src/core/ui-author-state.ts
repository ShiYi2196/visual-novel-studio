import { effectiveUiTheme, type Project, type UiComponent } from './model';
import { uiComponentStateParentId } from './ui-component-state';
import { componentName } from './ui-names';
import { uiPropertyControlInitial, uiPropertyControlProblem, uiPropertyControlSourceName } from './ui-property-control';

export const uiAuthorStateProperties = ['active', 'visible'] as const;
export type UiAuthorStateProperty = typeof uiAuthorStateProperties[number];
export const isUiAuthorStateProperty = (property: string): property is UiAuthorStateProperty => property === 'active' || property === 'visible';

export function setUiAuthorState(component: UiComponent, property: UiAuthorStateProperty, value: boolean) {
  if ((component[property] !== false) === value) return false;
  if (value) delete component[property]; else component[property] = false;
  return true;
}

export function resetUiAuthorState(component: UiComponent, property: UiAuthorStateProperty) {
  if (component[property] === undefined) return false;
  delete component[property]; return true;
}

export function uiOffersDisplayState(project: Project, peers: readonly UiComponent[]) {
  const visual = new Set<string>(), parents = new Set<string>(), byId = new Map(peers.map(peer => [peer.id, peer]));
  const viewport = peers.some(peer => peer.page === 'say') ? effectiveUiTheme(project.ui).pages?.say?.stageViewport?.objectId : undefined;
  if (viewport) visual.add(viewport);
  for (const peer of peers) {
    const parentId = uiComponentStateParentId(peer);
    if (parentId) parents.add(parentId);
    if (!peer.pageAudio && !peer.pageSound && (!peer.objectRoot || peer.template || peer.stageDisplay || peer.repeat)) visual.add(peer.id);
    for (const route of peer.controller?.routes ?? []) if (route.kind === 'stage' || route.kind === 'view') visual.add(route.targetId);
  }
  for (const peer of peers) if (peer.objectRoot && !parents.has(peer.id) && !peer.controller && !peer.scriptBehaviors?.length) visual.add(peer.id);
  for (const id of visual) {
    const peer = byId.get(id), parentId = peer && uiComponentStateParentId(peer);
    if (parentId && byId.get(parentId)?.page === peer?.page) visual.add(parentId);
  }
  return (component: UiComponent) => !component.pageAudio && !component.pageSound && visual.has(component.id);
}

export function createUiAuthorActivityReader(project: Project, peers: readonly UiComponent[]) {
  const byId = new Map(peers.map(peer => [peer.id, peer]));
  const nearest = new Map<string, UiComponent | undefined>(), fromParameter = new Set<string>();
  return (component: UiComponent): string | undefined => {
    let paused = nearest.get(component.id);
    if (!nearest.has(component.id)) {
      const path = new Set<string>();
      let current: UiComponent | undefined = component;
      while (current && !path.has(current.id) && current.page === component.page) {
        if (nearest.has(current.id)) { paused = nearest.get(current.id); break; }
        path.add(current.id);
        const control = current.propertyControls?.active;
        const value = control && !uiPropertyControlProblem(project, current, 'active', control) ? uiPropertyControlInitial(project, control) : undefined;
        if ((typeof value === 'boolean' ? value : current.active) === false) {
          if (value === false) fromParameter.add(current.id);
          paused = current; break;
        }
        const parentId = uiComponentStateParentId(current);
        current = parentId ? byId.get(parentId) : undefined;
      }
      for (const id of path) nearest.set(id, paused);
    }
    if (!paused) return;
    if (paused.id !== component.id) return `上级对象「${componentName(paused)}」已停用`;
    return fromParameter.has(paused.id) && paused.propertyControls?.active ? `启用状态来自「${uiPropertyControlSourceName(project, paused.propertyControls.active)}」，当前为停用` : '已停用';
  };
}
