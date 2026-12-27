import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins } from './blueprint';
import { availableBlueprintName } from './blueprint-names';
import { componentDefinitionV2 } from './component-v2-contract';
import { componentMessageSchema } from './component-v2-schema';
import { addRuntimeFieldParameter } from './game-runtime-blueprint-authoring';
import type { BlueprintGraph, BlueprintNode, Project, Variable } from './model';
import { addProjectGraphs, projectGraphs } from './project-resources';
import { attachStoryObjectBlueprint } from './story-object-authoring';
import { storyObjectKey, type StoryObjectTarget } from './story-object-schema';
import { setUiBehaviorDefinition } from './ui-behavior-definition';

export interface StoryObjectLinkRequest {
  sender: StoryObjectTarget;
  receiver: StoryObjectTarget;
  event: 'show' | 'hide' | 'timer';
  intervalSeconds?: number;
  operation: 'increment' | 'enable' | 'disable';
  variableId?: string;
  name?: string;
}

type Endpoint = { objectId: string; graphId: string; mountId: string };
type LinkDirection = 'send' | 'receive';
type Link = Omit<Endpoint, 'objectId'> & { name: string; direction: LinkDirection; peers: Endpoint[] };
const eventNames = { show: '进入', hide: '离开', timer: '定时' };
const operationNames = { increment: '次数加一', enable: '打开开关', disable: '关闭开关' };

export function storyObjectLinkVariables(project: Project, operation: StoryObjectLinkRequest['operation']): Variable[] {
  const type = operation === 'increment' ? 'number' : 'boolean';
  return project.variables.filter(variable => variable.type === type && !variable.persistent && !variable.source);
}

function linkName(project: Project, request: StoryObjectLinkRequest) {
  const used = new Set<string>();
  for (const graph of projectGraphs(project)) {
    for (const message of componentDefinitionV2(graph)?.messages ?? []) used.add(message.name);
    for (const node of graph.nodes) if (node.type === 'eventComponentMessage' || node.type === 'sendComponentMessage') {
      used.add(String(node.properties.message));
    }
  }
  if (request.name?.trim()) {
    const message = componentMessageSchema.safeParse({ name: request.name.trim() });
    if (!message.success) throw new Error('消息名最多 120 个字，可使用中文、字母、数字、下划线、点、冒号和连字符。');
    if (used.has(message.data.name)) throw new Error('此消息名已经使用，请换一个名称或留空自动命名。');
    return message.data.name;
  }
  const base = `${eventNames[request.event]}联动`;
  let name = base;
  for (let suffix = 2; used.has(name); suffix++) name = `${base}_${suffix}`;
  return name;
}

function wire(graph: BlueprintGraph, from: BlueprintNode, output: string, to: BlueprintNode, input: string) {
  const problem = connectBlueprintPins(graph, from.id, output, to.id, input);
  if (problem) throw new Error(problem);
}

function configureSender(project: Project, graph: BlueprintGraph, name: string, request: StoryObjectLinkRequest) {
  const entry = graph.nodes[0];
  const { event, intervalSeconds = 1 } = request;
  graph.description = `${eventNames[event]}时发送「${name}」，当前在场且订阅该消息的组件会收到通知。`;
  graph.componentDefinition = {
    version: 2, messages: [{ name }], capabilities: { emits: [name] },
    events: [{ id: 'notify', event, entryNodeId: entry.id, ...(event === 'timer' ? { intervalSeconds } : {}) }],
  };
  const send = blueprintNodeDefaults('sendComponentMessage', 1);
  send.properties = { message: name };
  graph.nodes.push(send);
  for (const node of graph.nodes) synchronizeBlueprintNodeValuePins(project, graph, node);
  wire(graph, entry, 'exec', send, 'exec_in');
}

function configureReceiver(project: Project, graph: BlueprintGraph, name: string, operation: StoryObjectLinkRequest['operation']) {
  const entry = graph.nodes[0], increment = operation === 'increment';
  graph.description = `在场期间每收到一次「${name}」，就${operationNames[operation]}。`;
  graph.exposedInputs = [{ ...blueprintPin('result', increment ? '联动次数' : '联动开关', 'input', 'string'), required: true }];
  graph.componentDefinition = {
    version: 2, messages: [{ name }],
    fields: { result: { type: 'variable', variableType: increment ? 'number' : 'boolean', access: 'readWrite' } },
    capabilities: { receives: [name], variables: [{ fieldId: 'result', access: 'readWrite' }] },
    events: [{ id: 'receive', event: 'message', entryNodeId: entry.id, message: name }],
  };
  const write = blueprintNodeDefaults('setComponentVariable', increment ? 2 : 1);
  write.properties = { fieldId: 'result', ...(!increment ? { value: operation === 'enable' } : {}) };
  graph.nodes.push(write);
  if (increment) {
    const read = blueprintNodeDefaults('getComponentVariable'), sum = blueprintNodeDefaults('math', 1);
    read.properties = { fieldId: 'result' };
    sum.properties = { operation: 'add', b: 1 };
    read.y = sum.y = 420;
    graph.nodes.push(read, sum);
    for (const node of graph.nodes) synchronizeBlueprintNodeValuePins(project, graph, node);
    wire(graph, read, 'value', sum, 'a');
    wire(graph, sum, 'result', write, 'value');
  } else for (const node of graph.nodes) synchronizeBlueprintNodeValuePins(project, graph, node);
  wire(graph, entry, 'exec', write, 'exec_in');
}

