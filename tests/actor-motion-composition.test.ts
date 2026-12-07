import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { actorKey } from '../src/core/actor-instance';
import { resolveActorClip, sampleActorMotion } from '../src/core/actor-motion';
import { characterMotionProgram } from '../src/core/actor-motion-composition';
import { characterMotionPreviewSheet, characterMotionSheet, resizeCharacterMotion, unpackActorMotionCue, updateCharacterMotionSheet } from '../src/core/character-motion-authoring';
import { initialPreviewStage, linePlaybackAudio, linePlaybackPlan, sampleLinePlayback } from '../src/core/line-preview';
import { actorMotionCompositionSchema, type LinePerformance, type StageAction } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { projectReferences, projectShape } from '../src/core/project-references';
import { rewriteReferences } from '../src/core/reference-shapes';
import { actorMotionCompositionRuntime } from '../src/runtime/actor-motion-composition-runtime';
import { actorMotionCompositionFixture, compositionShow } from './fixtures/actor-motion-composition';

const base = { x: .2, y: .7, scale: 1, rotation: 0, opacity: 1 };
const near = (value: number, expected: number) => assert.ok(Math.abs(value - expected) < 1e-7, `${value} != ${expected}`);
const call = (instanceId?: string, extra: { duration?: number; amount?: number } = {}): Extract<StageAction, { kind: 'playActorMotion' }> => ({ kind: 'playActorMotion', characterId: 'hero', instanceId, motion: { source: 'preset', id: 'ensemble', ...extra }, wait: false });

test('old single-owner motion round trips without a composition; copied sheets follow their definition identity', () => {
  const { project, nudge, ensemble } = actorMotionCompositionFixture();
  const legacy = updateCharacterMotionSheet(project, 'hero', nudge, characterMotionSheet(project, 'hero', nudge));
  assert.deepEqual(legacy, nudge);
  assert.equal(pageAndBindingFormat(project), 30);
  project.characters[0].actorMotions = [legacy];
  assert.ok(pageAndBindingFormat(project) < 30);
  const copy = characterMotionSheet(project, 'guest', { ...ensemble, name: '派生', id: 'copy' });
  assert.deepEqual([copy.name, copy.id, copy.tracks[0].characterId], ['派生', 'copy', 'guest']);
  assert.equal(ensemble.composition!.sheet.tracks[0].characterId, 'hero');
});

test('schema rejects dialogue/voice/control flow, actor cross-target writes and repeat in a finite motion', () => {
  const { sheet, owner } = actorMotionCompositionFixture();
  for (const action of [{ kind: 'lineText' }, { kind: 'lineVoice' }, { kind: 'storyCue', command: { operation: 'route', targetId: 'passage' } }, compositionShow('guest', { instanceId: '3' }), { kind: 'sound', assetId: 'bell' }]) {
    assert.equal(actorMotionCompositionSchema.safeParse({ ownerTrackId: owner, sheet: { ...sheet, cues: [{ id: 'bad', trackId: 'guest_track', at: 0, action }] } }).success, false);
  }
  assert.equal(actorMotionCompositionSchema.safeParse({ ownerTrackId: owner, sheet: { ...sheet, tracks: [...sheet.tracks, { id: 'bad', kind: 'voice', name: 'bad' }] } }).success, false);
  assert.equal(actorMotionCompositionSchema.safeParse({ ownerTrackId: owner, sheet: { ...sheet, cues: [{ id: 'repeat', trackId: owner, at: 0, action: { kind: 'animate', characterId: 'hero', keyframes: [{ ...base, easing: 'linear', duration: 1 }], repeat: true, wait: false } }] } }).success, false);
});

test('global amount times local amount once, fixed keys ignore zero, and each property keeps its final pose', () => {
  const { project, ensemble, sheet } = actorMotionCompositionFixture();
  for (const amount of [0, .5, 2]) {
    const motion = resolveActorClip(project, call('2', { amount }));
    const first = sampleActorMotion(base, motion, .2), last = sampleActorMotion(base, motion, 1);
    near(first.x, .2 + .05 * amount); near(last.x, .2 + .15 * amount); near(last.rotation, 8); near(last.y, .7);
  }
  const raw = characterMotionPreviewSheet(project, ensemble, sheet);
  const before = initialPreviewStage(), plan = linePlaybackPlan(before, [compositionShow('hero'), raw], project);
  const end = sampleLinePlayback(before, plan, 4000).state;
  near(end.actors.get('hero')!.x, .5); near(end.actors.get(actorKey({ characterId: 'guest', instanceId: '2' }))!.rotation, 10);
});

