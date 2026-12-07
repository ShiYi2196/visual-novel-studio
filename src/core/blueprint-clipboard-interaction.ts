import { z } from 'zod';
import type { BlueprintFragment } from './blueprint-clipboard';
import { blueprintFragmentCopyStem } from './blueprint-clipboard-animation-presets';
import { componentIdentitySchema } from './component-v2-schema';
import { declaredUiComponents, variableAssetKind, type BlueprintGraph, type BlueprintLink, type BlueprintNode, type Project } from './model';
import { sameProjectValue } from './project-history';
import { collectReferences, graphShape, pageInterfaceShape, projectIdentities, referenceContext, referenceKindNames, rewriteReferences, uiClickPlanShape, type CollectedReference, type ReferenceContext, type ReferenceKind } from './project-references';
import { projectGraphs } from './project-resources';
import { builtinUiPages } from './ui-page-catalog';
import { uiClickPlanLibrarySchema, uiClickPlanSchema, uiInteractionNodeTypes, type UiClickPlan } from './ui-interaction-stack-schema';
import { clickPlanNodeTransferProblem, compatibleDataDialogContracts, dataDialogNodeTransferProblem, dataDialogTransferContract, dataDialogTransferContractSchema, dataDialogTransferPageId, dataDialogTransferProblem, isDataDialogTransferNode } from './ui-interaction-transfer';
import { uiPageInterfaceKnown, uiPageInterface } from './ui-page-interface';
import { uiPageComponents } from './ui-logic';
import { uiClickPlanProblems } from './ui-click-steps-validation';
import type { UiAnimationPreset } from './ui-animation-preset-schema';
import { uiClickPlanRows } from './ui-click-plan-structure';

const scopedKinds = ['graphInput', 'graphOutput', 'pageInput', 'pageOutput', 'pageVariable', 'uiDialogAction'] as const;
const projectKinds = ['asset', 'variable', 'scene', 'character', 'component', 'graph', 'customPage', 'builtinPage', 'uiScheme'] as const;
const externalKinds = new Set<ReferenceKind>([...projectKinds, 'node', ...scopedKinds]);
const referenceSchema = z.strictObject({
  kind: z.enum([...projectKinds, 'node', ...scopedKinds]), id: z.string().min(1).max(80),
  owner: z.strictObject({ kind: z.enum(['page', 'graph', 'uiClickPlan']), id: z.string().min(1).max(80) }).optional(),
  name: z.string().min(1).max(120), contract: z.string().max(65536),
});

export const blueprintInteractionFragmentSchema = z.strictObject({
  clickPlans: uiClickPlanLibrarySchema.max(512),
  dialogs: z.array(dataDialogTransferContractSchema).max(512),
  external: z.array(referenceSchema).max(2048),
});
type InteractionFragment = z.infer<typeof blueprintInteractionFragmentSchema>;
type External = InteractionFragment['external'][number];
type Section = Pick<BlueprintGraph, 'id' | 'uiPageId'> & { nodes: readonly BlueprintNode[]; links: readonly BlueprintLink[] };

const interactionNodes = new Set<string>(uiInteractionNodeTypes);
export const usesBlueprintInteractionFragment = (nodes: readonly BlueprintNode[]) => nodes.some(node => interactionNodes.has(node.type));
const referenceKey = (reference: { kind: string; id: string; owner?: CollectedReference['owner'] }) => JSON.stringify([reference.kind, reference.id, reference.owner?.kind, reference.owner?.id]);
const rowsOf = (plan: UiClickPlan) => [...uiClickPlanRows(plan)];
const graphSource = (fragment: BlueprintFragment): Section => ({ id: fragment.source.graphId, uiPageId: fragment.source.pageId, nodes: fragment.nodes, links: fragment.links });
const contractValue = (value: unknown) => JSON.stringify(value, (_key, part) => part && typeof part === 'object' && !Array.isArray(part)
  ? Object.fromEntries(Object.keys(part).sort().map(key => [key, part[key]])) : part);

