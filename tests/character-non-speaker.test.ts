import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject } from '../src/core/model';
import { linePreviewSnapshot } from '../src/core/line-preview';
import { previewActorLook } from '../src/core/character-appearance';
import { rewriteScopedProjectIdentity, scopedReferenceUses } from '../src/core/project-references';

function fixture() {
  const project = createProject();
  project.characters = [
    { id: 'hero', name: '主角', color: '#ffffff', defaultExpressionId: 'hero_happy', expressions: [{ id: 'hero_normal', name: '平静', assetId: 'hero_image' }, { id: 'hero_happy', name: '开心', assetId: 'hero_image' }, { id: 'hero_listen', name: '倾听', assetId: 'hero_image' }], nonSpeakerAppearance: { mode: 'expression', expressionId: 'hero_listen' } },
    { id: 'friend', name: '朋友', color: '#ffffff', defaultExpressionId: 'friend_normal', expressions: [{ id: 'friend_normal', name: '平静', assetId: 'friend_image' }, { id: 'friend_listen', name: '倾听', assetId: 'friend_image' }], nonSpeakerAppearance: { mode: 'color', tint: '#6688aacc', opacity: .4 } },
  ];
  return project;
}

test('renaming a listening expression preserves its use without changing the default or another actor', () => {
  const project = fixture();
  const target = { kind: 'expression' as const, id: 'hero_listen' };
  assert.deepEqual(scopedReferenceUses(project, target).map(reference => reference.path), [['characters', 0, 'nonSpeakerAppearance', 'expressionId']]);
  const renamed = rewriteScopedProjectIdentity(project, target, 'hero_attentive');
  assert.ok(renamed.characters[0].expressions.some(expression => expression.id === 'hero_attentive'));
  assert.deepEqual(renamed.characters[0].nonSpeakerAppearance, { mode: 'expression', expressionId: 'hero_attentive' });
  assert.equal(renamed.characters[0].defaultExpressionId, 'hero_happy');
  assert.deepEqual(renamed.characters[1], project.characters[1]);
  assert.deepEqual(project.characters[0].nonSpeakerAppearance, { mode: 'expression', expressionId: 'hero_listen' });
});

test('non-speaker appearance affects all persistent actors and restores the current speaker', () => {
  const project = fixture(), node = project.nodes.find(item => item.kind === 'passage')!;
  node.lines = [
    { id: 'one', speakerId: 'hero', text: '第一句', actions: [
      { kind: 'show', characterId: 'hero', expressionId: 'hero_happy', instanceId: 'hero_main', x: .3, y: 1, scale: 1, layer: 10, lifetime: 'persistent', transition: 'none' },
      { kind: 'show', characterId: 'friend', expressionId: 'friend_normal', instanceId: 'friend_main', x: .7, y: 1, scale: 1, layer: 10, lifetime: 'persistent', transition: 'none' },
    ] },
    { id: 'two', speakerId: 'friend', text: '第二句', actions: [] },
  ];
  const snapshot = linePreviewSnapshot(project, { nodeId: node.id, lineId: 'two' });
  assert.equal(snapshot.before.actors.get('instance:hero_main')?.expressionId, 'hero_happy');
  assert.equal(previewActorLook(snapshot.before.actors.get('instance:hero_main')!, snapshot.before.lineActorAppearance).expressionId, 'hero_listen');
  assert.equal(snapshot.before.actors.get('instance:friend_main')?.expressionId, 'friend_normal');
  const friend = snapshot.before.actors.get('instance:friend_main') as { tint?: string; opacity?: number } | undefined;
  assert.equal(friend?.tint, undefined);
  assert.equal(friend?.opacity, 1);
  assert.equal(previewActorLook(snapshot.before.actors.get('instance:friend_main')!, snapshot.before.lineActorAppearance).tint, undefined);
  assert.equal(previewActorLook(snapshot.before.actors.get('instance:friend_main')!, snapshot.before.lineActorAppearance).opacity, 1);
});

test('narration applies each actor setting and an explicit show wins for that line', () => {
  const project = fixture(), node = project.nodes.find(item => item.kind === 'passage')!;
  node.lines = [
    { id: 'one', speakerId: 'hero', text: '第一句', actions: [{ kind: 'show', characterId: 'hero', expressionId: 'hero_happy', instanceId: 'hero_main', x: .3, y: 1, scale: 1, layer: 10, lifetime: 'persistent', transition: 'none' }, { kind: 'show', characterId: 'friend', expressionId: 'friend_normal', instanceId: 'friend_main', x: .7, y: 1, scale: 1, layer: 10, lifetime: 'persistent', transition: 'none' }] },
    { id: 'two', text: '旁白', actions: [{ kind: 'show', characterId: 'hero', expressionId: 'hero_happy', instanceId: 'hero_main', x: .3, y: 1, scale: 1, layer: 10, lifetime: 'persistent', transition: 'none' }] },
  ];
  const snapshot = linePreviewSnapshot(project, { nodeId: node.id, lineId: 'two' });
  assert.equal(snapshot.after.actors.get('instance:hero_main')?.expressionId, 'hero_happy');
  assert.equal(snapshot.after.actors.get('instance:friend_main')?.expressionId, 'friend_normal');
  assert.equal(previewActorLook(snapshot.after.actors.get('instance:friend_main')!, snapshot.after.lineActorAppearance).tint, '#6688aacc');
});
