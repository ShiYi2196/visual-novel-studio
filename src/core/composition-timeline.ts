import { cloneData } from "./project-mutation";
import { actionSchema, makeId, type BlueprintGraph, type BlueprintNode, type Project, type VariableValue, type VisualObject, type VisualVariableMode } from './model';
import { rawSavedBlueprintAction } from './blueprint-authoring';
import { arrangePerformanceTimeline, performanceTimeline, timelineNodeActions, type TimelineClip } from './performance-timeline';
import { defaultParticleEmissionRect, editedParticleNumber, particleEmissionRect, particleNumberSettings, particleNumberSpecs, particleNumberValid, particleRegionKeys, particleSource, particleVariableBlockReason, type ParticleEmissionRect, type ParticleRegionAxis } from './particle-authoring';
import { assertParticleFieldValue, assertTimelineParticleDefault } from './particle-variable-values';
import { renewVisualIdentities, visualInstancePath } from './visual-selection';
import { visualAtPath, visualValue } from './visual-parameters';
import { visualEffectVariableBlockReason } from './visual-effect-variables';
import { convertLegacyVisualCurve, retimeVisualObject, retireVisualPoseField, setVisualPropertiesAt, setVisualVariableMode, toggleVisualKeyframe, updateVisualNodeObject, visualFrameValue, visualInputFields, visualInputPoseKey, visualPropertyAnimated, visualTransformNames, visualTransformProperties, visualVariableModeAtPath, type VisualClipPatch, type VisualCurveProperty, type VisualTransformProperty } from './visual-object';
import { visualEffectValueCurveForField } from './visual-effect-variables';

export interface CompositionObjectView {
  node: BlueprintNode;
  root: VisualObject;
  object: VisualObject;
  action: VisualObject;
  path: number[];
  at: number;
  until: number;
  scale: number;
  parentScale: number;
  trail: { instanceId: string; name: string }[];
}

/** Authored identities and resolved clocks stay separate throughout composition editing. */
function compositionSource(project: Project, graph: BlueprintGraph, nodeId: string, knownClip?: TimelineClip) {
  const node = graph.nodes.find(item => item.id === nodeId), root = node && rawSavedBlueprintAction(node);
  if (!node || root?.kind !== 'visual') throw new Error('找不到组合片段。');
  const clip = knownClip?.nodeId === nodeId ? knownClip : performanceTimeline(project, graph).clips.find(item => item.nodeId === nodeId);
  const scales = new Map<string, number>();
  const action = timelineNodeActions(project, graph, node, scales).find(item => item.kind === 'visual');
  if (!clip || action?.kind !== 'visual') throw new Error('无法读取组合时间轴。');
  return { node, root, action, scales, at: clip.at };
}

function objectView(source: ReturnType<typeof compositionSource>, instanceId: string): CompositionObjectView {
  const path = visualInstancePath(source.root, instanceId);
  if (!path) throw new Error('对象已移除或实例标识重复。');
  let object = source.root, action = source.action, at = source.at, until = at + action.duration, parentScale = 1;
  const trail = [{ instanceId: object.instanceId, name: object.name }];
  for (const index of path) {
    parentScale = source.scales.get(object.instanceId) ?? 1;
    object = object.children![index]; action = action.children![index];
    at += action.startAt ?? 0; until = Math.min(until, at + action.duration);
    trail.push({ instanceId: object.instanceId, name: object.name });
  }
  const scale = source.scales.get(instanceId) ?? 1;
  if (!(scale > 0) || !(parentScale > 0)) throw new Error('无法确定组合的时间比例。');
  return { node: source.node, root: source.root, object, action, path, at, until, scale, parentScale, trail };
}

export function compositionObject(project: Project, graph: BlueprintGraph, nodeId: string, instanceId: string, knownClip?: TimelineClip) {
  return objectView(compositionSource(project, graph, nodeId, knownClip), instanceId);
}

export function insideCompositionResource(view: CompositionObjectView) {
  let owner = view.root;
  for (const index of view.path) {
    if (owner.compositionId) return true;
    owner = owner.children![index];
  }
  return false;
}

export function compositionTimeline(project: Project, graph: BlueprintGraph, nodeId: string, groupId: string, knownClip?: TimelineClip) {
  const source = compositionSource(project, graph, nodeId, knownClip), group = objectView(source, groupId);
  if (group.object.content !== 'group') throw new Error('当前对象不是组合。');
  // Equal layers follow painting order: the last sibling is in front.
  const children = (group.object.children ?? []).map(child => objectView(source, child.instanceId))
    .sort((a, b) => b.action.layer - a.action.layer || b.path.at(-1)! - a.path.at(-1)!);
  return { group, children };
}

