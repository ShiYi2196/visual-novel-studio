import { blueprintInputValue } from '../core/blueprint';
import { blueprintExecutionOutputs } from '../core/blueprint-execution-ports';
import type { UiPropertySlot } from '../core/blueprints/lowering';
import type { BlueprintGraph, BlueprintNode, Project, UiAnimationKey, UiComponent } from '../core/model';
import { isUiAnimationProperty, validUiAnimation, type UiAnimationProperty } from '../core/ui-animation';
import { uiAnimationClipProblems, uiAnimationPlayModes, uiPageAnimations, validUiAnimationPlayback, type UiAnimationPlayMode } from '../core/ui-animation-clips';
import { findUiAnimationPreset, uiAnimationPresetPlaybackDuration, uiAnimationPresetSchema } from '../core/ui-animation-presets';
import { uiOffersDisplayState } from '../core/ui-author-state';
import { uiControllerPageInputs } from '../core/ui-controller-page-ports';
import { uiGraphOnPage, uiPageComponents } from '../core/ui-logic';
import { uiPlaybackRowProblem } from '../core/ui-player-capabilities';
import { uiProperties, uiPropertyApplies, uiPropertyDefault, uiPropertyValueProblem } from '../core/ui-properties';
import { uiPropertyControlFor } from '../core/ui-property-control';
import { uiTransformPropertyField } from '../core/ui-transform-properties';

const animationInputs = {
  playUiAnimation: { loops: 1, speed: 1, fromCurrent: false, wait: true },
  stopUiAnimationPlayback: { finish: false },
  playUiAnimationPreset: { duration: -1, speed: 1, wait: true },
  animateUiProperty: { value: 0, duration: .3, wait: true },
  stopUiAnimation: { finish: false },
} as const;

type AnimationOperation = keyof typeof animationInputs;
type AnimationKey = Pick<UiAnimationKey, 'time' | 'value' | 'easing'>;
type AnimationControl = {
  operation: AnimationOperation;
  animationId?: string;
  mode?: UiAnimationPlayMode;
  componentId?: string;
  property?: UiAnimationProperty | 'all';
  easing?: string;
  duration?: number;
  tracks?: { key: string; keys: AnimationKey[] }[];
};

export function isGodotAnimationNode(node: BlueprintNode): node is BlueprintNode & { type: AnimationOperation } {
  return Object.hasOwn(animationInputs, node.type);
}

function fixedInput(graph: BlueprintGraph, node: BlueprintNode, pinId: string, dynamic?: boolean | number) {
  const link = graph.links.find(item => item.toNodeId === node.id && item.toPinId === pinId);
  if (!link) return blueprintInputValue(node, pinId);
  const source = graph.nodes.find(item => item.id === link.fromNodeId);
  return source?.type === 'literal' ? source.properties.value : dynamic;
}

function mayWait(graph: BlueprintGraph, node: BlueprintNode, project?: Project) {
  if (!isGodotAnimationNode(node) || !('wait' in animationInputs[node.type]) || fixedInput(graph, node, 'wait') === false) return false;
  if (node.type === 'playUiAnimation') {
    const clip = project && graph.uiPageId ? uiPageAnimations(project, graph.uiPageId).find(item => item.id === node.properties.animationId) : undefined;
    return !clip || clip.duration > 0 && clip.tracks.length > 0;
  }
  const duration = fixedInput(graph, node, 'duration');
  if (duration === -1 && node.type === 'playUiAnimationPreset' && project) {
    return findUiAnimationPreset(project.ui, String(node.properties.presetId))?.duration !== 0;
  }
  return duration !== 0;
}

