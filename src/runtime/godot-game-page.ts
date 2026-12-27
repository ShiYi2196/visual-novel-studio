import { cloneData } from '../core/clone-data';
import type { GameFlowStep } from '../core/game-flow-schema';
import { gamePresetCall } from '../core/game-presets';
import type { BlueprintValue, Diagnostic, Project, StoryNode, UiComponent, VariableValue } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { findUiClickPlan, uiButtonClickPlan, uiClickPlanRows } from '../core/ui-click-plan-structure';
import { uiClickStepValues } from '../core/ui-interaction-stack-schema';
import { uiEventInActiveInstance, uiGraphOnPage, uiPageControllerProjection, uiPageLifecycleHandlers } from '../core/ui-logic';
import { uiObjectComponentHasInput } from '../core/ui-object-projection';
import { uiPageInterface, uiPageLifecyclePhases, uiPageOutputDefaults } from '../core/ui-page-interface';
import type { ResolvedUiPageOpening } from '../core/ui-page-opening';
import type { UiValueAtom } from '../core/ui-value-stack-schema';
import type { GodotButtonAction, GodotUiHandlers } from './godot-ui-button';
import { compiledButtonUses, type GodotClickPlanRuntime } from './godot-ui-click-plan';
import { projectGodotPage, type GodotUiAction } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';
import { godotPageStory } from './godot-page-story';

const gamePageActions = new Set<GodotUiAction>(['return', 'close']);

function withClickInputs(project: Project, pageId: string, components: UiComponent[], inputs: Record<string, BlueprintValue>, live = false): Project {
  if (!project.ui.clickPlans?.length || !Object.keys(inputs).length) return project;
  const plans = new Set(components.map(component => uiButtonClickPlan(project.ui, component)?.plan));
  for (const plan of plans) if (plan) for (const step of uiClickPlanRows(plan, false)) {
    if (step.kind === 'plan') plans.add(findUiClickPlan(project.ui, step.planId));
  }
  const ports = uiPageInterface(project, pageId)?.inputs;
  function resolve(atom: UiValueAtom): UiValueAtom {
    if (atom.kind !== 'pageInput' || atom.pageId !== pageId) return atom;
    const type = ports?.find(port => port.id === atom.parameterId)?.dataType;
    if (!type) return atom;
    if (live && ['string', 'number', 'boolean', 'uiTransform'].includes(type)) return atom;
    const value = inputs[atom.parameterId];
    if (type === 'string' || type === 'number' || type === 'boolean' || type === 'uiTransform' || !value) return { kind: 'literal', value };
    return { kind: 'resource', resource: type, id: String(value) };
  }
  const clickPlans = project.ui.clickPlans.map(plan => {
    if (!plans.has(plan)) return plan;
    const copy = cloneData(plan);
    const stacks = [...uiClickPlanRows(copy)].flatMap(step => uiClickStepValues(step).map(([, stack]) => stack));
    for (const port of copy.outputs ?? []) stacks.push(port.value);
    for (const stack of stacks) {
      const { base } = stack;
      if (base.kind === 'template') base.parts = base.parts.map(part => typeof part === 'string' ? part : resolve(part));
      else if (base.kind === 'select') {
        base.condition = resolve(base.condition);
        base.whenTrue = resolve(base.whenTrue);
        base.whenFalse = resolve(base.whenFalse);
      } else stack.base = resolve(base);
    }
    return copy;
  });
  return { ...project, ui: { ...project.ui, clickPlans } };
}

function clickEntries(button: GodotButtonAction) {
  const entries = [...(button.beforeConfirmation ?? []), ...(button.events ?? [])];
  function collect(steps: GodotClickPlanRuntime['steps']) {
    for (const step of steps) {
      if (step.kind === 'events') entries.push(...step.events.map(event => event.entry));
      if (step.kind === 'plan') collect(step.plan.steps);
      if (step.kind === 'condition' || step.kind === 'dialog') {
        for (const branch of step.branches) collect(branch.steps);
      }
    }
  }
  if (button.clickPlan) collect(button.clickPlan.steps);
  return entries;
}

