import type { BlueprintGraph } from './model';
import { blueprintMeasuredNodeSize } from './blueprint-node-layout';
import { cloneData } from './project-mutation';
import { positionUiBehaviorRouteNodes, synchronizeRouteNodes } from './ui-behavior-route-data';

export { needsUiBehaviorRouteProjection, parseUiComponentRouteProperty, serializeUiComponentRoute, syncUiBehaviorRoutesFromGraph,
  uiComponentRouteNodeProblems, uiComponentRouteNodeType, uiComponentRouteSummary, uiComponentRouteTargetPin } from './ui-behavior-route-data';

export function syncUiBehaviorGraphFromRoutes(graph: BlueprintGraph): void {
  synchronizeRouteNodes(graph, node => blueprintMeasuredNodeSize(node, {}));
}

export function materializeUiBehaviorRouteNodesInPlace(graph: BlueprintGraph): void {
  positionUiBehaviorRouteNodes(graph);
  syncUiBehaviorGraphFromRoutes(graph);
}

export function materializeUiBehaviorRouteNodes(graph: BlueprintGraph): BlueprintGraph {
  const result = cloneData(graph);
  materializeUiBehaviorRouteNodesInPlace(result);
  return result;
}
