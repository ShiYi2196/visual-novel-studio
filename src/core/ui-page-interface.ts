import { effectiveUiComponents, makeId, maxBlueprintInputs, maxBlueprintOutputs, uiPageInterfaceVersion, type BlueprintGraph, type BlueprintNode, type BlueprintPin, type BlueprintValue, type Project, type UiComponent, type UiPageInterface, type UiPageParameter } from './model';
import { projectGraphs } from './project-resources';
import { uiPage } from './ui-pages';
import { gameFlowSteps } from './game-flow-graph';
import { gameFlowPhaseNames, type GameFlowPhase } from './game-flow-schema';
import { blueprintPageOpening } from './ui-page-opening';
import { componentName, uiPageNames } from './ui-names';
import type { UiControllerRoute, UiControllerSlotSource } from './ui-controller-schema';
import { baseConfirmationInterface, confirmationInputPinId, confirmationPageInterface, dataDialogInterface, defaultConfirmationPageId, isFixedConfirmationParameter, systemConfirmationInterface, systemConfirmationKeys, systemConfirmationNames, systemConfirmationNeedsDefault } from './ui-confirmation';
import { equalBlueprintValues, isUiTransform } from './ui-transform-value';
import { popupPortUsages, type PopupPortUsage } from './ui-popup-port-usage';
import { dialogActionUsages } from './ui-popup-results';
import { requireProjectFormat, sceneInteractionProjectFormat, uiConfirmationProjectFormat } from './project-format';
import { uiValueTypeMatches } from './ui-value-stack-schema';
import { confirmationMessageParameterId } from './ui-dialog-contract';