export function compositionBindingResolver(graph: BlueprintGraph, view: CompositionObjectView) {
  type Path = (string | number)[];
  const fields = new Map(visualInputFields(view.root).map(field => [JSON.stringify(field.path), field]));
  const forwarded = new Map<string, Path>();
  const visit = (object: VisualObject, prefix: Path) => {
    for (const parameter of object.parameters ?? []) for (const target of parameter.targets) {
      const relative = visualInstancePath(object, target.instanceId);
      if (relative) forwarded.set(JSON.stringify([...prefix, ...relative.flatMap(index => ['children', index]), ...target.path]), [...prefix, 'parameterValues', parameter.id]);
    }
    object.children?.forEach((child, index) => visit(child, [...prefix, 'children', index]));
  };
  visit(view.root, []);
  return (tail: Path, objectPath = view.path) => {
    const prefix = objectPath.flatMap(index => ['children', index]);
    const original = JSON.stringify([...prefix, ...tail]), seen = new Set<string>();
    let key = original;
    let publicPath: Path | undefined;
    while (forwarded.has(key) && !seen.has(key)) {
      seen.add(key);
      publicPath = forwarded.get(key)!;
      key = JSON.stringify(publicPath);
    }
    const field = fields.get(key), pinId = field && 'object_' + field.key;
    const link = pinId ? graph.links.find(item => item.toNodeId === view.node.id && item.toPinId === pinId) : undefined;
    const reader = link && graph.nodes.find(item => item.id === link.fromNodeId);
    const input = reader?.type === 'getInput' ? graph.exposedInputs.find(item => item.id === reader.properties.inputId) : undefined;
    const computed = !!link && !input;
    const storedValue = computed || !field || !pinId ? undefined : input?.defaultValue ?? view.node.properties[pinId] ?? field.value;
    return { pinId, input, computed, storedValue, publicPath: original === key ? undefined : publicPath, publicName: field?.name, reader, link };
  };
}

export function compositionFieldBinding(graph: BlueprintGraph, view: CompositionObjectView, tail: (string | number)[]) {
  return compositionBindingResolver(graph, view)(tail);
}

function poseBindings(graph: BlueprintGraph, view: CompositionObjectView) {
  const bindings = new Map<VisualTransformProperty, ReturnType<typeof compositionFieldBinding>>();
  if (view.object.variableFields?.some(field => field.startsWith('pose_'))) {
    const resolve = compositionBindingResolver(graph, view);
    for (const key of visualTransformProperties) if (view.object.variableFields.includes('pose_' + key)) bindings.set(key, resolve(['keyframes', 0, key]));
  }
  return bindings;
}

function preparePoseAnimation(bindings: ReturnType<typeof poseBindings>, view: CompositionObjectView, object: VisualObject, key: VisualCurveProperty) {
  if (!Object.hasOwn(visualTransformNames, key)) return;
  const pose = key as VisualTransformProperty, binding = bindings.get(pose);
  const mode = visualVariableModeAtPath(object, ['keyframes', 0, pose]);
  if ((binding?.link || binding?.publicPath) && !mode) throw new Error(`${visualTransformNames[pose]}由变量或蓝图连线控制，请选择叠加或固定模式，或解除关联。`);
  if (binding && !mode) retireVisualPoseField(object, pose, visualFrameValue(view.action.keyframes[0], pose));
}

export function compositionParticleSourceImpact(graph: BlueprintGraph, view: CompositionObjectView, next: VisualObject): { blocked?: string; warning?: string } {
  if (view.object.content !== 'particles') return {};
  const changingSource = particleSource(view.object) !== particleSource(next);
  const newlyDriven = (key: string) => !particleVariableBlockReason(view.object, key) && particleVariableBlockReason(next, key);
  if (!changingSource && !['color', 'particleSize', 'particleEndSize', 'particleSpeed', 'glyphMotionScale'].some(newlyDriven)) return {};
  const keep = new Set(visualInputFields(next).map(field => field.key)), resolve = compositionBindingResolver(graph, view);
  const bound: string[] = [], overrides: string[] = [];
  for (const field of visualInputFields(view.object)) {
    const hidden = !keep.has(field.key);
    if (!hidden && !newlyDriven(field.key)) continue;
    const binding = resolve(field.path);
    if (binding.link || binding.publicPath) bound.push(`${field.name}（${binding.input ? '时间轴变量' : binding.computed ? '蓝图连线' : '组合变量'}）`);
    else if (hidden && binding.pinId && Object.hasOwn(view.node.properties, binding.pinId)) overrides.push(field.name);
  }
  if (bound.length) return { blocked: `${changingSource ? '切换来源' : '启用寿命曲线'}前，请先解除关联：${bound.join('、')}。` };
  if (overrides.length) return { warning: `切换后将清除「${overrides.join('、')}」的片段覆盖，可撤销。` };
  return {};
}

