import type { BlueprintGraph, Project, UiComponent, VariableValue } from './model';
import type { GameRuntime, GameRuntimeBinding, GameRuntimeBuiltinType, GameRuntimeComponent, GameRuntimeObject } from './game-runtime-schema';
import { gameRuntimeResourceName } from './game-runtime-schema';
import { playerPreferenceKeys, playerPreferences, playerPreferenceOptions, preferenceInfo, validPlayerPreference, type PlayerPreference } from './preferences';
import type { UiControllerSlotSource } from './ui-controller-schema';
import { gameRuntimeComponentBindings } from './game-runtime-bindings';

export { gameRuntimeBuiltinNames } from './game-runtime-schema';
export const gameRuntimeEventNames: Readonly<Partial<Record<NonNullable<GameRuntimeComponent['behavior']>['event'], string>>> = {
  show: '游戏启动', hide: '游戏退出', timer: '定时', message: '收到消息',
};

export function isGameRuntimeDefinition(project: Pick<Project, 'gameRuntime'>, graphId: string) {
  return !!project.gameRuntime?.objects.some(object => object.components.some(mount => mount.behavior?.graphId === graphId));
}

export const gameRuntimeBuiltinFields: Record<GameRuntimeBuiltinType, readonly PlayerPreference[]> = {
  audioSettings: ['masterVolume', 'musicVolume', 'soundVolume', 'ambientVolume', 'voiceVolume'],
  windowSettings: ['fullscreen', 'windowSize'],
  dialogueSettings: ['textSpeed', 'autoForwardTime', 'skipAll', 'voiceSustain', 'dialogueOpacity'],
  characterVolume: ['characterVolume'],
  characterVolumeList: [],
};
export type GameRuntimeSlot = { object: GameRuntimeObject; component: GameRuntimeComponent; key: PlayerPreference; characterId?: string; binding: GameRuntimeBinding };
const newId = (prefix: string) => prefix + '_' + crypto.randomUUID().replaceAll('-', '');

export function gameRuntimeVisualPage(project: Pick<Project, 'gameRuntime' | 'ui'>) {
  const id = project.gameRuntime?.pageId;
  return id ? project.ui.customPages.find(page => page.id === id) : undefined;
}

export function gameRuntimeAudioSource(project: Project, id: unknown) {
  return gameRuntimeVisualPage(project)?.components.find(component => component.id === id && component.audioSource);
}

export function disabledGameRuntimeVisualRoots(project: Pick<Project, 'gameRuntime'>) {
  return new Set((project.gameRuntime?.objects ?? []).flatMap(object => object.enabled === false && object.uiObjectId ? [object.uiObjectId] : []));
}

export function gameRuntimeSlots(project: Pick<Project, 'gameRuntime'>, includeDisabled = false): GameRuntimeSlot[] {
  return (project.gameRuntime?.objects ?? []).flatMap(object => object.enabled === false && !includeDisabled ? [] : object.components.flatMap(component => {
    return gameRuntimeComponentBindings(component, includeDisabled).map(({ enabled: _enabled, ...binding }) => ({ object, component, ...binding }));
  }));
}

export function gameRuntimeSlotId(key: PlayerPreference, characterId?: string) { return key + (key === 'characterVolume' ? ':' + (characterId ?? '') : ''); }

/** A persistent canvas can contain only visuals or audio sources. Only bound fields replace the built-in editors. */
export function unboundPlayerPreferences(project: Pick<Project, 'gameRuntime' | 'ui'>, keys: readonly PlayerPreference[] = playerPreferenceKeys) {
  const slots = gameRuntimeSlots(project);
  if (!slots.length) return keys;
  const inactiveRoots = new Set(gameRuntimeVisualPage(project)?.components
    .filter(root => root.objectRoot && root.active === false && !root.propertyControls?.active)
    .map(root => root.id));
  const bound = new Set<PlayerPreference>();
  for (const { key, object } of slots) {
    if (object.uiObjectId && inactiveRoots.has(object.uiObjectId)) continue;
    bound.add(key);
  }
  return keys.filter(key => !bound.has(key));
}

export function validGameRuntimeValue(key: PlayerPreference, value: unknown) {
  if (key !== 'windowSize') return validPlayerPreference(key, value);
  return typeof value === 'string' && /^[1-9]\d{0,4}x[1-9]\d{0,4}$/.test(value) && value.split('x').every(part => Number(part) <= 32768);
}

