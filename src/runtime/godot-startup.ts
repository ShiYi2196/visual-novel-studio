import { blueprintTypeNames } from '../core/blueprint';
import { blueprintCapabilityNames, blueprintCapabilitySummary, blueprintEnvironments } from '../core/blueprint-capabilities';
import { validBlueprintInput } from '../core/blueprint-input';
import { blueprintOutputProblem } from '../core/blueprint-results';
import { blueprintInputBindingProblem } from '../core/blueprint-input-bindings';
import { flowTransitionDuration, flowTransitionSchema, type FlowTransition } from '../core/flow-transitions';
import { startupMenuForPage, startupPageProblem, type StartupMenu } from '../core/game-flow';
import { flowEntry, flowStepNodeId, gameFlow, gameFlowRoute } from '../core/game-flow-graph';
import type { GameFlowPhase, GameFlowStep } from '../core/game-flow-schema';
import { gameFlowTransition } from '../core/game-flow-transitions';
import type { BlueprintValue, Diagnostic, Project } from '../core/model';
import type { PreviewFlowStart } from '../core/preview-engines';
import { projectGraphs } from '../core/project-resources';
import { uiPageInputProblem, uiPageInputValues, uiPageInterface } from '../core/ui-page-interface';
import { flowPageOpening, type ResolvedUiPageOpening } from '../core/ui-page-opening';
import type { prepareGodotCalledPage } from './godot-game-page';
import { GodotMediaError, type GodotMediaRequest } from './godot-visuals';

type PageStep = Extract<GameFlowStep, { kind: 'page' }>;
type StartupPage = ReturnType<typeof prepareGodotCalledPage>['page'] & { opening: ResolvedUiPageOpening };

export type GodotStartupStep =
  | { id: string; kind: 'menu'; menu: StartupMenu }
  | (Pick<PageStep, 'id' | 'kind' | 'completion' | 'duration' | 'cancel' | 'allowSkip'> & { page: StartupPage })
  | { id: string; kind: 'blueprint'; blueprintId: string; inputs?: Record<string, BlueprintValue>; inputBindings?: Record<string, string>; outputs?: Record<string, string>; allowSkip: boolean }
  | { id: string; kind: 'video'; assetId: string; allowSkip: boolean }
  | { kind: 'transition'; transition: FlowTransition };

export function godotStartupRoutes(project: Project, entry?: PreviewFlowStart) {
  if (!entry || (!project.gameFlow && entry !== 'newGame')) return;
  const { repeat, revision } = gameFlow(project).beforeTitle;
  return {
    entry, repeat, revision,
    beforeTitle: entry === 'launch' || repeat === 'title' ? gameFlowRoute(project, 'beforeTitle') : undefined,
    beforeNewGame: gameFlowRoute(project, 'beforeNewGame'),
  };
}

type StartupRoutes = NonNullable<ReturnType<typeof godotStartupRoutes>>;
type StartupSources = {
  requireMedia: GodotMediaRequest;
  menuProblem: (menu: StartupMenu) => string | undefined;
  preparePage: (step: PageStep, inputs: Record<string, BlueprintValue>, opening: ResolvedUiPageOpening) => StartupPage | undefined;
  include: (graphId: string, inputs?: Record<string, BlueprintValue>, inputBindings?: Record<string, string>) => boolean;
  locate: (flow: NonNullable<Diagnostic['gameFlow']>) => void;
  problem: (message: string, assetId?: string) => undefined;
};

function preparePageStep(project: Project, step: PageStep, { preparePage, menuProblem, problem }: StartupSources): GodotStartupStep | undefined {
  const issue = startupPageProblem(project, step);
  if (issue) return problem(issue);
  const { id, kind, pageId, completion, duration, cancel, allowSkip } = step;
  try {
    const menu = startupMenuForPage(project, pageId);
    if (menu) {
      const missing = menuProblem(menu);
      return missing ? problem(missing) : { id, kind: 'menu', menu };
    }
    const inputs = uiPageInputValues(project, pageId, step.inputs);
    for (const parameter of uiPageInterface(project, pageId)?.inputs ?? []) {
      const value = inputs[parameter.id];
      const mismatch = uiPageInputProblem(project, pageId, parameter, value);
      if (mismatch) return problem(mismatch, parameter.dataType === 'asset' && typeof value === 'string' ? value : undefined);
    }
    const page = preparePage(step, inputs, flowPageOpening(project, step));
    if (page) return { id, kind, page, completion, duration, cancel, allowSkip };
  } catch (error) {
    return problem(error instanceof Error ? error.message : String(error), error instanceof GodotMediaError ? error.assetId : undefined);
  }
}