function dependencies(section: Section, plans: readonly UiClickPlan[], contracts: InteractionFragment['dialogs'], baseContext?: ReferenceContext) {
  const { clickPlanPort, pageInputType, pageOutputType } = referenceContext(new Map(), undefined, { ui: {
    clickPlans: plans, pageInterfaces: Object.fromEntries(contracts.map(contract => [contract.pageId, contract])),
  } });
  const context: ReferenceContext = { ...baseContext, clickPlanPort, pageInputType, pageOutputType, clickPlanPages: () => section.uiPageId ? [section.uiPageId] : [] };
  const nodes = section.nodes.filter(node => interactionNodes.has(node.type));
  const nodesById = new Set(nodes.map(node => node.id));
  const references = [...collectReferences({ ...section, nodes, links: section.links.filter(link => nodesById.has(link.fromNodeId) || nodesById.has(link.toNodeId)) }, graphShape, context),
    ...plans.flatMap(plan => collectReferences(plan, uiClickPlanShape, context)),
    ...contracts.flatMap(contract => collectReferences(contract, pageInterfaceShape, context).map(found => ({ ...found, path: ['dialogContract', contract.pageId, ...found.path] })))].filter(found => found.role === 'use');
  const dialogs = dialogDependencies(section, plans);
  const external = new Map<string, CollectedReference>();
  const externalUses: CollectedReference[] = [];
  for (const found of references) {
    if (!externalKinds.has(found.kind) || (scopedKinds as readonly string[]).includes(found.kind) && !found.owner && !found.possibleOwners?.length) continue;
    if (found.kind === 'customPage' && dialogs.has(found.id) || found.kind === 'builtinPage' && dialogs.has('ui:' + found.id) || found.kind === 'uiDialogAction' && found.owner?.kind === 'page' && dialogs.has(found.owner.id)) continue;
    if (found.path.length === 1 && found.path[0] === 'uiPageId') continue;
    for (const owner of found.possibleOwners ?? [found.owner]) {
      const scoped = { ...found, owner, possibleOwners: undefined };
      external.set(referenceKey(scoped), scoped);
      externalUses.push(scoped);
    }
  }
  return { dialogs, external, externalUses, nodes };
}

function dialogDependencies(section: Section, plans: readonly UiClickPlan[]) {
  const ids = new Set(section.nodes.filter(isDataDialogTransferNode).map(node => dataDialogTransferPageId(node, section.uiPageId)));
  for (const plan of plans) for (const row of rowsOf(plan)) {
    if (row.kind === 'dialog') ids.add(row.pageId);
    if (row.kind === 'finishDialog' && section.uiPageId) ids.add(section.uiPageId);
  }
  return ids;
}

export function blueprintInteractionAnimationIds(plans: readonly UiClickPlan[]): string[] {
  return [...new Set(plans.flatMap(plan => collectReferences(plan, uiClickPlanShape).flatMap(found => found.kind === 'uiAnimationPreset' && found.role === 'use' ? [found.id] : [])))];
}

function reachablePlans(nodes: readonly BlueprintNode[], source: ReadonlyMap<string, UiClickPlan>): UiClickPlan[] | undefined {
  const complete = new Map<string, UiClickPlan>(), active = new Set<string>();
  const visit = (id: string): boolean => {
    if (complete.has(id)) return true;
    const plan = source.get(id);
    if (!plan?.reusable || active.has(id) || active.size >= 32) return false;
    active.add(id);
    for (const step of rowsOf(plan)) if (step.kind === 'plan' && !visit(step.planId)) return false;
    active.delete(id); complete.set(id, plan);
    return true;
  };
  for (const node of nodes) if (node.type === 'runClickPlan' && (!componentIdentitySchema.safeParse(node.properties.planId).success || !visit(String(node.properties.planId)))) return;
  return [...complete.values()];
}