export { uiPageInterfaceVersion };
export const uiPageParameterTypes = { boolean: '开关', number: '数值', string: '文字', asset: '素材', scene: '场景', character: '角色', story: '剧情位置', ui: '页面', component: '控件', uiTransform: '界面变换' } as const;
export const uiPageLifecyclePhases = {
  created: { name: '页面创建时', hint: '实例创建后、显示事件前执行一次。输入已固定，页面状态已可用；重新显示或读档不会再次创建。' },
  focusGained: { name: '页面获得焦点时', hint: '成为最上层可交互页面时执行。模态子页关闭后可再次获得焦点；不是控件的鼠标悬停。' },
  focusLost: { name: '页面失去焦点时', hint: '被其他页面或系统菜单遮挡，或普通关闭前执行；强制退出直接派发关闭完成。页面仍打开时，失焦不会清空实例状态。' },
  closeRequested: { name: '请求关闭页面时', hint: '普通完成／取消请求会先执行这里。可等待确认，再用“阻止本次关闭”保留页面。父页关闭、流程跳转、读档替换不允许阻止。' },
  closed: { name: '页面关闭完成时', hint: '实例已经失效，结果为只读快照；可写作品状态，不能再读写已释放的页面状态或启动页面任务。等待调用者只恢复一次。' },
} as const;
export type UiPageLifecyclePhase = keyof typeof uiPageLifecyclePhases;
export const uiPageInterfaceCatalog = {
  eventPage: { keywords: ["Page Lifecycle","OnCreate","OnFocus","OnBlur","OnCloseRequested","OnClosed","页面事件","创建","销毁"], name: '页面生命周期事件', category: '界面与动画' as const, hint: '内置模板与新增页面共用创建、焦点、关闭请求和关闭完成事件。页面显示继续使用原有“页面显示时”。' },
  getPageInput: { keywords: ["Get Page Input","页面参数","输入快照"], name: '读取页面输入', category: '复用与参数' as const, hint: '读取打开当前页面时的类型化输入快照。不是作品变量，也不会随调用者后来改值。' },
  getPageOutput: { keywords: ["Get Page Output","返回值","结果快照"], name: '读取页面结果', category: '复用与参数' as const, hint: '读取本实例已写入的类型化结果；未写入时使用接口默认值。关闭完成事件读取关闭快照。' },
  setPageOutput: { keywords: ["Set Page Output","设置返回值","暂存结果"], name: '设置页面结果', category: '复用与参数' as const, hint: '设置本实例的类型化返回结果。只有正常完成才交给等待者；取消使用输出默认值。' },
  preventPageClose: { keywords: ["Prevent Close","Cancel Close","否决关闭","关闭确认"], name: '阻止本次关闭', category: '界面与动画' as const, hint: '仅在当前页面的关闭请求事件链中有效。可先等待确认；不阻止父页面关闭或流程退出。' },
};
export function uiPageInterface(project: Project, pageId: string): UiPageInterface | undefined {
  const authored = project.ui.pageInterfaces?.[pageId];
  return pageId === defaultConfirmationPageId ? systemConfirmationInterface(authored) : authored;
}
export function uiPageInterfaceKnown(definition: UiPageInterface | undefined) { return !definition || definition.version === uiPageInterfaceVersion; }
export function needsUiPageInput(parameter: UiPageParameter) {
  return parameter.required && parameter.defaultValue === undefined;
}
export const sameUiPageParameterContract = (first: UiPageParameter, second: UiPageParameter) => first.direction === second.direction && first.dataType === second.dataType && first.required === second.required && equalBlueprintValues(first.defaultValue, second.defaultValue);
type PageNode = Pick<BlueprintNode, 'properties'> & Partial<Pick<BlueprintNode, 'type'>>;
export function uiPageNodeContractId(graph: BlueprintGraph, node: PageNode): string {
  if (node.type === 'confirmMessage' || node.type === 'openDataDialog' || node.type === 'finishDataDialog') return uiPageNodePageId(graph, node);
  return String(node.properties.interfacePageId || node.properties.pageId || graph.uiPageId || '');
}
export function uiPageNodePageId(graph: BlueprintGraph, node: PageNode): string { return String(node.properties.pageId || (node.type === 'confirmMessage' || node.type === 'openDataDialog' ? defaultConfirmationPageId : graph.uiPageId) || ''); }
export function uiPageParameterDefault(parameter: Pick<UiPageParameter, 'dataType' | 'defaultValue'>): BlueprintValue {
  const value = parameter.defaultValue ?? (parameter.dataType === 'number' ? 0 : parameter.dataType === 'boolean' ? false : parameter.dataType === 'uiTransform' ? {} : '');
  return typeof value === 'object' ? { ...value } : value;
}
export function validUiPageParameterValue(type: UiPageParameter['dataType'], value: unknown): value is BlueprintValue {
  if (type === 'uiTransform') return isUiTransform(value);
  if (type === 'story') return uiValueTypeMatches(type, value);
  return type === 'number' ? typeof value === 'number' && Number.isFinite(value) : typeof value === (type === 'boolean' ? 'boolean' : 'string');
}
export function uiPageOutputDefaults(project: Project, pageId: string) { return Object.fromEntries((uiPageInterface(project, pageId)?.outputs ?? []).map(parameter => [parameter.id, uiPageParameterDefault(parameter)])); }
export function uiPageInputProblem(project: Project, pageId: string, parameter: UiPageParameter, value: unknown): string | undefined {
  if (!validUiPageParameterValue(parameter.dataType, value)) return `页面输入「${parameter.name}」类型不匹配。`;
  if (typeof value !== 'string' || !value) return;
  const kind = parameter.dataType;
  const exists = kind === 'asset' ? project.assets.some(item => item.id === value) : kind === 'scene' ? project.scenes.some(item => item.id === value)
    : kind === 'character' ? project.characters.some(item => item.id === value) : kind === 'ui' ? !!uiPage(project, value)
    : kind === 'story' ? project.nodes.some(item => item.id === value && item.kind === 'passage')
    : kind === 'component' ? project.ui.customPages.find(page => page.id === pageId)?.components.some(item => item.id === value) : true;
  if (!exists) return `页面输入「${parameter.name}」引用的内容不存在或不属于该页面。`;
}
export function uiPageInputValues(project: Project, pageId: string, supplied: Record<string, BlueprintValue> = {}, system = false, confirmation: boolean | 'data' = false): Record<string, BlueprintValue> {
  const definition = confirmation === 'data' ? dataDialogInterface(project, pageId) : confirmation ? confirmationPageInterface(project, pageId) : uiPageInterface(project, pageId);
  if (!uiPageInterfaceKnown(definition)) throw new Error('页面接口版本不受支持，请先明确恢复接口。');
  // Legacy flow steps could pass untyped named inputs before author interfaces existed.
  if (!definition) return Object.fromEntries(Object.entries(supplied).map(([id, value]) => [id, typeof value === 'object' ? { ...value } : value]));
  const values: Record<string, BlueprintValue> = {};
  for (const parameter of definition?.inputs ?? []) {
    if (needsUiPageInput(parameter) && !Object.hasOwn(supplied, parameter.id)) throw new Error('缺少页面输入「' + parameter.name + '」。' + (system ? '系统打开需要接口默认值。' : ''));
    const value = Object.hasOwn(supplied, parameter.id) ? supplied[parameter.id] : uiPageParameterDefault(parameter);
    if (!validUiPageParameterValue(parameter.dataType, value)) throw new Error('页面输入「' + parameter.name + '」类型不匹配。');
    if (parameter.dataType === 'story' && value !== '' && !project.nodes.some(node => node.kind === 'passage' && node.id === value)) throw new Error('页面输入「' + parameter.name + '」引用的剧情段落不存在。');
    values[parameter.id] = typeof value === 'object' ? { ...value } : value;
  }
  for (const id of Object.keys(supplied)) if (!definition?.inputs.some(parameter => parameter.id === id)) throw new Error('页面输入定义已不存在：' + id);
  return values;
}
export function uiPageContractProblem(project: Project, pageId: string, contractId: string): string | undefined {
  const actual = uiPageInterface(project, pageId), expected = uiPageInterface(project, contractId);
  if (!uiPage(project, pageId) || !uiPage(project, contractId)) return '页面或接口声明页已不存在。';
  if (!uiPageInterfaceKnown(actual) || !uiPageInterfaceKnown(expected)) return '页面接口版本不受支持，请先明确恢复接口。';
  for (const direction of ['inputs', 'outputs'] as const) for (const parameter of expected?.[direction] ?? []) {
    const found = actual?.[direction].find(item => item.id === parameter.id);
    if (!found || found.dataType !== parameter.dataType) return '目标页面与声明接口的' + (direction === 'inputs' ? '输入' : '输出') + '「' + parameter.name + '」不兼容。';
  }
}
const pin = (id: string, name: string, direction: BlueprintPin['direction'], dataType: BlueprintPin['dataType'] = 'exec', defaultValue?: BlueprintValue): BlueprintPin => ({ id, name, direction, dataType, required: false, ...(defaultValue === undefined ? {} : { defaultValue }) });
export function isUiPageInterfaceNode(type: BlueprintNode['type']) { return ['showUiPage', 'closeUiPage', 'confirmMessage', 'openDataDialog', 'finishDataDialog', ...Object.keys(uiPageInterfaceCatalog)].includes(type); }
export function uiPageNodePins(project: Project, graph: BlueprintGraph, node: BlueprintNode): BlueprintPin[] | undefined {
  if (!isUiPageInterfaceNode(node.type)) return;
  const pageId = uiPageNodeContractId(graph, node), definition = node.type === 'confirmMessage' ? confirmationPageInterface(project, pageId) : node.type === 'openDataDialog' || node.type === 'finishDataDialog' ? dataDialogInterface(project, pageId) : uiPageInterface(project, pageId);
  if (!uiPageInterfaceKnown(definition) || pageId && !uiPage(project, pageId)) return;
  const input = pin('exec_in', '执行', 'input'), output = pin('exec_out', node.type === 'finishDataDialog' ? '已请求关闭' : '完成', 'output'), page = pin('pageId', '页面', 'input', 'ui', uiPageNodePageId(graph, node));
  if (node.type === 'openDataDialog') return [input,
    ...(definition?.inputs ?? []).map(parameter => ({ ...parameter, id: 'arg_' + parameter.id, direction: 'input' as const })),
    output, pin('actionId', '选项标识', 'output', 'string', ''), pin('reason', '关闭原因', 'output', 'string', ''),
    ...(definition?.outputs ?? []).map(parameter => ({ ...parameter, id: 'out_' + parameter.id, direction: 'output' as const, required: false, defaultValue: uiPageParameterDefault(parameter) }))];
  if (node.type === 'finishDataDialog') return [input,
    ...(definition?.outputs ?? []).map(parameter => ({ ...parameter, id: 'out_' + parameter.id, direction: 'input' as const, required: false, defaultValue: undefined })), output];
  if (node.type === 'confirmMessage') return [input,
    ...(definition?.inputs ?? []).map(parameter => parameter.id === confirmationMessageParameterId(definition) ? pin('message', parameter.name, 'input', 'string', '确认继续吗？') : { ...parameter, id: confirmationInputPinId(parameter.id, definition), direction: 'input' as const }),
    pin('yes', '确定', 'output'), pin('no', '取消', 'output'),
    ...(definition?.outputs ?? []).map(parameter => ({ ...parameter, id: 'out_' + parameter.id, direction: 'output' as const, required: false, defaultValue: uiPageParameterDefault(parameter) }))];
  if (node.type === 'showUiPage') return [input, page, pin('wait', '等待关闭', 'input', 'boolean', blueprintPageOpening(project, pageId, node).wait), pin('modalMode', '底层输入', 'input', 'string', 'page'),
    ...(definition?.inputs ?? []).map(parameter => ({ ...parameter, id: 'arg_' + parameter.id, direction: 'input' as const })),
    ...(node.properties.pageId === 'ui:save' || graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'pageId') ? [pin('saveMode', '存读档用途', 'input', 'string', 'load')] : []),
    output, pin('result', '关闭文字（兼容）', 'output', 'string', ''), pin('reason', '关闭原因', 'output', 'string', ''),
    ...(definition?.outputs ?? []).map(parameter => ({ ...parameter, id: 'out_' + parameter.id, direction: 'output' as const, required: false, defaultValue: uiPageParameterDefault(parameter) }))];
  if (node.type === 'closeUiPage') return [input, page, pin('result', '关闭文字（兼容）', 'input', 'string', '完成'), pin('reason', '关闭原因', 'input', 'string', 'completed'),
    ...(definition?.outputs ?? []).map(parameter => ({ ...parameter, id: 'out_' + parameter.id, direction: 'input' as const, required: false, defaultValue: undefined })), output];
  if (node.type === 'eventPage') return [pin('exec', '执行', 'output'), pin('result', '关闭文字（兼容）', 'output', 'string', ''), pin('reason', '原因', 'output', 'string', ''),
    ...(definition?.outputs ?? []).map(parameter => ({ ...parameter, id: 'out_' + parameter.id, direction: 'output' as const, required: false, defaultValue: uiPageParameterDefault(parameter) }))];
  if (node.type === 'preventPageClose') return [input, page, output];
  const parameter = (node.type === 'getPageInput' ? definition?.inputs : definition?.outputs)?.find(parameter => parameter.id === node.properties.parameterId);
  // Keep the last known value pin when a definition goes missing. It remains repairable.
  const previous = node.pins.find(pin => pin.id === 'value');
  const value = pin('value', parameter?.name ?? previous?.name ?? '值', node.type === 'setPageOutput' ? 'input' : 'output', parameter?.dataType ?? previous?.dataType ?? 'string', parameter ? uiPageParameterDefault(parameter) : previous?.defaultValue);
  return node.type === 'setPageOutput' ? [input, page, value, output] : [page, value];
}
type ControllerPortUsage = { kind: 'controller'; key: string; label: string; links: 0; open: boolean; ownerPage: UiComponent['page']; schemeId?: string };
type ConfirmationPortUsage = { kind: 'button' | 'transform' | 'system'; key: string; label: string; links: 0; supplied: boolean };
export type UiPageInterfaceUsage = ControllerPortUsage | ConfirmationPortUsage | PopupPortUsage | ({ key: string; label: string; links: number } & ({ kind: 'node'; graphId: string; nodeId: string } | { kind: 'flow'; phase: GameFlowPhase; stepId: string }));