export function gameRuntimeBindingValue(project: Pick<Project, 'variables'>, binding: GameRuntimeBinding, values?: Readonly<Record<string, VariableValue>>): VariableValue | undefined {
  return binding.source === 'constant' ? binding.value : values?.[binding.parameterId] ?? project.variables.find(variable => variable.id === binding.parameterId)?.initial;
}

export function runtimeComponentGraphProblem(graph: BlueprintGraph, scope: '常驻' | '在场'): string | undefined {
  const definition = graph.componentDefinition;
  if (definition?.version !== 2 || graph.kind !== 'function' || graph.native || graph.actionModule || graph.timeline || graph.timelineComponent) return '请选择蓝图或受限脚本实现的第二版组件。';
  if (graph.uiPageId || graph.uiInstanceId || Object.keys(definition.routes ?? {}).length || Object.keys(definition.targets ?? {}).length || definition.capabilities?.objects?.length) return `此组件依赖页面对象，不能安装到${scope}对象。`;
  if (Object.values(definition.fields ?? {}).some(field => ['object', 'component'].includes(field.type) || field.type === 'list' && ['object', 'component'].includes(field.itemType ?? ''))) return `${scope}组件不能保存页面对象引用。`;
  if (definition.events?.some(event => !gameRuntimeEventNames[event.event])) return scope === '常驻' ? '常驻对象支持启动、退出、定时与消息事件；点击等事件应放在页面组件。' : '在场组件支持进入、离开、定时和消息事件。点击等事件应放在页面组件。';
}

export function gameRuntimeComponentGraphProblem(graph: BlueprintGraph): string | undefined {
  return runtimeComponentGraphProblem(graph, '常驻');
}

export function gameRuntimeProblems(project: Project): { objectId?: string; componentId?: string; message: string }[] {
  const problems: ReturnType<typeof gameRuntimeProblems> = [], owners = new Map<string, string>(), parameters = new Map<string, string>();
  const page = gameRuntimeVisualPage(project), pageId = project.gameRuntime?.pageId;
  if (pageId && !page) problems.push({ message: '常驻界面画布已不存在。' });
  if (page) {
    const roots = new Set(page.components.filter(component => component.objectRoot && !component.parentId).map(component => component.id));
    for (const object of project.gameRuntime!.objects) if (object.uiObjectId && !roots.has(object.uiObjectId)) problems.push({ objectId: object.id, message: '可视对象必须是常驻画布中的顶层对象。' });
    if (Object.values(project.ui.systemPageDefaults ?? {}).includes(page.id) || page.components.some(component => component.scriptBehaviors?.some(behavior => behavior.builtin?.type === 'systemPresenter'))) problems.push({ message: '常驻画布不能接管系统页面。' });
    if (project.minigames.some(game => game.uiPageId === page.id) || project.gamePresets?.some(preset => preset.pageId === page.id)) problems.push({ message: '常驻画布不能用作小游戏页面。' });
    if (project.ui.pageInterfaces?.[page.id]?.inputs.some(input => input.required && input.defaultValue === undefined)) problems.push({ message: '常驻画布自动启动，必填页面输入需要默认值。' });
  }
  const graphs = [...project.blueprints, ...project.timelinePresets ?? []];
  for (const object of project.gameRuntime?.objects ?? []) for (const component of object.components) {
    const add = (message: string) => problems.push({ objectId: object.id, componentId: component.id, message });
    if (component.builtin) {
      const builtin = component.builtin;
      if (builtin.type === 'characterVolumeList') {
        for (const entry of builtin.entries ?? []) if (!project.characters.some(character => character.id === entry.characterId)) add('角色音量列表中的角色已不存在，请重新选择。');
      } else if (builtin.type === 'characterVolume' ? !project.characters.some(character => character.id === builtin.characterId) : !!builtin.characterId) add('角色音量需要选择存在的角色；其他设置不使用角色。');
      for (const { key, binding, characterId, enabled } of gameRuntimeComponentBindings(component, true)) {
        const slot = gameRuntimeSlotId(key, characterId), active = object.enabled !== false && enabled;
        if (builtin.type !== 'characterVolumeList' && !gameRuntimeBuiltinFields[builtin.type].includes(key)) { add('此设置不属于当前组件。'); continue; }
        if (!binding) continue;
        if (active) {
          if (owners.has(slot)) add(`${playerPreferences[key].name}已经由「${owners.get(slot)}」负责。`);
          else owners.set(slot, object.name);
        }
        if (binding.source === 'parameter') {
          const variable = project.variables.find(variable => variable.id === binding.parameterId);
          if (!variable || variable.source || variable.type !== playerPreferences[key].type) { add(`${playerPreferences[key].name}需要同类型、可修改的普通参数。`); continue; }
          if (active && parameters.has(variable.id) && parameters.get(variable.id) !== slot) add(`参数「${variable.name}」不能同时作为两个不同设置的双向来源。`);
          if (active) parameters.set(variable.id, slot);
        }
        if (!validGameRuntimeValue(key, gameRuntimeBindingValue(project, binding))) add(`${playerPreferences[key].name}的初始值超出可用范围。`);
      }
    } else if (component.behavior) {
      const behavior = component.behavior, graph = graphs.find(graph => graph.id === behavior.graphId);
      if (!graph) { add('组件定义已不存在。'); continue; }
      const problem = gameRuntimeComponentGraphProblem(graph);
      if (problem) add(problem);
      if (behavior.sourceId || Object.keys(behavior.eventSources ?? {}).length || Object.values(behavior.inputs).some(input => ['pageInput', 'object', 'component'].includes(input.source))) add('常驻组件不能引用页面来源。');
    }
  }
  return problems;
}

