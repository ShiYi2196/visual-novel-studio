import type { Project, UiValueStack } from '../core/model';
import { confirmationMessageInputId, defaultConfirmationPageId, dialogRoleActionId } from '../core/ui-confirmation';
import { systemConfirmationRouteProblem, type SystemConfirmationContext } from '../core/ui-confirmation-validation';
import { presentedUiPageId } from '../core/ui-pages';
import { evaluateUiValueStack } from '../core/ui-value-source';
import { godotConfirmations } from './godot-ui-confirmation';
import type { GodotClickValue } from './godot-ui-value';
import type { GodotMediaRequest } from './godot-visuals';

export function godotDeleteConfirmation(project: Project, collect: GodotMediaRequest) {
  const configured = project.ui.confirmation?.routes?.deleteSave;
  const route = configured?.enabled === false ? undefined : configured;
  const variables = Object.fromEntries(project.variables.map(variable => [variable.id, variable.initial]));
  const media: Parameters<GodotMediaRequest>[] = [];
  const dialogs = godotConfirmations(project, variables, (...args) => media.push(args), true);
  const system: SystemConfirmationContext = { operation: 'deleteSave', message: '确定删除存档吗？', slot: '1-1',
    slotPage: '1', slotIndex: 1, slotName: '1', slotOccupied: true, slotTime: '', slotTitle: '' };
  function source(stack: UiValueStack): GodotClickValue {
    const initial = evaluateUiValueStack(project, stack, { variables, system });
    if (Array.isArray(initial)) throw new Error('删除确认不支持列表实参');
    return { base: stack.base, valueType: stack.type, initial, modifiers: stack.modifiers };
  }
  function prompt(settings: typeof route) {
    const pageId = presentedUiPageId(project, settings?.pageId ?? defaultConfirmationPageId);
    const problem = systemConfirmationRouteProblem(project, 'deleteSave', { ...settings, pageId });
    if (problem) throw new Error(problem);
    const messageInputId = confirmationMessageInputId(project, pageId);
    if (!messageInputId) throw new Error('删除确认页面缺少提示文字输入');
    const sources = Object.fromEntries(Object.entries(settings?.inputs ?? {}).map(([id, stack]) => [id, source(stack)]));
    const inputs = Object.fromEntries(Object.entries(sources).map(([id, value]) => [id, value.initial]));
    const call = dialogs.confirm({ pageId, inputs }, sources);
    const definition = dialogs.pages[call.page];
    const accept = settings?.acceptActionId ?? dialogRoleActionId(project, pageId, 'accept');
    const acceptButtonAction = Object.keys(definition.resultActions).find(action => definition.resultActions[action] === accept);
    if (!acceptButtonAction || acceptButtonAction === definition.cancelButtonAction) throw new Error('删除确认选项不可用');
    const resultActions = Object.fromEntries(Object.entries(definition.resultActions).map(([action, result]) =>
      [action, result === accept ? 'confirm' : 'cancel']));
    return { definition: { ...definition, resultActions, acceptButtonAction }, inputs: call.inputs, sources,
      messageInputId, message: settings?.message?.trim() || undefined };
  }
  const primary = prompt(route);
  const when = route?.when && source(route.when);
  const fallback = when && prompt(undefined);
  for (const args of media) collect(...args);
  return { ...primary, when, fallback };
}
