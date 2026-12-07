import type { Project } from '../core/model';
import { changeConfirmationAdapter, enableEditableDialogInterface } from '../core/ui-dialog-authoring';
import { uiPageInterface } from '../core/ui-page-interface';

export function UiDialogContractEditor({ project, pageId, disabled, perform }: {
  project: Project; pageId: string; disabled: boolean; perform(label: string, action: (draft: Project) => void): boolean;
}) {
  const definition = uiPageInterface(project, pageId), adapter = definition?.confirmationAdapter;
  if (!adapter) return <div className="ui-popup-option-tools"><button type="button" className="small-button" disabled={disabled}
    title="保留现有参数和调用，解除旧系统接口限制；可撤销。"
    onClick={() => perform('转换为可编辑弹窗接口', draft => { enableEditableDialogInterface(draft, pageId); })}>转为可编辑弹窗接口</button></div>;
  const change = (field: 'messageInputId' | 'confirmedOutputId', value: string) => perform('修改确认调用映射', draft => {
    const current = draft.ui.pageInterfaces?.[pageId]?.confirmationAdapter;
    if (!current) throw new Error('页面接口已变化，请重新选择。');
    changeConfirmationAdapter(draft, pageId, { ...current, [field]: value || undefined });
  });
  return <details className="ui-confirmation-advanced" data-dialog-contract>
    <summary>确认调用映射</summary>
    <fieldset className="ui-popup-option-editor ui-dialog-contract-fields" disabled={disabled}>
      <label>提示传入<select aria-label="确认调用的提示输入" value={adapter.messageInputId ?? ''} onChange={event => change('messageInputId', event.target.value)}>
        <option value="">不传入</option>
        {definition?.inputs.filter(parameter => parameter.dataType === 'string').map(parameter => <option key={parameter.id} value={parameter.id}>{parameter.name}</option>)}
      </select></label>
      <label>确认结果写入<select aria-label="确认调用的结果输出" value={adapter.confirmedOutputId ?? ''} onChange={event => change('confirmedOutputId', event.target.value)}>
        <option value="">不写入</option>
        {definition?.outputs.filter(parameter => parameter.dataType === 'boolean').map(parameter => <option key={parameter.id} value={parameter.id}>{parameter.name}</option>)}
      </select></label>
      <small className="ui-page-help">用于系统询问和“显示确认框”。普通弹窗按本页选项和输出返回。</small>
    </fieldset>
  </details>;
}
