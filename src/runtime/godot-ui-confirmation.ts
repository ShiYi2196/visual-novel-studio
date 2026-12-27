import { effectiveUiTheme, type BlueprintValue, type Diagnostic, type Project, type UiComponent, type VariableValue } from '../core/model';
import { projectGraphs } from '../core/project-resources';
import { confirmationActions, buildUiConfirmationLayout } from '../core/ui-confirmation-layout';
import { confirmationMessageInputId, dataDialogActions, dataDialogInterface, defaultConfirmationPageId, dialogRoleActionId, isFixedConfirmationParameter } from '../core/ui-confirmation';
import { confirmationCallProblem } from '../core/ui-confirmation-validation';
import { uiControllerPageInputs } from '../core/ui-controller-page-ports';
import { uiClickHandlers, uiPageControllerProjection, uiPageLifecycleHandlers, uiPageShowGraphIds } from '../core/ui-logic';
import { uiButtonClickPlan } from '../core/ui-click-plan-structure';
import { uiClickPlanComponentProblems } from '../core/ui-click-steps-validation';
import { dataDialogNodeTransferProblem, dataDialogTransferProblem } from '../core/ui-interaction-transfer';
import { confirmationMessageReceiver } from '../core/ui-native-confirmation';
import { uiBackdropContentIds } from '../core/ui-page-backdrop';
import { resolveUiPageCancellation } from '../core/ui-page-cancellation';
import { uiPageInputProblem, uiPageInputValues, uiPageLifecyclePhases, uiPageOutputDefaults, validUiPageParameterValue } from '../core/ui-page-interface';
import { uiPageTheme } from '../core/ui-page-settings';
import { presentedUiPageId, uiPage } from '../core/ui-pages';
import { pageSupportsSystemRole } from '../core/ui-system-presenters';
import { uiValueSourceAtoms } from '../core/ui-value-stack-schema';
import type { GodotConfirmation } from './godot-ui-button';
import { godotUiImageParameters } from './godot-ui-bindings';
import { godotPlanInputs, godotUiStackValue, type ClickOutputs, type GodotClickValue } from './godot-ui-value';
import { projectGodotPage } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

