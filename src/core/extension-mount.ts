import { z } from 'zod';
import { extensionMetadataSchema, extensionSelectionSchema } from './extension-authoring';
import type { ExtensionManifest } from './extension-state';
import type { ExtensionSource } from './extension-package';

export const extensionDevelopmentSettingsFile = 'extension-development.vns.json';
export const extensionDevelopmentSettingsSchema = z.strictObject({
  format: z.literal('vns-extension-development'), formatVersion: z.literal(1),
  metadata: extensionMetadataSchema, selection: extensionSelectionSchema,
});
export type ExtensionDevelopmentSettings = z.infer<typeof extensionDevelopmentSettingsSchema>;
export const extensionMountRequestSchema = z.strictObject({
  packageId: z.string().min(1).max(80), token: z.string().min(1).max(200),
  bindings: z.record(z.string(), z.string()).optional(), useIncoming: z.array(z.string()).max(4096).optional(),
});
export type ExtensionMountRequest = z.infer<typeof extensionMountRequestSchema>;
export interface ExtensionMountStatus {
  packageId: string;
  projectFile?: string;
  name: string;
  state: 'unmounted' | 'current' | 'changed' | 'missing' | 'invalid';
  message: string;
  appliedFingerprint?: string;
  currentFingerprint?: string;
  release?: ExtensionManifest;
}
export interface ExtensionMountPreview {
  token: string;
  mode: 'development' | 'release';
  projectFile?: string;
  source: ExtensionSource;
  fingerprint: string;
  release: ExtensionManifest;
  relink?: boolean;
}
export interface ExtensionDevelopmentSettingsResult { file: string; metadata: ExtensionDevelopmentSettings['metadata']; selection: ExtensionDevelopmentSettings['selection'] }
