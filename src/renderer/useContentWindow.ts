import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AssetImportOptions, StudioBridge } from '../core/bridge';
import { projectContent, type ContentItem, type DataTableTemplate, type UiPageContentView } from '../core/content-browser';
import { contentPackageCatalog } from '../core/content-packages';
import { assertContentWindowRevision, checkedContentWindowEdit, checkedContentWindowRemoval, isContentWindowShortcut, type ContentWindowContext, type ContentWindowResult } from '../core/content-window';
import type { BlueprintGraph, Project } from '../core/model';
import type { Commit } from './editor';
import { checkedBrowserResourceSelection } from '../core/resource-session';
import { resourceProjectSession } from './story-asset-transfer';
import { reconcileBrowserAsset, selectBrowserAsset } from './resource-selection';
import { useResourceDragBoundary } from './resource-drag-session';
import { renameUiPage, uiPage } from '../core/ui-pages';
import type { ResourceShareOptions } from '../core/resource-sharing-bridge';

interface Options {
  studio: StudioBridge; project: Project; revision: number; session: string; assetScope: string; busy: boolean; dockAvailable: boolean;
  blocked: () => boolean; getProject: () => Project; commit: Commit; onError: (message: string) => void;
  onOpen: (item: ContentItem, pageView?: UiPageContentView) => void; onImport: (options?: AssetImportOptions, spine?: boolean) => Promise<ContentWindowResult>;
  onDuplicateUiPage: (pageId: string) => ContentWindowResult;
  onImportResourceShare: (ticket: string, options: ResourceShareOptions) => Promise<boolean>;
  onCopyOfficialResource: (key: string, destinationFolderId?: string) => Promise<void>;
  onCreate: (kind: BlueprintGraph['kind'] | 'timeline', folderId?: string) => void; onExtension: (id?: string) => unknown;
  onCreateDataTable: (template: DataTableTemplate, folderId?: string) => ContentWindowResult;
  onDock: () => void; onHideDock: () => void; onToggleDock: () => void; onUndo: () => void; onRedo: () => void;
}

