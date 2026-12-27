import type { BlueprintBreakpoint, BlueprintDebugRequest, BlueprintDebugPacket } from './blueprint-debug';
import type { PreviewEngine, PreviewFlowStart } from './preview-engines';
import type { GodotCanvasFrame, GodotCanvasRequest } from './godot-canvas';
import type { PreviewComponentWatch } from './preview-component-watch';
import type { UiPreviewAction, UiPreviewActionHandler, UiPreviewActionResult } from './ui-preview-actions';
import type { AiConversation, AiConversationList } from './ai-conversations';
import type { BlueprintSelection, UiPageSelection, UiAnimationSelection } from './ai-selection';
import type { EditorLayoutAction } from './editor-layout';
import type { AiEditorTarget } from './ai-editor-targets';
import type { AiEditorCommand, AiEditorResult } from './ai-editor-commands';
import type { Asset, AssetCategory, Diagnostic, Project, UiComponent, VariableValue } from './model';
import type { AssetDiscoveryInput, DiscoveredAssets } from './asset-library';
import type { ExportEngine, ExportPlatform } from './export-settings';
import type { PreviewReadingRequest, PreviewReadingState } from './preview-reading';
import type { AiChange, AiConfigResetResult, AiConfigUpdate, AiConfigView, AiRequest, AiResponse } from './ai';
import type { ImportedText, TextExportMode } from './text-exchange';
import type { AiProgress, AiWorkflowProposal } from './ai-workflow';
import type { AiAttachment } from './ai-attachments';
import type { ProjectTemplate, ProjectTemplateInfo } from './project-templates';
import type { ExtensionCommand, ExtensionManifest, ExtensionSource } from './extensions';
import type { ExtensionMetadata, ExtensionSelection } from './extension-authoring';
import type { ExtensionLibraryLocationInfo, ExtensionLibraryMovePreview, ExtensionLibraryMoveResult } from './extension-library-location';
import type { ExtensionDevelopmentResult } from './extension-development';
import type { ExtensionDevelopmentSettings, ExtensionDevelopmentSettingsResult, ExtensionMountPreview, ExtensionMountRequest, ExtensionMountStatus } from './extension-mount';
import type { ExtensionWindowAction, ExtensionWindowContext, ExtensionWindowResult } from './extension-window';
import type { ContentWindowContext, ContentWindowRequest, ContentWindowResult } from './content-window';
import type { BrowserResourceSelection } from './resource-session';
import type { ResourceContentLocation, ResourceShareInspection, ResourceShareOptions } from './resource-sharing-bridge';
import type { ResourceShareImportResult } from './resource-share-types';
import type { EditorPluginInfo, EditorPluginManifest, EditorPluginPreview, EditorPluginValues } from './editor-plugin-schema';

export interface AiWorkspaceContext { selectedUiPage?: UiPageSelection; selectedUiAnimation?: UiAnimationSelection; selectedParameter?: {setId:string;variableId?:string}; selectedContentKeys?: string[]; selectedBlueprint?: BlueprintSelection; selectedUiComponentId?: string; project: Project; sceneId?: string; lineId?: string; canUndo: boolean; readOnlyMessage?: string }
export interface UiPreviewWindowContext { project: Project; components: UiComponent[]; pageId: string; assetUrls?: Record<string, string> }
export type AiEditorAction = { projectId: string } & ({ kind: 'apply'; changes: AiChange[] } | { kind: 'workflow'; proposal: AiWorkflowProposal } | { kind: 'undo' } | { kind:'command'; command:AiEditorCommand } | { kind:'layout'; layout:EditorLayoutAction } | { kind: 'navigate'; target: AiEditorTarget } | { kind: 'locate'; lineId: string });

export interface AssetImportOptions { mode?: 'files' | 'folder'; paths?: string[]; folderId?: string; category?: AssetCategory; extensions?: string[]; single?: boolean }
export interface AssetImportReport { imported: number; duplicates: number; skipped: number; errors: string[]; assetIds?: string[] }
export interface RecentProject { path: string; name: string; lastOpenedAt: number; available: boolean; recoveryAvailable?: boolean; privateRecoveryAvailable?: boolean; projectId?: string }
export interface ProjectHubInfo { recent: RecentProject[]; templates: ProjectTemplateInfo[]; defaultDirectory: string; recovery?: { name: string; savedAt: number }; direct?: ProjectSession }
export interface ExtensionStorageInfo { directory: string; localFiles: number; sharedFiles: number; problems: string[] }