function prepareStep(project: Project, step: GameFlowStep, sources: StartupSources): GodotStartupStep | undefined {
  if (step.kind === 'page') return preparePageStep(project, step, sources);
  const { requireMedia, include, problem } = sources;
  const { id, allowSkip } = step;
  if (step.kind === 'video') {
    try {
      requireMedia(step.assetId, 'video');
    } catch (error) {
      if (error instanceof GodotMediaError) return problem(error.message, error.assetId);
      throw error;
    }
    return { id, kind: step.kind, assetId: step.assetId, allowSkip };
  }
  const { graphId, inputs, inputBindings, outputs } = step;
  const graph = projectGraphs(project).find(item => item.id === graphId);
  if (!graph) return problem(`调用的蓝图「${graphId}」已不存在。`);
  if (graph.uiPageId) return problem(`「${graph.name}」是页面事件图，请选择可独立调用的蓝图。`);
  if (graph.nodes.filter(node => node.type === 'event').length !== 1) return problem(`蓝图「${graph.name}」需要唯一的调用入口。`);
  const inputProblem = blueprintInputBindingProblem(project, graph, inputs, inputBindings);
  if (inputProblem) return problem(inputProblem);
  for (const key of Object.keys(inputs ?? {})) {
    if (!graph.exposedInputs.some(pin => pin.id === key)) return problem(`蓝图「${graph.name}」没有声明输入「${key}」。`);
  }
  for (const pin of graph.exposedInputs) {
    if (inputBindings && Object.hasOwn(inputBindings, pin.id)) continue;
    const value = inputs && Object.hasOwn(inputs, pin.id) ? inputs[pin.id] : pin.defaultValue;
    if (value === undefined || pin.required && value === '') return problem(`蓝图「${graph.name}」缺少输入「${pin.name}」，请填写参数或设置默认值。`);
    if (!validBlueprintInput(project, pin, value)) {
      const assetId = pin.dataType === 'asset' && typeof value === 'string' ? value : undefined;
      return problem(`蓝图「${graph.name}」的输入「${pin.name}」需要有效的${blueprintTypeNames[pin.dataType]}。`, assetId);
    }
  }
  const outputProblem = blueprintOutputProblem(project, graph, outputs);
  if (outputProblem) return problem(outputProblem);
  const { required } = blueprintCapabilitySummary(project, graph, inputs, inputBindings);
  const missing = required.filter(capability => !blueprintEnvironments.startup.includes(capability));
  if (missing.length) return problem(`蓝图「${graph.name}」需要${missing.map(capability => blueprintCapabilityNames[capability]).join('、')}，无法在启动流程中执行。`);
  if (!include(graphId, inputs, inputBindings)) return;
  return { id, kind: step.kind, blueprintId: graphId, ...(inputs !== undefined && { inputs }),
    ...(inputBindings && Object.keys(inputBindings).length && { inputBindings: { ...inputBindings } }),
    ...(outputs && Object.keys(outputs).length && { outputs: { ...outputs } }), allowSkip };
}

export function prepareGodotStartup(project: Project, routes: StartupRoutes, sources: StartupSources) {
  const { entry, repeat, revision } = routes;
  function compile(phase: GameFlowPhase) {
    const steps: GodotStartupStep[] = [];
    const route = routes[phase];
    if (!route) return steps;
    const appendTransition = (source: string) => {
      if (!route.complete && route.stoppedAt === source) {
        const target = phase === 'beforeTitle' ? '标题菜单' : '故事入口';
        return sources.problem(`流程未连接到${target}，请检查继续出口是否断开、指向错误节点或形成循环。`);
      }
      const transition = gameFlowTransition(project, source);
      if (transition === undefined) return;
      const parsed = flowTransitionSchema.safeParse(transition);
      if (!parsed.success) return sources.problem('连线过渡设置无效，请检查颜色和各阶段时长。');
      if (flowTransitionDuration(parsed.data) > 0) steps.push({ kind: 'transition', transition: parsed.data });
    };
    sources.locate({ phase });
    appendTransition(flowEntry[phase]);
    for (const step of route.steps) {
      sources.locate({ phase, stepId: step.id });
      const prepared = prepareStep(project, step, sources);
      if (prepared) steps.push(prepared);
      appendTransition(flowStepNodeId(step.id));
    }
    return steps;
  }
  const beforeTitle = compile('beforeTitle');
  const beforeNewGame = compile('beforeNewGame');
  if (entry === 'newGame' || beforeTitle.length || beforeNewGame.length) return { entry, repeat, revision, beforeTitle, beforeNewGame };
}