test('retimes nested cues and stills/video without time stretching audio; zero duration can be restored', () => {
  const { project, ensemble } = actorMotionCompositionFixture();
  const resized = resizeCharacterMotion(resizeCharacterMotion(ensemble, 0), 8), doubled = characterMotionSheet(project, 'hero', resized);
  const program = characterMotionProgram(project, 'hero', ensemble, { duration: 8 }, '3');
  assert.deepEqual(program.filter(row => row.owner).map(row => row.action.kind === 'playActorMotion' && [row.at, row.action.instanceId, row.action.motion.duration]), [[0, '3', .8], [4, '3', .8]]);
  assert.deepEqual(program.filter(row => row.action.kind === 'audioClip').map(row => row.action.kind === 'audioClip' && [row.at, row.action.duration, row.action.offset]), [[2.6, .8, .1]]);
  assert.deepEqual(program.filter(row => row.action.kind === 'visual').map(row => row.action.kind === 'visual' && [row.at, row.action.duration]), [[.8, 4.2], [5.6, 1.8]]);
  near(doubled.cues.find(cue => cue.id === 'owner_continue')!.at, 4);
  assert.deepEqual(characterMotionProgram(project, 'hero', resized), characterMotionProgram(project, 'hero', ensemble, { duration: 8 }));
  assert.ok(characterMotionProgram(project, 'hero', resizeCharacterMotion(ensemble, 0)).every(row => row.at === 0));
});

test('simultaneous callers have distinct GIF, video and audio instances; hide targets its own GIF only', () => {
  const { project } = actorMotionCompositionFixture(), before = initialPreviewStage();
  const plan = linePlaybackPlan(before, [compositionShow('hero'), compositionShow('hero', { instanceId: '2' }), call(), call('2')], project);
  const ids = (kind: 'visual' | 'hideVisual', at: number) => plan.steps.flatMap(step => step.at === at && step.action.kind === kind ? [step.action.instanceId] : []);
  const images = ids('visual', 400);
  assert.equal(images.length, 2); assert.equal(new Set(images).size, 2);
  assert.deepEqual(ids('hideVisual', 2200), images); assert.equal(new Set([...images, ...ids('visual', 2800)]).size, 4);
  const bells = linePlaybackAudio(before, plan).filter(event => event.id === 'bell');
  assert.equal(new Set(bells.map(event => event.key)).size, 2); assert.ok(bells.every(event => event.at === 1300 && event.duration === 800));
  const beforeBell = sampleLinePlayback(before, plan, 1000).state;
  const next = linePlaybackPlan(beforeBell, [{ kind: 'hide', characterId: 'hero', actorMotion: false, transition: 'none', wait: false }], project);
  assert.equal(linePlaybackAudio(beforeBell, next).filter(event => event.id === 'bell').length, 1);
  near(sampleLinePlayback(beforeBell, next, 3000).state.actors.get(actorKey({ characterId: 'hero', instanceId: '2' }))!.x, .5);
});

test('unpack replaces just one call, retains all media/actors and rejects recursion before mutating the sheet', () => {
  const { project, ensemble } = actorMotionCompositionFixture();
  const sheet: LinePerformance = { kind: 'linePerformance', id: 'outside', name: '本句', waitForEnd: true, tracks: [{ id: 'hero_track', name: '主角', kind: 'actor', characterId: 'hero', instanceId: '2' }], cues: [{ id: 'use', trackId: 'hero_track', at: 1, action: call('2') }] };
  const prior = structuredClone(sheet);
  assert.equal(unpackActorMotionCue(project, sheet, 'use'), true);
  assert.deepEqual(new Set(sheet.tracks.map(track => track.kind)), new Set(['actor', 'image', 'sound']));
  assert.ok(sheet.cues.some(cue => cue.action.kind === 'visual' && cue.action.content === 'video'));
  assert.ok(sheet.cues.every(cue => cue.at >= 1 && cue.id !== 'use'));
  const nested = ensemble.composition!.sheet.cues.find(cue => cue.id === 'owner_continue')!;
  nested.action = call();
  const snapshot = structuredClone(prior);
  assert.throws(() => unpackActorMotionCue(project, prior, 'use'), /循环调用/); assert.deepEqual(prior, snapshot);
});

