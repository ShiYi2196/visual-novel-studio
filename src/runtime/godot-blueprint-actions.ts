import { parseActorInstance, parseActorLifetime } from '../core/actor-instance-identity';
import { parseActorMotionSelection } from '../core/actor-motion';
import { parseActorTransitions } from '../core/actor-transitions';
import { blueprintInputValue, blueprintNodeDefaults } from '../core/blueprint';
import { godotStageInputs, validGodotStageValue } from '../core/blueprints/godot-stage-contracts';
import type { IrExpr, IrValue } from '../core/blueprints/ir';
import { resolveShowTarget } from '../core/character-presets';
import { actionSchema, effectiveCharacter, type BlueprintGraph, type BlueprintNode, type Project, type StageAction, type VariableValue, type VisualObject } from '../core/model';
import { nodeAfterOffsets, nodeMoveOffsets } from '../core/move-offsets';
import { portraitPlacement } from '../core/portrait';
import { resolveSavedStageAction } from '../core/saved-stage-action';
import { visualInputFields, type VisualInputValues } from '../core/visual-object';
import { prepareGodotStageAction } from './godot-stage-action';
import { prepareGodotVisual, type GodotStageSources } from './godot-visuals';

type Inputs = Readonly<Record<string, IrValue | undefined>>;
const liveDefaults: Record<string, number | boolean> = { x: 0, y: 0, scale: 1, rotation: 0, layer: 10, zoom: 1, amplitude: 20, duration: 0, wait: true, hideOthers: false };

function parseNodeAction(node: BlueprintNode, data: unknown) {
  const result = actionSchema.safeParse(data);
  if (result.success) return result.data;
  const key = result.error.issues[0]?.path[0];
  const field = node.pins.find(pin => pin.id === key)?.name;
  throw new Error(`「${node.name}」的${field ? `「${field}」` : '演出设置'}无效。`);
}

export function bindStageNodes(graph: BlueprintGraph): BlueprintGraph {
  const chapters = new Set(graph.nodes.filter(node => node.type === 'showChapter').map(node => node.id));
  const missingFocus = (node: BlueprintNode) => node.type === 'showCharacter' && !node.pins.some(pin => pin.id === 'hideOthers');
  if (!chapters.size && !graph.nodes.some(missingFocus)) return graph;
  const expected = blueprintNodeDefaults('showChapter').pins;
  const nodes = graph.nodes.map((node): BlueprintNode => {
    if (missingFocus(node)) {
      const focus = blueprintNodeDefaults('showCharacter').pins.find(pin => pin.id === 'hideOthers')!;
      return { ...node, pins: [...node.pins, focus] };
    }
    if (node.type !== 'showChapter') return node;
    if (node.pins.length !== expected.length || expected.some(declared => !node.pins.some(pin => pin.id === declared.id
      && pin.direction === declared.direction && pin.dataType === declared.dataType && !pin.required))) {
      throw new Error(`「${node.name}」的引脚与章节演出声明不符。`);
    }
    const pins = node.pins.map(pin => pin.dataType === 'exec' ? pin : { ...pin, id: `object_${pin.id}` });
    return { ...node, type: 'savedAction', pins, properties: { ...node.properties, action: JSON.stringify({ kind: 'chapter' }) } };
  });
  const links = graph.links.map(link => chapters.has(link.toNodeId) && link.toPinId !== 'exec_in'
    ? { ...link, toPinId: `object_${link.toPinId}` } : link);
  return { ...graph, nodes, links };
}

export function chapterOverrides(fields: Readonly<Record<string, IrExpr>>, byDataEdge: Record<string, readonly string[]>) {
  const linked: Record<string, IrExpr> = {};
  for (const [key, expression] of Object.entries(fields)) {
    const origin = expression.dataOrigin;
    if (!origin) continue;
    const pinId = key.slice('object_'.length);
    const edge = `${origin.nodeId}:${key}`;
    byDataEdge[`${origin.nodeId}:${pinId}`] = byDataEdge[edge];
    delete byDataEdge[edge];
    linked[key] = { ...expression, dataOrigin: { ...origin, pinId } };
  }
  return linked;
}

function chapterAction(node: BlueprintNode, inputs: Inputs) {
  const fields: Record<string, unknown> = { kind: 'chapter' };
  if (node.properties.layer !== undefined) fields.layer = node.properties.layer;
  for (const pin of node.pins) {
    if (pin.dataType === 'exec') continue;
    const key = `object_${pin.id}`;
    const value = Object.hasOwn(inputs, key) ? inputs[key] : blueprintInputValue(node, pin.id);
    if (value === undefined) throw new Error(`「${node.name}」的「${pin.name}」需要固定值或从剧情传入的公开参数。`);
    if (!validGodotStageValue(pin.dataType === 'asset' ? 'string' : pin.dataType, value)) throw new Error(`「${node.name}」的「${pin.name}」类型不符。`);
    if (value === '' && (pin.dataType === 'asset' || pin.id === 'effect')) continue;
    fields[pin.id] = value;
  }
  return { runtime: [], action: parseNodeAction(node, fields) };
}

