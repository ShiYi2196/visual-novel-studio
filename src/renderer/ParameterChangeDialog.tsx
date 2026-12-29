import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { parameterAssetKinds, type ParameterAssetKind, type Project } from '../core/model';
import { parameterKindNames, parameterTypeNames, type ParameterKind } from '../core/parameter-sets';
import { parameterExtensionProtection, parameterReplacements, parameterUsages, type ParameterUsageEntry } from '../core/parameter-usages';
import { ParameterUsageList } from './ParameterUsageList';
import { ParameterAssetKindField, type ParameterTypeChoice } from './ParameterTypeFields';

export interface ParameterChange { id: string; kind?: ParameterTypeChoice }
export function ParameterChangeDialog({ project, change, close, apply, locate, restoreFocus }: {
  project: Project; change: ParameterChange; close: () => void;
  apply: (result: { kind?: ParameterKind; replacement?: string }) => void; locate?: (usage: ParameterUsageEntry) => void; restoreFocus?: () => boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null), returnFocus = useRef(document.activeElement as HTMLElement | null);
  const [replacement, setReplacement] = useState(''), [error, setError] = useState<string>();
  const [assetKind, setAssetKind] = useState<ParameterAssetKind>(parameterAssetKinds[0]);
  const variable = project.variables.find(variable => variable.id === change.id);
  const kind = change.kind === 'asset' ? assetKind : change.kind;
  const kindName = change.kind === 'asset' ? parameterTypeNames.asset : kind && parameterKindNames[kind];
  const usages = useMemo(() => parameterUsages(project, change.id), [project, change.id]);
  // An extension's pages name the parameter even while they are put away.
  const protection = parameterExtensionProtection(project, change.id, change.kind ? '更改类型' : '删除');
  const boundToCall = usages.some(({ location }) => location.kind === 'gameFlow' || location.kind === 'story' && location.actionIndex !== undefined);
  const boundToTrigger = usages.some(({ location }) => location.kind === 'sceneObject' || location.kind === 'scenePrefab');
  const requiresReplacement = boundToCall || boundToTrigger;
  const candidates = useMemo(() => variable && !change.kind ? parameterReplacements(project, variable) : [], [project, variable, change.kind]);
  const selected = candidates.some(candidate => candidate.id === replacement) ? replacement : '';
  const placeholder = requiresReplacement ? candidates.length ? '请选择替代参数' : '没有合适的替代参数' : '保留引用，稍后修复';
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => { element?.close(); const previous = returnFocus.current; requestAnimationFrame(() => { if (restoreFocus?.()) return; if (previous?.isConnected) previous.focus({ preventScroll: true }); else restoreFocus?.(); }); }; }, []);
  return createPortal(<dialog ref={dialog} className="dialog parameter-change-dialog" aria-label={change.kind ? '更改参数类型' : '删除参数'} onCancel={event => { event.preventDefault(); close(); }} onKeyDown={event => { event.stopPropagation(); if (['F5', 'F6'].includes(event.key) || (event.ctrlKey || event.metaKey) && ['s', 'z', 'y'].includes(event.key.toLowerCase())) event.preventDefault(); }}>
    <h2>{kindName ? `将“${variable?.name}”改为${kindName}？` : `删除“${variable?.name}”？`}</h2>
    {boundToTrigger && <p>{change.kind ? '场景触发器需要开关类型的故事参数，请先在使用位置更换或解除触发绑定。'
      : '场景触发器正在使用此开关。请选择在相关场景中尚未绑定其他触发器的故事开关，或先解除触发绑定。'}</p>}
    {boundToCall && <p>{change.kind ? '蓝图调用正在使用此参数，请先在使用位置解除绑定。' : '蓝图调用正在使用此参数。请选择其他同类型故事参数，或先在使用位置解除绑定。'}</p>}
    {!requiresReplacement && <p>{change.kind ? '确认后会重置初始值和控件配置。类型不符的引用会在问题列表中列出。' : '可以把引用转给同类型参数，或保留失效引用供后续修复。此操作可以撤销。'}</p>}
    {change.kind === 'asset' && !protection && !requiresReplacement && <ParameterAssetKindField value={assetKind} onChange={next => { setError(undefined); setAssetKind(next); }} />}
    <h3>引用位置 · {usages.length}</h3>
    <ParameterUsageList usages={usages} locate={locate ? usage => { close(); locate(usage); } : undefined} />
    {!change.kind && !protection && usages.length > 0 && <label className="parameter-replacement">引用如何处理<select aria-label="引用如何处理" value={selected} onChange={event => { setError(undefined); setReplacement(event.target.value); }}><option value="">{placeholder}</option>{candidates.map(variable => <option key={variable.id} value={variable.id}>替换为：{variable.name}</option>)}</select></label>}
    {selected && <p className="parameter-help">引用将使用目标参数的值与存储方式，原参数的玩家数据不会合并。</p>}
    {protection && <p role="alert" data-parameter-extension-readers>{protection}</p>}
    {error && <p role="alert">{error}</p>}
    <footer><button type="button" autoFocus onClick={close}>取消</button><button type="button" className={change.kind ? 'primary' : 'danger-text'} disabled={!variable || !!protection || requiresReplacement && (!!change.kind || !selected)} onClick={() => { try { apply({ kind, replacement: selected || undefined }); } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); } }}>{change.kind ? '确认更改类型' : selected ? '替换引用并删除' : '确认删除参数'}</button></footer>
  </dialog>, document.body);
}