function mergeEffectEdits(authored: object, resolved: object, next: object, sourceClock: object, defaults?: Record<string, object>) {
  const target = authored as Record<string, unknown>, before = resolved as Record<string, unknown>;
  const after = next as Record<string, unknown>, normalized = sourceClock as Record<string, unknown>;
  const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
    const stored = target[key], previous = before[key], value = after[key], restored = normalized[key];
    if (value === undefined) delete target[key];
    else if (isRecord(previous) && isRecord(value) && isRecord(restored)) {
      const result = isRecord(stored) ? stored : { ...defaults?.[key] };
      mergeEffectEdits(result, previous, value, restored);
      if (isRecord(stored) || Object.keys(result).length) target[key] = result;
    }
    else target[key] = restored;
  }
}

const scalarEffectGroups = new Set(['textClip', 'textMotion', 'visualTransitions', 'dissolve', 'ripple', 'maskAssetId']);

function preserveEffectBindings(graph: BlueprintGraph, view: CompositionObjectView, next: VisualObject, normalized: VisualObject) {
  const writes: { path: (string | number)[]; value: VariableValue }[] = [];
  const curvesChanged = JSON.stringify(next.curves) !== JSON.stringify(view.action.curves);
  const changed = [...scalarEffectGroups].filter(group => JSON.stringify(next[group as keyof VisualObject]) !== JSON.stringify(view.action[group as keyof VisualObject]));
  if (!changed.length && !curvesChanged) return { normalized, writes };
  const fields = visualInputFields(view.object).filter(field => changed.includes(String(field.path[0])) || curvesChanged && (field.path[0] === 'ripple' || field.path[0] === 'dissolve'));
  if (!fields.length) return { normalized, writes };
  const resolve = compositionBindingResolver(graph, view);
  let available: Set<string> | undefined, preserved = normalized;
  for (const field of fields) {
    const binding = resolve(field.path);
    if (!binding.pinId || !(binding.link || binding.publicPath || Object.hasOwn(view.node.properties, binding.pinId))) continue;
    if ((field.path[0] === 'dissolve' || field.path[0] === 'ripple') && visualEffectVariableBlockReason(next, field.key) && !visualVariableModeAtPath(view.object, field.path)) throw new Error(`「${field.name}」已由变量或蓝图控制，不能同时启用独立曲线。`);
    const value = visualValue(next, field.path), previous = visualValue(view.action, field.path);
    if (value === previous && field.path[0] !== 'textMotion') continue;
    available ??= new Set(visualInputFields(next).map(item => item.key));
    if (!available.has(field.key) || value === undefined && previous !== undefined && field.key !== 'maskAssetId') throw new Error(`请先解除「${field.name}」的关联，再移除此设置。`);
    if (value === previous) continue;
    if (binding.computed) throw new Error(`「${field.name}」由蓝图计算，请在蓝图中修改。`);
    const storageValue = visualValue(normalized, field.path) ?? (field.key === 'maskAssetId' ? '' : undefined);
    if (typeof storageValue !== 'string' && typeof storageValue !== 'number' && typeof storageValue !== 'boolean') throw new Error(`「${field.name}」的值无效。`);
    writes.push({ path: field.path, value: storageValue });
    if (preserved === normalized) preserved = cloneData(normalized);
    const property = field.path.at(-1)!, container = visualValue(preserved, field.path.slice(0, -1)) as Record<string | number, unknown>;
    const authored = visualValue(view.object, field.path);
    if (authored === undefined) delete container[property]; else container[property] = authored;
  }
  return { normalized: preserved, writes };
}

function mergeSourceEffect(object: VisualObject, resolved: VisualObject, next: VisualObject, normalized: VisualObject, key: keyof VisualObject) {
  const stored = object[key], before = resolved[key], after = next[key], source = normalized[key];
  if (stored && before && after && source && typeof stored === 'object' && typeof before === 'object' && typeof after === 'object' && typeof source === 'object') mergeEffectEdits(stored, before, after, source, key === 'particles' ? { rect: defaultParticleEmissionRect } : undefined);
  else (object as unknown as Record<string, unknown>)[key] = source;
}

