import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Box, Plus, X } from 'lucide-react';
import { uiPageSchema, type Project, type UiPrefab } from '../core/model';
import { createUiControllerPrefab, createUiPrefab, instantiateUiPrefab, removeUiPrefab, uiControllerPrefabPageProblem, uiControllerPrefabSlots, uiPrefabUses } from '../core/ui-prefab';
import { uiPageComponents } from '../core/ui-logic';
import { parameterKind, parameterKindNames } from '../core/parameter-sets';
import type { Commit } from './editor';
import { Field } from './components';
import './ui-prefab.css';

export function UiPrefabBindings({ project, prefab, value, onChange, disabled }: { project: Project; prefab: UiPrefab; value: Record<string, string>; onChange: (value: Record<string, string>) => void; disabled?: boolean }) {
  return <div className="ui-prefab-bindings">{prefab.bindings.length > 0 && <p>每个实例单独选择要读写的作品变量。</p>}{prefab.bindings.map(binding => <Field key={binding.id} label={`${binding.name} · ${parameterKindNames[binding.type]} · ${binding.access === 'readWrite' ? '读写' : '只读'}`}>
    <select aria-label={`预制体变量 ${binding.name}`} value={value[binding.id] ?? ''} disabled={disabled} onChange={event => onChange({ ...value, [binding.id]: event.target.value })}>
      <option value="">选择作品变量…</option>{project.variables.filter(variable => !variable.source && parameterKind(variable) === binding.type).map(variable => <option key={variable.id} value={variable.id}>{variable.name}</option>)}
    </select></Field>)}</div>;
}

export function UiPrefabLibrary({ project, pageId, selectedIds, commit, onSelect, onClose, focusId, disabled }: { project: Project; pageId: string; selectedIds: readonly string[]; commit: Commit; onSelect: (id: string) => void; onClose: () => void; focusId?: string; disabled?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(focusId ?? project.ui.prefabs?.[0]?.id ?? ''), [name, setName] = useState('');
  const [bindings, setBindings] = useState<Record<string, string>>({}), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const prefabs = project.ui.prefabs ?? [], prefab = prefabs.find(prefab => prefab.id === selected);
  const peers = uiPageComponents(project, pageId);
  const controller = selectedIds.length === 1 ? peers.find(item => item.id === selectedIds[0] && item.controller) : undefined;
  const page = uiPageSchema.safeParse(pageId.startsWith('ui:') ? pageId.slice(3) : 'custom');
  const incompatiblePage = prefab && page.success ? uiControllerPrefabPageProblem(prefab, page.data, { project, pageId }) : undefined;
  useEffect(() => { const previous = document.activeElement as HTMLElement | null; dialog.current?.showModal(); return () => { dialog.current?.close(); previous?.focus(); }; }, []);
  useEffect(() => { setBindings({}); setError(''); }, [selected]);
  const perform = (action: () => void) => { try { setError(''); setNotice(''); action(); } catch (error) { setError(error instanceof Error ? error.message : String(error)); } };
  const create = (logicOnly = false) => perform(() => {
    let id = '';
    if (commit(logicOnly ? '创建控制器逻辑预制体' : '创建通用预制体', draft => {
      id = (logicOnly ? createUiControllerPrefab(draft, pageId, selectedIds[0], name) : createUiPrefab(draft, pageId, selectedIds, name)).id;
    }, { separate: true }) === false) return;
    setSelected(id); setName(''); setNotice(logicOnly ? '已保存控制器逻辑。原接线和外观保持原样；可在制作扩展时选用此预制体。' : '预制体已创建。原控件保持原样，可以放入独立实例。');
  });
  const place = () => perform(() => {
    if (!prefab) return;
    let root = '';
    if (commit('放入预制体实例', draft => { root = instantiateUiPrefab(draft, prefab.id, pageId, bindings); }, { separate: true }) === false) return;
    onSelect(root); onClose();
  });
  return createPortal(<dialog ref={dialog} className="dialog ui-prefab-library" aria-label="预制体库" onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}>
    <header><Box size={19} /><h2>预制体库</h2><button type="button" className="icon-button" aria-label="关闭预制体库" onClick={onClose}><X size={18} /></button></header>
    <div className="ui-prefab-library-body"><nav aria-label="预制体列表">{prefabs.map(item => <button type="button" key={item.id} aria-pressed={item.id === selected} data-prefab-id={item.id} onClick={() => { setSelected(item.id); setNotice(''); }}><Box size={16} /><span>{item.name}<small>{item.components.length} 个对象 · 修订 {item.revision}</small></span></button>)}{!prefabs.length && <p>将一个控件和子对象保存为预制体，就能多次使用并分享。</p>}</nav>
      <section>{prefab ? <><h3>{prefab.name}</h3>{prefab.controllerOnly ? <p>控制器逻辑 · {prefab.components[0]?.controller?.openSlots?.length ?? 0} 个未接槽位。不包含原有目标或外观；放入后在页面控制器中连接当前页的对象或组件。</p>
        : <p>{prefab.components.length} 个对象、{prefab.graphs.length} 张行为蓝图、{prefab.animations.length} 段动画。</p>}<p>已有 {uiPrefabUses(project, prefab.id).length} 个实例。修改实例后可写回来源，再让其他实例检查更新。</p>
        <UiPrefabBindings project={project} prefab={prefab} value={bindings} onChange={setBindings} disabled={disabled} />
        {!!prefab.exposed.length && <div><h4>公开字段</h4><ul>{prefab.exposed.map(field => <li key={field.id}>{field.name}</li>)}</ul></div>}
        {incompatiblePage && <p role="status">{incompatiblePage}</p>}
        <div className="ui-prefab-actions"><button type="button" className="primary" disabled={disabled || !!incompatiblePage || prefab.bindings.some(binding => !bindings[binding.id])} onClick={place}>放入当前页面</button><button type="button" className="small-button" disabled={disabled} onClick={() => perform(() => {
          if (!window.confirm(`删除预制体“${prefab.name}”？已有实例会阻止删除。`)) return;
          if (commit('删除预制体', draft => removeUiPrefab(draft, prefab.id), { separate: true }) === false) return;
          setSelected('');
        })}>删除预制体</button></div>
      </> : <p>选择一个预制体查看详情并放入当前页面。</p>}</section></div>
    <footer><Field label="新预制体名称"><input aria-label="新预制体名称" maxLength={120} value={name} disabled={disabled} onChange={event => setName(event.target.value)} placeholder="例如：带图标的交互卡片" /></Field><button type="button" className="small-button" disabled={disabled || !selectedIds.length || !name.trim()} onClick={() => create()}><Plus size={14} />从选中控件创建</button>
      {controller && <button type="button" className="small-button" disabled={disabled || !name.trim() || !uiControllerPrefabSlots(controller).length} onClick={() => create(true)}><Plus size={14} />将控制器保存为预制体</button>}</footer>
    {error && <p className="ui-prefab-message error" role="alert">{error}</p>}{notice && <p className="ui-prefab-message" role="status">{notice}</p>}
  </dialog>, document.body);
}