function confirmationPortUsages(project: Project, pageId: string, direction?: 'inputs' | 'outputs', parameterId?: string): ConfirmationPortUsage[] {
  const usages: ConfirmationPortUsage[] = [];
  if (direction === 'outputs') return usages;
  const scan = (components: UiComponent[], scope: string, scopeName: string) => {
    for (const component of components) {
      if (component.transformInput?.pageId === pageId && (!parameterId || component.transformInput.parameterId === parameterId)) {
        usages.push({ kind: 'transform', key: `transform/${scope}/${component.id}`, label: `${scopeName} · ${componentName(component)} · 位置与大小整卡关联`, links: 0, supplied: true });
      }
      const call = component.confirmBeforeClick;
      if (call && (call.pageId || defaultConfirmationPageId) === pageId) {
        const supplied = !!parameterId && Object.hasOwn(call.inputs ?? {}, parameterId);
        usages.push({ kind: 'button', key: `confirm/${scope}/${component.id}`, label: `${scopeName} · ${componentName(component)} · 执行前二次确认${parameterId ? supplied ? '（已填实参）' : '（使用接口默认值）' : ''}`, links: 0, supplied });
      }
    }
  };
  scan(project.ui.components, 'base', '基础界面');
  for (const scheme of project.ui.instances ?? []) scan(scheme.components, scheme.id, `界面方案“${scheme.name}”`);
  for (const page of project.ui.customPages) scan(page.components, page.id, `自定义页面“${page.name}”`);
  for (const prefab of project.ui.prefabs ?? []) scan(prefab.components, 'prefab/' + prefab.id, `预制体“${prefab.name}”`);
  for (const instance of project.ui.prefabInstances ?? []) scan(instance.baseline.components, 'prefab-instance/' + instance.id, `预制体实例“${instance.baseline.name}”的更新基准`);
  for (const key of systemConfirmationKeys) {
    const route = project.ui.confirmation?.routes?.[key];
    if (route && (route.pageId || defaultConfirmationPageId) === pageId) usages.push({ kind: 'system', key: 'confirm-route/' + key, label: `系统确认项 · ${systemConfirmationNames[key]}${route.enabled === false ? '（已关闭）' : ''}`, links: 0, supplied: parameterId ? Object.hasOwn(route.inputs ?? {}, parameterId) : !!Object.keys(route.inputs ?? {}).length });
  }
  return usages;
}