/** Effect editors display the resolved clock; write only changed properties to the source clock. */
export function editCompositionEffects(project: Project, graph: BlueprintGraph, nodeId: string, instanceId: string, next: VisualObject) {
  const view = compositionObject(project, graph, nodeId, instanceId), object = cloneData(view.object);
  const bindings = poseBindings(graph, view);
  const posesChanged = bindings.size > 0 && JSON.stringify(next.keyframes) !== JSON.stringify(view.action.keyframes);
  for (const [key] of bindings) {
    const curveChanged = JSON.stringify(next.curves?.[key]) !== JSON.stringify(view.action.curves?.[key]);
    const base = visualFrameValue(view.action.keyframes[0], key);
    if (curveChanged || posesChanged && next.keyframes.some(frame => visualFrameValue(frame, key) !== base)) preparePoseAnimation(bindings, view, object, key);
  }
  if (object.content === 'particles') {
    const impact = compositionParticleSourceImpact(graph, view, next);
    if (impact.blocked) throw new Error(impact.blocked);
    const resolve = compositionBindingResolver(graph, view);
    for (const field of visualInputFields(view.object)) {
      const { path } = field;
      if (!['text', 'color', 'glyphAssetId'].includes(field.key) && !particleNumberSettings(path)) continue;
      if (visualValue(view.action, path) !== visualValue(next, path) && resolve(path).computed) throw new Error('此属性由蓝图计算，请在组件连线中修改。');
    }
  }
  const { normalized, writes } = preserveEffectBindings(graph, view, next, view.scale === 1 ? next : retimeVisualObject(next, next.duration / view.scale));
  for (const key of Object.keys(next) as (keyof VisualObject)[]) {
    if (JSON.stringify(next[key]) === JSON.stringify(view.action[key])) continue;
    if (key === 'glyphParticles' || key === 'particles' || scalarEffectGroups.has(key)) {
      mergeSourceEffect(object, view.action, next, normalized, key);
    } else (object as unknown as Record<string, unknown>)[key] = normalized[key];
  }
  if (posesChanged) {
    object.keyframes = cloneData(object.keyframes);
    for (const [key] of bindings) if (object.variableFields?.includes('pose_' + key)) for (const [index, frame] of object.keyframes.entries()) {
      const original = view.object.keyframes[0][key];
      const mode = visualVariableModeAtPath(view.object, ['keyframes', 0, key]);
      const oldFrame = view.object.keyframes[index];
      const resolvedFrame = view.action.keyframes[index];
      if (mode && frame[key] !== undefined && frame[key] !== resolvedFrame?.[key]) {
        const adjustment = visualFrameValue(view.action.keyframes[0], key) - visualFrameValue(view.object.keyframes[0], key);
        frame[key] = mode === 'add' ? frame[key]! - adjustment : oldFrame?.[key] ?? original ?? 1;
      } else if (mode && oldFrame?.[key] !== undefined) frame[key] = oldFrame[key];
      else if (original === undefined) delete frame[key]; else frame[key] = original;
    }
  }
  updateVisualNodeObject(view.node, object);
  for (const { path, value } of writes) writeField(graph, view, path, value);
}

function checkFieldWrite(graph: BlueprintGraph, view: CompositionObjectView, binding: ReturnType<typeof compositionFieldBinding>, tail: (string | number)[], value: VariableValue | undefined) {
  if (binding.computed) throw new Error('此属性由蓝图计算，请在组件连线中修改。');
  if (!binding.pinId) throw new Error('当前对象没有此属性。');
  if (value !== undefined) {
    if (binding.input) assertTimelineParticleDefault(graph, binding.input.id, value);
    else assertParticleFieldValue(view.root, binding.publicPath ?? [...view.path.flatMap(index => ['children', index]), ...tail], value);
  }
  return binding.pinId;
}

function writeField(graph: BlueprintGraph, view: CompositionObjectView, tail: (string | number)[], value: VariableValue | undefined, binding = compositionFieldBinding(graph, view, tail)) {
  const pinId = checkFieldWrite(graph, view, binding, tail, value);
  if (value === undefined) {
    // Reset the override, retaining the authored resource/parameter fallback.
    // Public inputs cannot store undefined, so restore their pin's default.
    delete view.node.properties[pinId];
    if (binding.input) binding.input.defaultValue = visualInputFields(view.root).find(field => 'object_' + field.key === pinId)!.value;
  } else if (binding.input) binding.input.defaultValue = value;
  else view.node.properties[pinId] = value;
}

function preserveClipPositions(project: Project, graph: BlueprintGraph, before: ReturnType<typeof performanceTimeline>) {
  const after = performanceTimeline(project, graph);
  if (before.clips.some(clip => clip.duration !== after.clips.find(item => item.nodeId === clip.nodeId)?.duration)) arrangePerformanceTimeline(project, graph, before.clips.map(clip => ({ ...clip, duration: after.clips.find(item => item.nodeId === clip.nodeId)?.duration ?? clip.duration })), before.tracks);
}

export function setCompositionField(project: Project, graph: BlueprintGraph, nodeId: string, instanceId: string, tail: (string | number)[], value: VariableValue | undefined) {
  const before = performanceTimeline(project, graph);
  writeField(graph, compositionObject(project, graph, nodeId, instanceId, before.clips.find(clip => clip.nodeId === nodeId)), tail, value);
  preserveClipPositions(project, graph, before);
}

