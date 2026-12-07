import { uiControlOptionExecutionPin } from '../core/ui-control-options';
import { uiControlOptionEditExpression } from './ui-control-options-runtime';
import { uiPropertyWriteExpression } from './ui-property-batch-runtime';
import type { BlueprintGraph, BlueprintNode, BlueprintPin, BlueprintValue, Project } from '../core/model';
import { sceneOwnedClickPlan } from '../core/blueprint-interaction';
import { blueprintConfirmationCall } from './blueprint-confirmation';
import { blueprintInteractionArguments, blueprintInteractionCall, blueprintInteractionOutputIds } from './blueprint-interaction';
import { projectGraphs } from '../core/project-resources';
import { blueprintTaskProblems, isBlueprintTaskLaunch, isBlueprintModuleCall, blueprintTaskScope, blueprintTaskPageId, blueprintTaskOperationSupported } from '../core/blueprint-tasks';
import { blueprintFlowControlInitial, blueprintFlowControlScope, blueprintFlowControlPageId, isBlueprintFlowControl } from '../core/blueprint-flow-control';
import { blueprintChoiceDefinition } from '../core/blueprint-choice';
import { blueprintStateVariable, blueprintStateScope, blueprintStatePageId } from '../core/blueprint-state';
import { blueprintInvocationDefaults } from './blueprint-invocation-runtime';
import { variableReference } from './expressions';
import { pythonLiteral as py, pythonBlockLiteral } from './literals';
import { blueprintMusicChannel } from '../core/music-tracks';
import { componentDefinitionV2, componentInputDefault } from '../core/component-v2-contract';
import { uiClickPlanRows } from '../core/ui-click-steps';
import { uiActionModuleEntry, uiActionModuleProblem } from '../core/ui-action-module';
import { uiAnimationPresetClosePlan } from '../core/ui-animation-preset-close';
import { uiPresetCall } from './ui-animation-preset-runtime';
import { storyEntryExpression } from './new-game-runtime';
import { newGameNodeOptions } from '../core/new-game';
import { storyEntryTransition } from '../core/story-entry';
import { uiBlueprintContinuationPlan } from './ui-blueprint-continuation';

type Expression = (graph: BlueprintGraph, node: BlueprintNode, pin: string) => string | undefined;
/** The normal compiler supplies its data resolver, so lazy logic and typed
 * numeric/reference reads cannot diverge in tasks. Only exec suspension differs. */
