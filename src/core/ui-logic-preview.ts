import { uiSpineRequest, uiSpineSkinProblem, uiSpineSpeedProblem, playUiSpine, pauseUiSpine, resetUiSpine, suspendUiSpine, acceptUiSpineReport, uiSpineObservation, uiSpineObservationProperties, type UiSpineRequest, type UiSpineReport } from './ui-spine';
import { uiVideoRequest, controlUiVideo, suspendUiVideo, acceptUiVideoReport, uiVideoObservation, type UiVideoRequest, type UiVideoReport } from './ui-video';
import { behaviorScriptWriteBatch, compileBehaviorScript, evaluateBehaviorScript, evaluateBehaviorScriptTransaction, type ScriptValue } from './behavior-script';
import { componentDefinitionV2, componentFieldValueProblem, componentInitialState, uiComponentArguments } from './component-v2-contract';
import { componentClosingOperations, componentInputReferencesProblem, componentInputsProblem, componentMessageValueProblem, componentObjectCapability, componentScriptCapabilities, componentVariableCapabilities, prepareComponentScriptJournal } from './component-v2-execution';
import { evaluateComponentBlueprintTransaction } from './component-transaction-blueprint';
import type { ComponentValue } from './component-v2-schema';
import { advanceComponentRuntimeTimers, closeComponentRuntimePage, componentMessageBudget, componentRuntimeKey, componentRuntimeLease, componentRuntimeLeaseAlive, createComponentRuntimeSnapshot, enqueueComponentRuntimeMessage, finishComponentRuntimeTimer, mountComponentRuntime, nextComponentRuntimeTimer, setComponentRuntimeActive, setComponentRuntimeState, shiftComponentRuntimeMessage, type ComponentRuntimeLease, type ComponentRuntimeIdentity } from './component-v2-state';
import { uiScriptEventNames } from './ui-script-behaviors';
import { uiBehaviorDispatchKey, uiBehaviorPageDispatch } from './ui-behavior-dispatch';
import type { UiScriptBehavior } from './behavior-script-schema';
import { uiRepeatPageSize, uiRepeatRow, uiSystemRepeat } from './ui-repeat';
import { gameDataEntry } from './game-data';
import { uiChoicePreviewRecords, uiHistoryRepeatRecords, uiRepeatRecordCanActivate, uiSystemRepeatPreviewRecords, type UiRepeatPage } from './ui-repeat-preview';
import { resolveUiLayout, uiLayoutPropertyFields, uiLayoutObservation, isUiLayoutObservation, uiLayoutProblem, type UiLayoutGeometry } from './ui-layout';
import { uiImageAsset, uiImageRequest, acceptUiImageReport, type UiImageReport, type UiImageRequest } from './ui-image';
import { uiAssetBinding, uiBoundAssetId } from './ui-asset-binding';
import { editUiControlOptions, readUiControlOption, uiControlOptionMatches, uiControlOptionsKey, type UiControlOption } from './ui-control-options';
import { uiPageInputValues, uiPageInterface, uiPageOutputDefaults, validUiPageParameterValue, uiPageLifecyclePhases, type UiPageLifecyclePhase } from './ui-page-interface';
import { resolveUiPageOpening, type ResolvedUiPageOpening, type UiPageOpening } from './ui-page-opening';
import { flowPageOpening } from './ui-page-opening';
import { resolveUiPageCancellation } from './ui-page-cancellation';
import { uiPageCompletion } from './ui-page-session';
import { uiPageLifecycleHandlers, uiPageShowGraphIds } from './ui-logic';
import type { PreviewTaskSubmission } from './blueprint-task-preview';
import { blueprintTaskActiveLimit, blueprintTaskResultLimit, blueprintTaskFinished, transitionBlueprintThrottle, validBlueprintTaskValue, type BlueprintTaskCompletion } from './blueprint-tasks';
import { blueprintFlowControlInitial, isBlueprintFlowControl, transitionBlueprintFlowControl } from './blueprint-flow-control';
import { BlueprintTraceRecorder, type BlueprintTraceData } from './blueprint-trace';
import { validBlueprintStateValue } from './blueprint-state';
import { uiPage, uiPageOpenProblem } from './ui-pages';
import { uiPageComponents } from './ui-logic';
import { uiShortcutKey } from './ui-shortcuts';
import { uiButtonShortcut } from './ui-button-behavior-state';
import { cloneData } from "./project-mutation";
import { uiPropertyDefaults, uiPropertyFallbacks, uiPropertyWritable, uiPropertyValueProblem, applyUiPropertySnapshot } from './ui-properties';
import { projectGraphs, withProjectGraphs } from './project-resources';
import { resolveUiHierarchy, uiAncestors, uiSubtreeIds, uiPaintOrder } from './ui-hierarchy';
import { projectUiObjectComponents, uiObjectStateSources, uiVisualStateResolver } from './ui-object-projection';
import { resolveUiControllerPage } from './ui-controller-routes';
import { uiControllerPageInputValue, uiControllerPageInputs } from './ui-controller-page-ports';
import { confirmationMessageInputId, confirmationResultOutputId, dataDialogActions, dataDialogPageProblem, defaultConfirmationPageId, dialogRoleActionId, isConfirmationPage, type SystemConfirmationKey } from './ui-confirmation';
import { usesAuthoredDialogInterface } from './ui-dialog-contract';
import type { NewGameOptions } from './new-game-schema';
import { newGameInitialValues, newGameProblems } from './new-game';
import { resolveStoryEntry } from './story-entry';
import { gameFlowRoute } from './game-flow-graph';
import { confirmationCallProblem, prepareSystemConfirmation, type SystemConfirmationContext } from './ui-confirmation-validation';
import { previewConfirmationParts, previewConfirmationProgress, previewConfirmationMotion } from './ui-preview-confirmation';
import { createAudioSourcePlayback, type AudioSourceReport } from './audio-source-playback';
import { pageSoundSetting } from './ui-page-media';
import { uiTransformPropertyField } from './ui-transform-properties';
import { readUiTransformInput } from './ui-transform-input';
import type { PageValue, UiTransform } from './ui-transform-value';
import { createUiComponentStateIndex } from './ui-component-state';
import { uiComponentContextAvailable } from './ui-component-context';
import { projectUiControllersForPlayback } from './ui-controller-project';
import { isUiStageDisplayActive, withUiStageDisplayActive } from './ui-stage-display';
import { uiPreviewGameData, uiPreviewGameValues, uiPreviewStorySample } from './ui-preview-game-data';
import { historyPreviewEntries, historyPreviewView, historyPreviewAction, type HistoryPreviewSource, type HistoryPreviewAction } from './history-preview';
import { nativeHistoryPreview } from './ui-native-history-preview';
import { musicRoomEntries, musicCollectionView, musicPreviewAction, isMusicControl, type MusicPreviewState } from './music-preview';
import { nativeMusicPreview } from './ui-native-music-preview';
import { uiStagePlan, uiStagePreviewOutlet, uiStageStorySample, type UiStageEvent } from './ui-stage-preview';
import { actionTiming } from './performance-timing';
import { uiTextInput, uiTextCommitMethods, type UiTextCommitMethod } from './ui-control-events';
import { isUiButtonEvent, type UiButtonEvent } from './ui-button-events';
import { sampleUiAnimationTrack, uiAnimationClipProblems, validUiAnimationPlayback, uiAnimationPlaybackDuration, uiAnimationPlaybackTime, type UiAnimationPlayback } from './ui-animation-clips';
import { findUiAnimationPreset, sampleUiAnimationPreset, uiAnimationPresetPlaybackDuration, uiAnimationPresetSchema, type UiAnimationPreset } from './ui-animation-presets';
import { applyUiPresetSample, finiteUiGeometry, presetGeometryProblem, uiAnimationPresetProbeTimes, type UiPresetSample } from './ui-animation-preset-geometry';
import { uiAnimationPresetClosePlan } from './ui-animation-preset-close';
import { visitBlueprintOperationClosure } from './blueprint-operation-closure';
import type { UiAnimationTrack } from './model';
import { isUiAnimationProperty, validUiAnimation, uiAnimationValue, type UiAnimationEasing } from './ui-animation';
import { voiceCollectionAction, voiceCollectionView, voiceCollectionEntries, type VoiceCollectionView, type VoicePreviewState, type VoicePreviewAction } from './voice-preview';
import { storyVoiceEntries, storyVoiceLogEntries } from './story-menu';
import { playerPreferenceKeys, playerPreferences, preferenceInfo, validPlayerPreference, type PlayerPreference } from './preferences';
import { gameRuntimePreviewSettings, validGameRuntimeValue } from './game-runtime-preview';
import { gameRuntimeBehaviorDispatch, gameRuntimeOperations } from './game-runtime-dispatch';
import { disabledGameRuntimeVisualRoots, gameRuntimeVisualPage } from './game-runtime';
import { parametersResetWithSettings } from './parameter-sets';
import { nativePreferencePreview, type NativePreferenceLayout } from './ui-native-preview';
import { nativeMainButtons } from './ui-native-main';
import { blueprintKeyNames } from './blueprint';
import { effectiveUiTheme, effectiveUiComponents, declaredUiComponents, variableValueType, type Project, type UiComponent, type UiButtonState, type VariableValue } from './model';
import { previewActionContext, previewActionRunner, type PreviewInteractionCompletion, type PreviewUiResult } from './preview-actions';
import { previewUiObjectReferences } from './blueprint-ui-object-preview';
import { findUiClickPlan, uiButtonClickPlan, uiClickStepsMount } from './ui-click-steps';
import { previewClickPlan, previewPageValues, type PreviewClickPlanState, type PreviewPlanOperation, type PreviewPlanOutcome } from './ui-click-plan-preview';
import { evaluateUiValueStack, UiValueSourceUnavailableError, uiValueComponentPageId, type UiValueSourceContext } from './ui-value-source';
import { uiValueSourceAtoms, uiValueStackUsesContent, type UiValueStack } from './ui-value-stack-schema';
import { checkedUiValue } from './ui-value-source-data';
import { isUiActionModule, resolveUiActionModuleInputs, uiActionModuleEntry, uiActionModuleProblem, uiActionModuleResult } from './ui-action-module';
import { prepareUiActionModuleScript } from './ui-action-module-execution';
import type { UiPageCompletion, UiPageReason } from './ui-page-session';
import { matches, storyConditionReadable } from './preview-route';
import { dialogueLayout, uiProperties, uiTooltip, type UiProperty } from './ui';
import { uiPageTheme } from './ui-page-settings';
import { uiControlDefinition, uiControlPrimaryProperty, uiControlRatio, uiControlAssignedValue, uiControlValueProblem, isUiControlValueProperty, uiControlWithRange, uiControlEffectiveValue, isUiControlRangeProperty, uiControlRangeFields, uiControlRangeProblem } from './ui-control-properties';
import { uiEventInActiveInstance, uiGraphOnPage, uiClickHandlers } from './ui-logic';
import { galleryEntries } from './gallery';
import { galleryPreviewAction, galleryPreviewDetail, galleryPreviewDetailAction, type GalleryPreviewAction, type GalleryPreviewDetailAction, type GalleryPreviewState } from './gallery-preview';
import { uiActionPages, uiScreenPages, type BuiltinUiPage } from './ui-page-catalog';
import { uiActionAvailable, uiMenuShortcut, uiScreenAvailable } from './ui-availability';
import { readUiPropertyValueStack, uiPropertyControlDisplayValue, uiPropertyControlFor, uiPropertyControlInitial, uiPropertyControlSourceProblem } from './ui-property-control';
import { maxBlueprintUiPropertyRows, type BlueprintUiPropertyAssignment } from './blueprint-ui-property-batch';
import { uiScriptComponentWriteGroups, type UiPropertyWriteGroup } from './ui-script-component-writes';
import { createStageObjectPreview } from './stage-object-preview';
import { previewStoryPath, type UiStoryBeat, type UiStoryPlayRequest } from './ui-story-preview';
import { uiStoryDialoguePageAvailable } from './ui-story-playback-target';
import { systemPageTarget } from './ui-system-presenters';
import { initialManagedListView, managedListAction, managedListIndex, managedListPresentation, type ManagedListIndex, type ManagedListView } from './ui-managed-list';

export interface UiPreviewFocusCommand { sequence: number; componentId: string; pageId: string; pageInstance: number; focused: boolean; active?: { componentId: string; pageInstance: number } }

export interface UiPreviewClickFeedback { sequence: number; assetId: string; componentId: string; pageId: string; pageInstance: number }

export const uiPreviewDurationLimit=60;
export const uiPreviewTimerLimit=4096;
type UiPreviewButtonInput = { componentId: string; pageInstance?: number; listItemId?: string } & ({ kind: 'click' } | { kind: 'button'; trigger: UiButtonEvent | 'cancel'; inside?: boolean })
 | { kind: 'choiceData'; nodeId?: string } | { kind: 'record'; componentId: string; pageInstance: number; recordKey: string; generation: number } | { kind: 'pauseAction'; componentId: string; pageInstance: number; action: 'return' | 'save' | 'load' | 'preferences' | 'mainMenu' };
type UiPreviewAudioInput = { kind: 'audioReport' } & AudioSourceReport;
type UiPreviewRepeatInput = { pageInstance: number; rowId: string; generation: number } & (
 { kind: 'repeatPage'; page: UiRepeatPage } | { kind: 'repeatRecord'; componentId: string; recordKey: string }
);
export type UiPreviewEvent=UiPreviewButtonInput|UiPreviewRepeatInput|({kind:'spine';componentId:string}&UiSpineReport)|({kind:'video';componentId:string}&UiVideoReport)|{kind:'scroll';componentId:string;pageInstance:number;dx:number;dy:number}|({kind:'image';componentId:string}&UiImageReport)|({kind:'history';componentId:string}&HistoryPreviewAction)|({kind:'historyData'}&HistoryPreviewSource)|{kind:'music';componentId:string;action:'page';page:number}|{kind:'music';componentId:string;action:'play';assetId:string}|{kind:'musicData';ids?:string[]}|{kind:'musicEnded';requestId:number;failed?:boolean}|{kind:'musicStop'}|{kind:'textCommit';componentId:string;pageInstance?:number;method:UiTextCommitMethod}|{kind:'voice';componentId:string}&VoicePreviewAction|{kind:'voiceData';data:'favorites'|'unlocks';ids?:string[]}|{kind:'voiceEnded';requestId:number}|{kind:'confirm';requestId:number;value:boolean}|{kind:'cancelPage';pageId:string}|{kind:'focus';componentId:string;pageInstance?:number;focused:boolean}|{kind:'control';componentId:string;pageInstance?:number;listItemId?:string;value:VariableValue;optionsKey?:string;optionIndex?:number}|{kind:'advance';seconds:number}|{kind:'key';key:string}|{kind:'parameter';id:string;value:VariableValue}|({kind:'gallery';componentId:string}&GalleryPreviewAction)
 | { kind: 'confirmBackdrop'; requestId: number } | { kind: 'saveSample'; pageInstance: number; action: 'overwriteSave' | 'loadSave' | 'deleteSave' }
 | { kind: 'galleryData'; ids?: string[] } | { kind: 'repeatGalleryDetail'; rowId: string; pageInstance: number; generation: number; action: GalleryPreviewDetailAction }
 | { kind: 'stageClick'; objectId: string } | { kind: 'storyAdvance'; pageInstance: number } | UiPreviewAudioInput;

export const uiPreviewImageReportLimit = 8192;
const isMediaReport = (event: UiPreviewEvent) => ['image', 'video', 'spine', 'audioReport'].includes(event.kind);
export const uiPreviewInputCount = (events: readonly UiPreviewEvent[]) => events.filter(event => !isMediaReport(event)).length;
/**
 * Timed preview replays its events against the current project. An edit only needs to restart
 * the timer when it changes what that replay shows now; imported files, folder moves and other
 * asset-library bookkeeping leave the result as it was.
 */
export function sameUiPreviewResult(before: ReturnType<typeof previewUiLogic>, after: ReturnType<typeof previewUiLogic>): boolean {
  const plain = (_key: string, value: unknown) => value instanceof Map ? [...value] : value instanceof Set ? [...value] : value;
  try { return JSON.stringify(before, plain) === JSON.stringify(after, plain); }
  catch { return false; }
}
/** Decoder feedback has its own bounded budget, not the 256 user-input slots. */
export function appendUiPreviewEvent(events: UiPreviewEvent[], event: UiPreviewEvent): UiPreviewEvent[] {
  const previous = events.at(-1);
  if (event.kind === 'audioReport') {
    if (events.some(previous => previous.kind === 'audioReport' && previous.sourceId === event.sourceId && previous.owner === event.owner && previous.revision === event.revision && previous.status === event.status)) return events;
    return events.length - uiPreviewInputCount(events) >= uiPreviewImageReportLimit ? events : [...events, event];
  }
  if (event.kind === 'scroll' && previous?.kind === 'scroll' && previous.componentId === event.componentId && previous.pageInstance === event.pageInstance && Math.sign(previous.dx) === Math.sign(event.dx) && Math.sign(previous.dy) === Math.sign(event.dy)) return [...events.slice(0, -1), { ...event, dx: previous.dx + event.dx, dy: previous.dy + event.dy }];
  if (event.kind === 'video' || event.kind === 'spine') {
    if (event.status === 'progress' && previous?.kind === event.kind && previous.status === 'progress' && previous.componentId === event.componentId && previous.pageInstance === event.pageInstance && previous.assetId === event.assetId && previous.sourceSequence === event.sourceSequence && previous.sequence === event.sequence && previous.sample < event.sample) return [...events.slice(0, -1), event];
    if (events.some(previous => previous.kind === event.kind && previous.componentId === event.componentId && previous.pageInstance === event.pageInstance && previous.assetId === event.assetId && previous.sourceSequence === event.sourceSequence && previous.sequence === event.sequence && previous.sample === event.sample)) return events;
    return events.length - uiPreviewInputCount(events) > uiPreviewImageReportLimit ? events : [...events, event];
  }
  if (event.kind !== 'image') return uiPreviewInputCount(events) >= 256 ? events : [...events, event];
  if (events.some(previous => previous.kind === 'image' && previous.componentId === event.componentId && previous.pageInstance === event.pageInstance && previous.sequence === event.sequence && previous.assetId === event.assetId)) return events;
  return events.length - uiPreviewInputCount(events) > uiPreviewImageReportLimit ? events : [...events, event];
}

export function uiPreviewShortcutKey(shortcut:string|undefined):string|undefined {
 return uiShortcutKey(shortcut);
}
export function uiPreviewKeys(project:Project,pageId:string,components?:UiComponent[]):string[] {
 const pageComponents=components??resolveUiControllerPage(project,uiPageComponents(project,pageId)).components;
 return [...new Set([...projectGraphs(project).flatMap(graph=>graph.nodes.filter(node=>node.type==='eventKey'&&uiGraphOnPage(project,graph,pageId)&&node.properties.pageId===pageId&&uiEventInActiveInstance(project,node)).map(node=>String(node.properties.key??'K_SPACE'))),...pageComponents.map(c=>uiPreviewShortcutKey(uiButtonShortcut(c))).filter((key):key is string=>!!key)])].filter(key=>Object.hasOwn(blueprintKeyNames,key));
}
export function uiPreviewKeyboardKey(key:string):string|undefined {
 return uiShortcutKey(key);
}

interface PreviewTimer { graphId: string; nodeId: string; interval: number; start: number; next: number; count: number; repeat: boolean }
interface PreviewRepeatState { page: UiRepeatPage; manualPage: number; generation: number }
interface PreviewLifecycle { phase: UiPageLifecyclePhase; page: PreviewPage; completion?: UiPageCompletion; inputs: Record<string, PageValue>; requestId?: number }
type Runner = ReturnType<typeof previewActionRunner> & {
 label: string; eventKey?: string; buttonId?: string; componentInstance?: string; owner?: PreviewPage; lifecycle?: PreviewLifecycle;
 plan?: PreviewClickPlanState; planCalls?: readonly string[]; originButtonId?: string;
 componentContext?: PreviewComponentContext;
 componentCallInputs?: { graphId: string; inputs: Record<string, ComponentValue> };
 cancelled?: boolean; executing?: boolean; traceWaiting?: boolean; taskHandle?: string; lease?: () => boolean;
 done: () => void; onStopped?: () => void; deferred?: (() => void)[];
};
interface PreviewComponentContext { lease: ComponentRuntimeLease; graphId: string; inputs: Record<string, ComponentValue>; payload: Record<string, ComponentValue> }
interface PreviewClickReservation { alive: () => boolean; release: () => void }
interface PreviewPreset {
 preset: UiAnimationPreset; start: number; duration: number; runner: Runner;
 closeRequest?: { page: PreviewPage; id: number };
 sampled?: { position: number; values: ReturnType<typeof sampleUiAnimationPreset> };
}
interface PreviewPage {
 managed: ManagedListIndex; listViews: Record<string, ManagedListView>;
 systemRole?: BuiltinUiPage;
 dataDialog?: boolean;
 dialogueAdvanceNotice?: string;
 inputs: Record<string, PageValue>; outputs: Record<string, PageValue>; interfaceProblem?: string;
 created: boolean; createdReady: boolean; focused: boolean; closing?: boolean; componentClosing?: boolean; requestSerial: number; closeRequest?: { id: number; prevented: boolean; preset?: boolean };
 controls: Map<string, boolean>;
 cooldowns: Map<string, number>;
 variables: Record<string, VariableValue>;
 id: string; components: UiComponent[]; modal: boolean; mode: 'root' | 'waiting' | 'shown' | 'confirm' | 'menu' | 'persistent'; instance: number; message?: string; nativeConfirm?: boolean; saveMode?: 'save' | 'load'; pausedAt?: number;
 /** The page this one was navigated from, used by Escape/right-click to step back. */
 enteredFrom?: string;
 interfaceCall?: boolean;
 musicPages: Record<string,number>; voice: Record<string,VoiceCollectionView>; timers: PreviewTimer[]; gallery: GalleryPreviewState; resume?: (result: PreviewUiResult) => void;
 repeatLists: Map<string, PreviewRepeatState>; repeatNotice?: string; repeatGalleryGeneration?: number;
 parent?: PreviewPage; waitingCallback?: Runner; callerAlive?: () => boolean;
 opening: ResolvedUiPageOpening; autoCloseAt?: number; presets: Map<string, PreviewPreset>;
 backdrop?: Pick<ReturnType<typeof previewConfirmationParts>, 'windowId' | 'backdropAction'>;
 nativeLayout?: NativePreferenceLayout;
 projection: ReturnType<typeof resolveUiControllerPage>;
 openedAt: number; canCancel?: boolean; confirmation?: ReturnType<typeof previewConfirmationParts>; exit?: { at: number; progress: number; finish: () => void };
}

interface UiPropertyBatchMediaPage {
 readonly components: readonly UiComponent[]; readonly instance: number; readonly displayed: boolean; readonly saveMode?: 'save' | 'load';
}
type PendingPropertyValues = Readonly<Record<string, VariableValue>>;
type PendingProperties = { id: string; values: PendingPropertyValues } | ReadonlyMap<string, PendingPropertyValues>;
const emptyPendingPropertyTargets: ReadonlyMap<string, PendingPropertyValues> = new Map();
const pendingPropertyTargets = (target?: PendingProperties): ReadonlyMap<string, PendingPropertyValues> => !target ? emptyPendingPropertyTargets : 'id' in target ? new Map([[target.id, target.values]]) : target;
export interface UiPropertyBatchMediaSnapshot {
 read: (id: string, property: string) => VariableValue | undefined;
 geometry: ReadonlyMap<string, UiLayoutGeometry>;
 pageGeometry?: ReadonlyMap<number, ReadonlyMap<string, UiLayoutGeometry>>;
 shown: (component: UiComponent, page: UiPropertyBatchMediaPage) => boolean;
 imageState: (component: UiComponent, page: UiPropertyBatchMediaPage) => UiButtonState;
}
const batchMediaProperties = Object.fromEntries(['image', 'video', 'spine'].map(kind => [kind,
 (Object.keys(uiProperties) as UiProperty[]).filter(property => property.startsWith(kind) && uiProperties[property].writable),
])) as Record<'image' | 'video' | 'spine', UiProperty[]>;
const batchMediaGeometryFields = ['width', 'height', 'matrix', 'renderMatrix', 'localRenderMatrix', 'clipPolygons', 'visiblePolygon', 'clippedOut', 'visible'] as const;
/** Only requests whose effective settings or presentation are affected by this
 * batch are inspected. An unrelated stale, invalid or pending record must not
 * veto an ordinary property write or be adopted by its commit. */
export function prepareUiPropertyBatchMedia(project: Project, pages: readonly UiPropertyBatchMediaPage[], target: PendingProperties,
 before: UiPropertyBatchMediaSnapshot, after: UiPropertyBatchMediaSnapshot,
 requests: { images: ReadonlyMap<string, UiImageRequest>; videos: ReadonlyMap<string, UiVideoRequest>; spines: ReadonlyMap<string, UiSpineRequest> }) {
 const images = new Map<string, UiImageRequest>(), videos = new Map<string, UiVideoRequest>(), spines = new Map<string, UiSpineRequest>(), targets = pendingPropertyTargets(target);
 for (const page of pages) for (const component of page.components) {
  const kind = component.kind; if (kind !== 'image' && kind !== 'video' && kind !== 'spine') continue;
  const id = component.id, previousGeometry = (before.pageGeometry?.get(page.instance) ?? before.geometry).get(id), geometry = (after.pageGeometry?.get(page.instance) ?? after.geometry).get(id);
  const wasShown = before.shown(component, page), shown = after.shown(component, page);
  const suspended = !page.displayed || !shown || !!geometry?.clippedOut;
  const values = targets.get(id);
  const explicit = !!values && batchMediaProperties[kind].some(property => Object.hasOwn(values, property));
  const changed = batchMediaProperties[kind].some(property => !Object.is(before.read(id, property), after.read(id, property)))
   || wasShown !== shown || batchMediaGeometryFields.some(field => JSON.stringify(previousGeometry?.[field]) !== JSON.stringify(geometry?.[field]));
  if (kind === 'image') {
   const base = String(after.read(id, 'image') ?? ''), previousBase = String(before.read(id, 'image') ?? '');
   const asset = uiImageAsset({ ...component, assetId: base }, after.imageState(component, page));
   const previousAsset = uiImageAsset({ ...component, assetId: previousBase }, before.imageState(component, page));
   if (explicit || changed || asset !== previousAsset) images.set(id, uiImageRequest(requests.images.get(id), asset, page.instance, base));
  } else if (explicit || changed) {
   if (kind === 'video') {
    const request = uiVideoRequest(requests.videos.get(id), String(after.read(id, 'video') ?? ''), after.read(id, 'videoLoop') !== false, page.instance);
    videos.set(id, suspendUiVideo(request, suspended));
   } else {
    const speed = after.read(id, 'spineSpeed'), problem = uiSpineSpeedProblem(speed); if (problem) throw new Error(problem);
    const asset = project.assets.find(item => item.id === after.read(id, 'spineAsset') && item.kind === 'spine');
    const settings = { ...component.spine, animation: asset?.id === component.assetId ? component.spine?.animation : undefined,
     skin: String(after.read(id, 'spineSkin') ?? ''), loop: after.read(id, 'spineLoop') !== false, speed: speed as number };
    const request = uiSpineRequest(requests.spines.get(id), asset, settings, page.instance);
    spines.set(id, suspendUiSpine(request, suspended));
   }
  }
 }
 return { images, videos, spines };
}