/** Choose how a numeric timeline input participates in its authored track. */
export function setCompositionVariableMode(project: Project, graph: BlueprintGraph, nodeId: string, instanceId: string, tail: (string | number)[], mode: VisualVariableMode | undefined) {
  const view = compositionObject(project, graph, nodeId, instanceId), field = visualInputFields(view.object).find(item => JSON.stringify(item.path) === JSON.stringify(tail));
  if (insideCompositionResource(view)) throw new Error('请在组合资源中设置此属性。');
  if (!field || field.type !== 'number') throw new Error('只有数值属性支持叠加或固定模式。');
  const binding = compositionFieldBinding(graph, view, tail);
  if (!binding.link && !binding.publicPath && !view.object.variableFields?.includes(field.key)) throw new Error('请先把此属性设为时间轴变量或组合变量。');
  const object = cloneData(view.object);
  const pose = visualInputPoseKey(tail);
  if (mode === undefined && pose && visualPropertyAnimated(object, pose)) throw new Error(`${visualTransformNames[pose]}已有关键帧，不能清除变量模式。`);
  if (mode && !visualVariableModeAtPath(object, tail)) {
    const curve = pose ?? visualEffectValueCurveForField(field.key);
    if (curve) convertLegacyVisualCurve(object, curve);
  }
  setVisualVariableMode(object, tail, mode);
  updateVisualNodeObject(view.node, object);
}

export function setCompositionParticleRegion(project: Project, graph: BlueprintGraph, nodeId: string, instanceId: string, patch: Partial<ParticleEmissionRect>) {
  const before = performanceTimeline(project, graph), view = compositionObject(project, graph, nodeId, instanceId, before.clips.find(clip => clip.nodeId === nodeId));
  if (view.object.content !== 'particles' || !(view.object.glyphParticles || view.object.particles)) throw new Error('当前对象没有粒子发射区域。');
  if (insideCompositionResource(view)) throw new Error('请在组合资源中调整粒子发射区域。');
  const keys = particleRegionKeys(view.object), rect = particleEmissionRect(view.action), resolve = compositionBindingResolver(graph, view);
  const writes = new Map<string, { binding: ReturnType<typeof resolve>; path: string[]; value: number }>();
  let authored = view.object;
  for (const [axis, value] of Object.entries(patch) as [ParticleRegionAxis, number][]) {
    if (!Object.hasOwn(keys, axis)) throw new Error('未知的发射区域属性。');
    const key = keys[axis], spec = particleNumberSpecs[key];
    if (!particleNumberValid(spec, value)) throw new Error(spec.name + '超出允许范围。');
    if (value === rect[axis]) continue;
    const binding = resolve(spec.path);
    if (binding.computed || binding.input || binding.publicPath || binding.pinId && Object.hasOwn(view.node.properties, binding.pinId)) {
      const pinId = checkFieldWrite(graph, view, binding, spec.path, value), destination = binding.input ? 'input:' + binding.input.id : 'pin:' + pinId;
      if (writes.has(destination) && writes.get(destination)!.value !== value) throw new Error('多个区域属性使用同一变量，不能同时写入不同的值。');
      writes.set(destination, { binding, path: spec.path, value });
    } else authored = editedParticleNumber(authored, key, value);
  }
  if (authored !== view.object) updateVisualNodeObject(view.node, authored);
  for (const { binding, path, value } of writes.values()) writeField(graph, view, path, value, binding);
  if (writes.size) preserveClipPositions(project, graph, before);
}

/** Positions and durations are seconds on the containing group's displayed clock. */
export function setCompositionTiming(project: Project, graph: BlueprintGraph, nodeId: string, instanceId: string, timing: { startAt?: number; duration?: number }) {
  const view = compositionObject(project, graph, nodeId, instanceId);
  if (Object.values(timing).some(value => !Number.isFinite(value) || value < 0)) throw new Error('时间必须是有限的非负数。');
  if (timing.startAt !== undefined && !view.path.length) throw new Error('请在外层时间轴移动组合。');
  if (timing.duration !== undefined && compositionFieldBinding(graph, view, ['duration']).computed) throw new Error('此时长由蓝图计算，请在组件连线中修改。');
  const before = performanceTimeline(project, graph);
  if (timing.startAt !== undefined) {
    view.object.startAt = timing.startAt / view.parentScale;
    updateVisualNodeObject(view.node, view.object);
  }
  if (timing.duration !== undefined) writeField(graph, view, ['duration'], timing.duration / view.parentScale);
  // A shared duration parameter can also affect other clips. Preserve positions
  // and let editTimelineProject validate the complete caller tree atomically.
  const after = performanceTimeline(project, graph);
  if (after.reason) throw new Error(after.reason);
  if (before.clips.some(clip => clip.duration !== after.clips.find(item => item.nodeId === clip.nodeId)?.duration)) {
    arrangePerformanceTimeline(project, graph, before.clips.map(clip => ({ ...clip, duration: after.clips.find(item => item.nodeId === clip.nodeId)?.duration ?? clip.duration })), before.tracks);
  }
}

