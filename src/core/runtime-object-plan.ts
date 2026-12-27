import { blueprintStateScope } from './blueprint-state';
import { componentDefinitionV2, componentInitialState, uiComponentArguments } from './component-v2-contract';
import { componentVariableCapabilities } from './component-v2-execution';
import { gameRuntimeBehaviorDispatch } from './game-runtime-dispatch';
import type { Project } from './model';
import { projectGraphs } from './project-resources';
import { runtimeStoryTarget, storyObjectBehaviorDispatch } from './story-objects';
import { storyObjectKey } from './story-object-schema';

export type RuntimeObjectBinding = ReturnType<typeof gameRuntimeBehaviorDispatch>['entries'] extends Map<string, (infer Entry)[]> ? Entry : never;
type Scope = 'runtime' | 'story';
type PlanOptions = { scope?: Scope; active?: ReadonlySet<string> };
const scopeNames = { runtime: '常驻', story: '在场' };

function componentProperties(project: Project, { host, graph, behavior }: RuntimeObjectBinding) {
  const definition = componentDefinitionV2(graph);
  if (!definition) throw new Error('需要有效的组件定义。');
  for (const { fieldId, access } of definition.capabilities?.variables ?? []) {
    const input = behavior.inputs[fieldId];
    if (!input) continue;
    if (input.source !== 'variable' && input.source !== 'list' || access === 'readWrite' && input.access !== 'readWrite') {
      throw new Error(`变量字段「${fieldId}」需要明确授权的参数引用。`);
    }
  }
  const inputs = uiComponentArguments(graph, behavior, host.id, {}, { parameter: () => undefined });
  const fields = componentVariableCapabilities(project, graph, inputs);
  for (const node of graph.nodes) {
    if (node.type === 'getComponentVariable' || node.type === 'setComponentVariable') {
      if (!Object.hasOwn(fields, String(node.properties.fieldId))) throw new Error(`「${node.name}」缺少已授权的变量引用。`);
    }
    if (node.type !== 'getVariable' && node.type !== 'setVariable' || blueprintStateScope(project, node) === 'call') continue;
    if (!Object.values(fields).some(field => field.id === node.properties.variableId && (node.type === 'getVariable' || field.access === 'readWrite'))) {
      throw new Error(`「${node.name}」未获得对应参数的${node.type === 'getVariable' ? '读取' : '写入'}权限，请使用已授权的变量字段。`);
    }
  }
  return { inputs, fields, state: componentInitialState(graph), definition };
}

function componentEvent(binding: RuntimeObjectBinding) {
  const { behavior, graph, eventId, entryNodeId, intervalSeconds, message } = binding;
  const event = behavior.event;
  const entry = entryNodeId ?? graph.nodes.find(node => node.type === 'event')?.id;
  if (!eventId || !['show', 'hide', 'timer', 'message'].includes(event) || !graph.script && !graph.nodes.some(node => node.id === entry && node.type === 'event')) {
    throw new Error('没有可用的组件事件入口。');
  }
  if (event === 'timer' && (!intervalSeconds || !Number.isFinite(intervalSeconds) || intervalSeconds < .01 || intervalSeconds > 86400)) throw new Error('定时事件间隔须为 0.01 至 86400 秒。');
  if (event === 'message' && (!message || !componentDefinitionV2(graph)?.capabilities?.receives?.includes(message))) throw new Error('接收消息需要声明订阅能力。');
  return { id: eventId, event, entry, interval: intervalSeconds, message, binding };
}

export type RuntimeObjectMount = ReturnType<typeof componentProperties> & {
  scope: Scope; hostId: string; name: string; id: string; target?: ReturnType<typeof runtimeStoryTarget>;
  binding: RuntimeObjectBinding; events: ReturnType<typeof componentEvent>[];
};

export function runtimeObjectPlan(project: Project, { scope, active }: PlanOptions = {}) {
  const runtime = scope === 'story' ? [] : (project.gameRuntime?.objects ?? []).filter(object => object.enabled !== false && (!active || active.has(object.id)));
  const story = scope === 'runtime' ? [] : (project.storyObjects ?? []).filter(object => object.components.some(mount => mount.enabled !== false));
  const hosts = [
    ...runtime.map(object => ({ scope: 'runtime' as const, id: object.id, name: object.name, target: undefined,
      mounts: object.components.flatMap(mount => mount.enabled !== false && mount.behavior && mount.behavior.enabled !== false ? [mount.behavior] : []) })),
    ...story.map(object => ({ scope: 'story' as const, id: object.id, name: object.id, target: runtimeStoryTarget(object.target),
      mounts: object.components.filter(mount => mount.enabled !== false) })),
  ].filter(host => host.mounts.length);
  const mounts: RuntimeObjectMount[] = [];
  const problems: string[] = [];
  if (!hosts.length) return { mounts, problems };
  const graphNames = new Map(projectGraphs(project).map(graph => [graph.id, graph.name]));
  const counts = new Map<string, number>();
  const count = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const host of hosts) {
    count(`host:${host.id}`);
    if (host.target) count(`target:${storyObjectKey(host.target)}`);
    for (const mount of host.mounts) count(`mount:${mount.id}`);
  }
  const bindings = new Map<string, RuntimeObjectBinding[]>();
  function register(kind: Scope, dispatch: ReturnType<typeof gameRuntimeBehaviorDispatch>) {
    for (const issue of dispatch.problems) {
      const host = hosts.find(item => item.scope === kind && item.id === issue.componentId);
      problems.push(`${scopeNames[kind]}对象「${host?.name ?? issue.componentId}」的自定义组件「${graphNames.get(issue.graphId) ?? issue.graphId}」${issue.message}`);
    }
    for (const group of dispatch.entries.values()) for (const binding of group) {
      const list = bindings.get(binding.behavior.id) ?? [];
      list.push(binding);
      bindings.set(binding.behavior.id, list);
    }
  }
  if (runtime.length && project.gameRuntime) register('runtime', gameRuntimeBehaviorDispatch({ ...project, gameRuntime: { ...project.gameRuntime, objects: runtime } }));
  if (story.length) register('story', storyObjectBehaviorDispatch({ ...project, storyObjects: story }));
  for (const host of hosts) {
    if (counts.get(`host:${host.id}`) !== 1 || host.target && counts.get(`target:${storyObjectKey(host.target)}`) !== 1) {
      problems.push(`${scopeNames[host.scope]}对象「${host.name}」的标识或在场目标重复，请重新选择。`);
      continue;
    }
    for (const mount of host.mounts) {
      if (counts.get(`mount:${mount.id}`) !== 1) {
        problems.push(`${scopeNames[host.scope]}对象「${host.name}」的组件实例标识重复，请重新挂载。`);
        continue;
      }
      const group = bindings.get(mount.id);
      if (!group?.length) continue;
      const binding = group[0];
      const name = binding.host.text || host.name;
      try {
        const properties = componentProperties(project, binding);
        const events = group.map(componentEvent);
        const order = new Map(properties.definition.events?.map((event, index) => [event.id, index]));
        events.sort((first, second) => (order.get(first.id) ?? 0) - (order.get(second.id) ?? 0));
        if (new Set(events.map(event => event.id)).size !== events.length) throw new Error('事件标识重复。');
        mounts.push({ ...properties, scope: host.scope, hostId: host.id, name, target: host.target, id: mount.id, binding, events });
      } catch (error) {
        problems.push(`${scopeNames[host.scope]}对象「${name}」的自定义组件「${binding.graph.name}」${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  return { mounts, problems };
}
