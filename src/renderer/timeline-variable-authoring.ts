import { exposePerformanceInputs, performanceInputs } from '../core/blueprint-authoring';
import { exposeCompositionProperty } from '../core/composition-authoring';
import { compositionFieldBinding, compositionObject, insideCompositionResource, type CompositionObjectView } from '../core/composition-timeline';
import type { BlueprintGraph, Project, VisualVariableMode } from '../core/model';
import { convertLegacyVisualCurve, setVisualVariableMode, syncVisualPins, updateVisualNodeObject, visualClipInputFields, visualInputPoseKey, visualPropertyAnimated, visualVariableFieldValue, visualVariableModeAtPath, type VisualInputField } from '../core/visual-object';
import { particleVariableBlockReason } from '../core/particle-authoring';
import { prepareVisualScalarVariable, visualEffectValueCurveForField, visualEffectVariableBlockReason } from '../core/visual-effect-variables';
import { visualInputScalar } from '../core/visual-parameters';

function clipVariableMode(object: CompositionObjectView['object'], field: VisualInputField): VisualVariableMode | undefined {
  if (field.type !== 'number') return;
  const existingMode = visualVariableModeAtPath(object, field.path);
  if (existingMode) return existingMode;
  const pose = visualInputPoseKey(field.path), effectCurve = visualEffectValueCurveForField(field.key);
  if (pose && visualPropertyAnimated(object, pose) || effectCurve && object.curves?.[effectCurve]?.length) return 'add';
}

export function clipVariableBlockReason(view: CompositionObjectView, field: VisualInputField, binding: ReturnType<typeof compositionFieldBinding>, requestedMode = clipVariableMode(view.object, field)) {
  if (insideCompositionResource(view)) return '请在组合资源中设置此属性';
  if (binding.computed) return '由蓝图连线控制，不能设为变量';
  if (binding.input || binding.publicPath) return '已设为变量';
  return particleVariableBlockReason(view.action, field.key) ?? visualEffectVariableBlockReason(view.action, field.key, requestedMode);
}

export function exposeTimelineVariable(graph: BlueprintGraph, nodeId: string, pinId: string, suggestedName?: string) {
  if (graph.links.some(link => link.toNodeId === nodeId && link.toPinId === pinId)) return;
  const input = performanceInputs(graph).find(field => field.nodeId === nodeId && field.pinId === pinId);
  if (!input) return;
  const base = suggestedName ?? input.name;
  let name = base, suffix = 2;
  while (graph.exposedInputs.some(pin => pin.name === name)) name = base + ' ' + suffix++;
  exposePerformanceInputs(graph, [{ ...input, name }]);
}

export function exposeVisualClipVariable(project: Project, graph: BlueprintGraph, nodeId: string, instanceId: string, field: Pick<VisualInputField, 'key'>, existingId?: string, mode?: VisualVariableMode) {
  let view = compositionObject(project, graph, nodeId, instanceId);
  const current = visualClipInputFields(view.object).find(item => item.key === field.key);
  if (!current || current.type !== 'number' && current.type !== 'string' && current.type !== 'boolean' && current.type !== 'asset') return;
  let binding = compositionFieldBinding(graph, view, current.path);
  const curve = visualInputPoseKey(current.path) ?? visualEffectValueCurveForField(current.key);
  const effectiveMode = current.type === 'number' ? mode ?? clipVariableMode(view.object, current) : undefined;
  if (clipVariableBlockReason(view, current, binding, effectiveMode)) return;
  if ((current.onDemand || effectiveMode) && !view.object.variableFields?.includes(current.key)) {
    prepareVisualScalarVariable(view.object, current.path);
    view.object.variableFields = [...view.object.variableFields ?? [], current.key];
    if (effectiveMode) setVisualVariableMode(view.object, current.path, effectiveMode);
    if (effectiveMode && curve) convertLegacyVisualCurve(view.object, curve);
    updateVisualNodeObject(view.node, view.object);
    view = compositionObject(project, graph, nodeId, instanceId);
    binding = compositionFieldBinding(graph, view, current.path);
  }
  if (effectiveMode && view.object.variableFields?.includes(current.key) && visualVariableModeAtPath(view.object, current.path) !== effectiveMode) {
    const next = structuredClone(view.object);
    setVisualVariableMode(next, current.path, effectiveMode);
    if (curve) convertLegacyVisualCurve(next, curve);
    updateVisualNodeObject(view.node, next);
    view = compositionObject(project, graph, nodeId, instanceId);
    binding = compositionFieldBinding(graph, view, current.path);
  }
  if (!binding.pinId || binding.link || binding.publicPath) return;
  const value = visualInputScalar(current.name, binding.storedValue ?? visualVariableFieldValue(view.object, current));
  if (!view.node.pins.some(pin => pin.id === binding.pinId)) syncVisualPins(view.node, view.root);
  if (!view.path.length) return exposeTimelineVariable(graph, nodeId, binding.pinId, current.name);
  return exposeCompositionProperty(project, graph, nodeId, view.trail.at(-2)!.instanceId, instanceId, current.path, current.name, current.type, value, existingId);
}
