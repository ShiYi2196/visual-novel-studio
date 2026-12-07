import { commandSignature } from './command-parameters';
import type { ProjectExtensions } from './extension-state';
import type { BlueprintGraph, Character, EffectDefinition, Scene, StoryNode, TextPreset, UiPrefab, UiPrefabInstance, UiTheme, VisualObject } from './model';
import { argumentText, bindArguments } from './text-arguments';
import { visualParameterEntries, type VisualPath, type VisualValueEntry } from './visual-parameter-entries';
import { visualInputKey } from './visual-selection';

type StepContent = {
  ui?: Pick<UiTheme, 'animations' | 'animationPresets' | 'prefabs' | 'prefabInstances'>;
  nodes?: readonly StoryNode[]; scenes?: readonly Scene[]; characters?: readonly Character[]; effects?: readonly EffectDefinition[];
  textPresets?: readonly TextPreset[]; blueprints?: readonly BlueprintGraph[]; timelinePresets?: readonly BlueprintGraph[];
  extensions?: ProjectExtensions;
};

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const hasStep = (frame: unknown) => record(frame) && frame.easing === 'step';
const frameSteps = (frames: unknown) => Array.isArray(frames) && frames.some(hasStep);
const curveSteps = (curves: unknown) => record(curves) && Object.values(curves).some(frameSteps);
const textSteps = (motion: unknown) => record(motion) && (hasStep(motion.entranceAnimation) || hasStep(motion.exitAnimation));
const lifeSteps = (particles: unknown) => record(particles) && curveSteps(particles.lifeCurves);
const trackSteps = (clip: { tracks: readonly { keys: readonly { easing: string }[] }[] }) => clip.tracks.some(track => frameSteps(track.keys));

function visualSteps(root: unknown, stepInputs?: ReadonlySet<string>): boolean {
  let parameterCandidate = false;
  const visit = (item: unknown): boolean => {
    if (!record(item)) return false;
    if (frameSteps(item.keyframes) || curveSteps(item.curves) || textSteps(item.textMotion) || lifeSteps(item.particles) || lifeSteps(item.glyphParticles)) return true;
    if (Array.isArray(item.parameters) && item.parameters.some(parameter => record(parameter) && (parameter.defaultValue === 'step'
      || typeof parameter.id === 'string' && record(item.parameterValues) && item.parameterValues[parameter.id] === 'step'))) parameterCandidate = true;
    return Array.isArray(item.children) && item.children.some(visit);
  };
  if (visit(root)) return true;
  if (!parameterCandidate && !stepInputs?.size || !record(root) || root.kind !== 'visual' || typeof root.instanceId !== 'string') return false;
  const visual = root as VisualObject;
  const overrides: VisualValueEntry[] = [];
  const readInputs = (object: VisualObject, ids: string[], prefix: VisualPath) => {
    const supplied = (key: string) => stepInputs?.has('object_' + visualInputKey(ids, key));
    for (const parameter of object.parameters ?? []) if (supplied('parameter_' + parameter.id)) overrides.push({ path: [...prefix, 'parameterValues', parameter.id], value: 'step' });
    for (const phase of ['entrance', 'exit'] as const) {
      const property = phase === 'entrance' ? 'entranceAnimation' : 'exitAnimation', key = 'textMotion_' + property + '_easing';
      if (object.content === 'text' && object.textMotion?.[phase] && object.textMotion[phase] !== 'none' && object.variableFields?.includes(key) && supplied(key)) overrides.push({ path: [...prefix, 'textMotion', property, 'easing'], value: 'step' });
    }
    if (object.content === 'group' && !object.compositionId) object.children?.forEach((child, index) => readInputs(child, [...ids, child.instanceId], [...prefix, 'children', index]));
  };
  if (stepInputs?.size) readInputs(visual, [], []);
  return visualParameterEntries(visual, overrides).some(({ path, value }) => value === 'step' && path.at(-1) === 'easing'
    && (path.at(-3) === 'textMotion' && ['entranceAnimation', 'exitAnimation'].includes(String(path.at(-2)))
      || path.at(-3) === 'keyframes' || path.at(-4) === 'curves' || path.at(-4) === 'lifeCurves'));
}

function actionSteps(action: unknown): boolean {
  if (!record(action)) return false;
  switch (action.kind) {
    case 'show': return curveSteps(action.moveOffsets) || curveSteps(action.afterOffsets);
    case 'camera': return hasStep(action) || curveSteps(action.curves);
    case 'animate': return frameSteps(action.keyframes) || curveSteps(action.curves);
    case 'visual': return visualSteps(action);
    default: return false;
  }
}

function decodedSteps(value: unknown, check: (data: unknown) => boolean, bound = false): boolean {
  if (typeof value !== 'string' || !bound && !/step|\\u/.test(value)) return false;
  try { return check(JSON.parse(value)); } catch { return false; }
}

export function commandUsesStepEasing(line: string): boolean {
  if (!/瞬切|step|\\u/.test(line)) return false;
  const command = line.trim().replace(/^[@／/]?\s*动作\s*[:：]\s*/, '');
  const parts = command.match(/^[@／/]?\s*([^:：]+?)\s*[:：]\s*(.*)$/) ?? command.match(/^[@／/]?\s*([^\s:：]+)\s+(.*)$/);
  if (!parts) return false;
  const signature = commandSignature(parts[1]);
  if (!signature || !['镜头', '文字演出', '显示文字'].includes(signature.name)) return false;
  try {
    const { values } = bindArguments(parts[2], signature.parameters);
    return signature.parameters.some((parameter, index) => ['缓动', '入场曲线', '退场曲线'].includes(parameter.name) && ['step', '瞬切'].includes(argumentText(values[index])));
  } catch { return false; }
}

