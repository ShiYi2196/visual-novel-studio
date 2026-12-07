import { createHash } from 'node:crypto';
import { behaviorScriptPins, compileBehaviorScript } from '../../src/core/behavior-script';
import type { UiScriptBehavior } from '../../src/core/behavior-script-schema';
import { buildExtension, type ExtensionMetadata, type ExtensionSelection } from '../../src/core/extension-authoring';
import { packageContents, type ExtensionSource } from '../../src/core/extension-package';
import { extensionManifestSchema } from '../../src/core/extension-state';
import { createProject, type BlueprintGraph, type Project, type UiComponent, type UiPrefab } from '../../src/core/model';
import { pageAndBindingFormat } from '../../src/core/project-format';
import { uiBehaviorDefinitionProblem } from '../../src/core/ui-behavior-definition';
import { dialogueDisplayDefinition } from '../../src/core/ui-dialogue-display';
import { buildManagedUiList } from '../../src/core/ui-managed-list-build';
import { systemPrefabParts, systemPrefabSourceId, systemUiPrefabs, systemUiPrefabSource, type SystemPrefabPart } from '../../src/core/ui-system-prefabs';
import { officialBasePackageVersion } from '../../src/core/official-base-contract';
import { convertPlayerSettingsToGameRuntime } from '../../src/core/game-runtime';

export const officialBasePackageMetadata: ExtensionMetadata = {
  id: 'studio.base', name: '内置', version: officialBasePackageVersion, author: '叙事工坊',
  license: '可在作品中使用、修改和再分发；请保留内置资源来源及版本。',
  description: '可复制编辑的基础组件与完整对象预制体，无外部素材。包含对白、确认框、按钮、快捷菜单、设置、画廊、音乐与角色音量列表。渲染、输入、存档及名单数据填充仍由引擎提供。',
};

export const officialBaseComponentIds = {
  dialogue: 'studio_dialogue_display', confirmation: 'studio_confirmation_controls',
  title: 'studio_project_title', tooltip: 'studio_hover_hint', stage: 'studio_stage_display',
  counter: 'studio_click_counter', countdown: 'studio_countdown',
} as const;

export const officialBaseStandalonePrefabIds = {
  voice: 'studio_base_voice_list', gallery: 'studio_base_gallery_list', music: 'studio_base_music_list',
  counter: 'studio_base_counter_button', countdown: 'studio_base_countdown_label',
} as const;

function scriptDefinition(id: string, name: string, description: string, source: string, definition: NonNullable<BlueprintGraph['componentDefinition']>, labels: Record<string, string>): BlueprintGraph {
  const program = compileBehaviorScript(source, { version: 2 });
  const graph: BlueprintGraph = { id, name, description, kind: 'function', nodes: [], links: [],
    script: { language: 'vns-ts', version: 2, source }, ...behaviorScriptPins(program), componentDefinition: definition };
  for (const pin of graph.exposedInputs) {
    pin.name = labels[pin.id] ?? pin.name;
    if (pin.dataType === 'component') { pin.required = true; delete pin.defaultValue; }
    else if (definition.version === 2 && definition.fields?.[pin.id]?.defaultValue !== undefined) {
      const value = definition.fields[pin.id].defaultValue;
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') pin.defaultValue = value;
    }
  }
  return graph;
}

