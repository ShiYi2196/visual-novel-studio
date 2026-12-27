import { actorInstanceLabel, actorKey, actorReference } from './actor-instance';
import { previewActorLook } from './character-appearance';
import { interactionActorBounds, interactionObjectRect, interactionVisualBounds } from './interaction-objects';
import type { HotspotRect } from './interaction-stage-edit';
import type { PreviewStage } from './line-preview';
import { effectiveCharacter, type Project } from './model';
import { stageObjectId, type StageObjectTarget } from './stage-object-schema';
import { visualPose } from './visual-object';
import { visualLifetime, visualPhasePose } from './visual-transitions';

export type InteractionObject = { id: string; target: StageObjectTarget; label: string; layer: number; rect?: HotspotRect };

export function interactionObjectLabel(project: Project, target: StageObjectTarget) {
  if (target.kind === 'visual') return '视觉对象';
  const name = effectiveCharacter(project, target.characterId)?.name ?? '角色已缺失';
  return `${name} · ${actorInstanceLabel(target.instanceId)}`;
}

export function interactionPreviewObjects(project: Project, stage: PreviewStage) {
  const objects: InteractionObject[] = [];
  for (const { object, elapsed, blend, skipEnter } of stage.visuals.values()) {
    if (blend?.exiting || elapsed < 0 || elapsed >= visualLifetime(object)) continue;
    const target: StageObjectTarget = { kind: 'visual', instanceId: object.instanceId };
    const pose = visualPose(object, elapsed), phase = visualPhasePose(object, elapsed, skipEnter);
    if (blend) {
      const progress = Math.min(1, blend.elapsed / blend.rule.duration);
      phase.opacity *= blend.rule.mode === 'fade' ? Math.max(0, progress * 2 - 1) : progress;
      if (blend.rule.mode === 'move') phase.x += (progress - 1) * .15;
    }
    const width = project.width * object.width, height = project.height * object.height;
    const rect = interactionObjectRect(project, { ...pose, x: pose.x + phase.x, opacity: pose.opacity * phase.opacity },
      interactionVisualBounds(object, width, height), stage.camera);
    objects.push({ id: stageObjectId(target), target, label: object.name || '视觉对象', layer: object.layer, rect });
  }
  for (const actor of stage.actors.values()) {
    if (stage.pendingActorExits?.has(actorKey(actor))) continue;
    const target: StageObjectTarget = { kind: 'actor', ...actorReference(actor) };
    const look = previewActorLook(actor, stage.lineActorAppearance);
    const expression = effectiveCharacter(project, actor.characterId)?.expressions.find(item => item.id === look.expressionId);
    const asset = expression && project.assets.find(item => item.id === expression.assetId);
    const rect = asset && interactionObjectRect(project, { ...actor, opacity: look.opacity }, interactionActorBounds(project, asset), stage.camera);
    objects.push({ id: stageObjectId(target), target, label: interactionObjectLabel(project, target), layer: actor.layer, rect });
  }
  objects.sort((left, right) => left.layer - right.layer);
  const counts = new Map<string, number>(), positions = new Map<string, number>();
  for (const item of objects) counts.set(item.label, (counts.get(item.label) ?? 0) + 1);
  for (const item of objects) if (counts.get(item.label)! > 1) {
    const index = (positions.get(item.label) ?? 0) + 1;
    positions.set(item.label, index);
    item.label += ` · 图层 ${item.layer}（${index}）`;
  }
  return objects;
}

export function interactionObjectFor(objects: InteractionObject[], target: StageObjectTarget) {
  const id = stageObjectId(target);
  return objects.find(item => item.id === id && (target.kind !== 'actor' || item.target.kind === 'actor' && item.target.characterId === target.characterId));
}