export function storedTextUsesStepEasing(source: string): boolean {
  if (!/瞬切|step|\\u/.test(source)) return false;
  for (const [line] of source.matchAll(/^[^\S\r\n]*[@／/][^\r\n]*/gmu)) if (commandUsesStepEasing(line)) return true;
  return false;
}

function graphSteps(graph: BlueprintGraph): boolean {
  let linked: Map<string, Set<string>> | undefined;
  const linkedInputs = (targetId: string) => {
    if (!linked) {
      linked = new Map();
      if (graph.links.length) {
        const readers = new Map(graph.nodes.filter(node => node.type === 'literal' || node.type === 'getInput').map(node => [node.id, node]));
        const defaults = new Set(graph.exposedInputs.filter(pin => pin.defaultValue === 'step').map(pin => pin.id));
        for (const link of graph.links) {
          const reader = readers.get(link.fromNodeId);
          if (!reader || (reader.type === 'literal' ? (reader.properties.value ?? reader.properties.text ?? reader.pins.find(pin => pin.id === link.fromPinId)?.defaultValue) !== 'step' : !defaults.has(String(reader.properties.inputId)))) continue;
          const inputs = linked.get(link.toNodeId) ?? new Set<string>(); inputs.add(link.toPinId); linked.set(link.toNodeId, inputs);
        }
      }
    }
    return linked.get(targetId);
  };
  return graph.nodes.some(node => {
    const properties = node.properties;
    if (node.type === 'camera' || node.type === 'animateUiProperty' || node.type === 'animateStageObject') return properties.easing === 'step' || node.pins.some(pin => pin.id === 'easing' && (pin.defaultValue === 'step' || linkedInputs(node.id)?.has(pin.id)));
    if (node.type === 'showCharacter') return decodedSteps(properties.moveOffsets, curveSteps) || decodedSteps(properties.afterOffsets, curveSteps);
    if (node.type === 'savedAction') {
      const stepInputs = new Set(Object.keys(properties).filter(key => key.startsWith('object_') && properties[key] === 'step'));
      for (const pin of node.pins) if (pin.id.startsWith('object_') && pin.defaultValue === 'step') stepInputs.add(pin.id);
      for (const key of linkedInputs(node.id) ?? []) if (key.startsWith('object_')) stepInputs.add(key);
      return decodedSteps(properties.action, data => record(data) && data.kind === 'visual' ? visualSteps(data, stepInputs) : actionSteps(data), stepInputs.size > 0);
    }
    return node.type === 'sceneAction' && typeof properties.command === 'string' && commandUsesStepEasing(properties.command);
  });
}

const prefabSteps = (prefab: Pick<UiPrefab, 'graphs' | 'animations'>) => prefab.graphs.some(graphSteps) || prefab.animations.some(trackSteps);
const instanceSteps = (instances?: readonly UiPrefabInstance[]) => !!instances?.some(instance => prefabSteps(instance.baseline));
const pageSteps = (page?: { logic?: Pick<UiPrefab, 'graphs' | 'animations'>; prefabInstances?: UiPrefabInstance[] }) => !!page && (!!page.logic && prefabSteps(page.logic) || instanceSteps(page.prefabInstances));

export function usesStepEasing(project: StepContent, before?: StepContent): boolean {
  if (project.nodes !== before?.nodes && project.nodes?.some(node => node.kind === 'passage' && node.lines.some(line => textSteps(line.textPresentation) || line.actions.some(actionSteps)))) return true;
  if (project.scenes !== before?.scenes && project.scenes?.some(scene => scene.entryActions?.some(actionSteps))) return true;
  if (project.effects !== before?.effects && project.effects?.some(effect => effect.actions?.some(actionSteps) || effect.commands.some(commandUsesStepEasing))) return true;
  if (project.characters !== before?.characters && project.characters?.some(actor => textSteps(actor.textPresentation) || actor.actorMotions?.some(motion => curveSteps(motion.curves)) || actor.features?.some(feature => feature.actions?.some(actionSteps)))) return true;
  if (project.textPresets !== before?.textPresets && project.textPresets?.some(preset => textSteps(preset.style))) return true;
  if (project.blueprints !== before?.blueprints && project.blueprints?.some(graphSteps) || project.timelinePresets !== before?.timelinePresets && project.timelinePresets?.some(graphSteps)) return true;
  const ui = project.ui, previous = before?.ui;
  if (ui && (ui.animations !== previous?.animations && ui.animations?.some(trackSteps) || ui.animationPresets !== previous?.animationPresets && ui.animationPresets?.some(trackSteps)
    || ui.prefabs !== previous?.prefabs && ui.prefabs?.some(prefabSteps) || ui.prefabInstances !== previous?.prefabInstances && instanceSteps(ui.prefabInstances))) return true;
  if (!project.extensions || project.extensions === before?.extensions) return false;
  return project.extensions.installed.some(item => item.resources.some(resource => {
    switch (resource.kind) {
      case 'animationPreset': return trackSteps(resource.baseline);
      case 'blueprint': return graphSteps(resource.baseline);
      case 'prefab': return prefabSteps(resource.baseline);
      case 'gamePage': return pageSteps(resource.baseline);
      case 'page': return pageSteps(resource.baseline) || pageSteps(resource.local);
      default: return false;
    }
  })) || project.extensions.adoptions.some(adoption => pageSteps(adoption.previous) || pageSteps(adoption.previous.effective));
}
