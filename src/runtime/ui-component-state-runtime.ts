import { allUiComponents, declaredUiComponents, type Project } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { createUiComponentStateIndex, uiComponentStateParentId } from '../core/ui-component-state';
import { uiControllerRouteBase, uiControllerRouteGuards } from '../core/ui-controller-routes';
import { pythonBlockLiteral } from './literals';

export function createUiComponentStateRuntime(project: Project): string {
  const components = declaredUiComponents(project);
  const parents = new Map(components.map(component => [component.id, uiComponentStateParentId(component)]));
  const valid = createUiComponentStateIndex(components).resolve({ active: () => true, visible: () => true });
  const lineages = Object.fromEntries(components.map(component => {
    const chain = new Set<string>();
    let identity: string | undefined = valid.get(component.id)?.active ? component.id : undefined;
    while (identity && parents.has(identity) && !chain.has(identity)) {
      chain.add(identity);
      identity = parents.get(identity);
    }
    return [component.id, [...chain]];
  }));
  const events = new Set(['eventClick', 'eventButton', 'eventImage', 'eventVideo', 'eventSpine', 'eventValueChanged', 'eventTextCommitted']);
  const sources = Object.fromEntries(projectGraphs(project).flatMap(graph => {
    const entries = graph.nodes.flatMap(node => events.has(node.type) && typeof node.properties.componentId === 'string' ? [[node.id, node.properties.componentId]] : []);
    return entries.length ? [[graph.id, Object.fromEntries(entries)]] : [];
  }));
  const watched = allUiComponents(project).filter(component => component.propertyControls?.active).map(component => component.id);
  const routes = Object.fromEntries(components.flatMap(component => {
    const guards = uiControllerRouteGuards(component);
    if (!guards.length) return [];
    return [[component.id, Object.fromEntries(guards.map(({ ownerId, route, displaced }) => {
      const property = 'property' in route ? route.property === 'asset' ? component.kind === 'video' ? 'video' : 'image' : route.property : undefined;
      return [displaced ? 'displacedText' : property ? route.kind + ':' + property : route.kind, [ownerId, route.targetId]];
    }))]];
  }));
  const textRoutes = Object.fromEntries(components.filter(component => uiControllerRouteGuards(component).some(guard => guard.route.kind === 'text')).map(component => {
    const direct = uiControllerRouteGuards(component).find(guard => guard.route.kind === 'text' && !guard.displaced);
    return [component.id, [uiControllerRouteBase(component).binding ?? null, direct?.route.kind === 'text' ? direct.route.binding : null]];
  }));
  const dependentInputs = new Map<string, Set<string>>();
  const routedBlueprints: Record<string, [string, string]> = {};
  for (const component of components) for (const guard of uiControllerRouteGuards(component)) {
    const base = uiControllerRouteBase(component), route = guard.route;
    if (route.kind === 'action' && route.action === 'blueprint' && route.blueprintId && !(base.action === 'blueprint' && base.blueprintId === route.blueprintId)) {
      routedBlueprints[component.id] = [route.blueprintId, guard.ownerId];
    }
    if (!['input', 'preference', 'pageOutput', 'action', 'view'].includes(guard.route.kind)) continue;
    const group = dependentInputs.get(guard.ownerId) ?? new Set<string>();
    group.add(component.id);
    dependentInputs.set(guard.ownerId, group);
  }
  return `    vn_ui_component_lineages = ${pythonBlockLiteral(lineages, 1)}
    vn_ui_component_event_sources = ${pythonBlockLiteral(sources, 1)}
    vn_ui_component_watched = frozenset(${pythonBlockLiteral(watched, 1)})
    vn_ui_route_guards = ${pythonBlockLiteral(routes, 1)}
    vn_ui_route_text_bindings = ${pythonBlockLiteral(textRoutes, 1)}
    vn_ui_route_dependent_inputs = ${pythonBlockLiteral(Object.fromEntries([...dependentInputs].map(([owner, targets]) => [owner, [...targets]])), 1)}
    vn_ui_route_button_blueprints = ${pythonBlockLiteral(routedBlueprints, 1)}

    def vn_ui_component_active(component_id, get=None):
        get = get or vn_ui_get
        chain = vn_ui_component_lineages.get(component_id)
        return bool(chain) and all(get(identity, "active") for identity in chain)

    vn_ui_active = vn_ui_component_active

    def vn_ui_route_owner(component_id, kind, property=None):
        slots = vn_ui_route_guards.get(component_id)
        guard = slots.get(kind if property is None else kind + ":" + property) if slots else None
        return guard[0] if guard else None

    def vn_ui_route_active(component_id, kind, property=None, get=None):
        slots = vn_ui_route_guards.get(component_id)
        guard = slots.get(kind if property is None else kind + ":" + property) if slots else None
        return not guard or vn_ui_component_active(guard[0], get) and vn_ui_component_active(guard[1], get)

    def vn_ui_route_text(component_id):
        bindings = vn_ui_route_text_bindings.get(component_id)
        if bindings is None: return vn_ui_text_bindings.get(component_id)
        if vn_ui_route_owner(component_id, "displacedText") and vn_ui_route_active(component_id, "displacedText"): return None
        return bindings[1] if bindings[1] and vn_ui_route_active(component_id, "text") else bindings[0]

    def vn_ui_component_visual(component_id, get=None):
        get = get or vn_ui_get
        chain = vn_ui_component_lineages.get(component_id)
        return bool(chain) and all(get(identity, "active") and ("visible" not in vn_ui_allowed_properties[identity] or get(identity, "visible")) for identity in chain)

    def vn_ui_component_bind_task(task, *component_ids):
        if task is None or not any(component_ids): return task
        leases = dict(task.get("componentLeases", ()))
        for component_id in component_ids:
            if component_id is None: continue
            for identity in vn_ui_component_lineages.get(component_id) or (component_id,):
                if identity not in leases: leases[identity] = vn_ui_component_epochs.get(identity, 0)
        return dict(task, componentLeases=tuple(leases.items()))

    def vn_ui_component_task_alive(task, get=None):
        if task is None: return True
        leases = task.get("componentLeases")
        if leases is None:
            legacy = (task.get("componentInstance") or (task.get("buttonId"),))[0]
            leases = ((identity, 0) for identity in vn_ui_component_lineages.get(legacy) or (legacy,)) if legacy else ()
        if get is None and task.get("page") and "vn_ui_value_stack" in globals():
            get = vn_ui_value_stack_explicit_get(vn_ui_interface_key(task))
        get = get or vn_ui_get
        for identity, epoch in leases:
            if not vn_ui_component_lineages.get(identity) or vn_ui_component_epochs.get(identity, 0) != epoch or not get(identity, "active"):
                return False
        return True

    def vn_ui_component_event_task(task, graph_id, event_id, button_id=None):
        source = vn_ui_component_event_sources.get(graph_id, {}).get(event_id)
        route = vn_ui_route_button_blueprints.get(button_id)
        return vn_ui_component_bind_task(task, source, button_id, route[1] if route and route[0] == graph_id and not event_id else None)

    def vn_ui_component_descendants(component_id):
        return {identity for identity, chain in vn_ui_component_lineages.items() if component_id in chain}

    def vn_ui_component_state_change(component_id):
        if component_id in vn_ui_component_watched: vn_ui_component_observed[component_id] = bool(vn_ui_get(component_id, "active"))
        vn_ui_component_epochs[component_id] = vn_ui_component_epochs.get(component_id, 0) + 1
${project.gameRuntime?.pageId ? '        vn_game_ui_root_activity_changed(component_id)\n' : ''}        affected = vn_ui_component_descendants(component_id)
        inactive = {identity for identity in affected if not vn_ui_component_active(identity)}
        if inactive:
            vn_ui_cancel_pointer(inactive | {target for owner in inactive for target in vn_ui_route_dependent_inputs.get(owner, ())})
            for key, state in list(vn_ui_animations.items()):
                if key[0] in inactive or not vn_bp_task_alive(state.get("task")): vn_ui_animations.pop(key, None)
            for identity in inactive:
                if identity in vn_ui_images: vn_ui_image_invalidate(identity, recover=True)
                if identity in vn_ui_videos: vn_ui_video_release(identity)
                if identity in vn_spine_components: vn_ui_spine_release(identity)
            vn_bp_async_prune()
            vn_audio_clip_tick()
            vn_ui_feedback_disable(inactive)
        vn_audio_source_prune()
        renpy.retain_after_load()

    def vn_ui_component_observe(after_load=False):
        for identity in vn_ui_component_watched:
            current = bool(vn_ui_get(identity, "active"))
            if identity in vn_ui_component_observed:
                if current != vn_ui_component_observed[identity]: vn_ui_component_state_change(identity)
            elif after_load and not current:
                vn_ui_component_state_change(identity)
            else:
                vn_ui_component_observed[identity] = current

    if vn_ui_component_watched:
        config.interact_callbacks.append(vn_ui_component_observe)
        config.after_load_callbacks.append(lambda: vn_ui_component_observe(after_load=True))
`;
}
