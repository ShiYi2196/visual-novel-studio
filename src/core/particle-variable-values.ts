import { rawSavedBlueprintAction } from './blueprint-authoring';
import type { BlueprintGraph, BlueprintValue, VariableValue, VisualObject } from './model';
import { particleNumberSettings, particleNumberValid } from './particle-authoring';
import { visualInputFields } from './visual-object';
import { visualAtPath, visualInputScalar, type VisualPath } from './visual-parameters';
import { visualInstancePath } from './visual-selection';

export function assertParticleFieldValue(root: VisualObject, path: VisualPath, value: VariableValue, visited = new Set<string>()) {
  const spec = particleNumberSettings(path);
  if (spec && !particleNumberValid(spec, value)) throw new Error(spec.name + '超出允许范围。');
  if (path.at(-2) !== 'parameterValues') return;
  let object = root;
  for (let index = 0; path[index] === 'children'; index += 2) object = object.children![Number(path[index + 1])];
  const parameter = object.parameters?.find(item => item.id === path.at(-1));
  if (!parameter || visited.has(object.instanceId + '/' + parameter.id)) return;
  visited.add(object.instanceId + '/' + parameter.id);
  for (const target of parameter.targets) {
    const relative = visualInstancePath(object, target.instanceId);
    if (relative) assertParticleFieldValue(visualAtPath(object, relative), target.path, value, visited);
  }
}

export function assertTimelineParticleDefault(graph: BlueprintGraph, id: string, value: BlueprintValue) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  for (const link of graph.links) {
    const reader = nodes.get(link.fromNodeId);
    if (reader?.type !== 'getInput' || reader.properties.inputId !== id || !link.toPinId.startsWith('object_')) continue;
    const target = nodes.get(link.toNodeId), object = target && rawSavedBlueprintAction(target);
    if (object?.kind !== 'visual') continue;
    const field = visualInputFields(object).find(field => link.toPinId === 'object_' + field.key);
    if (field) assertParticleFieldValue(object, field.path, visualInputScalar(field.name, value));
  }
}
