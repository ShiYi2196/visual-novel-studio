import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { applyProjectSnapshotUpdate, projectSnapshotUpdate } from '../src/core/project-snapshot-update';

test('a line edit sends just the changed fields and never mutates earlier snapshots', () => {
  const original = createProject();
  const before = mutateProject(original, draft => {
    const passage = draft.nodes.find(node => node.kind === 'passage')!;
    passage.lines[0].speakerId = 'speaker';
    passage.lines[0].text = '旧正文';
    passage.lines[0].actions.push({ kind: 'pause', seconds: .5 });
  });
  const after = mutateProject(before, draft => {
    const passage = draft.nodes.find(node => node.kind === 'passage')!;
    passage.lines[0].text = '新正文';
    delete passage.lines[0].speakerId;
  });
  const updated = projectSnapshotUpdate(before, after);
  assert.deepEqual(updated, { kind: 'patch', fields: [['nodes', { kind: 'patch', fields: [['1', { kind: 'patch', fields: [
    ['lines', { kind: 'patch', fields: [['0', { kind: 'patch', fields: [
      ['text', { kind: 'replace', value: '新正文' }], ['speakerId', { kind: 'remove' }],
    ] }]] }],
  ] }]] }]] });
  const workerBefore = structuredClone(before), workerAfter = applyProjectSnapshotUpdate(workerBefore, structuredClone(updated));
  assert.deepEqual(workerAfter, after);
  assert.deepEqual(workerBefore, before);
  assert.equal(workerAfter.assets, workerBefore.assets);
  assert.equal(workerAfter.ui, workerBefore.ui);
  assert.equal(workerAfter.nodes[0], workerBefore.nodes[0]);
  const afterPassage = workerAfter.nodes.find(node => node.kind === 'passage')!;
  const beforePassage = workerBefore.nodes.find(node => node.kind === 'passage')!;
  assert.equal(afterPassage.lines[0].actions, beforePassage.lines[0].actions);
  assert.equal(Object.hasOwn(afterPassage.lines[0], 'speakerId'), false);
});

test('own undefined, absence, and array replacement survive a structured-clone round trip and undo', () => {
  const base = { ...createProject(), metadata: { optional: undefined as string | undefined, nested: [0, 1] } };
  const changed = { ...base, metadata: { nested: [0, undefined, 2], added: undefined } };
  const workerBase = structuredClone(base);
  const workerChanged = applyProjectSnapshotUpdate(workerBase, structuredClone(projectSnapshotUpdate(base, changed)));
  assert.deepEqual(workerChanged, changed);
  const metadata = Object.getOwnPropertyDescriptor(workerChanged, 'metadata')!.value;
  assert.equal(Object.hasOwn(metadata, 'optional'), false);
  assert.equal(Object.hasOwn(metadata, 'added'), true);
  assert.equal(Object.hasOwn(metadata.nested, 1), true);
  const restored = applyProjectSnapshotUpdate(workerChanged, structuredClone(projectSnapshotUpdate(changed, base)));
  assert.deepEqual(restored, base);
  assert.equal(restored.nodes, workerBase.nodes);
  assert.deepEqual(workerBase, base);
  assert.equal(projectSnapshotUpdate(base, structuredClone(base)), undefined);
  assert.equal(applyProjectSnapshotUpdate(workerBase, undefined), workerBase);
});

test('dictionary keys remain data and do not modify the copy prototype or built-in objects', () => {
  const initial = { ...createProject(), metadata: { ['__proto__']: { testSnapshotMarker: '旧值' } } };
  const changed = { ...initial, metadata: { ['__proto__']: { testSnapshotMarker: '新值' }, constructor: '保留键', prototype: '保留键' } };
  const copy = applyProjectSnapshotUpdate(initial, structuredClone(projectSnapshotUpdate(initial, changed)));
  const metadata = Object.getOwnPropertyDescriptor(copy, 'metadata')!.value;
  assert.deepEqual(copy, changed);
  assert.equal(Object.getPrototypeOf(metadata), Object.prototype);
  assert.equal(Object.hasOwn(metadata, '__proto__'), true);
  assert.equal(Object.hasOwn(Object.prototype, 'testSnapshotMarker'), false);
  const removed = { ...changed, metadata: {} };
  assert.deepEqual(applyProjectSnapshotUpdate(copy, projectSnapshotUpdate(changed, removed)), removed);
  assert.equal(initial.metadata.__proto__.testSnapshotMarker, '旧值');
});
