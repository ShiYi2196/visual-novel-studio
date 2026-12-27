import { gameRuntimeBindingValue, gameRuntimeSlotId, gameRuntimeSlots, gameRuntimeVisualPage, validGameRuntimeValue, type GameRuntimeSlot } from './game-runtime';
import type { GameRuntimeObject } from './game-runtime-schema';
import type { Project, VariableValue } from './model';
import type { PlayerPreference } from './preferences';
import type { PreviewAudioEvent } from './preview-audio';
export { validGameRuntimeValue } from './game-runtime';

type StoryPreferences = { preferences?: Partial<Record<PlayerPreference, VariableValue>>; characterVolumes?: Record<string, number> };

export function gameRuntimePreviewEnabled(project: Project) {
  const roots = new Map(gameRuntimeVisualPage(project)?.components.map(component => [component.id, component] as const));
  return (object: GameRuntimeObject, values?: Readonly<Record<string, VariableValue>>) => {
    const root = object.uiObjectId ? roots.get(object.uiObjectId) : undefined;
    const parameterId = root?.propertyControls?.active?.parameterId;
    if (parameterId) {
      const value = values?.[parameterId] ?? project.variables.find(variable => variable.id === parameterId)?.initial;
      if (typeof value === 'boolean') return value;
    }
    return root?.active !== false;
  };
}

export function gameRuntimePreviewSettings(project: Project, active?: (object: GameRuntimeObject) => boolean | undefined) {
  const slots = gameRuntimeSlots(project);
  const enabledByRoot = gameRuntimePreviewEnabled(project);
  const enabled = ({ object }: GameRuntimeSlot, values?: Readonly<Record<string, VariableValue>>) => active?.(object) ?? enabledByRoot(object, values);
  const sources = new Map(slots.map(slot => [gameRuntimeSlotId(slot.key, slot.characterId), slot]));
  const parameters = new Map(slots.flatMap(slot => slot.binding.source === 'parameter' ? [[slot.binding.parameterId, slot] as const] : []));
  const change = (slot: GameRuntimeSlot, value: VariableValue) => ({ key: slot.key, character: slot.characterId ?? '', value });
  const initial = (values: Readonly<Record<string, VariableValue>>, hosts?: ReadonlySet<string>) => slots.flatMap(slot => {
    if (!enabled(slot, values) || hosts && !hosts.has(slot.object.id)) return [];
    const value = gameRuntimeBindingValue(project, slot.binding, values);
    return value === undefined ? [] : [change(slot, value)];
  });
  return {
    binding: (key: PlayerPreference, character?: string, values?: Readonly<Record<string, VariableValue>>) => {
      const slot = sources.get(gameRuntimeSlotId(key, character));
      return slot && enabled(slot, values) ? slot.binding : undefined;
    },
    parameters,
    initial,
    story(values: Readonly<Record<string, VariableValue>>, session?: StoryPreferences) {
      const overrides: NonNullable<Project['playerDefaults']> = { ...session?.preferences };
      const characters = new Map(Object.entries(session?.characterVolumes ?? {}));
      for (const { key, character, value } of initial(values)) {
        if (!validGameRuntimeValue(key, value)) continue;
        if (key === 'characterVolume') characters.set(character, Number(value));
        else if (value !== project.playerDefaults?.[key]) overrides[key] = value;
        else delete overrides[key];
      }
      const view = Object.keys(overrides).length ? { ...project, playerDefaults: { ...project.playerDefaults, ...overrides } } : project;
      const defaults = view.playerDefaults;
      return { project: view, audioGain(channel: NonNullable<PreviewAudioEvent['mixer']>, volume = 1, speaker?: string | null) {
        const mixer = `${channel}Volume` as const;
        const character = channel === 'voice' && speaker !== null ? characters.get(speaker ?? '') ?? Number(defaults?.characterVolume ?? 1) : 1;
        return Math.max(0, Math.min(1, volume * Number(defaults?.masterVolume ?? 1) * Number(defaults?.[mixer] ?? 1) * character));
      } };
    },
    changes: (values: Readonly<Record<string, VariableValue>>, includeInactive = false) => Object.entries(values).flatMap(([identity, value]) => {
      const slot = parameters.get(identity);
      return slot && (includeInactive || enabled(slot)) ? [change(slot, value)] : [];
    }),
  };
}