export function addGameRuntimeObject(project: Project, name = '游戏对象', makeId = newId) {
  const resource = project.gameRuntime ??= { version: 1, id: 'game_runtime', name: gameRuntimeResourceName, objects: [] };
  if (resource.objects.length >= 128) throw new Error('常驻对象数量已达上限。');
  const object: GameRuntimeObject = { id: makeId('gameobject'), name, components: [] };
  resource.objects.push(object);
  project.schemaVersion = Math.max(project.schemaVersion, 38) as Project['schemaVersion'];
  return object;
}

export function addGameRuntimeBuiltin(project: Project, objectId: string, type: GameRuntimeBuiltinType, makeId = newId) {
  const object = project.gameRuntime?.objects.find(object => object.id === objectId);
  if (!object) throw new Error('常驻对象已不存在。');
  if (object.components.length >= 32) throw new Error('当前对象的组件数量已达上限。');
  const occupied = new Set(gameRuntimeSlots(project).map(slot => gameRuntimeSlotId(slot.key, slot.characterId)));
  const component: GameRuntimeComponent = { id: makeId('gamecomponent'), builtin: { type, version: 1, fields: {} } };
  if (type === 'characterVolumeList') {
    component.builtin!.entries = [];
    project.schemaVersion = Math.max(project.schemaVersion, 40) as Project['schemaVersion'];
  }
  const characterId = type === 'characterVolume' ? project.characters.find(character => !occupied.has(gameRuntimeSlotId('characterVolume', character.id)))?.id : undefined;
  if (type === 'characterVolume') component.builtin!.characterId = characterId;
  for (const key of gameRuntimeBuiltinFields[type]) if (!occupied.has(gameRuntimeSlotId(key, characterId))) component.builtin!.fields[key] = { source: 'constant', value: preferenceInfo(project, key).initial };
  object.components.push(component);
  return component;
}