export function useContentWindow(options: Options) {
  const { studio, project, revision, session, assetScope, busy } = options;
  const stamp = useRef({ project, revision, session, sequence: 0 });
  if (stamp.current.project !== project || stamp.current.revision !== revision || stamp.current.session !== session) {
    stamp.current = { project, revision, session, sequence: stamp.current.sequence + 1 };
  }
  const sequence = stamp.current.sequence;
  const context = useMemo<ContentWindowContext>(() => ({ project, revision: sequence, session, assetScope, busy }), [project, sequence, session, assetScope, busy]);
  const latest = useRef({ options, context }); latest.current = { options, context };
  const scope = resourceProjectSession(session, project.id);
  useResourceDragBoundary(scope, options.onError);
  useEffect(() => () => selectBrowserAsset(scope), [scope]);
  useEffect(() => { reconcileBrowserAsset(scope, project.assets); }, [scope, project.assets]);
  useEffect(() => studio.onContentWindowSelection?.(packet => {
    const { options: host, context: current } = latest.current;
    if (host.getProject() !== current.project || !checkedBrowserResourceSelection(current.project, current.session, packet)) return;
    selectBrowserAsset(resourceProjectSession(current.session, current.project.id), packet.assetId ?? undefined);
  }), [studio]);
  const [open, setOpen] = useState(false);
  const visible = useRef(false), changing = useRef(false), docked = useRef(true);
  const publishTimer = useRef<number | undefined>(undefined);
  useEffect(() => studio.onContentWindowState?.(next => { visible.current = next; setOpen(next); }), [studio]);
  useEffect(() => {
    if (!open || publishTimer.current !== undefined) return;
    publishTimer.current = window.setTimeout(() => {
      publishTimer.current = undefined;
      void studio.updateContentWindowContext?.(latest.current.context).catch(error => latest.current.options.onError(String(error)));
    }, 48);
  }, [open, studio, context]);
  useEffect(() => () => { window.clearTimeout(publishTimer.current); publishTimer.current = undefined; }, [open]);
  useEffect(() => studio.onContentWindowAction?.(async request => {
    const { options: host, context: current } = latest.current;
    assertContentWindowRevision(current, request);
    if (host.blocked() || host.busy || host.getProject() !== current.project) throw new Error('主编辑器正在处理其他操作或刚刚更新，请稍后重试。');
    const operation = request.operation;
    switch (operation.kind) {
      case 'edit': {
        const apply = checkedContentWindowEdit(current.project, operation.patches);
        if (host.commit(operation.label, apply, { separate: true }) === false) return { ok: false, message: '已取消修改，项目内容保持原样。' };
        break;
      }
      case 'remove': {
        const apply = checkedContentWindowRemoval(current.project, current.project, operation.keys);
        if (host.commit('删除所选资源及文件夹内容', apply, { separate: true }) === false) return { ok: false, message: '已取消删除，项目内容保持原样。' };
        break;
      }
      case 'open': {
        const items = projectContent(current.project);
        const item = items.find(entry => entry.key === operation.key) ?? (operation.key.startsWith('blueprint:')
          ? contentPackageCatalog(current.project, items).packages.flatMap(entry => entry.items).find(entry => entry.key === operation.key && entry.pageOwned)
          : undefined);
        if (!item) throw new Error('所选资源已不存在。');
        if (operation.pageView && item.kind !== 'uiPage') throw new Error('该资源不是界面蓝图。');
        host.onOpen(item, operation.pageView); break;
      }
      case 'duplicateUiPage': return host.onDuplicateUiPage(operation.pageId);
      case 'renameUiPage': {
        if (!uiPage(current.project, operation.pageId)) throw new Error('页面已不存在。');
        if (host.commit('重命名界面蓝图', draft => renameUiPage(draft, operation.pageId, operation.name), { separate: true }) === false) return { ok: false, message: '已取消改名。' };
        break;
      }
      case 'import': return host.onImport(operation.options, operation.spine);
      case 'create': host.onCreate(operation.graphKind, operation.folderId); break;
      case 'createDataTable': return host.onCreateDataTable(operation.template, operation.folderId);
      case 'extension': await host.onExtension(operation.packageId); break;
      case 'reveal':
        if (!studio.revealAsset || !current.project.assets.some(asset => asset.id === operation.assetId)) throw new Error('所选素材已不存在。');
        await studio.revealAsset(current.project, operation.assetId); break;
      case 'locateContent':
        if (!studio.locateContent) throw new Error('当前版本不支持资源文件定位。');
        return { ok: true, location: await studio.locateContent(current.project, operation.key, operation.reveal) };
      case 'exportResources':
        if (!studio.exportResources) throw new Error('当前版本不支持资源包导出。');
        return { ok: true, file: await studio.exportResources(current.project, operation.keys, operation.includeAssets) };
      case 'inspectResourceShare':
        if (!studio.inspectResourceShare) throw new Error('当前版本不支持资源包导入。');
        return { ok: true, inspection: await studio.inspectResourceShare(current.project) };
      case 'importResourceShare': return { ok: await host.onImportResourceShare(operation.ticket, operation.options) };
      case 'copyOfficialResource': await host.onCopyOfficialResource(operation.key, operation.destinationFolderId); break;
      case 'dock': docked.current = true; host.onDock(); break;
      case 'undo': host.onUndo(); break;
      case 'redo': host.onRedo(); break;
    }
    return { ok: true };
  }), [studio]);

  const openWindow = useCallback(async () => {
    const { options: host, context: current } = latest.current;
    if (host.blocked() || changing.current) return;
    if (!studio.openContentWindow) { host.onDock(); return; }
    changing.current = true;
    try { await studio.openContentWindow(current); docked.current = false; host.onHideDock(); }
    catch (error) { host.onError(error instanceof Error ? error.message : String(error)); }
    finally { changing.current = false; }
  }, [studio]);
  const toggle = useCallback(async () => {
    const { options: host } = latest.current;
    if (host.blocked() || changing.current) return;
    if (visible.current && studio.closeContentWindow) {
      changing.current = true;
      try { await studio.closeContentWindow(); }
      catch (error) { host.onError(String(error)); }
      finally { changing.current = false; }
    } else if (!studio.openContentWindow || docked.current && host.dockAvailable) host.onToggleDock();
    else await openWindow();
  }, [studio, openWindow]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isContentWindowShortcut(event) || latest.current.options.blocked()) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (!event.repeat) void toggle();
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [toggle]);
  return { open, openWindow, toggle };
}
