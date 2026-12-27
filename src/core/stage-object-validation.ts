import type { BlueprintGraph, CustomUiPage, Diagnostic, MinigameDefinition, Project } from './model';
import { uiBehaviorDefinitionV2Schema, type UiScriptBehavior } from './behavior-script-schema';
import { componentParameterValueProblem } from './component-parameter';
import { componentDefinitionV2, componentFieldForPin, componentFieldPinType, componentFieldValueProblem, componentInputDefault, componentReferenceValueProblem, uiComponentArguments, uiComponentEvents } from './component-v2-contract';
import type { ComponentEvent, ComponentField, ComponentValue } from './component-v2-schema';
import { componentScriptCapabilities } from './component-v2-execution';
import { parameterSuits } from './game-data';
import { isTimelineResource, projectGraphs } from './project-resources';
import { projectStageObjects } from './stage-object-projection';
import { stageObjectId, stageObjectMountsSchema, type StageObjectMount } from './stage-object-schema';
import { isUiBehaviorDefinition, uiBehaviorDefinitionProblem } from './ui-behavior-definition';
import { uiScriptEventNames } from './ui-script-behaviors';
import { uiRepeatRow } from './ui-repeat';

const references = new Set(['asset', 'variable', 'object', 'component']);
const supportedEvents = new Set(['show', 'hide', 'click', 'timer', 'message']);

function fieldReferenceProblem(project: Project, page: CustomUiPage | undefined, field: ComponentField, value: ComponentValue): string | undefined {
  if (field.type === 'list') {
    if (!Array.isArray(value) || !field.itemType) return '列表类型不匹配。';
    for (const [index, item] of value.entries()) {
      const problem = fieldReferenceProblem(project, page, { ...field, type: field.itemType, itemType: undefined }, item);
      if (problem) return `第 ${index + 1} 项：${problem}`;
    }
  } else if (field.type === 'asset') {
    const asset = project.assets.find(asset => asset.id === value);
    if (!asset || field.assetKind && asset.kind !== field.assetKind) return '素材不存在或类型不匹配。';
  } else if (field.type === 'variable') {
    const variable = project.variables.find(variable => variable.id === value);
    if (!variable || field.variableType && variable.type !== field.variableType) return '作品变量不存在或类型不匹配。';
    if (!parameterSuits(variable)) return '舞台组件不属于重复记录行，不能读取本行数据。';
    if (field.access === 'readWrite' && !parameterSuits(variable, 'write')) return '引擎提供的数据只能读取。';
  } else if (field.type === 'object' || field.type === 'component') {
    const target = page?.components.find(component => component.id === value);
    if (!target || target.page !== 'custom') return '目标必须属于此小游戏绑定的自定义页面。';
    const problem = componentReferenceValueProblem(project, page!.components, field, value, target);
    if (problem) return problem;
    if (uiRepeatRow(page!.components, target)) return '目标不能位于重复记录行中。';
  }
}

function eventInputType(graph: BlueprintGraph, event: ComponentEvent, source: string): string | undefined {
  if (source === 'messageName') return event.event === 'message' ? 'string' : undefined;
  if (source === 'count' || source === 'elapsed') return event.event === 'timer' ? 'number' : undefined;
  if ((source === 'message' || source === 'value') && event.event === 'message') return componentDefinitionV2(graph)?.messages?.find(message => message.name === event.message)?.payloadType;
}

