import { makeId, type Project, type UiComponent } from '../../src/core/model';
import { uiControllerSlotSource, type UiControllerRoute } from '../../src/core/ui-controller-schema';
import { syncUiBehaviorGraphFromRoutes } from '../../src/core/ui-behavior-graph';
import { requireProjectFormat, componentV2ProjectFormat } from '../../src/core/project-format';

export function attachRouteComponent(project: Project, owner: UiComponent, routes: readonly UiControllerRoute[], enabled = true) {
  const graphId = makeId('routes'), instanceId = makeId('mount');
  const pins = routes.map((route, index) => ({ id: `target_${index}`, name: `目标 ${index + 1}`, direction: 'input' as const, dataType: 'component' as const, required: true }));
  const graph: Project['blueprints'][number] = {
    id: graphId, name: '页面数据连接', kind: 'function', nodes: [], links: [], exposedInputs: pins, exposedOutputs: [],
    componentDefinition: { version: 2, fields: Object.fromEntries(pins.map(pin => [pin.id, { type: 'component' as const }])), routes: Object.fromEntries(routes.map((route, index) => [pins[index].id, uiControllerSlotSource(route)])) },
  };
  syncUiBehaviorGraphFromRoutes(graph);
  project.blueprints.push(graph);
  (owner.scriptBehaviors ??= []).push({ id: instanceId, graphId, version: 2, definition: true, event: 'show', ...(enabled ? {} : { enabled: false }), inputs: Object.fromEntries(routes.map((route, index) => [pins[index].id, { source: 'component' as const, componentId: route.targetId }])) });
  requireProjectFormat(project, componentV2ProjectFormat);
  return instanceId;
}
