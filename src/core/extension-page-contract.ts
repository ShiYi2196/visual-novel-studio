import { maxBlueprintInputs, maxBlueprintOutputs, type BlueprintGraph, type Project, type UiPageInterface } from './model';
import type { ExtensionAdoption, ExtensionPageSlot, ProjectExtensions } from './extension-state';
import { pageContent, pageName, type ManagedPage } from './extension-pages';
import { projectGraphs } from './project-resources';
import { sameProjectValue } from './project-history';
import { flowPhases, gameFlowSteps } from './game-flow-graph';
import { isUiPageInterfaceNode, sameUiPageParameterContract, uiPageInterface, uiPageInterfaceKnown, uiPageInterfaceUsages, uiPageInterfaceVersion, uiPageNodeContractId, uiPageNodePageId, uiPageNodePins } from './ui-page-interface';
import { confirmationInputPinId, isFixedConfirmationParameter } from './ui-confirmation';
import { scopedReferenceUses } from './project-references';
import { sameDataDialogActions } from './ui-interaction-transfer';
import { confirmationAdapterProblem } from './ui-dialog-contract';

const directions = ['inputs', 'outputs'] as const;
type Direction = typeof directions[number];
type Changes = NonNullable<ExtensionAdoption['interfaceChanges']>;
const changes = (): Changes => ({ inputs: [], outputs: [] });
const label = (direction: Direction) => direction === 'inputs' ? '输入' : '返回结果';
const blank = (): UiPageInterface => ({ version: uiPageInterfaceVersion, inputs: [], outputs: [] });
const supported = (definition?: UiPageInterface) => uiPageInterfaceKnown(definition) && definition?.recovery === undefined;

export function addPageContract(project: Project, slot: ExtensionPageSlot, incoming: UiPageInterface | undefined, impacts: string[]): Changes | undefined {
  if (!incoming) return;
  const address = 'ui:' + slot, previous = incoming.confirmationAdapter ? project.ui.pageInterfaces?.[address] : uiPageInterface(project, address), definition = structuredClone(previous ?? blank());
  if (!supported(incoming) || !supported(previous)) throw new Error(`${pageName(slot)}的页面接口版本不受支持或保留着恢复记录，不能自动合并。请先在页面设置中检查接口。`);
  const adapterProblem = confirmationAdapterProblem(incoming) ?? (previous && confirmationAdapterProblem(previous));
  if (adapterProblem) throw new Error(`${pageName(slot)}的确认调用映射无效：${adapterProblem}`);
  if (incoming.confirmationAdapter && definition.confirmationAdapter && !sameProjectValue(incoming.confirmationAdapter, definition.confirmationAdapter)) throw new Error(`${pageName(slot)}的确认调用映射与作品不兼容；不会替换已有提示输入或确认结果的关联。`);
  const added = changes();
  if (!project.ui.pageInterfaces?.[address]) added.created = true;
  for (const direction of directions) {
    const opposite = direction === 'inputs' ? 'outputs' : 'inputs';
    for (const port of incoming[direction]) {
      const existing = definition[direction].find(item => item.id === port.id);
      if (definition[opposite].some(item => item.id === port.id) || port.direction !== (direction === 'inputs' ? 'input' : 'output')) throw new Error(`${pageName(slot)}的${label(direction)}“${port.name}”与已有接口的方向不一致，不能按同一编号绑定。`);
      if (direction === 'inputs' && port.required && port.defaultValue === undefined) throw new Error(`${pageName(slot)}的必填输入“${port.name}”缺少默认值。系统打开此页时无法提供实参。`);
      if (existing) {
        if (!sameUiPageParameterContract(existing, port)) throw new Error(`${pageName(slot)}的${label(direction)}“${port.name}”与作品已有的同编号接口不兼容（类型、必填或默认值不同）。请先核对页面接口；已有调用不会被改绑。`);
        continue;
      }
      if (definition[direction].some(item => item.name === port.name)) throw new Error(`${pageName(slot)}的${label(direction)}“${port.name}”与作品中的接口同名但编号不同，不会按名称自动绑定。请先改名以区分这两项。`);
      if (definition[direction].length >= (direction === 'inputs' ? maxBlueprintInputs : maxBlueprintOutputs)) throw new Error(`${pageName(slot)}的${label(direction)}数量已达上限，请先整理页面接口。`);
      definition[direction].push(structuredClone(port));
      added[direction].push(port.id);
    }
  }
  if (incoming.dialogActions?.length) {
    if (definition.dialogActions?.length && !sameDataDialogActions(definition.dialogActions, incoming.dialogActions)) throw new Error(`${pageName(slot)}的弹窗选项编号或确认／取消角色与作品不兼容；不会按名称合并。`);
    if (!definition.dialogActions?.length) {
      definition.dialogActions = structuredClone(incoming.dialogActions);
      added.dialogActions = true;
    }
  }
  if (incoming.confirmationAdapter && !definition.confirmationAdapter) {
    definition.confirmationAdapter = structuredClone(incoming.confirmationAdapter);
    added.confirmationAdapter = true;
  }
  (project.ui.pageInterfaces ??= {})[address] = definition;
  impacts.push(`${pageName(slot)}的页面接口由所有界面方案共用：${directions.map(direction => `${label(direction)} ${incoming[direction].length} 项（新增 ${added[direction].length} 项）`).join('，')}。同编号且兼容的定义沿用作品自己的。`);
  return added;
}

