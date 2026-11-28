import { z } from 'zod';
import type { UiPageParameter } from './model';

const name = z.string().trim().min(1).max(120);
const help = z.string().max(1000).optional();
const input = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).refine(value => !['constructor', 'prototype'].includes(value));
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const gamePresetFieldWidgets = ['text', 'multiline', 'select', 'slider', 'color', 'asset', 'character', 'variable', 'table'] as const;
export type GamePresetFieldWidget = typeof gamePresetFieldWidgets[number];
export const gamePresetFieldWidths = ['full', 'half', 'third'] as const;
export type GamePresetFieldWidth = typeof gamePresetFieldWidths[number];
export const gamePresetAssetKinds = ['image', 'audio', 'video', 'font'] as const;
export type GamePresetAssetKind = typeof gamePresetAssetKinds[number];
export const gamePresetTableColumnTypes = ['text', 'multiline', 'number', 'boolean', 'select', 'asset', 'character'] as const;
export type GamePresetTableColumnType = typeof gamePresetTableColumnTypes[number];

const optionSchema = z.strictObject({ label: name, value: z.string().max(512) });
export const gamePresetTableColumnSchema = z.strictObject({
  key: input,
  label: name,
  type: z.enum(gamePresetTableColumnTypes),
  options: z.array(optionSchema).min(1).max(64).optional(),
  assetKind: z.enum(gamePresetAssetKinds).optional(),
});
export type GamePresetTableColumn = z.infer<typeof gamePresetTableColumnSchema>;

export const gamePresetVisibleWhenSchema = z.strictObject({
  inputId: input,
  equals: z.union([z.string().max(512), z.number().finite(), z.boolean()]),
});
export type GamePresetVisibleWhen = z.infer<typeof gamePresetVisibleWhenSchema>;

export const gamePresetCanvasHotspotSchema = z.strictObject({
  id: input,
  label: name,
  labelInputId: input.optional(),
  xInputId: input,
  yInputId: input,
  widthInputId: input.optional(),
  heightInputId: input.optional(),
  color: hexColor.optional(),
});
export type GamePresetCanvasHotspot = z.infer<typeof gamePresetCanvasHotspotSchema>;

export const gamePresetCanvasSchema = z.strictObject({
  title: name.optional(),
  description: help,
  backgroundInputId: input.optional(),
  aspectRatio: z.number().finite().positive().min(0.25).max(4).optional(),
  mode: z.enum(['point', 'rect']).optional(),
  hotspots: z.array(gamePresetCanvasHotspotSchema).min(1).max(32),
});
export type GamePresetCanvas = z.infer<typeof gamePresetCanvasSchema>;

export const gamePresetLayoutFieldSchema = z.strictObject({
  inputId: input,
  label: name.optional(),
  help,
  multiline: z.literal(true).optional(),
  widget: z.enum(gamePresetFieldWidgets).optional(),
  options: z.array(optionSchema).min(1).max(64).optional(),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  step: z.number().finite().positive().optional(),
  unit: z.string().trim().max(24).optional(),
  assetKind: z.enum(gamePresetAssetKinds).optional(),
  width: z.enum(gamePresetFieldWidths).optional(),
  visibleWhen: gamePresetVisibleWhenSchema.optional(),
  columns: z.array(gamePresetTableColumnSchema).min(1).max(16).optional(),
}).superRefine((field, context) => {
  if (field.min !== undefined && field.max !== undefined && field.min >= field.max) {
    context.addIssue({ code: 'custom', path: ['max'], message: '上限必须大于下限。' });
  }
  if (field.widget === 'select' && !field.options?.length) {
    context.addIssue({ code: 'custom', path: ['options'], message: '下拉选择至少需要一个选项。' });
  }
  if (field.widget === 'table' && !field.columns?.length) {
    context.addIssue({ code: 'custom', path: ['columns'], message: '结构化表格至少需要一列。' });
  }
  if (field.columns && new Set(field.columns.map(column => column.key)).size !== field.columns.length) {
    context.addIssue({ code: 'custom', path: ['columns'], message: '表格列编号不能重复。' });
  }
});

export const gamePresetLayoutSectionSchema = z.strictObject({
  title: name, description: help,
  fields: z.array(gamePresetLayoutFieldSchema).max(128),
  canvas: gamePresetCanvasSchema.optional(),
}).superRefine((section, context) => {
  if (!section.canvas) return;
  const hotspotIds = section.canvas.hotspots.map(item => item.id);
  if (new Set(hotspotIds).size !== hotspotIds.length) {
    context.addIssue({ code: 'custom', path: ['canvas', 'hotspots'], message: '画布标点编号不能重复。' });
  }
  if (section.canvas.mode === 'rect' && section.canvas.hotspots.some(item => !item.widthInputId || !item.heightInputId)) {
    context.addIssue({ code: 'custom', path: ['canvas', 'hotspots'], message: '框选区域标点需要同时绑定宽度与高度输入。' });
  }
});

export const gamePresetLayoutSchema = z.strictObject({
  title: name, description: help,
  sections: z.array(gamePresetLayoutSectionSchema).min(1).max(24),
}).superRefine((layout, context) => {
  const ids = layout.sections.flatMap(section => section.fields.map(field => field.inputId));
  if (new Set(ids).size !== ids.length || ids.length > 128) context.addIssue({ code: 'custom', message: '填写页最多编排 128 个输入，每个输入只能编排一次。' });
});
export type GamePresetLayout = z.infer<typeof gamePresetLayoutSchema>;
export type GamePresetLayoutSection = GamePresetLayout['sections'][number];
export type GamePresetLayoutField = GamePresetLayout['sections'][number]['fields'][number];

export function usesExtendedGamePresetLayout(layout?: GamePresetLayout): boolean {
  if (!layout) return false;
  return layout.sections.some(section => section.canvas !== undefined || section.fields.some(field =>
    field.widget !== undefined || field.options !== undefined || field.min !== undefined || field.max !== undefined
    || field.step !== undefined || field.unit !== undefined || field.assetKind !== undefined || field.width !== undefined
    || field.visibleWhen !== undefined || field.columns !== undefined));
}

export function resolveGamePresetLayout(ports: readonly UiPageParameter[], layout?: GamePresetLayout) {
  const byId = new Map(ports.map(port => [port.id, port]));
  const sections = (layout?.sections ?? []).map(section => ({ ...section, fields: section.fields.map(field => {
    const port = byId.get(field.inputId); byId.delete(field.inputId);
    return { field, port, multiline: port?.dataType === 'string' && (!!field.multiline || field.widget === 'multiline') };
  }) }));
  if (byId.size || !layout) sections.push({ title: layout ? '其他输入' : '', fields: Array.from(byId.values(), port => ({ field: { inputId: port.id }, port, multiline: false })) });
  return sections;
}
