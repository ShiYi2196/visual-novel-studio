import { tableNodeProblem } from '../data-table-blueprint';
import { isDataTableNode, type DataTable } from '../data-table-schema';
import { numericNodeDefinition } from './numeric-registry';
import { isBlueprintCalculation, valueNodeDefinition, valuePinContractType } from './value-registry';
import { numericSemanticVersion, type BlueprintExecutionProfile } from './contracts';
import { blueprintPinsCompatible, blueprintTypesCompatible as compatible } from './pin-contracts';
import { blueprintChoiceDefinition } from '../blueprint-choice';
import { flowStageDefinition, stageRouteScope } from './stage-flow-contracts';
import { godotStageInputs, validGodotStageValue } from './godot-stage-contracts';
import { stageInputDefault, stageNodeDefinition, stagePinProblems, type StageNodeDefinition } from './stage-registry';
import { deepFreezeIr, type IrExpr, type IrStmt, type IrBasicBlock, type IrEntryPoint, type IrOriginEntry, type LoweredBlueprintGraph, type LoweringDiagnostic, type IrDataType, type IrValue } from './ir';

/** Structural read-only frontend types keep this module independent of the model's initialization. */
export interface AuthoringPin { readonly id: string; readonly name?: string; readonly direction: 'input' | 'output'; readonly dataType: IrDataType; readonly required?: boolean; readonly defaultValue?: IrValue }
export interface AuthoringNode { readonly id: string; readonly type: string; readonly name?: string; readonly x?: number; readonly y?: number; readonly collapsed?: boolean; readonly properties: Readonly<Record<string, unknown>>; readonly pins: readonly AuthoringPin[] }
export interface AuthoringVariable { readonly id: string; readonly type?: IrDataType; readonly initial: IrValue; readonly persistent?: boolean; readonly source?: unknown }
export interface AuthoringLink { readonly id: string; readonly fromNodeId: string; readonly fromPinId: string; readonly toNodeId: string; readonly toPinId: string }
export interface AuthoringGraph {
  readonly id: string; readonly kind?: string; readonly name?: string; readonly uiPageId?: string; readonly uiInstanceId?: string;
  readonly native?: unknown; readonly script?: unknown; readonly componentDefinition?: unknown; readonly actionModule?: unknown;
  readonly timeline?: unknown; readonly timelineComponent?: boolean; readonly visualComposition?: boolean; readonly compositionContainer?: boolean;
  readonly nodes: readonly AuthoringNode[]; readonly links: readonly AuthoringLink[]; readonly exposedInputs?: readonly AuthoringPin[]; readonly exposedOutputs?: readonly AuthoringPin[]; readonly localVariables?: readonly AuthoringVariable[];
}
export interface AuthoringProject { readonly dataTables?: readonly DataTable[]; readonly blueprints?: readonly AuthoringGraph[]; readonly timelinePresets?: readonly AuthoringGraph[]; readonly variables?: readonly AuthoringVariable[]; readonly ui?: { readonly pageVariables?: Readonly<Record<string, readonly AuthoringVariable[]>> } }
export interface PreferenceSlot { readonly key: string; readonly type: 'number' | 'boolean' | 'string'; readonly characterInput?: boolean }
export interface StoryPageSlot {
  readonly key: string;
  readonly pageId: string;
  readonly inputs: Readonly<Record<string, IrDataType>>;
  readonly outputs: Readonly<Record<string, IrDataType>>;
}
export interface ComponentSlot { readonly key: string; readonly type?: IrDataType }
export interface UiPropertySlot {
  readonly componentId: string;
  readonly rows: readonly { readonly pinId: string; readonly key: string; readonly type: 'number' | 'string' | 'boolean' | 'asset'; readonly initial: IrValue }[];
}
export type UiPageSlot =
  | { readonly type: 'playStory'; readonly index: number; readonly returns: boolean }
  | { readonly type: 'getPageInput' | 'getPageOutput' | 'setPageOutput'; readonly key: string; readonly dataType: IrDataType }
  | { readonly type: 'closeUiPage'; readonly outputs: readonly string[] }
  | { readonly type: 'preventPageClose' }
  | { readonly type: 'confirmMessage'; readonly definition: IrValue; readonly answers: IrValue; readonly message: boolean };
export interface LoweringOptions {
  readonly profile?: BlueprintExecutionProfile;
  readonly includeDebugMetadata?: boolean;
  readonly preferenceSlots?: ReadonlyMap<string, PreferenceSlot>;
  readonly componentSlots?: ReadonlyMap<string, ComponentSlot>;
  readonly uiPropertySlots?: ReadonlyMap<string, UiPropertySlot>;
  readonly uiPageSlots?: ReadonlyMap<string, UiPageSlot>;
  readonly storyPageSlots?: ReadonlyMap<string, StoryPageSlot>;
}

/** Canonical encoding ignores only node geometry, never semantic properties named x/y/collapsed. */
function canonical(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().filter(key => (value as Record<string, unknown>)[key] !== undefined).map(key => JSON.stringify(key) + ':' + canonical((value as Record<string, unknown>)[key])).join(',') + '}';
}
export function computeBlueprintSemanticHash(graph: AuthoringGraph): string {
  const nodes = graph.nodes.filter(node => node.type !== 'comment').map(node => {
    const { x: _x, y: _y, collapsed: _collapsed, ...semantic } = node;
    return semantic;
  });
  const semantic = canonical({ ...graph, nodes });
  let a = 2166136261, b = 0x9e3779b9;
  for (let i = 0; i < semantic.length; i++) { a = Math.imul(a ^ semantic.charCodeAt(i), 16777619); b = Math.imul(b ^ semantic.charCodeAt(i), 2246822519); }
  return `ir1:${(a >>> 0).toString(16).padStart(8, '0')}${(b >>> 0).toString(16).padStart(8, '0')}`;
}
const graphCalls = new Set(['callFunction', 'callMacro']);
const execTypes = new Set(['event', 'setTableField', 'purchaseItem', 'setOutput', 'setVariable', 'branch', 'switchValue', 'sequence', 'forLoop', 'delay', ...graphCalls, 'return']);
const callSlot = (node: AuthoringNode, outputId: string) => `call:${node.id}:${outputId}`;
const mathOps = new Set(['add', '+', 'subtract', 'sub', '-', 'multiply', 'mul', '*', 'divide', 'div', '/', 'modulo', 'mod', '%', 'min', 'max']);
const compareOps = new Set(['eq', 'ne', 'gt', 'gte', 'lt', 'lte']);
const scopes = new Set(['call', 'page', 'project', 'player']);
const transformFields = ['x', 'y', 'width', 'height', 'anchorX', 'anchorY', 'pivotX', 'pivotY', 'scaleX', 'scaleY', 'rotation', 'opacity'];
const constant = (value: IrValue, dataType: IrDataType = 'any'): IrExpr => ({ kind: 'const', value, dataType });
const read = (slot: string, dataType: IrDataType = 'any'): IrExpr => ({ kind: 'readLocal', slot, dataType });
const pinOf = (node: AuthoringNode, id: string) => node.pins.find(pin => pin.id === id);
const valueKey = (id: string) => id === 'first_index' ? 'firstIndex' : id === 'last_index' ? 'lastIndex' : id;
const dictionary = <T>() => Object.create(null) as Record<string, T>;
function jsonClone<T>(value: T): T { return JSON.parse(JSON.stringify(value)); }
function jsonProblem(value: unknown, ancestors = new Set<object>()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return false;
  if (typeof value === 'number') return !Number.isFinite(value);
  if (!value || typeof value !== 'object' || ancestors.has(value)) return true;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null && prototype !== Array.prototype) return true;
  ancestors.add(value);
  const bad = Reflect.ownKeys(value).some(key => {
    if (Array.isArray(value) && key === 'length') return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    return typeof key !== 'string' || !Object.hasOwn(descriptor, 'value') || descriptor.value !== undefined && jsonProblem(descriptor.value, ancestors);
  });
  ancestors.delete(value); return bad;
}