export function godotAnimationWaits(graph: BlueprintGraph, project?: Project): boolean {
  const waiting = new Set(graph.nodes.filter(node => mayWait(graph, node, project)).map(node => node.id));
  if (!waiting.size) return false;
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const outputs = new Map<string, Map<string, string>>();
  for (const link of graph.links) {
    const source = nodes.get(link.fromNodeId);
    if (!source?.pins.some(pin => pin.id === link.fromPinId && pin.direction === 'output' && pin.dataType === 'exec')) continue;
    if (waiting.has(link.fromNodeId)) return true;
    const pins = outputs.get(link.fromNodeId) ?? new Map<string, string>();
    pins.set(link.fromPinId, link.toNodeId);
    outputs.set(link.fromNodeId, pins);
  }
  const pending = new Set<string>();
  for (const node of graph.nodes) {
    const pins = outputs.get(node.id);
    if (!pins) continue;
    if (node.type === 'sequence') {
      const steps = blueprintExecutionOutputs(node).filter(pin => pins.has(pin));
      for (const pin of steps.slice(0, -1)) pending.add(pins.get(pin)!);
    }
    if (node.type === 'forLoop' && pins.has('loop_body')) pending.add(pins.get('loop_body')!);
  }
  for (const id of pending) {
    if (waiting.has(id)) return true;
    for (const next of outputs.get(id)?.values() ?? []) pending.add(next);
  }
  return false;
}

