import { blueprintCapabilityNames, blueprintCapabilitySummary, blueprintEnvironments } from '../core/blueprint-capabilities';
import { validBlueprintInput } from '../core/blueprint-input';
import { sceneFlowTransition, type FlowTransition } from '../core/flow-transitions';
import type { BlueprintValue, Project } from '../core/model';
import { newGameInitializers, newGameInitialValues, newGameProblems } from '../core/new-game';
import { newGameOptionsSchema, type NewGameOptions } from '../core/new-game-schema';
import { resolveStoryEntry } from '../core/story-entry';

export interface GodotNewGame {
  entryId: string;
  ending: boolean;
  resetParameters: boolean;
  initializer?: { kind: 'blueprint'; blueprintId: string; inputs: Record<string, BlueprintValue>; allowSkip: false };
  transition?: FlowTransition;
}

export function godotNewGame(project: Project, settings: NewGameOptions, ending: boolean): GodotNewGame {
  const parsed = newGameOptionsSchema.safeParse(settings);
  if (!parsed.success) throw new Error('新游戏选项无效，请检查初始化实参、剧情入口和转场设置');
  const options = parsed.data;
  const issue = newGameProblems(project, options)[0];
  if (issue) throw new Error(issue);
  const entryId = options.target ? resolveStoryEntry(project, options.target).node?.id : project.entryId;
  if (!entryId) throw new Error('新游戏的剧情入口不存在');
  const game: GodotNewGame = { entryId, ending, resetParameters: options.resetParameters !== false };
  if (options.transition) game.transition = sceneFlowTransition(options.transition);
  if (!options.graphId) return game;
  const graph = newGameInitializers(project).find(item => item.id === options.graphId)!;
  if (graph.script || graph.nodes.filter(node => node.type === 'event').length !== 1) {
    throw new Error('新游戏初始化蓝图需要可独立执行的唯一函数入口');
  }
  const inputs = newGameInitialValues(project, options);
  for (const port of graph.exposedInputs) {
    const emptyText = inputs[port.id] === '' && (port.dataType === 'string' || port.dataType === 'any');
    if (!Object.hasOwn(inputs, port.id) || !emptyText && !validBlueprintInput(project, port, inputs[port.id])) {
      throw new Error('请为初始化蓝图「' + graph.name + '」的输入「' + port.name + '」指定有效值或默认值');
    }
  }
  const { required } = blueprintCapabilitySummary(project, graph, inputs);
  const missing = required.filter(capability => !blueprintEnvironments.startup.includes(capability));
  if (missing.length) throw new Error('新游戏初始化不能使用' + missing.map(capability => blueprintCapabilityNames[capability]).join('、'));
  game.initializer = { kind: 'blueprint', blueprintId: graph.id, inputs, allowSkip: false };
  return game;
}
