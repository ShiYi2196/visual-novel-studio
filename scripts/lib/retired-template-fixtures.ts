import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';

export const retiredTemplateFixtures = ['studio-neutral', 'studio-wayfarer'] as const;
export const isRetiredTemplateFixture = (slug: string) => retiredTemplateFixtures.some(candidate => candidate === slug);
export const retiredTemplateFixturesRoot = (root: string) => path.join(root, 'tests', 'fixtures', 'retired-templates');

export function templateFixtureDirectory(root: string, slug: string) {
  assert.match(slug, /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/);
  return path.join(isRetiredTemplateFixture(slug) ? retiredTemplateFixturesRoot(root) : path.join(root, 'resources', 'templates'), slug);
}

export function retiredLocalTemplateDirectory(templates: string, slug: string) {
  assert.ok(isRetiredTemplateFixture(slug), `不是保留的历史模板样本：${slug}`);
  return path.join(templates, `builtin-${slug}`);
}

export async function stageRetiredLocalTemplate(root: string, templates: string, slug: string) {
  const destination = retiredLocalTemplateDirectory(templates, slug);
  await fs.cp(templateFixtureDirectory(root, slug), destination, { recursive: true, errorOnExist: true, force: false });
  return destination;
}