function prepareConfirmation(project: Project, pageId: string, values: Record<string, VariableValue>, requireMedia: GodotMediaRequest,
  inputs: Record<string, BlueprintValue>, requireVisibleMessage: boolean, messageId: string | undefined) {
  const page = uiPage(project, pageId);
  if (!page || page.disabled) throw new Error('确认页面不存在或已停用');
  const graphs = projectGraphs(project);
  const connected = (graphId: string, nodeId?: string) => {
    const graph = graphs.find(item => item.id === graphId);
    return !graph || graph.native || graph.script || graph.nodes.some(node => (nodeId ? node.id === nodeId : node.type === 'event')
      && graph.links.some(link => link.fromNodeId === node.id));
  };
  if (uiPageShowGraphIds(project, pageId).some(id => connected(id)) || Object.keys(uiPageLifecyclePhases).some(phase =>
    uiPageLifecycleHandlers(project, pageId, phase).some(handler => connected(handler.graphId, handler.nodeId)))) {
    throw new Error('确认页面含有暂不支持的生命周期事件');
  }
  const projection = uiPageControllerProjection(project, pageId);
  if (projection.problems.length) throw new Error(projection.problems[0].message);
  if (!projection.components.length && pageId === defaultConfirmationPageId && effectiveUiTheme(project.ui).pages?.messageBox?.layout !== 'custom') {
    projection.components = buildUiConfirmationLayout({ pageId, colors: uiPageTheme(project, pageId), imageMode: 'color', makeId: role => `confirm_${role}` }).components;
  }
  const systemMessage = pageSupportsSystemRole(project, pageId, 'messageBox');
  const textInputs = new Map<string, string>();
  const messageLayers = new Set<string>();
  const components = projection.components.map(component => {
    const port = uiControllerPageInputs(component)?.text;
    const text = component.propertyControls?.text;
    const base = text?.stack?.base;
    if (component.kind !== 'text') return component;
    const direct = base?.kind === 'pageInput' ? base : !text ? port : undefined;
    if (direct && (direct.pageId !== pageId || !Object.hasOwn(inputs, direct.parameterId))) throw new Error('确认页面需要有效的本页文字输入');
    const message = systemMessage && component.binding === 'confirmation'
      || confirmationMessageReceiver(component, pageId, project.ui.pageInterfaces?.[pageId]);
    const input = direct?.parameterId ?? (message && (!text || base?.kind === 'content') ? messageId : undefined);
    if (messageId && (input === messageId || base && uiValueSourceAtoms(base).some(atom =>
      atom.kind === 'pageInput' && atom.pageId === pageId && atom.parameterId === messageId || atom.kind === 'content' && atom.binding === 'confirmation'))) {
      messageLayers.add(component.id);
    }
    if (!input || typeof inputs[input] !== 'string' || text?.stack?.modifiers?.some(modifier => modifier.enabled !== false)) {
      return component.binding === 'confirmation' && base ? { ...component, binding: undefined } : component;
    }
    if (text && (text.mode !== 'follow' || text.stack?.type !== 'string')) throw new Error('确认框的文字输入类型无效');
    textInputs.set(component.id, input);
    const { text: replaced, ...controls } = component.propertyControls ?? {};
    return { ...component, binding: undefined, parameterId: undefined, propertyControls: controls };
  });
  const media: Parameters<GodotMediaRequest>[] = [];
  const warnings: Diagnostic[] = [];
  const actions = dataDialogActions(project, pageId);
  const dialogResults = new Map<string, string>();
  const outputs = new Map<string, Record<string, BlueprintValue>>();
  const resultSources: NonNullable<GodotConfirmation['resultSources']> = Object.create(null);
  const resultInputs: ClickOutputs = Object.create(null);
  for (const component of components) {
    if (component.kind !== 'button') continue;
    const handlers = uiClickHandlers(project, pageId, component.id, components);
    const mounted = uiButtonClickPlan(project.ui, component);
    const steps = mounted?.mount.enabled !== false ? mounted?.plan?.steps.filter(step => step.enabled !== false && step.kind !== 'noop') : undefined;
    const answer = uiPageOutputDefaults(project, pageId);
    const sources: Record<string, GodotClickValue> = Object.create(null);
    let planInputs: Record<string, BlueprintValue> = {};
    let result: string;
    if (!handlers.length && mounted?.plan && steps?.length === 1 && steps[0].kind === 'finishDialog') {
      const issue = uiClickPlanComponentProblems(project, pageId, component)[0];
      if (issue) throw new Error(issue.message);
      planInputs = godotPlanInputs(project, mounted.plan);
      result = steps[0].actionId;
      for (const [key, stack] of Object.entries(steps[0].outputs ?? {})) {
        const port = dataDialogInterface(project, pageId).outputs.find(item => item.id === key);
        const source = godotUiStackValue(project, pageId, stack, {}, inputs, planInputs);
        if (!port || port.dataType !== stack.type || !validUiPageParameterValue(port.dataType, source.initial)) throw new Error('弹窗返回步骤的结果与本页输出声明不一致');
        if (uiValueSourceAtoms(source.base).some(atom => atom.kind === 'pageState')) throw new Error('弹窗返回步骤需要使用本次弹窗输入或作品参数');
        answer[key] = source.initial;
        if (source.base.kind !== 'literal' && source.base.kind !== 'resource'
          && !isFixedConfirmationParameter(pageId, 'outputs', key, project.ui.pageInterfaces?.[pageId])) sources[key] = source;
      }
    } else if (handlers.length === 1 && handlers[0].source === 'event' && !mounted && !component.action) {
      const handler = handlers[0];
      const graph = graphs.find(item => item.id === handler.graphId)!;
      const links = graph.links.filter(link => link.fromNodeId === handler.nodeId);
      const finish = links.length === 1 && graph.nodes.find(node => node.id === links[0].toNodeId);
      if (!finish || finish.type !== 'finishDataDialog' || links[0].toPinId !== 'exec_in' || graph.native || graph.script
        || graph.links.some(link => link.fromNodeId === finish.id || link.toNodeId === finish.id && link.toPinId !== 'exec_in')
        || dataDialogNodeTransferProblem(project, graph, finish, graph.links, pageId)) throw new Error('弹窗按钮需要直接连接有效的「返回弹窗结果」节点');
      result = String(finish.properties.actionId);
      for (const key of Object.keys(answer)) if (Object.hasOwn(finish.properties, 'out_' + key)) answer[key] = finish.properties['out_' + key] as BlueprintValue;
    } else continue;
    if (component.confirmBeforeClick || !actions.some(action => action.id === result) || outputs.has(result)
      && (JSON.stringify(outputs.get(result)) !== JSON.stringify(answer) || resultSources[result] || Object.keys(sources).length)) {
      throw new Error('弹窗按钮结果缺失、冲突或嵌套了确认操作');
    }
    if (Object.keys(sources).length && result !== dialogRoleActionId(project, pageId, 'cancel')) {
      resultSources[result] = sources;
      resultInputs[result] = planInputs;
    }
    outputs.set(result, answer);
    dialogResults.set(component.id, result);
  }
  const view = projectGodotPage(project, pageId, 'confirmation', (...args) => media.push(args), warnings, values, undefined, { ...projection, components }, { inputs, messageId, dialogResults });
  const acceptId = dialogRoleActionId(project, pageId, 'accept');
  const cancelId = dialogRoleActionId(project, pageId, 'cancel');
  const layers = view.layers(view.rows, new Set(confirmationActions));
  if (warnings.length) throw new Error(warnings[0].message);
  const resultActions: Record<string, string> = {};
  for (const layer of layers) {
    const action = layer.button?.action;
    if (!action || layer.button?.disabled) continue;
    const direct = dialogResults.get(layer.id);
    const result = direct ?? (action === 'confirmYes' ? acceptId : action === 'confirmNo' ? cancelId : undefined);
    if (result) resultActions[action] = result;
  }
  const hasResult = (id: string) => Object.values(resultActions).includes(id);
  if (!hasResult(acceptId) || !hasResult(cancelId)) throw new Error('确认页面需要可用的确定和取消按钮');
  if (actions.some(action => !hasResult(action.id))) throw new Error('弹窗页面有结果没有对应的可用按钮');
  const labels = layers.flatMap(layer => textInputs.has(layer.id) ? [{ id: layer.id, input: textInputs.get(layer.id)! }] : []);
  if (messageId && !layers.some(layer => messageLayers.has(layer.id))) throw new Error('确认页面缺少显示提示文字的控件');
  for (const layer of layers) if (textInputs.has(layer.id)) delete layer.bindings?.text;
  const cancellation = resolveUiPageCancellation(project.ui, pageId, { confirmation: true });
  const content = cancellation.backdrop ? uiBackdropContentIds(components, project) : undefined;
  for (const args of media) requireMedia(...args);
  const acceptButtonAction = Object.keys(resultActions).find(action => resultActions[action] === acceptId)!;
  const cancelButtonAction = Object.keys(resultActions).find(action => resultActions[action] === cancelId)!;
  return { pageId, layout: view.layout, layers, labels, content, resultActions, acceptButtonAction, cancelButtonAction,
    ...(requireVisibleMessage && { messageLayers: [...messageLayers] }),
    resultOutputs: Object.fromEntries(outputs), ...(Object.keys(resultSources).length && { resultSources, resultInputs }), ...cancellation };
}