export function godotUiAnimation(project: Project, graph: BlueprintGraph, node: BlueprintNode, components: UiComponent[],
  target: UiComponent | undefined, included?: ReadonlySet<string>) {
  const pageId = graph.uiPageId;
  if (!isGodotAnimationNode(node)) throw new Error('无法识别界面动画操作');
  if (!pageId || graph.kind !== 'ui' || graph.componentDefinition || !uiGraphOnPage(project, graph, pageId)) {
    throw new Error('界面动画只能在当前页面和界面方案的事件图中使用');
  }
  const operation = node.type;
  const inputs: Readonly<Record<string, boolean | number>> = animationInputs[operation];
  const values: Record<string, unknown> = {};
  const rows: UiPropertySlot['rows'][number][] = [];
  for (const [pinId, initial] of Object.entries(inputs)) {
    const pin = node.pins.find(item => item.id === pinId && item.direction === 'input');
    const type = typeof initial === 'boolean' ? 'boolean' : 'number';
    if (pin?.dataType !== type) throw new Error('界面动画的输入引脚无效：' + pinId);
    const value = fixedInput(graph, node, pinId, initial);
    if (typeof value !== type || type === 'number' && !Number.isFinite(value)) {
      throw new Error('界面动画的「' + pin.name + '」需要' + (type === 'boolean' ? '开关值' : '有限数值'));
    }
    values[pinId] = value;
    rows.push({ pinId, key: pinId, type, initial });
  }
  const properties: { component: UiComponent; property: UiAnimationProperty }[] = [];
  function result(id: string, options: Omit<AnimationControl, 'operation'>, ...variants: string[]) {
    const key = [operation, id, ...variants].join(':');
    const control: AnimationControl = { operation, ...options };
    const slot: UiPropertySlot = { componentId: id, rows: [{ ...rows[0], key }, ...rows.slice(1)] };
    return { slot, key, control, properties };
  }

  const pageIds = new Set(uiPageComponents(project, pageId).map(component => component.id));
  const byId = new Map(components.map(component => [component.id, component]));
  const display = uiOffersDisplayState(project, components);
  function requireTarget(id: string | undefined) {
    const component = id && byId.get(id);
    if (!component || !pageIds.has(component.id) || included && !included.has(component.id)) {
      throw new Error('请选择本页当前界面方案和布局中的动画目标');
    }
    const rowProblem = uiPlaybackRowProblem(project, components, component);
    if (rowProblem) throw new Error('界面动画' + rowProblem);
    if (component.audioSource) throw new Error('音源没有可动画的外观，请选择显示对象或组件');
    if (component.stageDisplay || component.dialogueIndicator || !display(component)) throw new Error('请选择本页有可动画外观的对象或组件');
    return component;
  }
  function checkProperty(component: UiComponent, property: UiAnimationProperty, keys: AnimationKey[] = []) {
    const label = '「' + (component.name || component.id) + '」的「' + uiProperties[property].name + '」';
    if (!uiPropertyApplies(component, property, project)) throw new Error(label + '不支持动画');
    const control = uiPropertyControlFor(project, component, property)?.control;
    if (control?.mode === 'sync') throw new Error(label + '已与参数双向同步，暂不支持动画');
    if (control || Object.hasOwn(uiControllerPageInputs(component) ?? {}, property)) throw new Error(label + '已有单向关联，暂不支持动画');
    if (component.transformInput && uiTransformPropertyField(property)) throw new Error(label + '由整组变换输入控制，暂不支持动画');
    const problem = uiPropertyValueProblem(project, property, uiPropertyDefault(project, component, property, components));
    if (problem) throw new Error(label + '的设计值无效，' + problem);
    for (const key of keys) {
      const issue = uiPropertyValueProblem(project, property, key.value);
      if (issue) throw new Error(label + '的动画关键帧无效，' + issue);
    }
  }
  function track(component: UiComponent, property: UiAnimationProperty, keys: AnimationKey[]) {
    checkProperty(component, property, keys);
    properties.push({ component, property });
    const frames = keys.map(({ time, value, easing }) => ({ time, value, easing }));
    return { key: property + ':' + component.id, keys: frames.sort((left, right) => left.time - right.time) };
  }

  if (operation === 'playUiAnimation' || operation === 'stopUiAnimationPlayback') {
    const matches = uiPageAnimations(project, pageId).filter(item => item.id === node.properties.animationId);
    if (matches.length > 1) throw new Error('当前页面的界面动画标识重复，无法确定播放片段');
    const [clip] = matches;
    if (!clip) throw new Error('请选择当前页面和界面方案中的有效界面动画');
    const problem = uiAnimationClipProblems(project, clip)[0];
    if (problem) throw new Error('界面动画「' + clip.name + '」' + problem);
    if (operation === 'stopUiAnimationPlayback') {
      for (const item of clip.tracks) checkProperty(requireTarget(item.componentId), item.property, item.keys);
      return result(clip.id, { animationId: clip.id });
    }
    const mode = node.properties.playMode ?? 'forward';
    if (typeof mode !== 'string' || !Object.hasOwn(uiAnimationPlayModes, mode)) throw new Error('界面动画的播放方向请选择正放、倒放或往返');
    if (!validUiAnimationPlayback(mode, values.loops, values.speed, values.fromCurrent)) {
      throw new Error('界面动画的循环次数必须为非负整数，播放速度必须至少为 0.01 倍');
    }
    const tracks = clip.tracks.map(item => track(requireTarget(item.componentId), item.property, item.keys));
    return result(clip.id, { animationId: clip.id, mode: mode as UiAnimationPlayMode, duration: clip.duration, tracks }, mode);
  }

  const component = requireTarget(target?.id);
  const componentId = component.id;
  if (operation === 'playUiAnimationPreset') {
    const presetId = node.properties.presetId;
    const preset = typeof presetId === 'string' && findUiAnimationPreset(project.ui, presetId);
    if (!preset || !uiAnimationPresetSchema.safeParse(preset).success) throw new Error('所选界面动画预设不存在或关键帧曲线无效');
    uiAnimationPresetPlaybackDuration(preset, values.duration, values.speed);
    const tracks = preset.tracks.map(item => track(component, item.property, item.keys));
    return result(componentId, { componentId, duration: preset.duration, tracks }, preset.id);
  }

  const property = node.properties.property ?? (operation === 'stopUiAnimation' ? 'all' : 'opacity');
  if (operation === 'stopUiAnimation' && property === 'all') return result(componentId, { componentId, property }, property);
  if (typeof property !== 'string' || !isUiAnimationProperty(property)) throw new Error('请选择有效的控件动画属性');
  checkProperty(component, property);
  if (operation === 'stopUiAnimation') return result(componentId, { componentId, property }, property);
  const easing = node.properties.easing ?? 'ease';
  const problem = uiPropertyValueProblem(project, property, values.value);
  if (problem) throw new Error(problem);
  if (typeof easing !== 'string' || !validUiAnimation(property, values.value, values.duration, easing)) {
    throw new Error('控件属性动画需要非负时长和有效的缓动方式');
  }
  properties.push({ component, property });
  return result(componentId, { componentId, property, easing }, property, easing);
}