export function patchCompositionObject(project: Project, graph: BlueprintGraph, nodeId: string, instanceId: string, patch: VisualClipPatch) {
  const before = performanceTimeline(project, graph);
  const view = compositionObject(project, graph, nodeId, instanceId), object = cloneData(view.object);
  const { firstFrame, ...properties } = patch;
  for (const key of Object.keys(properties)) if (compositionFieldBinding(graph, view, [key]).computed) throw new Error('此属性由蓝图计算，请在组件连线中修改。');
  if (object.content === 'video' && properties.assetId !== undefined && properties.assetId !== view.action.assetId) {
    if (!Object.hasOwn(properties, 'sourceDuration')) delete object.sourceDuration;
    // Keep source metadata attached to the new asset even when its value is public.
    object.assetId = properties.assetId;
  }
  const bound: [string, VariableValue | undefined][] = [];
  const textClip = Object.hasOwn(properties, 'textClip') ? { ...view.action, textClip: properties.textClip } : undefined;
  const clipEdits = textClip && preserveEffectBindings(graph, view, textClip, textClip);
  for (const [key, value] of Object.entries(properties)) {
    if (key === 'textClip' && textClip && clipEdits) { mergeSourceEffect(object, view.action, textClip, clipEdits.normalized, key); continue; }
    const binding = compositionFieldBinding(graph, view, [key]);
    if (binding.pinId && (value === undefined || ['string', 'number', 'boolean'].includes(typeof value))) bound.push([key, value as VariableValue | undefined]);
    else Object.assign(object, { [key]: value });
  }
  const poseWrites: [VisualTransformProperty, number][] = [];
  if (firstFrame) {
    const bindings = poseBindings(graph, view);
    for (const key of Object.keys(firstFrame) as VisualTransformProperty[]) {
      const binding = bindings.get(key), value = firstFrame[key];
      if (value === undefined) continue;
      if (binding?.computed) throw new Error('此属性由蓝图计算，请在组件连线中修改。');
      if (binding?.pinId && (binding.link || binding.publicPath || Object.hasOwn(view.node.properties, binding.pinId))) poseWrites.push([key, value]);
      else object.keyframes[0][key] = value;
    }
  }
  updateVisualNodeObject(view.node, object);
  for (const [key, value] of bound) writeField(graph, view, [key], value);
  for (const [key, value] of poseWrites) writeField(graph, view, ['keyframes', 0, key], value);
  for (const { path, value } of clipEdits?.writes ?? []) writeField(graph, view, path, value);
  const after = performanceTimeline(project, graph);
  if (before.clips.some(clip => clip.duration !== after.clips.find(item => item.nodeId === clip.nodeId)?.duration)) arrangePerformanceTimeline(project, graph, before.clips.map(clip => ({ ...clip, duration: after.clips.find(item => item.nodeId === clip.nodeId)?.duration ?? clip.duration })), before.tracks);
}

export function setCompositionPose(project: Project, graph: BlueprintGraph, nodeId: string, instanceId: string, time: number, patch: Partial<Record<VisualTransformProperty, number>>) {
  const view = compositionObject(project, graph, nodeId, instanceId);
  // A property without keyframes has one value for the whole clip, so it can be
  // edited from anywhere; only animated properties need a time inside the clip.
  const outside = !Number.isFinite(time) || time < view.at || time >= view.until;
  if (outside && (Object.keys(patch) as VisualTransformProperty[]).some(key => visualPropertyAnimated(view.object, key))) throw new Error('请把播放头移到片段的可见区间内。');
  const object = cloneData(view.object), local = outside ? 0 : (time - view.at) / view.scale;
  const bindings = poseBindings(graph, view), forwarded: [VisualTransformProperty, number][] = [];
  for (const key of Object.keys(patch) as VisualTransformProperty[]) {
    const value = patch[key]!;
    if (!Number.isFinite(value)) throw new Error('属性值必须是有限数值。');
    const binding = bindings.get(key);
    if (visualVariableModeAtPath(object, ['keyframes', 0, key])) {
      if (outside) throw new Error('请把播放头移到片段的可见区间内。');
      setVisualPropertiesAt(object, local, { [key]: value }, view.action);
      continue;
    }
    if (binding?.computed) throw new Error('此属性由蓝图计算，请在组件连线中修改。');
    if (binding?.pinId && (binding.link || binding.publicPath || Object.hasOwn(view.node.properties, binding.pinId))) { forwarded.push([key, value]); continue; }
    if (visualPropertyAnimated(object, key)) setVisualPropertiesAt(object, local, { [key]: value });
    else object.keyframes.forEach(frame => { frame[key] = value; });
  }
  updateVisualNodeObject(view.node, object);
  for (const [key, value] of forwarded) writeField(graph, view, ['keyframes', 0, key], value);
}

export function toggleCompositionKeyframe(project: Project, graph: BlueprintGraph, nodeId: string, instanceId: string, time: number, key: VisualTransformProperty) {
  const view = compositionObject(project, graph, nodeId, instanceId);
  if (!Number.isFinite(time) || time < view.at || time >= view.until) throw new Error('请把播放头移到片段的可见区间内。');
  const object = cloneData(view.object), duration = object.duration;
  preparePoseAnimation(poseBindings(graph, view), view, object, key);
  // A non-retimed duration override may extend past the authored duration.
  object.duration = view.action.duration / view.scale;
  toggleVisualKeyframe(object, (time - view.at) / view.scale, key, view.action, time - view.at);
  object.duration = duration;
  updateVisualNodeObject(view.node, object);
}