/** Replay local authoring input, retaining interpreter continuations across custom pages. */
export function previewUiLogic(project: Project, initialComponents: UiComponent[], initialPageId: string, values: Record<string, VariableValue> = {}, events: UiPreviewEvent[] = [], options: { host?: 'title' | 'story'; minigameId?: string; getStoryStage?: (project: Project) => ReturnType<typeof uiStageStorySample>; pageInputs?: Record<string, PageValue>; confirmationCanCancel?: boolean; trace?: boolean | { limit?: number }; timed?: boolean; galleryUnlocks?: readonly string[]; voiceUnlocks?: readonly string[]; voiceFavorites?: readonly string[] } = {}) {
 const authoredProject = project;
 project = projectUiControllersForPlayback(project);
 let activeRunner:Runner|undefined;
 type Animation = {id:string;property:string;from:number;to:number;start:number;duration:number;easing:UiAnimationEasing;track?:UiAnimationTrack;clip?:string;playback?:UiAnimationPlayback;done?:()=>void;owner?:PreviewPage;taskHandle?:string;parameterId?:string;sourceRunner?:Runner};
 const animations=new Map<string,Animation>();
 const buttonStates=new Map<string,{page:PreviewPage;hover:boolean;held:boolean}>();
 let inputFocus: { page: PreviewPage; componentId: string } | undefined;
 let pendingInputFocus: { page: PreviewPage; componentId: string; focused: boolean } | undefined;
 let inputFocusCommand: UiPreviewFocusCommand | undefined, inputFocusSequence = 0;
 const clickFeedback: UiPreviewClickFeedback[] = [];
 const animationKey=(id:string,property:string)=>JSON.stringify([id,property]);
 const stageEvents:UiStageEvent[]=[];
 const stageOwners=new Map<UiStageEvent,PreviewPage>();
 const stageLeases=new Map<UiStageEvent,()=>boolean>();
 const audioSources = createAudioSourcePlayback();
 const timedWaits = new Map<Runner, { until: number; preset?: PreviewPreset }>();
 const context = previewActionContext(project), overrides = new Map<string, Record<string, VariableValue>>();
 context.executionAlive = () => !activeRunner?.cancelled;
 let choiceNodeId: string | undefined, choiceGeneration = 0;
 let choiceSelection: { key: string; text: string; targetId?: string } | undefined;
 let galleryUnlocks = options.galleryUnlocks;
 const optionOverrides = new Map<string, UiControlOption[]>();
 const imageRequests = new Map<string, UiImageRequest>();
 const videoRequests = new Map<string, UiVideoRequest>();
 const spineRequests = new Map<string, UiSpineRequest>();
 const spineProblems = new Map<string, string>();
  context.yieldStageActions=true;
 for (const variable of project.variables) if (typeof values[variable.id] === variableValueType(variable)) context.variables[variable.id] = values[variable.id];
 const preferenceDefaults = Object.fromEntries(playerPreferenceKeys.map(key=>[key,preferenceInfo(project,key).initial]));
 context.preferences = { ...preferenceDefaults }; context.characterVolumes = {};
 let runtimeActivity: ((objectId: string) => boolean) | undefined;
 const gameSettings = gameRuntimePreviewSettings(project, object => runtimeActivity?.(object.id));
 const applySettingEffects = (changes: { key: PlayerPreference; character: string; value: VariableValue }[]) => {
  for (const { key, character, value } of changes) {
   if (key === 'characterVolume') context.characterVolumes![character] = Number(value); else context.preferences![key] = value;
  }
 };
 const commitParameters = (pending: Record<string, VariableValue>) => {
  Object.assign(context.variables, pending);
  applySettingEffects(gameSettings.changes(pending));
 };
 applySettingEffects(gameSettings.initial(context.variables));
 let muted = false, transitions = true;
 const stageGame = options.minigameId ? project.minigames.find(game => game.id === options.minigameId && game.uiPageId === initialPageId && game.mode === 'blueprint' && game.stageObjects !== undefined) : undefined;
 let host = stageGame ? 'story' : options.host ?? (['ui:say', 'ui:choice'].includes(initialPageId) ? 'story' : 'title');
 let storyData = uiPreviewStorySample(project);
 Object.assign(context.variables, uiPreviewGameValues(project, host === 'story' ? storyData : {}));
 let returnPageId = host === 'story' ? ['ui:say', 'ui:choice'].includes(initialPageId) ? initialPageId : 'ui:say' : 'ui:main';
 const theme = effectiveUiTheme(project.ui); let serial = 0;
 let elapsed = 0, fired = 0, exhausted = false, invocations = 0, runDepth = 0, flushing = false;
 let stageReference = stageGame ? (options.getStoryStage ?? uiStageStorySample)(authoredProject) : undefined;
 let storyPlaying = false;
 let storyTransition: { before: ReturnType<typeof uiStageStorySample>; at: number; duration: number; type: string } | undefined;
 const stageSample = () => uiStagePlan(stageEvents, elapsed, stageReference).sample.state;
 const stageObjects = stageGame ? createStageObjectPreview(project, stageGame, stageSample, () => elapsed) : undefined;
 let stageFinished: 'success' | 'failure' | 'cancelled' | undefined;
 const minigameValues: Record<string, VariableValue> = {};
 let stopReason: string | undefined;
 let trigger = '页面显示', triggerComponent: string | undefined;
 const trace = options.trace ? new BlueprintTraceRecorder({ limit: typeof options.trace === 'object' ? options.trace.limit : undefined, time: () => elapsed }) : undefined;
 context.trace = trace;
 context.time = () => elapsed;
 const incomplete = (reason: string, location: Partial<BlueprintTraceData> = {}) => {
  context.incomplete = true;
  const data: BlueprintTraceData = { kind: 'stop', reason, ...location };
  if (activeRunner) activeRunner.observe(data); else trace?.record([], data);
 };
 const exhaust = (reason: string, location: Partial<BlueprintTraceData> = {}) => {
  exhausted = true; stopReason ??= reason;
  incomplete(reason + ' 本次预演已停止，活动任务与等待仍未完成；这不是任务完成、失败或取消的结果。', location);
 };
 const stopRunner = (runner: Runner, reason: string) => { context.incomplete = true; runner.fail(reason); runner.cancel(reason); runner.iterator.return(); const stopped = runner.onStopped; runner.onStopped = undefined; stopped?.(); };
 let voice:VoicePreviewState={favorites:[...(options.voiceFavorites??[])],serial:0}, voiceUnlocks=options.voiceUnlocks;
 const voiceEntries=storyVoiceEntries(project);
 type MediaOwner = {instance:number;pageId:string;lease?:()=>boolean;listId?:string;loop?:boolean;voiceCharacter?:string;hold?:ReturnType<ReturnType<typeof createAudioSourcePlayback>['holdBackground']>};
 let historySource:HistoryPreviewSource={}, voiceOwner:MediaOwner|undefined;
 const musicEntries=musicRoomEntries(project);
 let music:MusicPreviewState={serial:0,loop:true,shuffle:false}, musicUnlocks:string[]|undefined, musicOwner:MediaOwner|undefined;
 const unlockedMusic=()=>musicEntries.filter(a=>!musicUnlocks||musicUnlocks.includes(a.id)).map(a=>a.id);
 const resumes: (() => void)[] = [];
 let syncPageFocus = () => {};
 const running = new Set<string>();
 const runners = new Set<Runner>();
 const planRunners = new Set<Runner>();
 const interactionCallers = new Set<Runner>();
 const clickReservations = new Map<string, PreviewClickReservation>();
 let planSerial = 0;
 type TaskRecord = BlueprintTaskCompletion & { handle: string; serial: number; completedOrder?: number; submission?: PreviewTaskSubmission; due?: number; owner?: PreviewPage; runner?: Runner; originButtonId?: string; planCalls?: readonly string[]; componentInstance?: string; componentContext?: PreviewComponentContext; componentCallInputs?: Record<string, ComponentValue>; componentOutputs?: Record<string, ComponentValue>; lease?: () => boolean };
 let componentRuntime = createComponentRuntimeSnapshot();
 let directComponent: { context: PreviewComponentContext; owner: PreviewPage } | undefined;
 let pendingComponentTaskInputs: Record<string, ComponentValue> | undefined;
 const tasks = new Map<string, TaskRecord>(), taskWaits = new Map<Runner, { handle: string; graphId?: string }>(), taskReady = new Set<Runner>();
 let taskSerial = 0, taskFinishedSerial = 0, callSerial = 0, nextTaskPump = 0;
 const finishTask = (handle: string, status: 'completed' | 'cancelled' | 'failed', reason: string, outputs: Record<string, PageValue> = {}) => {
  const task = tasks.get(handle); if (!task || blueprintTaskFinished(task.status)) return false;
  const runner = task.runner;
  tasks.set(handle, { handle, serial: task.serial, completedOrder: ++taskFinishedSerial, graphId: task.graphId, status, reason, outputs: status === 'completed' ? { ...outputs } : {}, componentOutputs: status === 'completed' ? task.componentOutputs : undefined });
  if (runner) { taskReady.delete(runner); taskWaits.delete(runner); if (status !== 'completed') cancelRunner(runner); }
  for (const animation of [...animations.values()]) if (animation.taskHandle === handle) { if (status === 'completed') delete animation.taskHandle; else stopAnimation(animation.id, animation.property, false); }
  for (const [waiter, request] of [...taskWaits]) if (request.handle === handle) { taskWaits.delete(waiter); resumes.push(() => drive(waiter)); }
  const completed = [...tasks.values()].filter(item => blueprintTaskFinished(item.status)).sort((a,b) => (a.completedOrder ?? a.serial) - (b.completedOrder ?? b.serial));
  for (const item of completed.slice(0, Math.max(0, completed.length - blueprintTaskResultLimit))) tasks.delete(item.handle);
  return true;
 };
 const pageResults: (PreviewInteractionCompletion & { pageId: string; instance: number })[] = [];
 const foreignCustomIds = initialPageId.startsWith('ui:') ? new Set<string>() : new Set(project.ui.customPages.filter(page => page.id !== initialPageId).flatMap(page => page.components.map(component => component.id)));
 const initialSource = initialComponents.filter(component => initialPageId.startsWith('ui:') ? 'ui:' + component.page === initialPageId : component.page === 'custom' && !foreignCustomIds.has(component.id));
 const projections = new Map<string, ReturnType<typeof resolveUiControllerPage>>();
 const pageProjection = (id: string) => {
  let projection = projections.get(id);
  if (!projection) {
   const authored = id === initialPageId ? initialSource : uiPageComponents(authoredProject, id);
   const resolved = resolveUiControllerPage(authoredProject, authored, id);
   projection = resolved;
   projections.set(id, projection);
  }
  return projection;
 };
 const projectedInitial = projectUiObjectComponents(pageProjection(initialPageId).components);
 const all = [...new Map([...projectUiObjectComponents(declaredUiComponents(project)), ...projectedInitial].map(component => [component.id, component])).values()], nativeIds = new Set<string>();
 const authoredIds = new Set(all.map(component => component.id));
 const componentById = new Map(all.map(component => [component.id, component])), propertyDefaults = uiPropertyDefaults(project, all);
 let stateSources = uiObjectStateSources(all);
 const controlDefinitions = new Map(all.map(component => [component.id, uiControlDefinition(project, component)]));
 // Image/video components bound to a parameter follow it, as in the game.
 const assetBindings = new Map(all.flatMap(component => { const variable = uiAssetBinding(project, component); return variable ? [[component.id, variable] as const] : []; }));
 const propertyFallbacks = new Map(all.map(component => [component.id, Object.fromEntries((Object.keys(uiProperties) as UiProperty[]).map(property => [property, uiPropertyFallbacks(component, property)]))]));
 const makePage = (address: string, mode: PreviewPage['mode'], supplied?: Record<string, PageValue>, overrides?: UiPageOpening, dataDialog = false, alreadyResolved = false): PreviewPage => {
  const systemRole = address.startsWith('ui:') ? address.slice(3) as BuiltinUiPage : undefined;
  const id = systemRole && !alreadyResolved ? systemPageTarget(project, systemRole) : address;
  let inputs: Record<string, PageValue> = {}, interfaceProblem: string | undefined;
  try { inputs = uiPageInputValues(project, id, supplied, !!systemRole, dataDialog ? 'data' : mode === 'confirm' || systemRole === 'messageBox'); }
  catch (error) { interfaceProblem = error instanceof Error ? error.message : String(error); incomplete(interfaceProblem, { pageId: id }); }
  const projection = pageProjection(id), components = id.startsWith('ui:') && theme.disabledPages?.includes(id.slice(3) as UiComponent['page']) ? [] : projection.components;
  const builtin = id.slice(3) as UiComponent['page'], pageTheme = uiPageTheme(project, id), nativeComponents: UiComponent[] = id === 'ui:main' ? nativeMainButtons(project, components) : [];
  const occupied = new Set([...authoredIds, ...nativeComponents.map(component => component.id)]);
  const addNative = (key: string, component: Omit<UiComponent, 'id' | 'page'>) => {
   let nativeId = `__preview_native_${builtin}_${key}`; while (occupied.has(nativeId)) nativeId += '_';
   occupied.add(nativeId); nativeComponents.push({ ...component, id: nativeId, page: builtin });
  };
  if (id === 'ui:main' && pageTheme.pages?.main?.layout !== 'custom' && !components.some(component => component.binding === 'title' || uiValueStackUsesContent(component.propertyControls?.text?.stack, 'title'))) {
   addNative('title', { kind: 'text', binding: 'title', text: '', x: .04, y: .085, width: .92, height: .14, style: { fontSize: Math.min(48, Math.max(28, pageTheme.fontSize + 8)) } });
  }
  if (id === 'ui:say' && pageTheme.pages?.say?.layout !== 'custom') {
   const { width, height } = project, layout = dialogueLayout(width, height, pageTheme);
   let top = layout.top + layout.paddingTop;
   const hasSpeaker = components.some(component => component.binding === 'speaker'), hasDialogue = components.some(component => component.binding === 'dialogue');
   if (!hasSpeaker || !hasDialogue) addNative('window', { kind: 'image', text: '', x: 0, y: layout.top / height, width: 1, height: layout.dialogueHeight / height, style: { background: pageTheme.background, opacity: pageTheme.dialogueOpacity, playerOpacity: true } });
   if (!hasSpeaker && storyData.speaker && host === 'story') {
    addNative('speaker', { kind: 'text', binding: 'speaker', text: '', x: layout.margin / width, y: top / height, width: layout.contentWidth / width, height: (layout.speakerSize + layout.spacing) / height, style: { fontSize: layout.speakerSize, textColor: pageTheme.accent } });
    top += layout.speakerSize + layout.spacing;
   }
   if (!hasDialogue) addNative('dialogue', { kind: 'text', binding: 'dialogue', text: '', x: layout.margin / width, y: top / height, width: layout.contentWidth / width, height: Math.max(1, layout.top + layout.dialogueHeight - top) / height, style: { fontSize: pageTheme.fontSize } });
  }
  if (id === 'ui:choice' && !components.some(component => component.kind === 'choiceList' || component.repeat?.source === 'choices')) {
   const width = Math.min(760, dialogueLayout(project.width, project.height, pageTheme).contentWidth) / project.width;
   addNative('list', { kind: 'choiceList', text: '', x: (1 - width) / 2, y: .28, width, height: .5, style: { align: 'center', fontSize: pageTheme.fontSize } });
  }
  const nativeLayout = nativePreferencePreview(project,id,components) ?? nativeMusicPreview(project,id,components) ?? nativeHistoryPreview(project,id,components)
    ?? (id === 'ui:main' || nativeComponents.length ? { kind: 'shortcut' as const, components: nativeComponents, bodyIds: [], top: 0, height: 0, contentHeight: 0 } : undefined);
  const layoutComponents = projectUiObjectComponents([...(nativeLayout?.components ?? []), ...components]), layoutDefaults = uiPropertyDefaults(project, layoutComponents);
  for (const component of nativeLayout?.components ?? []) {
   nativeIds.add(component.id);
   if (!componentById.has(component.id)) {
    all.push(component); componentById.set(component.id, component); controlDefinitions.set(component.id, uiControlDefinition(project, component)); propertyDefaults[component.id] = layoutDefaults[component.id];
    propertyFallbacks.set(component.id, Object.fromEntries((Object.keys(uiProperties) as UiProperty[]).map(property => [property, uiPropertyFallbacks(component, property)])));
   }
  }
  if (nativeLayout) for (const component of layoutComponents) if (propertyDefaults[component.id] && Object.hasOwn(layoutDefaults[component.id] ?? {}, 'layer')) propertyDefaults[component.id].layer = layoutDefaults[component.id].layer;
  const confirmation = mode === 'confirm' || systemRole === 'messageBox' || mode === 'root' && options.confirmationCanCancel !== undefined && isConfirmationPage(project, id);
  const canCancel = mode !== 'root' || options.confirmationCanCancel !== false;
  const opening = resolveUiPageOpening(project, id, confirmation ? { presentation: 'overlay', wait: true, input: 'block', lifetime: 'owner', autoClose: 0 } : overrides);
  const cancellation = confirmation || opening.presentation === 'overlay' ? resolveUiPageCancellation(project.ui, id, { confirmation, opening }) : { escape: opening.closeOnEscape, backdrop: false };
  opening.closeOnEscape = canCancel && cancellation.escape;
  const backdrop = canCancel && cancellation.backdrop && opening.presentation === 'overlay' && opening.input === 'block';
  const settings = id === defaultConfirmationPageId ? theme.pages?.messageBox : project.ui.customPages.find(custom => custom.id === id);
  const parts = confirmation || backdrop ? previewConfirmationParts(project, components, id, settings?.dialogMotion) : undefined;
  const messageId = confirmationMessageInputId(project, id);
  return { id, managed: managedListIndex(authoredProject, id === initialPageId ? initialSource : uiPageComponents(authoredProject, id)), listViews: {}, inputs, outputs: uiPageOutputDefaults(project, id), interfaceProblem, created: false, createdReady: false, focused: false, requestSerial: 0, controls: new Map(), cooldowns: new Map(), presets: new Map(), backdrop: backdrop ? parts : undefined, variables: Object.fromEntries((project.ui.pageVariables?.[id] ?? []).map(variable => [variable.id, variable.initial])), instance: ++serial, openedAt: elapsed, components: layoutComponents, nativeLayout, projection, mode, opening, modal: opening.input === 'block', musicPages: {}, voice: {}, timers: [], gallery: { pages: {} }, repeatLists: new Map(), ...(dataDialog ? { dataDialog } : {}), ...(confirmation ? { canCancel, confirmation: parts, message: !messageId || dataDialog && !Object.hasOwn(inputs, messageId) ? undefined : String(inputs[messageId] ?? ''), nativeConfirm: id === defaultConfirmationPageId && (theme.disabledPages?.includes('messageBox') || theme.pages?.messageBox?.layout !== 'custom') } : {}) };
 };
 const hostPage = (page: PreviewPage, role: BuiltinUiPage) => page.systemRole === role || page.id === 'ui:' + role;
 const persistentPage = gameRuntimeVisualPage(project);
 const persistentOpening: UiPageOpening = { presentation: 'overlay', input: 'controls', wait: false, lifetime: 'game', closeOnEscape: false, autoClose: 0 };
 const disabledPersistentRoots = disabledGameRuntimeVisualRoots(project);
 let root = makePage(initialPageId, 'root', options.pageInputs, initialPageId === persistentPage?.id ? persistentOpening : undefined);
 const gameDispatch = gameRuntimeBehaviorDispatch(project);
 for (const problem of gameDispatch.problems) incomplete(problem.message, { graphId: problem.graphId, componentId: problem.componentId });
 const gameHost: PreviewPage | undefined = gameDispatch.entries.size ? { ...root, id: '@game_runtime', instance: 0, components: [], inputs: {}, outputs: {}, variables: {} } : undefined;
 const gameCanvas = persistentPage && persistentPage.id !== initialPageId ? makePage(persistentPage.id, 'persistent', undefined, persistentOpening) : undefined;
 const gameCanvasIds = new Set(persistentPage?.components.map(component => component.id));
 const storyParameters = new Map(project.variables.map(variable => [variable.id, variable]));
 let gameRunning = !!gameHost || !!gameCanvas;
 if (initialPageId.startsWith('ui:')) root.systemRole = initialPageId.slice(3) as BuiltinUiPage;
 const stagePage = stageGame ? root : undefined;
 const componentContextFor = (page: PreviewPage) => ({ role: page.systemRole ?? (page.id.startsWith('ui:') ? page.id.slice(3) : undefined), saveMode: page.saveMode, minigame: page === stagePage });
 root.saveMode = initialPageId === 'ui:save' ? 'load' : undefined;
 let rootOpen = true;
 let storyHidden = new Set<PreviewPage>();
 let storyBeat: { runner: Runner; page: PreviewPage; beat: UiStoryBeat } | undefined;
 const openPages: PreviewPage[] = [];
 const pageInstances = () => [root, ...openPages, ...(gameCanvas ? [gameCanvas] : [])];
 const presetPages = new Set<PreviewPage>();
 let presetClosePlan: ReturnType<typeof uiAnimationPresetClosePlan> | undefined;
 const presetClosePages = new Map<string, { locks: boolean; problem?: string }>();
 const layers = () => {
  const visible = storyHidden.size ? openPages.filter(page => !storyHidden.has(page)) : openPages;
  const menu = [...visible].reverse().find(p => p.mode === 'menu');
  const pages = menu ? visible.slice(visible.indexOf(menu) + 1) : visible;
  return [ ...(menu ? [menu] : rootOpen && !storyHidden.has(root) ? [root] : []), ...pages.filter(p => p.mode !== 'confirm'), ...(gameRunning && gameCanvas ? [gameCanvas] : []), ...pages.filter(p=>p.mode==='confirm') ];
 };
 const syncTimers = () => {
  const displayed = layers();
  const owner=musicOwner;
  if(owner&&!displayed.some(page=>page.instance===owner.instance&&page.id===owner.pageId)){owner.hold?.release(elapsed);music={...music,playback:undefined};musicOwner=undefined;}
  const voicePage=voiceOwner;
  if(voicePage&&!displayed.some(page=>page.instance===voicePage.instance&&page.id===voicePage.pageId)){voice={...voice,playback:undefined};voiceOwner=undefined;}
  for (const page of pageInstances()) {
   if (!displayed.includes(page)) { page.pausedAt ??= elapsed; }
   else if (page.pausedAt !== undefined) { const delta = elapsed - page.pausedAt; for (const timer of page.timers) { timer.start += delta; timer.next += delta; } if (page.autoCloseAt !== undefined) page.autoCloseAt += delta; delete page.pausedAt; }
  }
  pruneClickPlans(); syncPageFocus();
 };
 const pageIsOpen = (page: PreviewPage) => gameRunning && (page === gameHost || page === gameCanvas) || rootOpen && page === root || openPages.includes(page);
 const componentOwner = (pageId: string, token: string | number) => gameRunning && gameHost && pageId === gameHost.id && token === gameHost.instance ? gameHost : pageInstances().find(page => page.id === pageId && page.instance === token && pageIsOpen(page));
 context.componentOperationAllowed = nodeType => {
  const owner = directComponent?.owner ?? activeRunner?.owner;
  if (owner && owner === gameHost && !gameRuntimeOperations.includes(nodeType)) return false;
  return !(directComponent?.context ?? activeRunner?.componentContext) || !owner?.componentClosing || !(componentClosingOperations as readonly string[]).includes(nodeType);
 };
 context.componentTargetAllowed = (id, access = 'write') => {
  if (!directComponent && !activeRunner?.componentInstance) return true;
  const page = directComponent?.owner ?? activeRunner?.owner, target = page?.components.find(component => component.id === id);
  const component = directComponent?.context ?? activeRunner?.componentContext, graph = component && projectGraphs(project).find(graph => graph.id === component.graphId);
  return !!page && pageIsOpen(page) && !!target && !uiRepeatRow(page.components, target) && (!component || componentRuntimeLeaseAlive(componentRuntime, component.lease) && !!graph && componentObjectCapability(graph, component.inputs, id, access));
 };
 const currentComponent = () => {
  const component = directComponent?.context ?? activeRunner?.componentContext;
  return component && componentRuntimeLeaseAlive(componentRuntime, component.lease) ? component : undefined;
 };
 context.componentEntryAllowed = graphId => currentComponent()?.graphId === graphId;
 context.componentRuntime = {
  callBlueprint: (id, args, transaction) => evaluateComponentBlueprintTransaction(project, id, args, transaction),
  functionAllowed: id => {
   const target = projectGraphs(project).find(graph => graph.id === id);
   if (componentDefinitionV2(target)) return false;
   const component = currentComponent(), graph = component && projectGraphs(project).find(graph => graph.id === component.graphId);
   return component ? !!target && target.kind === 'function' && !target.native && !!componentDefinitionV2(graph)?.capabilities?.functions?.includes(id) : !(directComponent?.context ?? activeRunner?.componentContext);
  },
  input: (graphId, name) => { const component = currentComponent(), call = activeRunner?.componentCallInputs; return call?.graphId === graphId ? call.inputs[name] : component?.graphId === graphId ? component.inputs[name] : undefined; },
  eventValue: name => currentComponent()?.payload[name],
  getState: name => {
   const component = currentComponent();
   const value = component && componentRuntime.instances[componentRuntimeKey(component.lease)]?.state[name];
   return value === undefined || value === null ? undefined : structuredClone(value) as ComponentValue;
  },
  setState: (name, value) => {
   const component = currentComponent(); if (!component) return false;
   const graph = projectGraphs(project).find(graph => graph.id === component.graphId);
   const field = graph && componentDefinitionV2(graph)?.state?.find(field => field.id === name);
   if (!field) return false;
   try {
    componentRuntime = setComponentRuntimeState(componentRuntime, component.lease, { [name]: value }, (_name, candidate) => !componentFieldValueProblem({ type: field.type, itemType: field.itemType }, candidate));
    return true;
   } catch { return false; }
  },
  sendMessage: (name, value) => {
   const component = currentComponent(), owner = directComponent?.owner ?? activeRunner?.owner;
   if ((directComponent?.context ?? activeRunner?.componentContext) && !component) return false;
   if (!owner || !pageIsOpen(owner)) return false;
   if (component) {
    const graph = projectGraphs(project).find(graph => graph.id === component.graphId), definition = componentDefinitionV2(graph);
    const declaration = definition?.messages?.find(message => message.name === name);
    if (!definition?.capabilities?.emits?.includes(name) || !declaration || componentMessageValueProblem(declaration, value)) return false;
   }
   try { componentRuntime = enqueueComponentRuntimeMessage(componentRuntime, owner.id, owner.instance, name, value ?? null, component?.lease); return true; }
   catch (error) { incomplete(error instanceof Error ? error.message : String(error)); return false; }
  },
  variableAllowed: (id, access) => {
   const component = currentComponent(); if (!component) return !(directComponent?.context ?? activeRunner?.componentContext);
   const graph = projectGraphs(project).find(graph => graph.id === component.graphId); if (!graph) return false;
   try { return Object.values(componentVariableCapabilities(project, graph, component.inputs)).some(declaration => declaration.id === id && (access === 'read' || declaration.access === 'readWrite')); } catch { return false; }
  },
  getVariable: fieldId => {
   const component = currentComponent(), graph = component && projectGraphs(project).find(graph => graph.id === component.graphId); if (!component || !graph) return;
   const variable = componentVariableCapabilities(project, graph, component.inputs)[fieldId];
   return variable && context.variables[variable.id];
  },
  setVariable: (fieldId, value) => {
   const component = currentComponent(), graph = component && projectGraphs(project).find(graph => graph.id === component.graphId); if (!component || !graph) return false;
   const variable = componentVariableCapabilities(project, graph, component.inputs)[fieldId];
   return !!variable && variable.access === 'readWrite' && validBlueprintStateValue(variable.type, value) && writeParameter(variable.id, value);
  },
  scriptHost: (graphId, inputs) => {
   const component = currentComponent(), graph = projectGraphs(project).find(graph => graph.id === graphId);
   if (!component || !graph || component.graphId !== graphId) return {};
   return { capabilities: componentScriptCapabilities(project, graph, inputs), get: (id, property) => context.componentTargetAllowed?.(id, 'read') ? get(id, property) : undefined, getVariable: id => context.variables[id], getState: id => componentRuntime.instances[componentRuntimeKey(component.lease)]?.state[id] as ScriptValue | undefined };
  },
  applyJournal: (graphId, inputs, journal) => {
   const component = currentComponent(), graph = projectGraphs(project).find(graph => graph.id === graphId);
   if (!component || !graph || component.graphId !== graphId) return false;
   const prepared = prepareComponentScriptJournal(project, graph, inputs, componentRuntime, component.lease, journal);
   return setPropertyGroups(prepared.groups, id => context.componentTargetAllowed?.(id, 'write') !== false, prepared.variables, () => { componentRuntime = prepared.snapshot; }, id => context.componentRuntime?.variableAllowed?.(id, 'write') !== false);
  },
  startTask: (submission, inputs) => { pendingComponentTaskInputs = inputs; try { return context.tasks?.start(submission); } finally { pendingComponentTaskInputs = undefined; } },
  taskOutputs: handle => tasks.get(handle)?.componentOutputs,
 };
 let readingPage: PreviewPage | undefined;
 const managedData = (page: PreviewPage | undefined, id: string) => {
  const part = page?.managed.parts.get(id), spec = part && page!.managed.specs.get(part.owner);
  if (!page || !part || !spec) return;
  const stored = page.listViews[part.owner] ?? initialManagedListView(), owner = spec.list.kind === 'voice' ? voiceOwner : musicOwner;
  const view = stored.playing && (owner?.instance !== page.instance || owner.listId !== part.owner || !(spec.list.kind === 'voice' ? voice.playback : music.playback)) ? { ...stored, playing: undefined } : stored;
  const keys = spec.list.kind === 'music' ? musicUnlocks : galleryUnlocks;
  const unlocks = keys && new Set(keys);
  return { part, spec, view, unlocks, value: managedListPresentation(spec, part, view, unlocks) };
 };
 const withPageReader = <Value>(page: PreviewPage | undefined, read: () => Value) => {
  const previous = readingPage; readingPage = page;
  try { return read(); } finally { readingPage = previous; }
 };
 let readingContentTooltip = false;
 const currentTooltip = () => {
  if (readingContentTooltip) return '';
  readingContentTooltip = true;
  try {
   for (const [id, state] of [...buttonStates].reverse()) {
    const component = state.page.components.find(item => item.id === id);
    if (!component || !state.hover || !pageIsOpen(state.page) || !interactivePages().includes(state.page) || detailPage()) continue;
    const tooltip = withPageReader(state.page, () => {
     if (!visible(component, state.page) || geometryFor(id)?.clippedOut || !enabled(component, state.page)) return '';
     return uiTooltip({ ...component, tooltip: String(get(id, 'tooltip') ?? ''), text: String(get(id, 'text') ?? component.text) });
    });
    if (tooltip) return tooltip;
   }
   return '';
  } finally { readingContentTooltip = false; }
 };
 const valueContext = (page?: PreviewPage, supplied?: UiValueSourceContext, stack?: UiValueStack): UiValueSourceContext => ({
  gameData: uiPreviewGameData(project, host === 'story' ? storyData : {}),
  page:page && pageIsOpen(page) ? { id:page.id, instance:page.instance, variables:page.variables, inputs:page.inputs, confirmation:!!page.confirmation && !page.dataDialog, dialog:!!page.dataDialog } : undefined,
  content: { tooltip: uiValueStackUsesContent(stack, 'tooltip') ? currentTooltip() : '', confirmation: page?.message },
  variables:context.variables, preferences:context.preferences, characterVolumes:context.characterVolumes, ...supplied,
 });
 context.gameData = key => uiPreviewGameData(project, host === 'story' ? storyData : {})[key];
 const statePage = (pageId: string) => {
  if (activeRunner?.lifecycle?.phase === 'closed' && activeRunner.lifecycle.page.id === pageId) return undefined;
  const owner = activeRunner?.owner;
  const page = readingPage?.id === pageId ? readingPage : owner?.id === pageId ? owner : pageInstances().reverse().find(page => page.id === pageId && pageIsOpen(page));
  return page && pageIsOpen(page) ? page : undefined;
 };
 context.pageInterface = {
  phase: () => activeRunner?.lifecycle?.phase,
  get: (pageId, direction, parameterId) => {
   const lifecycle = activeRunner?.lifecycle;
   if (lifecycle?.phase === 'closed' && lifecycle.page.id === pageId) return (direction === 'inputs' ? lifecycle.inputs : lifecycle.completion?.outputs ?? {})[parameterId];
   return statePage(pageId)?.[direction][parameterId];
  },
  setOutput: (pageId, parameterId, value) => {
   const page = statePage(pageId), parameter = uiPageInterface(project, pageId)?.outputs.find(parameter => parameter.id === parameterId);
   if (!page || !parameter || !validUiPageParameterValue(parameter.dataType, value)) return false;
   if (parameter.dataType === 'story' && value && !project.nodes.some(node => node.kind === 'passage' && node.id === value)) return false;
   page.outputs = { ...page.outputs, [parameterId]: value }; return true;
  },
  preventClose: pageId => {
   const lifecycle = activeRunner?.lifecycle;
   const request = lifecycle?.page.closeRequest;
   if (lifecycle?.phase !== 'closeRequested' || lifecycle.page.id !== pageId || !request || request.id !== lifecycle.requestId) return false;
   request.prevented = true; return true;
  },
 };
 const readControllerPageInput = (component: UiComponent, property: string): VariableValue | undefined => {
  const inputs = uiControllerPageInputs(component);
  if (!inputs || !Object.hasOwn(inputs, property)) return;
  const key = property as keyof typeof inputs, binding = inputs[key]!;
  const value = statePage(binding.pageId)?.inputs[binding.parameterId];
  const fallback = key === 'image' || key === 'video' ? '' : binding.initial;
  return uiControllerPageInputValue(project, key, typeof value !== 'object' && validUiPageParameterValue(binding.type, value) ? value : binding.initial, fallback);
 };
 const sourcePageFor = (id: string) => {
  const owner = [readingPage, activeRunner?.owner].find(page => page?.components.some(component => component.id === id));
  return owner ? pageIsOpen(owner) ? owner : undefined : pageInstances().reverse().find(page => pageIsOpen(page) && page.components.some(component => component.id === id));
 };
 const sourceValues = (page: PreviewPage | undefined, pending?: Record<string, VariableValue>, preferences?: PendingPreferences, stack?: UiValueStack) => {
  const values = valueContext(page, undefined, stack);
  if (pending) values.variables = { ...context.variables, ...pending };
  if (preferences?.size) {
   const settings = { ...context.preferences }, volumes = { ...context.characterVolumes };
   for (const item of preferences.values()) if (item.key === 'characterVolume') volumes[item.character] = Number(item.value); else settings[item.key] = item.value;
   values.preferences = settings; values.characterVolumes = volumes;
  }
  return values;
 };
 let transformFrame: { page: PreviewPage; values: Map<string, UiTransform> } | undefined;
 const readTransformInput = (component: UiComponent, property: string, pending?: Record<string, VariableValue>, preferences?: PendingPreferences) => {
  const binding = component.transformInput, field = binding && uiTransformPropertyField(property);
  if (!binding || !field || !component.objectRoot) return;
  if (!binding.stack) {
   const value = statePage(binding.pageId)?.inputs[binding.parameterId];
   return typeof value === 'object' ? value[field] : undefined;
  }
  const page = sourcePageFor(component.id);
  const cache = !pending && !preferences && transformFrame && transformFrame.page === page ? transformFrame.values : undefined;
  let transform = cache?.get(component.id);
  if (!transform) {
   try { transform = readUiTransformInput(project, page?.id ?? uiValueComponentPageId(project, component), component, sourceValues(page, pending, preferences)); }
   catch (error) {
    if (!(error instanceof UiValueSourceUnavailableError && (!page || uiRepeatRow(page.components, component)))) sourceProblem(component.id, '位置与大小', error instanceof Error ? error.message : String(error));
    transform = {};
   }
   cache?.set(component.id, transform);
  }
  return transform[field];
 };
 const controlOutput = (binding: { pageId: string; parameterId: string }): VariableValue | undefined => {
  const value = statePage(binding.pageId)?.outputs[binding.parameterId];
  return typeof value === 'object' ? undefined : value;
 };
 context.tasks = {
  enterCall: graphId => ({ id: ++callSerial, graphId, alive: true }),
  leaveCall: call => { call.alive = false; for (const task of [...tasks.values()]) if (task.submission?.scope === 'call' && task.submission.call === call) finishTask(task.handle, 'cancelled', 'callEnded'); },
  start: submission => {
   if (!options.timed) return;
   const owner = submission.scope === 'page' ? statePage(submission.pageId ?? '') : activeRunner?.owner;
   if (submission.scope === 'page' && !owner || !submission.call.alive) return;
   const componentInstance = activeRunner?.componentInstance;
   if (componentInstance && owner !== activeRunner?.owner) return;
   const definition = projectGraphs(project).find(graph => graph.id === submission.graphId); if (!definition) return;
   for (const pin of definition.exposedInputs) {
    const value = pendingComponentTaskInputs?.[pin.id] ?? submission.inputs[pin.id] ?? pin.defaultValue, type = pin.dataType;
    if (value === undefined && pin.defaultValue === undefined && !pin.required) continue;
    if (!(context.uiObjectReferences?.port(type, value) ?? validBlueprintTaskValue(type, value))) return;
    if (pin.required && ['asset','character','scene','ui','component'].includes(type) && !value) return;
   }
   const previous = [...tasks.values()].filter(task => task.submission && !blueprintTaskFinished(task.status) && task.componentInstance === componentInstance && task.submission.sourceGraphId === submission.sourceGraphId && task.submission.nodeId === submission.nodeId && task.submission.scope === submission.scope && (submission.scope === 'page' ? task.owner === owner : task.submission.call === submission.call));
   if (previous.length && submission.conflict === 'ignore') return { handle: previous.at(-1)!.handle, output: 'blocked' };
   if (submission.conflict === 'replace') for (const task of previous) finishTask(task.handle, 'cancelled', 'replaced');
   if ([...tasks.values()].filter(task => !blueprintTaskFinished(task.status)).length >= blueprintTaskActiveLimit) return { handle: '', output: 'blocked' };
   const serial = ++taskSerial, handle = 'task:preview:' + serial;
   tasks.set(handle, { handle, serial, graphId: submission.graphId, status: 'queued', reason: '', outputs: {}, due: elapsed + submission.seconds, owner, originButtonId:activeRunner?.originButtonId ?? activeRunner?.buttonId, planCalls:activeRunner?.planCalls, componentInstance, componentContext: activeRunner?.componentContext, componentCallInputs: pendingComponentTaskInputs && structuredClone(pendingComponentTaskInputs), lease: activeRunner?.lease, submission: { ...submission, inputs: { ...submission.inputs } } });
   return { handle, output: 'exec_out' };
  },
  cancel: handle => finishTask(handle, 'cancelled', 'cancelled'),
  result: (handle, graphId) => {
   const task = tasks.get(handle);
   if (!task) return { status: 'missing', reason: 'missing', outputs: {} };
   if (graphId && task.graphId !== graphId) return { status: 'failed', reason: 'moduleMismatch', outputs: {} };
   return { status: task.status, reason: task.reason, graphId: task.graphId, outputs: { ...task.outputs } };
  },
 };
 context.pageState = {
  throttle: (pageId, graphId, nodeId, entry, seconds) => {
   const page = statePage(pageId); if (!page) return;
   if (activeRunner?.componentInstance && activeRunner.owner !== page) return;
   const key = JSON.stringify([graphId, nodeId, activeRunner?.componentInstance]), result = transitionBlueprintThrottle(entry, page.cooldowns.get(key), elapsed, seconds);
   if (result) { if (result.until === undefined) page.cooldowns.delete(key); else page.cooldowns.set(key, result.until); }
   return result;
  },
  control: (pageId, graphId, node, entry) => {
   const page = statePage(pageId); if (!page || !isBlueprintFlowControl(node.type)) return;
   if (activeRunner?.componentInstance && activeRunner.owner !== page) return;
   const key = JSON.stringify([graphId, node.id, activeRunner?.componentInstance]);
   const result = transitionBlueprintFlowControl(node.type, entry, page.controls.get(key), blueprintFlowControlInitial(node));
   if (result) page.controls.set(key, result.closed);
   return result;
  },
  instance: pageId => statePage(pageId)?.instance,
  get: (pageId, variableId) => {
   if (directComponent || activeRunner?.componentContext) { incomplete('第二版组件不能访问共享页面变量；请使用实例私有状态或声明的作品变量。'); return; }
   return statePage(pageId)?.variables[variableId];
  },
  set: (pageId, variableId, value) => {
   if (directComponent || activeRunner?.componentContext) { incomplete('第二版组件不能访问共享页面变量；请使用实例私有状态或声明的作品变量。'); return false; }
   const page = statePage(pageId), variable = project.ui.pageVariables?.[pageId]?.find(variable => variable.id === variableId);
   if (!page || !variable || !validBlueprintStateValue(variable.type, value)) return false;
   page.variables = { ...page.variables, [variableId]: value }; if (activityPageStacks) refreshActivity(); pruneClickPlans(); return true;
  },
 };
 const detailPage = () => layers().some(page=>page.mode==='confirm') ? undefined : layers().reverse().find(page => !!page.gallery.detail && (page.repeatGalleryGeneration === undefined || interactivePages().includes(page)));
 const active = () => detailPage() ?? [...layers()].reverse().find(page => page.mode !== 'persistent' && page.opening.input !== 'none');
 const interactivePages = () => {
  const pages = layers();
  const reverseBoundary = [...pages].reverse().findIndex(page => page.modal);
  const boundary = reverseBoundary < 0 ? 0 : pages.length - reverseBoundary - 1;
  const popupModal = pages.some(page => page !== root && page.modal && page.opening.presentation === 'overlay');
  return pages.slice(Math.max(0, boundary)).filter(page => page.opening.input !== 'none' && !(page === gameCanvas && popupModal) && !page.exit && !page.closeRequest?.preset && !(page.confirmation && (page.closing || page.closeRequest)));
 };
 const mainButtonAction = (component: UiComponent) => uiClickStepsMount(component) ? undefined : component.action;
 const musicActionDisabled = (action: UiComponent['action']) => isMusicControl(action) && (action === 'musicPlayPause' && !music.playback || ['musicPrevious','musicNext'].includes(action) && !unlockedMusic().length);
 const propertySourceCache = new Map<string, Map<string, ReturnType<typeof uiPropertyControlFor>>>();
 const propertySource = (id: string, property: string) => {
  let cached = propertySourceCache.get(id);
  if (cached?.has(property)) return cached.get(property);
  const component = componentById.get(id);
  const source = component && Object.hasOwn(uiProperties, property) ? uiPropertyControlFor(project, component, property as UiProperty) : undefined;
  if (!cached) { cached = new Map(); propertySourceCache.set(id, cached); }
  cached.set(property, source); return source;
 };
 const sourceProblems = new Set<string>();
 const windowSizeChoice = (component: UiComponent) => {
  const control = controlDefinitions.get(component.id);
  if (!control?.choice) return false;
  const source = propertySource(component.id, uiControlPrimaryProperty(control))?.control ?? control;
  return !('stack' in source && source.stack) && (source.preference === 'windowSize' || !!source.parameterId && gameSettings.parameters.get(source.parameterId)?.key === 'windowSize');
 };
 const sourceProblem = (id: string, property: string, reason: string) => {
  const key = JSON.stringify([id, property, reason]);
  if (sourceProblems.has(key)) return;
  sourceProblems.add(key);
  incomplete((componentById.get(id)?.text || '控件') + ' · ' + (uiProperties[property as UiProperty]?.name ?? property) + '：' + reason, { componentId: id });
 };
 const persistentGateClosed = (component: UiComponent, property: string, variables: Record<string, VariableValue>) => {
  if (property === 'active') return disabledPersistentRoots.has(component.id);
  if (property !== 'visible' || !component.visibleWhen || !gameCanvasIds.has(component.id)) return false;
  if (!storyConditionReadable(component.visibleWhen, storyParameters)) {
   sourceProblem(component.id, property, '显示条件引用无效');
   return true;
  }
  return !matches(component.visibleWhen, variables);
 };
 const persistentSwitch = (id: string, property: string) => gameCanvasIds.has(id) && (property === 'visible' || property === 'active' || property === 'enabled');
 const readPropertySource = (id: string, property: string, pending?: Record<string, VariableValue>, preferences?: PendingPreferences): VariableValue | undefined => {
  const source = propertySource(id, property); if (!source) return;
  if (source.control.stack) {
   const component = componentById.get(id)!, design = propertyDefaults[id]?.[source.property];
   const page = sourcePageFor(id);
   try {
    return readUiPropertyValueStack(project, component, source.property, source.control.stack, { ...sourceValues(page, pending, preferences, source.control.stack), design });
   } catch (error) {
    if (!(error instanceof UiValueSourceUnavailableError && page && uiRepeatRow(page.components, component))) sourceProblem(component.id, property, error instanceof Error ? error.message : String(error));
    if (persistentSwitch(id, property)) return false;
    return design;
   }
  }
  const problem = uiPropertyControlSourceProblem(project, componentById.get(id)!, source.property, source.control);
  if (problem) { sourceProblem(id, property, problem); return; }
  const { control } = source;
  const raw = control.preference ? preferences?.get(preferenceKey(control.preference, control.preferenceCharacterId))?.value
   ?? (control.preference === 'characterVolume' ? context.characterVolumes?.[control.preferenceCharacterId ?? ''] ?? context.preferences?.characterVolume : context.preferences?.[control.preference])
   ?? uiPropertyControlInitial(project, control)
   : control.parameterId ? pending && Object.hasOwn(pending, control.parameterId) ? pending[control.parameterId] : context.variables[control.parameterId] : undefined;
  const value = uiPropertyControlDisplayValue(project, source.property, control, raw);
  const valueProblem = uiPropertyValueProblem(project, source.property, value);
  if (valueProblem) { sourceProblem(id, property, '来源参数当前值无效：' + valueProblem); return; }
  return value as VariableValue;
 };
 const effectiveControl = (id: string, pending?: Record<string, VariableValue>, instanceValues = overrides.get(id)) => {
  const info = controlDefinitions.get(id); if (!info) return;
  const values = { ...instanceValues };
  const parameters = Object.fromEntries(Object.entries(pending ?? {}).flatMap(([property, value]) => {
   const source = propertySource(id, property); return source?.control.parameterId ? [[source.control.parameterId, value]] : [];
  }));
  if (info.range) for (const property of Object.keys(uiControlRangeFields)) {
   if (pending && Object.hasOwn(pending, property)) values[property] = pending[property];
   else if (propertySource(id, property)) {
    const value = readPropertySource(id, property, parameters); if (value === undefined) return;
    values[property] = value;
   }
  }
  const result = { ...uiControlWithRange(info, values), options: optionOverrides.get(id) ?? info.options };
  const problem = result.range && uiControlRangeProblem(result, result.range);
  if (problem) { sourceProblem(id, 'minimum', problem); return; }
  return result;
 };
 let layoutReadCache: Map<string, UiLayoutGeometry> | undefined;
 const motionFor = (page?: PreviewPage) => options.timed && transitions && page?.confirmation?.motion?.preset !== 'none' ? page?.confirmation?.motion : undefined;
 const motionProgress = (page: PreviewPage) => previewConfirmationProgress(elapsed, page.openedAt, motionFor(page)?.duration ?? 0, page.exit);
 const presetSample = (playback?: PreviewPreset) => {
  if (!playback) return;
  const position = playback.duration ? playback.preset.duration * Math.min(1, Math.max(0, (elapsed - playback.start) / playback.duration)) : playback.preset.duration;
  if (playback.sampled?.position !== position) playback.sampled = { position, values: sampleUiAnimationPreset(playback.preset, position) };
  return playback.sampled.values;
 };
 const applyMotion = (component: UiComponent, page?: PreviewPage, sample = presetSample(page?.presets.get(component.id))) => {
  const presented = applyUiPresetSample(component, sample);
  return page?.confirmation?.windowId === component.id && motionFor(page) ? previewConfirmationMotion(presented, motionFor(page)!.preset, motionProgress(page!), project) : presented;
 };
 const layoutFor = (page?: PreviewPage, probe?: { id: string; values: UiPresetSample }): Map<string, UiLayoutGeometry> => {
  const previous = readingPage, previousTransforms = transformFrame; readingPage = page;
  if (page && transformFrame?.page !== page) transformFrame = { page, values: new Map() };
  try { const bases = (page?.components ?? all).map(component => {
   const c = { ...component, layout: component.layout ? { ...component.layout } : undefined };
   for (const property of ['active', 'visible', 'x', 'y', 'width', 'height', ...Object.keys(uiLayoutPropertyFields)] as UiProperty[]) {
    const value = get(c.id, property, true); if (value !== undefined) applyUiPropertySnapshot(c, property, value);
   }
   return c;
  });
  const measure = (accepted?: Set<string>) => {
   const components = bases.map(base => applyMotion(base, page, probe?.id === base.id ? probe.values : accepted && !accepted.has(base.id) ? {} : presetSample(page?.presets.get(base.id))));
   const geometry = resolveUiLayout(projectUiObjectComponents(components, { independentInput: component => !ownVisible(component, page) }), project, c => ownVisible(c, page));
   if ((probe || page && [...page.presets.values()].some(playback => playback.preset.tracks.some(track => track.property !== 'opacity'))) && [...geometry.values()].some(value => !finiteUiGeometry(value))) throw new Error(presetGeometryProblem);
   return geometry;
  };
  try { return measure(); } catch (error) {
   if (probe || !page?.presets.size) throw error;
   const accepted = new Set<string>();
   let geometry: Map<string, UiLayoutGeometry> | undefined;
   for (const [id, playback] of page.presets) {
    accepted.add(id);
    try { geometry = measure(accepted); }
    catch { accepted.delete(id); removePreset(page, id, playback); incomplete(presetGeometryProblem, { pageId: page.id, pageInstance: page.instance, componentId: id }); }
   }
   return geometry ?? measure();
  } } finally { readingPage = previous; transformFrame = previousTransforms; }
 };
 const geometryFor = (id: string): UiLayoutGeometry | undefined => layoutReadCache?.get(id) ?? layoutFor([readingPage, activeRunner?.owner, ...pageInstances().reverse()].find(page => page && pageIsOpen(page) && page.components.some(c => c.id === id))).get(id);
 const get = (id: string, property: string, rawLayout = false): VariableValue | undefined => {
  const c = componentById.get(id); if (!c || !Object.hasOwn(propertyDefaults[id] ?? {}, property)) return;
  if (persistentGateClosed(c, property, context.variables)) return false;
  if (property === 'text' || property === 'image' || property === 'imageFit' || property === 'enabled' || property === 'selected') {
   const page = readingPage ?? activeRunner?.owner ?? [...openPages, root].find(candidate => candidate.managed.parts.has(id));
   const data = managedData(page, id)?.value;
   if (data && property === 'text' && data.text !== undefined) return data.text;
   if (data && property === 'image' && data.image !== undefined) return data.image ?? '';
   if (data && property === 'imageFit' && data.zoom) return 'cover';
   if (data && property === 'selected' && data.selected !== undefined) return data.selected;
   if (data && property === 'enabled' && data.enabled === false) return false;
  }
  const pageInput = !propertySource(id, property) ? readControllerPageInput(c, property) : undefined; if (pageInput !== undefined) return pageInput;
  // A property override must not resurrect an action whose target was removed.
  const action = property === 'enabled' || property === 'selected' ? mainButtonAction(c) : undefined;
  if (property === 'enabled' && action && !uiActionAvailable(theme, action)) return false;
  if ((Object.hasOwn(uiLayoutPropertyFields, property) || isUiLayoutObservation(property)) && uiLayoutProblem(c)) return;
  if (!rawLayout && isUiLayoutObservation(property)) { const geometry = geometryFor(id); return geometry && uiLayoutObservation(geometry, property); }
  if ((uiSpineObservationProperties as readonly string[]).includes(property)) {
   const request = spineRequestForId(id), problem = spineProblems.get(id);
   if (problem && property === 'spineStatus') return 'failed';
   if (problem && property === 'spineError') return problem;
   if (problem && ['spinePlaying', 'spinePaused'].includes(property)) return false;
   return request ? uiSpineObservation(request, property) : propertyDefaults[id]?.[property as UiProperty];
  }
  if (property.startsWith('video') && !['video', 'videoPoster', 'videoLoop'].includes(property)) {
    const request = videoRequestForId(id); return request ? uiVideoObservation(request, property) : propertyDefaults[id]?.[property as UiProperty];
   }
   if (['imageStatus', 'imageError', 'imageSource', 'imageSourceWidth', 'imageSourceHeight'].includes(property)) {
    const request = imageRequestForId(id);
    return property === 'imageStatus' ? request?.status ?? 'empty' : property === 'imageError' ? request?.error ?? '' : property === 'imageSource' ? request?.assetId ?? '' : property === 'imageSourceWidth' ? request?.width ?? 0 : request?.height ?? 0;
   }
   if (property === 'focused') return !!inputFocus && inputFocus.componentId === id && pageIsOpen(inputFocus.page) && interactivePages().includes(inputFocus.page) && !detailPage() && visible(c, inputFocus.page) && !geometryFor(id)?.clippedOut && enabled(c, inputFocus.page) && get(id, 'readOnly') !== true;
  if (property === 'hovered' || property === 'pressed') {
   const state = buttonStates.get(id);
   return !!state && pageIsOpen(state.page) && interactivePages().includes(state.page) && !detailPage() && visible(c, state.page) && !geometryFor(id)?.clippedOut && enabled(c, state.page) && state.hover && (property === 'hovered' || state.held);
  }
  const definition = controlDefinitions.get(id);
  // Following one current value prevents player edits of that value, not the
  // control's other attributes or blueprint events.
  if (property === 'readOnly' && definition && propertySource(id, uiControlPrimaryProperty(definition))?.control?.mode === 'follow') return true;
  const control = definition && (isUiControlValueProperty(property) || isUiControlRangeProperty(property) || ['optionCount', 'optionLabel'].includes(property)) ? effectiveControl(id) : undefined;
  const source = propertySource(id, property);
  if (source) {
   if (source.property !== property && isUiControlValueProperty(property)) {
    if (!control) return;
    const current = get(id, source.property); if (current === undefined) return;
    return property === 'normalizedValue' ? uiControlRatio(control, current) : property === 'optionIndex' ? control.options.findIndex(option => uiControlOptionMatches(option.value, current)) : current;
   }
   const value = readPropertySource(id, property);
   if (value === undefined) return persistentSwitch(id, property) ? false : undefined;
   if (isUiControlRangeProperty(property) && !control) return;
   if (definition && source.property === uiControlPrimaryProperty(definition)) {
    if (!control) return;
    // A narrower numeric control clamps only its displayed value. Source
    // values, including values observed by another control, remain untouched.
    const problem = uiControlValueProblem({ ...control, range: undefined }, value, Number(get(id, 'maxLength') ?? 200));
    if (problem) { sourceProblem(id, property, '来源参数当前值无效：' + problem); return; }
    return uiControlEffectiveValue(control, value);
   }
   if (property === 'spineSkin') {
    const problem = uiSpineSkinProblem(project.assets.find(asset => asset.id === get(id, 'spineAsset')), value);
    if (problem) { sourceProblem(id, property, problem); return; }
   }
   return value;
  }
  if (definition && !control && (isUiControlValueProperty(property) || isUiControlRangeProperty(property) || ['optionLabel', 'optionCount'].includes(property))) return;
  const animation=animations.get(animationKey(id,property));
  if(animation?.track)return sampleUiAnimationTrack(animation.track,animation.playback?uiAnimationPlaybackTime(animation.playback,elapsed-animation.start):elapsed-animation.start,animation.from);
  if(animation)return uiAnimationValue(animation.from,animation.to,(elapsed-animation.start)/animation.duration,animation.easing);
  const override = overrides.get(id); if (override && Object.hasOwn(override, property)) return control && property === uiControlPrimaryProperty(control) ? uiControlEffectiveValue(control, override[property]) : override[property];
  const transformed = readTransformInput(c, property); if (transformed !== undefined) return transformed;
  for (const fallback of propertyFallbacks.get(id)?.[property] ?? []) {
   if (propertySource(id, fallback)) return get(id, fallback);
   if (override && Object.hasOwn(override, fallback)) return override[fallback];
  }
  const bound = assetBindings.get(id);
  if (bound && property === (c.kind === 'video' ? 'video' : 'image')) {
   const shown = uiBoundAssetId(project, c, context.variables[bound.id] ?? bound.initial);
   if (shown !== c.assetId) return shown;
  }
  if (control) {
   const primary = uiControlPrimaryProperty(control);
   if (property === primary) return uiControlEffectiveValue(control, (control.pageOutput ? controlOutput(control.pageOutput) : control.parameterId ? context.variables[control.parameterId] : control.preference === 'characterVolume' ? context.characterVolumes?.[control.characterId ?? ''] ?? context.preferences?.characterVolume : context.preferences?.[control.preference!]) ?? control.initial);
   if (property === 'normalizedValue') { const current = get(id, primary); return current === undefined ? undefined : uiControlRatio(control, current); }
   if (property === 'optionCount') return control.options.length;
   if (property === 'optionIndex' || property === 'optionLabel') {
    const current = get(id, primary); if (current === undefined) return;
    const index = control.options.findIndex(option => uiControlOptionMatches(option.value, current));
    return property === 'optionIndex' ? index : control.options[index]?.label ?? '';
   }
  }
  if (property === 'spineSkin' && String(get(id, 'spineAsset') ?? '') !== c.assetId) return '';
  if (property === 'visible') return c.visible !== false && (gameCanvasIds.has(id) || !c.visibleWhen || matches(c.visibleWhen, context.variables));
  if (property === 'active') return c.active !== false;
  if (property === 'enabled' && musicActionDisabled(action)) return false;
  if (property === 'enabled') return !c.disabled && (!c.enabledWhen || matches(c.enabledWhen, context.variables)) && !((action==='setPlayerPreference'&&c.preference==='windowSize'||windowSizeChoice(c))&&context.preferences?.fullscreen) && !(nativeIds.has(c.id)&&returnPageId==='ui:main'&&(action==='save'||action==='history'));
  if (property === 'selected') {
   if(c.selectedWhen)return matches(c.selectedWhen,context.variables);
   if(!action)return false;
   if(c.action==='window'||c.action==='fullscreen')return !!context.preferences?.fullscreen===(c.action==='fullscreen');
   if(c.action==='skipSeen'||c.action==='skipAll')return !!context.preferences?.skipAll===(c.action==='skipAll');
   if(c.action==='musicPlayPause')return music.playback?.paused??false;
   if(c.action==='musicLoop')return music.loop;
   if(c.action==='musicShuffle')return music.shuffle;
   if(c.action==='mute')return muted;
   if(c.action==='transitions')return transitions;
   if(c.action==='setPlayerPreference'&&c.preference)return (c.preference==='characterVolume'?context.characterVolumes?.[c.preferenceCharacterId??'']??context.preferences?.characterVolume:context.preferences?.[c.preference])===c.preferenceValue;
   return false;
  }
  if (property === 'hoverSound' || property === 'clickSound') return inheritedSound(c, property) ?? propertyDefaults[id]?.[property];
  if (property === 'text' && c.binding === 'title') return project.name;
  return propertyDefaults[id]?.[property as UiProperty];
 };
 const animationValue = (animation: Animation) => animation.track
  ? sampleUiAnimationTrack(animation.track, animation.playback ? uiAnimationPlaybackTime(animation.playback, elapsed - animation.start) : elapsed - animation.start, animation.from)
  : uiAnimationValue(animation.from, animation.to, (elapsed - animation.start) / animation.duration, animation.easing);
 type PendingPreference = { key: PlayerPreference; character: string; value: VariableValue };
 const preferenceKey = (key: PlayerPreference, character = '') => JSON.stringify([key, key === 'characterVolume' ? character : '']);
 type PendingPreferences = ReadonlyMap<string, PendingPreference>;
 const preferenceCandidate = (key: PlayerPreference, character: string | undefined, pending: PendingPreferences): VariableValue | undefined => pending.get(preferenceKey(key, character))?.value
  ?? (key === 'characterVolume' ? context.characterVolumes?.[character ?? ''] ?? context.preferences?.characterVolume : context.preferences?.[key]);
 /** Candidate reads are private and never call media-request or focus setters.
  * Values remain unclamped here so input/option checks can inspect the source. */
 const propertyCandidates = (pending: Record<string, VariableValue>, target: PendingProperties | undefined, preferences: PendingPreferences) => {
  const variables = { ...context.variables, ...pending }, targets = pendingPropertyTargets(target);
  const raw = (id: string, property: string): VariableValue | undefined => {
   const component = componentById.get(id); if (!component || !Object.hasOwn(propertyDefaults[id] ?? {}, property)) return;
   if (persistentGateClosed(component, property, variables)) return false;
   const pageInput = !propertySource(id, property) ? readControllerPageInput(component, property) : undefined; if (pageInput !== undefined) return pageInput;
   const action = property === 'enabled' || property === 'selected' ? mainButtonAction(component) : undefined;
   if (property === 'enabled' && action && !uiActionAvailable(theme, action)) return false;
   const info = controlDefinitions.get(id);
   if (property === 'readOnly' && info && propertySource(id, uiControlPrimaryProperty(info))?.control.mode === 'follow') return true;
   if (propertySource(id, property)) return readPropertySource(id, property, pending, preferences);
   const local = targets.get(id);
   if (local && Object.hasOwn(local, property)) return local[property];
   const animation = animations.get(animationKey(id, property)); if (animation) return animationValue(animation);
   const values = overrides.get(id);
   if (values && Object.hasOwn(values, property)) return values[property];
   const transformed = readTransformInput(component, property, pending, preferences); if (transformed !== undefined) return transformed;
   for (const fallback of propertyFallbacks.get(id)?.[property] ?? []) {
    if (propertySource(id, fallback) || local && Object.hasOwn(local, fallback) || values && Object.hasOwn(values, fallback)) return raw(id, fallback);
   }
   const bound = assetBindings.get(id);
   if (bound && property === (component.kind === 'video' ? 'video' : 'image')) {
    const shown = uiBoundAssetId(project, component, variables[bound.id] ?? bound.initial);
    if (shown !== component.assetId) return shown;
   }
   if (info && property === uiControlPrimaryProperty(info)) return (info.pageOutput ? controlOutput(info.pageOutput) : info.parameterId ? variables[info.parameterId] : info.preference ? preferenceCandidate(info.preference, info.characterId, preferences) : undefined) ?? info.initial;
   if (property === 'spineSkin' && raw(id, 'spineAsset') !== component.assetId) return '';
   if (property === 'visible') return component.visible !== false && (gameCanvasIds.has(id) || !component.visibleWhen || matches(component.visibleWhen, variables));
   if (property === 'active') return component.active !== false;
   if (property === 'enabled') return !musicActionDisabled(action) && !component.disabled && (!component.enabledWhen || matches(component.enabledWhen, variables))
    && !((action === 'setPlayerPreference' && component.preference === 'windowSize' || windowSizeChoice(component)) && preferenceCandidate('fullscreen', undefined, preferences))
    && !(nativeIds.has(id) && returnPageId === 'ui:main' && (action === 'save' || action === 'history'));
   if (property === 'selected') {
    if (component.selectedWhen) return matches(component.selectedWhen, variables);
    if (!action) return false;
    if (component.action === 'window' || component.action === 'fullscreen') return !!preferenceCandidate('fullscreen', undefined, preferences) === (component.action === 'fullscreen');
    if (component.action === 'skipSeen' || component.action === 'skipAll') return !!preferenceCandidate('skipAll', undefined, preferences) === (component.action === 'skipAll');
    if (component.action === 'musicPlayPause') return music.playback?.paused ?? false;
    if (component.action === 'musicLoop') return music.loop;
    if (component.action === 'musicShuffle') return music.shuffle;
    if (component.action === 'mute') return muted;
    if (component.action === 'transitions') return transitions;
    return component.action === 'setPlayerPreference' && component.preference ? preferenceCandidate(component.preference, component.preferenceCharacterId, preferences) === component.preferenceValue : false;
   }
   if (property === 'text' && component.binding === 'title') return project.name;
   return propertyDefaults[id]?.[property as UiProperty];
  };
  return raw;
 };
 const parameterWritesValid = (pending: Record<string, VariableValue>, target?: PendingProperties, batchPreferences?: PendingPreferences): boolean => {
  if (gameSettings.changes(pending, true).some(effect => !validGameRuntimeValue(effect.key, effect.value))) return false;
  const effects = gameSettings.changes(pending);
  if (effects.length) batchPreferences = new Map([...batchPreferences ?? [], ...effects.map(effect => [preferenceKey(effect.key, effect.character), effect] as const)]);
  for (const [id, value] of Object.entries(pending)) {
   const parameter = storyParameters.get(id);
   // Game data is the game's to supply; a write to it is refused here as it is in the game.
   if (!parameter || parameter.source || typeof value !== variableValueType(parameter) || typeof value === 'number' && !Number.isFinite(value)) return false;
  }
  const readers = new Set(pageInstances().filter(pageIsOpen).flatMap(page => page.components.map(component => component.id)));
  const targets = pendingPropertyTargets(target);
  for (const id of targets.keys()) readers.add(id);
  const candidate = batchPreferences && propertyCandidates(pending, target, batchPreferences);
  for (const id of readers) {
   const component = componentById.get(id)!;
   const properties = Object.entries(component.propertyControls ?? {}).filter(([, control]) => control && (control.parameterId && Object.hasOwn(pending, control.parameterId)
    || control.preference && batchPreferences?.has(preferenceKey(control.preference, control.preferenceCharacterId)))).map(([property]) => property);
   const local = targets.get(id);
   const info = controlDefinitions.get(id), primary = info && uiControlPrimaryProperty(info);
   if (batchPreferences && info && primary && !propertySource(id, primary) && !Object.hasOwn(overrides.get(id) ?? {}, primary)
    && (info.parameterId && Object.hasOwn(pending, info.parameterId) || info.preference && batchPreferences.has(preferenceKey(info.preference, info.characterId)))) properties.push(primary);
   const changed = [...new Set([...properties, ...Object.keys(local ?? {})])];
   const related = changed.some(property => isUiControlRangeProperty(property) || isUiControlValueProperty(property) || property === 'maxLength');
   if (batchPreferences ? !changed.length : !properties.length && !related) continue;
   for (const property of properties) {
    const source = propertySource(id, property);
    if (!source && batchPreferences) continue;
    const problem = uiPropertyControlSourceProblem(project, component, property, batchPreferences ? source!.control : component.propertyControls![property]);
    if (problem) { sourceProblem(id, property, problem); return false; }
   }
   let failed = false;
   const raw = (property: string): VariableValue | undefined => {
    if (candidate) { const value = candidate(id, property); if (value === undefined) failed = true; return value; }
    const source = propertySource(id, property);
    if (!source) return local && Object.hasOwn(local, property) ? local[property] : overrides.get(id)?.[property] ?? propertyDefaults[id]?.[property as UiProperty];
    const metadataProblem = uiPropertyControlSourceProblem(project, component, source.property, source.control);
    if (metadataProblem) { failed = true; sourceProblem(id, property, metadataProblem); return; }
    const value = readPropertySource(id, property, pending, batchPreferences);
    const problem = uiPropertyValueProblem(project, source.property, value);
    if (problem) { failed = true; sourceProblem(id, property, problem); return; }
    return value;
   };
   for (const property of batchPreferences ? changed : properties) {
    const value = raw(property);
    const valueProblem = batchPreferences && uiPropertyValueProblem(project, propertySource(id, property)?.property ?? property, value);
    if (valueProblem) { failed = true; sourceProblem(id, property, valueProblem); }
    if ((property === 'spineSkin' || batchPreferences && property === 'spineAsset') && value !== undefined) {
     const problem = uiSpineSkinProblem(project.assets.find(asset => asset.id === raw('spineAsset')), property === 'spineSkin' ? value : raw('spineSkin'));
     if (problem) { failed = true; sourceProblem(id, property, problem); }
    }
   }
   if (failed) return false;
   if (info && related) {
    const rangeValues: Record<string, VariableValue> = {};
    if (info.range) for (const property of Object.keys(uiControlRangeFields)) { const value = raw(property); if (value !== undefined) rangeValues[property] = value; }
    const control = { ...uiControlWithRange(info, rangeValues), options: optionOverrides.get(id) ?? info.options };
    const rangeProblem = control.range && uiControlRangeProblem(control, control.range);
    if (rangeProblem) { sourceProblem(id, 'minimum', rangeProblem); return false; }
    const primary = uiControlPrimaryProperty(control);
    if ((batchPreferences || propertySource(id, primary)) && changed.some(property => isUiControlValueProperty(property) || property === 'maxLength')) {
     const value = raw(primary), maxLength = control.textInput ? raw('maxLength') : undefined;
     if (value !== undefined) {
      const directValue = batchPreferences && local && Object.hasOwn(local, primary);
      const windowRead = !directValue && !!project.gameRuntime && windowSizeChoice(component) && validGameRuntimeValue('windowSize', value);
      const problem = uiControlValueProblem(directValue ? control : { ...control, range: undefined, choice: control.choice && !windowRead }, value, Number(maxLength ?? 200));
      if (problem) { sourceProblem(id, primary, problem); return false; }
     }
    }
   }
   if (failed) return false;
  }
  return true;
 };
 const writeParameters = (pending: Record<string, VariableValue>, driver?: Animation, target?: PendingProperties): boolean => {
  if (!driver && Object.keys(pending).some(id => context.componentRuntime?.variableAllowed?.(id, 'write') === false)) return false;
  if (!parameterWritesValid(pending, target)) return false;
  // Even an equal explicit write transfers ownership away from an animation.
  // Internal clock samples carry their driver so they cannot cancel themselves.
  if (!driver) for (const animation of [...animations.values()]) if (animation.parameterId && Object.hasOwn(pending, animation.parameterId)) stopAnimation(animation.id, animation.property, false);
  commitParameters(pending);
  if (Object.keys(pending).some(id => activityParameters.has(id)) || gameSettings.changes(pending).some(effect => activityPreferences.has(effect.key))) refreshActivity();
  prunePresets(); pruneClickPlans();
  return true;
 };
 const writeParameter = (parameterId: string, value: VariableValue, driver?: Animation, target?: PendingProperties): boolean => writeParameters({ [parameterId]: value }, driver, target);
 context.setParameter = (parameterId, value) => writeParameter(parameterId, value);
 context.setParameters = changes => writeParameters(changes);
 const writableSource = (id: string, property: string): boolean => {
  const inputs = uiControllerPageInputs(componentById.get(id));
  if (inputs && Object.hasOwn(inputs, property) && !propertySource(id, property)) { sourceProblem(id, property, '此属性跟随本次打开的页面输入，不能覆盖。'); return false; }
  const source = propertySource(id, property); if (!source) return true;
  const problem = uiPropertyControlSourceProblem(project, componentById.get(id)!, source.property, source.control);
  if (problem) { sourceProblem(id, property, problem); return false; }
  if (source.control.mode === 'follow') { sourceProblem(id, property, '此属性正在单向跟随参数，不能直接赋值或播放属性动画；请修改来源参数或更改控制方式。'); return false; }
  if (source.control.parameterId && context.componentRuntime?.variableAllowed?.(source.control.parameterId, 'write') === false) { sourceProblem(id, property, '组件没有声明此属性同步参数的写入能力。'); return false; }
  return true;
 };
 const writePropertyValue = (id: string, property: string, value: VariableValue, driver?: Animation): boolean => {
  const source = propertySource(id, property);
  if (source) {
   if (!source.control.parameterId || !writeParameter(source.control.parameterId, value, driver, { id, values: { [source.property]: value } })) return false;
   const values = overrides.get(id); if (values) delete values[source.property];
  } else overrides.set(id, { ...overrides.get(id), [property]: value });
  return true;
 };
 const sampleParameterAnimations = () => {
  const drivers = [...animations.values()].filter(animation => !!animation.parameterId);
  if (!drivers.length) return;
  const pending = Object.fromEntries(drivers.map(animation => [animation.parameterId!, animationValue(animation)]));
  if (parameterWritesValid(pending) && drivers.every(animation => parameterWritesValid(pending, { id: animation.id, values: { [animation.property]: pending[animation.parameterId!] } }))) commitParameters(pending);
  else for (const animation of drivers) stopAnimation(animation.id, animation.property, false);
 };
 const releaseAnimations = (selected: Animation[], finish: boolean): boolean => {
  const pending = Object.fromEntries(selected.filter(animation => animation.parameterId && finish).map(animation => [animation.parameterId!, animation.to]));
  if (finish && Object.keys(pending).some(id => context.componentRuntime?.variableAllowed?.(id, 'write') === false)) return false;
  if (finish && (!parameterWritesValid(pending) || selected.some(animation => !parameterWritesValid(pending, { id: animation.id, values: { [animation.property]: animation.to } })))) return false;
  // Stopping/resetting without finishing only releases parameter drivers.
  // Their last clock sample remains unchanged; no render read writes back.
  if (finish) commitParameters(pending);
  for (const animation of selected) {
   animations.delete(animationKey(animation.id, animation.property));
   if (!animation.parameterId) writePropertyValue(animation.id, animation.property, finish ? animation.to : animationValue(animation));
   if(animation.done){if(activeRunner)(activeRunner.deferred??=[]).push(animation.done);else resumes.push(animation.done);}
  }
  return true;
 };
 const stopAnimation=(id:string,property:string,finish:boolean):boolean=>{
  if(!all.some(c=>c.id===id)||property!=='all'&&!isUiAnimationProperty(property))return false;
  return releaseAnimations([...animations.values()].filter(animation => animation.id === id && (property === 'all' || animation.property === property)), finish);
 };
 const stopPlayback=(id:string,finish:boolean):boolean=>{
  const clip = project.ui.animations?.find(animation => animation.id === id);
  if(!clip || activeRunner?.componentInstance && !clip.tracks.every(track => context.componentTargetAllowed!(track.componentId)))return false;
  return releaseAnimations([...animations.values()].filter(animation => animation.clip === id), finish);
 };
 const setPropertyGroups = (groups: readonly UiPropertyWriteGroup[], stillOwned?: (id: string) => boolean, parameterInputs: Record<string, VariableValue> = {}, commit?: () => void, parameterAllowed?: (id: string) => boolean): boolean => {
  type WriteTarget = { id: string; values: Record<string, VariableValue>; local: Record<string, VariableValue>; properties: Set<string>; cleared: Set<string>; info: ReturnType<typeof uiControlDefinition> };
  const targets = new Map<string, WriteTarget>(), pending = new Map<string, PendingPropertyValues>();
  const parameters: Record<string, VariableValue> = { ...parameterInputs }, preferences = new Map<string, PendingPreference>();
  const addParameter = (id: string, property: string, parameterId: string, value: VariableValue): boolean => {
   if (Object.hasOwn(parameters, parameterId) && parameters[parameterId] !== value) {
    sourceProblem(id, property, '多项属性正同步同一参数，不能在同一次操作中写入不同值。'); return false;
   }
   parameters[parameterId] = value; return true;
  };
  const stage = (target: WriteTarget, property: string, value: VariableValue, writeMode: string): boolean => {
   const { id, cleared, info } = target;
   const source = propertySource(id, property);
   if (source) {
    if (!source.control.parameterId || !addParameter(id, property, source.control.parameterId, value)) return false;
    cleared.add(property);
   } else if (writeMode === 'source') {
    if (!info || property !== uiControlPrimaryProperty(info)) return false;
    if (info.parameterId) { if (!addParameter(id, property, info.parameterId, value)) return false; }
    else {
     const key = info.preference, character = info.characterId ?? '';
     const binding = key && gameSettings.binding(key, character);
     if (!key || !(binding ? validGameRuntimeValue(key, value) : validPlayerPreference(key, value)) || key === 'characterVolume' && character && !project.characters.some(item => item.id === character) || binding?.source === 'constant') return false;
     if (binding?.source === 'parameter' && !addParameter(id, property, binding.parameterId, value)) return false;
     if (!binding && project.gameRuntime && currentComponent()) return false;
     const slot = preferenceKey(key, character);
     if (preferences.has(slot) && preferences.get(slot)!.value !== value) { sourceProblem(id, property, '多项属性正写入同一玩家设置，不能在同一次操作中写入不同值。'); return false; }
     preferences.set(slot, { key, character, value });
    }
    cleared.add(property);
   } else target.local[property] = value;
   target.values[property] = value; return true;
  };
  // Reject all malformed rows and aliases before producing any candidate value.
  const rows: { target: WriteTarget; property: string; input: string; value: VariableValue; writeMode: string }[] = [];
  for (const { id, assignments } of groups) {
   const component = componentById.get(id), info = controlDefinitions.get(id);
   if (!component || targets.has(id) || stillOwned && !stillOwned(id) || !Array.isArray(assignments) || !assignments.length || assignments.length > maxBlueprintUiPropertyRows) return false;
   const target: WriteTarget = { id, info, values: {}, local: {}, cleared: new Set(), properties: new Set() };
   targets.set(id, target); pending.set(id, target.values);
   for (const row of assignments) {
    if (!row || typeof row !== 'object' || !uiPropertyWritable(row.property) || !Object.hasOwn(propertyDefaults[id] ?? {}, row.property) || !['override', 'source'].includes(row.writeMode)) return false;
    const problem = uiPropertyValueProblem(project, row.property, row.value);
    if (problem) { sourceProblem(id, row.property, problem); return false; }
    if (Object.hasOwn(uiLayoutPropertyFields, row.property) && uiLayoutProblem(component) || !writableSource(id, row.property)) return false;
    const property = isUiControlValueProperty(row.property) ? info && uiControlPrimaryProperty(info) : row.property;
    if (!property || isUiControlRangeProperty(property) && !info?.range) return false;
    if (target.properties.has(property)) { sourceProblem(id, property, '同一属性或当前值的不同表示不能在一批中重复设置。'); return false; }
    target.properties.add(property); rows.push({ target, property, input: row.property, value: row.value, writeMode: row.writeMode });
   }
  }
  if (!rows.length && !Object.keys(parameters).length) { commit?.(); return true; }
  let effects: ReturnType<typeof preparePropertyBatchEffects>, displaced: Animation[];
  const nextOverrides = new Map<string, Record<string, VariableValue>>();
  try {
   for (const row of rows) {
    if (row.input === 'normalizedValue') continue;
    const { id, info } = row.target;
    const value = isUiControlValueProperty(row.input) ? uiControlAssignedValue({ ...info!, options: optionOverrides.get(id) ?? info!.options }, row.input, row.value) : row.value;
    if (!stage(row.target, row.property, value, row.writeMode)) return false;
   }
   const candidateControl = ({ id, info }: WriteTarget) => {
    if (!info) return;
    const raw = propertyCandidates(parameters, pending, preferences), range: Record<string, VariableValue> = {};
    if (info.range) for (const property of Object.keys(uiControlRangeFields)) {
     const value = raw(id, property); if (value === undefined) return;
     range[property] = value;
    }
    const control = { ...uiControlWithRange(info, range), options: optionOverrides.get(id) ?? info.options };
    const problem = control.range && uiControlRangeProblem(control, control.range);
    if (problem) { sourceProblem(id, 'minimum', problem); return; }
    return control;
   };
   const ratios = rows.filter(row => row.input === 'normalizedValue').map(row => ({ row, control: candidateControl(row.target) }));
   for (const { row, control } of ratios) {
    if (!control?.range || !stage(row.target, row.property, uiControlAssignedValue(control, row.input, row.value), row.writeMode)) return false;
   }
   for (const { row, control } of ratios) {
    const final = candidateControl(row.target); if (!control?.range || !final?.range) return false;
    if (Object.keys(uiControlRangeFields).some(property => {
     const field = uiControlRangeFields[property as keyof typeof uiControlRangeFields]; return control.range![field] !== final.range![field];
    })) { sourceProblem(row.target.id, row.input, '归一化值的来源同时改变了本控件范围，无法确定同一次换算；请设置实际数值或使用独立的范围参数。'); return false; }
   }
   for (const { id, properties, values, local, cleared } of targets.values()) {
    if (properties.has('spineAsset') && !properties.has('spineSkin') && !propertySource(id, 'spineSkin')) {
     const previous = propertyCandidates({}, undefined, new Map())(id, 'spineAsset'), next = propertyCandidates(parameters, pending, preferences)(id, 'spineAsset');
     if (previous !== next) { values.spineSkin = ''; local.spineSkin = ''; }
    }
    const next = { ...overrides.get(id), ...local }; for (const property of cleared) delete next[property];
    nextOverrides.set(id, next);
   }
   // The empty preference map also opts into strict batch checks for ordinary
   // control bindings and existing local text when only maxLength changes.
   for (const effect of gameSettings.changes(parameters)) preferences.set(preferenceKey(effect.key, effect.character), effect);
   if (!parameterWritesValid(parameters, pending, preferences)) return false;
   effects = preparePropertyBatchEffects(parameters, pending, preferences);
   displaced = [...animations.values()].filter(animation => animation.parameterId ? Object.hasOwn(parameters, animation.parameterId) : targets.get(animation.id)?.properties.has(animation.property));
   if (stillOwned && groups.some(group => !stillOwned(group.id))) return false;
   if (Object.keys(parameters).some(id => parameterAllowed ? !parameterAllowed(id) : context.componentRuntime?.variableAllowed?.(id, 'write') === false)) return false;
  } catch (error) {
   if (rows.length) sourceProblem(rows[0].target.id, rows[0].property, error instanceof Error ? error.message : String(error));
   else incomplete(error instanceof Error ? error.message : String(error));
   return false;
  }
  // From this point there are no more fallible checks. Continuations are only
  // queued, so they cannot observe a partly written batch.
  commit?.();
  for (const animation of displaced) {
   animations.delete(animationKey(animation.id, animation.property));
   if (animation.done) { if (activeRunner) (activeRunner.deferred ??= []).push(animation.done); else resumes.push(animation.done); }
  }
  Object.assign(context.variables, parameters);
  for (const { key, character, value } of preferences.values()) {
   if (key === 'characterVolume') context.characterVolumes![character] = Number(value); else context.preferences![key] = value;
  }
  for (const [id, next] of nextOverrides) overrides.set(id, next);
  for (const [identity, request] of effects.images) imageRequests.set(identity, request);
  for (const [identity, request] of effects.videos) videoRequests.set(identity, request);
  for (const [identity, request] of effects.spines) { spineRequests.set(identity, request); spineProblems.delete(identity); }
  for (const identity of effects.cancelButtons) buttonStates.delete(identity);
  if (effects.clearPendingFocus) pendingInputFocus = undefined;
  if (effects.clearFocus && inputFocus) { const previous = inputFocus; inputFocus = undefined; inputFocusFeedback(previous.page, previous.componentId, false); }
  if (rows.some(({property}) => property === 'active') || Object.keys(parameters).some(id => activityParameters.has(id)) || preferences.size && activityPreferences.size) refreshActivity();
  prunePresets(); pruneClickPlans();
  return true;
 };
 const setProperties = (id: string, assignments: readonly BlueprintUiPropertyAssignment[]) => setPropertyGroups([{ id, assignments }]);
 context.audioSource = (id, operation, value, assetId) => {
  const page = [readingPage, activeRunner?.owner, gameCanvas].find(candidate => candidate && pageIsOpen(candidate) && candidate.components.some(component => component.id === id && component.audioSource));
  const component = page?.components.find(candidate => candidate.id === id);
  if (!page || !component?.audioSource || !componentActive(page, id)) return false;
  if (context.componentTargetAllowed?.(id, 'write') === false) return false;
  const owner = page.id + ':' + page.instance, sourceId = owner + ':' + id;
  if (operation === 'playAudio') {
    const selected = assetId || String(get(id, 'audioAsset') ?? '');
    if (!project.assets.some(asset => asset.kind === 'audio' && asset.id === selected)) throw new Error('音频素材不存在，原播放保持不变。');
    audioSources.play(sourceId, owner, { ...component.audioSource, assetId: selected, loop: get(id, 'audioLoop') === true, volume: Number(get(id, 'audioVolume')), fadeIn: Number(get(id, 'audioFadeIn')), fadeOut: Number(get(id, 'audioFadeOut')) }, elapsed, { restart: value });
  } else if (operation === 'pauseAudio') audioSources.pause(sourceId, value !== false, elapsed);
  else audioSources.stop(sourceId, elapsed, Number(get(id, 'audioFadeOut')));
  return true;
 };
 const audioAutoplay = new Map<string, { alive: () => boolean; asset: string }>();
 const autoplayAudio = (page: PreviewPage) => {
  const previous = readingPage; readingPage = page;
  try {
   for (const component of page.components) {
    if (!component.audioSource?.autoplay || !componentActive(page, component.id)) continue;
    const key = page.id + ':' + page.instance + ':' + component.id;
    const asset = String(get(component.id, 'audioAsset') ?? ''), previous = audioAutoplay.get(key);
    if (!asset || previous?.asset === asset && previous.alive()) continue;
    audioAutoplay.set(key, { alive: componentLease(page, component.id) ?? (() => pageIsOpen(page)), asset });
    try { context.audioSource!(component.id, 'playAudio', false); }
    catch (error) { incomplete(error instanceof Error ? error.message : String(error), { pageId: page.id, componentId: component.id }); }
   }
  } finally { readingPage = previous; }
 };
 context.ui = { get, setMany: setProperties, playSpine: (id, animation, loop, restart) => {
   const request = spineRequestForId(id); if (!request) return false;
   const followsLoop = propertySource(id, 'spineLoop')?.control?.mode === 'follow';
   const effectiveLoop = followsLoop ? get(id, 'spineLoop') : loop;
   if (followsLoop && effectiveLoop === undefined) return false;
   const next = playUiSpine(request, project.assets.find(a => a.id === request.assetId), animation, effectiveLoop, restart);
   if (!followsLoop && (!writableSource(id, 'spineLoop') || !writePropertyValue(id, 'spineLoop', next.loop))) return false;
   spineRequests.set(id, next); return true;
  }, pauseSpine: (id, paused) => { const request = spineRequestForId(id); if (!request) return false; spineRequests.set(id, pauseUiSpine(request, paused)); return true; }, video: (id, operation, value) => {
   const request = videoRequestForId(id); if (!request) return false;
   videoRequests.set(id, controlUiVideo(request, operation, value)); return true;
  }, getOption: (id, index, type) => {
  const control = effectiveControl(id); return control && readUiControlOption(control, index, type);
 }, editOptions: (id, operation, input) => {
  const control = effectiveControl(id); if (!control) return false;
  const next = editUiControlOptions(control, operation, input);
  if (next === undefined) optionOverrides.delete(id); else optionOverrides.set(id, next);
  return true;
 }, requestFocus: (id, focused) => {
  const control = controlDefinitions.get(id); if (!control?.textInput) return;
  const page = pageInstances().find(page=>pageIsOpen(page)&&page.components.some(component=>component.id===id));
  if (!page || focused && !canInputFocus(page, id)) return false;
  pendingInputFocus = { page, componentId: id, focused }; return true;
 }, getDefault: (id, property) => {
  return propertyDefaults[id]?.[property as UiProperty];
 }, resetProperty: (id, property) => {
  if (!uiPropertyWritable(property) || !Object.hasOwn(propertyDefaults[id] ?? {}, property)) return false;
  if (Object.hasOwn(uiLayoutPropertyFields, property) && uiLayoutProblem(componentById.get(id)!)) return false;
  const control = controlDefinitions.get(id), key = control && isUiControlValueProperty(property) ? uiControlPrimaryProperty(control) : property;
  const values = { ...overrides.get(id) }; delete values[key];
  if (property === 'spineAsset') delete values.spineSkin;
  if (control && isUiControlRangeProperty(property) && !effectiveControl(id, undefined, values)) return false;
  if (isUiAnimationProperty(property)) stopAnimation(id, property, false);
  overrides.set(id, values); if (property === 'active') refreshActivity(); if (property === 'visible' || property === 'active') prunePresets(); if (property === 'image') imageRequestForId(id); if (property === 'video' || property === 'videoLoop') videoRequestForId(id); if (property.startsWith('spine')) spineRequestForId(id); syncButtonStates(); return true;
 }, setRange: (id, range) => {
  const control = controlDefinitions.get(id); if (!control?.range || uiControlRangeProblem(control, range)) return false;
  const pending = { minimum: range.min, maximum: range.max, step: range.step }, parameters = new Map<string, VariableValue>();
  for (const [property, value] of Object.entries(pending)) {
   if (!writableSource(id, property)) return false;
   const source = propertySource(id, property); if (!source) continue;
   if (!source.control.parameterId) return false;
   if (parameters.has(source.control.parameterId) && parameters.get(source.control.parameterId) !== value) { sourceProblem(id, property, '范围的多项属性关联同一个参数，不能同时写入不同值。'); return false; }
   parameters.set(source.control.parameterId, value);
  }
  // Validation uses the final range and all changed sources before any write.
  if (!writeParameters(Object.fromEntries(parameters), undefined, { id, values: pending })) return false;
  const values = { ...overrides.get(id) };
  for (const [property, value] of Object.entries(pending)) { if (propertySource(id, property)) delete values[property]; else values[property] = value; }
  overrides.set(id, values);
  return true;
 }, resetRange: id => {
  const control = controlDefinitions.get(id); if (!control?.range) return false;
  const values = { ...overrides.get(id) }; for (const property of Object.keys(uiControlRangeFields)) delete values[property];
  if (!effectiveControl(id, undefined, values)) return false;
  overrides.set(id, values); return true;
 }, stopAnimation, stopPlayback, set: (id, property, value, writeMode = 'override') => {
  if (property === 'spineSpeed') { const problem = uiSpineSpeedProblem(value); if (problem) { sourceProblem(id, property, problem); return false; } }
  if (!uiPropertyWritable(property) || !Object.hasOwn(propertyDefaults[id] ?? {}, property) || uiPropertyValueProblem(project, property, value) || !['override', 'source'].includes(writeMode) || !writableSource(id, property)) return false;
  if (Object.hasOwn(uiLayoutPropertyFields, property) && uiLayoutProblem(componentById.get(id)!)) return false;
  if (property === 'spineSkin' && uiSpineSkinProblem(project.assets.find(a => a.id === get(id, 'spineAsset')), value)) return false;
  const control = isUiControlValueProperty(property) || isUiControlRangeProperty(property) ? effectiveControl(id, isUiControlRangeProperty(property) ? { [property]: value! } : undefined) : undefined;
  if (isUiControlRangeProperty(property) && !control?.range) return false;
  const source = propertySource(id, property);
  if (isUiControlValueProperty(property)) {
   if (!control) return false;
   try { value = uiControlAssignedValue(control, property, value!); } catch { return false; }
   if (uiControlValueProblem(control, value!, Number(get(id, 'maxLength') ?? 200))) return false;
   property = uiControlPrimaryProperty(control);
   if (!source && writeMode === 'source') {
    if (control.pageOutput) { if (!context.pageInterface!.setOutput(control.pageOutput.pageId, control.pageOutput.parameterId, value!)) return false; }
    else if (control.parameterId) { if (!writeParameter(control.parameterId, value!)) return false; }
    else if (!control.preference || !setPreference(control.preference, value!, control.characterId)) return false;
    const values = overrides.get(id); if (values) delete values[property];
    syncInputFocus(); return true;
   }
  } else if (!source && writeMode === 'source') return false;
  if (!parameterWritesValid(source?.control.parameterId ? { [source.control.parameterId]: value! } : {}, { id, values: { [property]: value! } })) return false;
  if(!source && isUiAnimationProperty(property))stopAnimation(id,property,false);
  if (property === 'spineAsset' && get(id, property) !== value) overrides.set(id, { ...overrides.get(id), spineSkin: '' });
  if (!writePropertyValue(id, property, value!)) return false;
  if (property === 'image') imageRequestForId(id); if (property === 'video' || property === 'videoLoop') videoRequestForId(id); if (property.startsWith('spine')) spineRequestForId(id);
  if (property === 'active') refreshActivity();
  if (property === 'active' || property === 'visible') prunePresets();
  if (property === 'visible' || property === 'enabled' || property === 'active') syncButtonStates(); else syncInputFocus(); return true;
 }, reset: id => {
  if (!all.some(c => c.id === id)) return false;
  const oldSpine = spineRequests.get(id);
  stopAnimation(id, 'all', false); overrides.delete(id); optionOverrides.delete(id); imageRequestForId(id);
  const request = videoRequestForId(id); if (request?.assetId) videoRequests.set(id, controlUiVideo(request, 'play', true));
  spineRequests.delete(id); const initialSpine = spineRequestForId(id); if (initialSpine) spineRequests.set(id, resetUiSpine(oldSpine, initialSpine));
  refreshActivity(); prunePresets(); syncButtonStates(); return true;
 } };
 const activityParameters = new Set(all.map(component => component.propertyControls?.active?.parameterId).filter(Boolean));
 const activityPreferences = new Set(all.map(component => component.propertyControls?.active?.preference).filter(Boolean));
 const activeAtoms = all.flatMap(component => component.propertyControls?.active?.stack ? uiValueSourceAtoms(component.propertyControls.active.stack.base) : []);
 const activityPageStacks = activeAtoms.some(atom => atom.kind === 'pageState');
 for (const atom of activeAtoms) {
  if (atom.kind === 'variable') activityParameters.add(atom.variableId);
  if (atom.kind === 'preference') activityPreferences.add(atom.key);
 }
 const activities = new WeakMap<PreviewPage, { index: ReturnType<typeof createUiComponentStateIndex>; states: ReturnType<ReturnType<typeof createUiComponentStateIndex>['resolve']>; epochs: Map<string, number> }>();
 const activityFor = (page: PreviewPage) => {
  const existing = activities.get(page); if (existing) return existing;
  const index = createUiComponentStateIndex(page.components), activity = { index, states: withPageReader(page, () => index.resolve({ active: component => get(component.id, 'active') !== false })), epochs: new Map<string, number>() };
  activities.set(page, activity); return activity;
 };
 const runtimeObjects = new Map(project.gameRuntime?.objects.map(object => [object.id, object] as const));
 const observedRuntimeActivity = new Map<string, boolean>();
 runtimeActivity = id => {
  const object = runtimeObjects.get(id);
  if (!object || object.enabled === false) return false;
  if (!object.uiObjectId) return true;
  const canvas = gameCanvas ?? (root.id === persistentPage?.id ? root : undefined);
  return !!canvas && activityFor(canvas).states.get(object.uiObjectId)?.active === true;
 };
 const componentActive = (page: PreviewPage, id: string) => page === gameHost ? gameRunning && runtimeActivity!(id) : page === stagePage && id.startsWith('stage:') ? !!stageObjects?.active(id) : activityFor(page).states.get(id)?.active === true;
 const refreshGameRuntimeActivity = () => {
  const resumed = new Set<string>();
  for (const [id, object] of runtimeObjects) {
   if (!object.uiObjectId) continue;
   const active = runtimeActivity!(id);
   if (active && observedRuntimeActivity.get(id) !== true) resumed.add(id);
   observedRuntimeActivity.set(id, active);
  }
  if (resumed.size) applySettingEffects(gameSettings.initial(context.variables, resumed));
  if (gameHost) for (const instance of Object.values(componentRuntime.instances)) if (instance.identity.pageId === gameHost.id && instance.identity.pageToken === gameHost.instance) {
   componentRuntime = setComponentRuntimeActive(componentRuntime, instance.identity, componentActive(gameHost, instance.identity.hostId));
  }
 };
 context.uiObjectReferences = previewUiObjectReferences<PreviewPage>(authoredProject, {
  owner: () => {
   const page = activeRunner?.owner;
   return page && !page.closing && pageIsOpen(page) && !activeRunner?.cancelled && activeRunner?.lease?.() !== false ? page : undefined;
  },
  peers: page => page.projection.components,
  epochs: (page, id) => {
   if (!page.components.some(component => component.id === id)) return;
   const { epochs } = activityFor(page);
   return JSON.stringify([id, ...uiAncestors(page.projection.components, id).map(parent => parent.id)].map(identity => [identity, epochs.get(identity) ?? 0]));
  },
  multiple: owner => [root, ...openPages].some(page => page !== owner && page.id === owner.id && !page.closing && pageIsOpen(page)),
 });
 const customSoundOwners = new Map(project.ui.customPages.flatMap(page => page.components.map(component => [component.id,page.id] as const)));
 const audioAssets = new Set(project.assets.filter(asset => asset.kind === 'audio').map(asset => asset.id));
 const currentPageSounds = (page: PreviewPage) => pageSoundSetting(authoredProject, page.id);
 const inheritedSound = (component: UiComponent, property: 'hoverSound' | 'clickSound') => {
  const field = property === 'hoverSound' ? 'hoverSoundId' : 'clickSoundId';
  if (component[field] !== undefined) return;
  const owner = component.page === 'custom' ? customSoundOwners.get(component.id) ?? initialPageId : 'ui:' + component.page;
  const page = statePage(owner); if (!page) return;
  const id = currentPageSounds(page)[field]; return id && audioAssets.has(id) ? id : '';
 };
 const indicatorStates = (page: PreviewPage) => {
  if (!hostPage(page, 'say') || !page.projection.components.some(component => component.dialogueIndicator)) return;
  const previous = readingPage; readingPage = page;
  try {
   const activity = activityFor(page);
   return activity.index.resolve({active: component => activity.states.get(component.id)?.active, visible: component => get(component.id,'visible') !== false});
  } finally { readingPage = previous; }
 };
 const componentLease = (page: PreviewPage | undefined, ...ids: (string | undefined)[]) => {
  if (!page || !ids.some(Boolean)) return;
  const activity = activityFor(page), epochs = ids.flatMap(id => id ? [[id, activity.epochs.get(id) ?? 0] as const] : []);
  return () => pageIsOpen(page) && epochs.every(([id, epoch]) => componentActive(page, id) && (activity.epochs.get(id) ?? 0) === epoch);
 };
 const mediaOwner = (page: PreviewPage, component: UiComponent): MediaOwner => ({ instance: page.instance, pageId: page.id, lease: componentLease(page, component.id) });
 const refreshProjection = (page: PreviewPage) => {
  const authored = page.id === initialPageId ? initialSource : uiPageComponents(authoredProject, page.id);
  if (!authored.some(component => component.controller || component.scriptBehaviors?.some(behavior => behavior.definition))) return;
  const projection = resolveUiControllerPage(authoredProject, authored, page.id, { active: component => get(component.id, 'active') !== false });
  page.projection = projection;
  page.components = projectUiObjectComponents([...(page.nativeLayout?.components ?? []), ...projection.components]);
  const freshDefaults = uiPropertyDefaults(project, page.components);
  for (const component of page.components) {
   componentById.set(component.id, component); propertyDefaults[component.id] = freshDefaults[component.id]; propertySourceCache.delete(component.id);
   controlDefinitions.set(component.id, uiControlDefinition(project, component));
   const binding = uiAssetBinding(project, component); if (binding) assetBindings.set(component.id, binding); else assetBindings.delete(component.id);
   propertyFallbacks.set(component.id, Object.fromEntries((Object.keys(uiProperties) as UiProperty[]).map(property => [property, uiPropertyFallbacks(component, property)])));
   const index = all.findIndex(item => item.id === component.id); if (index >= 0) all[index] = component;
  }
  stateSources = uiObjectStateSources(all); behaviorPages.delete(page);
  if (page.confirmation || page.backdrop) {
   const parts = previewConfirmationParts(project, projection.components, page.id, page.confirmation?.motion);
   if (page.confirmation) page.confirmation = parts;
   if (page.backdrop) page.backdrop = parts;
  }
 };
 const refreshActivity = () => {
  let changed = false;
  for (const page of pageInstances().filter(pageIsOpen)) {
   const activity = activityFor(page), previous = activity.states, oldPage = readingPage; readingPage = page;
   try { activity.states = activity.index.resolve({ active: component => get(component.id, 'active') !== false }); } finally { readingPage = oldPage; }
   if ([...activity.states].some(([id, state]) => state.active !== previous.get(id)?.active)) refreshProjection(page);
   for (const instance of Object.values(componentRuntime.instances)) if (instance.identity.pageId === page.id && instance.identity.pageToken === page.instance) {
    componentRuntime = setComponentRuntimeActive(componentRuntime, instance.identity, componentActive(page, instance.identity.hostId));
   }
   for (const [id, value] of activity.states) if (previous.get(id)?.active && !value.active) {
    audioSources.stop(page.id + ':' + page.instance + ':' + id, elapsed);
    activity.epochs.set(id, (activity.epochs.get(id) ?? 0) + 1); changed = true;
    const image = imageRequests.get(id); if (image?.pageInstance === page.instance) imageRequests.set(id, uiImageRequest(image, '', page.instance));
    const video = videoRequests.get(id); if (video?.pageInstance === page.instance) videoRequests.set(id, uiVideoRequest(video, '', video.loop, page.instance));
    const spine = spineRequests.get(id); if (spine?.pageInstance === page.instance) spineRequests.set(id, uiSpineRequest(spine, undefined, {}, page.instance));
   }
   if (options.timed) autoplayAudio(page);
  }
  refreshGameRuntimeActivity();
  if (!changed) return;
  for (const task of [...tasks.values()]) if (task.lease?.() === false) finishTask(task.handle, 'cancelled', 'componentInactive');
  for (const runner of [...runners]) if (runner.lease?.() === false) cancelRunner(runner, '所属对象或组件已停用。');
  for (const animation of [...animations.values()]) if (animation.sourceRunner?.lease?.() === false || animation.owner && animation.owner.components.some(component => component.id === animation.id) && !componentActive(animation.owner, animation.id)) {
   if (animation.sourceRunner && animation.done) cancelRunner(animation.sourceRunner, '动画目标已停用。');
   animations.delete(animationKey(animation.id, animation.property));
  }
  for (const [event, alive] of stageLeases) if (!alive()) event.cancelledAt ??= elapsed;
  if (musicOwner?.lease?.() === false || musicOwner?.hold?.active() === false) { musicOwner?.hold?.release(elapsed); music = { ...music, playback: undefined }; musicOwner = undefined; }
  if (voiceOwner?.lease?.() === false) { voice = { ...voice, playback: undefined }; voiceOwner = undefined; }
  for (const page of [...openPages].reverse()) if (page.callerAlive?.() === false) { page.resume = undefined; finishPage(page, completionFor(page, '', 'parentClosed')); }
  syncButtonStates();
 };
 const ownVisible = (component: UiComponent, page?: PreviewPage) => {
  if (page?.managed.disabledWidgets.has(component.id) || managedData(page, component.id)?.value.visible === false) return false;
  if (page && !uiComponentContextAvailable(component, componentContextFor(page))) return false;
  const groups = page?.confirmation?.cancelGroups;
  if (groups?.has(component.id)) {
   const label = groups.get(component.id);
   if (page!.canCancel === false || label && !String(get(label, 'text') ?? '').trim()) return false;
  }
  return (page ? componentActive(page, component.id) : get(component.id, 'active') !== false) && get(component.id, 'visible') !== false;
 };
 const visible = (component: UiComponent, page?: PreviewPage) => {
  for (let item: UiComponent | undefined = component, depth = 0; item; depth++) {
   if (depth > 32 || !ownVisible(item, page)) return false;
   item = componentById.get(item.objectId ?? item.parentId ?? '');
  }
  return true;
 };
 const actionContextAvailable = (action: UiComponent['action'], page?: PreviewPage) => {
  if (action !== 'advanceDialogue' && action !== 'confirmYes' && action !== 'confirmNo') return true;
  if (!page || !pageIsOpen(page) || !interactivePages().includes(page) || page.closing || page.closeRequest) return false;
  if (action === 'advanceDialogue') return host === 'story' && hostPage(page, 'say') && (!storyBeat || storyBeat.page === page && !!storyBeat.beat.lineId);
  return !!page.confirmation || !!page.dataDialog;
 };
 const ownEnabled = (component: UiComponent, page = sourcePageFor(component.id)) => get(component.id, 'enabled') !== false && actionContextAvailable(mainButtonAction(component), page);
 const enabled = (component: UiComponent, page = sourcePageFor(component.id)) => ownEnabled(component, page) && uiAncestors(all, component.id).every(parent => ownEnabled(parent, page));
 const ownImageState = (component: UiComponent, page: PreviewPage): import('./model').UiButtonState => !ownEnabled(component, page) || get(component.id, 'readOnly') === true ? 'disabled' : buttonStates.get(component.id)?.held && buttonStates.get(component.id)?.hover ? 'pressed' : get(component.id, 'selected') === true ? 'selected' : buttonStates.get(component.id)?.hover ? 'hover' : 'idle';
 const imageStateFor = (page: PreviewPage) => uiVisualStateResolver(componentById, stateSources, component => ownImageState(component, page), component => ownVisible(component, page));
 const imageRequestForId = (id: string, owner?: PreviewPage): UiImageRequest | undefined => {
  const component = componentById.get(id); if (component?.kind !== 'image') return;
  const page = owner ?? pageInstances().find(page => pageIsOpen(page) && page.components.some(c => c.id === id)); if (!page) return;
  if (!componentActive(page, id)) return imageRequests.get(id);
  const list = managedData(page, id)?.value;
  const base = list?.visible === false ? '' : list?.image !== undefined ? list.image ?? '' : String(get(id, 'image') ?? '');
  const assetId = list?.visible === false ? '' : uiImageAsset({ ...component, assetId: base, ...(list?.image !== undefined ? { skin: undefined } : {}) }, imageStateFor(page)(component));
  const request = uiImageRequest(imageRequests.get(id), assetId, page.instance, base); imageRequests.set(id, request); return request;
 };
 const videoRequestForId = (id: string, owner?: PreviewPage): UiVideoRequest | undefined => {
  const component = componentById.get(id); if (component?.kind !== 'video') return;
  const page = owner ?? pageInstances().find(page => pageIsOpen(page) && page.components.some(c => c.id === id)); if (!page) return;
  if (!componentActive(page, id)) return videoRequests.get(id);
  const request = suspendUiVideo(uiVideoRequest(videoRequests.get(id), String(get(id, 'video') ?? ''), get(id, 'videoLoop') !== false, page.instance), !layers().includes(page) || !visible(component, page) || !!geometryFor(id)?.clippedOut);
  videoRequests.set(id, request); return request;
 };
 const spineRequestForId = (id: string, owner?: PreviewPage): UiSpineRequest | undefined => {
  const component = componentById.get(id); if (component?.kind !== 'spine') return;
  const page = owner ?? pageInstances().find(page => pageIsOpen(page) && page.components.some(c => c.id === id)); if (!page) return;
  if (!componentActive(page, id)) return spineRequests.get(id);
  const asset = project.assets.find(a => a.id === get(id, 'spineAsset') && a.kind === 'spine');
  const speed = get(id, 'spineSpeed'), speedProblem = uiSpineSpeedProblem(speed);
  if (speedProblem) {
   sourceProblem(id, 'spineSpeed', speedProblem); spineProblems.set(id, speedProblem);
   // Preserve any previous request; never turn an invalid source into speed 1.
   return;
  }
  spineProblems.delete(id);
  const settings = { ...component.spine, animation: asset?.id === component.assetId ? component.spine?.animation : undefined,
   skin: String(get(id, 'spineSkin') ?? ''), loop: get(id, 'spineLoop') !== false, speed: speed as number };
  const request = suspendUiSpine(uiSpineRequest(spineRequests.get(id), asset, settings, page.instance), !layers().includes(page) || !visible(component, page) || !!geometryFor(id)?.clippedOut);
  spineRequests.set(id, request); return request;
 };
 const syncSpineRequests = () => { for (const page of pageInstances()) if (pageIsOpen(page)) for (const component of page.components) if (component.kind === 'spine') spineRequestForId(component.id, page); };
 const syncVideoRequests = () => { for (const page of pageInstances()) if (pageIsOpen(page)) for (const component of page.components) if (component.kind === 'video') videoRequestForId(component.id, page); };
 const syncImageRequests = () => { for (const page of pageInstances()) if (pageIsOpen(page)) for (const component of page.components) if (component.kind === 'image') imageRequestForId(component.id, page); };
 const canInputFocus = (page: PreviewPage, id: string) => {
  const component = componentById.get(id);
  return !!component && pageIsOpen(page) && interactivePages().includes(page) && !detailPage() && visible(component, page) && !geometryFor(id)?.clippedOut && enabled(component, page) && get(id, 'readOnly') !== true;
 };
 const inputFocusFeedback = (page: PreviewPage, componentId: string, focused: boolean) => {
  inputFocusCommand = { sequence: ++inputFocusSequence, pageId: page.id, pageInstance: page.instance, componentId, focused, active: inputFocus && { componentId: inputFocus.componentId, pageInstance: inputFocus.page.instance } };
 };
 const syncInputFocus = () => {
  if (pendingInputFocus && (!pageIsOpen(pendingInputFocus.page) || pendingInputFocus.focused && !canInputFocus(pendingInputFocus.page, pendingInputFocus.componentId))) pendingInputFocus = undefined;
  if (inputFocus && !canInputFocus(inputFocus.page, inputFocus.componentId)) { const previous = inputFocus; inputFocus = undefined; inputFocusFeedback(previous.page, previous.componentId, false); }
 };
 const applyInputFocus = () => {
  syncInputFocus();
  const request = pendingInputFocus; pendingInputFocus = undefined;
  if (!request) return;
  if (request.focused) inputFocus = { page: request.page, componentId: request.componentId };
  else if (inputFocus?.page === request.page && inputFocus.componentId === request.componentId) inputFocus = undefined;
  inputFocusFeedback(request.page, request.componentId, request.focused);
 };
 const syncButtonStates=()=>{for(const [id,state] of buttonStates){const c=state.page.components.find(c=>c.id===id);if(!c||!pageIsOpen(state.page)||!interactivePages().includes(state.page)||detailPage()||!visible(c,state.page)||geometryFor(id)?.clippedOut||!enabled(c,state.page))buttonStates.delete(id);}syncInputFocus();};
 /** Build media requests and focus decisions against the final candidate. Pure
  * request constructors may reject metadata; no live request is replaced yet. */
 const preparePropertyBatchEffects = (parameters: Record<string, VariableValue>, target: PendingProperties, preferences: PendingPreferences) => {
  const raw = propertyCandidates(parameters, target, preferences), previous = propertyCandidates({}, undefined, new Map());
  const pages = pageInstances().filter(pageIsOpen), displayed = layers(), interactive = interactivePages();
  const geometry = new Map<string, UiLayoutGeometry>(), previousGeometry = new Map<string, UiLayoutGeometry>();
  const pageGeometry = new Map<number, Map<string, UiLayoutGeometry>>(), previousPageGeometry = new Map<number, Map<string, UiLayoutGeometry>>();
  const ownShown = (component: UiComponent, page?: Pick<PreviewPage, 'instance'>, read = raw) => {
   const owner = page && pages.find(candidate => candidate.instance === page.instance);
   return (!owner || uiComponentContextAvailable(component, componentContextFor(owner))) && read(component.id, 'active') !== false && read(component.id, 'visible') !== false;
  };
  const shown = (component: UiComponent, page: Pick<UiPropertyBatchMediaPage, 'components' | 'instance'>, read = raw) => ownShown(component, page, read) && uiAncestors(page.components, component.id).every(parent => ownShown(parent, page, read));
  const usable = (component: UiComponent, read = raw) => read(component.id, 'enabled') !== false && uiAncestors(all, component.id).every(parent => read(parent.id, 'enabled') !== false);
  // Individually finite values may still overflow when scaled by a parent or
  // composed into a transform. Reject the candidate before changing live state.
  const measure = (source: UiComponent[], page?: PreviewPage, read = raw, measured = geometry, validate = true) => {
   const components = source.map(component => {
    const candidate = { ...component, layout: component.layout ? { ...component.layout } : undefined };
    for (const property of ['x', 'y', 'width', 'height', ...Object.keys(uiLayoutPropertyFields)] as UiProperty[]) {
     const value = read(component.id, property); if (value !== undefined) applyUiPropertySnapshot(candidate, property, value);
    }
    return applyUiPresetSample(candidate, presetSample(page?.presets.get(component.id)));
   });
   const layouts = resolveUiLayout(components, project, component => ownShown(component, page, read));
   for (const [id, layout] of layouts) {
    if (validate && !finiteUiGeometry(layout)) throw new Error('本次设置后的布局超出可计算范围；请缩小位置、尺寸、旋转或缩放数值。');
    measured.set(id, layout);
   }
   return layouts;
  };
  for (const page of pages) withPageReader(page, () => {
   pageGeometry.set(page.instance, measure(page.components, page));
   previousPageGeometry.set(page.instance, measure(page.components, page, previous, previousGeometry, false));
  });
  // Addressing an unopened page must not create a page instance, but its new
  // layout still needs to be renderable when that page is later displayed.
  for (const id of pendingPropertyTargets(target).keys()) {
   if (geometry.has(id)) continue;
   const component = componentById.get(id)!;
   const custom = component.page === 'custom' ? project.ui.customPages.find(page => page.components.some(item => item.id === id))?.id : undefined;
   const components = projectUiObjectComponents(pageProjection(custom ?? 'ui:' + component.page).components);
   if (components.some(item => item.id === id)) measure(components);
  }
  const cancelButtons = new Set<string>(), previousCancelledButtons = new Set<string>();
  for (const [id, state] of buttonStates) {
   const component = componentById.get(id);
   if (!component || !pageIsOpen(state.page) || !interactive.includes(state.page) || detailPage() || !shown(component, state.page) || pageGeometry.get(state.page.instance)?.get(id)?.clippedOut || !usable(component)) cancelButtons.add(id);
   if (!component || !pageIsOpen(state.page) || !interactive.includes(state.page) || detailPage() || !shown(component, state.page, previous) || previousPageGeometry.get(state.page.instance)?.get(id)?.clippedOut || !usable(component, previous)) previousCancelledButtons.add(id);
  }
  const imageState = (read: typeof raw, cancelled: Set<string>) => (component: UiComponent, page: UiPropertyBatchMediaPage) => uiVisualStateResolver(componentById, stateSources, target => {
   const state = cancelled.has(target.id) ? undefined : buttonStates.get(target.id);
   return read(target.id, 'enabled') === false || read(target.id, 'readOnly') === true ? 'disabled' : state?.held && state.hover ? 'pressed' : read(target.id, 'selected') === true ? 'selected' : state?.hover ? 'hover' : 'idle';
  }, source => ownShown(source, page, read))(component);
  const { images, videos, spines } = prepareUiPropertyBatchMedia(project, pages.map(page => ({ components: page.components, instance: page.instance, displayed: displayed.includes(page), saveMode: page.saveMode })), target,
   { read: previous, geometry: previousGeometry, pageGeometry: previousPageGeometry, shown: (component, page) => shown(component, page, previous), imageState: imageState(previous, previousCancelledButtons) },
   { read: raw, geometry, pageGeometry, shown, imageState: imageState(raw, cancelButtons) }, { images: imageRequests, videos: videoRequests, spines: spineRequests });
  const focusAvailable = (request: { page: PreviewPage; componentId: string }) => {
   const component = componentById.get(request.componentId);
   return !!component && pageIsOpen(request.page) && interactive.includes(request.page) && !detailPage() && shown(component, request.page)
    && !pageGeometry.get(request.page.instance)?.get(request.componentId)?.clippedOut && usable(component) && raw(request.componentId, 'readOnly') !== true;
  };
  return { images, videos, spines, cancelButtons, clearPendingFocus: !!pendingInputFocus && (!pageIsOpen(pendingInputFocus.page) || pendingInputFocus.focused && !focusAvailable(pendingInputFocus)), clearFocus: !!inputFocus && !focusAvailable(inputFocus) };
 };
 const setPreference = (key: PlayerPreference, value: VariableValue | undefined, character = '') => {
  const binding = gameSettings.binding(key, character);
  if (value === undefined || !(binding ? validGameRuntimeValue(key, value) : validPlayerPreference(key, value)) || key === 'characterVolume' && character && !project.characters.some(c => c.id === character)) return false;
  if (binding) return binding.source === 'parameter' && writeParameter(binding.parameterId, value);
  if (project.gameRuntime && currentComponent()) return false;
  if (key === 'characterVolume') context.characterVolumes![character] = Number(value); else context.preferences![key] = value;
  if (activityPreferences.has(key)) refreshActivity();
  prunePresets(); pruneClickPlans();
  return true;
 };
 context.setPreference = setPreference;
 if (project.gameRuntime) context.getPreference = (key, character = '') => {
  if (currentComponent()) {
   const binding = gameSettings.binding(key, character);
   if (binding?.source !== 'parameter' || context.componentRuntime?.variableAllowed?.(binding.parameterId, 'read') === false) return;
  }
  return (key === 'characterVolume' ? context.characterVolumes?.[character] : context.preferences?.[key]) ?? project.playerDefaults?.[key] ?? playerPreferences[key]?.initial;
 };
 const flush = () => {
  if (flushing || runDepth) return;
  flushing = true;
  try { while (resumes.length && !exhausted) resumes.shift()!(); } finally { flushing = false; }
 };
 const removePreset = (page: PreviewPage, identity: string, playback: PreviewPreset) => {
  if (page.presets.get(identity) !== playback) return;
  page.presets.delete(identity);
  if (!page.presets.size) presetPages.delete(page);
  if (timedWaits.get(playback.runner)?.preset === playback) {
   timedWaits.delete(playback.runner);
   resumes.push(() => drive(playback.runner));
  }
 };
 const releasePresets = (matches: (playback: PreviewPreset, target: PreviewPage, identity: string) => boolean) => {
  for (const page of presetPages) for (const [identity, playback] of page.presets) if (matches(playback, page, identity)) removePreset(page, identity, playback);
 };
 const presetTargetVisible = (page: PreviewPage, identity: string) => {
  const previous = readingPage; readingPage = page;
  try {
   const target = componentById.get(identity);
   return !!target && componentActive(page, identity) && [target, ...uiAncestors(page.components, identity)].every(component => get(component.id, 'visible') !== false);
  } finally { readingPage = previous; }
 };
 const prunePresets = () => releasePresets((playback, page, identity) => !pageIsOpen(page) || playback.runner.cancelled === true || playback.runner.lease?.() === false || !presetTargetVisible(page, identity));
 const pruneClickPlans = () => {
  if (!clickReservations.size && !planRunners.size && !interactionCallers.size && !openPages.some(page => page.dataDialog)) return;
  for (const reservation of clickReservations.values()) if (!reservation.alive()) reservation.release();
  for (const caller of [...interactionCallers]) if (caller.lease?.() === false) cancelRunner(caller);
  for (const runner of [...planRunners]) if (!runner.lease?.()) cancelRunner(runner, '原按钮、页面实例或调用任务已失效，已中止等待中的点击步骤。');
  for (const page of [...openPages].reverse()) if (page.confirmation && !page.closing && page.callerAlive?.() === false) { page.resume = undefined; finishPage(page, completionFor(page, '', 'parentClosed')); }
 };
 const cancelRunner = (runner: Runner, reason = '所属生命周期结束或任务已取消，未继续后续步骤。') => {
  if (runner.cancelled) return;
  if (runner.taskHandle && !blueprintTaskFinished(tasks.get(runner.taskHandle)?.status ?? 'missing')) { finishTask(runner.taskHandle, 'cancelled', 'ownerClosed'); return; }
  taskReady.delete(runner); taskWaits.delete(runner);
  runner.cancel(reason);
  runner.cancelled = true;
  const stopped = runner.onStopped; runner.onStopped = undefined; stopped?.();
  timedWaits.delete(runner); releasePresets(playback => playback.runner === runner); running.delete(runner.label); runners.delete(runner); interactionCallers.delete(runner);
  // Close the active generator at drive's next safe checkpoint instead of
  // re-entering it from a nested on-show callback.
  if (!runner.executing) { runner.iterator.return(); resumes.push(...runner.deferred ?? []); runner.deferred = []; }
 };
 const confirmHost = (page: PreviewPage) => !!page.confirmation;
 const closePresetPolicy = (pageId: string) => {
  const cached = presetClosePages.get(pageId); if (cached) return cached;
  const handlers = uiPageLifecycleHandlers(project, pageId, 'closeRequested');
  const plan = handlers.length ? presetClosePlan ??= uiAnimationPresetClosePlan(project) : undefined;
  const policy = { locks: !!plan?.entries.some(([graphId, nodeId]) => handlers.some(handler => handler.graphId === graphId && handler.nodeId === nodeId)), problem: undefined as string | undefined };
  if (!policy.locks && plan?.problems.length) {
   const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
   const problems = new Map(plan.problems.map(problem => [problem.nodeId, problem.message]));
   let plays = false;
   for (const handler of handlers) {
    const graph = graphs.get(handler.graphId); if (!graph) continue;
    const entry = graph.nodes.find(node => node.id === handler.nodeId);
    if (entry) visitBlueprintOperationClosure(project, graph, entry, (_owner, node, executing) => {
     if (executing && node.type === 'playUiAnimationPreset') plays = true;
     policy.problem ??= problems.get(node.id);
    }, { followTasks: true });
   }
   if (!plays) policy.problem = undefined;
  }
  presetClosePages.set(pageId, policy); return policy;
 };
 const completionFor = (page: PreviewPage, result: string, reason: UiPageReason, supplied: Record<string, PageValue> = {}, actionId?: string): PreviewInteractionCompletion => {
  const completion: PreviewInteractionCompletion = uiPageCompletion(project, page.id, result, reason, supplied);
  const authored = usesAuthoredDialogInterface(project.ui.pageInterfaces?.[page.id]);
  if (page.dataDialog || actionId !== undefined || authored && page.confirmation) {
   if (actionId !== undefined) completion.actionId = actionId;
   else if (reason === 'completed') completion.actionId = dialogRoleActionId(project, page.id, 'accept');
   else if (reason === 'cancelled') completion.actionId = dialogRoleActionId(project, page.id, 'cancel');
  }
  const resultId = confirmationResultOutputId(project, page.id);
  if ((!page.dataDialog || !authored && page.id === defaultConfirmationPageId) && isConfirmationPage(project, page.id) && resultId && uiPageInterface(project, page.id)?.outputs.some(output => output.id === resultId && output.dataType === 'boolean')) {
   completion.outputs = { ...completion.outputs, [resultId]: reason === 'completed' && (!completion.actionId || completion.actionId === dialogRoleActionId(project, page.id, 'accept')) };
  }
  return completion;
 };
 const finishPage = (page: PreviewPage, result: PreviewUiResult, done: (closed: boolean) => void = () => {}, force = true) => {
  if (!pageIsOpen(page)) { done(true); return; }
  page.closing = true;
  let notification = result && typeof result === 'object' ? result : completionFor(page, typeof result === 'string' ? result : '', result === false ? 'cancelled' : 'completed', page.outputs);
  const finish = () => {
   if (!pageIsOpen(page) || page.componentClosing) { done(true); return; }
   page.componentClosing = true;
   trace?.record(activeRunner?.traceStack() ?? [], { kind: 'page', pageId: page.id, pageInstance: page.instance, reason: '页面关闭：' + notification.reason, value: notification.result, available: true });
   for (const child of [...openPages].reverse()) if (child.parent === page) finishPage(child, completionFor(child, '', 'parentClosed'));
   const beforeCloseOutputs = page.outputs;
   sequence(behaviorSteps(page, 'hide'), page);
   if (page === stagePage) {
    stageFinished ??= notification.result === 'success' || notification.result === 'failure' ? notification.result : 'cancelled';
    stageObjects?.close();
   }
   const changedOutputs = Object.fromEntries(Object.entries(page.outputs).filter(([key, value]) => value !== beforeCloseOutputs[key]));
   notification = completionFor(page, notification.result, notification.reason, { ...notification.outputs, ...changedOutputs }, notification.actionId);
   componentRuntime = closeComponentRuntimePage(componentRuntime, page.id, page.instance);
   if (page === root) rootOpen = false;
   else if (page !== gameCanvas) openPages.splice(openPages.indexOf(page), 1);
   audioSources.close(page.id + ':' + page.instance, elapsed);
   page.focused = false; page.closeRequest = undefined;
   const ids = new Set(page.components.map(component => component.id));
   for (const task of [...tasks.values()]) if (task.owner === page) finishTask(task.handle, 'cancelled', 'ownerClosed');
   for (const runner of [...runners]) if (runner.owner === page) cancelRunner(runner, '页面实例关闭：' + notification.reason + '；未继续后续步骤。');
   releasePresets((playback, target) => target === page || playback.runner.owner === page);
   for (const event of stageEvents) if (stageOwners.get(event) === page) event.cancelledAt ??= elapsed;
   for (const [key, animation] of animations) if (ids.has(animation.id) || animation.owner === page) { animations.delete(key); if (animation.done) resumes.push(animation.done); }
   for (const id of ids) { if (![root, ...openPages].some(other => pageIsOpen(other) && other.id === page.id)) { overrides.delete(id); optionOverrides.delete(id); } imageRequests.delete(id); videoRequests.delete(id); spineRequests.delete(id); spineProblems.delete(id); }
   pageResults.push({ pageId: page.id, instance: page.instance, ...notification });
   syncButtonStates(); page.gallery = { pages: {} }; page.timers = [];
   const resume = page.resume; page.resume = undefined;
   dispatchLifecycle(page, 'closed', notification, () => {
    const restoreOwner = () => { syncTimers(); done(true); };
    if (resume && confirmHost(page)) {
     resumes.push(() => { try { resume(notification); } finally { restoreOwner(); } });
    } else {
     if (resume) resumes.push(() => resume(notification));
     restoreOwner();
    }
   });
  };
  if (!force && page.focused) { page.focused = false; dispatchLifecycle(page, 'focusLost', undefined, ok => { if (ok || !pageIsOpen(page)) finish(); else { page.closing = false; syncPageFocus(); done(false); } }); }
  else finish();
 };
 const close = (pageId: string, result: string, reason: UiPageReason = 'completed', supplied: Record<string, PageValue> = {}, done: (closed: boolean) => void = () => {}, page = statePage(pageId), actionId?: string) => {
  if (!page || page === gameCanvas || !pageIsOpen(page) || page.closing || page.closeRequest) { done(false); return; }
  let proposed: UiPageCompletion;
  try { proposed = completionFor(page, result, reason, { ...page.outputs, ...supplied }, actionId); }
  catch (error) { incomplete(error instanceof Error ? error.message : String(error), { pageId }); done(false); return; }
  const policy = closePresetPolicy(pageId);
  if (policy.problem) { incomplete(policy.problem, { pageId, pageInstance: page.instance }); done(false); return; }
  const requestId = ++page.requestSerial;
  const reject = () => { releasePresets(playback => playback.closeRequest?.page === page && playback.closeRequest.id === requestId); done(false); };
  page.closeRequest = { id: requestId, prevented: false, preset: policy.locks };
  dispatchLifecycle(page, 'closeRequested', proposed, ok => {
   const request = page.closeRequest;
   if (!pageIsOpen(page) || request?.id !== requestId) { reject(); return; }
   page.closeRequest = undefined;
   if (!ok || request.prevented) { reject(); return; }
   try {
    const completion = completionFor(page, result, reason, { ...page.outputs, ...supplied }, actionId);
    const finish = () => finishPage(page, completion, closed => closed ? done(true) : reject(), false), motion = motionFor(page);
    if (motion && motion.duration > 0) {
     page.closing = true; page.exit = { at: elapsed + motion.duration, progress: motionProgress(page), finish }; syncButtonStates();
    } else finish();
   }
   catch (error) { incomplete(error instanceof Error ? error.message : String(error), { pageId }); reject(); }
  }, requestId);
 };
 const finishDialog = (page: PreviewPage, actionId: string, outputs: Record<string, PageValue>, done: (closed: boolean) => void = () => {}) => {
  const action = dataDialogActions(project, page.id).find(action => action.id === actionId);
  if (!action || !isConfirmationPage(project, page.id) || !pageIsOpen(page)) throw new Error('弹窗结果或原页面实例已失效，未关闭其他页面。');
  for (const [key, value] of Object.entries(outputs)) {
   const port = uiPageInterface(project, page.id)?.outputs.find(port => port.id === key);
   if (!port || !validUiPageParameterValue(port.dataType, value)) throw new Error('弹窗结果的输出已不存在或类型不符：' + key);
   checkedUiValue(project, port.dataType, value);
  }
  close(page.id, '', action.role === 'cancel' ? 'cancelled' : 'completed', outputs, done, page, actionId);
 };
 const storySurface = (page: PreviewPage) => host === 'story' && (page === root || page === storyBeat?.page)
  && (hostPage(page, 'say') || hostPage(page, 'choice'));
 const menuShortcut = theme.menuShortcutPage && uiMenuShortcut(theme);
 const hasMenuShortcut = (page: PreviewPage) => !!menuShortcut && storySurface(page) && active() === page && !page.closing && !page.closeRequest;
 const canGoBack = (page: PreviewPage) => hasMenuShortcut(page) || page.opening.closeOnEscape
  && (!page.id.startsWith('ui:') || confirmHost(page) || page.mode === 'menu' || page.nativeLayout && page.nativeLayout.kind !== 'shortcut');
 const isPanelChild = (page: PreviewPage) => page.mode === 'menu' && !!page.enteredFrom && page.enteredFrom === page.parent?.id && !page.interfaceCall;
 const cancel = (page: PreviewPage) => {
  if (confirmHost(page)) close(page.id, '取消', 'cancelled', {}, undefined, page);
  else if (isPanelChild(page)) close(page.id, '', 'cancelled', {}, undefined, page);
  else if (hostPage(page, 'voiceSettings') && uiActionAvailable(theme, 'preferences')) navigate('ui:preferences');
  else if (page.mode === 'menu' || !page.systemRole && !page.id.startsWith('ui:')) close(page.id, page.systemRole || page.id.startsWith('ui:') ? '' : '取消', 'cancelled', {}, undefined, page);
  else if (uiPage(project, page.systemRole ? 'ui:' + page.systemRole : page.id)?.menuScreen) close(page.id, '', 'cancelled', {}, closed => { if (closed) navigate(returnPageId); }, page);
 };
 // Escape/right-click: a settings sub-page entered from 设置 steps back there;
 // one opened directly (for example by a blueprint menu call) closes like any menu.
 const back = (page: PreviewPage) => {
  if (menuShortcut && hasMenuShortcut(page)) {
   if (menuShortcut === 'save' || menuShortcut === 'load') navigate('ui:save', menuShortcut);
   else navigate('ui:' + menuShortcut);
  }
  else if (hostPage(page, 'voiceSettings') && page.mode === 'menu' && page.enteredFrom !== systemPageTarget(project, 'preferences')) close(page.id, '', 'cancelled', {}, undefined, page);
  else cancel(page);
 };
 const waitTrace = (runner: Runner, reason: string, seconds?: number) => { runner.traceWaiting = true; runner.observe({ kind: 'wait', reason, value: seconds, available: seconds !== undefined }); };
 const buttonInteractionLease = (page: PreviewPage, buttonId: string | undefined, source?: () => boolean) => {
  const activeLease = componentLease(page, buttonId);
  let valid = true;
  return () => {
   if (!valid) return false;
   const button = buttonId ? page.components.find(component => component.id === buttonId) : undefined;
   valid = pageIsOpen(page) && (layers().includes(page) || storyHidden.has(page)) && !page.closing && !page.closeRequest && activeLease?.() !== false && source?.() !== false
    && (!buttonId || !!button && withPageReader(page, () => visible(button, page) && enabled(button, page)));
   return valid;
  };
 };
 const bindInteractionCaller = (runner: Runner) => {
  const buttonId = runner.originButtonId ?? runner.buttonId;
  if (!runner.owner || !buttonId || runner.plan || interactionCallers.has(runner)) return;
  runner.lease = buttonInteractionLease(runner.owner, buttonId, runner.lease);
  interactionCallers.add(runner);
 };
 const drive = (runner: Runner, result?: PreviewUiResult) => {
  if (exhausted || runner.cancelled) return;
  if (runner.owner && !pageIsOpen(runner.owner) || runner.lease?.() === false) { cancelRunner(runner); return; }
  let finished = false;
  if (runner.taskHandle) { const task = tasks.get(runner.taskHandle); if (!task || blueprintTaskFinished(task.status)) return; task.status = 'running'; }
  taskReady.delete(runner); taskWaits.delete(runner);
  if (runner.traceWaiting) { runner.traceWaiting = false; runner.observe({ kind: 'resume', reason: result && typeof result === 'object' ? result.reason : '等待完成，继续原调用。', value: result && typeof result === 'object' ? result.result : result, available: result !== undefined }); }
  const caller=activeRunner;activeRunner=runner;runner.executing=true;
  runDepth++;
  try {
   let step = runner.iterator.next(result);
   while (!step.done && !exhausted && !runner.cancelled) {
    if (++invocations > uiPreviewTimerLimit) { exhaust('本次预演的节点／任务次数达到上限。'); return; }
    const request = step.value;
    let completion: PreviewUiResult = '';
    if (request.kind === 'startGame') { beginNewGame(request.options); return; }
    if (request.kind === 'playStory') { beginStory(runner, request); return; }
    if (request.kind === 'storyBeat') {
     storyData = { nodeId: request.nodeId, speaker: request.speaker, dialogue: request.text };
     Object.assign(context.variables, uiPreviewGameValues(project, storyData));
     choiceNodeId = request.lineId ? undefined : request.nodeId; choiceSelection = undefined; choiceGeneration++;
     let page = storyBeat?.runner === runner && storyBeat.page.id === request.pageId ? storyBeat.page : undefined;
     if (!page) {
      if (storyBeat?.runner === runner) finishPage(storyBeat.page, completionFor(storyBeat.page, '', 'navigated'));
      page = makePage(request.pageId, 'shown', undefined, undefined, false, true); page.systemRole = request.lineId ? 'say' : 'choice'; openPages.push(page); show(page);
     }
     storyBeat = { runner, page, beat: request }; syncTimers(); return;
    }
    if (request.kind === 'taskCheckpoint') { taskReady.add(runner); return; }
    else if (request.kind === 'awaitTask') {
     const status = context.tasks!.result(request.handle, request.graphId).status;
     if (!blueprintTaskFinished(status)) {
      let dependency: string | undefined = request.handle;
      const seen = new Set<string>(runner.taskHandle ? [runner.taskHandle] : []);
      while (dependency) { if (seen.has(dependency)) break; seen.add(dependency); const dependencyRunner: Runner | undefined = tasks.get(dependency)?.runner; dependency = dependencyRunner ? taskWaits.get(dependencyRunner)?.handle : undefined; }
      if (dependency) { if (runner.taskHandle) finishTask(runner.taskHandle, 'failed', 'dependencyCycle'); else { stopRunner(runner, '任务等待形成循环依赖。'); finished = true; } return; }
      taskWaits.set(runner, { handle: request.handle, graphId: request.graphId }); waitTrace(runner, '等待独立任务完成或取消。'); return;
     }
    }
    else if(request.kind==='stage'){
     if(!options.timed){stopRunner(runner, '舞台演出需要开启按时间预演；未执行后续节点。');finished=true;break;}
     const event:UiStageEvent={at:elapsed,action:request.action};
     const background = gameCanvas?.components.find(component => component.audioSource?.background);
     if ((request.action.kind === 'music' || request.action.kind === 'stopMusic') && (request.action.track ?? 1) === 1) {
      const owner = gameCanvas && background ? gameCanvas.id + ':' + gameCanvas.instance : 'story', source = owner + ':' + (background?.id ?? 'music');
      if (request.action.kind === 'music') audioSources.play(source, owner, background?.audioSource ?? { version: 1, mixer: 'music', autoplay: false, loop: true, volume: 1, fadeIn: 0, fadeOut: 0, background: true }, elapsed, { assetId: request.action.assetId, loop: request.action.loop, fadeIn: request.action.fade });
      else audioSources.stop(source, elapsed, request.action.fade);
     } else stageEvents.push(event);
     if(runner.owner)stageOwners.set(event,runner.owner); if(runner.lease)stageLeases.set(event,runner.lease);
     const timing=actionTiming(request.action);
     if(timing.wait&&timing.duration>0){timedWaits.set(runner,{until:elapsed+timing.duration});waitTrace(runner, '等待舞台演出或延迟。', timing.duration);return;}
    }
    else if (request.kind === 'playUiPreset') {
     try {
      const preset = findUiAnimationPreset(project.ui, request.presetId), identity = request.componentId;
      if (!preset || !uiAnimationPresetSchema.safeParse(preset).success) throw new Error('所选界面动画预设不存在或曲线无效。');
      const seconds = uiAnimationPresetPlaybackDuration(preset, request.duration, request.speed);
      if (typeof request.wait !== 'boolean') throw new Error('“等待播完”需要开关值。');
      if (!componentById.has(identity) || !preset.tracks.every(track => Object.hasOwn(propertyDefaults[identity] ?? {}, track.property))) throw new Error('此目标不支持所选界面动画预设的全部属性。');
      const lifecycle = runner.lifecycle;
      if (lifecycle?.phase === 'closeRequested' && !lifecycle.page.closeRequest?.preset) throw new Error('含动画预设的关闭请求不能保存并续接；请将独立任务、再次确认和导航移到打开方的完成路线。');
      const page = [runner.owner, ...pageInstances().reverse()].find(candidate => candidate && pageIsOpen(candidate) && candidate.components.some(component => component.id === identity));
      if (page && presetTargetVisible(page, identity)) {
       if (preset.tracks.some(track => track.property !== 'opacity')) for (const position of uiAnimationPresetProbeTimes(preset)) layoutFor(page, { id: identity, values: sampleUiAnimationPreset(preset, position) });
       const previous = page.presets.get(identity); if (previous) removePreset(page, identity, previous);
       const playback: PreviewPreset = { runner, preset, start: elapsed, duration: options.timed ? seconds : 0,
        closeRequest: lifecycle?.phase === 'closeRequested' && lifecycle.requestId !== undefined ? { page: lifecycle.page, id: lifecycle.requestId } : undefined };
       page.presets.set(identity, playback); presetPages.add(page);
       if (playback.duration > 0 && request.wait) { timedWaits.set(runner, { until: elapsed + playback.duration, preset: playback }); waitTrace(runner, '等待界面动画预设。', playback.duration); return; }
      }
     } catch (error) { stopRunner(runner, error instanceof Error ? error.message : String(error)); finished = true; break; }
    }
    else if(request.kind==='playUiClip'){
     const clip=project.ui.animations?.find(a=>a.id===request.animationId);
     if(!clip||uiAnimationClipProblems(project,clip).length||runner.componentInstance && !clip.tracks.every(track => context.componentTargetAllowed!(track.componentId))||typeof request.wait!=='boolean'||!validUiAnimationPlayback(request.playMode,request.loops,request.speed,request.fromCurrent)){
      stopRunner(runner, '界面动画片段缺失、轨道无效或播放参数不受支持，未执行后续节点。');finished=true;break;
     }
     const sources=clip.tracks.map(t=>get(t.componentId,t.property));
     if(sources.some(v=>typeof v!=='number')){stopRunner(runner, '界面动画的目标控件或数值属性不可用，未执行后续节点。');finished=true;break;}
     const parameterDrivers = new Set<string>();
     let controlsValid = true;
     for (const track of clip.tracks) {
      if (!writableSource(track.componentId, track.property)) { controlsValid = false; break; }
      const source = propertySource(track.componentId, track.property);
      if (source) {
       if (!source.control.parameterId) { controlsValid = false; break; }
       if (parameterDrivers.has(source.control.parameterId)) { sourceProblem(track.componentId, track.property, '同一动画片段的多条轨道不能同时驱动同一个参数。'); controlsValid = false; break; }
       parameterDrivers.add(source.control.parameterId);
      }
      if (track.keys.some(key => !!uiPropertyValueProblem(project, track.property, key.value))) { controlsValid = false; break; }
     }
     if (!controlsValid) { stopRunner(runner, '界面动画的属性控制来源不允许此次播放；没有修改任何轨道。'); finished = true; break; }
     const previous=clip.tracks.map(t=>animations.get(animationKey(t.componentId,t.property))),first=previous[0];
     const continuing=!!request.fromCurrent&&!!first?.playback&&previous.every(a=>a?.clip===clip.id&&a.playback===first.playback);
     const position=continuing?uiAnimationPlaybackTime(first!.playback!,elapsed-first!.start):undefined;
     const playback:UiAnimationPlayback={clipDuration:clip.duration,mode:request.playMode as UiAnimationPlayback['mode'],loops:Number(request.loops),speed:Number(request.speed),offset:position===undefined?0:request.playMode==='reverse'?clip.duration-position:position};
     const duration=uiAnimationPlaybackDuration(playback),endTime=playback.mode==='forward'?clip.duration:0;
     const prepared = clip.tracks.map((track, index) => {
      const from = continuing ? previous[index]!.from : Number(sources[index]);
      return { track, from, to: sampleUiAnimationTrack(track, endTime, from), parameterId: propertySource(track.componentId, track.property)?.control.parameterId };
     });
     const endValues = Object.fromEntries(prepared.filter(item => item.parameterId).map(item => [item.parameterId!, item.to]));
     const startValues = Object.fromEntries(prepared.filter(item => item.parameterId).map(item => [item.parameterId!, sampleUiAnimationTrack(item.track, uiAnimationPlaybackTime(playback, 0), item.from)]));
     const sampledTimes = new Set([0, clip.duration, ...clip.tracks.flatMap(track => track.keys.map(key => key.time))]);
     const samplesValid = [...sampledTimes].every(time => {
      const pending = Object.fromEntries(prepared.filter(item => item.parameterId).map(item => [item.parameterId!, sampleUiAnimationTrack(item.track, time, item.from)]));
      return prepared.every(item => parameterWritesValid(pending, { id: item.track.componentId, values: { [item.track.property]: sampleUiAnimationTrack(item.track, time, item.from) } }));
     });
     if (!samplesValid || !parameterWritesValid(startValues) || !parameterWritesValid(endValues)) { stopRunner(runner, '界面动画的关键值不适用于关联参数的读者；没有修改任何轨道。'); finished = true; break; }
     stopPlayback(clip.id,false);
     let remaining=clip.tracks.length;
     const done=()=>{if(--remaining===0)drive(runner);};
     for(const {track,from,to,parameterId} of prepared){
      stopAnimation(track.componentId,track.property,false);
      if (parameterId) for (const animation of [...animations.values()]) if (animation.parameterId === parameterId) stopAnimation(animation.id, animation.property, false);
      if(options.timed&&duration>0)animations.set(animationKey(track.componentId,track.property),{id:track.componentId,property:track.property,from,to,start:elapsed,duration,easing:'linear',track,clip:clip.id,playback,owner:runner.owner,sourceRunner:runner,taskHandle:runner.taskHandle,parameterId,...(request.wait?{done}: {})});
     }
     if (!options.timed || duration === 0) {
      writeParameters(Number.isFinite(duration) ? endValues : startValues);
      for (const { track, from, to, parameterId } of prepared) {
       const values = { ...overrides.get(track.componentId) };
       if (parameterId) delete values[track.property];
       else values[track.property] = Number.isFinite(duration) ? to : sampleUiAnimationTrack(track, uiAnimationPlaybackTime(playback, 0), from);
       overrides.set(track.componentId, values);
      }
      syncInputFocus();
     }
     sampleParameterAnimations();
     if(duration>0&&clip.tracks.length&&request.wait){
      if(options.timed){waitTrace(runner, '等待界面动画片段。', duration);return;}
      if(!Number.isFinite(duration)){stopRunner(runner, '循环动画无法在非计时预演中等到完成，请开启按时间预演。');finished=true;break;}
     }
    }
    else if(request.kind==='animateUi'){
     const source=get(request.componentId,request.property);
     if(typeof source!=='number'||!validUiAnimation(request.property,request.value,request.duration,request.easing)||uiPropertyValueProblem(project,request.property,request.value)||typeof request.wait!=='boolean'||!writableSource(request.componentId,request.property)){
      stopRunner(runner, '属性动画的目标、目标值、时长或缓动参数无效，未执行后续节点。');finished=true;break;
     }
     const parameterId = propertySource(request.componentId, request.property)?.control.parameterId;
     if (parameterId && !parameterWritesValid({ [parameterId]: request.value! }, { id: request.componentId, values: { [request.property]: request.value! } })) { stopRunner(runner, '属性动画的目标值不适用于关联参数的读者。'); finished = true; break; }
     stopAnimation(request.componentId,request.property,false);
     if (parameterId) for (const animation of [...animations.values()]) if (animation.parameterId === parameterId) stopAnimation(animation.id, animation.property, false);
     const duration=Number(request.duration),target=Number(request.value);
     if(!options.timed||duration===0||source===target)context.ui!.set(request.componentId,request.property,target);
     else{
      animations.set(animationKey(request.componentId,request.property),{id:request.componentId,property:request.property,from:source,to:target,start:elapsed,duration,easing:request.easing as UiAnimationEasing,owner:runner.owner,sourceRunner:runner,taskHandle:runner.taskHandle,parameterId,...(request.wait?{done:()=>drive(runner)}:{})});
      if(request.wait){waitTrace(runner, '等待界面属性动画。', duration);return;}
     }
    }
    else if (request.kind === 'planGraph' || request.kind === 'clickPlan' || request.kind === 'planBuiltin') {
     const page = runner.owner;
     if (!page || !pageIsOpen(page)) { stopRunner(runner, '运行点击步骤需要有效的原页面实例。'); finished = true; break; }
     const reply = (value: PreviewUiResult) => resumes.push(() => drive(runner, value));
     const result = (clickPlan: PreviewPlanOutcome) => reply({ result:'', reason:clickPlan.status === 'completed' ? 'completed' : 'cancelled', clickPlan });
     const button = page.components.find(component => component.id === (runner.originButtonId ?? runner.buttonId));
     if (request.kind === 'clickPlan') { bindInteractionCaller(runner); startClickPlan(request.planId, request.inputs, page, button, result, runner, request.scenePageId === page.id); }
     else if (request.kind === 'planGraph') runPlanGraph(runner, page, button, request, result);
     else if (!uiActionAvailable(theme, request.action)) reply(false);
     else performBuiltin(page, { ...(button ?? { id:'', page:'custom', kind:'button', text:'', x:0, y:0, width:0, height:0 }), action:request.action, newGame:request.newGame, preference:request.preference, preferenceValue:request.value, preferenceCharacterId:request.characterId }, () => reply(true), runner.lease, () => reply(false), request.confirmed);
     return;
    }
    else if (request.kind === 'finishDialog') {
     const page = runner.owner;
     if (!page || page.id !== request.pageId) { stopRunner(runner, '只能向当前调用拥有的弹窗实例提交结果。'); finished = true; break; }
     try { finishDialog(page, request.actionId, request.outputs, () => resumes.push(() => drive(runner))); }
     catch (error) { stopRunner(runner, error instanceof Error ? error.message : String(error)); finished = true; break; }
     return;
    }
    else if (request.kind === 'closePage') {
     let synchronous = true, completed = false;
     close(request.pageId, request.result, request.reason, request.outputs, () => { if (synchronous) completed = true; else resumes.push(() => drive(runner)); });
     synchronous = false;
     if (!completed) { waitTrace(runner, '等待页面关闭请求处理完成。'); return; }
    }
     else if (request.kind === 'confirm' || request.kind === 'dataDialog') {
      if (request.kind === 'dataDialog') bindInteractionCaller(runner);
      waitTrace(runner, '等待确认结果。');
     if (!openConfirmation(runner.owner, request.pageId, request.inputs, completion => drive(runner, completion), runner, false, undefined, request.kind === 'dataDialog', request.kind === 'confirm' ? request.message : undefined)) { stopRunner(runner, '确认框页面或输入无效，未执行任何分支。'); finished = true; break; }
      return;
     }
     else if (request.kind === 'menu') {
      if (request.screen === 'save' && host === 'title') { stopRunner(runner, '标题宿主没有可保存的游戏进度；请选择读取存档。'); finished = true; break; }
      const id = uiScreenPages[request.screen];
      if (!id || !uiPage(project, 'ui:' + id)?.menuScreen || !uiScreenAvailable(theme, request.screen)) {
      stopRunner(runner, '要打开的菜单已停用或不存在。'); finished = true; break;
     }
     const page = makePage('ui:' + id, request.kind);
     page.systemRole = id;
     page.parent = active();
     page.waitingCallback = runner;
     page.resume = value => drive(runner,value);
      if(request.screen==='save'||request.screen==='load')page.saveMode=request.screen;
      waitTrace(runner, '等待菜单关闭。');
      openPages.push(page); syncButtonStates(); syncTimers(); show(page); return;
    }
    else if (request.kind === 'openPage') {
     if (request.pageId === persistentPage?.id) { stopRunner(runner, '常驻画布随游戏自动启动，不能通过页面切换打开。'); finished = true; break; }
     if (request.pageId === 'ui:save' && request.saveMode === 'save' && host === 'title') { stopRunner(runner, '标题宿主没有可保存的游戏进度；请选择读取存档。'); finished = true; break; }
     const existing = [root, ...openPages].find(p => pageIsOpen(p) && (request.pageId.startsWith('ui:') ? hostPage(p, request.pageId.slice(3) as BuiltinUiPage) : p.id === request.pageId && !p.systemRole));
     completion = uiPageCompletion(project, request.pageId, '', existing ? 'alreadyOpen' : 'shown');
     if (existing && openPages.includes(existing)) {
      const family = new Set([existing]);
      for (const page of openPages.slice(openPages.indexOf(existing) + 1)) if (page.parent && family.has(page.parent)) family.add(page);
      if (!openPages.slice(openPages.indexOf(existing) + 1).some(page => page.modal && !family.has(page))) {
       const moving = openPages.filter(page => family.has(page));
       openPages.splice(0, openPages.length, ...openPages.filter(page => !family.has(page)), ...moving); syncTimers();
      }
     }
     if (!existing) {
      const definition = uiPage(project, request.pageId);
      if (!definition || uiPageOpenProblem(project, request.pageId, request.wait, request.modal === false ? 'modeless' : 'page')) { stopRunner(runner, !definition ? '要打开的页面已不存在。' : uiPageOpenProblem(project, request.pageId, request.wait, request.modal === false ? 'modeless' : 'page')!); finished = true; break; }
      const page = makePage(definition.id, definition.template ? 'menu' : request.wait ? 'waiting' : 'shown', request.inputs, { wait: request.wait, ...(request.modal === undefined ? {} : { input: request.modal ? 'block' : 'controls' }), ...request.opening });
      if (definition.template) page.systemRole = definition.kind as BuiltinUiPage;
      page.interfaceCall = true;
      page.saveMode = request.saveMode;
      page.parent = page.opening.lifetime === 'owner' ? runner.owner : undefined; page.modal = page.opening.input === 'block';
      if (request.wait) { page.waitingCallback = runner; page.resume = value => drive(runner, value); waitTrace(runner, '等待页面关闭或返回结果。'); }
      openPages.push(page); syncButtonStates(); syncTimers(); show(page);
      if (request.wait) return;
     }
    }
    if (runner.cancelled) break;
    step = runner.iterator.next(completion);
   }
   finished = finished || !!step.done;
  } finally {
   if (runner.taskHandle && !finished && !runner.cancelled && !taskReady.has(runner) && !exhausted) { const task = tasks.get(runner.taskHandle); if (task && !blueprintTaskFinished(task.status)) task.status = 'waiting'; }
   activeRunner=caller;runner.executing=false;
   if (runner.cancelled) runner.iterator.return();
   if (finished || runner.cancelled) {
    taskReady.delete(runner); taskWaits.delete(runner);
    running.delete(runner.label); runners.delete(runner); timedWaits.delete(runner); interactionCallers.delete(runner);
    if (!runner.cancelled) runner.done();
    resumes.push(...runner.deferred??[]);runner.deferred=[];
   }

   runDepth--; flush();
  }
 };
 let initializingNewGame = false;
 const clearStoryPosition = () => {
  storyHidden = new Set();
  storyBeat = undefined;
  storyData = {};
  choiceNodeId = undefined;
  choiceSelection = undefined;
  choiceGeneration++;
 };
 const beginNewGame = (settings: NewGameOptions = {}, resolvedNodeId?: string, dialoguePageId?: string) => {
  if (initializingNewGame) return;
  const problem = newGameProblems(project, settings)[0];
  const entryId = resolvedNodeId ?? (settings.target ? resolveStoryEntry(project, settings.target).node?.id : project.entryId);
  if (problem || !entryId || !project.nodes.some(node => node.id === entryId)) { incomplete(problem ?? '新游戏入口已失效。'); return; }
  const inputs = newGameInitialValues(project, settings);
  const carried = settings.resetParameters === false ? Object.fromEntries(project.variables.filter(variable => !variable.persistent && !variable.source).map(variable => [variable.id, context.variables[variable.id] ?? variable.initial])) : undefined;
  initializingNewGame = true;
  for (const runner of [...runners]) cancelRunner(runner);
  for (const oldPage of [root, ...openPages].reverse()) if (pageIsOpen(oldPage)) { oldPage.resume = undefined; finishPage(oldPage, completionFor(oldPage, '', 'navigated')); }
  runners.clear(); running.clear(); openPages.length = 0; resumes.length = 0; timedWaits.clear(); taskWaits.clear(); taskReady.clear(); tasks.clear(); animations.clear(); presetPages.clear();
  overrides.clear(); optionOverrides.clear(); buttonStates.clear(); stageEvents.length = 0; stageOwners.clear(); stageLeases.clear();
  componentRuntime = createComponentRuntimeSnapshot();
  context.actors.clear(); context.speakerId = undefined; stageReference = undefined; storyPlaying = true; storyTransition = undefined;
  for (const request of [...audioSources.requests.values()]) audioSources.stop(request.sourceId, elapsed);
  stageEvents.push({ at: elapsed, action: { kind: 'stopMusic', fade: 0 } });
  clearStoryPosition();
  for (const variable of project.variables) if (!variable.persistent && !variable.source) context.variables[variable.id] = carried ? carried[variable.id] : variable.initial;
  host = 'story'; returnPageId = 'ui:say'; Object.assign(context.variables, uiPreviewGameValues(project, {}));
  applySettingEffects(gameSettings.initial(context.variables));
  root = makePage('ui:say', 'root'); rootOpen = false;
  gameRunning = !!gameHost || !!gameCanvas;
  if (gameHost) { Object.assign(gameHost, makePage('ui:say', 'root'), { id: '@game_runtime', components: [], inputs: {}, outputs: {}, variables: {}, componentClosing: false }); mountPageComponents(gameHost); sequence(behaviorSteps(gameHost, 'show'), gameHost, undefined, () => drainComponentMessages()); }
  if (gameCanvas && persistentPage) { Object.assign(gameCanvas, makePage(persistentPage.id, 'persistent', undefined, persistentOpening)); show(gameCanvas); }
  const api = previewActionRunner(project, [], context);
  let initialized = false;
  const iterator = (function* (): typeof api.iterator {
   if (settings.graphId) {
    const initializer = previewActionRunner(project, [{ kind: 'blueprint', blueprintId: settings.graphId, inputs }], context);
    yield* initializer.iterator;
    if (initializer.failed()) return;
   } else for (const step of gameFlowRoute(project, 'beforeNewGame').steps) {
    if (step.kind === 'blueprint') {
     const initializer = previewActionRunner(project, [{ kind: 'blueprint', blueprintId: step.graphId, inputs: step.inputs }], context);
     yield* initializer.iterator;
     if (initializer.failed()) return;
    } else if (step.kind === 'page') {
     const result = yield { kind: 'openPage', pageId: step.pageId, wait: step.wait, modal: step.modal, opening: { ...flowPageOpening(project, step), ...(step.completion === 'auto' ? { autoClose: step.duration } : {}) }, inputs: step.inputs, saveMode: step.saveMode };
     if (step.cancel === 'title' && result && typeof result === 'object' && result.reason !== 'completed') { returnToTitle(); return; }
    } else { incomplete('初始化流程中的全屏视频需要实际试玩验证。'); return; }
   }
   initialized = true;
  })();
  const launch: Runner = { ...api, iterator, label: 'new-game:' + ++serial, done: () => {
   initializingNewGame = false;
   if (!initialized) { incomplete('初始化未完成，未进入剧情。'); return; }
   beginStory(launch, { kind: 'playStory', nodeId: entryId, dialoguePageId, mode: 'jump', unified: true, transition: settings.transition });
  } };
  launch.onStopped = () => { initializingNewGame = false; };
  runners.add(launch); drive(launch);
 };
 const beginStory = (caller: Runner, request: UiStoryPlayRequest) => {
  if (request.unified && request.mode === 'jump' && host === 'title') { beginNewGame({ transition: request.transition }, request.nodeId, request.dialoguePageId); return; }
  if ((caller.owner?.mode === 'menu' || host === 'title') && (request.unified || request.mode === 'call')) {
   const message = '请在开始游戏后的剧情页面播放剧情；标题或独立系统菜单没有可保存的剧情调用栈。';
   stopReason = message; incomplete(message); cancelRunner(caller, message); return;
  }
  const page = request.dialoguePageId ?? systemPageTarget(project, 'say');
  if (!project.nodes.some(node => node.id === request.nodeId && (request.unified || node.kind === 'passage')) || !uiStoryDialoguePageAvailable(project, page)) { stopRunner(caller, '剧情段落或所选对白页不可用。'); return; }
  const prior = { host, data: storyData, hidden: storyHidden, beat: storyBeat, choiceNodeId, choiceSelection };
  if (request.transition && request.transition.mode !== 'none' && request.transition.duration > 0 && transitions) storyTransition = { before: stageSample(), at: elapsed, duration: request.transition.duration, type: request.transition.mode };
  else if (request.transition) storyTransition = undefined;
  storyPlaying = true;
  const dismiss = () => { for (const open of [root, ...openPages].reverse()) if (pageIsOpen(open)) { open.resume = undefined; finishPage(open, completionFor(open, '', 'navigated')); } };
  if (request.mode === 'jump') { cancelRunner(caller); dismiss(); }
  storyHidden = new Set([root, ...openPages].filter(pageIsOpen)); storyBeat = undefined; host = 'story';
  let returned = false;
  const api = previewActionRunner(project, [], context);
  const iterator = (function* (): typeof api.iterator {
   try {
    returned = (yield* previewStoryPath(project, request.nodeId, page, systemPageTarget(project, 'choice'), { variables: context.variables, write: (id, value) => writeParameters({ [id]: value }), actions: actions => previewActionRunner(project, actions, context).iterator }, request.unified)) === 'returned';
   } catch (error) { incomplete(error instanceof Error ? error.message : String(error)); }
  })();
  const foreground: Runner = { ...api, iterator, label: 'story:' + ++serial, done: () => {
   if (storyBeat?.runner === foreground) finishPage(storyBeat.page, completionFor(storyBeat.page, '', 'completed'));
   if (request.mode === 'call' && returned) {
    storyHidden = prior.hidden; storyBeat = prior.beat; choiceNodeId = prior.choiceNodeId; choiceSelection = prior.choiceSelection; choiceGeneration++;
    host = prior.host; storyData = prior.data; Object.assign(context.variables, uiPreviewGameValues(project, host === 'story' ? storyData : {}));
    syncTimers(); resumes.push(() => drive(caller, true));
   } else { if (!caller.cancelled) cancelRunner(caller); returnToTitle(); }
  } };
  runners.add(foreground); drive(foreground);
 };
 const run = (graphId: string, eventId?: string, done: () => void = () => {}, eventData?:Record<string,ComponentValue>, sourcePage?: PreviewPage,
  { eventTrigger, lifecycle, onStopped, buttonId, sourceId, binding, componentContext, planCall }: { eventTrigger?: string; lifecycle?: PreviewLifecycle; onStopped?: () => void; buttonId?: string; sourceId?: string; binding?: { id: string; hostId: string; inputs: Record<string, PageValue> }; componentContext?: PreviewComponentContext; planCall?:{ parent:Runner; inputs:Record<string,ComponentValue>; returned:(outputs:Record<string,ComponentValue>)=>void } } = {}) => {
  if (++invocations > uiPreviewTimerLimit) { exhaust('本次预演的事件／任务次数达到上限。', { graphId, nodeId: eventId, pageId: sourcePage?.id, pageInstance: sourcePage?.instance }); return; }
  const graph = projectGraphs(project).find(g => g.id === graphId); if (!graph) { incomplete('事件要调用的蓝图已不存在。', { graphId, pageId: sourcePage?.id, pageInstance: sourcePage?.instance, componentId: triggerComponent }); if (onStopped) onStopped(); else done(); return; }
  const event = eventId ? graph.nodes.find(node => node.id === eventId) : undefined;
  const owner = lifecycle?.phase === 'closed' ? undefined : sourcePage ?? layers().find(p => graph.uiPageId === p.id || event?.properties.componentId && p.components.some(c => c.id === event.properties.componentId)) ?? activeRunner?.owner ?? active();
  if (owner && !pageIsOpen(owner)) { onStopped?.(); return; }
  const lease = componentLease(owner, sourceId, binding?.hostId, buttonId, typeof event?.properties.componentId === 'string' ? event.properties.componentId : undefined);
  if (lease?.() === false) { done(); return; }
  const label = JSON.stringify([graphId, eventId, sourcePage?.instance ?? owner?.instance, lifecycle?.phase, buttonId, binding?.hostId, binding?.id, planCall?.parent.label]);
  // Lifecycle and show handlers belong to one page instance. Other events guard
  // against re-entry. Different buttons sharing a graph may run it independently,
  // unless one is on a page that the previous run is waiting to close.
  const pageShow = !eventId && eventTrigger === '页面显示';
  const eventKey = lifecycle || pageShow || binding || planCall ? undefined : event?.type === 'eventComponentMessage' ? JSON.stringify([graphId, eventId, owner?.instance]) : JSON.stringify([graphId, eventId]);
  const waitingCallbacks = new Set<Runner>();
  if (buttonId) {
   for (let ancestor = owner; ancestor; ancestor = ancestor.parent) {
    if (ancestor.waitingCallback) waitingCallbacks.add(ancestor.waitingCallback);
   }
  }
  const busy = eventKey && [...runners].some(item => {
   if (item.eventKey !== eventKey || item.cancelled || item.owner && !pageIsOpen(item.owner)) return false;
   return !buttonId || !item.buttonId || item.buttonId === buttonId || waitingCallbacks.has(item);
  });
  if (running.has(label) || busy) { trace?.record([], { kind: 'stop', graphId, nodeId: eventId, pageId: owner?.id, pageInstance: owner?.instance, reason: '同一页面事件仍在执行，重复触发已忽略。' }); done(); return; }
  const location = { pageId: sourcePage?.id ?? owner?.id, pageInstance: sourcePage?.instance ?? owner?.instance, componentId: binding?.hostId ?? (typeof event?.properties.componentId === 'string' ? event.properties.componentId : buttonId ?? triggerComponent),
    trigger: eventTrigger ?? event?.type ?? trigger, parentStack: activeRunner?.traceStack() };
   trace?.record(location.parentStack ?? [], { kind: 'event', graphId, nodeId: eventId ?? graph.nodes.find(node => node.type === 'event')?.id, pageId: owner?.id, pageInstance: owner?.instance, componentId: location.componentId, trigger: location.trigger, reason: '触发蓝图事件' });
   const sampled = event ? { ...graph, nodes: [{ ...event, type: 'event' as const }, ...graph.nodes.filter(node => node.id !== event.id)] } : graph;
  running.add(label);
  const runner: Runner = { ...previewActionRunner(event ? withProjectGraphs({ ...project }, projectGraphs(project).map(g => g.id === graphId ? sampled : g)) : project, [{ kind: 'blueprint', blueprintId: graphId, inputs: binding?.inputs }], context,undefined,eventData&&eventId?{graphId,nodeId:eventId,...eventData}:undefined,undefined,location), label, eventKey, buttonId, componentInstance: binding && JSON.stringify([binding.hostId, binding.id]), done: () => { if ((lifecycle || binding || planCall) && runner.failed()) { const stopped = runner.onStopped; runner.onStopped = undefined; stopped?.(); } else if (planCall) planCall.returned(runner.componentOutputs(graphId)); else done(); }, owner, lifecycle, onStopped };
  runner.componentContext = componentContext;
  runner.originButtonId = buttonId ?? (event?.type === 'eventClick' || event?.type === 'eventButton' ? String(event.properties.componentId) : undefined);
  if (planCall) { runner.componentCallInputs = { graphId, inputs:planCall.inputs }; runner.planCalls = planCall.parent.planCalls; }
  runner.lease = componentContext || planCall ? () => lease?.() !== false && (!componentContext || componentRuntimeLeaseAlive(componentRuntime, componentContext.lease)) && (!planCall || !planCall.parent.cancelled && planCall.parent.lease?.() !== false) : lease; runners.add(runner); drive(runner);
 };
 const dispatchLifecycle = (page: PreviewPage, phase: UiPageLifecyclePhase, completion: UiPageCompletion | undefined, done: (ok: boolean) => void = () => {}, requestId?: number) => {
  const handlers = uiPageLifecycleHandlers(project, page.id, phase);
  const snapshot = completion ? { ...completion, ...(completion.outputs ? { outputs: { ...completion.outputs } } : {}) } : undefined;
  const lifecycle: PreviewLifecycle = { phase, page, completion: snapshot, inputs: { ...page.inputs }, requestId };
  const data = { result: completion?.result ?? '', reason: completion?.reason ?? '', ...Object.fromEntries(Object.entries(completion?.outputs ?? page.outputs).map(([id, value]) => ['out_' + id, value])) };
  let index = 0, settled = false, failed = false;
  const settle = (ok: boolean) => { if (!settled) { settled = true; done(ok); } };
  const next = () => {
   if (settled) return;
   if (exhausted || phase !== 'closed' && !pageIsOpen(page)) { settle(false); return; }
   const handler = handlers[index++]; if (!handler) { settle(!failed); return; }
   run(handler.graphId, handler.nodeId, next, data, page, { eventTrigger: uiPageLifecyclePhases[phase].name, lifecycle, onStopped: () => { if (phase === 'closed') { failed = true; next(); } else settle(false); } });
  };
  next();
 };
 let syncingFocus = false;
 syncPageFocus = () => {
  if (syncingFocus) return;
  const target = active(), focused = [root, ...openPages].filter(page => page.focused);
  const desired = target?.createdReady && !target.closing && pageIsOpen(target) ? target : undefined;
  if (focused.length === (desired ? 1 : 0) && (!desired || focused[0] === desired)) return;
  syncingFocus = true;
  const remaining = focused.filter(page => page !== desired);
  const next = () => {
   const previous = remaining.shift();
   if (previous) { previous.focused = false; dispatchLifecycle(previous, 'focusLost', undefined, next); return; }
   const current = active();
   if (current?.createdReady && !current.closing && pageIsOpen(current) && !current.focused) {
    current.focused = true;
    dispatchLifecycle(current, 'focusGained', undefined, () => { syncingFocus = false; syncPageFocus(); });
   } else { syncingFocus = false; }
  };
  next();
 };
 const sequence = (steps: ((next: () => void) => void)[], owner?: PreviewPage, alive?: () => boolean, settled?: () => void) => {
  let index = 0;
  let finished = false;
  const next = () => { if (finished) return; if(exhausted || index >= steps.length || owner && !pageIsOpen(owner) || alive?.() === false) { finished = true; settled?.(); return; } runDepth++; try { steps[index++](next); } finally { runDepth--; flush(); } };
  next();
 };
 const behaviorPages = new WeakMap<PreviewPage, ReturnType<typeof uiBehaviorPageDispatch>>();
 const behaviorDispatch = (page: PreviewPage) => {
  if (page === gameHost) return gameDispatch;
  let dispatch = behaviorPages.get(page);
  if (!dispatch) {
   dispatch = uiBehaviorPageDispatch(project, page.components);
   if (page === stagePage && stageObjects) {
    for (const { hostId, behavior, graph, event } of stageObjects.bindings) {
     const source: UiComponent = { id: hostId, page: 'custom', kind: 'panel', objectRoot: true, x: 0, y: 0, width: 0, height: 0, text: '', style: {} };
     const binding = { host: source, source, graph, behavior: { ...behavior, event: event.event }, eventId: event.id, entryNodeId: event.entryNodeId, scriptFunction: event.scriptFunction, intervalSeconds: event.intervalSeconds, message: event.message };
     const key = uiBehaviorDispatchKey(event.event, hostId);
     dispatch.entries.set(key, [...(dispatch.entries.get(key) ?? []), binding]);
    }
   }
   behaviorPages.set(page, dispatch);
  }
  return dispatch;
 };
 const checkComponents = (page: PreviewPage) => {
  for (const problem of page.projection.problems) incomplete(problem.message, { pageId: page.id, pageInstance: page.instance, componentId: problem.ownerId });
  for (const problem of behaviorDispatch(page).problems) incomplete(problem.message, { pageId: page.id, pageInstance: page.instance, componentId: problem.componentId, graphId: problem.graphId });
  for (const c of page.components) {
   const simple = ['text', 'button', 'image', 'panel', 'progress', 'spine', 'video', 'galleryGrid', 'voiceCollection', 'musicTrackList', 'historyList', 'choiceList', 'pauseMenu', 'saveSlots', 'chapterList', 'flowchart', 'chapterTitle', 'messageBox', 'staffRoll', 'keyboard', 'gameOver'].includes(c.kind);
   const parameter = ['preference', 'preferenceChoice'].includes(c.kind) && (controlDefinitions.get(c.id)?.pageOutput || project.variables.some(v => v.id === c.parameterId) || (!c.parameterId && c.preference && (c.preference !== 'characterVolume' || !c.preferenceCharacterId || project.characters.some(char => char.id === c.preferenceCharacterId))));
   if (!simple && !parameter) incomplete('此控件类型或参数绑定不支持当前预演，请检查参数绑定并在实际游戏中验证。', { pageId: page.id, pageInstance: page.instance, componentId: c.id });
   const shortcut = uiButtonShortcut(c);
   if (shortcut && !uiPreviewShortcutKey(shortcut)) incomplete('按钮快捷键尚不支持页面预演，请在实际游戏中验证。', { pageId: page.id, pageInstance: page.instance, componentId: c.id });
   for (const [property, control] of Object.entries(c.propertyControls ?? {})) {
    const problem = uiPropertyControlSourceProblem(project, c, property, control);
    if (problem) sourceProblem(c.id, property, problem);
    else {
     const variable = project.variables.find(variable => variable.id === control.parameterId);
     if (!variable?.source || !gameDataEntry(variable.source).list) get(c.id, property);
    }
   }
  }
 };
 const behaviorPrograms = new Map<string, ReturnType<typeof compileBehaviorScript>>();
 type ComponentBinding = ReturnType<typeof uiBehaviorPageDispatch>['entries'] extends Map<string, infer Bindings> ? Bindings extends (infer Binding)[] ? Binding : never : never;
 const componentIdentity = (page: PreviewPage, hostId: string, mountId: string): ComponentRuntimeIdentity => ({ pageId: page.id, pageToken: page.instance, hostId, mountId });
 const mountPageComponents = (page: PreviewPage) => {
  for (const entries of behaviorDispatch(page).entries.values()) for (const { host, behavior, graph } of entries) {
   const definition = componentDefinitionV2(graph); if (!definition) continue;
   const timers = Object.fromEntries((definition.events ?? []).filter(event => event.event === 'timer').map(event => [event.id, event.intervalSeconds!]));
   componentRuntime = mountComponentRuntime(componentRuntime, componentIdentity(page, host.id, behavior.id), graph.id, componentInitialState(graph), timers, componentActive(page, host.id));
  }
 };
 let componentMessagesRunning = false;
 const drainComponentMessages = (batch = { delivered: 0, stopped: false }) => {
  if (componentMessagesRunning || !componentRuntime.messages.length) return;
  componentMessagesRunning = true;
  const next = () => {
   if (!componentRuntime.messages.length) { componentMessagesRunning = false; return; }
   if (++batch.delivered > componentMessageBudget) { componentRuntime = { ...componentRuntime, messages: [] }; componentMessagesRunning = false; batch.stopped = true; incomplete(`组件消息连锁超过 ${componentMessageBudget} 条，已停止。`); return; }
   const shifted = shiftComponentRuntimeMessage(componentRuntime); componentRuntime = shifted.snapshot;
   const message = shifted.message!;
   const page = componentOwner(message.pageId, message.pageToken);
   if (!page) { next(); return; }
   const payload = { ...(message.payload === null ? {} : { message: message.payload as ComponentValue, value: message.payload as ComponentValue }), messageName: message.name, sender: message.sender?.hostId ?? '' };
   const steps = behaviorSteps(page, 'message', undefined, payload, binding => binding.message === message.name);
   sequence([...steps, ...pageComponentMessageSteps(page, message.name, payload)], page, undefined, next);
  };
  next();
 };
 const pageComponentMessageSteps = (page: PreviewPage, name: string, payload: Record<string, ComponentValue>) => {
  const steps: ((next: () => void) => void)[] = [];
  for (const graph of projectGraphs(project)) if (uiGraphOnPage(project, graph, page.id)) for (const node of graph.nodes) {
   if (String(node.type) === 'eventComponentMessage' && node.properties.message === name && node.properties.pageId === page.id && uiEventInActiveInstance(project, node)) steps.push(next => run(graph.id, node.id, next, payload, page, { eventTrigger: '收到组件消息：' + name, onStopped: next }));
  }
  return steps;
 };
 const behaviorSteps = (page: PreviewPage, event: UiScriptBehavior['event'], sourceId?: string, payload: Record<string, ComponentValue> = {}, filter?: (binding: ComponentBinding) => boolean): ((next: () => void) => void)[] => {
  const selected = behaviorDispatch(page).entries.get(uiBehaviorDispatchKey(event, sourceId))?.filter(binding => !filter || filter(binding));
  const attached = event === 'show' && page === stagePage ? [...(selected?.filter(binding => binding.host.id.startsWith('stage:')) ?? []), ...(selected?.filter(binding => !binding.host.id.startsWith('stage:')) ?? [])] : selected;
  if (!attached?.length) return [];
  return [done => {
   let index = 0, scriptBudget = 100000;
   const advance = () => {
    while (pageIsOpen(page) && !exhausted) {
     const entry = attached[index++];
     if (!entry) { done(); return; }
     const { host, graph, behavior } = entry;
     if (behavior.enabled === false || !componentActive(page, host.id) || !componentActive(page, entry.source.id)) continue;
     const location = { graphId: graph.id, componentId: host.id, pageId: page.id, pageInstance: page.instance };
     const previousReadingPage = readingPage, previousDirectComponent = directComponent; readingPage = page;
     try {
      const definition = componentDefinitionV2(graph);
      if (event === 'message' && definition && !definition.capabilities?.receives?.includes(entry.message ?? '')) throw new Error('组件未声明收到消息的能力。');
      const eventPayload = { ...payload, self: host.id, source: entry.source.id };
      if (!definition) throw new Error('组件定义格式不受支持，请重新添加组件。');
      const inputs = uiComponentArguments(graph, behavior, host.id, eventPayload, { parameter: id => context.variables[id], pageInput: (pageId, parameterId) => pageId === page.id ? page.inputs[parameterId] : undefined });
      const problem = definition && (componentInputsProblem(graph, inputs) ?? componentInputReferencesProblem(project, graph, inputs, page.components, host)); if (problem) throw new Error(problem);
      const lease = definition ? componentRuntimeLease(componentRuntime, componentIdentity(page, host.id, behavior.id)) : undefined;
      if (definition && !lease) continue;
      const componentContext = lease ? { lease, graphId: graph.id, inputs, payload: eventPayload } : undefined;
      if (!graph.script) {
       let synchronous = true, completed = false;
       const resume = () => { if (synchronous) completed = true; else advance(); };
       const safeInputs = Object.fromEntries(Object.entries(inputs).filter(([, value]) => !Array.isArray(value))) as Record<string, PageValue>;
       run(graph.id, entry.entryNodeId, resume, payload, page, { binding: { id: behavior.id, hostId: host.id, inputs: safeInputs }, componentContext, sourceId: entry.source.id, onStopped: resume, eventTrigger: uiScriptEventNames[event] + ' · ' + (behavior.name ?? graph.name) });
       synchronous = false;
       if (!completed) return;
      } else {
       const target = (id: string) => pageIsOpen(page) && page.components.some(item => item.id === id && !uiRepeatRow(page.components, item));
       const programKey = graph.id + ':' + (entry.scriptFunction ?? '');
       let program = behaviorPrograms.get(programKey);
       if (!program) { program = compileBehaviorScript(graph.script.source, { version: graph.script.version, functionName: entry.scriptFunction }); behaviorPrograms.set(programKey, program); }
       if (program.version === 2 && componentContext) {
        directComponent = { context: componentContext, owner: page };
        const result = evaluateBehaviorScriptTransaction(program, inputs as Record<string, ScriptValue>, { capabilities: componentScriptCapabilities(project, graph, inputs), instance: componentRuntimeKey(lease!), step: () => --scriptBudget >= 0 && pageIsOpen(page) && componentRuntimeLeaseAlive(componentRuntime, lease), get: (id, property) => target(id) ? get(id, property) : undefined, getVariable: id => context.variables[id], getState: id => componentRuntime.instances[componentRuntimeKey(lease!)]?.state[id] as ScriptValue | undefined, callBlueprint: context.componentRuntime?.callBlueprint });
        const prepared = prepareComponentScriptJournal(project, graph, inputs, componentRuntime, lease!, result.journal);
        const writableVariables = new Set(Object.values(componentScriptCapabilities(project, graph, inputs).variables ?? {}).filter(variable => variable.access === 'readWrite').map(variable => variable.id));
        if (!setPropertyGroups(prepared.groups, target, prepared.variables, () => { componentRuntime = prepared.snapshot; }, id => writableVariables.has(id))) throw new Error('组件事务的属性或参数不可写，全部写入已取消。');
        trace?.record([], { kind: 'return', ...location, reason: '脚本实现完成', value: typeof result.value === 'object' ? JSON.stringify(result.value) : result.value });
        continue;
       }
       throw new Error('挂载的脚本必须使用组件事务执行器。');
      }
     } catch (error) { incomplete(error instanceof Error ? error.message : String(error), location); if (event !== 'hide') { done(); return; } }
     finally { readingPage = previousReadingPage; directComponent = previousDirectComponent; }
    }
    done();
   };
   advance();
  }];
 };
 const show = (page: PreviewPage) => {
  if (page.interfaceProblem) return;
  const activity = activityFor(page);
  if (page.components.some(component => activity.states.get(component.id)?.active === false || component.active === false || component.propertyControls?.active)) refreshProjection(page);
  if (options.timed) autoplayAudio(page);
  if (page.opening.autoClose > 0) page.autoCloseAt = elapsed + page.opening.autoClose;
  trace?.record(activeRunner?.traceStack() ?? [], { kind: 'page', pageId: page.id, pageInstance: page.instance, reason: '页面显示' });
  checkComponents(page);
  mountPageComponents(page);
  page.timers = projectGraphs(project).flatMap(graph => graph.nodes.filter(node => node.type === 'eventTimer' && uiGraphOnPage(project,graph,page.id) && node.properties.pageId === page.id && uiEventInActiveInstance(project, node)).flatMap(node => {
   const interval = node.properties.interval ?? 1;
   if (typeof interval !== 'number' || !Number.isFinite(interval) || interval <= 0) { incomplete('定时事件间隔必须是大于零的有限秒数。', { graphId: graph.id, nodeId: node.id, pageId: page.id, pageInstance: page.instance }); return []; }
   return [{ graphId: graph.id, nodeId: node.id, interval, start: elapsed, next: elapsed + interval, count: 1, repeat: node.properties.repeat !== false }];
  }));
  const ids = uiPageShowGraphIds(project, page.id);
  const standalone = new Set([project.ui.customPages.find(custom => custom.id === page.id)?.onShowBlueprintId, ...(page.id.startsWith('ui:') ? [project.ui.instances?.find(instance => instance.id === project.ui.activeInstanceId)?.blueprintId] : []), ...projectGraphs(project).filter(graph => graph.uiPageId === page.id && graph.nodes.some(node => node.type === 'event') && uiGraphOnPage(project, graph, page.id)).map(graph => graph.id)]);
  const onShow = () => {
   if (!pageIsOpen(page)) return;
   sequence([...behaviorSteps(page, 'show'), ...ids.map(id => (next: () => void) => {
    const source = !standalone.has(id) && page.components.find(component => component.events?.onShow === id && componentActive(page, component.id));
    if (!standalone.has(id) && !source) { next(); return; }
    run(id, undefined, next, undefined, page, { eventTrigger: '页面显示', sourceId: source ? source.id : undefined });
   })], page);
   syncPageFocus();
  };
  if (page.created) onShow();
  else { page.created = true; dispatchLifecycle(page, 'created', undefined, ok => { if (ok) { page.createdReady = true; onShow(); } }); }
 };
 const normalizeVoices=()=>{for(const page of [root,...openPages])for(const component of page.components.filter(c=>c.kind==='voiceCollection')){const view=voiceCollectionView(project,component,voice,page.voice[component.id],voiceUnlocks);page.voice[component.id]={page:view.page,favoritesOnly:view.favoritesOnly};}};
 const syncRepeatGalleryDetail = () => {
  for (const page of [root, ...openPages]) {
   const detail = page.gallery.detail;
   if (!detail || page.repeatGalleryGeneration === undefined) continue;
   const row = page.components.find(component => component.id === detail.componentId);
   const records = row && visible(row, page) && enabled(row, page) ? repeatRecords(page, row, repeatState(page, row.id)) : [];
   const unlocked = records.find(record => record.key === detail.groupId)?.assetIds ?? [];
   const assetIds = detail.assetIds.filter(id => unlocked.includes(id));
   if (!assetIds.length) {
    page.gallery = { pages: page.gallery.pages }; page.repeatGalleryGeneration = undefined;
   } else if (assetIds.length !== detail.assetIds.length) {
    const index = assetIds.indexOf(detail.assetIds[detail.index]);
    page.gallery = { ...page.gallery, detail: { ...detail, assetIds, index: index < 0 ? 0 : index } };
   }
  }
 };
 const update = (tickInputs = true) => {
  pruneClickPlans(); prunePresets(); flush();
  syncStageObjects();
  drainComponentMessages();
  normalizeVoices();syncButtonStates();
  if (!options.timed && tickInputs) for (const page of layers()) for (const timer of page.timers) if (pageIsOpen(page) && !exhausted) run(timer.graphId, timer.nodeId, undefined, undefined, page);
  syncRepeatGalleryDetail();
  applyInputFocus(); syncImageRequests(); syncVideoRequests(); syncSpineRequests();
 };
 const navigate = (target: string, mode?: 'save' | 'load') => {
  if (uiPage(project, target)?.disabled) { incomplete('要打开的页面已停用。', { pageId: target }); return; }
  if (target === 'ui:save' && mode === 'save' && host === 'title') { incomplete('标题宿主没有可保存的游戏进度；请选择读取存档。', { pageId: target }); return; }
  const menu = [...openPages].reverse().find(page => page.mode === 'menu' && !storyHidden.has(page));
  const current = menu ?? storyBeat?.page ?? root;
  if((target===current.id || current.systemRole && target==='ui:'+current.systemRole)&&mode===current.saveMode&&(menu||rootOpen))return;
  if (isPanelChild(current) && target === 'ui:preferences' && hostPage(current, 'voiceSettings')) {
   cancel(current);
   return;
  }
  const fromStory = storySurface(current);
  const openChild = (target === 'ui:voiceSettings' || target === 'ui:staff') && (hostPage(current, 'preferences') || hostPage(current, 'main') || fromStory || hostPage(current, 'pause'))
    || fromStory && (target === 'ui:pause' || target === 'ui:save' || target === 'ui:preferences')
    || target === 'ui:chapterSelect' && (hostPage(current, 'main') || fromStory || hostPage(current, 'pause'))
    || hostPage(current, 'pause') && (target === 'ui:save' || target === 'ui:preferences');
  if (openChild && !current.interfaceCall && pageIsOpen(current)) {
   const child = makePage(target, 'menu');
   child.systemRole = target.slice(3) as BuiltinUiPage;
   child.saveMode = mode;
   child.parent = current;
   child.enteredFrom = current.id;
   openPages.push(child);
   syncButtonStates(); syncTimers(); show(child);
   return;
  }
  const next = makePage(target,menu?'menu':'root');
  if (target.startsWith('ui:')) next.systemRole = target.slice(3) as BuiltinUiPage;
  next.saveMode=mode;next.enteredFrom=current.id;
  next.interfaceCall = current.interfaceCall;
  // Replacing a menu is a real page exit, not a reassignment of its layout.
  // Keep the external menu call suspended, but cancel the old page's work and
  // children before displaying a fresh instance (including save -> load).
  const index = menu ? openPages.indexOf(menu) : -1, resume = current.resume;
  current.resume = undefined; next.parent = current.parent; next.waitingCallback = current.waitingCallback;
  finishPage(current, uiPageCompletion(project, current.id, '', 'navigated'));
  // Keep the original menu caller suspended, without publishing a replacement's result.
  next.resume = resume ? () => resume(uiPageCompletion(project, current.id, '', 'navigated')) : undefined;
  if (menu) openPages.splice(Math.min(index, openPages.length), 0, next);
  else { root = next; rootOpen = true; }
  syncTimers();show(next);
 };
 const nextTaskTime = () => Math.min(...[...tasks.values()].filter(task => task.status === 'queued').map(task => task.due ?? Infinity), taskReady.size ? nextTaskPump : Infinity);
 const pumpTasks = () => {
  for (const task of [...tasks.values()]) if (task.status === 'queued' && (task.due ?? Infinity) <= elapsed + 1e-9 && task.submission) {
   if (task.owner && !pageIsOpen(task.owner) || task.submission.scope === 'call' && !task.submission.call.alive || task.lease?.() === false) { finishTask(task.handle, 'cancelled', 'ownerClosed'); continue; }
   const runner: Runner = { ...previewActionRunner(project, [{ kind: 'blueprint', blueprintId: task.submission.graphId, inputs: task.submission.inputs }], context, undefined, undefined, undefined, { pageId: task.owner?.id, pageInstance: task.owner?.instance, trigger: '后台任务', parentStack: [] }, { cooperative: true }), owner: task.owner, label: task.handle, taskHandle: task.handle, componentInstance: task.componentInstance, done: () => { task.componentOutputs = runner.componentOutputs(task.graphId!); finishTask(task.handle, runner.failed() ? 'failed' : 'completed', runner.failureReason() ?? 'completed', runner.outputs(task.graphId!)); } };
   runner.componentContext = task.componentContext; runner.originButtonId = task.originButtonId; runner.planCalls = task.planCalls;
   runner.componentCallInputs = task.componentCallInputs && { graphId: task.graphId!, inputs: task.componentCallInputs };
   runner.lease = task.lease; task.runner = runner; task.status = 'running'; runners.add(runner); drive(runner);
  }
  let budget = 64;
  while (budget && taskReady.size) {
   const ready = [...taskReady];
   for (const runner of ready) { if (!budget) break; if (taskReady.has(runner)) { drive(runner); budget--; } }
  }
  nextTaskPump = elapsed + .02;
  flush();
 };
 const componentPresented = (identity: ComponentRuntimeIdentity) => gameRunning && !!gameHost && gameHost.id === identity.pageId && identity.pageToken === gameHost.instance || layers().some(page => page.id === identity.pageId && page.instance === identity.pageToken && pageIsOpen(page) && !page.closing);
 const advanceComponents = (seconds: number) => {
  syncStageObjects();
  const result = advanceComponentRuntimeTimers(componentRuntime, seconds, componentPresented);
  componentRuntime = result.snapshot;
  const batch = { delivered: 0, stopped: false };
  const pending = result.deliveries.map(delivery => ({ delivery, lease: componentRuntimeLease(componentRuntime, delivery.identity) }));
  drainComponentMessages(batch);
  for (const { delivery, lease } of pending) {
   const page = componentOwner(delivery.identity.pageId, delivery.identity.pageToken);
   if (!page || !lease || !componentRuntimeLeaseAlive(componentRuntime, lease)) continue;
   if (batch.stopped) { componentRuntime = finishComponentRuntimeTimer(componentRuntime, lease, delivery.eventId); continue; }
   const finish = () => { componentRuntime = finishComponentRuntimeTimer(componentRuntime, lease, delivery.eventId); drainComponentMessages(batch); };
   const steps = behaviorSteps(page, 'timer', undefined, { count: delivery.count, elapsed: delivery.elapsed }, binding => binding.host.id === delivery.identity.hostId && binding.behavior.id === delivery.identity.mountId && binding.eventId === delivery.eventId);
   sequence(steps, page, undefined, finish);
  }
  drainComponentMessages(batch);
 };
 const advance = (seconds: number) => {
  if (!options.timed || !Number.isFinite(seconds) || seconds < 0) { incomplete('推进时间需要开启按时间预演，且秒数必须为非负有限值。'); return; }
  const target = Math.min(uiPreviewDurationLimit, elapsed + seconds);
  while (!exhausted) {
   let next: PreviewTimer | undefined;
   for (const page of layers()) for (const timer of page.timers) if (timer.next <= target + 1e-9 && (!next || timer.next < next.next - 1e-9)) next = timer;
   const end=Math.min(...[...animations.values()].map(a=>a.start+a.duration));
   const stageEnd=Math.min(...[...timedWaits.values()].map(wait => wait.until));
   const taskAt = nextTaskTime();
   const closeAt = Math.min(...layers().map(page => Math.min(page.autoCloseAt ?? Infinity, page.exit?.at ?? Infinity)));
   const componentAt = elapsed + nextComponentRuntimeTimer(componentRuntime, componentPresented);
   const at=Math.min(next?.next??Infinity,end,stageEnd,taskAt,closeAt,componentAt);
   if(at>target+1e-9)break;
   if (fired >= uiPreviewTimerLimit) { exhaust('计时事件或动画完成次数达到本次预演上限。'); return; }
   const componentDelta = Math.max(0, at - elapsed);
   elapsed=Math.max(elapsed,at);fired++;sampleParameterAnimations();
   advanceComponents(componentDelta);
   for (const page of [...layers()].reverse()) if (page.exit && page.exit.at <= elapsed + 1e-9) { const { finish } = page.exit; delete page.exit; finish(); }
   for (const page of [...layers()].reverse()) if (page.autoCloseAt !== undefined && page.autoCloseAt <= elapsed + 1e-9) { delete page.autoCloseAt; close(page.id, '完成', 'completed', {}, undefined, page); }
   pruneClickPlans(); prunePresets();
   for(const [runner,wait] of [...timedWaits])if(wait.until<=elapsed+1e-9&&timedWaits.get(runner)===wait){timedWaits.delete(runner);drive(runner);}
   for(const animation of [...animations.values()])if(animation.start+animation.duration<=elapsed+1e-9)stopAnimation(animation.id,animation.property,true);
   flush();
   if (nextTaskTime() <= elapsed + 1e-9) pumpTasks();
   // Completion may close a page or install a new animation before its timer.
   if(next&&next.next<=elapsed+1e-9&&layers().some(p=>p.timers.includes(next!))){
    next.next=next.repeat?next.start+(++next.count)*next.interval:Infinity;
    run(next.graphId,next.nodeId,undefined,undefined,layers().find(p=>p.timers.includes(next!)));
   }
   applyInputFocus(); syncImageRequests(); syncVideoRequests(); syncSpineRequests();
  }
  if (exhausted) return;
  const componentDelta = target - elapsed; elapsed = target; advanceComponents(componentDelta); sampleParameterAnimations(); pruneClickPlans(); prunePresets(); flush(); applyInputFocus(); syncImageRequests(); syncVideoRequests(); syncSpineRequests(); if (target >= uiPreviewDurationLimit) exhaust('本次预演达到 60 秒时长上限。');
 };
 const locate = (componentId: string) => {
  for (const page of [...interactivePages()].reverse()) { const component = page.components.find(c => c.id === componentId); if (component) return { page, component }; }
 };
 const repeatState = (page: PreviewPage, rowId: string): PreviewRepeatState => page.repeatLists.get(rowId) ?? { page: 0, manualPage: 0, generation: 0 };
 const repeatPageCount = (row: UiComponent) => row.repeat?.source === 'galleryEntries' ? Math.max(1, Math.ceil(galleryEntries(project, row).length / uiRepeatPageSize(row)!)) : undefined;
 const repeatRecords = (page: PreviewPage, row: UiComponent, state: PreviewRepeatState) => {
  if (!uiComponentContextAvailable(row, componentContextFor(page))) return [];
  const records = uiSystemRepeatPreviewRecords(project, row, state.page, { saveMode: page.saveMode, unlocks: galleryUnlocks, values: context.variables });
  return row.repeat?.limit ? records.slice(-row.repeat.limit) : records;
 };
 const repeatSnapshot = (page: PreviewPage) => new Map(page.components.filter(row => uiSystemRepeat(row.repeat?.source)).map(row => {
  const state = repeatState(page, row.id);
  return [row.id, { ...state, pageCount: repeatPageCount(row), records: repeatRecords(page, row, state) }] as const;
 }));
 const openConfirmation = (parent: PreviewPage | undefined, pageId: string, inputs: Record<string, PageValue>, resume: (result: PreviewInteractionCompletion) => void, caller?: Runner, system = false, alive?: () => boolean, dataDialog = false, message?: string) => {
  if (pageId === defaultConfirmationPageId) pageId = systemPageTarget(project, 'messageBox');
  const problem = dataDialog ? dataDialogPageProblem(project, pageId) ?? (pageId !== defaultConfirmationPageId && uiPage(project, pageId)?.disabled ? '目标弹窗页面已停用。' : undefined) : confirmationCallProblem(project, pageId, inputs, system);
  if (problem) { incomplete(problem, { pageId }); return false; }
  if (dataDialog && openPages.filter(page => page.dataDialog).length >= 16) { incomplete('同一预演最多嵌套 16 个数据弹窗。', {pageId}); return false; }
  const confirmation = makePage(pageId, 'confirm', inputs, undefined, dataDialog);
  confirmation.message ??= message;
  confirmation.systemRole = 'messageBox';
  if (confirmation.interfaceProblem) return false;
  if (dataDialog) try {
   const definition = uiPageInterface(project, pageId);
   for (const port of definition?.inputs ?? []) checkedUiValue(project, port.dataType, confirmation.inputs[port.id]);
  } catch (error) { incomplete(error instanceof Error ? error.message : String(error), { pageId }); return false; }
  confirmation.parent = parent; confirmation.waitingCallback = caller;
  confirmation.callerAlive = caller ? () => !caller.cancelled && caller.lease?.() !== false && alive?.() !== false : alive;
  confirmation.resume = result => { if (typeof result === 'object' && (!parent || pageIsOpen(parent)) && confirmation.callerAlive?.() !== false) resume(result); };
  openPages.push(confirmation); syncButtonStates(); syncTimers(); show(confirmation); return true;
 };
 const systemConfirm = (page: PreviewPage, key: SystemConfirmationKey, defaultMessage: string, accept: () => void, alive?: () => boolean, reject = () => {}, slot?: SystemConfirmationContext) => {
  const route = prepareSystemConfirmation(project, key, defaultMessage, slot, {variables:context.variables, preferences:context.preferences, characterVolumes:context.characterVolumes});
  if (route.kind === 'proceed' || (route.kind === 'native' && key === 'loadSave' && host === 'title')) { accept(); return; }
  if (route.kind === 'blocked') { incomplete(route.problem, { pageId:project.ui.confirmation?.routes?.[key]?.pageId ?? defaultConfirmationPageId }); reject(); return; }
  const pageId = route.kind === 'prompt' ? route.pageId : defaultConfirmationPageId, messageId = confirmationMessageInputId(project, systemPageTarget(project, 'messageBox'));
  const inputs = route.kind === 'prompt' ? route.inputs : messageId ? { [messageId]: defaultMessage } : {};
  const dataRoute = route.kind === 'prompt' ? route.data : usesAuthoredDialogInterface(project.ui.pageInterfaces?.[systemPageTarget(project, 'messageBox')]);
  const acceptId = route.kind === 'prompt' ? route.acceptActionId : dialogRoleActionId(project, systemPageTarget(project, 'messageBox'), 'accept');
  if (!openConfirmation(page, pageId, inputs, result => {
   if (result.reason === 'completed' && (!dataRoute || result.actionId === acceptId)) accept(); else reject();
  }, undefined, true, alive, dataRoute, route.kind === 'prompt' ? route.message : defaultMessage)) reject();
 };
 const sampleSlotAction = (page: PreviewPage, key: 'overwriteSave' | 'deleteSave' | 'loadSave', label: string, slotPage: UiRepeatPage = 0, slotTime = '2026-11-26 12:00') => {
  const verbs = { overwriteSave: '覆盖', deleteSave: '删除', loadSave: '读取' };
  const slotGroup = String(typeof slotPage === 'number' ? slotPage + 1 : slotPage), slotIndex = Number(label);
  systemConfirm(page, key, `确定要${verbs[key]}这个存档吗？`, () => { page.repeatNotice = `预演：选择${verbs[key]}示例槽位 ${label}。请在试玩中验证真实进度。`; }, undefined, undefined,
   { slot:`${slotGroup}-${slotIndex}`, slotName:String(slotIndex), slotPage:slotGroup, slotIndex, slotOccupied:true, slotTime, slotTitle:'' });
 };
 const returnToTitle = () => {
  initializingNewGame = false; storyPlaying = false; storyTransition = undefined;
  clearStoryPosition();
  host='title';returnPageId='ui:main';
  Object.assign(context.variables, uiPreviewGameValues(project, {}));
  for (const oldPage of [root, ...openPages].reverse()) finishPage(oldPage, { result: '', reason: 'navigated' });
  for (const runner of [...runners]) cancelRunner(runner);
  runners.clear();running.clear();openPages.length=0;timedWaits.clear();presetPages.clear();animations.clear();resumes.length=0;
  for (const id of overrides.keys()) if (!gameCanvasIds.has(id)) overrides.delete(id);
  for (const id of optionOverrides.keys()) if (!gameCanvasIds.has(id)) optionOverrides.delete(id);
  root=makePage('ui:main','root');root.systemRole='main';rootOpen=true;syncTimers();show(root);
 };
 const waitForButtonConfirmation = (page: PreviewPage, component: UiComponent, resume: () => void, reservation?: PreviewClickReservation) => {
  if (!component.confirmBeforeClick) return false;
  const { pageId = defaultConfirmationPageId, inputs = {} } = component.confirmBeforeClick;
  const targetId = pageId === defaultConfirmationPageId ? systemPageTarget(project, 'messageBox') : pageId, messageId = confirmationMessageInputId(project, targetId);
  if (!openConfirmation(page, pageId, { ...(messageId ? { [messageId]: '确认继续吗？' } : {}), ...inputs }, result => {
   if (result.reason === 'completed' && (!result.actionId || result.actionId === dialogRoleActionId(project, targetId, 'accept')) && interactivePages().includes(page) && !page.closing && !page.closeRequest && !detailPage() && reservation?.alive() !== false) resume();
   else reservation?.release();
  }, undefined, false, reservation?.alive ?? componentLease(page, component.id), false, '确认继续吗？')) reservation?.release();
  return true;
 };
 const startClickPlan = (planId: string, inputs: Record<string, ComponentValue>, page: PreviewPage, button: UiComponent | undefined, done: (outcome: PreviewPlanOutcome) => void, caller?: Runner, sceneOwned = false) => {
  const plan = findUiClickPlan(project.ui, planId), failed: PreviewPlanOutcome = { status:'aborted', outputs:{} };
  const location = { pageId:page.id, pageInstance:page.instance, componentId:button?.id };
  if (!plan || caller && (!plan.reusable && !sceneOwned || caller.componentContext || caller.planCalls?.includes(planId) || (caller.planCalls?.length ?? 0) >= 32)) {
   incomplete('步骤预设未公开、没有调用权限或形成递归。', location); done(failed); return;
  }
  if (button && [...planRunners].some(runner => runner.owner === page && runner.buttonId === button.id && !caller?.planCalls)) { done(failed); return; }
  const calls = [...caller?.planCalls ?? [], planId];
  const state: PreviewClickPlanState = { version:1, id:++planSerial, pageId:page.id, instance:page.instance, ...(button ? {componentId:button.id}:{}), ...(caller?.taskHandle ? {task:caller.taskHandle}:{}), frames:[] };
  let outcome = failed, settled = false;
  const alive = buttonInteractionLease(page, button?.id, () => !caller?.cancelled && caller?.lease?.() !== false);
  const api = previewActionRunner(project, [], context);
  const iterator = (function* (): typeof api.iterator {
   outcome = yield* previewClickPlan(project, plan, inputs, state, { button, alive,
    evaluate: (stack, scope) => evaluateUiValueStack(project, stack, valueContext(page, scope, stack)), write:writeParameter,
    sound: assetId => clickFeedback.push({ sequence:clickFeedback.length + 1, assetId, ...location, componentId:button?.id ?? '' }), diagnose: reason => incomplete(reason, location) });
  })();
  const settle = (result: PreviewPlanOutcome) => { if (!settled) { settled = true; planRunners.delete(runner); done(result); } };
  const runner: Runner = { ...api, iterator, owner:page, label:'clickPlan:' + state.id, plan:state, planCalls:calls, buttonId:button?.id, lease:alive, done:() => settle(outcome), onStopped:() => settle(failed) };
  planRunners.add(runner); runners.add(runner); drive(runner);
 };
 const runPlanGraph = (parent: Runner, page: PreviewPage, button: UiComponent | undefined, operation: Extract<PreviewPlanOperation,{kind:'planGraph'}>, done: (outcome: PreviewPlanOutcome) => void) => {
  const graph = projectGraphs(project).find(graph => graph.id === operation.graphId);
  let instanceKey: string | undefined;
  const release = () => { if (instanceKey && Object.hasOwn(componentRuntime.instances, instanceKey)) { const instances = { ...componentRuntime.instances }; delete instances[instanceKey]; componentRuntime = { ...componentRuntime, instances }; } };
  const stopped = () => { release(); done({status:'aborted', outputs:{}}); };
  const report = (error: unknown) => { incomplete(error instanceof Error ? error.message : String(error), { pageId:page.id, pageInstance:page.instance, graphId:operation.graphId, componentId:button?.id }); stopped(); };
  try {
   if (!graph || operation.module !== isUiActionModule(graph)) throw new Error('步骤调用的蓝图或动作模块不可用。');
   let inputs = operation.inputs, componentContext: PreviewComponentContext | undefined;
   let binding: {id:string;hostId:string;inputs:Record<string,PageValue>} | undefined, entryId: string | undefined;
   if (operation.module) {
    const problem = uiActionModuleProblem(graph); if (problem) throw new Error(problem);
    if (!button) throw new Error('调用动作模块需要原按钮实例。');
    const mountId = JSON.stringify(['clickSteps', parent.plan?.id, ...operation.path, operation.stepId]), identity = componentIdentity(page, button.id, mountId);
    if (graph.script) {
     const alive = () => !parent.cancelled && parent.lease?.() !== false;
     const target = (id: string) => alive() && page.components.some(component => component.id === id && !uiRepeatRow(page.components, component));
     const prepared = prepareUiActionModuleScript(project, graph, inputs, page.components, button, componentRuntime, { identity, isAlive:alive,
      get:(id, property) => target(id) ? withPageReader(page, () => get(id, property)) : undefined, getVariable:id => context.variables[id], callBlueprint:context.componentRuntime?.callBlueprint });
     if (!alive() || !setPropertyGroups(prepared.groups, target, prepared.variables, () => { componentRuntime = prepared.snapshot; }, id => prepared.writableVariables.has(id))) throw new Error('动作模块的原子提交失败，原变量和对象保持不变。');
     done({status:prepared.allow ? 'completed' : 'aborted', outputs:prepared.allow ? prepared.outputs : {}}); return;
    }
    instanceKey = componentRuntimeKey(identity);
    inputs = resolveUiActionModuleInputs(project, graph, inputs, page.components, button);
    componentRuntime = mountComponentRuntime(componentRuntime, identity, graph.id, componentInitialState(graph));
    const lease = componentRuntimeLease(componentRuntime, identity); if (!lease) throw new Error('动作模块实例已停用。');
    componentContext = { lease, graphId:graph.id, inputs, payload:{self:button.objectId ?? button.id, source:button.id} };
    binding = {id:mountId, hostId:button.id, inputs:{}}; entryId = graph.script ? undefined : uiActionModuleEntry(graph)?.entryNodeId;
   } else {
    if (graph.componentDefinition || graph.native || graph.script || graph.uiPageId) throw new Error('调用目标不是可用的普通蓝图。');
    for (const [id, value] of Object.entries(inputs)) {
     const pin = graph.exposedInputs.find(port => port.id === id);
     if (!pin || !validBlueprintTaskValue(pin.dataType, value)) throw new Error('蓝图实参已不存在或类型不符：' + id);
    }
   }
   run(graph.id, entryId, stopped, undefined, page, { buttonId:button?.id, binding, componentContext, onStopped:stopped, planCall:{ parent, inputs, returned: outputs => {
    try {
     if (operation.module) { const result = uiActionModuleResult(graph, outputs); release(); done({ status:result.allow ? 'completed' : 'aborted', outputs:result.allow ? result.outputs : {} }); }
     else {
      const returned = Object.fromEntries(Object.entries(outputs).map(([id, value]) => {
       const pin = graph.exposedOutputs.find(port => port.id === id);
       if (!pin || !validBlueprintTaskValue(pin.dataType, value)) throw new Error('蓝图返回未声明或类型无效的输出：' + id);
       return [id, value];
      }));
      done({ status:'completed', outputs:returned });
     }
    } catch (error) { report(error); }
   } } });
  } catch (error) { report(error); }
 };
 const click = (page: PreviewPage, component: UiComponent, confirmed = false, pending?: PreviewClickReservation) => {
  component = page.components.find(item => item.id === component.id) ?? component;
  if (!pageIsOpen(page)||!interactivePages().includes(page)||detailPage()||component.kind !== 'button' || !visible(component, page) || !enabled(component, page) || page.closing || pending?.alive() === false) { pending?.release(); return; }
  const managed = managedData(page, component.id);
  if (managed && !pending && !confirmed) {
   const { spec, part, view, value, unlocks } = managed;
   if (!value.visible || value.enabled === false) return;
   page.listViews[spec.owner] = managedListAction(spec, part, view, value.item?.id, unlocks);
   if (part.role === 'activate' && value.item && spec.list.kind !== 'gallery') {
    const track = value.item.assetId ?? value.item.sampleAssetId;
    if (!track) return;
    const owner = { ...mediaOwner(page, component), listId: spec.owner, loop: spec.list.musicPlayback === 'loop' };
    if (spec.list.kind === 'voice') {
     const gain = Number(context.characterVolumes?.[value.item.characterId ?? ''] ?? context.preferences?.characterVolume ?? 1);
     voice = { ...voice, serial: voice.serial + 1, playback: { assetId: track, entryId: value.item.id, requestId: voice.serial + 1, characterGain: gain } }; voiceOwner = { ...owner, voiceCharacter: value.item.characterId ?? '' };
    } else { music = { ...music, serial: music.serial + 1, playback: { assetId: track, requestId: music.serial + 1, paused: false } }; musicOwner = { ...owner, hold: musicOwner?.hold?.active() ? musicOwner.hold : audioSources.holdBackground(elapsed) }; }
   }
   if (part.role === 'stop' && voiceOwner?.instance === page.instance && voiceOwner.listId === spec.owner) { voice = { ...voice, playback: undefined }; voiceOwner = undefined; }
   if (part.role === 'stop' && musicOwner?.instance === page.instance && musicOwner.listId === spec.owner) { musicOwner.hold?.release(elapsed); music = { ...music, playback: undefined }; musicOwner = undefined; }
  }
  const key = JSON.stringify([page.instance,component.id]), stack = uiButtonClickPlan(project.ui, component);
  if (!pending && (clickReservations.has(key) || [...planRunners].some(runner => runner.owner === page && runner.buttonId === component.id))) return;
  const activeLease = componentLease(page, component.id);
  let reservation = pending;
  if (stack && !reservation) {
   const ticket: PreviewClickReservation = { alive: buttonInteractionLease(page, component.id, () => clickReservations.get(key) === ticket),
    release: () => { if (clickReservations.get(key) === ticket) clickReservations.delete(key); } };
   clickReservations.set(key,ticket); reservation = ticket;
  }
  const alive = reservation?.alive ?? activeLease;
  if (!confirmed) {
   const sound = String(get(component.id, 'clickSound') ?? ''), soundProblem = uiPropertyValueProblem(project, 'clickSound', sound);
   if (soundProblem) { incomplete(soundProblem, { pageId: page.id, pageInstance: page.instance, componentId: component.id }); reservation?.release(); return; }
   clickFeedback.push({ sequence: clickFeedback.length + 1, assetId: sound, componentId: component.id, pageId: page.id, pageInstance: page.instance });
   if (waitForButtonConfirmation(page, component, () => click(page, component, true, reservation), reservation)) return;
  }
  const steps = behaviorSteps(page, 'click', component.id);
  for (const handler of uiClickHandlers(project, page.id, component.id, page.components)) {
   if (stack && handler.source === 'action') continue;
   steps.push(next => run(handler.graphId, handler.nodeId, next, undefined, page, { buttonId: handler.nodeId ? undefined : component.id }));
  }
  if (stack) {
   if (stack.mount.enabled !== false) steps.push(next => startClickPlan(stack.plan && stack.plan.id || '', {}, page, component, outcome => { if (outcome.status === 'completed') next(); else reservation?.release(); }));
  } else if (component.action !== 'blueprint') steps.push(next => performBuiltin(page, component, next, alive));
  sequence(steps, page, alive, reservation?.release);
 };
 const performBuiltin = (page: PreviewPage, component: UiComponent, next: () => void, alive?: () => boolean, rejected?: () => void, confirmed = false) => {
   const confirm = (key: SystemConfirmationKey, message: string, accept: () => void) => {
    if (confirmed && alive?.() !== false) accept(); else systemConfirm(page, key, message, accept, alive, rejected);
   };
   if (!actionContextAvailable(component.action, page)) { if (rejected) rejected(); else next(); return; }
   if (component.action === 'start') { beginNewGame(component.newGame); return; }
   if (component.action === 'setPlayerPreference' && component.preference && setPreference(component.preference, component.preferenceValue, component.preferenceCharacterId)) {}
   else if(component.action==='window'||component.action==='fullscreen')setPreference('fullscreen',component.action==='fullscreen');
   else if(component.action==='skipSeen'||component.action==='skipAll')setPreference('skipAll',component.action==='skipAll');
   else if(isMusicControl(component.action)){music=musicPreviewAction(music,unlockedMusic(),component.action);if(music.playback&&musicOwner===undefined)musicOwner={...mediaOwner(page,component),hold:audioSources.holdBackground(elapsed)};if(!music.playback){musicOwner?.hold?.release(elapsed);musicOwner=undefined;}}
   else if(component.action==='advanceDialogue'){
    if (storyBeat?.page === page && storyBeat.beat.lineId) resumes.push(() => { if (storyBeat?.page === page) drive(storyBeat.runner, true); });
    else if(hostPage(page,'say') && host==='story' && interactivePages().includes(page)) page.dialogueAdvanceNotice='已收到“继续当前对白”。页面预演展示样例台词；请在试玩中检查逐字显示、等待和下一句。';
   }
   else if(component.action==='mute')muted=!muted;
   else if(component.action==='transitions')transitions=!transitions;
   else if(component.action==='resetPreferences'){
    confirm('resetPreferences', '恢复全部初始设置吗？', () => {
     const initial = Object.fromEntries(parametersResetWithSettings(project).map(variable => [variable.id, variable.initial]));
     if (writeParameters(initial)) { context.preferences = { ...preferenceDefaults }; context.characterVolumes = {}; applySettingEffects(gameSettings.initial(context.variables)); muted = false; refreshActivity(); }
     next();
    }); return;
   }
   else if(component.action==='mainMenu') { confirm('mainMenu', '确定要返回标题画面吗？', returnToTitle); return; }
   else if(component.action==='quit') { confirm('quit', '确定要退出游戏吗？', () => {
    for (const open of [root, ...openPages].reverse()) if (pageIsOpen(open)) finishPage(open, completionFor(open, '', 'navigated'));
    if (gameRunning) {
     if (gameCanvas) finishPage(gameCanvas, completionFor(gameCanvas, '', 'navigated'));
     if (gameHost) {
      gameHost.componentClosing = true;
      sequence(behaviorSteps(gameHost, 'hide'), gameHost);
      componentRuntime = closeComponentRuntimePage(componentRuntime, gameHost.id, gameHost.instance);
     }
     gameRunning = false;
    }
   }); return; }
   else if (component.action && uiActionPages[component.action]) navigate('ui:' + uiActionPages[component.action], component.action === 'save' || component.action === 'load' ? component.action : undefined);
   else if (component.action==='confirmYes'||component.action==='confirmNo') close(page.id, component.action==='confirmYes' ? '确定' : '取消', component.action==='confirmYes' ? 'completed' : 'cancelled', {}, undefined, page);
   else if (component.action === 'return') { if (page.id.startsWith('ui:') || page.systemRole) cancel(page); else close(page.id, '', 'completed', {}, undefined, page); }
   else if (['minigameSuccess', 'minigameFailure', 'minigameCancel'].includes(component.action ?? '') && page === stagePage) finishStageGame(component.action === 'minigameSuccess' ? 'success' : component.action === 'minigameFailure' ? 'failure' : 'cancel');
   else if (component.action) { incomplete('此按钮的系统操作尚不支持页面预演，请在实际游戏中验证：' + component.action, { pageId: page.id, pageInstance: page.instance, componentId: component.id }); if (rejected) { rejected(); return; } }
   next();
 };
 const buttonEvent=(page:PreviewPage,c:UiComponent,trigger:UiButtonEvent,done:()=>void=()=>{})=>{
  if(detailPage()||c.kind!=='button'||!pageIsOpen(page)||!interactivePages().includes(page)||!visible(c,page)||!enabled(c,page)){done();return;}
  const handlers=projectGraphs(project).flatMap(g=>uiGraphOnPage(project,g,page.id)?g.nodes.filter(n=>n.type==='eventButton'&&n.properties.componentId===c.id&&n.properties.trigger===trigger&&uiEventInActiveInstance(project,n)).map(n=>({g,n})):[]);
  sequence([...handlers.map(({g,n})=>(next:()=>void)=>run(g.id,n.id,next,undefined,page)),()=>done()], page);
 };
 const activate=(page:PreviewPage,c:UiComponent)=>{
  const state={page,hover:false,held:true};buttonStates.set(c.id,state);
  buttonEvent(page,c,'press',()=>{syncButtonStates();if(buttonStates.get(c.id)!==state)return;state.held=false;
   buttonEvent(page,c,'release',()=>{syncButtonStates();if(buttonStates.get(c.id)===state)click(page,c);});
  });
 };
 const pointer=(page:PreviewPage,c:UiComponent,trigger:UiButtonEvent|'cancel',inside?:boolean)=>{
  if(c.kind!=='button')return;
  const state=buttonStates.get(c.id)??{page,hover:false,held:false};buttonStates.set(c.id,state);
  if(trigger==='cancel'){buttonStates.delete(c.id);return;}
  if(trigger==='hover'||trigger==='unhover'){
   const hover=trigger==='hover';if(state.hover===hover)return;state.hover=hover;buttonEvent(page,c,trigger);
  }else if(trigger==='press'){
   if(state.held)return;state.held=true;state.hover=true;buttonEvent(page,c,'press');
  }else if(trigger==='release'){
   if(!state.held)return;state.held=false;if(inside!==undefined)state.hover=inside;
   buttonEvent(page,c,'release',()=>{syncButtonStates();if(buttonStates.get(c.id)===state&&state.hover)click(page,c);});
  }
 };
 const syncStageObjects = () => {
  if (!stageObjects || !stagePage || stageFinished) return;
  stageObjects.tick();
  for (const instance of Object.values(componentRuntime.instances)) if (instance.identity.pageId === stagePage.id && instance.identity.pageToken === stagePage.instance && instance.identity.hostId.startsWith('stage:')) {
   componentRuntime = setComponentRuntimeActive(componentRuntime, instance.identity, stageObjects.active(instance.identity.hostId));
  }
 };
 const finishStageGame = (result: string) => {
  if (!stagePage || !pageIsOpen(stagePage) || stageFinished) return;
  if (!['success', 'failure', 'cancel'].includes(result)) throw new Error('小游戏结束结果必须为 success、failure 或 cancel。');
  finishPage(stagePage, completionFor(stagePage, result, result === 'cancel' ? 'cancelled' : 'completed', stagePage.outputs));
 };
 const currentStageHotspots = () => {
  if (!stageObjects) return [];
  const presented = layers().map(page => ({ pageId: page.id, instance: page.instance, hidden: false, components: page.components.filter(isUiStageDisplayActive).map(component => ({ component, visible: visible(component, page), geometry: layoutFor(page).get(component.id) })) }));
  const outlet = uiStagePreviewOutlet(presented), sample = uiStagePlan(stageEvents, elapsed, stageReference).sample;
  return stageObjects.hotspots(sample.state, { outlet, layers: presented, outletReady: host === 'story', mapStage: host === 'story', shake: sample.shake });
 };
 if (stageObjects && stagePage) {
  const activeStageHost = () => {
   const instance = directComponent?.context ?? activeRunner?.componentContext;
   const id = instance?.lease.hostId;
   const alive = activeRunner?.lease ?? (() => pageIsOpen(stagePage) && !stageFinished);
   return stageObjects.host(() => id, alive, finishStageGame);
  };
  const stageAccess = () => !stageFinished && pageIsOpen(stagePage) && (directComponent?.owner ?? activeRunner?.owner ?? stagePage) === stagePage;
  context.stageObjects = {
   get: id => stageAccess() ? activeStageHost().get(id) : undefined, current: () => stageAccess() ? activeStageHost().current() : undefined, read: (id, property) => stageAccess() ? activeStageHost().read(id, property) : undefined,
   write: (id, property, value) => { if (stageAccess()) activeStageHost().write(id, property, value); }, animate: (id, property, value, duration, easing) => { if (stageAccess()) activeStageHost().animate(id, property, value, duration, easing); },
   hide: (id, hidden) => { if (stageAccess()) activeStageHost().hide(id, hidden); }, finish: result => { if (stageAccess()) finishStageGame(result); },
  };
  context.minigame = { get: (key, fallback) => Object.hasOwn(minigameValues, key) ? minigameValues[key] : fallback, set: (key, value) => {
   if (stageFinished || !pageIsOpen(stagePage) || !['number', 'string', 'boolean'].includes(typeof value) || typeof value === 'number' && !Number.isFinite(value)) return false;
   minigameValues[key] = value as VariableValue; return true;
  } };
  syncStageObjects();
 }
 refreshGameRuntimeActivity();
 if (gameHost) { mountPageComponents(gameHost); sequence(behaviorSteps(gameHost, 'show'), gameHost, undefined, () => drainComponentMessages()); }
 if (gameCanvas) show(gameCanvas);
 if (stageGame?.blueprintId && stagePage && pageIsOpen(stagePage)) run(stageGame.blueprintId, undefined, undefined, undefined, stagePage, { eventTrigger: '舞台玩法开始' });
 if (pageIsOpen(root)) show(root);
 update();
 let inputCount = 0, imageReportCount = 0;
 for (const event of events) {
  if (isMediaReport(event) ? ++imageReportCount > uiPreviewImageReportLimit : ++inputCount > 256) {
   incomplete(isMediaReport(event) ? '本次媒体反馈超过 8192 条；请恢复测试值，并检查是否在媒体事件中循环换图或重播。' : '本次预演操作超过 256 条；请恢复测试值后继续。'); break;
  }
  trigger = event.kind === 'button' ? event.trigger : event.kind;
  triggerComponent = 'componentId' in event ? event.componentId : undefined;
  if (event.kind !== 'advance') trace?.record([], { kind: 'event', pageId: active()?.id, pageInstance: active()?.instance, componentId: triggerComponent, trigger, reason: '预演输入' });
  if (exhausted) break;
  if (event.kind === 'audioReport') { audioSources.report(event, elapsed); continue; }
  if (event.kind === 'storyAdvance') {
   if (storyBeat?.beat.lineId && storyBeat.page.instance === event.pageInstance && interactivePages().includes(storyBeat.page)) { drive(storyBeat.runner, true); update(); }
   continue;
  }
  if (event.kind === 'stageClick') {
   if (stageObjects && stagePage && pageIsOpen(stagePage) && interactivePages().includes(stagePage) && !stagePage.closing && !detailPage() && currentStageHotspots().some(hotspot => hotspot.id === event.objectId)) {
    sequence(behaviorSteps(stagePage, 'click', event.objectId, { stageObject: event.objectId }), stagePage);
    update();
   }
   continue;
  }
  if(event.kind==='historyData'){if(event.nodeId&&!project.nodes.some(n=>n.kind==='passage'&&n.id===event.nodeId))continue;historySource={nodeId:event.nodeId,empty:event.empty};voice={...voice,playback:undefined};continue;}
  if(event.kind==='choiceData'){if(event.nodeId&&!project.nodes.some(node=>node.kind==='choice'&&node.id===event.nodeId))continue;choiceNodeId=event.nodeId;choiceGeneration++;choiceSelection=undefined;continue;}
  if(event.kind==='galleryData'){
   galleryUnlocks=event.ids;
   for(const page of [root,...openPages]){
    page.gallery={pages:page.gallery.pages};page.repeatGalleryGeneration=undefined;
    for(const row of page.components.filter(component=>component.repeat?.source==='galleryEntries')){
     const state=repeatState(page,row.id);page.repeatLists.set(row.id,{...state,generation:state.generation+1});
    }
   }
   update(false);continue;
  }
  if(event.kind==='repeatGalleryDetail'){
   const page=detailPage();
   if(page?.instance===event.pageInstance&&page.gallery.detail?.componentId===event.rowId&&page.repeatGalleryGeneration===event.generation){
    page.gallery=galleryPreviewDetailAction(page.gallery,event.action);
    if(!page.gallery.detail)page.repeatGalleryGeneration=undefined;
    update(false);
   }
   continue;
  }
  if(event.kind==='repeatPage'||event.kind==='repeatRecord'){
   if(detailPage())continue;
   const page=interactivePages().find(page=>page.instance===event.pageInstance&&pageIsOpen(page)&&!page.closing&&!page.closeRequest);
   const row=page?.components.find(component=>component.id===event.rowId), source=row?.repeat?.source;
   if(!page||!row||!uiSystemRepeat(source)||!visible(row,page)||!enabled(row,page)||!row.parentId)continue;
   const area=layoutFor(page).get(row.parentId);
   if(!area||area.clippedOut)continue;
   const state=repeatState(page,row.id);
   if(event.generation!==state.generation)continue;
   if(event.kind==='repeatPage'){
    const maximum=(repeatPageCount(row)??10000)-1;
    const targets:UiRepeatPage[]=[Math.max(0,state.manualPage-1),state.manualPage,Math.min(maximum,state.manualPage+1)];
    if(source==='saveSlots')targets.push('auto','quick');
    if(event.page!==state.page&&targets.includes(event.page)){
     page.repeatLists.set(row.id,{page:event.page,manualPage:typeof event.page==='number'?event.page:state.manualPage,generation:state.generation+1});
     page.repeatNotice=undefined;
    }
    continue;
   }
   const action=page.components.find(component=>component.id===event.componentId);
   if(!action||uiRepeatRow(page.components,action)?.id!==row.id||[action,...uiAncestors(page.components,action.id)].some(part=>part.saveMode&&part.saveMode!==page.saveMode))continue;
   const currentRecord = () => {
    if (!componentActive(page,action.id) || !visible(row,page) || !enabled(row,page) || repeatState(page,row.id).generation !== event.generation) return;
    return repeatRecords(page,row,state).find(record=>record.key===event.recordKey && uiRepeatRecordCanActivate(project,page.components,action.id,record,context.variables,source,valueContext(page)));
   };
   const record = currentRecord(); if (!record) continue;
   const perform = (item: typeof record & {}) => {
    if (source === 'saveSlots') {
     const label = String(item.values.saveSlotLabel), save = page.saveMode === 'save' && state.page !== 'auto';
     if (save && !item.saveSample) page.repeatNotice = `预演：选择保存示例槽位 ${label}。请在试玩中验证真实进度。`;
     else sampleSlotAction(page, save ? 'overwriteSave' : 'loadSave', label, state.page, String(item.values.saveSlotTime ?? ''));
     return;
    }
    const detail=galleryPreviewDetail(row,item.key,String(item.values.galleryTitle),item.assetIds??[]);
    if (detail) {
     page.gallery={...page.gallery,detail};page.repeatGalleryGeneration=state.generation+1;
     page.repeatLists.set(row.id,{...state,generation:state.generation+1}); update(false);
    }
   };
   if (!waitForButtonConfirmation(page,action,() => { const current=currentRecord(); if (current) perform(current); })) perform(record);
   flush();
   continue;
  }
  if(event.kind==='record'){
   if(event.generation!==choiceGeneration||choiceSelection||detailPage())continue;
   const page=interactivePages().find(page=>hostPage(page,'choice')&&page.instance===event.pageInstance);
   const source=page?.components.find(component=>component.id===event.componentId);
   if (!page || !source) continue;
   const currentRecord = () => {
    if (event.generation!==choiceGeneration || choiceSelection || !componentActive(page,source.id)) return;
    const dedicated = source.kind==='choiceList' && visible(source,page) && enabled(source,page) && !geometryFor(source.id)?.clippedOut;
    return uiChoicePreviewRecords(project,context.variables,choiceNodeId).find(record => record.key===event.recordKey && record.enabled && (dedicated || uiRepeatRecordCanActivate(project,page.components,source.id,record,context.variables,'choices',valueContext(page))));
   };
   const record = currentRecord(); if (!record) continue;
   const perform = (item: typeof record & {}) => { choiceSelection={key:item.key,text:String(item.values.choiceText??''),targetId:item.targetId}; choiceGeneration++; if (storyBeat?.page === page && !storyBeat.beat.lineId) drive(storyBeat.runner, item.key); };
   if (!waitForButtonConfirmation(page,source,() => { const current=currentRecord(); if (current) perform(current); })) perform(record);
   flush();
   continue;
  }
  if(event.kind==='musicStop'){musicOwner?.hold?.release(elapsed);musicOwner=undefined;music={...music,playback:undefined};continue;}
  if(event.kind==='musicEnded'){if(music.playback?.requestId===event.requestId){if(event.failed || musicOwner?.listId && !musicOwner.loop){musicOwner?.hold?.release(elapsed);musicOwner=undefined;music={...music,playback:undefined};}else music=musicOwner?.listId ? {...music,serial:music.serial+1,playback:{...music.playback,requestId:music.serial+1}} : musicPreviewAction(music,unlockedMusic(),'ended');}continue;}
  if(event.kind==='musicData'){musicUnlocks=event.ids?.filter(id=>project.assets.some(a=>a.kind==='audio'&&a.id===id));musicOwner?.hold?.release(elapsed);musicOwner=undefined;music={...music,playback:undefined,order:undefined};continue;}
  if(event.kind==='voiceEnded'){if(voice.playback?.requestId===event.requestId)voice={...voice,playback:undefined};continue;}
  if(event.kind==='voiceData'){
   const candidates=[...voiceCollectionEntries(project,voice),...storyVoiceLogEntries(project)];
   const ids=event.ids?.filter(id=>(event.data==='favorites'?candidates:voiceEntries).some(entry=>entry.id===id));
   if(event.data==='favorites'){
    const favorites=[...new Set(ids??voiceEntries.map(entry=>entry.id))],logs={...voice.logs};
    for(const entry of candidates)if(entry.id!==entry.assetId&&favorites.includes(entry.id)&&!logs[entry.id])logs[entry.id]={...entry};
    voice={...voice,favorites,logs};
   }else voiceUnlocks=ids;
   voice={...voice,playback:undefined};normalizeVoices();continue;
  }
  syncButtonStates();
  if (event.kind === 'advance') { advance(event.seconds); syncRepeatGalleryDetail(); syncButtonStates(); syncImageRequests(); syncVideoRequests(); syncSpineRequests(); continue; }
  if (event.kind === 'saveSample') {
   const page = active();
   if (page && hostPage(page,'save') && page.instance === event.pageInstance && interactivePages().includes(page) && (event.action !== 'overwriteSave' || page.saveMode === 'save')) sampleSlotAction(page, event.action, '01');
   flush(); continue;
  }
  if (event.kind === 'confirmBackdrop') {
   const page = active();
   if (page?.backdrop && !page.backdrop.backdropAction && page.instance === event.requestId && !page.closing && !page.closeRequest && interactivePages().includes(page)) { back(page); flush(); }
   continue;
  }
  if (event.kind === 'spine') {
   const page = pageInstances().find(page => pageIsOpen(page) && page.instance === event.pageInstance && page.components.some(c => c.id === event.componentId && c.kind === 'spine'));
   const request = spineRequestForId(event.componentId);
   if (!page || !request) continue;
   const accepted = acceptUiSpineReport(request, event); if (!accepted) continue;
   spineRequests.set(event.componentId, accepted);
   if (event.status === 'completed' || event.status === 'failed') {
    const handlers = projectGraphs(project).flatMap(g => uiGraphOnPage(project, g, page.id) ? g.nodes.filter(n => n.type === 'eventSpine' && n.properties.componentId === event.componentId && n.properties.trigger === event.status && uiEventInActiveInstance(project, n)).map(n => ({ g, n })) : []);
    const payload = { assetId: accepted.assetId, animation: accepted.animation, skin: accepted.skin, position: accepted.position, duration: accepted.duration, error: accepted.error };
    sequence(handlers.map(({ g, n }) => next => run(g.id, n.id, next, payload, page)), page);
   }
   update(false); continue;
  }
  if (event.kind === 'video') {
   const page = pageInstances().find(page => pageIsOpen(page) && page.instance === event.pageInstance && page.components.some(c => c.id === event.componentId && c.kind === 'video'));
   const request = videoRequestForId(event.componentId);
   if (!page || !request) continue;
   const accepted = acceptUiVideoReport(request, event); if (!accepted) continue;
   videoRequests.set(event.componentId, accepted);
   if (event.status === 'ended' || event.status === 'failed') {
    const handlers = projectGraphs(project).flatMap(g => uiGraphOnPage(project, g, page.id) ? g.nodes.filter(n => n.type === 'eventVideo' && n.properties.componentId === event.componentId && n.properties.trigger === event.status && uiEventInActiveInstance(project, n)).map(n => ({ g, n })) : []);
    const payload = { assetId: accepted.assetId, position: accepted.position, duration: accepted.duration, durationKnown: accepted.durationKnown, error: accepted.error };
    sequence(handlers.map(({ g, n }) => next => run(g.id, n.id, next, payload, page)), page);
   }
   update(false); continue;
  }
  if (event.kind === 'image') {
   const page = pageInstances().find(page => pageIsOpen(page) && page.instance === event.pageInstance && page.components.some(c => c.id === event.componentId && c.kind === 'image'));
   const component = page?.components.find(c => c.id === event.componentId), request = imageRequestForId(event.componentId);
   if (!page || !component || !request || !layers().includes(page) || !visible(component, page)) continue;
   const accepted = acceptUiImageReport(request, event); if (!accepted) continue;
   imageRequests.set(component.id, accepted);
   const handlers = projectGraphs(project).flatMap(g => uiGraphOnPage(project, g, page.id) ? g.nodes.filter(n => n.type === 'eventImage' && n.properties.componentId === component.id && n.properties.trigger === event.status && uiEventInActiveInstance(project, n)).map(n => ({ g, n })) : []);
   const payload = { assetId: accepted.assetId, error: accepted.error, width: accepted.width, height: accepted.height };
   sequence(handlers.map(({ g, n }) => next => run(g.id, n.id, next, payload, page)), page);
   update(false); continue;
  }
  const detail = detailPage();
  if (detail && ['click', 'button', 'control', 'textCommit', 'key', 'gallery', 'cancelPage', 'confirm', 'voice', 'music', 'history', 'scroll'].includes(event.kind)) {
   const component = detail.components.find(c => c.id === detail.gallery.detail!.componentId);
   const keyActions: Record<string, 'close' | 'previous' | 'next'> = { K_ESCAPE: 'close', K_LEFT: 'previous', K_RIGHT: 'next' };
   const action = event.kind === 'key' && keyActions[event.key];
   if (component && action) detail.gallery = galleryPreviewDetailAction(detail.gallery, action);
   else if (component && event.kind === 'gallery' && event.componentId === component.id && detail.repeatGalleryGeneration === undefined) detail.gallery = galleryPreviewAction(project, component, detail.gallery, event, galleryUnlocks, context.variables);
   if(!detail.gallery.detail)detail.repeatGalleryGeneration=undefined;
   update(); continue;
  }
  if(event.kind==='confirm'){const page=active();if(page&&confirmHost(page)&&(event.value||page.canCancel!==false)&&page.instance===event.requestId){close(page.id,event.value?'确定':'取消',event.value?'completed':'cancelled',{},undefined,page);flush();}}
  else if (event.kind === 'cancelPage') { const page = [...interactivePages()].reverse().find(canGoBack); if (page?.id === event.pageId) { back(page); flush(); } }
  else if (event.kind === 'parameter') {
   const variable = project.variables.find(v => v.id === event.id);
   if (!variable || typeof event.value !== variableValueType(variable) || typeof event.value === 'number' && !Number.isFinite(event.value)) { incomplete('测试参数已不存在，或输入值与其类型不匹配。', { variableId: event.id }); continue; }
   if (!writeParameter(event.id, event.value)) incomplete('测试参数值不适用于当前关联属性，原值已保留。', { variableId: event.id });
  } else if (event.kind === 'key') {
   if (!Object.hasOwn(blueprintKeyNames, event.key)) { incomplete('该按键尚不支持页面预演：' + event.key); continue; }
   for (const page of [...interactivePages()].reverse()) {
    if (event.key === 'K_ESCAPE' && confirmHost(page)) { if (page.opening.closeOnEscape) { back(page); flush(); } break; }
    const shortcut = uiPaintOrder(page.components).reverse().find(c => uiPreviewShortcutKey(uiButtonShortcut(c)) === event.key && visible(c, page) && !geometryFor(c.id)?.clippedOut);
    if (shortcut) { click(page, shortcut); break; }
    const handlers = projectGraphs(project).flatMap(graph => graph.nodes.filter(n => n.type === 'eventKey' && uiGraphOnPage(project,graph,page.id) && n.properties.pageId === page.id && String(n.properties.key ?? 'K_SPACE') === event.key && uiEventInActiveInstance(project, n)).map(node => ({ graph, node })));
    if (handlers.length) { sequence(handlers.map(({graph,node})=>next=>run(graph.id,node.id,next,undefined,page)), page); break; }
    if (event.key === 'K_ESCAPE' && canGoBack(page)) { back(page); flush(); break; }
   }
  } else {
   const found = locate(event.componentId); if (!found || !visible(found.component,found.page) || geometryFor(found.component.id)?.clippedOut || !enabled(found.component,found.page)) { trace?.record([], { kind: 'stop', componentId: event.componentId, pageId: found?.page.id, pageInstance: found?.page.instance, trigger, reason: !found ? '控件不存在或不在可交互页面。' : '控件隐藏或不可用，事件未触发。' }); continue; }
   const { page, component } = found;
   if (uiRepeatRow(page.components, component)) continue;
   if ('pageInstance' in event && event.pageInstance !== undefined && event.pageInstance !== page.instance) continue;
   if ('listItemId' in event && event.listItemId !== undefined && managedData(page, component.id)?.value.item?.id !== event.listItemId) continue;
   if (event.kind === 'button') {if(event.trigger==='cancel'||isUiButtonEvent(event.trigger))pointer(page,component,event.trigger,event.inside);else incomplete('该按钮触发方式尚不支持页面预演。', { pageId: page.id, pageInstance: page.instance, componentId: component.id });}
   else if (event.kind === 'click') activate(page, component);
   else if (event.kind === 'pauseAction' && component.kind === 'pauseMenu') {
    if (event.action === 'return') back(page);
    else if (event.action === 'mainMenu') systemConfirm(page, 'mainMenu', '确定要返回标题画面吗？', returnToTitle, componentLease(page, component.id));
    else if (uiActionAvailable(theme, event.action)) navigate(event.action === 'preferences' ? 'ui:preferences' : 'ui:save', event.action === 'preferences' ? undefined : event.action);
   }
   else if(event.kind==='music' && component.kind==='musicTrackList'){
    const view=musicCollectionView(project,component,page.musicPages[component.id],musicUnlocks,musicEntries);
    if(event.action==='page'){if(Number.isInteger(event.page)&&event.page>=0&&event.page<view.pages)page.musicPages[component.id]=event.page;}
    else if(view.entries.some(a=>a.id===event.assetId&&a.unlocked)){music=musicPreviewAction(music,[...new Set([...unlockedMusic(), event.assetId])],'play',event.assetId);musicOwner={...mediaOwner(page,component),hold:musicOwner?.hold?.active()?musicOwner.hold:audioSources.holdBackground(elapsed)};}
   }
   else if(event.kind==='history'){
    const previous=voice.playback?.requestId;
    const line=historyPreviewEntries(project,historySource).find(l=>l.id===event.lineId);
    const gain=context.characterVolumes?.[line?.speakerId??'']??context.characterVolumes?.['']??Number(context.preferences?.characterVolume??1);
    voice=historyPreviewAction(project,component,voice,historySource,event,voiceUnlocks,gain);
    if(event.action==='play'&&voice.playback&&voice.playback.requestId!==previous)voiceOwner=mediaOwner(page,component);
   }
   else if(event.kind==='voice'){
    const previous=voice.playback?.requestId;
    const entry='assetId' in event?voiceCollectionEntries(project,voice).find(entry=>entry.id===event.assetId):undefined;
    const gain=context.characterVolumes?.[entry?.speakerId??'']??context.characterVolumes?.['']??Number(context.preferences?.characterVolume??1);
    const result=voiceCollectionAction(project,component,voice,page.voice[component.id],event,voiceUnlocks,gain);
    if(result.confirmation){
     const targetId=systemPageTarget(project,'messageBox'),messageId=confirmationMessageInputId(project,targetId);
     openConfirmation(page,defaultConfirmationPageId,messageId?{[messageId]:result.confirmation.message}:{},value=>{
      if(value.reason!=='completed'||value.actionId&&value.actionId!==dialogRoleActionId(project,targetId,'accept')||!pageIsOpen(page)||!layers().includes(page)||!visible(component,page)||!enabled(component,page))return;
      const accepted=voiceCollectionAction(project,component,voice,page.voice[component.id],event,voiceUnlocks,gain,{confirmed:true});
      voice=accepted.state;page.voice[component.id]=accepted.view;
     }, undefined, false, componentLease(page, component.id),false,result.confirmation.message);
    }else{voice=result.state;page.voice[component.id]=result.view;}
    if(event.action==='play'&&voice.playback&&voice.playback.requestId!==previous)voiceOwner=mediaOwner(page,component);
   }
   else if (event.kind === 'gallery') page.gallery = galleryPreviewAction(project, component, page.gallery, event, galleryUnlocks, context.variables);
   else if (event.kind === 'scroll') {
     const geometry = geometryFor(component.id), mode = get(component.id, 'scrollMode');
     if (!geometry || geometry.clippedOut || !Number.isFinite(event.dx) || !Number.isFinite(event.dy)) continue;
     for (const [property, enabledAxis, delta, current, minimum, maximum] of [
      ['scrollX', mode === 'horizontal' || mode === 'both', event.dx, geometry.scrollX, geometry.scrollMinimumX, geometry.scrollMaximumX],
      ['scrollY', mode === 'vertical' || mode === 'both', event.dy, geometry.scrollY, geometry.scrollMinimumY, geometry.scrollMaximumY],
     ] as const) if (enabledAxis && delta && propertySource(component.id, property)?.control?.mode !== 'follow') {
      const value = Math.max(minimum, Math.min(maximum, current + delta));
      // A blocked/clamped wheel event does not publish a computed layout value.
      if (value !== current) context.ui!.set(component.id, property, value);
     }
     for (const id of uiSubtreeIds(page.components, component.id)) buttonStates.delete(id);
     syncInputFocus();
    }
    else if (event.kind === 'focus') {
    if (event.focused && uiTextInput(project, component) && get(component.id, 'readOnly') !== true) inputFocus = { page, componentId: component.id };
    else if (inputFocus?.componentId === component.id) inputFocus = undefined;
   }
   else if(event.kind==='textCommit'){
    if (get(component.id, 'readOnly') === true) continue;
    if (inputFocus?.componentId === component.id) inputFocus = undefined;
    if(!uiTextInput(project,component)||!Object.hasOwn(uiTextCommitMethods,event.method)){incomplete('文字提交目标不是有效输入框，或提交方式不受支持。', { pageId: page.id, pageInstance: page.instance, componentId: component.id });continue;}
    const value=get(component.id, 'stringValue')!;
    const handlers=projectGraphs(project).flatMap(g=>uiGraphOnPage(project,g,page.id)?g.nodes.filter(n=>n.type==='eventTextCommitted'&&n.properties.componentId===component.id&&uiEventInActiveInstance(project,n)).map(n=>({g,n})):[]);
    sequence([...behaviorSteps(page, 'textCommitted', component.id, { value }), ...handlers.map(({g,n})=>(next:()=>void)=>run(g.id,n.id,next,{value,method:event.method},page))], page);
   }
   else if (event.kind === 'control' && ['preference', 'preferenceChoice'].includes(component.kind)) {
    if (windowSizeChoice(component) && context.preferences?.fullscreen) continue;
    if (get(component.id, 'readOnly') === true) continue;
    const control = effectiveControl(component.id);
    if (!control) { incomplete('控件绑定已失效。', { pageId: page.id, componentId: component.id }); continue; }
    if (control.choice && (event.optionsKey !== undefined && event.optionsKey !== uiControlOptionsKey(control.options) || event.optionIndex !== undefined && (!Number.isSafeInteger(event.optionIndex) || !control.options[event.optionIndex] || !uiControlOptionMatches(control.options[event.optionIndex].value, event.value)))) continue;
    const primary = uiControlPrimaryProperty(control), previous = get(component.id, primary);
    const problem = uiControlValueProblem(control, event.value, Number(get(component.id, 'maxLength') ?? 200));
    // A DOM selection can race a later range change even if the list is unchanged.
    if (problem && control.choice && event.optionsKey !== undefined) continue;
    if (problem) { incomplete(problem, { pageId: page.id, pageInstance: page.instance, componentId: component.id }); continue; }
    const output = control.pageOutput;
    const written = (!output || output.pageId === page.id && statePage(page.id) === page) && context.ui!.set(component.id, primary, event.value, 'source');
    if (!written) { incomplete('控件绑定拒绝本次输入。', { pageId: page.id, componentId: component.id }); continue; }
    const current = get(component.id, primary);
    if (previous !== undefined && current !== undefined && !uiControlOptionMatches(previous, current)) {
     const handlers=projectGraphs(project).flatMap(g=>uiGraphOnPage(project,g,page.id)?g.nodes.filter(n=>n.type==='eventValueChanged'&&n.properties.componentId===component.id&&uiEventInActiveInstance(project,n)).map(n=>({g,n})):[]);
     sequence([...behaviorSteps(page, 'valueChanged', component.id, { value: current, previous }), ...handlers.map(({g,n})=>(next:()=>void)=>run(g.id,n.id,next,{value:current!,previous},page))], page);
    }
   }
  }
  update();
 }
 syncButtonStates(); syncImageRequests(); syncVideoRequests(); syncSpineRequests();
 const componentSnapshot = (page: PreviewPage) => {
   const previousLayoutCache = layoutReadCache, previousPage = readingPage, previousTransforms = transformFrame;
   readingPage = page; transformFrame = { page, values: new Map() }; layoutReadCache = layoutFor(page);
  const rows = page.components.map(component => {
  const copy = cloneData(component);
  const c = isUiStageDisplayActive(component) ? withUiStageDisplayActive(copy) : copy;
  const repeatedPart = uiRepeatRow(page.components, component);
  if (repeatedPart && repeatedPart.id !== c.id) return { component: c, visible: false, state: 'idle' as const };
  for (const property of Object.keys(uiProperties) as UiProperty[]) {
    if (!uiProperties[property].writable) continue;
    if (property === 'text' && c.binding && !Object.hasOwn(overrides.get(c.id) ?? {}, 'text') && !propertySource(c.id, 'text')) continue;
    const value = get(c.id, property); if (value !== undefined) applyUiPropertySnapshot(c, property, value);
  }
  return { component: applyMotion(c, page), visible: ownVisible(c,page), state: !ownEnabled(c,page) || get(c.id, 'readOnly') === true ? 'disabled' as const : buttonStates.get(c.id)?.held&&buttonStates.get(c.id)?.hover?'pressed' as const : get(c.id, 'selected') === true ? 'selected' as const : buttonStates.get(c.id)?.hover?'hover' as const : 'idle' as const };
 });
  const byId = new Map(rows.map(row => [row.component.id, row]));
  layoutReadCache = previousLayoutCache; readingPage = previousPage; transformFrame = previousTransforms;
   return resolveUiHierarchy(rows.map(row => row.component), { viewport: project, state: c => byId.get(c.id)!.state, visible: c => byId.get(c.id)!.visible, playerOpacity: Number(context.preferences?.dialogueOpacity ?? 1) });
 };
 const snapshot = (page: PreviewPage) => ({ pageId: page.id, instance: page.instance, opening: page.opening, inputs: { ...page.inputs }, outputs: { ...page.outputs }, created: page.createdReady, focused: page.focused, closing: !!page.closing, closeRequested: !!page.closeRequest, variables: { ...page.variables }, hidden: !layers().includes(page), message: page.message, nativeConfirm: page.nativeConfirm, nativeLayout:page.nativeLayout, repeatComponents: page.components.some(component => component.repeat) ? page.projection.components : undefined, systemRepeats: repeatSnapshot(page), repeatGalleryGeneration: page.repeatGalleryGeneration, repeatNotice: page.repeatNotice, music: Object.fromEntries(page.components.filter(c=>c.kind==='musicTrackList').map(c=>[c.id,musicCollectionView(project,c,page.musicPages[c.id],musicUnlocks,musicEntries)])), voice: Object.fromEntries(page.components.filter(c=>c.kind==='voiceCollection').map(c=>[c.id,voiceCollectionView(project,c,voice,page.voice[c.id],voiceUnlocks)])), mode: page.mode, saveMode: page.saveMode, modal: page.modal, gallery: page.gallery, interactive: !detailPage() && interactivePages().includes(page), components: componentSnapshot(page) });
 const presented = (page: PreviewPage) => ({ ...snapshot(page), systemRole: page.systemRole, sounds:currentPageSounds(page), effectiveStates:indicatorStates(page), confirmationWindowId: page.confirmation?.windowId ?? page.backdrop?.windowId,
   managedItems: Object.fromEntries([...page.managed.parts.keys()].flatMap(id => { const item = managedData(page, id)?.value.item; return item ? [[id, item.id]] : []; })),
  repeatContext: page.components.some(component => component.repeat) ? { ...valueContext(page), content: { tooltip: currentTooltip(), confirmation: page.message } } : undefined,
  canCancel: page.canCancel, backdropCancel: !!page.backdrop && !page.backdrop.backdropAction,
  motionPreset: motionFor(page)?.preset, motionProgress: motionProgress(page) });
 const current = active(), visibleLayers = layers(), rendered = [...[root,...openPages].filter(p=>pageIsOpen(p)&&!visibleLayers.includes(p)),...visibleLayers].map(presented), top = current ? rendered.find(layer => layer.instance === current.instance) : undefined;
 const cancelTarget = [...interactivePages()].reverse().find(canGoBack);
 const keys = detailPage() ? ['K_ESCAPE', 'K_LEFT', 'K_RIGHT'] : [...new Set([...interactivePages().flatMap(p => uiPreviewKeys(project, p.id, p.components.filter(c=>visible(c,p) && !geometryFor(c.id)?.clippedOut))), ...(cancelTarget ? ['K_ESCAPE'] : [])])];
 const openComponentIds = new Set(pageInstances().filter(pageIsOpen).flatMap(page => page.components.map(component => component.id)));
 // An unopened page's explicit source may not accept the current parameter.
 // Inspect it when that page opens, rather than diagnosing it through this
 // compatibility snapshot of every control declared in the project.
 const snapshotControlActive = (id: string) => openComponentIds.has(id) || !Object.keys(componentById.get(id)?.propertyControls ?? {}).length;
 const controlValues = Object.fromEntries([...controlDefinitions].filter(([, control]) => !!control).map(([id, control]) => [id, snapshotControlActive(id) ? get(id, uiControlPrimaryProperty(control!)) : undefined]));
 const controlOptions = Object.fromEntries([...controlDefinitions].filter(([, control]) => control?.choice).map(([id, control]) => [id, ((snapshotControlActive(id) ? effectiveControl(id)?.options : undefined) ?? control!.options).map(option => ({ ...option }))]));
 const focusedComponentId = inputFocus && get(inputFocus.componentId, 'focused') === true ? inputFocus.componentId : undefined;
 const repeatPreview = { choiceNodeId, choiceGeneration, choiceSelection, galleryUnlocks, history: uiHistoryRepeatRecords(project, historySource), choices: choiceSelection ? [] : uiChoicePreviewRecords(project, context.variables, choiceNodeId) };
 const controllerProblems = [...new Set(visibleLayers.map(page => page.id))].flatMap(pageId => pageProjection(pageId).problems.map(problem => ({ ...problem, pageId })));
 const stageOutlet = uiStagePreviewOutlet(rendered);
 const showStorySample = host === 'story' && (stageGame || stageOutlet || projectedInitial.some(isUiStageDisplayActive) || project.ui.customPages.some(page => page.components.some(isUiStageDisplayActive)) || effectiveUiComponents(project.ui).some(isUiStageDisplayActive));
 const visualEvents = host === 'story' || !stageEvents.length ? stageEvents : stageEvents.filter(event => {
  const page = stageOwners.get(event);
  return stageOutlet ? stageOutlet.instance === page?.instance : !page?.components.some(isUiStageDisplayActive);
 });
 const stage = uiStagePlan(stageEvents, elapsed, showStorySample && !storyPlaying ? (options.getStoryStage ?? uiStageStorySample)(authoredProject) : stageReference, visualEvents.length === stageEvents.length ? stageEvents : visualEvents);
 if (storyTransition && elapsed < storyTransition.at + storyTransition.duration) stage.sample = { ...stage.sample, transition: { before: storyTransition.before, type: storyTransition.type, progress: Math.max(0, (elapsed - storyTransition.at) / storyTransition.duration) } };
 if (stageObjects) stage.sample = { ...stage.sample, state: stageObjects.projectStage(stage.sample.state) };
 if (audioSources.events.length) stage.audio = [...audioSources.events, ...stage.audio].sort((first, second) => first.at - second.at);
 const stageOutletReady = !!stageOutlet && (host === 'story' || visualEvents.some(({action}) => ['background','show','visual','chapter'].includes(action.kind)));
 const stageObjectPreview = stageObjects && stageGame && stagePage ? { id: stageGame.id, finished: stageFinished, values: { ...minigameValues }, hotspots: pageIsOpen(stagePage) && interactivePages().includes(stagePage) && !stagePage.closing && !detailPage() ? stageObjects.hotspots(stage.sample.state, { outlet: stageOutlet, layers: rendered, outletReady: stageOutletReady, mapStage: host === 'story', shake: stage.sample.shake }) : [] } : undefined;
  if (voiceOwner?.voiceCharacter !== undefined && voice.playback) voice = { ...voice, playback: { ...voice.playback, characterGain: Number(context.characterVolumes?.[voiceOwner.voiceCharacter] ?? context.preferences?.characterVolume ?? 1) } };
  return { audioRequests: Object.fromEntries([...audioSources.requests].map(([id, request]) => [id, { ...request }])), storyPlayback: storyBeat && { ...storyBeat.beat, pageInstance: storyBeat.page.instance }, componentRuntime: structuredClone(componentRuntime), clickPlanSessions:[...planRunners].flatMap(runner => runner.plan ? [structuredClone(runner.plan)] : []), stageObjectPreview, dialogueAdvanceNotice: current?.dialogueAdvanceNotice, stageOutlet, stageOutletReady,
  repeatPreview, controllerProblems, storyData: host === 'story' ? storyData : {}, spineProblems: Object.fromEntries(spineProblems), spineRequests: Object.fromEntries([...spineRequests].map(([id, request]) => [id, { ...request }])), videoRequests: Object.fromEntries([...videoRequests].map(([id, request]) => [id, { ...request }])), imageRequests: Object.fromEntries([...imageRequests].map(([id, request]) => [id, { ...request }])), controlValues, controlOptions, focusedComponentId, inputFocusCommand, clickFeedback, tasks: [...tasks.values()].map(({ handle, graphId, status, reason, outputs }) => ({ handle, graphId, status, reason, outputs: { ...outputs } })), taskWaiting: taskWaits.size, trace: trace?.snapshot(), pageResults, stage, stageWaiting:[...timedWaits.values()].filter(wait=>!wait.preset).length, historySource, history:historyPreviewView(project,voice,historySource,voiceUnlocks), music, musicUnlocks,
  musicRoomOpen:visibleLayers.some(page => hostPage(page,'musicRoom') || [...page.managed.specs.values()].some(spec => spec.enabled && spec.list.kind === 'music')),
  voice, voiceUnlocks, muted, transitions, pageId: current?.id ?? root.id, host, returnPageId, gallery: current?.gallery ?? { pages: {} } as GalleryPreviewState, saveMode: current?.saveMode, layers: rendered, keys, cancelPageId: cancelTarget?.id, closed: visibleLayers.length === 0, waitingPages: openPages.filter(p => ['waiting','confirm','menu'].includes(p.mode)).map(p => p.id), characterVolumes: context.characterVolumes, preferences: Object.fromEntries(playerPreferenceKeys.map(key => [key, context.preferences?.[key] ?? preferenceDefaults[key]])), elapsed, fired, exhausted, stopReason, incomplete: context.incomplete, variables: context.variables, components: top?.components.filter(row => top.pageId !== 'ui:main' || !nativeIds.has(row.component.id)) ?? [] };
}

