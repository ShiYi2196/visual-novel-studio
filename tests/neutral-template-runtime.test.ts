import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { createProject, projectSchema } from '../src/core/model';
import { buildExtension } from '../src/core/extension-authoring';
import { planExtension } from '../src/core/extensions';

test('game credits omit bundled sample claims and include adopted or detached extension licenses', () => {
  const project = createProject('中性作品');
  const manifest = { id: 'studio.example', name: '示例扩展', version: '1.2.3', author: '扩展作者', license: 'MIT' };
  project.schemaVersion = 4;
  const extensions: NonNullable<typeof project.extensions> = project.extensions = {
    formatVersion: 2,
    installed: [{ id: manifest.id, name: manifest.name, version: manifest.version, bindings: {}, idMap: { dialogue: 'dialogue' },
      manifest: { format: 'vns-extension', formatVersion: 2, ...manifest, description: '', dependencies: [], bindings: [], provides: [{ kind: 'page', id: 'dialogue', name: '对白', slot: 'say' }], project: 'a'.repeat(64), files: [] },
      resources: [{ id: 'dialogue', name: '对白', projectId: 'dialogue', baselineVersion: '1.2.3', kind: 'page', slot: 'say', baseline: { components: [], settings: { layout: 'custom' } } }] }],
    adoptions: [{ packageId: manifest.id, resourceId: 'dialogue', schemeId: 'base', slot: 'say', previous: { components: [], positions: [], maskedIds: [] } }],
  };
  assert.equal(projectSchema.safeParse(project).success, true);

  project.ui.instances = [{ id: 'derived', name: '派生方案', components: [] }];
  project.ui.activeInstanceId = 'derived';
  extensions.adoptions[0].schemeId = 'other';
  project.ui.instances.push({ id: 'other', name: '另一方案', components: [] });
  project.ui.instances[0].baseUiId = 'other';

  extensions.adoptions = [];

  extensions.installed = [];
  extensions.credits = [{ id: manifest.id, name: manifest.name, version: manifest.version, author: manifest.author, license: manifest.license, resourceIds: ['dialogue'] }];
  project.ui.components.push({ id: 'dialogue', page: 'say', kind: 'text', binding: 'dialogue', text: '', x: .1, y: .7, width: .8, height: .2 });

  extensions.credits = undefined;
});

test('adopted numeric appearance and detached node styles retain their package attribution', () => {
  const author = createProject('外观来源');
  author.ui.dialogueHeight = .4;
  author.ui.flowStyles = [{ id: 'paper_style', name: '纸页', style: { fontSize: 24 } }];
  const metadata = { id: 'studio.appearance-credit', version: '1.0.0', name: '中性外观', author: '外观作者', license: '保留署名' };
  const built = buildExtension(author, { pages: [], blueprints: [], themes: ['dialogueHeight'], flowStyles: ['paper_style'] }, metadata, {});
  assert.deepEqual(built.problems, []);
  assert.ok(built.manifest && built.project);
  const source = { manifest: { ...built.manifest, project: 'b'.repeat(64) }, project: built.project };
  const installed = planExtension(createProject(), { kind: 'install', packageId: metadata.id, bindings: {} }, source);
  assert.equal(installed.canApply, true, installed.problems.join('；'));
  assert.ok(installed.candidate);
  const withoutStyles = structuredClone(installed.candidate);
  withoutStyles.ui.flowStyles = [];
  const adopted = planExtension(installed.candidate, { kind: 'adopt', packageId: metadata.id, resourceId: 'theme_dialogue_height' });
  assert.equal(adopted.canApply, true, adopted.problems.join('；'));
  assert.ok(adopted.candidate);
  const numericOnly = structuredClone(adopted.candidate);
  numericOnly.ui.flowStyles = [];
  const restored = planExtension(adopted.candidate, { kind: 'restore', packageId: metadata.id, resourceId: 'theme_dialogue_height' });
  assert.equal(restored.canApply, true, restored.problems.join('；'));
  assert.ok(restored.candidate);
  const detached = planExtension(restored.candidate, { kind: 'detach', packageId: metadata.id });
  assert.equal(detached.canApply, true, detached.problems.join('；'));
  assert.ok(detached.candidate);
  detached.candidate.ui.flowStyles = [];
});