function describe(project: Project, found: { kind: string; id: string; owner?: CollectedReference['owner'] }, graph?: BlueprintGraph): { name: string; contract: string } | undefined {
  const owner = found.owner, id = found.id;
  if (owner?.kind === 'page') {
    const definition = uiPageInterface(project, owner.id);
    const port = uiPageInterfaceKnown(definition) ? (found.kind === 'pageInput' ? definition?.inputs : found.kind === 'pageOutput' ? definition?.outputs : undefined)?.find(port => port.id === id) : undefined;
    const state = found.kind === 'pageVariable' ? project.ui.pageVariables?.[owner.id]?.find(state => state.id === id) : undefined;
    const action = found.kind === 'uiDialogAction' ? dataDialogTransferContract(project, owner.id)?.actions.find(action => action.id === id) : undefined;
    if (port) return { name: port.name, contract: contractValue([port.direction, port.dataType, !!port.required, port.defaultValue]) };
    if (state) return { name: state.name, contract: state.type };
    if (action) return { name: action.label, contract: action.role ?? 'other' };
    return;
  }
  if (owner?.kind === 'graph') {
    const definition = graph?.id === owner.id ? graph : projectGraphs(project).find(graph => graph.id === owner.id);
    const port = (found.kind === 'graphInput' ? definition?.exposedInputs : definition?.exposedOutputs)?.find(port => port.id === id);
    return port && { name: port.name, contract: contractValue([port.direction, port.dataType, !!port.required, port.defaultValue]) };
  }
  if (found.kind === 'asset') {
    const asset = project.assets.find(asset => asset.id === id);
    return asset && { name: asset.name, contract: asset.kind };
  }
  if (found.kind === 'variable') {
    const variable = project.variables.find(variable => variable.id === id);
    return variable && { name: variable.name, contract: contractValue([variable.type, variableAssetKind(variable), !!variable.persistent, variable.source]) };
  }
  if (found.kind === 'node') {
    const node = project.nodes.find(item => item.id === id);
    return node && { name: node.name, contract: contractValue([node.kind, node.sceneId, node.kind === 'passage' ? node.lines.length : undefined]) };
  }
  if (found.kind === 'component') {
    const component = declaredUiComponents(project).find(component => component.id === id);
    return component && { name: component.name || id, contract: JSON.stringify([component.kind, !!component.objectRoot, component.page]) };
  }
  if (found.kind === 'graph') {
    const definition = projectGraphs(project).find(graph => graph.id === id);
    if (!definition || definition.native) return;
    const signatures = (ports: BlueprintGraph['exposedInputs']) => ports.map(({ id, direction, dataType, required, defaultValue }) => ({ id, direction, dataType, required: !!required, defaultValue }))
      .sort((first, second) => first.id.localeCompare(second.id));
    return { name: definition.name, contract: contractValue([definition.kind, definition.uiPageId, signatures(definition.exposedInputs), signatures(definition.exposedOutputs), definition.actionModule, definition.componentDefinition]) };
  }
  if (found.kind === 'builtinPage' && Object.hasOwn(builtinUiPages, id)) return { name: builtinUiPages[id as keyof typeof builtinUiPages].name, contract: 'builtin' };
  const item = (found.kind === 'character' ? project.characters : found.kind === 'scene' ? project.scenes : found.kind === 'customPage' ? project.ui.customPages
    : found.kind === 'uiScheme' ? project.ui.instances : undefined)?.find(item => item.id === id);
  return item && { name: item.name, contract: found.kind };
}

export function captureBlueprintInteraction(project: Project, graph: BlueprintGraph, nodes: BlueprintNode[], links: BlueprintLink[]): InteractionFragment {
  const selected = { ...graph, nodes, links };
  const available = new Map(project.ui.clickPlans?.map(plan => [plan.id, plan]));
  const clickPlans = reachablePlans(nodes, available);
  if (!clickPlans) throw new Error('片段引用的点击步骤预设不存在、没有公开或发生循环，不能安全复制。');
  const dialogs = [...dialogDependencies(selected, clickPlans)].map(id => {
    const problem = dataDialogTransferProblem(project, id);
    if (problem) throw new Error(problem);
    return dataDialogTransferContract(project, id)!;
  });
  if (!graph.uiPageId && clickPlans.some(plan => rowsOf(plan).some(row => row.kind === 'finishDialog'))) throw new Error('返回弹窗结果的步骤必须从对应弹窗事件图复制。');
  for (const node of nodes) {
    const problem = node.type === 'runClickPlan' ? clickPlanNodeTransferProblem(available.get(String(node.properties.planId)), node, graph.links)
      : isDataDialogTransferNode(node) ? dataDialogNodeTransferProblem(project, graph, node, graph.links) : undefined;
    if (problem) throw new Error(`「${node.name}」：${problem}`);
  }
  const scoped = graph.uiInstanceId ? { ...project, ui: { ...project.ui, activeInstanceId: graph.uiInstanceId === 'base' ? undefined : graph.uiInstanceId } } : project;
  for (const plan of clickPlans) {
    const problem = uiClickPlanProblems(scoped, plan, { pageId: graph.uiPageId })[0];
    if (problem) throw new Error(`点击步骤「${plan.name}」：${problem.message}`);
  }
  const context = referenceContext(projectIdentities(project), project.variables, project);
  const found = dependencies(selected, clickPlans, dialogs, context);
  const external = [...found.external.values()].map(reference => {
    const description = describe(project, reference, graph);
    if (!description) throw new Error(`片段使用的${referenceKindNames[reference.kind]}“${reference.id}”已不存在或不能随文本安全分享。`);
    const { kind, id, owner } = reference;
    return { kind: kind as External['kind'], id, ...(owner ? { owner } : {}), ...description, name: (description.name || id).slice(0, 120) };
  });
  return { clickPlans: clickPlans.map(plan => uiClickPlanSchema.parse(plan)), dialogs, external };
}

