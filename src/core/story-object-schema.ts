import { z } from 'zod';
import { uiScriptBehaviorSchema } from './behavior-script-schema';
import { componentIdentitySchema } from './component-v2-schema';
import { stageObjectTargetKey, stageObjectTargetSchema } from './stage-object-schema';

const sceneEntityTargetSchema = z.strictObject({ kind: z.literal('scene'), sceneId: componentIdentitySchema, entityId: componentIdentitySchema });
export const storyObjectTargetSchema = z.union([stageObjectTargetSchema, sceneEntityTargetSchema.partial({ entityId: true })]);
export type StoryObjectTarget = z.infer<typeof storyObjectTargetSchema>;

export const interactionObjectTargetSchema = z.union([stageObjectTargetSchema, sceneEntityTargetSchema]);
export type InteractionObjectTarget = z.infer<typeof interactionObjectTargetSchema>;

export function storyObjectKey(target: StoryObjectTarget) {
  if (target.kind === 'scene' && target.entityId) return 'sceneObject:' + JSON.stringify([target.sceneId, target.entityId]);
  return target.kind === 'scene' ? `scene:${target.sceneId}` : stageObjectTargetKey(target);
}

export const maxStoryObjects = 512;
export const maxStoryComponents = 32;
const storyObjectSchema = z.strictObject({
  id: componentIdentitySchema,
  target: storyObjectTargetSchema,
  components: z.array(uiScriptBehaviorSchema).min(1).max(maxStoryComponents),
});
export type StoryObject = z.infer<typeof storyObjectSchema>;

export function checkStoryObjectIdentities(project: {
  storyObjects?: StoryObject[];
  gameRuntime?: { objects: { id: string; components: { id: string }[] }[] };
}, context: z.RefinementCtx) {
  if (!project.storyObjects?.length || !project.gameRuntime) return;
  const reserved = new Set(project.gameRuntime.objects.flatMap(object => [object.id, ...object.components.map(component => component.id)]));
  for (const [index, object] of project.storyObjects.entries()) if (reserved.has(object.id) || object.components.some(component => reserved.has(component.id))) {
    context.addIssue({ code: 'custom', path: ['storyObjects', index], message: '在场对象或组件的标识与常驻对象冲突。' });
  }
}

export const storyObjectsSchema = z.array(storyObjectSchema).max(maxStoryObjects).superRefine((objects, context) => {
  const targets = new Set<string>(), identities = new Set<string>();
  const unique = (identity: string, path: (string | number)[]) => {
    if (identities.has(identity)) context.addIssue({ code: 'custom', path, message: '在场对象和组件不能使用重复标识。' });
    identities.add(identity);
  };
  for (const [index, object] of objects.entries()) {
    unique(object.id, [index, 'id']);
    const target = storyObjectKey(object.target);
    if (targets.has(target)) context.addIssue({ code: 'custom', path: [index, 'target'], message: '同一目标的在场组件应放在同一个对象中。' });
    targets.add(target);
    for (const [slot, component] of object.components.entries()) {
      const path = [index, 'components', slot];
      unique(component.id, [...path, 'id']);
      if (component.builtin || !component.definition || component.version !== 2 || !component.graphId) {
        context.addIssue({ code: 'custom', path, message: '在场组件需要使用当前的自定义组件定义。' });
      }
      if (component.sourceId || Object.keys(component.eventSources ?? {}).length) {
        context.addIssue({ code: 'custom', path, message: '在场组件的事件由它所在的角色、道具或场景触发。' });
      }
    }
  }
});
