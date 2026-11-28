import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, FolderOpen, RefreshCw, Settings2, X } from 'lucide-react';
import type { StudioBridge } from '../core/bridge';
import type { ExtensionLibraryLocationInfo, ExtensionLibraryMovePreview, ExtensionLibraryMoveResult } from '../core/extension-library-location';
import { errorMessage } from '../core/error-message';
import './extension-library-location.css';

interface ExtensionLibraryLocationDialogProps {
  studio: StudioBridge;
  returnFocus: HTMLElement | null;
  onChanged: (result: ExtensionLibraryMoveResult) => void;
  onClose: () => void;
}

function capacity(bytes: number) {
  const units = ['字节', 'KB', 'MB', 'GB', 'TB'];
  let size = bytes, unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return `${size.toLocaleString('zh-CN', { maximumFractionDigits: unit ? 2 : 0 })} ${units[unit]}`;
}

export function ExtensionLibraryLocationDialog({ studio, returnFocus, onChanged, onClose }: ExtensionLibraryLocationDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null), heading = useRef<HTMLHeadingElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null), resultHeading = useRef<HTMLHeadingElement>(null);
  const chooseButton = useRef<HTMLButtonElement>(null), pending = useRef(false), mounted = useRef(false);
  const scopeId = useId();
  const [info, setInfo] = useState<ExtensionLibraryLocationInfo>();
  const [preview, setPreview] = useState<ExtensionLibraryMovePreview>();
  const [result, setResult] = useState<ExtensionLibraryMoveResult>();
  const [loading, setLoading] = useState(true), [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState<'choosing' | 'copying' | ''>(''), [error, setError] = useState('');
  useEffect(() => {
    const element = dialog.current;
    mounted.current = true;
    element?.showModal();
    heading.current?.focus({ preventScroll: true });
    return () => {
      mounted.current = false;
      element?.close();
      requestAnimationFrame(() => {
        const owner = returnFocus?.closest('dialog');
        if (returnFocus?.isConnected && (!owner || owner.open)) returnFocus.focus({ preventScroll: true });
      });
    };
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    const load = async () => {
      if (!studio.extensionLibraryLocation) throw new Error('此环境不能读取本机包库设置，请使用桌面编辑器。');
      const current = await studio.extensionLibraryLocation();
      if (active) setInfo(current);
    };
    void load().catch(reason => { if (active) { setInfo(undefined); setError(errorMessage(reason)); } }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [studio, revision]);
  useEffect(() => {
    if (result) resultHeading.current?.focus({ preventScroll: true });
    else if (preview) previewHeading.current?.focus({ preventScroll: true });
  }, [preview, result]);

  const close = () => { if (!pending.current) onClose(); };
  const choose = async () => {
    if (pending.current || loading || !info || !studio.chooseExtensionLibraryLocation) return;
    pending.current = true; setBusy('choosing'); setPreview(undefined); setError('');
    try {
      const next = await studio.chooseExtensionLibraryLocation();
      if (mounted.current) setPreview(next ?? undefined);
    } catch (reason) { if (mounted.current) setError(errorMessage(reason)); }
    finally { pending.current = false; if (mounted.current) setBusy(''); }
  };
  const cancelPreview = () => {
    if (pending.current) return;
    setPreview(undefined); setError('');
    requestAnimationFrame(() => chooseButton.current?.focus({ preventScroll: true }));
  };
  const copyAndSwitch = async () => {
    if (pending.current || !preview?.canApply || error || !studio.moveExtensionLibrary) return;
    pending.current = true; setBusy('copying'); setError('');
    try {
      const changed = await studio.moveExtensionLibrary(preview.token);
      if (!mounted.current) return;
      setResult(changed); setPreview(undefined);
      setInfo(previous => previous && { ...previous, directory: changed.directory, versions: changed.versions, problems: [] });
      onChanged(changed);
    } catch (reason) {
      if (mounted.current) {
        setPreview(previous => previous && { ...previous, canApply: false });
        setError(errorMessage(reason));
      }
    } finally { pending.current = false; if (mounted.current) setBusy(''); }
  };
  const problems = preview?.problems ?? info?.problems ?? [];
  const unsupported = !studio.chooseExtensionLibraryLocation || !studio.moveExtensionLibrary;
  return createPortal(<dialog ref={dialog} className="dialog extension-library-location" aria-label="包库设置" aria-describedby={scopeId} aria-modal="true" aria-busy={loading || !!busy}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }} onClose={event => event.stopPropagation()}
    onClick={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()} onKeyUp={event => event.stopPropagation()}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); if (!event.repeat) close(); }
      if (event.key === 'F5' || (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.preventDefault();
    }}>
    <header className="extension-library-location-header"><Settings2 size={19} aria-hidden="true" /><h2 ref={heading} tabIndex={-1}>包库设置</h2><button type="button" className="icon-button" aria-label="关闭包库设置" title="关闭包库设置" disabled={!!busy} onClick={close}><X size={18} /></button></header>
    <div className="extension-library-location-content">
      <p id={scopeId} className="extension-library-location-scope">这是本机所有作品共用的包库设置。</p>
      {loading && <p role="status">正在读取包库位置…</p>}
      {info && <section className="extension-library-location-current" aria-label="当前包库位置">
        <dl className="extension-library-location-paths"><div><dt>当前共享目录</dt><dd data-library-current>{info.directory}</dd></div><div><dt>随附包目录</dt><dd data-library-bundled>{info.bundledDirectory}</dd></div>
          {info.directory !== info.defaultDirectory && <div><dt>默认共享目录</dt><dd data-library-default>{info.defaultDirectory}</dd></div>}<div><dt>缓存版本</dt><dd data-library-versions>{info.versions.toLocaleString('zh-CN')} 个</dd></div></dl>
        <p>随附包由编辑器提供，留在安装目录中。</p>
      </section>}
      {result ? <section className="extension-library-location-result" role="status" aria-label="包库切换结果">
        <h3 ref={resultHeading} tabIndex={-1}><Check size={17} aria-hidden="true" />包库已切换</h3>
        <dl className="extension-library-location-paths"><div><dt>新包库</dt><dd data-library-result>{result.directory}</dd></div><div><dt>保留的旧包库</dt><dd data-library-previous>{result.previousDirectory}</dd></div></dl>
        <p>已复制 {result.versions.toLocaleString('zh-CN')} 个版本、{result.files.toLocaleString('zh-CN')} 个文件，共 {capacity(result.bytes)}。</p>
        <p>已立即使用新位置，重启编辑器后仍保留此设置。旧目录及其中的文件继续保留。</p>
      </section> : <>
        <section className="extension-library-location-choice" aria-label="更换包库位置"><p>选择一个父文件夹，确认后在其中新建 vns-packages，复制当前共享缓存中的包版本。目标 vns-packages 必须尚不存在，已有目录不能覆盖。</p><button ref={chooseButton} type="button" className="small-button extension-library-location-button" disabled={loading || !!busy || !info || unsupported} onClick={() => void choose()}><FolderOpen size={15} aria-hidden="true" />{busy === 'choosing' ? '正在选择…' : '选择新位置…'}</button></section>
        {preview && <section className="extension-library-location-preview" aria-label="包库迁移预览">
          <h3 ref={previewHeading} tabIndex={-1}>复制与切换预览</h3>
          <dl className="extension-library-location-paths"><div><dt>从</dt><dd data-library-from>{preview.from}</dd></div><div><dt>复制到</dt><dd data-library-target>{preview.to}</dd></div></dl>
          <dl className="extension-library-location-counts"><div><dt>版本</dt><dd data-library-preview-versions>{preview.versions.toLocaleString('zh-CN')} 个</dd></div><div><dt>文件</dt><dd data-library-preview-files>{preview.files.toLocaleString('zh-CN')} 个</dd></div><div><dt>容量</dt><dd data-library-preview-bytes={preview.bytes} title={`${preview.bytes.toLocaleString('zh-CN')} 字节`}>{capacity(preview.bytes)}</dd></div></dl>
          <p>只复制共享缓存，随附包保留原位。旧目录及其中的文件继续保留。</p>
          <p>目标磁盘需预留约两倍文件容量，用于准备和核对新包库。</p>
          <p>确认后立即切换，并保存为本机设置；重启编辑器后仍使用新位置。作品内容保持原样。</p>
          <p className="extension-library-location-muted">此时尚未创建目录或复制文件，取消预览不会改变包库。</p>
        </section>}
      </>}
      {(!!problems.length || error || unsupported && !loading && !result) && <div className="extension-library-location-problems" role="alert"><strong>本机包库配置问题</strong>{!!problems.length && <ul>{problems.map((problem, index) => <li key={index}>{problem}</li>)}</ul>}{error && <p>{error}</p>}{unsupported && !loading && !result && <p>此环境不能更换本机包库，请使用桌面编辑器。</p>}</div>}
      {!loading && !info && <button type="button" className="small-button extension-library-location-button" disabled={!!busy} onClick={() => setRevision(value => value + 1)}><RefreshCw size={14} aria-hidden="true" />重新读取设置</button>}
      {busy === 'copying' && <p className="extension-library-location-progress" role="status">正在复制包文件并保存设置，请等待完成…</p>}
    </div>
    <footer className="extension-library-location-actions">{preview ? <><button type="button" className="small-button" disabled={!!busy} onClick={cancelPreview}>取消迁移</button><button type="button" className="primary extension-library-location-button" disabled={!!busy || !preview.canApply || !!error || !studio.moveExtensionLibrary} onClick={() => void copyAndSwitch()}><Copy size={15} aria-hidden="true" />{busy === 'copying' ? '正在复制…' : '复制并切换'}</button></> : <button type="button" className={result ? 'primary' : 'small-button'} disabled={!!busy} onClick={close}>{result ? '完成' : '关闭'}</button>}</footer>
  </dialog>, document.body);
}