function inputProblems(project: Project, page: CustomUiPage | undefined, graph: BlueprintGraph, behavior: UiScriptBehavior, targetId: string, event: ComponentEvent): string[] {
  const problems: string[] = [];
  const values = uiComponentArguments(graph, behavior, targetId, {}, { parameter: () => undefined });
  for (const pin of graph.exposedInputs) {
    const field = componentFieldForPin(graph, pin), input = behavior.inputs[pin.id];
    const add = (problem: string) => problems.push(`字段“${pin.name}”：${problem}`);
    if (!field) { add('没有字段类型声明。'); continue; }
    const fallback = componentInputDefault(graph, pin, field);
    if (!input && !pin.required && fallback === '' && references.has(field.type)) continue;
    if (input?.source === 'self' || input?.source === 'source') { add(`“${input.source === 'source' ? '触发对象' : '自身'}”是舞台对象，不能作为界面对象或组件字段；请在蓝图中使用“获取当前舞台对象”。`); continue; }
    if (input?.source === 'messageName' && field.type === 'variable') { add('消息名称是文字，不能作为作品变量引用。'); continue; }
    if (input?.source === 'parameter') {
      const problem = componentParameterValueProblem(project, field, input.parameterId, '参数来源不存在、类型不符，或属于舞台不可读取的本行数据。');
      if (problem) add(problem);
      if (field.type === 'variable') add('作品变量字段需要选择变量引用，不能只传变量的当前值。');
      continue;
    }
    const expected = componentFieldPinType(field);
    if (input?.source === 'pageInput') {
      const parameter = project.ui.pageInterfaces?.[input.pageId]?.inputs.find(parameter => parameter.id === input.parameterId);
      if (!page || input.pageId !== page.id || !parameter || parameter.dataType !== expected) add('页面输入必须来自此小游戏的页面，且类型一致。');
      if (field.type === 'variable') add('作品变量引用必须直接选择变量。');
      continue;
    }
    if (input && ['value', 'previous', 'message', 'count', 'elapsed', 'messageName'].includes(input.source)) {
      if (eventInputType(graph, event, input.source) === expected) {
        const problem = input.source === 'messageName' ? componentFieldValueProblem(field, event.message) : undefined;
        if (problem) add(problem);
        continue;
      }
      if (pin.required) { add(`事件“${event.id}”（${uiScriptEventNames[event.event]}）${input.source === 'messageName' ? '不提供消息名称文字；只有收到消息事件提供。' : '不提供此类型的值。'}`); continue; }
      if (fallback === '' && references.has(field.type)) continue;
    }
    if (input?.source === 'constant' && (references.has(field.type) || field.type === 'list' && references.has(field.itemType ?? ''))) {
      add('资源引用需要显式选择目标，不能写成普通常量。'); continue;
    }
    if (input?.source === 'asset' && field.type !== 'asset' || input?.source === 'object' && field.type !== 'object'
      || input?.source === 'component' && field.type !== 'component' || input?.source === 'variable' && field.type !== 'variable') {
      add('来源的引用类型与字段声明不匹配。'); continue;
    }
    if (input?.source === 'variable' && field.access === 'readWrite' && input.access !== 'readWrite') { add('此字段需要明确允许修改变量。'); continue; }
    if (input?.source === 'list' && (field.type !== 'list' || input.itemType !== field.itemType || field.access === 'readWrite' && input.access !== 'readWrite')) {
      add('列表项类型或读写权限与字段不匹配。'); continue;
    }
    const value = values[pin.id];
    if (value === undefined || value === '' && references.has(field.type)) { add(pin.required ? '缺少必填值。' : '没有可用的字段值。'); continue; }
    const problem = componentFieldValueProblem(field, value) ?? fieldReferenceProblem(project, page, field, value);
    if (problem) add(problem);
  }
  return problems;
}

