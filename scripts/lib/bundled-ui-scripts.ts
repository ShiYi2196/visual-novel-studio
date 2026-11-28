import type { UiScriptBehavior } from '../../src/core/behavior-script-schema';
import { uiPrefabInternalIds, type BlueprintGraph, type Project, type UiComponent, type UiPrefab } from '../../src/core/model';
import { sameProjectValue } from '../../src/core/project-history';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { graphShape, projectIdentities, projectReferences, referenceContext, visitReferences } from '../../src/core/project-references';
import { uiBehaviorDefinitionProblem, uiBehaviorTargetMatches } from '../../src/core/ui-behavior-definition';
import { wayfarerSettingsScripts, type BundledSettingsScript } from './wayfarer-settings';

export interface BundledScriptChanges {
  definitions: Map<string, Pick<BlueprintGraph, 'name' | 'componentDefinition'>>;
  retiredCopies: Map<string, string>;
}

function implementation({ id: _id, name: _name, uiPageId: _page, uiInstanceId: _scheme, componentDefinition: _definition, ...body }: BlueprintGraph) { return body; }

function verifyScript(graph: BlueprintGraph | undefined, script: BundledSettingsScript, scope: string, pageId?: string, schemeId?: string): asserts graph is BlueprintGraph {
  if (!graph || graph.uiPageId !== pageId || graph.uiInstanceId !== schemeId || !sameProjectValue(implementation(graph), implementation(script.graph))) {
    throw new Error(`“${scope}”的脚本不是“${script.graph.id}”的原版实现、公开字段或作用域不同；请将改稿登记为独立组件，不会合并。`);
  }
}

function keepLocalName(names: Map<string, string>, graph: BlueprintGraph, script: BundledSettingsScript) {
  const base = script.graph.name;
  if (graph.name !== base && !(graph.name.startsWith(`${base} `) && /^\d+$/.test(graph.name.slice(base.length + 1)))) names.set(graph.id, graph.name);
}

function migrateMounts(parts: UiComponent[], registered: ReadonlyMap<string, BundledSettingsScript>, names: ReadonlyMap<string, string>, promote: (script: BundledSettingsScript) => void) {
  const byId = new Map(parts.map(part => [part.id, part]));
  for (const part of parts) {
    const legacy = part.scriptBehaviors?.filter(instance => !instance.definition);
    if (!legacy?.length) continue;
    const owner = part.objectRoot ? part : part.objectId && byId.get(part.objectId);
    if (!owner || !owner.objectRoot || owner.page !== part.page) throw new Error(`“${part.id}”没有本页的挂载对象，不能迁移它的行为。`);
    const converted = legacy.map((old): UiScriptBehavior => {
      const script = registered.get(old.graphId);
      if (!script) throw new Error(`旧挂载“${old.id}”的文本函数“${old.graphId}”没有登记来源，不能凭名称合并。`);
      promote(script);
      const inputs = { ...old.inputs };
      for (const [id, input] of Object.entries(inputs)) {
        if (input.source === 'self' && owner !== part) inputs[id] = { source: 'component', componentId: part.id };
        const source = inputs[id], target = source.source === 'component' ? byId.get(source.componentId) : source.source === 'self' ? owner : undefined;
        if (script.targets[id] && (!target || target.page !== owner.page || !uiBehaviorTargetMatches(target, script.targets[id]))) throw new Error(`“${old.id}”的字段“${id}”没有接到本页所需的${script.targets[id]}组件。`);
      }
      const name = old.name ?? names.get(old.graphId);
      return { ...old, graphId: script.graph.id, ...(name ? { name } : {}), definition: true, inputs, ...(old.event !== 'show' && owner !== part ? { sourceId: part.id } : {}) };
    });
    const remaining = part.scriptBehaviors!.filter(instance => instance.definition);
    if (remaining.length) part.scriptBehaviors = remaining; else delete part.scriptBehaviors;
    (owner.scriptBehaviors ??= []).push(...converted);
    if (owner.scriptBehaviors.length > 16 || new Set(owner.scriptBehaviors.map(instance => instance.id)).size !== owner.scriptBehaviors.length) throw new Error(`“${owner.id}”的脚本挂件重复或超过上限。`);
  }
}

function liveScopes(project: Project) {
  return [project.ui.components, ...project.ui.customPages.map(page => page.components), ...(project.ui.instances ?? []).map(instance => instance.components)];
}

function prefabScopes(project: Project) {
  return [...(project.ui.prefabs ?? []), ...(project.ui.prefabInstances ?? []).map(instance => instance.baseline)];
}

