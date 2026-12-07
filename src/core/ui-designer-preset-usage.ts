import { blueprintInputValue, blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from './blueprint';
import { availableBlueprintName, blueprintCommandReference } from './blueprint-names';
import { effectiveUiTheme, inheritanceReaches, type BlueprintGraph, type BlueprintNode, type Project, type UiAnimationClip } from './model';
import { requireProjectFormat, uiAnimationPresetProjectFormat } from './project-format';
import { sameProjectValue } from './project-history';
import { projectReferences } from './project-references';
import { projectGraphs } from './project-resources';
import { uiAnimationClipProblems, uiAnimationInitial } from './ui-animation-clips';
import { applyUiAnimationPresetValue, customUiAnimationPresetSchema, findUiAnimationPreset, isBuiltinUiAnimationPresetId, uiAnimationPresets, uiAnimationPresetSchema, type UiAnimationPreset } from './ui-animation-presets';
import { uiOffersDisplayState } from './ui-author-state';
import { uiActionAvailable, uiActionHostProblem } from './ui-availability';
import { uiBlueprintObjectInput, uiBlueprintObjectTarget } from './ui-blueprint-object-reference';
import { uiClickStepsMount } from './ui-click-plan-structure';
import { assertUnlocked, templatePage } from './ui-component-templates';
import { isConfirmationPage } from './ui-confirmation';
import { uiControllerPageInputs } from './ui-controller-page-ports';
import { resolveUiDesignControllerPage, uiDesignPageSnapshot } from './ui-design-page-preview';
import { ownsUiEventGraph, uiClickHandlers, uiPageControllerProjection, uiPageShowGraphIds } from './ui-logic';
import { componentName } from './ui-names';
import { isUiPageMedia } from './ui-page-media-kind';
import { uiPage } from './ui-pages';
import { listUiParameterBindings } from './ui-parameter-links';
import { uiProperties, uiPropertyApplies } from './ui-properties';
import { uiPropertyControlFor } from './ui-property-control';
import { uiRepeatRow } from './ui-repeat';

export type DesignerPresetTrigger = 'show' | 'click';
export interface DesignerPresetUsage {
  projectId: string; pageId: string; uiInstanceId?: string; selectedId: string; componentId: string; presetId: string;
  trigger: DesignerPresetTrigger; clickComponentId?: string; graphId: string; nodeId: string; eventId: string; detachProblem?: string;
}

function selection(project: Project, pageId: string, selectedId: string, trigger: DesignerPresetTrigger) {
  if (trigger !== 'click' && trigger !== 'show') throw new Error('请选择显示页面或点击对象作为触发方式。');
  const page = templatePage(project, pageId), selected = page?.components.find(item => item.id === selectedId);
  if (!page || !selected || uiPage(project, pageId)?.disabled) throw new Error('当前页面、方案或选中对象不存在或已停用。');
  if (page.components.filter(item => item.id === selectedId).length !== 1) throw new Error('所选对象编号重复，请先修复页面。');
  assertUnlocked(page, selected);
  const target = selected.objectId ? page.components.find(item => item.id === selected.objectId && item.page === selected.page && item.kind === 'panel' && item.objectRoot && !item.objectId) : selected;
  if (!target || selected.page !== page.page || isUiPageMedia(selected) || !uiOffersDisplayState(project, page.components)(target) || uiRepeatRow(page.components, target)) throw new Error('请选择可单独定位的显示对象；纯逻辑、页面媒体和重复记录不能作为动画目标。');
  const projected = uiPageControllerProjection(project, pageId).components;
  const display = projected.find(item => item.id === target.id);
  if (!display) throw new Error('当前页面没有此显示对象。');
  const buttons = trigger === 'click' ? projected.filter(item => item.kind === 'button' && (item.id === target.id || item.objectId === target.id)) : [];
  const button = buttons.at(0);
  if (trigger === 'click') {
    const authored = button && page.components.find(item => item.id === button.id && item.kind === 'button');
    if (buttons.length !== 1 || !authored || uiRepeatRow(page.components, authored)) throw new Error('该对象没有唯一的点击交互；不会借用子对象或重复行的按钮。');
    assertUnlocked(page, authored);
    if (button.clickMode === 'replace') throw new Error('该按钮使用替换点击模式，不会接收页面点击事件。请在原事件图中编辑。');
    if (!uiClickStepsMount(button) && button.action && (!uiActionAvailable(effectiveUiTheme(project.ui), button.action) || uiActionHostProblem(button.action, button.page, isConfirmationPage(project, pageId)))) throw new Error('该按钮的操作在当前页面不可用，不能触发动画。');
  }
  return { pageId, uiInstanceId: pageId.startsWith('ui:') ? project.ui.activeInstanceId ?? 'base' : undefined, selectedId, target, display, authored: page.components, projected, button, trigger };
}
type Selection = ReturnType<typeof selection>;

export function designerPresetClickAvailable(project: Project, pageId: string, componentId: string): boolean {
  try { selection(project, pageId, componentId, 'click'); return true; } catch { return false; }
}

function reachable(graph: BlueprintGraph, entry: BlueprintNode) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node])), next = new Map<string, string[]>();
  for (const link of graph.links) if (nodes.get(link.fromNodeId)?.pins.some(pin => pin.id === link.fromPinId && pin.dataType === 'exec' && pin.direction === 'output')) {
    const outgoing = next.get(link.fromNodeId);
    if (outgoing) outgoing.push(link.toNodeId); else next.set(link.fromNodeId, [link.toNodeId]);
  }
  const seen = new Set([entry.id]);
  for (const id of seen) for (const following of next.get(id) ?? []) seen.add(following);
  return graph.nodes.filter(node => seen.has(node.id));
}

