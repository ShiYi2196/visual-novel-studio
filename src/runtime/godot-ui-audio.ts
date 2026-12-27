import { audioSourceNodeTypes, type AudioSource, type AudioSourceOperation } from '../core/audio-source-schema';
import { blueprintStateVariable } from '../core/blueprint-state';
import { blueprintInputValue, blueprintPin } from '../core/blueprint';
import type { UiPropertySlot } from '../core/blueprints/lowering';
import { disabledGameRuntimeVisualRoots, gameRuntimeAudioSource } from '../core/game-runtime';
import { variableAssetKind, type BlueprintGraph, type BlueprintNode, type Project, type UiComponent } from '../core/model';
import { resolveUiComponentStates } from '../core/ui-component-state';
import { uiAncestors } from '../core/ui-hierarchy';
import { uiPageControllerProjection } from '../core/ui-logic';
import { uiPlaybackLocations, uiPlaybackRowProblem } from '../core/ui-player-capabilities';
import type { GodotUiBindings, GodotUiWarning } from './godot-ui-bindings';
import type { GodotMediaRequest } from './godot-visuals';

export type GodotUiAudioSource = Omit<AudioSource, 'version'> & { active?: boolean };
export type GodotUiAudioControl = { componentId: string; operation: AudioSourceOperation; hud?: true };
export type GodotUiAudioUsage = { assetId: string; includeAllAudio?: boolean; hudComponentId?: string };
export type GodotUiAudioScope = {
  components: readonly UiComponent[];
  requireMedia: GodotMediaRequest;
  warn: GodotUiWarning;
  bindings: (component: UiComponent) => GodotUiBindings | undefined;
};
type AudioNode = BlueprintNode & { type: AudioSourceOperation };

export function isGodotAudioNode(node: BlueprintNode): node is AudioNode {
  return audioSourceNodeTypes.some(type => type === node.type);
}

function audioAssetInput(project: Project, graph: BlueprintGraph, node: AudioNode) {
  const links = graph.links.filter(link => link.toNodeId === node.id && link.toPinId === 'assetId');
  if (!links.length) return { assetId: blueprintInputValue(node, 'assetId'), dynamic: false };
  const source = graph.nodes.find(item => item.id === links[0].fromNodeId);
  const sourcePin = source?.pins.find(pin => pin.id === 'value' && pin.direction === 'output');
  if (links.length !== 1 || !source || links[0].fromPinId !== 'value' || sourcePin?.dataType !== 'asset') {
    throw new Error('播放音频需要固定音频素材或音频素材变量');
  }
  if (source.type === 'literal') {
    if (source.properties.assetKind && source.properties.assetKind !== 'audio') throw new Error('播放音频需要音频素材');
    return { assetId: blueprintInputValue(source, 'value'), dynamic: false };
  }
  if (source.type === 'getVariable') {
    const variable = blueprintStateVariable(project, graph, source);
    if (variable?.type === 'asset' && variableAssetKind(variable) === 'audio') return { assetId: '', dynamic: true };
  }
  throw new Error('播放音频只支持固定音频素材或音频类型的素材变量');
}

