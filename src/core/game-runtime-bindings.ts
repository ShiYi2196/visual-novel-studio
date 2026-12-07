import type { GameRuntimeComponent } from './game-runtime-schema';
import type { PlayerPreference } from './preferences';

export const isGameRuntimeVolume = (component: GameRuntimeComponent) => component.builtin?.type === 'characterVolume' || component.builtin?.type === 'characterVolumeList';

export function gameRuntimeComponentBindings(component: GameRuntimeComponent, includeDisabled = false) {
  const builtin = component.builtin;
  if (!builtin || component.enabled === false && !includeDisabled) return [];
  if (builtin.type === 'characterVolumeList') return (builtin.entries ?? []).flatMap(entry => entry.binding && (includeDisabled || entry.enabled !== false)
    ? [{ key: 'characterVolume' as PlayerPreference, characterId: entry.characterId, binding: entry.binding, enabled: component.enabled !== false && entry.enabled !== false }] : []);
  return Object.entries(builtin.fields).flatMap(([key, binding]) => binding ? [{ key: key as PlayerPreference, characterId: builtin.characterId, binding, enabled: component.enabled !== false }] : []);
}
