import { useState } from 'react';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import { synchronizeBlueprintSignatures } from '../core/blueprint';
import type { Project, UiPageParameter } from '../core/model';
import { createUiPageParameter, changeUiPageParameter, removeUiPageParameter, uiPageInterface, uiPageParameterTypes } from '../core/ui-page-interface';
import type { Commit } from './editor';
import { BlueprintValueInput } from './BlueprintValueInput';
import { EditorPageTextInput } from './EditorPageTextInput';
import { WorkbenchDialog } from './WorkbenchDialog';
import { IconButton } from './components';

export function SceneParameters({ project, pageId, commit }: { project: Project; pageId: string; commit: Commit }) {
  const [creating, setCreating] = useState(false), [name, setName] = useState(''), [type, setType] = useState<UiPageParameter['dataType']>('story'), [error, setError] = useState('');
  const inputs = uiPageInterface(project, pageId)?.inputs ?? [];
  const apply = (label: string, edit: (draft: Project) => void) => {
    try { if (commit(label, draft => { edit(draft); synchronizeBlueprintSignatures(draft); }, { separate: true }) === false) return false; setError(''); return true; }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); return false; }
  };
  return <details className="scene-parameters"><summary>场景参数{inputs.length ? ` · ${inputs.length}` : ''}</summary>
    {!!inputs.length && <div className="scene-parameter-columns" aria-hidden="true"><span>参数</span><span>默认值</span><span>调用</span></div>}
    <div className="scene-parameter-list">{inputs.map(parameter => <section key={parameter.id} aria-label={`场景参数 ${parameter.name}`}>
      <div className="scene-parameter-heading"><EditorPageTextInput label={`参数名称 ${parameter.name}`} value={parameter.name} onChange={name => apply('重命名场景参数', draft => changeUiPageParameter(draft, pageId, 'inputs', { ...parameter, name }))} />
        <small>{uiPageParameterTypes[parameter.dataType]}</small></div>
      <div className="scene-parameter-default">{parameter.required ? <small className="muted">由调用处传入</small> : <BlueprintValueInput compact project={project} type={parameter.dataType} label={`场景参数默认值 ${parameter.name}`} value={parameter.defaultValue} onChange={defaultValue => apply('修改场景参数默认值', draft => changeUiPageParameter(draft, pageId, 'inputs', { ...parameter, defaultValue }))} />}</div>
      <div className="scene-parameter-tools"><label className="check-field" title="每次调用这个场景时必须传入"><input type="checkbox" aria-label={`${parameter.name}调用时必填`} checked={parameter.required} onChange={event => apply('设置场景参数必填', draft => changeUiPageParameter(draft, pageId, 'inputs', { ...parameter, required: event.target.checked, ...(event.target.checked ? { defaultValue: undefined } : {}) }))} />必填</label>
        <IconButton title={`清除默认值 ${parameter.name}`} disabled={parameter.defaultValue === undefined} onClick={() => apply('清除场景参数默认值', draft => changeUiPageParameter(draft, pageId, 'inputs', { ...parameter, defaultValue: undefined }))}><RotateCcw size={13} /></IconButton>
        <IconButton title={`删除参数 ${parameter.name}`} onClick={() => apply('删除场景参数', draft => removeUiPageParameter(draft, pageId, 'inputs', parameter.id))}><Trash2 size={14} /></IconButton></div>
    </section>)}</div>
    <button type="button" className="small-button" onClick={() => { setName(''); setError(''); setCreating(true); }}><Plus size={14} />添加参数</button>
    {error && <p role="alert">{error}</p>}
    {creating && <WorkbenchDialog label="添加场景参数" onCancel={() => setCreating(false)}><form className="dialog scene-parameter-dialog" onSubmit={event => { event.preventDefault(); if (apply('添加场景参数', draft => createUiPageParameter(draft, pageId, 'inputs', name, type))) setCreating(false); }}>
      <h2>添加场景参数</h2><label>名称<input data-dialog-initial aria-label="场景参数名称" required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
      <label>类型<select aria-label="场景参数类型" value={type} onChange={event => setType(event.target.value as UiPageParameter['dataType'])}>{Object.entries(uiPageParameterTypes).filter(([key]) => key !== 'uiTransform' && key !== 'component').map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      {error && <p role="alert">{error}</p>}<footer><button type="button" onClick={() => setCreating(false)}>取消</button><button type="submit" className="primary" disabled={!name.trim()}>添加</button></footer>
    </form></WorkbenchDialog>}
  </details>;
}