function nodeAction(node: BlueprintNode, inputs: Inputs) {
  if (node.type === 'showChapter') return chapterAction(node, inputs);
  const schema = godotStageInputs(node.type);
  if (!schema) throw new Error('找不到对应的舞台节点。');
  const fields: Record<string, unknown> = {}, runtime: string[] = [];
  for (const [key, type] of Object.entries(schema)) {
    const value = inputs[key];
    if (value === undefined) {
      if (!Object.hasOwn(liveDefaults, key)) {
        const name = node.pins.find(pin => pin.id === key)?.name ?? key;
        throw new Error(`「${node.name}」的「${name}」需要固定值或从剧情传入的公开参数。`);
      }
      fields[key] = liveDefaults[key];
      runtime.push(key);
    } else {
      if (!validGodotStageValue(type, value)) throw new Error(`「${node.name}」的输入「${key}」类型不符。`);
      fields[key] = value;
    }
  }
  const properties = node.properties;
  if (node.type === 'camera') return { runtime, action: parseNodeAction(node, { ...fields, kind: 'camera', easing: properties.easing ?? 'ease' }) };
  if (node.type === 'shake') return { runtime, action: parseNodeAction(node, { ...fields, kind: 'shake' }) };
  const common = { ...fields, instanceId: parseActorInstance(fields.instanceId), transition: properties.transition ?? 'dissolve',
    actorMotion: parseActorMotionSelection(properties.actorMotion) };
  if (node.type === 'hideCharacter') return { runtime, action: parseNodeAction(node, { ...common, kind: 'hide' }) };
  return { runtime, action: parseNodeAction(node, { ...common, kind: 'show', lifetime: parseActorLifetime(String(fields.lifetime)),
    presetId: fields.presetId || undefined, framingId: fields.framingId || undefined,
    actorTransitions: parseActorTransitions(properties.actorTransitions), actorExitMotion: parseActorMotionSelection(properties.actorExitMotion),
    moveOffsets: nodeMoveOffsets(node), afterOffsets: nodeAfterOffsets(node) }) };
}

const liveAudioFields = new Set(['clip_duration', 'clip_offset', 'clip_volume', 'clip_fadeIn', 'clip_fadeOut']);

function savedAction(raw: string, inputs: Inputs) {
  const runtime = Object.keys(inputs).filter(key => inputs[key] === undefined);
  if (runtime.some(key => !liveAudioFields.has(key))) throw new Error('时间轴的素材、音量分类与视觉演出参数需要在启动时确定。');
  const initial = { ...inputs, ...Object.fromEntries(runtime.map(key => [key, 0])) };
  const source = JSON.parse(raw);
  const action = source?.kind === 'visual' ? actionSchema.safeParse(source).data : resolveSavedStageAction(raw, initial);
  if (!action) throw new Error('保存的演出与当前动作结构不符。');
  if ('afterBlueprintId' in action && action.afterBlueprintId) throw new Error('请将保存演出的对象事件拆为后续的蓝图调用节点。');
  return { action, runtime };
}

function savedVisualInputs(action: VisualObject, inputs: Inputs) {
  const fields = new Map(visualInputFields(action).map(field => ['object_' + field.key, field] as const));
  const values: VisualInputValues = Object.create(null);
  for (const [pinId, value] of Object.entries(inputs)) {
    const field = fields.get(pinId);
    if (!field) throw new Error(`保存的视觉演出包含无效参数引脚：${pinId}。`);
    if (!validGodotStageValue(field.type === 'asset' ? 'string' : field.type, value)) throw new Error(`保存演出的参数类型不符：${pinId}。`);
    values[field.key] = value as VariableValue;
  }
  return values;
}

function prepareShow(project: Project, action: Extract<StageAction, { kind: 'show' }>, inputs: Inputs, speakerId: string | undefined, sources: GodotStageSources) {
  const target = resolveShowTarget(project, action, speakerId);
  if (!target && !action.characterId && (!speakerId || !effectiveCharacter(project, speakerId)?.expressions.length)) {
    return { action: { kind: 'skip' as const }, speakerId: speakerId ?? '' };
  }
  if (!target) throw new Error('显示角色节点的角色或表情已不存在。');
  const { characterId, expressionId } = target;
  const character = effectiveCharacter(project, characterId)!;
  const preset = !!(action.presetId || action.framingId);
  const framed = !preset && inputs.useDefaultFraming === true;
  const placement = framed ? portraitPlacement(project, characterId, expressionId, target.x, target.y, target.scale) : undefined;
  const step = prepareGodotStageAction(project, placement ? { ...action, ...placement } : action, sources, speakerId);
  if (step.kind !== 'show') throw new Error('显示角色指令类型无效。');
  const inheritedDuration = (['enter', 'expression'] as const).filter(phase => !action.actorTransitions?.[phase] && !character.actorTransitions?.[phase]);
  return { action: { ...step, hideOthers: inputs.hideOthers === true },
    ...(!action.characterId ? { speakerId } : {}), preset, inheritedDuration,
    ...(framed ? { frame: { origin: portraitPlacement(project, characterId, expressionId, 0, 0, 0), unit: portraitPlacement(project, characterId, expressionId, 0, 0, 1) } } : {}) };
}

export function prepareBlueprintAction(project: Project, source: string | BlueprintNode, inputs: Inputs, speakerId: string | undefined, sources: GodotStageSources) {
  const { action, runtime } = typeof source === 'string' ? savedAction(source, inputs) : nodeAction(source, inputs);
  const values = Object.fromEntries(Object.entries(inputs).filter(([, value]) => value !== undefined));
  const binding = { values, runtime };
  switch (action.kind) {
    case 'show': return { ...binding, ...prepareShow(project, action, inputs, speakerId, sources) };
    case 'visual': return { ...binding, action: prepareGodotVisual(project, action, sources, savedVisualInputs(action, inputs)) };
    case 'hide': case 'animate': case 'playActorMotion': case 'camera': case 'shake':
    case 'hideVisual': case 'chapter': case 'audioClip': case 'musicVolume': case 'unlock': case 'pause':
    case 'hideInterface': case 'showInterface':
      return { ...binding, action: prepareGodotStageAction(project, action, sources, speakerId) };
    default: throw new Error(`暂不支持蓝图保存演出「${action.kind}」。`);
  }
}

export type GodotBlueprintAction = ReturnType<typeof prepareBlueprintAction>;