interface Match { graph: BlueprintGraph; event: BlueprintNode; node: BlueprintNode; uncertain: boolean }
function* descendantScopes(project: Project, scope: Selection) {
  const schemes = project.ui.instances ?? [];
  if (!scope.uiInstanceId || scope.uiInstanceId === 'base') return;
  for (const scheme of schemes) {
    if (scheme.id === scope.uiInstanceId || !inheritanceReaches(schemes, scheme.id, scope.uiInstanceId, instance => instance.baseUiId)) continue;
    const child = { ...project, ui: { ...project.ui, activeInstanceId: scheme.id } };
    const projected = uiPageControllerProjection(child, scope.pageId).components;
    const button = scope.button && projected.find(item => item.kind === 'button' && item.id === scope.button!.id);
    if (scope.trigger === 'click' && (!button || button.clickMode === 'replace')) continue;
    yield { child, name: scheme.name, selection: { ...scope, projected, button } };
  }
}
function matches(project: Project, scope: Selection, presetId: string): Match[] {
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const handlers: { graphId: string; nodeId?: string }[] = scope.trigger === 'click' ? uiClickHandlers(project, scope.pageId, scope.button!.id, scope.projected).filter(handler => handler.source !== 'action' || !uiClickStepsMount(scope.button!))
    : uiPageShowGraphIds(project, scope.pageId).map(graphId => ({ graphId }));
  return handlers.flatMap(({ graphId, nodeId }) => {
    const graph = graphs.get(graphId), event = graph?.nodes.find(node => nodeId ? node.id === nodeId : node.type === 'event');
    if (!graph || !event || !graph.nodes.some(node => node.type === 'playUiAnimationPreset' && node.properties.presetId === presetId)) return [];
    return reachable(graph, event).flatMap(node => {
      if (node.type !== 'playUiAnimationPreset' || node.properties.presetId !== presetId) return [];
      const linked = graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'componentId');
      const source = linked && uiBlueprintObjectInput(graph, node, 'componentId');
      const target = linked ? source && uiBlueprintObjectTarget(project, graph, source)?.id : blueprintInputValue(node, 'componentId');
      const uncertain = linked && !target;
      return uncertain || target === scope.target.id ? [{ graph, event, node, uncertain }] : [];
    });
  });
}

function validPreset(project: Project, presetId: string) {
  const preset = findUiAnimationPreset(project.ui, presetId);
  return uiAnimationPresets(project.ui).filter(item => item.id === presetId).length === 1 && (isBuiltinUiAnimationPresetId(presetId) ? uiAnimationPresetSchema : customUiAnimationPresetSchema).safeParse(preset).success ? preset : undefined;
}

function hasOtherCaller(project: Project, graphId: string) {
  if (projectReferences(project).some(ref => ref.kind === 'graph' && ref.id === graphId && ref.role === 'use' && ref.path[0] !== 'contentBrowser')) return true;
  const graphs = projectGraphs(project), sources = [project.scriptText?.content ?? '', ...project.effects.flatMap(effect => effect.commands),
    ...graphs.flatMap(graph => graph.nodes.flatMap(node => node.type === 'sceneAction' && typeof node.properties.command === 'string' ? [node.properties.command] : []))];
  return sources.some(source => source.split(/\r?\n/).some(row => blueprintCommandReference(graphs, row.replace(/^(\s*[@／/](?:蓝图|通用蓝图|场景蓝图))\s+/, '$1：'))?.id === graphId));
}

