import type { Project, UiComponent } from '../core/model';
import { confirmationMessageInputId, confirmationPageOptions, defaultConfirmationPageId } from '../core/ui-confirmation';
import { uiLegacyClickConfirmationProblem } from '../core/ui-click-steps-authoring';

export function UiConfirmBeforeClick({ project, component, pageId, disabled, onConvert }: {
  project: Project; component: UiComponent; pageId: string; disabled?: boolean; onConvert: () => void;
}) {
  const confirmation = component.confirmBeforeClick;
  if (!confirmation) return null;
  const target = confirmation.pageId ?? defaultConfirmationPageId;
  const page = confirmationPageOptions(project).find(option => option.id === target);
  const problem = uiLegacyClickConfirmationProblem(project, pageId, component.id);
  const messageId = confirmationMessageInputId(project, target);
  const message = messageId ? confirmation.inputs?.[messageId] : undefined;
  return <details className="ui-click-steps-legacy" data-ui-confirm-before-click>
    <summary>旧版执行前二次确认</summary>
    <div className="ui-click-steps-legacy-body">
      <span>{page?.name ?? '原确认框不可用'}</span>
      {typeof message === 'string' && <span className="muted">{message === '' ? '提示文字：空文字' : `提示文字：${message}`}</span>}
      <small className="muted">旧确认保留原执行顺序。{problem ? ` ${problem}` : ''}</small>
      {!problem && <button type="button" className="text-button" disabled={disabled} onClick={onConvert}>转换为确认操作</button>}
    </div>
  </details>;
}
