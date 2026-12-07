import type { UiPreviewActionHandler } from '../core/ui-preview-actions';
import { setGameRuntimeUiActive } from '../core/game-runtime-ui';
import type { BlueprintUsage } from '../core/blueprint-usages';
import type { UiAnimationFocus } from './ui-animation-editor-focus';
import type { BlueprintFocus } from './BlueprintGraphEditor';
import type { OpenBlueprintGraph } from './blueprint-navigation';
import type { BlueprintSelection, UiPageSelection, UiAnimationSelection } from '../core/ai-selection';
import { uiPageContentKey, uiPageContentViewNames, type UiPageContentView } from '../core/content-browser';
import { UiDock } from './UiDock';
import { UiMultiInspector } from './UiMultiInspector';
import { NumericEditContext, type NumericEditControls } from './NumericEditContext';
import { UiAddMenu } from './UiAddMenu';
import { insertUiAuthoringObject, insertUiObjectRecipe, uiObjectRecipes, type UiObjectRecipeKind } from '../core/ui-object-recipes';
import { uiNativePageKinds, uiSingletonKinds } from '../core/ui-component-catalog';
import { lazyWorkspace } from './lazy-workspace';
import { createUiAuthoringSession, type UiAuthoringSession } from './ui-authoring-session';
import { useUiPreviewWindow, type UiPreviewWindowControls } from './useUiPreviewWindow';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { GameRuntimeNavigation } from './game-runtime-navigation';
import { ArrowLeft, ChevronLeft, ChevronRight, Eye } from 'lucide-react';
import { createUiAnimationClip, uiPageAnimations } from '../core/ui-animation-clips';
import { builtinUiAnimationPresets, findUiAnimationPreset } from '../core/ui-animation-presets';
import { UiDesignerAnimationShelf, type DesignerAnimationTarget } from './UiDesignerAnimationShelf';
import { UiDesignerMotionProvider, useUiDesignerMotionMounts } from './UiDesignerMotionSlots';
import { editableUiComponent, effectiveUiComponents, effectiveUiTheme, localUiComponents, uiComponentLimit, type Diagnostic, type Project, type UiButtonState, type UiComponent } from '../core/model';
import { requireProjectFormat, uiConfirmationProjectFormat } from '../core/project-format';
import type { UiAuthorStateProperty } from '../core/ui-author-state';
import { isStandaloneNode, standaloneChapter } from '../core/standalone-performance';
import { expandPreviewActions, previewActionContext } from '../core/preview-actions';
import { uiSkinAsset, uiStateNames, uiTooltip } from '../core/ui';
import { UiFontFaces, uiFontFamily } from './UiAppearance';
import { UiDesignColorPreview } from './UiDesignColorPreview';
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
import { UiReferenceScope } from './UiReferenceSelect';
import { UiParentGuide, type UiParentDrop } from './UiParentGuide';
import { UiTransformHandles } from './UiTransformHandles';
import { UiComponentRegionGuide, UiComponentRegionGuideContext } from './UiComponentRegionGuide';
import { useUiComponentTransform } from './useUiComponentTransform';
import { useUiViewport } from './useUiViewport';
import { useStableCallbacks } from './useStableCallbacks';
import { UiZoomControls } from './UiZoomControls';
import { useUiEditorCommands } from './useUiEditorCommands';
import { UiComponentContent, uiComponentPreviewStyle } from './UiComponentVisual';
import { uiImagePaintsPicture } from '../core/ui-image';
import { resolveUiDesignControllerPage, uiDesignPageSnapshot } from '../core/ui-design-page-preview';
import { useManagedListDesign } from './useManagedListDesign';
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
import { canRemoveBuiltinUiPage, removeBuiltinUiPage } from '../core/ui-page-removal';
import { createDataDialogPage } from '../core/ui-data-dialog-template';
import { collectUiPageUsages } from '../core/ui-page-usages';
import { enableUiPage, uiSelectionContext, uiSelectionFallback } from '../core/ui-page-authoring';
import { uiMainButtons, uiMenuButtons, uiQuickButtons, uiPauseButtons } from '../core/ui-page-catalog';
import { mainButtonSlot, materializeMainButton, replacesMainButton } from '../core/ui-native-main';
import { uiActionAvailable } from '../core/ui-availability';
import type { PerformanceTarget } from '../core/performance-workspace';
import { UiPagePicker } from './UiPagePicker';
import type { GameFlowPhase } from '../core/game-flow-schema';
import { PageConnectionDialog } from './PageConnectionDialog';
import { UiLayoutToolbar } from './UiLayoutToolbar';
import { UiSnapGuides } from './UiSnapGuides';
import { UiPageOptions } from './UiPageOptions';
import { UiPageSettings, type UiInspectorPageContext } from './UiPageSettings';
import { UiPrefabLibrary } from './UiPrefabLibrary';
import { UiStageViewportGuide } from './UiStageViewportGuide';
import { uiPageTheme } from '../core/ui-page-settings';
import { uiPage } from '../core/ui-pages';
import { uiTitleBackgroundSlot } from '../core/ui-page-media';
import { setStageViewport } from '../core/stage-viewport';
import { ensureUiPageEvent } from '../core/ui-logic';
import type { UiPageLifecyclePhase } from '../core/ui-page-interface';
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
const UiAnimationEditor = lazyWorkspace('页面动画', () => import('./UiAnimationEditor').then(module => module.UiAnimationEditor));
const UiAnimationPresetEditor = lazyWorkspace('界面动画预设', () => import('./UiAnimationPresetEditor').then(module => module.UiAnimationPresetEditor));

