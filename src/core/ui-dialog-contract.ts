import type { UiPageInterface } from './model';

export function usesAuthoredDialogInterface(definition?: UiPageInterface): boolean {
  return definition?.confirmationAdapter !== undefined;
}

export function confirmationMessageParameterId(definition?: UiPageInterface): string | undefined {
  return definition?.confirmationAdapter ? definition.confirmationAdapter.messageInputId : 'message';
}

export function confirmationResultParameterId(definition?: UiPageInterface): string | undefined {
  return definition?.confirmationAdapter ? definition.confirmationAdapter.confirmedOutputId : 'confirmed';
}

export function confirmationAdapterProblem(definition: UiPageInterface): string | undefined {
  const adapter = definition.confirmationAdapter;
  if (!adapter) return;
  if (adapter.messageInputId && !definition.inputs.some(parameter => parameter.id === adapter.messageInputId && parameter.dataType === 'string')) return '确认调用的提示输入已不存在或不是文字，请重新关联。';
  if (adapter.confirmedOutputId && !definition.outputs.some(parameter => parameter.id === adapter.confirmedOutputId && parameter.dataType === 'boolean')) return '确认调用的结果输出已不存在或不是开关，请重新关联。';
}

export function editableConfirmationInterface(): UiPageInterface {
  return {
    version: 1,
    inputs: [{ id: 'message', name: '提示文字', direction: 'input', dataType: 'string', required: false, defaultValue: '' }],
    outputs: [],
    dialogActions: [{ id: 'confirm', label: '确认', role: 'accept' }, { id: 'cancel', label: '取消', role: 'cancel' }],
    confirmationAdapter: { version: 1, messageInputId: 'message' },
  };
}
