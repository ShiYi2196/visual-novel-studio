import type { UiPageSlot } from '../core/blueprints/lowering';
import type { BlueprintGraph, BlueprintNode, BlueprintValue, Project } from '../core/model';
import { confirmationInputPinId, confirmationPageInterface, confirmationResultOutputId, dataDialogActions, dialogRoleActionId, isFixedConfirmationParameter } from '../core/ui-confirmation';
import { uiPageInterface, uiPageNodeContractId, uiPageNodePageId, uiPageNodePins, uiPageParameterDefault, validUiPageParameterValue } from '../core/ui-page-interface';
import { presentedUiPageId } from '../core/ui-pages';
import type { GodotUiHandlers } from './godot-ui-button';
import type { GodotPageStory } from './godot-page-story';

type PrepareConfirmation = NonNullable<GodotUiHandlers['confirm']>;

function question(project: Project, graph: BlueprintGraph, node: BlueprintNode, confirm: PrepareConfirmation): UiPageSlot {
  const pageId = uiPageNodePageId(graph, node);
  const target = presentedUiPageId(project, pageId);
  const definition = confirmationPageInterface(project, pageId);
  if (dataDialogActions(project, target).length !== 2) throw new Error('确认操作需要确定和取消两个选项');
  const inputs: Record<string, BlueprintValue> = {};
  for (const parameter of definition.inputs) {
    const pinId = confirmationInputPinId(parameter.id, definition);
    if (pinId === 'message') continue;
    if (graph.links.some(link => link.toNodeId === node.id && link.toPinId === pinId)) throw new Error('确认框的附加输入目前只支持固定值');
    const value = node.properties[pinId] ?? node.pins.find(pin => pin.id === pinId)?.defaultValue;
    if (value === undefined) continue;
    if (!validUiPageParameterValue(parameter.dataType, value)) throw new Error(`确认框输入「${parameter.name}」的类型不正确`);
    inputs[parameter.id] = value;
  }
  const dataDialog = node.properties.clickDialog === true;
  const { resultOutputs, resultSources, ...call } = confirm({ pageId, inputs }, undefined, undefined, dataDialog);
  if (resultSources) throw new Error('动态弹窗结果请通过按钮的询问弹窗步骤读取');
  const confirmedId = dataDialog && !isFixedConfirmationParameter(target, 'outputs', 'confirmed', project.ui.pageInterfaces?.[target])
    ? undefined : confirmationResultOutputId(project, target);
  const answers = [false, true].map(accepted => {
    const actionId = dialogRoleActionId(project, target, accepted ? 'accept' : 'cancel');
    const result = accepted ? resultOutputs?.[actionId] : undefined;
    const fields = definition.outputs.map(parameter => {
      const value = parameter.id === confirmedId ? accepted : result?.[parameter.id] ?? uiPageParameterDefault(parameter);
      if (!validUiPageParameterValue(parameter.dataType, value)) throw new Error(`确认框结果「${parameter.name}」的类型不正确`);
      return [`out_${parameter.id}`, value];
    });
    return { accepted, ...Object.fromEntries(fields) };
  });
  const message = (!dataDialog || !!call.messageInputId) && node.pins.some(pin => pin.id === 'message');
  if (message && !call.messageInputId) throw new Error('确认框缺少提示文字输入');
  return { type: 'confirmMessage', definition: call, answers, message };
}

export function godotUiPageSlots(project: Project, graph: BlueprintGraph, gamePage: boolean, confirm?: PrepareConfirmation, playback?: GodotPageStory) {
  const slots = new Map<string, UiPageSlot>();
  for (const node of graph.nodes) {
    const { type } = node;
    if (type === 'playStory') {
      if (!playback) throw new Error('请在启动流程或剧情打开的自定义页面中使用「进入剧情」');
      const index = playback.blueprint(graph, node);
      slots.set(node.id, { type, index, returns: playback.playbacks[index].mode === 'call' });
      continue;
    }
    if (type !== 'getPageInput' && type !== 'getPageOutput' && type !== 'setPageOutput' && type !== 'closeUiPage' && type !== 'preventPageClose' && type !== 'confirmMessage') continue;
    if (graph.kind !== 'ui' || !graph.uiPageId) throw new Error('页面操作需要所属页面的事件图');
    const expected = uiPageNodePins(project, graph, node);
    if (!expected || expected.length !== node.pins.length || expected.some(pin => !node.pins.some(item => item.id === pin.id && item.direction === pin.direction && item.dataType === pin.dataType))) {
      throw new Error('页面接口的连接点已变化，请重新选择页面或结果');
    }
    if (type === 'confirmMessage') {
      if (!confirm) throw new Error('当前环境缺少确认框');
      slots.set(node.id, question(project, graph, node, confirm));
      continue;
    }
    if (!gamePage || graph.uiPageId !== uiPageNodePageId(graph, node) || graph.uiPageId !== uiPageNodeContractId(graph, node)
      || graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'pageId')) throw new Error('只能在本次调用的游戏页中读写接口或关闭本页');
    if (type === 'preventPageClose') {
      slots.set(node.id, { type });
      continue;
    }
    const definition = uiPageInterface(project, graph.uiPageId);
    if (type === 'closeUiPage') {
      const outputs = (definition?.outputs ?? []).filter(parameter => Object.hasOwn(node.properties, `out_${parameter.id}`)
        || graph.links.some(link => link.toNodeId === node.id && link.toPinId === `out_${parameter.id}`)).map(parameter => parameter.id);
      slots.set(node.id, { type, outputs });
      continue;
    }
    const parameters = type === 'getPageInput' ? definition?.inputs : definition?.outputs;
    const port = parameters?.find(parameter => parameter.id === node.properties.parameterId);
    if (!port) throw new Error(type === 'getPageInput' ? '所选页面输入已不存在' : '所选页面结果已不存在');
    slots.set(node.id, { type, key: port.id, dataType: port.dataType });
  }
  return slots.size ? slots : undefined;
}
