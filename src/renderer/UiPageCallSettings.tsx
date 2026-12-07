import { useEffect, useState } from 'react';
import type { Project } from '../core/model';
import { dataDialogInterface } from '../core/ui-confirmation';
import { changeUiPageCallable } from '../core/ui-page-callable';
import { uiPage } from '../core/ui-pages';

export function UiPageCallSettings({ project, pageId, perform }: { project: Project; pageId: string; perform: (label: string, edit: (project: Project) => void) => boolean }) {
  const stored = dataDialogInterface(project, pageId).callable;
  const [category, setCategory] = useState(stored?.category ?? ''), [description, setDescription] = useState(stored?.description ?? '');
  useEffect(() => { setCategory(stored?.category ?? ''); setDescription(stored?.description ?? ''); }, [pageId, stored?.category, stored?.description]);
  const apply = (field: 'category' | 'description', value: string) => {
    if (value.trim() === (stored?.[field] ?? '')) return;
    if (!perform('修改界面调用信息', draft => {
      const current = dataDialogInterface(draft, pageId).callable;
      if ((current?.[field] ?? '') !== (stored?.[field] ?? '')) throw new Error('调用信息已变化，请重新编辑。');
      changeUiPageCallable(draft, pageId, { ...current, [field]: value });
    })) { setCategory(stored?.category ?? ''); setDescription(stored?.description ?? ''); }
  };
  return <details className="ui-page-call-settings"><summary>调用设置</summary>
    <span className="muted">调用名称：{uiPage(project, pageId)?.name}</span>
    <label className="blueprint-member-field"><span>菜单分类</span><input aria-label="界面调用分类" maxLength={80} placeholder="界面弹窗" value={category} onChange={event => setCategory(event.currentTarget.value)} onBlur={() => apply('category', category)} /></label>
    <label className="blueprint-member-field"><span>功能说明</span><textarea aria-label="界面调用说明" maxLength={1000} rows={2} value={description} onChange={event => setDescription(event.currentTarget.value)} onBlur={() => apply('description', description)} /></label>
  </details>;
}
