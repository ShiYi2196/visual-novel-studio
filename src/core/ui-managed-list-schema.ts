import { z } from 'zod';

const id = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).refine(value => !['constructor', 'prototype'].includes(value));
export const managedListTypes = { voice: 'ui.characterVolumeList', gallery: 'ui.galleryList', music: 'ui.musicList' } as const;
export const managedListNames = { voice: '角色音量列表', gallery: '画廊列表', music: '音乐室列表' } as const;
export type ManagedListKind = keyof typeof managedListTypes;
export const managedListSlotKinds = { label: 'text', slider: 'preference', image: 'image', activate: 'button' } as const;
export const managedListSlotNames = { label: '名称文字', slider: '音量滑条', image: '缩略图像', activate: '操作按钮' } as const;
export type ManagedListSlot = keyof typeof managedListSlotKinds;
const slots = z.strictObject({ label: id.optional(), slider: id.optional(), image: id.optional(), activate: id.optional() });
const row = z.strictObject({ rootId: id, parts: z.record(id, id) });
const item = z.strictObject({
  id, label: z.string().max(200).optional(), characterId: id.optional(), narrator: z.literal(true).optional(),
  assetId: id.optional(), sampleAssetId: id.optional(), thumbnailAssetId: id.optional(), variants: z.array(id).max(256).optional(),
  unlocked: z.literal(true).optional(), row: row.optional(),
});
const chrome = z.strictObject({ previousPage: id.optional(), nextPage: id.optional(), pageLabel: id.optional(),
  viewerRoot: id.optional(), viewerImage: id.optional(), previousImage: id.optional(), nextImage: id.optional(), close: id.optional(), zoom: id.optional(), stop: id.optional() });

export const managedListSchema = z.strictObject({
  kind: z.enum(['voice', 'gallery', 'music']), templateRootId: id, viewportId: id, slots,
  items: z.array(item).max(4096), cells: z.array(row).max(60), chrome,
  columns: z.number().int().min(1).max(10), rows: z.number().int().min(1).max(12),
  mode: z.enum(['scroll', 'pages']), gapX: z.number().min(0).max(.25), gapY: z.number().min(0).max(.25),
  lockedAssetId: id.optional(), musicPlayback: z.enum(['once', 'loop']).optional(), legacyWidgetId: id.optional(),
}).superRefine((value, context) => {
  if (value.legacyWidgetId && value.kind === 'voice') context.addIssue({ code: 'custom', path: ['legacyWidgetId'], message: '角色音量列表应直接使用行对象。' });
  if (value.columns * value.rows > 60) context.addIssue({ code: 'custom', message: '每屏最多显示 60 项。' });
  const ids = new Set<string>(), sources = new Set<string>();
  value.items.forEach((entry, index) => {
    const issue = (message: string) => context.addIssue({ code: 'custom', path: ['items', index], message });
    if (ids.has(entry.id)) issue('条目标识重复。');
    ids.add(entry.id);
    if (value.kind === 'voice') {
      if (!!entry.characterId === !!entry.narrator) issue('角色条目需要指定一位角色或旁白。');
      const key = entry.characterId ?? ':narrator';
      if (sources.has(key)) issue('名单中已有此角色。');
      sources.add(key);
    } else if (value.kind === 'gallery') {
      if (!entry.variants?.length || new Set(entry.variants).size !== entry.variants.length) issue('画廊条目需要至少一张图片，差分不能重复。');
    } else if (!entry.assetId) issue('曲目需要指定音频素材。');
  });
});

export type ManagedList = z.infer<typeof managedListSchema>;
export type ManagedListRow = z.infer<typeof row>;
export type ManagedListItem = z.infer<typeof item>;
export type ManagedListItemInput = Omit<ManagedListItem, 'id' | 'row'> & { id?: string };
export type ManagedListControl = keyof ManagedList['chrome'];
export const isManagedListType = (type: string) => Object.values(managedListTypes).some(value => value === type);
