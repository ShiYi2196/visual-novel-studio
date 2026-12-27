import { visualObjectSchema, type Diagnostic, type Project, type VisualObject } from '../core/model';
import { materializeVisualCompositions } from '../core/visual-composition';
import { applyVisualInputsWithAuthoredVideoDuration, type VisualInputValues } from '../core/visual-object';
import type { stageTextLibrary } from './godot-text-motion';

export const godotMediaFormats = {
  image: ['png', 'jpg', 'jpeg', 'webp'], audio: ['wav', 'ogg', 'mp3'], font: ['ttf', 'otf'], video: ['mp4', 'webm', 'ogv'],
};

export type GodotMediaRequest = (id: string, kind: keyof typeof godotMediaFormats, ui?: Diagnostic['ui']) => void;

export class GodotMediaError extends Error {
  constructor(message: string, readonly assetId?: string) { super(message); }
}

export type GodotStageSources = { requireMedia: GodotMediaRequest; stageText: ReturnType<typeof stageTextLibrary> };

export function prepareGodotVisual(project: Project, source: VisualObject, { requireMedia, stageText }: GodotStageSources, inputs?: VisualInputValues) {
  const materialized = materializeVisualCompositions(project, source);
  const resolved = applyVisualInputsWithAuthoredVideoDuration(materialized, inputs ?? {});
  const root = inputs ? visualObjectSchema.safeParse(resolved).data : resolved;
  if (!root) throw new Error('保存的演出参数超出允许范围。');
  const pending = [{ item: root, depth: 0 }];
  let particles = 0, total = 0;
  while (pending.length) {
    const { item, depth } = pending.pop()!;
    if (++total > 256) throw new Error('单次演出的对象数量超过 256。');
    if (depth > 16) throw new Error('单次演出的组合嵌套超过 16 层。');
    if (item.content === 'video') {
      if (!item.assetId) throw new GodotMediaError(`视频对象「${item.name || item.instanceId}」尚未选择视频素材。`);
      requireMedia(item.assetId, 'video');
    }
    const usesText = item.content === 'text' || item.content === 'particles' && item.glyphParticles?.source === 'text';
    if (usesText && item.fontAssetId) requireMedia(item.fontAssetId, 'font');
    if (item.content === 'text' && item.textMotion) {
      const textPlanId = stageText.add(item.text, item.textMotion);
      if (textPlanId) Object.assign(item, { textPlanId });
    }
    delete item.textMotion;
    if (item.content === 'image') requireMedia(item.assetId ?? '', 'image');
    if (item.maskAssetId) requireMedia(item.maskAssetId, 'image');
    if (item.content === 'particles') {
      const count = item.glyphParticles?.count ?? item.particles?.count ?? 0;
      if (!Number.isInteger(count) || count < 1 || count > 4096) throw new Error('单个发射器的粒子数量须为 1 到 4096。');
      particles += count;
      if (particles > 16384) throw new Error('单次演出的粒子数量超过 16384。');
      if (item.glyphParticles?.assetId) requireMedia(item.glyphParticles.assetId, 'image');
      if (item.assetId) requireMedia(item.assetId, 'image');
    }
    delete item.compositionId;
    delete item.parameters;
    delete item.parameterValues;
    for (const child of item.children ?? []) pending.push({ item: child, depth: depth + 1 });
  }
  return { ...root, particleCount: particles, nodeCount: total };
}