export interface ProjectRecoveryOptions {
  projectDirty?: boolean;
  /** Clear a discarded or fully undone draft without writing the main file. */
  clear?: boolean;
}

export interface ProjectRecoverySnapshot {
  project: Project;
  projectDirty: boolean;
}

export interface ProjectDiskRevision {
  identity: string;
  modified: string;
  changed?: string;
  mtimeMs: number;
  bytes: number;
  sha256: string;
}

export interface ProjectRecoveryStamp {
  file: string;
  token: string;
}

export interface ProjectSession {
  compatibilityNotice?: string;
  diskRevision?: ProjectDiskRevision | null;
  recoveryStamp?: ProjectRecoveryStamp;
  /** Before a recovered edit: undo restores this project and its previous dirty state. */
  recoveryUndo?: { project: Project; dirty: boolean };
  recoveredProjectDirty?: boolean;
  locationMissing?: boolean;
  template?: { id: ProjectTemplateInfo['id'] };
  project: Project;
  path: string | null;
  recovered: boolean;
  importReport?: AssetImportReport;
  assetRelocations?: import('./asset-relocation').AssetRelocation[];
  resourceReport?: { moved: number; skipped: string[]; retained: string[] };
}
export interface RunResult {
  ok: boolean;
  diagnostics: Diagnostic[];
  log: string;
  buildPath?: string;
  outputPath?: string;
  cancelled?: boolean;
}
export type AndroidToolDirectories = { javaHome?: string; androidSdk?: string };
export type AndroidToolAction = 'read' | 'chooseJava' | 'chooseSdk' | 'reset';
export type AndroidSigningRequest = { action: 'create' | 'open'; passphrase: string };
export type AndroidSigningGrant = { id: string; fileName: string; fingerprint: string; packageName: string; expiresAt: number };
export interface ExportCheck {
  platform: ExportPlatform;
  engine?: ExportEngine;
  ready: boolean;
  checks: { id: string; label: string; status: 'ready' | 'missing' | 'info'; detail: string }[];
  diagnostics: Diagnostic[];
}
export type { PreviewEngine } from './preview-engines';
export type PreviewMode = 'embedded' | 'window';
export type PreviewPhase = 'idle' | 'compiling' | 'starting' | 'running' | 'paused' | 'failed';
export interface PreviewOptions { engine?: PreviewEngine; entryId?: string; lineId?: string; interactionId?: string; variables?: Record<string, VariableValue>; mode?: PreviewMode; flowStart?: PreviewFlowStart; blueprintDebug?: boolean; blueprintBreakpoints?: BlueprintBreakpoint[] }
export interface PreviewViewport { x: number; y: number; width: number; height: number; visible: boolean }
export type PreviewCommand = 'pause' | 'resume' | 'stop' | 'focus';
export type { PreviewReadingAction, PreviewReadingRequest, PreviewReadingState } from './preview-reading';
export interface RuntimeEvent {
  componentWatch?: PreviewComponentWatch;
  sceneWorld?: { sceneId: string; playerId?: string; x?: number; y?: number; movers?: { id: string; x: number; y: number }[] };
  kind: 'log' | 'exit' | 'position' | 'diagnostics' | 'preview' | 'blueprintDebug'; message: string; code?: number;
  nodeId?: string; lineId?: string; variables?: Record<string, VariableValue>; diagnostics?: Diagnostic[];
  hotspots?: { id: string; status: 'available' | 'condition' | 'character' | 'object' }[];
  reading?: PreviewReadingState; restartRequested?: boolean;
  phase?: PreviewPhase; mode?: PreviewMode; engine?: PreviewEngine; sessionId?: string; windowId?: string; windowObscured?: boolean; visible?: boolean; firstFramePending?: boolean; blueprintDebug?: BlueprintDebugPacket; returnToEditor?: boolean;
}
export interface StudioBridge {
  listAiConversations?(projectId: string): Promise<AiConversationList>;
  readAiConversation?(projectId: string, id: string): Promise<AiConversation>;
  saveAiConversation?(conversation: AiConversation): Promise<void>;
  deleteAiConversation?(projectId: string, id: string): Promise<void>;
  exportAiConversation?(conversation: AiConversation): Promise<boolean>;
  exportAiConversationBackup?(conversation: AiConversation): Promise<boolean>;
  onAiBeforeClose?(callback: (requestId?: string) => void): () => void;
  completeAiClose?(requestId: string, error?: string): Promise<boolean>;
  onAiCloseCancelled?(callback: (requestId: string) => void): () => void;
  readyAiClose?(projectId: string, ready: boolean): Promise<void>;
  onAiChunk?(callback: (chunk: {id: string; text: string}) => void): () => void;
  requestUiPreviewAction?(action: UiPreviewAction): Promise<UiPreviewActionResult>;
  onUiPreviewAction?(callback: UiPreviewActionHandler): () => void;
  openContentWindow?(context: ContentWindowContext): Promise<void>;
  closeContentWindow?(): Promise<void>;
  updateContentWindowContext?(context: ContentWindowContext): Promise<void>;
  getContentWindowContext?(): Promise<ContentWindowContext | null>;
  onContentWindowContext?(callback: (context: ContentWindowContext) => void): () => void;
  onContentWindowState?(callback: (open: boolean) => void): () => void;
  requestContentWindowAction?(request: ContentWindowRequest): Promise<ContentWindowResult>;
  setContentWindowSelection?(packet: BrowserResourceSelection): void;
  onContentWindowSelection?(callback: (packet: BrowserResourceSelection) => void): () => void;
  onContentWindowAction?(callback: (request: ContentWindowRequest) => Promise<ContentWindowResult>): () => void;
  openUiPreviewWindow?(context: UiPreviewWindowContext): Promise<void>;
  closeUiPreviewWindow?(): Promise<void>;
  updateUiPreviewContext?(context: UiPreviewWindowContext): Promise<void>;
  getUiPreviewContext?(): Promise<UiPreviewWindowContext | null>;
  onUiPreviewContext?(callback: (context: UiPreviewWindowContext) => void): () => void;
  onUiPreviewWindowState?(callback: (open: boolean) => void): () => void;
  getAiConfig?(): Promise<AiConfigView>;
  saveAiConfig?(config: AiConfigUpdate): Promise<AiConfigView>;
  resetAiConfig?(recoveryId: string): Promise<AiConfigResetResult>;
  onAiConfig?(callback: (config: AiConfigView) => void): () => void;
  onAiProgress?(callback: (progress: AiProgress) => void): () => void;
  requestAi?(request: AiRequest): Promise<AiResponse>;
  inspectAiAttachments?(paths: string[]): Promise<AiAttachment[]>;
  inspectMentionedAiAttachments?(request: { prompt: string; allowExternalFiles: boolean }): Promise<AiAttachment[]>;
  chooseAiAttachments?(mode: 'files' | 'directory'): Promise<AiAttachment[]>;
  testAi?(id: string): Promise<string>;
  cancelAi?(id: string): Promise<void>;
  listAiModels?(id: string, config: AiConfigUpdate): Promise<string[]>;
  openAiWindow?(context: AiWorkspaceContext): Promise<void>;
  closeAiWindow?(): Promise<void>;
  updateAiContext?(context: AiWorkspaceContext): Promise<void>;
  getAiContext?(): Promise<AiWorkspaceContext | null>;
  onAiContext?(callback: (context: AiWorkspaceContext) => void): () => void;
  onAiWindowState?(callback: (open: boolean) => void): () => void;
  runAiEditorAction?(action: AiEditorAction): Promise<void | AiEditorResult>;
  onAiEditorAction?(callback: (action: AiEditorAction) => void | AiEditorResult | Promise<void | AiEditorResult>): () => void;
  getInitial(): Promise<ProjectSession>;
  getProjectHub?(): Promise<ProjectHubInfo>;
  openExtensionWindow?(context: ExtensionWindowContext, packageId?: string): Promise<void>;
  closeExtensionWindow?(): Promise<void>;
  updateExtensionWindowContext?(context: ExtensionWindowContext): Promise<void>;
  getExtensionWindowContext?(): Promise<ExtensionWindowContext | null>;
  onExtensionWindowContext?(callback: (context: ExtensionWindowContext) => void): () => void;
  onExtensionWindowState?(callback: (open: boolean) => void): () => void;
  onExtensionWindowNavigate?(callback: (packageId: string) => void): () => void;
  onExtensionWindowCloseBlocked?(callback: () => void): () => void;
  requestExtensionWindowAction?(action: ExtensionWindowAction): Promise<ExtensionWindowResult>;
  onExtensionWindowAction?(callback: (action: ExtensionWindowAction, requestId: number) => Promise<ExtensionWindowResult>): () => void;
  setExtensionWindowBusy?(busy: boolean): Promise<void>;
  extensionCatalog?(): Promise<ExtensionManifest[]>;
  officialBaseSource?(): Promise<ExtensionSource>;
  revealOfficialBase?(): Promise<void>;
  listEditorPlugins?(): Promise<EditorPluginInfo[]>;
  addEditorPluginSource?(): Promise<EditorPluginInfo | null>;
  createEditorPlugin?(): Promise<string | null>;
  publishEditorPlugin?(): Promise<EditorPluginInfo | null>;
  setEditorPluginEnabled?(manifest: EditorPluginManifest, fingerprint: string, enabled: boolean): Promise<EditorPluginInfo>;
  runEditorPlugin?(manifest: EditorPluginManifest, fingerprint: string, commandId: string, values: EditorPluginValues, context?: Pick<ExtensionWindowContext, 'sessionKey' | 'revision'>, requestId?: number): Promise<EditorPluginPreview>;
  applyEditorPluginPreview?(token: string): Promise<string>;
  takeEditorPluginPreview?(token: string, context: Pick<ExtensionWindowContext, 'sessionKey' | 'revision'>): Promise<{ project: Project; message: string }>;
  cancelEditorPlugin?(): Promise<void>;
  /** The content of one package version, read when the author looks at it or adds it. */
  extensionSource?(id: string, version: string): Promise<ExtensionSource>;
  createExtensionDevelopment?(manifest: ExtensionManifest): Promise<ExtensionDevelopmentResult | null>;
  extensionDevelopmentSettings?(project: Project): Promise<ExtensionDevelopmentSettings | null>;
  saveExtensionDevelopmentSettings?(project: Project, selection: ExtensionSelection, metadata: ExtensionMetadata): Promise<ExtensionDevelopmentSettingsResult>;
  extensionMountStatus?(project: Project, packageId: string): Promise<ExtensionMountStatus>;
  previewExtensionMount?(project: Project, packageId: string, mode: 'choose' | 'refresh' | 'release'): Promise<ExtensionMountPreview | null>;
  extensionStorage?(project: Project, packageId?: string): Promise<ExtensionStorageInfo>;
  openExtensionDirectory?(packageId?: string, version?: string): Promise<boolean>;
  extensionLibraryLocation?(): Promise<ExtensionLibraryLocationInfo>;
  chooseExtensionLibraryLocation?(): Promise<ExtensionLibraryMovePreview | null>;
  moveExtensionLibrary?(token: string): Promise<ExtensionLibraryMoveResult>;
  addExtensionSource?(): Promise<ExtensionManifest | null>;
  prepareExtension?(project: Project, command: ExtensionCommand, expectedPath: string | null, manifest?: ExtensionManifest): Promise<{ project: Project; message?: string }>;
  applyExtension?(project: Project, command: ExtensionCommand, expectedPath: string, manifest?: ExtensionManifest, mount?: ExtensionMountRequest): Promise<ProjectSession>;
  repairExtensionMedia?(project: Project, packageId: string): Promise<{ restored: number; present: number; versions: string[] }>;
  exportExtension?(project: Project, selection: ExtensionSelection, metadata: ExtensionMetadata): Promise<string | null>;
  createTemplate?(name: string, source?: ProjectTemplate): Promise<ProjectSession>;
  editTemplate?(id: ProjectTemplateInfo['id']): Promise<ProjectSession>;
  openRecentProject?(path: string): Promise<ProjectSession>;
  relocateProject?(path: string, current?: ProjectRecoverySnapshot, expectedProjectId?: string): Promise<ProjectSession | null>;
  recoverRecentProject?(path: string, expectedProjectId?: string): Promise<ProjectSession>;
  checkProjectLocation?(): Promise<{ path: string | null; missing: boolean }>;
  forgetRecentProject?(path: string, expectedProjectId?: string): Promise<void>;
  recoverDraftProject?(): Promise<ProjectSession>;
  chooseProjectDirectory?(): Promise<string | null>;
  createProjectFromHub?(name: string, template: ProjectTemplate, directory: string): Promise<ProjectSession>;
  create(name: string, template?: ProjectTemplate): Promise<ProjectSession | null>;
  open(): Promise<ProjectSession | null>;
  save(project: Project, saveAs?: boolean, recovery?: ProjectRecoverySnapshot): Promise<ProjectSession | null>;
  autosave(project: Project, options?: ProjectRecoveryOptions): Promise<{ savedAt: number; locationMissing?: boolean }>;
  importAssets(project: Project, options?: AssetImportOptions): Promise<ProjectSession | null>;
  saveImageCopy?(name: string, png: Uint8Array): Promise<string | null>;
  saveAudioCopy?(name: string, wav: Uint8Array): Promise<string | null>;
  discoverAssets?(input: AssetDiscoveryInput): Promise<DiscoveredAssets | null>;
  revealAsset?(project: Project, assetId: string): Promise<void>;
  locateContent?(project: Project, key: string, reveal?: boolean): Promise<ResourceContentLocation | null>;
  exportResources?(project: Project, keys: string[], includeAssets: boolean): Promise<string | null>;
  inspectResourceShare?(project: Project): Promise<ResourceShareInspection | null>;
  importResourceShare?(project: Project, ticket: string, options: ResourceShareOptions): Promise<ResourceShareImportResult>;
  openResourceDirectory?(project: Project): Promise<void>;
  pathForFile?(file: File): string;
  importSpine?(project: Project, options?: AssetImportOptions): Promise<ProjectSession | null>;
  importText(path?: string): Promise<ImportedText | null>;
  exportText?(project: Project, mode: TextExportMode): Promise<string | null>;
  preview(project: Project, options?: PreviewOptions): Promise<RunResult>;
  startGodotCanvas?(): Promise<string>;
  renderGodotCanvas?(request: GodotCanvasRequest): Promise<GodotCanvasFrame>;
  stopGodotCanvas?(sessionId: string): Promise<void>;
  controlPreview?(command: PreviewCommand): Promise<void>;
  controlPreviewReading?(request: PreviewReadingRequest): Promise<void>;
  controlBlueprintDebug?(request: BlueprintDebugRequest): Promise<{ revision: number }>;
  setPreviewViewport?(viewport: PreviewViewport): Promise<void>;
  exportGame(project: Project, signingId?: string): Promise<RunResult | null>;
  androidSigning?(project: Project, request: AndroidSigningRequest): Promise<AndroidSigningGrant | null>;
  releaseAndroidSigning?(id: string): Promise<void>;
  chooseExportDirectory?(current?: string): Promise<string | null>;
  androidTools?(action: AndroidToolAction): Promise<AndroidToolDirectories>;
  openExportDirectory?(directory: string): Promise<void>;
  checkExport(project: Project, signingId?: string): Promise<ExportCheck>;
  assetUrl(path: string): string;
  environment(): Promise<{ appVersion: string }>;
  onRuntimeEvent(callback: (event: RuntimeEvent) => void): () => void;
  onCloseRequested?(snapshot: () => { project: Project; dirty: boolean }, beforeClose?: () => Promise<boolean>, afterClose?: (error?: string) => void): () => void;
}
declare global { interface Window { studio?: StudioBridge } }
export function projectAssetUrl(asset: Asset): string { return window.studio?.assetUrl(asset.path) ?? asset.path; }