export function prepareGodotGamePage(project: Project, node: Extract<StoryNode, { kind: 'minigame' }>,
  requireMedia: GodotMediaRequest, warnings: Diagnostic[], values: Record<string, VariableValue>, events: GodotUiHandlers) {
  const call = gamePresetCall(project, node);
  return prepareGodotCalledPage(project, node.id, call, requireMedia, warnings, values, events);
}

type PageData = Pick<ReturnType<typeof gamePresetCall>, 'pageId' | 'inputs' | 'outputs'> & {
  startup?: Pick<Extract<GameFlowStep, { kind: 'page' }>, 'completion' | 'allowSkip'>;
};

export function prepareGodotCalledPage(project: Project, owner: string, call: PageData,
  requireMedia: GodotMediaRequest, warnings: Diagnostic[], values: Record<string, VariableValue>, events: GodotUiHandlers, opening?: ResolvedUiPageOpening) {
  const playback = godotPageStory(project, owner, call.pageId, call.inputs);
  return events.forGamePage(() => preparePage(project, call, requireMedia, warnings, values,
    { ...events, playStory: playback.click, clickInputs: call.inputs }, playback.playbacks, opening), playback);
}

function preparePage(project: Project, { pageId, inputs, outputs, startup }: PageData,
  requireMedia: GodotMediaRequest, warnings: Diagnostic[], values: Record<string, VariableValue>, events: GodotUiHandlers,
  playbacks: ReturnType<typeof godotPageStory>['playbacks'], opening?: ResolvedUiPageOpening) {
  const page = project.ui.customPages.find(item => item.id === pageId)!;
  const definition = uiPageInterface(project, pageId);
  const projection = uiPageControllerProjection(project, pageId);
  const components = new Map(projection.components.map(component => [component.id, component]));
  function fail(component: UiComponent | undefined, reason: string): never {
    const owner = component?.objectId ? components.get(component.objectId) : undefined;
    const object = owner?.name ? `对象「${owner.name}」` : '';
    const target = component ? `控件「${component.name || component.text || '未命名'}」（${component.id}）` : '';
    throw new Error(`页面「${page.name}」${object}${target}${reason.replace(/。+$/, '')}。`);
  }
  for (const issue of projection.problems) fail(components.get(issue.ownerId), `的控制器配置有误，${issue.message}`);
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  function checkShow(graphId?: string, component?: UiComponent) {
    if (graphId && !graphs.get(graphId)?.nodes.some(item => item.type === 'event')) {
      fail(component, `的显示蓝图「${graphId}」缺少入口`);
    }
  }
  checkShow(page.onShowBlueprintId);
  for (const component of projection.components) checkShow(component.events?.onShow, component);
  for (const graph of graphs.values()) {
    if (graph.uiPageId !== pageId || !uiGraphOnPage(project, graph, pageId)) continue;
    const wired = new Set(graph.links.map(link => link.fromNodeId));
    for (const entry of graph.nodes) {
      if ((entry.type !== 'eventClick' && entry.type !== 'eventVideo' && entry.type !== 'eventSpine') || !wired.has(entry.id) || !uiEventInActiveInstance(project, entry)) continue;
      const target = String(entry.properties.componentId ?? '未指定');
      if (entry.type === 'eventClick' && components.get(target)?.kind !== 'button') fail(undefined, `的蓝图「${graph.name}」点击事件「${entry.name}」找不到按钮「${target}」`);
      if (entry.type === 'eventVideo' && components.get(target)?.kind !== 'video') fail(undefined, `的蓝图「${graph.name}」视频事件「${entry.name}」找不到视频控件「${target}」`);
      if (entry.type === 'eventSpine' && components.get(target)?.kind !== 'spine') fail(undefined, `的蓝图「${graph.name}」骨骼动画事件「${entry.name}」找不到骨骼控件「${target}」`);
    }
  }

  const clickProblems = new Map<string, string>();
  const scoped = withClickInputs(project, pageId, projection.components, inputs, !!opening);
  const view = projectGodotPage(scoped, pageId, 'gamePage', requireMedia, warnings, values, events, projection, {
    inputs,
    eventProblem(component, reason) {
      if (!component) fail(undefined, reason);
      clickProblems.set(component.id, reason);
    },
  });
  const layers = view.layers(view.rows, gamePageActions);
  const detached = opening?.wait === false;
  const lifecycle: Record<string, number[]> = {};
  if (detached) {
    for (const phase of Object.keys(uiPageLifecyclePhases)) {
      const handlers = uiPageLifecycleHandlers(project, pageId, phase).filter(source =>
        graphs.get(source.graphId)?.links.some(link => link.fromNodeId === source.nodeId));
      if (handlers.length) lifecycle[phase] = events.bind(pageId, handlers, 'lifecycle');
    }
  }
  const fields = view.fields();
  const onShow = view.onShow();
  const buttons = new Map(layers.map(layer => [layer.id, layer.button]));
  const programs = events.data()?.entries ?? [];
  const closesPage = (entry: number) => programs[entry]?.blocks.some(block => block.statements.some(statement =>
    statement.kind === 'effect' && statement.effectId === 'writePageOutputs' && statement.args.length === 4));
  const hasOperation = (entry: number) => programs[entry]?.blocks.some(block => block.statements.some(statement =>
    statement.kind === 'effect' || statement.kind === 'callGraph' || statement.kind === 'suspend'));
  let canClose = !!startup && (startup.completion !== 'close' || startup.allowSkip)
    || !!opening && (opening.autoClose > 0 || opening.closeOnEscape)
    || !!fields.keys && Object.values(fields.keys).some(entries => entries.some(closesPage))
    || !!fields.timers?.some(timer => closesPage(timer.entry))
    || layers.some(layer => !layer.loop && layer.videoEvents?.ended?.some(closesPage))
    || layers.some(layer => layer.spine?.loop === false && layer.spine.autoplay !== false && (layer.spine.speed ?? 1) > 0
      && layer.spine.animation !== '' && layer.spineEvents?.completed?.some(closesPage));
  for (const { component, visible, state } of view.rows) {
    if (!visible || !uiObjectComponentHasInput(component)) continue;
    const button = buttons.get(component.id);
    const problem = clickProblems.get(component.id);
    if (state !== 'disabled') {
      if (!button) fail(component, '无法接收操作，请检查控件类型、可见范围和布局');
      if (button.action === 'unsupported') fail(component, problem ?? '缺少可执行的点击操作');
      const entries = clickEntries(button);
      if (button.action === 'blueprint' && !button.clickPlan && !button.triggers && !entries.some(hasOperation)) {
        fail(component, '的点击事件没有连接可执行的操作');
      }
      canClose ||= compiledButtonUses(button, 'return') || compiledButtonUses(button, 'close') || entries.some(closesPage);
    }
    if (problem) view.warn(component, problem);
  }
  if (detached && playbacks.length) fail(undefined, '中的「进入剧情」需要等待页面关闭，请改用等待页或移除该操作');
  if (!canClose && !(detached && opening.input !== 'block') && !playbacks.some(item => item.mode === 'jump')) fail(undefined, '缺少可用的退出操作，请添加返回按钮，或将点击、按键、定时、非循环视频结束或非循环骨骼动画完成事件连接到「关闭页面」');

  if (page.backgroundId) requireMedia(page.backgroundId, 'image');
  for (const port of definition?.inputs ?? []) {
    const value = inputs[port.id];
    if (port.dataType === 'asset' && typeof value === 'string' && value && project.assets.some(asset => asset.id === value && asset.kind === 'image')) {
      requireMedia(value, 'image');
    }
  }
  return {
    page: { ...fields, inputs, outputs: uiPageOutputDefaults(project, pageId), layout: view.layout, layers, ...(playbacks.length && { playbacks }),
      ...(opening && { opening }), ...(Object.keys(lifecycle).length && { lifecycle }),
      ...(page.backgroundId && { background: page.backgroundId }), ...(page.background && { backgroundColor: page.background }), onShow },
    outputs: outputs.map(({ id, variable, fallback }) => ({ id, variableId: variable.id, fallback })),
  };
}
