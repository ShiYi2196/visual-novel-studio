import { effectiveUiComponents, effectiveUiTheme, type Diagnostic, type Project, type StageViewport, type UiComponent, type UiTheme } from './model';
import { resolveUiControllerPage, uiControllerRouteBase, uiControllerRouteGuards } from './ui-controller-routes';
import { componentName, uiPageNames } from './ui-names';
import { sameProjectValue } from './project-history';
import { uiControllerPageOutput } from './ui-controller-page-ports';
import { isUiStageDisplayActive } from './ui-stage-display';
import { hasUiBehaviorRoutes } from './ui-behavior-routes';
import { projectGraphs } from './project-resources';
import { blueprintUiPropertyDefinition } from './blueprint-ui-property-batch';
import { withUiIndependentInput } from './ui-object-projection';

export const fullControllerStage: StageViewport = { x: 0, y: 0, width: 1, height: 1, fit: 'contain' };

function needsProjection(component: UiComponent): boolean {
  return !!component.controller || !!component.stageDisplay && !isUiStageDisplayActive(component) || !!component.objectId && (component.kind === 'preference' || component.kind === 'preferenceChoice') && !component.preference && !component.parameterId && !uiControllerPageOutput(component);
}

function withoutController(component: UiComponent): UiComponent {
  if (!component.controller) return component;
  const { controller: _controller, ...playback } = component;
  return playback;
}

function stateWriteTargets(project: Project) {
  const targets = new Set<string>();
  let anyTarget = false;
  for (const graph of projectGraphs(project)) {
    const dynamic = new Set(graph.links.filter(link => link.toPinId === 'componentId').map(link => link.toNodeId));
    for (const node of graph.nodes) {
      if (node.type !== 'setUiProperty' && node.type !== 'resetUiProperty') continue;
      const writes = node.type === 'resetUiProperty' ? [node.properties.property ?? 'visible'] : blueprintUiPropertyDefinition(node).rows?.map(row => row.property);
      if (!writes?.some(property => property === 'active' || property === 'visible')) continue;
      if (dynamic.has(node.id)) { anyTarget = true; break; }
      const target = node.properties.componentId ?? node.pins.find(pin => pin.id === 'componentId')?.defaultValue;
      if (typeof target === 'string') targets.add(target);
    }
    if (anyTarget) break;
  }
  return (id: string) => anyTarget || targets.has(id);
}

