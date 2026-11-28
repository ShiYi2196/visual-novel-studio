import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, FolderOpen, X } from 'lucide-react';
import type { StudioBridge } from '../core/bridge';
import type { ExtensionManifest } from '../core/extensions';
import type { ExtensionDevelopmentResult } from '../core/extension-development';
import { errorMessage } from '../core/error-message';
import './extension-development.css';

export function ExtensionDevelopmentDialog({ manifest, studio, returnFocus, onClose }: {
  manifest: ExtensionManifest; studio: StudioBridge; returnFocus: HTMLButtonElement | null; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), resultHeading = useRef<HTMLHeadingElement>(null), pending = useRef(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [result, setResult] = useState<ExtensionDevelopmentResult>();
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => { element?.close(); returnFocus?.focus({ preventScroll: true }); }; }, [returnFocus]);
  useEffect(() => { if (result) resultHeading.current?.focus(); }, [result]);
  const close = () => { if (!pending.current) onClose(); };
  const create = async () => {
    if (pending.current || !studio.createExtensionDevelopment) return;
    pending.current = true; setBusy(true); setError('');
    try { const created = await studio.createExtensionDevelopment(manifest); if (created) setResult(created); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { pending.current = false; setBusy(false); }
  };
  return createPortal(<dialog ref={dialog} className="dialog extension-development" aria-label="创建开发副本" aria-modal="true"
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}
    onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') { event.preventDefault(); if (!event.repeat) close(); } }}>
    <header><Copy size={18} aria-hidden="true" /><h2>创建开发副本</h2><button type="button" className="icon-button" aria-label="关闭开发副本" disabled={busy} onClick={close}><X size={18} /></button></header>
    <div className="extension-development-content">
      {result ? <section aria-label="开发副本创建结果">
        <h3 ref={resultHeading} tabIndex={-1}><Check size={17} />开发副本已创建</h3>
        <p>当前作品仍保持打开。使用工具栏的「打开工程」，选择下面的工程文件即可编辑副本。</p>
        <p className="extension-development-path" data-development-project>{result.projectFile}</p>
        <p>修改并保存后，在「扩展 → 制作扩展…」保存开发配置，再由接收作品的扩展详情挂载本工程；也可生成新的发行包。原包编号、作者、许可和操作步骤已写入副本中的「开发说明.md」。</p>
        <p>继续维护原包时填写原编号并提高版本；独立改版使用新编号。作品里的来源记录会随再次分享保留。</p>
      </section> : <>
        <dl><div><dt>来源版本</dt><dd>{manifest.name} · v{manifest.version}</dd></div><div><dt>原作者</dt><dd>{manifest.author}</dd></div><div><dt>许可</dt><dd>{manifest.license}</dd></div></dl>
        <p>复制此版本中保存的完整工程和素材，在独立文件夹里编辑。原包工程若含其他剧情、角色或方案，也会保留。</p>
        <p>当前作品对扩展做的本地修改不在副本里；要分享这些修改，请返回「制作扩展…」。</p>
        <p>副本使用独立素材，保留原作者和许可。接收作品可以显式挂载开发工程，预览并确认后采用快照；共享包和其他作品不会自动跟随修改。</p>
        <p className="extension-development-hint">选择保存位置后会新建 <span>{manifest.id}-{manifest.version}-dev</span>。已有同名目录不会覆盖。创建后仍停留在当前作品。</p>
      </>}
      {error && <p className="extension-error" role="alert">{error}</p>}
      {busy && <p role="status">正在校验扩展并复制工程与素材…</p>}
    </div>
    <footer><button type="button" className="small-button" disabled={busy} onClick={close}>{result ? '完成' : '取消'}</button>
      {!result && <button type="button" className="primary" disabled={busy || !studio.createExtensionDevelopment} onClick={() => void create()}><FolderOpen size={15} />{busy ? '正在创建…' : '选择位置并创建'}</button>}</footer>
  </dialog>, document.body);
}
