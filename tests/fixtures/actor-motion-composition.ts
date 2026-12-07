import { createProject, type ActorMotionDefinition, type StageAction } from '../../src/core/model';
import { characterMotionSheet, updateCharacterMotionSheet } from '../../src/core/character-motion-authoring';
import { createVisualObject } from '../../src/core/visual-object';

type Show = Extract<StageAction, { kind: 'show' }>;
export const compositionShow = (characterId: string, overrides: Partial<Show> = {}): Show => ({ kind: 'show', characterId, expressionId: characterId + '_face', x: characterId === 'hero' ? .20 : .76, y: .70, scale: 1, layer: 10, transition: 'none', actorMotion: false, actorExitMotion: false, lifetime: 'persistent', wait: false, ...overrides });

export function actorMotionCompositionFixture() {
  const project = createProject('角色动画多轨编排');
  project.width = 800; project.height = 450; project.schemaVersion = 30;
  project.playerDefaults = { textSpeed: 0, fullscreen: false, masterVolume: .5 };
  project.assets.push(...['hero', 'guest'].map(name => ({ id: name + '_image', name, kind: 'image' as const, width: 80, height: 120, path: name + '.png' })),
    { id: 'signal', name: '信号灯', kind: 'image', width: 16, height: 16, path: 'signal.gif' },
    { id: 'movie', name: '蓝色标记', kind: 'video', width: 32, height: 32, path: 'marker.webm' },
    { id: 'bell', name: '提示音', kind: 'audio', path: 'bell.wav' });
  const nudge: ActorMotionDefinition = { id: 'nudge', name: '接续靠近', phase: 'any', duration: .4, amount: 1, curves: { x: [{ at: 0, value: 0, mode: 'add', easing: 'linear' }, { at: 1, value: .1, mode: 'add', easing: 'linear' }] } };
  const source: ActorMotionDefinition = { id: 'ensemble', name: '会合', phase: 'any', duration: .4, amount: 2, curves: { x: [{ at: 0, value: 0, mode: 'add', easing: 'linear' }, { at: 1, value: .05, mode: 'add', easing: 'linear' }], rotation: [{ at: 1, mode: 'fixed', value: 8, easing: 'linear' }] } };
  project.characters = ['hero', 'guest'].map(name => ({ id: name, name, color: '#ffffff', expressions: [{ id: name + '_face', name: '通常', assetId: name + '_image' }], actorMotions: name === 'hero' ? [nudge] : [] }));
  const sheet = characterMotionSheet(project, 'hero', source), owner = sheet.tracks[0].id;
  sheet.tracks.push({ id: 'guest_track', name: '同行者', kind: 'actor', characterId: 'guest', instanceId: '2' }, { id: 'media_track', name: '信号', kind: 'image' }, { id: 'sound_track', name: '提示', kind: 'sound' });
  const image = { ...createVisualObject('image', 'signal'), instanceId: 'signal_clip', width: .14, height: .14, duration: 2.1 };
  image.keyframes[0] = { ...image.keyframes[0], x: .5, y: .22 };
  const movie = { ...createVisualObject('video', 'movie'), instanceId: 'movie_clip', width: .14, height: .14, duration: .9, muted: true };
  movie.keyframes[0] = { ...movie.keyframes[0], x: .5, y: .22 };
  sheet.cues.push({ id: 'guest_show', trackId: 'guest_track', at: .25, action: compositionShow('guest', { instanceId: '2' }) },
    { id: 'gif_start', trackId: 'media_track', at: .4, action: image },
    { id: 'guest_lean', trackId: 'guest_track', at: .6, action: { kind: 'playActorMotion', characterId: 'guest', instanceId: '2', wait: false, motion: { source: 'inline', duration: .3, amount: .5, curves: { rotation: [{ at: 0, value: 0, mode: 'add', easing: 'linear' }, { at: 1, value: 10, mode: 'add', easing: 'linear' }] } } } },
    { id: 'bell_start', trackId: 'sound_track', at: 1.3, action: { kind: 'audioClip', name: '提示音', instanceId: 'bell_clip', assetId: 'bell', bus: 'sound', offset: .1, duration: .8, volume: .7, fadeIn: 0, fadeOut: .1, wait: false } },
    { id: 'owner_continue', trackId: owner, at: 2, action: { kind: 'playActorMotion', characterId: 'hero', motion: { source: 'preset', id: nudge.id }, wait: false } },
    { id: 'gif_out', trackId: 'media_track', at: 2.2, action: { kind: 'hideVisual', instanceId: image.instanceId, wait: false } },
    { id: 'movie_start', trackId: 'media_track', at: 2.8, action: movie });
  const ensemble = updateCharacterMotionSheet(project, 'hero', { ...source, duration: 4 }, sheet);
  project.characters[0].actorMotions!.push(ensemble);
  return { project, nudge, ensemble, sheet, owner };
}