export function resolveUiControllerProject(project: Project): { project: Project; diagnostics: Diagnostic[] } {
  const { ui } = project, diagnostics: Diagnostic[] = [];
  let stateTarget: ReturnType<typeof stateWriteTargets> | undefined;
  const independentInput = (component: UiComponent) => !!component.objectId && component.kind === 'button' && (stateTarget ??= stateWriteTargets(project))(component.id);
  const needsPageProjection = (components: readonly UiComponent[]) => components.some(component => needsProjection(component) || independentInput(component)) || hasUiBehaviorRoutes(project, components);
  if (!needsPageProjection(ui.components) && !ui.instances?.some(instance => needsPageProjection(instance.components)) && !ui.customPages?.some(page => needsPageProjection(page.components))) return { project, diagnostics };

  function projectPage(components: UiComponent[], instanceId?: string, customPageId?: string) {
    if (!needsPageProjection(components)) return { components, stageObjectId: undefined };
    const routePage = resolveUiControllerPage(project, components, customPageId ?? 'ui:' + components[0].page, { deferActive: true });
    for (const problem of routePage.problems) {
      const owner = components.find(component => component.id === problem.ownerId)!;
      const pageName = customPageId ? ui.customPages.find(page => page.id === customPageId)?.name : uiPageNames[owner.page];
      const schemeName = instanceId && ui.instances?.find(instance => instance.id === instanceId)?.name;
      const location = problem.behavior ? ` · 组件字段 ${problem.behavior.pinId}` : problem.routeIndex === undefined ? '' : ` · 第 ${problem.routeIndex + 1} 条联动`;
      diagnostics.push({ severity: 'error', code: 'ui.controller.route', message: `${schemeName ? schemeName + ' / ' : ''}${pageName} · ${componentName(owner)}${location}：${problem.message}`,
        ui: { page: owner.page, componentId: owner.id, instanceId, customPageId }, help: problem.behavior ? '在对象的自定义组件实例中修复该字段，或将其留空。' : owner.controller ? '定位页面控制器，然后更换目标、调整联动或解除这条联动。' : '定位演出显示组件，将它移到有效的空对象上，并放在重复列表之外。' });
    }
    return { components: routePage.components.map(component => {
      const playback = withoutController(component);
      return independentInput(playback) ? withUiIndependentInput(playback) : playback;
    }), stageObjectId: routePage.stageObjectId };
  }

  function scheme(instanceId?: string) {
    const theme = { ...ui, activeInstanceId: instanceId };
    const components = instanceId ? effectiveUiComponents(theme) : ui.components;
    const groups = new Map<UiComponent['page'], UiComponent[]>();
    for (const component of components) {
      const page = groups.get(component.page);
      if (page) page.push(component); else groups.set(component.page, [component]);
    }
    const projected = new Map<UiComponent, UiComponent>();
    let stage = effectiveUiTheme(theme).pages?.say?.stageViewport;
    for (const page of groups.values()) {
      const resolved = projectPage(page, instanceId);
      if (resolved.stageObjectId) stage = { ...(stage ?? fullControllerStage), objectId: resolved.stageObjectId };
      page.forEach((original, index) => projected.set(original, resolved.components[index]));
    }
    const ordered = components.map(component => projected.get(component)!);
    return { ordered, byId: new Map(ordered.map(component => [component.id, component])), stage };
  }

  const base = scheme(), schemes = new Map(ui.instances?.map(instance => [instance.id, scheme(instance.id)]));
  function stageOverride(pages: UiTheme['pages'], stage: StageViewport | null | undefined) {
    return { ...pages, say: { ...pages?.say, stageViewport: stage ?? null } };
  }
  const pages = sameProjectValue(ui.pages?.say?.stageViewport, base.stage) ? ui.pages : stageOverride(ui.pages, base.stage);
  const instances = ui.instances?.map(instance => {
    const current = schemes.get(instance.id)!, parent = instance.baseUiId && schemes.get(instance.baseUiId) || base;
    const local = instance.components.map(component => current.byId.get(component.id) ?? withoutController(component));
    const localIds = new Set(local.map(component => component.id));
    for (const component of current.ordered) {
      const inherited = parent.byId.get(component.id);
      if (localIds.has(component.id)) continue;
      const guards = uiControllerRouteGuards(component), inheritedGuards = uiControllerRouteGuards(inherited);
      if (isUiStageDisplayActive(component) !== isUiStageDisplayActive(inherited) || !sameProjectValue(component, inherited)
        || !sameProjectValue(guards, inheritedGuards) || guards.length && inherited && !sameProjectValue(uiControllerRouteBase(component), uiControllerRouteBase(inherited))) local.push(component);
    }
    const inheritedStage = instance.pages?.say?.stageViewport !== undefined ? instance.pages.say.stageViewport : parent.stage;
    return { ...instance, components: local, pages: sameProjectValue(inheritedStage, current.stage) ? instance.pages : stageOverride(instance.pages, current.stage) };
  });
  const customPages = ui.customPages.map(page => {
    const { components } = projectPage(page.components, undefined, page.id);
    return components === page.components ? page : { ...page, components };
  });
  return { project: { ...project, ui: { ...ui, components: base.ordered, pages, instances, customPages } }, diagnostics };
}

export function projectUiControllersForPlayback(project: Project): Project { return resolveUiControllerProject(project).project; }