export function setCompositionCurve(project: Project, graph: BlueprintGraph, nodeId: string, instanceId: string, key: VisualCurveProperty, frames: NonNullable<VisualObject['curves']>[VisualCurveProperty]) {
  const view = compositionObject(project, graph, nodeId, instanceId), object = cloneData(view.object);
  preparePoseAnimation(poseBindings(graph, view), view, object, key);
  object.curves = { ...object.curves };
  if (frames?.length) object.curves[key] = frames.map(frame => ({ ...frame, at: frame.at / view.scale, value: key === 'rippleSpeed' ? frame.value * view.scale : frame.value })).sort((a, b) => a.at - b.at);
  else delete object.curves[key];
  if (frames?.length && (key === 'dissolveStrength' || key === 'rippleStrength' || key === 'rippleSpeed')) preserveEffectBindings(graph, view, { ...view.action, curves: object.curves }, object);
  updateVisualNodeObject(view.node, object);
}

export function addCompositionChild(project: Project, graph: BlueprintGraph, nodeId: string, groupId: string, child: VisualObject, startAt: number) {
  if (child.content === 'image' && !project.assets.some(asset => asset.id === child.assetId && asset.kind === 'image')) throw new Error('请先在素材中导入图片。');
  if (child.content === 'video' && !project.assets.some(asset => asset.id === child.assetId && asset.kind === 'video')) throw new Error('请先在素材中导入视频。');
  const view = compositionObject(project, graph, nodeId, groupId);
  if (view.object.content !== 'group' || (view.object.children?.length ?? 0) >= 128) throw new Error('组合最多容纳 128 个对象。');
  if (!Number.isFinite(startAt) || startAt < 0) throw new Error('开始时间必须是有限的非负数。');
  const object = cloneData(view.object);
  const sourceLimit = child.content === 'video' && child.sourceDuration !== undefined ? Math.max(0, child.sourceDuration - (child.mediaOffset ?? 0)) : Infinity;
  const added = retimeVisualObject(child, Math.min(child.duration, sourceLimit, Math.max(.05, view.action.duration - startAt)) / view.scale);
  added.startAt = startAt / view.scale;
  added.layer = Math.max(-1, ...(object.children ?? []).map(item => item.layer)) + 1;
  object.children = [...(object.children ?? []), added];
  updateVisualNodeObject(view.node, object);
  return added.instanceId;
}

export function removeCompositionChild(project: Project, graph: BlueprintGraph, nodeId: string, groupId: string, instanceId: string) {
  const view = compositionObject(project, graph, nodeId, groupId), object = cloneData(view.object);
  if (!object.children?.some(child => child.instanceId === instanceId)) throw new Error('找不到组合内的片段。');
  object.children = object.children.filter(child => child.instanceId !== instanceId);
  updateVisualNodeObject(view.node, object);
  const pins = new Set(view.node.pins.map(pin => pin.id));
  graph.links = graph.links.filter(link => link.toNodeId !== nodeId || pins.has(link.toPinId));
}

export function placeCompositionSelection(model: ReturnType<typeof compositionTimeline>, ids: readonly string[], timeDelta: number, rowDelta = 0): VisualObject {
  if (!Number.isFinite(timeDelta) || !Number.isInteger(rowDelta)) throw new Error('移动时间和图层位置无效。');
  const selected = new Set(ids), rows = model.children, group = model.group.object;
  const indices = rows.flatMap((child, index) => selected.has(child.object.instanceId) ? [index] : []);
  if (!indices.length || selected.size !== indices.length) throw new Error('所选片段不在当前组合内。');
  if (group.compositionId) throw new Error('请先打开组合资源，或转为本地组合。');
  const sourceDelta = Math.max(timeDelta / model.group.scale, -Math.min(...indices.map(index => rows[index].object.startAt ?? 0)));
  const step = Math.max(-indices[0], Math.min(rows.length - 1 - indices[indices.length - 1], rowDelta));
  if (!sourceDelta && !step) return group;
  const layers = new Map<string, number>();
  if (step) {
    const placed = new Map(indices.map(index => [index + step, rows[index]]));
    const stationary = rows.filter(child => !selected.has(child.object.instanceId));
    let next = 0;
    for (let index = 0; index < rows.length; index++) {
      const child = placed.get(index) ?? stationary[next++];
      layers.set(child.object.instanceId, rows.length - index - 1);
    }
  }
  return { ...group, children: group.children!.map(child => {
    const layer = layers.get(child.instanceId) ?? child.layer;
    if (sourceDelta && selected.has(child.instanceId)) return { ...child, startAt: Math.max(0, (child.startAt ?? 0) + sourceDelta), layer };
    return layer === child.layer ? child : { ...child, layer };
  }) };
}