export function blueprintInteractionMatches(fragment: Extract<BlueprintFragment, { version: 7 }>) {
  const carried = new Map(fragment.interaction.clickPlans.map(plan => [plan.id, plan]));
  const reachable = reachablePlans(fragment.nodes, carried);
  if (!reachable || carried.size !== reachable.length) return false;
  const { dialogs, external } = dependencies(graphSource(fragment), reachable, fragment.interaction.dialogs);
  const carriedDialogs = new Set(fragment.interaction.dialogs.map(contract => contract.pageId));
  if (dialogs.size !== carriedDialogs.size || carriedDialogs.size !== fragment.interaction.dialogs.length || [...dialogs].some(id => !carriedDialogs.has(id))) return false;
  const externalKeys = new Set(fragment.interaction.external.map(referenceKey));
  return externalKeys.size === fragment.interaction.external.length && externalKeys.size === external.size && [...external.keys()].every(key => externalKeys.has(key));
}

export function reviewBlueprintInteraction(project: Project, graph: BlueprintGraph, fragment: BlueprintFragment, animationIds: ReadonlyMap<string, string>, animationAdditions: readonly UiAnimationPreset[]) {
  const additions: UiClickPlan[] = [], warnings: string[] = [], conflicts: string[] = [], placements: UiClickPlan[] = [];
  if (fragment.version !== 7) return { fragment, additions, warnings, conflicts, placements };
  const foreign = fragment.source.projectId !== project.id;
  const source = graphSource(fragment), context = referenceContext(projectIdentities(project), project.variables, project);
  const current = new Map(project.ui.clickPlans?.map(plan => [plan.id, plan]));
  const prepared = dependencies(source, fragment.interaction.clickPlans, fragment.interaction.dialogs, context);
  const captured = new Map(fragment.interaction.external.map(reference => [referenceKey(reference), reference]));
  const scoped = graph.uiInstanceId ? { ...project, ui: { ...project.ui, activeInstanceId: graph.uiInstanceId === 'base' ? undefined : graph.uiInstanceId } } : project;
  for (const expected of fragment.interaction.dialogs) {
    const actual = dataDialogTransferContract(project, expected.pageId);
    const label = `弹窗「${expected.name}」(${expected.pageId})`;
    if (dataDialogTransferProblem(project, expected.pageId) || !actual) conflicts.push(`${label}在目标作品不存在或不是兼容的叠加弹窗。请将蓝图和依赖页面一起制作成扩展；蓝图分享文本不创建页面。`);
    else if (!compatibleDataDialogContracts(expected, actual)) conflicts.push(`${label}的输入、结果类型、默认值、确认调用映射或动作角色已改变；不会按名称绑定。`);
    else if (foreign && !expected.pageId.startsWith('ui:')) warnings.push(`${label}将使用目标作品同编号且契约兼容的页面，请核对页面用途。`);
  }
  const targetComponentIds = new Map<string, Set<string>>();
  for (const found of prepared.external.values()) {
    const reference = captured.get(referenceKey(found));
    const actual = describe(project, found, graph);
    const label = `${referenceKindNames[found.kind]}「${reference?.name ?? found.id}」(${found.id})`;
    if (!reference || !actual || actual.contract !== reference.contract || found.kind === 'graph' && found.id === graph.id) conflicts.push(`${label}在目标作品缺失、类型／权限不兼容或将调用当前蓝图自身；不会按名称替代。请在原工程更换引用后再分享，或将蓝图和依赖一起制作成扩展。`);
    else if (foreign && found.kind !== 'builtinPage') warnings.push(`${label}使用目标作品中的同编号资源「${actual.name}」。请核对含义；片段不导入其原件。`);
  }
  for (const found of prepared.externalUses) {
    if (found.kind === 'component') {
      const [kind, index] = found.path;
      const node = kind === 'nodes' && typeof index === 'number' ? prepared.nodes[index] : undefined;
      const pageId = kind === 'dialogContract' && typeof index === 'string' ? index
        : node?.type === 'openDataDialog' ? dataDialogTransferPageId(node) : graph.uiPageId;
      if (pageId && !targetComponentIds.has(pageId)) targetComponentIds.set(pageId, new Set(uiPageComponents(scoped, pageId).map(component => component.id)));
      if (!pageId || !targetComponentIds.get(pageId)?.has(found.id)) conflicts.push(`控件「${found.id}」不在所属页面；不能让步骤操作其他页面实例。`);
    } else if ((found.kind === 'pageVariable' || found.kind === 'pageInput' && found.path.includes('base')) && found.owner?.id !== graph.uiPageId) {
      conflicts.push(`${referenceKindNames[found.kind]}「${found.id}」不属于目标蓝图的当前页面实例。`);
    }
  }
  if (fragment.interaction.clickPlans.some(plan => rowsOf(plan).some(row => row.kind === 'finishDialog'))
    && (!graph.uiPageId || graph.uiPageId !== source.uiPageId)) conflicts.push('步骤向当前弹窗返回结果，但目标蓝图不属于该页面。');
  const occupied = new Set([...projectIdentities(project).values()].flatMap(ids => [...ids]));
  for (const record of project.extensions?.installed ?? []) for (const id of Object.values(record.idMap)) occupied.add(id);
  for (const id of animationIds.values()) occupied.add(id);
  const sourceIds = new Set(fragment.interaction.clickPlans.map(plan => plan.id));
  const aliases = new Map<string, string>(), names = new Set([...current.values()].map(plan => plan.name));
  const placedIds = new Set<string>();
  for (const plan of reachablePlans(fragment.nodes, new Map(fragment.interaction.clickPlans.map(plan => [plan.id, plan]))) ?? []) {
    const renamed = rewriteReferences(plan, uiClickPlanShape, found => found.kind === 'uiClickPlan' ? aliases.get(found.id) : found.kind === 'uiAnimationPreset' ? animationIds.get(found.id) : undefined, context);
    const existing = current.get(plan.id);
    if (existing && sameProjectValue(existing, renamed)) { placements.push(existing); placedIds.add(existing.id); continue; }
    let id = plan.id, name = plan.name, copy = 1, number = 2;
    const stem = blueprintFragmentCopyStem(plan.id);
    while (occupied.has(id) || id !== plan.id && sourceIds.has(id)) {
      id = `${stem}_copy_${copy++}`;
      const earlier = current.get(id);
      if (earlier && !sourceIds.has(id) && !placedIds.has(id) && sameProjectValue(earlier, { ...renamed, id, name: earlier.name })) break;
    }
    const reused = id !== plan.id ? current.get(id) : undefined;
    if (reused) { aliases.set(plan.id, id); placements.push(reused); placedIds.add(id); continue; }
    while (names.has(name)) {
      const suffix = ` ${number++}`;
      name = `${plan.name.slice(0, 120 - suffix.length).trimEnd()}${suffix}`;
    }
    aliases.set(plan.id, id); occupied.add(id); names.add(name); placedIds.add(id);
    const placed = { ...renamed, id, name };
    placements.push(placed); additions.push(placed);
    warnings.push(id === plan.id && name === plan.name ? `将导入点击步骤预设「${name}」。` : `将点击步骤预设「${plan.name}」另存为「${name}」，不覆盖已有内容。`);
  }
  const nodes = fragment.nodes.map((node): BlueprintNode => {
    if (node.type === 'runClickPlan') {
      const id = String(node.properties.planId ?? '');
      const plan = placements.find(item => item.id === (aliases.get(id) ?? id));
      const next = { ...node, properties: { ...node.properties, planId: aliases.get(id) ?? id } };
      const problem = clickPlanNodeTransferProblem(plan, next, fragment.links);
      if (problem) conflicts.push(`「${node.name}」：${problem}`);
      return next;
    }
    if (isDataDialogTransferNode(node)) {
      const problem = dataDialogNodeTransferProblem(project, graph, node, fragment.links);
      if (problem) conflicts.push(`「${node.name}」：${problem}`);
    }
    return node;
  });
  const library = uiClickPlanLibrarySchema.safeParse([...current.values(), ...additions]);
  if (!library.success) conflicts.push(`目标点击步骤库不能加入这些预设：${library.error.issues[0].message}`);
  if (!conflicts.length) {
    const candidate: Project = { ...scoped, ui: { ...scoped.ui, clickPlans: [...current.values(), ...additions], animationPresets: [...scoped.ui.animationPresets ?? [], ...animationAdditions] } };
    for (const plan of placements) {
      const problem = uiClickPlanProblems(candidate, plan, { pageId: graph.uiPageId })[0];
      if (problem) conflicts.push(`点击步骤「${plan.name}」在目标作品不兼容：${problem.message}`);
    }
  }
  return { fragment: { ...fragment, nodes, interaction: { ...fragment.interaction, clickPlans: placements } }, additions, warnings: [...new Set(warnings)], conflicts: [...new Set(conflicts)], placements };
}
