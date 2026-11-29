import { blueprintCallName } from './blueprint-names';
import type { ContentItem } from './content-browser';
import type { InstalledExtension } from './extension-state';
import type { BlueprintGraph } from './model';
import { isTimelineResource } from './project-resources';

export interface PackageGraphPreview { graph: BlueprintGraph; packageName: string; pageNames: string[] }

export function packagePageGraphs(record: InstalledExtension) {
  const graphs = new Map<string, PackageGraphPreview>();
  const definitions = new Map(record.resources.flatMap(resource => resource.kind === 'blueprint' ? [[resource.projectId, resource.baseline] as const] : []));
  const add = (graph: BlueprintGraph, pageName: string) => {
    const existing = graphs.get(graph.id);
    const pageNames = existing?.pageNames ?? [];
    if (!pageNames.includes(pageName)) pageNames.push(pageName);
    graphs.set(graph.id, { graph, packageName: record.name, pageNames });
  };
  for (const resource of record.resources) {
    const pages = resource.kind === 'page' ? [resource.baseline, resource.local] : resource.kind === 'gamePage'
      ? [{ components: resource.baseline.page.components, logic: resource.baseline.logic }] : [];
    for (const page of pages) if (page) {
      for (const component of page.components) for (const behavior of component.scriptBehaviors ?? []) {
        const graph = definitions.get(behavior.graphId);
        if (graph) add(graph, resource.name);
      }
      for (const graph of page.logic?.graphs ?? []) add(graph, resource.name);
    }
  }
  return graphs;
}

export const packageGraphKey = (packageId: string, graphId: string) => `package-graph:${packageId}:${graphId}`;

export function packageGraphContent(packageId: string, { graph, pageNames }: PackageGraphPreview): ContentItem {
  return { key: packageGraphKey(packageId, graph.id), id: graph.id, kind: isTimelineResource(graph) ? 'timeline' : graph.componentDefinition ? 'component' : 'blueprint', name: graph.name,
    detail: `${pageNames.join('、')} · ${graph.nodes.length} 节点 · 只读预览`, callName: blueprintCallName(graph), readOnly: true };
}