export function adoptedContract(project: Project, resource: ManagedPage, adoption: ExtensionAdoption, useProjectMetadata = false): UiPageInterface | undefined {
  const declared = pageContent(resource).pageInterface;
  if (!declared) return;
  const current = uiPageInterface(project, 'ui:' + resource.slot), selected = blank();
  if (!supported(current)) return structuredClone(declared);
  for (const direction of directions) for (const expected of declared[direction]) {
    const actual = current?.[direction].find(port => port.id === expected.id);
    if (actual) selected[direction].push(useProjectMetadata || adoption.interfaceChanges?.[direction].includes(actual.id) ? { ...actual } : { ...expected, direction: actual.direction, dataType: actual.dataType, required: actual.required, defaultValue: actual.defaultValue });
  }
  if (declared.dialogActions?.length) selected.dialogActions = structuredClone(useProjectMetadata || adoption.interfaceChanges?.dialogActions
    || !sameDataDialogActions(declared.dialogActions, current?.dialogActions) ? current?.dialogActions : declared.dialogActions);
  if ((declared.confirmationAdapter || useProjectMetadata) && current?.confirmationAdapter) {
    selected.confirmationAdapter = structuredClone(current.confirmationAdapter);
    for (const direction of directions) {
      const id = direction === 'inputs' ? current.confirmationAdapter.messageInputId : current.confirmationAdapter.confirmedOutputId;
      const parameter = current[direction].find(port => port.id === id);
      if (parameter && !selected[direction].some(port => port.id === id)) selected[direction].push(structuredClone(parameter));
    }
  }
  return selected;
}

function graphUses(project: Project, graph: BlueprintGraph, address: string, direction: Direction, id: string, changingInput: boolean): boolean {
  return graph.nodes.some(node => {
    if (!isUiPageInterfaceNode(node.type)) return false;
    const declared = uiPageNodeContractId(graph, node), target = uiPageNodePageId(graph, node);
    const dynamic = graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'pageId');
    if (node.type === 'confirmMessage') {
      if (target !== address) return false;
      const pin = direction === 'inputs' ? confirmationInputPinId(id, uiPageInterface(project, address)) : 'out_' + id;
      return changingInput || Object.hasOwn(node.properties, pin) || graph.links.some(link => link.fromNodeId === node.id && link.fromPinId === pin || link.toNodeId === node.id && link.toPinId === pin);
    }
    if (changingInput && node.type === 'showUiPage' && (dynamic ? declared === address : target === address)) return true;
    if (declared !== address) {
      const other = uiPageInterface(project, declared)?.[direction].some(port => port.id === id);
      return !!other && (target === address || dynamic);
    }
    if ((node.type === 'showUiPage' || node.type === 'closeUiPage') && (dynamic || target !== address)) return true;
    if (node.type === 'getPageInput' || node.type === 'getPageOutput' || node.type === 'setPageOutput') return (node.type === 'getPageInput') === (direction === 'inputs') && node.properties.parameterId === id;
    if (node.type !== 'showUiPage' && !(direction === 'outputs' && (node.type === 'eventPage' || node.type === 'closeUiPage'))) return false;
    const pin = (direction === 'inputs' ? 'arg_' : 'out_') + id;
    return Object.hasOwn(node.properties, pin) || graph.links.some(link => link.fromNodeId === node.id && link.fromPinId === pin || link.toNodeId === node.id && link.toPinId === pin);
  });
}

