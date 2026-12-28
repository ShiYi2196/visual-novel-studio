import { BlueprintDebugContext } from './BlueprintDebugContext';
import { PreviewToolbar } from './PreviewToolbar';
import { usePlaySession } from './usePlaySession';
import { OfficialBaseContext, type OfficialBaseFocus } from './OfficialBaseContext';
import { ContentNavigation, type ContentFocus } from './ContentNavigation';
import { UiPageNavigation } from './UiPageNavigation';
import { copyOfficialBaseResource } from '../core/official-base-resources';
import { gameRuntimeDisplayName, gameRuntimeResourceName } from '../core/game-runtime-schema';
import { mutateProject, projectEditSnapshot, projectReadSnapshot } from '../core/project-mutation';
import { createStoryNode, gameCallResource, type GameCallTarget, type StoryNodeCreation } from '../core/story-node-creation';
import { resolveUiPreviewAction, type UiPreviewAction, type UiPreviewActionResult } from '../core/ui-preview-actions';
import type { BlueprintUsage } from '../core/blueprint-usages';
import type { BlueprintTraceFrame } from '../core/blueprint-trace';
import { currentObjectEventLocation } from '../core/object-event-trace';
import { currentInteractionLocation, type InteractionLocation } from '../core/interaction-location';
import type { ObjectEventReveal } from './ObjectEventFields';
import { blueprintResourceEditedProject } from '../core/blueprint-resource-edit';
import { graphResourceKey, projectGraphs, addProjectGraphs } from '../core/project-resources';
import { createTimelinePreset, isTimelineComponent } from '../core/timeline-component';
import { AssetImportContext, mergeImportedAssets } from './AssetImportContext';
import { StoryAssetSessionContext } from './story-asset-transfer';
import { StoryPlaybackLocateContext } from './StoryPlaybackFields';
import { GameRuntimeNavigation, type GameRuntimeTarget } from './game-runtime-navigation';
import { assetDiscoveryInput, discoveredAssetChanges } from '../core/asset-library';
import { findTimelinePath } from '../core/timeline-navigation';
import { currentScriptText } from '../core/script-text';
import { requestUiAnimationFocus, type UiAnimationFocus } from './ui-animation-editor-focus';
import { requestBlueprintSelection } from './blueprint-editor-selection';
import type { UiPageSelection, UiAnimationSelection, BlueprintSelection } from '../core/ai-selection';
import { isBlueprintEditorCommand, runBlueprintEditorAction } from './blueprint-editor-actions';
import { updateEditorLayout, editorLayoutEvent, editorLayoutNames } from '../core/editor-layout';
import { resolveAiEditorTarget } from '../core/ai-editor-targets';
import { blueprintContext } from '../core/blueprint-context';
import { aiActivityFor } from './ai-activity';
import type { UiPreviewWindowControls } from './useUiPreviewWindow';
import { availableBlueprintName } from '../core/blueprint-names';
import type { AiEditorResult, AiEditorReporter } from '../core/ai-editor-commands';
import { sameProjectValue } from '../core/project-history';
import type { ResourceShareOptions } from '../core/resource-sharing-bridge';
import { useProjectRecovery } from './useProjectRecovery';
import { useProjectDiagnostics } from './useProjectDiagnostics';
import { GodotCompatibilityStatus, godotCheckScope, useGodotCompatibility } from './GodotCompatibility';
import { historyShortcut } from './history-shortcut';
import type { ExportSettingsEdits } from './ExportSettingsPanel';
import { NumericEditContext } from './NumericEditContext';
import { EditorPageMenu } from './EditorPageMenu';
import { EditorPageNavigationContext, fallbackEditorPageId } from './editor-page-navigation';
import { readExtensionCapabilities } from './useExtensionCapabilities';
import { GamePresetLibrary } from './lazy-preset-editors';
import { useWorkspaceNavigation } from './useWorkspaceNavigation';
import { availableEditorPageIds } from './workspace-navigation-state';
import { findEditorPageForPreset } from '../core/editor-pages';
import { moduleLineSelection } from './module-line-selection';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from 'react-dom';
import { version as studioVersion } from "../../package.json";
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  CircleHelp,
  Clapperboard,
  FilePlus2,
  FileText,
  FolderOpen,
  GitBranch,
  LayoutTemplate,
  LoaderCircle,
  MessageSquare,
  Layers,
  PanelRightClose,
  PanelRightOpen,
  PanelLeftClose,
  PanelLeftOpen,
  PanelBottom,
  Package,
  Play,
  Redo2,
  Save,
  Settings2,
  Sparkles,
  SquareTerminal,
  Undo2,
  Image as ImageIcon,
  UserRound,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  assetFiles,
  createProject,
  makeId,
  newNode,
  connectNode,
  type Diagnostic,
  type Project,
} from "../core/model";
import type { AiEditorAction, AiWorkspaceContext, AssetImportOptions, ProjectSession, RunResult } from "../core/bridge";
import { previewLocation } from '../core/preview-origin';
import { addNodeToStoryGroup, pruneStoryGroups } from '../core/story-groups';
import { diagnosticLocation, diagnosticSourceLine, uniqueDiagnostics } from '../core/diagnostic-location';
import { createBlueprintGraph, synchronizeBlueprintSignatures } from "../core/blueprint";
import { DataTableEditor } from './DataTableEditor';
import { createDataTableResource, moveContent, type ContentItem, type DataTableTemplate, type UiPageContentView } from '../core/content-browser';
import { applyTextScript, createProjectTextWriter, prepareStoryForPlayback, projectToText, type TextIssue, type TextParseResult } from "../core/text-script";
import { preserveTextComments } from '../core/text-comments';
import { createTextScriptReader, type TextScriptReader } from '../core/text-script-cache';
import { refreshTextReferenceNames, textDocument } from '../core/text-document';
import { textChapters } from '../core/text-chapters';
import { addStorySection, deleteStorySection, readStoryStructure } from '../core/story-structure';
import type { ProjectTemplate, ProjectTemplateInfo } from '../core/project-templates';
import type { ExtensionCommand, ExtensionManifest } from '../core/extensions';
import { isExtensionMediaPath } from '../core/extension-package';
import type { ExtensionWindowAction, ExtensionWindowContext, ExtensionWindowResult } from '../core/extension-window';
import type { ExtensionMountRequest } from '../core/extension-mount';
import { ProjectBrowser, type ProjectBrowserSection } from './ProjectBrowser';
import { browserBridge } from "./browserBridge";
import {
  useProjectHistory,
  type Commit,
  type EditorView,
  type LibraryKind,
} from "./editor";
import { IconButton, Field, TargetSelect, ValueInput } from "./components";
import { ScriptEditor, ScriptEditorActions } from "./ScriptEditor";
import { TextEditor } from "./TextEditor";
import type { ImportedText } from '../core/text-exchange';
import { WorkspaceTabs } from './WorkspaceTabs';
import { ParameterNavigation, RuntimeParameterObservation } from './ParameterNavigation';
import { readWorkspaceOrder, workspaceCloseNeighbor } from './workspace-tab-order';
import { WorkbenchDialog } from './WorkbenchDialog';
import type { PerformanceTarget } from '../core/performance-workspace';
import type { BlueprintFocus } from "./BlueprintGraphEditor";
import { BlueprintNavigationBar } from "./BlueprintNavigationBar";
import { enterBlueprintVisit, resolveBlueprintReturn, type BlueprintReturnPoint, type BlueprintVisit, type OpenBlueprintGraph } from "./blueprint-navigation";
import { stageEditedProject, synchronizedStageSource, type StageCommit } from '../core/stage-edit';
import type { UiFocus } from './UiEditor';
import { UiFontFaces } from './UiAppearance';
import type { UiAuthoringSession } from './ui-authoring-session';
import type { GameFlowFocus } from './GameFlowInspector';
import type { GameFlowPhase } from '../core/game-flow-schema';
import type { UiPageUsage } from '../core/game-flow';
import type { ParameterUsage } from '../core/parameter-usages';
import { Inspector, type ResourceSelection } from "./Inspector";
import { StoryDirectory } from './StoryDirectory';
import { readStoryFlowSession } from './story-flow-session';
import type { StoryGraphScope } from '../core/story-graph';
import { useContentWindow } from './useContentWindow';
import type { SettingsSection } from './ProjectSettings';
import { DiagnosticList } from './DiagnosticList';
import { lazyWorkspace } from './lazy-workspace';
import { errorMessage } from '../core/error-message';
import { applyAiChanges, type AiChange } from '../core/ai';
import { applyAiWorkflow, type AiWorkflowProposal } from '../core/ai-workflow';
import { storyFlowContentEdit } from '../core/story-flow-authoring';
import { patchStoryDialogueSource } from '../core/story-dialogue-source';
import { uiPage } from '../core/ui-pages';
import { duplicateUiPageBlueprint } from '../core/ui-page-blueprint-copy';

const Blueprint = lazyWorkspace('游戏流程', () => import('./Blueprint').then(module => module.Blueprint));
const PerformanceWorkspace = lazyWorkspace('蓝图工作区', () => import('./PerformanceWorkspace').then(module => module.PerformanceWorkspace));
const UiEditor = lazyWorkspace('界面设计', () => import('./UiEditor').then(module => module.UiEditor));
const StoryFlowEditor = lazyWorkspace('剧本流程', () => import('./StoryFlowEditor').then(module => module.StoryFlowEditor));
const Library = lazyWorkspace('资源设置', () => import('./Library').then(module => module.Library));
const ContentBrowser = lazyWorkspace('资源管理器', () => import('./ContentBrowser').then(module => module.ContentBrowser));
const PlayWorkspace = lazyWorkspace('试玩画面', () => import('./PlayWorkspace').then(module => module.PlayWorkspace), 'panel', props => props.play.back());
const ProjectSettings = lazyWorkspace('作品设置', () => import('./ProjectSettings').then(module => module.ProjectSettings), 'overlay', props => props.onClose());
const AiAssistant = lazyWorkspace('AI 助手', () => import('./AiAssistant').then(module => module.AiAssistant), 'overlay', props => props.onClose());
const ExtensionManager = lazyWorkspace('扩展', () => import('./ExtensionManager').then(module => module.ExtensionManager), 'overlay', props => props.onClose());
const EditorPageWorkspace = lazyWorkspace('扩展编辑页', () => import('./EditorPageWorkspace').then(module => module.EditorPageWorkspace));
const GameRuntimeEditor = lazyWorkspace(gameRuntimeResourceName, () => import('./GameRuntimeEditor').then(module => module.GameRuntimeEditor));
const StoryObjectDialog = lazyWorkspace('在场组件', () => import('./StoryObjectDialog').then(module => module.StoryObjectDialog), 'overlay', props => props.close());
const SceneWorldDialog = lazyWorkspace('场景布置', () => import('./SceneWorldDialog').then(module => module.SceneWorldDialog), 'overlay', props => props.close());
const EditorPageCreate = lazyWorkspace('新建编辑页', () => import('./EditorPageCreate').then(module => module.EditorPageCreate), 'overlay', props => props.onClose());
const TextExchange = lazyWorkspace('文本导入导出', () => import('./TextExchange').then(module => module.TextExchange), 'overlay', props => props.onClose());

const studio = window.studio ?? browserBridge;
let draftCache: { inputs: unknown[]; value: boolean } | undefined;
const verifiedTextProjects = new WeakSet<Project>();
function hasTextDraft(project: Project, parse: TextScriptReader = applyTextScript) {
  if (!project.scriptText) return false;
  if (verifiedTextProjects.has(project)) return false;
  const inputs = [project.scriptText, project.nodes, project.scenes, project.chapters, project.variables, project.characters, project.assets, project.effects, project.blueprints, project.timelinePresets, project.gamePresets, project.ui.pageInterfaces, project.ui.customPages, project.entryId, project.ui.activeInstanceId, project.ui.instances?.map(instance => instance.id + ':' + instance.name).join('|'), project.ui.flowStyles?.map(style => style.id + ':' + style.name).join('|')];
  if (draftCache && inputs.every((value, index) => value === draftCache!.inputs[index])) return draftCache.value;
  const parsed = parse(project, project.scriptText.content);
  const value = parsed.issues.some((issue) => issue.severity === "error") || projectToText(parsed.project) !== projectToText(project);
  draftCache = { inputs, value };
  return value;
}

const noDiagnostics: Diagnostic[] = [];
type ProjectLeaveChoice = 'save' | 'continue' | 'cancel';

function flushActiveEdit() {
  const field = document.activeElement;
  if (field instanceof HTMLElement && field !== document.body) flushSync(() => field.blur());
}