function staticUsageProblem(project: Project, scope: Selection, preset: UiAnimationPreset | undefined, found: Match) {
  const { graph, event, node, uncertain } = found;
  if (uncertain) return '这个事件以动态参数选择动画目标，不能确定是当前对象；请查看事件图。';
  if (!ownsUiEventGraph(project, graph, scope.pageId) || graph.uiInstanceId !== scope.uiInstanceId) return '此引用来自其他方案或共享事件图，请在来源处编辑。';
  if (!preset) return '共享预设已不存在、编号重复或曲线无效，请先核对事件图。';
  const wire = graph.links[0];
  if (graph.kind !== 'ui' || graph.script || graph.componentDefinition || graph.native || graph.timeline || graph.timelineComponent || graph.actionModule
    || graph.exposedInputs.length || graph.exposedOutputs.length || graph.links.length !== 1 || !wire || wire.fromNodeId !== event.id || wire.fromPinId !== 'exec' || wire.toNodeId !== node.id || wire.toPinId !== 'exec_in'
    || event.type !== (scope.trigger === 'show' ? 'event' : 'eventClick') || graph.nodes.some(item => item !== node && item !== event && item.type !== 'comment')) return '事件图含参数、额外入口或其他接线，不能证明替换只影响这一次播放；请手动编辑。';
  const speed = blueprintInputValue(node, 'speed') ?? 1;
  if ((blueprintInputValue(node, 'duration') ?? -1) !== -1 || typeof speed !== 'number' || !Number.isFinite(speed) || speed < .01 || typeof (blueprintInputValue(node, 'wait') ?? true) !== 'boolean') return '播放时长或倍速不能直接沿用到本页片段，请在事件图中编辑。';
  if (hasOtherCaller(project, graph.id)) return '此事件图还被其他入口引用，不能只替换当前用法。';
  for (const { child, selection, name } of descendantScopes(project, scope)) if (matches(child, selection, preset.id).some(match => match.graph.id === graph.id && match.node.id === node.id)) return `派生方案“${name}”也会执行此引用，不能只替换当前方案的用法。`;
  const oldBindings = listUiParameterBindings(project, scope.target.id, scope.pageId);
  const driven = preset.tracks.find(({ property }) => scope.display.transformInput || uiPropertyControlFor(project, scope.display, property)
    || Object.hasOwn(uiControllerPageInputs(scope.display) ?? {}, property) || oldBindings.some(binding => binding.property === property));
  if (driven) return `“${uiProperties[driven.property].name}”的底值由参数或页面输入驱动；本页片段会写入绝对值，请保留共享预设。`;
}

function describe(project: Project, scope: Selection, presetId: string, found: Match, count: number): DesignerPresetUsage {
  const detachProblem = count > 1 ? '此触发存在多处或动态预设引用，请在事件图中选择具体节点。' : staticUsageProblem(project, scope, validPreset(project, presetId), found);
  return { projectId: project.id, pageId: scope.pageId, uiInstanceId: scope.uiInstanceId, selectedId: scope.selectedId, componentId: scope.target.id, presetId,
    trigger: scope.trigger, clickComponentId: scope.button?.id, graphId: found.graph.id, eventId: found.event.id, nodeId: found.node.id, ...(detachProblem && { detachProblem }) };
}

export function designerPresetUsage(project: Project, pageId: string, componentId: string, presetId: string, trigger: DesignerPresetTrigger): DesignerPresetUsage | undefined {
  let scope: Selection;
  try { scope = selection(project, pageId, componentId, trigger); } catch { return; }
  const found = matches(project, scope, presetId);
  return found.length ? describe(project, scope, presetId, found[0], found.length) : undefined;
}

