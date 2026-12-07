import type { BlueprintGraph, Project, StageAction } from './model';
import { blueprintInputValue } from './blueprint';
import { rawSavedBlueprintAction } from './blueprint-authoring';
import { projectGraphs } from './project-resources';
import { expandStageAction, textCommandAction } from './text-script';

function addActionCalls(project: Project, action: StageAction, calls: Set<string>, visitedSheets = new Set<StageAction>()) {
  if (action.kind === 'blueprint') calls.add(action.blueprintId);
  else if (action.kind === 'linePerformance') {
    if (visitedSheets.has(action)) return;
    visitedSheets.add(action);
    for (const cue of action.cues) addActionCalls(project, cue.action, calls, visitedSheets);
  }
  else if (action.kind === 'effect' || action.kind === 'characterFeature') {
    for (const expanded of expandStageAction(project, action)) if (expanded.kind === 'blueprint' || expanded.kind === 'linePerformance') addActionCalls(project, expanded, calls, visitedSheets);
  }
}

function graphCalls(project: Project, graph: BlueprintGraph): Set<string> | undefined {
  const calls = new Set<string>();
  if (graph.script) return undefined;
  for (const node of graph.nodes) {
    if (node.type === 'callFunction' || node.type === 'callMacro' || node.type === 'startTask' || node.type === 'debounce' || node.type === 'waitTask') {
      if (typeof node.properties.graphId === 'string') calls.add(node.properties.graphId);
    } else if (node.type === 'savedAction') {
      const action = rawSavedBlueprintAction(node);
      if (action) addActionCalls(project, action, calls);
    } else if (node.type === 'effect' || node.type === 'sceneAction') {
      const pin = node.type === 'effect' ? 'effectId' : 'command';
      if (graph.links.some(link => link.toNodeId === node.id && link.toPinId === pin)) return undefined;
      const input = blueprintInputValue(node, pin);
      const action = node.type === 'effect'
        ? { kind: 'effect' as const, effectId: String(input) }
        : textCommandAction(project, String(input ?? ''));
      if (action) addActionCalls(project, action, calls);
    }
  }
  return calls;
}

export function createTimelinePlaybackScope(project: Project) {
  let graphs: Map<string, BlueprintGraph> | undefined;
  const direct = new Map<string, Set<string> | undefined>();
  return (source: readonly StageAction[]): ReadonlySet<string> | undefined => {
    const selected = new Set<string>();
    for (const action of source) addActionCalls(project, action, selected);
    if (!selected.size) return selected;
    if (!graphs) {
      graphs = new Map();
      for (const graph of projectGraphs(project)) if (!graphs.has(graph.id)) graphs.set(graph.id, graph);
    }
    for (const id of selected) {
      const graph = graphs.get(id);
      if (!graph) continue;
      if (!direct.has(id)) direct.set(id, graphCalls(project, graph));
      const calls = direct.get(id);
      if (!calls) return undefined;
      for (const child of calls) selected.add(child);
    }
    return selected;
  };
}
