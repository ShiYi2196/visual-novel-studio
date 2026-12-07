import type { Project } from './model';
import type { GameRuntimeBinding, GameRuntimeComponent, GameRuntimeObject } from './game-runtime-schema';
import { addGameRuntimeBuiltin } from './game-runtime';
import { isGameRuntimeVolume } from './game-runtime-bindings';

export interface RuntimeVolumeRow {
  id: string;
  componentId: string;
  characterId?: string;
  binding?: GameRuntimeBinding;
  enabled: boolean;
  componentDisabled: boolean;
  entryId?: string;
}

export function gameRuntimeVolumeRows(object: GameRuntimeObject): RuntimeVolumeRow[] {
  return object.components.flatMap<RuntimeVolumeRow>(component => {
    const builtin = component.builtin;
    if (builtin?.type === 'characterVolume') return [{ id: component.id, componentId: component.id, characterId: builtin.characterId, binding: builtin.fields.characterVolume, enabled: component.enabled !== false, componentDisabled: false }];
    if (builtin?.type !== 'characterVolumeList') return [];
    return (builtin.entries ?? []).map(entry => ({ id: component.id + ':' + entry.id, componentId: component.id, entryId: entry.id, characterId: entry.characterId, binding: entry.binding, enabled: entry.enabled !== false, componentDisabled: component.enabled === false }));
  });
}

export function availableGameRuntimeVolumeCharacters(project: Project) {
  const used = new Set(project.gameRuntime?.objects.flatMap(gameRuntimeVolumeRows).map(row => row.characterId));
  return project.characters.filter(character => !used.has(character.id));
}

export function addGameRuntimeVolumeRows(project: Project, object: GameRuntimeObject, ids: readonly string[]) {
  const available = new Set(availableGameRuntimeVolumeCharacters(project).map(character => character.id));
  const chosen = [...new Set(ids)].filter(id => available.has(id));
  if (!chosen.length) return;
  let manager = object.components.find(component => component.builtin?.type === 'characterVolumeList' && component.enabled !== false);
  if ((manager?.builtin?.entries?.length ?? 0) + chosen.length > 4096) throw new Error('角色音量列表最多4096项。');
  if (!manager && object.components.length >= 32) {
    manager = object.components.find(component => component.builtin?.type === 'characterVolume' && component.enabled !== false && component.builtin.characterId && Object.keys(component.builtin.fields).every(key => key === 'characterVolume'));
    if (!manager) throw new Error('当前对象组件已满，请先移除不需要的组件。');
    const original = manager.builtin!;
    manager.builtin = { type: 'characterVolumeList', version: 1, fields: {}, entries: [{ id: manager.id, characterId: original.characterId!, binding: original.fields.characterVolume }] };
  }
  manager ??= addGameRuntimeBuiltin(project, object.id, 'characterVolumeList');
  manager.builtin!.entries!.push(...chosen.map(characterId => ({ id: 'volume_' + crypto.randomUUID().replaceAll('-', ''), characterId, binding: { source: 'constant' as const, value: project.playerDefaults?.characterVolume ?? 1 } })));
  project.schemaVersion = Math.max(project.schemaVersion, 40) as Project['schemaVersion'];
}

export function editGameRuntimeVolumeRow(object: GameRuntimeObject, row: RuntimeVolumeRow, change: (entry: { characterId?: string; binding?: GameRuntimeBinding; enabled?: boolean }) => void) {
  const component = object.components.find(component => component.id === row.componentId);
  if (component?.builtin?.type === 'characterVolume' && !row.entryId) {
    const value = { characterId: component.builtin.characterId, binding: component.builtin.fields.characterVolume, enabled: component.enabled };
    change(value);
    component.builtin.characterId = value.characterId;
    component.enabled = value.enabled;
    if (value.binding) component.builtin.fields.characterVolume = value.binding;
    else delete component.builtin.fields.characterVolume;
  } else {
    const entry = component?.builtin?.entries?.find(entry => entry.id === row.entryId);
    if (!entry) throw new Error('角色音量条目已不存在。');
    change(entry);
  }
}

export function removeGameRuntimeVolumeRow(object: GameRuntimeObject, row: RuntimeVolumeRow) {
  const component = object.components.find(component => component.id === row.componentId);
  if (row.entryId && component?.builtin?.entries) component.builtin.entries = component.builtin.entries.filter(entry => entry.id !== row.entryId);
  else object.components = object.components.filter(component => component.id !== row.componentId);
}

export function gameRuntimeDisplayComponents(object: GameRuntimeObject): GameRuntimeComponent[] {
  let volumeShown = false;
  return object.components.filter(component => {
    if (!isGameRuntimeVolume(component)) return true;
    if (volumeShown) return false;
    volumeShown = true;
    return true;
  });
}