test('two compositions sharing local track/cue names remap external actor/asset/motion dependencies independently', () => {
  const { project, ensemble } = actorMotionCompositionFixture();
  project.characters[0].actorMotions!.push({ ...structuredClone(ensemble), id: 'ensemble_copy' });
  const refs = projectReferences(project).filter(ref => ref.path.includes('composition'));
  for (const dependency of ['hero', 'guest', 'signal', 'movie', 'bell', 'nudge']) assert.ok(refs.some(ref => ref.id === dependency && ref.role === 'use'), dependency);
  const local = ['linePerformance', 'lineTrack', 'lineCue', 'audioInstance', 'visualInstance'];
  assert.equal(refs.filter(ref => local.includes(ref.kind)).length, 0);
  const renamed = rewriteReferences(project, projectShape, ref => ['asset', 'character', 'actorMotion'].includes(ref.kind) || local.includes(ref.kind) ? 'import_' + ref.id : undefined);
  const copies = renamed.characters[0].actorMotions!.filter(motion => motion.composition);
  assert.deepEqual(copies.map(motion => motion.id), ['import_ensemble', 'import_ensemble_copy']);
  for (const motion of copies) {
    const { sheet, ownerTrackId } = motion.composition!;
    assert.equal(ownerTrackId, 'motion_owner'); assert.ok(sheet.tracks.some(track => track.id === ownerTrackId));
    assert.deepEqual(sheet.cues.filter(cue => cue.trackId === ownerTrackId).map(cue => cue.id), ['motion_owner_curve', 'owner_continue']);
    const row = sheet.cues.find(cue => cue.id === 'owner_continue')!.action;
    assert.equal(row.kind === 'playActorMotion' && row.motion.source === 'preset' && row.motion.id, 'import_nudge');
    assert.ok(sheet.cues.some(cue => cue.action.kind === 'visual' && cue.action.assetId === 'import_movie'));
  }
});

test('generated Python restores only the saved statement’s touched actors and live media without dispatching cues', () => {
  const declarations = actorMotionCompositionRuntime.split('init python:\n')[1].split('\nscreen ')[0].split('\n').map(line => line.slice(4)).join('\n');
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { encoding: 'utf8', windowsHide: true, timeout: 15_000, input: `
from types import SimpleNamespace as NS
${declarations}
class Scenes:
    def __init__(self): self.layers, self.at_list = {'master': []}, {'master': {}}
    def add(self, layer, display, key, zorder, name, at_list):
        self.layers[layer].append(NS(tag=key, zorder=zorder, name=name, displayable=display))
        self.at_list[layer][key] = at_list
    def remove(self, layer, tag, prefix=None): self.layers[layer] = [entry for entry in self.layers[layer] if entry.tag != tag]
    def get_displayable_by_tag(self, layer, tag): return next((entry.displayable for entry in self.layers[layer] if entry.tag == tag), None)
owner, scenes, returns = NS(), Scenes(), []
context = NS(current='moving', scene_lists=scenes)
renpy = NS(context=lambda: owner, game=NS(context=lambda: context, after_rollback=False), get_return_stack=lambda: returns)
vn_actor_tag = lambda character, instance: character + '_' + instance
vn_visual_age = lambda data: data['age']
vn_visual_holds_final = lambda data: False
vn_bp_task_alive = lambda task: True
vn_visual_instances = {}
def put(tag): scenes.add('master', tag + '_drawn', tag, 20, (tag,), [])
put('guest_2')
vn_actor_composition_retain_scene(dict(kind='show', characterId='guest', instanceId='2'))
for name, age in [('live', .4), ('expired', 2)]:
    tag = 'vn_visual_' + name
    put(tag)
    vn_visual_instances[tag] = dict(data=dict(duration=1, age=age))
    vn_actor_composition_retain_scene(dict(kind='visual', instanceId=name))
vn_actor_composition_retain_scene(dict(kind='sound', assetId='bell'))
scenes.layers['master'].clear()
vn_visual_instances.clear()
put('unrelated')
context.current = '_after_load'
returns[:] = ['different']
vn_actor_composition_restore_scene()
assert [entry.tag for entry in scenes.layers['master']] == ['unrelated']
returns[:] = ['moving']
parent, owner = owner, NS()
vn_actor_composition_restore_scene()
assert [entry.tag for entry in scenes.layers['master']] == ['unrelated']
owner = parent
vn_actor_composition_restore_scene()
assert {entry.tag for entry in scenes.layers['master']} == {'unrelated', 'guest_2', 'vn_visual_live'}
assert set(vn_visual_instances) == {'vn_visual_live'} and vn_visual_instances['vn_visual_live']['data']['age'] == .4
context.current = 'following'
vn_actor_composition_release_scene()
assert owner.vn_motion_scene_delta is None
` });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stderr || result.stdout);
});
