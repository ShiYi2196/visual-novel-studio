import type { ExtensionManifest } from './extension-state';

export const extensionCoverPath = 'preview/cover.png';
export const extensionCoverMaxBytes = 2 * 1024 * 1024;
export const extensionCoverMaxDimension = 2048;

export const extensionCoverFile = (manifest: ExtensionManifest) => manifest.files.find(file => file.path === extensionCoverPath);

export function extensionCoverUrl(manifest: ExtensionManifest, revision = 0) {
  const file = extensionCoverFile(manifest);
  return file ? `studio-asset://extension-cover/${encodeURIComponent(manifest.id)}/${encodeURIComponent(manifest.version)}/${encodeURIComponent(file.sha256)}?revision=${revision}` : undefined;
}