export function createStoryObjectLink(project: Project, request: StoryObjectLinkRequest) {
  if (project.blueprints.length > 254) throw new Error('创建联动需要两张蓝图，当前蓝图库剩余位置不足。');
  if (!Object.hasOwn(eventNames, request.event) || !Object.hasOwn(operationNames, request.operation)) throw new Error('请选择有效的触发时机和接收动作。');
  if (storyObjectKey(request.sender) === storyObjectKey(request.receiver)) throw new Error('请选择另一个对象接收消息。');
  if (request.event === 'timer' && request.intervalSeconds !== undefined && (!Number.isFinite(request.intervalSeconds) || request.intervalSeconds < .01 || request.intervalSeconds > 86400)) {
    throw new Error('定时间隔应为 0.01 至 86400 秒。');
  }
  if (request.variableId !== undefined && !storyObjectLinkVariables(project, request.operation).some(variable => variable.id === request.variableId)) {
    throw new Error('所选参数已不存在或类型不匹配，请选择可写入的普通剧情参数。');
  }
  const name = linkName(project, request);
  const title = name.replaceAll(':', '·').slice(0, 90);
  const candidate = { ...project, variables: [...project.variables], storyObjects: (project.storyObjects ?? []).map(object => ({ ...object, components: [...object.components] })) };
  const sender = createBlueprintGraph('function', availableBlueprintName(project, `发送 · ${title}`));
  const receiver = createBlueprintGraph('function', availableBlueprintName(project, `接收 · ${title}`));
  addProjectGraphs(candidate, sender, receiver);
  configureSender(candidate, sender, name, request);
  configureReceiver(candidate, receiver, name, request.operation);
  setUiBehaviorDefinition(candidate, sender.id, true);
  setUiBehaviorDefinition(candidate, receiver.id, true);
  const input = request.variableId ? { source: 'variable' as const, variableId: request.variableId, access: 'readWrite' as const }
    : addRuntimeFieldParameter(candidate, receiver, 'result');
  const sending = attachStoryObjectBlueprint(candidate, request.sender, sender.id);
  const receiving = attachStoryObjectBlueprint(candidate, request.receiver, receiver.id);
  receiving.behavior.inputs.result = input;
  project.storyObjects = candidate.storyObjects;
  project.blueprints = candidate.blueprints;
  project.timelinePresets = candidate.timelinePresets;
  project.schemaVersion = candidate.schemaVersion;
  if (candidate.contentBrowser !== project.contentBrowser) project.contentBrowser = candidate.contentBrowser;
  if (!request.variableId) project.variables = candidate.variables;
  return { name, variableId: input.variableId, sender: { ...sending, graph: sender }, receiver: { ...receiving, graph: receiver } };
}

export function storyObjectLinks(project: Project, target: StoryObjectTarget): Link[] {
  const key = storyObjectKey(target);
  const owner = project.storyObjects?.find(object => storyObjectKey(object.target) === key);
  if (!owner) return [];
  const graphs = new Map(project.blueprints.map(graph => [graph.id, graph]));
  const channels = new Map<string, { send: Endpoint[]; receive: Endpoint[] }>();
  const related: { name: string; direction: LinkDirection; endpoint: Endpoint }[] = [];
  for (const object of project.storyObjects ?? []) for (const behavior of object.components) {
    const graph = graphs.get(behavior.graphId), definition = componentDefinitionV2(graph);
    if (!graph || !definition) continue;
    const endpoint = { objectId: object.id, graphId: graph.id, mountId: behavior.id };
    const add = (name: string, direction: LinkDirection) => {
      const channel = channels.get(name) ?? { send: [], receive: [] };
      channel[direction].push(endpoint);
      channels.set(name, channel);
      if (object.id === owner.id) related.push({ name, direction, endpoint });
    };
    const sent = new Set(graph.nodes.filter(node => node.type === 'sendComponentMessage').map(node => node.properties.message));
    for (const name of definition.capabilities?.emits ?? []) if (sent.has(name)) add(name, 'send');
    for (const name of definition.capabilities?.receives ?? []) {
      if (definition.events?.some(event => event.event === 'message' && event.message === name)) add(name, 'receive');
    }
  }
  return related.map(({ name, direction, endpoint }) => ({
    name, direction, graphId: endpoint.graphId, mountId: endpoint.mountId,
    peers: channels.get(name)![direction === 'receive' ? 'send' : 'receive'],
  }));
}
