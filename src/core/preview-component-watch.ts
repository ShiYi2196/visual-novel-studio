import { z } from 'zod';
import { componentDefinitionV2, uiComponentEvents } from './component-v2-contract';
import { componentIdentitySchema } from './component-v2-schema';
import type { UiScriptBehavior } from './behavior-script-schema';
import type { Project } from './model';

export const previewComponentLimit = 48;
export const previewComponentFieldLimit = 8;
export const previewComponentTextLimit = 64;

const value = z.union([
  z.boolean(), z.number().finite(),
  z.string().max(previewComponentTextLimit * 2).refine(text => Array.from(text).length <= previewComponentTextLimit),
]);
const sample = z.strictObject({
  hostId: componentIdentitySchema, mountId: componentIdentitySchema, graphId: componentIdentitySchema,
  active: z.boolean(), clipped: z.boolean().optional(),
  state: z.record(componentIdentitySchema, value).refine(fields => Object.keys(fields).length <= previewComponentFieldLimit),
  timers: z.record(componentIdentitySchema, z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER))
    .refine(fields => Object.keys(fields).length <= previewComponentFieldLimit),
});
const componentWatchSchema = z.strictObject({
  total: z.number().int().nonnegative().max(20480), instances: z.array(sample).max(previewComponentLimit),
});

export type PreviewComponentWatch = z.infer<typeof componentWatchSchema>;
export type PreviewComponentInstance = z.infer<typeof sample>;
export type PreviewComponentReader = (packet: unknown) => { componentWatch?: PreviewComponentWatch };

export function createPreviewComponentReader(project: Project): PreviewComponentReader {
  if (!project.storyObjects?.length && !project.gameRuntime?.objects.length) return () => ({});
  const graphs = new Map(project.blueprints.map(graph => [graph.id, graph]));
  const mounts = new Map<string, { hostId: string; graphId: string; state: Map<string, string>; timers: Set<string> }>();
  const register = (hostId: string, behavior: UiScriptBehavior) => {
    const graph = graphs.get(behavior.graphId), definition = componentDefinitionV2(graph);
    if (!graph || !definition) return;
    const state = new Map((definition.state ?? []).map(field => [field.id, field.type]));
    const timers = new Set(uiComponentEvents(graph, behavior).filter(event => event.event === 'timer').map(event => event.id));
    mounts.set(behavior.id, { hostId, graphId: graph.id, state, timers });
  };
  for (const host of project.gameRuntime?.objects ?? []) for (const component of host.components) {
    if (component.behavior) register(host.id, component.behavior);
  }
  for (const host of project.storyObjects ?? []) for (const behavior of host.components) register(host.id, behavior);
  return packet => {
    if (packet === undefined || !mounts.size) return {};
    const parsed = componentWatchSchema.safeParse(packet);
    if (!parsed.success) return {};
    const { instances, total } = parsed.data;
    if (total > mounts.size || instances.length !== Math.min(total, previewComponentLimit)) return {};
    const seen = new Set<string>();
    for (const item of instances) {
      const mount = mounts.get(item.mountId);
      if (!mount || seen.has(item.mountId) || mount.hostId !== item.hostId || mount.graphId !== item.graphId) return {};
      seen.add(item.mountId);
      for (const [id, current] of Object.entries(item.state)) if (mount.state.get(id) !== typeof current) return {};
      for (const id of Object.keys(item.timers)) if (!mount.timers.has(id)) return {};
    }
    return { componentWatch: parsed.data };
  };
}