export function migrateBundledSettingsScripts(source: Project, catalog = wayfarerSettingsScripts()): BundledScriptChanges {
  const changes: BundledScriptChanges = { definitions: new Map(), retiredCopies: new Map() };
  if (![...liveScopes(source), ...prefabScopes(source).map(prefab => prefab.components)].some(parts => parts.some(part => part.scriptBehaviors?.some(instance => !instance.definition)))) return changes;
  if (source.extensions?.installed.length || source.extensions?.adoptions.length) throw new Error('请在官方发布源迁移设置脚本，不能改写用户扩展历史。');
  const project = { ...source, ui: structuredClone(source.ui), blueprints: structuredClone(source.blueprints), timelinePresets: structuredClone(source.timelinePresets) };
  const scripts = new Map(catalog.map(script => [script.graph.id, script])), global = new Map(project.blueprints.map(graph => [graph.id, graph]));
  const identities = projectIdentities(project), context = referenceContext(identities, project.variables);
  const promoted = new Set<string>(), witnessed = new Set<string>();
  const promote = (script: BundledSettingsScript) => {
    const id = script.graph.id;
    if (promoted.has(id)) return;
    let graph = global.get(id);
    if (!graph) {
      if (!witnessed.has(id)) throw new Error(`“${id}”没有原脚本或已核对的预制体副本，不能凭标识补写源码。`);
      if ([...identities.values()].some(ids => ids.has(id))) throw new Error(`共用脚本标识“${id}”已被其他资源占用。`);
      graph = structuredClone(script.graph); project.blueprints.push(graph); global.set(id, graph);
    } else verifyScript(graph, script, id);
    const definition = { version: 1 as const, targets: { ...script.targets } };
    if (graph.componentDefinition && !sameProjectValue(definition, graph.componentDefinition)) throw new Error(`“${id}”已有其他组件声明，未覆盖。`);
    graph.componentDefinition = definition;
    if (graph.name === script.graph.name) graph.name = script.componentName;
    const problem = uiBehaviorDefinitionProblem(graph);
    if (problem) throw new Error(`“${id}”不能定义为界面组件：${problem}`);
    changes.definitions.set(id, { name: graph.name, componentDefinition: definition }); promoted.add(id);
  };
  const retargetGraph = (graph: BlueprintGraph, copies: ReadonlyMap<string, string>) => visitReferences(graph, graphShape, found => {
    if (found.kind === 'graph' && found.role === 'use') {
      const target = copies.get(found.id);
      if (target) found.replace(target);
    }
  }, context);
  const convertPrefab = (prefab: UiPrefab) => {
    const copies = new Map<string, string>(), mounted = new Map(scripts), names = new Map<string, string>();
    for (const spec of catalog) {
      if (spec.prefabCopy?.prefabId !== prefab.id) continue;
      const id = spec.prefabCopy.graphId, graph = prefab.graphs.find(graph => graph.id === id);
      if (!graph) continue;
      verifyScript(graph, spec, `${prefab.id}/${id}`);
      if (graph.componentDefinition) throw new Error(`“${id}”已经是定义，不能作为旧副本删除。`);
      copies.set(id, spec.graph.id); mounted.set(id, spec); witnessed.add(spec.graph.id); keepLocalName(names, graph, spec); promote(spec);
    }
    const hasMounts = prefab.components.some(part => part.scriptBehaviors?.some(instance => !instance.definition));
    if (hasMounts || copies.size) {
      migrateMounts(prefab.components, mounted, names, promote);
      prefab.graphs = prefab.graphs.filter(graph => !copies.has(graph.id));
      for (const graph of prefab.graphs) retargetGraph(graph, copies);
      prefab.revision++;
    }
    return copies;
  };
  for (const prefab of project.ui.prefabs ?? []) convertPrefab(prefab);
  const liveScripts = new Map(scripts), names = new Map<string, string>();
  for (const instance of project.ui.prefabInstances ?? []) {
    const copies = convertPrefab(instance.baseline);
    for (const [internal, shared] of copies) {
      const local = instance.ids[internal], script = scripts.get(shared)!, localGraph = global.get(local);
      verifyScript(localGraph, script, `${instance.id}/${internal}`, instance.pageId, instance.uiInstanceId ?? 'base');
      if (localGraph.componentDefinition || liveScripts.has(local)) throw new Error(`“${local}”作为预制体实例脚本的归属不唯一，未合并。`);
      keepLocalName(names, localGraph, script);
      liveScripts.set(local, script); changes.retiredCopies.set(local, shared); delete instance.ids[internal];
    }
    if (!sameProjectValue(Object.keys(instance.ids).sort(), uiPrefabInternalIds(instance.baseline).sort())) throw new Error(`“${instance.id}”的脚本实例映射不完整。`);
  }
  for (const parts of liveScopes(project)) migrateMounts(parts, liveScripts, names, promote);
  project.blueprints = project.blueprints.filter(graph => !changes.retiredCopies.has(graph.id));
  for (const graph of [...project.blueprints, ...(project.timelinePresets ?? [])]) retargetGraph(graph, changes.retiredCopies);
  const external = projectReferences(project).find(ref => ref.kind === 'graph' && ref.role === 'use' && changes.retiredCopies.has(ref.id));
  if (external) throw new Error(`“${external.id}”仍在 ${external.path.join('.')} 被使用；请先明确迁移该调用。`);
  requireProjectFormat(project, pageAndBindingFormat(project));
  source.ui = project.ui; source.blueprints = project.blueprints; source.schemaVersion = project.schemaVersion;
  if (project.timelinePresets) source.timelinePresets = project.timelinePresets;
  return changes;
}
