import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  applyEditorCompatibilitySkin, assertCompatibilityIdentity, assertCompatibilityReleaseDocument,
  compatibilityIds, compatibilityObjectVariant, compatibilityReleases, compatibilitySkinPackages,
  compatibilityStoryInventory, createEditorCompatibilityFixture, reviseEditorCompatibilityFixture,
} from '../scripts/lib/editor-compatibility-fixture';
import { martialGrowthProject } from '../scripts/lib/martial-growth-sample';
import { parseProject } from '../src/desktop/project-store';
import { validateProject } from '../src/core/validate';
import { uiObjectMembers } from '../src/core/ui-objects';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('compatibility history accepts only the captured release document bytes', async () => {
  const release = compatibilityReleases.find(release => release.version === '0.8.0')!;
  for (const entry of release.projects) {
    const bytes = await fs.readFile(path.join(root, 'tests/fixtures/releases/v0.8.0', entry.file));
    const source = assertCompatibilityReleaseDocument(entry, bytes);
    const parsed = parseProject(source);
    assert.equal(parsed.project.id, entry.inventory.projectId);
    assert.equal(parsed.project.ui.components.some(component => component.objectRoot || component.objectId), false);
    assert.throws(() => assertCompatibilityReleaseDocument(entry, Buffer.concat([bytes, Buffer.from('\n')])), /历史工程字节数/);
    const changed = Buffer.from(bytes); changed[0] = 0;
    assert.throws(() => assertCompatibilityReleaseDocument(entry, changed), /真实固定发行包/);
  }
});

test('current cross-UI revisions retain durable statement and variable identities', () => {
  const source = createEditorCompatibilityFixture();
  const before = structuredClone(source), revised = reviseEditorCompatibilityFixture(source);
  assert.deepEqual(source, before);
  assertCompatibilityIdentity(source, revised);
  const passage = revised.nodes.find(node => node.id === compatibilityIds.shared);
  assert.ok(passage?.kind === 'passage');
  assert.deepEqual(passage.lines.map(line => line.id), ['qa_compat_inserted_before', compatibilityIds.checkpoint, 'qa_compat_inserted_after']);
  assert.deepEqual(validateProject(revised).filter(problem => problem.severity === 'error'), []);
});

test('compatibility identity checks reject missing statements and variable type changes', () => {
  const source = createEditorCompatibilityFixture();
  const missing = structuredClone(source);
  missing.nodes = missing.nodes.filter(node => node.id !== compatibilityIds.shared);
  assert.throws(() => assertCompatibilityIdentity(source, missing), /原数据身份发生变化/);
  const changed = structuredClone(source);
  changed.variables.find(variable => variable.id === compatibilityIds.score)!.type = 'string';
  assert.throws(() => assertCompatibilityIdentity(source, changed), /原数据身份发生变化/);
  const moved = structuredClone(source);
  const first = moved.nodes.find(node => node.id === compatibilityIds.shared);
  const second = moved.nodes.find(node => node.id === compatibilityIds.opening);
  assert.ok(first?.kind === 'passage' && second?.kind === 'passage');
  second.lines.push(...first.lines); first.lines = [];
  assert.throws(() => assertCompatibilityIdentity(source, moved), /原台词编号、所属段落或动作变化/);
});

test('all retired compatibility skins leave the story and current producer untouched', async () => {
  const original = createEditorCompatibilityFixture();
  const revised = reviseEditorCompatibilityFixture(original), before = structuredClone(revised);
  for (const skin of compatibilitySkinPackages) {
    const adopted = await applyEditorCompatibilitySkin(revised, root, skin.packageId);
    assert.equal(adopted.source.packageId, skin.packageId);
    assertCompatibilityIdentity(revised, adopted.project);
    const { graphs: adoptedGraphs, ...adoptedStory } = compatibilityStoryInventory(adopted.project);
    const { graphs: originalGraphs, ...originalStory } = compatibilityStoryInventory(revised);
    assert.deepEqual(adoptedStory, originalStory);
    for (const graph of originalGraphs) assert.deepEqual(adoptedGraphs.find(row => row.id === graph.id), graph);
    assert.deepEqual(validateProject(adopted.project).filter(problem => problem.severity === 'error'), [], skin.label);
  }
  assert.deepEqual(revised, before);
});

test('object compatibility fixtures preserve existing component references and use separate layout roots', () => {
  const source = createEditorCompatibilityFixture();
  source.ui.components = [{ id: 'qa_compat_legacy_body', page: 'say', kind: 'text', name: '旧正文', text: '', binding: 'dialogue', x: .1, y: .7, width: .8, height: .2 }];
  const before = structuredClone(source), converted = compatibilityObjectVariant(source);
  assert.deepEqual(source, before);
  assert.equal(converted.schemaVersion, 13);
  assertCompatibilityIdentity(before, converted);
  assert.deepEqual(validateProject(converted).filter(problem => problem.severity === 'error'), []);
  for (const component of before.ui.components) {
    const after = converted.ui.components.find(row => row.id === component.id)!;
    assert.ok(after.objectId && !after.objectRoot);
    const object = converted.ui.components.find(row => row.id === after.objectId)!;
    assert.ok(object.objectRoot);
    assert.deepEqual([object.x, object.y, object.width, object.height], [component.x, component.y, component.width, component.height]);
    assert.deepEqual([after.x, after.y, after.width, after.height], [0, 0, 1, 1]);
    assert.equal(uiObjectMembers(converted.ui.components, object.id).some(member => member.id === component.id), true);
    assert.deepEqual(after.propertyControls, component.propertyControls);
  }
});

test('martial object upgrade retains settled-state variables, direct readouts and derived scheme identity', () => {
  const source = martialGrowthProject(), before = structuredClone(source);
  const converted = compatibilityObjectVariant(source);
  assert.deepEqual(source, before);
  assertCompatibilityIdentity(source, converted);
  assert.deepEqual(converted.variables, source.variables);
  assert.deepEqual(converted.ui.instances?.map(scheme => [scheme.id, scheme.baseUiId]), source.ui.instances?.map(scheme => [scheme.id, scheme.baseUiId]));
  assert.deepEqual(validateProject(converted).filter(problem => problem.severity === 'error'), []);
  assert.deepEqual(converted.ui.components.find(component => component.id === 'martial_trial_total')?.propertyControls, source.ui.components.find(component => component.id === 'martial_trial_total')?.propertyControls);
});
