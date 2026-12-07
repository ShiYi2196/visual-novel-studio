import assert from 'node:assert/strict';
import test from 'node:test';
import type { UiScriptBehavior } from '../src/core/behavior-script-schema';
import { extensionManifestSchema } from '../src/core/extension-state';
import { createProject, projectSchema, type UiComponent, type UiPrefab } from '../src/core/model';
import { pageAndBindingFormat, usesComponentV2Features, withAuthorWorkflowFormat } from '../src/core/project-format';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { projectReferences, rewriteReferences, uiScriptBehaviorShape, undescribedIdentities } from '../src/core/project-references';

function fixture() {
  const project = createProject('事件来源格式');
  project.schemaVersion = 22;
  const behavior: UiScriptBehavior = { id: 'mount', graphId: 'definition', version: 2, definition: true, event: 'show', inputs: {} };
  const owner: UiComponent = { id: 'owner', page: 'say', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: 1, height: 1, scriptBehaviors: [behavior] };
  project.ui.components = [owner];
  return { project, behavior, owner };
}

test('source and message name selectors alone require format 23 without silently changing v1 contents', () => {
  for (const source of ['source', 'messageName'] as const) {
    const { project, behavior } = fixture();
    behavior.inputs.value = { source: 'constant', value: '旧值' };
    assert.equal(usesComponentV2Features(project), true);
    assert.equal(pageAndBindingFormat(project), 23);
    behavior.inputs.value = { source };
    assert.equal(usesComponentV2Features(project), true);
    assert.equal(pageAndBindingFormat(project), 23);
    const before = structuredClone(project);
    const upgraded = withAuthorWorkflowFormat(project);
    assert.equal(upgraded.schemaVersion, 23);
    assert.deepEqual(upgraded.ui, project.ui);
    assert.deepEqual(project, before);
    delete behavior.inputs.value;
    assert.equal(usesComponentV2Features(project), true);
    assert.equal(project.schemaVersion, 22);
  }
});

test('project and recovery-draft parsing retain the selectors only under the required format', () => {
  const { project, behavior } = fixture();
  behavior.inputs = { trigger: { source: 'source' }, channel: { source: 'messageName' } };
  for (const schema of [projectSchema, projectDraftSchema]) {
    const invalid = schema.safeParse(project);
    assert.ok(!invalid.success);
    assert.ok(invalid.error.issues.some(issue => issue.path.join('.') === 'schemaVersion' && /23/.test(issue.message)));
    const parsed = schema.parse({ ...project, schemaVersion: 23 });
    assert.deepEqual(parsed.ui.components[0].scriptBehaviors![0].inputs, behavior.inputs);
  }
});

test('selectors in prefabs and recoverable extension baselines still reserve format 23', () => {
  for (const source of ['source', 'messageName'] as const) {
    const { project, behavior, owner } = fixture();
    behavior.inputs.value = { source };
    owner.objectRoot = true;
    const prefab: UiPrefab = { id: 'prefab', version: 1, revision: 1, name: '来源预制体', rootId: owner.id,
      components: [owner], graphs: [], animations: [], bindings: [], exposed: [] };
    project.ui.components = [];
    project.ui.prefabs = [prefab];
    assert.equal(pageAndBindingFormat(project), 23);
    delete project.ui.prefabs;
    assert.ok(pageAndBindingFormat(project) < 23);
    const manifest = extensionManifestSchema.parse({ format: 'vns-extension', formatVersion: 2, id: 'source.component', name: '来源扩展', version: '1.0.0',
      author: '测试', license: '允许使用', description: '', dependencies: [], bindings: [], project: 'a'.repeat(64), files: [],
      provides: [{ id: 'source_page', kind: 'page', name: '来源页面', slot: 'say' }] });
    project.extensions = { formatVersion: 2, adoptions: [], installed: [{ id: manifest.id, name: manifest.name, version: manifest.version, manifest,
      bindings: {}, idMap: { source_page: 'source_page' }, resources: [{ id: 'source_page', projectId: 'source_page', name: '来源页面', baselineVersion: '1.0.0',
        kind: 'page', slot: 'say', baseline: { components: [owner], settings: { layout: 'custom' } } }] }] };
    assert.equal(pageAndBindingFormat(project), 23);
  }
});

test('copy remapping follows actual event source identities while preserving runtime selectors as literals', () => {
  const { project, behavior } = fixture();
  behavior.sourceId = 'trigger';
  behavior.eventSources = { clicked: 'trigger' };
  behavior.inputs = { trigger: { source: 'source' }, channel: { source: 'messageName' } };
  const references = projectReferences(project).filter(reference => reference.role === 'use' && reference.kind === 'component');
  assert.deepEqual(references.map(reference => reference.id), ['trigger', 'trigger']);
  const remapped = rewriteReferences(structuredClone(behavior), uiScriptBehaviorShape, reference => reference.kind === 'component' ? 'placed_' + reference.id : undefined);
  assert.equal(remapped.sourceId, 'placed_trigger');
  assert.equal(remapped.eventSources!.clicked, 'placed_trigger');
  assert.deepEqual(remapped.inputs, behavior.inputs);
  assert.deepEqual(undescribedIdentities(behavior, uiScriptBehaviorShape, new Set(['source', 'messageName'])), []);
});

test('declaring selectors as literals does not hide unknown resource metadata attached to those inputs', () => {
  const { behavior } = fixture();
  behavior.inputs = { trigger: { source: 'source' }, channel: { source: 'messageName' } };
  Object.assign(behavior.inputs.trigger, { futureTarget: 'asset_ref' });
  assert.deepEqual(undescribedIdentities(behavior, uiScriptBehaviorShape, new Set(['source', 'messageName', 'asset_ref'])), [
    { path: ['inputs', 'trigger', 'futureTarget'], id: 'asset_ref' },
  ]);
});
