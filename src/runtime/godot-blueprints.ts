import type { IrExpr, IrStmt, IrValue, LoweredBlueprintGraph } from '../core/blueprints/ir';
import { lowerBlueprintGraph } from '../core/blueprints/lowering';
import { flowStageLiteralProblem } from '../core/blueprints/flow-stage-effects';
import { isFlowStageNode } from '../core/blueprints/stage-flow-contracts';
import { parseActorTransitions } from '../core/actor-transitions';
import type { BlueprintGraph, BlueprintNode, Project } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { textCommandAction } from '../core/text-script';
import { canLaunchTimeline } from '../core/timeline-launch';
import { bindStageNodes, chapterOverrides, prepareBlueprintAction, type GodotBlueprintAction } from './godot-blueprint-actions';
import { validateGodotTrackVolume } from './godot-audio';
import type { prepareGodotSettings } from './godot-settings';
import { GodotMediaError, type GodotStageSources } from './godot-visuals';
import type { GodotStoryPages } from './godot-story-page';

type Inputs = Readonly<Record<string, IrValue | undefined>>;

function literal(expression: IrExpr, inputs: Inputs): IrValue | undefined {
  if (expression.kind === 'const') return expression.value;
  if (expression.kind === 'readArg' && Object.hasOwn(inputs, expression.inputId)) return inputs[expression.inputId];
}

function argumentsFor(fields: Readonly<Record<string, IrExpr>>, inputs: Inputs) {
  return Object.fromEntries(Object.entries(fields).map(([key, expression]) => [key, literal(expression, inputs)]));
}

function bindInterfaceCommand(project: Project, node: BlueprintNode): BlueprintNode {
  if (node.type !== 'sceneAction' || typeof node.properties.command !== 'string') return node;
  if (node.pins.some(pin => pin.id !== 'exec_in' && pin.id !== 'exec_out')) return node;
  const action = textCommandAction(project, node.properties.command);
  if (action?.kind !== 'hideInterface' && action?.kind !== 'showInterface') return node;
  return { ...node, type: 'savedAction', properties: { action: JSON.stringify(action) } };
}