export interface UiFocus { target: NonNullable<Diagnostic['ui']>; request: number; field?: 'action'; saveMode?: 'save' | 'load'; pageView?: UiPageContentView }
interface FlowEditorSession {
  scope: string; componentId: string; inspector: FlowInspectorTarget; request: number;
  groupId?: string;
  browseTrail?: FlowBrowseFrame[];
  locate?: UiFlowEditing['locate']; preview: UiFlowEditing['preview'];
  visualState?: UiFlowEditing['visualState']; impact?: UiFlowEditing['impact']; region?: UiFlowEditing['region'];
  selectedPart?: number;
}
export function UiEditor({ persistentCanvas, textPending = false, authoringSessions, navigation, onPreviewClosed, onPreviewAction, onLocateUsage, animationFocus, blueprintFocus, prefabFocus, project, commit, numericEdit, selectedId, select: selectPrimary, assetUrl, openBlueprint, focus, initialPageId, saving, advanced = false, onAdvancedChange, inspector, onActiveBlueprint, onActiveAnimation, onActivePage, onPreviewControls, storyPosition, onOpenGameFlow, onLocatePageUsage, onLocateStory, onOpenGlobalSettings, onOpenPerformance }: { persistentCanvas?: { pageId: string; name: string; settings: ReactNode }; textPending?: boolean; authoringSessions?: Map<string, UiAuthoringSession>; navigation?: ReactNode; onPreviewClosed?: () => void; onPreviewAction?: UiPreviewActionHandler; onLocateUsage?: (usage: BlueprintUsage) => void; animationFocus?:UiAnimationFocus; blueprintFocus?:BlueprintFocus; prefabFocus?: { id: string; request: number }; project: Project; commit: Commit; numericEdit: NumericEditControls; selectedId?: string; select: (id?: string) => void; assetUrl: AssetUrl; openBlueprint?: OpenBlueprintGraph; focus?: UiFocus; initialPageId?: string; saving?: boolean; advanced?: boolean; onAdvancedChange?: (advanced: boolean) => void; inspector?: ReactNode | ((context: UiInspectorPageContext) => ReactNode); onOpenGlobalSettings?: () => void; onOpenPerformance?: (target: PerformanceTarget) => void; onActivePage?: (selection?: UiPageSelection) => void; onActiveAnimation?: (selection?: UiAnimationSelection) => void; onActiveBlueprint?: (selection?: BlueprintSelection) => void; onPreviewControls?: (controls?: UiPreviewWindowControls) => void; storyPosition?: { nodeId?: string; lineId?: string }; onOpenGameFlow?: (phase: GameFlowPhase, stepId?: string) => void; onLocatePageUsage?: (usage: UiPageUsage) => void; onLocateStory?: (nodeId: string) => void }) {
  const setAdvanced = (value: boolean) => onAdvancedChange?.(value);
  const openGameRuntime = useContext(GameRuntimeNavigation);
  const [initialSelection] = useState(() => {
    if (persistentCanvas) return { page: 'custom' as const, customPageId: persistentCanvas.pageId, saveMode: undefined };
    if (focus?.pageView) return { page: focus.target.page, customPageId: focus.target.customPageId, saveMode: undefined };
    const selected = uiSelectionContext(project, selectedId);
    const remembered = initialPageId && uiPage(project, initialPageId);
    return selected ?? (remembered ? { page: remembered.kind, customPageId: remembered.template ? undefined : remembered.id, saveMode: undefined } : undefined);
  });
  const [page, setPage] = useState<UiComponent['page']>(initialSelection?.page ?? 'main');
  const canvas = useRef<HTMLDivElement>(null);
  const monitor = useRef<HTMLDivElement>(null), mounts = useUiDesignerMotionMounts();
  const [designLocate, setDesignLocate] = useState<{ id: string; objectId?: string; scope: string }>();
  const [regionGuide, setRegionGuide] = useState<{ id: string; scope: string; selection?: string }>();
  const [previewState, setPreviewState] = useState<UiButtonState>('idle');
  const [hoveredButton, setHoveredButton] = useState<string>();
  const [savePreviewMode, setSavePreviewMode] = useState<'save' | 'load'>(initialSelection?.saveMode ?? 'save');
  const [savePreviewFilled, setSavePreviewFilled] = useState(false);
  const [overlayReference, setOverlayReference] = useState<UiOverlayReferencePage>(persistentCanvas ? 'transparent' : 'say');
  const [confirmationSample, setConfirmationSample] = useState<keyof typeof uiConfirmationSamples>('short');
  const [customPageId, setCustomPageId] = useState(initialSelection?.customPageId ?? project.ui.customPages?.[0]?.id ?? '');
  const [pageDialog, setPageDialog] = useState<{ id: string; mode: 'connect' | 'delete' }>();
  const [prefabLibrary, setPrefabLibrary] = useState<{ id?: string }>();
  const [motion, setMotion] = useState<{ scope: string; open: boolean; target?: DesignerAnimationTarget }>();
  useEffect(() => { if (prefabFocus) { setPrefabLibrary({ id: prefabFocus.id }); onAdvancedChange?.(false); } }, [prefabFocus]);
  const inspectingDisabled = useRef<UiComponent['page'] | undefined>(focus?.target.page);
  useEffect(() => {
    if (!focus) return;
    const requestedId = focus.target.page === 'custom' ? focus.target.customPageId : 'ui:' + focus.target.page;
    const scope = JSON.stringify([project.id, requestedId, focus.target.page === 'custom' ? 'base' : project.ui.activeInstanceId ?? 'base']);
    setMotion(current => focus.pageView === 'animation' ? { scope, open: true, target: current?.scope === scope && current.target?.kind === 'clip' ? current.target : undefined } : undefined);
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
  const redirectPersistent = !persistentCanvas && !!project.gameRuntime?.pageId && activePageId === project.gameRuntime.pageId && !!openGameRuntime;
  useLayoutEffect(() => {
    if (redirectPersistent) openGameRuntime?.({ pageView: focus?.pageView ?? (advanced ? 'events' : animationFocus?.active() ? 'animation' : 'design'), uiComponentId: focus?.target.componentId ?? selectedId, blueprintFocus: advanced ? blueprintFocus : undefined, animationFocus: animationFocus?.active() ? animationFocus : undefined });
  }, [redirectPersistent, activePageId, focus?.request, blueprintFocus, animationFocus]);
  const viewKey = JSON.stringify([project.id, activePageId, page === 'custom' ? 'base' : project.ui.activeInstanceId ?? 'base']);
  useEffect(() => { setMotion(current => current?.scope === viewKey ? current : undefined); }, [viewKey]);
  const pageAnimations = useMemo(() => activePageId ? uiPageAnimations(project, activePageId) : [], [project.ui.animations, activePageId, viewKey]);
  const shelfOpen = !advanced && motion?.scope === viewKey && motion.open;
  const scopedTarget = motion?.scope === viewKey ? motion.target : undefined;
  const designClip = (scopedTarget?.kind === 'clip' ? pageAnimations.find(item => item.id === scopedTarget.id) : undefined) ?? pageAnimations[0];
  const motionTarget: DesignerAnimationTarget | undefined = scopedTarget?.kind === 'preset' && findUiAnimationPreset(project.ui, scopedTarget.id) ? scopedTarget : designClip ? { kind: 'clip', id: designClip.id } : undefined;
  const motionEditing = !!shelfOpen && !!motionTarget;
  const selectMotion = (target?: DesignerAnimationTarget) => setMotion({ scope: viewKey, target, open: true });
  const closeMotion = () => setMotion(current => current && { ...current, open: false, target: current.target?.kind === 'preset' ? { ...current.target, editable: false } : current.target });
  useEffect(() => { if (advanced) closeMotion(); }, [advanced]);
  useEffect(() => { if (animationFocus?.active() && !advanced && pageAnimations.some(item => item.id === animationFocus.animationId)) selectMotion({ kind: 'clip', id: animationFocus.animationId }); }, [animationFocus, viewKey, advanced, pageAnimations]);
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
  const connectionDialog = pageDialog && <PageConnectionDialog key={pageDialog.id + pageDialog.mode} project={project} usages={usageIndex.get(pageDialog.id) ?? []} pageId={pageDialog.id} commit={commit} storyPosition={storyPosition} onClose={() => setPageDialog(undefined)} onLocate={onLocatePageUsage} onOpenGameFlow={onOpenGameFlow} onDelete={pageDialog.mode === 'delete' ? () => {
    if (pageDialog.id.startsWith('ui:')) {
      commit('删除页面', draft => { removeBuiltinUiPage(draft, pageDialog.id); }, { separate: true });
      inspectingDisabled.current = undefined; setPage('main'); select(undefined); setPageDialog(undefined); return;
    }
    const nextId = customPages.find(item => item.id !== pageDialog.id)?.id ?? '';
    commit('删除自定义页面', draft => { removeCustomUiPage(draft, pageDialog.id); }, { separate: true });
    setCustomPageId(nextId); select(undefined); setPageDialog(undefined);
  } : undefined} />;
  const pageView: UiPageContentView = advanced ? 'events' : 'design';
  useEffect(()=>{if (!redirectPersistent) onActivePage?.(activePageId?{pageId:activePageId,...(page!=='custom'?{uiInstanceId:project.ui.activeInstanceId??'base'}:{}),mode:pageView}:undefined);},[activePageId, page, project.ui.activeInstanceId, pageView, onActivePage, redirectPersistent]);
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
  const overlayCanvas = !!persistentCanvas || page === 'messageBox' || page === 'custom' && activeCustomPage?.opening?.presentation === 'overlay';
  const confirmationPreview = overlayCanvas && !persistentCanvas;
  const confirmationText = uiConfirmationSamples[confirmationSample].text;
  const customLayout = page === 'custom' || pageSettings?.layout === 'custom';
  useEffect(() => {
    if (!activeCustomPage && customPages[0]) setCustomPageId(customPages[0].id);
  }, [activeCustomPage, customPages]);
  const observeCanvas = useCallback((element: HTMLDivElement | null) => {
    canvas.current = element;
    return () => { if (canvas.current === element) canvas.current = null; };
  }, []);
  useEffect(() => {
    if (!designLocate) return;
    if (designLocate.scope !== viewKey) { setDesignLocate(undefined); return; }
    if (advanced) return;
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => {
      const surface = canvas.current;
      const find = (id: string) => surface?.querySelector<HTMLElement>('[data-component-id="' + CSS.escape(id) + '"]');
      const target = find(designLocate.id) ?? (designLocate.objectId ? find(designLocate.objectId) : undefined);
      target?.scrollIntoView({ block: 'center', inline: 'center' });
      setDesignLocate(current => current === designLocate ? undefined : current);
    }); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [designLocate, viewKey, advanced]);
  const activeInstance = instances.find(instance => instance.id === project.ui.activeInstanceId);
  const localStageRegion = (activeInstance ?? project.ui).pages?.say?.stageViewport;
  const [stageEditScope, setStageEditScope] = useState<string>();
  const localComponents = page === 'custom' ? activeCustomPage?.components ?? [] : localUiComponents(project.ui);
  const localIds = new Set(localComponents.map(component => component.id));
  const inheritedIds = new Set(page !== 'custom' && activeInstance ? effectiveUiComponents({ ...project.ui, activeInstanceId: activeInstance.baseUiId }).map(component => component.id) : []);
  const canAdd = (page !== 'custom' || !!activeCustomPage) && localComponents.length < uiComponentLimit;
  const { locateDesignComponent } = useStableCallbacks({ locateDesignComponent: (id: string) => {
    const components = page === 'custom' ? activeCustomPage?.components ?? [] : effectiveUiComponents(project.ui).filter(component => component.page === page);
    const component = components.find(component => component.id === id);
    if (!component) return;
    closeMotion(); setDesignLocate({ id, objectId: component.objectId, scope: viewKey }); select(id); onAdvancedChange?.(false);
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
  const stageEditing = page === 'say' && !advanced && !motionEditing && !saving && !hasStageDisplay && stageEditScope === viewKey && !!localStageRegion && !localStageRegion.objectId;
  useEffect(() => { if (!stageEditing) setStageEditScope(undefined); }, [stageEditing]);
  const managedDesign = useManagedListDesign(project, activePageId, pageComponents, selectedId, selectPrimary);
  const designTooltip = useMemo(() => {
    const hovered = projection.components.find(component => component.id === hoveredButton);
    return hovered ? uiTooltip(uiDesignPageSnapshot(project, hovered, confirmationPreview ? { message: confirmationText } : {}).component) : '';
  }, [projection, project, hoveredButton, confirmationPreview, confirmationText]);
  const designSnapshots = useMemo(() => new Map(projection.components.map(component => {
    const sample = managedDesign.get(component.id), snapshot = uiDesignPageSnapshot(project, component, confirmationPreview ? { message: confirmationText } : {}, { tooltip: designTooltip });
    if (!sample) return [component.id, snapshot] as const;
    const projected = { ...snapshot.component, visible: sample.visible && snapshot.component.visible !== false, ...(sample.text !== undefined ? { text: sample.text } : {}), ...(sample.image !== undefined ? { assetId: sample.image ?? undefined } : {}), ...(sample.scrollY !== undefined ? { layout: { ...snapshot.component.layout, version: 1 as const, scrollY: sample.scrollY } } : {}) };
    return [component.id, { ...snapshot, component: projected, values: { ...snapshot.values, visible: sample.visible && snapshot.values.visible !== false } }] as const;
  })), [projection, project, confirmationPreview, confirmationText, managedDesign, designTooltip]);
  const designComponents = useMemo(() => [...designSnapshots.values()].map(snapshot => snapshot.component), [designSnapshots]);
  const designStates = useMemo(() => resolveUiComponentStates(designComponents, { design: true }), [designComponents]);
  const visibleInHierarchy = useCallback((component: UiComponent) => page !== 'save' || !component.saveMode || component.saveMode === savePreviewMode, [page, savePreviewMode]);
  const visibleOnCanvas = useCallback((component: UiComponent) => visibleInHierarchy(component) && designSnapshots.get(component.id)?.values.visible !== false, [visibleInHierarchy, designSnapshots]);
  const selection = useUiSelection(viewKey, pageComponents.filter(visibleInHierarchy).map(c => c.id), selectedId, selectPrimary);
  const layoutSelectionIds = useMemo(() => [...new Set(selection.ids.map(id => pageComponents.find(component => component.id === id)?.objectId ?? id))], [selection.ids, pageComponents]);
  const layoutSelectedId = pageComponents.find(component => component.id === selectedId)?.objectId ?? selectedId;
  const motionSelectionId = selection.ids.length === 1 ? selection.ids[0] : undefined;
  const motionObjectId = motionSelectionId ? pageComponents.find(component => component.id === motionSelectionId)?.objectId ?? motionSelectionId : undefined;
  const collectionEditing = useUiCollectionEditSession({ scope: viewKey, components: pageComponents, selectedIds: selection.ids, enabled: !advanced && !motionEditing,
    onSelectComponent: selection.select, previewState, onPreviewStateChange: setPreviewState, savePreviewMode, onSavePreviewModeChange: setSavePreviewMode });
  const collectionPart = collectionEditing.selection;
  const collectionComponent = collectionPart && pageComponents.find(component => component.id === collectionPart.componentId);
  const [flowSelection, setFlowSelection] = useState<FlowEditorSession>();
  const flowRequest = useRef(0), flowMounted = useRef(true);
  useEffect(() => { flowMounted.current = true; return () => { flowMounted.current = false; }; }, []);
  const selectedFlow = !advanced && !motionEditing && !collectionPart && selection.ids.length === 1 ? pageComponents.find(c => c.id === selectedId && c.kind === 'flowchart') : undefined;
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
  const regionGuideControls = useMemo(() => ({
    show: (id: string) => setRegionGuide(current => current?.id === id && current.scope === viewKey && current.selection === selectedId ? current : { id, scope: viewKey, selection: selectedId }),
    clear: (id: string) => setRegionGuide(current => current?.id === id ? undefined : current),
  }), [viewKey, selectedId]);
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
    project, commit, selectedIds: layoutSelectionIds, select, canEdit: id => localIds.has(id) || canAdd, visible: visibleOnCanvas, onProblem: setLayoutFeedback, snapEnabled, enabled: !advanced && !motionEditing && !stageEditing, selectionOnly: !!collectionPart || flowInternal });
  const previewWindow = useUiPreviewWindow(project, pageComponents, activePageId ?? '', assetUrl, onPreviewAction, onPreviewClosed);
  useEffect(() => {
    onPreviewControls?.({ show: previewWindow.show, close: previewWindow.close });
    return () => onPreviewControls?.(undefined);
  }, [onPreviewControls, previewWindow.show, previewWindow.close]);
  const previewButton = <button type="button" className="small-button" disabled={!activePageId} aria-pressed={previewWindow.open} title={previewWindow.open ? '显示已打开的界面测试窗口' : '在独立窗口预演画布交互，不推进剧情或写入玩家参数'} onClick={() => void previewWindow.show()}>{persistentCanvas ? '测试画布交互' : '测试当前界面'}</button>;
  const previewError = previewWindow.error && <div className="ui-event-notice" role="alert">{previewWindow.error}</div>;
  const customPreferences = customLayout || replacesStandardPreferences(projection.components, project);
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
    if (saving) return false;
    return commit(stateProperty === 'active' ? '切换对象启用' : stateProperty === 'visible' ? '切换对象游戏显示' : '调整对象层级', draft => {
      if (draft.id !== project.id || page !== 'custom' && draft.ui.activeInstanceId !== project.ui.activeInstanceId) return;
      const changed = page === 'custom' ? draft.ui.customPages?.find(item => item.id === activeCustomPage?.id)?.components.find(c => c.id === id) : editableUiComponent(draft.ui, id);
      if (!changed || stateProperty && changed.propertyControls?.[stateProperty]) return;
      const before = stateProperty && changed[stateProperty];
      change(changed);
      if (stateProperty === 'active' && draft.gameRuntime?.pageId === activeCustomPage?.id) setGameRuntimeUiActive(draft, id, changed.active !== false);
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
    scope: JSON.stringify([viewKey, savePreviewMode]), revision: designComponents, enabled: !advanced && !motionEditing && !stageEditing && !collectionPart && !flowInternal && !playingChapter,
    selectedIds: layoutSelectionIds, selectMany, transform });
  const selectedSet = new Set(marquee.previewIds ?? layoutSelectionIds);
  const transformComponent = !stageEditing && !collectionPart && !flowInternal && !marquee.previewIds && layoutSelectionIds.length === 1 ? designRows.find(row => row.component.id === layoutSelectionIds[0] && row.visible && !row.component.editor?.locked && (localIds.has(row.component.id) || canAdd))?.component : undefined;
  const commands = useUiEditorCommands({ project, components: pageComponents, designComponents, page, customPageId: activeCustomPage?.id, selectedId: layoutSelectedId, selectedIds: layoutSelectionIds, select, selectMany, nudge: delta => arrange({ kind: 'move', delta }, '微调界面组件位置'), commit,
    canEdit: id => localIds.has(id) || canAdd, viewport, enabled: !advanced && !motionEditing && !stageEditing, visible: visibleOnCanvas, partOwners: partScope.owners,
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
  const confirmSlots = page === 'messageBox' ? nativeConfirmationSlots(projection.components, project.ui.pageInterfaces?.['ui:messageBox']) : undefined;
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
  const nativeRegion = (name: string, children: ReactNode, edit: (element: HTMLElement) => void, className: string, style?: CSSProperties) => <div role="button" inert={motionEditing} tabIndex={motionEditing ? -1 : 0} aria-label={`编辑${name}`} title={`编辑${name}`} className={`ui-native-region ${className}`} style={style} onClick={event => { event.stopPropagation(); if (!motionEditing) edit(event.currentTarget); }} onKeyDown={event => { if (!motionEditing && event.key === 'Enter') edit(event.currentTarget); }}>{children}</div>;
  const native = (name: string, kind: UiComponent['kind'], children: ReactNode, patch: Partial<UiComponent> = {}, className = '') => nativeRegion(name, children, element => {
    const bounds = nativeBounds(element);
    if (bounds) add(kind, { ...bounds, ...patch });
  }, className);
  const createNativeText = (label: string, create: (draft: Project) => { objectId: string; textId: string }) => {
    if (saving) return;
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
  const nativeSliders = (keys: readonly PlayerPreference[]) => keys.filter(key => preferenceInfo(project, key).visible).map(key => <div key={key}>{projection.components.some(c => replacesPreferenceSlider(c, key, project)) ? <div className="ui-preference-native ui-replaced-placeholder" /> : native(preferenceInfo(project, key).name, 'preference', <PreferencePreview project={pageProject} preference={key} />, { preference: key, text: '' }, 'ui-preference-native')}</div>);
  const { speaker, dialogue: line } = useMemo(() => uiPreviewStorySample(project), [project.nodes, project.characters]);
  const defaultButtons = uiMainButtons.map(([action]) => action).filter(action => uiActionAvailable(project.ui, action));
  const createConfirmation = () => createNativeText('创建确认框布局', createUiConfirmationLayout);
  const [pageGraphFocus, setPageGraphFocus] = useState<{ scope: string; focus: BlueprintFocus }>();
  const [pageSectionFocus, setPageSectionFocus] = useState<{ scope: string; pageId: string; section: 'interface' | 'state'; request: number }>();
  useEffect(() => { setPageGraphFocus(undefined); setPageSectionFocus(undefined); }, [blueprintFocus, animationFocus, focus]);
  const openPageGraph = (graphId: string, nodeId?: string) => {
    authoringSession.graphId = graphId; authoringSession.timelineVisits = [];
    setPageSectionFocus(undefined);
    setPageGraphFocus(previous => ({ scope: viewKey, focus: { graphId, nodeId, request: (previous?.focus.request ?? 0) + 1 } }));
    setAdvanced(true);
  };
  const openPageData = (section: 'interface' | 'state', memberId?: string) => {
    if (!activePageId) return;
    authoringSession.timelineVisits = [];
    setPageGraphFocus(undefined);
    setPageSectionFocus(previous => ({ scope: viewKey, pageId: activePageId, section, memberId, request: (previous?.request ?? 0) + 1 }));
    setAdvanced(true);
  };
  const editPageEvent = (phase: UiPageLifecyclePhase | 'show') => {
    if (!activePageId) return;
    try {
      let graphId = '', nodeId = '';
      const result = commit('页面事件入口', draft => {
        const { graph, node } = ensureUiPageEvent(draft, activePageId, uiPage(project, activePageId)?.name ?? '界面', phase);
        graphId = graph.id; nodeId = node.id;
      }, { separate: true });
      if (result === false) return;
      if (graphId && nodeId) openPageGraph(graphId, nodeId);
    } catch (error) { setHierarchyError(error instanceof Error ? error.message : String(error)); }
  };
  const stageCanvas = !advanced && !saving && page === 'say' ? { editing: stageEditing, locateObject: locateDesignComponent, toggle: () => {
    if (stageEditing) { setStageEditScope(undefined); return; }
    select(undefined); setStageEditScope(viewKey);
  } } : undefined;
  const pageSettingsPanel = persistentCanvas?.settings ?? <UiPageSettings key={viewKey} project={project} pageId={activePageId ?? ''} components={pageComponents} commit={commit} assetUrl={assetUrl} usageCount={pageUsages.length} onOpenUsage={() => { if (activePageId) setPageDialog({ id: activePageId, mode: 'connect' }); }} onDelete={activePageId && (page === 'custom' && activeCustomPage || canRemoveBuiltinUiPage(project, activePageId)) ? () => setPageDialog({ id: activePageId, mode: 'delete' }) : undefined} onOpenGlobal={onOpenGlobalSettings} onOpenGraph={openPageGraph} onOpenDefinition={openBlueprint} onOpenPageData={openPageData} onPageEvent={editPageEvent} stageCanvas={stageCanvas} onOpenController={locateDesignComponent} controllerDisabled={saving} />;
  const hoveredComponent = hoveredButton ? designSnapshots.get(hoveredButton)?.component : undefined;
  const hoveredTooltip = hoveredComponent ? uiTooltip(hoveredComponent) : undefined;
  const sampleBindings = { speaker, dialogue: line, chapterTitle: previewChapter?.title, chapterSubtitle: previewChapter?.subtitle, chapterTitleImageId: previewChapter?.titleImageId, confirmation: confirmationPreview ? confirmationText : undefined, effectiveStates: designStates };
  const motionBindings = useMemo(() => ({ speaker, dialogue: line, chapterTitle: previewChapter?.title, chapterSubtitle: previewChapter?.subtitle, chapterTitleImageId: previewChapter?.titleImageId, confirmation: confirmationPreview ? confirmationText : undefined, tooltip: hoveredTooltip, stage: designStage, saveMode: savePreviewMode, saveFilled: savePreviewFilled, previewState }), [speaker, line, previewChapter, confirmationPreview, confirmationText, hoveredTooltip, designStage, savePreviewMode, savePreviewFilled, previewState]);
  const motionSlots = useMemo(() => ({ canvas: mounts.canvas, surface: mounts.surface, inspector: mounts.inspector, timeline: mounts.timeline, markPainted: mounts.markPainted, nativeBackgroundOwner, monitor, scale: canvasScale, bindings: motionBindings }), [mounts.canvas, mounts.surface, mounts.inspector, mounts.timeline, mounts.markPainted, nativeBackgroundOwner, canvasScale, motionBindings]);
  const pageInspector = selection.ids.length > 1 && !collectionPart
    ? <UiMultiInspector project={project} scope={{ ...editScope, projectId: project.id }} selectedIds={selection.ids} commit={commit} numericEdit={numericEdit} assetUrl={assetUrl} disabled={!!saving} onSelect={select} />
    : typeof inspector === 'function' ? inspector({ pageId: activePageId ?? '', onOpenGraph: openPageGraph, onOpenDefinition: openBlueprint, previewState, previewComponent: designRows.find(row => row.component.id === selectedId)?.component,
      previewScene: { rows: designRows, snapshots: designSnapshots, bindings: { ...sampleBindings, tooltip: hoveredComponent ? uiTooltip(hoveredComponent) : '按钮悬停提示' } },
      onPreviewStateChange: setPreviewState, settings: pageSettingsPanel }) : inspector;
  const selectPage = (id: string) => {
    if (persistentCanvas && id !== persistentCanvas.pageId) return;
    if (!persistentCanvas && id === project.gameRuntime?.pageId && openGameRuntime) { openGameRuntime({ pageView }); return; }
    const builtin = id.startsWith('ui:') ? id.slice(3) as UiComponent['page'] : undefined;
    inspectingDisabled.current = builtin && project.ui.disabledPages?.includes(builtin) ? builtin : undefined;
    setMotion(undefined);
    setPageSectionFocus(undefined);
    if (id.startsWith('ui:')) setPage(id.slice(3) as UiComponent['page']);
    else { setPage('custom'); if (id !== 'custom') setCustomPageId(id); }
    select(undefined);
  };
  const disabledNote = page !== 'custom' && project.ui.disabledPages?.includes(page) && <div className="ui-legacy-page-note" role="status"><p>此页面已停用。可以查看并修复引用，保存修改不会启用页面。</p><button type="button" className="small-button" onClick={() => commit('启用' + uiPageNames[page], draft => enableUiPage(draft, page), { separate: true })}>启用此页面</button></div>;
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
  const createDataDialog = () => {
    try {
      let pageId = '', windowRootId = '';
      const result = commit('创建数据弹窗', draft => {
        const created = createDataDialogPage(draft, '数据弹窗 ' + (draft.ui.customPages.length + 1));
        pageId = created.pageId; windowRootId = created.windowRootId;
      }, { separate: true });
      if (result === false || !pageId) return;
      setPage('custom'); setCustomPageId(pageId); select(windowRootId);
      setPageDialog(undefined); setHierarchyError('');
    } catch (error) { setHierarchyError(error instanceof Error ? error.message : String(error)); }
  };
  const selectPageView = (mode: UiPageContentView) => {
    if (mode === pageView) return;
    setAdvanced(mode === 'events');
  };
  const openPageAnimation = (id: string, nodeId?: string) => {
    const clip = project.ui.animations?.find(item => item.id === id);
    if (nodeId && authoringSession.graphId) {
      const detail = `node:${authoringSession.graphId}:${nodeId}`;
      authoringSession.sidebar.active = detail; authoringSession.sidebar.graphDetails.set(authoringSession.graphId, detail);
    }
    if (clip?.pageId.startsWith('ui:') && (clip.uiInstanceId ?? 'base') !== (project.ui.activeInstanceId ?? 'base')) {
      setHierarchyError('此动画属于其他界面方案，请切换到所属方案后编辑。'); return;
    }
    if (clip && clip.pageId !== activePageId) {
      if (persistentCanvas) { setHierarchyError('此动画属于其他页面，请从所属页面打开。'); return; }
      const owner = uiPage(project, clip.pageId);
      if (!owner) { setHierarchyError('此动画所属页面已不存在。'); return; }
      selectPage(owner.id);
      setMotion({ scope: JSON.stringify([project.id, owner.id, owner.template ? project.ui.activeInstanceId ?? 'base' : 'base']), open: true, target: { kind: 'clip', id } });
    } else selectMotion({ kind: 'clip', id });
    setHierarchyError(''); setAdvanced(false);
  };
  const addPageAnimation = () => {
    if (!activePageId) return;
    let id = ''; const result = commit('创建页面动画', draft => { id = createUiAnimationClip(draft, activePageId).id; }, { separate: true });
    if (result !== false && id) openPageAnimation(id);
  };
  const modeSwitch = <div className="segmented" aria-label="界面编辑模式">{(['design', 'events'] as const).map(mode => <button type="button" key={mode} className={pageView === mode ? 'active' : undefined} aria-pressed={pageView === mode} onClick={() => selectPageView(mode)}>{uiPageContentViewNames[mode]}</button>)}</div>;
  const editorHeader = <div className={'workspace-toolbar ui-editor-header' + (advanced ? ' ui-blueprint-header' : '')} data-ui-page-blueprint={activePageId && uiPageContentKey(activePageId)} data-ui-page-view={pageView}>
      {navigation}<div className="ui-editor-mode-group"><strong>{persistentCanvas?.name ?? '界面蓝图'}</strong>{modeSwitch}</div>
      {!persistentCanvas && <div className="ui-blueprint-location">
        {advanced && page !== 'custom' && <label className="ui-blueprint-scheme"><span>方案</span><select aria-label="选择界面实例" title={(activeInstance?.name ?? '基础界面') + ' · 选择要编辑并供游戏使用的界面方案'} value={activeInstance?.id ?? ''} onChange={event => { const instanceId = event.target.value || undefined; if (instanceId === project.ui.activeInstanceId) return; commit('切换界面实例', draft => { draft.ui.activeInstanceId = instanceId; }); select(undefined); }}><option value="">基础界面</option>{instances.map(instance => <option key={instance.id} value={instance.id}>{instance.name}</option>)}</select></label>}
        <UiPagePicker project={project} selectedId={activePageId} advanced={advanced} usages={usageIndex} onSelect={selectPage} />
        {pageView === 'design' && <UiPageOptions key={viewKey} project={project} page={page} customPageId={activeCustomPage?.id} commit={commit} createCustomPage={createCustomPage} createConfirmationPage={createConfirmationDialog} createDataDialogPage={saving ? undefined : createDataDialog} deleteCustomPage={() => { if (activeCustomPage) setPageDialog({ id: activeCustomPage.id, mode: 'delete' }); }} clearSelection={() => select(undefined)} />}
      </div>}
      {prefabLibrary && activePageId && <UiPrefabLibrary key={project.id + ':' + activePageId + ':' + (prefabLibrary.id ?? '')} project={project} pageId={activePageId} selectedIds={layoutSelectionIds} commit={commit} onSelect={select} onClose={() => setPrefabLibrary(undefined)} focusId={prefabLibrary.id} disabled={saving} />}
      <div className="spacer" />{shelfOpen && <button type="button" className="small-button" onClick={closeMotion} title="收起动画时间轴，返回当前界面的设计画布"><ArrowLeft size={14} aria-hidden="true"/>返回设计</button>}{previewButton}
    </div>;
  const referenceScope = { project, pageId: activePageId ?? '', components: pageComponents, inspectedId: selectedId, view: pageView,
    canvasHit(clientX: number, clientY: number) {
      const rect = canvas.current?.getBoundingClientRect();
      if (!rect?.width || !rect.height) return;
      const point = { x: (clientX - rect.left) * project.width / rect.width, y: (clientY - rect.top) * project.height / rect.height };
      return uiCanvasHitIds(designRows, point, project, true)[0];
    },
  };
  if (redirectPersistent) return null;
  if (advanced) return <UiReferenceScope {...referenceScope}><div className="ui-workspace ui-advanced-workspace">
    {connectionDialog}{editorHeader}{disabledNote}
    {hierarchyError && <div className="ui-event-notice" role="status">{hierarchyError}<button type="button" aria-label="关闭提示" onClick={() => setHierarchyError('')}>×</button></div>}
    {previewError}
    <UiLogicEditor saving={saving} pageActions={pageSettingsPanel} pageSectionFocus={pageSectionFocus?.scope === viewKey ? pageSectionFocus : undefined} componentFocus={focus} onOpenPageAnimation={openPageAnimation} onOpenAnimationPresets={() => { selectMotion({ kind: 'preset', id: builtinUiAnimationPresets[0].id, editable: false }); setAdvanced(false); }} onLocateComponent={locateDesignComponent} session={authoringSession} onLocateUsage={onLocateUsage} openBlueprint={openBlueprint} blueprintFocus={pageSectionFocus?.scope === viewKey ? undefined : pageGraphFocus?.scope === viewKey ? pageGraphFocus.focus : blueprintFocus} onDesign={()=>setAdvanced(false)} onActiveBlueprint={onActiveBlueprint} selectedComponentId={selectedId} onComponentSelect={select} key={viewKey} project={project} components={pageComponents} pageId={activePageId ?? ''} commit={commit} assetUrl={assetUrl}/>
  </div></UiReferenceScope>;
  const canvasTools = <><UiZoomControls viewport={viewport} />{selectedFlow && <UiFlowPreviewControls key={flowScope} project={project} component={selectedFlow} />}<UiToolbarPopover key={viewKey} label="画布预览" title="画布预览：按钮状态与示例内容（不会保存到游戏）" icon={<Eye size={16} />}>
    <p>只影响设计画布，不修改游戏数据。</p>
    <label><span>按钮状态</span><select aria-label="按钮预览状态" value={previewState} onChange={event => setPreviewState(event.target.value as UiButtonState)}>{Object.entries(uiStateNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
    {page === 'save' && <><label><span>预览页面</span><select aria-label="存读档预览页面" value={savePreviewMode} onChange={event => { setSavePreviewMode(event.target.value as 'save' | 'load'); select(undefined); }}><option value="save">存档</option><option value="load">读档</option></select></label><label><span>预览内容</span><select aria-label="存档预览内容" value={savePreviewFilled ? 'filled' : 'empty'} onChange={event => setSavePreviewFilled(event.target.value === 'filled')}><option value="empty">空存档</option><option value="filled">示例存档</option></select></label></>}
    {page === 'chapterTitle' && <><label><span>预览章节</span><select aria-label="预览章节" value={previewChapter?.id ?? ''} onChange={event => setChapterId(event.target.value)}>{chapterNodes.length ? chapterNodes.map(n => <option key={n.id} value={n.id}>{n.title}</option>) : <option value="">示例章节</option>}</select></label><button className="small-button" onClick={() => { setChapterReplay(v => v + 1); setPlayingChapter(true); }}>播放进场</button></>}
  </UiToolbarPopover></>;
  return <UiReferenceScope {...referenceScope}><UiFlowAuthoringStatusContext.Provider value={{ textPending, saving: !!saving }}><UiFlowEditContext.Provider value={flowEditing}><UiCollectionEditProvider key={viewKey} value={collectionEditing}><div className="ui-workspace" onKeyDownCapture={event => {
    const target = event.target as HTMLElement;
    if (motionEditing || target.closest('dialog,.ui-designer-animation-shelf')) return;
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
    {connectionDialog}
    {commands.menuElement}
    <UiFontFaces project={project} assetUrl={assetUrl} />
    {editorHeader}{disabledNote}
    {previewError}

    <NumericEditContext.Provider value={numericEdit}><UiComponentRegionGuideContext.Provider value={regionGuideControls}><UiDesignerMotionProvider value={motionSlots}><UiDesignerAnimationShelf project={project} pageId={activePageId} componentId={motionObjectId} clips={pageAnimations} target={motionTarget} select={selectMotion} open={!!shelfOpen} toggle={() => shelfOpen ? closeMotion() : selectMotion(motionTarget)} createClip={addPageAnimation} disabled={!!saving} commit={commit} openGraph={openPageGraph} timelineRef={mounts.setTimeline}
      editor={motionEditing && activePageId && (motionTarget?.kind === 'preset' ? <UiAnimationPresetEditor key={viewKey + motionTarget.id} project={project} pageId={activePageId} presetId={motionTarget.id} editable={motionTarget.editable} selectedComponentId={motionObjectId} onComponentSelect={select} assetUrl={assetUrl} commit={commit} disabled={saving} onClose={closeMotion} /> : designClip && <UiAnimationEditor key={viewKey + designClip.id} project={project} clip={designClip} commit={commit} assetUrl={assetUrl} selectedComponentId={motionSelectionId} onComponentSelect={select} onActiveAnimation={onActiveAnimation} focus={animationFocus} onBack={closeMotion} disabled={saving} />)}>
    <UiDock autoSizeSettings showReset={false} hideLayoutTools={motionEditing} labels={{ hierarchy: '对象层级', canvas: '画布', settings: collectionPart ? '部件编辑' : flowInternal ? '剧情图编辑' : '布局工具', inspector: '属性' }} panelActions={{ canvas: canvasTools, inspector: !motionEditing && selection.ids.length > 1 ? <small className="ui-primary-selection-note" title="共同属性作用于全部所选对象；不同值和不同来源会分别显示。">共同属性 · {selection.ids.length} 项</small> : undefined }} addComponent={!motionEditing && <UiAddMenu project={project} page={page} pageId={activePageId} canAdd={canAdd && !saving} openPrefabLibrary={activePageId && !saving ? () => setPrefabLibrary({}) : undefined} add={add} addPreset={addPreset} confirmation={confirmSlots?.message && !customLayout ? createConfirmation : undefined}/>} panels={{hierarchy: (<UiHierarchy key={focus?.request} project={project} pageId={activePageId ?? ''} viewport={project} components={listComponents} visible={visibleInHierarchy} selectedId={selectedId} selectedIds={selection.ids} referenceId={alignmentReferenceId} select={select} edit={(id, change, property) => { if (!property) collectionEditing.clear(); editInHierarchy(id, change, property); }} move={moveInHierarchy} reparent={reparentInHierarchy} reorder={reorderInHierarchy} canEdit={id => !motionEditing && !saving && (localIds.has(id) || canAdd)} canReorder={!motionEditing && canReorder && !collectionPart && !flowInternal}
      title={(activePageId && uiPage(project, activePageId)?.name) || '自定义页面'}
      previewComponents={designComponents}
      projection={projection}
      origin={id => page !== 'custom' && activeInstance ? localIds.has(id) ? inheritedIds.has(id) ? '覆盖' : '本地' : '继承' : ''}
      contextMenu={motionEditing ? undefined : commands.openMenu} highlight={setHighlightedId} previewDrop={setHierarchyDrop} locate={id => { select(id); canvas.current?.querySelector(`[data-component-id="${CSS.escape(id)}"],[data-animation-preview="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }} />), canvas: (<div className="ui-design-canvas-panel" ref={monitor} data-motion-editing={motionEditing}>
     {overlayCanvas && <div className="ui-overlay-reference-controls" role="group" aria-label={persistentCanvas ? '常驻画布叠层预览' : '弹窗叠层预览'}>
       <label><span>底层参考画面</span><select aria-label="底层参考画面" value={overlayReference} onChange={event => setOverlayReference(event.target.value as UiOverlayReferencePage)}>{Object.entries(uiOverlayReferencePages).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label>
       {!persistentCanvas && <label><span>样例文案</span><select aria-label="样例文案" value={confirmationSample} onChange={event => setConfirmationSample(event.target.value as keyof typeof uiConfirmationSamples)}>{Object.entries(uiConfirmationSamples).map(([value, sample]) => <option key={value} value={value}>{sample.name}</option>)}</select></label>}
       <small>仅供预览，不保存到作品</small>
     </div>}
     <div className="ui-scroll ui-zoom-scroll" ref={viewport.observe} tabIndex={0} aria-label="界面设计画布" aria-description={motionEditing ? '在当前播放头预览界面动画。' : stageEditing ? '正在编辑演出区域。拖动导框或角上的手柄，Esc 退出。' : '先单击选中控件，再拖动调整位置。同位置重复单击选择下层控件；点击背景先取消选择，再次点击选中背景。双击部件进入编辑。从空白或未选控件上拖框，完整框住的控件会被选中。Shift 追加选择，Ctrl 切换选择，Esc 取消框选。'} {...(!motionEditing && marquee.events)}>{hierarchyError && <p role="alert">{hierarchyError}</p>}<div className="ui-zoom-stage"><UiCollectionCanvas className={`ui-canvas page-${page}${overlayCanvas ? ' ui-overlay-canvas' : ''}`} data-ui-zoom-surface ref={observeCanvas} style={{ width: project.width * canvasScale, height: project.height * canvasScale, backgroundColor: overlayCanvas ? undefined : pageSettings?.background ?? effectiveTheme.background, color: effectiveTheme.textColor, fontFamily: uiFontFamily(effectiveTheme.fontAssetId) }} onDoubleClickCapture={motionEditing || stageEditing ? event => event.preventDefault() : openComponentPart} onPointerDownCapture={motionEditing || stageEditing ? undefined : commands.cycle} onContextMenu={motionEditing || stageEditing ? event => event.preventDefault() : commands.openMenu} onPointerDown={event => {
      // Keep the original empty-canvas exit from internal editing. This gesture
      // only leaves that scope; selecting whole objects needs a fresh pointerdown.
      if (!motionEditing && (collectionPart || flowInternal || playingChapter) && event.button === 0 && !event.defaultPrevented && event.target === event.currentTarget) {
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
      {page === 'voiceSettings' && !customLayout && <div className="ui-preferences-default">{[...project.characters.map(c => ({ id: c.id, name: c.name })), { id: undefined, name: '旁白及其他' }].map(c => <div key={c.id ?? 'other'}>{!projection.components.some(item => replacesVoiceSlider(item, c.id, project)) && native(`${c.name}音量`, 'preference', <PreferencePreview project={pageProject} preference="characterVolume" text={c.name} />, { preference: 'characterVolume', preferenceCharacterId: c.id, text: c.name }, 'ui-preference-native')}</div>)}</div>}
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
      {motionEditing && <div className="ui-designer-motion-surface" data-designer-motion-slot="surface" ref={mounts.setSurface}/>}
      {(!motionEditing || !mounts.surface || mounts.painted !== mounts.surface) && designRows.filter(row => row.visible).map(({ component: design, state, geometry }) => <UiDesignColorPreview key={design.id} project={project} component={design}>{component => {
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
          {['saveSlots', 'galleryGrid', 'musicTrackList', 'voiceCollection', 'chapterList', 'flowchart', 'historyList', 'pauseMenu'].includes(component.kind) ? <UiCollectionPreview project={pageProject} component={component} geometry={geometry} assetUrl={assetUrl} scale={canvasScale} state={state} filled={savePreviewFilled} saveMode={savePreviewMode} /> : component.kind === 'choiceList' ? <ChoicePreview project={pageProject} component={component} assetUrl={assetUrl} scale={canvasScale} state={state} /> : ['preference', 'preferenceChoice'].includes(component.kind) ? <AuthoredPreferencePreview project={pageProject} component={component} value={values?.numberValue ?? values?.booleanValue ?? values?.stringValue} assetUrl={assetUrl} scale={canvasScale} state={state} /> : component.recordImage && !component.assetId && uiImagePaintsPicture(component) ? <span>本行缩略图</span> : <UiComponentContent project={pageProject} component={component} geometry={geometry} assetUrl={assetUrl} scale={canvasScale} state={state} theme={effectiveTheme} bindings={{ ...sampleBindings, tooltip: hoveredTooltip ?? (layoutSelectedId === (component.objectId ?? component.id) ? '按钮悬停提示' : '') }} />}
        </div>;
      }}</UiDesignColorPreview>)}
      {!motionEditing && !collectionPart && !flowInternal && !marquee.previewIds && <UiParentGuide rows={designRows} selectedId={layoutSelectionIds.length === 1 ? layoutSelectionIds[0] : undefined} drop={hierarchyDrop} width={project.width} height={project.height} />}
      {!motionEditing && !collectionPart && !flowInternal && !marquee.previewIds && !hierarchyDrop && <UiComponentRegionGuide rows={designRows} selectedIds={selection.ids} activeId={regionGuide?.scope === viewKey && regionGuide.selection === selectedId ? regionGuide.id : undefined} width={project.width} height={project.height} scale={canvasScale} />}
      {!motionEditing && transformComponent && !hierarchyDrop && <UiTransformHandles component={transformComponent} geometry={designRows.find(row => row.component.id === transformComponent.id)?.geometry} scale={canvasScale} width={project.width} height={project.height} handlers={transform.handlers} />}
      {!motionEditing && <UiSnapGuides guides={transform.guides} components={designComponents} width={project.width} height={project.height} scale={canvasScale} />}
      {!motionEditing && page === 'chapterTitle' && playingChapter && <ChapterPreview key={chapterReplay} project={pageProject} node={previewChapter} assetUrl={assetUrl} scale={canvasScale} onComplete={finishChapter} />}
      {stageEditing && localStageRegion && <UiStageViewportGuide viewport={localStageRegion} onChange={region => commit('调整演出区域', draft => setStageViewport(draft, region), { separate: true })} />}
    </UiCollectionCanvas></div>
    </div>{motionEditing && <div className="ui-designer-canvas-tools" data-designer-motion-slot="canvas" ref={mounts.setCanvas}/>}</div>), settings: collectionPart && collectionComponent ? <div className="ui-layout-tools" data-ui-part-tools={collectionPart.part}>
      <div className="ui-layout-tool-row" role="toolbar" aria-label="部件编辑工具"><button type="button" className="small-button" aria-label="画布返回整个控件" onClick={collectionEditing.clear}><ChevronLeft size={14} aria-hidden="true" />返回整个控件</button><strong>{collectionInspectorPartName(collectionComponent, collectionPart.part)}</strong></div>
      <div className="ui-layout-help"><span>{collectionInspectorPartScope(collectionComponent, collectionPart.part)}</span><span>在右侧调整部件属性 · Esc 返回整个控件</span></div>
    </div> : flowInternal ? <div className="ui-layout-tools" data-ui-flow-tools={flowTarget.kind}>
      <div className="ui-layout-tool-row" role="toolbar" aria-label="剧情图对象编辑工具"><button type="button" className="small-button" aria-label={`画布${flowBackLabel}`} onClick={exitFlowScope}><ChevronLeft size={14} aria-hidden="true" />{flowBackLabel}</button><strong>{flowScopeName}</strong></div>
      <div className="ui-layout-help"><span>在属性面板中调整当前对象</span><span>Esc {flowBackLabel}</span></div>
    </div> : <UiLayoutToolbar key={viewKey} project={project} components={designComponents} selectedIds={layoutSelectionIds} scope={editScope} visible={visibleOnCanvas} arrange={arrange} feedback={layoutFeedback} snapEnabled={snapEnabled} setSnapEnabled={setSnapEnabled} />, inspector: motionEditing ? <div className="ui-designer-motion-inspector" data-designer-motion-slot="inspector" ref={mounts.setInspector}/> : pageInspector}}/>
    </UiDesignerAnimationShelf></UiDesignerMotionProvider></UiComponentRegionGuideContext.Provider></NumericEditContext.Provider>
  </div></UiCollectionEditProvider></UiFlowEditContext.Provider></UiFlowAuthoringStatusContext.Provider></UiReferenceScope>;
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