export function stageObjectProblems(project: Project, options: { retiredScriptsReported?: boolean } = {}): Diagnostic[] {
  const games = project.minigames.filter(game => game.stageObjects?.length);
  if (!games.length) return [];
  const out: Diagnostic[] = [], graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const targets = new Map(projectStageObjects(project).map(object => [object.id, object]));
  const definitionProblems = new Map<string, string | undefined>();
  for (const game of games) {
    const page = project.ui.customPages.find(page => page.id === game.uiPageId);
    const add = (code: string, message: string, mount?: StageObjectMount, behavior?: UiScriptBehavior) => {
      const target = mount && targets.get(stageObjectId(mount.target));
      const objectName = mount && (target?.label ?? (mount.target.kind === 'actor' ? `${mount.target.characterId}${mount.target.instanceId ? ` · ${mount.target.instanceId}` : ''}` : mount.target.instanceId));
      const name = `小游戏“${game.name}”${objectName ? ` / 舞台对象“${objectName}”` : ''}${behavior ? ` / 组件“${behavior.name || graphs.get(behavior.graphId)?.name || behavior.graphId || behavior.id}”` : ''}`;
      out.push({ severity: 'error', code: 'stage.' + code, message: `${name}：${message}`, ...(page ? { ui: { page: 'custom' as const, customPageId: page.id } } : {}),
        help: '在小游戏页面的舞台对象设置中，检查目标对象、组件定义及字段来源；舞台组件只在独立小游戏会话中运行。' });
    };
    const scopeProblem = minigameScopeProblem(project, game, graphs);
    if (scopeProblem && !(game.mode === 'script' && options.retiredScriptsReported)) add('object.scope', scopeProblem);
    const parsed = stageObjectMountsSchema.safeParse(game.stageObjects);
    if (!parsed.success) {
      for (const problem of parsed.error.issues) add('component.schema', `${problem.path.length ? `配置 ${problem.path.join('.')}：` : ''}${problem.message}`);
      continue;
    }
    for (const mount of game.stageObjects!) {
      const targetId = stageObjectId(mount.target), target = targets.get(targetId);
      if (!target || mount.target.kind === 'actor' && (target.target.kind !== 'actor' || target.target.characterId !== mount.target.characterId)) add('object.target', '此舞台对象在工程中已不存在，请重新连接已配置的角色实例或视觉对象。', mount);
      for (const behavior of mount.components) {
        const graph = graphs.get(behavior.graphId), definition = componentDefinitionV2(graph);
        if (!graph || !isUiBehaviorDefinition(graph) || !definition) { add('component.definition', '只能挂载第二版自定义组件定义，不能使用普通蓝图、旧版组件或内置组件。', mount, behavior); continue; }
        if (!definitionProblems.has(graph.id)) {
          const parsedDefinition = uiBehaviorDefinitionV2Schema.safeParse(definition);
          definitionProblems.set(graph.id, parsedDefinition.success ? uiBehaviorDefinitionProblem(graph)
            : '组件定义配置无效：' + parsedDefinition.error.issues.map(problem => `${problem.path.join('.')}：${problem.message}`).join('；'));
        }
        const invalid = definitionProblems.get(graph.id);
        if (invalid) { add('component.definition', invalid, mount, behavior); continue; }
        if (behavior.sourceId || Object.keys(behavior.eventSources ?? {}).length) add('component.source', '舞台事件来自自身对象及热区，不能改绑界面控件作为事件来源。', mount, behavior);
        if (Object.keys(definition.routes ?? {}).length) add('component.definition', '此组件包含界面控制器联动，请挂载到对应页面的界面对象。', mount, behavior);
        for (const inputId of Object.keys(behavior.inputs)) if (!graph.exposedInputs.some(pin => pin.id === inputId)) add('component.input', `字段“${inputId}”已不存在，请重新设置。`, mount, behavior);
        for (const functionId of definition.capabilities?.functions ?? []) {
          const called = graphs.get(functionId);
          if (!called || called.kind !== 'function' || called.native || called.uiPageId || called.uiInstanceId || componentDefinitionV2(called) || isTimelineResource(called)) add('component.capability', `能力声明中的函数“${called?.name || functionId}”不是可调用的独立普通函数。`, mount, behavior);
        }
        if (graph.script) {
          try { componentScriptCapabilities(project, graph, {}); }
          catch (error) { add('component.capability', error instanceof Error ? error.message : String(error), mount, behavior); }
        }
        if (!definition.events?.length) { add('component.event', '舞台组件需要在定义中声明显示、关闭、点击、定时或收到消息事件。', mount, behavior); continue; }
        const issues = new Set<string>();
        for (const event of uiComponentEvents(graph, behavior)) {
          if (!supportedEvents.has(event.event)) { add('component.event', `事件“${event.id}”使用“${uiScriptEventNames[event.event]}”；舞台对象不提供数值变化或文字提交，请改用显示、关闭、点击、定时或收到消息事件。`, mount, behavior); continue; }
          if (event.event === 'click' && !mount.hotspot) add('component.hotspot', `点击事件“${event.id}”需要为舞台对象设置点击热区。`, mount, behavior);
          for (const problem of inputProblems(project, page, graph, behavior, targetId, event)) issues.add(problem);
        }
        for (const problem of issues) add('component.input', problem, mount, behavior);
      }
    }
  }
  return out;
}

export function isStagePlayBlueprint(graph: BlueprintGraph) {
  return graph.kind === 'minigame' && !graph.uiPageId && !graph.uiInstanceId && !graph.native && !graph.script && !graph.componentDefinition
    && !graph.performanceKind && !graph.visualComposition && !graph.compositionContainer && !isTimelineResource(graph);
}

export const retiredMinigameProblem = 'Godot 无法运行已停用的 Ren’Py 脚本玩法。请改绑独立的小游戏逻辑蓝图，或将剧情调用改为玩法预设后移除旧玩法定义。';

function minigameScopeProblem(project: Project, game: MinigameDefinition, graphs: ReadonlyMap<string, BlueprintGraph>): string | undefined {
  if (game.mode === 'script') return retiredMinigameProblem;
  if (!project.ui.customPages.some(page => page.id === game.uiPageId)) return '舞台试点必须绑定独立小游戏的自定义页面。';
  const graph = graphs.get(game.blueprintId ?? '');
  if (!graph || !isStagePlayBlueprint(graph)) return '舞台试点必须绑定独立的“小游戏逻辑”蓝图，不能使用剧情、界面事件或组件定义。';
}
