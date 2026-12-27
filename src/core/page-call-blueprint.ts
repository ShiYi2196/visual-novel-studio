import { adaptBlueprintNodeToPin, blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins } from './blueprint';
import { createBlueprintInputReader } from './blueprint-input-reader';
import { availableBlueprintName } from './blueprint-names';
import { makeId, maxBlueprintOutputs, type BlueprintGraph, type BlueprintNode, type BlueprintValue, type Project, type UiPageParameter, type Variable } from './model';
import { projectGraphs } from './project-resources';
import { addStoryParameter } from './parameter-sets';
import { uiPageInputValues, uiPageInterface, uiPageInterfaceKnown } from './ui-page-interface';
import { openingModalFromInput, resolveUiPageOpening, setBlueprintPageOpening, uiPageOpeningProblem, type UiPageOpening } from './ui-page-opening';
import { uiPage, uiPageOpenProblem, uiPages } from './ui-pages';
import { assignedSystemRoles } from './ui-system-page-settings';

export interface UiPageCallOptions {
  inputs?: Record<string, BlueprintValue>;
  inputVariables?: Record<string, string>;
  outputVariables?: Record<string, string>;
  resultVariableId?: string;
  saveMode?: 'save' | 'load';
  opening?: UiPageOpening;
}

export function pageCallValueType(type: UiPageParameter['dataType']): type is 'number' | 'boolean' | 'string' {
  return type === 'string' || type === 'number' || type === 'boolean';
}

export const newPageReceiver = '@new';

const pageCallNodes = new Set(['event', 'showUiPage', 'setOutput', 'getInput', 'getVariable', 'setVariable', 'compare', 'branch', 'comment']);

export function directStoryPage(project: Project, graph: BlueprintGraph | undefined) {
  if (!graph || graph.kind !== 'function' || graph.uiPageId || graph.script || graph.native) return;
  const open = graph.nodes.find(node => node.type === 'showUiPage');
  if (!open || typeof open.properties.pageId !== 'string') return;
  if (graph.nodes.some(node => !pageCallNodes.has(node.type) || node !== open && node.type === 'showUiPage')) return;
  if (graph.links.some(link => link.toNodeId === open.id && link.toPinId === 'pageId')) return;
  const entry = graph.nodes.find(node => node.type === 'event');
  if (entry && graph.links.some(link => link.fromNodeId === entry.id && link.fromPinId === 'exec' && link.toNodeId === open.id && link.toPinId === 'exec_in')) {
    return project.ui.customPages.find(page => page.id === open.properties.pageId);
  }
}

export function storyPageChoices(project: Project) {
  const dedicated = new Set(project.minigames.map(game => game.uiPageId));
  for (const preset of project.gamePresets ?? []) dedicated.add(preset.pageId);
  return uiPages(project).filter(page => !page.template && !page.disabled && !page.openProblem
    && !dedicated.has(page.id) && !assignedSystemRoles(project, page.id).length);
}

export function createPageReceivers(project: Project, pageId: string, choices: Record<string, string>, result?: string) {
  const outputs = uiPageInterface(project, pageId)?.outputs ?? [];
  const page = uiPage(project, pageId);
  if (!page || page.template) throw new Error('请选择有效的自定义页面。');
  const requested = Object.entries(choices).map(([key, value]) => {
    const port = outputs.find(item => item.id === key);
    if (!port || !pageCallValueType(port.dataType)) throw new Error('页面结果已变更，请重新选择要接收的参数。');
    return { key, value, name: port.name, type: port.dataType };
  });
  const outputVariables = Object.fromEntries(requested.map(({ key, value, name, type }) => [key, value === newPageReceiver ? addStoryParameter(project, name, type) : value]));
  const resultVariableId = result === newPageReceiver ? addStoryParameter(project, page.name + '关闭文字', 'string') : result;
  return { outputVariables, resultVariableId };
}

export function pageCallVariableMatches(variable: Variable, type: UiPageParameter['dataType']) {
  return !variable.source && variable.type === type && pageCallValueType(type);
}

function resolveBindings(project: Project, pageId: string, options: UiPageCallOptions, wait: boolean) {
  const definition = uiPageInterface(project, pageId);
  const reads = new Map<string, Variable>();
  const writes = new Map<string, Variable>();
  const targets = new Set<string>();
  const resolve = (id: string, name: string, type: UiPageParameter['dataType']) => {
    const variable = project.variables.find(item => item.id === id);
    if (!variable) throw new Error('请为「' + name + '」选择有效的作品参数。');
    if (!pageCallVariableMatches(variable, type)) throw new Error('「' + name + '」需要同类型的可写参数，请重新选择。');
    return variable;
  };
  const receive = (pin: string, name: string, type: UiPageParameter['dataType'], id: string) => {
    if (!wait) throw new Error('接收返回内容需要等待界面关闭，请修改继续时机或取消接收。');
    const variable = resolve(id, name, type);
    if (targets.has(id)) throw new Error('多个结果不能同时写入「' + variable.name + '」，请为每个结果选择不同参数。');
    targets.add(id);
    writes.set(pin, variable);
  };
  for (const [key, id] of Object.entries(options.inputVariables ?? {})) {
    const port = definition?.inputs.find(item => item.id === key);
    if (!port) throw new Error('页面输入已变更，请重新选择要读取的参数。');
    if (Object.hasOwn(options.inputs ?? {}, key)) throw new Error('「' + port.name + '」只能选择固定值或作品参数其中一项。');
    reads.set(key, resolve(id, port.name, port.dataType));
  }
  if (options.resultVariableId !== undefined) receive('result', '关闭文字', 'string', options.resultVariableId);
  for (const [key, id] of Object.entries(options.outputVariables ?? {})) {
    const port = definition?.outputs.find(item => item.id === key);
    if (!port) throw new Error('页面结果已变更，请重新选择要接收的参数。');
    receive('out_' + key, port.name, port.dataType, id);
  }
  const dynamic = Object.fromEntries(Array.from(reads, ([id, variable]) => [id, variable.initial]));
  const defaults = options.inputs === undefined && !reads.size ? undefined : uiPageInputValues(project, pageId, { ...options.inputs, ...dynamic });
  return { reads, writes, defaults };
}

