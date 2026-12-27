import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Box, X } from 'lucide-react';
import { errorMessage } from '../core/error-message';
import type { Project } from '../core/model';
import { componentName } from '../core/ui-names';
import { createUiPrefab, uiPrefabSource } from '../core/ui-prefab';
import { uiPrefabFieldChoices, type UiPrefabFieldRequest } from '../core/ui-prefab-fields';
import { WorkbenchDialog } from './WorkbenchDialog';
import { Field } from './components';
import type { Commit } from './editor';
import './ui-prefab.css';

interface Props {
  project: Project;
  pageId: string;
  rootId: string;
  commit: Commit;
  disabled?: boolean;
  close: () => void;
  created: (id: string) => void;
}

function describeSelection(project: Project, pageId: string, rootId: string) {
  try {
    const { source } = uiPrefabSource(project, pageId, [rootId]);
    const members = new Map(source.components.map(item => [item.id, item]));
    const choices = source.components.flatMap(member => {
      const owner = member.objectId && members.get(member.objectId);
      const caption = owner ? componentName(owner) + ' / ' + componentName(member) : componentName(member);
      return uiPrefabFieldChoices(member).map(field => ({ ...field, componentId: member.id, caption,
        label: componentName(owner || member) + ' · ' + field.name,
        sample: field.path === 'text' ? member.text : field.path === 'assetId' ? project.assets.find(asset => asset.id === member.assetId)?.name : undefined,
      }));
    });
    return { source, name: componentName(members.get(rootId)!), common: choices.filter(field => field.common), other: choices.filter(field => !field.common) };
  } catch (error) { return { problem: errorMessage(error) }; }
}

export function UiPrefabAuthor({ project, pageId, rootId, commit, disabled, close, created }: Props) {
  const selection = useMemo(() => describeSelection(project, pageId, rootId), [project, pageId, rootId]);
  const [name, setName] = useState(() => (selection.name ?? '').slice(0, 120));
  const [fields, setFields] = useState<UiPrefabFieldRequest[]>([]);
  const [error, setError] = useState('');
  const { source, common, other } = selection;
  const problem = selection.problem || error;
  const submit = () => {
    if (!source || disabled) return;
    try {
      let id = '';
      const applied = commit('制作界面预制体', draft => {
        if (draft.id !== project.id || draft.ui.activeInstanceId !== project.ui.activeInstanceId) throw new Error('界面方案已切换，请重新选择对象。');
        id = createUiPrefab(draft, pageId, [rootId], name, fields).id;
      }, { separate: true });
      if (applied !== false && id) created(id);
    } catch (failure) { setError(errorMessage(failure)); }
  };
  const option = ({ componentId, path, caption, name: property, label, sample }: NonNullable<typeof common>[number]) => {
    const selected = fields.find(field => field.componentId === componentId && field.path === path);
    const toggle = () => {
      if (selected) setFields(fields.filter(field => field !== selected));
      else {
        const base = label.slice(0, 110);
        let suggested = base, suffix = 2;
        while (fields.some(field => field.name.trim() === suggested)) suggested = base + ' ' + suffix++;
        setFields([...fields, { componentId, path, name: suggested }]);
      }
    };
    return <div className="ui-prefab-option" key={componentId + ':' + path}>
      <label>
        <input type="checkbox" data-prefab-source={componentId} data-prefab-path={path} checked={!!selected} onChange={toggle} />
        <span><strong>{property}</strong><small title={caption}>{caption}</small></span>
      </label>
      {selected ? <input aria-label="公开字段名称" title={'为「' + caption + '」的' + property + '命名'} maxLength={120} value={selected.name}
        onChange={event => setFields(fields.map(field => field === selected ? { ...field, name: event.target.value } : field))} />
        : sample && <span className="ui-prefab-sample" title={sample}>{sample}</span>}
    </div>;
  };
  return createPortal(<WorkbenchDialog label="制作预制体" onCancel={close} isolateEscape>
    <form className="dialog ui-prefab-author" onChange={() => setError('')} onSubmit={event => { event.preventDefault(); submit(); }}>
      <header><Box size={18} /><h2>制作预制体</h2><button type="button" className="icon-button" aria-label="关闭制作预制体" onClick={close}><X size={17} /></button></header>
      {source && <div className="ui-prefab-form">
        <Field label="预制体名称" layout="stacked"><input data-dialog-initial aria-label="新预制体名称" maxLength={120} onFocus={event => event.target.select()} value={name} onChange={event => setName(event.target.value)} /></Field>
        <p>{source.components.filter(member => !member.objectId).length} 个对象 · {source.graphs.length} 张蓝图 · {source.animations.length} 段动画</p>
        {!!source.bindings.length && <p>放入时选择参数　{source.bindings.map(binding => binding.name).join('、')}</p>}
        <h3>每份都能单独改的内容</h3>
        <p>{common.length || other.length ? '勾选属性，给它起个容易辨认的名字。' : '当前对象没有可公开的属性。'}</p>
        {common.map(option)}
        {!!other.length && <details open={!common.length || undefined}><summary>更多属性（{other.length}）</summary>{other.map(option)}</details>}
      </div>}
      {problem && <p role="alert" className="ui-prefab-message error">{problem}</p>}
      <footer><span>已选 {fields.length} 项</span><button type="button" className="small-button" onClick={close}>取消</button>
        <button type="submit" className="primary" disabled={disabled || !source || !name.trim() || fields.some(field => !field.name.trim())}>保存预制体</button></footer>
    </form>
  </WorkbenchDialog>, document.body);
}