export default function App({ initialSession }: { initialSession?: ProjectSession } = {}) {
  const [readTextScript] = useState(createTextScriptReader);
  const [writeProjectText] = useState(createProjectTextWriter);
  const history = useProjectHistory();
  const { project, canUndo, canRedo } = history;
  const closingRef = useRef(false);
  const [closing, setClosing] = useState(false);
  const projectBrowserBusy = useRef(false);
  const resumeDiscovery = useRef<(() => void) | undefined>(undefined);
  const pendingDiscovery = useRef<Promise<void> | undefined>(undefined);
  const [projectPath, setProjectPath] = useState<string | null>(null);
  const [locationMissing, setLocationMissing] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<ProjectSession['template']>();
  const [projectBrowser, setProjectBrowser] = useState<ProjectBrowserSection>();
  const [officialFocus, setOfficialFocus] = useState<OfficialBaseFocus>();
  const projectTransition = useRef(false);
  const [leavePrompt, setLeavePrompt] = useState<{ name: string; action: string; browsing: boolean; respond: (choice: ProjectLeaveChoice) => void }>();
  const [gameRuntimeTarget, setGameRuntimeTarget] = useState<GameRuntimeTarget>();
  const [storyObjectTarget, setStoryObjectTarget] = useState<{ objectId: string; componentId?: string }>();
  const [sceneTriggerTarget, setSceneTriggerTarget] = useState<{ projectId: string; sceneId: string; objectId?: string; prefabId?: string }>();
  const [extensionDialog, setExtensionDialog] = useState(false);
  const [initialExtensionId, setInitialExtensionId] = useState<string>();
  const extensionLock = useRef(false);
  const extensionSession = useRef(0);
  const storyAssetSession = useMemo(() => globalThis.crypto.randomUUID(), [extensionSession.current, projectPath]);
  const [extensionWindowOpen, setExtensionWindowOpen] = useState(false);
  const [extensionProcessing, setExtensionProcessing] = useState(false);
  const extensionButton = useRef<HTMLButtonElement>(null);
  const [availableTemplates, setAvailableTemplates] = useState<ProjectTemplateInfo[]>([]);
  const [sceneId, setSceneId] = useState(project.scenes[0]?.id ?? "");
  const [nodeId, setNodeId] = useState<string | undefined>(
    project.nodes.find((n) => n.kind === "passage")?.id,
  );
  const [lineId, setLineId] = useState<string>();
  const [view, setView] = useState<EditorView>("script");
  const [gameFlowFocus, setGameFlowFocus] = useState<GameFlowFocus>();
  const [storyFlowFocus, setStoryFlowFocus] = useState<{ nodeId?: string; sceneId?: string; chapterId?: string; overview?: boolean; request: number }>();
  const [storyEditorScope, setStoryEditorScope] = useState<StoryGraphScope>();
  const [contentFocus,setContentFocus]=useState<ContentFocus>();
  const [uiAdvanced, setUiAdvanced] = useState(false);
  const [storyMode, setStoryMode] = useState<'script' | 'text' | 'storyFlow'>('script');
  const [activeBlueprint, setActiveBlueprint] = useState<BlueprintSelection>();
  const [tableFocus, setTableFocus] = useState<string>();
  const [parameterSetFocus,setParameterSetFocus]=useState<string>();
  const [resourceFocus,setResourceFocus]=useState(0);
  const [blueprintFocus, setBlueprintFocus] = useState<BlueprintFocus>();
  const [blueprintVisits, setBlueprintVisits] = useState<BlueprintVisit[]>([]);
  useEffect(() => setBlueprintVisits([]), [project.id]);
  const [uiAnimationFocus, setUiAnimationFocus] = useState<UiAnimationFocus>();
  const [uiBlueprintFocus, setUiBlueprintFocus] = useState<BlueprintFocus>();
  const [uiPrefabFocus, setUiPrefabFocus] = useState<{ id: string; request: number }>();
  const [performanceTarget, setPerformanceTarget] = useState<PerformanceTarget>();
  const [blueprintEntryRequest, setBlueprintEntryRequest] = useState(0);
  const [textExchange, setTextExchange] = useState<{ imported?: ImportedText; complete?: (result:AiEditorResult)=>void }>();
  const readTextSource = useMemo(() => {
    let source = project.scriptText?.content;
    return () => source ??= writeProjectText(project);
  }, [project, writeProjectText]);
  // Once the text editor is open, its source is the draft being edited. Avoid
  // reparsing the complete document just to decide whether to keep that view.
  const textDraft = useMemo(() => view === 'text' ? true : hasTextDraft(project, readTextScript), [view, project, readTextScript]);
  const [textFocusLine, setTextFocusLine] = useState<{ line: number; request: number }>();
  const [moduleRevealRequest, setModuleRevealRequest] = useState(0);
  const [objectEventReveal, setObjectEventReveal] = useState<ObjectEventReveal>();
  const [interactionReveal, setInteractionReveal] = useState<InteractionLocation & { consumed: () => void }>();
  const commit: Commit = useCallback((label, edit, options) => {
    if (extensionLock.current || closingRef.current) return false;
    let regenerated = false;
    const next = history.commitPrepared(label, before => {
      const changes = mutateProject(before, draft => {
        edit(draft);
        if (draft.nodes !== before.nodes || draft.scenes !== before.scenes) pruneStoryGroups(draft);
      });
      const edited = mutateProject(changes, draft => synchronizeBlueprintSignatures(draft, before));
      if (edited === before || !edited.scriptText) return edited;
      if (options?.storyEdit === 'performance') {
        const content = synchronizedStageSource(before, edited, readTextScript);
        regenerated = true;
        return { ...edited, scriptText: { ...edited.scriptText, content } };
      }
      if (hasTextDraft(before, readTextScript)) return edited;
      const generated = writeProjectText(edited);
      if (generated === writeProjectText(before)) return edited;
      regenerated = true;
      const content = patchStoryDialogueSource(before, edited, readTextScript, generated) ?? preserveTextComments(edited.scriptText.content, generated);
      return content === edited.scriptText.content ? edited : { ...edited, scriptText: { ...edited.scriptText, content } };
    }, options);
    // Text just written from this project needs no parsing to show it matches.
    if (regenerated && next) verifiedTextProjects.add(next);
    return next;
  }, [history.commitPrepared, readTextScript, writeProjectText]);
  const commitBlueprint: Commit = useCallback((label, edit, options) => {
    if (extensionLock.current || closingRef.current) return false;
    return history.commitPrepared(label, before => blueprintResourceEditedProject(before, edit, readTextScript), options);
  }, [history.commitPrepared, readTextScript]);
  const [library, setLibrary] = useState<LibraryKind>("scenes");
  const workspaceNavigation = useWorkspaceNavigation(project, extensionSession.current, library === 'editorPages', history.dirty);
  const { editorPageTabs, closedWorkspaces, missingEditorPage, runtimeWorkspaceOpen, editorPageId, editorPageCreate, editorPageFocus, setEditorPageCreate, revealWorkspace } = workspaceNavigation;
  const workspaceEmpty = workspaceNavigation.workspaceEmpty || missingEditorPage;
  const removedEditorPage = workspaceNavigation.activeExtensionPageId && !missingEditorPage ? history.undoRestoresEditorPage(editorPageId) : undefined;
  const [resource, setResource] = useState<ResourceSelection>();
  const [uiId, setUiId] = useState<string>();
  const [activeUiPage,setActiveUiPage] = useState<UiPageSelection>();
  const rememberUiPage = useCallback((page?: UiPageSelection) => { if (page) setActiveUiPage(page); }, []);
  const [activeUiAnimation, setActiveUiAnimation] = useState<UiAnimationSelection>();
  const [uiSelectionRequest, setUiSelectionRequest] = useState(0);
  const [uiFocus, setUiFocus] = useState<UiFocus>();
  const [uiPreviewInstance, setUiPreviewInstance] = useState<string>();
  const uiPreviewControls = useRef<UiPreviewWindowControls | undefined>(undefined);
  const captureUiPreviewControls = useCallback((controls?: UiPreviewWindowControls) => { uiPreviewControls.current = controls; }, []);
  useEffect(() => {
    if (!uiFocus || uiFocus.pageView || view !== 'ui') return;
    const frame = requestAnimationFrame(() => {
      const control = document.querySelector<HTMLInputElement | HTMLSelectElement>(uiFocus.field === 'action' ? '.inspector [aria-label="点击动作"]' : '.inspector [aria-label="控件显示名称"]');
      control?.focus({ preventScroll: true }); control?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [uiFocus, view]);
  const uiProject = useMemo(() => uiPreviewInstance === undefined ? project : { ...project, ui: { ...project.ui, activeInstanceId: uiPreviewInstance || undefined } }, [project, uiPreviewInstance]);
  // Keep authoring view state when resource/module navigation unmounts UiEditor.
  const uiAuthoringSessions = useMemo(() => new Map<string, UiAuthoringSession>(), [extensionSession.current]);
  // Inspecting a diagnostic must not change the UI instance used by the game.
  const commitUi: Commit = useCallback((label, edit, options) => {
    if (extensionLock.current || closingRef.current) return false;
    if (label === '切换界面实例') setUiPreviewInstance(undefined);
    let regenerated = false;
    const next = history.commitUi(label, (draft, before) => {
      if (label === storyFlowContentEdit && hasTextDraft(before)) return;
      const active = draft.ui.activeInstanceId;
      if (uiPreviewInstance !== undefined && label !== '切换界面实例') draft.ui.activeInstanceId = uiPreviewInstance || undefined;
      edit(draft);
      if (uiPreviewInstance !== undefined && label !== '切换界面实例') draft.ui.activeInstanceId = draft.ui.instances?.some(instance => instance.id === active) ? active : undefined;
      const selectedName = (p: Project) => p.ui.instances?.find(instance => instance.id === p.ui.activeInstanceId)?.name;
      if (draft.scriptText && options?.storyEdit === 'performance') {
        const content = synchronizedStageSource(before, projectReadSnapshot(draft), readTextScript);
        draft.scriptText = { ...draft.scriptText, content };
        regenerated = true;
      } else if (draft.scriptText && (label === storyFlowContentEdit || label === '流程图节点文字' || draft.ui.activeInstanceId !== before.ui.activeInstanceId || selectedName(draft) !== selectedName(before)) && !hasTextDraft(before, readTextScript)) {
        draft.scriptText = { ...draft.scriptText, content: preserveTextComments(draft.scriptText.content, projectToText(projectReadSnapshot(draft))) };
        regenerated = true;
      }
    }, options);
    if (regenerated && next) verifiedTextProjects.add(next);
    return next;
  }, [history.commitUi, uiPreviewInstance, readTextScript]);
  const undo = () => { if (!extensionLock.current && !closingRef.current) history.undo(); };
  const redo = () => { if (!extensionLock.current && !closingRef.current) history.redo(); };
  const exportEdits = useMemo<ExportSettingsEdits>(() => {
    const locked = () => closingRef.current || projectBrowser || extensionLock.current;
    return {
      commit: (label, edit, options) => { if (!locked()) history.commit(label, edit, { ...options, scope: 'export' }); },
      onHistory: command => { if (!locked()) history[command]('export'); },
    };
  }, [projectBrowser, history.commit, history.undo, history.redo]);
  const [settings, setSettings] = useState(false);
  const selectUi = useCallback((id?: string) => {
    setUiId(id);
    setUiFocus(undefined);
    setUiSelectionRequest(request => request + 1);
    setResource(undefined);
    setSettings(false);
  }, []);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('project');
  const [navigation, setNavigation] = useState<string[]>([]);
  const [inspectorVisible, setInspectorVisible] = useState(true);
  const [navigationPanels, setNavigationPanels] = useState<Record<string, boolean>>({});
  const navigationWorkspace = view === 'script' || view === 'text' || view === 'storyFlow' ? 'story' : view;
  const hasStoryDirectory = library === 'scenes' && (view === 'script' || view === 'text' || view === 'storyFlow');
  const isStoryFlowchart = library === 'scenes' && view === 'flowchart';
  const sidebarVisible = navigationPanels[navigationWorkspace] ?? true;
  const toggleProjectNavigation = () => setNavigationPanels(previous => ({ ...previous, [navigationWorkspace]: !sidebarVisible }));
  const [activeParameter, setActiveParameter] = useState<{setId:string;variableId?:string}>();
  const [contentSelection, setContentSelection] = useState<string[]>([]);
  const [dockSelection, setDockSelection] = useState<string[]>([]);
  const [contentOpen, setContentOpen] = useState(false);
  const [dockOpened, setDockOpened] = useState(false);
  useEffect(() => { if (contentOpen) setDockOpened(true); }, [contentOpen]);
  const [busy, setBusy] = useState("");
  const operation = useRef("");
  const [busyNotice, setBusyNotice] = useState("");
  const [status, setStatus] = useState("正在打开工程…");
  const [problemsOpen, setProblemsOpen] = useState(false);
  const problemsContent = useRef<HTMLDivElement>(null);
  const [log, setLog] = useState("");
  const [runtimeDiagnostics, setRuntimeDiagnostics] = useState<Diagnostic[]>(
    [],
  );
  const [newDialog, setNewDialog] = useState(false);
  const [newName, setNewName] = useState("我的视觉小说");
  const [newTemplate, setNewTemplate] = useState<ProjectTemplate>('blank');
  const [newProjectError, setNewProjectError] = useState('');
  const [templateAttempt, setTemplateAttempt] = useState(0);
  const [templateLoad, setTemplateLoad] = useState<{ pending: boolean; error?: string }>({ pending: false });
  useEffect(() => {
    if (!newDialog || !studio.getProjectHub) return;
    let active = true;
    setTemplateLoad({ pending: true });
    void studio.getProjectHub().then(info => { if (active) { setAvailableTemplates(info.templates); setTemplateLoad({ pending: false }); } }).catch(error => {
      if (active) setTemplateLoad({ pending: false, error: errorMessage(error) });
    });
    return () => { active = false; };
  }, [newDialog, templateAttempt]);
  const [nameDialog, setNameDialog] = useState<{
    title: string;
    value: string;
    submit: (value: string) => void;
  }>();
  const [ready, setReady] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const aiParsed = useMemo(() => aiOpen ? readTextScript(project, readTextSource()) : undefined, [aiOpen, project, readTextSource, readTextScript]);
  const hasAppInspector = view !== 'ui' && library !== 'assets' && library !== 'variables' && library !== 'characters' && library !== 'editorPages' && library !== 'gameRuntime' && !hasStoryDirectory && view !== 'blueprint' && !isStoryFlowchart;
  const showInspector = hasAppInspector && inspectorVisible;
  const extensionNeedsSave = !projectPath || history.dirty;
  const extensionProject = project;
  const extensionIdentity = useRef({ project: extensionProject, path: projectPath, session: extensionSession.current, needsSave: extensionNeedsSave, revision: 0 });
  if (extensionIdentity.current.project !== extensionProject || extensionIdentity.current.path !== projectPath || extensionIdentity.current.session !== extensionSession.current || extensionIdentity.current.needsSave !== extensionNeedsSave) {
    extensionIdentity.current = { project: extensionProject, path: projectPath, session: extensionSession.current, needsSave: extensionNeedsSave, revision: extensionIdentity.current.revision + 1 };
  }
  const extensionUnavailable = !ready ? '正在打开作品，请稍后。' : closing ? '主编辑器正在关闭。' : busy ? `主编辑器正在${busy}。`
    : projectBrowser ? '请先在主编辑器完成作品选择。' : editingTemplate ? '请从模板新建作品，再为作品添加扩展。'
    : locationMissing ? '工程目录不可用，请在主编辑器重新定位。' : '';
  const extensionContext = useMemo<ExtensionWindowContext>(() => ({ project: extensionProject, sessionKey: `${extensionSession.current}:${projectPath ?? ''}`,
    revision: extensionIdentity.current.revision, blockedReason: extensionUnavailable,
    canSave: !extensionUnavailable && extensionNeedsSave,
  }), [extensionProject, projectPath, extensionUnavailable, extensionNeedsSave, extensionIdentity.current.revision]);
  const extensionContextRef = useRef(extensionContext);
  extensionContextRef.current = extensionContext;
  useEffect(() => studio.onExtensionWindowState?.(open => { setExtensionWindowOpen(open); }), []);
  useEffect(() => {
    if (!extensionWindowOpen || !studio.updateExtensionWindowContext) return;
    const timer = setTimeout(() => { void studio.updateExtensionWindowContext!(extensionContext).catch(error => setStatus(`扩展窗口同步失败：${errorMessage(error)}`)); }, 100);
    return () => clearTimeout(timer);
  }, [extensionWindowOpen, extensionContext]);
  const closeReady = useRef(ready); closeReady.current = ready;
  const recoveryBlocked = useCallback(() => !!operation.current || closingRef.current || extensionLock.current, []);
  const resetRecovery = useProjectRecovery({ project, dirty: history.dirty, ready, busy: !!busy || closing || extensionProcessing || !!extensionDialog,
    blocked: recoveryBlocked, bridge: studio, status: setStatus });
  const statusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const checked = useProjectDiagnostics(project, ready, {
    sessionKey: extensionSession.current,
    verifiedText: verifiedTextProjects.has(project),
  });
  const godot = useGodotCompatibility(history, extensionSession.current);
  const godotIssues = godot.status && 'issues' in godot.status ? godot.status.issues : noDiagnostics;
  const godotDraft = godotIssues.length > 0 && textDraft && !!project.scriptText;
  const godotChecking = godot.status?.kind === 'checking';
  const godotStale = godot.status?.kind === 'stale';
  const checkFailure = checked.error ? '检查暂不可用' : godot.status?.kind === 'failed' ? 'Godot 检查失败' : '';
  const diagnosticsPending = !checkFailure && (godotChecking || !ready || !checked.initialized || checked.source !== project);
  const diagnostics = checked.initialized && checked.source === project ? checked.issues : noDiagnostics;
  const diagnosticProject = project;
  const allDiagnostics = useMemo(() => uniqueDiagnostics([...godotIssues, ...diagnostics, ...runtimeDiagnostics]), [godotIssues, diagnostics, runtimeDiagnostics]);
  const errorCount = useMemo(() => allDiagnostics.filter(issue => issue.severity === 'error').length, [allDiagnostics]);

  const notify = useCallback((message: string) => {
    setStatus(message);
    clearTimeout(statusTimer.current);
    statusTimer.current = setTimeout(() => setStatus("就绪"), 6000);
  }, []);
  const play = usePlaySession({
    studio, getProject: history.getProject, flush: flushActiveEdit, prepare: playableProject, run, notify,
    handleResult, setRuntimeDiagnostics, setLog, setProblemsOpen,
  });
  const { adopt: adoptPreview, start: preview, back: backFromPreview, location: playLocation } = play;
  const { open: playOpen, project: playProject, position: runtimePosition, editRequested, restartRequested } = play.state;
  useEffect(() => studio.onCloseRequested?.(() => ({ project: history.getProject(), dirty: history.isDirty() }), async () => {
    if (operation.current || extensionLock.current || projectBrowserBusy.current || !closeReady.current) {
      const message = `正在${operation.current || (extensionLock.current ? '处理扩展' : projectBrowserBusy.current ? '处理项目' : '打开工程')}，请等待完成后再关闭。`;
      setBusyNotice(message); notify(message);
      return false;
    }
    // Native close does not reliably blur the active field. Commit its normal
    // blur edit before reading the snapshot.
    flushActiveEdit();
    history.checkpoint();
    closingRef.current = true;
    clearTimeout(statusTimer.current);
    flushSync(() => { setClosing(true); setStatus('正在关闭窗口…'); });
    // The settings dialog can own an in-flight request or an atomic config save
    // even while the separate assistant is closed.
    await aiActivityFor(studio).stopAll();
    return true;
  }, error => {
    const prepared = closingRef.current;
    closingRef.current = false; setClosing(false);
    if (!extensionLock.current) { const discovered = resumeDiscovery.current; resumeDiscovery.current = undefined; discovered?.(); }
    if (error) notify(`未能关闭：${error}`);
    else if (prepared) notify('关闭已取消，修改保留。');
  }), []);
  useLayoutEffect(() => {
    // The close flush freezes portals and shortcuts before saving. A non-passive
    // window wheel listener during normal editing would stall native scrolling.
    if (!closing && !extensionProcessing) return;
    const block = (event: Event) => {
      if (!closingRef.current && !extensionLock.current) return;
      event.preventDefault(); event.stopImmediatePropagation();
    };
    const events = ['pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'mousemove', 'click', 'dblclick', 'keydown', 'keyup', 'beforeinput', 'input', 'change', 'paste', 'cut', 'drop', 'dragstart', 'dragover', 'contextmenu', 'submit', 'wheel', 'touchstart', 'touchmove', 'touchend'];
    for (const name of events) window.addEventListener(name, block, { capture: true, passive: false });
    return () => { for (const name of events) window.removeEventListener(name, block, true); };
  }, [closing, extensionProcessing]);
  const adopt = useCallback(
    (session: ProjectSession) => {
      extensionSession.current += 1;
      extensionLock.current = false; setExtensionDialog(false);
      setBlueprintVisits([]);
      setStoryObjectTarget(undefined);
      setSceneTriggerTarget(undefined);
      setUiPreviewInstance(undefined); setUiId(undefined); setUiFocus(undefined); setUiAdvanced(false);
      setActiveUiPage(undefined); setActiveUiAnimation(undefined); setActiveBlueprint(undefined);
      setUiBlueprintFocus(undefined); setUiAnimationFocus(undefined); setBlueprintFocus(undefined); setPerformanceTarget(undefined);
      setGameFlowFocus(undefined); setStoryFlowFocus(undefined); setTableFocus(undefined); setParameterSetFocus(undefined); setActiveParameter(undefined);
      setContentSelection([]); setDockSelection([]);
      const restored = history.adoptSession(session);
      session = { ...session, project: restored.project, compatibilityNotice: restored.notice };
      resetRecovery(session.recovered ? restored.project : undefined);
      setProjectPath(session.path);
      setLocationMissing(!!session.locationMissing);
      setEditingTemplate(session.template);
      const recoveredDraft = hasTextDraft(session.project);
      let preferredMode: 'script' | 'text' | 'storyFlow' = 'script';
      try { const savedMode = localStorage.getItem(`vns:story-mode:${session.project.id}`); if (savedMode === 'text' || savedMode === 'storyFlow') preferredMode = savedMode; } catch { /* Optional local view preference. */ }
      setView(recoveredDraft ? 'text' : preferredMode);
      let preferredChapter: string | undefined;
      try {
        const choice = JSON.parse(localStorage.getItem(`vns:text-chapter:${session.project.id}`) ?? 'null');
        preferredChapter = textChapters(session.project.scriptText?.content ?? projectToText(session.project), session.project.chapters).find(chapter => chapter.key === choice?.key)?.chapterId;
      } catch { /* Start with the first chapter when no usable preference exists. */ }
      const preferredScenes = new Set(session.project.scenes.filter(scene => scene.chapterId === preferredChapter).map(scene => scene.id));
      const flowSession = preferredMode === 'storyFlow' && !recoveredDraft ? readStoryFlowSession(session.project, 'editor') : undefined;
      const first = session.project.nodes.find(node => node.id === flowSession?.selectedStoryId) ?? session.project.nodes.find(node => node.kind === 'passage' && preferredScenes.has(node.sceneId)) ??
        session.project.nodes.find((n) => n.kind === "passage") ??
        session.project.nodes[0];
      setSceneId(first?.sceneId ?? session.project.scenes[0]?.id ?? "");
      setNodeId(first?.id);
      setLineId(first?.kind === "passage" ? first.lines.find(line => line.id === flowSession?.selectedLineId)?.id ?? first.lines[0]?.id : undefined);
      setTextFocusLine(undefined);
      setResource(undefined);
      setNavigation([]);setContentFocus(undefined);setOfficialFocus(undefined);
      setSettings(false);
      adoptPreview(session.project);
      setLibrary("scenes");
      setRuntimeDiagnostics([]);
      setLog("");
      if (session.compatibilityNotice) { setLog(session.compatibilityNotice); setProblemsOpen(true); }
      notify(session.compatibilityNotice ?? (session.recovered ? "已恢复上次未保存的内容" : "工程已打开"));
    },
    [history, notify, resetRecovery, adoptPreview],
  );
  useEffect(() => {
    let active = true;
    (initialSession ? Promise.resolve(initialSession) : studio.getInitial())
      .then((session) => {
        if (active) {
          adopt(session);
          setReady(true);
        }
      })
      .catch((error) => {
        notify(`打开失败：${String(error)}`);
        setReady(true);
      });
    return () => {
      active = false;
    };
  }, [adopt, notify, initialSession]);
  useEffect(() => {
    if (!ready || !studio.checkProjectLocation) return;
    let active = true;
    const check = () => void studio.checkProjectLocation!().then(result => {
      if (active && result.path === projectPath) setLocationMissing(result.missing);
    }).catch(() => { /* A temporary filesystem error must not reset editor state. */ });
    check();
    const timer = setInterval(check, 5000);
    window.addEventListener('focus', check);
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', check); };
  }, [ready, projectPath]);
  useEffect(() => {
    if (!ready || !projectPath || !studio.extensionStorage) return;
    let active = true, checking = false, reported = '';
    const check = async () => {
      if (checking || closingRef.current || extensionLock.current) return;
      const snapshot = history.getProject();
      const hasSharedMedia = snapshot.assets.some(asset => assetFiles(asset).some(isExtensionMediaPath))
        || snapshot.extensions?.installed.some(record => record.resources.some(resource => resource.kind === 'asset' && assetFiles(resource.baseline).some(isExtensionMediaPath)));
      if (!hasSharedMedia) return;
      checking = true;
      try {
        const result = await studio.extensionStorage!(snapshot);
        if (!active || history.getProject().id !== snapshot.id) return;
        const signature = result.problems.join('\n');
        if (signature && signature !== reported) notify(`有 ${result.problems.length} 个扩展文件缺失或已改变，请打开「扩展 → 本项目使用」检查。原文件不会自动覆盖。`);
        reported = signature;
      } catch (error) {
        if (active) {
          const message = errorMessage(error);
          if (message !== reported) notify(`未能检查扩展文件：${message}`);
          reported = message;
        }
      } finally { checking = false; }
    };
    void check();
    window.addEventListener('focus', check);
    return () => { active = false; window.removeEventListener('focus', check); };
  }, [ready, projectPath, notify]);
  useEffect(() => {
    if (!ready || !projectPath || !studio.discoverAssets || projectBrowser) return;
    let active = true;
    const discover = async () => {
      const snapshot = history.getProject(), identity = extensionSession.current;
      try {
        const result = await studio.discoverAssets!(assetDiscoveryInput(snapshot));
        const accept = () => {
          if (active && result && identity === extensionSession.current && history.getProject().id === snapshot.id) {
            const known = new Set(history.getProject().assets.map(asset => asset.id));
            const added = result.assets.filter(asset => !known.has(asset.id));
            if (added.length && commit('发现目录中的素材', draft => mergeImportedAssets(draft, result, snapshot), { separate: true })) notify(`已发现 ${added.length} 项新素材`);
          }
        };
        // The scanner remembers discovered files. Keep a late result so a
        // cancelled close can apply it instead of losing it until restart.
        if (closingRef.current || extensionLock.current || projectTransition.current) resumeDiscovery.current = accept;
        else accept();
      } catch { /* A missing drive or an in-progress file copy is retried on the next scan. */ }
    };
    const scan = () => {
      if (pendingDiscovery.current || closingRef.current || extensionLock.current || projectTransition.current) return;
      const pending = pendingDiscovery.current = discover();
      void pending.finally(() => { if (pendingDiscovery.current === pending) pendingDiscovery.current = undefined; });
    };
    void scan();
    const timer = setInterval(() => void scan(), 5000);
    window.addEventListener('focus', scan);
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', scan); };
  }, [ready, projectPath, projectBrowser, commit, notify]);
  const previousSelectionProject = useRef(project);
  useEffect(() => {
    const previous = previousSelectionProject.current;
    previousSelectionProject.current = project;
    if (view === 'text') return;
    const selectedSceneId = project.scenes.some((scene) => scene.id === sceneId) ? sceneId : project.scenes[0]?.id ?? '';
    if (selectedSceneId !== sceneId) setSceneId(selectedSceneId);
    if (!project.nodes.some((n) => n.id === nodeId)) {
      const node = project.nodes.find((n) => n.sceneId === selectedSceneId);
      setNodeId(node?.id);
      setLineId(undefined);
      return;
    }
    const selectedLineId = moduleLineSelection(project, nodeId, lineId, previous);
    if (selectedLineId !== lineId) setLineId(selectedLineId);
  }, [project, sceneId, nodeId, lineId, view]);
  useEffect(() => {
    if (library === 'scenes' && (view === 'script' || view === 'text' || view === 'storyFlow')) {
      setStoryMode(view);
      if (ready) try { localStorage.setItem(`vns:story-mode:${project.id}`, view); } catch { /* Optional view preference. */ }
    }
  }, [view, library, ready, project.id]);
  useEffect(() => {
    // Unapplied source protects story editing, not independent resources. A
    // module may temporarily invalidate a text call while its interface is fixed.
    if (textDraft && library === "scenes" && (view === "script" || view === "flowchart" || view === 'storyFlow')) setView("text");
  }, [textDraft, library, view]);

  const beginOperation = (label: string, report?: AiEditorReporter) => {
    if (!closeReady.current) { report?.({ status: 'failed', message: '正在打开工程，请稍后再试。' }); return false; }
    if (closingRef.current) {
      const message = '主编辑器正在关闭，请等待关闭完成或取消后再试。';
      report?.({ status: 'failed', message });
      return false;
    }
    if (operation.current) {
      const message = `正在${operation.current}，请等待完成后再试。`;
      setBusyNotice(message);
      report?.({status:'failed',message});
      return false;
    }
    // React state updates are deferred; the ref also blocks a second operation
    // started by another event before the next render.
    operation.current = label;
    setBusyNotice(""); setBusy(label);
    return true;
  };
  const endOperation = () => { operation.current = ""; setBusyNotice(""); setBusy(""); };
  async function run(label: string, task: () => Promise<void>, report?: AiEditorReporter) {
    if (!beginOperation(label, report)) return;
    try {
      await task();
    } catch (error) {
      const message = errorMessage(error);
      setLog(message);
      setProblemsOpen(true);
      notify(`${label}失败：${message}`);
      report?.({status:'failed',message:message.slice(0,6000)});
    } finally {
      endOperation();
    }
  }
  const persistCurrent = async (saveAs = false) => {
    flushActiveEdit();
    history.checkpoint();
    const snapshot = history.getProject(), identity = extensionSession.current;
    const session = await studio.save(snapshot, saveAs || !projectPath, { project: snapshot, projectDirty: history.isDirty() });
    if (!session) return;
    if (identity !== extensionSession.current || session.project.id !== snapshot.id) throw new Error('保存期间工程已切换，未改变当前工程的保存状态。');
    const saved = history.acceptAssetRelocations(snapshot, session.assetRelocations, session.project.schemaVersion);
    history.markSaved(saved, session.diskRevision);
    setProjectPath(session.path); setEditingTemplate(session.template); setLocationMissing(!!session.locationMissing);
    if (session.compatibilityNotice) { setLog(session.compatibilityNotice); setProblemsOpen(true); }
    return { session, saved };
  };
  const save = async (saveAs = false, report?: AiEditorReporter) => {
    let completed = false;
    await run('保存工程', async () => {
      const result = await persistCurrent(saveAs);
      if (!result) { report?.({ status: 'cancelled', message: '已取消保存工程。' }); return; }
      completed = true;
      const { resourceReport: resources, compatibilityNotice } = result.session;
      notify(compatibilityNotice ?? (resources ? `工程已保存；已同步 ${resources.moved} 项素材目录${resources.skipped.length ? `，${resources.skipped.length} 项文件缺失，保留原路径` : ''}${resources.retained.length ? `，${resources.retained.length} 个旧文件暂未移除` : ''}` : '工程已保存'));
      report?.({ status: 'completed', message: '工程已保存。' });
    }, report);
    return completed;
  };
  const closeExtensions = () => {
    if (operation.current) return;
    extensionLock.current = false; setExtensionDialog(false);
    const discovered = resumeDiscovery.current; resumeDiscovery.current = undefined; discovered?.();
    requestAnimationFrame(() => extensionButton.current?.focus());
  };
  const openExtensions = (packageId?: string) => {
    if (!ready || !studio.applyExtension || extensionLock.current || operation.current || closingRef.current) return;
    if (studio.openExtensionWindow) {
      flushSync(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
      void studio.openExtensionWindow(extensionContextRef.current, packageId).catch(error => notify(`扩展窗口未能打开：${errorMessage(error)}`));
      return;
    }
    if (editingTemplate) { notify('请从模板新建作品，再为作品添加扩展。'); return; }
    if (locationMissing) { notify('请先重新定位工程，再管理扩展。'); return; }
    flushSync(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
    extensionLock.current = true; setInitialExtensionId(packageId);
    setExtensionDialog(true);
  };
  const applyExtension = async (command: ExtensionCommand, manifest?: ExtensionManifest, mount?: ExtensionMountRequest) => {
    if (editingTemplate || locationMissing) throw new Error('请从普通作品添加扩展，并确认工程位置可用。');
    const snapshot = history.getProject(), context = extensionContextRef.current;
    if (snapshot !== context.project) throw new Error('作品已改变，请重新核对影响预览。');
    if (!beginOperation('应用扩展更改')) throw new Error('工程正在处理其他操作，请稍后再试。');
    try {
      const prepared = mount ? await (async () => {
        if (!studio.applyExtension) throw new Error('此环境不能应用开发包。');
        await studio.updateExtensionWindowContext?.(context);
        const result = await studio.applyExtension(snapshot, command, projectPath ?? '', manifest, mount);
        return { project: result.project, message: result.compatibilityNotice };
      })() : await studio.prepareExtension?.(snapshot, command, projectPath, manifest);
      if (!prepared) throw new Error('此环境不能应用扩展更改。');
      if (history.getProject() !== snapshot || prepared.project.id !== snapshot.id) throw new Error('准备期间作品已变化，未应用扩展，请重新核对。');
      if (!mount || !sameProjectValue(prepared.project, snapshot)) {
        const accepted = history.commitPrepared('管理项目扩展', () => prepared.project, { separate: true, bypassExtensionEditGuard: true });
        if (!accepted) throw new Error('未能应用扩展修改，当前编辑内容已保留。');
      }
      const message = prepared.message || '扩展更改已应用，可撤销。';
      notify(message);
      return message;
    } finally { endOperation(); }
  };
  const extensionAction = useRef<(action: ExtensionWindowAction, requestId: number) => Promise<ExtensionWindowResult>>(async () => ({ status: 'failed', message: '编辑器尚未准备就绪。' }));
  extensionAction.current = async (action, requestId) => {
    const context = extensionContextRef.current;
    if (action.sessionKey !== context.sessionKey || action.revision !== context.revision || history.getProject() !== context.project) throw new Error('作品已变化，请重新核对影响预览。');
    if (extensionLock.current || operation.current || closingRef.current) throw new Error('主编辑器正在处理其他操作，请稍后再试。');
    if (action.kind === 'save' ? !context.canSave : !!context.blockedReason) throw new Error(context.blockedReason || '当前作品无需保存。');
    if (action.kind === 'open-workspace') {
      if (document.querySelector('dialog:modal, [aria-modal="true"]')) throw new Error('请先完成主编辑器中的对话框操作。');
      openExtensionWorkspace(action.packageId, action.resourceId);
      return { status: 'completed' };
    }
    extensionLock.current = true;
    flushSync(() => setExtensionProcessing(true));
    try {
      if (action.kind === 'save') {
        let failure = '';
        const saved = await save(false, result => { if (result.status === 'failed') failure = result.message; });
        if (failure) throw new Error(failure);
        return { status: saved ? 'completed' : 'cancelled', message: saved ? '工程已保存，请重新核对扩展内容。' : '已取消保存，编辑内容保留。' };
      }
      if (action.kind === 'apply') {
        const message = await applyExtension(action.command, action.manifest, action.mount);
        return { status: 'completed', message };
      }
      if (action.kind === 'editor-plugin-run') {
        if (!studio.runEditorPlugin) throw new Error('此环境不能运行编辑器工具。');
        await studio.updateExtensionWindowContext?.(context);
        const editorPluginPreview = await studio.runEditorPlugin(action.manifest, action.fingerprint, action.commandId, action.values, { sessionKey: context.sessionKey, revision: context.revision }, requestId);
        if (extensionContextRef.current.sessionKey !== context.sessionKey || extensionContextRef.current.revision !== context.revision) throw new Error('作品已变化，请重新运行工具。');
        return { status: 'completed', editorPluginPreview };
      }
      if (action.kind === 'editor-plugin-apply') {
        if (!studio.takeEditorPluginPreview) throw new Error('此环境不能应用编辑器工具修改。');
        const snapshot = history.getProject();
        await studio.updateExtensionWindowContext?.(context);
        const prepared = await studio.takeEditorPluginPreview(action.token, { sessionKey: context.sessionKey, revision: context.revision });
        if (history.getProject() !== snapshot || extensionContextRef.current.sessionKey !== context.sessionKey || extensionContextRef.current.revision !== context.revision) throw new Error('作品已变化，请重新核对工具修改。');
        const accepted = history.commitPrepared('应用编辑器工具修改', () => prepared.project, { separate: true });
        if (!accepted) return { status: 'cancelled', message: '已取消，作品保持不变。请重新运行工具以生成预览。' };
        notify(prepared.message);
        return { status: 'completed', message: prepared.message };
      }
      if (action.kind === 'editor-plugin-enable') {
        if (!studio.setEditorPluginEnabled) throw new Error('此环境不能调整编辑器工具。');
        return { status: 'completed', editorPluginInfo: await studio.setEditorPluginEnabled(action.manifest, action.fingerprint, action.enabled) };
      }
      if (action.kind === 'editor-plugin-import' || action.kind === 'editor-plugin-create' || action.kind === 'editor-plugin-publish') {
        if (!beginOperation('处理编辑器工具')) throw new Error('请等待主编辑器完成当前操作。');
        try {
          if (action.kind === 'editor-plugin-create') {
            if (!studio.createEditorPlugin) throw new Error('此环境不能创建工具源码。');
            const directory = await studio.createEditorPlugin();
            return { status: directory ? 'completed' : 'cancelled', directory };
          }
          const processPlugin = action.kind === 'editor-plugin-import' ? studio.addEditorPluginSource : studio.publishEditorPlugin;
          if (!processPlugin) throw new Error('此环境不能读取或制作编辑器工具。');
          const editorPluginInfo = await processPlugin();
          return editorPluginInfo ? { status: 'completed', editorPluginInfo } : { status: 'cancelled' };
        } finally { endOperation(); }
      }
      if (!beginOperation(action.kind === 'export' ? '制作扩展' : action.kind === 'development-settings' ? '保存开发配置' : '补齐扩展素材')) throw new Error('请等待主编辑器完成当前操作。');
      try {
        const snapshot = history.getProject();
        await studio.updateExtensionWindowContext?.(context);
        if (action.kind === 'export') {
          if (!studio.exportExtension) throw new Error('此环境不能制作扩展。');
          const directory = await studio.exportExtension(snapshot, action.selection, action.metadata);
          return { status: directory ? 'completed' : 'cancelled', directory };
        }
        if (action.kind === 'development-settings') {
          if (!studio.saveExtensionDevelopmentSettings) throw new Error('此环境不能保存开发配置。');
          return { status: 'completed', developmentSettings: await studio.saveExtensionDevelopmentSettings(snapshot, action.selection, action.metadata) };
        }
        if (!studio.repairExtensionMedia) throw new Error('此环境不能补齐扩展素材。');
        return { status: 'completed', repair: await studio.repairExtensionMedia(snapshot, action.packageId) };
      } finally { endOperation(); }
    } finally {
      extensionLock.current = false;
      flushSync(() => setExtensionProcessing(false));
      await studio.updateExtensionWindowContext?.(extensionContextRef.current);
      const discovered = resumeDiscovery.current; resumeDiscovery.current = undefined; discovered?.();
    }
  };
  useEffect(() => studio.onExtensionWindowAction?.(async (action, requestId) => {
    flushSync(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
    return extensionAction.current(action, requestId);
  }), []);
  const withProjectLeave = async (action: string, proceed: () => Promise<void>, browsing = false) => {
    flushActiveEdit();
    projectTransition.current = true;
    try {
      await pendingDiscovery.current;
      const discovered = resumeDiscovery.current;
      resumeDiscovery.current = undefined;
      discovered?.();
      history.checkpoint();
      const snapshot = history.getProject();
      if (history.isDirty()) {
        const choice = await new Promise<ProjectLeaveChoice>(respond => setLeavePrompt({ name: snapshot.name, action, browsing, respond }));
        if (choice === 'cancel') return;
        if (history.getProject() !== snapshot) { notify('确认期间工程发生了修改，请重新操作。'); return; }
        if (choice === 'save') {
          if (!await persistCurrent()) return;
          if (history.isDirty()) { notify('保存期间工程又有修改，已保留当前编辑内容。'); return; }
        }
      }
      await proceed();
    } finally {
      projectTransition.current = false;
    }
  };
  const respondToProjectLeave = (choice: ProjectLeaveChoice) => {
    if (!leavePrompt) return;
    setLeavePrompt(undefined);
    leavePrompt.respond(choice);
  };
  const openProjectBrowser = (section: ProjectBrowserSection) => {
    const action = section === 'templates' ? '返回模板库' : '打开项目窗口';
    return void run(action, () => withProjectLeave(action, async () => {
      if (!await play.leaveProject()) return;
      setProjectBrowser(section);
    }, true));
  };
  const relocateCurrent = () => {
    return void run('重新定位工程', async () => {
      if (!projectPath || !studio.relocateProject) return;
      const base = history.getProject();
      const next = await studio.relocateProject(projectPath, {
        project: base,
        projectDirty: history.isDirty(),
      });
      if (!next) return;
      history.acceptRelocation(base, next);
      setProjectPath(next.path); setLocationMissing(false); setEditingTemplate(next.template);
      notify('已连接到新位置，当前编辑内容已保留');
    });
  };
  const open = () => run('打开工程', () => withProjectLeave('打开其他工程', async () => {
      const session = await studio.open();
      if (session) adopt(session);
    }));
  const acceptImport = (label: string, snapshot: Project, identity: number, session: ProjectSession) => {
    if (identity !== extensionSession.current || history.getProject().id !== snapshot.id || session.project.id !== snapshot.id) throw new Error('导入期间工程已切换，未改变当前工程。');
    const changes = discoveredAssetChanges(snapshot, session.project);
    if (commit(label, draft => mergeImportedAssets(draft, changes, snapshot), { separate: true }) === false) throw new Error('素材修改未应用，当前工程内容已保留。');
    setProjectPath(session.path);
    return changes.assets;
  };
  const importAssets = (spine = false, keepWorkspace = false, options?: AssetImportOptions, reportResult?: AiEditorReporter) =>
    run("导入素材", async () => {
      if (spine && !studio.importSpine) throw new Error('请使用 Windows 桌面版导入骨骼动画素材。');
      const snapshot = history.getProject(), identity = extensionSession.current;
      const session = await (spine ? studio.importSpine!(snapshot, options) : studio.importAssets(snapshot, options));
      if (session) {
        const importedId = acceptImport('导入素材', snapshot, identity, session).at(-1)?.id;
        if (importedId && keepWorkspace && library === 'assets') setContentFocus({ assetId: importedId, request: Date.now() });
        if (!keepWorkspace) { revealWorkspace('assets'); setLibrary("assets"); setView('script'); }
        if (importedId && !keepWorkspace) setResource({ kind: "asset", id: importedId });
        const report = session.importReport;
        if (report?.errors.length) { setLog(report.errors.join('\n')); setProblemsOpen(true); }
        notify(report ? `已导入 ${report.imported} 项${report.duplicates ? `，跳过 ${report.duplicates} 项重复素材` : ''}${report.skipped ? `，忽略 ${report.skipped} 个非素材文件` : ''}${report.errors.length ? `，${report.errors.length} 项失败，见运行结果` : ''}` : '素材已导入');
        reportResult?.({status:report?.errors.length?'failed':'completed',message:report?`已导入 ${report.imported} 项，跳过 ${report.duplicates} 项重复素材，忽略 ${report.skipped} 个非素材文件；${report.errors.length} 项失败。${report.errors.join('；')}`.slice(0,6000):'素材已导入。'});
      } else reportResult?.({status:'cancelled',message:'已取消导入素材。'});
    }, reportResult);
  const importPickerAsset = async (options: AssetImportOptions) => {
    if (!beginOperation('导入项目外素材')) throw new Error(`正在${operation.current}，请等待完成后再导入。`);
    try {
      const snapshot = history.getProject(), identity = extensionSession.current;
      const result = await studio.importAssets(snapshot, options);
      if (!result) return;
      if (result.importReport?.errors.length) throw new Error(result.importReport.errors.join('；'));
      const added = acceptImport('导入项目外素材', snapshot, identity, result);
      const id = result.importReport?.assetIds?.[0] ?? added[0]?.id;
      return history.getProject().assets.find(asset => asset.id === id);
    } finally { endOperation(); }
  };
  const updateTextSource = (source: string, command = false) => {
    if (extensionLock.current) return;
    setRuntimeDiagnostics(previous => previous.length ? [] : previous);
    if (command) history.checkpoint();
    history.commitText(command ? '插入文本指令' : "文本剧本", source);
    if (command) history.checkpoint();
  };
  const commitStage: StageCommit = (label, edit) => {
    if (extensionLock.current) return;
    let result: ReturnType<StageCommit>;
    history.checkpoint();
    try {
      let changed: ReturnType<typeof stageEditedProject>;
      const next = history.commitPrepared(label, before => {
        changed = stageEditedProject(before, edit, readTextScript);
        return changed?.project;
      }, { separate: true });
      if (changed && next) {
        readTextScript.remember(next, changed.source, { ...changed.parsed, project: next });
        verifiedTextProjects.add(next);
        result = { source: changed.source, sourceMap: changed.sourceMap };
      }
    } catch (error) { notify(error instanceof Error ? error.message : '舞台修改未应用'); }
    history.checkpoint();
    return result;
  };
  const importText = (file?: File, report?: AiEditorReporter) =>
    run("导入文本", async () => {
      const imported = file && !studio.pathForFile ? { name: file.name, text: await file.text() } : await studio.importText(file ? studio.pathForFile?.(file) : undefined);
      if (!imported) {report?.({status:'cancelled',message:'已取消选择文本文件。'});return;}
      if(report)report(await new Promise<AiEditorResult>(resolve=>setTextExchange({imported,complete:resolve})));
      else setTextExchange({ imported });
    },report);
  const exportAiText = (mode: 'commands'|'dialogue'|'revision', report:AiEditorReporter) =>
    run('导出文本', async()=>{
      if(!studio.exportText)throw new Error('当前环境不支持文本文件导出。');
      const snapshot=history.getProject();
      const destination=await studio.exportText(snapshot,mode);
      if(!destination){report({status:'cancelled',message:'已取消导出文本。'});return;}
      const message='文本已导出：'+destination+(mode==='commands'?'':'；已同时保存对白对应表。');
      notify(message);report({status:'completed',message});
    },report);
  const applyParsedText = (result: TextParseResult, source: string): boolean => {
      if (result.issues.some((issue) => issue.severity === "error")) {
        reportTextErrors(result.issues);
        return false;
      }
      const accepted = history.commit("应用文本剧本", (draft) => {
        // Keep project identity, assets, UI and layout; text owns the story graph.
        draft.name = result.project.name;
        draft.chapters = result.project.chapters;
        draft.scenes = result.project.scenes;
        draft.nodes = result.project.nodes;
        draft.entryId = result.project.entryId;
        draft.characters = result.project.characters;
        draft.variables = result.project.variables;
        draft.effects = result.project.effects;
        // Text directives can select a reusable UI instance. Keep the authored
        // component library while applying that explicit selection.
        draft.ui.activeInstanceId = result.project.ui.activeInstanceId;
        draft.scriptText = currentScriptText(refreshTextReferenceNames(result.project, source), result.project.scriptText?.sourceName ?? draft.scriptText?.sourceName);
      });
      if (accepted === false) return false;
      setRuntimeDiagnostics(result.issues);
      setProblemsOpen(result.issues.length > 0);
      const first = result.project.nodes.find(node => node.id === nodeId) ?? result.project.nodes.find((node) => node.kind === "passage") ?? result.project.nodes[0];
      if (first) {
        setSceneId(first.sceneId);
        setNodeId(first.id);
        setLineId(first.kind === "passage" ? first.lines.find(line => line.id === lineId)?.id ?? first.lines[0]?.id : undefined);
      }
      notify(result.issues.length ? `文本已应用，有 ${result.issues.length} 条提示` : "文本已应用到项目");
      return true;
  };
  const applyText = (_result: TextParseResult, source: string) =>
    run("应用文本", async () => {
      // The preview parse may intentionally lag behind the input while the
      // author is typing. Always validate and apply the latest source here.
      const current = history.getProject();
      applyParsedText(applyTextScript(current, source, current.scriptText?.sourceName), source);
    });
  const synchronizeText = () => {
    const current = history.getProject();
    if (!current.scriptText || !hasTextDraft(current, readTextScript)) return true;
    const source = current.scriptText.content;
    return applyParsedText(readTextScript(current, source), source);
  };
  const changeView = (next: EditorView) => {
    flushActiveEdit();
    if (playOpen) backFromPreview();
    if (next === view && library === 'scenes' && next !== 'blueprint') { revealWorkspace(['text', 'storyFlow'].includes(next) ? 'script' : next); return true; }
    if ((next === "script" || next === "flowchart" || next === 'storyFlow') && !synchronizeText()) return false;
    if (next === 'storyFlow' && view !== 'storyFlow' && nodeId) {
      const previous = readStoryFlowSession(project, 'editor');
      if (previous.selectedStoryId && previous.selectedStoryId !== nodeId) setStoryFlowFocus(current => ({ nodeId, request: (current?.request ?? 0) + 1 }));
    }
    if (next === 'blueprint') {
      setBlueprintFocus(undefined);
      setBlueprintEntryRequest(previous => previous + 1);
      const previous = projectGraphs(project).find(graph => graph.id === performanceTarget?.graphId);
      setPerformanceTarget(previous && !isTimelineComponent(previous) ? { ...performanceTarget!, editorMode: 'graph' } : undefined);
    }
    if (next === 'text' && view !== 'text') {
      const parsed = readTextScript(project, readTextSource());
      const location = parsed.sourceMap.find(item => !item.reference && item.nodeId === nodeId && item.lineId === lineId && item.actionCount === undefined) ?? parsed.sourceMap.find(item => !item.reference && item.nodeId === nodeId);
      const line = location?.sourceLine ?? parsed.nodeLocations.find(item => item.nodeId === nodeId)?.sourceLine;
      if (line) setTextFocusLine(previous => ({ line, request: (previous?.request ?? 0) + 1 }));
    }
    setView(next);
    revealWorkspace(['text', 'storyFlow'].includes(next) ? 'script' : next);
    setLibrary("scenes");
    setResource(undefined);
    setSettings(false);
    return true;
  };
  function handleResult(result: RunResult, success: string) {
    setRuntimeDiagnostics(result.diagnostics);
    setLog(result.log);
    setProblemsOpen(!result.ok);
    notify(
      result.ok
        ? result.outputPath
          ? `${success}：${result.outputPath}`
          : success
        : "存在问题，请查看下方结果",
    );
  }
  const reportTextErrors = (issues: TextIssue[]) => {
    setRuntimeDiagnostics(issues);
    setProblemsOpen(true);
    setView("text");
    setLibrary("scenes");
    setResource(undefined);
    const first = issues.find((issue) => issue.severity === "error");
    if (first) setTextFocusLine((previous) => ({ line: first.sourceLine, request: (previous?.request ?? 0) + 1 }));
    notify("文本存在错误，请修正后再继续");
  };
  function playableProject(snapshot = history.getProject()): Project | undefined {
    const parsed = prepareStoryForPlayback(snapshot);
    if (parsed.issues.some((issue) => issue.severity === "error")) {
      reportTextErrors(parsed.issues);
      return;
    }
    return parsed.project;
  }
  const exportGame = (report?: AiEditorReporter, signingId?: string) => {
    return run("导出游戏", async () => {
      flushActiveEdit();
      const current = playableProject();
      if (!current) { report?.({status:'failed',message:'文本存在错误，无法导出。'}); return; }
      const result = await studio.exportGame(current, signingId);
      if (result) { handleResult(result, "游戏已导出"); report?.({status:result.ok?'completed':'failed',message:(result.ok?'游戏已导出：'+(result.outputPath??''):result.diagnostics.filter(d=>d.severity==='error').map(d=>d.message).join('；')||result.log||'导出失败。').slice(0,6000)}); } else report?.({status:'cancelled',message:'已取消导出游戏。'});
    }, report);
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (closingRef.current || projectTransition.current || projectBrowser || extensionLock.current || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (newDialog || nameDialog || helpOpen) {
        if (event.key === 'F5' || event.key === 'F6' || (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.preventDefault();
        return;
      }
      if (event.key === 'F5' || event.key === 'F6') {
        event.preventDefault();
        if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || previewBlocked) return;
        play.shortcut(event.key, event.shiftKey);
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        void save(event.shiftKey);
      } else {
        const command = historyShortcut(event);
        if (!command) return;
        const target = event.target;
        // UI property values use the same history as canvas transforms. Text
        // fields and editor-only controls keep their native typing history,
        // except value editors explicitly opting into project history.
        const uiValue = view === 'ui' && target instanceof HTMLInputElement
          && !!target.closest('.ui-inspector, .blueprint-properties, .ui-toolbar-popover')
          && (target.dataset.uiHistory === 'true' || ['number', 'range', 'checkbox', 'radio', 'color'].includes(target.type)
            && (target.type !== 'number' || target.value.trim() !== '' && Number.isFinite(target.valueAsNumber)));
        const projectValue = target instanceof HTMLElement && target.dataset.projectHistory === 'true';
        if (!projectValue && (target instanceof HTMLInputElement && !uiValue || target instanceof HTMLTextAreaElement
          || target instanceof HTMLElement && target.isContentEditable)) return;
        event.preventDefault();
        command === 'redo' ? redo() : undo();
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  });

  const selectNode = (id: string, selectedLine?: string) => {
    const node = history.getProject().nodes.find((n) => n.id === id);
    if (!node) return;
    setGameFlowFocus(undefined);
    setSceneId(node.sceneId);
    setNodeId(id);
    setLineId(
      selectedLine ?? (node.kind === "passage" ? node.lines[0]?.id : undefined),
    );
    setResource(undefined);
    setSettings(false);
  };
  const selectTextLocation = useCallback((selection: { sceneId: string; nodeId: string; lineId?: string }) => {
    setGameFlowFocus(undefined);
    setSceneId(selection.sceneId); setNodeId(selection.nodeId); setLineId(selection.lineId);
  }, []);
  const openStoryNodeText = (id: string) => {
    flushActiveEdit();
    const snapshot = history.getProject();
    if (!snapshot.nodes.some(node => node.id === id)) return;
    const parsed = readTextScript(snapshot, snapshot.scriptText?.content ?? writeProjectText(snapshot));
    const sourceLine = parsed.nodeLocations.find(location => location.nodeId === id)?.sourceLine
      ?? parsed.sourceMap.find(location => !location.reference && location.nodeId === id)?.sourceLine;
    selectNode(id);
    revealWorkspace('script'); setView('text'); setLibrary('scenes');
    if (sourceLine) setTextFocusLine(previous => ({ line: sourceLine, request: (previous?.request ?? 0) + 1 }));
  };
  const selectScene = (id: string) => {
    setGameFlowFocus(undefined);
    setNavigation([]);
    setSceneId(id);
    if (view === 'script') setModuleRevealRequest(request => request + 1);
    const first =
      project.nodes.find((n) => n.sceneId === id && n.kind === "passage") ??
      project.nodes.find((n) => n.sceneId === id);
    if (first) selectNode(first.id);
    else {
      setNodeId(undefined);
      setLineId(undefined);
    }
    setLibrary("scenes");
    setResource(undefined);
    setSettings(false);
  };
  const selectResource = (next?: ResourceSelection) => {
    setResource(next);
    setSettings(false);
  };
  const locateUiParameter = (id: string) => {
    if (!history.getProject().variables.some(variable => variable.id === id)) { notify('来源参数已不在当前工程中，未跳转。'); return; }
    flushActiveEdit();
    if (playOpen) backFromPreview();
    revealWorkspace('variables');
    setParameterSetFocus(undefined); setResourceFocus(value => value + 1);
    setLibrary('variables'); setView('script'); setResource({ kind: 'variable', id }); setSettings(false);
  };
  const changeLibrary = (next: LibraryKind) => {
    flushActiveEdit();
    if (playOpen) backFromPreview();
    setLibrary(next);
    revealWorkspace(next);
    setView('script');
    setSettings(false);
    setResource(undefined);
    return true;
  };
  const openEditorPage = (id: string, presetId?: string) => {
    flushActiveEdit();
    if (workspaceNavigation.session !== extensionSession.current || !availableEditorPageIds(history.getProject()).has(id)) return false;
    if (playOpen) backFromPreview();
    workspaceNavigation.openEditorPage(id, presetId);
    setLibrary('editorPages'); setView('script'); setSettings(false); setResource(undefined);
    return true;
  };
  const openExtensionWorkspace = (packageId: string, resourceId: string) => {
    const current = history.getProject();
    const owner = current.extensions?.installed.find(item => item.id === packageId);
    const resource = owner?.resources.find(item => item.id === resourceId);
    if (resource?.kind === 'dataTable' && owner?.idMap[resourceId] === resource.projectId && current.dataTables?.some(table => table.id === resource.projectId)) {
      openTable(resource.projectId);
      return;
    }
    const entries = readExtensionCapabilities(current).byPackage.get(packageId);
    const entry = entries?.find(item => item.resourceId === resourceId && item.visible);
    if (!entry || (entry.kind !== 'editorPage' && entry.kind !== 'gamePreset')) throw new Error('此扩展入口已隐藏或不可用，请重新检查已添加的内容。');
    const pageId = entry.kind === 'editorPage' ? entry.projectId : fallbackEditorPageId;
    if (!openEditorPage(pageId, entry.kind === 'gamePreset' ? entry.projectId : undefined)) throw new Error('此编辑页已更改，请重新打开扩展。');
    setContentOpen(false);
  };
  const openGameRuntime = (target?: GameRuntimeTarget) => {
    workspaceNavigation.openRuntime();
    changeLibrary('gameRuntime'); setGameRuntimeTarget(target); setContentOpen(false);
    return true;
  };
  const isPersistentUiTarget = (target: NonNullable<Diagnostic['ui']>) => target.page === 'custom' && !!target.customPageId && target.customPageId === history.getProject().gameRuntime?.pageId;
  const openPersistentUiTarget = (target: NonNullable<Diagnostic['ui']>, extra: Partial<GameRuntimeTarget> = {}) => {
    if (!isPersistentUiTarget(target)) return false;
    openGameRuntime({ uiComponentId: target.componentId, ...extra });
    return true;
  };
  const closeEditorPage = (id: string) => {
    closeWorkspace(`editor-page:${id}`);
  };
  const addNode = (choice: StoryNodeCreation) => {
    if (typeof choice === 'object') { insertGameCall(choice); return; }
    setGameFlowFocus(undefined);
    const node = createStoryNode(project, sceneId, choice);
    node.x =
      80 +
      (project.nodes.filter((n) => n.sceneId === sceneId).length % 3) * 290;
    node.y =
      80 +
      Math.floor(
        project.nodes.filter((n) => n.sceneId === sceneId).length / 3,
      ) *
        190;
    commit("添加节点", (p) => p.nodes.push(node));
    setNodeId(node.id);
    setLineId(node.kind === "passage" ? node.lines[0]?.id : undefined);
    setResource(undefined);
    setSettings(false);
  };
  const openLinkedNode = (target: string, sourceId = nodeId) => {
    if (sourceId) setNavigation(previous => [...previous, sourceId]);
    selectNode(target);
    setStoryFlowFocus(previous => ({ nodeId: target, request: (previous?.request ?? 0) + 1 }));
    setLibrary("scenes");
    setView("flowchart");
  };
  const useGamePreset = (presetId: string) => insertGameCall({ template: 'preset', id: presetId });
  const insertGameCall = (choice: GameCallTarget) => {
    if (!synchronizeText()) return false;
    const current = history.getProject();
    if (!gameCallResource(current, choice)) { notify('此玩法已不存在，请重新选择。'); return false; }
    const source = current.nodes.find(item => item.id === nodeId);
    const targetScene = source?.sceneId ?? current.scenes.find(item => item.id === sceneId)?.id ?? current.scenes[0]?.id;
    if (!targetScene) { notify('先添加一个小章节，再放入玩法。'); return false; }
    const node = createStoryNode(current, targetScene, choice);
    if (node.kind !== 'minigame') return false;
    node.x = (source?.x ?? 40) + 380;
    node.y = source?.y ?? 100;
    const neighbors = current.nodes.filter(item => item.sceneId === targetScene && Math.abs(item.x - node.x) < 380).sort((left, right) => left.y - right.y);
    for (const neighbor of neighbors) if (Math.abs(neighbor.y - node.y) < 320) node.y = neighbor.y + 320;
    const connected = source && ['start', 'passage', 'set', 'call'].includes(source.kind) && 'next' in source;
    if (connected) node.success = node.failure = node.cancel = source.next;
    if (commit('在剧本使用玩法', draft => {
      if (connected) draft.nodes = draft.nodes.map(item => item.id === source.id ? connectNode(item, 'next', node.id) : item);
      draft.nodes.push(node);
      addNodeToStoryGroup(draft, node.id, current.storyGroups?.find(group => source && group.nodeIds.includes(source.id))?.id);
    }, { separate: true }) === false) return false;
    openLinkedNode(node.id);
    if (!connected) notify('已添加玩法节点，请连接它的入口和后续剧情。');
    return true;
  };
  const createSubgraph = (groupId?: string, targetSceneId = sceneId, sourceId?: string) => setNameDialog({
    title: "新建可复用段落", value: "共同剧情",
    submit: name => {
      const chapterId = project.scenes.find(scene => scene.id === targetSceneId)?.chapterId;
      if (!chapterId) return;
      const graphScene = makeId("scene");
      const passage = newNode("passage", graphScene);
      const back = newNode("return", graphScene);
      const call = newNode("call", targetSceneId);
      if (passage.kind !== "passage" || call.kind !== "call") return;
      passage.name = name;
      passage.x = 40; passage.y = 100; passage.next = back.id;
      back.x = 350; back.y = 100;
      const source = project.nodes.find(node => node.id === sourceId && node.sceneId === targetSceneId && (groupId ? project.storyGroups?.find(group => group.id === groupId)?.nodeIds.includes(node.id) : !project.storyGroups?.some(group => group.nodeIds.includes(node.id))));
      call.name = `调用 · ${name}`;
      call.target = passage.id;
      call.next = source && "next" in source ? source.next : project.nodes.find(node => node.sceneId === targetSceneId && node.kind === "end")?.id;
      call.x = (source?.x ?? 0) + 310; call.y = source?.y ?? 100;
      commit("创建可复用段落", draft => {
        draft.scenes.push({ id: graphScene, chapterId, name });
        if (source && ["start", "passage", "set", "call"].includes(source.kind)) draft.nodes = draft.nodes.map(node => node.id === source.id ? connectNode(node, "next", call.id) : node);
        draft.nodes.push(call, passage, back);
        addNodeToStoryGroup(draft, call.id, groupId);
      });
      setSceneId(targetSceneId); setNodeId(call.id); setLineId(undefined); setResource(undefined); setSettings(false);
    },
  });
  const addScene = () => {
    const current = readStoryStructure(project).project;
    const chapterId = current.scenes.find(scene => scene.id === sceneId)?.chapterId ?? current.chapters[0]?.id;
    editDirectory('添加小章节', before => addStorySection(before, 'scene', `小章节 ${current.scenes.length + 1}`, chapterId));
  };
  const editDirectory = (label: string, edit: (before: Project) => TextParseResult & { sceneId?: string; nodeId?: string; lineId?: string }) => {
    try {
      let result: ReturnType<typeof edit> | undefined;
      if (history.commit(label, draft => { result = edit(draft); Object.assign(draft, result.project); }, { separate: true }) === false) return;
      if (!result) return;
      const current = result.project;
      const selected = current.nodes.find(node => node.id === (result!.nodeId ?? nodeId)) ?? current.nodes.find(node => node.sceneId === sceneId) ?? current.nodes[0];
      setSceneId(result.sceneId ?? selected?.sceneId ?? current.scenes[0]?.id ?? '');
      setNodeId(selected?.id); setLineId(result.lineId); setResource(undefined);
      setLibrary('scenes');
      const at = result.nodeLocations.find(location => location.nodeId === selected?.id);
      if (view === 'text' && at) setTextFocusLine({ line: at.sourceLine, request: Date.now() });
    } catch (error) { notify(error instanceof Error ? error.message : '目录修改未应用'); }
  };
  const addChapter = () =>
    setNameDialog({
      title: "新建章节",
      value: `第 ${readStoryStructure(project).project.chapters.length + 1} 章`,
      submit: (name) => {
        editDirectory('添加章节', before => addStorySection(before, 'chapter', name));
      },
    });
  const renameScene = (id: string) => {
    const scene = project.scenes.find((s) => s.id === id);
    if (scene)
      setNameDialog({
        title: "重命名小章节",
        value: scene.name,
        submit: (name) =>
          commit("小章节名称", (p) => {
            p.scenes.find((s) => s.id === id)!.name = name;
          }),
      });
  };
  const removeScene = (id: string) => {
    const scene = readStoryStructure(project).project.scenes.find((s) => s.id === id);
    if (scene && confirm(`删除小章节“${scene.name}”及其中所有剧情？`))
      editDirectory('删除小章节', before => deleteStorySection(before, 'scene', id));
  };
  const removeChapter = (id: string) => {
    const chapter = readStoryStructure(project).project.chapters.find(item => item.id === id);
    if (chapter && confirm(`删除章节“${chapter.name}”及其中所有小章节和剧情？可使用撤销恢复。`))
      editDirectory('删除章节', before => deleteStorySection(before, 'chapter', id));
  };
  const addResource = (kind: "character" | "variable", folderId?: string) => {
    const id = makeId(kind);
    commit(kind === "character" ? "添加角色" : "添加状态", (p) => {
      if (kind === "character")
        p.characters.push({
          id,
          name: `角色 ${p.characters.length + 1}`,
          color: ["#287b6d", "#ad5979", "#547cb5"][p.characters.length % 3],
          expressions: [],
        });
      else
        p.variables.push({
          id,
          name: `状态 ${p.variables.length + 1}`,
          type: "number",
          initial: 0,
          persistent: false,
          resetWithSettings: false,
        });
      if (folderId) moveContent(p, [kind + ':' + id], folderId);
    });
    setResource({ kind, id });
    setSettings(false);
  };
  const assetUrl = (id?: string) => {
    const asset = project.assets.find((a) => a.id === id);
    if (!asset) return undefined;
    const url = studio.assetUrl(asset.path);
    return url.startsWith('studio-asset:') ? `${url}?project=${encodeURIComponent(projectPath ?? project.id)}` : url;
  };
  const openStoryObject = (target: { objectId: string; componentId?: string }) => {
    if (!history.getProject().storyObjects?.some(object => object.id === target.objectId)) { notify('在场组件已移除。'); return; }
    if (playOpen) backFromPreview();
    setStoryObjectTarget(target);
  };
  const locate = (diagnostic: Diagnostic, fromPreview = false, eventFrame?: BlueprintTraceFrame, hotspotId?: string) => {
    if (diagnostic.storyObjectId) { openStoryObject({ objectId: diagnostic.storyObjectId }); return; }
    const parsed = applyTextScript(history.getProject(), readTextSource());
    const region = hotspotId && currentInteractionLocation(playProject, parsed.project, runtimePosition, hotspotId);
    if (hotspotId && (!region || region.nodeId !== diagnostic.nodeId)) {
      notify('互动区域或条件已改变，请重新试玩后定位。');
      return;
    }
    const eventLocation = eventFrame && currentObjectEventLocation(playProject, parsed.project, eventFrame);
    if (eventFrame && !eventLocation) {
      notify('对象指令或蓝图参数已改变，请重新试玩后定位。');
      return;
    }
    const { destination, label } = diagnosticLocation(parsed.project, diagnostic, parsed);
    if (fromPreview && destination?.kind !== 'gameFlow') {
      const current = previewLocation(parsed.project, diagnostic);
      if (!current || diagnostic.lineId && !current.line) {
        if (playOpen) backFromPreview();
        notify('这句剧情已经修改或删除，请重新运行以查看最新内容。');
        return;
      }
    }
    if (diagnostic.dataTable && !diagnostic.ui && project.dataTables?.some(table => table.id === diagnostic.dataTable?.tableId)) { openTable(diagnostic.dataTable.tableId); notify(label); return; }
    if (!destination && diagnostic.ui) { notify(label); return; }
    const sourceLine = diagnosticSourceLine(diagnostic, parsed);
    if (destination && playOpen) backFromPreview();
    if (destination?.kind === 'settings') {
      setSettingsSection('project'); setSettings(true);
    } else if (destination?.kind === 'gameFlow') {
      openGameFlow(destination.target.phase, destination.target.stepId);
    } else if (destination?.kind === 'ui') {
      if (openPersistentUiTarget(destination.target)) return;
      revealWorkspace('ui');
      if (diagnostic.code?.startsWith('preview.godot.')) setUiAdvanced(false);
      setLibrary('scenes'); setView('ui'); setResource(undefined); setSettings(false); setInspectorVisible(true);
      setUiPreviewInstance(destination.target.instanceId ?? ''); setUiId(destination.target.componentId);
      setUiFocus(previous => ({ target: destination.target, request: (previous?.request ?? 0) + 1, field: diagnostic.code === 'ui.button.unbound' ? 'action' : undefined }));
      notify('已定位：' + diagnosticLocation(parsed.project, diagnostic, parsed).label + ' · 在右侧属性中调整');
    } else if (destination?.kind === 'blueprint') {
      openBlueprint(destination.graphId, destination.nodeId);
    } else if (!eventLocation && sourceLine && (view === 'text' || !!diagnostic.sourceLine || destination?.kind === 'text')) {
      revealWorkspace('script');
      setView("text");
      setLibrary("scenes");
      setResource(undefined);
      setSettings(false);
      if (!studio.openAiWindow) setAiOpen(false);
      setTextFocusLine((previous) => ({ line: sourceLine, request: (previous?.request ?? 0) + 1 }));
    } else if (destination?.kind === 'asset') {
      revealWorkspace('assets');
      setLibrary("assets");
      selectResource({ kind: "asset", id: destination.assetId });
    } else if (destination?.kind === 'story') {
      setGameFlowFocus(undefined);
      if (!synchronizeText()) return;
      const node = parsed.project.nodes.find(node => node.id === destination.nodeId);
      if (!node) return;
      revealWorkspace(!fromPreview && view === 'flowchart' ? 'flowchart' : 'script');
      setLibrary("scenes"); setResource(undefined); setSettings(false);
      setView(fromPreview ? 'script' : view === 'storyFlow' ? 'storyFlow' : view === 'flowchart' ? 'flowchart' : 'script');
      if (fromPreview) setModuleRevealRequest(request => request + 1);
      else if (view === 'flowchart' || view === 'storyFlow') setStoryFlowFocus(previous => ({ nodeId: node.id, request: (previous?.request ?? 0) + 1 }));
      setSceneId(node.sceneId); setNodeId(node.id);
      setLineId(destination.lineId ?? (node.kind === 'passage' ? node.lines[0]?.id : undefined));
      setObjectEventReveal(eventLocation && { ...eventLocation, consumed: () => setObjectEventReveal(undefined) });
      setInteractionReveal(region ? { ...region, consumed: () => setInteractionReveal(undefined) } : undefined);
      if (fromPreview) return;
      setTimeout(
        () =>
          document
            .getElementById(
              diagnostic.lineId
                ? `line-${diagnostic.lineId}`
                : `node-${diagnostic.nodeId}`,
            )
            ?.scrollIntoView({ block: "center", behavior: "smooth" }),
        80,
      );
    }
  };
  const previewBlocked = !!projectBrowser || !!leavePrompt || newDialog || !!nameDialog || settings || helpOpen || !!textExchange
    || !!editorPageCreate || extensionDialog || extensionProcessing || closing || aiOpen && !studio.openAiWindow;
  const locatePreview = () => {
    if (playLocation) locate({ severity: 'warning', message: '', nodeId: playLocation.node.id, lineId: runtimePosition?.lineId }, true);
    else if (playOpen) backFromPreview();
  };
  const editInteractionArea = (nodeId: string, hotspotId: string) => {
    selectNode(nodeId);
    setInteractionReveal({ nodeId, hotspotId, field: 'area', consumed: () => setInteractionReveal(undefined) });
  };
  const locateObjectEvent = (frame: BlueprintTraceFrame) => {
    const debug = play.state.debug;
    if (previewBlocked || !debug || !play.isCurrent(debug.sessionId) || !frame.objectEvent) return;
    const { nodeId, lineId } = frame.objectEvent;
    locate({ severity: 'warning', message: '', nodeId, lineId }, true, frame);
  };
  useEffect(() => {
    if (!editRequested || !play.takeEditRequest(editRequested) || previewBlocked || closingRef.current || projectTransition.current) return;
    locatePreview();
  }, [editRequested]);
  useEffect(() => {
    if (!restartRequested || !play.takeRestartRequest(restartRequested) || previewBlocked || closingRef.current || projectTransition.current
      || extensionLock.current || operation.current || document.hidden || document.querySelector('dialog:modal, [aria-modal="true"]')) return;
    void play.restart();
  }, [restartRequested]);
  const openGameFlow = (phase: GameFlowPhase = 'beforeTitle', stepId?: string) => {
    if (!synchronizeText()) return;
    revealWorkspace('flowchart');
    const entry = project.nodes.find(node => node.id === project.entryId);
    if (entry) setSceneId(entry.sceneId);
    setLibrary('scenes'); setResource(undefined); setSettings(false); setView('flowchart');
    setGameFlowFocus(previous => ({ phase, stepId, request: (previous?.request ?? 0) + 1 }));
  };
  const locatePageUsage = (usage: UiPageUsage) => {
    if (usage.setting === 'menuShortcut' || usage.setting === 'systemPages') { setSettingsSection('interface'); setSettings(true); }
    else if (usage.phase) openGameFlow(usage.phase, usage.stepId);
    else if (usage.componentId && usage.pageId) locate({ severity: 'warning', message: '', ui: { page: usage.pageId.startsWith('ui:') ? usage.pageId.slice(3) as NonNullable<Diagnostic['ui']>['page'] : 'custom', customPageId: usage.pageId.startsWith('ui:') ? undefined : usage.pageId, componentId: usage.componentId, instanceId: usage.instanceId === 'base' ? undefined : usage.instanceId } });
    else if (usage.storyNodeId) locate({ severity: 'warning', message: '', nodeId: usage.storyNodeId, lineId: usage.lineId });
    else if (usage.graphId) openBlueprint(usage.graphId, usage.nodeId);
    else if (usage.pageId) locate({ severity: 'warning', message: '', ui: { page: usage.pageId.startsWith('ui:') ? usage.pageId.slice(3) as NonNullable<Diagnostic['ui']>['page'] : 'custom', customPageId: usage.pageId.startsWith('ui:') ? undefined : usage.pageId } });
  };
  const locateBlueprintUsage = (usage: BlueprintUsage) => {
    const target = usage.location;
    if (target.kind === 'sceneTrigger') {
      const current = history.getProject();
      const scene = target.prefabId ? current.scenes.find(item => item.objects?.some(object => object.prefabId === target.prefabId)) ?? current.scenes[0]
        : current.scenes.find(item => item.id === target.sceneId && item.objects?.some(object => object.id === target.objectId));
      if (!scene || target.prefabId && !current.scenePrefabs?.some(prefab => prefab.id === target.prefabId)) {
        notify('找不到触发区，请检查场景对象和预制体。');
        return;
      }
      setSceneTriggerTarget({ projectId: current.id, sceneId: scene.id, objectId: target.objectId, prefabId: target.prefabId });
      return;
    }
    if (target.kind === 'storyObject') { openStoryObject(target); return; }
    if (target.kind === 'gameRuntime') { openGameRuntime(target); return; }
    if (target.kind === 'blueprint') { openBlueprint(target.graphId, target.nodeId); return; }
    if (target.kind === 'story') { locate({ severity: 'warning', message: '', nodeId: target.nodeId, lineId: target.lineId }); return; }
    if (target.kind === 'ui') { locate({ severity: 'warning', message: '', ui: target.target }); return; }
    if (target.kind === 'gameFlow') { openGameFlow(target.phase, target.stepId); return; }
    if (target.kind === 'character') {
      if (!history.getProject().characters.some(character => character.id === target.characterId)) { notify('调用位置已不存在。'); return; }
      revealWorkspace('characters');
      setBlueprintVisits([]); setView('script'); setLibrary('characters'); setResource({ kind: 'character', id: target.characterId }); setSettings(false); setInspectorVisible(true);
    }
  };
  const locateParameterUsage = (usage: ParameterUsage) => {
    const target = usage.location;
    if (target.kind === 'story' && target.lineId && !hasTextDraft(history.getProject())) { locate({ severity: 'warning', message: '', nodeId: target.nodeId, lineId: target.lineId }); return; }
    if (target.kind === 'gameFlow') { openGameFlow(target.phase, target.stepId); return; }
    if (target.kind === 'storyObject') { openStoryObject(target); return; }
    if (target.kind === 'gameRuntime') { openGameRuntime(target); return; }
    if (target.kind === 'blueprint') { openBlueprint(target.graphId, target.nodeId); return; }
    if (target.kind === 'ui') { locate({ severity: 'warning', message: '', ui: target.target }); return; }
    if (target.kind === 'prefab') {
      if (!project.ui.prefabs?.some(prefab => prefab.id === target.prefabId)) { notify('引用的预制体已不存在。'); return; }
      revealWorkspace('ui');
      if (playOpen) backFromPreview();
      setLibrary('scenes'); setResource(undefined); setSettings(false); setUiAdvanced(false); setView('ui');
      setUiPrefabFocus(previous => ({ id: target.prefabId, request: (previous?.request ?? 0) + 1 }));
      return;
    }
    if (playOpen) backFromPreview();
    setLibrary('scenes'); setResource(undefined); setSettings(false);
    if (target.kind === 'text') {
      revealWorkspace('script');
      setView('text'); setTextFocusLine(previous => ({ line: target.sourceLine, request: (previous?.request ?? 0) + 1 }));
    } else {
      // Browsing a reference must not apply or replace a pending text draft.
      const current = history.getProject();
      const node = current.nodes.find(node => node.id === target.nodeId);
      if (!node) { notify('引用位置已不存在。'); return; }
      if (hasTextDraft(current)) {
        revealWorkspace('script');
        const parsed = readTextScript(current, current.scriptText!.content);
        const line = (target.lineId && parsed.sourceMap.find(location => location.nodeId === node.id && location.lineId === target.lineId)?.sourceLine)
          || parsed.nodeLocations.find(location => location.nodeId === node.id)?.sourceLine;
        setView('text');
        if (line) setTextFocusLine(previous => ({ line, request: (previous?.request ?? 0) + 1 }));
        else notify('这处结构化引用在未应用的文本中已改变，请先处理文本草稿。');
        return;
      }
      setGameFlowFocus(undefined); setSceneId(node.sceneId); setNodeId(node.id); setLineId(undefined);
      revealWorkspace('flowchart');
      setStoryFlowFocus(previous => ({ nodeId: node.id, request: (previous?.request ?? 0) + 1 }));
      setView('flowchart'); setInspectorVisible(true);
    }
  };
  const tabs = [
    { id: "script" as const, label: "剧本", Icon: MessageSquare },
    { id: "flowchart" as const, label: "流程图", Icon: GitBranch },
    { id: "blueprint" as const, label: "蓝图", Icon: Clapperboard },
    { id: "ui" as const, label: "界面", Icon: LayoutTemplate },
  ];
  const resourceTabs = [
    { id: 'assets' as const, label: '资源', Icon: FolderOpen },
    { id: 'characters' as const, label: '角色', Icon: UserRound },
    { id: 'variables' as const, label: '参数集', Icon: SlidersHorizontal },
  ];
  const activeWorkspaceId = library === 'scenes' ? ['text', 'storyFlow'].includes(view) ? 'script' : view : library === 'editorPages' ? `editor-page:${editorPageId}` : library;
  useEffect(() => {
    if (workspaceNavigation.workspaceEmpty && library === 'editorPages' || missingEditorPage) return;
    revealWorkspace(activeWorkspaceId);
    if (activeWorkspaceId === 'gameRuntime') workspaceNavigation.openRuntime();
  }, [workspaceNavigation.session, activeWorkspaceId]);
  const workspaceTabs = [
    ...tabs.map(tab => ({ ...tab, active: activeWorkspaceId === tab.id, select: () => changeView(tab.id === 'script' ? storyMode : tab.id) })),
    ...resourceTabs.map(tab => ({ ...tab, active: activeWorkspaceId === tab.id, select: () => changeLibrary(tab.id) })),
    ...(runtimeWorkspaceOpen || library === 'gameRuntime' && !workspaceEmpty ? [{ id: 'gameRuntime', label: gameRuntimeDisplayName(project.gameRuntime), Icon: Settings2, active: library === 'gameRuntime', select: () => openGameRuntime() }] : []),
    ...editorPageTabs.map(id => ({ id: `editor-page:${id}`, label: id === fallbackEditorPageId ? '全部玩法' : project.editorPages?.find(page => page.id === id)?.name ?? (removedEditorPage?.id === id ? removedEditorPage.name + '（已移除）' : '已移除的编辑页'), Icon: LayoutTemplate, active: library === 'editorPages' && editorPageId === id, select: () => openEditorPage(id) })),
  ].filter(tab => !closedWorkspaces.includes(tab.id));
  const previousWorkspaceIds = useRef<string[]>([]);
  useLayoutEffect(() => {
    const ids = workspaceTabs.map(tab => tab.id);
    if (!missingEditorPage) {
      previousWorkspaceIds.current = ids;
      return;
    }
    const order = previousWorkspaceIds.current.filter(id => id === activeWorkspaceId || ids.includes(id));
    const nextId = workspaceCloseNeighbor(readWorkspaceOrder(order), activeWorkspaceId) ?? ids[0];
    const editor = editorPageTabs.find(id => `editor-page:${id}` === nextId);
    const resource = resourceTabs.find(tab => tab.id === nextId);
    const viewTab = tabs.find(tab => tab.id === nextId);
    if (editor) workspaceNavigation.openEditorPage(editor);
    else if (resource) setLibrary(resource.id);
    else if (nextId === 'gameRuntime') setLibrary('gameRuntime');
    else if (viewTab) {
      setLibrary('scenes');
      setView(viewTab.id === 'script' ? storyMode : viewTab.id);
    }
    workspaceNavigation.closeWorkspace(activeWorkspaceId, !nextId);
  });
  const closeWorkspace = (id: string) => {
    flushActiveEdit();
    if (!workspaceTabs.some(tab => tab.id === id)) return;
    let empty = false;
    if (activeWorkspaceId === id) {
      const nextId = workspaceCloseNeighbor(readWorkspaceOrder(workspaceTabs.map(tab => tab.id)), id);
      const next = workspaceTabs.find(tab => tab.id === nextId);
      if (next && next.select() === false) return;
      empty = !next;
    }
    workspaceNavigation.closeWorkspace(id, empty);
  };
  // The text editor's hidden IDs and performances must use a source map for the
  // exact text being edited. Share one parse with the text-mode directory.
  // A projection and its source map must describe the same revision, including
  // the render immediately after deleting a chapter. The shared reader reuses
  // parses already performed while preparing the edit.
  const directoryParse = useMemo(() => hasStoryDirectory && view === 'text' ? readTextScript(project, readTextSource()) : undefined, [hasStoryDirectory, view, project, readTextSource, readTextScript]);
  // Module rows and their directory already have structured data. Source maps
  // are only needed by the text surface or an opened diagnostic panel.
  const diagnosticParse = useMemo(() => directoryParse ?? (problemsOpen && (view === 'script' || godotDraft) ? readTextScript(diagnosticProject, readTextSource()) : undefined), [directoryParse, problemsOpen, view, godotDraft, diagnosticProject, readTextScript, readTextSource]);
  const diagnosticDocument = useMemo(() => problemsOpen && diagnosticParse ? textDocument(diagnosticParse.project.scriptText?.content ?? readTextSource(), diagnosticParse.sourceMap) : undefined, [problemsOpen, diagnosticParse, readTextSource]);
  const selectDirectoryNode = (id: string, selectedLine?: string) => {
    setGameFlowFocus(undefined);
    if (view !== 'text') {
      if (view === 'script') setModuleRevealRequest(request => request + 1);
      if (view === 'storyFlow') setStoryFlowFocus(previous => ({ nodeId: id, request: (previous?.request ?? 0) + 1 }));
      selectNode(id, selectedLine); return;
    }
    const node = directoryParse?.project.nodes.find(node => node.id === id);
    if (node) { setSceneId(node.sceneId); setNodeId(node.id); setLineId(selectedLine); }
    const location = directoryParse?.sourceMap.find(item => !item.reference && item.nodeId === id && (!selectedLine || item.lineId === selectedLine && item.actionCount === undefined));
    const sourceLine = location?.sourceLine ?? directoryParse?.nodeLocations.find(item => item.nodeId === id)?.sourceLine;
    if (sourceLine) setTextFocusLine(previous => ({ line: sourceLine, request: (previous?.request ?? 0) + 1 }));
  };
  const openBlueprint = (graphId: string, selectedNodeId?: string, objectInstanceId?: string, navigation?: { from?: BlueprintReturnPoint; back?: BlueprintVisit[]; ui?: NonNullable<Diagnostic['ui']> }) => {
    const snapshot = history.getProject();
    const back = navigation?.back && resolveBlueprintReturn(snapshot, navigation.back);
    if (back && !back.point) { setBlueprintVisits(back.remaining); notify('原调用位置已删除或改变，没有跳转到其他蓝图。'); return; }
    if (navigation?.from && navigation.from.projectId !== snapshot.id) { notify('工程已切换，本次模块跳转已取消。'); return; }
    const origin = back?.point?.origin;
    const id = origin?.graphId ?? graphId, selected = origin?.primaryNodeId ?? selectedNodeId;
    const temporary = origin?.performance?.temporary;
    const contextProject = temporary?.workspace.project ?? snapshot;
    const matches = projectGraphs(contextProject).filter(graph => graph.id === id);
    if (matches.length !== 1) { notify(matches.length ? '目标蓝图标识不唯一，请先修复冲突；本次没有跳转。' : '目标蓝图已不存在，本次没有跳转。'); return; }
    const context = blueprintContext(contextProject, id, selected), ui = back?.point?.ui ?? navigation?.ui ?? context.ui;
    // Resource navigation is read-only and must also work while text calls need repair.
    if (back) setBlueprintVisits(back.remaining);
    else if (navigation?.from) setBlueprintVisits(visits => enterBlueprintVisit(visits, navigation.from!, id));
    else setBlueprintVisits([]);
    if (ui) {
      if (!openPersistentUiTarget(ui, { pageView: 'events', blueprintFocus: { graphId: id, nodeId: selected, restore: origin, request: (gameRuntimeTarget?.blueprintFocus?.request ?? 0) + 1 } })) {
        revealWorkspace('ui');
        setLibrary('scenes'); setResource(undefined); setSettings(false); setView('ui'); setUiAdvanced(true);
        setUiPreviewInstance(ui.instanceId ?? ''); setUiId(ui.componentId);
        setUiFocus(previous => ({ target: ui, request: (previous?.request ?? 0) + 1 }));
        setUiBlueprintFocus(previous => ({ graphId: id, nodeId: selected, restore: origin, request: (previous?.request ?? 0) + 1 }));
      }
    } else {
      revealWorkspace('blueprint');
      setLibrary('scenes'); setResource(undefined); setSettings(false); setView('blueprint');
      setPerformanceTarget(origin?.performance?.target ?? { nodeId: '', graphId: id, editorMode: isTimelineComponent(matches[0]) && !selected ? 'timeline' : 'graph' });
      setBlueprintFocus(previous => ({ graphId: id, nodeId: selected, objectInstanceId, restore: origin, request: (previous?.request ?? 0) + 1 }));
    }
    if (back?.changed) notify('已返回仍存在的调用位置；失效的旧节点或连线不再选中。');
    else if (back) notify('已返回调用位置，编辑内容保留。');
    else if (context.problem) notify(context.problem);
  };
  const openCanvasBlueprint: OpenBlueprintGraph = (id, selectedNodeId, origin) => {
    let ui: NonNullable<Diagnostic['ui']> | undefined;
    if (origin && view === 'ui') {
      const pageId = activeUiPage?.pageId;
      ui = pageId ? { page: pageId.startsWith('ui:') ? pageId.slice(3) as NonNullable<Diagnostic['ui']>['page'] : 'custom', customPageId: pageId.startsWith('ui:') ? undefined : pageId,
        instanceId: pageId.startsWith('ui:') ? uiProject.ui.activeInstanceId : undefined, componentId: uiId } : blueprintContext(uiProject, origin.graphId, origin.primaryNodeId).ui;
    } else if (origin && library === 'gameRuntime') {
      ui = blueprintContext(history.getProject(), origin.graphId, origin.primaryNodeId).ui;
    }
    openBlueprint(id, selectedNodeId, undefined, origin ? { from: { projectId: project.id, origin, ui } } : undefined);
  };
  const backBlueprint = () => openBlueprint('', undefined, undefined, { back: blueprintVisits });
  const uiPreviewEpoch = useRef(0);
  const uiPreviewAction = useRef<(action: UiPreviewAction, epoch?: number, nativeSession?: string) => Promise<UiPreviewActionResult>>(async () => ({ status: 'cancelled', message: '编辑器尚未准备就绪。' }));
  uiPreviewAction.current = async (raw, requestedEpoch = uiPreviewEpoch.current, nativeSession) => {
    if (extensionLock.current) return { status: 'cancelled', message: '请先关闭主编辑器中的扩展窗口。' };
    if (closingRef.current) return { status: 'cancelled', message: '主编辑器正在关闭，请等待关闭完成或取消后再试。' };
    if (nativeSession && !play.isCurrent(nativeSession)) return { status: 'cancelled', message: '试玩会话已改变，旧记录定位请求已取消。' };
    if (requestedEpoch !== uiPreviewEpoch.current) return { status: 'cancelled', message: '预览已关闭，本次定位或试玩请求已取消。' };
    if (!ready) throw new Error('编辑器尚未准备就绪，请稍后重试。');
    if (operation.current || projectBrowser) throw new Error('主编辑器正在处理操作，请稍后重试。');
    const snapshot = history.getProject();
    const { action, ui } = resolveUiPreviewAction(snapshot, raw);
    if (action.kind === 'play') {
      let result: UiPreviewActionResult = { status: 'failed', message: '试玩没有启动，请检查主编辑器中的提示。' };
      await preview({ flowStart: 'launch', variables: {} }, value => {
        result = { status: value.status === 'completed' ? 'completed' : value.status === 'cancelled' ? 'cancelled' : 'failed', message: value.message };
      });
      return result;
    }
    if (playOpen) backFromPreview();
    setSettings(false); setInspectorVisible(true);
    if (action.graphId) openBlueprint(action.graphId, action.nodeId, undefined, ui ? { ui } : undefined);
    else if (ui && !openPersistentUiTarget(ui)) {
      revealWorkspace('ui');
      setLibrary('scenes'); setResource(undefined); setView('ui'); setUiAdvanced(false);
      setUiPreviewInstance(ui.instanceId ?? ''); setUiId(ui.componentId);
      setUiFocus(previous => ({ target: ui, request: (previous?.request ?? 0) + 1 }));
    }
    const message = action.graphId ? '已定位轨迹中的蓝图' + (action.nodeId ? '节点。' : '。') : action.componentId ? '已定位原页面／方案中的触发控件。' : '已定位轨迹来源页面。';
    notify(message);
    return { status: 'completed', message };
  };
  useEffect(() => studio.onUiPreviewAction?.(action => uiPreviewAction.current(action)), []);
  useEffect(() => studio.onUiPreviewWindowState?.(open => { if (!open) uiPreviewEpoch.current++; }), []);
  const selectPerformance = (target: PerformanceTarget) => {
    setPerformanceTarget(target);
    if (target.nodeId) { setNodeId(target.nodeId); setLineId(target.lineId); const node = project.nodes.find(node => node.id === target.nodeId); if (node) setSceneId(node.sceneId); }
  };
  const openPerformance = (target: PerformanceTarget) => {
    const namedResource = target.graphId && projectGraphs(history.getProject()).some(graph => graph.id === target.graphId);
    if (target.nodeId && !namedResource && !synchronizeText()) return;
    revealWorkspace('blueprint');
    setBlueprintVisits([]); setBlueprintFocus(undefined); selectPerformance(target); setLibrary('scenes'); setResource(undefined); setSettings(false); setView('blueprint');
  };
  const openUiPageContent = (pageId: string, pageView: UiPageContentView = 'design') => {
    const current = history.getProject();
    const page = uiPage(current, pageId);
    if (!page) { notify('所选界面蓝图已不存在。'); return; }
    if (pageId === current.gameRuntime?.pageId) { openGameRuntime({ pageView }); return; }
    revealWorkspace('ui');
    if (playOpen) backFromPreview();
    uiAnimationFocus?.finish({ status: 'cancelled', message: '已打开其他界面编辑目标。' });
    uiBlueprintFocus?.selection?.finish({ status: 'cancelled', message: '已打开其他界面编辑目标。' });
    setUiAnimationFocus(undefined); setUiBlueprintFocus(undefined); setUiPrefabFocus(undefined);
    setSettings(false); setLibrary('scenes'); setView('ui'); setResource(undefined); setContentOpen(false);
    setUiId(undefined); setUiPreviewInstance(undefined); setUiAdvanced(pageView === 'events');
    setUiFocus(previous => ({ target: { page: page.kind, ...(page.template ? { instanceId: current.ui.activeInstanceId } : { customPageId: page.id }) }, request: (previous?.request ?? 0) + 1, pageView }));
  };
  const openTable = (id: string) => {
    if (playOpen) backFromPreview();
    setContentOpen(false); setTableFocus(id);
  };
  const createTable = (template: DataTableTemplate, folderId?: string) => {
    try {
      let id = '';
      if (commit('新建数据表', draft => { id = createDataTableResource(draft, template, folderId); }, { separate: true }) === false || !id) return { ok: false, message: '创建已取消。' };
      openTable(id);
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      notify(message);
      return { ok: false, message };
    }
  };
  const openContent = (item: ContentItem, pageView?: UiPageContentView) => {
    if (item.kind === 'gameRuntime') { openGameRuntime(); return; }
    if (item.kind === 'editorPage') { setContentOpen(false); openEditorPage(item.id); return; }
    if (item.kind === 'uiPage') { openUiPageContent(item.id, pageView); return; }
    if (item.kind === 'dataTable') { openTable(item.id); return; }
    if (item.kind === 'parameterSet') {
      revealWorkspace('variables');
      setResourceFocus(previous => previous + 1); setParameterSetFocus(item.id);
      setLibrary('variables'); setView('script'); setResource(undefined); setSettings(false); setContentOpen(false);
      return;
    }
    if (item.kind === 'prefab') {
      revealWorkspace('ui');
      setLibrary('scenes'); setResource(undefined); setSettings(false); setUiAdvanced(false); setView('ui');
      setUiPrefabFocus(previous => ({ id: item.id, request: (previous?.request ?? 0) + 1 })); return;
    }
    if (item.kind === 'timeline') { openPerformance({ nodeId: '', graphId: item.id, editorMode: 'timeline' }); return; }
    if (item.kind === 'blueprint' || item.kind === 'component') { const graph = projectGraphs(project).find(graph => graph.id === item.id); if (graph?.kind === 'effect') openPerformance({ nodeId: '', graphId: item.id }); else openBlueprint(item.id); return; }
    setInspectorVisible(true); setSettings(false);
    if (item.kind === 'character' || item.kind === 'variable') { const workspace = item.kind === 'character' ? 'characters' : 'variables'; revealWorkspace(workspace); setLibrary(workspace); setView('script'); setResource({ kind: item.kind, id: item.id }); }
    else { revealWorkspace('assets'); setLibrary('assets'); setView('script'); setResource({ kind: 'asset', id: item.id }); }
  };
  const duplicateResourceUiPage = (pageId: string) => {
    if (busy || extensionProcessing || closingRef.current || extensionLock.current) return { ok: false, message: '请先完成正在处理的作品操作。' };
    let copiedId: string | undefined;
    try {
      const accepted = commitUi('复制界面蓝图', draft => { copiedId = duplicateUiPageBlueprint(draft, pageId, { schemeId: history.getProject().ui.activeInstanceId ?? 'base' }).id; }, { separate: true });
      if (accepted === false || !copiedId) throw new Error('复制已取消，作品未更改。');
      openUiPageContent(copiedId);
      notify('已复制为独立界面蓝图，可撤销。');
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      notify(message);
      return { ok: false, message };
    }
  };
  const createResourceBlueprint = (kind: Project['blueprints'][number]['kind'] | 'timeline', folderId?: string) => {
    if (projectGraphs(project).length >= 256) { notify('蓝图数量已达到上限'); return; }
    const graph = kind === 'timeline' ? createTimelinePreset(project) : createBlueprintGraph(kind, availableBlueprintName(project, kind === 'effect' ? '新的演出' : kind === 'macro' ? '新的用户节点' : '新的通用蓝图'));
    commitBlueprint(kind === 'timeline' ? '新建时间轴预设' : '新建资源蓝图', draft => { addProjectGraphs(draft, graph); if (folderId) moveContent(draft, [graphResourceKey(graph)], folderId); });
    if (kind === 'effect' || kind === 'timeline') openPerformance({ nodeId: '', graphId: graph.id, editorMode: kind === 'timeline' ? 'timeline' : 'graph' }); else openBlueprint(graph.id);
  };
  const dropResourceFiles = (transfer: DataTransfer, options: AssetImportOptions) => {
    const files = [...transfer.files];
    const paths = studio.pathForFile ? files.map(file => studio.pathForFile!(file)).filter(Boolean) : [];
    if (paths.length) void importAssets(false, true, { ...options, paths });
    else notify('请从系统文件管理器拖入本机文件或文件夹；也可以使用导入按钮。');
  };
  const importSharedResources = async (ticket: string, options: ResourceShareOptions) => {
    if (!studio.importResourceShare) throw new Error('请使用支持资源包的桌面编辑器。');
    if (!beginOperation('导入资源包')) return false;
    const snapshot = history.getProject(), identity = extensionSession.current;
    try {
      const imported = await studio.importResourceShare(snapshot, ticket, options);
      if (identity !== extensionSession.current || history.getProject() !== snapshot) throw new Error('导入期间作品已改变，请重新导入；当前内容保持不变。');
      if (commit('导入资源包', draft => Object.assign(draft, imported.project), { separate: true }) === false) throw new Error('已取消导入，当前作品保持不变。');
      notify(`已导入 ${imported.keys.length} 项资源，可撤销。${imported.warnings.join(' ')}`);
      return true;
    } finally { endOperation(); }
  };
  const copyOfficialResource = async (key: string, destinationFolderId?: string) => {
    if (!studio.officialBaseSource) throw new Error('当前版本不能读取内置资源。');
    if (!beginOperation('复制内置资源')) throw new Error('请先完成正在处理的操作。');
    const snapshot = history.getProject(), identity = extensionSession.current;
    try {
      const source = await studio.officialBaseSource();
      if (identity !== extensionSession.current || history.getProject() !== snapshot) throw new Error('读取期间作品已改变，请重新复制；当前内容保持不变。');
      const copied = copyOfficialBaseResource(snapshot, source, key, destinationFolderId);
      if (commit('复制内置资源', draft => Object.assign(draft, copied.project), { separate: true }) === false) throw new Error('已取消复制，作品保持不变。');
    } finally { endOperation(); }
  };
  const resourceFileActions = {
    officialFocus,
    onCopyOfficialResource: copyOfficialResource,
    onLocateContent: studio.locateContent ? (key: string, reveal: boolean) => studio.locateContent!(history.getProject(), key, reveal) : undefined,
    onExportResources: studio.exportResources ? (keys: string[], includeAssets: boolean) => studio.exportResources!(history.getProject(), keys, includeAssets) : undefined,
    onInspectResourceShare: studio.inspectResourceShare ? () => studio.inspectResourceShare!(history.getProject()) : undefined,
    onImportResourceShare: studio.importResourceShare ? importSharedResources : undefined,
  };
  const resourceWindow = useContentWindow({
    studio, project, revision: extensionIdentity.current.revision, session: storyAssetSession,
    assetScope: projectPath ?? project.id, busy: !!busy || extensionProcessing || closing,
    dockAvailable: !playOpen && library !== 'assets',
    blocked: () => !!(!closeReady.current || closingRef.current || projectBrowser || extensionLock.current ||
      extensionDialog || newDialog || nameDialog || operation.current ||
      document.querySelector('dialog:modal, [aria-modal="true"], .content-browser [role="dialog"]')),
    getProject: history.getProject,
    commit, onError: notify, onOpen: openContent, onDuplicateUiPage: duplicateResourceUiPage,
    onImportResourceShare: importSharedResources,
    onCopyOfficialResource: copyOfficialResource,
    onImport: async (options, spine) => {
      let result: { ok: boolean; message?: string } = { ok: false, message: '导入没有完成，请查看主编辑器中的提示。' };
      await importAssets(spine, true, options, response => { result = { ok: response.status === 'completed', message: response.message }; });
      return result;
    },
    onCreate: createResourceBlueprint, onCreateDataTable: createTable, onExtension: id => openExtensions(id),
    onDock: () => {
      if (playOpen) backFromPreview();
      if (library === 'assets') setLibrary('scenes');
      setContentOpen(true);
    },
    onHideDock: () => setContentOpen(false),
    onToggleDock: () => setContentOpen(previous => !previous),
    onUndo: history.undo, onRedo: history.redo,
  });
  const resourcesVisible = resourceWindow.open || contentOpen && !playOpen && library !== 'assets';
  useEffect(()=>{
    const persistentFocus = gameRuntimeTarget?.animationFocus;
    const transferred = uiAnimationFocus === persistentFocus && library === 'gameRuntime' && !workspaceEmpty;
    if(uiAnimationFocus?.active()&&!transferred&&(view!=='ui'||uiAdvanced||library!=='scenes'||settings||playOpen))uiAnimationFocus.finish({status:'cancelled',message:'已切换工作区，动画定位已取消。'});
    if(persistentFocus?.active()&&(library!=='gameRuntime'||workspaceEmpty||settings||playOpen))persistentFocus.finish({status:'cancelled',message:'已切换工作区，常驻动画定位已取消。'});
  },[uiAnimationFocus, gameRuntimeTarget, workspaceEmpty, view, uiAdvanced, library, settings, playOpen]);
  const aiContext = useMemo<AiWorkspaceContext>(() => ({
    selectedParameter: library === 'variables' ? activeParameter : undefined,
    selectedContentKeys: library === 'assets' ? contentSelection : contentOpen && !playOpen ? dockSelection : library === 'characters' && resource?.kind === 'character' && project.characters.some(c=>c.id===resource.id) ? ['character:'+resource.id] : undefined,
    selectedBlueprint: view === 'blueprint' || view === 'ui' && uiAdvanced || library === 'gameRuntime' ? activeBlueprint : undefined,
    selectedUiComponentId: view === 'ui' ? uiId : undefined,
    selectedUiPage: view==='ui'&&library==='scenes'&&!settings&&!playOpen?activeUiPage:undefined,
    selectedUiAnimation: view === 'ui' && !uiAdvanced || library === 'gameRuntime' ? activeUiAnimation : undefined,
    project: view === 'ui' ? uiProject : aiParsed?.project ?? project, sceneId, lineId, canUndo,
    readOnlyMessage: aiParsed?.issues.some(issue => issue.severity === 'error') ? '请先修正文本文法错误，再生成或应用修改建议。仍可询问用法。' : undefined,
  }), [aiParsed, project, uiProject, activeParameter, resource, library, contentSelection, contentOpen, playOpen, dockSelection, activeBlueprint, activeUiPage, activeUiAnimation, settings, uiAdvanced, view, uiId, sceneId, lineId, canUndo]);
  useEffect(() => studio.onAiWindowState?.(setAiOpen), []);
  useEffect(() => {
    if (aiOpen) void studio.updateAiContext?.(aiContext).catch(error => notify(`同步 AI 上下文失败：${String(error)}`));
  }, [aiOpen, aiContext, notify]);
  const openAiAssistant = async () => {
    setAiOpen(true);
    if (!studio.openAiWindow) return;
    const parsed = aiParsed ?? applyTextScript(project, readTextSource());
    try {
      await studio.openAiWindow({ ...aiContext, project: view === 'ui' ? uiProject : parsed.project, readOnlyMessage: parsed.issues.some(issue => issue.severity === 'error') ? '请先修正文本文法错误，再生成或应用修改建议。仍可询问用法。' : undefined });
    } catch (error) { setAiOpen(false); notify(`打开 AI 助手失败：${String(error)}`); }
  };
  const applyAiProposal = (changes: AiChange[]) => {
    // Parse inside the history commit so the fingerprint check sees the latest
    // draft, including edits that arrived before React finished rendering.
    const applyCommit = view === 'ui' ? commitUi : history.commit;
    const accepted = applyCommit(`应用 AI 建议 ${makeId('ai_edit')}`, draft => {
      const parsed = applyTextScript(draft, draft.scriptText?.content ?? projectToText(draft));
      if (parsed.issues.some(issue => issue.severity === 'error')) throw new Error('请先修正文本文法错误。');
      Object.assign(draft, applyAiChanges(parsed.project, changes));
      synchronizeBlueprintSignatures(draft);
      draft.scriptText = currentScriptText(preserveTextComments(draft.scriptText?.content ?? '', projectToText(draft)), draft.scriptText?.sourceName);
    }, { separate: true });
    if (accepted === false) return false;
    notify(`已应用 ${changes.length} 项 AI 建议，可撤销`);
  };
  const locateAiLine = (id: string) => {
    const parsed = applyTextScript(project, readTextSource());
    const node = parsed.project.nodes.find(node => node.kind === 'passage' && node.lines.some(line => line.id === id));
    if (!node) throw new Error('这句台词已不存在，请根据当前内容重新提问。');
    locate({ severity: 'warning', message: 'AI 建议对应的台词', nodeId: node.id, lineId: id });
  };
  const applyAiWorkflowProposal = (proposal: AiWorkflowProposal) => {
    const applyCommit = view === 'ui' ? commitUi : history.commit;
    const accepted = applyCommit(`应用 AI 创作方案 ${makeId('ai_edit')}`, draft => {
      const parsed = applyTextScript(draft, draft.scriptText?.content ?? projectToText(draft));
      if (parsed.issues.some(issue => issue.severity === 'error')) throw new Error('请先修正当前文本中的指令问题。');
      Object.assign(draft, applyAiWorkflow(parsed.project, proposal));
      synchronizeBlueprintSignatures(draft);
    }, { separate: true });
    if (accepted === false) return false;
    const first = proposal.project.nodes.find(node => node.kind === 'passage');
    if (first) { setSceneId(first.sceneId); setNodeId(first.id); setLineId(first.kind === 'passage' ? first.lines[0]?.id : undefined); }
    notify('已应用 AI 创作方案，可整批撤销');
  };
  const aiEditorAction = useRef<(action: AiEditorAction) => void | Promise<void | AiEditorResult>>(() => {});
  aiEditorAction.current = async action => {
    if (extensionLock.current) throw new Error('请先关闭主编辑器中的扩展窗口。');
    if (closingRef.current) throw new Error('主编辑器正在关闭，请等待关闭完成或取消后再试。');
    if (!ready || action.projectId !== history.getProject().id) throw new Error('工程已切换，请根据当前工程重新操作。');
    if ((operation.current || projectBrowser) && !(action.kind === 'command' && action.command === 'stopPreview')) throw new Error('主编辑器正在处理操作，请稍后重试。');
    if (action.kind === 'apply') { if (applyAiProposal(action.changes) === false) return { status: 'cancelled', message: '已取消修改扩展内容，作品没有改变。' }; }
    else if (action.kind === 'workflow') { if (applyAiWorkflowProposal(action.proposal) === false) return { status: 'cancelled', message: '已取消修改扩展内容，作品没有改变。' }; }
    else if (action.kind === 'undo') undo();
    else if(action.kind==='layout'){
      const key=updateEditorLayout(localStorage,action.layout);window.dispatchEvent(new CustomEvent(editorLayoutEvent,{detail:key}));
      return {status:'completed',message:editorLayoutNames[action.layout.workspace]+'布局已更新；未打开的工作区将在下次打开时使用。'};
    }
    else if (action.kind === 'navigate') {
      const destination=resolveAiEditorTarget(history.getProject(),action.target);
      const keepUiSelection=(destination.kind==='blueprintSelection'||destination.kind==='blueprint')&&(!!destination.ui||view==='ui'&&uiAdvanced&&!!findTimelinePath(history.getProject(),activeBlueprint?.graphId,destination.graphId));
      if(playOpen)backFromPreview();
      setSettings(false);setInspectorVisible(true);
      if(destination.kind==='uiAnimation'){
        return requestUiAnimationFocus(destination,focus=>{
          uiAnimationFocus?.finish({status:'cancelled',message:'已切换到另一个动画定位请求。'});
          if (openPersistentUiTarget(destination.ui, { pageView: 'animation', animationFocus: focus })) return;
          setLibrary('scenes');setResource(undefined);setView('ui');setUiAdvanced(false);
          setUiId(destination.ui.componentId);setUiPreviewInstance(destination.ui.instanceId??'');
          setUiFocus(previous=>({target:destination.ui,pageView:'animation',request:(previous?.request??0)+1}));
          setUiAnimationFocus(focus);
        });
      }else if(destination.kind==='blueprintSelection'){
        return requestBlueprintSelection(destination,selection=>{
          if (destination.ui && openPersistentUiTarget(destination.ui, { pageView: 'events', blueprintFocus: { graphId: destination.graphId, selection, request: (gameRuntimeTarget?.blueprintFocus?.request ?? 0) + 1 } })) return;
          setLibrary('scenes');setResource(undefined);
          if(keepUiSelection){
            setView('ui');setUiAdvanced(true);
            if(destination.ui&&!(view==='ui'&&uiAdvanced&&activeBlueprint?.graphId===destination.graphId)){
              setUiId(destination.ui.componentId);setUiPreviewInstance(destination.ui.instanceId??'');
              setUiFocus(previous=>({target:destination.ui!,request:(previous?.request??0)+1}));
            }
            setUiBlueprintFocus(previous=>({graphId:destination.graphId,selection,request:(previous?.request??0)+1}));
          }else{
            setView('blueprint');setPerformanceTarget({nodeId:'',graphId:destination.graphId});
            setBlueprintFocus(previous=>({graphId:destination.graphId,selection,request:(previous?.request??0)+1}));
          }
        });
      }else if(destination.kind==='blueprint'){
        openBlueprint(destination.graphId,destination.nodeId,destination.objectInstanceId);
      }else if(destination.kind==='ui'){
        if (!openPersistentUiTarget(destination.target, { pageView: destination.advanced ? 'events' : 'design' })) {
          setLibrary('scenes');setResource(undefined);setView('ui');setUiAdvanced(destination.advanced);setUiId(destination.target.componentId);setUiPreviewInstance(destination.target.instanceId??'');
          setUiFocus(previous=>({target:destination.target,request:(previous?.request??0)+1}));
        }
      }else if(destination.kind==='asset'){
        setLibrary('assets');setView('script');setResource(undefined);setContentFocus(previous=>({assetId:destination.id,request:(previous?.request??0)+1}));
      }else if(destination.kind==='parameterSet'){
        setResourceFocus(value=>value+1);setParameterSetFocus(destination.id);setLibrary('variables');setView('script');setResource(undefined);
      }else{
        setParameterSetFocus(undefined);setResourceFocus(value=>value+1);setLibrary(destination.kind==='parameter'?'variables':'characters');setView('script');setResource({kind:destination.kind==='parameter'?'variable':'character',id:destination.id});
      }
      return {status:'completed',message:'已定位：'+destination.label};
    }
    else if (action.kind === 'command') {
      if(isBlueprintEditorCommand(action.command)){
        if(settings||playOpen||!(library==='gameRuntime'||library==='scenes'&&(view==='blueprint'||view==='ui'&&uiAdvanced))||!activeBlueprint)throw new Error('请先打开要操作的节点蓝图。');
        return runBlueprintEditorAction(project.id,activeBlueprint.graphId,action.command);
      }
      let result:AiEditorResult={status:'pending',message:'已请求切换页面；如有文本错误，请在主编辑器中处理。'};
      const report:AiEditorReporter=value=>{result={...value,message:value.message.slice(0,6000)};};
      switch(action.command) {
        case 'undo': case 'redo': {
          const available = action.command === 'undo' ? history.canUndo : history.canRedo;
          if (!available) { report({status:'cancelled',message:action.command === 'undo' ? '没有可撤销的修改。' : '没有可重做的修改。'}); break; }
          if (action.command === 'undo') undo(); else redo();
          report({status:'completed',message:'工程' + (action.command === 'undo' ? '已撤销上次修改。' : '已重做上次修改。')}); break;
        }
        case 'validate': {
          setProblemsOpen(true);
          const result = await checked.checkNow(project, extensionSession.current);
          if (result.kind === 'cancelled') { report({ status: 'cancelled', message: '作品已修改或切换，请重新检查。' }); break; }
          if (result.kind === 'error') { report({ status: 'failed', message: result.error }); break; }
          const issues = result.issues;
          report({status:'completed',message:`检查完成：${issues.filter(issue=>issue.severity==='error').length} 个错误，${issues.filter(issue=>issue.severity==='warning').length} 个警告。`+issues.slice(0,12).map(issue=>issue.message).join('；')}); break;
        }
        case 'preview': await preview(undefined,report); break;
        case 'pausePreview': case 'resumePreview': report(await play.controlAi(action.command === 'pausePreview' ? 'pause' : 'resume')); break;
        case 'stopPreview': report(await play.stop()); break;
        case 'openUiPreview': case 'closeUiPreview': {
          if (!(view === 'ui' && library === 'scenes' || library === 'gameRuntime') || settings || playOpen || !uiPreviewControls.current) {
            report({status:'cancelled',message:action.command === 'openUiPreview' ? '请先打开要预览的界面页面，可使用打开界面编辑或打开高级界面编辑。' : 'UI 预览窗口尚未打开。'}); break;
          }
          report(await uiPreviewControls.current[action.command === 'openUiPreview' ? 'show' : 'close']()); break;
        }
        case 'save': await save(false,report); break;
        case 'importAssets': await importAssets(false,true,undefined,report); break;
        case 'importAssetFolder': await importAssets(false,true,{mode:'folder'},report); break;
        case 'importSpine': await importAssets(true,true,undefined,report); break;
        case 'importText': if(textExchange)throw new Error('请先处理已打开的文本导入或导出窗口。');await importText(undefined,report); break;
        case 'exportScript': case 'exportDialogue': case 'exportRevision': await exportAiText(action.command==='exportScript'?'commands':action.command==='exportDialogue'?'dialogue':'revision',report);break;
        case 'exportGame': await exportGame(report); break;
        case 'openScript': if (changeView('text')) report({status:'completed',message:'编辑页面已打开。'}); break;
        case 'openBlueprint': if (changeView('blueprint')) report({status:'completed',message:'编辑页面已打开。'}); break;
        case 'openUi': case 'openAdvancedUi': if (changeView('ui')) {setSettings(false);if(playOpen)backFromPreview();setUiAdvanced(action.command==='openAdvancedUi');report({status:'completed',message:action.command==='openAdvancedUi'?'高级界面编辑已打开。':'界面设计已打开。'});} break;
        case 'openAssets': if (changeLibrary('assets')) report({status:'completed',message:'素材页面已打开。'}); break;
        case 'openCharacters': if (changeLibrary('characters')) report({status:'completed',message:'角色页面已打开。'}); break;
        case 'openSettings': setSettingsSection('project');setSettings(true);report({status:'completed',message:'作品设置已打开。'});break;
        case 'openParameters': if (changeLibrary('variables')) report({status:'completed',message:'编辑页面已打开。'}); break;
      }
      return result;
    } else locateAiLine(action.lineId);
  };
  useEffect(() => studio.onAiEditorAction?.(action => aiEditorAction.current(action)), []);
  const storyModeControls = <div className="story-edit-modes" role="group" aria-label="剧本编辑模式">
    <button type="button" aria-pressed={view === 'text'} onClick={() => changeView('text')} title="编辑剧情脚本和演出指令"><FileText size={14} />文本编辑</button>
    <button type="button" aria-pressed={view === 'script'} onClick={() => changeView('script')} title="按段落和对白块编辑"><Layers size={14} />模块编辑</button>
    <button type="button" aria-pressed={view === 'storyFlow'} onClick={() => changeView('storyFlow')} title="在章节画布编辑段落正文与跳转连线"><GitBranch size={14} />流程编辑</button>
  </div>;
  const blueprintNavigation = (library === 'scenes' || library === 'gameRuntime') && !settings && !playOpen && blueprintVisits.length > 0 && activeBlueprint?.graphId === blueprintVisits.at(-1)?.targetId ? <BlueprintNavigationBar compact project={project} visits={blueprintVisits} onBack={backBlueprint} /> : undefined;
  const unsavedWork = history.dirty;
  const hasSavedLocation = !!projectPath || studio === browserBridge && history.hasSavePoint;
  const saveState = !ready ? '正在打开' : busy.startsWith('保存') ? '正在保存' : locationMissing ? '工程位置不可用' : !hasSavedLocation ? '尚未保存' : unsavedWork ? '未保存' : projectPath ? '已保存' : '已导出工程';
  const validNewTemplate = newTemplate === 'blank' || !templateLoad.pending && !templateLoad.error && availableTemplates.some(template => template.id === newTemplate && template.available);
  const renderDiagnostics = (issues: Diagnostic[], draft = false) => <DiagnosticList issues={issues} project={diagnosticParse?.project ?? diagnosticProject}
    parsed={diagnosticParse} document={diagnosticDocument} mode={view === 'text' || draft ? 'text' : view === 'script' ? 'script' : 'other'}
    onLocate={issue => {
      const sourceLine = draft && diagnosticSourceLine(issue, diagnosticParse);
      locate(sourceLine ? { ...issue, sourceLine } : issue);
    }} />;
  return (
    <BlueprintDebugContext.Provider value={play.controller}><UiPageNavigation.Provider value={(projectId, pageId) => { if (history.getProject().id === projectId) openUiPageContent(pageId, 'events'); }}><ContentNavigation.Provider value={(projectId, key) => { if (history.getProject().id !== projectId) return; changeLibrary('assets'); setContentOpen(false); setOfficialFocus(undefined); setContentFocus(previous => ({ key, request: (previous?.request ?? 0) + 1 })); }}>
    <OfficialBaseContext.Provider value={request => { changeLibrary('assets'); setContentOpen(false); setContentFocus(undefined); setOfficialFocus(previous => ({ ...request, request: (previous?.request ?? 0) + 1 })); }}><ParameterNavigation.Provider value={id => id ? locateUiParameter(id) : changeLibrary('variables')}><RuntimeParameterObservation.Provider value={play.observation}><GameRuntimeNavigation.Provider value={openGameRuntime}>
    <StoryAssetSessionContext.Provider value={storyAssetSession}><AssetImportContext.Provider value={importPickerAsset}><StoryPlaybackLocateContext.Provider value={(nodeId, lineId) => locate({ severity: 'warning', message: '', nodeId, lineId })}><EditorPageNavigationContext.Provider value={presetId => openEditorPage(findEditorPageForPreset(project, presetId ?? '')?.id ?? fallbackEditorPageId, presetId)}><div className={`app-shell ${problemsOpen ? "has-problems" : ""}`} inert={!!projectBrowser || !!extensionDialog || closing || extensionProcessing} aria-busy={closing || extensionProcessing}>
      {ready && <UiFontFaces project={project} assetUrl={assetUrl} warmDialogue />}
      <header className="app-header">
        <nav className="view-tabs" aria-label="工作区">
            {navigation.length > 0 && <IconButton title="返回调用处" onClick={() => { const previous = navigation.at(-1); if (previous && synchronizeText()) { selectNode(previous); setNavigation(stack => stack.slice(0, -1)); setView("flowchart"); } }}><ArrowLeft size={16} /></IconButton>}
            <WorkspaceTabs items={workspaceTabs.map(tab => ({ ...tab, active: !workspaceEmpty && tab.active, close: () => closeWorkspace(tab.id) }))} />
            <EditorPageMenu key={workspaceNavigation.session} project={project} disabled={!ready || !!busy} workspaces={[...tabs.map(tab => ({ id: tab.id, name: tab.label, open: !closedWorkspaces.includes(tab.id), select: () => changeView(tab.id === 'script' ? storyMode : tab.id) })), ...resourceTabs.map(tab => ({ id: tab.id, name: tab.label, open: !closedWorkspaces.includes(tab.id), select: () => changeLibrary(tab.id) })), { id: 'gameRuntime', name: gameRuntimeResourceName, open: runtimeWorkspaceOpen, select: () => openGameRuntime() }]} openPageIds={editorPageTabs} onClose={closeWorkspace} onOpen={openEditorPage} onCreate={() => setEditorPageCreate(true)} onCreatePreset={() => setEditorPageCreate('preset')} onExtensions={() => openExtensions()} />
            <div className="spacer" />
            {hasAppInspector && <IconButton
              title={inspectorVisible ? "收起属性" : "展开属性"}
              onClick={() => setInspectorVisible(!inspectorVisible)}
            >
              {inspectorVisible ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}
            </IconButton>}
          </nav>
        <div className="project-title" title={projectPath ?? project.name}>
          <strong>{project.name}</strong>
          {editingTemplate && <span className="template-editing-badge">模板编辑</span>}
          <span className="workbench-save-state" role="status" data-unsaved={unsavedWork || !hasSavedLocation} title={saveState === '未保存' || saveState === '尚未保存' ? '按 Ctrl+S 保存到磁盘；自动恢复不等于保存作品。' : saveState}>
            {unsavedWork && <i className="dirty-dot" aria-hidden="true" />}{saveState}
          </span>
        </div>
        <div className="header-actions">
          {studio.getProjectHub && <button type="button" className="small-button" title={editingTemplate ? '返回模板库' : '打开项目窗口'} disabled={!ready || !!busy} onClick={() => openProjectBrowser(editingTemplate ? 'templates' : 'recent')}>{editingTemplate ? '返回模板库' : '项目窗口'}</button>}
          <IconButton
            title="新建工程"
            disabled={!!busy}
            onClick={() => { setNewProjectError(''); setNewDialog(true); }}
          >
            <FilePlus2 size={18} />
          </IconButton>
          <IconButton title="打开工程" disabled={!!busy} onClick={open}>
            <FolderOpen size={18} />
          </IconButton>
          <IconButton title={editingTemplate ? "保存模板" : "保存工程"} disabled={!ready || !!busy} onClick={() => save()}>
            <Save size={18} />
          </IconButton>
          <span className="toolbar-divider" />
          <IconButton
            title="撤销"
            disabled={!canUndo || !!busy}
            onClick={undo}
          >
            <Undo2 size={18} />
          </IconButton>
          <IconButton
            title="重做"
            disabled={!canRedo || !!busy}
            onClick={redo}
          >
            <Redo2 size={18} />
          </IconButton>
          <span className="toolbar-divider" />
          <IconButton title="AI 助手" disabled={!ready || !!busy} onClick={() => void openAiAssistant()}><Sparkles size={18} /></IconButton>
          {!playOpen && <PreviewToolbar play={play} busy={busy} project={directoryParse?.project ?? project}
            nodeId={!workspaceEmpty && (hasStoryDirectory || isStoryFlowchart) ? nodeId : undefined} lineId={lineId} />}

          <button
            className="small-button export-button"
            disabled={!!busy}
            title="打开游戏导出设置"
            onClick={() => { setSettingsSection('export'); setSettings(true); }}
          >
            {busy === "导出游戏" ? (
              <LoaderCircle size={16} className="spin" />
            ) : (
              <ArrowDownToLine size={16} />
            )}
            导出
          </button>
          <IconButton
            title="作品设置"
            onClick={() => { setSettingsSection('project'); setSettings(true); }}
          >
            <Settings2 size={18} />
          </IconButton>
        </div>
      </header>
      {playOpen && <PlayWorkspace play={play} blocked={previewBlocked} onLocate={locatePreview} onLocateObjectEvent={locateObjectEvent}
        diagnostics={runtimeDiagnostics} onLocateIssue={issue => locate(issue, true)} onShowProblems={() => { backFromPreview(); setProblemsOpen(true); }}
        onLocateInteraction={hotspotId => {
          if (!previewBlocked && runtimePosition?.nodeId && play.state.sessionId && play.isCurrent(play.state.sessionId)) {
            locate({ severity: 'warning', message: '', nodeId: runtimePosition.nodeId }, true, undefined, hotspotId);
          }
        }}
        onLocateChange={({ nodeId, lineId }) => {
          if (!previewBlocked && play.state.sessionId && play.isCurrent(play.state.sessionId)) locate({ severity: 'warning', message: '', nodeId, lineId }, true);
        }}
        onDebugAction={action => uiPreviewAction.current(action, undefined, play.state.debug?.sessionId)} />}
      <div
        inert={!!projectBrowser || busy === '启动试玩'}
        className={`editor-layout sidebar-hidden ${showInspector ? "" : "inspector-hidden"} ${playOpen ? 'play-covered' : ''}`}
      >
        <main className="main-workspace">
          {locationMissing && <div className="project-location-notice" role="alert"><div><strong>工程已移动或原位置不可用</strong><span title={projectPath ?? ''}>{projectPath}</span><small>请选择移动后的工程文件，继续使用当前编辑内容和素材。</small></div><button className="small-button" disabled={!!busy} onClick={relocateCurrent}><FolderOpen size={16} />重新定位工程</button></div>}
          {workspaceEmpty ? <div className="workspace-closed-state" role="status"><p>从顶部 ＋ 打开工作区</p><button type="button" className="small-button" onClick={() => changeView(storyMode)}>打开剧本</button></div> : <div className={`workspace-body ${hasStoryDirectory ? 'story-workspace' : ''}`}>
            {hasStoryDirectory && <StoryDirectory project={directoryParse?.project ?? project} open={sidebarVisible} toggle={toggleProjectNavigation} sceneId={sceneId} nodeId={nodeId} selectNode={selectDirectoryNode} selectScene={id => {
              if (view === 'text') {
                const located = new Set(directoryParse?.nodeLocations.map(location => location.nodeId));
                const first = directoryParse?.project.nodes.find(node => node.sceneId === id && located.has(node.id));
                if (first) selectDirectoryNode(first.id); else setSceneId(id);
              }
              else { selectScene(id); if (view === 'storyFlow') setStoryFlowFocus(previous => ({ sceneId: id, request: (previous?.request ?? 0) + 1 })); }
            }} selectChapter={view === 'storyFlow' ? id => setStoryFlowFocus(previous => ({ chapterId: id, request: (previous?.request ?? 0) + 1 })) : undefined}
              activeChapterId={view === 'storyFlow' ? storyEditorScope?.kind === 'chapter' ? storyEditorScope.chapterId : storyEditorScope?.kind === 'scene' ? project.scenes.find(scene => scene.id === storyEditorScope.sceneId)?.chapterId : undefined : undefined}
              addScene={addScene} addChapter={addChapter} renameScene={renameScene} removeScene={removeScene} removeChapter={removeChapter} />}
            <div className="workspace-editor">
            {library === 'gameRuntime' ? <NumericEditContext.Provider value={history.numericEdit}><GameRuntimeEditor project={project} commit={commit} assetUrl={assetUrl} target={gameRuntimeTarget} onOpenDefinition={openCanvasBlueprint} onOpenParameters={locateUiParameter} navigation={blueprintNavigation} authoringSessions={uiAuthoringSessions} saving={!!busy} textPending={hasTextDraft(project, readTextScript)} onLocateUsage={locateBlueprintUsage} onActiveBlueprint={setActiveBlueprint} onActiveAnimation={setActiveUiAnimation} onPreviewControls={captureUiPreviewControls} onPreviewAction={action => uiPreviewAction.current(action)} onPreviewClosed={() => { uiPreviewEpoch.current++; }} /></NumericEditContext.Provider> : library === 'editorPages' ? <NumericEditContext.Provider value={history.numericEdit}><EditorPageWorkspace key={`${project.id}:${editorPageId}`} project={project} pageId={editorPageId} commit={commitUi} focus={editorPageFocus} assetUrl={assetUrl} onOpenTable={openTable} onUse={useGamePreset} onOpenPage={openUiPageContent} onOpenDefinition={openBlueprint} onClose={() => closeEditorPage(editorPageId)} onRestore={removedEditorPage ? () => { if (history.undoRestoresEditorPage(editorPageId)) undo(); } : undefined} onEditEnd={history.checkpoint} /></NumericEditContext.Provider> : <>
            {library === 'assets' ? <ContentBrowser {...resourceFileActions} onOpenWindow={studio.openContentWindow ? resourceWindow.openWindow : undefined} onOpenExtension={id => openExtensions(id)} onRevealAsset={studio.revealAsset ? id => studio.revealAsset!(project, id) : undefined} focus={contentFocus} onActiveSelection={setContentSelection} variant="workspace" project={project} commit={commit} open onClose={() => changeView('script')} assetUrl={assetUrl} onOpen={openContent} onDuplicateUiPage={duplicateResourceUiPage} onImport={(options, spine) => importAssets(spine, true, options)} onDropFiles={dropResourceFiles} onCreateDataTable={createTable} onCreateBlueprint={createResourceBlueprint} busy={!!busy} /> : library !== "scenes" ? (
              <Library key={resourceFocus} initialSetId={parameterSetFocus}
                onParameterSelection={setActiveParameter}
                locateParameterUsage={locateParameterUsage}
                kind={library}
                project={project}
                resource={resource}
                select={selectResource}
                commit={commit}
                assetUrl={assetUrl}
                addResource={addResource}
                onOpenBlueprint={openBlueprint}
                openUi={(id, pageId = 'ui:preferences') => {
                  const page = uiPage(project, pageId);
                  if (!page) return;
                  if (pageId === project.gameRuntime?.pageId) { openGameRuntime({ uiComponentId: id }); return; }
                  setUiPreviewInstance(undefined);
                  setLibrary('scenes'); setResource(undefined); setView('ui'); setUiId(id);
                  setUiFocus({ target: { page: page.kind, componentId: id, ...(page.template ? { instanceId: project.ui.activeInstanceId } : { customPageId: page.id }) }, request: Date.now() });
                }}
              />
            ) : view === "text" || view === "script" ? (
              <TextEditor
                key={project.id}
                project={project}
                source={readTextSource()}
                parsedResult={directoryParse}
                readTextScript={readTextScript}
                defaultChapterId={project.scenes.find(scene => scene.id === sceneId)?.chapterId}
                onChange={updateTextSource}
                onStageCommit={commitStage}
                onImport={importText}
                onExport={() => setTextExchange({})}
                onApply={applyText}
                onAuthoringEdit={(label, next, source, separate) => { if (extensionLock.current) return false; const accepted = history.commit(label, draft => { Object.assign(draft, next); synchronizeBlueprintSignatures(draft); draft.scriptText = currentScriptText(source, draft.scriptText?.sourceName); }, { separate }); if (accepted === false) return false; notify(label + '完成，可撤销'); }}
                onOpenBlueprint={openBlueprint}
                onOpenPerformance={openPerformance}
                onNotice={notify}
                preview={() => preview()}
                previewBusy={busy === '启动试玩'}
                checkedDiagnostics={allDiagnostics}
                onLocateDiagnostic={locate}
                onOpenEntrySettings={() => locate({ severity: 'warning', message: '', setting: 'entry' })}
                assetUrl={assetUrl}
                focusSourceLine={textFocusLine}
                onUndo={undo}
                onRedo={redo}
                canUndo={history.canUndo}
                canRedo={history.canRedo}
                modeControls={storyModeControls}
                onSelectionChange={selectTextLocation}
                previewSuspended={playOpen || settings}
                moduleEditor={view === 'script' ? <ScriptEditor project={project} sceneId={sceneId} selectedNodeId={nodeId} selectedLineId={lineId} revealRequest={moduleRevealRequest} objectEventReveal={objectEventReveal} editInteractionArea={editInteractionArea} commit={commit} playbackCommit={(label, edit) => commitStage(label, edit) ? undefined : false} select={selectNode} addNode={addNode} assetUrl={assetUrl} openBlueprint={openBlueprint} openPerformance={openPerformance} embedded /> : undefined}
                moduleToolbar={view === 'script' ? <ScriptEditorActions project={project} sceneId={sceneId} addNode={addNode} /> : undefined}
                moduleStage={view === 'script' ? { commit, busy: !!busy, selectNode, openBlueprint, revealInteraction: interactionReveal?.nodeId === nodeId ? interactionReveal : undefined, play: entryId => void preview({ entryId, variables: {} }) } : undefined}
                moduleSelection={view === 'script' ? { nodeId: nodeId ?? '', lineId: lineId ?? '' } : undefined}
              />
            ) : view === 'storyFlow' ? (
              <StoryFlowEditor key={project.id} project={project} sceneId={sceneId} selectedNodeId={nodeId} selectedLineId={lineId}
                diagnostics={diagnostics} commit={commit} select={selectNode} createSubgraph={createSubgraph}
                storyFocus={storyFlowFocus} onStoryScopeChange={setStoryEditorScope}
                modeControls={storyModeControls} assetUrl={assetUrl} onNotice={notify}
                onUndo={undo} onRedo={redo} canUndo={history.canUndo} canRedo={history.canRedo} suspended={playOpen || settings}
                openBlueprint={openBlueprint} openGameFlow={() => openGameFlow()}
                openPage={(id, saveMode, componentId) => { setUiAdvanced(false); locate({ severity: 'warning', message: '', ui: { page: id.startsWith('ui:') ? id.slice(3) as NonNullable<Diagnostic['ui']>['page'] : 'custom', customPageId: id.startsWith('ui:') ? undefined : id, componentId } }); if (saveMode) setUiFocus(previous => previous && ({ ...previous, saveMode })); }}
                preview={start => void preview({ flowStart: start, entryId: undefined, variables: {} })} busy={!!busy}
                storyInspector={id => <Inspector project={project} nodeId={id} lineId={id === nodeId ? lineId : undefined} view="flowchart" projectSettings={false} commit={commit} assetUrl={assetUrl} selectNode={selectNode} selectResource={selectResource} />}
                openPassage={openStoryNodeText} />
            ) : view === 'blueprint' ? (
              <PerformanceWorkspace entryRequest={blueprintEntryRequest} navigation={blueprintNavigation} onLocateUsage={locateBlueprintUsage} onOpenGraph={openCanvasBlueprint} onActiveSelection={setActiveBlueprint} project={project} target={performanceTarget} onTarget={openPerformance} commit={commitBlueprint} commitMaterialized={(label, edit) => {
                if (!commitStage(label, draft => { const before = projectEditSnapshot(draft); edit(draft); synchronizeBlueprintSignatures(draft, before); })) throw new Error('演出修改未应用，请先修复文本剧本中的错误。');
              }} assetUrl={assetUrl} focus={blueprintFocus} onNotice={notify} suspended={playOpen || settings} />
            ) : view === "flowchart" ? (
              <Blueprint
                key={project.id}
                project={project}
                sceneId={sceneId}
                selectedNodeId={nodeId}
                selectedLineId={lineId}
                diagnostics={diagnostics}
                commit={commit}
                select={selectNode}
                createSubgraph={createSubgraph}
                focus={gameFlowFocus}
                storyFocus={storyFlowFocus}
                openStory={() => { setStoryFlowFocus(previous => ({ overview: true, request: (previous?.request ?? 0) + 1 })); setView('storyFlow'); }}
                openBlueprint={openBlueprint}
                openPage={(id, saveMode, componentId) => { setUiAdvanced(false); locate({ severity: 'warning', message: '', ui: { page: id.startsWith('ui:') ? id.slice(3) as NonNullable<Diagnostic['ui']>['page'] : 'custom', customPageId: id.startsWith('ui:') ? undefined : id, componentId } }); if (saveMode) setUiFocus(previous => previous && ({ ...previous, saveMode })); }}
                preview={start => void preview({ flowStart: start, entryId: undefined, variables: {} })}
                busy={!!busy}
                storyInspector={id => <Inspector project={project} nodeId={id} view="flowchart" projectSettings={false} commit={commit} assetUrl={assetUrl} selectNode={selectNode} selectResource={selectResource} hideDialogue />}
                openPassage={openStoryNodeText}
              />
            ) : (
              <UiEditor key={extensionSession.current} authoringSessions={uiAuthoringSessions} navigation={blueprintNavigation} textPending={hasTextDraft(uiProject, readTextScript)}
                numericEdit={history.numericEdit}
                      onPreviewAction={action => uiPreviewAction.current(action)}
                      onPreviewClosed={() => { uiPreviewEpoch.current++; }}
                onLocateUsage={locateBlueprintUsage}
                storyPosition={{ nodeId, lineId }}
                onOpenGameFlow={openGameFlow}
                onLocatePageUsage={locatePageUsage}
                onLocateStory={id => locate({ severity: 'warning', message: '', nodeId: id })}
                onOpenGlobalSettings={() => { setSettingsSection('interface'); setSettings(true); }}
                onOpenPerformance={openPerformance}
                inspector={pageContext => <NumericEditContext.Provider value={history.numericEdit}><Inspector
            uiPageContext={pageContext}
            onParameter={locateUiParameter}
            project={uiProject}
            nodeId={nodeId}
            lineId={lineId}
            resource={resource}
            view="ui"
            uiId={uiId} selectUi={selectUi}
            uiSelectionRequest={`${uiSelectionRequest}:${uiFocus?.request ?? ''}`}
            projectSettings={false}
            commit={commitUi}
            assetUrl={assetUrl}
            selectNode={selectNode}
            selectResource={selectResource}
          /></NumericEditContext.Provider>}
                blueprintFocus={uiBlueprintFocus}
                prefabFocus={uiPrefabFocus}
                animationFocus={uiAnimationFocus}
                advanced={uiAdvanced}
                onAdvancedChange={setUiAdvanced}
                initialPageId={activeUiPage?.pageId} onActivePage={rememberUiPage}
                onPreviewControls={captureUiPreviewControls}
                onActiveAnimation={setActiveUiAnimation}
                onActiveBlueprint={setActiveBlueprint}
                project={uiProject}
                saving={!!busy}
                commit={commitUi}
                focus={uiFocus}
                selectedId={uiId}
                select={selectUi}
                assetUrl={assetUrl}
                openBlueprint={openCanvasBlueprint}
              />
            )}
            </>}
            </div>
          </div>}
        </main>
        {showInspector && !workspaceEmpty && (
          <Inspector
            project={project}
            nodeId={nodeId}
            lineId={lineId}
            resource={resource}
            view={view}
            uiId={uiId} selectUi={selectUi}
            uiSelectionRequest={`${uiSelectionRequest}:${uiFocus?.request ?? ''}`}
            projectSettings={false}
            commit={commit}
            assetUrl={assetUrl}
            selectNode={selectNode}
            selectResource={selectResource}
          />
        )}
      </div>
      {(contentOpen || dockOpened) && <ContentBrowser {...resourceFileActions} onOpenWindow={studio.openContentWindow ? resourceWindow.openWindow : undefined} onOpenExtension={id => openExtensions(id)} onRevealAsset={studio.revealAsset ? id => studio.revealAsset!(project, id) : undefined} onActiveSelection={setDockSelection} project={project} commit={commit} open={contentOpen && !playOpen && library !== 'assets'} onClose={() => setContentOpen(false)} assetUrl={assetUrl} onOpen={openContent} onDuplicateUiPage={duplicateResourceUiPage} onImport={(options, spine) => importAssets(spine, true, options)} onDropFiles={dropResourceFiles} onCreateDataTable={createTable} onCreateBlueprint={createResourceBlueprint} busy={!!busy} />}
      {problemsOpen && (
        <section className="problems-panel" id="workbench-problems" aria-label="问题与运行结果">
          <div className="problems-header">
            <strong>问题与运行结果</strong>
            <span>{checkFailure || (diagnosticsPending ? '正在更新' : `${allDiagnostics.length} 项`)}</span>
            <div className="spacer" />
            <IconButton
              title="关闭问题面板"
              onClick={() => setProblemsOpen(false)}
            >
              <X size={15} />
            </IconButton>
          </div>
          <div className="problems-content" ref={problemsContent}>
            {godot.status && <GodotCompatibilityStatus status={godot.status} />}
            {godotIssues.length > 0 && <div role="group" aria-label="Godot 兼容性问题">
              {renderDiagnostics(godotIssues, godotDraft)}
            </div>}
            {godot.status && 'issues' in godot.status && allDiagnostics.length > godotIssues.length && <div className="other-diagnostics">其他问题</div>}
            {checked.error && <div className="error-banner" role="alert"><span>自动检查未完成：{checked.error}</span><button type="button" className="small-button" onClick={checked.retry}>重新检查</button></div>}
            {runtimePosition && <div className="runtime-position"><button className="runtime-location" disabled={!playLocation} onClick={locatePreview}><Play size={13} /><strong>{playLocation?.label ?? '尚未进入剧情'}</strong></button><div className="runtime-state">{Object.entries(runtimePosition.variables ?? {}).map(([id, value]) => <span key={id}><b>{playProject.variables.find(variable => variable.id === id)?.name ?? id}</b><output>{typeof value === "boolean" ? value ? "是" : "否" : String(value)}</output></span>)}</div></div>}
            {renderDiagnostics(godotIssues.length ? allDiagnostics.slice(godotIssues.length) : allDiagnostics)}
            {!allDiagnostics.length && !checked.error && !godot.status && (
              <div className="no-problems">
                {diagnosticsPending ? <><LoaderCircle size={14} className="spin" />正在检查作品…</> : <><Check size={14} />未发现结构问题</>}
              </div>
            )}
            {log && <pre className="runtime-log">{log}</pre>}
          </div>
        </section>
      )}
      <footer className="status-bar">
        <button
          className={
            checkFailure || errorCount
              ? "error-status"
              : allDiagnostics.length
                ? "warning-status"
                : ""
          }
          aria-expanded={problemsOpen} aria-controls="workbench-problems" title="查看检查结果、定位问题或查看运行日志" onClick={() => setProblemsOpen(!problemsOpen)}
        >
          {diagnosticsPending ? <LoaderCircle size={13} className="spin" /> : checkFailure || errorCount || allDiagnostics.length ? (
            <AlertCircle size={13} />
          ) : godotStale ? (
            <CircleHelp size={13} />
          ) : (
            <Check size={13} />
          )}
          <span>
            {checkFailure ? checkFailure : diagnosticsPending ? '正在检查' : errorCount
              ? `${errorCount} 个错误`
              : allDiagnostics.length
                ? `${allDiagnostics.length} 个提示`
                : godotStale ? 'Godot 待复查' : '检查通过'}
          </span>
          {problemsOpen ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
        </button>
        <button type="button" className="godot-check-button" title={godotCheckScope} aria-busy={godotChecking}
          disabled={!ready || !!busy || playOpen || godotChecking} onClick={event => {
            if (document.activeElement !== event.currentTarget) flushActiveEdit();
            setProblemsOpen(true);
            problemsContent.current?.scrollTo(0, 0);
            godot.start();
          }}>检查 Godot 兼容性</button>
        <button className={`content-toggle ${resourcesVisible ? 'active' : ''}`} aria-expanded={resourcesVisible} title="资源管理器（Ctrl+空格）" onClick={() => void resourceWindow.toggle()}><PanelBottom size={14} /><span>资源管理器</span><kbd>Ctrl+空格</kbd></button>
        {studio.applyExtension && <button ref={extensionButton} className="content-toggle" type="button" title="在独立窗口中管理扩展，可与编辑器并排使用" disabled={!ready || !!busy || playOpen} onClick={() => openExtensions()}><Package size={14} />扩展</button>}
        <span className="status-message" role="status" title={busy ? busyNotice || `${busy}…` : status}>
          {busy ? (
            <>
              <LoaderCircle size={13} className="spin" />
              {busyNotice || `${busy}…`}
            </>
          ) : (
            status
          )}
        </span>
        {playLocation && <button className="runtime-status" title="定位到试玩中的剧情" onClick={locatePreview}><Play size={11} /><span>{playLocation.label}</span></button>}
        <div className="spacer" />
        <span>
          {project.scenes.length} 小章节 · {project.nodes.length} 节点
        </span>
        <IconButton title="关于叙事工坊" onClick={() => setHelpOpen(true)}>
          <CircleHelp size={14} />
        </IconButton>
      </footer>
      {projectBrowser && <ProjectBrowser bridge={studio} initialSection={projectBrowser} closing={closing} onBusyChange={value => { projectBrowserBusy.current = value; }} onReturn={() => setProjectBrowser(undefined)} onOpen={session => { adopt(session); setProjectBrowser(undefined); }} />}
      {tableFocus && <DataTableEditor key={tableFocus} project={project} id={tableFocus} commit={commit} onOpenTable={openTable}
        onClose={() => setTableFocus(undefined)} onOpenPage={id => { setTableFocus(undefined); openUiPageContent(id); }} />}
      {editorPageCreate === 'preset' && <GamePresetLibrary project={project} commit={commitUi} onUse={useGamePreset} onClose={() => setEditorPageCreate(false)} />}
      {editorPageCreate === true && <EditorPageCreate project={project} commit={commit} onClose={() => setEditorPageCreate(false)}
        onOpenUi={() => changeView('ui')} onExtensions={() => openExtensions()}
        onCreated={id => { setEditorPageCreate(false); openEditorPage(id); }} />}
      {storyObjectTarget && <StoryObjectDialog project={project} commit={commit} {...storyObjectTarget} close={() => setStoryObjectTarget(undefined)} openBlueprint={id => { setStoryObjectTarget(undefined); openBlueprint(id); }} />}
      {sceneTriggerTarget?.projectId === project.id && <SceneWorldDialog project={project} commit={commit} busy={!!busy} assetUrl={assetUrl}
        sceneId={sceneTriggerTarget.sceneId} initialObjectId={sceneTriggerTarget.objectId} initialPrefabId={sceneTriggerTarget.prefabId}
        close={() => setSceneTriggerTarget(undefined)} openBlueprint={id => { setSceneTriggerTarget(undefined); openBlueprint(id); }} />}
      {newDialog && (
        <WorkbenchDialog label="新建作品" busy={!!busy} onCancel={() => setNewDialog(false)}>
          <form
            className="dialog"
            onSubmit={(e) => {
              e.preventDefault();
              if (!newName.trim() || !validNewTemplate || busy) return;
              setNewProjectError('');
              void run('新建工程', () => withProjectLeave('新建工程', async () => {
                const session = await studio.create(newName.trim(), newTemplate);
                if (session) { adopt(session); setNewDialog(false); }
              }), result => { if (result.status === 'failed') setNewProjectError(result.message); });
            }}
          >
            <div className="dialog-header">
              <h2>新建作品</h2>
              <IconButton title="关闭" disabled={!!busy} onClick={() => setNewDialog(false)}>
                <X size={18} />
              </IconButton>
            </div>
            <Field label="作品名称">
              <input
                data-dialog-initial
                value={newName}
                maxLength={200}
                onChange={(e) => setNewName(e.target.value)}
              />
            </Field>
            <Field label="工程模板"><select value={newTemplate} onChange={event => setNewTemplate(event.target.value as ProjectTemplate)}><option value="blank">空白视觉小说</option>{availableTemplates.map(item => <option key={item.id} value={item.id} disabled={!item.available}>{item.name}</option>)}</select></Field>
            {templateLoad.pending && <p className="muted" role="status">正在读取模板；也可以直接创建空白作品。</p>}
            {templateLoad.error && <div className="workbench-form-notice" role="alert"><strong>模板列表没有读到</strong><span>{templateLoad.error}</span><span>可以选择空白作品，或重新读取模板。</span><button type="button" className="small-button" onClick={() => setTemplateAttempt(value => value + 1)}>重新读取模板</button></div>}
            <div className="project-preset">
              <Clapperboard size={20} />
              <div>
                <strong>{availableTemplates.find(item => item.id === newTemplate)?.name ?? '标准视觉小说'}</strong>
                <span>{availableTemplates.find(item => item.id === newTemplate)?.description ?? '1280 × 720 · 横屏'}</span>
              </div>
            </div>
            <p className="new-project-hint">{newTemplate !== 'blank' ? '从模板创建独立草稿，保存工程时选择作品位置。' : '创建后在第一段写下对白，按 F5 试玩；也可切换到文本模式导入文稿。'}</p>
            {newProjectError && <div className="workbench-form-notice" role="alert"><strong>作品未创建</strong><span>{newProjectError}</span><span>填写内容已保留。请检查模板和保存位置后重试。</span></div>}
            <div className="dialog-actions">
              <button
                type="button"
                className="small-button"
                disabled={!!busy}
                onClick={() => setNewDialog(false)}
              >
                取消
              </button>
              <button
                className="primary"
                type="submit"
                disabled={!newName.trim() || !!busy || !validNewTemplate}
              >
                {busy === '新建工程' ? '正在创建…' : '创建作品'}
              </button>
            </div>
          </form>
        </WorkbenchDialog>
      )}
      {nameDialog && (
        <WorkbenchDialog label={nameDialog.title} onCancel={() => setNameDialog(undefined)}>
          <form
            className="dialog"
            onSubmit={(e) => {
              e.preventDefault();
              if (nameDialog.value.trim()) {
                nameDialog.submit(nameDialog.value.trim());
                setNameDialog(undefined);
              }
            }}
          >
            <div className="dialog-header">
              <h2>{nameDialog.title}</h2>
              <IconButton title="关闭" onClick={() => setNameDialog(undefined)}>
                <X size={18} />
              </IconButton>
            </div>
            <Field label="名称">
              <input
                data-dialog-initial
                value={nameDialog.value}
                onChange={(e) =>
                  setNameDialog({ ...nameDialog, value: e.target.value })
                }
              />
            </Field>
            <div className="dialog-actions">
              <button
                type="button"
                className="small-button"
                onClick={() => setNameDialog(undefined)}
              >
                取消
              </button>
              <button
                type="submit"
                className="primary"
                disabled={!nameDialog.value.trim()}
              >
                确定
              </button>
            </div>
          </form>
        </WorkbenchDialog>
      )}
      {aiOpen && !studio.openAiWindow && <AiAssistant {...aiContext} bridge={studio} assetUrl={assetUrl} onApply={applyAiProposal} onApplyWorkflow={applyAiWorkflowProposal} onLayout={layout=>aiEditorAction.current({projectId:project.id,kind:'layout',layout})} onNavigate={target=>aiEditorAction.current({projectId:project.id,kind:'navigate',target})} onCommand={command=>aiEditorAction.current({projectId:project.id,kind:'command',command})} onUndo={undo} onClose={() => setAiOpen(false)} onLocate={locateAiLine} />}
      {textExchange && <TextExchange project={project} imported={textExchange.imported} bridge={studio} onClose={() => {textExchange.complete?.({status:'cancelled',message:'已取消导入，工程没有修改。'});setTextExchange(undefined);}} onNotice={notify} onApply={(next, label) => { history.checkpoint(); const accepted = history.commit(label, draft => Object.assign(draft, next)); history.checkpoint(); if (accepted === false) return false; setSceneId(next.scenes[0]?.id ?? ''); setNodeId(next.nodes.find(node => node.kind === 'passage')?.id); setLineId(undefined); setView('text'); setLibrary('scenes'); setResource(undefined); notify(`${label}，可撤销`);textExchange.complete?.({status:'completed',message:`${label}已应用，可撤销；工程尚未保存。`}); }} />}
      {settings && <ProjectSettings themeProject={uiProject} commitTheme={view === 'ui' ? commitUi : commit} project={project} commit={commit}
        previewSettings={play.settings} playActive={play.active} selectedNodeId={nodeId} busy={!!busy} initialSection={settingsSection}
        bridge={studio} assetUrl={assetUrl} exportEdits={exportEdits} onOpenGameRuntime={openGameRuntime} onExport={signingId => { void exportGame(undefined, signingId); setSettings(false); }} onClose={() => setSettings(false)} onPreview={() => { setSettings(false); void preview(); }} />}
      {helpOpen && (
        <WorkbenchDialog label="关于叙事工坊" onCancel={() => setHelpOpen(false)}>
          <div className="dialog">
            <div className="dialog-header">
              <h2>叙事工坊</h2>
              <IconButton title="关闭" onClick={() => setHelpOpen(false)}>
                <X size={18} />
              </IconButton>
            </div>
            <p>Visual Novel Studio</p>
            <p className="muted">
              版本 {studioVersion} · {window.studio ? import.meta.env.DEV ? "Windows 桌面开发版" : "Windows 桌面版" : "浏览器编辑模式"}
            </p>
            <p className="muted">Godot 4 游戏运行时</p>
            <details className="workbench-shortcuts"><summary>常用快捷键</summary><dl>
              <dt>保存作品／另存为</dt><dd><kbd>Ctrl+S</kbd>／<kbd>Ctrl+Shift+S</kbd></dd>
              <dt>打开资源管理器</dt><dd><kbd>Ctrl+空格</kbd></dd>
              <dt>试玩／停止</dt><dd><kbd>F5</kbd>／<kbd>Shift+F5</kbd></dd>
              <dt>在工作区标签中选择／打开</dt><dd><kbd>←</kbd> <kbd>→</kbd>／<kbd>Enter</kbd></dd>
              <dt>移动当前标签的位置</dt><dd><kbd>Alt+←</kbd> <kbd>Alt+→</kbd></dd>
            </dl></details>
          </div>
        </WorkbenchDialog>
      )}
    </div>
    {leavePrompt && <WorkbenchDialog label="工程有未保存的修改" onCancel={() => respondToProjectLeave('cancel')} onSaveShortcut={() => respondToProjectLeave('save')}>
      <section className="dialog">
        <div className="dialog-header"><h2>工程有未保存的修改</h2></div>
        <p>“{leavePrompt.name}”有未保存的修改。{leavePrompt.action}前要保存吗？</p>
        {leavePrompt.browsing && <p className="muted">可以稍后返回当前工程继续编辑。</p>}
        <div className="dialog-actions">
          <button type="button" className="small-button" data-dialog-initial onClick={() => respondToProjectLeave('cancel')}>取消</button>
          <button type="button" className="small-button" onClick={() => respondToProjectLeave('continue')}>不保存继续</button>
          <button type="button" className="primary" onClick={() => respondToProjectLeave('save')}>保存并继续</button>
        </div>
      </section>
    </WorkbenchDialog>}
    {extensionDialog && <ExtensionManager project={extensionProject} studio={studio} onApply={applyExtension} onClose={closeExtensions} initialPackageId={initialExtensionId}
      onOpenWorkspace={async (packageId, resourceId) => { openExtensionWorkspace(packageId, resourceId); closeExtensions(); }} />}
    </EditorPageNavigationContext.Provider></StoryPlaybackLocateContext.Provider></AssetImportContext.Provider></StoryAssetSessionContext.Provider>
    </GameRuntimeNavigation.Provider></RuntimeParameterObservation.Provider></ParameterNavigation.Provider>
    </OfficialBaseContext.Provider>
    </ContentNavigation.Provider></UiPageNavigation.Provider></BlueprintDebugContext.Provider>
  );
}
