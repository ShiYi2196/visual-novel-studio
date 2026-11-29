import type { UiPreviewActionHandler } from '../core/ui-preview-actions';
import type { BlueprintUsage } from '../core/blueprint-usages';
import { addProjectGraphs, projectGraphs } from '../core/project-resources';
import type { UiAnimationFocus } from './ui-animation-editor-focus';
import type { BlueprintFocus } from './BlueprintGraphEditor';
import type { OpenBlueprintGraph } from './blueprint-navigation';
import type { BlueprintSelection, UiPageSelection, UiAnimationSelection } from '../core/ai-selection';
import { UiDock } from './UiDock';
import { UiMultiInspector } from './UiMultiInspector';
import type { NumericEditControls } from './NumericEditContext';
import { UiAddMenu } from './UiAddMenu';
import { insertUiAuthoringObject, insertUiObjectRecipe, uiObjectRecipes, type UiObjectRecipeKind } from '../core/ui-object-recipes';
import { uiNativePageKinds, uiSingletonKinds } from '../core/ui-component-catalog';
import { availableBlueprintName } from '../core/blueprint-names';
import { lazyWorkspace } from './lazy-workspace';
import { createUiAuthoringSession, type UiAuthoringSession } from './ui-authoring-session';
import { useUiPreviewWindow, type UiPreviewWindowControls } from './useUiPreviewWindow';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Save, ChevronLeft, ChevronRight, Check, Circle, MapPin, Eye } from 'lucide-react';
import { editableUiComponent, effectiveUiComponents, effectiveUiTheme, localUiComponents, uiComponentLimit, type Diagnostic, type Project, type UiButtonState, type UiComponent } from '../core/model';
import { requireProjectFormat, uiConfirmationProjectFormat } from '../core/project-format';
import type { UiAuthorStateProperty } from '../core/ui-author-state';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../core/blueprint';
import { isStandaloneNode, standaloneChapter } from '../core/standalone-performance';
import { expandPreviewActions, previewActionContext } from '../core/preview-actions';
import { uiSkinAsset, uiStateNames, uiTooltip } from '../core/ui';
import { UiFontFaces, uiFontFamily } from './UiAppearance';
import { UiCollectionPreview } from './UiCollectionPreview';
import { ChoicePreview } from './UiChoicePreview';
import { UiCollectionCanvas, UiCollectionEditProvider, useUiCollectionEditSession } from './UiCollectionEditing';
import { collectionInspectorPartName, collectionInspectorPartScope } from '../core/ui-collection-inspector';
import { UiFlowEditContext, UiFlowAuthoringStatusContext, flowInspectorReference, flowEnterView, flowLocateBrowseTrail, flowBrowseTrailToView, flowValidBrowseTrail, playerFlowPreviewEntryIds, type UiFlowEditing, type FlowInspectorTarget, type FlowBrowseFrame, type FlowBrowseViewport } from './UiFlowEditing';
import { UiFlowPreviewControls } from './UiFlowPreviewControls';
import { playerFlowAllEntries, playerFlowView, playerFlowViews, playerFlowGroups, playerFlowMode, setPlayerFlowPosition } from '../core/player-flow-content';
import { storyFlowLayout } from '../core/story-flow';
import { SpinePreview } from './SpinePreview';
import { playerPreferenceKeys, playerPreferences, preferenceInfo, replacesPreferenceAction, replacesPreferenceOption, replacesPreferenceSlider, replacesStandardPreferences, replacesVoiceSlider, sliderPreferences, standardPreferenceChoices, type PlayerPreference } from '../core/preferences';
import { AuthoredPreferencePreview } from './PlayerPreferences';
import type { Commit } from './editor';
import { hexOpacity, type AssetUrl } from './StageEditor';
import { reparentUiComponent, reorderUiList, resolveUiHierarchy, uiListOrder } from '../core/ui-hierarchy';
import { UiHierarchy } from './UiHierarchy';
import { UiParentGuide, type UiParentDrop } from './UiParentGuide';
import { UiTransformHandles } from './UiTransformHandles';
import { useUiComponentTransform } from './useUiComponentTransform';
import { useUiViewport } from './useUiViewport';
import { useStableCallbacks } from './useStableCallbacks';
import { UiZoomControls } from './UiZoomControls';
import { useUiEditorCommands } from './useUiEditorCommands';
import { UiComponentContent, uiComponentPreviewStyle } from './UiComponentVisual';
import { resolveUiDesignControllerPage, uiDesignPageSnapshot } from '../core/ui-design-page-preview';
import { resolveUiComponentStates } from '../core/ui-component-state';
import { UiOverlayReference, uiConfirmationSamples, uiOverlayReferencePages, type UiOverlayReferencePage } from './UiOverlayReference';
import { nativeConfirmationSlots } from '../core/ui-native-confirmation';
import { createUiConfirmationLayout, materializeUiNativeText, type UiNativeTextBinding } from '../core/ui-native-text-authoring';
import { uiHasSystemRepeat } from '../core/ui-repeat';
import { uiPreviewStorySample } from '../core/ui-preview-game-data';
import { isUiStageDisplayActive } from '../core/ui-stage-display';
import { uiStagePlan, uiStageStorySample } from '../core/ui-stage-preview';
import { UiStageDisplaySurface } from './UiStageDisplaySurface';
import { PlaybackStage } from './UiStagePreview';
import './ui-stage-display.css';
import { uiDesignPreviewState } from '../core/ui-inspector-preview';
import { ChapterBackdrop, ChapterPreview } from './ChapterPreview';
import { chapterPresentation } from '../core/chapter';
import { createConfirmationPage, createCustomUiPage, removeCustomUiPage, type UiPageUsage } from '../core/game-flow';
import { collectUiPageUsages } from '../core/ui-page-usages';
import { chapterEditorEntries, enableUiPage, uiSelectionContext, uiSelectionFallback } from '../core/ui-page-authoring';
import { uiMainButtons, uiMenuButtons, uiQuickButtons, uiPauseButtons } from '../core/ui-page-catalog';
import { mainButtonSlot, materializeMainButton, replacesMainButton } from '../core/ui-native-main';
import { uiActionAvailable } from '../core/ui-availability';
import type { PerformanceTarget } from '../core/performance-workspace';
import { UiPagePicker, UiPageUsageHint } from './UiPagePicker';
import type { GameFlowPhase } from '../core/game-flow-schema';
import { PageConnectionDialog } from './PageConnectionDialog';
import { UiLayoutToolbar } from './UiLayoutToolbar';
import { UiSnapGuides } from './UiSnapGuides';
import { UiPageOptions } from './UiPageOptions';
import { UiPageSettings, type UiInspectorPageContext } from './UiPageSettings';
import { UiPrefabLibrary } from './UiPrefabLibrary';
import { UiLegacyMigrationDialog } from './UiLegacyMigrationDialog';
import { migrateLegacyUiProject } from '../core/ui-project-migration';
import { shareProjectBranches } from '../core/project-history';
import { projectReadSnapshot } from '../core/project-mutation';
import { UiStageViewportGuide } from './UiStageViewportGuide';
import { uiPageTheme } from '../core/ui-page-settings';
import { uiTitleBackgroundSlot } from '../core/ui-page-media';
import { setStageViewport } from '../core/stage-viewport';
import { ensureUiPageEvent, uiEventAuthoringGraph } from '../core/ui-logic';
import { synchronizeBlueprintSignatures, type BlueprintNodeType } from '../core/blueprint';
import type { UiPageLifecyclePhase } from '../core/ui-page-interface';
import type { BlueprintValue } from '../core/model';
import { UiToolbarPopover } from './UiToolbarPopover';
import { useUiSelection } from './useUiSelection';
import { useUiMarquee } from './useUiMarquee';
import { uiCanvasHitIds, uiCanvasPartScope } from '../core/ui-canvas-selection';
import { applyUiRectChanges, planUiArrangement, uiRectChangeProblem, uiSelectionRoots, type UiArrangement, type UiEditScope } from '../core/ui-arrange';
import './ui-layout-toolbar.css';

import { actionName, uiPageNames, componentNames, componentName, preferenceNames, bindingNames } from './UiNames';
export { uiPageNames, componentNames, componentName, preferenceNames, bindingNames } from './UiNames';
const specialPageKinds = uiNativePageKinds;

const UiLogicEditor = lazyWorkspace('界面事件图', () => import('./UiLogicEditor').then(module => module.UiLogicEditor));