export function godotBlueprintLibrary(project: Project, problem: (message: string, assetId?: string) => void, sources: GodotStageSources,
  bindPreferences: ReturnType<typeof prepareGodotSettings>['bindPreferences'], pages: GodotStoryPages) {
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const programs = new Map<string, LoweredBlueprintGraph>();
  const characterInputs = new Map<string, ((inputs: Inputs) => void)[]>();
  const stageActions = new Map<string, GodotBlueprintAction[]>();
  const source = new Map<string, string | BlueprintNode>();
  const checked = new Set<string>();
  const variants = new Set<string>();

  function bindAction(graph: BlueprintGraph, statement: IrStmt, byDataEdge: Record<string, readonly string[]>): IrStmt {
    if (statement.kind === 'callGraph') {
      const node = graph.nodes.find(item => `origin:${item.id}` === statement.originId);
      const overrides = parseActorTransitions(node?.properties.actorTransitions);
      const child = graphs.get(statement.graphId);
      const launch = node?.properties.wait === false && child?.timeline && canLaunchTimeline(project, child);
      if (!overrides && !launch) return statement;
      const call = { ...statement, ...(overrides && { actorTransitions: overrides }), ...(launch && { launchTimeline: true }) };
      return call;
    }
    if (statement.kind !== 'effect' || !['savedAction', 'stageAction'].includes(statement.effectId)) return statement;
    const [raw, overrides] = statement.args;
    const saved = statement.effectId === 'savedAction';
    if (raw?.kind !== 'const' || typeof raw.value !== 'string' || overrides?.kind !== 'makeRecord' || overrides.schemaId !== (saved ? 'savedActionOverrides' : 'stageActionInputs')) {
      throw new Error('保存的演出参数结构无效。');
    }
    const node = graph.nodes.find(item => `origin:${item.id}` === statement.originId);
    const chapter = saved && node?.type === 'showChapter';
    const definition = chapter ? node : saved ? raw.value : graph.nodes.find(item => item.id === raw.value);
    if (!definition) throw new Error('演出引用的节点已不存在。');
    const parameters = chapter ? { ...overrides, fields: chapterOverrides(overrides.fields, byDataEdge) } : overrides;
    const key = `${saved ? 'visual' : 'stage'}_${stageActions.size}`;
    stageActions.set(key, []);
    source.set(key, definition);
    return { ...statement, args: [{ ...raw, value: key }, parameters] };
  }

  function compile(id: string) {
    const graph = graphs.get(id);
    if (!graph) throw new Error(`缺少剧情蓝图「${id}」。`);
    if (graph.componentDefinition) throw new Error(`「${graph.name}」是组件定义，请通过挂载实例触发它的事件。`);
    const binding = bindPreferences(graph);
    const prepared = bindStageNodes(binding.graph);
    const nodes = prepared.nodes.map(node => bindInterfaceCommand(project, node));
    const program = lowerBlueprintGraph(project, { ...prepared, nodes }, { profile: 'godot-flow', includeDebugMetadata: true,
      preferenceSlots: binding.preferenceSlots, storyPageSlots: pages.bind(graph) });
    if (program.diagnostics.length) throw new Error(program.diagnostics.map(issue => issue.message).join(' '));
    if (!program.entries.length) throw new Error('没有可执行入口。');
    const inspect = (part: unknown): void => {
      if (!part || typeof part !== 'object') return;
      if ('kind' in part && part.kind === 'readState' && 'scope' in part && !['call', 'project', 'player', 'preference'].includes(String(part.scope))) throw new Error('暂不支持读取页面、组件或游戏数据。');
      if ('kind' in part && part.kind === 'const') return;
      for (const child of Object.values(part)) inspect(child);
    };
    inspect(program.blocks);
    const byInstruction = { ...program.originMap.byInstruction };
    for (const node of graph.nodes) {
      const originId = `origin:${node.id}`;
      if (byInstruction[originId] && byInstruction[originId].authoringNodeType !== node.type) {
        byInstruction[originId] = { ...byInstruction[originId], authoringNodeType: node.type };
      }
    }
    const byDataEdge = { ...program.originMap.byDataEdge };
    const tail = graph.timeline?.tailNodeId;
    const bound = { ...program, ...(tail && { timelineTail: `origin:${tail}` }), originMap: { ...program.originMap, byInstruction, byDataEdge },
      blocks: program.blocks.map(block => ({ ...block, statements: block.statements.map(statement => bindAction(graph, statement, byDataEdge)) })) };
    programs.set(id, bound);
    if (binding.characterInputs.length) characterInputs.set(id, binding.characterInputs);
    return bound;
  }

  function include(graphId: string, supplied: Inputs = {}, speakerId?: string, allowPages = false, inputBindings?: Record<string, string>, depth = 0) {
    try {
      const program = programs.get(graphId) ?? compile(graphId);
      const inputs: Record<string, IrValue | undefined> = { ...program.inputDefaults, ...supplied };
      for (const id of Object.keys(inputBindings ?? {})) inputs[id] = undefined;
      const key = JSON.stringify([graphId, speakerId, allowPages, Object.entries(inputs).sort(([left], [right]) => left.localeCompare(right))]);
      if (checked.has(key)) return;
      if (depth >= 32 || checked.size >= 8192) throw new Error('蓝图调用层次或参数组合超出预算。');
      for (const resolve of characterInputs.get(graphId) ?? []) resolve(inputs);
      checked.add(key);
      for (const block of program.blocks) for (const statement of block.statements) {
        if (statement.kind === 'callGraph') include(statement.graphId, argumentsFor(statement.args, inputs), speakerId, allowPages, undefined, depth + 1);
        if (statement.kind === 'suspend' && statement.suspendKind === 'page') {
          if (!allowPages) throw new Error('请把「打开页面」放在剧情行的对白和本句时间轴之前。');
          const payload = statement.payload as IrExpr;
          if (payload.kind !== 'makeRecord' || payload.fields.inputs.kind !== 'makeRecord' || payload.fields.key.kind !== 'const' || typeof payload.fields.key.value !== 'string') {
            throw new Error('页面调用参数结构无效。');
          }
          pages.prepare(payload.fields.key.value, argumentsFor(payload.fields.inputs.fields, inputs));
          continue;
        }
        if (statement.kind === 'suspend' && statement.suspendKind !== 'time') throw new Error('暂不支持这类等待。');
        if (statement.kind !== 'effect') continue;
        const { effectId, args, capabilityScope } = statement;
        if (effectId === 'setOutput' || effectId === 'writeTable') continue;
        if (effectId === 'setVariable') {
          if (!['call', 'project', 'player', 'preference'].includes(capabilityScope ?? '')) throw new Error('暂不支持写入页面或组件状态。');
          continue;
        }
        if (effectId === 'setMusicVolume') {
          validateGodotTrackVolume(capabilityScope, args.map(expression => literal(expression, inputs)));
          continue;
        }
        if (effectId === 'savedAction' || effectId === 'stageAction') {
          const [reference, fields] = args;
          if (reference.kind !== 'const' || typeof reference.value !== 'string' || fields.kind !== 'makeRecord') throw new Error('无效的演出引用。');
          const values = argumentsFor(fields.fields, inputs);
          const sourceAction = source.get(reference.value);
          if (!sourceAction) throw new Error('演出指令未注册。');
          const identity = JSON.stringify([reference.value, values, speakerId]);
          const shared = JSON.stringify([reference.value, values]);
          if (variants.has(identity) || variants.has(shared)) continue;
          if (variants.size >= 16384) throw new Error('蓝图演出参数组合超过 16384 个，请减少重复调用。');
          const variant = prepareBlueprintAction(project, sourceAction, values, speakerId, sources);
          const graph = graphs.get(graphId)!;
          if (variant.action.kind === 'chapter' && (graph.kind === 'ui' || graph.uiPageId || graph.uiInstanceId || graph.actionModule)) {
            throw new Error('章节演出只能从剧情舞台调用。');
          }
          const key = 'speakerId' in variant ? identity : shared;
          variants.add(key);
          stageActions.get(reference.value)!.push(variant);
          continue;
        }
        if (!isFlowStageNode(effectId) && effectId !== 'playSound') throw new Error(`暂不支持动作「${effectId}」。`);
        const invalid = flowStageLiteralProblem(project, effectId, capabilityScope, args);
        if (invalid) throw new Error(invalid);
        if (effectId === 'stopMusic') continue;
        const asset = literal(args[0], inputs);
        if (typeof asset !== 'string') throw new Error('换景或声音使用动态素材，请为 Godot 指定固定素材。');
        if (asset || effectId === 'showBackground') sources.requireMedia(asset, effectId === 'showBackground' ? 'image' : 'audio');
      }
    } catch (error) {
      problem(`蓝图「${graphs.get(graphId)?.name ?? graphId}」${error instanceof Error ? error.message : String(error)}`,
        error instanceof GodotMediaError ? error.assetId : undefined);
    }
  }
  return { include, programs, stageActions };
}
