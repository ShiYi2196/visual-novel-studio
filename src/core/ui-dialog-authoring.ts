import type { Project, UiPageInterface } from './model';
import { confirmationPageInterface, dataDialogActions, isConfirmationPage } from './ui-confirmation';
import { confirmationAdapterProblem } from './ui-dialog-contract';
import { editableDialogProjectFormat, requireProjectFormat } from './project-format';
import { uiPageInterface } from './ui-page-interface';

export function enableEditableDialogInterface(project: Project, pageId: string): UiPageInterface {
  if (!isConfirmationPage(project, pageId)) throw new Error('请先将页面打开方式设为等待关闭的叠加弹窗。');
  const definition = confirmationPageInterface(project, pageId);
  if (definition.version !== 1) throw new Error('请先恢复受支持的页面接口，再转换。');
  if (definition.confirmationAdapter) return definition;
  if (project.extensions?.adoptions.some(adoption => 'ui:' + adoption.slot === pageId)) throw new Error('此页面仍关联扩展原件，请先保留内容并解除关联，再转换接口。');
  const updated: UiPageInterface = { ...definition,
    inputs: definition.inputs.map(parameter => ({ ...parameter })), outputs: definition.outputs.map(parameter => ({ ...parameter })),
    dialogActions: dataDialogActions(project, pageId).map(action => ({ ...action })),
    confirmationAdapter: { version: 1,
      ...(definition.inputs.some(parameter => parameter.id === 'message' && parameter.dataType === 'string') ? { messageInputId: 'message' } : {}),
      ...(definition.outputs.some(parameter => parameter.id === 'confirmed' && parameter.dataType === 'boolean') ? { confirmedOutputId: 'confirmed' } : {}),
    },
  };
  (project.ui.pageInterfaces ??= {})[pageId] = updated;
  requireProjectFormat(project, editableDialogProjectFormat);
  return updated;
}

export function changeConfirmationAdapter(project: Project, pageId: string, adapter: NonNullable<UiPageInterface['confirmationAdapter']>) {
  const definition = uiPageInterface(project, pageId);
  if (!definition?.confirmationAdapter || definition.version !== 1) throw new Error('请先转换为可编辑弹窗接口。');
  const updated = { ...definition, confirmationAdapter: { ...adapter } };
  const problem = confirmationAdapterProblem(updated);
  if (problem) throw new Error(problem);
  (project.ui.pageInterfaces ??= {})[pageId] = updated;
  requireProjectFormat(project, editableDialogProjectFormat);
}
