import type { BlueprintGraph, Project } from './model';
import { sameProjectValue } from './project-history';
import { projectReferences, type ReferencePath } from './project-references';
import { projectGraphs } from './project-resources';
import { confirmationPageProblem, defaultConfirmationPageId } from './ui-confirmation';
import { clickPlanTransferContract, compatibleDataDialogContracts, dataDialogTransferContract, dataDialogTransferProblem } from './ui-interaction-transfer';

type Kind = 'plan' | 'dialog' | 'confirmation' | 'module' | 'call';
type Consumer = { holder: object; kind: Kind; id: string };
const keyOf = ({ kind, id }: Consumer) => `${kind}:${id}`;
const dictionary = (value: unknown): Record<string | number, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string | number, unknown> : undefined;

function consumerAt(project: Project, path: ReferencePath) {
  let cursor: unknown = project, holder: Record<string | number, unknown> | undefined;
  for (const [index, part] of path.entries()) {
    const current = dictionary(cursor);
    if (index && current && (typeof current.id === 'string' || path[index - 2] === 'routes' && path[0] === 'ui' && path[1] === 'confirmation')) holder = current;
    cursor = current?.[part] ?? (Array.isArray(cursor) && typeof part === 'number' ? cursor[part] : undefined);
  }
  return holder;
}

function storedPageContractOwner(project: Project, path: ReferencePath): string | undefined {
  if (path[0] !== 'extensions' || path[1] !== 'installed' || typeof path[2] !== 'number' || path[3] !== 'resources' || typeof path[4] !== 'number') return;
  const resource = project.extensions?.installed[path[2]]?.resources[path[4]];
  if (resource?.kind !== 'page') return;
  const content = path[5] === 'baseline' ? resource.baseline : path[5] === 'local' ? resource.local : undefined;
  return content?.pageInterface ? 'ui:' + resource.slot : undefined;
}

function consumers(project: Project): Consumer[] {
  const found: Consumer[] = [];
  const append = (holder: object, kind: Kind, id: string) => found.push({ holder, kind, id });
  for (const reference of projectReferences(project)) {
    if (reference.role !== 'use' || reference.path[0] === 'contentBrowser' || reference.path[0] === 'extensions' && (reference.path[1] === 'credits' || reference.path[3] === 'idMap')) continue;
    if (!['uiClickPlan', 'uiDialogAction', 'customPage', 'builtinPage', 'graph'].includes(reference.kind)) continue;
    const holder = consumerAt(project, reference.path);
    if (!holder) continue;
    const storedPage = storedPageContractOwner(project, reference.path);
    if (storedPage && (reference.kind === 'builtinPage' && 'ui:' + reference.id === storedPage
      || reference.kind === 'uiDialogAction' && reference.owner?.kind === 'page' && reference.owner.id === storedPage)) continue;
    const last = reference.path.at(-1);
    if (reference.kind === 'uiClickPlan' && (last === 'plan' || last === 'planId')) append(holder, 'plan', reference.id);
    else if (reference.kind === 'graph' && last === 'graphId' && (holder.kind === 'module' || holder.kind === 'blueprint')) append(holder, holder.kind === 'module' ? 'module' : 'call', reference.id);
    else if ((reference.kind === 'customPage' || reference.kind === 'builtinPage') && last === 'pageId'
      && (holder.kind === 'dialog' || holder.type === 'openDataDialog' || holder.type === 'finishDataDialog')) append(holder, 'dialog', reference.kind === 'builtinPage' ? 'ui:' + reference.id : reference.id);
    else if (reference.kind === 'uiDialogAction' && holder.kind === 'finishDialog') {
      for (const owner of reference.possibleOwners ?? (reference.owner ? [reference.owner] : [])) if (owner.kind === 'page') append(holder, 'dialog', owner.id);
    }
  }
  for (const route of Object.values(project.ui.confirmation?.routes ?? {})) if (route && route.enabled !== false) {
    append(route, 'confirmation', route.pageId ?? defaultConfirmationPageId);
    if (route.acceptActionId || route.inputs || route.when) append(route, 'dialog', route.pageId ?? defaultConfirmationPageId);
  }
  for (const component of [...project.ui.components, ...project.ui.customPages.flatMap(page => page.components), ...(project.ui.instances ?? []).flatMap(scheme => scheme.components)]) {
    if (component.confirmBeforeClick) append(component, 'confirmation', component.confirmBeforeClick.pageId ?? defaultConfirmationPageId);
  }
  for (const graph of projectGraphs(project)) for (const node of graph.nodes) {
    if (node.type === 'confirmMessage') append(node, 'confirmation', String(node.properties.pageId || defaultConfirmationPageId));
    if (!node.properties.pageId && (node.type === 'openDataDialog' || node.type === 'finishDataDialog')) append(node, 'dialog', node.type === 'finishDataDialog' ? graph.uiPageId ?? defaultConfirmationPageId : defaultConfirmationPageId);
  }
  return found;
}

