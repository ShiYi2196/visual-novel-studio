import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { ContentBrowser } from './ContentBrowser';
import { IconButton } from './components';
import { deletedContentWindowKeys, isContentWindowShortcut, prepareContentWindowEdit, type ContentWindowContext, type ContentWindowOperation, type ContentWindowResult } from '../core/content-window';
import type { Commit } from './editor';
import { historyShortcut } from './history-shortcut';
import { StoryAssetSessionContext, resourceProjectSession } from './story-asset-transfer';
import { useResourceDragBoundary } from './resource-drag-session';
import { OfficialBaseContext, type OfficialBaseFocus } from './OfficialBaseContext';
import './content-window.css';

export function ContentWindow() {
  const studio = window.studio;
  const [context, setContext] = useState<ContentWindowContext>();
  const [error, setError] = useState(''), [pending, setPending] = useState(false), [reset, setReset] = useState(0);
  const [connectAttempt, setConnectAttempt] = useState(0);
  const [officialFocus, setOfficialFocus] = useState<OfficialBaseFocus>();
  const assets = useMemo(() => new Map(context?.project.assets.map(asset => [asset.id, asset])), [context?.project.assets]);
  const working = useRef(false), active = useRef(false), latest = useRef(context); latest.current = context;
  const scope = context && resourceProjectSession(context.session, context.project.id);
  useResourceDragBoundary(scope, setError);
  const selectionSession = context?.session;
  const updateSelection = useCallback((keys: string[]) => {
    if (!selectionSession || latest.current?.session !== selectionSession) return;
    const key = keys.at(-1);
    studio?.setContentWindowSelection?.({ session: selectionSession, assetId: key?.startsWith('asset:') ? key.slice(6) : null });
  }, [selectionSession, studio]);
  useEffect(() => {
    let live = true, received = false; active.current = true;
    const receive = (next: ContentWindowContext) => {
      if (!live) return;
      received = true;
      if (latest.current?.session !== next.session) setError('');
      latest.current = next; setContext(next);
    };
    const off = studio?.onContentWindowContext?.(receive);
    const load = async () => {
      const next = await studio?.getContentWindowContext?.();
      if (!live || received) return;
      if (!next) throw new Error('未收到作品数据，请确认主编辑器已打开工程。');
      receive(next);
    };
    void load().catch(reason => { if (live && !received) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { live = false; active.current = false; off?.(); };
  }, [studio, connectAttempt]);
  const request = async (operation: ContentWindowOperation): Promise<ContentWindowResult> => {
    if (!context || !studio?.requestContentWindowAction || working.current) return { ok: false, message: '资源窗口正在处理其他操作。' };
    working.current = true; setPending(true); setError('');
    try {
      const result = await studio.requestContentWindowAction({ session: context.session, revision: context.revision, operation });
      if (!result.ok) throw new Error(result.message || '资源操作未完成。');
      return result;
    } catch (reason) {
      if (active.current && latest.current?.session === context.session) {
        setError(reason instanceof Error ? reason.message : String(reason));
        if (operation.kind === 'edit' || operation.kind === 'remove') setReset(previous => previous + 1);
      }
      return { ok: false, message: reason instanceof Error ? reason.message : String(reason) };
    } finally { working.current = false; if (active.current) setPending(false); }
  };
  const run = async (operation: ContentWindowOperation) => (await request(operation)).ok;
  const required = async (operation: ContentWindowOperation) => {
    const result = await request(operation);
    if (!result.ok) throw new Error(result.message || '资源操作未完成。');
    return result;
  };
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (document.querySelector('dialog:modal, [aria-modal="true"], [role="dialog"]:not([hidden]), [role="alertdialog"]:not([hidden])')) return;
      if (isContentWindowShortcut(event)) {
        event.preventDefault(); event.stopImmediatePropagation();
        if (!event.repeat && !working.current) void studio?.closeContentWindow?.();
        return;
      }
      if (event.isComposing || event.defaultPrevented || (event.target instanceof Element && event.target.closest('textarea, input, [contenteditable=true]'))) return;
      const kind = historyShortcut(event);
      if (kind) { event.preventDefault(); if (!event.repeat) void run({ kind }); }
    };
    window.addEventListener('keydown', shortcut, true);
    return () => window.removeEventListener('keydown', shortcut, true);
  });
  if (!context) return <main className="content-window-loading">{error ? <><span role="alert">资源窗口连接失败：{error}</span><button type="button" className="small-button" onClick={() => { setError(''); setConnectAttempt(previous => previous + 1); }}>重新连接</button></> : <span role="status">正在连接主编辑器…</span>}</main>;
  const { project } = context;
  const commit: Commit = (label, edit) => {
    if (working.current || context.busy) return false;
    const { next, patches } = prepareContentWindowEdit(project, edit);
    if (patches.length && label === '删除所选资源及文件夹内容') {
      const keys = deletedContentWindowKeys(project, next);
      if (keys.length) void run({ kind: 'remove', keys });
    } else if (patches.length) void run({ kind: 'edit', label, patches });
    return next;
  };
  const assetUrl = (id?: string) => {
    const asset = id ? assets.get(id) : undefined;
    if (!asset || !studio) return undefined;
    const url = studio.assetUrl(asset.path);
    return url.startsWith('studio-asset:') ? `${url}?project=${encodeURIComponent(context.assetScope)}` : url;
  };
  return <main className="content-window" aria-label="独立资源窗口" data-session={context.session} data-revision={context.revision}>
    {pending && <div className="content-window-feedback" role="status">正在等待主编辑器完成资源操作…</div>}
    {error && <div className="content-window-feedback" role="alert"><span>{error}</span><IconButton title="关闭操作提示" onClick={() => setError('')}><X size={14}/></IconButton></div>}
    <div className="content-window-panel" inert={pending || context.busy} aria-busy={pending || context.busy}>
      <StoryAssetSessionContext.Provider value={context.session}>
      <OfficialBaseContext.Provider value={request => setOfficialFocus(previous => ({ ...request, request: (previous?.request ?? 0) + 1 }))}>
        <ContentBrowser key={`${context.session}:${reset}`} project={project} contextRevision={context.revision} commit={commit} onActiveSelection={updateSelection} open variant="window" busy={pending || context.busy} onClose={() => void studio?.closeContentWindow?.()} assetUrl={assetUrl}
          officialFocus={officialFocus} onCopyOfficialResource={async (key, destinationFolderId) => { await required({ kind: 'copyOfficialResource', key, destinationFolderId }); }}
          onRenameUiPage={(pageId, name) => run({ kind: 'renameUiPage', pageId, name })}
          onOpen={(item, pageView) => void run({ kind: 'open', key: item.key, pageView })} onDuplicateUiPage={pageId => void run({ kind: 'duplicateUiPage', pageId })} onImport={(options, spine) => void run({ kind: 'import', options, spine })}
          onCreateBlueprint={(kind, folderId) => { if (kind === 'timeline' || kind === 'effect' || kind === 'function' || kind === 'macro') void run({ kind: 'create', graphKind: kind, folderId }); }}
          onCreateDataTable={(template, folderId) => void run({ kind: 'createDataTable', template, folderId })}
          onDropFiles={(transfer, options) => { const paths = [...transfer.files].map(file => studio?.pathForFile?.(file) ?? '').filter(Boolean); if (paths.length) void run({ kind: 'import', options: { ...options, paths } }); else setError('未取得本地文件路径，请使用导入按钮。'); }}
          onOpenExtension={packageId => void run({ kind: 'extension', packageId })} onRevealAsset={async assetId => { await run({ kind: 'reveal', assetId }); }}
          onLocateContent={async (key, reveal) => (await required({ kind: 'locateContent', key, reveal })).location ?? null}
          onExportResources={async (keys, includeAssets) => (await required({ kind: 'exportResources', keys, includeAssets })).file ?? null}
          onInspectResourceShare={async () => (await required({ kind: 'inspectResourceShare' })).inspection ?? null}
          onImportResourceShare={async (ticket, options) => (await required({ kind: 'importResourceShare', ticket, options })).ok}
          onDock={() => void run({ kind: 'dock' })} />
      </OfficialBaseContext.Provider>
      </StoryAssetSessionContext.Provider>
    </div>
  </main>;
}
