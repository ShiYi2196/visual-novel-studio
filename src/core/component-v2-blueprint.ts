import type { BlueprintGraph, BlueprintNode, BlueprintPin, Project } from './model';
import { projectGraphs } from './project-resources';
import { componentDefinitionV2, componentFieldValueProblem } from './component-v2-contract';
import type { ComponentEvent, ComponentMessage } from './component-v2-schema';
import { uiPage } from './ui-pages';

export const componentBlueprintCatalog = {
  getComponentState: { name: '读取组件状态', category: '状态与计算', hint: '读取此挂载实例的私有状态。' },
  setComponentState: { name: '写入组件状态', category: '状态与计算', hint: '仅修改当前挂载实例的私有状态，可随存档和回退恢复。' },
  getComponentEventValue: { name: '读取组件事件数据', category: '复用与参数', hint: '读取本次事件的对象、事件值、定时累计次数／秒数或消息内容；缺少对应数据时留空。' },
  sendComponentMessage: { name: '发送组件消息', category: '界面与动画', hint: '发送已声明的具名消息；同一页面的组件和页面逻辑可以订阅。' },
  eventComponentMessage: { name: '收到组件消息', category: '界面与动画', hint: '当前页面收到该组件消息时执行；可在页面逻辑中读取消息内容。' },
  getComponentVariable: { name: '读取组件引用的变量', category: '状态与计算', hint: '通过已声明的变量字段读取挂载实例选择的作品变量。' },
  setComponentVariable: { name: '写入组件引用的变量', category: '状态与计算', hint: '修改此挂载实例选择的可读写作品变量，需要在组件能力中授权。' },
} as const;

export type ComponentBlueprintNodeType = keyof typeof componentBlueprintCatalog;
export const isComponentBlueprintNode = (type: string): type is ComponentBlueprintNodeType => Object.hasOwn(componentBlueprintCatalog, type);

export const componentBlueprintEventNames: Record<ComponentEvent['event'], string> = {
  show: '页面显示', hide: '页面关闭', click: '点击时', valueChanged: '数值变化时', textCommitted: '文字提交时', timer: '定时', message: '收到消息时',
};

export const componentEventValueKeys = {
  self: '挂载对象', source: '触发对象', value: '本次值', previous: '上次值', messageName: '消息名称', message: '消息内容', count: '累计次数', elapsed: '累计秒数',
} as const;

type EventValueKey = keyof typeof componentEventValueKeys;
type DataType = BlueprintPin['dataType'];
const pin = (id: string, name: string, direction: BlueprintPin['direction'], dataType: DataType): BlueprintPin => ({ id, name, direction, dataType, required: false });
const input = (id: string, name: string, dataType: DataType) => pin(id, name, 'input', dataType);
const output = (id: string, name: string, dataType: DataType) => pin(id, name, 'output', dataType);
const exec = () => output('exec', '执行', 'exec');
const run = (...pins: BlueprintPin[]) => [input('exec_in', '执行', 'exec'), ...pins, output('exec_out', '完成', 'exec')];
const asText = (value: unknown) => typeof value === 'string' ? value : '';

export function componentPageMessages(project: Project): { message: ComponentMessage; compatible: boolean }[] {
  const messages = new Map<string, { message: ComponentMessage; compatible: boolean }>();
  for (const graph of projectGraphs(project)) {
    const definition = componentDefinitionV2(graph);
    if (!definition) continue;
    for (const message of definition.messages ?? []) {
      if (!definition.capabilities?.emits?.includes(message.name)) continue;
      const existing = messages.get(message.name);
      if (!existing) messages.set(message.name, { message, compatible: true });
      else if (existing.message.payloadType !== message.payloadType) existing.compatible = false;
    }
  }
  return [...messages.values()];
}

export function componentBlueprintNodeAvailable(graph: BlueprintGraph, type: ComponentBlueprintNodeType): boolean {
  return type === 'eventComponentMessage' ? graph.kind === 'ui' && !graph.componentDefinition : !!componentDefinitionV2(graph) && !graph.script;
}

export function componentBlueprintEventForNode(graph: BlueprintGraph, node: BlueprintNode): ComponentEvent | undefined {
  return node.type === 'event' ? componentDefinitionV2(graph)?.events?.find(event => event.entryNodeId === node.id) : undefined;
}

export function initializeComponentBlueprintNode(node: BlueprintNode, type: ComponentBlueprintNodeType, project?: Project, graph?: BlueprintGraph): void {
  const definition = componentDefinitionV2(graph);
  if (type === 'getComponentState' || type === 'setComponentState') node.properties = { stateId: definition?.state?.[0]?.id ?? '' };
  if (type === 'getComponentVariable' || type === 'setComponentVariable') node.properties = { fieldId: definition?.capabilities?.variables?.find(item => type === 'getComponentVariable' || item.access === 'readWrite')?.fieldId ?? '' };
  if (type === 'sendComponentMessage') node.properties = { message: definition?.capabilities?.emits?.[0] ?? '' };
  if (type === 'getComponentEventValue') node.properties = { key: 'self' };
  if (type === 'eventComponentMessage') node.properties = { pageId: graph?.uiPageId ?? '', message: project ? componentPageMessages(project).find(item => item.compatible)?.message.name ?? '' : '' };
  node.pins = componentBlueprintPins(project, graph, node) ?? [];
}

