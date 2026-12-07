import { useMemo, useRef, useState } from 'react';
import type { Project } from '../core/model';
import { planResourceShare } from '../core/resource-share';
import type { ResourceShareInspection, ResourceShareOptions } from '../core/resource-sharing-bridge';
import { sameProjectValue } from '../core/project-history';
import { builtinUiPages } from '../core/ui-page-catalog';
import { WorkbenchDialog } from './WorkbenchDialog';
import './content-share.css';

export type ContentShareMode = { kind: 'export'; keys: string[] } | { kind: 'import'; inspection: ResourceShareInspection; folderId?: string };
export interface ContentShareActions {
  onExportResources?: (keys: string[], includeAssets: boolean) => Promise<string | null>;
  onInspectResourceShare?: () => Promise<ResourceShareInspection | null>;
  onImportResourceShare?: (ticket: string, options: ResourceShareOptions) => Promise<boolean>;
}

export function ContentShareDialog({ project, mode, onClose, onExportResources, onImportResourceShare }: ContentShareActions & {
  project: Project; mode: ContentShareMode; onClose: () => void;
}) {
  const snapshot = useRef(project).current;
  const [includeAssets, setIncludeAssets] = useState(true);
  const [replaceSystemPages, setReplaceSystemPages] = useState(false);
  const [assetMappings, setAssetMappings] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const stale = useMemo(() => project !== snapshot && !sameProjectValue(project, snapshot), [project, snapshot]);
  const summary = useMemo(() => mode.kind === 'export' ? planResourceShare(snapshot, mode.keys, includeAssets) : mode.inspection.summary, [snapshot, mode, includeAssets]);
  const missing = mode.kind === 'import' && summary.missingAssets.some(asset => !assetMappings[asset.id]);
  const needsReplace = mode.kind === 'import' && summary.systemPages.length > 0 && !replaceSystemPages;
  const confirm = async () => {
    if (busy || stale || missing || needsReplace || summary.problems.length) return;
    setBusy(true); setError('');
    try {
      const done = mode.kind === 'export' ? await onExportResources?.(mode.keys, includeAssets)
        : await onImportResourceShare?.(mode.inspection.ticket, { destinationFolderId: mode.folderId, replaceSystemPages, assetMappings });
      if (done) onClose();
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  return <WorkbenchDialog label={mode.kind === 'export' ? '导出资源包' : '导入资源包'} onCancel={onClose} busy={busy}>
    <form className="dialog content-share-dialog" onSubmit={event => { event.preventDefault(); void confirm(); }}>
      <h2>{mode.kind === 'export' ? '导出资源包' : '导入资源包'}</h2>
      <p>{summary.items.length} 项内容 · {summary.dependencies.length} 项依赖 · {summary.assets.length} 项素材</p>
      <div className="content-share-items">{summary.items.map(item => <span key={item.key}>{item.name}</span>)}</div>
      {!!summary.dependencies.length && <details><summary>附带依赖</summary><ul>{summary.dependencies.map(item => <li key={item.key}>{item.name}</li>)}</ul></details>}
      {mode.kind === 'export' && <label className="content-share-choice"><input type="checkbox" checked={includeAssets} onChange={event => setIncludeAssets(event.target.checked)} disabled={busy} />附带用到的素材</label>}
      {mode.kind === 'export' && !includeAssets && !!summary.missingAssets.length && <p className="muted">导入时需要为 {summary.missingAssets.length} 项素材选择收件作品中的文件。</p>}
      {mode.kind === 'import' && !!summary.missingAssets.length && <div className="content-share-mappings">{summary.missingAssets.map(asset => <label key={asset.id}>{asset.name}<select aria-label={`匹配素材 ${asset.name}`} value={assetMappings[asset.id] ?? ''} disabled={busy} onChange={event => setAssetMappings(previous => ({ ...previous, [asset.id]: event.target.value }))}>
        <option value="">选择本作品素材</option>{project.assets.filter(candidate => candidate.kind === asset.kind).map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
      </select></label>)}</div>}
      {mode.kind === 'import' && !!summary.systemPages.length && <label className="content-share-choice"><input type="checkbox" checked={replaceSystemPages} disabled={busy} onChange={event => setReplaceSystemPages(event.target.checked)} />替换本作品的{summary.systemPages.map(id => builtinUiPages[id.replace(/^ui:/, '') as keyof typeof builtinUiPages]?.name ?? id).join('、')}</label>}
      {!!summary.warnings.length && <details><summary>导入说明</summary><ul>{summary.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>}
      {mode.kind === 'import' && <p className="muted">导入为独立副本，可撤销。原作与资源包保持不变。</p>}
      {stale && <p role="alert">作品已更新，请关闭后重新选择资源。</p>}
      {!!summary.problems.length && <div role="alert">{summary.problems.map((problem, index) => <p key={index}>{problem}</p>)}</div>}
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" data-dialog-initial disabled={busy} onClick={onClose}>取消</button><button className="primary" type="submit" disabled={busy || stale || missing || needsReplace || !!summary.problems.length}>{busy ? '正在处理…' : mode.kind === 'export' ? '选择位置并导出' : '导入'}</button></footer>
    </form>
  </WorkbenchDialog>;
}
