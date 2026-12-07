import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { AiEditorAction, AiWorkspaceContext, StudioBridge, RuntimeEvent } from '../core/bridge';
import type { AiProgress } from '../core/ai-workflow';

let editorPluginCancelKey: string | undefined;

const bridge: StudioBridge = {
  openContentWindow: context => ipcRenderer.invoke('studio:content-window-open', context),
  closeContentWindow: () => ipcRenderer.invoke('studio:content-window-close'),
  updateContentWindowContext: context => ipcRenderer.invoke('studio:content-window-update', context),
  getContentWindowContext: () => ipcRenderer.invoke('studio:content-window-get'),
  onContentWindowContext(callback) {
    const listener = (_event: Electron.IpcRendererEvent, context: import('../core/content-window').ContentWindowContext) => callback(context);
    ipcRenderer.on('studio:content-window-context', listener);
    return () => ipcRenderer.removeListener('studio:content-window-context', listener);
  },
  onContentWindowState(callback) {
    const listener = (_event: Electron.IpcRendererEvent, open: boolean) => callback(open);
    ipcRenderer.on('studio:content-window-state', listener);
    return () => ipcRenderer.removeListener('studio:content-window-state', listener);
  },
  requestContentWindowAction: request => ipcRenderer.invoke('studio:content-window-action', request),
  setContentWindowSelection: packet => ipcRenderer.send('studio:content-window-selection', packet),
  onContentWindowSelection(callback) {
    const listener = (_event: Electron.IpcRendererEvent, packet: import('../core/resource-session').BrowserResourceSelection) => callback(packet);
    ipcRenderer.on('studio:content-window-selection', listener);
    return () => ipcRenderer.removeListener('studio:content-window-selection', listener);
  },
  onContentWindowAction(callback) {
    const listener = async (_event: Electron.IpcRendererEvent, packet: { id: number; request: import('../core/content-window').ContentWindowRequest }) => {
      let result: import('../core/content-window').ContentWindowResult;
      try { result = await callback(packet.request); }
      catch (error) { result = { ok: false, message: (error instanceof Error ? error.message : String(error)).slice(0, 6000) }; }
      ipcRenderer.send('studio:content-window-result', { id: packet.id, result });
    };
    ipcRenderer.on('studio:content-window-action', listener);
    return () => ipcRenderer.removeListener('studio:content-window-action', listener);
  },
  openExtensionWindow: (context, packageId) => ipcRenderer.invoke('studio:extensions-window-open', context, packageId),
  closeExtensionWindow: () => ipcRenderer.invoke('studio:extensions-window-close'),
  updateExtensionWindowContext: context => ipcRenderer.invoke('studio:extensions-window-update', context),
  getExtensionWindowContext: () => ipcRenderer.invoke('studio:extensions-window-get'),
  setExtensionWindowBusy: busy => ipcRenderer.invoke('studio:extensions-window-busy', busy),
  async requestExtensionWindowAction(action) {
    if (action.kind !== 'editor-plugin-run') return ipcRenderer.invoke('studio:extensions-window-action', action);
    if (editorPluginCancelKey) throw new Error('上一个编辑器工具仍在运行，请先完成或取消。');
    const cancelKey = crypto.randomUUID();
    editorPluginCancelKey = cancelKey;
    try { return await ipcRenderer.invoke('studio:extensions-window-action', action, cancelKey); }
    finally { editorPluginCancelKey = undefined; }
  },
  onExtensionWindowContext(callback) {
    const listener = (_event: Electron.IpcRendererEvent, context: import('../core/extension-window').ExtensionWindowContext) => callback(context);
    ipcRenderer.on('studio:extensions-window-context', listener);
    return () => ipcRenderer.removeListener('studio:extensions-window-context', listener);
  },
  onExtensionWindowState(callback) {
    const listener = (_event: Electron.IpcRendererEvent, open: boolean) => callback(open);
    ipcRenderer.on('studio:extensions-window-state', listener);
    return () => ipcRenderer.removeListener('studio:extensions-window-state', listener);
  },
  onExtensionWindowNavigate(callback) {
    const listener = (_event: Electron.IpcRendererEvent, packageId: string) => callback(packageId);
    ipcRenderer.on('studio:extensions-window-navigate', listener);
    return () => ipcRenderer.removeListener('studio:extensions-window-navigate', listener);
  },
  onExtensionWindowCloseBlocked(callback) {
    const listener = () => callback();
    ipcRenderer.on('studio:extensions-window-close-blocked', listener);
    return () => ipcRenderer.removeListener('studio:extensions-window-close-blocked', listener);
  },
  onExtensionWindowAction(callback) {
    const listener = async (_event: Electron.IpcRendererEvent, request: { id: number; action: import('../core/extension-window').ExtensionWindowAction }) => {
      let result: import('../core/extension-window').ExtensionWindowResult;
      try { result = await callback(request.action, request.id); }
      catch (error) { result = { status: 'failed', message: (error instanceof Error ? error.message : String(error)).slice(0, 6000) }; }
      ipcRenderer.send('studio:extensions-window-action-result', { id: request.id, result });
    };
    ipcRenderer.on('studio:extensions-window-action', listener);
    return () => ipcRenderer.removeListener('studio:extensions-window-action', listener);
  },
  requestUiPreviewAction: action => ipcRenderer.invoke('studio:ui-preview-action', action),
  onUiPreviewAction(callback) {
    const listener = async (_event: Electron.IpcRendererEvent, request: { id: number; action: import('../core/ui-preview-actions').UiPreviewAction }) => {
      let result: import('../core/ui-preview-actions').UiPreviewActionResult;
      try { result = await callback(request.action); }
      catch (error) { result = { status: 'failed', message: (error instanceof Error ? error.message : String(error)).slice(0, 6000) }; }
      ipcRenderer.send('studio:ui-preview-action-result', { id: request.id, result });
    };
    ipcRenderer.on('studio:ui-preview-action', listener);
    return () => ipcRenderer.removeListener('studio:ui-preview-action', listener);
  },
  openUiPreviewWindow: context => ipcRenderer.invoke('studio:ui-preview-open', context),
  closeUiPreviewWindow: () => ipcRenderer.invoke('studio:ui-preview-close'),
  updateUiPreviewContext: context => ipcRenderer.invoke('studio:ui-preview-update', context),
  getUiPreviewContext: () => ipcRenderer.invoke('studio:ui-preview-get'),
  onUiPreviewContext(callback) {
    const listener = (_event: Electron.IpcRendererEvent, context: import('../core/bridge').UiPreviewWindowContext) => callback(context);
    ipcRenderer.on('studio:ui-preview-context', listener);
    return () => ipcRenderer.removeListener('studio:ui-preview-context', listener);
  },
  onUiPreviewWindowState(callback) {
    const listener = (_event: Electron.IpcRendererEvent, open: boolean) => callback(open);
    ipcRenderer.on('studio:ui-preview-window-state', listener);
    return () => ipcRenderer.removeListener('studio:ui-preview-window-state', listener);
  },
  listAiConversations: projectId=>ipcRenderer.invoke('studio:ai-conversations',projectId),
  readAiConversation: (projectId,id)=>ipcRenderer.invoke('studio:ai-conversation-read',projectId,id),
  saveAiConversation: conversation=>ipcRenderer.invoke('studio:ai-conversation-save',conversation),
  deleteAiConversation: (projectId,id)=>ipcRenderer.invoke('studio:ai-conversation-delete',projectId,id),
  exportAiConversation: conversation=>ipcRenderer.invoke('studio:ai-conversation-export',conversation),
  exportAiConversationBackup: conversation=>ipcRenderer.invoke('studio:ai-conversation-backup',conversation),
  onAiBeforeClose(callback) {const listener=(_event:Electron.IpcRendererEvent,requestId?:string)=>callback(requestId);ipcRenderer.on('studio:ai-before-close',listener);return()=>ipcRenderer.removeListener('studio:ai-before-close',listener);},
  completeAiClose: (id,error)=>ipcRenderer.invoke('studio:ai-close-prepared',{id,error}),
  onAiCloseCancelled(callback) {const listener=(_event:Electron.IpcRendererEvent,id:string)=>callback(id);ipcRenderer.on('studio:ai-close-cancelled',listener);return()=>ipcRenderer.removeListener('studio:ai-close-cancelled',listener);},
  readyAiClose: (projectId,ready)=>ipcRenderer.invoke('studio:ai-close-ready',{projectId,ready}),
  onAiChunk(callback) {const listener=(_event:Electron.IpcRendererEvent,chunk:{id:string;text:string})=>callback(chunk);ipcRenderer.on('studio:ai-chunk',listener);return()=>ipcRenderer.removeListener('studio:ai-chunk',listener);},
  getAiConfig: () => ipcRenderer.invoke('studio:ai-config'),
  saveAiConfig: config => ipcRenderer.invoke('studio:ai-config-save', config),
  resetAiConfig: recoveryId => ipcRenderer.invoke('studio:ai-config-reset', recoveryId),
  onAiConfig(callback) {
    const listener = (_event: Electron.IpcRendererEvent, config: import('../core/ai').AiConfigView) => callback(config);
    ipcRenderer.on('studio:ai-config-changed', listener);
    return () => ipcRenderer.removeListener('studio:ai-config-changed', listener);
  },
  requestAi: request => ipcRenderer.invoke('studio:ai-request', request),
  inspectAiAttachments: paths => ipcRenderer.invoke('studio:ai-attachments', paths),
  inspectMentionedAiAttachments: request => ipcRenderer.invoke('studio:ai-attachments-mentioned', request),
  chooseAiAttachments: mode => ipcRenderer.invoke('studio:ai-attachments-choose', mode),
  onAiProgress(callback) {
    const listener = (_event: Electron.IpcRendererEvent, progress: AiProgress) => callback(progress);
    ipcRenderer.on('studio:ai-progress', listener);
    return () => ipcRenderer.removeListener('studio:ai-progress', listener);
  },
  testAi: id => ipcRenderer.invoke('studio:ai-test', id),
  cancelAi: id => ipcRenderer.invoke('studio:ai-cancel', id),
  listAiModels: (id, config) => ipcRenderer.invoke('studio:ai-models', id, config),
  openAiWindow: context => ipcRenderer.invoke('studio:ai-window-open', context),
  closeAiWindow: () => ipcRenderer.invoke('studio:ai-window-close'),
  updateAiContext: context => ipcRenderer.invoke('studio:ai-context-update', context),
  getAiContext: () => ipcRenderer.invoke('studio:ai-context-get'),
  onAiContext(callback) {
    const listener = (_event: Electron.IpcRendererEvent, context: AiWorkspaceContext) => callback(context);
    ipcRenderer.on('studio:ai-context', listener);
    return () => ipcRenderer.removeListener('studio:ai-context', listener);
  },
  onAiWindowState(callback) {
    const listener = (_event: Electron.IpcRendererEvent, open: boolean) => callback(open);
    ipcRenderer.on('studio:ai-window-state', listener);
    return () => ipcRenderer.removeListener('studio:ai-window-state', listener);
  },
  runAiEditorAction: action => ipcRenderer.invoke('studio:ai-editor-action', action),
  onAiEditorAction(callback) {
    const listener = async (_event: Electron.IpcRendererEvent, { id, action }: { id: string; action: AiEditorAction }) => {
      let error: string | undefined;
      let result;
      try { result = await callback(action); } catch (cause) { error = cause instanceof Error ? cause.message : String(cause); }
      await ipcRenderer.invoke('studio:ai-editor-result', { id, error, result });
    };
    ipcRenderer.on('studio:ai-editor-action', listener);
    return () => ipcRenderer.removeListener('studio:ai-editor-action', listener);
  },
  getInitial: () => ipcRenderer.invoke('studio:initial'),
  getProjectHub: () => ipcRenderer.invoke('studio:project-hub'),
  extensionCatalog: () => ipcRenderer.invoke('studio:extensions-list'),
  officialBaseSource: () => ipcRenderer.invoke('studio:official-base-source'),
  revealOfficialBase: () => ipcRenderer.invoke('studio:official-base-directory'),
  runtimeExtensionCatalog: () => ipcRenderer.invoke('studio:runtime-extensions-list'),
  addRuntimeExtensionSource: () => ipcRenderer.invoke('studio:runtime-extensions-add-source'),
  createRuntimeExtension: () => ipcRenderer.invoke('studio:runtime-extensions-create'),
  publishRuntimeExtension: () => ipcRenderer.invoke('studio:runtime-extensions-publish'),
  setRuntimeExtensionTrust: (manifest, trusted) => ipcRenderer.invoke('studio:runtime-extensions-trust', manifest, trusted),
  listEditorPlugins: () => ipcRenderer.invoke('studio:editor-plugins-list'),
  addEditorPluginSource: () => ipcRenderer.invoke('studio:editor-plugins-import'),
  createEditorPlugin: () => ipcRenderer.invoke('studio:editor-plugins-create'),
  publishEditorPlugin: () => ipcRenderer.invoke('studio:editor-plugins-publish'),
  setEditorPluginEnabled: (manifest, fingerprint, enabled) => ipcRenderer.invoke('studio:editor-plugins-enable', manifest, fingerprint, enabled),
  runEditorPlugin: (manifest, fingerprint, commandId, values, context, requestId) => ipcRenderer.invoke('studio:editor-plugins-run', manifest, fingerprint, commandId, values, context, requestId),
  takeEditorPluginPreview: (token, context) => ipcRenderer.invoke('studio:editor-plugins-take', token, context),
  async cancelEditorPlugin() {
    if (editorPluginCancelKey) await ipcRenderer.invoke('studio:editor-plugins-cancel', editorPluginCancelKey);
  },
  extensionSource: (id, version) => ipcRenderer.invoke('studio:extensions-source', id, version),
  createExtensionDevelopment: manifest => ipcRenderer.invoke('studio:extensions-development', manifest),
  extensionDevelopmentSettings: project => ipcRenderer.invoke('studio:extensions-development-settings', project),
  saveExtensionDevelopmentSettings: (project, selection, metadata) => ipcRenderer.invoke('studio:extensions-save-development-settings', project, selection, metadata),
  extensionMountStatus: (project, packageId) => ipcRenderer.invoke('studio:extensions-mount-status', project, packageId),
  previewExtensionMount: (project, packageId, mode) => ipcRenderer.invoke('studio:extensions-mount-preview', project, packageId, mode),
  extensionStorage: (project, packageId) => ipcRenderer.invoke('studio:extensions-storage', project, packageId),
  openExtensionDirectory: (packageId, version) => ipcRenderer.invoke('studio:extensions-directory', packageId, version),
  extensionLibraryLocation: () => ipcRenderer.invoke('studio:extensions-location'),
  chooseExtensionLibraryLocation: () => ipcRenderer.invoke('studio:extensions-choose-location'),
  moveExtensionLibrary: token => ipcRenderer.invoke('studio:extensions-move-library', token),
  addExtensionSource: () => ipcRenderer.invoke('studio:extensions-add-source'),
  prepareExtension: (project, command, expectedPath, manifest) => ipcRenderer.invoke('studio:extensions-prepare', project, command, expectedPath, manifest),
  applyExtension: (project, command, expectedPath, manifest, mount) => ipcRenderer.invoke('studio:extensions-apply', project, command, expectedPath, manifest, mount),
  repairExtensionMedia: (project, packageId) => ipcRenderer.invoke('studio:extensions-repair-media', project, packageId),
  exportExtension: (project, selection, metadata) => ipcRenderer.invoke('studio:extensions-export', project, selection, metadata),
  createTemplate: (name, source) => ipcRenderer.invoke('studio:template-create', name, source),
  editTemplate: id => ipcRenderer.invoke('studio:template-edit', id),
  openRecentProject: file => ipcRenderer.invoke('studio:project-hub-open', file),
  relocateProject: (file, current, expectedId) => ipcRenderer.invoke('studio:project-relocate', file, current, expectedId),
  recoverRecentProject: (file, expectedId) => ipcRenderer.invoke('studio:project-recover', file, expectedId),
  checkProjectLocation: () => ipcRenderer.invoke('studio:project-location'),
  forgetRecentProject: (file, expectedId) => ipcRenderer.invoke('studio:project-hub-forget', file, expectedId),
  recoverDraftProject: () => ipcRenderer.invoke('studio:project-hub-recover'),
  chooseProjectDirectory: () => ipcRenderer.invoke('studio:project-hub-directory'),
  createProjectFromHub: (name, template, directory) => ipcRenderer.invoke('studio:project-hub-create', name, template, directory),
  create: (name, template) => ipcRenderer.invoke('studio:new', name, template),
  open: () => ipcRenderer.invoke('studio:open'),
  save: (project, saveAs, recovery) => ipcRenderer.invoke('studio:save', project, saveAs, recovery),
  autosave: (project, options) => ipcRenderer.invoke('studio:autosave', project, options),
  importAssets: (project, options) => ipcRenderer.invoke('studio:import', project, options),
  saveImageCopy: (name, png) => ipcRenderer.invoke('studio:image-copy', name, png),
  saveAudioCopy: (name, wav) => ipcRenderer.invoke('studio:audio-copy', name, wav),
  discoverAssets: project => ipcRenderer.invoke('studio:discover-assets', project),
  revealAsset: (project, assetId) => ipcRenderer.invoke('studio:reveal-asset', project, assetId),
  locateContent: (project, key, reveal) => ipcRenderer.invoke('studio:content-location', project, key, reveal),
  exportResources: (project, keys, includeAssets) => ipcRenderer.invoke('studio:resources-export', project, keys, includeAssets),
  inspectResourceShare: project => ipcRenderer.invoke('studio:resources-inspect', project),
  importResourceShare: (project, ticket, options) => ipcRenderer.invoke('studio:resources-import', project, ticket, options),
  openResourceDirectory: project => ipcRenderer.invoke('studio:resource-directory', project),
  pathForFile: file => webUtils.getPathForFile(file),
  importSpine: (project, options) => ipcRenderer.invoke('studio:import-spine', project, options),
  importText: path => ipcRenderer.invoke('studio:import-text', path),
  exportText: (project, mode) => ipcRenderer.invoke('studio:export-text', project, mode),
  preview: (project, options) => ipcRenderer.invoke('studio:preview', project, options),
  controlPreview: command => ipcRenderer.invoke('studio:preview-control', command),
  controlBlueprintDebug: request => ipcRenderer.invoke('studio:blueprint-debug-control', request),
  setPreviewViewport: viewport => ipcRenderer.invoke('studio:preview-viewport', viewport),
  exportGame: project => ipcRenderer.invoke('studio:export', project),
  chooseExportDirectory: current => ipcRenderer.invoke('studio:export-directory', current),
  openExportDirectory: directory => ipcRenderer.invoke('studio:open-export-directory', directory),
  checkExport: project => ipcRenderer.invoke('studio:export-check', project),
  setupExport: (project, options) => ipcRenderer.invoke('studio:export-setup', project, options),
  cancelExportSetup: () => ipcRenderer.invoke('studio:export-setup-cancel'),
  exportSetupStatus: () => ipcRenderer.invoke('studio:export-setup-status'),
  onExportSetupProgress(callback) {
    const listener = (_event: Electron.IpcRendererEvent, progress: import('../core/bridge').ExportSetupProgress) => callback(progress);
    ipcRenderer.on('studio:export-setup-progress', listener);
    return () => ipcRenderer.removeListener('studio:export-setup-progress', listener);
  },
  openExportTool: (tool, project) => ipcRenderer.invoke('studio:export-tool', tool, project),
  assetUrl: relative => `studio-asset://project/${encodeURIComponent(relative)}`,
  defaultFontUrl: () => 'studio-asset://runtime/default-font',
  environment: () => ipcRenderer.invoke('studio:environment'),
  onRuntimeEvent(callback) {
    const listener = (_event: Electron.IpcRendererEvent, event: RuntimeEvent) => callback(event);
    ipcRenderer.on('studio:runtime', listener);
    return () => ipcRenderer.removeListener('studio:runtime', listener);
  },
  onCloseRequested(snapshot, beforeClose, afterClose) {
    let active = true, handling: string | undefined, pending: string | undefined, prepared: string | undefined;
    const listener = (_event: Electron.IpcRendererEvent, requestId: string, retry = false) => {
      if (!active || typeof requestId !== 'string') return;
      if (handling) { if (handling !== requestId || retry) pending = requestId; return; }
      handling = requestId;
      void (async () => {
        let failure: string | undefined;
        try {
          const allow = await (beforeClose?.() ?? true);
          if (!active || handling !== requestId) return;
          const input = active && allow ? snapshot() : null;
          prepared = input ? JSON.stringify(input) : undefined;
          await ipcRenderer.invoke('studio:close-save', input, requestId);
        } catch (error) {
          failure = (error instanceof Error ? error.message : String(error)).slice(0, 6000);
          if (handling === requestId) await ipcRenderer.invoke('studio:close-save', null, requestId).catch(() => undefined);
        } finally {
          if (handling === requestId) {
            prepared = undefined; handling = undefined;
            if (active) afterClose?.(failure);
            const next = pending; pending = undefined;
            if (active && next) queueMicrotask(() => listener(_event, next));
          }
        }
      })();
    };
    const cancelled = (_event: Electron.IpcRendererEvent, requestId: string) => {
      if (handling !== requestId) return;
      handling = undefined; prepared = undefined;
      if (pending === requestId) pending = undefined;
      if (active) afterClose?.();
    };
    const check = (_event: Electron.IpcRendererEvent, id: string) => {
      let unchanged = false;
      try { unchanged = active && handling !== undefined && prepared !== undefined && JSON.stringify(snapshot()) === prepared; }
      catch { /* An unreadable or changed snapshot keeps the editor open. */ }
      ipcRenderer.send('studio:close-check-result', { id, unchanged });
    };
    ipcRenderer.on('studio:close-request', listener);
    ipcRenderer.on('studio:close-check', check);
    ipcRenderer.on('studio:close-cancelled', cancelled);
    return () => { active = false; handling = undefined; pending = undefined; prepared = undefined; ipcRenderer.removeListener('studio:close-request', listener); ipcRenderer.removeListener('studio:close-check', check); ipcRenderer.removeListener('studio:close-cancelled', cancelled); };
  },
};
contextBridge.exposeInMainWorld('studio', bridge);
