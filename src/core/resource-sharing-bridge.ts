import { z } from 'zod';

const text = z.string().max(32768);
const item = z.strictObject({ key: text, name: text, kind: text });
const asset = z.strictObject({ id: text, name: text, kind: z.enum(['image', 'audio', 'video', 'font', 'spine', 'script']) });
export const resourceShareSummarySchema = z.strictObject({
  items: z.array(item), dependencies: z.array(item), assets: z.array(asset), missingAssets: z.array(asset),
  systemPages: z.array(text), warnings: z.array(text), problems: z.array(text),
});
export const resourceContentLocationSchema = z.strictObject({ file: text, directory: z.boolean(), temporary: z.boolean(), source: z.enum(['project', 'external', 'extension', 'temporary']).optional(), modified: z.boolean().optional(), pendingFile: text.optional(), derived: z.boolean().optional() });
export const resourceShareInspectionSchema = z.strictObject({ ticket: z.string().uuid(), summary: resourceShareSummarySchema });
export const resourceShareOptionsSchema = z.strictObject({
  assetMappings: z.record(text, text).optional(), destinationFolderId: text.optional(), replaceSystemPages: z.boolean().optional(),
});
export type ResourceContentLocation = z.infer<typeof resourceContentLocationSchema>;
export type ResourceShareInspection = z.infer<typeof resourceShareInspectionSchema>;
export type ResourceShareOptions = z.infer<typeof resourceShareOptionsSchema>;
