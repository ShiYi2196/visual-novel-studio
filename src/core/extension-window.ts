import { z } from 'zod';
import { projectDraftSchema } from './project-draft-schema';
import { extensionCommandSchema, extensionManifestSchema } from './extensions';
import { extensionMetadataSchema, extensionSelectionSchema } from './extension-authoring';
import { extensionMountRequestSchema } from './extension-mount';
import { runtimeExtensionManifestSchema } from './runtime-extension-schema';
import { editorPluginInfoSchema, editorPluginManifestSchema, editorPluginPreviewSchema, editorPluginValuesSchema } from './editor-plugin-schema';

export const extensionWindowContextSchema = z.object({
  project: projectDraftSchema,
  sessionKey: z.string().min(1),
  revision: z.number().int().nonnegative(),
  blockedReason: z.string(),
  canSave: z.boolean(),
});
const identity = { sessionKey: z.string().min(1), revision: z.number().int().nonnegative() };
export const editorPluginCancelKeySchema = z.string().uuid();
export const extensionWindowActionSchema = z.discriminatedUnion('kind', [
  z.object({ ...identity, kind: z.literal('save') }),
  z.object({ ...identity, kind: z.literal('apply'), command: extensionCommandSchema, manifest: extensionManifestSchema.optional(), mount: extensionMountRequestSchema.optional() }),
  z.object({ ...identity, kind: z.literal('export'), selection: extensionSelectionSchema, metadata: extensionMetadataSchema }),
  z.object({ ...identity, kind: z.literal('development-settings'), selection: extensionSelectionSchema, metadata: extensionMetadataSchema }),
  z.object({ ...identity, kind: z.literal('repair'), packageId: z.string().min(1) }),
  z.object({ ...identity, kind: z.literal('runtime-install'), manifest: runtimeExtensionManifestSchema }),
  z.object({ ...identity, kind: z.literal('runtime-remove'), packageId: z.string().min(1) }),
  z.object({ ...identity, kind: z.literal('runtime-trust'), manifest: runtimeExtensionManifestSchema, trusted: z.boolean() }),
  z.object({ ...identity, kind: z.literal('runtime-import') }),
  z.object({ ...identity, kind: z.literal('runtime-create') }),
  z.object({ ...identity, kind: z.literal('runtime-publish') }),
  z.object({ ...identity, kind: z.literal('editor-plugin-import') }),
  z.object({ ...identity, kind: z.literal('editor-plugin-create') }),
  z.object({ ...identity, kind: z.literal('editor-plugin-publish') }),
  z.object({ ...identity, kind: z.literal('editor-plugin-enable'), manifest: editorPluginManifestSchema, fingerprint: z.string().regex(/^[a-f0-9]{64}$/), enabled: z.boolean() }),
  z.object({ ...identity, kind: z.literal('editor-plugin-run'), manifest: editorPluginManifestSchema, fingerprint: z.string().regex(/^[a-f0-9]{64}$/), commandId: z.string().min(1).max(120), values: editorPluginValuesSchema }),
  z.object({ ...identity, kind: z.literal('editor-plugin-apply'), token: z.string().min(1).max(200) }),
]);
export const extensionWindowResultSchema = z.object({
  status: z.enum(['completed', 'cancelled', 'failed']),
  message: z.string().max(6000).optional(),
  directory: z.string().nullable().optional(),
  developmentSettings: z.object({ file: z.string(), selection: extensionSelectionSchema, metadata: extensionMetadataSchema }).optional(),
  repair: z.object({ restored: z.number().int().nonnegative(), present: z.number().int().nonnegative(), versions: z.array(z.string()) }).optional(),
  runtimeInfo: z.object({ manifest: runtimeExtensionManifestSchema, fingerprint: z.string(), trusted: z.boolean(), directory: z.string(), problem: z.string().optional() }).optional(),
  editorPluginInfo: editorPluginInfoSchema.optional(),
  editorPluginPreview: editorPluginPreviewSchema.optional(),
});
export type ExtensionWindowContext = z.infer<typeof extensionWindowContextSchema>;
export type ExtensionWindowAction = z.infer<typeof extensionWindowActionSchema>;
export type ExtensionWindowResult = z.infer<typeof extensionWindowResultSchema>;
