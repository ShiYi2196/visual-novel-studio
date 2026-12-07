import assert from 'node:assert/strict';
import path from 'node:path';

export const retiredExtensionFixtures = [
  'studio.attribute-check',
  'studio.martial-growth',
  'studio.martial-growth-1.1.2',
  'studio.neutral',
  'studio.neutral-1.0.3',
  'studio.wayfarer',
  'studio.wayfarer-kit',
  'studio.wayfarer-kit-1.0.2',
] as const;

const fixtureNames = new Set<string>(retiredExtensionFixtures);

export const retiredExtensionFixturesRoot = (root: string) => path.join(root, 'tests', 'fixtures', 'retired-extensions');

export function retiredExtensionFixtureDirectory(root: string, folder: string) {
  assert.ok(fixtureNames.has(folder), `不是保留的历史扩展样本：${folder}`);
  return path.join(retiredExtensionFixturesRoot(root), folder);
}

export function extensionFixtureDirectory(root: string, folder: string) {
  return fixtureNames.has(folder) ? retiredExtensionFixtureDirectory(root, folder) : path.join(root, 'resources', 'extensions', folder);
}