export function moveCompositionSelection(project: Project, graph: BlueprintGraph, nodeId: string, groupId: string, ids: readonly string[], timeDelta: number, rowDelta = 0) {
  const model = compositionTimeline(project, graph, nodeId, groupId);
  const group = placeCompositionSelection(model, ids, timeDelta, rowDelta);
  if (group !== model.group.object) updateVisualNodeObject(model.group.node, group);
}

export function reorderCompositionChild(project: Project, graph: BlueprintGraph, nodeId: string, groupId: string, instanceId: string, index: number) {
  const model = compositionTimeline(project, graph, nodeId, groupId);
  const before = model.children.findIndex(child => child.object.instanceId === instanceId);
  if (before < 0 || !Number.isInteger(index) || index < 0 || index >= model.children.length) throw new Error('轨道位置无效。');
  const group = placeCompositionSelection(model, [instanceId], 0, index - before);
  if (group !== model.group.object) updateVisualNodeObject(model.group.node, group);
}

export function duplicateCompositionChild(project: Project, graph: BlueprintGraph, nodeId: string, groupId: string, instanceId: string) {
  return duplicateCompositionSelection(project, graph, nodeId, groupId, [instanceId])[0];
}

/** Copy a selection in one edit, keeping each clip's clock and relative painting order. */
export function duplicateCompositionSelection(project: Project, graph: BlueprintGraph, nodeId: string, groupId: string, instanceIds: string[]) {
  const model = compositionTimeline(project, graph, nodeId, groupId), selected = new Set(instanceIds);
  const sources = model.children.filter(child => selected.has(child.object.instanceId));
  if (!sources.length || sources.length !== selected.size) throw new Error('所选片段已不存在，请重新选择。');
  if (model.children.length + sources.length > 128) throw new Error('组合最多容纳 128 个对象，请减少要复制的片段。');
  if (model.group.object.compositionId) throw new Error('请先打开组合资源，或转为本地组合。');

  const root = cloneData(model.group.root), parent = visualAtPath(root, model.group.path), ids = new Map<string, string>();
  const copies = sources.map(source => {
    const object = renewVisualIdentities(cloneData(source.object), id => {
      const next = makeId('object'); ids.set(id, next); return next;
    });
    object.name = (object.name + ' 副本').slice(0, 120);
    const index = parent.children!.length; parent.children!.push(object);
    return { source, object, index };
  });
  // Ancestor parameters that controlled a source also control its copy. A copied
  // group's own parameter targets were remapped within its fresh identity tree.
  let ancestor = root;
  for (let depth = 0; depth <= model.group.path.length; depth++) {
    for (const parameter of ancestor.parameters ?? []) {
      const targets = parameter.targets.flatMap(target => ids.has(target.instanceId) ? [{ ...target, instanceId: ids.get(target.instanceId)! }] : []);
      if (parameter.targets.length + targets.length > 128) throw new Error('复制后，同一组合变量控制的属性超过 128 项，请减少要复制的片段。');
      parameter.targets.push(...targets);
    }
    if (depth < model.group.path.length) ancestor = ancestor.children![model.group.path[depth]];
  }
  const copyIds = new Map(copies.map(copy => [copy.source.object.instanceId, copy.object.instanceId]));
  const order = model.children.flatMap(child => {
    const id = child.object.instanceId, copyId = copyIds.get(id);
    return copyId ? [copyId, id] : [id];
  });
  const layers = new Map(order.map((id, index) => [id, order.length - index - 1]));
  parent.children!.forEach(child => { child.layer = layers.get(child.instanceId)!; });

  const oldFields = visualInputFields(model.group.root), newFields = new Map(visualInputFields(root).map(field => [JSON.stringify(field.path), field]));
  const inputs = copies.flatMap(({ source, index }) => {
    const prefix = source.path.flatMap(index => ['children', index]);
    const nextPrefix = [...model.group.path.flatMap(index => ['children', index]), 'children', index];
    return oldFields.filter(field => prefix.every((part, i) => field.path[i] === part)).map(field => {
      const next = newFields.get(JSON.stringify([...nextPrefix, ...field.path.slice(prefix.length)]));
      if (!next) throw new Error('无法保留复制片段的组合变量。');
      const oldPin = 'object_' + field.key, pinId = 'object_' + next.key;
      return { pinId, value: model.group.node.properties[oldPin], links: graph.links.filter(link => link.toNodeId === nodeId && link.toPinId === oldPin) };
    });
  });
  updateVisualNodeObject(model.group.node, root);
  for (const input of inputs) {
    if (input.value !== undefined) model.group.node.properties[input.pinId] = input.value;
    graph.links.push(...input.links.map(link => ({ ...link, id: makeId('link'), toPinId: input.pinId })));
  }
  return copies.map(copy => copy.object.instanceId);
}