export function buildPageCall(project: Project, pageId: string, wait: boolean | undefined, modal: boolean | undefined, options: UiPageCallOptions) {
  const overrides = { ...(wait === undefined ? {} : { wait }), ...(modal === undefined ? {} : { input: modal ? 'block' as const : 'controls' as const }), ...options.opening };
  const settings = resolveUiPageOpening(project, pageId, overrides);
  const page = uiPage(project, pageId);
  const problem = uiPageOpenProblem(project, pageId, settings.wait, openingModalFromInput(settings.input)) ?? uiPageOpeningProblem(project, pageId, overrides);
  if (!page || problem) throw new Error(problem ?? '页面已不存在。');
  if (projectGraphs(project).length >= 256) throw new Error('蓝图数量已达到上限。');
  const definition = uiPageInterface(project, pageId);
  if (!uiPageInterfaceKnown(definition)) throw new Error('页面接口版本不受支持，请先明确恢复接口。');
  if ((definition?.outputs.length ?? 0) + 2 > maxBlueprintOutputs) throw new Error('此页面结果超过入口模块可公开的数量（包括关闭结果与原因）。请在已有蓝图中直接使用“打开页面”节点，不会截断页面结果。');
  const { reads, writes, defaults } = resolveBindings(project, pageId, options, settings.wait);
  if (page.template && (reads.size || writes.size)) throw new Error('作品参数绑定适用于自定义页面。');
  const graph = createBlueprintGraph('function', availableBlueprintName(project, '打开 · ' + page.name));
  const add = (node: BlueprintNode, left: number, top = 80) => {
    node.x = left;
    node.y = top;
    graph.nodes.push(node);
    synchronizeBlueprintNodeValuePins(project, graph, node);
    return node;
  };
  const link = (from: BlueprintNode, output: string, to: BlueprintNode, input = 'exec_in') => {
    const error = connectBlueprintPins(graph, from.id, output, to.id, input);
    if (error) throw new Error('页面入口接线失败。' + error);
  };
  const open = blueprintNodeDefaults('showUiPage');
  open.properties = { pageId, saveMode: options.saveMode ?? 'load' };
  setBlueprintPageOpening(open, writes.size ? { ...overrides, wait: true, lifetime: 'owner' } : overrides);
  add(open, 480);
  link(graph.nodes[0], 'exec', open);
  const result = blueprintPin('result', '关闭结果', 'output', 'string', '');
  const reason = blueprintPin('reason', '关闭原因', 'output', 'string', '');
  const reserved = new Set([result.id, reason.id]);
  const publicId = (id: string) => {
    const key = reserved.has(id) ? makeId('page_port') : id;
    reserved.add(key);
    return key;
  };
  for (const [index, parameter] of (definition?.inputs ?? []).entries()) {
    const source = reads.get(parameter.id);
    let read: BlueprintNode;
    if (source) {
      read = blueprintNodeDefaults('getVariable');
      read.properties.variableId = source.id;
    } else {
      const pin = { ...parameter, id: publicId(parameter.id), direction: 'input' as const };
      if (defaults) pin.defaultValue = defaults[parameter.id];
      graph.exposedInputs.push(pin);
      read = createBlueprintInputReader(pin);
    }
    add(read, 60, 300 + index * 140);
    link(read, 'value', open, 'arg_' + parameter.id);
  }
  const outputs = [{ pin: result, source: 'result' }, { pin: reason, source: 'reason' }];
  for (const parameter of definition?.outputs ?? []) {
    const pin = { ...parameter, id: publicId(parameter.id), direction: 'output' as const, required: false };
    outputs.push({ pin, source: 'out_' + parameter.id });
  }
  let previous = open;
  for (const { pin, source } of outputs) {
    graph.exposedOutputs.push(pin);
    const writer = blueprintNodeDefaults('setOutput');
    writer.properties.outputId = pin.id;
    add(writer, previous.x + 420);
    link(previous, 'exec_out', writer);
    link(open, source, writer, 'value');
    previous = writer;
  }
  if (writes.size) {
    const compare = adaptBlueprintNodeToPin(blueprintNodeDefaults('compare'), reason);
    compare.properties.b = 'completed';
    compare.name = '页面是否正常完成';
    add(compare, previous.x, 420);
    link(open, 'reason', compare, 'a');
    const branch = add(blueprintNodeDefaults('branch'), previous.x + 420);
    link(previous, 'exec_out', branch);
    link(compare, 'result', branch, 'condition');
    previous = branch;
    for (const [source, variable] of writes) {
      const writer = blueprintNodeDefaults('setVariable');
      writer.properties.variableId = variable.id;
      add(writer, previous.x + 420);
      link(previous, previous === branch ? 'true' : 'exec_out', writer);
      link(open, source, writer, 'value');
      previous = writer;
    }
  }
  return graph;
}
