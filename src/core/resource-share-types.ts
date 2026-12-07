import type { z } from 'zod';
import type { Asset, Project } from './model';
import type { resourceShareDataSchema } from './resource-share-data';

export type ResourceShareData = z.infer<typeof resourceShareDataSchema>;
export interface ResourceShareItem { key: string; name: string; kind: string }
export interface ResourceShareAsset { id: string; name: string; kind: Asset['kind'] }
export interface ResourceShareSummary {
  items: ResourceShareItem[];
  dependencies: ResourceShareItem[];
  assets: ResourceShareAsset[];
  missingAssets: ResourceShareAsset[];
  systemPages: string[];
  warnings: string[];
  problems: string[];
}
export interface ResourceSharePlan extends ResourceShareSummary { data?: ResourceShareData }
export interface ResourceShareImportOptions {
  assetMappings?: Record<string, string>;
  destinationFolderId?: string;
  replaceSystemPages?: boolean;
  expectedDigest?: string;
}
export interface ResourceShareImportResult { project: Project; keys: string[]; warnings: string[] }
export interface ResourceShareReadResult extends ResourceShareSummary { digest: string; data: ResourceShareData }