export function convertPlayerSettingsToGameRuntime(project: Project, makeId = newId): GameRuntime {
  if (project.gameRuntime) return project.gameRuntime;
  const names = new Set(project.variables.map(variable => variable.name));
  const makeParameter = (key: PlayerPreference, name: string) => {
    const info = preferenceInfo(project, key), base = name;
    for (let index = 2; names.has(name); index++) name = base + ' ' + index;
    names.add(name);
    const id = makeId('parameter');
    project.variables.push({ id, name, type: info.type, initial: info.initial, persistent: true, resetWithSettings: true, parameterSetId: 'parameters_game',
      setting: { visible: info.visible, ...(info.type === 'number' ? { min: info.min, max: info.max, step: info.step, display: info.display, unit: info.unit } : {}), ...(info.options ? { options: [...info.options] } : {}) } });
    return id;
  };
  const byKey = new Map<string, string>();
  const sets = project.parameterSets ??= [];
  if (!sets.some(set => set.id === 'parameters_game')) sets.push({ id: 'parameters_game', name: '游戏设置', kind: 'settings', description: '组件与界面共同使用的普通参数。', defaults: { persistent: true, resetWithSettings: true } });
  for (const [type, name] of [['audioSettings', '声音'], ['windowSettings', '窗口'], ['dialogueSettings', '对白播放']] as const) {
    const object = addGameRuntimeObject(project, name, makeId), component = addGameRuntimeBuiltin(project, object.id, type, makeId);
    for (const key of gameRuntimeBuiltinFields[type]) {
      const parameterId = makeParameter(key, preferenceInfo(project, key).name);
      component.builtin!.fields[key] = { source: 'parameter', parameterId, inheritPlayerValue: true };
      byKey.set(key, parameterId);
    }
  }
  if (project.characters.length) {
    const object = addGameRuntimeObject(project, '角色声音', makeId);
    const component = addGameRuntimeBuiltin(project, object.id, 'characterVolumeList', makeId);
    for (const character of project.characters) {
      const parameterId = makeParameter('characterVolume', character.name + '音量');
      component.builtin!.entries!.push({ id: makeId('volume'), characterId: character.id, binding: { source: 'parameter', parameterId, inheritPlayerValue: true } });
      byKey.set(gameRuntimeSlotId('characterVolume', character.id), parameterId);
    }
  }
  const updateControls = (components: readonly UiComponent[]) => {
    const routedPreferences = new Map<string, Set<PlayerPreference>>();
    const collect = (targetId: string, route: UiControllerSlotSource) => {
      if (route.kind !== 'preference') return;
      const preferences = routedPreferences.get(targetId) ?? new Set<PlayerPreference>();
      preferences.add(route.preference);
      routedPreferences.set(targetId, preferences);
    };
    for (const owner of components) {
      for (const route of owner.controller?.routes ?? []) collect(route.targetId, route);
      for (const behavior of owner.scriptBehaviors ?? []) {
        const definition = project.blueprints.find(graph => graph.id === behavior.graphId)?.componentDefinition;
        for (const [inputId, route] of Object.entries(definition?.routes ?? {})) {
          const input = behavior.inputs[inputId];
          if (input?.source === 'component') collect(input.componentId, route);
        }
      }
    }
    for (const component of components) {
      const sources = routedPreferences.get(component.id), preference = component.preference ?? (sources?.size === 1 ? [...sources][0] : undefined);
      if (component.kind === 'preferenceChoice' && preference) component.selector = { ...component.selector, options: component.selector?.options ?? playerPreferenceOptions(preference, project), optionsSource: 'component' };
      const id = component.preference && byKey.get(gameRuntimeSlotId(component.preference, component.preferenceCharacterId));
      if (id && ['preference', 'preferenceChoice'].includes(component.kind)) { component.parameterId = id; delete component.preference; delete component.preferenceCharacterId; }
      if (component.controller) {
        component.controller.routes = component.controller.routes.map(route => ({ ...convertRoute(route), targetId: route.targetId }));
        if (component.controller.openSlots) component.controller.openSlots = component.controller.openSlots.map(convertRoute);
      }
      for (const control of Object.values(component.propertyControls ?? {})) if (control.preference) {
        const parameterId = byKey.get(gameRuntimeSlotId(control.preference, control.preferenceCharacterId));
        if (parameterId) { control.parameterId = parameterId; delete control.preference; delete control.preferenceCharacterId; }
      }
      const opacity = byKey.get('dialogueOpacity');
      if (component.style?.playerOpacity && opacity && !component.propertyControls?.opacity) {
        (component.propertyControls ??= {}).opacity = { mode: 'follow', stack: { version: 1, type: 'number', base: { kind: 'variable', variableId: opacity }, modifiers: [{ id: makeId('modifier'), kind: 'number', operation: 'multiply', value: component.style.opacity ?? 1 }] } };
        delete component.style.playerOpacity;
      }
    }
  };
  const convertRoute = (route: UiControllerSlotSource): UiControllerSlotSource => {
    const parameterId = route.kind === 'preference' && byKey.get(gameRuntimeSlotId(route.preference, route.characterId));
    return parameterId ? { kind: 'input', parameterId } : route;
  };
  const managedUi = project.extensions?.installed.some(record => record.resources.some(resource => ['page', 'gamePage', 'blueprint'].includes(resource.kind)));
  if (!managedUi) {
    updateControls(project.ui.components);
    for (const page of project.ui.customPages) updateControls(page.components);
    for (const instance of project.ui.instances ?? []) updateControls(instance.components);
    for (const graph of project.blueprints) if (graph.componentDefinition?.routes) {
      graph.componentDefinition.routes = Object.fromEntries(Object.entries(graph.componentDefinition.routes).map(([id, route]) => [id, convertRoute(route)]));
    }
  }
  for (const variable of project.variables) if (!variable.source && variable.resetWithSettings === undefined) variable.resetWithSettings = (variable.parameterSetId ?? 'parameters_story') === 'parameters_game' || project.parameterSets?.some(set => set.id === variable.parameterSetId && set.kind === 'settings') === true;
  return project.gameRuntime!;
}
