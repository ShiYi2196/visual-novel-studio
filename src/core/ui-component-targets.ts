import type { Project, UiComponent } from './model';
import { uiControllerPageInputs } from './ui-controller-page-ports';
import { resolveUiControllerPage } from './ui-controller-routes';
import { hasUiBehaviorRoutes } from './ui-behavior-routes';
import { componentName, uiInstalledComponentType } from './ui-names';
import { uiProperties, uiPropertyApplies } from './ui-properties';
import { uiRepeatRow } from './ui-repeat';

export function uiComponentTargetLabels(components: readonly UiComponent[], options: { scopeLabel?: (component: UiComponent) => string; showKind?: boolean } = {}) {
  const objects = new Map(components.map(component => [component.id, component]));
  const counts = new Map<string, number>();
  const groups = new Map<string, { component: UiComponent; label: string; key: string; ordinal: number }[]>();
  for (const component of components) {
    const owner = objects.get(component.objectId ?? component.parentId ?? '');
    const kind = component.objectRoot ? '布局对象' : uiInstalledComponentType(component);
    const name = component.objectId && !component.name && !component.text && component.kind === 'button' ? kind : componentName(component);
    const scope = [options.scopeLabel?.(component), owner && componentName(owner)];
    const label = [...scope, options.showKind === false || name === kind ? name : `${name}（${kind}）`].filter(Boolean).join(' / ');
    const key = label;
    const ordinal = (counts.get(key) ?? 0) + 1;
    counts.set(key, ordinal);
    const groupId = component.objectId && owner ? owner.id : component.id;
    const group = groups.get(groupId) ?? [];
    group.push({ component, label, key, ordinal }); groups.set(groupId, group);
  }
  return [...groups.values()].flat().map(({ component, label, key, ordinal }) => ({ component, label: (counts.get(key) ?? 0) > 1 ? `${label} #${ordinal}` : label }));
}

export function uiScriptTextTargetIds(project: Project, peers: readonly UiComponent[], pageId: string): ReadonlySet<string> {
  const routed = peers.some(component => component.controller) || hasUiBehaviorRoutes(project, peers) ? resolveUiControllerPage(project, peers, pageId) : undefined;
  const resolved = routed?.components ?? peers;
  const routedText = new Set(routed?.behaviorRoutes?.flatMap(({ route }) => route.kind === 'text' ? [route.targetId] : []));
  const hasRepeat = resolved.some(component => component.repeat);
  return new Set(resolved.filter(component => uiProperties.text.writable && uiPropertyApplies(component, 'text', project) &&
    !(component.kind === 'button' && component.skin?.hideText) && (!hasRepeat || !uiRepeatRow(resolved, component)) &&
    component.propertyControls?.text?.mode !== 'follow' && !uiControllerPageInputs(component)?.text && !routedText.has(component.id)).map(component => component.id));
}
