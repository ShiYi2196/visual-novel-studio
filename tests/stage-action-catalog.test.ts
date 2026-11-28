import assert from 'node:assert/strict';
import test from 'node:test';
import { createDraft, finishDraft } from 'immer';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject, type StageAction } from '../src/core/model';
import { stageActionCatalog } from '../src/core/stage-action-catalog';

test('empty projects keep the actions that need no resource and the same authored defaults', () => {
  const catalog = stageActionCatalog(createProject());
  const expected: StageAction[] = [
    { kind: 'show', characterId: '', expressionId: '', presetId: 'default', lifetime: 'line', x: .5, y: 1, scale: 1, layer: 10, transition: 'dissolve' },
    { kind: 'hideVisual', instanceId: 'image' }, { kind: 'stopMusic', fade: 0 }, { kind: 'musicVolume', volume: 1, fade: 0 },
    { kind: 'pause', seconds: 1 }, { kind: 'hideInterface' }, { kind: 'showInterface' }, { kind: 'startDialogue' },
    { kind: 'camera', x: 0, y: 0, zoom: 1.1, rotation: 0, duration: 1, easing: 'ease', wait: false }, { kind: 'shake', direction: 'horizontal' },
  ];
  assert.deepEqual(new Set(catalog.keys()), new Set(expected.map(action => action.kind)));
  for (const action of expected) assert.deepEqual(catalog.get(action.kind)?.(), action);
});

test('both menus can inspect the same legacy resource hints without rescanning or allocating audio IDs', context => {
  const project = createProject();
  project.assets = [
    { id: 'voice', kind: 'audio', name: '原声', path: 'a.ogg', category: 'voice' },
    { id: 'layout', kind: 'image', name: '甲', path: 'b.png', category: 'ui' },
    { id: 'backdrop', kind: 'image', name: '乙', path: 'c.png' },
    { id: 'theme', kind: 'audio', name: '丙', path: 'd.ogg' },
    { id: 'bell', kind: 'audio', name: '丁', path: 'e.ogg' },
  ];
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].actions = [
    { kind: 'background', assetId: 'layout', transition: 'none' }, { kind: 'background', assetId: 'backdrop', transition: 'none' },
    { kind: 'music', assetId: 'theme', loop: true, fade: 0 }, { kind: 'sound', assetId: 'bell' },
  ];
  let uiReads = 0;
  const observed = new Proxy(project, { get(target, key, receiver) {
    if (key === 'ui') uiReads++;
    return Reflect.get(target, key, receiver);
  } });
  const allocation = context.mock.method(globalThis.crypto, 'randomUUID');
  const catalog = stageActionCatalog(observed);
  for (let menu = 0; menu < 2; menu++) {
    for (const kind of ['background', 'music', 'sound', 'unlock', 'audioClip'] as const) assert.ok(catalog.has(kind));
    for (const kind of ['animate', 'effect', 'blueprint', 'chapter', 'visual', 'characterFeature'] as const) assert.equal(catalog.has(kind), false);
  }
  assert.equal(uiReads, 1);
  assert.equal(allocation.mock.callCount(), 0);
  assert.deepEqual(catalog.get('background')?.(), { kind: 'background', assetId: 'backdrop', transition: 'dissolve' });
  assert.deepEqual(catalog.get('music')?.(), { kind: 'music', assetId: 'theme', loop: true, fade: 0 });
  assert.deepEqual(catalog.get('sound')?.(), { kind: 'sound', assetId: 'bell' });
  assert.deepEqual(catalog.get('unlock')?.(), { kind: 'unlock', assetId: 'voice' });
  const first = catalog.get('audioClip')?.(), second = catalog.get('audioClip')?.();
  assert.ok(first?.kind === 'audioClip' && second?.kind === 'audioClip');
  assert.notEqual(first.instanceId, second.instanceId);
  assert.deepEqual(first, { kind: 'audioClip', instanceId: first.instanceId, assetId: 'voice', name: '原声', duration: 3, sourceDuration: undefined, offset: 0, volume: 1, fadeIn: 0, fadeOut: 0, bus: 'sound', wait: false });
  assert.equal(allocation.mock.callCount(), 2);
  assert.equal(uiReads, 1);
});