export function componentBlueprintPins(project: Project | undefined, graph: BlueprintGraph | undefined, node: BlueprintNode): BlueprintPin[] | undefined {
  const definition = componentDefinitionV2(graph), event = graph && node.type === 'event' ? componentBlueprintEventForNode(graph, node) : undefined;
  if (event) {
    const pins = [output('exec', `${componentBlueprintEventNames[event.event]} · 开始`, 'exec'), output('self', '挂载对象', 'component'), output('source', '触发对象', 'component')];
    if (event.event === 'valueChanged') pins.push(output('value', '本次值', 'any'), output('previous', '上次值', 'any'));
    else if (event.event === 'textCommitted') pins.push(output('value', '提交文字', 'string'));
    else if (event.event === 'timer') pins.push(output('count', '累计次数', 'number'), output('elapsed', '累计秒数', 'number'));
    else if (event.event === 'message') {
      pins.push(output('messageName', '消息名称', 'string'));
      const message = definition?.messages?.find(item => item.name === event.message);
      if (message?.payloadType) pins.push(output('message', '消息内容', message.payloadType));
    }
    return pins;
  }
  if (!isComponentBlueprintNode(node.type)) return;
  switch (node.type) {
    case 'getComponentState': case 'setComponentState': {
      const state = definition?.state?.find(item => item.id === node.properties.stateId);
      return node.type === 'getComponentState' ? [output('value', '当前值', state?.type ?? 'any')] : run(input('value', '新值', state?.type ?? 'any'));
    }
    case 'getComponentVariable': case 'setComponentVariable': {
      const field = definition?.fields?.[asText(node.properties.fieldId)];
      const type = field?.variableType ?? 'any';
      return node.type === 'getComponentVariable' ? [output('value', '当前值', type)] : run(input('value', '新值', type));
    }
    case 'getComponentEventValue': {
      const key = asText(node.properties.key);
      const types = new Set(definition?.events?.filter(event => event.event === 'message').map(event => definition.messages?.find(message => message.name === event.message)?.payloadType));
      const messageType = types.size === 1 ? [...types][0] : undefined;
      const type = key === 'self' || key === 'source' ? 'component' : ['count', 'elapsed'].includes(key) ? 'number' : key === 'messageName' ? 'string' : key === 'message' ? messageType ?? 'any' : 'any';
      return [output('value', Object.hasOwn(componentEventValueKeys, key) ? componentEventValueKeys[key as EventValueKey] : '事件数据', type)];
    }
    case 'sendComponentMessage': {
      const message = definition?.messages?.find(item => item.name === node.properties.message);
      return message?.payloadType ? run(input('value', '消息内容', message.payloadType)) : run();
    }
    case 'eventComponentMessage': {
      const picked = project && componentPageMessages(project).find(item => item.message.name === node.properties.message && item.compatible);
      return [exec(), output('messageName', '消息名称', 'string'), ...(picked?.message.payloadType ? [output('value', '消息内容', picked.message.payloadType)] : [])];
    }
  }
}

export function componentBlueprintNodeProblems(project: Project, graph: BlueprintGraph, node: BlueprintNode): string[] {
  if (!isComponentBlueprintNode(node.type)) return [];
  if (!componentBlueprintNodeAvailable(graph, node.type)) return [node.type === 'eventComponentMessage' ? '组件消息入口只能用于页面事件图；组件定义请在定义中添加消息事件。' : '此节点必须放在第二版组件的蓝图实现中。'];
  const definition = componentDefinitionV2(graph), problems: string[] = [];
  if (node.type === 'getComponentState' || node.type === 'setComponentState') {
    const state = definition?.state?.find(item => item.id === node.properties.stateId);
    if (!state) problems.push('请选择已声明的实例状态。');
    else if (node.type === 'setComponentState' && state.type === 'list' && !graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'value')) problems.push('列表状态必须通过列表引脚传值。');
    else if (node.type === 'setComponentState') {
      const value = node.properties.value ?? node.pins.find(pin => pin.id === 'value')?.defaultValue;
      if (value !== undefined && !graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'value')) {
        const issue = componentFieldValueProblem({ type: state.type, itemType: state.itemType }, value);
        if (issue) problems.push(issue);
      }
    }
  }
  if (node.type === 'getComponentVariable' || node.type === 'setComponentVariable') {
    const fieldId = asText(node.properties.fieldId), field = definition?.fields?.[fieldId];
    const capability = definition?.capabilities?.variables?.find(item => item.fieldId === fieldId);
    if (field?.type !== 'variable' || !capability) problems.push('请选择在能力中声明的作品变量字段。');
    else if (node.type === 'setComponentVariable' && capability.access !== 'readWrite') problems.push('此变量字段只读；请在定义和能力中启用读写。');
  }
  if (node.type === 'getComponentEventValue' && !Object.hasOwn(componentEventValueKeys, asText(node.properties.key))) problems.push('请选择本次事件的数据。');
  if (node.type === 'sendComponentMessage' && !definition?.capabilities?.emits?.includes(asText(node.properties.message))) problems.push('请选择有发送能力的已声明消息。');
  if (node.type === 'eventComponentMessage') {
    const pageId = asText(node.properties.pageId) || graph.uiPageId;
    if (!pageId || !uiPage(project, pageId) || graph.uiPageId && graph.uiPageId !== pageId) problems.push('请选择本事件图所属页面。');
    const choice = componentPageMessages(project).find(item => item.message.name === node.properties.message);
    if (!choice) problems.push('请选择已声明并可发送的组件消息。');
    else if (!choice.compatible) problems.push('同名组件消息的荷载类型不一致。');
  }
  const expected = componentBlueprintPins(project, graph, node)!;
  if (expected.length !== node.pins.length || expected.some(pin => !node.pins.some(existing => pin.id === existing.id && pin.direction === existing.direction && pin.dataType === existing.dataType))) problems.push('节点引脚与当前组件声明不一致，请同步定义或重新添加节点。');
  return problems;
}