export function createBlueprintAsyncProgram(project: Project, expression: Expression, registerMusicChannel = (channel: string) => channel): string {
  const graphs = projectGraphs(project), byId = new Map(graphs.map(graph => [graph.id, graph]));
  const hasV2Components = graphs.some(graph => componentDefinitionV2(graph));
  const componentFunction = (identity: unknown) => hasV2Components ? 'vn_component_guard_function(' + py(identity) + ')' : py(identity);
  const selected = new Set<string>(), metadata = new Set<string>();
  const uiEntries = uiBlueprintContinuationPlan(project).entries;
  const closeEvents = uiAnimationPresetClosePlan(project).entries;
  const include = (id: string) => { if (selected.has(id)) return; selected.add(id); metadata.add(id); for (const node of byId.get(id)?.nodes ?? []) if (isBlueprintModuleCall(node.type)) include(String(node.properties.graphId ?? '')); };
  for (const [graphId] of closeEvents) include(graphId);
  for (const graphId of Object.keys(uiEntries)) include(graphId);
  for (const plan of project.ui.clickPlans ?? []) for (const row of uiClickPlanRows(plan)) {
    if (row.kind === 'blueprint' || row.kind === 'module') include(row.graphId);
  }
  for (const graph of graphs) for (const node of graph.nodes) { if (['throttle','startTask','debounce'].includes(node.type)) metadata.add(graph.id); if (isBlueprintTaskLaunch(node.type)) include(String(node.properties.graphId ?? '')); if (node.type === 'waitTask' && node.properties.graphId) metadata.add(String(node.properties.graphId)); }
  const pins = (items: BlueprintPin[], graph?: BlueprintGraph) => Object.fromEntries(items.map(pin => [pin.id, { type: pin.dataType, default: graph ? componentInputDefault(graph, pin) : pin.defaultValue, name: pin.name, required: pin.required }]));
  const definitions = Object.fromEntries(graphs.filter(graph => metadata.has(graph.id)).map(graph => {
    const links: Record<string, Record<string, string[]>> = {};
    for (const link of graph.links) if (graph.nodes.find(node => node.id === link.fromNodeId)?.pins.some(pin => pin.id === link.fromPinId && pin.dataType === 'exec')) (links[link.fromNodeId] ??= {})[link.fromPinId] = [link.toNodeId, link.toPinId];
    const chosen = graph.actionModule ? uiActionModuleEntry(graph)?.entryNodeId : undefined;
    const problem = selected.has(graph.id) ? (graph.actionModule && uiActionModuleProblem(graph)) || blueprintTaskProblems(project, graph.id, chosen).map(issue => issue.message).join(' / ') : '此模块未用作任务入口。';
    return [graph.id, { inputs: pins(graph.exposedInputs, graph), outputs: pins(graph.exposedOutputs), defaults: blueprintInvocationDefaults(graph, byId), entry: graph.script ? '__script' : chosen ?? graph.nodes.find(node => node.type === 'event')?.id, links, problem, ...(uiEntries[graph.id] ? { uiEntries: Object.values(uiEntries[graph.id]) } : {}) }];
  }));
  const lines = ['init python:', '    vn_bp_async_graphs = ' + pythonBlockLiteral(definitions, 1), '    vn_bp_async_steps = {}'];
  if (closeEvents.length) lines.push('    vn_ui_preset_close_events = frozenset(tuple(event) for event in ' + py(closeEvents) + ')');
  const emit = (line: string) => lines.push('        ' + line);
  for (const graph of graphs.filter(graph => selected.has(graph.id) && graph.script)) {
    const name = 'vn_bp_async_script_' + graph.id;
    lines.push('    def ' + name + '(entry):');
    const script = componentDefinitionV2(graph) && graph.script?.version === 2 ? 'vn_component_script_execute' : 'vn_script_execute';
    emit('result = ' + script + '(' + py(graph.id) + ', vn_bp_frame.get("arguments", {}))');
    if (graph.exposedOutputs[0]) emit('vn_bp_capture_local(' + py('vn_bp_out_' + graph.id + '_' + graph.exposedOutputs[0].id) + ', result)');
    emit('return ("return",)');
    lines.push('    vn_bp_async_steps[(' + py(graph.id) + ', "__script")] = ' + name);
  }
  for (const graph of graphs.filter(graph => selected.has(graph.id))) for (const node of graph.nodes.filter(node => node.pins.some(pin => pin.dataType === 'exec'))) {
    const name = 'vn_bp_async_node_' + graph.id + '_' + node.id;
    lines.push('    def ' + name + '(entry):');
    for (const pin of graph.exposedInputs) emit('vn_bp_in_' + graph.id + '_' + pin.id + ' = vn_bp_frame.get("arguments", {}).get(' + py(pin.id) + ', ' + py(componentInputDefault(graph, pin)) + ')');
    emit(Object.keys(uiEntries).length ? 'vn_bp_event_values = vn_bp_frame.get("eventValues", (vn_ui_lifecycle_context or {}).get("eventValues", {}))' : closeEvents.length ? 'vn_bp_event_values = (vn_ui_lifecycle_context or {}).get("eventValues", {})' : 'vn_bp_event_values = {}');
    const value = (pin: string, fallback?: BlueprintValue) => expression(graph, node, pin) ?? py(fallback);
    const capture = (slot: string, expression: string, prefix = '') => emit(prefix + 'vn_bp_capture_local(' + py(slot) + ', ' + expression + ')');
    const local = (slot: string) => 'vn_bp_local(' + py(slot) + ')';
    const next = (pins = [node.type === 'editUiControlOptions' ? uiControlOptionExecutionPin(node) : 'exec_out']) => emit('return ("next", ' + py(pins) + ')');
    const args = () => {
      const target = byId.get(String(node.properties.graphId));
      return '{' + (target?.exposedInputs.map(pin => py(pin.id) + ': ' + (expression(graph, node, 'arg_' + pin.id) ?? py(componentInputDefault(target, pin)))) ?? []).join(', ') + '}';
    };
    if (node.type === 'startGame') {
      const settings = newGameNodeOptions(node);
      emit('vn_start_new_game(dict(graphId=' + py(settings.graphId) + ', inputs=' + args() + ', target=' + py(settings.target) + ', transition=' + py(settings.transition) + ', resetParameters=' + py(settings.resetParameters !== false) + '))');
      emit('return ("return",)');
    } else if (node.type === 'playStory') {
      emit('return ("story", ["exec_out"], vn_story_step_begin(' + [storyEntryExpression(node, value), py(node.properties.dialoguePageId), py(node.properties.mode ?? 'call'), 'vn_bp_task', py(node.properties.targetKind !== undefined), py(storyEntryTransition(node.properties))].join(', ') + '))');
    } else if (node.type === 'playUiAnimationPreset') {
      emit('wait = vn_bp_boolean(' + value('wait', true) + ', "等待动画")');
      emit('token = ' + uiPresetCall(node, value));
      const execution = node.pins.filter(pin => pin.direction === 'output' && pin.dataType === 'exec').map(pin => pin.id);
      emit('return ("animation", ' + py(execution) + ', token) if wait else ("next", ' + py(execution) + ')');
    } else if (node.type === 'eventPage' && closeEvents.some(([id, entry]) => id === graph.id && entry === node.id)) next(['exec']);
    else if (Object.values(uiEntries[graph.id] ?? {}).includes(node.id)) next(node.pins.filter(pin => pin.direction === 'output' && pin.dataType === 'exec').map(pin => pin.id));
    else if (node.type === 'preventPageClose' && closeEvents.length) { emit('vn_ui_prevent_page_close(' + value('pageId') + ')'); next(); }
    else if (!blueprintTaskOperationSupported(node)) emit('raise Exception(' + py('后台任务不支持：' + node.name) + ')');
    else if (node.type === 'event') next(['exec']);
    else if (node.type === 'return') emit('return ("return",)');
    else if (node.type === 'sequence') next(node.pins.filter(pin => pin.dataType === 'exec' && pin.direction === 'output').map(pin => pin.id));
    else if (node.type === 'branch') {
      const variable = project.variables.find(item => item.id === node.properties.variableId);
      const condition = expression(graph, node, 'condition') ?? (variable ? (hasV2Components ? 'vn_parameter_get(vn_component_guard_variable(' + py(variable.id) + '))' : variableReference(project, variable.id)) + ' == ' + py(node.properties.value ?? variable.initial) : py(node.properties.condition ?? true));
      emit('return ("next", ["true" if vn_bp_boolean(' + condition + ', "分支条件") else "false"])');
    } else if (node.type === 'openDataDialog' || node.type === 'runClickPlan' || node.type === 'finishDataDialog') {
      const args = blueprintInteractionArguments(graph, node, id => expression(graph, node, id)), call = blueprintInteractionCall(node, args, sceneOwnedClickPlan(project, graph, node) ? graph.uiPageId : undefined);
      emit('vn_ui_lifecycle_require_operation(' + py(node.type) + ')');
      if (node.type === 'finishDataDialog') { emit(call); next(); }
      else emit(`return ("interaction", ${py(node.type === 'runClickPlan' ? 'plan' : 'dialog')}, ${call}, ${py(blueprintInteractionOutputIds(node))})`);
    } else if (node.type === 'confirmMessage') {
      const outputDefaults = Object.fromEntries(node.pins.filter(pin => pin.direction === 'output' && pin.id.startsWith('out_')).map(pin => [pin.id.slice(4), pin.defaultValue]));
      emit(`return ("confirm", ${blueprintConfirmationCall(node, pin => expression(graph, node, pin))}, ${py(outputDefaults)})`);
    } else if (node.type === 'switchValue') {
      const definition = blueprintChoiceDefinition(node);
      emit('return ("next", [vn_bp_choice_match(' + value('key') + ', ' + py(definition.keyType) + ', ' + py((definition.cases ?? []).map(item => [item.id, item.key])) + ')])');
    } else if (isBlueprintFlowControl(node.type)) {
      const page = blueprintFlowControlScope(node) === 'page' ? value('pageId', blueprintFlowControlPageId(graph, node)) : 'None';
      emit('return ("next", [vn_bp_control_step(' + [py(node.properties.scope ?? 'call'), page, py(graph.id), py(node.id), py(node.type), 'entry', py(node.properties.initiallyClosed ?? blueprintFlowControlInitial(node))].join(', ') + ')])');
    } else if (node.type === 'throttle') {
      emit('return ("next", [vn_bp_throttle(' + [py(node.properties.scope), blueprintTaskScope(node) === 'page' ? value('pageId', blueprintTaskPageId(graph, node)) : 'None', py(graph.id), py(node.id), 'entry', value('seconds', .3)].join(', ') + ')])');
    } else if (isBlueprintTaskLaunch(node.type)) {
      emit('result = vn_bp_async_start(' + [py(node.properties.scope), blueprintTaskScope(node) === 'page' ? value('pageId', blueprintTaskPageId(graph, node)) : 'None', py(graph.id), py(node.id), componentFunction(node.properties.graphId), args(), value('seconds', node.type === 'debounce' ? .3 : 0), py(node.type === 'debounce' ? 'replace' : node.properties.conflict)].join(', ') + ')');
      capture('vn_bp_task_handle_' + node.id, 'result["handle"]'); emit('return ("next", [result["output"]])');
    } else if (node.type === 'cancelTask') { capture('vn_bp_task_cancelled_' + node.id, 'vn_bp_async_cancel(' + value('handle', '') + ')'); next(); }
    else if (node.type === 'focusUiComponent') { capture('vn_bp_focus_accepted_' + node.id, 'vn_input_request_focus(' + value('componentId') + ', ' + value('focused', true) + ')'); next(); }
    else if (node.type === 'waitTask') {
      emit('if entry != "__resume":'); capture('vn_bp_await_handle_' + node.id, value('handle', ''), '    ');
      emit('return ("await", ' + local('vn_bp_await_handle_' + node.id) + ', ' + py(node.properties.graphId || '') + ')');
    } else if (node.type === 'delay') emit('return ("time", ["exec_out"], ' + value('seconds', 1) + ')');
    else if (node.type === 'forLoop') {
      const index = 'vn_bp_index_' + node.id, last = 'vn_bp_last_' + node.id;
      emit('if entry == "__next":'); capture(index, local(index) + ' + 1', '    ');
      emit('else:'); capture(index, 'vn_bp_loop_bound(' + value('first_index', 0) + ', "循环起始数")', '    '); capture(last, 'vn_bp_loop_bound(' + value('last_index', 3) + ', "循环结束数")', '    ');
      emit('if ' + local(last) + ' - ' + local(index) + ' >= 100000:'); emit('    raise Exception("单次循环最多执行 100000 次。")');
      emit('if ' + local(index) + ' <= ' + local(last) + ':');
      emit('    return ("walk", vn_bp_async_successors(' + py(graph.id) + ', ' + py(node.id) + ', ["loop_body"]) + [(' + py(node.id) + ', "__next")])'); next(['completed']);
    } else if (node.type === 'callFunction' || node.type === 'callMacro') emit('return ("call", ["exec_out"], ' + componentFunction(node.properties.graphId) + ', ' + args() + ')');
    else if (node.type === 'setOutput') {
      const definition = graph.exposedOutputs.find(pin => pin.id === node.properties.outputId);
      emit('value = ' + value('value'));
      emit('if not vn_bp_async_valid_value(' + py(definition?.dataType ?? '') + ', value):'); emit('    raise Exception("任务模块的输出类型与接口不匹配。")');
      capture('vn_bp_out_' + graph.id + '_' + String(node.properties.outputId), 'value'); next();
    }
    else if (node.type === 'setVariable') {
      const variable = blueprintStateVariable(project, graph, node), scope = blueprintStateScope(project, node);
      if (!variable) emit('raise Exception("状态变量不存在。")');
      else {
        emit('value = ' + value('value', variable.initial)); emit('if not vn_state_valid(' + py({ type: variable.type }) + ', value):'); emit('    raise Exception("状态值类型不匹配。")');
        if (scope === 'call') emit('vn_bp_state_set(' + py(graph.id) + ', ' + py(variable.id) + ', value)');
        else if (scope === 'page') emit('vn_ui_state_set(' + value('pageId', blueprintStatePageId(graph, node)) + ', ' + py(variable.id) + ', value, ' + py(variable.type) + ')');
        else emit('vn_parameter_set(' + (hasV2Components ? 'vn_component_guard_variable(' + py(variable.id) + ', "write")' : py(variable.id)) + ', value, False)');
        next();
      }
    } else if (node.type === 'animateUiProperty' || node.type === 'playUiAnimation') {
      emit('token = ' + (node.type === 'playUiAnimation' ? 'vn_ui_play_animation(' + [py(node.properties.animationId ?? ''), py(node.properties.playMode ?? 'forward'), value('loops', 1), value('speed', 1), value('fromCurrent', false)].join(', ') + ')' : 'vn_ui_animate(' + [value('componentId'), py(node.properties.property ?? 'opacity'), value('value', 0), value('duration', .3), py(node.properties.easing ?? 'ease')].join(', ') + ')'));
      emit('return ("animation", ["exec_out"], token) if vn_bp_boolean(' + value('wait', true) + ', "等待动画") else ("next", ["exec_out"])');
    } else if (node.type === 'setUiProperty') {
      emit(uiPropertyWriteExpression(node, value)); next();
    } else {
      const action: Partial<Record<BlueprintNode['type'], string>> = {
        setComponentState: 'vn_component_state_set(' + py(node.properties.stateId) + ', ' + value('value') + ')',
        setComponentVariable: 'vn_component_variable_set(' + py(node.properties.fieldId) + ', ' + value('value') + ')',
        sendComponentMessage: 'vn_component_send_message(' + py(node.properties.message) + ', ' + value('value') + ')',
        setStageObjectProperty: 'vn_stage_object_write(' + value('object') + ', ' + py(node.properties.property ?? 'x') + ', ' + value('value') + ', vn_bp_task)',
        animateStageObject: 'vn_stage_object_animate(' + value('object') + ', ' + py(node.properties.property ?? 'x') + ', ' + value('value') + ', ' + value('duration', .3) + ', ' + value('easing', 'linear') + ', vn_bp_task)',
        hideStageObject: 'vn_stage_object_hide(' + value('object') + ', ' + value('hidden', true) + ', vn_bp_task)',
        setPageOutput: 'vn_ui_interface_set_output(' + [value('pageId'), py(node.properties.parameterId), value('value'), py(node.pins.find(pin => pin.id === 'value')?.dataType)].join(', ') + ')',
        editUiControlOptions: uiControlOptionEditExpression(node, value),
        setUiControlRange: 'vn_ui_control_set_range(' + [value('componentId'), value('minimum', 0), value('maximum', 1), value('step', .01)].join(', ') + ')',
        resetUiControlRange: 'vn_ui_control_reset_range(' + value('componentId') + ')',
        resetUiProperty: 'vn_ui_reset_property(' + value('componentId') + ', ' + py(node.properties.property ?? 'visible') + ')',
        resetUiComponent: 'vn_ui_reset(' + value('componentId') + ')',
        stopUiAnimation: 'vn_ui_stop_animation(' + [value('componentId'), py(node.properties.property ?? 'all'), value('finish', false)].join(', ') + ')',
        stopUiAnimationPlayback: 'vn_ui_stop_playback(' + py(node.properties.animationId ?? '') + ', ' + value('finish', false) + ')',
        setPlayerPreference: 'vn_preference_set(' + [py(node.properties.preference), value('value'), value('characterId')].join(', ') + ')',
        playSound: 'vn_audio_play(' + py(node.properties.channel ?? 'sound') + ', vn_bp_asset(' + value('assetId') + ', "audio"), loop=' + value('loop', false) + ', owner=("story", ' + py(node.properties.channel ?? 'sound') + '), restart=True) if ' + value('assetId', '') + ' else None',
        playAudio: 'vn_audio_source_control(' + value('componentId') + ', "play", ' + value('restart', false) + ', ' + value('assetId', '') + ')',
        pauseAudio: 'vn_audio_source_control(' + value('componentId') + ', "pause", ' + value('paused', true) + ')',
        stopAudio: 'vn_audio_source_control(' + value('componentId') + ', "stop")',
        playMusic: 'vn_audio_story_play(' + py(registerMusicChannel(blueprintMusicChannel(node))) + ', vn_bp_asset(' + value('assetId') + ', "audio"), ' + value('loop', true) + ', vn_bp_number(' + value('fade', .3) + ', 0, None, "音乐淡入秒数")) if ' + value('assetId', '') + ' else None',
        stopMusic: 'vn_audio_stop(' + py(registerMusicChannel(blueprintMusicChannel(node))) + ', vn_bp_number(' + value('fade', .3) + ', 0, None, "声音淡出秒数"))',
        setMusicVolume: 'vn_bgm_set_volume(vn_bp_number(' + value('volume', 1) + ', 0, 1, "背景音乐音量"), vn_bp_number(' + value('fade', 0) + ', 0, None, "音量渐变秒数"), ' + py(registerMusicChannel(blueprintMusicChannel(node))) + ')',
        playUiVideo: 'vn_ui_video_control(' + value('componentId') + ', "play", ' + value('restart', false) + ')',
        pauseUiVideo: 'vn_ui_video_control(' + value('componentId') + ', "pause", ' + value('paused', true) + ')',
        stopUiVideo: 'vn_ui_video_control(' + value('componentId') + ', "stop")',
        playSpine: 'vns_spine.play(' + [value('componentId'), value('animation', ''), value('loop', true), value('restart', true)].join(', ') + ')',
        pauseSpine: 'vns_spine.pause(' + value('componentId') + ', ' + value('paused', true) + ')',
        setSpineSpeed: 'vns_spine.speed(' + value('componentId') + ', ' + value('speed', 1) + ')',
      };
      emit(action[node.type] ?? 'raise Exception(' + py('任务节点未实现：' + node.name) + ')'); next();
    }
    lines.push('    vn_bp_async_steps[(' + py(graph.id) + ', ' + py(node.id) + ')] = ' + name);
  }
  return lines.join('\n') + '\n';
}
