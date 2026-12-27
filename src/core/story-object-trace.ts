import { componentDefinitionV2, uiComponentEvents } from './component-v2-contract';
import { componentRuntimeKey, type ComponentRuntimeIdentity, type ComponentRuntimeSnapshot } from './component-v2-state';
import { errorMessage } from './error-message';
import type { Project, VariableValue } from './model';
import { sameProjectValue } from './project-history';
import type { RuntimeComponentInvocation } from './runtime-component-transaction';
import type { StoryObject } from './story-object-schema';

export type StoryObjectTraceRecord = {
  nodeId: string;
  lineId?: string;
  at: number;
  hostId: string;
  mountId: string;
  graphId: string;
  eventId: string;
  entryNodeId?: string;
  event: 'show' | 'hide' | 'timer' | 'message';
  sourceHostId?: string;
  message?: string;
  count?: number;
  elapsed?: number;
  changes: { kind: 'variable' | 'state'; id: string; name: string; before: string; after: string }[];
  sent: string[];
  error?: string;
};

export interface StoryObjectTrace {
  records: StoryObjectTraceRecord[];
  dropped: number;
  error?: string;
  incomplete: boolean;
  routeNote: string;
  active: string[];
}

export const storyObjectTraceLimit = 128;

function readableValue(value: unknown): string {
  if (value === undefined || value === null) return '未设置';
  if (typeof value === 'boolean') return value ? '真' : '假';
  if (value === '') return '空文本';
  if (Array.isArray(value)) return `列表（${value.length} 项）`;
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return text.length > 120 ? `${text.slice(0, 119)}…` : text;
}

function traceMounts(project: Project, object: StoryObject) {
  const graphs = new Map(project.blueprints.map(graph => [graph.id, graph]));
  return new Map(object.components.flatMap(behavior => {
    const graph = graphs.get(behavior.graphId);
    if (!graph || behavior.enabled === false) return [];
    const events = new Map(uiComponentEvents(graph, behavior).map(event => [event.id, event]));
    return [[behavior.id, { graph, events, fields: componentDefinitionV2(graph)?.state ?? [] }] as const];
  }));
}

type Variables = Record<string, VariableValue>;
type Outcome = { snapshot: ComponentRuntimeSnapshot; variables: Variables };

export class StoryObjectTraceRecorder {
  private readonly mounts: ReturnType<typeof traceMounts>;
  private readonly parameters: Map<string, string>;
  private readonly records: StoryObjectTraceRecord[] = [];
  private location: { nodeId: string; lineId?: string } = { nodeId: '' };
  private dropped = 0;
  private error?: string;

  constructor(project: Project, private readonly object: StoryObject) {
    this.mounts = traceMounts(project, object);
    this.parameters = new Map(project.variables.map(variable => [variable.id, variable.name]));
  }

  locate(nodeId: string, lineId?: string) {
    this.location = { nodeId, lineId };
  }

  fail(cause: unknown) {
    this.error ??= errorMessage(cause);
  }

  event(at: number, identity: ComponentRuntimeIdentity, eventId: string, payload: RuntimeComponentInvocation['payload'], before: Outcome, result?: Outcome, cause?: unknown) {
    if (identity.hostId !== this.object.id) return;
    const mount = this.mounts.get(identity.mountId);
    const event = mount?.events.get(eventId);
    if (!mount || !event || (event.event !== 'show' && event.event !== 'hide' && event.event !== 'timer' && event.event !== 'message')) return;
    const record: StoryObjectTraceRecord = {
      ...this.location, at: Math.round(at * 1000) / 1000, hostId: identity.hostId, mountId: identity.mountId,
      graphId: mount.graph.id, eventId, entryNodeId: event.entryNodeId ?? mount.graph.nodes.find(node => node.type === 'event')?.id, event: event.event,
      changes: [], sent: [],
    };
    if (event.event === 'message') {
      record.message = event.message;
      if (typeof payload?.source === 'string') record.sourceHostId = payload.source;
    }
    if (event.event === 'timer') {
      if (typeof payload?.count === 'number') record.count = payload.count;
      if (typeof payload?.elapsed === 'number') record.elapsed = payload.elapsed;
    }
    if (result) {
      for (const [id, value] of Object.entries(result.variables)) {
        record.changes.push({ kind: 'variable', id, name: this.parameters.get(id) ?? id, before: readableValue(before.variables[id]), after: readableValue(value) });
      }
      const key = componentRuntimeKey(identity);
      const previous = before.snapshot.instances[key].state, next = result.snapshot.instances[key].state;
      for (const { id, name } of mount.fields) if (!sameProjectValue(previous[id], next[id])) {
        record.changes.push({ kind: 'state', id, name, before: readableValue(previous[id]), after: readableValue(next[id]) });
      }
      record.sent = result.snapshot.messages.slice(before.snapshot.messages.length).map(message => message.name);
    } else record.error = errorMessage(cause);
    if (this.records.length === storyObjectTraceLimit) {
      this.records.shift();
      this.dropped++;
    }
    this.records.push(record);
  }

  finish(snapshot: ComponentRuntimeSnapshot | undefined, incomplete: boolean, routeNote: string): StoryObjectTrace {
    const active = Object.values(snapshot?.instances ?? {}).filter(instance => instance.active && instance.identity.hostId === this.object.id).map(instance => instance.identity.mountId);
    return { active, records: this.records, dropped: this.dropped, error: this.error, incomplete: incomplete || !!this.error, routeNote };
  }
}