export function godotUiAudioCommand(project: Project, graph: BlueprintGraph, node: AudioNode, components: UiComponent[],
  target: UiComponent | undefined, supportsMedia: boolean) {
  if (!supportsMedia) throw new Error('音源操作仅支持' + uiPlaybackLocations);
  const wired = (pin: string) => graph.links.some(link => link.toNodeId === node.id && link.toPinId === pin);
  if (!target && wired('componentId')) throw new Error('音源引用无效或使用了动态目标，请选择本页的独立音源或手动选择常驻画布的音源');
  const hudId = project.gameRuntime?.pageId;
  const hud = !target && hudId && hudId !== graph.uiPageId ? gameRuntimeAudioSource(project, blueprintInputValue(node, 'componentId')) : undefined;
  if (hudId && hud) {
    components = uiPageControllerProjection(project, hudId).components;
    target = components.find(component => component.id === hud.id);
  }
  if (!target?.audioSource) throw new Error('音频操作只能选择本页或常驻画布的音源组件');
  if (target.audioSource.background && !hud && graph.uiPageId !== hudId) throw new Error('默认背景音源只能放在常驻画布中');
  const problem = uiPlaybackRowProblem(project, components, target);
  if (problem) throw new Error('音源' + problem);
  const operation = node.type;
  const pinId = operation === 'playAudio' ? 'restart' : operation === 'pauseAudio' ? 'paused' : 'stop';
  if (operation !== 'stopAudio' && !wired(pinId) && typeof blueprintInputValue(node, pinId) !== 'boolean') {
    throw new Error('音频操作需要有效的开关值');
  }
  const key = operation + ':' + target.id;
  const control: GodotUiAudioControl = { componentId: target.id, operation, ...(hud && { hud: true as const }) };
  const rows: UiPropertySlot['rows'][number][] = [{ pinId, key, type: 'boolean', initial: operation !== 'playAudio' }];
  const properties: BlueprintNode['properties'] = { ...node.properties, componentId: target.id };
  let pins = node.pins;
  let assetId = '';
  let includeAllAudio = false;
  if (operation === 'playAudio') {
    const input = audioAssetInput(project, graph, node);
    if (typeof input.assetId !== 'string') throw new Error('播放音频需要有效的音频素材标识');
    if (!input.dynamic && !input.assetId && !target.audioSource.assetId) throw new Error('音源尚未选择素材，请在播放节点或组件中指定音频素材');
    if (input.assetId && !project.assets.some(asset => asset.id === input.assetId && asset.kind === 'audio')) throw new Error('音频素材「' + input.assetId + '」不存在或类型不符');
    assetId = input.assetId;
    includeAllAudio = input.dynamic;
    properties.assetId = assetId;
    pins = pins.map(pin => pin.id === 'assetId' ? { ...pin, dataType: input.dynamic ? 'asset' as const : 'string' as const } : pin);
    rows.push({ pinId: 'assetId', key: 'assetId', type: input.dynamic ? 'asset' : 'string', initial: '' });
  } else if (operation === 'stopAudio') {
    properties.stop = true;
    pins = [...pins, blueprintPin('stop', '停止', 'input', 'boolean', true)];
  }
  const slot: UiPropertySlot = { componentId: target.id, rows };
  const rewritten: BlueprintNode = { ...node, type: 'setUiProperty', properties, pins };
  const usage: GodotUiAudioUsage = { assetId, ...(includeAllAudio && { includeAllAudio: true }),
    hudComponentId: hud || hudId === graph.uiPageId ? target.id : undefined };
  return { key, control, slot, rewritten, usage };
}

export function godotUiAudioSources(project: Project, pageId: string, scope: GodotUiAudioScope,
  controls?: Record<string, GodotUiAudioControl>, included?: ReadonlySet<string>) {
  const { components, requireMedia, warn } = scope;
  const sources = components.filter(component => component.audioSource && (!included || included.has(component.id)));
  if (!sources.length) return;
  const hud = pageId === project.gameRuntime?.pageId;
  const disabled = hud && disabledGameRuntimeVisualRoots(project);
  const controlled = new Set(Object.values(controls ?? {}).filter(control => !control.hud).map(control => control.componentId));
  const sourceBindings = new Map(sources.map(component => [component.id, scope.bindings(component)]));
  const dynamic = new Set<string>();
  const states = resolveUiComponentStates(components, { active: component => {
    if (disabled && disabled.has(component.id)) return false;
    if (included && !included.has(component.id)) return component.active;
    const active = (component.audioSource ? sourceBindings.get(component.id) : scope.bindings(component))?.active;
    if (active) dynamic.add(component.id);
    return active ? active.initial === true : component.active;
  } });
  const result = new Map<string, GodotUiAudioSource>();
  for (const component of sources) {
    const { version, ...source } = component.audioSource!;
    if (!source.assetId && !hud && !controlled.has(component.id)) continue;
    const problem = uiPlaybackRowProblem(project, components, component);
    if (problem) { warn(component, '的音源' + problem); continue; }
    if (source.background && !hud) { warn(component, '的背景音源只能放在常驻画布中'); continue; }
    const chain = [component, ...uiAncestors(components, component.id)];
    if (chain.some(item => item.propertyControls?.active || dynamic.has(item.id))) {
      warn(component, '的音源暂不支持动态启用，使用初始启用状态');
    }
    if (source.assetId) requireMedia(source.assetId, 'audio');
    const active = states.get(component.id)?.active === true;
    result.set(component.id, { ...source, ...(!active && { active: false }) });
  }
  if (result.size) return Object.fromEntries(result);
}
