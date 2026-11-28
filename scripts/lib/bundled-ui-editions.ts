import assert from 'node:assert/strict';
import { packageContents } from '../../src/core/extension-package';
import { retainResourceOrigins } from '../../src/core/extension-provenance';
import type { ExtensionManifest } from '../../src/core/extension-state';
import type { Project } from '../../src/core/model';

export const bundledUiEditions = {
  'studio.neutral': { previous: '1.0.1', version: '1.0.2' },
  'studio.wayfarer': { previous: '2.0.0', version: '2.0.1' },
  'studio.wayfarer-kit': { previous: '1.0.0', version: '1.0.1' },
  'studio.martial-growth': { previous: '1.1.0', version: '1.1.1' },
} as const;

export type BundledUiPackage = keyof typeof bundledUiEditions;

export function refreshBundledUiPackage(project: Project, manifest: ExtensionManifest, previous: string) {
  const pages = manifest.provides.flatMap(resource => resource.kind === 'page' ? [resource.slot] : []);
  const ordered = pages.flatMap(slot => project.ui.components.filter(component => component.page === slot));
  assert.equal(ordered.length, project.ui.components.length, `${manifest.id} 中有未声明的界面页面`);
  project.ui.components = ordered;
  if (project.extensions?.credits) project.extensions.credits = project.extensions.credits.filter(credit => credit.id !== manifest.id || credit.version !== previous);
  const parsed = packageContents({ project, manifest });
  assert.deepEqual(parsed.problems, [], `${manifest.id} 的可安装资源不完整：${parsed.problems.join('；')}`);
  const { id, name, version, author, license } = manifest;
  for (const resource of parsed.resources) retainResourceOrigins(project, { ...resource, sources: [{ id, name, version, author, license }] });
}
