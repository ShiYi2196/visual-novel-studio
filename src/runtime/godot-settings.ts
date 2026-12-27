import { blueprintInputValue } from '../core/blueprint';
import type { IrValue } from '../core/blueprints/ir';
import type { PreferenceSlot } from '../core/blueprints/lowering';
import { gameRuntimeBindingValue, gameRuntimeProblems, gameRuntimeSlotId, gameRuntimeSlots, gameRuntimeVisualPage, validGameRuntimeValue } from '../core/game-runtime';
import type { BlueprintGraph, BlueprintNode, Project, VariableValue } from '../core/model';
import { playerPreferences, preferenceInfo, type EffectivePreference, type PlayerPreference } from '../core/preferences';
import { uiPropertyControlProblem } from '../core/ui-property-control';
import { prepareGodotComponents } from './godot-components';

const readingKeys = ['textSpeed', 'autoForwardTime', 'dialogueOpacity', 'skipAll', 'voiceSustain'] as const;
const audioKeys = ['masterVolume', 'musicVolume', 'soundVolume', 'ambientVolume', 'voiceVolume'] as const;
const storyKeys = [...readingKeys, ...audioKeys, 'characterVolume'] as const satisfies readonly PlayerPreference[];
type StoryKey = typeof storyKeys[number];
type StoryBinding = {
  key: StoryKey; name: string; characterId?: string; activeId?: string; fallback?: VariableValue; identity: string;
  limit?: { min: number; max?: number };
} & ({ parameterId: string; constant?: never } | { constant: VariableValue; parameterId?: never });
type SessionPreference = Pick<StoryBinding, 'key' | 'name' | 'characterId' | 'limit' | 'activeId'> & { writable: boolean; parameterId?: string };
type MenuPreference = Omit<SessionPreference, 'writable'> & Pick<EffectivePreference, 'display' | 'unit'> & {
  identity: string; group: 'reading' | 'audio' | 'characters'; fixed: boolean; type: 'number' | 'boolean';
  min?: number; max?: number; step?: number;
};
type Inputs = Readonly<Record<string, IrValue | undefined>>;

function preferenceMenu(project: Project, bindings: ReadonlyMap<string, StoryBinding>) {
  const rows: MenuPreference[] = [];
  const variables = new Map(project.variables.map(variable => [variable.id, variable]));
  function add(key: StoryKey, group: MenuPreference['group'], characterId?: string, caption?: string) {
    const identity = gameRuntimeSlotId(key, characterId);
    const binding = bindings.get(identity);
    const parameter = binding?.parameterId ? variables.get(binding.parameterId) : undefined;
    if (binding?.parameterId && (!parameter || parameter.source || parameter.type !== playerPreferences[key].type)) return;
    if (parameter?.setting?.visible === false) return;
    const info = preferenceInfo(parameter?.setting ? { playerPreferenceSettings: {
      [key]: { ...parameter.setting, ...project.playerPreferenceSettings?.[key] },
    }, playerDefaults: project.playerDefaults } : project, key);
    if (!info.visible || info.type === 'string') return;
    const { type, min, max, step, display, unit, limit } = info;
    rows.push({ identity, key, group, name: caption ?? info.name, type, fixed: binding?.constant !== undefined,
      ...(characterId !== undefined ? { characterId } : {}), ...(binding?.activeId ? { activeId: binding.activeId } : {}),
      ...(binding?.parameterId ? { parameterId: binding.parameterId } : {}),
      ...(type === 'number' ? { min, max, step, display, unit, limit } : {}) });
  }
  for (const key of readingKeys) add(key, 'reading');
  for (const key of audioKeys) add(key, 'audio');
  add('characterVolume', 'characters', '', '旁白及其他');
  const counts = new Map<string, number>(), seen = new Map<string, number>();
  for (const { name } of project.characters) counts.set(name, (counts.get(name) ?? 0) + 1);
  for (const { id, name } of project.characters) {
    const index = (seen.get(name) ?? 0) + 1;
    seen.set(name, index);
    add('characterVolume', 'characters', id, counts.get(name) === 1 ? name : `${name}（${index}）`);
  }
  return rows;
}

