import { z } from 'zod';

const id = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).refine(value => !['constructor', 'prototype'].includes(value));
const reference = z.string().min(1).max(128);
export const maxInvestigationPoints = 64;
export const investigationSceneOutputIds = { clue: 'clue', pointId: 'point_id' } as const;

export const investigationPointSchema = z.strictObject({
  id,
  name: z.string().trim().min(1).max(120),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().min(.01).max(1),
  height: z.number().min(.01).max(1),
  display: z.enum(['label', 'image', 'hidden']),
  assetId: reference.optional(),
  content: z.string().max(4000),
  result: z.string().max(1000),
  interaction: z.enum(['inspect', 'complete']),
}).refine(point => point.x + point.width <= 1.000001 && point.y + point.height <= 1.000001, '互动点必须位于现场范围内。');

export const investigationSceneDraftSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  title: z.string().max(120).optional(),
  description: z.string().max(1000),
  backgroundAssetId: reference.optional(),
  points: z.array(investigationPointSchema).max(maxInvestigationPoints),
}).refine(draft => new Set(draft.points.map(point => point.id)).size === draft.points.length, '互动点编号不能重复。');

export const investigationSceneSchema = z.strictObject({
  version: z.union([z.literal(1), z.literal(2)]),
  kind: z.literal('hotspotScene'),
  bindings: z.strictObject({
    graphId: reference,
    backgroundId: reference,
    backgroundImageId: reference,
    titleId: reference,
    descriptionId: reference,
    detailId: reference,
    completeId: reference,
    cancelId: reference,
    points: z.array(z.strictObject({ id, objectId: reference, imageId: reference, textId: reference, buttonId: reference,
      eventId: reference, detailNodeId: reference, clueNodeId: reference, pointNodeId: reference, closeNodeId: reference.optional(), waitingNodeId: reference.optional(), operationsNodeId: reference.optional(),
    })).max(maxInvestigationPoints).refine(points => new Set(points.map(point => point.id)).size === points.length, '互动点编号不能重复。'),
  }),
});

export type InvestigationScene = z.infer<typeof investigationSceneSchema>;
export type InvestigationSceneDraft = z.infer<typeof investigationSceneDraftSchema>;
export type InvestigationPoint = z.infer<typeof investigationPointSchema>;