function controllerPortUsages(project: Project, pageId: string, direction?: 'inputs' | 'outputs', parameterId?: string, assetKind?: 'image' | 'video'): ControllerPortUsage[] {
  const { ui } = project, usages: ControllerPortUsage[] = [];
  const schemes = assetKind ? (ui.instances ?? []).map(scheme => new Map(effectiveUiComponents({ ...ui, activeInstanceId: scheme.id }).map(component => [component.id, component]))) : [];
  const base = assetKind ? new Map(ui.components.map(component => [component.id, component])) : undefined;
  const scan = (components: readonly UiComponent[], scopeId: string, scopeName: string, options: { local?: ReadonlyMap<string, UiComponent>; customName?: string; schemeId?: string } = {}) => {
    for (const owner of components) {
      if (!owner.controller) continue;
      const consider = (slot: UiControllerRoute | UiControllerSlotSource, index: number) => {
        if (slot.kind !== 'pageInput' && slot.kind !== 'pageOutput' || slot.pageId !== pageId || direction && slot.kind !== (direction === 'inputs' ? 'pageInput' : 'pageOutput') || parameterId !== undefined && slot.parameterId !== parameterId) return;
        const open = !('targetId' in slot);
        if (assetKind) {
          if (!('targetId' in slot)) return;
          const mismatches = (target?: UiComponent) => target?.page === owner.page && target.kind !== assetKind;
          if (!mismatches(options.local?.get(slot.targetId)) && (options.customName || !schemes.some(byId => byId.get(owner.id) === owner && mismatches(byId.get(slot.targetId))))) return;
        }
        const label = `${scopeName} · ${options.customName ?? uiPageNames[owner.page]} · 控制器“${componentName(owner)}” · ${open ? '待接槽位' : '联动'} ${index + 1}`;
        usages.push({ kind: 'controller', key: JSON.stringify([scopeId, owner.id, open, index]), label, links: 0, open, ownerPage: owner.page, schemeId: options.schemeId });
      };
      owner.controller.routes.forEach(consider);
      owner.controller.openSlots?.forEach(consider);
    }
  };
  scan(ui.components, 'base', '基础界面', { local: base, schemeId: 'base' });
  for (const page of ui.customPages) scan(page.components, 'page:' + page.id, '自定义页面', { local: assetKind ? new Map(page.components.map(component => [component.id, component])) : undefined, customName: page.name });
  for (const scheme of ui.instances ?? []) scan(scheme.components, 'scheme:' + scheme.id, `界面方案“${scheme.name}”`, { schemeId: scheme.id });
  return usages;
}