function definitions(project: Project): BlueprintGraph[] {
  const routes = [dialogueDisplayDefinition(project)];
  const counter = scriptDefinition(officialBaseComponentIds.counter, '点击计数', '每次显示从初始值开始；点击增加计数、更新文字，并发送 studio.counter.changed 消息。', [
    'function initialize(initial: number, step: number, target: component): void {',
    '  setState("count", initial);',
    '  setText(target, String(initial));',
    '}',
    'function increment(initial: number, step: number, target: component): void {',
    '  let next = getStateNumber("count") + step;',
    '  setState("count", next);',
    '  setText(target, String(next));',
    '  emitMessage("studio.counter.changed", next);',
    '}',
  ].join('\n'), {
    version: 2,
    fields: {
      initial: { type: 'number', defaultValue: 0, description: '显示时使用的初始计数。', width: 'half' },
      step: { type: 'number', defaultValue: 1, description: '每次点击增加的数量，可为负数。', width: 'half' },
      target: { type: 'component', targetKind: 'text', description: '显示当前计数的文字组件。' },
    },
    events: [{ id: 'on_show', event: 'show', scriptFunction: 'initialize' }, { id: 'on_click', event: 'click', scriptFunction: 'increment' }],
    state: [{ id: 'count', name: '当前计数', type: 'number', initial: 0 }],
    messages: [{ name: 'studio.counter.changed', payloadType: 'number', description: '一次点击完成后发送新的计数。' }],
    capabilities: { objects: [{ fieldId: 'target', access: 'write' }], emits: ['studio.counter.changed'] },
  }, { initial: '初始值', step: '每次增加', target: '计数文字' });
  const countdown = scriptDefinition(officialBaseComponentIds.countdown, '倒计时', '每次显示重新开始，每秒减少一次；归零时只发送一次 studio.countdown.finished 消息。', [
    'function initialize(seconds: number, target: component): void {',
    '  let remaining = max(1, ceil(seconds));',
    '  setState("remaining", remaining);',
    '  setText(target, String(remaining));',
    '}',
    'function tick(seconds: number, target: component): void {',
    '  let previous = getStateNumber("remaining");',
    '  if (previous > 0) {',
    '    let remaining = max(0, previous - 1);',
    '    setState("remaining", remaining);',
    '    setText(target, String(remaining));',
    '    if (remaining === 0) { emitMessage("studio.countdown.finished", remaining); }',
    '  }',
    '}',
  ].join('\n'), {
    version: 2,
    fields: {
      seconds: { type: 'number', defaultValue: 5, min: 1, max: 86400, step: 1, description: '倒计时总秒数，小数向上取整。' },
      target: { type: 'component', targetKind: 'text', description: '显示剩余秒数的文字组件。' },
    },
    events: [{ id: 'on_show', event: 'show', scriptFunction: 'initialize' }, { id: 'every_second', event: 'timer', intervalSeconds: 1, scriptFunction: 'tick' }],
    state: [{ id: 'remaining', name: '剩余秒数', type: 'number', initial: 0 }],
    messages: [{ name: 'studio.countdown.finished', payloadType: 'number', description: '倒数第一次归零时发送。' }],
    capabilities: { objects: [{ fieldId: 'target', access: 'write' }], emits: ['studio.countdown.finished'] },
  }, { seconds: '秒数', target: '倒计时文字' });
  return [...routes, counter, countdown];
}

function mount(id: string, graphId: string, targets: Record<string, string>): UiScriptBehavior {
  return { id, graphId, version: 2, definition: true, event: 'show',
    inputs: Object.fromEntries(Object.entries(targets).map(([key, componentId]) => [key, { source: 'component', componentId }])) };
}

function prefab(id: string, name: string, components: UiComponent[]): UiPrefab {
  return { version: 1, revision: 1, id, name, rootId: components[0].id, components, graphs: [], animations: [], bindings: [], exposed: [] };
}

function root(id: string, name: string, width: number, height: number): UiComponent {
  return { id, name, kind: 'panel', page: 'custom', objectRoot: true, text: '', x: .1, y: .1, width, height };
}

function member(owner: UiComponent, suffix: string, kind: UiComponent['kind'], fields: Partial<UiComponent>): UiComponent {
  return { id: `${owner.id}_${suffix}`, kind, page: owner.page, objectId: owner.id, name: '', text: '', x: 0, y: 0, width: 1, height: 1, ...fields };
}

function managedListPrefab(project: Project, kind: 'gallery' | 'music' | 'voice'): UiPrefab {
  const names = { gallery: '画廊列表', music: '音乐列表', voice: '角色音量列表' };
  const id = officialBaseStandalonePrefabIds[kind], owner = root(`${id}_root`, names[kind], .8, .76);
  let serial = 0;
  const components = [owner, ...buildManagedUiList(project, owner, kind, [], { makeId: () => `${id}_part_${++serial}` })];
  return prefab(id, names[kind], components);
}

