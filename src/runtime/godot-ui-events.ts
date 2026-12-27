import { blueprintPin } from '../core/blueprint';
import { blueprintCapabilityNames, blueprintEnvironments } from '../core/blueprint-capability-types';
import { blueprintExecutionCycleNode } from '../core/blueprint-execution-ports';
import { blueprintStatePageId, blueprintStateScope, blueprintStateVariable } from '../core/blueprint-state';
import type { LoweredBlueprintGraph } from '../core/blueprints/ir';
import { lowerBlueprintGraph } from '../core/blueprints/lowering';
import { componentBlueprintTransactionLimits } from '../core/component-transaction-blueprint';
import type { BlueprintGraph, BlueprintNode, BlueprintValue, Project, UiComponent } from '../core/model';
import { isReusableBlueprint, isTimelineResource, projectGraphs } from '../core/project-resources';
import { checkSynchronousGraphBudget } from '../core/runtime-component-transaction';
import { uiEventInActiveInstance, uiGraphOnPage, uiPageComponents, type UiClickHandler } from '../core/ui-logic';
import { uiShortcutKey } from '../core/ui-shortcuts';
import { isUiButtonEvent, uiButtonEvents, type UiButtonEvent } from '../core/ui-button-events';
import { uiSpineEvents, type UiSpineEvent } from '../core/ui-spine';
import { uiPlaybackLocations, uiPlaybackRowProblem, uiPlaybackSystemPages } from '../core/ui-player-capabilities';
import { uiVideoEvents, type UiVideoEvent } from '../core/ui-video';
import type { UiValueStack } from '../core/ui-value-stack-schema';
import { godotUiStackValue, type ClickOutputs, type GodotClickValue } from './godot-ui-value';
import { godotUiProperties } from './godot-ui-properties';
import { godotAnimationWaits } from './godot-ui-animations';
import { isGodotAudioNode, type GodotUiAudioUsage } from './godot-ui-audio';
import { godotMediaFormats, type GodotMediaRequest } from './godot-visuals';
import { godotUiPageSlots } from './godot-ui-interface';
import { expandGodotClickPlanCalls } from './godot-ui-plan-graph';
import type { GodotConfirmation } from './godot-ui-button';
import type { GodotPageStory } from './godot-page-story';

type EventSource = Pick<UiClickHandler, 'graphId' | 'nodeId'> & { inputs?: Record<string, UiValueStack> };
export type GodotUiEventCall = { entry: number; inputs?: Record<string, GodotClickValue> };
type EventTrigger = 'show' | 'click' | 'key' | 'timer' | 'lifecycle' | UiButtonEvent | UiVideoEvent | UiSpineEvent;
type PageTimer = { entry: number; interval: number; repeat: boolean };
const componentEventTypes = { button: 'eventButton', video: 'eventVideo', spine: 'eventSpine' } as const;

export function godotPageKey(key: unknown) {
  const mapped = typeof key === 'string' ? uiShortcutKey(key) : undefined;
  if (!mapped || /^K_F[234568]$/.test(mapped)) return;
  return mapped.slice(2).toUpperCase();
}

export function missingUiCapability(graph: BlueprintGraph) {
  return graph.requiredCapabilities?.find(capability => !blueprintEnvironments.ui.includes(capability));
}

