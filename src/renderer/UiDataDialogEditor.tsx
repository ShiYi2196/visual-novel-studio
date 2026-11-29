import { useState } from 'react';
import { ListChecks, Plus, Trash2 } from 'lucide-react';
import type { Project, UiDialogAction } from '../core/model';
import { dataDialogActions } from '../core/ui-confirmation';
import { setDataDialogActions } from '../core/ui-popup-results';
import { UiEventDetail, useUiEventSidebar } from './UiEventSidebar';
import type { Commit } from './editor';

const roles = { other: '普通选项', accept: '确认选项', cancel: '取消选项' } as const;

export function UiDataDialogEditor({ project, pageId, commit, finish }: { project: Project; pageId: string; commit: Commit; finish?: (actionId: string) => void }) {
  const sidebar = useUiEventSidebar(), detailId = `popup-actions:${pageId}`;
  const [expanded, setExpanded] = useState(false), [creating, setCreating] = useState(false), [error, setError] = useState('');
  const [label, setLabel] = useState(''), [id, setId] = useState(''), [selected, setSelected] = useState('');
  const actions = dataDialogActions(project, pageId), authored = project.ui.pageInterfaces?.[pageId]?.dialogActions?.length;
  const current = actions.find(action => action.id === selected) ?? actions[0];
  const change = (name: string, apply: (current: readonly UiDialogAction[]) => UiDialogAction[]) => {
    try {
      let applied = false;
      commit(name, draft => { setDataDialogActions(draft, pageId, apply(dataDialogActions(draft, pageId))); applied = true; }, { separate: true });
      if (!applied) throw new Error('当前页面已变更，请重新选择。');
      setError(''); return true;
    } catch (issue) { setError(issue instanceof Error ? issue.message : String(issue)); return false; }
  };
  const add = () => {
    let serial = 1;
    while (actions.some(option => option.id === `option_${serial}`)) serial++;
    setId(`option_${serial}`); setLabel(''); setError(''); setCreating(true);
  };
  const form = <div className="ui-popup-options" data-ui-popup-actions>
    <div className="ui-popup-option-row"><select aria-label="选择弹窗选项" value={current?.id ?? ''} onChange={event => { setSelected(event.target.value); setCreating(false); setError(''); }}>
      {actions.map(action => <option key={action.id} value={action.id}>{action.label}</option>)}
    </select><button type="button" className="icon-button" aria-label="新增弹窗选项" title="新增弹窗选项" disabled={actions.length >= 64} onClick={add}><Plus size={14} /></button></div>
    {creating ? <form className="ui-popup-option-editor" aria-label="新增弹窗选项" onSubmit={event => {
      event.preventDefault();
      if (!label.trim() || !/^[a-z][a-z0-9_]{0,63}$/.test(id) || ['prototype', 'constructor'].includes(id) || actions.some(action => action.id === id)) { setError('请输入名称和未使用的小写标识（字母开头，可含数字及下划线）。'); return; }
      if (change('新增弹窗选项', previous => [...previous, { id, label: label.trim(), role: 'other' }])) { setSelected(id); setCreating(false); }
    }}>
      <label>名称<input autoFocus aria-label="新弹窗选项名称" value={label} maxLength={120} onChange={event => setLabel(event.target.value)} /></label>
      <label>稳定标识<input aria-label="新弹窗选项标识" value={id} maxLength={64} onChange={event => setId(event.target.value)} /></label>
      <div className="ui-popup-option-tools"><button type="submit" className="small-button" disabled={!label.trim() || !id}>创建选项</button><button type="button" className="text-button" onClick={() => { setCreating(false); setError(''); }}>取消</button></div>
    </form> : current && <div className="ui-popup-option-editor" key={current.id}>
      <label>名称<input key={current.label} aria-label="弹窗选项名称" defaultValue={current.label} maxLength={120} onBlur={event => {
        const text = event.currentTarget.value.trim();
        if (text === current.label) return;
        if (!text || !change('重命名弹窗选项', previous => previous.map(action => action.id === current.id ? { ...action, label: text } : action))) event.currentTarget.value = current.label;
      }} /></label>
      <label>角色<select aria-label="弹窗选项角色" value={current.role || 'other'} onChange={event => {
        const role = event.target.value as NonNullable<UiDialogAction['role']>;
        change('修改弹窗选项角色', previous => previous.map(action => action.id === current.id ? { ...action, role } : action));
      }}>{(Object.entries(roles) as [keyof typeof roles, string][]).map(([role, name]) => <option key={role} value={role} disabled={role !== 'other' && actions.some(action => action.id !== current.id && action.role === role)}>{name}</option>)}</select></label>
      <small className="ui-page-help">标识：{current.id}</small>
      <div className="ui-popup-option-tools">{finish && <button type="button" className="small-button" onClick={() => finish(current.id)}>添加返回此选项节点</button>}
        {!!authored && <button type="button" className="icon-button" aria-label="删除所选弹窗选项" title="删除所选弹窗选项" onClick={() => change('移除弹窗选项', previous => previous.filter(action => action.id !== current.id))}><Trash2 size={14} /></button>}
      </div>
    </div>}
    {error && <p className="blueprint-member-error" role="alert">{error}</p>}
  </div>;
  return <div className="ui-page-parameters ui-popup-directory" data-ui-popup-option-directory>
    <button type="button" className="small-button" aria-label="编辑弹窗选项" aria-expanded={sidebar ? sidebar.active === detailId : expanded} onClick={() => sidebar ? sidebar.select(detailId) : setExpanded(!expanded)}><ListChecks size={14} /><span>弹窗选项</span><small>{actions.length}</small></button>
    {sidebar ? <UiEventDetail id={detailId} title="弹窗选项" kind="页面结果">{form}</UiEventDetail> : expanded && form}
  </div>;
}