function sourceOf(state: ProjectExtensions, adoption: ExtensionAdoption) {
  const resource = state.installed.find(item => item.id === adoption.packageId)?.resources.find(item => item.id === adoption.resourceId);
  return resource?.kind === 'page' ? pageContent(resource).pageInterface : undefined;
}

export function releasePageContract(project: Project, state: ProjectExtensions, adoption: ExtensionAdoption, declared: UiPageInterface | undefined, impacts: string[], replacement?: UiPageInterface, upgrading = false): Changes | undefined {
  const owned = adoption.interfaceChanges;
  if (!owned) return;
  const { slot } = adoption, address = 'ui:' + slot, definition = uiPageInterface(project, address);
  if (!definition) return;
  if (!supported(definition)) {
    impacts.push(`${pageName(slot)}的接口版本不受支持或包含恢复记录，保留作品现有的接口，不移除任何输入或返回结果。`);
    return;
  }
  const others = state.adoptions.filter(item => item !== adoption && item.slot === slot).map(item => ({ item, declaration: sourceOf(state, item) })).filter(other => other.declaration);
  const active = projectGraphs(project).filter(graph => !upgrading || graph.uiPageId !== address || graph.uiInstanceId !== adoption.schemeId);
  const graphs = [...active, ...state.adoptions.flatMap(item => item.previous.logic?.graphs ?? [])];
  const drafts = state.installed.flatMap(record => record.resources.flatMap(resource => resource.kind === 'page' && resource.local?.logic
    ? [{ graphs: resource.local.logic.graphs, declared: resource.slot === slot ? resource.local.pageInterface : undefined }] : []));
  const steps = flowPhases.flatMap(phase => gameFlowSteps(project, phase));
  const pending = changes();
  const adapter = definition.confirmationAdapter;
  const adapterOwned = owned.confirmationAdapter && sameProjectValue(adapter, declared?.confirmationAdapter);
  const adapterHeir = adapter && others.find(other => sameProjectValue(other.declaration?.confirmationAdapter, adapter));
  const preservingAdapter = adapter && (!adapterOwned || !!adapterHeir || sameProjectValue(adapter, replacement?.confirmationAdapter));
  const adapterPorts = directions.flatMap(direction => {
    const id = direction === 'inputs' ? adapter?.messageInputId : adapter?.confirmedOutputId;
    const index = definition[direction].findIndex(port => port.id === id);
    return index < 0 ? [] : [{ direction, index, parameter: structuredClone(definition[direction][index]) }];
  });
  let changed = false;
  for (const direction of directions) for (const id of owned[direction]) {
    if (isFixedConfirmationParameter(address, direction, id, definition)) continue;
    const original = declared?.[direction].find(port => port.id === id), current = definition[direction].find(port => port.id === id);
    if (!current) continue;
    const name = `${pageName(slot)}的${label(direction)}“${current.name}”`;
    if (!original || !sameProjectValue(original, current)) { impacts.push(`${name}已在作品中修改，保留为作品自己的接口。`); continue; }
    const next = replacement?.[direction].find(port => port.id === id);
    if (sameProjectValue(current, next)) { pending[direction].push(id); continue; }
    const heir = others.find(other => other.declaration![direction].some(port => port.id === id));
    if (heir) {
      const otherPort = heir.declaration![direction].find(port => port.id === id)!;
      if (sameProjectValue(otherPort, current)) {
        const transferred = heir.item.interfaceChanges ??= changes();
        if (!transferred[direction].includes(id)) transferred[direction].push(id);
        impacts.push(`${name}仍由另一方案的扩展页面提供。`);
      } else impacts.push(`${name}仍与另一扩展页共用，保留作品现有的定义和名称。`);
      continue;
    }
    if (preservingAdapter && id === (direction === 'inputs' ? adapter?.messageInputId : adapter?.confirmedOutputId) && !next) {
      impacts.push(`${name}仍被保留的确认调用映射使用，保留为作品自己的接口。`); continue;
    }
    const changingInput = direction === 'inputs' && !!next && !sameUiPageParameterContract(current, next);
    const uses = (graph: BlueprintGraph) => graphUses(project, graph, address, direction, id, changingInput);
    const references = uiPageInterfaceUsages(project, address, direction, id);
    const structured = scopedReferenceUses(project, { kind: direction === 'inputs' ? 'pageInput' : 'pageOutput', id, owner: { kind: 'page', id: address } });
    if (structured.some(found => !(found.path[0] === 'extensions' && found.path[1] === 'installed') && (found.path.includes('clickPlans') || found.path.includes('stack') || found.path.includes('confirmation')))) {
      impacts.push(`${name}仍被按钮步骤、属性来源或系统确认使用，保留为作品自己的接口。`); continue;
    }
    const controllerUse = references.find(use => use.kind === 'controller' && !(upgrading && use.ownerPage === slot && use.schemeId === adoption.schemeId));
    if (controllerUse) { impacts.push(`${name}仍被${controllerUse.label}使用，保留为作品自己的接口。`); continue; }
    const confirmationUses = direction === 'inputs' && references.some(use => use.kind === 'transform' || use.kind === 'button' && (changingInput || use.supplied));
    if (confirmationUses) { impacts.push(`${name}仍被二次确认或对象变换使用，保留为作品自己的接口。`); continue; }
    if (graphs.some(uses) || drafts.some(draft => !draft.declared?.[direction].some(port => port.id === id) && draft.graphs.some(uses))
      || direction === 'inputs' && steps.some(step => step.kind === 'page' && step.pageId === address && (changingInput || Object.hasOwn(step.inputs ?? {}, id)))) {
      impacts.push(`${name}仍被作品的蓝图或流程使用，保留为作品自己的接口。`); continue;
    }
    definition[direction] = definition[direction].filter(port => port.id !== id);
    changed = true;
    impacts.push(`移除不再使用的${name}。`);
  }
  if (owned.dialogActions && definition.dialogActions?.length) {
    const current = definition.dialogActions;
    const heir = others.find(other => other.declaration?.dialogActions?.length && sameDataDialogActions(other.declaration.dialogActions, current));
    if (!sameProjectValue(declared?.dialogActions, current)) {
      impacts.push(`${pageName(slot)}的弹窗选项已在作品中修改，保留现有定义。`);
    } else if (sameProjectValue(current, replacement?.dialogActions)) pending.dialogActions = true;
    else if (heir) (heir.item.interfaceChanges ??= changes()).dialogActions = true;
    else {
      delete definition.dialogActions;
      changed = true;
      impacts.push(`恢复采用前的${pageName(slot)}弹窗选项；若其他功能仍使用这些选项，本次更改不会应用。`);
    }
  }
  if (owned.confirmationAdapter && adapter) {
    if (!adapterOwned) impacts.push(`${pageName(slot)}的确认调用映射已在作品中修改，保留现有定义。`);
    else if (sameProjectValue(adapter, replacement?.confirmationAdapter)) pending.confirmationAdapter = true;
    else if (adapterHeir) (adapterHeir.item.interfaceChanges ??= changes()).confirmationAdapter = true;
    else if (!replacement?.confirmationAdapter && (upgrading || directions.some(direction => definition[direction].some(port => owned.created || owned[direction].includes(port.id))))) {
      definition.confirmationAdapter = structuredClone(adapter);
      for (const { direction, index, parameter } of adapterPorts) if (!definition[direction].some(port => port.id === parameter.id)) definition[direction].splice(Math.min(index, definition[direction].length), 0, parameter);
      changed = true;
      impacts.push(`${pageName(slot)}保留可编辑接口模式，不恢复隐式的固定提示或确认结果。`);
    } else {
      delete definition.confirmationAdapter;
      changed = true;
    }
  }
  if (owned.created) {
    if (replacement) pending.created = true;
    else if (others.length) (others[0].item.interfaceChanges ??= changes()).created = true;
    else if (!definition.confirmationAdapter && !definition.dialogActions?.length && directions.every(direction => definition[direction].every(port => isFixedConfirmationParameter(address, direction, port.id, definition))) && project.ui.pageInterfaces?.[address]) {
      delete project.ui.pageInterfaces![address];
      if (!Object.keys(project.ui.pageInterfaces!).length) delete project.ui.pageInterfaces;
    }
  }
  if (changed && project.ui.pageInterfaces?.[address]) project.ui.pageInterfaces[address] = definition;
  return pending;
}

