import { z } from 'zod';
import { actorInstanceError, actorInstanceNumber, actorInstanceProblem, parseActorInstance } from './actor-instance-identity';
import { uiScriptBehaviorSchema } from './behavior-script-schema';
import { componentIdentitySchema } from './component-v2-schema';

export const stageObjectTargetSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('actor'), characterId: componentIdentitySchema, instanceId: z.string().refine(value => !actorInstanceProblem(value), actorInstanceError).transform(parseActorInstance).optional() }),
  z.strictObject({ kind: z.literal('visual'), instanceId: componentIdentitySchema }),
]);
export type StageObjectTarget = z.infer<typeof stageObjectTargetSchema>;

export function stageObjectId(target: StageObjectTarget): string {
  if (target.kind === 'visual') return `stage:visual:${target.instanceId}`;
  const number = actorInstanceNumber(target.instanceId);
  return `stage:actor:${number === 1 ? target.characterId : number !== undefined ? `actor-number:${target.characterId}:${number}` : `instance:${target.instanceId}`}`;
}

export function stageObjectTargetKey(target: StageObjectTarget): string {
  const id = stageObjectId(target);
  return target.kind === 'actor' ? `${id}:${target.characterId}` : id;
}

const offset = z.number().finite().min(-4).max(4);
const size = z.number().finite().min(.001).max(4);
export const stageObjectHotspotSchema = z.strictObject({ x: offset, y: offset, width: size, height: size });
export type StageObjectHotspot = z.infer<typeof stageObjectHotspotSchema>;

export const stageObjectMountSchema = z.strictObject({
  target: stageObjectTargetSchema,
  hotspot: stageObjectHotspotSchema.optional(),
  components: z.array(uiScriptBehaviorSchema).max(32),
}).superRefine((mount, context) => {
  for (const [index, component] of mount.components.entries()) {
    if (component.version !== 2 || component.builtin || !component.definition || !component.graphId) {
      context.addIssue({ code: 'custom', path: ['components', index], message: '舞台试点只挂载第二版自定义组件实例。' });
    } else if (component.eventSources && Object.keys(component.eventSources).length) {
      context.addIssue({ code: 'custom', path: ['components', index, 'eventSources'], message: '舞台组件的点击来自自身舞台热区，不能改绑其他界面事件来源。' });
    }
  }
});

export const stageObjectMountsSchema = z.array(stageObjectMountSchema).max(128).superRefine((mounts, context) => {
  const targets = new Set<string>(), components = new Set<string>();
  for (const [index, mount] of mounts.entries()) {
    const target = stageObjectId(mount.target);
    if (targets.has(target)) context.addIssue({ code: 'custom', path: [index, 'target'], message: '同一舞台对象只能配置一次。' });
    targets.add(target);
    for (const [componentIndex, component] of mount.components.entries()) {
      if (components.has(component.id)) context.addIssue({ code: 'custom', path: [index, 'components', componentIndex, 'id'], message: '小游戏的舞台组件实例 ID 不能重复。' });
      components.add(component.id);
    }
  }
});
export type StageObjectMount = z.infer<typeof stageObjectMountSchema>;

export const stageObjectNodeTypes = ['getStageObject', 'getCurrentStageObject', 'getStageObjectProperty', 'setStageObjectProperty', 'animateStageObject', 'hideStageObject'] as const;
export const stageObjectProperties = {
  x: { label: '横向位置', type: 'number' }, y: { label: '纵向位置', type: 'number' },
  scale: { label: '缩放', type: 'number' }, rotation: { label: '旋转', type: 'number' },
  opacity: { label: '不透明度', type: 'number' }, visible: { label: '是否可见', type: 'boolean' },
} as const;
export type StageObjectProperty = keyof typeof stageObjectProperties;
export type StageObjectNumericProperty = Exclude<StageObjectProperty, 'visible'>;
export const stageObjectEasings = ['linear', 'ease', 'easeIn', 'easeOut', 'step'] as const;
export type StageObjectEasing = typeof stageObjectEasings[number];

export const defaultStageObjectHotspot: StageObjectHotspot = { x: -.12, y: -.3, width: .24, height: .3 };
