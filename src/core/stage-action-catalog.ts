import { assetCategories } from './asset-library';
import { createAudioClip } from './audio-clip';
import { effectiveCharacter, type Project, type StageAction } from './model';
import { projectGraphs } from './project-resources';

export type StageActionCatalog = ReadonlyMap<StageAction['kind'], () => StageAction>;

export function stageActionCatalog(project: Project, hostCharacterId?: string): StageActionCatalog {
  const catalog = new Map<StageAction['kind'], () => StageAction>([
    ['show', () => ({ kind: 'show', characterId: hostCharacterId ?? '', expressionId: '', presetId: 'default', lifetime: 'line', x: .5, y: 1, scale: 1, layer: 10, transition: 'dissolve' })],
    ['hideVisual', () => ({ kind: 'hideVisual', instanceId: 'image' })],
    ['stopMusic', () => ({ kind: 'stopMusic', fade: 0 })],
    ['musicVolume', () => ({ kind: 'musicVolume', volume: 1, fade: 0 })],
    ['pause', () => ({ kind: 'pause', seconds: 1 })],
    ['hideInterface', () => ({ kind: 'hideInterface' })],
    ['showInterface', () => ({ kind: 'showInterface' })],
    ['startDialogue', () => ({ kind: 'startDialogue' })],
    ['camera', () => ({ kind: 'camera', x: 0, y: 0, zoom: 1.1, rotation: 0, duration: 1, easing: 'ease', wait: false })],
    ['shake', () => ({ kind: 'shake', direction: 'horizontal' })],
  ]);
  const categories = assetCategories(project);
  for (const { id, name, kind } of project.assets) {
    if (kind !== 'image' && kind !== 'audio') continue;
    const category = categories.get(id);
    if (!catalog.has('unlock')) catalog.set('unlock', () => ({ kind: 'unlock', assetId: id }));
    if (kind === 'image') {
      if (category === 'scene' && !catalog.has('background')) catalog.set('background', () => ({ kind: 'background', assetId: id, transition: 'dissolve' }));
    } else {
      if (!catalog.has('audioClip')) catalog.set('audioClip', () => ({ ...createAudioClip(id, name, 3), sourceDuration: undefined }));
      if (category === 'bgm' && !catalog.has('music')) catalog.set('music', () => ({ kind: 'music', assetId: id, loop: true, fade: 0 }));
      if (category === 'sound' && !catalog.has('sound')) catalog.set('sound', () => ({ kind: 'sound', assetId: id }));
    }
  }

  if (hostCharacterId || project.characters[0]) {
    const characterId = hostCharacterId ?? project.characters[0].id;
    catalog.set('hide', () => ({ kind: 'hide', characterId, transition: 'dissolve' }));
  }
  const actor = project.characters.find(character => (!hostCharacterId || character.id === hostCharacterId) && (effectiveCharacter(project, character.id) ?? character).expressions.length > 0);
  if (actor) {
    const characterId = actor.id;
    catalog.set('playActorMotion', () => { const preset = effectiveCharacter(project, characterId)?.actorMotions?.[0]; return { kind: 'playActorMotion', characterId, motion: preset ? { source: 'preset', id: preset.id } : { source: 'inline', duration: 1, curves: {} }, wait: false }; });
    catalog.set('animate', () => ({
      kind: 'animate', characterId, wait: false, repeat: false, keyframes: [
        { x: .5, y: 1, scale: 1, rotation: 0, opacity: 1, duration: 0, easing: 'linear' },
        { x: .65, y: 1, scale: 1, rotation: 0, opacity: 1, duration: 1, easing: 'ease' },
      ],
    }));
  }
  const effectId = project.effects?.[0]?.id, blueprintId = projectGraphs(project)[0]?.id;
  if (effectId !== undefined) catalog.set('effect', () => ({ kind: 'effect', effectId }));
  if (blueprintId !== undefined) catalog.set('blueprint', () => ({ kind: 'blueprint', blueprintId }));
  return catalog;
}