function eventGraph(graph: BlueprintGraph, entry: BlueprintNode) {
  const missing = missingUiCapability(graph);
  if (missing) throw new Error(`需要${blueprintCapabilityNames[missing]}，当前页面不提供此能力`);
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  if (nodes.size !== graph.nodes.length) throw new Error('节点标识重复');
  const outgoing = new Map<string, typeof graph.links>();
  const inputs = new Map<string, typeof graph.links>();
  for (const link of graph.links) {
    const output = nodes.get(link.fromNodeId)?.pins.find(pin => pin.id === link.fromPinId);
    const input = nodes.get(link.toNodeId)?.pins.find(pin => pin.id === link.toPinId);
    if (!output || !input || output.direction !== 'output' || input.direction !== 'input' || (output.dataType === 'exec') !== (input.dataType === 'exec')) {
      throw new Error('含有失效的连线');
    }
    const execution = output.dataType === 'exec';
    const edges = execution ? outgoing : inputs;
    const owner = execution ? link.fromNodeId : link.toNodeId;
    const links = edges.get(owner) ?? [];
    links.push(link);
    edges.set(owner, links);
  }
  const selected = new Set([entry.id]);
  const included = new Set<typeof graph.links[number]>();
  for (const id of selected) for (const link of outgoing.get(id) ?? []) {
    included.add(link);
    selected.add(link.toNodeId);
  }
  for (const id of selected) for (const link of inputs.get(id) ?? []) {
    const source = nodes.get(link.fromNodeId)!;
    if (!selected.has(source.id) && source.pins.some(pin => pin.dataType === 'exec')) {
      throw new Error('数据来自当前事件无法执行的节点，请检查执行线');
    }
    included.add(link);
    selected.add(source.id);
  }
  const result = { ...graph, nodes: graph.nodes.filter(node => selected.has(node.id)).map(node => node === entry && node.type !== 'event'
    ? { ...node, type: 'event' as const } : node), links: graph.links.filter(link => included.has(link)) };
  if (entry.type !== 'eventVideo' && entry.type !== 'eventSpine' && entry.type !== 'eventPage') return result;
  const prefix = entry.type === 'eventPage' ? 'page:' : entry.type === 'eventSpine' ? 'spine:' : 'video:';
  result.exposedInputs = [...graph.exposedInputs];
  for (const pin of entry.pins) {
    if (pin.dataType === 'exec' || !result.links.some(link => link.fromNodeId === entry.id && link.fromPinId === pin.id)) continue;
    const inputId = prefix + pin.id;
    result.exposedInputs.push(blueprintPin(inputId, pin.name, 'input', pin.dataType));
    result.nodes.push({ ...entry, id: inputId, type: 'getInput', properties: { inputId }, pins: [blueprintPin('value', pin.name, 'output', pin.dataType)] });
    result.links = result.links.map(link => link.fromNodeId === entry.id && link.fromPinId === pin.id
      ? { ...link, fromNodeId: inputId, fromPinId: 'value' } : link);
  }
  return result;
}