export function uiControllerPagePortEditProblem(project: Project, pageId: string, direction?: 'inputs' | 'outputs', parameterId?: string, next?: UiPageParameter): string | undefined {
  const current = direction && uiPageInterface(project, pageId)?.[direction].find(parameter => parameter.id === parameterId);
  const definition = uiPageInterface(project, pageId);
  if (direction && parameterId && isFixedConfirmationParameter(pageId, direction, parameterId, definition)
    && (!next || !current || next.name !== current.name || !sameUiPageParameterContract(current, next))) return '这是系统确认框的固定基础接口，不能修改或删除。请新增自己的输入或结果。';
  const mapped = direction === 'inputs' ? definition?.confirmationAdapter?.messageInputId : direction === 'outputs' ? definition?.confirmationAdapter?.confirmedOutputId : undefined;
  if (mapped && mapped === parameterId && (!next || next.dataType !== current?.dataType)) return '确认调用映射仍使用此参数。请先在「确认调用映射」解除或更换关联，再删除或改变类型。';
  if (direction === 'inputs' && next?.required && next.defaultValue === undefined && systemConfirmationNeedsDefault(project, pageId, next.id, next.dataType)) return `缺少页面输入「${next.name}」。系统打开需要接口默认值，或先在每项使用此页的系统路由中指定来源。`;
  const requiresNewArgument = direction === 'inputs' && next?.required && next.defaultValue === undefined && (!current?.required || current.defaultValue !== undefined);
  if (!next || !current || next.dataType !== current.dataType || requiresNewArgument) {
    const stack = popupPortUsages(project, pageId, direction, parameterId).find(use => requiresNewArgument ? use.callArgument && !use.supplied || current && current.dataType !== next?.dataType && use.supplied : use.supplied);
    if (stack) return `${stack.label}仍${requiresNewArgument && !stack.supplied ? '使用页面输入默认值' : '引用此页面接口'}。请先调整该处，再修改接口。`;
    const dependencies = confirmationPortUsages(project, pageId, direction, parameterId);
    const system = dependencies.find(use => use.kind === 'system' && use.supplied && (!requiresNewArgument || current && current.dataType !== next?.dataType));
    if (system) return `${system.label}引用了此页面输入。请先在「作品设置 → 全局界面」解除系统确认路由的实参。`;
    const use = dependencies.find(use => use.kind === 'transform' || use.kind === 'button' && (requiresNewArgument ? !use.supplied : use.supplied || !direction));
    if (use) return `${use.label}引用了此页面接口。请先${use.kind === 'transform' ? '解除位置与大小的界面变换关联' : '修改该按钮的确认框或实参'}，再做此修改。`;
  }
  const compatibleSource = !!next && !!current && current.dataType === next.dataType && !requiresNewArgument;
  const changedAsset = direction === 'inputs' && next?.dataType === 'asset' && !!next.defaultValue && next.defaultValue !== current?.defaultValue;
  if (compatibleSource && !changedAsset) return;
  const asset = changedAsset ? project.assets.find(asset => asset.id === next?.defaultValue) : undefined;
  const mediaKind = asset?.kind === 'image' || asset?.kind === 'video' ? asset.kind : undefined;
  const use = controllerPortUsages(project, pageId, direction, parameterId, compatibleSource ? mediaKind : undefined)[0];
  if (use) return `${use.label}引用了${direction === 'inputs' ? '此页面输入' : direction === 'outputs' ? '此页面结果' : '此页面接口'}（${pageId}）。请先在控制器中${use.open ? '移除该待接槽位' : '解除该联动（如果保留为待接槽位，还需移除槽位）'}，再做此修改。`;
}
export function uiPageInterfaceUsages(project: Project, pageId: string, direction?: 'inputs' | 'outputs', parameterId?: string): UiPageInterfaceUsage[] {
  const nodes: UiPageInterfaceUsage[] = projectGraphs(project).flatMap(graph => graph.nodes.filter(node => isUiPageInterfaceNode(node.type) && uiPageNodeContractId(graph, node) === pageId).flatMap(node => {
    const selected = node.type === 'getPageInput' ? direction !== 'outputs' : ['getPageOutput', 'setPageOutput'].includes(node.type) ? direction !== 'inputs' : ['showUiPage', 'confirmMessage', 'openDataDialog'].includes(node.type) || direction !== 'inputs' && ['closeUiPage', 'eventPage', 'finishDataDialog'].includes(node.type);
    if (!selected || parameterId && ['getPageInput', 'getPageOutput', 'setPageOutput'].includes(node.type) && node.properties.parameterId !== parameterId) return [];
    const inputId = node.type === 'confirmMessage' ? confirmationInputPinId(parameterId ?? '', confirmationPageInterface(project, pageId)) : 'arg_' + parameterId;
    const ids = new Set(parameterId ? [['showUiPage', 'confirmMessage', 'openDataDialog'].includes(node.type) && direction === 'inputs' ? inputId : 'out_' + parameterId, 'value'] : node.pins.map(pin => pin.id));
    const links = graph.links.filter(link => link.fromNodeId === node.id && ids.has(link.fromPinId) || link.toNodeId === node.id && ids.has(link.toPinId));
    return [{ kind: 'node' as const, key: graph.id + '/' + node.id, label: graph.name + ' · ' + node.name, graphId: graph.id, nodeId: node.id, links: links.length }];
  }));
  const steps: UiPageInterfaceUsage[] = direction === 'outputs' ? [] : (['beforeTitle', 'beforeNewGame'] as const).flatMap(phase => gameFlowSteps(project, phase).filter(step => step.kind === 'page' && step.pageId === pageId).map(step => ({ kind: 'flow' as const, key: 'flow/' + step.id, phase, stepId: step.id, label: gameFlowPhaseNames[phase] + ' · ' + (step.name || uiPage(project, pageId)?.name || pageId) + (parameterId && step.kind === 'page' && Object.hasOwn(step.inputs ?? {}, parameterId) ? '（已填实参）' : '（使用接口默认值）'), links: 0 })));
  return [...nodes, ...steps, ...controllerPortUsages(project, pageId, direction, parameterId), ...confirmationPortUsages(project, pageId, direction, parameterId), ...popupPortUsages(project, pageId, direction, parameterId)];
}

