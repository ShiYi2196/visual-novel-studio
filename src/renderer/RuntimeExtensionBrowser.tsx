import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ChevronLeft, ChevronRight, Code2, FilePlus2, FolderOpen, RefreshCw, Search, Trash2 } from 'lucide-react';
import type { StudioBridge } from '../core/bridge';
import type { Project } from '../core/model';
import { canonicalRuntimeManifest, type RuntimeExtensionInfo, type RuntimeExtensionManifest } from '../core/runtime-extension-schema';
import { compareExtensionVersions } from '../core/extensions';
import { errorMessage } from '../core/error-message';
import { ExtensionNativePanel, type ExtensionNativeView } from './ExtensionNativePanel';

export type RuntimeExtensionEdit = { kind: 'install'; manifest: RuntimeExtensionManifest } | { kind: 'remove'; packageId: string };

export function RuntimeExtensionBrowser({ project, studio, blockedReason, onEdit, onBusyChange }: {
  project: Project;
  studio: StudioBridge;
  blockedReason: string;
  onEdit?: (action: RuntimeExtensionEdit) => Promise<string | void>;
  onBusyChange: (busy: boolean) => void;
}) {
  const [catalog, setCatalog] = useState<RuntimeExtensionInfo[]>([]), [selection, setSelection] = useState(''), [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(''), [error, setError] = useState(''), [note, setNote] = useState(''), [catalogError, setCatalogError] = useState('');
  const [revision, setRevision] = useState(0), [review, setReview] = useState<{ action: RuntimeExtensionEdit; snapshot: Project; title: string }>();
  const pending = useRef(false), generation = useRef(0), currentProject = useRef(project), reviewHeading = useRef<HTMLHeadingElement>(null);
  const projectPackagesKey = (project.runtimeExtensions ?? []).map(canonicalRuntimeManifest).join('\n'), projectReady = !blockedReason;
  currentProject.current = project;
  useEffect(() => {
    const current = ++generation.current;
    if (!studio.runtimeExtensionCatalog || pending.current) return;
    setLoading(true); setCatalogError('');
    void studio.runtimeExtensionCatalog().then(next => { if (current === generation.current) setCatalog(next); })
      .catch(reason => { if (current === generation.current) { setCatalog([]); setCatalogError(errorMessage(reason)); } })
      .finally(() => { if (current === generation.current) setLoading(false); });
    return () => { generation.current++; };
  }, [studio.runtimeExtensionCatalog, revision, projectPackagesKey, projectReady]);
  useEffect(() => { if (review) reviewHeading.current?.focus(); }, [review]);
  useEffect(() => {
    const refresh = () => { if (!pending.current) setRevision(value => value + 1); };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);
  const run = async (label: string, operation: () => Promise<void>) => {
    if (pending.current) return;
    generation.current++; setLoading(false);
    pending.current = true; setBusy(label); onBusyChange(true); setError(''); setNote('');
    try { await operation(); } catch (reason) { setError(errorMessage(reason)); }
    finally { pending.current = false; setBusy(''); onBusyChange(false); setRevision(value => value + 1); }
  };
  const all = new Map<string, RuntimeExtensionManifest>();
  for (const item of catalog) all.set(item.manifest.id + '@' + item.manifest.version, item.manifest);
  for (const item of project.runtimeExtensions ?? []) all.set(item.id + '@' + item.version, item);
  const manifests = [...all.values()].sort((first, second) => first.name.localeCompare(second.name, 'zh-CN') || compareExtensionVersions(second.version, first.version));
  const selected = manifests.find(item => item.id + '@' + item.version === selection);
  const installed = selected && project.runtimeExtensions?.find(item => item.id === selected.id);
  const info = selected && catalog.find(item => canonicalRuntimeManifest(item.manifest) === canonicalRuntimeManifest(selected));
  const source = selected && catalog.find(item => item.manifest.id === selected.id && item.manifest.version === selected.version);
  const active = !!selected && !!installed && canonicalRuntimeManifest(installed) === canonicalRuntimeManifest(selected);
  const reviewUnavailable = review?.action.kind === 'install' && (!info || !!info.problem || canonicalRuntimeManifest(review.action.manifest) !== canonicalRuntimeManifest(info.manifest));
  const filtered = manifests.filter(item => !query.trim() || `${item.name} ${item.id} ${item.author} ${item.description}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const nativeView: ExtensionNativeView | undefined = selected && {
    packageId: selected.id, name: selected.name, version: selected.version, entries: selected.entries,
    files: selected.files, fingerprint: info?.fingerprint ?? '', trusted: info?.trusted ?? false,
    state: info?.problem ? 'unavailable' : source && !info ? 'changed' : !info ? 'unavailable' : info.trusted ? 'trusted' : 'untrusted',
    message: info?.problem ?? (source && !info ? '本机相同版本的内容与作品记录不同，请使用作者提供的新版本。' : !info ? catalogError ? '代码包未通过本次检查，当前不显示旧信任状态。请修复后重新检查。' : '本机缺少此精确版本，请重新选择本地清单补齐。' : undefined),
  };
  const acceptInfo = (next: RuntimeExtensionInfo) => setCatalog(previous => [...previous.filter(item => item.manifest.id !== next.manifest.id || item.manifest.version !== next.manifest.version), next]);
  const importSource = () => void run('读取高级代码扩展', async () => {
    const added = await studio.addRuntimeExtensionSource?.();
    if (!added) return;
    acceptInfo(added); setSelection(added.manifest.id + '@' + added.manifest.version); setReview(undefined);
    setNote('已加入本机。检查详情后可加入作品，导入不会执行代码。');
  });
  const apply = () => {
    if (!review || !onEdit || blockedReason || loading || reviewUnavailable || currentProject.current !== review.snapshot) return;
    void run(review.action.kind === 'install' ? '添加高级代码扩展' : '移除高级代码扩展', async () => {
      const message = await onEdit(review.action);
      setReview(undefined); setNote(message || '已更新作品，可在主编辑器撤销。');
    });
  };
  return <section className="runtime-extension-browser" aria-label="高级代码扩展列表">
    <div className="runtime-extension-toolbar">
      <p>高级代码在 Windows 游戏中运行，可由普通蓝图调用。</p>
      <div className="extension-actions"><button type="button" className="small-button" disabled={!!busy || !!blockedReason || !studio.addRuntimeExtensionSource} onClick={importSource}><FolderOpen size={14} />选择代码扩展…</button>
        <button type="button" className="small-button" disabled={!!busy || !!blockedReason || !studio.createRuntimeExtension} onClick={() => void run('创建代码包源', async () => { const directory = await studio.createRuntimeExtension?.(); if (directory) setNote('已创建可编辑代码包源：' + directory + '。修改后使用“制作代码包…”生成可分享版本。'); })}><FilePlus2 size={14} />新建代码包源…</button>
        <button type="button" className="small-button" disabled={!!busy || !!blockedReason || !studio.publishRuntimeExtension} onClick={() => void run('制作代码包', async () => { const published = await studio.publishRuntimeExtension?.(); if (published) { acceptInfo(published); setSelection(published.manifest.id + '@' + published.manifest.version); setReview(undefined); setNote('代码包已制作并加入本机：' + published.directory); } })}><ArrowDownToLine size={14} />制作代码包…</button>
        <button type="button" className="small-button" disabled={!!busy || loading} onClick={() => setRevision(value => value + 1)}><RefreshCw size={14} />刷新</button></div>
    </div>
    <div className="runtime-extension-content" inert={!!busy} aria-busy={loading}>
      {selected ? <>
        <button type="button" className="extension-back" onClick={() => { setSelection(''); setReview(undefined); setError(''); setNote(''); }}><ChevronLeft size={16} />返回代码扩展列表</button>
        <header><h3>{selected.name}<small>v{selected.version}</small></h3><p>{selected.description}</p></header>
        <dl className="extension-metadata"><div><dt>作者</dt><dd>{selected.author}</dd></div><div><dt>许可</dt><dd>{selected.license}</dd></div><div><dt>作品使用</dt><dd>{installed ? `v${installed.version}` : '尚未添加'}</dd></div></dl>
        {nativeView && <ExtensionNativePanel key={selection} value={nativeView} installed={active} busy={!!busy} checking={loading} blockedReason={blockedReason} onRefresh={() => setRevision(value => value + 1)} onBusyChange={value => { if (value) { generation.current++; setLoading(false); } else setRevision(current => current + 1); pending.current = value; setBusy(value ? '保存代码信任' : ''); onBusyChange(value); }}
          onCommit={studio.setRuntimeExtensionTrust && info ? async (action, fingerprint) => {
            if (fingerprint !== info.fingerprint) throw new Error('代码内容已变化，请重新检查。');
            if (action === 'trust' && info.problem) throw new Error(info.problem);
            const updated = await studio.setRuntimeExtensionTrust!(info.manifest, action === 'trust');
            acceptInfo(action === 'revoke' && info.problem ? { ...updated, problem: info.problem } : updated);
            return updated.trusted === (action === 'trust') ? undefined : '已取消，信任状态保持不变。';
          } : undefined} />}
        {!review ? <div className="extension-install">
          {!active && <button type="button" className="primary" disabled={!info || !!info.problem || loading || !!busy || !onEdit || !!blockedReason} onClick={() => setReview({ action: { kind: 'install', manifest: selected }, snapshot: project, title: installed ? '更新高级代码扩展' : '添加高级代码扩展' })}>{installed ? '更新到此版本…' : '添加到作品…'}</button>}
          {active && <button type="button" className="small-button" disabled={!!busy || !onEdit || !!blockedReason} onClick={() => setReview({ action: { kind: 'remove', packageId: selected.id }, snapshot: project, title: '移除高级代码扩展' })}><Trash2 size={14} />从作品移除…</button>}
          <span>{active ? '入口已加入蓝图库，使用“调用函数”选择入口即可。' : '添加后会创建对应的蓝图函数入口。'}</span>
        </div> : <section className="extension-native-review" aria-label="高级代码扩展变更预览">
          <h4 ref={reviewHeading} tabIndex={-1}>{review.title}</h4>
          <p>{review.action.kind === 'install' ? `为作品添加 ${selected.entries.length} 个函数入口。已有调用保持原编号；仍被引用且不兼容的接口会阻止更新。` : '移除包记录和对应函数入口。仍被使用的入口会阻止移除。'}</p>
          <p>操作可在主编辑器撤销，完成后需保存作品。</p>
          {review.snapshot !== project && <p className="extension-error" role="alert">作品已变化，请取消并重新核对。</p>}
          {reviewUnavailable && <p className="extension-error" role="alert">代码包当前不可用，请取消并重新检查内容。</p>}
          <div className="extension-actions"><button type="button" className="small-button" onClick={() => setReview(undefined)}>取消</button><button type="button" className="primary" disabled={loading || reviewUnavailable || !!blockedReason || review.snapshot !== project} onClick={apply}>确认{review.action.kind === 'install' ? '添加或更新' : '移除'}</button></div>
        </section>}
      </> : <>
        <label className="extension-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label="搜索高级代码扩展" placeholder="搜索名称、作者或用途" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <div className="extension-card-grid runtime-extension-grid">{filtered.map(item => {
          const inProject = project.runtimeExtensions?.some(current => canonicalRuntimeManifest(current) === canonicalRuntimeManifest(item));
          const problem = catalog.find(current => canonicalRuntimeManifest(current.manifest) === canonicalRuntimeManifest(item))?.problem;
          return <button key={item.id + '@' + item.version} type="button" className="extension-card" data-runtime-extension={item.id} onClick={() => { setSelection(item.id + '@' + item.version); setError(''); setNote(''); }}>
            <span className="extension-card-top"><span className="extension-card-icon"><Code2 size={24} /></span>{inProject && <span className="extension-card-status">作品已添加</span>}</span>
            <span className="extension-card-title"><strong>{item.name}</strong><span>v{item.version}</span></span><span className="extension-card-description">{item.description || '作者未填写介绍。'}</span>
            {problem && <span className="extension-error">代码内容需要检查</span>}
            <span className="extension-card-kinds"><span>Windows 游戏</span><span>{item.entries.length} 个入口</span><span>需真实试玩</span></span><span className="extension-card-footer"><span>{item.author}</span><span>查看详情<ChevronRight size={14} /></span></span>
          </button>;
        })}</div>
        {!filtered.length && <div className="extension-empty"><Code2 size={32} /><h3>{loading ? '正在读取本机代码包…' : query.trim() ? '没有匹配的代码扩展' : '尚未添加高级代码扩展'}</h3><p>可以选择朋友提供的本地代码包，也可以新建带示范入口的包源。</p></div>}
      </>}
      {blockedReason && <p className="extension-carried">{blockedReason}</p>}
    </div>
    {(busy || error || catalogError || note) && <footer className="extension-feedback" aria-live="polite">{error || catalogError ? <span className="extension-error" role="alert">{error || catalogError}</span> : <span role="status">{busy ? busy + '…' : note}</span>}</footer>}
  </section>;
}
