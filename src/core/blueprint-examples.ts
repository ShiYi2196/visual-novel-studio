import { addProjectGraphs } from './project-resources';
import { makeId, type BlueprintGraph, type BlueprintNode, type Project, type VariableValue } from './model';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintNodeValuePins, type BlueprintNodeType } from './blueprint';
import { assignBlueprintGroup } from './blueprint-authoring';
import { createBlueprintInputReader } from './blueprint-input-reader';
import { availableBlueprintName } from './blueprint-names';

export function exampleBuilder(graph: BlueprintGraph) {
  let index = 0;
  const node = (type: BlueprintNodeType, properties: Record<string, VariableValue> = {}, name?: string) => {
    const item = blueprintNodeDefaults(type); item.properties = { ...item.properties, ...properties }; if (name) item.name = name;
    item.x = 80 + (index % 6) * 410; item.y = 280 + Math.floor(index++ / 6) * 470; graph.nodes.push(item); return item;
  };
  const link = (from: BlueprintNode, out: string, to: BlueprintNode, input: string) => { const error = connectBlueprintPins(graph, from.id, out, to.id, input); if (error) throw new Error(error); };
  const chain = (...nodes: BlueprintNode[]) => {
    for (let position = 1; position < nodes.length; position++) {
      const previous = nodes[position - 1];
      link(previous, previous.pins.find(pin => pin.direction === 'output' && pin.dataType === 'exec')!.id, nodes[position], 'exec_in');
    }
    return nodes.at(-1)!;
  };
  return { node, link, chain };
}

export function createBlueprintTrialExample(project: Project) {
  const graph = createBlueprintGraph('function', availableBlueprintName(project, '达标判断'));
  graph.description = '当前积分达到或超过达标分数时返回“是”。试算时把当前积分从 49 改成 50，再运行一次。';
  const score = blueprintPin(makeId('bpin'), '当前积分', 'input', 'number', 49);
  const target = blueprintPin(makeId('bpin'), '达标分数', 'input', 'number', 50);
  const passed = blueprintPin(makeId('bpout'), '是否达标', 'output', 'boolean', false);
  graph.exposedInputs.push(score, target);
  graph.exposedOutputs.push(passed);
  const [entry] = graph.nodes;
  const { node, link, chain } = exampleBuilder(graph);
  const current = createBlueprintInputReader(score), threshold = createBlueprintInputReader(target);
  const compare = node('compare', { operator: 'gte' }, '积分达到或超过目标');
  const writer = node('setOutput', { outputId: passed.id }, '输出 · 是否达标');
  graph.nodes.push(current, threshold);
  synchronizeBlueprintNodeValuePins(project, graph, writer);
  entry.x = 354;
  current.x = threshold.x = 40;
  current.y = 316; threshold.y = 410;
  compare.x = 354; compare.y = 255;
  writer.x = 682; writer.y = 80;
  chain(entry, writer);
  link(current, 'value', compare, 'a');
  link(threshold, 'value', compare, 'b');
  link(compare, 'result', writer, 'value');
  return graph;
}

export function addParallelMotionExample(project: Project) {
  const graph = createBlueprintGraph('effect', availableBlueprintName(project, '镜头震动同播'));
  const { node, chain } = exampleBuilder(graph);
  const camera = node('camera', { x: 0.06, y: 0, zoom: 1.15, rotation: 0, duration: 1, easing: 'ease', wait: false });
  const shake = node('shake', { direction: 'horizontal', duration: 1, amplitude: 20, wait: true });
  camera.x = 470; camera.y = 80; shake.x = 860; shake.y = 80;
  chain(graph.nodes[0], camera, shake);
  const note = node('comment', { text: '移动镜头：等待完成=否 → 画面震动：等待完成=是。两者同时开始，1 秒后继续剧情。' }); note.x = 80; note.y = 330;
  addProjectGraphs(project, graph); assignBlueprintGroup(project, graph.id, '演出示例');
  return graph.id;
}
