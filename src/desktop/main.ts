import { AiConversationStore } from './ai-conversations';
import { aiConversationSchema, conversationMarkdown } from '../core/ai-conversations';
import { aiConversationBackupSchema, writeAiConversationBackup } from './ai-conversation-backup';
import { visibleImageBounds } from '../core/portrait';
import { app, BrowserWindow, dialog, ipcMain, protocol, nativeImage, shell, safeStorage, net, session as electronSession, type IpcMainInvokeEvent } from 'electron';
import { existsSync, mkdirSync, promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { assetFiles, createAuthoringProject as createProject, type Project } from '../core/model';
import { projectFolderName } from '../core/project-templates';
import type { ExportTool, PreviewOptions, PreviewCommand, PreviewViewport, ProjectSession, RunResult, RuntimeEvent } from '../core/bridge';
import { atomicWrite, containedPath, importAsset, loadProject as readProject, parseProject, prepareProjectRecovery, PROJECT_FILENAME, saveProject, WriteQueue } from './project-store';
import { runRenpy, spawnRenpy } from '../runtime/service';
import { androidSigningDirectory, checkExportEnvironment, exportBuildDirectory, exportProject } from '../runtime/game-export';
import { exportDiagnostics, exportPlatformNames, exportSettings } from '../core/export-settings';
import { PreviewController } from './preview-controller';
import { readTextDocument } from './text-import';
import { exportText, type TextExportMode } from '../core/text-exchange';
import { assetResponse, checkedAssetResponse } from './asset-response';
import { findSpineAtlas, importSpineAsset, readSpineAtlas } from './spine-import';
import { importAssetPaths, parseAssetImportOptions } from './asset-import';
import { AssetDiscovery, assetDiscoveryInputSchema } from './asset-discovery';
import { discoveredAssetChanges } from '../core/asset-library';
import { AiService } from './ai-service';
import { AiAuthoringService } from './ai-authoring';
import { AiRequestLifecycle } from './ai-request-lifecycle';
import { inspectAiAttachments, inspectMentionedAiAttachments } from './ai-attachments';
import { AiWindowController } from './ai-window';
import { UiPreviewWindowController } from './ui-preview-window';
import { ContentWindowController } from './content-window';
import { ExtensionWindowController } from './extension-window';
import { ExportSetupController } from './export-setup';
import { RecentProjects } from './recent-projects';
import { continueProjectAtLocation, discardOwnedFallbackRecovery, discardProjectRecovery, loadRelocatedProject, projectFileExists, recoverProjectAtLocation, recoverySnapshotFromSession, sameRecoverySnapshot, writeProjectRecoveryAtLocation } from './project-location';
import { revealExportResult } from './export-result';
import { TemplateLibrary } from './template-library';
import { legacyTemplateSources } from './legacy-template-compatibility';
import { disposeImageMetadataWorkers } from './image-metadata-worker-pool';
import { projectDraftSchema } from '../core/project-draft-schema';
import { checkProjectFormatError, requireProjectFormat } from '../core/project-format';
import { extensionCommandSchema, parseExtensionManifest, planExtension } from '../core/extensions';
import { isExtensionMediaPath } from '../core/extension-package';
import { sameProjectValue } from '../core/project-history';
import { verifyProjectExtensionMedia } from './extension-library';
import { saveNewProject } from './project-first-save';
import { ExtensionLibraryLocation } from './extension-library-location';
import { exportExtension } from './extension-export';
import { createExtensionDevelopmentCopy } from './extension-development';
import { ExtensionDevelopmentMounts, readExtensionDevelopmentSettings, saveExtensionDevelopmentSettings } from './extension-mount';
import { extensionMountRequestSchema } from '../core/extension-mount';
import { extensionMetadataSchema, extensionSelectionSchema } from '../core/extension-authoring';
import { inspectExtensionStorage } from './extension-storage';
import { isResolvedSharedMedia, resolveSharedExtensionMedia } from './shared-extension-media';
import { prepareExtensionDraft } from './extension-prepare';
import { configureRuntimeExtensionLibrary, createRuntimeExtensionSource, publishRuntimeExtensionSource, RuntimeExtensionLibrary } from './runtime-extension-library';
import { runtimeExtensionManifestFile, runtimeExtensionManifestSchema } from '../core/runtime-extension-schema';
import { editorPluginManifestFile, editorPluginManifestSchema } from '../core/editor-plugin-schema';
import { EditorPluginLibrary } from './editor-plugin-library';
import { EditorPluginRunner } from './editor-plugin-runner';
import { EditorPluginService } from './editor-plugin-service';
import { editorPluginCancelKeySchema } from '../core/extension-window';
import { CloseRequest } from './close-request';
import { assertProjectDiskRevision, inspectProjectDisk, ProjectSaveConflictError, readProjectDiskRevision, sameProjectDiskRevision } from './project-disk-revision';
import { projectComparison } from './project-comparison';
import { configureDesktopAssetSecurity } from './asset-security-dialogs';
import { checkLocalAssetLinks, withProjectAssetFile } from './network-asset-access';
import { serveProjectAsset, serveUnlistedProjectFile } from './project-asset-response';
import { assetSourceInfo } from './network-file-reader';

const devLauncher = !app.isPackaged && process.env.VNS_DEV_LAUNCHER === '1';
// Keep diagnostic fields explicit: never include project data, URLs or window titles.
function logDevEvent(event: string, details: Record<string, string | number> = {}) {
  if (devLauncher) console.log(`[VNS_DEV_EVENT] ${JSON.stringify({ at: new Date().toISOString(), event, pid: process.pid, ...details })}`);
}
if (devLauncher) app.on('child-process-gone', (_event, details) => {
  logDevEvent('child-process-gone', { type: details.type, reason: details.reason, exitCode: details.exitCode });
});

protocol.registerSchemesAsPrivileged([{ scheme: 'studio-asset', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);
if (!app.isPackaged && process.env.VNS_USER_DATA) app.setPath('userData', path.resolve(process.env.VNS_USER_DATA));
const explicitData = app.commandLine.getSwitchValue('user-data-dir');
if (explicitData) app.setPath('userData', path.resolve(explicitData));
else if (app.isPackaged && existsSync(path.join(path.dirname(process.execPath), 'portable.json'))) {
  const portableData = path.join(path.dirname(process.execPath), 'data');
  try {
    mkdirSync(portableData, { recursive: true });
    app.setPath('userData', portableData);
  } catch {
    dialog.showErrorBox('无法创建便携版数据目录', `请先将整个压缩包解压到可以写入的文件夹（例如桌面或 E:\\叙事工坊），再运行程序。\n\n无法写入：${portableData}`);
    app.exit(1);
  }
}
let window: BrowserWindow;
let session: ProjectSession = { project: createProject(), path: null, recovered: false };
let sdkRoot: string | null = null;
let initialSession: Promise<ProjectSession> | undefined;
let closeApproved = false;
let closeRequested = false;
let finalizingClose = false;
let closingTask: Promise<void> | undefined;
type ClosingSnapshot = 'unchanged' | 'changed' | 'unavailable';
let closeCheck: { id: string; finish: (result: ClosingSnapshot) => void } | undefined;
let closeFallback: Promise<void> | undefined;
const closeRequest = new CloseRequest(id => { void offerUnresponsiveClose(id); });
let exporting = false;
const writes = new WriteQueue();
const aiSettingsWrites = new Set<Promise<unknown>>();
function trackAiSettingsWrite<Value>(pending: Promise<Value>): Promise<Value> {
  aiSettingsWrites.add(pending);
  return pending.finally(() => { aiSettingsWrites.delete(pending); });
}
const resources = app.isPackaged ? path.join(process.resourcesPath, 'resources') : path.join(app.getAppPath(), 'resources');
const contentRoot = !app.isPackaged && process.env.VNS_CONTENT_ROOT ? path.resolve(process.env.VNS_CONTENT_ROOT) : resources;
const templateRoot = path.join(app.getPath('userData'), 'templates');
const compatibilitySources = legacyTemplateSources(contentRoot, templateRoot);
const templates = new TemplateLibrary(templateRoot, path.join(contentRoot, 'templates'), compatibilitySources);
const extensionLocations = new ExtensionLibraryLocation(path.join(app.getPath('userData'), 'extension-library.json'), path.join(app.getPath('userData'), 'extensions'), path.join(contentRoot, 'extensions'));
let extensions = extensionLocations.library;
const runtimeExtensions = new RuntimeExtensionLibrary(() => extensions.root, path.join(app.getPath('userData'), 'runtime-extension-trust.json'));
const editorPlugins = new EditorPluginLibrary(() => extensions.root, path.join(app.getPath('userData'), 'editor-plugin-state.json'));
const editorPluginRunner = new EditorPluginRunner({ workerPath: path.join(__dirname, 'editor-plugin-worker.cjs') });
const editorPluginService = new EditorPluginService({
  context: () => extensionWindow.currentContext(),
  load: (manifest, fingerprint) => writes.run(async () => { await extensionLocations.assertAvailable(); return editorPlugins.loadVerified(manifest, fingerprint); }),
  execute: (source, input) => editorPluginRunner.run(source, input),
  cancel: () => editorPluginRunner.cancel(),
});
configureRuntimeExtensionLibrary(runtimeExtensions);
configureDesktopAssetSecurity(() => window);
const extensionMounts = new ExtensionDevelopmentMounts(path.join(app.getPath('userData'), 'extension-development-mounts.json'), path.join(app.getPath('userData'), 'extension-development-snapshots'));
const loadProject = async (file: string): Promise<ProjectSession> => ({ ...await readProject(file, compatibilitySources), template: templates.identify(file) });
const testRoot = !app.isPackaged ? process.env.VNS_TEST_ROOT : undefined;
// Isolated acceptance runs discard unsaved fixture edits on close instead of
// leaving a native save prompt on the author's desktop. Never in packaged builds.
const discardOnClose = !app.isPackaged && process.env.VNS_TEST_DISCARD_ON_CLOSE === '1';
const prefsPath = () => path.join(app.getPath('userData'), 'workspace.json');
const draftPath = () => path.join(app.getPath('userData'), 'draft.vns.json');
const projectDirectory = (project: Pick<Project, 'id'>) => session.path && session.project.id === project.id ? path.dirname(session.path) : undefined;
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
const exportSetup = new ExportSetupController({
  resources, userData: app.getPath('userData'), appVersion: app.getVersion(),
  fetch: (input, init) => net.fetch(input instanceof URL ? input.toString() : input, init),
  resolveProxy: url => electronSession.defaultSession.resolveProxy(url),
  onRuntime: directory => { sdkRoot = directory; },
  onProgress: state => { if (window && !window.isDestroyed()) window.webContents.send('studio:export-setup-progress', state); },
});
const exportEnvironment = async (project: Project) => ({ sdkRoot, projectDir: projectDirectory(project), spineRuntimeDir: path.join(resources, 'spine'), javaHome: await exportSetup.javaHome(), processEnv: await exportSetup.processEnvironment() });
const previewController = new PreviewController({ window: () => window, userData: app.getPath('userData'), sdk: () => sdkRoot, resources, projectDirectory, emit: event => emitEvent(event) });
const aiConversations = new AiConversationStore(path.join(app.getPath('userData'),'ai-conversations'));
const aiService = new AiService({
  chunk: (id,text)=>{for(const window of BrowserWindow.getAllWindows())if(!window.isDestroyed())window.webContents.send('studio:ai-chunk',{id,text});},
  file: path.join(app.getPath('userData'), 'ai-settings.json'), vault: safeStorage,
  // Chromium honors the desktop's system proxy; Node fetch bypasses it.
  fetch: (input, init) => net.fetch(input instanceof URL ? input.toString() : input, init),
});
const aiAuthoring = new AiAuthoringService(aiService, { projectDirectory, progress: progress => { for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send('studio:ai-progress', progress); } });
const aiRequests = new AiRequestLifecycle();
function runAiRequest<T>(event: IpcMainInvokeEvent, id: string, action: () => Promise<T>): Promise<T> {
  return aiRequests.run(id, async () => {
    const owner = event.sender, cancel = () => aiAuthoring.cancel(id);
    // A closed or crashed window only cancels the request it owns. Closing an
    // idle assistant must not stop a test running in the editor's settings.
    owner.once('destroyed', cancel); owner.once('render-process-gone', cancel);
    try { return await action(); }
    finally { owner.removeListener('destroyed', cancel); owner.removeListener('render-process-gone', cancel); }
  });
}
const aiWindow = new AiWindowController({ editor: () => window, desktopDir: __dirname, devUrl: !app.isPackaged ? process.env.VNS_DEV_URL : undefined });
const uiPreviewWindow = new UiPreviewWindowController({ editor: () => window, desktopDir: __dirname, devUrl: !app.isPackaged ? process.env.VNS_DEV_URL : undefined });
const contentWindow = new ContentWindowController({ editor: () => window, desktopDir: __dirname, devUrl: !app.isPackaged ? process.env.VNS_DEV_URL : undefined });
const extensionWindow: ExtensionWindowController = new ExtensionWindowController({ editor: () => window, desktopDir: __dirname, devUrl: !app.isPackaged ? process.env.VNS_DEV_URL : undefined, closing: () => closeRequested || finalizingClose, onContextChanged: context => editorPluginService.contextChanged(context) });

const recentProjects = new RecentProjects(prefsPath());
async function remember() { if (!templates.identify(session.path)) await recentProjects.remember(session.path, session.project.name, session.project.id); }
async function recoveryProjectIdentity(file: string, requestedId?: unknown) {
  if (requestedId !== undefined && (typeof requestedId !== 'string' || !requestedId)) throw new Error('工程身份无效，请刷新最近项目后重试。');
  const key = path.normalize(file).toLowerCase();
  const currentId = session.path && path.normalize(session.path).toLowerCase() === key ? session.project.id : undefined;
  const entries = (await recentProjects.list()).filter(item => item.path.toLowerCase() === key);
  if (requestedId !== undefined) {
    if (requestedId !== currentId && !entries.some(item => item.projectId === requestedId)) throw new Error('最近项目中的工程身份已变化，请刷新列表后重试。');
    return requestedId;
  }
  return currentId ?? entries[0]?.projectId;
}
async function cancelEditorClose(notifyRenderer = false) {
  const id = closeRequest.cancel();
  closeRequested = false; finalizingClose = false;
  aiWindow.cancelClosePreparation();
  if (notifyRenderer && id && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send('studio:close-cancelled', id);
  await previewController.setDialogBlocked(false);
}

async function offerUnresponsiveClose(id: string) {
  if (closeFallback || closingTask || !closeRequest.matches(id) || !closeRequest.waiting || window.isDestroyed()) return;
  closeFallback = (async () => {
    try {
      const crashed = window.webContents.isCrashed();
      const choice = await dialog.showMessageBox(window, {
        type: 'warning', title: '编辑器未能确认关闭',
        message: crashed ? '编辑界面已停止运行，无法取得最新编辑内容。' : '编辑界面尚未回应关闭请求。',
        detail: '可以继续等待，或保留已经写入的自动恢复副本后关闭。关闭后重新打开作品可恢复最近的副本；尚未发送到主进程的编辑可能无法恢复。不会删除现有工程、备份或恢复副本。',
        buttons: ['继续等待', '保留恢复副本并关闭', '取消关闭'], defaultId: crashed ? 2 : 0, cancelId: 2, noLink: true,
      });
      if (!closeRequest.matches(id) || !closeRequest.waiting || window.isDestroyed()) return;
      if (choice.response === 0) {
        finalizingClose = false;
        aiWindow.cancelClosePreparation();
        closeRequest.wait();
        if (!window.webContents.isCrashed()) window.webContents.send('studio:close-request', id, closeRequest.responded);
        return;
      }
      if (choice.response !== 1) { await cancelEditorClose(true); return; }
      closeRequest.accept(id);
      finalizingClose = true;
      const closingProjectId = session.project.id;
      extensionWindow.assertIdleForEditorClose();
      await aiWindow.prepareToClose();
      await writes.run(async () => undefined);
      await Promise.all(aiSettingsWrites);
      if (session.project.id !== closingProjectId) throw new Error('当前工程已切换，请重新关闭窗口。');
      aiWindow.assertPreparedToClose();
      extensionWindow.assertIdleForEditorClose();
      closeApproved = true;
      closeRequest.cancel();
      window.destroy();
    } catch (error) {
      await cancelEditorClose(true);
      if (!window.isDestroyed()) await dialog.showMessageBox(window, { type: 'error', title: '未能完成关闭', message: errorMessage(error), detail: '工程和恢复副本已保留，窗口仍保持打开。', buttons: ['返回编辑'], noLink: true });
    }
  })();
  try { await closeFallback; }
  finally { closeFallback = undefined; }
}

async function locateSdk(): Promise<string | null> {
  if (app.isPackaged) {
    try { return await exportSetup.ensureRuntime(); }
    catch { return null; /* The export panel offers repair and a concrete error. */ }
  }
  const candidates = [process.env.VNS_RENPY_SDK, path.join(resources, 'runtime'), path.resolve(app.getAppPath(), '..')];
  for (const candidate of candidates) if (candidate) {
    try { await fs.access(path.join(candidate, 'lib', 'py3-windows-x86_64', 'python.exe')); await fs.access(path.join(candidate, 'renpy.py')); return candidate; } catch { /* Try the next installed runtime. */ }
  }
  return null;
}

async function chooseSave(project: Project, saveAs = false, rawRecovery?: unknown): Promise<ProjectSession | null> {
  const savingDraft = !session.path && session.project.id === project.id;
  const originalSessionId = session.project.id, originalSessionPath = session.path;
  const assertSession = () => {
    if (session.project.id !== originalSessionId || session.path !== originalSessionPath) throw new Error('保存期间当前工程已切换，请在当前工程中重新保存。');
  };
  let file = !saveAs && session.project.id === project.id ? session.path : null;
  let expectedRevision = file ? session.diskRevision : undefined;
  if (file && !await projectFileExists(file)) {
    await writes.run(async () => {
      assertSession();
      if (rawRecovery !== undefined && (!rawRecovery || typeof rawRecovery !== 'object' || !('project' in rawRecovery))) throw new Error('保存恢复内容需要完整的工程与界面快照。');
      const snapshot = rawRecovery as import('../core/bridge').ProjectRecoverySnapshot | undefined;
      const recovery = snapshot ?? (session.uiDraft ? recoverySnapshotFromSession(session) : { project, projectDirty: true });
      const prepared = prepareProjectRecovery(recovery.project, { uiDraft: recovery.uiDraft, projectDirty: recovery.projectDirty });
      if (prepared.project.id !== project.id) throw new Error('保存恢复内容不属于当前工程。');
      const result = await writeProjectRecoveryAtLocation(file, prepared, app.getPath('userData'), session);
      session = { ...session, project: prepared.project, uiDraft: prepared.uiDraft, recovered: true, recoveredProjectDirty: prepared.projectDirty, recoveryStamp: result.recoveryStamp };
      initialSession = Promise.resolve(session);
    });
    throw new Error('工程文件已移动或不可用，编辑内容已暂存。请点击“重新定位工程”选择新位置，再保存。');
  }
  if (!file) {
    if (testRoot) file = path.join(testRoot, project.id, PROJECT_FILENAME);
    else {
      const safeName = projectFolderName(project.name);
      const defaultDir = path.join(app.getPath('documents'), 'Visual Novel Studio', safeName);
      await fs.mkdir(defaultDir, { recursive: true });
      const choice = await dialog.showSaveDialog(extensionWindow.actionDialogOwner(), { title: '保存作品', defaultPath: path.join(defaultDir, PROJECT_FILENAME), filters: [{ name: '叙事工坊项目', extensions: ['json'] }] });
      if (choice.canceled || !choice.filePath) return null;
      file = choice.filePath;
    }
    expectedRevision = null;
  }
  const sourceDir = projectDirectory(project);
  for (;;) {
    assertSession();
    const actual = await readProjectDiskRevision(file);
    if (!sameProjectDiskRevision(expectedRevision, actual)) {
      const disk = await inspectProjectDisk(file);
      const choice = await dialog.showMessageBox(extensionWindow.actionDialogOwner(), {
        type: 'warning', title: '工程文件已被外部修改', message: '磁盘上的工程已变化，尚未覆盖。',
        detail: `${file}\n\n${disk.projectId && disk.projectId !== project.id ? '此位置现在属于另一部作品。' : disk.error ?? '可能有另一个编辑窗口或程序修改了此文件。'}\n可以先比较内容，另存一份，或明确覆盖本次核对的磁盘版本。`,
        buttons: ['比较内容', '另存一份', '覆盖磁盘内容', '取消'], defaultId: 3, cancelId: 3, noLink: true,
      });
      assertSession();
      if (choice.response === 0) {
        await dialog.showMessageBox(extensionWindow.actionDialogOwner(), { type: 'info', title: '比较工程内容', message: '编辑内容与磁盘版本', detail: projectComparison(project, disk.value), buttons: ['返回选择'], noLink: true });
        continue;
      }
      if (choice.response === 1) return chooseSave(project, true, rawRecovery);
      if (choice.response !== 2) return null;
      expectedRevision = disk.revision;
    }
    try {
      await writes.run(async () => {
        assertSession();
        const previousSession = session;
        session = sourceDir ? await saveProject(file!, project, sourceDir, async () => assertSession(), expectedRevision, file === session.path ? session.recoveryStamp : undefined) : await saveNewProject(file!, project, expectedRevision);
        if (file === previousSession.path && !session.compatibilityNotice) {
          try { await discardOwnedFallbackRecovery(file!, app.getPath('userData'), previousSession); }
          catch { session.compatibilityNotice = '工程已保存，但本机的私有恢复副本未能清理。恢复内容已保留。'; }
        }
        if (savingDraft && !session.compatibilityNotice) {
          try { await discardProjectRecovery(null, app.getPath('userData'), previousSession); }
          catch { session.compatibilityNotice = '工程已保存，但未保存工程的恢复副本未能清理。恢复内容已保留。'; }
        }
        session.template = templates.identify(session.path);
        initialSession = Promise.resolve(session);
      });
      break;
    } catch (error) {
      if (!(error instanceof ProjectSaveConflictError)) throw error;
    }
  }
  await remember();
  return session;
}

async function loadInitial(): Promise<ProjectSession> {
  const requested = !app.isPackaged && process.env.VNS_PROJECT_PATH;
  if (requested) { session = await loadProject(requested); return session; }
  try {
    const recovered = await loadProject(draftPath());
    session = { ...recovered, path: null, recovered: true };
    return session;
  } catch (error) { checkProjectFormatError(error); /* No recoverable unsaved work. */ }
  const prefs = await fs.readFile(prefsPath(), 'utf8').then(JSON.parse).catch(() => ({}));
  if (prefs.path) {
    try { if (await projectFileExists(prefs.path)) { session = await loadProject(prefs.path); return session; } } catch (error) { checkProjectFormatError(error); /* Reopen from its new location or explicitly recover it. */ }
  }
  const legacyStarter = !app.isPackaged && process.env.VNS_STARTER_PROJECT_PATH;
  if (legacyStarter) {
    try { session = await loadProject(path.resolve(legacyStarter)); return session; }
    catch (error) { checkProjectFormatError(error); }
  }
  session = { project: createProject(), path: null, recovered: false };
  return session;
}

function emit(message: string, kind: 'log' | 'exit' = 'log', code?: number) {
  if (window && !window.isDestroyed()) window.webContents.send('studio:runtime', { kind, message, code });
}
function emitEvent(event: RuntimeEvent) { if (window && !window.isDestroyed()) window.webContents.send('studio:runtime', event); }
function assertExtensionRequest(event: IpcMainInvokeEvent) {
  extensionWindow.dialogOwner(event);
  if (closeRequested || finalizingClose) throw new Error('主编辑器正在关闭，请完成或取消关闭后再操作扩展。');
}
function assertEditorExtensionRequest(event: IpcMainInvokeEvent) {
  if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('请通过主编辑器核对并执行扩展操作。');
  assertExtensionRequest(event);
}

function registerHandlers() {
  ipcMain.handle('studio:editor-plugins-list', event => {
    assertExtensionRequest(event);
    return writes.run(async () => { await extensionLocations.assertAvailable(); return editorPlugins.list(); });
  });
  ipcMain.handle('studio:editor-plugins-import', async event => {
    assertEditorExtensionRequest(event);
    const choice = await dialog.showOpenDialog(extensionWindow.actionDialogOwner(), { title: `选择 ${editorPluginManifestFile}`, filters: [{ name: '编辑器工具清单', extensions: ['json'] }], properties: ['openFile'] });
    if (choice.canceled || !choice.filePaths[0]) return null;
    if (path.basename(choice.filePaths[0]) !== editorPluginManifestFile) throw new Error(`请选择 ${editorPluginManifestFile}。`);
    return writes.run(() => extensionLocations.withLibraryWrite(async () => { assertEditorExtensionRequest(event); return editorPlugins.importSource(path.dirname(choice.filePaths[0])); }));
  });
  ipcMain.handle('studio:editor-plugins-create', async event => {
    assertEditorExtensionRequest(event);
    const choice = await dialog.showOpenDialog(extensionWindow.actionDialogOwner(), { title: '新建编辑器工具源码，选择父文件夹', properties: ['openDirectory', 'createDirectory'] });
    if (choice.canceled || !choice.filePaths[0]) return null;
    return writes.run(async () => { assertEditorExtensionRequest(event); return editorPlugins.createSource(choice.filePaths[0]); });
  });
  ipcMain.handle('studio:editor-plugins-publish', async event => {
    assertEditorExtensionRequest(event);
    const choice = await dialog.showOpenDialog(extensionWindow.actionDialogOwner(), { title: '从源码制作本地工具版本，选择 editor-plugin.vns.json', filters: [{ name: '编辑器工具清单', extensions: ['json'] }], properties: ['openFile'] });
    if (choice.canceled || !choice.filePaths[0]) return null;
    if (path.basename(choice.filePaths[0]) !== editorPluginManifestFile) throw new Error(`请选择 ${editorPluginManifestFile}。`);
    return writes.run(() => extensionLocations.withLibraryWrite(async () => { assertEditorExtensionRequest(event); return editorPlugins.publishSource(path.dirname(choice.filePaths[0])); }));
  });
  ipcMain.handle('studio:editor-plugins-enable', async (event, rawManifest: unknown, fingerprint: unknown, enabled: unknown) => {
    assertEditorExtensionRequest(event);
    const manifest = editorPluginManifestSchema.parse(rawManifest);
    if (typeof enabled !== 'boolean' || typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error('编辑器工具启用请求无效。');
    if (enabled) {
      const verified = await writes.run(async () => { await extensionLocations.assertAvailable(); return editorPlugins.loadVerified(manifest, fingerprint, false); });
      const answer = await dialog.showMessageBox(extensionWindow.actionDialogOwner(), { type: 'warning', title: '信任并启用编辑器工具', message: `${manifest.name} · ${manifest.version}`,
        detail: `作者：${manifest.author}\n内容指纹：${verified.fingerprint}\n\n该工具是本机 JavaScript 代码，以当前账户权限运行，能够访问文件和网络。独立进程仅隔离崩溃，不是安全沙箱。作品接口返回的修改会先预览，但无法限制代码对系统的直接访问。请只启用可信来源。文件内容变化后必须重新核对。`,
        buttons: ['信任并启用', '取消'], defaultId: 1, cancelId: 1, noLink: true });
      if (answer.response !== 0) {
        const info = (await editorPlugins.list()).find(item => item.fingerprint === fingerprint);
        if (!info) throw new Error('工具文件已变化，请刷新列表。');
        return info;
      }
    }
    await editorPluginService.cancel();
    return writes.run(async () => { assertEditorExtensionRequest(event); await extensionLocations.assertAvailable(); return editorPlugins.setEnabled(manifest, fingerprint, enabled); });
  });
  ipcMain.handle('studio:editor-plugins-run', async (event, manifest: unknown, fingerprint: unknown, commandId: unknown, values: unknown, identity: unknown, requestId: unknown) => {
    assertEditorExtensionRequest(event);
    if (typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint) || typeof commandId !== 'string' || commandId.length > 120) throw new Error('编辑器工具运行请求无效。');
    const context = extensionWindow.currentContext();
    if (!context || context.canSave || !session.path || session.locationMissing || session.template || session.uiDraft || session.recovered && session.recoveredProjectDirty !== false || context.project.id !== session.project.id || !sameProjectValue(context.project, session.project)) throw new Error('请先保存当前普通作品，再运行编辑器工具。');
    extensionWindow.claimEditorPluginRun(requestId);
    return editorPluginService.run(manifest, fingerprint, commandId, values, identity);
  });
  ipcMain.handle('studio:editor-plugins-take', async (event, token: unknown, identity: unknown) => {
    assertEditorExtensionRequest(event);
    if (typeof token !== 'string' || !token || token.length > 200) throw new Error('工具预览标识无效，请重新运行。');
    const context = extensionWindow.currentContext();
    if (!context || context.canSave || !session.path || session.locationMissing || session.template || session.uiDraft || session.recovered && session.recoveredProjectDirty !== false || context.project.id !== session.project.id || !sameProjectValue(context.project, session.project)) throw new Error('请先保存作品与界面草稿，再重新运行编辑器工具。');
    const prepared = await editorPluginService.take(token, identity);
    assertEditorExtensionRequest(event);
    if (prepared.project.id !== session.project.id) throw new Error('作品已切换，请重新运行工具。');
    return prepared;
  });
  ipcMain.handle('studio:editor-plugins-cancel', (event, rawCancelKey: unknown) => {
    assertExtensionRequest(event);
    if (extensionWindow.cancelEditorPluginRun(event, editorPluginCancelKeySchema.parse(rawCancelKey))) return editorPluginService.cancel();
  });
  ipcMain.handle('studio:runtime-extensions-list', event => { assertExtensionRequest(event); return writes.run(async () => { await extensionLocations.assertAvailable(); return runtimeExtensions.list(session.project, session.path ? path.dirname(session.path) : undefined); }); });
  ipcMain.handle('studio:runtime-extensions-add-source', async event => {
    assertEditorExtensionRequest(event);
    const choice = await dialog.showOpenDialog(extensionWindow.actionDialogOwner(), { title: '添加本机高级代码扩展', filters: [{ name: '高级代码扩展清单', extensions: ['json'] }], properties: ['openFile'] });
    if (choice.canceled || !choice.filePaths[0]) return null;
    return writes.run(() => extensionLocations.withLibraryWrite(async () => { assertEditorExtensionRequest(event); return runtimeExtensions.add(choice.filePaths[0]); }));
  });
  ipcMain.handle('studio:runtime-extensions-create', async event => {
    assertEditorExtensionRequest(event);
    const choice = await dialog.showOpenDialog(extensionWindow.actionDialogOwner(), { title: '新建高级代码包源，选择父文件夹', properties: ['openDirectory', 'createDirectory'] });
    if (choice.canceled || !choice.filePaths[0]) return null;
    return writes.run(async () => { assertEditorExtensionRequest(event); return createRuntimeExtensionSource(choice.filePaths[0]); });
  });
  ipcMain.handle('studio:runtime-extensions-publish', async event => {
    assertEditorExtensionRequest(event);
    const source = await dialog.showOpenDialog(extensionWindow.actionDialogOwner(), { title: `选择包源 ${runtimeExtensionManifestFile}`, filters: [{ name: '高级代码扩展清单', extensions: ['json'] }], properties: ['openFile'] });
    if (source.canceled || !source.filePaths[0]) return null;
    if (path.basename(source.filePaths[0]) !== runtimeExtensionManifestFile) throw new Error(`请选择 ${runtimeExtensionManifestFile}。`);
    assertEditorExtensionRequest(event);
    const target = await dialog.showOpenDialog(extensionWindow.actionDialogOwner(), { title: '选择制作版本的保存位置', properties: ['openDirectory', 'createDirectory'] });
    if (target.canceled || !target.filePaths[0]) return null;
    return writes.run(() => extensionLocations.withLibraryWrite(async () => {
      assertEditorExtensionRequest(event);
      const directory = await publishRuntimeExtensionSource(path.dirname(source.filePaths[0]), target.filePaths[0]);
      return runtimeExtensions.add(path.join(directory, runtimeExtensionManifestFile));
    }));
  });
  ipcMain.handle('studio:runtime-extensions-trust', async (event, rawManifest: unknown, trusted: unknown) => {
    assertEditorExtensionRequest(event);
    const manifest = runtimeExtensionManifestSchema.parse(rawManifest);
    if (typeof trusted !== 'boolean') throw new Error('高级代码信任操作无效。');
    if (trusted) {
      const before = await writes.run(() => runtimeExtensions.snapshot(manifest, session.path ? path.dirname(session.path) : undefined));
      const answer = await dialog.showMessageBox(extensionWindow.actionDialogOwner(), { type: 'warning', title: '信任此版本的高级代码', message: `${manifest.name} · ${manifest.version}`,
        detail: `作者：${manifest.author}\n内容指纹：${before.fingerprint}\n\n此扩展会在 Windows 真实试玩和导出游戏中运行 Python / 原生代码，可以使用运行游戏的账户权限。普通组件的脚本沙盒不适用于这种扩展。仅在确认来源可信时继续。换版或改动文件需要重新核对。`,
        buttons: ['信任此版本', '取消'], defaultId: 1, cancelId: 1, noLink: true });
      if (answer.response !== 0) return runtimeExtensions.info(before);
    }
    return writes.run(async () => { assertEditorExtensionRequest(event); if (!trusted) await previewController.stop(); return runtimeExtensions.setTrust(manifest, trusted, session.path ? path.dirname(session.path) : undefined); });
  });
  ipcMain.handle('studio:extensions-location', () => writes.run(() => extensionLocations.info()));
  ipcMain.handle('studio:extensions-choose-location', async event => {
    const choice = await dialog.showOpenDialog(extensionWindow.dialogOwner(event), { title: '选择包库所在文件夹，将在其中新建 vns-packages', defaultPath: path.dirname(extensions.root), properties: ['openDirectory', 'createDirectory'] });
    if (choice.canceled || !choice.filePaths[0]) return null;
    return writes.run(() => { assertExtensionRequest(event); return extensionLocations.preview(path.join(choice.filePaths[0], 'vns-packages'), session.path ? [path.dirname(session.path)] : []); });
  });
  ipcMain.handle('studio:extensions-move-library', (event, token: unknown) => {
    assertExtensionRequest(event);
    if (typeof token !== 'string' || !token || token.length > 200) throw new Error('包库位置预览无效，请重新选择新位置。');
    return writes.run(async () => {
      assertExtensionRequest(event);
      const moved = await extensionLocations.apply(token);
      extensions = extensionLocations.library;
      return moved;
    });
  });
  ipcMain.handle('studio:extensions-storage', async (_event, rawProject: unknown, packageId?: unknown) => {
    const project = parseProject(rawProject).project, root = projectDirectory(project);
    if (!root) throw new Error('请先保存作品，再检查扩展文件。');
    if (packageId !== undefined && typeof packageId !== 'string') throw new Error('扩展编号无效。');
    return writes.run(async () => {
      const location = await extensionLocations.info();
      const installed = project.extensions?.installed.find(item => item.id === packageId);
      const directory = installed?.development ? path.join(extensionMounts.snapshotRoot, installed.development.fingerprint) : installed ? await extensions.getDirectory(installed.id, installed.version).catch(() => extensions.root) : extensions.root;
      const result = await inspectExtensionStorage(project, root, directory, packageId);
      result.problems.unshift(...location.problems.map(problem => `共享包目录检查：${problem}`));
      return result;
    });
  });
  ipcMain.handle('studio:extensions-directory', async (event, packageId?: unknown, version?: unknown) => {
    if (packageId !== undefined && typeof packageId !== 'string' || version !== undefined && typeof version !== 'string') throw new Error('扩展编号或版本无效。');
    const answer = await dialog.showMessageBox(extensionWindow.dialogOwner(event), {
      type: 'warning', title: '共享扩展目录', message: '此目录里的包可能被多个作品共用。',
      detail: '查看文件不会改变扩展。直接移动、删除或修改原文件，可能导致引用失效、更新或校验失败。自定义页面、蓝图请在作品里编辑；修改发行包请使用独立开发副本并制作新版本。',
      buttons: ['打开目录', '取消'], defaultId: 1, cancelId: 1, noLink: true,
    });
    if (answer.response !== 0) return false;
    return writes.run(() => extensionLocations.withLibraryWrite(async () => {
      assertExtensionRequest(event);
      const installed = session.project.extensions?.installed.find(item => item.id === packageId && item.version === version);
      const directory = installed?.development ? await extensionMounts.snapshotDirectory(installed.development.fingerprint) : packageId && version ? await extensions.getDirectory(packageId, version) : extensions.root;
      await fs.mkdir(directory, { recursive: true });
      const error = await shell.openPath(directory);
      if (error) throw new Error(error);
      return true;
    }));
  });
  ipcMain.handle('studio:extensions-list', () => writes.run(async () => { await extensionLocations.assertAvailable(); return extensions.list(); }));
  ipcMain.handle('studio:extensions-source', (_event, id: unknown, version: unknown) => {
    if (typeof id !== 'string' || typeof version !== 'string') throw new Error('扩展编号无效，请重新选择扩展。');
    return writes.run(async () => { await extensionLocations.assertAvailable(); return extensions.source(id, version); });
  });
  ipcMain.handle('studio:extensions-development', async (event, rawManifest: unknown) => {
    const manifest = parseExtensionManifest(rawManifest);
    const choice = await dialog.showOpenDialog(extensionWindow.dialogOwner(event), { title: `选择开发副本的保存位置，将新建 ${manifest.id}-${manifest.version}-dev`, properties: ['openDirectory', 'createDirectory'] });
    if (choice.canceled || !choice.filePaths[0]) return null;
    return writes.run(() => extensionLocations.withLibraryWrite(() => { assertExtensionRequest(event); return createExtensionDevelopmentCopy(extensions, manifest, choice.filePaths[0], session.path ? [path.dirname(session.path)] : []); }));
  });
  ipcMain.handle('studio:extensions-development-settings', (event, rawProject: unknown) => {
    assertExtensionRequest(event);
    const project = parseProject(rawProject).project;
    return writes.run(async () => {
      assertExtensionRequest(event);
      if (!session.path) return null;
      if (session.project.id !== project.id) throw new Error('当前作品已切换，请重新打开制作扩展。');
      return readExtensionDevelopmentSettings(session.path);
    });
  });
  ipcMain.handle('studio:extensions-save-development-settings', (event, rawProject: unknown, rawSelection: unknown, rawMetadata: unknown) => {
    assertEditorExtensionRequest(event);
    const project = parseProject(rawProject).project, selection = extensionSelectionSchema.parse(rawSelection), metadata = extensionMetadataSchema.parse(rawMetadata);
    return writes.run(async () => {
      assertEditorExtensionRequest(event);
      const expectedPath = session.path;
      if (!expectedPath || session.template || session.locationMissing || session.uiDraft || session.recovered && session.recoveredProjectDirty !== false || !sameProjectValue(session.project, project)) throw new Error('请先保存当前普通作品，再保存开发配置。');
      const bytes = await fs.readFile(expectedPath), disk = await loadProject(expectedPath);
      if (disk.uiDraft || disk.recovered && disk.recoveredProjectDirty !== false || !sameProjectValue(disk.project, project) || !(await fs.readFile(expectedPath)).equals(bytes)) throw new Error('磁盘作品已变化，请重新保存作品后再保存开发配置。');
      assertEditorExtensionRequest(event);
      if (session.path !== expectedPath || !sameProjectValue(session.project, project)) throw new Error('当前作品已变化，请重新保存开发配置。');
      return saveExtensionDevelopmentSettings(expectedPath, project, selection, metadata);
    });
  });
  ipcMain.handle('studio:extensions-mount-status', (event, rawProject: unknown, packageId: unknown) => {
    assertExtensionRequest(event);
    const project = parseProject(rawProject).project;
    if (typeof packageId !== 'string' || !packageId) throw new Error('扩展编号无效。');
    return writes.run(() => {
      assertExtensionRequest(event);
      if (!session.path || session.project.id !== project.id) throw new Error('请先保存当前作品。');
      return extensionMounts.status(session.path, project, packageId);
    });
  });
  ipcMain.handle('studio:extensions-mount-preview', async (event, rawProject: unknown, packageId: unknown, mode: unknown) => {
    assertExtensionRequest(event);
    const project = parseProject(rawProject).project, expectedPath = session.path;
    if (typeof packageId !== 'string' || !packageId || !['choose', 'refresh', 'release'].includes(String(mode))) throw new Error('开发包预览请求无效。');
    const assertCurrent = () => {
      assertExtensionRequest(event);
      if (!expectedPath || session.path !== expectedPath || session.template || session.locationMissing || session.uiDraft || session.recovered && session.recoveredProjectDirty !== false || !sameProjectValue(project, session.project)) throw new Error('请先保存作品并重新打开开发包预览。');
    };
    assertCurrent();
    let chosen: string | undefined;
    if (mode === 'choose') {
      const choice = await dialog.showOpenDialog(extensionWindow.dialogOwner(event), { title: '选择已保存开发配置的 project.vns.json', properties: ['openFile'], filters: [{ name: '开发工程', extensions: ['json'] }] });
      if (choice.canceled || !choice.filePaths[0]) return null;
      chosen = choice.filePaths[0];
    }
    return writes.run(async () => {
      assertCurrent();
      await extensionLocations.assertAvailable();
      return extensionMounts.preview(expectedPath!, project, packageId, extensions, mode === 'release' ? 'release' : 'development', chosen);
    });
  });
  ipcMain.handle('studio:extensions-export', async (event, rawProject: unknown, rawSelection: unknown, rawMetadata: unknown) => {
    assertEditorExtensionRequest(event);
    const snapshot = parseProject(rawProject).project;
    const selection = extensionSelectionSchema.parse(rawSelection);
    const metadata = extensionMetadataSchema.parse(rawMetadata);
    return writes.run(async () => {
      assertEditorExtensionRequest(event);
      const expectedPath = session.path;
      if (!expectedPath || session.project.id !== snapshot.id || !sameProjectValue(session.project, snapshot)) throw new Error('请先保存当前作品，再制作扩展。');
      if (session.locationMissing || session.template || session.uiDraft || session.recovered && session.recoveredProjectDirty !== false) throw new Error('请先保存并确认当前作品位置及恢复内容，再制作扩展。');
      if (!await projectFileExists(expectedPath)) throw new Error('作品文件已移动或不可用，请重新定位后再制作扩展。');
      const originalBytes = await fs.readFile(expectedPath);
      const disk = await loadProject(expectedPath);
      if (disk.uiDraft || disk.recovered && disk.recoveredProjectDirty !== false || disk.project.id !== snapshot.id || !sameProjectValue(disk.project, snapshot) || !(await fs.readFile(expectedPath)).equals(originalBytes)) {
        throw new Error('磁盘作品与当前编辑内容不一致，请保存作品后重新制作扩展。');
      }
      const choice = await dialog.showOpenDialog(extensionWindow.actionDialogOwner(), { title: '选择扩展保存位置', properties: ['openDirectory'] });
      if (choice.canceled || !choice.filePaths[0]) return null;
      assertEditorExtensionRequest(event);
      if (session.path !== expectedPath || session.project.id !== snapshot.id || !sameProjectValue(session.project, snapshot) || !(await fs.readFile(expectedPath)).equals(originalBytes)) {
        throw new Error('选择保存位置期间作品发生变化，请保存并重新制作扩展。');
      }
      const directory = await exportExtension(snapshot, path.dirname(expectedPath), choice.filePaths[0], selection, metadata);
      return path.basename(directory);
    });
  });
  ipcMain.handle('studio:extensions-add-source', async event => {
    const choice = await dialog.showOpenDialog(extensionWindow.dialogOwner(event), { title: '选择扩展清单', properties: ['openFile'], filters: [{ name: '扩展清单', extensions: ['json'] }] });
    if (choice.canceled || !choice.filePaths[0]) return null;
    return writes.run(() => extensionLocations.withLibraryWrite(async () => {
      assertExtensionRequest(event);
      const manifest = await extensions.add(choice.filePaths[0]);
      await extensions.enableSharedMedia();
      return manifest;
    }));
  });
  ipcMain.handle('studio:extensions-prepare', (event, rawProject: unknown, rawCommand: unknown, expectedPath: unknown, rawManifest?: unknown) => {
    assertEditorExtensionRequest(event);
    const snapshot = parseProject(rawProject).project;
    const command = extensionCommandSchema.parse(rawCommand);
    const manifest = rawManifest === undefined ? undefined : parseExtensionManifest(rawManifest);
    if (expectedPath !== null && (typeof expectedPath !== 'string' || !path.isAbsolute(expectedPath))) throw new Error('工程身份无效，请重新核对扩展。');
    const assertCurrent = () => {
      assertEditorExtensionRequest(event);
      if (session.path !== expectedPath || session.project.id !== snapshot.id) throw new Error('当前工程已切换，请重新核对扩展。');
      if (session.template || session.locationMissing) throw new Error('请从普通作品添加扩展，并确认已有工程位置可用。');
    };
    return writes.run(async () => {
      assertCurrent();
      const result = await prepareExtensionDraft(snapshot, command, extensions, manifest, typeof expectedPath === 'string' ? path.dirname(expectedPath) : undefined, () => extensionLocations.assertAvailable());
      assertCurrent();
      return result;
    });
  });
  ipcMain.handle('studio:extensions-apply', (event, rawProject: unknown, rawCommand: unknown, expectedPath: unknown, rawManifest?: unknown, rawMount?: unknown) => {
    assertEditorExtensionRequest(event);
    const snapshot = parseProject(rawProject).project;
    const command = extensionCommandSchema.parse(rawCommand);
    const manifest = rawManifest === undefined ? undefined : parseExtensionManifest(rawManifest);
    const mount = rawMount === undefined ? undefined : extensionMountRequestSchema.parse(rawMount);
    if (mount && (command.kind !== 'install' || command.packageId !== mount.packageId)) throw new Error('开发包预览与所选操作不一致。');
    if (typeof expectedPath !== 'string' || !path.isAbsolute(expectedPath)) throw new Error('工程路径无效，请重新打开扩展影响预览。');
    const apply = async () => {
      const sameFile = (left: string | null, right: string) => !!left && path.normalize(left).toLowerCase() === path.normalize(right).toLowerCase();
      const assertSession = () => {
        assertEditorExtensionRequest(event);
        if (!sameFile(session.path, expectedPath) || session.project.id !== snapshot.id || !sameProjectValue(session.project, snapshot)) throw new Error('当前工程或预览内容已变化，请关闭扩展并重新核对。');
        if (session.locationMissing || session.template) throw new Error('请先确认工程位置有效，并从普通作品管理扩展。');
        if (session.uiDraft || session.recovered && session.recoveredProjectDirty !== false) throw new Error('工程仍有未确认的恢复内容，请先保存工程后再管理扩展。');
      };
      assertSession();
      if (!await projectFileExists(expectedPath)) throw new Error('工程文件已移动或不可用，请重新定位工程后再管理扩展。');
      const originalBytes = await fs.readFile(expectedPath);
      const disk = await loadProject(expectedPath);
      if (disk.uiDraft || disk.recovered && disk.recoveredProjectDirty !== false) throw new Error('磁盘工程仍有未确认的恢复内容，请先保存工程后再管理扩展。');
      if (disk.project.id !== snapshot.id || !sameProjectValue(disk.project, snapshot)) throw new Error('磁盘工程与影响预览不一致，请重新打开扩展并核对。');
      if (!(await fs.readFile(expectedPath)).equals(originalBytes)) throw new Error('工程文件在读取时已变化，请重新打开扩展并核对。');

      if (manifest) await extensionLocations.assertAvailable();
      const prepared = mount && await extensionMounts.prepare(expectedPath, snapshot, mount, extensions);
      const source = prepared ? prepared.source : manifest && await extensions.source(manifest.id, manifest.version);
      if (source && !sameProjectValue(source.manifest, manifest)) throw new Error('扩展来源或版本已变化，请刷新影响预览。');
      const plan = planExtension(snapshot, command, source, prepared ? prepared.development : undefined);
      if (prepared && plan.canApply && !plan.changed) {
        assertSession();
        await prepared.assertCurrent();
        await verifyProjectExtensionMedia(path.dirname(expectedPath), [...snapshot.assets.flatMap(assetFiles), ...(snapshot.extensions?.installed.flatMap(item => item.resources.flatMap(resource => resource.kind === 'asset' ? assetFiles(resource.baseline) : [])) ?? [])]);
        if (!(await fs.readFile(expectedPath)).equals(originalBytes)) throw new Error('作品文件在确认前已变化，请重新预览。');
        let notice = '开发源关联已更新，作品内容和历史保持不变。';
        await prepared.finish(true).catch(error => { notice = errorMessage(error); });
        return { ...session, compatibilityNotice: notice };
      }
      if (!plan.canApply || !plan.changed || !plan.candidate) throw new Error(plan.problems.join('\n') || '此扩展操作当前不可应用，请重新核对影响预览。');
      const candidate = parseProject(plan.candidate).project;
      const root = path.dirname(expectedPath);
      const mediaPaths = [...new Set([...candidate.assets.flatMap(assetFiles), ...(candidate.extensions?.installed.flatMap(item => item.resources.flatMap(resource => resource.kind === 'asset' ? assetFiles(resource.baseline) : [])) ?? [])].filter(isExtensionMediaPath))];
      if (manifest && !prepared?.development.fingerprint) await extensions.prepareShared(manifest, new Set(mediaPaths));
      await verifyProjectExtensionMedia(root, mediaPaths);
      if (mediaPaths.some(relative => isResolvedSharedMedia(root, relative))) requireProjectFormat(candidate, 10);

      assertSession();
      const latest = await loadProject(expectedPath);
      if (latest.uiDraft || latest.recovered && latest.recoveredProjectDirty !== false || !sameProjectValue(latest.project, snapshot) || !(await fs.readFile(expectedPath)).equals(originalBytes)) {
        throw new Error('准备扩展期间工程或恢复内容已变化；扩展素材可能已备齐，请重新打开扩展并核对。');
      }
      const saved = await saveProject(expectedPath, candidate, root, async () => {
        assertSession();
        if (prepared) await prepared.assertCurrent();
        const current = await loadProject(expectedPath);
        if (current.uiDraft || current.recovered && current.recoveredProjectDirty !== false || !sameProjectValue(current.project, snapshot) || !(await fs.readFile(expectedPath)).equals(originalBytes)) {
          throw new Error('写入前工程或恢复内容已变化；原工程保持不变，请重新打开扩展并核对。');
        }
        await verifyProjectExtensionMedia(root, mediaPaths);
      });
      saved.template = templates.identify(saved.path);
      session = saved;
      if (prepared) await prepared.finish().catch(error => { session.compatibilityNotice = errorMessage(error); });
      initialSession = Promise.resolve(session);
      await remember().catch(() => undefined);
      return session;
    };
    return writes.run(() => mount ? extensionLocations.withLibraryWrite(apply) : apply());
  });
  ipcMain.handle('studio:extensions-repair-media', (event, rawProject: unknown, rawPackageId: unknown) => {
    assertEditorExtensionRequest(event);
    const snapshot = parseProject(rawProject).project;
    if (typeof rawPackageId !== 'string' || !rawPackageId) throw new Error('扩展编号无效，请重新打开扩展管理。');
    return writes.run(async () => {
      const assertSession = () => {
        assertEditorExtensionRequest(event);
        if (!session.path || session.project.id !== snapshot.id || !sameProjectValue(session.project, snapshot)) throw new Error('当前工程或页面预览已变化，请关闭扩展并重新打开。');
        if (session.locationMissing || session.template) throw new Error('请先确认工程位置有效，并从普通作品管理扩展。');
        if (session.uiDraft || session.recovered && session.recoveredProjectDirty !== false) throw new Error('工程仍有未确认的恢复内容，请先保存工程后再补齐素材。');
      };
      assertSession();
      const file = session.path!;
      if (!await projectFileExists(file)) throw new Error('工程文件已移动或不可用，请重新定位工程后再补齐素材。');
      const originalBytes = await fs.readFile(file);
      const disk = await loadProject(file);
      if (disk.uiDraft || disk.recovered && disk.recoveredProjectDirty !== false) throw new Error('磁盘工程仍有未确认的恢复内容，请先保存工程后再补齐素材。');
      if (disk.project.id !== snapshot.id || !sameProjectValue(disk.project, snapshot) || !(await fs.readFile(file)).equals(originalBytes)) throw new Error('磁盘工程与当前页面不一致，请重新打开扩展管理。');

      const installed = snapshot.extensions?.installed.find(item => item.id === rawPackageId);
      if (!installed) throw new Error('当前项目已不再使用此扩展，请重新打开扩展管理。');
      if (!installed.resources.some(resource => resource.kind === 'asset')) throw new Error('此扩展没有随附的素材文件。');
      await extensionLocations.assertAvailable();
      const result = installed.development ? await (async () => {
        const ownedIds = new Set(installed.resources.filter(item => item.kind === 'asset').map(item => item.projectId));
        const files = new Set([...installed.resources.flatMap(item => item.kind === 'asset' ? assetFiles(item.baseline) : []), ...snapshot.assets.filter(item => ownedIds.has(item.id)).flatMap(assetFiles)].filter(isExtensionMediaPath));
        await verifyProjectExtensionMedia(path.dirname(file), files);
        return { restored: 0, present: files.size, versions: [...new Set(installed.resources.map(item => item.baselineVersion))] };
      })() : await extensions.repairInstalledMedia(installed, path.dirname(file));
      assertSession();
      const latest = await loadProject(file);
      if (latest.uiDraft || latest.recovered && latest.recoveredProjectDirty !== false || !sameProjectValue(latest.project, snapshot) || !(await fs.readFile(file)).equals(originalBytes)) {
        throw new Error('补齐期间工程或恢复内容已变化；已补齐的文件不会改变工程数据，请重新打开扩展管理。');
      }
      return result;
    });
  });
  ipcMain.handle('studio:project-hub', async () => {
    const explicitProject = !app.isPackaged && process.env.VNS_PROJECT_PATH;
    const bypass = !app.isPackaged && process.env.VNS_SKIP_PROJECT_HUB === '1';
    if (explicitProject || bypass) await (initialSession ??= loadInitial());
    let recovery: { name: string; savedAt: number } | undefined;
    try { const raw = JSON.parse(await fs.readFile(draftPath() + '.autosave', 'utf8')); if (typeof raw.project?.name === 'string') recovery = { name: raw.project.name, savedAt: Number(raw.savedAt) || 0 }; } catch { /* No unsaved draft. */ }
    return { recent: (await recentProjects.list()).filter(item => !templates.identify(item.path)), templates: await templates.list(), recovery, defaultDirectory: path.join(app.getPath('documents'), 'Visual Novel Studio'), ...((explicitProject || bypass) ? { direct: session } : {}) };
  });
  ipcMain.handle('studio:template-create', (_event, name, source = 'blank') => writes.run(async () => {
    const next = await templates.create(name, source);
    previewController.stop(); session = next; initialSession = Promise.resolve(session); return session;
  }));
  ipcMain.handle('studio:template-edit', (_event, id) => writes.run(async () => {
    const next = await templates.open(id);
    previewController.stop(); session = next; initialSession = Promise.resolve(session); return session;
  }));
  ipcMain.handle('studio:template-upgrade-preview', (_event, id) => writes.run(() => templates.previewUpgrade(id)));
  ipcMain.handle('studio:template-upgrade', (_event, id, revision) => writes.run(async () => {
    const next = await templates.upgrade(id, revision);
    previewController.stop(); session = next; initialSession = Promise.resolve(session); return session;
  }));
  ipcMain.handle('studio:project-hub-open', async (_event, file: unknown) => {
    if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('请选择有效的工程文件。');
    if (!await projectFileExists(file)) throw new Error('工程文件已移动或不可用，请重新定位工程；恢复内容可单独打开。');
    return writes.run(async () => { const next = await loadProject(file); previewController.stop(); session = next; initialSession = Promise.resolve(session); await remember(); return session; });
  });
  ipcMain.handle('studio:project-location', async () => {
    const file = session.path;
    return { path: file, missing: !!file && !await projectFileExists(file) };
  });
  ipcMain.handle('studio:project-recover', (_event, file: string, requestedId?: unknown) => writes.run(async () => {
    if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('工程路径无效。');
    const expectedId = await recoveryProjectIdentity(file, requestedId);
    const next = await recoverProjectAtLocation(file, app.getPath('userData'), compatibilitySources, expectedId);
    previewController.stop(); session = next; initialSession = Promise.resolve(session); return session;
  }));
  ipcMain.handle('studio:project-relocate', async (_event, file: string, current?: unknown, requestedId?: unknown) => {
    if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('工程路径无效。');
    if (current !== undefined && (!current || typeof current !== 'object' || !('project' in current))) throw new Error('重新定位需要完整的工程与界面恢复快照。');
    const rawSnapshot = current as import('../core/bridge').ProjectRecoverySnapshot | undefined;
    const snapshot = rawSnapshot && prepareProjectRecovery(rawSnapshot.project, { uiDraft: rawSnapshot.uiDraft, projectDirty: rawSnapshot.projectDirty });
    if (snapshot && requestedId !== undefined && requestedId !== snapshot.project.id) throw new Error('恢复快照与选择的工程身份不同。');
    const assertSession = () => {
      if (snapshot && (session.path !== file || session.project.id !== snapshot.project.id)) throw new Error('当前工程已切换，请重新定位当前工程。');
    };
    assertSession();
    const selectedId = await recoveryProjectIdentity(file, requestedId ?? snapshot?.project.id);
    const recovered = await recoverProjectAtLocation(file, app.getPath('userData'), compatibilitySources, selectedId).catch(error => { checkProjectFormatError(error); return undefined; });
    const expectedId = selectedId ?? recovered?.project.id;
    const choice = await dialog.showOpenDialog(window, { title: '重新定位工程：选择移动后的 project.vns.json', properties: ['openFile'], filters: [{ name: '叙事工坊项目', extensions: ['json'] }] });
    if (choice.canceled || !choice.filePaths[0]) return null;
    let next = await loadRelocatedProject(choice.filePaths[0], expectedId, compatibilitySources);
    let continuing = snapshot ?? (recovered && recoverySnapshotFromSession(recovered));
    if (!snapshot && continuing && !sameRecoverySnapshot(continuing, recoverySnapshotFromSession(next))) {
      const answer = await dialog.showMessageBox(window, { type: 'question', title: '选择要继续的内容', message: '旧位置的恢复内容与新位置的工程不同。', detail: '选择这次继续编辑的版本。工程文件仅在你保存时更新。', buttons: ['使用新位置的内容', '保留旧位置的恢复内容', '取消'], defaultId: 0, cancelId: 2 });
      if (answer.response === 2) return null;
      if (answer.response === 0) continuing = undefined;
    }
    return writes.run(async () => {
      assertSession();
      if (continuing) next = await continueProjectAtLocation(next, continuing);
      else await assertProjectDiskRevision(next.path!, next.diskRevision);
      await recentProjects.remember(next.path, next.project.name, next.project.id, file);
      previewController.stop(); session = next; initialSession = Promise.resolve(session); return session;
    });
  });
  ipcMain.handle('studio:project-hub-forget', async (_event, file: unknown, requestedId?: unknown) => {
    if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('工程路径无效。');
    if (requestedId !== undefined) await recoveryProjectIdentity(file, requestedId);
    return recentProjects.forget(file, requestedId as string | undefined);
  });
  ipcMain.handle('studio:project-hub-recover', () => writes.run(async () => {
    const recovered = await loadProject(draftPath());
    session = { ...recovered, path: null, recovered: true }; initialSession = Promise.resolve(session); return session;
  }));
  ipcMain.handle('studio:project-hub-directory', async () => {
    const choice = await dialog.showOpenDialog(window, { title: '选择新工程的父文件夹', properties: ['openDirectory', 'createDirectory'] });
    return choice.canceled ? null : choice.filePaths[0] ?? null;
  });
  ipcMain.handle('studio:project-hub-create', async (_event, name: unknown, template: unknown, directory: unknown) => {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 200) throw new Error('请输入 1 到 200 字的作品名称。');
    if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new Error('请选择绝对路径的工程位置。');
    return writes.run(async () => {
      const next = await templates.createProject(name, template as import('../core/project-templates').ProjectTemplate, directory);
      previewController.stop(); session = next; initialSession = Promise.resolve(session); await remember(); return session;
    });
  });
  ipcMain.handle('studio:ai-config', () => aiService.getConfig());
  ipcMain.handle('studio:ai-config-save', async (_event, config) => {
    if (finalizingClose) throw new Error('编辑器正在关闭，请取消关闭后再保存 AI 设置。');
    const view = await trackAiSettingsWrite(aiService.saveConfig(config));
    for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send('studio:ai-config-changed', view);
    return view;
  });
  ipcMain.handle('studio:ai-config-reset', async (_event, recoveryId) => {
    if (finalizingClose) throw new Error('编辑器正在关闭，请取消关闭后再恢复 AI 设置。');
    const result = await trackAiSettingsWrite(aiService.resetConfig(recoveryId));
    for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send('studio:ai-config-changed', result.config);
    return result;
  });
  ipcMain.handle('studio:ai-conversations', (_event, projectId)=>aiConversations.list(projectId));
  ipcMain.handle('studio:ai-conversation-read', (_event, projectId,id)=>aiConversations.read(projectId,id));
  ipcMain.handle('studio:ai-conversation-save', (_event, conversation)=>aiConversations.save(conversation));
  ipcMain.handle('studio:ai-conversation-delete', (_event, projectId,id)=>aiConversations.delete(projectId,id));
  ipcMain.handle('studio:ai-conversation-export', async (event,raw)=>{
    const conversation=aiConversationSchema.parse(raw);
    const choice=await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender)??window,{title:'导出聊天记录',defaultPath:conversation.title.replace(/[<>:"/\\|?*]/g,'_')+'.md',filters:[{name:'Markdown',extensions:['md']}]});
    if(choice.canceled||!choice.filePath)return false;
    await fs.writeFile(choice.filePath,conversationMarkdown(conversation),'utf8');return true;
  });
  ipcMain.handle('studio:ai-conversation-backup', async (event,raw)=>{
    const conversation=aiConversationBackupSchema.parse(raw);
    const choice=await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender)??window,{title:'备份聊天记录和草稿',defaultPath:conversation.title.replace(/[<>:"/\\|?*]/g,'_')+'.json',filters:[{name:'完整会话 JSON',extensions:['json']} ]});
    if(choice.canceled||!choice.filePath)return false;
    await writeAiConversationBackup(choice.filePath,conversation);return true;
  });
  ipcMain.handle('studio:ai-request', (event, request) => runAiRequest(event, request?.id, async () => {
    aiService.beginUsage(request?.id);
    try {const response=await aiAuthoring.request(request);return {...response,usage:aiService.takeUsage(request.id)};}
    catch(error){aiService.takeUsage(request.id);throw error;}
  }));
  ipcMain.handle('studio:ai-attachments', (_event, paths) => inspectAiAttachments(paths));
  ipcMain.handle('studio:ai-attachments-mentioned', (_event, request) => inspectMentionedAiAttachments(request));
  ipcMain.handle('studio:ai-attachments-choose', async (event, mode) => {
    if (mode !== 'files' && mode !== 'directory') throw new Error('附件选择方式无效。');
    const parent = BrowserWindow.fromWebContents(event.sender) ?? window;
    const result = await dialog.showOpenDialog(parent, { title: mode === 'directory' ? '引用文件夹' : '添加参考文件', properties: mode === 'directory' ? ['openDirectory'] : ['openFile', 'multiSelections'] });
    return result.canceled ? [] : inspectAiAttachments(result.filePaths);
  });
  ipcMain.handle('studio:ai-test', (event, id) => runAiRequest(event, id, () => aiService.test(id)));
  ipcMain.handle('studio:ai-cancel', (_event, id) => aiRequests.cancel(id, () => aiAuthoring.cancel(id)));
  ipcMain.handle('studio:ai-models', (event, id, config) => runAiRequest(event, id, () => aiService.listModels(id, config)));
  aiWindow.registerHandlers();
  uiPreviewWindow.registerHandlers();
  contentWindow.registerHandlers();
  extensionWindow.registerHandlers();
  ipcMain.handle('studio:initial', async () => { await (initialSession ??= loadInitial()); return session; });
  ipcMain.handle('studio:new', async (_event, name: unknown, template: unknown = 'blank') => {
    previewController.stop();
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 200) throw new Error('请输入 1 到 200 字的作品名称。');
    const project = createProject(name.trim());
    if (template !== 'blank') {
      const available = await templates.list();
      if (!available.some(item => item.id === template && item.available)) throw new Error('所选工程模板不存在或不可用。');
      const defaultDir = path.join(app.getPath('documents'), 'Visual Novel Studio', projectFolderName(project.name));
      await fs.mkdir(defaultDir, { recursive: true });
      const choice = await dialog.showSaveDialog(window, { title: '从模板创建工程', defaultPath: path.join(defaultDir, PROJECT_FILENAME), filters: [{ name: '叙事工坊项目', extensions: ['json'] }] });
      if (choice.canceled || !choice.filePath) return null;
      return writes.run(async () => {
        session = await templates.createProjectFile(project.name, template as import('../core/project-templates').ProjectTemplate, choice.filePath!);
        await remember();
        return session;
      });
    }
    return writes.run(async () => {
      const result = await writeProjectRecoveryAtLocation(null, prepareProjectRecovery(project), app.getPath('userData'), {
        project, recoveryStamp: session.path ? undefined : session.recoveryStamp,
      });
      session = { project, path: null, recovered: false, recoveryStamp: result.recoveryStamp };
      initialSession = Promise.resolve(session);
      await remember();
      return session;
    });
  });
  ipcMain.handle('studio:environment', () => ({ sdkPath: sdkRoot, appVersion: app.getVersion() }));
  ipcMain.handle('studio:export-check', async (_event, input: unknown) => {
    const project = parseProject(input).project;
    return checkExportEnvironment(project, await exportEnvironment(project));
  });
  ipcMain.handle('studio:export-setup', async (_event, input: unknown, options: unknown) => {
    if (exporting) return { ok: false, error: '游戏正在导出，完成后再配置环境。' };
    const project = parseProject(input).project;
    const accepted = !!options && typeof options === 'object' && 'acceptAndroidLicense' in options && options.acceptAndroidLicense === true;
    return exportSetup.run(project, projectDirectory(project), accepted);
  });
  ipcMain.handle('studio:export-setup-cancel', () => exportSetup.cancel());
  ipcMain.handle('studio:export-setup-status', () => exportSetup.snapshot());
  ipcMain.handle('studio:export-tool', async (_event, tool: ExportTool, input: unknown) => {
    const project = parseProject(input).project;
    if (tool === 'androidHelp') { await shell.openExternal('https://www.renpy.org/doc/html/android.html'); return; }
    if (tool === 'androidLicense') { await shell.openExternal('https://developer.android.com/studio/terms'); return; }
    if (tool === 'signing') {
      const projectDir = projectDirectory(project);
      if (!projectDir) throw new Error('请先保存作品，再打开工程的签名文件夹。');
      const directory = androidSigningDirectory(project, projectDir);
      await fs.mkdir(directory, { recursive: true });
      const error = await shell.openPath(directory);
      if (error) throw new Error(error);
      return;
    }
    if (tool !== 'androidSetup') throw new Error('未知的导出工具。');
    if (exportSetup.running || exporting) throw new Error('请等待当前配置或导出完成。');
    if (!sdkRoot) throw new Error('未找到 Ren’Py 运行时。');
    // The bundled runtime has no tutorial project. Give the launcher a small
    // setup project so its Android installation page is available immediately.
    const setup = path.join(app.getPath('userData'), 'android-environment', 'setup');
    const savedir = path.join(app.getPath('userData'), 'android-environment', 'launcher-settings');
    await atomicWrite(path.join(setup, 'game/setup.rpy'), 'define config.name = "Android 环境准备"\ndefine config.version = "1.0.0"\nlabel start:\n    return\n');
    const env = await exportSetup.processEnvironment();
    const selected = await runRenpy(sdkRoot, path.join(sdkRoot, 'launcher'), ['set_project', setup], { savedir, timeoutMs: 30_000, env });
    if (selected.code !== 0) throw new Error(`Android 环境工具未能启动：${selected.log}`);
    await new Promise<void>((resolve, reject) => {
      const child = spawnRenpy(sdkRoot!, path.join(sdkRoot!, 'launcher'), ['run'], { savedir, env, onData: text => emit(text) });
      child.once('spawn', resolve); child.once('error', reject);
    });
  });
  ipcMain.on('studio:close-check-result', (event, result: { id?: string; unchanged?: boolean }) => {
    if (event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame && result?.id === closeCheck?.id) closeCheck?.finish(result.unchanged === true ? 'unchanged' : 'changed');
  });
  const confirmClosingSnapshot = () => new Promise<ClosingSnapshot>(resolve => {
    const id = randomUUID();
    const timer = setTimeout(() => finish('unavailable'), 5000);
    const finish = (result: ClosingSnapshot) => {
      if (closeCheck?.id !== id) return;
      clearTimeout(timer); closeCheck = undefined; resolve(result);
    };
    closeCheck = { id, finish };
    if (window.isDestroyed() || window.webContents.isCrashed()) finish('unavailable');
    else window.webContents.send('studio:close-check', id);
  });
  ipcMain.handle('studio:close-save', async (event, input: { project: unknown; dirty: boolean } | null, requestId: unknown) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('关闭需要从主编辑器发起。');
    if (closeFallback) await closeFallback;
    if (!closeRequest.matches(requestId)) return;
    if (closingTask) return closingTask;
    if (!closeRequested || !closeRequest.accept(requestId)) return;
    if (input === null) return cancelEditorClose();
    let resumeFallback = false;
    closingTask = (async () => {
    try {
      const closingProjectId = session.project.id;
      const project = projectDraftSchema.parse(input.project);
      if (closingProjectId !== project.id) throw new Error('当前工程已切换，请重新关闭窗口。');
      if (input.dirty) {
        const choice = await dialog.showMessageBox(window, { type: 'question', title: '保存工程', message: `是否保存对“${project.name}”的修改？`, detail: '自动恢复副本用于意外退出后的恢复；选择“不保存”将放弃本次未保存的修改。', buttons: ['保存', '不保存', '取消'], defaultId: 0, cancelId: 2, noLink: true });
        if (choice.response === 2) { await cancelEditorClose(); return; }
        finalizingClose = true;
        if (choice.response === 0 && !await chooseSave(parseProject(project).project)) { await cancelEditorClose(); return; }
      }
      finalizingClose = true;
      await aiWindow.prepareToClose();
      if (session.project.id !== closingProjectId) throw new Error('当前工程已切换，请重新关闭窗口。');
      aiWindow.assertPreparedToClose();
      await writes.run(async () => undefined);
      await Promise.all(aiSettingsWrites);
      const snapshot = await confirmClosingSnapshot();
      if (snapshot === 'unavailable') { resumeFallback = true; return; }
      if (snapshot === 'changed') throw new Error('等待关闭时工程发生了变化，修改已保留，请重新关闭窗口。');
      if (session.project.id !== closingProjectId) throw new Error('当前工程已切换，请重新关闭窗口。');
      aiWindow.assertPreparedToClose();
      extensionWindow.assertIdleForEditorClose();
      if (input.dirty) await writes.run(() => discardProjectRecovery(session.path, app.getPath('userData'), session));
      extensionWindow.assertIdleForEditorClose();
      closeApproved = true;
      closeRequest.cancel();
      window.close();
    } catch (error) {
      if (!window.isDestroyed() && window.webContents.isCrashed()) { resumeFallback = true; return; }
      await cancelEditorClose();
      await dialog.showMessageBox(window, { type: 'error', title: '未能完成关闭', message: errorMessage(error), detail: '窗口保持打开，修改尚未丢弃。请修正问题或手动保存工程后再退出。' });
    }
    })().finally(() => {
      closingTask = undefined;
      if (resumeFallback && !window.isDestroyed() && closeRequest.resume(requestId)) void offerUnresponsiveClose(requestId);
    });
    return closingTask;
  });
  ipcMain.handle('studio:open', async () => {
    previewController.stop();
    const choice = await dialog.showOpenDialog(window, { title: '打开作品', filters: [{ name: '叙事工坊项目', extensions: ['json'] }], properties: ['openFile'] });
    if (choice.canceled || !choice.filePaths[0]) return null;
    await writes.run(async () => {
      session = await loadProject(choice.filePaths[0]);
      initialSession = Promise.resolve(session);
      await remember();
    });
    return session;
  });
  ipcMain.handle('studio:save', (event, input: unknown, saveAs: boolean, recovery?: unknown) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('保存作品需要从主编辑器发起。');
    return chooseSave(parseProject(input).project, saveAs, recovery);
  });
  ipcMain.handle('studio:autosave', async (_event, input: unknown, rawOptions: unknown) => {
    const prepared = prepareProjectRecovery(input, rawOptions);
    const { project, uiDraft, projectDirty } = prepared;
    return writes.run(async () => {
      if (finalizingClose || session.project.id !== project.id) return { savedAt: 0 };
      if (prepared.clear) {
        await discardProjectRecovery(session.path, app.getPath('userData'), session);
        session = { ...session, project, uiDraft: undefined, recoveredProjectDirty: undefined, recovered: false, recoveryStamp: undefined };
        initialSession = Promise.resolve(session);
        return { savedAt: 0 };
      }
      const result = await writeProjectRecoveryAtLocation(session.path, prepared, app.getPath('userData'), session);
      session = { ...session, project, uiDraft, recoveredProjectDirty: projectDirty, recovered: true, recoveryStamp: result.recoveryStamp };
      initialSession = Promise.resolve(session);
      return result;
    });
  });
  ipcMain.handle('studio:import', async (_event, input: unknown, rawOptions: unknown) => {
    const options = parseAssetImportOptions(rawOptions);
    let project = parseProject(input).project;
    if (!projectDirectory(project)) {
      const saved = await chooseSave(project);
      if (!saved) return null;
      project = saved.project;
    }
    let sources = options.paths;
    if (!sources) {
      const choice = await dialog.showOpenDialog(window, options.mode === 'folder'
        ? { title: '导入素材文件夹（保留子文件夹）', properties: ['openDirectory', 'multiSelections'] }
        : { title: options.single ? '选择项目外素材' : '导入素材', properties: options.single ? ['openFile'] : ['openFile', 'multiSelections'], filters: [{ name: '可用素材', extensions: options.extensions ?? ['png', 'jpg', 'jpeg', 'webp', 'avif', 'ogg', 'opus', 'wav', 'mp3', 'flac', 'webm', 'mp4', 'ogv', 'ttf', 'otf', 'rpy'] }] });
      if (choice.canceled) return null;
      sources = choice.filePaths;
    }
    const result = await importAssetPaths(projectDirectory(project)!, project, sources, options, file => { const image = nativeImage.createFromPath(file), size = image.getSize(); return { ...size, visibleBounds: visibleImageBounds(image.toBitmap(), size.width, size.height) }; });
    session = { ...session, project: result.project };
    return { ...session, importReport: result.report };
  });
  const discoveries = new Map<string, AssetDiscovery>();
  ipcMain.handle('studio:discover-assets', async (_event, input: unknown) => {
    const project = assetDiscoveryInputSchema.parse(input), directory = projectDirectory(project);
    if (!directory || session.locationMissing) return null;
    const discoveryKey = directory + '/' + project.id;
    if (!discoveries.has(discoveryKey)) { discoveries.clear(); discoveries.set(discoveryKey, new AssetDiscovery()); }
    // Queued behind saves, which move files into category folders; the saved copy already names the new paths
    // (session is assigned before the next queued task starts), so moved files are not imported again.
    const discovery = discoveries.get(discoveryKey)!;
    const discovered = await writes.run(async () => {
      if (session.locationMissing || projectDirectory(project) !== directory) return;
      return discovery.scan(directory, project, file => { const image = nativeImage.createFromPath(file), size = image.getSize(); return { ...size, visibleBounds: visibleImageBounds(image.toBitmap(), size.width, size.height) }; }, session.project);
    });
    return discovered ? discoveredAssetChanges(project, discovered) : null;
  });
  ipcMain.handle('studio:reveal-asset', async (_event, input: unknown, assetId: string) => {
    const project = parseProject(input).project, directory = projectDirectory(project);
    const asset = project.assets.find(item => item.id === assetId);
    if (!directory || !asset) throw new Error('请先保存作品并选择有效素材。');
    await withProjectAssetFile(project, directory, asset, asset.path, async (file, signal) => {
      await assetSourceInfo(file, signal);
      signal?.throwIfAborted();
      if (isResolvedSharedMedia(directory, asset.path, file)) {
        const answer = await dialog.showMessageBox(window, {
          type: 'warning', title: '查看扩展原始文件', message: '此文件来自共享扩展包。',
          detail: '查看不会修改文件。直接移动、删除或修改它可能影响多个作品，并导致更新或校验失败。要换成自己的素材，请先导入新文件，再替换作品中的引用。',
          buttons: ['查看原始文件', '取消'], defaultId: 1, cancelId: 1, noLink: true,
        });
        if (answer.response !== 0) return;
      }
      signal?.throwIfAborted();
      shell.showItemInFolder(file);
    }, { retry: true });
  });
  ipcMain.handle('studio:resource-directory', async (_event, input: unknown) => {
    const project = parseProject(input).project, directory = projectDirectory(project);
    if (!directory) throw new Error('请先保存作品。');
    const folder = containedPath(directory, project.resourceSettings?.directory ?? 'assets');
    await checkLocalAssetLinks(folder, path.resolve(directory));
    await fs.mkdir(folder, { recursive: true });
    const error = await shell.openPath(folder);
    if (error) throw new Error(error);
  });
  ipcMain.handle('studio:import-spine', async (_event, input: unknown) => {
    let project = parseProject(input).project;
    if (!projectDirectory(project)) {
      const saved = await chooseSave(project);
      if (!saved) return null;
      project = saved.project;
    }
    const choice = await dialog.showOpenDialog(window, { title: '导入骨骼动画：选择 Spine 4.2 JSON 数据', properties: ['openFile'], filters: [{ name: '骨骼与动画数据', extensions: ['json', 'bytes'] }] });
    if (choice.canceled || !choice.filePaths[0]) return null;
    const skeleton = choice.filePaths[0];
    let atlas = await findSpineAtlas(skeleton);
    if (!atlas) {
      const choice = await dialog.showOpenDialog(window, { title: '选择配套的图集索引', defaultPath: path.dirname(skeleton), properties: ['openFile'], filters: [{ name: 'Spine 图集索引', extensions: ['atlas', 'bytes'] }] });
      if (choice.canceled || !choice.filePaths[0]) return null;
      atlas = choice.filePaths[0];
    }
    const { atlas: parsed } = await readSpineAtlas(atlas);
    const textures: Record<string, string> = {};
    for (const page of parsed.pages) {
      const choice = await dialog.showOpenDialog(window, { title: `为图集“${page.name}”选择对应图片`, defaultPath: path.join(path.dirname(atlas), page.name), properties: ['openFile'], filters: [{ name: '图集图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
      if (choice.canceled || !choice.filePaths[0]) return null;
      textures[page.name] = choice.filePaths[0];
    }
    const asset = await importSpineAsset(projectDirectory(project)!, skeleton, atlas, textures, { mode: project.resourceSettings?.importMode, directory: project.resourceSettings?.directory });
    const duplicate = project.assets.some(item => item.id === asset.id);
    // Reimporting identical files must retain the author's name and metadata.
    session = { ...session, project: duplicate ? project : { ...project, assets: [...project.assets, asset] } };
    return { ...session, importReport: { imported: duplicate ? 0 : 1, duplicates: duplicate ? 1 : 0, skipped: 0, errors: [] } };
  });
  ipcMain.handle('studio:export-text', async (_event, input: unknown, mode: TextExportMode) => {
    if (!['commands', 'revision', 'dialogue'].includes(mode)) throw new Error('文本导出格式无效。');
    const project = parseProject(input).project, result = exportText(project, mode);
    const safeName = project.name.replace(/[<>:"/\\|?*]/g, '_').slice(0, 80);
    const choice = await dialog.showSaveDialog(window, { title: '导出文本', defaultPath: path.join(projectDirectory(project) ?? app.getPath('documents'), `${safeName}-${{ commands: '完整剧本', revision: '对白修订稿', dialogue: '纯台词' }[mode]}.txt`), filters: [{ name: 'UTF-8 文本', extensions: ['txt'] }] });
    if (choice.canceled || !choice.filePath) return null;
    await atomicWrite(choice.filePath, result.text);
    if (result.mapping) await atomicWrite(choice.filePath + '.vns-lines.json', JSON.stringify(result.mapping, null, 2));
    return choice.filePath;
  });
  ipcMain.handle('studio:import-text', async (_event, file?: string) => {
    if (file !== undefined) {
      if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('文本文件路径无效。');
      return readTextDocument(file);
    }
    const choice = await dialog.showOpenDialog(window, {
      title: '导入中文文本',
      properties: ['openFile'],
      filters: [{ name: '中文剧本文本', extensions: ['docx', 'txt', 'md'] }],
    });
    if (choice.canceled || !choice.filePaths[0]) return null;
    return readTextDocument(choice.filePaths[0]);
  });
  ipcMain.handle('studio:preview', (_event, input: unknown, preview: PreviewOptions = {}) => previewController.start(parseProject(input).project, preview));
  ipcMain.handle('studio:preview-control', (_event, command: PreviewCommand) => previewController.control(command));
  ipcMain.handle('studio:blueprint-debug-control', (event, request: unknown) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('只有主编辑器可控制当前试玩的蓝图调试。');
    return previewController.debugControl(request);
  });
  ipcMain.handle('studio:preview-viewport', (_event, viewport: PreviewViewport) => previewController.updateViewport(viewport));
  ipcMain.handle('studio:export', async (_event, input: unknown): Promise<RunResult | null> => {
    if (exportSetup.running) return { ok: false, diagnostics: [{ severity: 'error', message: '导出环境正在配置，请等待完成。' }], log: '' };
    if (exporting) return { ok: false, diagnostics: [{ severity: 'error', message: '已有游戏正在导出，请等待完成。' }], log: '' };
    exporting = true;
    try {
      const project = parseProject(input).project;
      if (!sdkRoot) throw new Error('未找到 Ren\'Py 运行时。');
      const invalid = exportDiagnostics(project);
      if (invalid.length) return { ok: false, diagnostics: invalid, log: '' };
      const environment = { ...await exportEnvironment(project), sdkRoot };
      const check = await checkExportEnvironment(project, environment);
      if (!check.ready) return { ok: false, diagnostics: check.diagnostics, log: check.diagnostics.map(d => d.message).join('\n') };
      let output: string;
      if (exportSettings(project).directory.trim()) {
        output = exportSettings(project).directory.trim();
        if (!path.isAbsolute(output)) throw new Error('导出文件位置必须是绝对路径，请点击「选择位置」选择文件夹。');
      }
      else if (testRoot) output = path.join(testRoot, 'exports');
      else {
        const choice = await dialog.showOpenDialog(window, { title: `选择 ${exportPlatformNames[exportSettings(project).platform]} 游戏导出目录`, properties: ['openDirectory', 'createDirectory'] });
        if (choice.canceled || !choice.filePaths[0]) return null;
        output = choice.filePaths[0];
      }
      const buildDir = exportBuildDirectory(project, app.getPath('userData'), app.getPath('temp'));
      const baseline = path.join(projectDirectory(project) ?? app.getPath('userData'), '.studio', project.id, 'release-baseline');
      const result = await exportProject({ ...environment, project, buildDir, baselineDir: baseline, outputDir: output, onData: text => emit(text) });
      return await revealExportResult(result, directory => shell.openPath(directory));
    } catch (error) { return { ok: false, diagnostics: [{ severity: 'error', message: errorMessage(error) }], log: errorMessage(error) }; }
    finally { exporting = false; }
  });
  ipcMain.handle('studio:export-directory', async (_event, current: unknown) => {
    if (testRoot) return path.join(testRoot, 'exports');
    const choice = await dialog.showOpenDialog(window, { title: '选择游戏导出位置', defaultPath: typeof current === 'string' && current ? current : undefined, properties: ['openDirectory', 'createDirectory'] });
    return choice.canceled ? null : choice.filePaths[0] ?? null;
  });
  ipcMain.handle('studio:open-export-directory', async (_event, directory: unknown) => {
    if (typeof directory !== 'string' || !path.isAbsolute(directory) || !(await fs.stat(directory)).isDirectory()) throw new Error('请选择有效的导出文件夹。');
    const error = await shell.openPath(directory);
    if (error) throw new Error(error);
  });
}

app.whenReady().then(async () => {
  sdkRoot = await locateSdk();
  await extensionLocations.initialize().catch(() => undefined);
  extensions = extensionLocations.library;
  await extensionMounts.initialize().catch(() => undefined);
  protocol.handle('studio-asset', async request => {
    try {
      const url = new URL(request.url);
      // Only this fixed SDK resource is exposed; project paths retain their containment checks.
      if (url.hostname === 'runtime') {
        if (url.pathname !== '/default-font' || !sdkRoot) return new Response('Not found', { status: 404 });
        return await assetResponse(path.join(sdkRoot, 'sdk-fonts', 'SourceHanSansLite.ttf'), request);
      }
      if (url.hostname === 'ai') {
        const parts = url.pathname.slice(1).split('/');
        if (parts.length !== 2) return new Response('Not found', { status: 404 });
        const preview = aiAuthoring.previewAsset(parts[0], decodeURIComponent(parts[1]));
        if (!preview) return new Response('Not found', { status: 404 });
        return await serveProjectAsset(session.project, preview.directory, preview.asset, preview.asset.path, request);
      }
      if (url.hostname === 'extension-cover') {
        if (request.method !== 'GET' && request.method !== 'HEAD' || url.username || url.password || url.port || request.signal.aborted) return new Response(null, { status: 404 });
        const parts = url.pathname.slice(1).split('/');
        if (parts.length !== 3) return new Response(null, { status: 404 });
        const library = extensions, bytes = await library.cover(parts[0], parts[1], parts[2]);
        if (!bytes || library !== extensions || request.signal.aborted) return new Response(null, { status: 404 });
        return new Response(request.method === 'HEAD' ? null : new Uint8Array(bytes), { headers: { 'Content-Type': 'image/png', 'Content-Length': String(bytes.length), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
      }
      if (url.hostname === 'extension-media') {
        if (request.method !== 'GET' && request.method !== 'HEAD' || url.username || url.password || url.port || request.signal.aborted) return new Response(null, { status: 404 });
        const parts = url.pathname.slice(1).split('/').map(decodeURIComponent);
        if (parts.length !== 3) return new Response(null, { status: 404 });
        const library = extensions, asset = await library.mediaFile(parts[0], parts[1], parts[2]);
        if (!asset) return new Response(null, { status: 404 });
        if (library !== extensions || request.signal.aborted) {
          await asset.handle.close();
          return new Response(null, { status: 404 });
        }
        return await checkedAssetResponse(asset, request);
      }
      if (url.hostname !== 'project') return new Response('Not found', { status: 404 });
      const relative = decodeURIComponent(url.pathname.slice(1));
      const directory = session.path && path.dirname(session.path);
      const asset = session.project.assets.find(item => assetFiles(item).includes(relative));
      if (asset && directory) return await serveProjectAsset(session.project, directory, asset, relative, request);
      if (directory) return await serveUnlistedProjectFile(directory, relative, request);
      if (isExtensionMediaPath(relative)) {
        const shared = resolveSharedExtensionMedia(relative);
        if (shared) {
          await checkLocalAssetLinks(shared, undefined, request.signal);
          return await assetResponse(shared, request);
        }
      }
      return new Response('No project', { status: 404 });
    } catch { return new Response('Not found', { status: 404 }); }
  });
  registerHandlers();
  window = new BrowserWindow({ width: 1480, height: 940, minWidth: 1024, minHeight: 680, title: '叙事工坊', backgroundColor: '#181818', webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  if (devLauncher) {
    window.on('unresponsive', () => logDevEvent('main-window-unresponsive', { rendererPid: window.webContents.getOSProcessId() }));
    window.on('responsive', () => logDevEvent('main-window-responsive', { rendererPid: window.webContents.getOSProcessId() }));
    window.webContents.on('render-process-gone', (_event, details) => logDevEvent('render-process-gone', { reason: details.reason, exitCode: details.exitCode }));
    window.webContents.on('did-fail-load', (_event, errorCode, _description, _url, mainFrame) => {
      if (mainFrame) logDevEvent('main-window-load-failed', { errorCode });
    });
  }
  window.setMenuBarVisibility(false);
  window.on('resize', () => previewController.refreshViewport());
  window.on('move', () => previewController.refreshViewport());
  window.on('restore', () => previewController.refreshViewport());
  window.on('show', () => previewController.refreshViewport());
  window.on('close', event => {
    if (closeApproved || discardOnClose) return;
    event.preventDefault();
    try { extensionWindow.assertIdleForEditorClose(); }
    catch (error) {
      if (!closeRequested) void dialog.showMessageBox(window, { type: 'info', title: '扩展操作尚未结束', message: errorMessage(error), buttons: ['返回编辑'], noLink: true });
      return;
    }
    if (!closeRequested) {
      closeRequested = true;
      const requestId = closeRequest.begin();
      void previewController.setDialogBlocked(true).then(() => {
        if (!window.isDestroyed() && closeRequest.matches(requestId)) {
          if (window.webContents.isCrashed()) void offerUnresponsiveClose(requestId);
          else window.webContents.send('studio:close-request', requestId);
        }
      }).catch(() => { void offerUnresponsiveClose(requestId); });
    }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => { if (mainFrame && !inPlace) { previewController.stop(false); aiAuthoring.cancelAll(); aiWindow.dispose(); uiPreviewWindow.dispose(); contentWindow.dispose(); extensionWindow.dispose(); } });
  window.webContents.on('render-process-gone', () => {
    extensionWindow.dispose(); contentWindow.dispose();
    closeCheck?.finish('unavailable');
    if (closeRequested && closeRequest.id) void offerUnresponsiveClose(closeRequest.id);
  });
  window.on('closed', () => { closeRequest.cancel(); closeCheck?.finish('unavailable'); aiWindow.dispose(); uiPreviewWindow.dispose(); contentWindow.dispose(); extensionWindow.dispose(); });
  if (process.env.VNS_DEV_URL && !app.isPackaged) await window.loadURL(process.env.VNS_DEV_URL);
  else await window.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  window.show();
  logDevEvent('main-window-ready', { rendererPid: window.webContents.getOSProcessId() });
});
app.on('before-quit', () => { exportSetup.cancel(); void editorPluginService.cancel(); });
let imageWorkersDraining = false, imageWorkersDrained = false;
app.on('will-quit', event => {
  if (imageWorkersDrained) return;
  event.preventDefault();
  if (imageWorkersDraining) return;
  imageWorkersDraining = true;
  void Promise.all([disposeImageMetadataWorkers(), editorPluginService.cancel()]).then(() => {
    // With no busy worker this resolves in the same microtask turn, while
    // Electron still treats the prevented quit as in progress and ignores a
    // nested app.quit(). Quit again from the next event-loop turn.
    imageWorkersDrained = true; setImmediate(() => app.quit());
  });
});
app.on('window-all-closed', () => { previewController.stop(false); aiAuthoring.cancelAll(); exportSetup.cancel(); app.quit(); });