/** Author validation precedes this gate. Rejected graphs have no entries or executable blocks. */
export function lowerBlueprintGraph(project: AuthoringProject, graph: AuthoringGraph, options: LoweringOptions = {}): LoweredBlueprintGraph {
  const diagnostics: LoweringDiagnostic[] = [];
  const diagnostic = (code: string, message: string, nodeId?: string, pinId?: string) => diagnostics.push({ code, message, ...(nodeId ? { nodeId } : {}), ...(pinId ? { pinId } : {}) });
  if (jsonProblem(graph)) {
    diagnostic('invalidData', '蓝图必须是有限数值与纯数据，不能包含闭包、访问器或宿主引用。');
    return deepFreezeIr({ irVersion: 1, graphId: graph.id, semanticVersion: {}, entries: [], blocks: [], originMap: { graphId: graph.id, graphSemanticHash: '', byInstruction: {}, byDataEdge: {} }, diagnostics });
  }
  const hash = computeBlueprintSemanticHash(graph);
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const graphs = new Map([...(project.blueprints ?? []), ...(project.timelinePresets ?? []), graph].map(item => [item.id, item]));
  const inputs = new Map((graph.exposedInputs ?? []).map(pin => [pin.id, pin]));
  const outputs = new Map((graph.exposedOutputs ?? []).map(pin => [pin.id, pin]));
  const incoming = new Map<string, AuthoringLink[]>(), outgoing = new Map<string, AuthoringLink[]>();
  const state = new Map<string, { scope: 'call' | 'page' | 'project' | 'player'; pageId?: string; variable: AuthoringVariable }>();
  const choice = new Map<string, ReturnType<typeof blueprintChoiceDefinition>>();
  const stageEffects = new Map<string, { definition: StageNodeDefinition; scope: string }>();
  const at = (nodeId: string, pinId: string) => `${nodeId}:${pinId}`;
  const sourceLinks = (node: AuthoringNode, pinId: string) => outgoing.get(at(node.id, pinId)) ?? [];
  const inputValue = (node: AuthoringNode, pinId: string): unknown => {
    const key = valueKey(pinId);
    if (node.properties[key] !== undefined) return node.properties[key];
    const numeric = numericNodeDefinition(node.type)?.pins.find(pin => pin.id === pinId);
    return numeric?.defaultValue ?? stageInputDefault(node.type, node.properties, pinId, pinOf(node, pinId)?.defaultValue);
  };
  const requirePin = (node: AuthoringNode, id: string, direction: 'input' | 'output', type?: IrDataType) => {
    const pin = pinOf(node, id);
    if (!pin) diagnostic('missingPin', `缺少声明引脚：${id}。`, node.id, id);
    else if (pin.direction !== direction || type && pin.dataType !== type) diagnostic('pinContractMismatch', `引脚方向或类型不符合当前节点契约：${id}。`, node.id, id);
  };
  if (graph.native || graph.script) diagnostic('unsupportedGraph', 'IR v1 不执行宿主高级代码或脚本图，不能降级成空蓝图。');
  if (nodes.size !== graph.nodes.length) diagnostic('duplicateNode', '蓝图节点稳定标识重复。');
  if (!graph.nodes.some(node => node.type === 'event')) diagnostic('missingEntry', '蓝图缺少事件执行入口。');
  if (options.profile && !['preview-flow', 'preview-component-transaction', 'godot-flow', 'godot-component-transaction'].includes(options.profile)) diagnostic('unknownProfile', '未知蓝图降糖 Profile。');
  const transaction = options.profile?.includes('component-transaction');
  if (transaction && graph.kind === 'macro') diagnostic('unsupportedGraph', '同步组件事务不能执行用户节点。');
  const godotFlow = options.profile === 'godot-flow';
  const preferenceSlots = godotFlow && !graph.componentDefinition ? options.preferenceSlots : undefined;
  const componentSlots = options.profile === 'godot-component-transaction' && graph.componentDefinition ? options.componentSlots : undefined;
  const uiSlots = godotFlow && graph.kind === 'ui' && graph.uiPageId && !graph.componentDefinition ? options.uiPropertySlots : undefined;
  const pageSlots = godotFlow && graph.kind === 'ui' && graph.uiPageId && !graph.componentDefinition ? options.uiPageSlots : undefined;
  const storyPages = godotFlow && !graph.uiPageId && !graph.componentDefinition && !graph.timeline && !graph.timelineComponent ? options.storyPageSlots : undefined;
  const hasDataExpression = (type: string) => ['tableRows', 'tableRow', 'tableField'].includes(type) || type === 'literal' || type === 'getInput' || type === 'getVariable' || isBlueprintCalculation(type)
    || !!pageSlots && (type === 'getPageInput' || type === 'getPageOutput')
    || !!uiSlots && (type === 'getUiProperty' || type === 'getUiDefault')
    || !!preferenceSlots && type === 'getPlayerPreference'
    || !!componentSlots && ['getComponentState', 'getComponentVariable', 'getComponentEventValue'].includes(type);
  const stageActionInputs = (type: string) => godotFlow ? godotStageInputs(type) : undefined;
  const stageDefinition = (type: string) => godotFlow && type === 'setMusicVolume' ? stageNodeDefinition(type) : flowStageDefinition(type);
  const isExec = (type: string) => execTypes.has(type) || (godotFlow && (type === 'savedAction' || !!stageDefinition(type))) || !!stageActionInputs(type)
    || !!pageSlots && (type === 'setPageOutput' || type === 'closeUiPage' || type === 'preventPageClose' || type === 'confirmMessage' || type === 'playStory')
    || !!storyPages && type === 'showUiPage'
    || !!uiSlots && (type === 'setUiProperty' || type === 'resetUiProperty')
    || !!preferenceSlots && type === 'setPlayerPreference'
    || !!componentSlots && ['setComponentState', 'setComponentVariable', 'sendComponentMessage'].includes(type);
  for (const node of graph.nodes) {
    if (node.type === 'comment') continue;
    if (!isExec(node.type) && !hasDataExpression(node.type)) { diagnostic('unsupportedNode', `IR v1 暂不支持节点类型：${node.type}。`, node.id); continue; }
    if (new Set(node.pins.map(pin => pin.id)).size !== node.pins.length) diagnostic('duplicatePin', '节点引脚稳定标识重复。', node.id);
    if (transaction && node.type === 'delay') diagnostic('unsupportedProfileNode', '同步事务 Profile 不允许等待节点。', node.id);
    if (node.type === 'callMacro' && (transaction || graph.componentDefinition)) diagnostic('unsupportedProfileNode', '组件只能调用已声明的同步蓝图函数，不能调用用户节点。', node.id);
    const tableProblem = tableNodeProblem(project, graph, node);
    if (tableProblem) diagnostic('invalidDataTable', tableProblem, node.id);
    if (transaction && isDataTableNode(node.type)) diagnostic('unsupportedProfileNode', '组件事务不支持数据表。', node.id);
    const actionInputs = stageActionInputs(node.type);
    if (actionInputs) {
      requirePin(node, 'exec_in', 'input', 'exec');
      requirePin(node, 'exec_out', 'output', 'exec');
      for (const [pinId, dataType] of Object.entries(actionInputs)) requirePin(node, pinId, 'input', dataType);
      for (const pin of node.pins) {
        if (pin.id !== 'exec_in' && pin.id !== 'exec_out' && !Object.hasOwn(actionInputs, pin.id)) diagnostic('pinContractMismatch', `舞台动作包含未声明的引脚：${pin.id}。`, node.id, pin.id);
        else if (pin.required) diagnostic('pinContractMismatch', `舞台动作引脚的必填状态不符合声明：${pin.id}。`, node.id, pin.id);
      }
      continue;
    }
    const stage = stageDefinition(node.type);
    if (stage) {
      for (const issue of stagePinProblems(stage, node.pins)) diagnostic(issue.code, issue.message, node.id, issue.pinId);
      const scope = stageRouteScope(stage.route, node.properties);
      if (scope.ok) stageEffects.set(node.id, { definition: stage, scope: scope.value });
      else diagnostic('invalidConfiguration', scope.message, node.id);
      continue;
    }
    const calculation = valueNodeDefinition(node.type);
    if (calculation) {
      for (const expected of calculation.pins) requirePin(node, expected.id, expected.direction, valuePinContractType(node.type, expected));
      if (numericNodeDefinition(node.type) && node.pins.length !== calculation.pins.length) diagnostic('pinContractMismatch', '数值节点引脚必须符合封闭注册表。', node.id);
      if (node.type === 'round' && node.properties.mode !== undefined && !['nearest', 'floor', 'ceil', 'truncate'].includes(String(node.properties.mode))) diagnostic('invalidConfiguration', '取整方式无效。', node.id);
      if (node.type === 'math' && !mathOps.has(String(node.properties.operation ?? node.properties.operator ?? 'add'))
        || node.type === 'compare' && !compareOps.has(String(node.properties.operator ?? 'eq'))) diagnostic('invalidConfiguration', '运算符不符合当前节点契约。', node.id);
    } else {
      if (isExec(node.type)) requirePin(node, node.type === 'event' ? 'exec' : 'exec_in', node.type === 'event' ? 'output' : 'input', 'exec');
      switch (node.type) {
        case 'event': break;
        case 'showUiPage': {
          const slot = storyPages?.get(node.id);
          if (!slot || inputValue(node, 'pageId') !== slot.pageId) { diagnostic('missingInterface', '打开页面需要固定的自定义页面。', node.id); break; }
          requirePin(node, 'pageId', 'input', 'ui');
          requirePin(node, 'wait', 'input', 'boolean');
          requirePin(node, 'modalMode', 'input', 'string');
          requirePin(node, 'exec_out', 'output', 'exec');
          for (const field of ['result', 'reason']) requirePin(node, field, 'output', 'string');
          for (const [key, type] of Object.entries(slot.inputs)) requirePin(node, `arg_${key}`, 'input', type);
          for (const [key, type] of Object.entries(slot.outputs)) requirePin(node, `out_${key}`, 'output', type);
          if (graph.links.some(link => link.toNodeId === node.id && !link.toPinId.startsWith('arg_') && link.toPinId !== 'exec_in')) {
            diagnostic('invalidConfiguration', '页面、等待和底层输入方式需要在节点上指定。', node.id);
          }
          for (const pin of node.pins) {
            if (pin.id.startsWith('arg_') && !Object.hasOwn(slot.inputs, pin.id.slice(4)) || pin.id.startsWith('out_') && !Object.hasOwn(slot.outputs, pin.id.slice(4))) {
              diagnostic('pinContractMismatch', '打开页面的引脚与页面接口不符。', node.id, pin.id);
            }
          }
          break;
        }
        case 'playStory': {
          const slot = pageSlots?.get(node.id);
          if (slot?.type !== 'playStory' || !Number.isSafeInteger(slot.index) || slot.index < 0) diagnostic('missingInterface', '本页未声明剧情入口。', node.id);
          else if (slot.returns) requirePin(node, 'exec_out', 'output', 'exec');
          if (node.pins.some(pin => pin.id === 'nodeId')) requirePin(node, 'nodeId', 'input', 'story');
          break;
        }
        case 'getPageInput': case 'getPageOutput': case 'setPageOutput': case 'closeUiPage': case 'preventPageClose': case 'confirmMessage': {
          const slot = pageSlots?.get(node.id);
          if (!slot || slot.type !== node.type) { diagnostic('missingInterface', '本页没有声明对应的输入、结果或确认操作。', node.id); break; }
          if (slot.type === 'confirmMessage') {
            if (slot.message) requirePin(node, 'message', 'input', 'string');
            for (const port of ['yes', 'no']) requirePin(node, port, 'output', 'exec');
            break;
          }
          requirePin(node, 'pageId', 'input', 'ui');
          if (inputValue(node, 'pageId') !== graph.uiPageId || graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'pageId')) diagnostic('invalidScope', '页面接口只能访问本次调用的页面。', node.id);
          if (slot.type === 'closeUiPage') {
            for (const field of ['result', 'reason']) requirePin(node, field, 'input', 'string');
            for (const key of slot.outputs) requirePin(node, `out_${key}`, 'input');
          } else if (slot.type !== 'preventPageClose') requirePin(node, 'value', slot.type === 'setPageOutput' ? 'input' : 'output', slot.dataType);
          if (isExec(node.type)) requirePin(node, 'exec_out', 'output', 'exec');
          break;
        }
        case 'setUiProperty': case 'resetUiProperty': case 'getUiProperty': case 'getUiDefault': {
          const slot = uiSlots?.get(node.id);
          const setting = node.type === 'setUiProperty', reset = node.type === 'resetUiProperty';
          if (!slot?.rows.length || !slot.componentId || slot.componentId !== inputValue(node, 'componentId')
            || !setting && slot.rows.length !== 1 || new Set(slot.rows.map(row => row.key)).size !== slot.rows.length
            || graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'componentId')) {
            diagnostic('invalidConfiguration', '组件属性没有可用的本页目标。', node.id);
            break;
          }
          requirePin(node, 'componentId', 'input', 'component');
          if (setting || reset) requirePin(node, 'exec_out', 'output', 'exec');
          if (!reset) for (const row of slot.rows) requirePin(node, row.pinId, setting ? 'input' : 'output', row.type);
          if (node.pins.length !== (setting ? 3 + slot.rows.length : reset ? 3 : 2)) diagnostic('pinContractMismatch', '组件属性的连接点与声明不符。', node.id);
          break;
        }
        case 'getComponentState': case 'getComponentVariable': case 'getComponentEventValue':
        case 'setComponentState': case 'setComponentVariable': case 'sendComponentMessage': {
          const slot = componentSlots?.get(node.id);
          const message = node.type === 'sendComponentMessage';
          if (!slot?.key || !message && !slot.type) diagnostic('missingComponentSlot', '此节点尚未关联可用的组件声明。', node.id);
          if (isExec(node.type)) requirePin(node, 'exec_out', 'output', 'exec');
          if (!message || slot?.type) requirePin(node, 'value', isExec(node.type) ? 'input' : 'output', slot?.type);
          break;
        }
        case 'switchValue': case 'selectByKey': {
          const definition = blueprintChoiceDefinition(node as Parameters<typeof blueprintChoiceDefinition>[0]); choice.set(node.id, definition);
          for (const message of definition.problems) diagnostic('invalidChoice', message, node.id);
          requirePin(node, 'key', 'input', definition.keyType);
          for (const c of definition.cases ?? []) requirePin(node, `case_${c.id}`, node.type === 'switchValue' ? 'output' : 'input', node.type === 'switchValue' ? 'exec' : definition.valueType);
          requirePin(node, 'default', node.type === 'switchValue' ? 'output' : 'input', node.type === 'switchValue' ? 'exec' : definition.valueType);
          if (node.type === 'selectByKey') requirePin(node, 'result', 'output', definition.valueType);
          break;
        }
        case 'literal': requirePin(node, 'value', 'output'); if (node.properties.value === undefined) diagnostic('missingInput', '固定值未配置。', node.id, 'value'); break;
        case 'getInput': {
          requirePin(node, 'value', 'output'); const definition = inputs.get(String(node.properties.inputId));
          if (!definition) diagnostic('missingInterface', '读取输入引用了不存在的稳定输入 ID。', node.id);
          else if (!compatible(definition.dataType, pinOf(node, 'value')?.dataType ?? 'any')) diagnostic('typeMismatch', '输入引用与接口类型不符。', node.id);
          break;
        }
        case 'getPlayerPreference': case 'setPlayerPreference': {
          const slot = preferenceSlots?.get(node.id);
          if (!slot?.key) diagnostic('missingPreference', '当前播放器未提供此玩家选项。', node.id);
          const write = node.type === 'setPlayerPreference';
          requirePin(node, 'value', write ? 'input' : 'output', slot?.type);
          if (write) requirePin(node, 'exec_out', 'output', 'exec');
          if (slot?.characterInput) requirePin(node, 'characterId', 'input', 'character');
          if (node.pins.length !== (write ? 3 : 1) + (slot?.characterInput ? 1 : 0)) diagnostic('pinContractMismatch', '玩家选项包含无法解析的引脚。', node.id);
          break;
        }
        case 'getVariable': case 'setVariable': {
          requirePin(node, 'value', node.type === 'getVariable' ? 'output' : 'input');
          const variableId = node.properties.variableId;
          if (typeof variableId !== 'string' || !variableId) { diagnostic('missingVariable', '状态引用缺少稳定变量 ID。', node.id); break; }
          const explicit = node.properties.scope;
          if (explicit !== undefined && (typeof explicit !== 'string' || !scopes.has(explicit))) { diagnostic('invalidScope', '状态作用域无效，不能回退作品作用域。', node.id); break; }
          const scope = (explicit ?? (project.variables?.find(v => v.id === variableId)?.persistent ? 'player' : 'project')) as 'call' | 'page' | 'project' | 'player';
          const pageId = scope === 'page' ? typeof node.properties.pageId === 'string' && node.properties.pageId ? node.properties.pageId : graph.uiPageId : undefined;
          const variables = scope === 'call' ? graph.localVariables : scope === 'page' ? project.ui?.pageVariables?.[pageId ?? ''] : project.variables?.filter(v => scope === 'player' ? !!v.persistent : !v.persistent);
          const variable = variables?.find(v => v.id === variableId);
          if (!variable) diagnostic('missingVariable', '所选作用域不存在此稳定变量 ID。', node.id);
          else { state.set(node.id, { scope, ...(pageId ? { pageId } : {}), variable }); if (variable.type && !compatible(node.type === 'getVariable' ? variable.type : pinOf(node, 'value')?.dataType ?? 'any', node.type === 'getVariable' ? pinOf(node, 'value')?.dataType ?? 'any' : variable.type)) diagnostic('typeMismatch', '状态引用与变量声明类型不符。', node.id); }
          if (node.type === 'setVariable') requirePin(node, 'exec_out', 'output', 'exec');
          break;
        }
        case 'setOutput': {
          requirePin(node, 'value', 'input'); requirePin(node, 'exec_out', 'output', 'exec'); const definition = outputs.get(String(node.properties.outputId));
          if (!definition) diagnostic('missingInterface', '写入输出引用了不存在的稳定输出 ID。', node.id);
          else if (!compatible(pinOf(node, 'value')?.dataType ?? 'any', definition.dataType)) diagnostic('typeMismatch', '输出值引脚与接口声明类型不符。', node.id);
          break;
        }
        case 'makeUiTransform': {
          requirePin(node, 'result', 'output', 'uiTransform'); const selected = String(node.properties.fields ?? '').split(',').filter(Boolean);
          if (selected.some(field => !transformFields.includes(field)) || new Set(selected).size !== selected.length) diagnostic('invalidConfiguration', '界面变换字段定义无效。', node.id);
          for (const field of selected) requirePin(node, field, 'input', 'number');
          if (node.pins.some(pin => pin.direction === 'input' && !selected.includes(pin.id))) diagnostic('pinContractMismatch', '界面变换引脚与所选字段不符。', node.id);
          break;
        }
        case 'branch': requirePin(node, 'condition', 'input', 'boolean'); requirePin(node, 'true', 'output', 'exec'); requirePin(node, 'false', 'output', 'exec'); break;
        case 'sequence': if (!node.pins.some(pin => pin.direction === 'output' && pin.dataType === 'exec')) diagnostic('missingPin', '依次执行缺少后继引脚。', node.id); break;
        case 'forLoop': for (const id of ['first_index', 'last_index']) requirePin(node, id, 'input', 'number'); requirePin(node, 'loop_body', 'output', 'exec'); requirePin(node, 'completed', 'output', 'exec'); requirePin(node, 'index', 'output', 'number'); break;
        case 'delay': requirePin(node, 'seconds', 'input', 'number'); requirePin(node, 'exec_out', 'output', 'exec'); break;
        case 'savedAction': {
          requirePin(node, 'exec_out', 'output', 'exec');
          const raw = node.properties.action;
          let action: unknown;
          if (typeof raw === 'string' && raw.trim()) {
            try { action = JSON.parse(raw); } catch { /* Report alongside other node diagnostics. */ }
          }
          const kind = action && typeof action === 'object' && !Array.isArray(action) && Object.hasOwn(action, 'kind') ? (action as { kind: unknown }).kind : undefined;
          if (typeof kind !== 'string' || !kind.trim()) diagnostic('invalidConfiguration', '保存的演出不是包含动作类型的有效 JSON 对象。', node.id);
          for (const pin of node.pins) {
            if (pin.dataType !== 'exec' && (pin.direction === 'output' || !/^(object|clip)_/.test(pin.id))) diagnostic('pinContractMismatch', '此保存演出不允许该参数引脚。', node.id, pin.id);
          }
          break;
        }
        case 'callFunction': case 'callMacro': {
          requirePin(node, 'exec_out', 'output', 'exec');
          const target = typeof node.properties.graphId === 'string' ? graphs.get(node.properties.graphId) : undefined;
          if (!target || target.native || target.script) { diagnostic('unsupportedCallTarget', '调用目标不存在或不是 IR v1 可执行图。', node.id); break; }
          if ((node.type === 'callMacro') !== (target.kind === 'macro')) {
            diagnostic('unsupportedCallTarget', node.type === 'callMacro' ? '调用用户节点只能选择用户节点图。' : '请使用「调用用户节点」执行用户节点图。', node.id);
            break;
          }
          if (node.type === 'callMacro' && (target.componentDefinition || target.actionModule || target.uiPageId || target.uiInstanceId
            || target.timeline || target.timelineComponent || target.visualComposition || target.compositionContainer)) {
            diagnostic('unsupportedCallTarget', '调用用户节点不能借用组件、页面、时间轴或合成图的入口。', node.id);
            break;
          }
          const signature = new Set(['exec_in', 'exec_out']);
          for (const input of target.exposedInputs ?? []) {
            signature.add(`arg_${input.id}`);
            requirePin(node, `arg_${input.id}`, 'input', input.dataType);
          }
          for (const output of target.exposedOutputs ?? []) {
            signature.add(`out_${output.id}`);
            requirePin(node, `out_${output.id}`, 'output', output.dataType);
          }
          for (const pin of node.pins) if (!signature.has(pin.id)) diagnostic('pinContractMismatch', '调用引脚含目标接口以外的参数。', node.id, pin.id);
          break;
        }
        case 'return': break;
      }
    }
  }
  const linkIds = new Set<string>();
  for (const link of graph.links) {
    if (linkIds.has(link.id)) diagnostic('duplicateLink', '连线稳定标识重复。'); linkIds.add(link.id);
    const from = nodes.get(link.fromNodeId), to = nodes.get(link.toNodeId), fp = from && pinOf(from, link.fromPinId), tp = to && pinOf(to, link.toPinId);
    if (!from || !to || !fp || !tp) { diagnostic('danglingLink', '连线引用了不存在的节点或引脚。', link.toNodeId, link.toPinId); continue; }
    if (!blueprintPinsCompatible(fp, tp)) diagnostic('typeMismatch', '连线方向或数据类型不匹配。', to.id, tp.id);
    const hasResult = (graphCalls.has(from.type) || pageSlots?.get(from.id)?.type === 'confirmMessage') && fp.id.startsWith('out_')
      || from.type === 'showUiPage' && storyPages?.has(from.id) && (['result', 'reason'].includes(fp.id) || fp.id.startsWith('out_'));
    if (fp.dataType !== 'exec' && !hasDataExpression(from.type) && !(componentSlots && from.type === 'event') && !(from.type === 'forLoop' && fp.id === 'index') && !hasResult) diagnostic('unsupportedOutput', '此节点没有可读取的数据输出。', from.id, fp.id);
    const ik = at(to.id, tp.id), ok = at(from.id, fp.id); incoming.set(ik, [...incoming.get(ik) ?? [], link]); outgoing.set(ok, [...outgoing.get(ok) ?? [], link]);
    if (fp.dataType === 'exec' && (!isExec(from.type) || !isExec(to.type))) diagnostic('invalidExecutionLink', '执行边只能连接可执行节点。', to.id, tp.id);
  }
  for (const node of graph.nodes) for (const pin of node.pins) {
    const links = incoming.get(at(node.id, pin.id)) ?? [];
    if (pin.direction === 'input' && pin.dataType !== 'exec' && links.length > 1) diagnostic('ambiguousInput', '数据输入有多个来源，不能任选其一。', node.id, pin.id);
    if (pin.direction === 'output' && pin.dataType === 'exec' && sourceLinks(node, pin.id).length > 1) diagnostic('ambiguousSuccessor', '执行输出连接多个目标，必须显式使用依次执行。', node.id, pin.id);
    const optionalOutput = node.type === 'closeUiPage' && pin.id.startsWith('out_') || node.type === 'showUiPage' && pin.id.startsWith('arg_') && !pin.required;
    if (pin.direction === 'input' && pin.dataType !== 'exec' && !links.length && inputValue(node, pin.id) === undefined && node.type !== 'makeUiTransform' && node.type !== 'savedAction' && !optionalOutput) diagnostic('missingInput', '输入未连接且没有声明默认值。', node.id, pin.id);
    if (pin.direction === 'input' && pin.dataType !== 'exec' && stageActionInputs(node.type)) {
      const source = links.length ? nodes.get(links[0].fromNodeId) : undefined;
      const value = !source ? inputValue(node, pin.id) : source.type === 'literal' ? source.properties.value : undefined;
      if (value !== undefined && !validGodotStageValue(pin.dataType, value)) diagnostic('typeMismatch', `舞台动作输入值与引脚类型不符：${pin.id}。`, node.id, pin.id);
    }
    if (pin.required && pin.direction === 'input' && !links.length && inputValue(node, pin.id) === undefined) diagnostic('missingPin', '缺少必需输入引脚的连接或值。', node.id, pin.id);
  }
  /** DFS visits all islands, not just event-reachable paths; data cycles never include execution edges. */
  for (const kind of ['execution', 'data'] as const) {
    const visited = new Set<string>(), active = new Set<string>();
    const adjacency = new Map<string, string[]>();
    for (const link of graph.links) {
      const source = nodes.get(link.fromNodeId), fp = source && pinOf(source, link.fromPinId);
      if (!fp || (fp.dataType === 'exec') !== (kind === 'execution')) continue;
      adjacency.set(link.fromNodeId, [...adjacency.get(link.fromNodeId) ?? [], link.toNodeId]);
    }
    const visit = (id: string): void => {
      if (active.has(id)) { diagnostic(kind === 'execution' ? 'executionCycle' : 'dataCycle', kind === 'execution' ? '检测到非法执行环路。' : '检测到非法数据环路。', id); return; }
      if (visited.has(id)) return; visited.add(id); active.add(id); for (const next of adjacency.get(id) ?? []) visit(next); active.delete(id);
    };
    for (const node of graph.nodes) visit(node.id);
  }
  const origins = dictionary<IrOriginEntry>(), dataEdges = dictionary<readonly string[]>(), blocks: IrBasicBlock[] = [], entries: IrEntryPoint[] = [];
  const base = (): LoweredBlueprintGraph => ({ irVersion: 1, graphId: graph.id, semanticVersion: { 'core.numeric.strict': numericSemanticVersion }, entries, blocks, originMap: { graphId: graph.id, graphSemanticHash: hash, byInstruction: origins, byDataEdge: dataEdges }, diagnostics });
  if (diagnostics.length) return deepFreezeIr(base());
  const origin = (node: AuthoringNode, suffix = '') => {
    const id = `origin:${node.id}${suffix}`;
    origins[id] = { authoringNodeId: node.id, authoringNodeType: node.type, ...(node.type === 'event' ? {} : { enteredExecPinId: 'exec_in' }), traversedLinkIds: graph.links.filter(link => link.toNodeId === node.id && pinOf(node, link.toPinId)?.dataType === 'exec').map(link => link.id) };
    return id;
  };
  const makeInput = (node: AuthoringNode, pinId: string): IrExpr => {
    const link = incoming.get(at(node.id, pinId))?.[0], pin = pinOf(node, pinId)!;
    if (link) {
      dataEdges[at(node.id, pinId)] = [link.id];
      return { ...makeOutput(nodes.get(link.fromNodeId)!, link.fromPinId), expectedType: pin.dataType, dataOrigin: { sourceGraphId: graph.id, sourceNodeId: link.fromNodeId, sourcePinId: link.fromPinId, nodeId: node.id, pinId } };
    }
    return { ...constant(jsonClone(inputValue(node, pinId)) as IrValue, pin.dataType), expectedType: pin.dataType };
  };
  const tableRequest = (node: AuthoringNode, operation: string): IrExpr => {
    const fields: Record<string, IrExpr> = { operation: constant(operation, 'string') };
    for (const key of ['tableId', 'rowId', 'columnId', 'mode', 'priceId', 'quantityId', 'variableId']) {
      if (typeof node.properties[key] === 'string') fields[key] = constant(node.properties[key], 'string');
    }
    for (const pin of node.pins) {
      if (pin.direction !== 'input' || pin.dataType === 'exec') continue;
      if (node.type === 'setTableField' && pin.id === 'value' && pin.dataType === 'tableRow' && !incoming.has(at(node.id, pin.id))) {
        fields.value = constant({ tableId: String(node.properties.targetTableId), rowId: String(node.properties.value) }, 'tableRow');
      } else fields[pin.id] = makeInput(node, pin.id);
    }
    return { kind: 'makeRecord', schemaId: 'tableRequest', fields };
  };
  const makeOutput = (node: AuthoringNode, pinId: string): IrExpr => {
    const numeric = numericNodeDefinition(node.type);
    if (numeric) return { kind: 'callPureOp', opId: numeric.id, semanticVersion: numeric.semanticVersion, args: numeric.pins.filter(pin => pin.direction === 'input').map(pin => makeInput(node, pin.id)), config: { mode: String(node.properties.mode ?? numeric.propertyDefaults.mode ?? 'nearest') }, originId: origin(node) };
    switch (node.type) {
      case 'tableRows': case 'tableRow': case 'tableField':
        return { kind: 'readState', scope: 'table', key: String(node.properties.tableId), memberExpr: tableRequest(node, pinId), dataType: pinOf(node, pinId)!.dataType };
      case 'literal': return { ...constant(jsonClone(node.properties.value) as IrValue, pinOf(node, pinId)!.dataType), expectedType: pinOf(node, pinId)!.dataType };
      case 'getInput': return { kind: 'readArg', inputId: String(node.properties.inputId), dataType: inputs.get(String(node.properties.inputId))!.dataType };
      case 'event': return { kind: 'readArg', inputId: `event:${node.id}:${pinId}`, dataType: pinOf(node, pinId)!.dataType };
      case 'getPageInput': case 'getPageOutput': return { kind: 'readState', scope: node.type === 'getPageInput' ? 'pageInput' : 'pageOutput',
        key: String(node.properties.parameterId), pageExpr: constant(graph.uiPageId!, 'ui'), dataType: pinOf(node, pinId)!.dataType };
      case 'confirmMessage': return { kind: 'getField', record: read(`confirmation:${node.id}`), field: pinId };
      case 'showUiPage': {
        const initial = pinOf(node, pinId)!.defaultValue;
        const fallback = initial === undefined ? undefined : { [pinId]: initial };
        return { kind: 'getField', record: { kind: 'readLocal', slot: `page:${node.id}`, fallback }, field: pinId };
      }
      case 'getComponentEventValue': return { kind: 'readArg', inputId: `event:${componentSlots!.get(node.id)!.key}`, dataType: componentSlots!.get(node.id)!.type };
      case 'getUiDefault': case 'getUiProperty': {
        const row = uiSlots!.get(node.id)!.rows[0];
        return node.type === 'getUiDefault' ? constant(row.initial, row.type)
          : { kind: 'readState', scope: 'uiProperty', key: row.key, pageExpr: constant(graph.uiPageId!, 'ui'), dataType: row.type };
      }
      case 'getComponentState': case 'getComponentVariable': {
        const slot = componentSlots!.get(node.id)!;
        return { kind: 'readState', scope: 'component', key: slot.key, dataType: slot.type };
      }
      case 'getPlayerPreference': {
        const slot = preferenceSlots!.get(node.id)!;
        return { kind: 'readState', scope: 'preference', key: slot.key, dataType: slot.type,
          ...(slot.characterInput ? { memberExpr: makeInput(node, 'characterId') } : {}) };
      }
      case 'getVariable': { const s = state.get(node.id)!; return { kind: 'readState', scope: s.scope, key: s.variable.id, ...(s.pageId ? { pageExpr: constant(s.pageId, 'ui') } : {}), dataType: s.variable.type }; }
      case 'math': case 'compare': return { kind: 'binary', op: String(node.type === 'math' ? node.properties.operation ?? node.properties.operator ?? 'add' : node.properties.operator ?? 'eq'), left: makeInput(node, 'a'), right: makeInput(node, 'b') };
      case 'not': return { kind: 'unary', op: 'not', operand: makeInput(node, 'a') };
      case 'xor': return { kind: 'binary', op: 'xor', left: makeInput(node, 'a'), right: makeInput(node, 'b') };
      case 'and': return { kind: 'lazyBranch', condExpr: makeInput(node, 'a'), thenExpr: makeInput(node, 'b'), elseExpr: constant(false, 'boolean') };
      case 'or': return { kind: 'lazyBranch', condExpr: makeInput(node, 'a'), thenExpr: constant(true, 'boolean'), elseExpr: makeInput(node, 'b') };
      case 'select': return { kind: 'lazyBranch', condExpr: makeInput(node, 'condition'), thenExpr: makeInput(node, 'true_value'), elseExpr: makeInput(node, 'false_value') };
      case 'selectByKey': { const definition = choice.get(node.id)!; return { kind: 'selectByKey', keyExpr: makeInput(node, 'key'), cases: Object.fromEntries(definition.cases!.map(c => [JSON.stringify(c.key), makeInput(node, `case_${c.id}`)])), defaultExpr: makeInput(node, 'default'), keyType: definition.keyType, valueType: definition.valueType }; }
      case 'formatText': return { kind: 'formatText', format: makeInput(node, 'format'), value: makeInput(node, 'value') };
      case 'makeUiTransform': return { kind: 'makeRecord', schemaId: 'uiTransform', fields: Object.fromEntries(transformFields.filter(field => String(node.properties.fields ?? '').split(',').includes(field) && (incoming.has(at(node.id, field)) || inputValue(node, field) !== undefined)).map(field => [field, makeInput(node, field)])) };
      case 'forLoop': return read(`loop:${node.id}:index`, 'number');
      case 'callFunction': case 'callMacro': return read(callSlot(node, pinId.slice(4)), pinOf(node, pinId)!.dataType);
      default: throw new Error(`降糖门禁漏检输出节点：${node.type}`);
    }
  };
  // Materialize every pure output to validate the whole data topology and retain disconnected data-edge origins.
  for (const node of graph.nodes) if (hasDataExpression(node.type)) for (const pin of node.pins.filter(pin => pin.direction === 'output')) makeOutput(node, pin.id);
  const blockId = (node: AuthoringNode) => `block:${node.id}`;
  const end = 'ir:end';
  const target = (node: AuthoringNode, pinId: string) => sourceLinks(node, pinId)[0]?.toNodeId ? blockId(nodes.get(sourceLinks(node, pinId)[0].toNodeId)!) : end;
  const checkpoint = (node: AuthoringNode): IrStmt => ({ kind: 'checkpoint', originId: origin(node), ...(node.type === 'event' ? { execPinId: 'exec' } : { execPinId: 'exec_in' }) });
  for (const node of graph.nodes) {
    if (!isExec(node.type)) continue;
    const statements: IrStmt[] = [checkpoint(node)], id = blockId(node), originId = origin(node);
    const stage = stageEffects.get(node.id);
    const actionInputs = stageActionInputs(node.type);
    if (actionInputs) {
      const fields = Object.fromEntries(Object.keys(actionInputs).map(pinId => [pinId, makeInput(node, pinId)]));
      const record: IrExpr = { kind: 'makeRecord', schemaId: 'stageActionInputs', fields };
      statements.push({ kind: 'effect', effectId: 'stageAction', args: [constant(node.id, 'string'), record], originId }, { kind: 'jump', target: target(node, 'exec_out') });
    } else if (stage) {
      const args = stage.definition.inputs.map(input => makeInput(node, input.id));
      statements.push({ kind: 'effect', effectId: stage.definition.storedType, capabilityScope: stage.scope, args, originId }, { kind: 'jump', target: target(node, 'exec_out') });
    } else switch (node.type) {
      case 'event': statements.push({ kind: 'jump', target: target(node, 'exec') }); entries.push({ id: `entry:${node.id}`, graphId: graph.id, blockId: id, execPinId: 'exec' }); break;
      case 'showUiPage': {
        const slot = storyPages!.get(node.id)!;
        const fields: Record<string, IrExpr> = {};
        for (const key of Object.keys(slot.inputs)) {
          const pinId = `arg_${key}`;
          if (incoming.has(at(node.id, pinId)) || inputValue(node, pinId) !== undefined) fields[key] = makeInput(node, pinId);
        }
        const inputs: IrExpr = { kind: 'makeRecord', schemaId: 'pageInputs', fields };
        const payload: IrExpr = { kind: 'makeRecord', schemaId: 'pageCall', fields: { key: constant(slot.key, 'string'), inputs } };
        statements.push({ kind: 'suspend', suspendKind: 'page', payload, resultSlot: `page:${node.id}`, resumeTarget: target(node, 'exec_out'), originId });
        break;
      }
      case 'preventPageClose': {
        statements.push({ kind: 'effect', effectId: 'preventPageClose', capabilityScope: 'page', args: [constant(graph.uiPageId!, 'ui')], originId },
          { kind: 'jump', target: target(node, 'exec_out') });
        break;
      }
      case 'setPageOutput': case 'closeUiPage': {
        const slot = pageSlots!.get(node.id)!;
        const fields: Record<string, IrExpr> = {};
        if (slot.type === 'closeUiPage') for (const key of slot.outputs) fields[key] = makeInput(node, `out_${key}`);
        else if (slot.type === 'setPageOutput') fields[slot.key] = makeInput(node, 'value');
        const args: IrExpr[] = [constant(graph.uiPageId!, 'ui'), { kind: 'makeRecord', schemaId: 'pageOutputs', fields }];
        if (slot.type === 'closeUiPage') args.push(makeInput(node, 'result'), makeInput(node, 'reason'));
        statements.push({ kind: 'effect', effectId: 'writePageOutputs', capabilityScope: 'page', args, originId }, { kind: 'jump', target: target(node, 'exec_out') });
        break;
      }
      case 'playStory': {
        const slot = pageSlots!.get(node.id)!;
        if (slot.type !== 'playStory') break;
        statements.push({ kind: 'suspend', suspendKind: 'story', payload: { owner: graph.uiPageId!, playback: slot.index },
          ...(slot.returns && { resumeTarget: target(node, 'exec_out') }), originId });
        break;
      }
      case 'confirmMessage': {
        const slot = pageSlots!.get(node.id)!;
        if (slot.type !== 'confirmMessage') break;
        const resultSlot = `confirmation:${node.id}`;
        const fields: Record<string, IrExpr> = { owner: constant(graph.uiPageId!, 'ui'), definition: constant(slot.definition), answers: constant(slot.answers) };
        if (slot.message) fields.message = makeInput(node, 'message');
        statements.push({ kind: 'suspend', suspendKind: 'confirm', payload: { kind: 'makeRecord', schemaId: 'confirmation', fields }, resultSlot, originId },
          { kind: 'branch', cond: { kind: 'getField', record: read(resultSlot), field: 'accepted' }, trueTarget: target(node, 'yes'), falseTarget: target(node, 'no'), truePinId: 'yes', falsePinId: 'no', originId });
        break;
      }
      case 'setUiProperty': case 'resetUiProperty': {
        const rows = uiSlots!.get(node.id)!.rows;
        const assignment: IrExpr = node.type === 'resetUiProperty' ? constant(rows[0].key, 'string')
          : { kind: 'makeRecord', schemaId: 'uiProperties', fields: Object.fromEntries(rows.map(row => [row.key, makeInput(node, row.pinId)])) };
        statements.push({ kind: 'effect', effectId: 'writeUiProperties', capabilityScope: 'page', args: [constant(graph.uiPageId!, 'ui'), assignment], originId },
          { kind: 'jump', target: target(node, 'exec_out') });
        break;
      }
      case 'setComponentState': case 'setComponentVariable': case 'sendComponentMessage': {
        const slot = componentSlots!.get(node.id)!;
        const args = [constant(slot.key, 'string')];
        if (slot.type) args.push(makeInput(node, 'value'));
        statements.push({ kind: 'effect', effectId: node.type === 'sendComponentMessage' ? 'sendComponentMessage' : 'writeState',
          capabilityScope: 'component', args, valueType: slot.type, originId }, { kind: 'jump', target: target(node, 'exec_out') });
        break;
      }
      case 'setPlayerPreference': {
        const slot = preferenceSlots!.get(node.id)!;
        const args = [constant(slot.key, 'string'), makeInput(node, 'value')];
        if (slot.characterInput) args.push(makeInput(node, 'characterId'));
        statements.push({ kind: 'effect', effectId: 'setVariable', capabilityScope: 'preference', args, valueType: slot.type, originId },
          { kind: 'jump', target: target(node, 'exec_out') });
        break;
      }
      case 'setTableField': case 'purchaseItem': {
        const resultSlot = 'table:' + node.id;
        statements.push({ kind: 'effect', effectId: 'writeTable', args: [tableRequest(node, node.type)], resultSlot, originId });
        if (node.type === 'purchaseItem') {
          statements.push({ kind: 'branch', cond: read(resultSlot, 'boolean'), trueTarget: target(node, 'exec_out'), falseTarget: target(node, 'blocked'), truePinId: 'exec_out', falsePinId: 'blocked', originId });
        } else statements.push({ kind: 'jump', target: target(node, 'exec_out') });
        break;
      }
      case 'setVariable': { const s = state.get(node.id)!; statements.push({ kind: 'effect', effectId: 'setVariable', capabilityScope: s.scope, args: [constant(s.variable.id, 'string'), makeInput(node, 'value'), ...(s.pageId ? [constant(s.pageId, 'ui')] : [])], valueType: s.variable.type, originId }, { kind: 'jump', target: target(node, 'exec_out') }); break; }
      case 'setOutput': statements.push({ kind: 'effect', effectId: 'setOutput', args: [constant(String(node.properties.outputId), 'string'), makeInput(node, 'value')], valueType: outputs.get(String(node.properties.outputId))!.dataType, originId }, { kind: 'jump', target: target(node, 'exec_out') }); break;
      case 'branch': statements.push({ kind: 'branch', cond: makeInput(node, 'condition'), trueTarget: target(node, 'true'), falseTarget: target(node, 'false'), originId }); break;
      case 'switchValue': { const definition = choice.get(node.id)!; statements.push({ kind: 'switch', key: makeInput(node, 'key'), table: Object.fromEntries(definition.cases!.map(c => [JSON.stringify(c.key), target(node, `case_${c.id}`)])), casePinIds: Object.fromEntries(definition.cases!.map(c => [JSON.stringify(c.key), `case_${c.id}`])), keyType: definition.keyType, defaultTarget: target(node, 'default'), originId }); break; }
      case 'sequence': statements.push({ kind: 'pushSuccessors', targets: node.pins.filter(pin => pin.direction === 'output' && pin.dataType === 'exec').map(pin => target(node, pin.id)) }); break;
      case 'delay': statements.push({ kind: 'suspend', suspendKind: 'time', payload: makeInput(node, 'seconds'), resumeTarget: target(node, 'exec_out'), originId }); break;
      case 'savedAction': {
        const overridePins = node.pins.filter(pin => pin.direction === 'input' && pin.dataType !== 'exec' && (incoming.has(at(node.id, pin.id)) || inputValue(node, pin.id) !== undefined));
        const overrides: IrExpr = { kind: 'makeRecord', schemaId: 'savedActionOverrides', fields: Object.fromEntries(overridePins.map(pin => [pin.id, makeInput(node, pin.id)])) };
        statements.push({ kind: 'effect', effectId: 'savedAction', args: [constant(node.properties.action as string, 'string'), overrides], originId }, { kind: 'jump', target: target(node, 'exec_out') });
        break;
      }
      case 'callFunction': case 'callMacro': {
        const called = graphs.get(String(node.properties.graphId))!;
        const args = Object.fromEntries((called.exposedInputs ?? []).map(pin => [pin.id, makeInput(node, `arg_${pin.id}`)]));
        const resultSlots = Object.fromEntries((called.exposedOutputs ?? []).map(pin => [pin.id, callSlot(node, pin.id)]));
        statements.push({ kind: 'callGraph', graphId: called.id, args, resultSlots, nextTarget: target(node, 'exec_out'), originId });
        break;
      }
      case 'return': statements.push({ kind: 'return' }); break;
      case 'forLoop': {
        const index = `loop:${node.id}:index`, last = `loop:${node.id}:last`, test = `${id}:test`, dispatch = `${id}:dispatch`, increment = `${id}:increment`, validate = `${id}:validate`, invalid = `${id}:invalid`;
        statements.push({ kind: 'evalToLocal', slot: index, expr: { kind: 'unary', op: 'integer', operand: makeInput(node, 'first_index') }, originId }, { kind: 'evalToLocal', slot: last, expr: { kind: 'unary', op: 'integer', operand: makeInput(node, 'last_index') }, originId }, { kind: 'jump', target: validate });
        blocks.push({ id: validate, statements: [{ kind: 'branch', cond: { kind: 'binary', op: 'gte', left: { kind: 'binary', op: 'subtract', left: read(last, 'number'), right: read(index, 'number') }, right: constant(100000, 'number') }, trueTarget: invalid, falseTarget: test }] }, { id: invalid, statements: [{ kind: 'fail', code: 'loopRange', message: '计数循环单次最多 100000 次。', originId }] }, { id: test, statements: [{ kind: 'branch', cond: { kind: 'binary', op: 'lte', left: read(index, 'number'), right: read(last, 'number') }, trueTarget: dispatch, falseTarget: target(node, 'completed'), truePinId: 'loop_body', falsePinId: 'completed', originId }] }, { id: dispatch, statements: [{ kind: 'pushSuccessors', targets: [target(node, 'loop_body'), increment] }] }, { id: increment, statements: [{ kind: 'evalToLocal', slot: index, expr: { kind: 'binary', op: 'add', left: read(index, 'number'), right: constant(1, 'number') }, originId }, { kind: 'jump', target: test }] });
        break;
      }
    }
    blocks.push({ id, statements });
  }
  blocks.push({ id: end, statements: [] });
  const defaults = (pins: readonly AuthoringPin[]) => Object.fromEntries(pins.filter(pin => pin.defaultValue !== undefined).map(pin => [pin.id, jsonClone(pin.defaultValue!)]));
  const types = (pins: readonly AuthoringPin[]) => Object.fromEntries(pins.map(pin => [pin.id, pin.dataType]));
  const result = { ...base(), inputDefaults: defaults(graph.exposedInputs ?? []), inputTypes: types(graph.exposedInputs ?? []), outputDefaults: defaults(graph.exposedOutputs ?? []), outputTypes: types(graph.exposedOutputs ?? []), stateDefaults: Object.fromEntries((graph.localVariables ?? []).map(variable => [variable.id, jsonClone(variable.initial)])), stateTypes: Object.fromEntries((graph.localVariables ?? []).filter(variable => variable.type).map(variable => [variable.id, variable.type!])) };
  // Every object in the result is owned: caller input, graph pins and registry metadata remain untouched.
  return deepFreezeIr(jsonClone(result));
}