export interface UiFocus { target: NonNullable<Diagnostic['ui']>; request: number; field?: 'action'; saveMode?: 'save' | 'load' }
interface FlowEditorSession {
  scope: string; componentId: string; inspector: FlowInspectorTarget; request: number;
  groupId?: string;
  browseTrail?: FlowBrowseFrame[];
  locate?: UiFlowEditing['locate']; preview: UiFlowEditing['preview'];
  visualState?: UiFlowEditing['visualState']; impact?: UiFlowEditing['impact']; region?: UiFlowEditing['region'];
  selectedPart?: number;
}
export function UiEditor({ textPending = false, authoringSessions, navigation, onPreviewClosed, onPreviewAction, onLocateUsage, animationFocus, blueprintFocus, prefabFocus, project, commit, numericEdit, selectedId, select: selectPrimary, assetUrl, openBlueprint, focus, dirty, saving, onSave, advanced = false, onAdvancedChange, inspector, onActiveBlueprint, onActiveAnimation, onActivePage, onPreviewControls, storyPosition, onOpenGameFlow, onLocatePageUsage, onLocateStory, onOpenGlobalSettings, onOpenPerformance }: { textPending?: boolean; authoringSessions?: Map<string, UiAuthoringSession>; navigation?: ReactNode; onPreviewClosed?: () => void; onPreviewAction?: UiPreviewActionHandler; onLocateUsage?: (usage: BlueprintUsage) => void; animationFocus?:UiAnimationFocus; blueprintFocus?:BlueprintFocus; prefabFocus?: { id: string; request: number }; project: Project; commit: Commit; numericEdit: NumericEditControls; selectedId?: string; select: (id?: string) => void; assetUrl: AssetUrl; openBlueprint?: OpenBlueprintGraph; focus?: UiFocus; dirty?: boolean; saving?: boolean; onSave?: () => void; advanced?: boolean; onAdvancedChange?: (advanced: boolean) => void; inspector?: ReactNode | ((context: UiInspectorPageContext) => ReactNode); onOpenGlobalSettings?: () => void; onOpenPerformance?: (target: PerformanceTarget) => void; onActivePage?: (selection?: UiPageSelection) => void; onActiveAnimation?: (selection?: UiAnimationSelection) => void; onActiveBlueprint?: (selection?: BlueprintSelection) => void; onPreviewControls?: (controls?: UiPreviewWindowControls) => void; storyPosition?: { nodeId?: string; lineId?: string }; onOpenGameFlow?: (phase: GameFlowPhase, stepId?: string) => void; onLocatePageUsage?: (usage: UiPageUsage) => void; onLocateStory?: (nodeId: string) => void }) {
  const setAdvanced = (value: boolean) => onAdvancedChange?.(value);
  const [initialSelection] = useState(() => uiSelectionContext(project, selectedId));
  const [page, setPage] = useState<UiComponent['page']>(initialSelection?.page ?? 'main');
  const canvas = useRef<HTMLDivElement>(null);
  const designLocate = useRef<{ id: string; scope: string } | undefined>(undefined);
  const [previewState, setPreviewState] = useState<UiButtonState>('idle');
  const [hoveredButton, setHoveredButton] = useState<string>();
  const [savePreviewMode, setSavePreviewMode] = useState<'save' | 'load'>(initialSelection?.saveMode ?? 'save');
  const [savePreviewFilled, setSavePreviewFilled] = useState(false);
  const [overlayReference, setOverlayReference] = useState<UiOverlayReferencePage>('say');
  const [confirmationSample, setConfirmationSample] = useState<keyof typeof uiConfirmationSamples>('short');
  const [customPageId, setCustomPageId] = useState(initialSelection?.customPageId ?? project.ui.customPages?.[0]?.id ?? '');
  const [pageDialog, setPageDialog] = useState<{ id: string; mode: 'connect' | 'delete' }>();
  const [prefabLibrary, setPrefabLibrary] = useState<{ id?: string }>();
  const [migrationOpen, setMigrationOpen] = useState(false);
  useEffect(() => { if (prefabFocus) { setPrefabLibrary({ id: prefabFocus.id }); onAdvancedChange?.(false); } }, [prefabFocus]);
  const inspectingDisabled = useRef<UiComponent['page'] | undefined>(undefined);
  useEffect(() => {
    if (!focus) return;
    inspectingDisabled.current = project.ui.disabledPages?.includes(focus.target.page) ? focus.target.page : undefined;
    setPage(focus.target.page);
    if (focus.target.customPageId) setCustomPageId(focus.target.customPageId);
    const component = effectiveUiComponents(project.ui).find(component => component.id === focus.target.componentId);
    if (focus.saveMode || component?.saveMode) setSavePreviewMode(focus.saveMode ?? component!.saveMode!);
  }, [focus]);
  const [hierarchyError, setHierarchyError] = useState('');
  const [highlightedId, setHighlightedId] = useState<string>();
  const [hierarchyDrop, setHierarchyDrop] = useState<UiParentDrop>();
  const [chapterId, setChapterId] = useState('');
  const [chapterReplay, setChapterReplay] = useState(0);
  const [playingChapter, setPlayingChapter] = useState(false);
  const finishChapter = useCallback(() => setPlayingChapter(false), []);
  const chapterNodes = useMemo(() => page !== 'chapterTitle' ? [] : project.nodes.flatMap(node => {
    const action = standaloneChapter(node) ?? (isStandaloneNode(node) ? expandPreviewActions(project, node.lines[0].actions, previewActionContext(project)).find(action => action.kind === 'chapter') : undefined);
    return action?.kind === 'chapter' ? [{ ...action, id: node.id }] : [];
  }), [page, project]);
  const previewChapter = chapterNodes.find(n => n.id === chapterId) ?? chapterNodes[0];
  const chapterLook = chapterPresentation(project, previewChapter);
  useEffect(() => setPlayingChapter(false), [page, chapterId, project.ui.activeInstanceId]);
  const instances = project.ui.instances ?? [];
  const customPages = project.ui.customPages ?? [];
  const activeCustomPage = customPages.find(item => item.id === customPageId) ?? customPages[0];
  const activePageId=page==='custom'?activeCustomPage?.id:'ui:'+page;
  const legacyPages = useMemo(() => {
    const result = new Set<string>();
    for (const list of [project.ui.components, ...(project.ui.instances?.map(instance => instance.components) ?? [])]) {
      for (const component of list) if (!component.objectId && !component.objectRoot) result.add('ui:' + component.page);
    }
    for (const custom of project.ui.customPages) if (custom.components.some(component => !component.objectId && !component.objectRoot)) result.add(custom.id);
    const placed = new Set(project.ui.prefabInstances?.map(instance => instance.prefabId));
    for (const prefab of project.ui.prefabs ?? []) if (!placed.has(prefab.id) && prefab.components.some(component => !component.objectId && !component.objectRoot)) result.add('prefab:' + prefab.id);
    return result;
  }, [project.ui.components, project.ui.instances, project.ui.customPages, project.ui.prefabs, project.ui.prefabInstances]);
  const viewKey = JSON.stringify([project.id, activePageId, page === 'custom' ? 'base' : project.ui.activeInstanceId ?? 'base']);
  const localAuthoringSessions = useRef(new Map<string, UiAuthoringSession>());
  const sessions = authoringSessions ?? localAuthoringSessions.current;
  const authoringSession = useMemo(() => {
    let value = sessions.get(viewKey);
    if (!value) { value = createUiAuthoringSession(); sessions.set(viewKey, value); }
    return value;
  }, [viewKey, sessions]);
  const viewport = useUiViewport(project.width, project.height, viewKey);
  const canvasScale = viewport.scale;
  const usageIndex = useMemo(() => collectUiPageUsages(project), [project]);
  const pageUsages = activePageId ? usageIndex.get(activePageId) ?? [] : [];
  const connectionActions = activePageId && <button type="button" className="small-button ui-page-usages" aria-label="页面使用位置" title="查看或添加这个页面的打开位置。只修改外观时保存即可，无需额外设置。" onClick={() => setPageDialog({ id: activePageId, mode: 'connect' })}><MapPin size={14} aria-hidden="true" /><span>页面使用位置</span>{pageUsages.length > 0 && <small>{pageUsages.length}</small>}</button>;
  const connectionDialog = pageDialog && <PageConnectionDialog key={pageDialog.id + pageDialog.mode} project={project} usages={usageIndex.get(pageDialog.id) ?? []} pageId={pageDialog.id} commit={commit} storyPosition={storyPosition} onClose={() => setPageDialog(undefined)} onLocate={onLocatePageUsage} onOpenGameFlow={onOpenGameFlow} onDelete={pageDialog.mode === 'delete' ? () => {
    const nextId = customPages.find(item => item.id !== pageDialog.id)?.id ?? '';
    commit('删除自定义页面', draft => { removeCustomUiPage(draft, pageDialog.id); }, { separate: true });
    setCustomPageId(nextId); select(undefined); setPageDialog(undefined);
  } : undefined} />;
  useEffect(()=>{onActivePage?.(activePageId?{pageId:activePageId,...(page!=='custom'?{uiInstanceId:project.ui.activeInstanceId??'base'}:{}),mode:advanced?'events':'design'}:undefined);},[activePageId, page, project.ui.activeInstanceId, advanced, onActivePage]);
  useEffect(()=>()=>onActivePage?.(undefined),[onActivePage]);
  useEffect(() => {
    if (project.ui.disabledPages?.includes(page) && inspectingDisabled.current !== page) {
      const fallback = uiSelectionFallback(project);
      setPage(fallback.page); if (fallback.customPageId) setCustomPageId(fallback.customPageId); select(undefined);
    }
  }, [page, project.ui.disabledPages]);
  const effectiveTheme = useMemo(() => uiPageTheme(project, activePageId ?? ''), [project, activePageId]);
  const pageProject = useMemo(() => ({ ...project, ui: effectiveTheme }), [project, effectiveTheme]);
  const pageSettings = page === 'custom' ? activeCustomPage ? { layout: 'custom' as const, backgroundId: activeCustomPage.backgroundId, background: activeCustomPage.background, backgroundOpacity: 1 } : undefined : effectiveTheme.pages?.[page];
  const overlayCanvas = page === 'messageBox' || page === 'custom' && activeCustomPage?.opening?.presentation === 'overlay';
  const confirmationText = uiConfirmationSamples[confirmationSample].text;
  const customLayout = page === 'custom' || pageSettings?.layout === 'custom';
  useEffect(() => {
    if (!activeCustomPage && customPages[0]) setCustomPageId(customPages[0].id);
  }, [activeCustomPage, customPages]);
  const observeCanvas = useCallback((element: HTMLDivElement | null) => {
    canvas.current = element;
    if (!element) return;
    const request = designLocate.current;
    if (request && request.scope !== viewKey) designLocate.current = undefined;
    let first = 0, second = 0;
    if (request?.scope === viewKey) first = requestAnimationFrame(() => { second = requestAnimationFrame(() => {
      if (canvas.current !== element || designLocate.current !== request) return;
      designLocate.current = undefined;
      element.querySelector<HTMLElement>('[data-component-id="' + CSS.escape(request.id) + '"]')?.scrollIntoView({ block: 'center', inline: 'center' });
    }); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); if (canvas.current === element) canvas.current = null; };
  }, [viewKey, sessions]);
  const activeInstance = instances.find(instance => instance.id === project.ui.activeInstanceId);
  const localStageRegion = (activeInstance ?? project.ui).pages?.say?.stageViewport;
  const [stageEditScope, setStageEditScope] = useState<string>();
  const localComponents = page === 'custom' ? activeCustomPage?.components ?? [] : localUiComponents(project.ui);
  const localIds = new Set(localComponents.map(component => component.id));
  const inheritedIds = new Set(page !== 'custom' && activeInstance ? effectiveUiComponents({ ...project.ui, activeInstanceId: activeInstance.baseUiId }).map(component => component.id) : []);
  const canAdd = (page !== 'custom' || !!activeCustomPage) && localComponents.length < uiComponentLimit;
  const { locateDesignComponent } = useStableCallbacks({ locateDesignComponent: (id: string) => {
    const components = page === 'custom' ? activeCustomPage?.components ?? [] : effectiveUiComponents(project.ui).filter(component => component.page === page);
    if (!components.some(component => component.id === id)) return;
    designLocate.current = { id, scope: viewKey }; select(id); onAdvancedChange?.(false);
  } });
  const pageComponents = useMemo(() => page === 'custom' ? activeCustomPage?.components ?? [] : effectiveUiComponents(project.ui).filter(component => component.page === page), [project.ui, page, activeCustomPage]);
  const objectClickTargets = useMemo(() => new Map(pageComponents.flatMap(component => component.objectId && component.kind === 'button' ? [[component.objectId, component.id] as const] : [])), [pageComponents]);
  const nativeBackgroundOwner = page === 'main' && !customLayout ? pageComponents.find(component => component.kind === 'image' && component.nativeSlot === uiTitleBackgroundSlot)?.objectId : undefined;
  const previewBackground = useMemo(() => pageSettings?.backgroundId ?? (['main', 'say', 'choice'].includes(page) ? effectiveTheme.menuBackgroundId || (page !== 'main' ? effectiveUiComponents(project.ui).find(component => component.page === 'main' && component.nativeSlot === uiTitleBackgroundSlot)?.assetId : undefined) : undefined), [pageSettings?.backgroundId, page, effectiveTheme.menuBackgroundId, project.ui]);
  const projection = useMemo(() => resolveUiDesignControllerPage(project, pageComponents, activePageId), [project, pageComponents, activePageId]);
  const hasStageDisplay = projection.components.some(isUiStageDisplayActive);
  const designStage = useMemo(() => {
    if (!hasStageDisplay || advanced) return;
    const selection = storyPosition?.nodeId && storyPosition.lineId ? { nodeId: storyPosition.nodeId, lineId: storyPosition.lineId } : undefined;
    return uiStagePlan([], 0, uiStageStorySample(project, selection)).sample;
  }, [hasStageDisplay, advanced, project, storyPosition?.nodeId, storyPosition?.lineId]);
  const stageEditing = page === 'say' && !advanced && !saving && !hasStageDisplay && stageEditScope === viewKey && !!localStageRegion && !localStageRegion.objectId;
  useEffect(() => { if (!stageEditing) setStageEditScope(undefined); }, [stageEditing]);
  const designSnapshots = useMemo(() => new Map(projection.components.map(component => [component.id, uiDesignPageSnapshot(project, component, overlayCanvas ? { message: confirmationText } : {})])), [projection, project, overlayCanvas, confirmationText]);
  const designComponents = useMemo(() => [...designSnapshots.values()].map(snapshot => snapshot.component), [designSnapshots]);
  const designStates = useMemo(() => resolveUiComponentStates(designComponents, { design: true }), [designComponents]);
  const visibleInHierarchy = useCallback((component: UiComponent) => page !== 'save' || !component.saveMode || component.saveMode === savePreviewMode, [page, savePreviewMode]);
  const visibleOnCanvas = useCallback((component: UiComponent) => visibleInHierarchy(component) && designSnapshots.get(component.id)?.values.visible !== false, [visibleInHierarchy, designSnapshots]);
  const selection = useUiSelection(viewKey, pageComponents.filter(visibleInHierarchy).map(c => c.id), selectedId, selectPrimary);
  const layoutSelectionIds = useMemo(() => [...new Set(selection.ids.map(id => pageComponents.find(component => component.id === id)?.objectId ?? id))], [selection.ids, pageComponents]);
  const layoutSelectedId = pageComponents.find(component => component.id === selectedId)?.objectId ?? selectedId;
  const collectionEditing = useUiCollectionEditSession({ scope: viewKey, components: pageComponents, selectedIds: selection.ids, enabled: !advanced,
    onSelectComponent: selection.select, previewState, onPreviewStateChange: setPreviewState, savePreviewMode, onSavePreviewModeChange: setSavePreviewMode });
  const collectionPart = collectionEditing.selection;
  const collectionComponent = collectionPart && pageComponents.find(component => component.id === collectionPart.componentId);
  const [flowSelection, setFlowSelection] = useState<FlowEditorSession>();
  const flowRequest = useRef(0), flowMounted = useRef(true);
  useEffect(() => { flowMounted.current = true; return () => { flowMounted.current = false; }; }, []);
  const selectedFlow = !advanced && !collectionPart && selection.ids.length === 1 ? pageComponents.find(c => c.id === selectedId && c.kind === 'flowchart') : undefined;
  const flowAllEntries = useMemo(() => selectedFlow ? playerFlowAllEntries(project, selectedFlow) : [], [project, selectedFlow]);
  const flowAllEntryIds = useMemo(() => new Set(flowAllEntries.map(entry => entry.id)), [flowAllEntries]);
  const flowGroups = useMemo(() => selectedFlow ? playerFlowGroups(selectedFlow) : [], [selectedFlow]);
  const flowViews = useMemo(() => selectedFlow ? playerFlowViews(project, selectedFlow) : undefined, [project, selectedFlow]);
  const flowProgressIds = useMemo(() => selectedFlow ? playerFlowPreviewEntryIds(project, selectedFlow) : [], [project, selectedFlow]);
  const flowScope = selectedFlow ? JSON.stringify([viewKey, selectedFlow.id, playerFlowMode(selectedFlow)]) : undefined;
  const storedFlowSession = flowScope && flowSelection?.scope === flowScope ? flowSelection : undefined;
  const flowTrail = flowViews ? flowValidBrowseTrail(flowViews.root, flowViews.views, storedFlowSession?.browseTrail ?? (storedFlowSession?.groupId ? [{ viewId: storedFlowSession.groupId }] : [])) : [];
  const flowTrailKey = JSON.stringify(flowTrail), flowGroupId = flowTrail.at(-1)?.viewId;
  const flowView = flowViews && (flowGroupId ? flowViews.views.get(flowGroupId) : flowViews.root);
  const flowEntries = flowView?.entries ?? [];
  const flowEntryIds = useMemo(() => new Set(flowEntries.map(entry => entry.id)), [flowEntries]);
  const flowViewports = useRef(new Map<string, FlowBrowseViewport>());
  useEffect(() => { flowViewports.current.clear(); }, [flowScope]);
  const rawFlowTarget = storedFlowSession?.inspector;
  const flowGraph = useMemo(() => selectedFlow && rawFlowTarget?.kind === 'edge' ? storyFlowLayout(project, selectedFlow, flowGroupId, flowView) : undefined, [project, selectedFlow, flowGroupId, rawFlowTarget?.kind, flowView]);
  let flowTarget: FlowInspectorTarget = rawFlowTarget ?? { kind: 'map' };
  const targetPresetId = flowTarget.kind === 'preset' ? flowTarget.presetId : undefined;
  if (flowTarget.kind === 'node' && !flowAllEntryIds.has(flowTarget.nodeId)
    || flowTarget.kind === 'call' && !flowEntries.some(entry => entry.callId === (flowTarget.kind === 'call' ? flowTarget.callId : undefined))
    || flowTarget.kind === 'group' && !flowGroups.some(group => flowTarget.kind === 'group' && group.id === flowTarget.groupId)
    || flowTarget.kind === 'edge' && !flowGraph?.edges.some(edge => flowTarget.kind === 'edge' && edge.from === flowTarget.from && edge.to === flowTarget.to)
    || flowTarget.kind === 'preset' && !!targetPresetId && !project.ui.flowStyles?.some(preset => preset.id === targetPresetId)) flowTarget = { kind: 'map' };
  else if (flowTarget.kind === 'base' || flowTarget.kind === 'preset') {
    const nodeId = flowInspectorReference(flowTarget, flowAllEntries);
    if (flowTarget.nodeId !== nodeId) flowTarget = { ...flowTarget, nodeId };
  }
  const flowTargetKey = JSON.stringify(flowTarget);
  const flowTargetValid = JSON.stringify(rawFlowTarget) === flowTargetKey;
  const flowCurrent = useRef({ scope: flowScope, target: flowTargetKey, groupId: flowGroupId, trail: flowTrailKey, saving: !!saving });
  flowCurrent.current = { scope: flowScope, target: flowTargetKey, groupId: flowGroupId, trail: flowTrailKey, saving: !!saving };
  const flowInternal = !!selectedFlow && (flowTarget.kind !== 'map' || !!flowGroupId);
  const makeFlowSession = (): FlowEditorSession => ({ scope: flowScope!, componentId: selectedFlow!.id, inspector: { kind: 'map' }, request: flowRequest.current, preview: { mode: 'all' } });
  // Hide invalid sessions immediately and discard them after rendering, so a
  // later visit to the same page or component cannot revive an old preview.
  useEffect(() => {
    if (!flowSelection) return;
    if (flowSelection.scope !== flowScope) setFlowSelection(previous => previous === flowSelection ? undefined : previous);
    else if (JSON.stringify(flowSelection.inspector) !== flowTargetKey || flowSelection.groupId !== flowGroupId || JSON.stringify(flowSelection.browseTrail ?? []) !== flowTrailKey) {
      const request = ++flowRequest.current;
      const sameAppearance = flowSelection.inspector.kind === flowTarget.kind && (flowTarget.kind === 'base' || flowTarget.kind === 'preset' && flowSelection.inspector.kind === 'preset' && flowSelection.inspector.presetId === flowTarget.presetId);
      setFlowSelection(previous => previous && previous === flowSelection ? { ...previous, groupId: flowGroupId, browseTrail: flowTrail, inspector: flowTarget, request, locate: undefined, visualState: sameAppearance ? previous.visualState : undefined, impact: undefined, region: sameAppearance ? previous.region : undefined, selectedPart: undefined } : previous);
    }
  }, [flowSelection, flowScope, flowTargetKey, flowGroupId, flowTrailKey]);
  const inspectFlow = useCallback((target: FlowInspectorTarget, locate = false) => {
    if (!flowMounted.current || !flowScope || flowCurrent.current.scope !== flowScope || flowCurrent.current.groupId !== flowGroupId || !selectedFlow) return;
    if (target.kind === 'node' && !flowAllEntryIds.has(target.nodeId)
      || target.kind === 'call' && !flowEntries.some(entry => entry.callId === target.callId)
      || target.kind === 'group' && !flowGroups.some(group => group.id === target.groupId)
      || target.kind === 'edge' && !(flowGraph ?? storyFlowLayout(project, selectedFlow, flowGroupId, flowView)).edges.some(edge => edge.from === target.from && edge.to === target.to)
      || target.kind === 'preset' && !!target.presetId && !project.ui.flowStyles?.some(preset => preset.id === target.presetId)) return;
    const inspector = target.kind === 'base' || target.kind === 'preset' ? { ...target, nodeId: flowInspectorReference(target, flowAllEntries) } : target;
    const request = ++flowRequest.current;
    setFlowSelection(previous => {
      const session = previous?.scope === flowScope ? previous : makeFlowSession();
      const natural = inspector.kind === 'map' || inspector.kind === 'sources' || inspector.kind === 'group' || inspector.kind === 'call' || inspector.kind === 'edge';
      const sameTarget = JSON.stringify(session.inspector) === JSON.stringify(inspector);
      const previousNodeId = 'nodeId' in session.inspector ? session.inspector.nodeId : undefined;
      const nextNodeId = 'nodeId' in inspector ? inspector.nodeId : undefined;
      const selectedPart = inspector.kind === 'map' ? undefined : nextNodeId && previousNodeId === nextNodeId ? session.selectedPart ?? 0 : 0;
      const previousCall = session.inspector.kind === 'call' ? flowEntries.find(entry => entry.callId === (session.inspector.kind === 'call' ? session.inspector.callId : undefined)) : undefined;
      const locateTrail = previousCall?.viewId && previousCall.callId ? flowEnterView(flowTrail, { viewId: previousCall.viewId, callId: previousCall.callId }) : flowTrail;
      const browseTrail = inspector.kind === 'node' && locate && flowViews ? flowLocateBrowseTrail(flowViews.root, flowViews.views, inspector.nodeId, locateTrail) ?? flowTrail : flowTrail;
      const groupId = browseTrail.at(-1)?.viewId;
      return { ...session, groupId, browseTrail, inspector, request, locate: inspector.kind === 'node' && locate ? { nodeId: inspector.nodeId, request } : undefined,
        visualState: natural ? undefined : session.visualState, impact: natural || !sameTarget ? undefined : session.impact, region: sameTarget && !natural ? session.region : undefined, selectedPart };
    });
  }, [flowScope, selectedFlow, flowGroupId, flowEntryIds, flowAllEntryIds, flowAllEntries, flowGroups, flowGraph, project, flowViews, flowTrailKey, flowEntries]);
  const enterFlowView = (viewId: string, callId?: string) => {
    if (!flowScope || !flowViews || flowCurrent.current.scope !== flowScope || flowCurrent.current.trail !== flowTrailKey || !flowViews.views.has(viewId)) return;
    const entry = flowEntries.find(item => (item.viewId ?? item.groupId) === viewId && (!callId || item.callId === callId));
    const requested = flowViews.views.get(viewId)!;
    if (!entry && !(requested.kind === 'group' && requested.parentViewId === flowView?.id)) return;
    const browseTrail = flowEnterView(flowTrail, { viewId, ...(callId ? { callId } : {}) });
    const request = ++flowRequest.current;
    setFlowSelection(previous => ({ ...(previous?.scope === flowScope ? previous : makeFlowSession()), browseTrail, groupId: browseTrail.at(-1)?.viewId, inspector: { kind: 'map' }, request, locate: undefined, visualState: undefined, impact: undefined, region: undefined, selectedPart: undefined }));
  };
  const backFlowView = () => {
    if (!flowScope || flowCurrent.current.scope !== flowScope || flowCurrent.current.trail !== flowTrailKey || !flowTrail.length) return;
    const browseTrail = flowTrail.slice(0, -1), request = ++flowRequest.current, departed = flowTrail.at(-1)!;
    const inspector: FlowInspectorTarget = departed.callId ? { kind: 'call', callId: departed.callId } : { kind: 'map' };
    setFlowSelection(previous => ({ ...(previous?.scope === flowScope ? previous : makeFlowSession()), browseTrail, groupId: browseTrail.at(-1)?.viewId, inspector, request, locate: undefined, visualState: undefined, impact: undefined, region: undefined, selectedPart: undefined }));
  };
  const exitFlowScope = () => flowTarget.kind === 'map' && flowGroupId ? backFlowView() : inspectFlow((flowTarget.kind === 'base' || flowTarget.kind === 'preset') && flowTarget.nodeId ? { kind: 'node', nodeId: flowTarget.nodeId } : { kind: 'map' });
  const flowReferenceNodeId = 'nodeId' in flowTarget ? flowTarget.nodeId : undefined;
  const flowNodeName = flowAllEntries.find(entry => entry.id === flowReferenceNodeId)?.name;
  const flowPresetId = flowTarget.kind === 'preset' ? flowTarget.presetId : undefined;
  const flowScopeName = flowTarget.kind === 'node' ? `当前节点：${flowNodeName ?? '剧情节点'}`
    : flowTarget.kind === 'call' ? `子剧情：${flowEntries.find(entry => entry.callId === (flowTarget.kind === 'call' ? flowTarget.callId : undefined))?.name ?? '子剧情'}`
    : flowTarget.kind === 'group' ? `显示分组：${flowGroups.find(group => flowTarget.kind === 'group' && group.id === flowTarget.groupId)?.name ?? '分组'}`
    : flowTarget.kind === 'edge' ? '连线来源'
    : flowTarget.kind === 'base' ? '本图基础外观'
    : flowTarget.kind === 'preset' ? `外观预设：${project.ui.flowStyles?.find(preset => preset.id === flowPresetId)?.name ?? '预设'}` : flowTarget.kind === 'map' && flowGroupId ? flowView?.name ?? '子剧情' : selectedFlow && playerFlowMode(selectedFlow) === 'custom' ? '本图剧情' : '剧情来源';
  const flowBackLabel = (flowTarget.kind === 'base' || flowTarget.kind === 'preset') && flowTarget.nodeId ? '返回当前节点' : flowTarget.kind === 'map' && flowGroupId ? '返回上一级剧情图' : flowGroupId ? '返回当前剧情图' : '返回整张图';
  const alignmentReferenceId = uiSelectionRoots(pageComponents, layoutSelectionIds).length > 1 ? layoutSelectionIds.at(-1) : undefined;
  // Explicit object selection (including its hierarchy row) leaves the internal view.
  // The part session uses selection.select directly when entering or changing a part.
  const select = (id?: string, additive = false) => { setStageEditScope(undefined); collectionEditing.clear(); if (!additive && selectedFlow && id === selectedFlow.id) inspectFlow({ kind: 'map' }); else setFlowSelection(undefined); selection.select(id, additive); };
  const selectMany = (ids: readonly string[]) => { collectionEditing.clear(); setFlowSelection(undefined); selection.selectMany(ids); };
  const editScope: UiEditScope = { page, ownerId: page === 'custom' ? activeCustomPage?.id : project.ui.activeInstanceId };
  const [layoutFeedback, setLayoutFeedback] = useState('');
  const [snapEnabled, setSnapEnabled] = useState(() => { try { return localStorage.getItem('vns-ui-smart-snap') !== 'off'; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem('vns-ui-smart-snap', snapEnabled ? 'on' : 'off'); } catch { /* Keep the current session preference. */ } }, [snapEnabled]);
  const selectionKey = selection.ids.join('/');
  useEffect(() => setLayoutFeedback(''), [viewKey, selectionKey]);
  const arrange = (operation: UiArrangement, label: string) => {
    if (collectionPart || flowInternal) return;
    const plan = planUiArrangement(designComponents, layoutSelectionIds, project, operation, visibleOnCanvas);
    const problem = plan.problem ?? uiRectChangeProblem(project, editScope, plan.changes);
    if (problem) { setLayoutFeedback(problem); return; }
    if (!plan.changes.length) { setLayoutFeedback('无需调整'); return; }
    if (commit(label, draft => applyUiRectChanges(draft, editScope, plan.changes), { separate: true }) === false) return;
    setLayoutFeedback(label);
  };
  const listComponents = pageComponents;
  const transform = useUiComponentTransform({ canvas, components: pageComponents, designComponents, page, ownerId: page === 'custom' ? activeCustomPage?.id : activeInstance?.id,
    project, commit, selectedIds: layoutSelectionIds, select, canEdit: id => localIds.has(id) || canAdd, visible: visibleOnCanvas, onProblem: setLayoutFeedback, snapEnabled, enabled: !advanced && !stageEditing, selectionOnly: !!collectionPart || flowInternal });
  const previewWindow = useUiPreviewWindow(project, pageComponents, activePageId ?? '', assetUrl, onPreviewAction, onPreviewClosed);
  useEffect(() => {
    onPreviewControls?.({ show: previewWindow.show, close: previewWindow.close });
    return () => onPreviewControls?.(undefined);
  }, [onPreviewControls, previewWindow.show, previewWindow.close]);
  const previewButton = <button className="small-button" disabled={!activePageId} aria-pressed={previewWindow.open} title={previewWindow.open ? '显示已打开的当前页面预览' : '从当前页面预览（不执行整条游戏流程）'} onClick={() => void previewWindow.show()}>预览窗口</button>;
  const previewError = previewWindow.error && <div className="ui-event-notice" role="alert">{previewWindow.error}</div>;
  const customPreferences = customLayout || replacesStandardPreferences(projection.components);
  const canReorder = page === 'custom' || localComponents.length + pageComponents.filter(c => !localIds.has(c.id)).length <= uiComponentLimit;
  const moveFlowNode = (id: string, nodeId: string, position?: { x: number; y: number }) => {
    if (!flowMounted.current || !flowScope || flowCurrent.current.scope !== flowScope || flowCurrent.current.groupId !== flowGroupId || flowCurrent.current.saving || selectedFlow?.id !== id || selectedFlow.editor?.locked || saving || selectedFlow.list?.layout !== 'flow' || !flowEntryIds.has(nodeId)) return;
    if (position && (!Number.isFinite(position.x) || !Number.isFinite(position.y) || position.x < 0 || position.y < 0)) return;
    commit('流程图节点位置', draft => {
      if (!flowMounted.current || flowCurrent.current.scope !== flowScope || flowCurrent.current.groupId !== flowGroupId || flowCurrent.current.saving || draft.id !== project.id || page !== 'custom' && draft.ui.activeInstanceId !== project.ui.activeInstanceId) return;
      const changed = page === 'custom' ? draft.ui.customPages?.find(item => item.id === activeCustomPage?.id)?.components.find(c => c.id === id) : editableUiComponent(draft.ui, id);
      if (!changed || changed.kind !== 'flowchart' || changed.page !== page || changed.editor?.locked || changed.list?.layout !== 'flow' || !playerFlowView(draft, changed, flowGroupId).entries.some(entry => entry.id === nodeId)) return;
      setPlayerFlowPosition(changed, nodeId, position, flowGroupId);
    }, { separate: true });
  };
  const setFlowVisualState = useCallback((value?: UiButtonState) => {
    if (!flowMounted.current || !flowScope || flowCurrent.current.scope !== flowScope || flowCurrent.current.target !== flowTargetKey) return;
    setFlowSelection(previous => { const session = previous?.scope === flowScope ? previous : makeFlowSession(); return JSON.stringify(session.inspector) !== flowTargetKey || session.visualState === value ? previous : { ...session, visualState: value }; });
  }, [flowScope, flowTargetKey]);
  const setFlowImpact = useCallback((value?: UiFlowEditing['impact']) => {
    if (!flowMounted.current || !flowScope || flowCurrent.current.scope !== flowScope || flowCurrent.current.target !== flowTargetKey) return;
    const impact = value ? { nodeIds: [...new Set(value.nodeIds)].filter(id => flowAllEntryIds.has(id)), label: value.label } : undefined;
    setFlowSelection(previous => { const session = previous?.scope === flowScope ? previous : makeFlowSession(); return JSON.stringify(session.inspector) !== flowTargetKey || JSON.stringify(session.impact) === JSON.stringify(impact) ? previous : { ...session, impact }; });
  }, [flowScope, flowTargetKey, flowAllEntryIds]);
  const setFlowPreview = useCallback((value: UiFlowEditing['preview']) => {
    if (!flowMounted.current || !flowScope || flowCurrent.current.scope !== flowScope) return;
    const preview = { mode: value.mode, currentId: value.currentId && flowProgressIds.includes(value.currentId) ? value.currentId : undefined };
    setFlowSelection(previous => { const session = previous?.scope === flowScope ? previous : makeFlowSession(); return JSON.stringify(session.preview) === JSON.stringify(preview) ? previous : { ...session, preview }; });
  }, [flowScope, flowProgressIds]);
  const setFlowRegion = useCallback((region?: UiFlowEditing['region']) => {
    if (!flowMounted.current || !flowScope || flowCurrent.current.scope !== flowScope || flowCurrent.current.target !== flowTargetKey) return;
    setFlowSelection(previous => { const session = previous?.scope === flowScope ? previous : makeFlowSession(); return JSON.stringify(session.inspector) !== flowTargetKey || session.region === region ? previous : { ...session, region }; });
  }, [flowScope, flowTargetKey]);
  const setFlowSelectedPart = useCallback((index: number) => {
    if (!flowMounted.current || !flowScope || flowCurrent.current.scope !== flowScope || flowCurrent.current.target !== flowTargetKey || !Number.isInteger(index) || index < 0) return;
    setFlowSelection(previous => {
      if (!previous || previous.scope !== flowScope || JSON.stringify(previous.inspector) !== flowTargetKey || previous.inspector.kind === 'map') return previous;
      const selectedPart = previous.inspector.kind === 'sources' ? 0 : index;
      return previous.selectedPart === selectedPart ? previous : { ...previous, selectedPart };
    });
  }, [flowScope, flowTargetKey]);
  const flowEditing: UiFlowEditing | undefined = selectedFlow ? {
    componentId: selectedFlow.id,
    groupId: flowGroupId,
    browseTrail: flowTrail, browseNames: flowTrail.map(frame => flowViews?.views.get(frame.viewId)?.name ?? '剧情分组'), view: flowView, enterView: enterFlowView, backView: backFlowView, viewports: flowViewports.current,
    entryIds: playerFlowMode(selectedFlow) === 'custom' || project.nodes.some(node => node.kind === 'call') ? flowProgressIds : undefined,
    enterGroup: groupId => {
      if (!groupId) { backFlowView(); return; }
      const entry = flowEntries.find(item => item.groupId === groupId || item.viewId === groupId);
      const groupView = flowViews && [...flowViews.views.values()].find(view => view.kind === 'group' && view.groupId === groupId && view.parentViewId === flowView?.id);
      if (entry) enterFlowView(entry.viewId ?? entry.groupId!);
      else if (groupView?.id) enterFlowView(groupView.id);
      else if (flowScope && flowViews && flowCurrent.current.scope === flowScope) {
        const candidate = [...flowViews.views.values()].find(view => view.kind === 'group' && view.groupId === groupId);
        const browseTrail = candidate?.id ? flowBrowseTrailToView(flowViews.root, flowViews.views, candidate.id) : undefined;
        if (!browseTrail) return;
        const request = ++flowRequest.current;
        setFlowSelection(previous => ({ ...(previous?.scope === flowScope ? previous : makeFlowSession()), browseTrail, groupId: browseTrail.at(-1)?.viewId, inspector: { kind: 'map' }, request, locate: undefined, visualState: undefined, impact: undefined, region: undefined, selectedPart: undefined }));
      }
    },
    locateSource: onLocateStory,
    inspector: flowTarget, inspect: inspectFlow,
    nodeId: flowReferenceNodeId,
    selectionRequest: storedFlowSession?.request ?? flowRequest.current,
    locate: flowTargetValid ? storedFlowSession?.locate : undefined,
    select: (nodeId, locate = false) => {
      const entry = flowEntries.find(item => item.id === nodeId);
      inspectFlow(!nodeId ? { kind: 'map' } : entry?.callId ? { kind: 'call', callId: entry.callId } : entry?.groupId ? { kind: 'group', groupId: entry.groupId } : { kind: 'node', nodeId }, locate);
    },
    locateNode: nodeId => {
      if (!flowScope || flowCurrent.current.scope !== flowScope || flowCurrent.current.target !== flowTargetKey || !flowAllEntryIds.has(nodeId)) return;
      const request = ++flowRequest.current;
      const browseTrail = flowViews ? flowLocateBrowseTrail(flowViews.root, flowViews.views, nodeId, flowTrail) ?? flowTrail : flowTrail;
      setFlowSelection(previous => previous?.scope === flowScope && JSON.stringify(previous.inspector) === flowTargetKey ? { ...previous, browseTrail, groupId: browseTrail.at(-1)?.viewId, locate: { nodeId, request } } : previous);
    },
    move: moveFlowNode, movable: !selectedFlow.editor?.locked && !saving && selectedFlow.list?.layout === 'flow',
    preview: storedFlowSession?.preview ?? { mode: 'all' }, setPreview: setFlowPreview,
    visualState: flowTargetValid ? storedFlowSession?.visualState : undefined, setVisualState: setFlowVisualState,
    impact: flowTargetValid ? storedFlowSession?.impact : undefined, setImpact: setFlowImpact,
    region: flowTargetValid ? storedFlowSession?.region : undefined, setRegion: setFlowRegion,
    selectedPart: flowTarget.kind === 'map' ? undefined : flowTargetValid ? storedFlowSession?.selectedPart ?? 0 : 0, setSelectedPart: setFlowSelectedPart,
  } : undefined;
  const editInHierarchy = (id: string, change: (component: UiComponent) => void, stateProperty?: UiAuthorStateProperty) => {
    if (saving || textPending) return false;
    return commit(stateProperty === 'active' ? '切换对象启用' : stateProperty === 'visible' ? '切换对象游戏显示' : '调整对象层级', draft => {
      if (draft.id !== project.id || page !== 'custom' && draft.ui.activeInstanceId !== project.ui.activeInstanceId) return;
      const changed = page === 'custom' ? draft.ui.customPages?.find(item => item.id === activeCustomPage?.id)?.components.find(c => c.id === id) : editableUiComponent(draft.ui, id);
      if (!changed || stateProperty && changed.propertyControls?.[stateProperty]) return;
      const before = stateProperty && changed[stateProperty];
      change(changed);
      if (stateProperty && before !== false && changed[stateProperty] === false) requireProjectFormat(draft, uiConfirmationProjectFormat);
    }, stateProperty ? { separate: true } : undefined);
  };
  const reorderInHierarchy = (id: string, targetId: string, placement: 'before' | 'after') => {
    if (!canReorder || collectionPart || flowInternal) return false;
    try {
      const changes = reorderUiList(listComponents, id, targetId, placement, project);
      if (!changes.length) return false;
      if (localComponents.length + changes.filter(item => !localIds.has(item.id)).length > uiComponentLimit) throw new Error('当前界面组件数量已达到上限。');
      if (commit('调整对象层级顺序', draft => {
        for (const item of changes) {
          const changed = page === 'custom' ? draft.ui.customPages.find(page => page.id === activeCustomPage?.id)?.components.find(c => c.id === item.id) : editableUiComponent(draft.ui, item.id);
          if (changed) Object.assign(changed, item.change);
        }
      }) === false) return false;
      setHierarchyError(''); return true;
    } catch (error) { setHierarchyError((error as Error).message); return false; }
  };
  const moveInHierarchy = (id: string, to: number) => {
    const parentId = listComponents.find(c => c.id === id)?.parentId;
    const siblings = uiListOrder(listComponents).filter(c => !c.objectId && c.parentId === parentId && visibleInHierarchy(c));
    const from = siblings.findIndex(c => c.id === id);
    if (from < 0 || to < 0 || to >= siblings.length || from === to) return;
    reorderInHierarchy(id, siblings[to].id, to < from ? 'before' : 'after');
  };
  const reparentInHierarchy = (id: string, parentId?: string) => {
    if (!canReorder || collectionPart || flowInternal || !pageComponents.some(c => c.id === id && c.parentId !== parentId)) return false;
    try {
      const change = reparentUiComponent(pageComponents, id, parentId, project);
      if (editInHierarchy(id, c => { Object.assign(c, change); }) === false) return false;
      setHierarchyError('');
      return true;
    } catch (error) { setHierarchyError((error as Error).message); return false; }
  };
  const designRows = useMemo(() => {
    const changes = new Map(transform.preview.map(change => [change.id, change.rect]));
    return resolveUiHierarchy(designComponents.map(c => changes.has(c.id) ? { ...c, ...changes.get(c.id) } : c), {
    design: true, viewport: project, playerOpacity: Number(project.playerDefaults?.dialogueOpacity ?? 1),
    visible: visibleOnCanvas,
    state: component => uiDesignPreviewState(previewState === 'idle' && hoveredButton === component.id ? 'hover' : previewState, component, designSnapshots.get(component.id)?.values, !component.action || uiActionAvailable(project.ui, component.action)),
    });
  }, [designComponents, designSnapshots, visibleOnCanvas, transform.preview, project.width, project.height, project.ui.disabledPages, project.playerDefaults?.dialogueOpacity, previewState, hoveredButton]);
  const partScope = useMemo(() => uiCanvasPartScope(pageComponents, selectedId), [pageComponents, selectedId]);
  const openComponentPart = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!partScope.owners.size || event.button !== 0 || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey || (event.target as Element).closest('[data-resize-handle]')) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const point = { x: (event.clientX - rect.left) * project.width / rect.width, y: (event.clientY - rect.top) * project.height / rect.height };
    const part = partScope.enter(uiCanvasHitIds(designRows, point, project));
    if (part) { event.preventDefault(); event.stopPropagation(); select(part); }
  };
  const marquee = useUiMarquee({ canvas, rows: designRows, width: project.width, height: project.height, scale: canvasScale, partOwners: partScope.owners,
    scope: JSON.stringify([viewKey, savePreviewMode]), revision: designComponents, enabled: !advanced && !stageEditing && !collectionPart && !flowInternal && !playingChapter,
    selectedIds: layoutSelectionIds, selectMany, transform });
  const selectedSet = new Set(marquee.previewIds ?? layoutSelectionIds);
  const transformComponent = !stageEditing && !collectionPart && !flowInternal && !marquee.previewIds && layoutSelectionIds.length === 1 ? designRows.find(row => row.component.id === layoutSelectionIds[0] && row.visible && !row.component.editor?.locked && (localIds.has(row.component.id) || canAdd))?.component : undefined;
  const commands = useUiEditorCommands({ project, components: pageComponents, designComponents, page, customPageId: activeCustomPage?.id, selectedId: layoutSelectedId, selectedIds: layoutSelectionIds, select, selectMany, nudge: delta => arrange({ kind: 'move', delta }, '微调界面组件位置'), commit,
    canEdit: id => localIds.has(id) || canAdd, viewport, enabled: !advanced && !stageEditing, visible: visibleOnCanvas, partOwners: partScope.owners,
    partEditing: collectionPart ? { componentId: collectionPart.componentId, onExit: collectionEditing.clear } : flowInternal && selectedFlow ? { componentId: selectedFlow.id, onExit: exitFlowScope, label: `正在编辑${flowScopeName}；在属性面板中调整。`, exitLabel: flowBackLabel } : undefined });
  const singletonKinds = uiSingletonKinds;
  const addPreset = (kind: UiObjectRecipeKind) => {
    if (!activePageId || !canAdd || saving) return;
    try {
      let rootId: string | undefined;
      if (commit(`从预设创建${uiObjectRecipes[kind].name}`, draft => { rootId = insertUiObjectRecipe(draft, activePageId, kind).id; }, { separate: true }) === false) return;
      if (rootId) select(rootId);
      setHierarchyError('');
    } catch (error) { setHierarchyError(error instanceof Error ? error.message : String(error)); }
  };
  const has = (kind: UiComponent['kind'], binding?: UiComponent['binding']) => projection.components.some(component => component.kind === kind && (!binding || component.binding === binding));
  const hasPreferenceAction = (action: NonNullable<UiComponent['action']>) => projection.components.some(c => replacesPreferenceAction(c, action));
  const confirmSlots = page === 'messageBox' ? nativeConfirmationSlots(projection.components) : undefined;
  const add = (kind?: UiComponent['kind'], patch: Partial<UiComponent> = {}) => {
    const existing = kind && singletonKinds.has(kind) && pageComponents.find(component => component.kind === kind);
    if (existing) { select(existing.objectId ?? existing.id); return; }
    if (!canAdd || !activePageId || saving) return;
    try {
      let rootId: string | undefined;
      const result = commit('添加界面对象', draft => {
        if (kind === 'button' && activePageId === 'ui:main' && patch.nativeSlot?.startsWith('main:')) {
          const { x, y, width, height } = patch;
          const placement = x === undefined || y === undefined || width === undefined || height === undefined ? undefined : { x, y, width, height };
          rootId = materializeMainButton(draft, patch.nativeSlot, projection.components, placement).objectId;
        } else rootId = insertUiAuthoringObject(draft, activePageId, kind, patch).id;
      }, { separate: true });
      if (result === false) return;
      if (rootId) select(rootId);
      setHierarchyError('');
    } catch (error) { setHierarchyError(error instanceof Error ? error.message : String(error)); }
  };
  const nativeBounds = (element: HTMLElement) => {
    if (!canvas.current) return;
    const parent = canvas.current.getBoundingClientRect();
    const bounds = element.getBoundingClientRect();
    if (!parent.width || !parent.height) return;
    return { x: Math.max(0, (bounds.x - parent.x) / parent.width), y: Math.max(0, (bounds.y - parent.y) / parent.height), width: Math.min(1, bounds.width / parent.width), height: Math.min(1, bounds.height / parent.height) };
  };
  const nativeRegion = (name: string, children: ReactNode, edit: (element: HTMLElement) => void, className: string, style?: CSSProperties) => <div role="button" tabIndex={0} aria-label={`编辑${name}`} title={`编辑${name}`} className={`ui-native-region ${className}`} style={style} onClick={event => { event.stopPropagation(); edit(event.currentTarget); }} onKeyDown={event => { if (event.key === 'Enter') edit(event.currentTarget); }}>{children}</div>;
  const native = (name: string, kind: UiComponent['kind'], children: ReactNode, patch: Partial<UiComponent> = {}, className = '') => nativeRegion(name, children, element => {
    const bounds = nativeBounds(element);
    if (bounds) add(kind, { ...bounds, ...patch });
  }, className);
  const createNativeText = (label: string, create: (draft: Project) => { objectId: string; textId: string }) => {
    if (saving || textPending) return;
    try {
      let target: ReturnType<typeof create> | undefined;
      if (commit(label, draft => { target = create(draft); }, { separate: true }) === false) return;
      if (target) select(target.textId);
      setHierarchyError('');
    } catch (error) { setHierarchyError(error instanceof Error ? error.message : String(error)); }
  };
  const nativeText = (binding: Exclude<UiNativeTextBinding, 'confirmation'>, children: ReactNode, className: string, textStyle?: UiComponent['style'], style?: CSSProperties) => nativeRegion(bindingNames[binding], children, element => {
    const bounds = nativeBounds(element);
    if (bounds) createNativeText(`编辑${bindingNames[binding]}`, draft => materializeUiNativeText(draft, binding, { ...bounds, style: textStyle }));
  }, className, style);
  const nativeSliders = (keys: readonly PlayerPreference[]) => keys.filter(key => preferenceInfo(project, key).visible).map(key => <div key={key}>{projection.components.some(c => replacesPreferenceSlider(c, key)) ? <div className="ui-preference-native ui-replaced-placeholder" /> : native(preferenceInfo(project, key).name, 'preference', <PreferencePreview project={pageProject} preference={key} />, { preference: key, text: '' }, 'ui-preference-native')}</div>);
  const { speaker, dialogue: line } = useMemo(() => uiPreviewStorySample(project), [project.nodes, project.characters]);
  const defaultButtons = uiMainButtons.map(([action]) => action).filter(action => uiActionAvailable(project.ui, action));
  const createConfirmation = () => createNativeText('创建确认框布局', createUiConfirmationLayout);
  const [pageGraphFocus, setPageGraphFocus] = useState<{ scope: string; focus: BlueprintFocus }>();
  useEffect(() => setPageGraphFocus(undefined), [blueprintFocus]);
  const openPageGraph = (graphId: string, nodeId?: string) => {
    authoringSession.graphId = graphId; authoringSession.animationId = undefined; authoringSession.timelineVisits = [];
    setPageGraphFocus(previous => ({ scope: viewKey, focus: { graphId, nodeId, request: (previous?.focus.request ?? 0) + 1 } }));
    setAdvanced(true);
  };
  const addPageNode = (type: BlueprintNodeType, properties: Record<string, BlueprintValue> = {}) => {
    if (!activePageId) return;
    try {
      let graphId = '', nodeId = '';
      const result = commit('添加页面蓝图节点', draft => {
        const graph = uiEventAuthoringGraph(draft, activePageId, page === 'custom' ? activeCustomPage!.name : uiPageNames[page]);
        if (graph.nodes.length >= 512) throw new Error('节点数量已达到上限。');
        const node = blueprintNodeDefaults(type); Object.assign(node.properties, properties);
        node.x = 420; node.y = Math.max(60, ...graph.nodes.filter(item => item.x >= 350).map(item => item.y + 260));
        graph.nodes.push(node); synchronizeBlueprintSignatures(draft); graphId = graph.id; nodeId = node.id;
      }, { separate: true });
      if (result === false) return;
      if (graphId && nodeId) openPageGraph(graphId, nodeId);
    } catch (error) { setHierarchyError(error instanceof Error ? error.message : String(error)); }
  };
  const editPageEvent = (phase: UiPageLifecyclePhase | 'show') => {
    if (!activePageId) return;
    try {
      let graphId = '', nodeId = '';
      const result = commit('页面事件入口', draft => {
        const { graph, node } = ensureUiPageEvent(draft, activePageId, page === 'custom' ? activeCustomPage!.name : uiPageNames[page], phase);
        graphId = graph.id; nodeId = node.id;
      }, { separate: true });
      if (result === false) return;
      if (graphId && nodeId) openPageGraph(graphId, nodeId);
    } catch (error) { setHierarchyError(error instanceof Error ? error.message : String(error)); }
  };
  const stageCanvas = !advanced && !saving && !textPending && page === 'say' ? { editing: stageEditing, locateObject: locateDesignComponent, toggle: () => {
    if (stageEditing) { setStageEditScope(undefined); return; }
    select(undefined); setStageEditScope(viewKey);
  } } : undefined;
  const pageSettingsPanel = <UiPageSettings key={viewKey} project={project} pageId={activePageId ?? ''} components={pageComponents} selectedId={selectedId} commit={commit} assetUrl={assetUrl} usageHint={activePageId && <UiPageUsageHint usages={pageUsages} onOpen={() => setPageDialog({ id: activePageId, mode: 'connect' })} />} onOpenGlobal={onOpenGlobalSettings} onOpenGraph={openPageGraph} onAddNode={addPageNode} onPageEvent={editPageEvent} stageCanvas={stageCanvas} onOpenController={id => { select(id); setAdvanced(false); }} controllerDisabled={saving || textPending} />;
  const hoveredComponent = hoveredButton ? designSnapshots.get(hoveredButton)?.component : undefined;
  const sampleBindings = { speaker, dialogue: line, chapterTitle: previewChapter?.title, chapterSubtitle: previewChapter?.subtitle, chapterTitleImageId: previewChapter?.titleImageId, confirmation: overlayCanvas ? confirmationText : undefined, effectiveStates: designStates };
  const pageInspector = selection.ids.length > 1 && !collectionPart
    ? <UiMultiInspector project={project} scope={{ ...editScope, projectId: project.id }} selectedIds={selection.ids} commit={commit} numericEdit={numericEdit} assetUrl={assetUrl} disabled={!!saving || textPending} onSelect={select} />
    : typeof inspector === 'function' ? inspector({ pageId: activePageId ?? '', onOpenGraph: openPageGraph, onOpenDefinition: openBlueprint, previewState, previewComponent: designRows.find(row => row.component.id === selectedId)?.component,
      previewScene: { rows: designRows, snapshots: designSnapshots, bindings: { ...sampleBindings, tooltip: hoveredComponent ? uiTooltip(hoveredComponent) : '按钮悬停提示' } },
      onPreviewStateChange: setPreviewState, settings: pageSettingsPanel }) : inspector;
  const selectPage = (id: string) => {
    inspectingDisabled.current = undefined;
    if (id.startsWith('ui:')) setPage(id.slice(3) as UiComponent['page']);
    else { setPage('custom'); if (id !== 'custom') setCustomPageId(id); }
    select(undefined);
  };
  const legacyNote = page === 'chapterTitle' && <div className="ui-legacy-page-note"><p>旧版章节布局：修改不会同步到已生成的时间轴。编辑当前章节请打开对应演出。</p>{onOpenPerformance && chapterEditorEntries(project).map(entry => <button type="button" className="text-button" key={entry.id} onClick={() => onOpenPerformance(entry.target)}>{entry.name} ↗</button>)}</div>;
  const disabledNote = page !== 'custom' && project.ui.disabledPages?.includes(page) && <div className="ui-legacy-page-note" role="status"><p>此页面已停用。可以查看并修复引用，保存修改不会启用页面。</p><button type="button" className="small-button" onClick={() => commit('启用' + uiPageNames[page], draft => enableUiPage(draft, page), { separate: true })}>启用此页面</button></div>;
  const migrationNote = legacyPages.size > 0 && <div className="ui-legacy-page-note"><p>{legacyPages.has(activePageId ?? '') ? '此页' : '此作品'}仍有旧版控件。</p><button type="button" className="text-button" disabled={!!saving || textPending} onClick={() => setMigrationOpen(true)}>一键迁移旧版控件为对象＋组件…</button></div>;
  const migrationDialog = migrationOpen && <UiLegacyMigrationDialog key={viewKey} pageId={activePageId} project={project} hasLocalLegacy={legacyPages.has(activePageId ?? '')} disabled={!!saving || textPending} onClose={() => setMigrationOpen(false)} onApply={options => {
    const committed = commit('迁移旧版界面控件', draft => {
      const before = projectReadSnapshot(draft), result = migrateLegacyUiProject(before, options);
      if (!result.summary.canApply) throw new Error('当前工程已无可应用的迁移。');
      draft.ui = shareProjectBranches(before.ui, result.project.ui);
      draft.blueprints = shareProjectBranches(before.blueprints, result.project.blueprints);
      if (result.project.timelinePresets) draft.timelinePresets = shareProjectBranches(before.timelinePresets, result.project.timelinePresets);
      draft.schemaVersion = result.project.schemaVersion;
    }, { separate: true });
    return committed !== false;
  }} />;
  const createCustomPage = () => {
    try {
      let id = '';
      const result = commit('创建自定义界面', draft => { id = createCustomUiPage(draft, '自定义界面 ' + (customPages.length + 1)).id; }, { separate: true });
      if (result === false || !id) return;
      setPage('custom'); setCustomPageId(id); select(undefined);
      setPageDialog(undefined); setHierarchyError('');
    } catch (error) { setHierarchyError(error instanceof Error ? error.message : String(error)); }
  };
  const createConfirmationDialog = () => {
    try {
      let id = '', windowId = '';
      const result = commit('创建确认框', draft => {
        const created = createConfirmationPage(draft, '确认框 ' + (customPages.length + 1));
        id = created.page.id; windowId = created.windowRootId;
      }, { separate: true });
      if (result === false || !id) return;
      setPage('custom'); setCustomPageId(id); select(windowId);
      setPageDialog(undefined); setHierarchyError('');
    } catch (error) { setHierarchyError(error instanceof Error ? error.message : String(error)); }
  };
  const modeSwitch = <div className="segmented" aria-label="界面编辑模式"><button className={!advanced ? 'active' : undefined} aria-pressed={!advanced} onClick={() => setAdvanced(false)}>设计</button><button className={advanced ? 'active' : undefined} aria-pressed={advanced} onClick={() => setAdvanced(true)}>事件图</button></div>;
  const saveControls = <div className="ui-editor-save-controls"><span className="ui-save-status" data-dirty={!!dirty} role="status" title={saving ? '正在保存界面' : dirty ? '有未保存的修改' : '界面已保存'}>{dirty ? <Circle size={8} aria-hidden="true" /> : <Check size={13} aria-hidden="true" />}<span>{saving ? '保存中…' : dirty ? '未保存' : '已保存'}</span></span>{previewButton}<button className="primary" aria-label="保存界面" disabled={saving || !dirty} onClick={onSave}><Save size={14} aria-hidden="true" /><span>保存界面</span></button></div>;
  const editorHeader = <div className={'workspace-toolbar ui-editor-header' + (advanced ? ' ui-blueprint-header' : '')}>
      {navigation}<div className="ui-editor-mode-group"><strong>界面编辑</strong>{modeSwitch}</div>
      <div className="ui-blueprint-location">
        {advanced && page !== 'custom' && <label className="ui-blueprint-scheme"><span>方案</span><select aria-label="选择界面实例" title={(activeInstance?.name ?? '基础界面') + ' · 选择要编辑并供游戏使用的界面方案'} value={activeInstance?.id ?? ''} onChange={event => { const instanceId = event.target.value || undefined; if (instanceId === project.ui.activeInstanceId) return; commit('切换界面实例', draft => { draft.ui.activeInstanceId = instanceId; }); select(undefined); }}><option value="">基础界面</option>{instances.map(instance => <option key={instance.id} value={instance.id}>{instance.name}</option>)}</select></label>}
        <UiPagePicker project={project} selectedId={activePageId} advanced={advanced} commit={commit} usages={usageIndex} onSelect={selectPage} onChapter={onOpenPerformance} />
        {!advanced && <UiPageOptions key={viewKey} project={project} page={page} customPageId={activeCustomPage?.id} commit={commit} assetUrl={assetUrl} openBlueprint={openBlueprint} createCustomPage={createCustomPage} createConfirmationPage={createConfirmationDialog} deleteCustomPage={() => { if (activeCustomPage) setPageDialog({ id: activeCustomPage.id, mode: 'delete' }); }} clearSelection={() => select(undefined)} connectionActions={connectionActions} />}
      </div>
      <button type="button" className="small-button" disabled={saving || textPending || !activePageId} onClick={() => setPrefabLibrary({})}>预制体库…</button>
      {prefabLibrary && activePageId && <UiPrefabLibrary key={project.id + ':' + activePageId + ':' + (prefabLibrary.id ?? '')} project={project} pageId={activePageId} selectedIds={layoutSelectionIds} commit={commit} onSelect={select} onClose={() => setPrefabLibrary(undefined)} focusId={prefabLibrary.id} disabled={saving || textPending} />}
      <div className="spacer" />{saveControls}
    </div>;
  if (advanced) return <div className="ui-workspace ui-advanced-workspace">
    {connectionDialog}{migrationDialog}{editorHeader}{disabledNote}{legacyNote}{migrationNote}
    {previewError}
    <UiLogicEditor saving={saving} pageActions={<>{connectionActions}{pageSettingsPanel}</>} onLocateComponent={locateDesignComponent} session={authoringSession} onLocateUsage={onLocateUsage} openBlueprint={openBlueprint} animationFocus={animationFocus} onActiveAnimation={onActiveAnimation} blueprintFocus={pageGraphFocus?.scope === viewKey ? pageGraphFocus.focus : blueprintFocus} onDesign={()=>setAdvanced(false)} onActiveBlueprint={onActiveBlueprint} selectedComponentId={selectedId} onComponentSelect={select} key={(page === 'custom' ? activeCustomPage?.id : page)+'/'+(project.ui.activeInstanceId??'base')} project={project} components={pageComponents} pageId={page === 'custom' ? activeCustomPage?.id ?? '' : 'ui:' + page} commit={commit} assetUrl={assetUrl}/>
  </div>;
  const canvasTools = <><UiZoomControls viewport={viewport} />{selectedFlow && <UiFlowPreviewControls key={flowScope} project={project} component={selectedFlow} />}<UiToolbarPopover key={viewKey} label="画布预览" title="画布预览：按钮状态与示例内容（不会保存到游戏）" icon={<Eye size={16} />}>
    <p>只影响设计画布，不修改游戏数据。</p>
    <label><span>按钮状态</span><select aria-label="按钮预览状态" value={previewState} onChange={event => setPreviewState(event.target.value as UiButtonState)}>{Object.entries(uiStateNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
    {page === 'save' && <><label><span>预览页面</span><select aria-label="存读档预览页面" value={savePreviewMode} onChange={event => { setSavePreviewMode(event.target.value as 'save' | 'load'); select(undefined); }}><option value="save">存档</option><option value="load">读档</option></select></label><label><span>预览内容</span><select aria-label="存档预览内容" value={savePreviewFilled ? 'filled' : 'empty'} onChange={event => setSavePreviewFilled(event.target.value === 'filled')}><option value="empty">空存档</option><option value="filled">示例存档</option></select></label></>}
    {page === 'chapterTitle' && <><label><span>预览章节</span><select aria-label="预览章节" value={previewChapter?.id ?? ''} onChange={event => setChapterId(event.target.value)}>{chapterNodes.length ? chapterNodes.map(n => <option key={n.id} value={n.id}>{n.title}</option>) : <option value="">示例章节</option>}</select></label><button className="small-button" onClick={() => { setChapterReplay(v => v + 1); setPlayingChapter(true); }}>播放进场</button></>}
  </UiToolbarPopover></>;
  return <UiFlowAuthoringStatusContext.Provider value={{ textPending, saving: !!saving }}><UiFlowEditContext.Provider value={flowEditing}><UiCollectionEditProvider key={viewKey} value={collectionEditing}><div className="ui-workspace" onKeyDownCapture={event => {
    const target = event.target as HTMLElement;
    if (migrationOpen && target.closest('dialog')) return;
    if (stageEditing && event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing && !target.closest('input,textarea,select,[contenteditable=true],[popover],[role="dialog"]')) {
      event.preventDefault(); event.stopPropagation(); setStageEditScope(undefined); return;
    }
    if (partScope.parentId && event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing && target.closest('.ui-scroll,.ui-hierarchy,.ui-inspector') && !target.closest('input,textarea,select,[contenteditable=true],[popover],[role="dialog"]')) {
      event.preventDefault(); event.stopPropagation(); select(partScope.parentId); return;
    }
    if (flowInternal && event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing && !target.closest('input,textarea,select,[contenteditable=true],[popover]')) {
      event.preventDefault(); event.stopPropagation(); exitFlowScope(); return;
    }
    commands.keyDown(event);
  }}>
    {marquee.overlay}
    {connectionDialog}{migrationDialog}
    {commands.menuElement}
    <UiFontFaces project={project} assetUrl={assetUrl} />
    {editorHeader}{disabledNote}{legacyNote}{migrationNote}
    {previewError}

    <UiDock autoSizeSettings showReset={false} labels={{ hierarchy: '对象层级', canvas: '画布', settings: collectionPart ? '部件编辑' : flowInternal ? '剧情图编辑' : '布局工具', inspector: '属性' }} panelActions={{ canvas: canvasTools, inspector: selection.ids.length > 1 ? <small className="ui-primary-selection-note" title="共同属性作用于全部所选对象；不同值和不同来源会分别显示。">共同属性 · {selection.ids.length} 项</small> : undefined }} addComponent={<UiAddMenu project={project} page={page} pageId={activePageId} canAdd={canAdd && !saving} add={add} addPreset={addPreset} confirmation={confirmSlots?.message && !customLayout ? createConfirmation : undefined}/>} panels={{hierarchy: (<UiHierarchy key={focus?.request} project={project} pageId={activePageId ?? ''} viewport={project} components={listComponents} visible={visibleInHierarchy} selectedId={selectedId} selectedIds={selection.ids} referenceId={alignmentReferenceId} select={select} edit={(id, change, property) => { if (!property) collectionEditing.clear(); editInHierarchy(id, change, property); }} move={moveInHierarchy} reparent={reparentInHierarchy} reorder={reorderInHierarchy} canEdit={id => !saving && !textPending && (localIds.has(id) || canAdd)} canReorder={canReorder && !collectionPart && !flowInternal}
      title={`${page === 'custom' ? activeCustomPage?.name ?? '自定义页面' : uiPageNames[page]} / Canvas`}
      previewComponents={designComponents}
      projection={projection}
      origin={id => page !== 'custom' && activeInstance ? localIds.has(id) ? inheritedIds.has(id) ? '覆盖' : '本地' : '继承' : ''}
      contextMenu={commands.openMenu} highlight={setHighlightedId} previewDrop={setHierarchyDrop} locate={id => { select(id); canvas.current?.querySelector(`[data-component-id="${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }} />), canvas: (<div className="ui-design-canvas-panel">
     {overlayCanvas && <div className="ui-overlay-reference-controls" role="group" aria-label="弹窗叠层预览">
       <label><span>底层参考画面</span><select aria-label="底层参考画面" value={overlayReference} onChange={event => setOverlayReference(event.target.value as UiOverlayReferencePage)}>{Object.entries(uiOverlayReferencePages).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
       <label><span>样例文案</span><select aria-label="样例文案" value={confirmationSample} onChange={event => setConfirmationSample(event.target.value as keyof typeof uiConfirmationSamples)}>{Object.entries(uiConfirmationSamples).map(([value, sample]) => <option key={value} value={value}>{sample.name}</option>)}</select></label>
       <small>仅供预览，不保存到作品</small>
     </div>}
     <div className="ui-scroll ui-zoom-scroll" ref={viewport.observe} tabIndex={0} aria-label="界面设计画布" aria-description={stageEditing ? '正在编辑演出区域。拖动导框或角上的手柄，Esc 退出。' : '先单击选中控件，再拖动调整位置。同位置重复单击选择下层控件；点击背景先取消选择，再次点击选中背景。双击部件进入编辑。从空白或未选控件上拖框，完整框住的控件会被选中。Shift 追加选择，Ctrl 切换选择，Esc 取消框选。'} {...marquee.events}>{hierarchyError && <p role="alert">{hierarchyError}</p>}<div className="ui-zoom-stage"><UiCollectionCanvas className={`ui-canvas page-${page}${overlayCanvas ? ' ui-overlay-canvas' : ''}`} data-ui-zoom-surface ref={observeCanvas} style={{ width: project.width * canvasScale, height: project.height * canvasScale, backgroundColor: overlayCanvas ? undefined : pageSettings?.background ?? effectiveTheme.background, color: effectiveTheme.textColor, fontFamily: uiFontFamily(effectiveTheme.fontAssetId) }} onDoubleClickCapture={stageEditing ? event => event.preventDefault() : openComponentPart} onPointerDownCapture={stageEditing ? undefined : commands.cycle} onContextMenu={stageEditing ? event => event.preventDefault() : commands.openMenu} onPointerDown={event => {
      // Keep the original empty-canvas exit from internal editing. This gesture
      // only leaves that scope; selecting whole objects needs a fresh pointerdown.
      if ((collectionPart || flowInternal || playingChapter) && event.button === 0 && !event.defaultPrevented && event.target === event.currentTarget) {
        event.preventDefault(); select(undefined);
      }
    }}>
      {overlayCanvas && <UiOverlayReference project={project} page={overlayReference} assetUrl={assetUrl} scale={canvasScale} />}
      {page === 'chapterTitle' && <ChapterBackdrop presentation={chapterLook} assetUrl={assetUrl} />}
      {!overlayCanvas && page !== 'chapterTitle' && previewBackground && <img className="stage-background" src={assetUrl(previewBackground)} alt="界面背景" draggable={false} style={{ opacity: pageSettings?.backgroundOpacity ?? 1 }} />}
      {page === 'main' && !customLayout && <>
        <div className="ui-menu-shade" />
        {!has('text', 'title') && nativeText('title', project.name, 'ui-title-native', { fontSize: Math.min(48, Math.max(28, effectiveTheme.fontSize + 8)) })}
        <div className="ui-main-menu">{defaultButtons.map(action => <div key={action}>{projection.components.some(component => replacesMainButton(component, action)) ? <div className="ui-main-menu-item ui-replaced-placeholder">{actionName(action)}</div> : native(actionName(action), 'button', actionName(action), { text: actionName(action), action, nativeSlot: mainButtonSlot(action) }, 'ui-main-menu-item')}</div>)}</div>
        <span className="ui-version">{project.version}</span>
      </>}
      {page === 'say' && <>
        {!customLayout && <>
        <div className="ui-say-window" style={{ height: `${project.ui.dialogueHeight * 100}%`, backgroundColor: has('text', 'speaker') && has('text', 'dialogue') ? undefined : hexOpacity(project.ui.background, project.ui.dialogueOpacity) }}>
          {!has('text', 'speaker') && nativeText('speaker', speaker, 'ui-speaker-native', { textColor: effectiveTheme.accent }, { color: effectiveTheme.accent })}
          {!has('text', 'dialogue') && nativeText('dialogue', line, 'ui-dialogue-native', undefined, { fontSize: Math.round(effectiveTheme.fontSize * 0.6) })}
        </div></>}{pageSettings?.showQuickMenu !== false && <div className="ui-quick-menu-native">{uiQuickButtons.filter(([action]) => uiActionAvailable(project.ui, action)).map(([, name]) => name).join('　')}</div>}
      </>}
      {page === 'choice' && !customLayout && !has('choiceList') && !projection.components.some(component => component.repeat?.source === 'choices') && native('选项列表', 'choiceList', <ChoicePreview project={pageProject} />, {}, 'ui-choice-native')}
      {(page === 'save' || page === 'preferences' || page === 'voiceSettings') && !customLayout && <div className="ui-game-menu-header"><h3>{page === 'save' ? '存档' : uiPageNames[page]}</h3><span>{page === 'voiceSettings' ? '返回设置' : '返回游戏'}</span><nav>{uiMenuButtons.filter(([action]) => uiActionAvailable(project.ui, action)).map(([, name]) => name).join('　')}</nav></div>}
      {page === 'save' && !customLayout && !has('saveSlots') && !uiHasSystemRepeat(projection.components, 'saveSlots', savePreviewMode) && native('存档槽', 'saveSlots', <SavePreview />, {}, 'ui-save-native')}
      {confirmSlots && !customLayout && (confirmSlots.message || confirmSlots.yes || confirmSlots.no) && <div className="ui-confirmation-native">{confirmSlots.message && <p>{confirmationText}</p>}{(confirmSlots.yes || confirmSlots.no) && <div>{confirmSlots.yes && <span>确定</span>}{confirmSlots.no && <span>取消</span>}</div>}{confirmSlots.message && <small>点击“创建确认框布局”编辑这些组件</small>}</div>}
      {page === 'voiceSettings' && !customLayout && <div className="ui-preferences-default">{[...project.characters.map(c => ({ id: c.id, name: c.name })), { id: undefined, name: '旁白及其他' }].map(c => <div key={c.id ?? 'other'}>{!projection.components.some(item => replacesVoiceSlider(item, c.id)) && native(`${c.name}音量`, 'preference', <PreferencePreview project={pageProject} preference="characterVolume" text={c.name} />, { preference: 'characterVolume', preferenceCharacterId: c.id, text: c.name }, 'ui-preference-native')}</div>)}</div>}
      {page === 'preferences' && !customPreferences && <div className="ui-preferences-default">{preferenceInfo(project, 'fullscreen').visible && <><h4>显示</h4><div className="ui-preference-options">{(['window', 'fullscreen'] as const).filter(action => !hasPreferenceAction(action)).map(action => <span key={action}>{native(actionName(action), 'button', actionName(action), { action, text: actionName(action) })}</span>)}</div></>}
        {nativeSliders(['textSpeed', 'autoForwardTime'])}
        {preferenceInfo(project, 'skipAll').visible && <><h4>跳过范围</h4><div className="ui-preference-options">{(['skipSeen', 'skipAll'] as const).filter(action => !hasPreferenceAction(action)).map(action => <span key={action}>{native(actionName(action), 'button', actionName(action), { action, text: actionName(action) })}</span>)}</div></>}
        {!hasPreferenceAction('transitions') && <div className="ui-preference-options">{native('跳过转场', 'button', '跳过转场', { action: 'transitions', text: '跳过转场' })}</div>}
        {nativeSliders(['musicVolume', 'soundVolume', 'voiceVolume'])}
        {!hasPreferenceAction('mute') && native('全部静音', 'button', '全部静音', { action: 'mute', text: '全部静音' }, 'ui-mute-native')}
        {nativeSliders(['masterVolume', 'ambientVolume', 'dialogueOpacity'])}
        {preferenceInfo(project, 'characterVolume').visible && uiActionAvailable(project.ui, 'voiceSettings') && !hasPreferenceAction('voiceSettings') && <div className="ui-preference-options">{native('角色音量', 'button', '角色音量', { action: 'voiceSettings', text: '角色音量' })}</div>}
        {standardPreferenceChoices.filter(group => preferenceInfo(project, group.preference).visible).map(group => <div key={group.preference}><h4>{group.title}</h4><div className={`ui-preference-options${group.preference === 'windowSize' ? ' ui-preference-size-options' : ''}`}>{group.options.map(option => <span key={String(option.value)}>{projection.components.some(component => replacesPreferenceOption(component, group.preference, option.value)) ? <div className="ui-native-region ui-replaced-placeholder">{option.label}</div> : native(option.label, 'button', option.label, { action: 'setPlayerPreference', preference: group.preference, preferenceValue: option.value, text: option.label })}</span>)}</div></div>)}
        {!hasPreferenceAction('resetPreferences') && <div className="ui-preference-options">{native('恢复初始设置', 'button', '恢复初始设置', { action: 'resetPreferences', text: '恢复初始设置' })}</div>}
      </div>}
      {specialPageKinds[page] && !customLayout && !has(specialPageKinds[page]!) && !(page === 'gallery' && uiHasSystemRepeat(projection.components, 'galleryEntries')) && native(uiPageNames[page], specialPageKinds[page]!, <SpecialPagePreview project={project} page={page} />, {}, 'ui-special-page-native')}
      {designRows.filter(row => row.visible).map(({ component, state, geometry }) => {
        const point = component;
        const values = designSnapshots.get(component.id)?.values;
        const hoverTarget = component.kind === 'button' ? component.id : component.objectId ? objectClickTargets.get(component.objectId) : undefined;
        const style = uiComponentPreviewStyle(project, component, canvasScale, state, point, geometry, effectiveTheme);
        const behindNativeMenu = nativeBackgroundOwner && (component.id === nativeBackgroundOwner || component.objectId === nativeBackgroundOwner);
        return <div key={component.id} data-component-id={component.id} data-preview-state={state} className={`ui-component ${component.kind} ${selectedSet.has(component.id) ? 'selected' : ''} ${!marquee.previewIds && component.id === alignmentReferenceId ? 'alignment-reference' : ''} ${highlightedId === component.id ? 'highlighted' : ''} ${component.editor?.locked ? 'locked' : ''}`} style={behindNativeMenu ? { ...style, zIndex: -1 } : style}
          title={component.kind === 'button' ? uiTooltip(component) || undefined : undefined}
          onPointerEnter={() => { if (hoverTarget) setHoveredButton(hoverTarget); }}
          onPointerLeave={() => { if (hoverTarget) setHoveredButton(undefined); }}
          {...transform.handlers(component.id)}>
          {component.stageDisplay && <>
            {geometry && !geometry.clippedOut && designStage && <UiStageDisplaySurface project={project} component={component} width={geometry.width} height={geometry.height}><PlaybackStage project={project} sample={designStage} assetUrl={assetUrl} mapStage={false}/></UiStageDisplaySurface>}
            <div className="ui-stage-display-guide" data-connected={isUiStageDisplayActive(component)}><span>{isUiStageDisplayActive(component) ? '演出显示 · 剧本示例' : '演出显示 · 未连接'}</span></div>
          </>}
          {['saveSlots', 'galleryGrid', 'musicTrackList', 'voiceCollection', 'chapterList', 'flowchart', 'historyList', 'pauseMenu'].includes(component.kind) ? <UiCollectionPreview project={pageProject} component={component} geometry={geometry} assetUrl={assetUrl} scale={canvasScale} state={state} filled={savePreviewFilled} saveMode={savePreviewMode} /> : component.kind === 'choiceList' ? <ChoicePreview project={pageProject} component={component} assetUrl={assetUrl} scale={canvasScale} state={state} /> : ['preference', 'preferenceChoice'].includes(component.kind) ? <AuthoredPreferencePreview project={pageProject} component={component} value={values?.numberValue ?? values?.booleanValue ?? values?.stringValue} assetUrl={assetUrl} scale={canvasScale} state={state} /> : component.recordImage && !component.assetId ? <span>本行缩略图</span> : <UiComponentContent project={pageProject} component={component} assetUrl={assetUrl} scale={canvasScale} state={state} theme={effectiveTheme} bindings={{ ...sampleBindings, tooltip: hoveredComponent ? uiTooltip(hoveredComponent) : selectedId === component.id ? '按钮悬停提示' : '' }} />}
        </div>;
      })}
      {!collectionPart && !flowInternal && !marquee.previewIds && <UiParentGuide rows={designRows} selectedId={layoutSelectionIds.length === 1 ? layoutSelectionIds[0] : undefined} drop={hierarchyDrop} width={project.width} height={project.height} />}
      {transformComponent && !hierarchyDrop && <UiTransformHandles component={transformComponent} geometry={designRows.find(row => row.component.id === transformComponent.id)?.geometry} scale={canvasScale} width={project.width} height={project.height} handlers={transform.handlers} />}
      <UiSnapGuides guides={transform.guides} components={designComponents} width={project.width} height={project.height} scale={canvasScale} />
      {page === 'chapterTitle' && playingChapter && <ChapterPreview key={chapterReplay} project={pageProject} node={previewChapter} assetUrl={assetUrl} scale={canvasScale} onComplete={finishChapter} />}
      {stageEditing && localStageRegion && <UiStageViewportGuide viewport={localStageRegion} onChange={region => commit('调整演出区域', draft => setStageViewport(draft, region), { separate: true })} />}
    </UiCollectionCanvas></div>
    </div></div>), settings: collectionPart && collectionComponent ? <div className="ui-layout-tools" data-ui-part-tools={collectionPart.part}>
      <div className="ui-layout-tool-row" role="toolbar" aria-label="部件编辑工具"><button type="button" className="small-button" aria-label="画布返回整个控件" onClick={collectionEditing.clear}><ChevronLeft size={14} aria-hidden="true" />返回整个控件</button><strong>{collectionInspectorPartName(collectionComponent, collectionPart.part)}</strong></div>
      <div className="ui-layout-help"><span>{collectionInspectorPartScope(collectionComponent, collectionPart.part)}</span><span>在右侧调整部件属性 · Esc 返回整个控件</span></div>
    </div> : flowInternal ? <div className="ui-layout-tools" data-ui-flow-tools={flowTarget.kind}>
      <div className="ui-layout-tool-row" role="toolbar" aria-label="剧情图对象编辑工具"><button type="button" className="small-button" aria-label={`画布${flowBackLabel}`} onClick={exitFlowScope}><ChevronLeft size={14} aria-hidden="true" />{flowBackLabel}</button><strong>{flowScopeName}</strong></div>
      <div className="ui-layout-help"><span>在属性面板中调整当前对象</span><span>Esc {flowBackLabel}</span></div>
    </div> : <UiLayoutToolbar key={viewKey} project={project} components={designComponents} selectedIds={layoutSelectionIds} scope={editScope} visible={visibleOnCanvas} arrange={arrange} feedback={layoutFeedback} snapEnabled={snapEnabled} setSnapEnabled={setSnapEnabled} />, inspector: pageInspector}}/>
  </div></UiCollectionEditProvider></UiFlowEditContext.Provider></UiFlowAuthoringStatusContext.Provider>;
}
function SavePreview() { return <div className="ui-save-preview"><div className="ui-slot-pages"><span><ChevronLeft size={10} /></span>{['自动', '快速', '1', '2', '3', '4', '5', '6'].map(item => <span key={item}>{item}</span>)}<span><ChevronRight size={10} /></span></div><div className="ui-slot-grid">{Array.from({ length: 6 }, (_, index) => <div className="ui-save-slot" key={index}><div className="ui-slot-image"><span>{String(index + 1).padStart(2, '0')}</span></div><div className="ui-slot-caption"><span>空存档</span><span>删除</span></div></div>)}</div></div>; }
function PreferencePreview({ project, preference, text }: { project: Project; preference: NonNullable<UiComponent['preference']>; text?: string }) {
  const info = preferenceInfo(project, preference);
  const value = Number(info.initial);
  return <div className="ui-preference-preview"><span>{text || info.name}</span><input aria-label={info.name} type="range" min={info.min} max={info.max} step="any" value={preference === 'textSpeed' && value === 0 ? info.max : value} readOnly tabIndex={-1} /></div>;
}
function SpecialPagePreview({ project, page }: { project: Project; page: UiComponent['page'] }) {
  const labels: Record<string, string[]> = {
    pause: uiPauseButtons.filter(([action]) => uiActionAvailable(project.ui, action)).map(([, text]) => text), history: ['对话历史', '暂无对话记录'], gallery: ['CG 图鉴', '未解锁图片', '点击查看大图'], musicRoom: ['音乐室', '播放 / 暂停', '上一首　下一首'], voiceCollection: ['语音收藏', '已解锁语音', '播放语音'], chapterSelect: ['章节选择', '第一章', '第二章'], chapterTitle: ['章节标题', '第一章：归'], messageBox: ['确认对话框', '确认继续吗？'], staff: ['制作人员名单', '编剧　美术　音乐　程序'], keyboard: ['虚拟键盘', '输入文字'], custom: ['自定义页面', '可由蓝图控制的复用界面'], flowchart: ['剧情流程图', '节点　分支　结局'], gameOver: ['游戏结束', '重新开始　返回标题'],
  };
  return <div className="ui-special-preview">{(labels[page] ?? [uiPageNames[page]]).map((label, index) => <div key={`${label}-${index}`} className={index === 0 ? 'ui-special-preview-title' : ''}>{label}</div>)}</div>;
}
export { actionName } from './UiNames';