export function godotConfirmations(project: Project, values: Record<string, VariableValue>, requireMedia: GodotMediaRequest, requireVisibleMessage = false) {
  const pages: ReturnType<typeof prepareConfirmation>[] = [];
  const indices = new Map<string, number>();
  function stageConfirmations(collect: GodotMediaRequest) {
    const previous = requireMedia;
    const start = pages.length;
    requireMedia = collect;
    return (accepted: boolean) => {
      requireMedia = previous;
      if (accepted) return;
      pages.length = start;
      for (const [key, index] of indices) if (index >= start) indices.delete(key);
    };
  }
  function confirm(call: NonNullable<UiComponent['confirmBeforeClick']>, sources?: Record<string, GodotClickValue>,
    answers?: ReadonlyMap<string, ClickOutputs[string][]>, dataDialog = false): GodotConfirmation {
    const pageId = presentedUiPageId(project, call.pageId ?? defaultConfirmationPageId);
    const contract = dataDialog && !requireVisibleMessage ? dataDialogInterface(project, pageId) : undefined;
    const mapped = confirmationMessageInputId(project, pageId);
    const messageId = contract && !contract.inputs.some(port => port.id === mapped && port.dataType === 'string') ? undefined : mapped;
    const supplied = { ...(messageId ? { [messageId]: '确认继续吗？' } : {}), ...call.inputs };
    const issue = contract ? dataDialogTransferProblem(project, pageId) : confirmationCallProblem(project, pageId, supplied);
    if (issue) throw new Error(issue);
    const inputs = uiPageInputValues(project, pageId, supplied, false, contract ? 'data' : true);
    for (const port of contract?.inputs ?? []) {
      const problem = uiPageInputProblem(project, pageId, port, inputs[port.id]);
      if (problem) throw new Error(problem);
    }
    const message = messageId ? inputs[messageId] : '';
    if (typeof message !== 'string') throw new Error('确认框的提示文字输入无效');
    const key = JSON.stringify([pageId, messageId, Object.entries(inputs).filter(([id]) => id !== messageId)]);
    let page = indices.get(key);
    if (page === undefined) {
      const definition = prepareConfirmation(project, pageId, values, requireMedia, inputs, requireVisibleMessage, messageId);
      page = pages.push(definition) - 1;
      indices.set(key, page);
    }
    if (sources) {
      const candidates = godotUiImageParameters(project, values);
      for (const source of Object.values(sources)) if (source.valueType === 'asset') {
        if (source.assetIds) {
          for (const id of source.assetIds) if (project.assets.some(asset => asset.id === id && asset.kind === 'image')) requireMedia(id, 'image');
          continue;
        }
        for (const atom of uiValueSourceAtoms(source.base)) {
          const ids = atom.kind === 'resource' ? [atom.id] : atom.kind === 'variable' ? candidates.get(atom.variableId) ?? []
            : atom.kind === 'stepOutput' ? answers?.get(atom.stepId)?.map(result => result[atom.outputId]) ?? []
            : atom.kind === 'literal' && typeof atom.value === 'string' ? [atom.value] : [];
          for (const id of ids) if (typeof id === 'string' && project.assets.some(asset => asset.id === id && asset.kind === 'image')) requireMedia(id, 'image');
        }
      }
    }
    const { resultOutputs, resultSources } = pages[page];
    return { page, message, inputs, messageInputId: messageId, resultOutputs, ...(resultSources && { resultSources }) };
  }
  function restartPrompt() {
    const pageId = presentedUiPageId(project, defaultConfirmationPageId);
    const input = confirmationMessageInputId(project, pageId);
    if (!input) throw new Error('确认页面缺少提示文字输入');
    return { ...confirm({}), input };
  }
  return { confirm, pages, restartPrompt, stageConfirmations };
}
