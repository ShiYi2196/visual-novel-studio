import type { BlueprintGraph, BlueprintNode, BlueprintPin, BlueprintValue, Project } from './model';
import type { NewGameOptions } from './new-game-schema';
import { projectGraphs } from './project-resources';
import { resolveStoryEntry, storyEntryTarget, storyEntryTransition } from './story-entry';
import { uiValueTypeMatches } from './ui-value-stack-schema';
import { blueprintValueSchema } from './ui-transform-value';

export function newGameInitializers(project: Pick<Project, 'blueprints' | 'timelinePresets'>): BlueprintGraph[] {
  return projectGraphs(project).filter(graph => graph.kind === 'function' && !graph.uiPageId && !graph.componentDefinition && !graph.native && !graph.actionModule);
}

export function newGameNodeOptions(node: BlueprintNode): NewGameOptions {
  const inputs = Object.fromEntries(Object.entries(node.properties).filter(([key]) => key.startsWith('arg_')).map(([key, value]) => [key.slice(4), value]));
  return { resetParameters: node.properties.resetParameters === false ? false : undefined, graphId: typeof node.properties.graphId === 'string' && node.properties.graphId || undefined, inputs: Object.keys(inputs).length ? inputs : undefined, target: storyEntryTarget(node.properties), transition: storyEntryTransition(node.properties) };
}

export function newGameProblems(project: Project, options: NewGameOptions, wiredInputs: ReadonlySet<string> = new Set()): string[] {
  const problems: string[] = [];
  if (options.target) { const issue = resolveStoryEntry(project, options.target).problem; if (issue) problems.push(issue); }
  else if (!project.nodes.some(node => node.id === project.entryId)) problems.push('作品默认剧情入口已不存在。');
  const graph = newGameInitializers(project).find(graph => graph.id === options.graphId);
  if (options.graphId && !graph) problems.push('初始化蓝图不存在或不是可独立调用的普通函数。');
  if (!options.graphId && Object.keys(options.inputs ?? {}).length) problems.push('初始化实参没有对应蓝图。');
  if (graph) {
    for (const key of Object.keys(options.inputs ?? {})) if (!graph.exposedInputs.some(pin => pin.id === key)) problems.push(`初始化蓝图已没有输入「${key}」。`);
    for (const pin of graph.exposedInputs) {
      if (pin.dataType === 'uiObject' || pin.dataType === 'stageObject' || pin.dataType === 'exec' || pin.dataType === 'tableRow' || pin.dataType === 'list') { problems.push(`初始化输入「${pin.name}」不能使用${pin.dataType === 'uiObject' || pin.dataType === 'stageObject' ? '旧实例的对象引用' : '此类型'}；新游戏只接收数值、文字、开关、资源编号或界面变换。`); continue; }
      if (wiredInputs.has(pin.id)) continue;
      const value = options.inputs?.[pin.id] ?? pin.defaultValue;
      if (value === undefined) { if (pin.required) problems.push(`请填写初始化输入「${pin.name}」。`); continue; }
      if (!blueprintValueSchema.safeParse(value).success || pin.dataType !== 'any' && !uiValueTypeMatches(pin.dataType, value)) problems.push(`初始化输入「${pin.name}」与声明类型不符，或含有不能跨新游戏保留的实例数据。`);
    }
  }
  return problems;
}

export function newGameNodePins(project: Pick<Project, 'blueprints' | 'timelinePresets'>, node: BlueprintNode): BlueprintPin[] {
  const graph = newGameInitializers(project).find(graph => graph.id === node.properties.graphId);
  return [{ id: 'exec_in', name: '开始', direction: 'input', dataType: 'exec', required: false }, ...(graph?.exposedInputs ?? []).map(pin => ({ ...pin, id: 'arg_' + pin.id, direction: 'input' as const }))];
}

export function newGameInitialValues(project: Project, options: NewGameOptions): Record<string, BlueprintValue> {
  const graph = newGameInitializers(project).find(graph => graph.id === options.graphId);
  return Object.fromEntries((graph?.exposedInputs ?? []).flatMap(pin => {
    const value = options.inputs?.[pin.id] ?? pin.defaultValue;
    return value === undefined ? [] : [[pin.id, structuredClone(value)]];
  }));
}