function counterPrefab(): UiPrefab {
  const id = officialBaseStandalonePrefabIds.counter, owner = root(`${id}_root`, '计数按钮', .22, .1);
  const background = member(owner, 'image', 'image', { name: '图像', imageMode: 'color', style: { background: '#1b8a78', hoverBackground: '#249b89', pressedBackground: '#174f49', radius: 6 } });
  const label = member(owner, 'label', 'text', { name: '计数文字', text: '0', style: { fontSize: 28, textColor: '#ffffff', align: 'center', textBox: 'caption' } });
  const button = member(owner, 'click', 'button', { name: '点击交互', skin: { hideText: true }, style: { background: '#00000000', hoverBackground: '#00000000', pressedBackground: '#00000000', borderWidth: 0 } });
  const behavior = mount(`${id}_behavior`, officialBaseComponentIds.counter, { target: label.id });
  behavior.inputs.initial = { source: 'constant', value: 0 };
  behavior.inputs.step = { source: 'constant', value: 1 };
  behavior.eventSources = { on_click: button.id };
  owner.scriptBehaviors = [behavior];
  return prefab(id, '计数按钮', [owner, background, label, button]);
}

function countdownPrefab(): UiPrefab {
  const id = officialBaseStandalonePrefabIds.countdown, owner = root(`${id}_root`, '倒计时文字', .2, .1);
  const label = member(owner, 'label', 'text', { name: '剩余秒数', text: '5', style: { fontSize: 32, textColor: '#ffffff', align: 'center', textBox: 'caption' } });
  const behavior = mount(`${id}_behavior`, officialBaseComponentIds.countdown, { target: label.id });
  behavior.inputs.seconds = { source: 'constant', value: 5 };
  owner.scriptBehaviors = [behavior];
  return prefab(id, '倒计时文字', [owner, label]);
}

export function createOfficialBaseAuthoring(): { project: Project; selection: ExtensionSelection } {
  const project = createProject(officialBasePackageMetadata.name);
  project.id = 'studio_base_authoring';
  let parameterSerial = 0;
  convertPlayerSettingsToGameRuntime(project, prefix => `studio_base_${prefix}_${++parameterSerial}`);
  project.blueprints = definitions(project);
  const parts = new Map<SystemPrefabPart, string>();
  for (const item of systemUiPrefabs) for (const part of systemPrefabParts(item.id)) {
    if (!parts.has(part)) parts.set(part, item.page ? `ui:${item.page}` : 'official_base_preview');
  }
  project.ui.prefabs = [...parts].map(([part, pageId]) => systemUiPrefabSource(project, part, pageId));
  project.ui.prefabs.push(...(['gallery', 'music', 'voice'] as const).map(kind => managedListPrefab(project, kind)), counterPrefab(), countdownPrefab());
  const navigation = project.ui.prefabs.find(item => item.id === systemPrefabSourceId('navigationButton'))!;
  const label = navigation.components.find(component => component.kind === 'text')!;
  const button = navigation.components.find(component => component.kind === 'button')!;
  navigation.exposed = [{ id: 'studio_navigation_label', name: '按钮文字', componentId: label.id, path: 'text' },
    { id: 'studio_navigation_action', name: '点击操作', componentId: button.id, path: 'action' }];
  project.schemaVersion = pageAndBindingFormat(project);
  return { project, selection: { pages: [], blueprints: [], components: project.blueprints.map(graph => graph.id), prefabs: project.ui.prefabs.map(source => source.id) } };
}

export function buildOfficialBasePackage(): ExtensionSource {
  const { project, selection } = createOfficialBaseAuthoring();
  for (const graph of project.blueprints) {
    const problem = uiBehaviorDefinitionProblem(graph);
    if (problem) throw new Error(`官方组件“${graph.name}”：${problem}`);
  }
  const result = buildExtension(project, selection, officialBasePackageMetadata, {});
  if (result.problems.length || !result.project || !result.manifest) throw new Error(result.problems.join('\n') || '官方基础包缺少有效内容。');
  if (result.project.assets.length || result.files?.length) throw new Error('官方基础包不应依赖外部素材。');
  const projectText = JSON.stringify(result.project, null, 2) + '\n';
  const source: ExtensionSource = { project: result.project, manifest: extensionManifestSchema.parse({ ...result.manifest,
    project: createHash('sha256').update(projectText).digest('hex') }) };
  const contents = packageContents(source);
  if (contents.problems.length) throw new Error(contents.problems.join('\n'));
  return source;
}