export function replacePageContract(project: Project, state: ProjectExtensions, adoption: ExtensionAdoption, earlier: UiPageInterface | undefined, next: UiPageInterface | undefined, impacts: string[]) {
  const retained = releasePageContract(project, state, adoption, earlier, impacts, next, true);
  const added = addPageContract(project, adoption.slot, next, impacts);
  if (!added) { delete adoption.interfaceChanges; return; }
  if (retained?.created) added.created = true;
  if (retained?.dialogActions) added.dialogActions = true;
  if (retained?.confirmationAdapter) added.confirmationAdapter = true;
  for (const direction of directions) added[direction].push(...(retained?.[direction] ?? []));
  adoption.interfaceChanges = added;
}

export function keepPageContract(project: Project, state: ProjectExtensions, slot: ExtensionPageSlot, definition: UiPageInterface | undefined, impacts: string[], alreadyActive = false) {
  if (!definition) return;
  if (alreadyActive) {
    const current = uiPageInterface(project, 'ui:' + slot);
    if (!current || !supported(current)) throw new Error(`${pageName(slot)}正在使用的页面接口缺失、版本不受支持或保留着恢复记录，无法确认保留的内容。请先检查页面设置或从备份恢复。`);
    for (const direction of directions) for (const port of definition[direction]) {
      if (!current[direction].some(item => item.id === port.id && item.direction === port.direction)) throw new Error(`${pageName(slot)}正在使用的${label(direction)}“${port.name}”已缺失或方向不符，不能解除关联。请先检查页面设置或从备份恢复。`);
    }
    if (definition.dialogActions?.length && !sameDataDialogActions(definition.dialogActions, current.dialogActions)) throw new Error(`${pageName(slot)}的弹窗选项与页面副本不兼容，不能解除关联。`);
    if (definition.confirmationAdapter && !current.confirmationAdapter) throw new Error(`${pageName(slot)}正在使用的确认调用映射已缺失，不能解除关联。请先检查页面接口。`);
    const adapterProblem = confirmationAdapterProblem(current);
    if (adapterProblem) throw new Error(`${pageName(slot)}的确认调用映射无效，不能解除关联：${adapterProblem}`);
  } else addPageContract(project, slot, definition, impacts);
  for (const item of state.adoptions) {
    const owned = item.interfaceChanges;
    if (item.slot !== slot || !owned) continue;
    for (const direction of directions) owned[direction] = owned[direction].filter(id => !definition[direction].some(port => port.id === id));
    if (definition.dialogActions?.length) delete owned.dialogActions;
    if (definition.confirmationAdapter) delete owned.confirmationAdapter;
    delete owned.created;
  }
  impacts.push(`${pageName(slot)}的输入和返回结果随页面副本保留为作品自己的共享接口。`);
}

export function syncPageContract(project: Project, slot: ExtensionPageSlot) {
  const address = 'ui:' + slot;
  if (!supported(uiPageInterface(project, address))) return;
  for (const graph of projectGraphs(project)) for (const node of graph.nodes) {
    if (!isUiPageInterfaceNode(node.type) || uiPageNodeContractId(graph, node) !== address) continue;
    const pins = uiPageNodePins(project, graph, node);
    if (pins && !sameProjectValue(pins, node.pins)) node.pins = pins;
  }
}
