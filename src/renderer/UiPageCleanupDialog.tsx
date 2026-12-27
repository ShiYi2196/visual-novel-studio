import { useMemo, useState } from 'react';
import type { Project } from '../core/model';
import { builtinUiPagesRemovalProblems, removeBuiltinUiPages, unusedBuiltinUiPages } from '../core/ui-page-removal';
import type { Commit } from './editor';
import { WorkbenchDialog } from './WorkbenchDialog';

export function UiPageCleanupDialog({ project, commit, onClose }: { project: Project; commit: Commit; onClose: () => void }) {
  const pages = useMemo(() => unusedBuiltinUiPages(project), [project]);
  const [selected, setSelected] = useState(() => pages.map(page => page.id));
  const ids = useMemo(() => selected.filter(id => pages.some(page => page.id === id)), [selected, pages]);
  const problems = useMemo(() => builtinUiPagesRemovalProblems(project, ids), [project, ids]);
  const [error, setError] = useState('');
  return <WorkbenchDialog label="清理多余系统页面" onCancel={onClose} isolateEscape><form className="dialog" onSubmit={event => {
    event.preventDefault();
    if (!ids.length || problems.length) return;
    try {
      if (commit('清理多余系统页面', draft => removeBuiltinUiPages(draft, ids), { separate: true }) !== false) onClose();
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  }}>
    <h2>清理多余系统页面</h2>
    <p>删除所选页面在全部界面方案中的布局和页面数据，可撤销。剧情章节、普通文字输入、角色音量管理和素材会保留。</p>
    {ids.includes('ui:pause') && project.ui.menuShortcutPage === 'pause' && <p>删除暂停菜单后，菜单快捷键会改用可用的存读档或设置页面。</p>}
    <div className="ui-page-cleanup-list">{pages.map(page => {
      const problem = problems.find(item => item.pageId === page.id);
      return <div key={page.id}><label><input type="checkbox" checked={ids.includes(page.id)} onChange={event => { setError(''); setSelected(previous => event.target.checked ? [...previous, page.id] : previous.filter(id => id !== page.id)); }} /><span>{page.name}</span></label>{problem && <p className="error-text" role="alert">{problem.message}</p>}</div>;
    })}{!pages.length && <p>没有需要清理的页面。</p>}</div>
    {error && <p role="alert">{error}</p>}
    <div className="dialog-actions"><button type="button" onClick={onClose} data-dialog-initial>取消</button><button type="submit" disabled={!ids.length || problems.length > 0}>删除所选页面</button></div>
  </form></WorkbenchDialog>;
}