export function applyDesignerPresetUsage(project: Project, pageId: string, componentId: string, presetId: string, trigger: DesignerPresetTrigger): DesignerPresetUsage & { created: boolean } {
  const scope = selection(project, pageId, componentId, trigger), preset = validPreset(project, presetId);
  if (!preset) throw new Error('共享动画预设不存在、编号重复或曲线无效。');
  if (!preset.tracks.every(track => uiPropertyApplies(scope.display, track.property, project))) throw new Error('当前对象不支持此预设的全部属性。');
  const found = matches(project, scope, presetId);
  if (found.length) {
    const usage = describe(project, scope, presetId, found[0], found.length);
    if (found.length > 1 || found[0].uncertain) throw new Error(usage.detachProblem);
    return { ...usage, created: false };
  }
  for (const { child, selection, name } of descendantScopes(project, scope)) {
    const target = selection.projected.find(item => item.id === scope.target.id), button = selection.button;
    if (!target || uiRepeatRow(selection.projected, target) || !preset.tracks.every(track => uiPropertyApplies(target, track.property, child)) || button && button.id !== target.id && button.objectId !== target.id) throw new Error(`派生方案“${name}”会继承此事件，但该方案的目标或点击对象不兼容；请先核对。`);
    if (matches(child, selection, presetId).length) throw new Error(`派生方案“${name}”已有该预设事件；继续会重复触发，请先在来源方案核对。`);
  }
  if (projectGraphs(project).length >= 256) throw new Error('蓝图数量已达到上限。');
  const clean = (name: string) => name.replace(/[\r\n:：，,;；=【】@/／#]/gu, ' ').trim().slice(0, 40);
  const label = trigger === 'show' ? '页面显示时' : '点击对象时';
  const graph = createBlueprintGraph('ui', availableBlueprintName(project, `${clean(componentName(scope.target))} · ${label} · ${clean(preset.name)}`));
  graph.uiPageId = pageId; if (scope.uiInstanceId) graph.uiInstanceId = scope.uiInstanceId;
  const event = trigger === 'show' ? graph.nodes[0] : blueprintNodeDefaults('eventClick');
  if (scope.button) Object.assign(event.properties, { componentId: scope.button.id, uiInstanceId: scope.uiInstanceId ?? '' });
  Object.assign(event, { x: 60, y: 60, name: label });
  const node = blueprintNodeDefaults('playUiAnimationPreset'); Object.assign(node.properties, { componentId: scope.target.id, presetId, wait: false });
  Object.assign(node, { x: 390, y: 60 }); graph.nodes = [event, node];
  const problem = connectBlueprintPins(graph, event.id, 'exec', node.id, 'exec_in'); if (problem) throw new Error(problem);
  const staged = { ...project, blueprints: [...project.blueprints, graph] };
  const usage = describe(staged, scope, presetId, { graph, event, node, uncertain: false }, 1);
  project.blueprints.push(graph); requireProjectFormat(project, uiAnimationPresetProjectFormat);
  return { ...usage, created: true };
}

function clipMatchesPreset(project: Project, scope: Selection, clip: UiAnimationClip, preset: UiAnimationPreset) {
  if (clip.duration !== preset.duration || clip.tracks.length !== preset.tracks.length) return false;
  const component = resolveUiDesignControllerPage(project, scope.authored, scope.pageId).components.find(item => item.id === scope.target.id);
  if (!component) return false;
  const design = uiDesignPageSnapshot(project, component).component;
  return preset.tracks.every(({ property, keys }) => {
    const track = clip.tracks.find(item => item.componentId === scope.target.id && item.property === property);
    const base = uiAnimationInitial(design, property), pad = keys[0].time > 0 ? 1 : 0;
    return !!track && track.keys.length === keys.length + pad && (!pad || track.keys[0].time === 0 && track.keys[0].value === base && track.keys[0].easing === 'linear')
      && keys.every((key, index) => { const actual = track.keys[index + pad]; return actual.time === key.time && actual.easing === key.easing && actual.value === applyUiAnimationPresetValue(property, base, key.value); });
  });
}

export function detachDesignerPresetUsage(project: Project, usage: DesignerPresetUsage, clip: UiAnimationClip) {
  const scope = selection(project, usage.pageId, usage.selectedId, usage.trigger), found = matches(project, scope, usage.presetId);
  const match = found.find(item => item.graph.id === usage.graphId && item.event.id === usage.eventId && item.node.id === usage.nodeId);
  if (usage.projectId !== project.id || scope.uiInstanceId !== usage.uiInstanceId || scope.target.id !== usage.componentId || scope.button?.id !== usage.clickComponentId || !match) throw new Error('页面、方案、对象或预设事件已变化，请重新选择要替换的引用。');
  const { detachProblem } = describe(project, scope, usage.presetId, match, found.length); if (detachProblem) throw new Error(detachProblem);
  const stored = project.ui.animations?.filter(item => item.id === clip.id) ?? [], preset = findUiAnimationPreset(project.ui, usage.presetId)!;
  if (stored.length !== 1 || !sameProjectValue(stored[0], clip) || clip.pageId !== scope.pageId || (clip.uiInstanceId ?? (scope.uiInstanceId ? 'base' : undefined)) !== scope.uiInstanceId
    || !clipMatchesPreset(project, scope, clip, preset)) throw new Error('请选择当前页面、方案和对象上由此预设复制且曲线未改动的片段。');
  const problem = uiAnimationClipProblems(project, clip)[0]; if (problem) throw new Error(problem);
  const { graph, node } = match, replacement = blueprintNodeDefaults('playUiAnimation');
  Object.assign(replacement, { id: node.id, x: node.x, y: node.y, collapsed: node.collapsed });
  Object.assign(replacement.properties, { animationId: clip.id, speed: blueprintInputValue(node, 'speed') ?? 1, wait: blueprintInputValue(node, 'wait') ?? true });
  graph.nodes[graph.nodes.indexOf(node)] = replacement;
  return { graphId: graph.id, nodeId: node.id, clipId: clip.id };
}