export function prepareGodotSettings(project: Project, variables: Readonly<Record<string, VariableValue>>, problem: (message: string) => void) {
  const defaults = Object.fromEntries(storyKeys.map(key => [key, preferenceInfo(project, key).initial])) as Record<StoryKey, VariableValue>;
  const characterVolumes = new Map<string, number>();
  const settings = { ...defaults };
  const settingBindings: StoryBinding[] = [];
  const sessionPreferences: Record<string, SessionPreference> = {};
  const bySlot = new Map<string, StoryBinding>();
  const characters = new Map(project.characters.map(character => [character.id, character.name]));
  const playerVariableIds = project.variables.filter(variable => variable.persistent && !variable.source).map(variable => variable.id);
  const roots = new Map(gameRuntimeVisualPage(project)?.components.map(root => [root.id, root]));
  const activeIds = new Map<string, string>();
  const activeObjects = new Set<string>();
  const components = new Map<string, string>();
  for (const object of project.gameRuntime?.objects ?? []) {
    if (object.enabled === false) continue;
    const mounts = object.components.filter(mount => mount.enabled !== false && (mount.behavior ? mount.behavior.enabled !== false : mount.builtin?.type !== 'windowSettings'));
    if (!mounts.length) continue;
    const label = `常驻对象「${object.name}」`;
    const root = object.uiObjectId ? roots.get(object.uiObjectId) : undefined;
    if (object.uiObjectId && (!root?.objectRoot || root.parentId)) {
      problem(`${label}关联的画布根对象已不存在。`);
      continue;
    }
    const control = root?.propertyControls?.active;
    if (root && control) {
      const parameter = project.variables.find(variable => variable.id === control.parameterId);
      if (!parameter || parameter.source || parameter.type !== 'boolean' || uiPropertyControlProblem(project, root, 'active', control)) {
        problem(`${label}的启用状态需要直接关联普通开关参数，请更换数据来源。`);
        continue;
      }
      activeIds.set(object.id, parameter.id);
    } else if (root?.active === false) continue;
    activeObjects.add(object.id);
    for (const mount of mounts) components.set(mount.id, label);
  }
  if (components.size) for (const issue of gameRuntimeProblems(project)) {
    const label = issue.componentId && components.get(issue.componentId);
    if (label) problem(`${label}的${issue.message}`);
  }
  for (const { object, key, binding, characterId } of gameRuntimeSlots(project)) {
    if (!activeObjects.has(object.id) || key === 'fullscreen' || key === 'windowSize') continue;
    const activeId = activeIds.get(object.id);
    const value = gameRuntimeBindingValue(project, binding, variables);
    const name = `常驻对象「${object.name}」的${playerPreferences[key].name}`;
    if (value === undefined || !validGameRuntimeValue(key, value)) {
      if (validGameRuntimeValue(key, gameRuntimeBindingValue(project, binding))) problem(`${name}的试玩起始值超出可用范围。`);
      continue;
    }
    if (!activeId || variables[activeId] === true) {
      if (key === 'characterVolume' && characterId) characterVolumes.set(characterId, Number(value));
      else settings[key] = value;
    }
    const slot = { key, name, characterId, activeId, identity: gameRuntimeSlotId(key, characterId), limit: playerPreferences[key].limit,
      fallback: activeId && !characterId ? defaults[key] : undefined,
      ...(binding.source === 'parameter' ? { parameterId: binding.parameterId } : { constant: binding.value }) };
    bySlot.set(slot.identity, slot);
    if (binding.source === 'parameter' || activeId) settingBindings.push(slot);
  }
  function bindPreferences(graph: BlueprintGraph) {
    const preferenceSlots = new Map<string, PreferenceSlot>();
    const characterInputs: ((inputs: Inputs) => void)[] = [];
    const nodes = graph.nodes.map((node): BlueprintNode => {
      if (node.type !== 'getPlayerPreference' && node.type !== 'setPlayerPreference') return node;
      const key = node.properties.preference;
      if (typeof key !== 'string' || !Object.hasOwn(defaults, key)) throw new Error(`Godot 暂不支持「${node.name}」的玩家选项。`);
      const preference = key as StoryKey;
      const { name: label, type, limit } = preferenceInfo(project, preference);
      const write = node.type === 'setPlayerPreference';
      const value = blueprintInputValue(node, 'value');
      if (write && !graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'value') && !validGameRuntimeValue(preference, value)) {
        throw new Error(`「${node.name}」的${label}超出可用范围。`);
      }
      const resolve = (character: unknown, linked: boolean) => {
        if (typeof character !== 'string') throw new Error(`「${node.name}」需要在调用时指定角色。`);
        if (character && !characters.has(character)) throw new Error(`「${node.name}」的角色已不存在。`);
        const identity = gameRuntimeSlotId(preference, character);
        const slot = bySlot.get(identity);
        if (write && slot && !slot.activeId && !slot.parameterId) {
          const target = character ? `角色「${characters.get(character)}」的` : '';
          throw new Error(`「${node.name}」无法修改${target}固定的${label}，请在常驻对象中为它关联普通参数。`);
        }
        if (!slot || linked || slot.activeId) {
          const setting = sessionPreferences[identity] ??= { key: preference, name: label, limit, writable: false, parameterId: slot?.parameterId, activeId: slot?.activeId,
            ...(preference === 'characterVolume' ? { characterId: character } : {}) };
          setting.writable ||= write;
        }
        return { identity, slot };
      };
      const link = graph.links.find(item => item.toNodeId === node.id && item.toPinId === 'characterId');
      if (link) {
        const source = graph.nodes.find(item => item.id === link.fromNodeId);
        if (preference !== 'characterVolume' || link.fromPinId !== 'value' || !source || !['getInput', 'literal'].includes(source.type)) {
          throw new Error(`「${node.name}」的角色音量请指定角色或连接蓝图的角色输入。`);
        }
        characterInputs.push(inputs => resolve(source.type === 'literal' ? source.properties.value : inputs[String(source.properties.inputId)], true));
        preferenceSlots.set(node.id, { key: preference, type, characterInput: true });
        return node;
      }
      const { identity, slot } = resolve(preference === 'characterVolume' ? blueprintInputValue(node, 'characterId') ?? '' : '', false);
      const pins = node.pins.filter(pin => pin.id !== 'characterId');
      if (!slot || slot.activeId) {
        preferenceSlots.set(node.id, { key: identity, type });
        return { ...node, pins };
      }
      if (slot.parameterId === undefined) return { ...node, type: 'literal', properties: { value: slot.constant }, pins };
      return { ...node, type: write ? 'setVariable' : 'getVariable', properties: { variableId: slot.parameterId, ...(write ? { value } : {}) }, pins };
    });
    return { graph: { ...graph, nodes }, preferenceSlots, characterInputs };
  }
  const componentHost = prepareGodotComponents(project, activeObjects, activeIds, problem);
  const menuPreferences = preferenceMenu(project, bySlot);
  return { bindPreferences, preferences: { ...settings, characterVolumes: Object.fromEntries(characterVolumes) },
    settingBindings, sessionPreferences, menuPreferences, playerVariableIds, componentHost };
}
