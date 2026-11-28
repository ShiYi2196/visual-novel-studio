import type { BlueprintGraph, Project, UiComponent } from './model';
import { behaviorScriptProblem } from './behavior-script';
import { uiBehaviorTargetKinds } from './behavior-script-schema';
import { requireProjectFormat, uiBehaviorProjectFormat, uiContentMatches } from './project-format';
import { isTimelineResource } from './project-resources';
import { uiControllerSlotSourceSchema } from './ui-controller-schema';

export { uiBehaviorTargetKinds };
export type UiBehaviorTargetKind = typeof uiBehaviorTargetKinds[number];

export function uiBehaviorIsRouteOnly(graph: BlueprintGraph): boolean {
  return !graph.script && !graph.native && !!Object.keys(graph.componentDefinition?.routes ?? {}).length
    && graph.nodes.every(node => node.type === 'getInput' || node.type === 'uiComponentRoute' || node.type === 'comment');
}

function implementationProblem(graph: BlueprintGraph): string | undefined {
  if (graph.kind !== 'function' || graph.native || graph.uiPageId || graph.uiInstanceId || isTimelineResource(graph) || graph.performanceKind || graph.visualComposition || graph.compositionContainer) return '只有独立的脚本函数或普通函数蓝图可以定义界面组件。';
  if (!graph.script && !uiBehaviorIsRouteOnly(graph) && graph.nodes.filter(node => node.type === 'event').length !== 1) return '执行逻辑的蓝图组件需要一个通用的事件开始节点；纯页面联动可不使用事件。';
  if (graph.nodes.some(node => node.type !== 'event' && node.type.startsWith('event'))) return '组件事件来源应在挂载实例上选择，定义内不能再注册页面或控件事件。';
  const ids = new Set<string>();
  for (const pin of graph.exposedInputs) {
    if (ids.has(pin.id)) return `组件字段标识“${pin.id}”重复。`;
    ids.add(pin.id);
    if (!['string', 'number', 'boolean', 'component'].includes(pin.dataType)) return `组件字段“${pin.name}”应使用文字、数值、开关或组件引用。`;
    if (pin.dataType === 'component' && pin.defaultValue) return `“${pin.name}”的目标应由每个组件实例指定，不能写入定义。`;
  }
  return behaviorScriptProblem(graph);
}

export function uiBehaviorDefinitionProblem(graph: BlueprintGraph): string | undefined {
  if (!graph.componentDefinition) return;
  const problem = implementationProblem(graph);
  if (problem) return problem;
  for (const id of Object.keys(graph.componentDefinition.targets ?? {})) {
    if (!graph.exposedInputs.some(pin => pin.id === id && pin.dataType === 'component')) return `目标类型“${id}”没有对应的公开组件字段。`;
  }
  for (const [pinId, route] of Object.entries(graph.componentDefinition.routes ?? {})) {
    const pin = graph.exposedInputs.find(pin => pin.id === pinId && pin.dataType === 'component');
    if (!pin) return `声明式联动“${pinId}”需要同名的组件输入。`;
    if (!uiControllerSlotSourceSchema.safeParse(route).success) return `“${pin.name}”的声明式联动无效。`;
  }
}

export function isUiBehaviorDefinition(graph: BlueprintGraph | undefined): boolean {
  return !!graph?.componentDefinition && graph.kind === 'function' && !graph.native && !graph.uiPageId && !graph.uiInstanceId && !isTimelineResource(graph);
}

export function uiBehaviorDefinitions(project: Project): BlueprintGraph[] {
  return project.blueprints.filter(graph => isUiBehaviorDefinition(graph) && !uiBehaviorDefinitionProblem(graph));
}

const authoredTargetKind = Symbol('authoredTargetKind');
type ProjectedTarget = UiComponent & { [authoredTargetKind]?: UiComponent['kind'] };

export function withUiBehaviorAuthoredTargetKind(component: UiComponent, original: UiComponent): UiComponent {
  if (component.kind === original.kind) return component;
  const projected: ProjectedTarget = { ...component, [authoredTargetKind]: (original as ProjectedTarget)[authoredTargetKind] ?? original.kind };
  return projected;
}

export function uiBehaviorTargetMatches(component: UiComponent, kind?: UiBehaviorTargetKind): boolean {
  if (!kind) return true;
  const authoredKind = (component as ProjectedTarget)[authoredTargetKind] ?? component.kind;
  if (kind === 'stageDisplay') return !!component.objectId && !component.objectRoot && authoredKind === 'panel' && !!component.stageDisplay;
  return !component.objectRoot && !component.stageDisplay && authoredKind === kind;
}

export function setUiBehaviorDefinition(project: Project, graphId: string, enabled: boolean): void {
  const graph = project.blueprints.find(item => item.id === graphId);
  if (!graph) throw new Error('该蓝图或脚本资源已不存在。');
  if (enabled) {
    const issue = implementationProblem(graph);
    if (issue) throw new Error(issue);
    graph.componentDefinition ??= { version: 1 };
    requireProjectFormat(project, uiBehaviorProjectFormat);
  } else if (graph.componentDefinition) {
    if (uiContentMatches(project, host => !!host.scriptBehaviors?.some(instance => instance.definition && instance.graphId === graphId))) throw new Error('页面、预制体或可恢复的扩展记录仍有挂载实例，不能取消该定义。');
    if (Object.keys(graph.componentDefinition.targets ?? {}).length || Object.keys(graph.componentDefinition.routes ?? {}).length) throw new Error('请先移除该定义的目标类型和页面功能，再取消定义。');
    if (graph.nodes.some(node => node.type === 'uiComponentRoute')) throw new Error('请先移除画布上的页面功能接线节点，再取消定义。');
    delete graph.componentDefinition;
  }
}