export function godotUiEvents(project: Project, confirm?: (call: NonNullable<UiComponent['confirmBeforeClick']>) => GodotConfirmation,
  mediaPages: ReadonlySet<string> = uiPlaybackSystemPages(project)) {
  const systemProperties = godotUiProperties(project, false, mediaPages);
  const gameProperties = godotUiProperties(project, true);
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const entries: LoweredBlueprintGraph[] = [];
  const helpers = new Map<string, LoweredBlueprintGraph>();
  const timed = new WeakSet<LoweredBlueprintGraph>();
  const audio = new WeakMap<LoweredBlueprintGraph, GodotUiAudioUsage[]>();
  const componentEvents = new Map<string, Map<string, Map<string, EventSource[]>>>();
  const indices = new Map<string, number>();
  const limits = componentBlueprintTransactionLimits;
  let gamePage: GodotPageStory | boolean = false;
  let layout: { pageId: string; properties: ReturnType<typeof systemProperties>; omittedShows: Set<string> } | undefined;
  const properties = (pageId: string) => gamePage ? gameProperties(pageId)
    : layout?.pageId === pageId ? layout.properties : systemProperties(pageId);

  function forLayout<Result>(pageId: string, included: ReadonlySet<string>, prepare: () => Result): Result {
    const previous = layout;
    const components = uiPageComponents(project, pageId);
    const omittedShows = new Set<string>();
    for (const component of components) {
      const id = component.events?.onShow;
      if (id && !included.has(component.id) && graphs.get(id)?.uiPageId !== pageId) omittedShows.add(id);
    }
    if (omittedShows.size) {
      const pageShow = pageId.startsWith('ui:') ? project.ui.instances?.find(instance => instance.id === project.ui.activeInstanceId)?.blueprintId
        : project.ui.customPages.find(page => page.id === pageId)?.onShowBlueprintId;
      if (pageShow) omittedShows.delete(pageShow);
      for (const component of components) if (included.has(component.id) && component.events?.onShow) omittedShows.delete(component.events.onShow);
    }
    layout = { pageId, properties: systemProperties(pageId, included), omittedShows };
    try { return prepare(); } finally { layout = previous; }
  }

  function forGamePage<Result>(prepare: () => Result, playback?: GodotPageStory): Result {
    const previous = gamePage;
    gamePage = playback ?? true;
    try { return prepare(); } finally { gamePage = previous; }
  }

  function checkpoint() {
    const start = entries.length;
    const retained = new Set(helpers.keys());
    return () => {
      entries.length = start;
      for (const [key, index] of indices) if (index >= start) indices.delete(key);
      for (const id of helpers.keys()) if (!retained.has(id)) helpers.delete(id);
    };
  }

  function compile(graph: BlueprintGraph, entry: BlueprintNode, pending: Map<string, LoweredBlueprintGraph>, stack: Set<string>, pageId?: string) {
    if (stack.has(graph.id)) throw new Error('包含递归调用');
    if (stack.size >= limits.callDepth || pending.size + stack.size >= limits.graphs) throw new Error('界面调用层次或数量超出上限');
    const source = eventGraph(graph, entry);
    checkSynchronousGraphBudget(source);
    if (blueprintExecutionCycleNode(source)) throw new Error('存在循环连线，请使用计数循环');
    const expanded = expandGodotClickPlanCalls(project, source, pageId);
    const selected = expanded === source ? source : eventGraph(expanded, expanded.nodes.find(node => node.id === entry.id)!);
    if (expanded !== source) checkSynchronousGraphBudget(selected);
    for (const node of selected.nodes) {
      if (node.type === 'preventPageClose' && (entry.type !== 'eventPage' || entry.properties.phase !== 'closeRequested')) {
        throw new Error('「阻止本次关闭」只能连接到本页的请求关闭事件');
      }
      if (entry.type === 'eventPage' && entry.properties.phase === 'closed' && (node.properties.scope === 'page'
        || ['getPageInput', 'getPageOutput', 'setPageOutput', 'closeUiPage', 'preventPageClose', 'setUiProperty', 'resetUiProperty',
          'getUiProperty', 'getUiDefault', 'playStory', 'confirmMessage'].includes(node.type))) {
        throw new Error('页面关闭完成时只能读取关闭结果并更新作品状态');
      }
      if (isGodotAudioNode(node) && (selected.kind !== 'ui' || !selected.uiPageId)) {
        throw new Error('音频操作需要在所属页面的事件图中使用，不能从独立函数访问页面音源');
      }
      if (node.type === 'getVariable' || node.type === 'setVariable') {
        const variable = blueprintStateVariable(project, selected, node);
        if (pageId && pageId === project.gameRuntime?.pageId && blueprintStateScope(project, node) === 'page') {
          throw new Error('常驻画布不使用当前剧情页的局部变量，请改用作品参数');
        }
        if (blueprintStateScope(project, node) === 'page' && (graph.kind !== 'ui' || !graph.uiPageId || blueprintStatePageId(graph, node) !== graph.uiPageId)) {
          throw new Error('页面变量只能在所属页面的事件图中读写，请给独立函数传入参数');
        }
        if (!variable || 'source' in variable && variable.source) throw new Error('变量已失效或使用了外部来源');
      }
      if (node.type !== 'callFunction' && node.type !== 'callMacro') continue;
      const target = graphs.get(String(node.properties.graphId));
      if (!target || !isReusableBlueprint(target) || node.properties.wait === false || node.properties.actorTransitions) {
        throw new Error('只能调用独立函数和用户节点，并等待调用完成');
      }
      if (helpers.has(target.id) || pending.has(target.id)) continue;
      const roots = target.nodes.filter(item => item.type === 'event');
      if (roots.length !== 1) throw new Error(`「${target.name}」缺少唯一的调用入口`);
      pending.set(target.id, compile(target, roots[0], pending, new Set(stack).add(graph.id)));
    }
    const prepared = selected.kind === 'ui' && selected.uiPageId ? properties(selected.uiPageId).program(selected) : { graph: selected };
    const uiPageSlots = godotUiPageSlots(project, prepared.graph, !!gamePage, confirm, typeof gamePage === 'object' ? gamePage : undefined);
    const program = lowerBlueprintGraph(project, prepared.graph, { profile: 'godot-flow', includeDebugMetadata: true, uiPropertySlots: prepared.uiPropertySlots, uiPageSlots });
    if (program.diagnostics.length) throw new Error(program.diagnostics[0].message);
    if (program.entries.length !== 1) throw new Error('事件入口不明确');
    if (godotAnimationWaits(selected, project)) timed.add(program);
    if (prepared.audio?.size) audio.set(program, [...prepared.audio.values()]);
    for (const block of program.blocks) for (const statement of block.statements) {
      if (statement.kind === 'suspend') {
        if (!['time', 'confirm', 'story'].includes(statement.suspendKind)) throw new Error('界面事件只支持按时间等待、等待确认或进入剧情');
        timed.add(program);
      } else if (statement.kind === 'callGraph') {
        const target = pending.get(statement.graphId) ?? helpers.get(statement.graphId);
        if (!target) throw new Error('找不到被调用的界面蓝图');
        if (timed.has(target)) timed.add(program);
      } else if (statement.kind === 'effect' && !['writeTable', 'setVariable', 'setOutput', 'writeUiProperties', 'writePageOutputs', 'preventPageClose'].includes(statement.effectId)) {
        throw new Error('界面事件只支持写入参数、组件属性和输出，请将舞台演出放入剧情');
      }
    }
    return program;
  }

  function triggerComponent(trigger: EventTrigger, source?: EventSource): keyof typeof componentEventTypes | undefined {
    if (isUiButtonEvent(trigger)) return 'button';
    if (trigger === 'ended') return 'video';
    if (trigger === 'completed') return 'spine';
    if (trigger === 'failed') {
      const entry = source && graphs.get(source.graphId)?.nodes.find(node => node.id === source.nodeId);
      return entry?.type === 'eventSpine' ? 'spine' : 'video';
    }
  }

  function bind(pageId: string, handlers: EventSource[], trigger: EventTrigger = 'show') {
    const omittedShows = trigger === 'show' && layout?.pageId === pageId && layout.omittedShows;
    if (omittedShows) handlers = handlers.filter(handler => !omittedShows.has(handler.graphId));
    if (handlers.length > 32) throw new Error('单次界面事件最多执行 32 个入口');
    const component = triggerComponent(trigger, handlers[0]);
    const media = component === 'video' || component === 'spine';
    if (media && !gamePage && !mediaPages.has(pageId)) {
      throw new Error((component === 'video' ? '视频' : '骨骼动画') + '事件只能在' + uiPlaybackLocations + '中使用');
    }
    const staged = new Map<string, LoweredBlueprintGraph>();
    const pending = new Map<string, LoweredBlueprintGraph>();
    const keys = handlers.map(({ graphId, nodeId, inputs }) => {
      const graph = graphs.get(graphId);
      if (!graph || graph.componentDefinition || graph.actionModule || graph.native || graph.script || isTimelineResource(graph)
        || graph.visualComposition || graph.compositionContainer || !(graph.kind === 'ui' || isReusableBlueprint(graph))
        || !uiGraphOnPage(project, graph, pageId) || !uiEventInActiveInstance(project, { properties: { uiInstanceId: graph.uiInstanceId ?? '' } })) {
        throw new Error(`「${graph?.name ?? graphId}」不能作为当前页面的事件入口`);
      }
      const kind = component ? componentEventTypes[component] : trigger === 'timer' ? 'eventTimer' : trigger === 'key' ? 'eventKey'
        : trigger === 'lifecycle' ? 'eventPage' : nodeId ? 'eventClick' : 'event';
      const roots = graph.nodes.filter(node => node.type === kind && (!nodeId || node.id === nodeId) && uiEventInActiveInstance(project, node)
        && (!component || node.properties.trigger === trigger && !!nodeId && pageComponents(pageId, component).has(String(node.properties.componentId)))
        && (trigger !== 'timer' && trigger !== 'key' || node.properties.pageId === pageId && !!nodeId));
      if (Object.keys(inputs ?? {}).some(id => !graph.exposedInputs.some(pin => pin.id === id))) throw new Error(`「${graph.name}」含有未声明的输入`);
      if (roots.length !== 1 || graph.exposedInputs.some(pin => pin.defaultValue === undefined && !Object.hasOwn(inputs ?? {}, pin.id))) {
        throw new Error(`「${graph.name}」需要唯一入口和完整的调用参数`);
      }
      if (layout?.pageId === pageId && layout.properties.excluded.has(roots[0])) {
        if (trigger === 'click') throw new Error('点击事件引用了当前布局以外的控件');
        return;
      }
      const scope = graph.nodes.some(node => node.type === 'runClickPlan') ? pageId : undefined;
      const shared = JSON.stringify([graphId, roots[0].id, !!gamePage, scope]);
      const scoped = typeof gamePage === 'object' ? JSON.stringify([graphId, roots[0].id, gamePage.ownerId]) : shared;
      let key = indices.has(shared) || staged.has(shared) ? shared : scoped;
      if (!indices.has(key) && !staged.has(key)) {
        try {
          const program = compile(graph, roots[0], pending, new Set(), pageId);
          if (!program.blocks.some(block => block.statements.some(statement => statement.kind === 'suspend' && statement.suspendKind === 'story'))) key = shared;
          staged.set(key, program);
        }
        catch (error) { throw new Error(`「${graph.name}」${error instanceof Error ? error.message : String(error)}`); }
      }
      const program = staged.get(key) ?? entries[indices.get(key)!];
      if (trigger !== 'click' && trigger !== 'key' && program.blocks.some(block => block.statements.some(statement =>
        statement.kind === 'suspend' && statement.suspendKind === 'story'))) throw new Error(`「${graph.name}」请在点击或按键事件中进入剧情`);
      if (!media && trigger !== 'click' && trigger !== 'key' && trigger !== 'timer' && trigger !== 'lifecycle' && program.blocks.some(block => block.statements.some(statement =>
        statement.kind === 'effect' && statement.effectId === 'writePageOutputs' && statement.args.length === 4))) throw new Error(`「${graph.name}」请在点击、按键、定时、视频或骨骼动画事件中关闭游戏页`);
      if (trigger === 'lifecycle' && roots[0].properties.phase === 'closed' && program.blocks.some(block => block.statements.some(statement =>
        statement.kind === 'effect' && ['writePageOutputs', 'writeUiProperties', 'preventPageClose'].includes(statement.effectId)))) {
        throw new Error('页面关闭完成时只能读取关闭结果并更新作品状态');
      }
      if (trigger === 'show' && timed.has(program)) throw new Error(`「${graph.name}」页面显示时需要立即完成，请把等待移到按钮点击事件中`);
      if (trigger === 'lifecycle' && roots[0].properties.phase !== 'closeRequested' && timed.has(program)) {
        throw new Error(`「${graph.name}」创建、焦点和关闭完成事件需要立即完成，请把等待移到请求关闭或点击事件中`);
      }
      if (trigger === 'timer' && timed.has(program)) throw new Error(`「${graph.name}」定时触发需要立即完成，请用触发间隔控制时间`);
      if (isUiButtonEvent(trigger) && timed.has(program)) throw new Error(`「${graph.name}」的${uiButtonEvents[trigger].name}事件需要立即完成，请将等待接到点击事件`);
      return key;
    });
    for (const [key, program] of staged) {
      indices.set(key, entries.length);
      entries.push(program);
    }
    for (const [id, program] of pending) helpers.set(id, program);
    return keys.flatMap(key => key === undefined ? [] : [indices.get(key)!]);
  }

  function bindCalls(pageId: string, handlers: EventSource[], outputs: ClickOutputs, pageInputs?: Record<string, BlueprintValue>,
    planInputs?: Record<string, BlueprintValue>): GodotUiEventCall[] {
    const indices = bind(pageId, handlers, 'click');
    return handlers.map((handler, index) => {
      const inputs = Object.fromEntries(Object.entries(handler.inputs ?? {}).map(([id, stack]) => [id, godotUiStackValue(project, pageId, stack, outputs, pageInputs, planInputs)]));
      return { entry: indices[index], ...(Object.keys(inputs).length ? { inputs } : {}) };
    });
  }

  function pageTriggers(pageId: string, warn: (reason: string) => void) {
    const timers: PageTimer[] = [];
    const handlers = new Map<string, EventSource[]>();
    for (const graph of graphs.values()) {
      if (!uiGraphOnPage(project, graph, pageId)) continue;
      const wired = new Set(graph.links.map(link => link.fromNodeId));
      for (const node of graph.nodes) {
        if ((node.type !== 'eventTimer' && node.type !== 'eventKey') || node.properties.pageId !== pageId
          || !wired.has(node.id) || !uiEventInActiveInstance(project, node)) continue;
        const source = { graphId: graph.id, nodeId: node.id };
        if (node.type === 'eventKey') {
          const key = godotPageKey(node.properties.key ?? 'K_SPACE');
          if (!key) { warn(`「${graph.name}」的按键无效或与播放器快捷键冲突，已停用该按键事件`); continue; }
          const group = handlers.get(key) ?? [];
          group.push(source);
          handlers.set(key, group);
          continue;
        }
        const { interval = 1, repeat = true } = node.properties;
        if (typeof interval !== 'number' || !Number.isFinite(interval) || interval <= 0 || typeof repeat !== 'boolean') {
          warn(`「${graph.name}」的定时触发需要大于零的秒数和有效的重复开关`);
          continue;
        }
        if (timers.length >= 64) { warn('定时触发超过 64 个，已忽略多出的定时事件'); continue; }
        try {
          const [entry] = bind(pageId, [source], 'timer');
          if (entry !== undefined) timers.push({ entry, interval, repeat });
        } catch (error) { warn(`定时触发已停用，${error instanceof Error ? error.message : String(error)}`); }
      }
    }
    const keys: Record<string, number[]> = {};
    for (const [key, group] of handlers) {
      try {
        const entries = bind(pageId, group, 'key');
        if (entries.length) keys[key] = entries;
      }
      catch (error) { warn(`按键 ${key} 的事件已停用，${error instanceof Error ? error.message : String(error)}`); }
    }
    return { ...(timers.length ? { timers } : {}), ...(Object.keys(keys).length ? { keys } : {}) };
  }

  function pageComponents(pageId: string, kind: keyof typeof componentEventTypes) {
    const key = kind + ':' + pageId;
    const cached = componentEvents.get(key);
    if (cached) return cached;
    const type = componentEventTypes[kind];
    const components = new Map<string, Map<string, EventSource[]>>();
    const peers = uiPageComponents(project, pageId);
    for (const component of peers) {
      if (component.kind !== kind || kind !== 'button' && uiPlaybackRowProblem(project, peers, component)) continue;
      components.set(component.id, new Map());
    }
    for (const graph of graphs.values()) {
      if (!uiGraphOnPage(project, graph, pageId) || !graph.nodes.some(node => node.type === type)) continue;
      const wired = new Set(graph.links.filter(link => link.fromPinId === 'exec').map(link => link.fromNodeId));
      for (const node of graph.nodes) {
        if (node.type !== type || !uiEventInActiveInstance(project, node) || !wired.has(node.id)) continue;
        const grouped = components.get(String(node.properties.componentId));
        if (!grouped) continue;
        const trigger = String(node.properties.trigger);
        const group = grouped.get(trigger) ?? [];
        group.push({ graphId: graph.id, nodeId: node.id });
        grouped.set(trigger, group);
      }
    }
    componentEvents.set(key, components);
    return components;
  }

  function buttonTriggers(pageId: string, componentId: string, warn: (reason: string) => void) {
    const grouped = pageComponents(pageId, 'button').get(componentId);
    if (!grouped?.size) return;
    const handlers: Partial<Record<UiButtonEvent, number[]>> = {};
    for (const [trigger, group] of grouped) {
      if (!isUiButtonEvent(trigger)) { warn('的按钮事件类型无效'); continue; }
      try {
        const entries = bind(pageId, group, trigger);
        if (entries.length) handlers[trigger] = entries;
      }
      catch (error) { warn(`的「${uiButtonEvents[trigger].name}」事件已停用，${error instanceof Error ? error.message : String(error)}`); }
    }
    return Object.keys(handlers).length ? { pageId, handlers } : undefined;
  }

  function mediaTriggers<Trigger extends UiVideoEvent | UiSpineEvent>(kind: 'video' | 'spine', labels: Record<Trigger, string>) {
    return (pageId: string, componentId: string, warn: (reason: string) => void) => {
      const grouped = pageComponents(pageId, kind).get(componentId);
      if (!grouped?.size) return;
      const handlers: Partial<Record<Trigger, number[]>> = {};
      for (const [name, group] of grouped) {
        if (!Object.hasOwn(labels, name)) {
          warn(kind === 'spine' ? '的骨骼动画事件类型无效' : '的视频事件类型无效');
          continue;
        }
        const trigger = name as Trigger;
        try {
          const entries = bind(pageId, group, trigger);
          if (entries.length) handlers[trigger] = entries;
        }
        catch (error) { warn('的「' + labels[trigger] + '」事件已停用，' + (error instanceof Error ? error.message : String(error))); }
      }
      return Object.keys(handlers).length ? handlers : undefined;
    };
  }

  const videoTriggers = mediaTriggers('video', uiVideoEvents);
  const spineTriggers = mediaTriggers('spine', uiSpineEvents);
  function collectAudio(requireMedia: GodotMediaRequest) {
    const assets = new Set<string>(), hudSources = new Set<string>();
    let includeAllAudio = false;
    for (const program of entries) for (const usage of audio.get(program) ?? []) {
      if (usage.assetId) assets.add(usage.assetId);
      if (usage.includeAllAudio) includeAllAudio = true;
      if (usage.hudComponentId) hudSources.add(usage.hudComponentId);
    }
    if (includeAllAudio) for (const asset of project.assets) {
      const extension = asset.path.match(/[.]([a-z0-9]+)$/i)?.[1].toLowerCase();
      if (asset.kind === 'audio' && extension && godotMediaFormats.audio.includes(extension)) assets.add(asset.id);
    }
    for (const assetId of assets) requireMedia(assetId, 'audio');
    return hudSources;
  }
  return { bind, bindCalls, pageTriggers, buttonTriggers, videoTriggers, spineTriggers, properties, forGamePage, forLayout, checkpoint, collectAudio,
    data: () => entries.length ? { entries, helpers: Object.fromEntries(helpers) } : undefined };
}

export type GodotUiEvents = ReturnType<typeof godotUiEvents>;