export function retainedInteractionConsumers(project: Project) {
  const retained = new WeakMap<object, Set<string>>();
  for (const user of consumers(project)) {
    const keys = retained.get(user.holder) ?? new Set<string>();
    keys.add(keyOf(user)); retained.set(user.holder, keys);
  }
  return retained;
}

export function assertRetainedConfirmationMappings(before: Project, next: Project, retained: WeakMap<object, Set<string>>) {
  const checked = new Set<string>();
  for (const consumer of consumers(next)) {
    const key = keyOf(consumer);
    if (consumer.kind !== 'confirmation' && consumer.kind !== 'dialog' || checked.has(key) || !retained.get(consumer.holder)?.has(key)) continue;
    checked.add(key);
    if (consumer.kind === 'confirmation' ? confirmationPageProblem(before, consumer.id) : dataDialogTransferProblem(before, consumer.id)) continue;
    if (!sameProjectValue(before.ui.pageInterfaces?.[consumer.id]?.confirmationAdapter, next.ui.pageInterfaces?.[consumer.id]?.confirmationAdapter)) throw new Error(`弹窗“${consumer.id}”的确认调用映射已改变，仍有保留的调用在使用。请先迁移调用，或用新编号提供不兼容的资源。`);
  }
}

const graphCallContract = (graph: BlueprintGraph) => {
  const ports = (items: BlueprintGraph['exposedInputs']) => items.map(({ id, dataType, direction, required, defaultValue }) => ({ id, dataType, direction, required: !!required, defaultValue }))
    .sort((first, second) => first.id.localeCompare(second.id));
  return { kind: graph.kind, inputs: ports(graph.exposedInputs), outputs: ports(graph.exposedOutputs) };
};

export function assertRetainedInteractionContracts(before: Project, next: Project, retained: WeakMap<object, Set<string>>, componentContract: (graph: BlueprintGraph) => unknown) {
  assertRetainedConfirmationMappings(before, next, retained);
  const oldPlans = new Map(before.ui.clickPlans?.map(plan => [plan.id, plan])), nextPlans = new Map(next.ui.clickPlans?.map(plan => [plan.id, plan]));
  const oldGraphs = new Map(projectGraphs(before).map(graph => [graph.id, graph])), nextGraphs = new Map(projectGraphs(next).map(graph => [graph.id, graph]));
  const checked = new Set<string>();
  for (const consumer of consumers(next)) {
    const key = keyOf(consumer);
    if (consumer.kind === 'confirmation' || checked.has(key) || !retained.get(consumer.holder)?.has(key)) continue;
    checked.add(key);
    let name = consumer.id, compatible = true;
    if (consumer.kind === 'plan') {
      const prior = oldPlans.get(consumer.id), actual = nextPlans.get(consumer.id);
      if (!prior) continue;
      name = `点击步骤“${prior.name}”`;
      compatible = !!actual && sameProjectValue(clickPlanTransferContract(prior), clickPlanTransferContract(actual));
    } else if (consumer.kind === 'dialog') {
      const prior = dataDialogTransferContract(before, consumer.id), actual = dataDialogTransferContract(next, consumer.id);
      if (!prior || dataDialogTransferProblem(before, consumer.id)) continue;
      name = `弹窗“${prior.name}”`;
      compatible = !!actual && !dataDialogTransferProblem(next, consumer.id) && compatibleDataDialogContracts(prior, actual);
    } else {
      const prior = oldGraphs.get(consumer.id), actual = nextGraphs.get(consumer.id);
      if (!prior) continue;
      name = `${consumer.kind === 'module' ? '动作模块' : '蓝图'}“${prior.name}”`;
      compatible = !!actual && sameProjectValue(graphCallContract(prior), graphCallContract(actual))
        && (consumer.kind !== 'module' || sameProjectValue(componentContract(prior), componentContract(actual)));
    }
    if (!compatible) throw new Error(`${name}的输入、结果类型、默认值或动作契约已改变，仍有保留的调用在使用。请先迁移调用，或用新编号提供不兼容的资源。`);
  }
}