test('host selection and inherited expressions preserve independent animation defaults', () => {
  const project = createProject();
  project.characters = [
    { id: 'empty', name: '空', color: '#ffffff', expressions: [] },
    { id: 'child', name: '子', color: '#ffffff', baseCharacterId: 'base', expressions: [] },
    { id: 'base', name: '父', color: '#ffffff', expressions: [{ id: 'smile', name: '笑', assetId: 'face' }] },
  ];
  const catalog = stageActionCatalog(project), createAnimation = catalog.get('animate')!;
  assert.deepEqual(catalog.get('hide')?.(), { kind: 'hide', characterId: 'empty', transition: 'dissolve' });
  const first = createAnimation(), second = createAnimation();
  assert.ok(first.kind === 'animate' && second.kind === 'animate');
  assert.deepEqual(first, { kind: 'animate', characterId: 'child', wait: false, repeat: false, keyframes: [
    { x: .5, y: 1, scale: 1, rotation: 0, opacity: 1, duration: 0, easing: 'linear' },
    { x: .65, y: 1, scale: 1, rotation: 0, opacity: 1, duration: 1, easing: 'ease' },
  ] });
  assert.notEqual(first.keyframes[0], second.keyframes[0]);
  assert.equal(stageActionCatalog(project, 'empty').has('animate'), false);
  assert.equal(stageActionCatalog(project, 'missing').has('animate'), false);
  assert.deepEqual(stageActionCatalog(project, 'missing').get('hide')?.(), { kind: 'hide', characterId: 'missing', transition: 'dissolve' });
  const hosted = stageActionCatalog(project, 'base').get('show')?.();
  assert.ok(hosted?.kind === 'show' && hosted.characterId === 'base');
});

test('rebuilding after in-place changes observes new usages, characters, filtered effects and timeline-only graphs', () => {
  const project = createProject(), draft = createDraft(project);
  draft.assets.push({ id: 'take', name: '录制', kind: 'audio', path: 'a.ogg' });
  const before = stageActionCatalog(draft);
  assert.equal(before.has('music'), false);
  const passage = draft.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].actions.push({ kind: 'music', assetId: 'take', loop: true, fade: 0 });
  draft.characters.push({ id: 'actor', name: '人', color: '#ffffff', expressions: [] });
  draft.effects.push({ id: 'effect', name: '效果', commands: [] });
  const timeline = createBlueprintGraph('effect', '时间轴');
  draft.timelinePresets = [timeline];
  const after = stageActionCatalog(draft);
  const filtered = stageActionCatalog({ ...draft, effects: [], timelinePresets: [] });
  const blueprint = createBlueprintGraph('effect', '蓝图');
  draft.blueprints.push(blueprint);
  draft.assets[0].category = 'voice';
  draft.characters = [];
  draft.effects = [];
  const changed = stageActionCatalog(draft);
  finishDraft(draft);
  assert.equal(before.has('hide'), false);
  assert.ok(after.has('hide') && after.has('music'));
  assert.deepEqual(after.get('music')?.(), { kind: 'music', assetId: 'take', loop: true, fade: 0 });
  assert.deepEqual(after.get('effect')?.(), { kind: 'effect', effectId: 'effect' });
  assert.deepEqual(after.get('blueprint')?.(), { kind: 'blueprint', blueprintId: timeline.id });
  assert.ok(!filtered.has('effect') && !filtered.has('blueprint'));
  assert.deepEqual(changed.get('blueprint')?.(), { kind: 'blueprint', blueprintId: blueprint.id });
  assert.ok(!changed.has('music') && !changed.has('hide') && !changed.has('effect'));
});