function guardGamePresetPort(project: Project, pageId: string, direction?: 'inputs' | 'outputs', parameterId?: string, next?: UiPageParameter) {
  const presets = project.gamePresets?.filter(preset => preset.pageId === pageId) ?? [];
  if (!presets.length) return;
  const previous = direction && uiPageInterface(project, pageId)?.[direction].find(parameter => parameter.id === parameterId);
  if (previous && next && sameUiPageParameterContract(previous, next)) return;
  const calls = project.nodes.filter(node => node.kind === 'minigame' && node.template === 'preset' && presets.some(preset => preset.id === node.presetId));
  if (!direction) throw new Error(`页面接口仍被玩法预设“${presets[0].name}”使用，不能重置。`);
  if (direction === 'inputs' && parameterId) {
    const supplied = presets.find(preset => Object.hasOwn(preset.inputs ?? {}, parameterId));
    if (supplied && (!next || next.dataType !== (previous && previous.dataType))) throw new Error(`玩法预设“${supplied.name}”仍有此输入值，请先清除该值。`);
    const arranged = presets.find(preset => preset.editorLayout?.sections.some(section => section.fields.some(field => field.inputId === parameterId)));
    if (arranged && (!next || previous && next.dataType !== previous.dataType)) throw new Error(`玩法预设“${arranged.name}”的填写页仍使用此输入，请先从编排中移除。`);
  }
  for (const node of calls) {
    if (node.kind !== 'minigame' || !parameterId) continue;
    if (direction === 'outputs' && Object.hasOwn(node.presetOutputs ?? {}, parameterId) && (!next || next.dataType !== (previous && previous.dataType))) throw new Error(`剧情“${node.name}”仍接收此结果，请先解除结果绑定。`);
    if (direction === 'inputs') {
      const preset = presets.find(item => item.id === node.presetId), supplied = { ...preset?.inputs, ...node.presetInputs };
      if ((!next || next.dataType !== (previous && previous.dataType)) && Object.hasOwn(supplied, parameterId)
        || next?.required && next.defaultValue === undefined && !Object.hasOwn(supplied, parameterId)) throw new Error(`修改会让剧情“${node.name}”的玩法调用缺少输入或类型不匹配，请先处理调用。`);
    }
  }
}
function editableInterface(project: Project, pageId: string): UiPageInterface {
  if (!uiPage(project, pageId)) throw new Error('页面已不存在。');
  const definition = uiPageInterface(project, pageId);
  if (!uiPageInterfaceKnown(definition)) throw new Error('未知版本不可自动修改，请先明确恢复。');
  return definition ?? { version: uiPageInterfaceVersion, inputs: [], outputs: [] };
}
function guardAdoptedParameter(project: Project, pageId: string, direction?: 'inputs' | 'outputs', id?: string, next?: UiPageParameter) {
  const state = project.extensions;
  if (!state) return;
  for (const adoption of state.adoptions) {
    if (pageId !== 'ui:' + adoption.slot) continue;
    const source = state.installed.find(item => item.id === adoption.packageId);
    const resource = source?.resources.find(item => item.kind === 'page' && item.id === adoption.resourceId);
    if (resource?.kind !== 'page') continue;
    const definition = (resource.local ?? resource.baseline).pageInterface;
    if (!definition || !(definition.inputs.length || definition.outputs.length)) continue;
    const port = direction && definition[direction].find(item => item.id === id);
    if (direction && (!port || next && sameUiPageParameterContract(port, next))) continue;
    throw new Error(`扩展“${source!.name}”的“${resource.name}”正在使用${port ? '页面参数“' + port.name + '”' : '此页面接口'}。请先恢复原页，或保留内容并解除关联，再修改接口。`);
  }
}
export function changeUiPageParameter(project: Project, pageId: string, direction: 'inputs' | 'outputs', parameter: UiPageParameter, creating = false) {
  const definition = editableInterface(project, pageId), parameters = definition[direction], name = parameter.name.trim();
  if (direction === 'outputs' && definition.dialogActions?.length && (parameter.id === 'reason' || parameter.id === 'actionId')) throw new Error('此标识已由弹窗内置结果占用。');
  if (!name || name.length > 120 || parameters.some(other => other.id !== parameter.id && other.name === name)) throw new Error('请输入当前接口内未使用的名称，最多 120 字。');
  if (parameter.defaultValue !== undefined && !validUiPageParameterValue(parameter.dataType, parameter.defaultValue)) throw new Error('接口默认值与声明类型不匹配。');
  if (parameter.dataType === 'story' && parameter.defaultValue && !project.nodes.some(node => node.kind === 'passage' && node.id === parameter.defaultValue)) throw new Error('接口默认值引用的剧情段落不存在。');
  if (creating ? parameters.some(other => other.id === parameter.id) || parameters.length >= (direction === 'inputs' ? maxBlueprintInputs : maxBlueprintOutputs) : !parameters.some(other => other.id === parameter.id)) throw new Error('参数已不存在、标识重复或达到数量上限。');
  const next = { ...parameter, ...(typeof parameter.defaultValue === 'object' ? { defaultValue: { ...parameter.defaultValue } } : {}), name, direction: direction === 'inputs' ? 'input' as const : 'output' as const, required: direction === 'inputs' && parameter.required };
  guardAdoptedParameter(project, pageId, direction, parameter.id, next);
  guardGamePresetPort(project, pageId, direction, parameter.id, next);
  const problem = uiControllerPagePortEditProblem(project, pageId, direction, parameter.id, next);
  if (problem) throw new Error(problem);
  (project.ui.pageInterfaces ??= {})[pageId] = { ...definition, [direction]: creating ? [...parameters, next] : parameters.map(other => other.id === parameter.id ? next : other) };
  if (next.dataType === 'uiTransform') requireProjectFormat(project, uiConfirmationProjectFormat);
  if (next.dataType === 'story') requireProjectFormat(project, sceneInteractionProjectFormat);
  return next;
}
export function createUiPageParameter(project: Project, pageId: string, direction: 'inputs' | 'outputs', name: string, dataType: UiPageParameter['dataType']) {
  return changeUiPageParameter(project, pageId, direction, { id: makeId('pageparam'), name, dataType, direction: direction === 'inputs' ? 'input' : 'output', required: false, defaultValue: uiPageParameterDefault({ dataType }) }, true);
}
export function removeUiPageParameter(project: Project, pageId: string, direction: 'inputs' | 'outputs', parameterId: string) {
  const definition = editableInterface(project, pageId);
  guardAdoptedParameter(project, pageId, direction, parameterId);
  guardGamePresetPort(project, pageId, direction, parameterId);
  const problem = uiControllerPagePortEditProblem(project, pageId, direction, parameterId);
  if (problem) throw new Error(problem);
  (project.ui.pageInterfaces ??= {})[pageId] = { ...definition, [direction]: definition[direction].filter(parameter => parameter.id !== parameterId) };
}
export function recoverUiPageInterface(project: Project, pageId: string) {
  guardAdoptedParameter(project, pageId);
  guardGamePresetPort(project, pageId);
  const problem = uiControllerPagePortEditProblem(project, pageId);
  if (problem) throw new Error(problem);
  const old = project.ui.pageInterfaces?.[pageId];
  for (const action of old?.dialogActions ?? []) {
    const [use] = dialogActionUsages(project, pageId, action.id);
    if (use) throw new Error(`${use}仍引用弹窗选项「${action.label}」。请先调整该处，再恢复页面接口。`);
  }
  const recovered = pageId === defaultConfirmationPageId ? baseConfirmationInterface() : { version: uiPageInterfaceVersion, inputs: [], outputs: [] };
  (project.ui.pageInterfaces ??= {})[pageId] = { ...recovered, recovery: JSON.stringify(old ?? null) };
}

export const uiPageClosedOperations = ['getUiObject', 'getUiObjectComponent', 'showUiPage', 'closeUiPage', 'preventPageClose', 'setPageOutput', 'delay', 'confirmMessage', 'openDataDialog', 'finishDataDialog', 'runClickPlan', 'uiAction', 'switchScene', 'startDialogue', 'sceneAction', 'savedAction', 'effect', 'showBackground', 'showCharacter', 'hideCharacter', 'showChapter', 'camera', 'shake', 'getUiControlOption', 'editUiControlOptions', 'focusUiComponent', 'setUiControlRange', 'resetUiControlRange', 'setUiProperty', 'getUiProperty', 'getUiDefault', 'resetUiProperty', 'animateUiProperty', 'playUiAnimation', 'playUiAnimationPreset', 'stopUiAnimation', 'stopUiAnimationPlayback', 'resetUiComponent', 'playUiVideo', 'pauseUiVideo', 'stopUiVideo', 'playSpine', 'pauseSpine', 'setSpineSpeed', 'startTask', 'debounce', 'waitTask', 'finishMinigame', 'getMinigameValue', 'setMinigameValue'] as const;
export function uiPageClosedOperationProblem(node: Pick<BlueprintNode, 'type' | 'properties'>): string | undefined {
  if (['playAudio', 'pauseAudio', 'stopAudio'].includes(node.type)) return '页面关闭完成后音频实例已失效，请在关闭前或打开方的完成路线操作。';
  if ((uiPageClosedOperations as readonly string[]).includes(node.type) || node.properties.scope === 'page' && ['getVariable', 'setVariable', 'doOnce', 'gate', 'throttle'].includes(node.type)) return '页面关闭完成事件只允许同步通知与结果快照读取；等待、导航或页面资源操作请放在打开页面的完成路线。';
}
