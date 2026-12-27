import type { UiVideoOperation } from './ui-video';
import { createStoryObjectPreview } from './story-object-preview';
import { blueprintOutputProblem } from './blueprint-results';
import { blueprintInputBindingProblem, hasBoundBlueprintInputs } from './blueprint-input-bindings';
import type { AudioSourceOperation } from './audio-source-schema';
import type { PreviewPlanOperation } from './ui-click-plan-preview';
import { blueprintTransformFields } from './blueprint-ui-transform';
import { confirmationInputPinId, confirmationMessageInputId, confirmationResultOutputId, confirmationPageInterface, confirmationPageProblem, defaultConfirmationPageId, dialogRoleActionId } from './ui-confirmation';
import { usesAuthoredDialogInterface } from './ui-dialog-contract';
import { blueprintValueSchema, isUiTransform, type BlueprintValue } from './ui-transform-value';
import { behaviorScriptProblem, behaviorScriptWriteBatch, compileBehaviorScript, evaluateBehaviorScript, evaluateBehaviorScriptTransaction, type ScriptValue } from './behavior-script';
import { uiControlOptionExecutionPin, uiControlOptionEditInputs, uiControlOptionsKnown, type UiControlOptionEdit, type UiControlOptionResult } from './ui-control-options';
import type { UiControlRange } from './ui-control-properties';
import { uiAnimationPlayModes } from './ui-animation-clips';
import { uiPageClosedOperationProblem, uiPageContractProblem, uiPageInputValues, uiPageInterface, uiPageNodeContractId, uiPageNodePageId, validUiPageParameterValue } from './ui-page-interface';
import type { BlueprintTaskPreviewHost, PreviewTaskSubmission } from './blueprint-task-preview';
import { blueprintTaskVersion, blueprintTaskScope, blueprintTaskPageId, blueprintTaskFinished, blueprintTaskProblems, transitionBlueprintThrottle, validBlueprintTaskValue } from './blueprint-tasks';
import { evaluateBlueprintChoice, selectBlueprintChoice } from './blueprint-choice';
import { evaluateBlueprintNumeric, isBlueprintNumericType, type BlueprintNumericResult } from './blueprint-numeric';
import { createValidatedNumericProfileBindings, numericNodeDefinition, numericNodeDefinitions } from './blueprints/numeric-registry';
import { blueprintFlowControlInitial, blueprintFlowControlPageId, blueprintFlowControlScope, transitionBlueprintFlowControl } from './blueprint-flow-control';
import type { BlueprintTraceRecorder, BlueprintTraceData, BlueprintTraceFrame, BlueprintTraceLocation } from './blueprint-trace';
import { createBlueprintPlaybackOrigins } from './blueprint-playback-origins';
import { blueprintStateScope, blueprintStateVariable, blueprintStatePageId, validBlueprintStateValue } from './blueprint-state';
import { uiPage, uiPageOpenProblem } from './ui-pages';
import { projectGraphs } from './project-resources';
import { notePreviewFocus, parseActorMotionSelection, resolvePreviewActorMotions } from './actor-motion';
import { createLineCuePreview, preparePreviewCues, previewLineActor, previewLineCueExpansion, type PreviewLineSource } from './line-cue-preview';
import { evaluateBlueprintLogic } from './blueprint-logic';
import { parseActorTransitions } from './actor-transitions';
import { createTimelinePlaybackLayout } from './performance-timeline';
import type { UiStoryBeat, UiStoryPlayRequest } from './ui-story-preview';
import { createTimelinePlaybackScope } from './timeline-playback-scope';
import { applyAudioClipInputs, audioClipFields } from './audio-clip';
import { interleaveProjectTimelines } from './timeline-interleave';
import { canLaunchTimeline } from './timeline-launch';
import { nodeMoveOffsets, nodeAfterOffsets } from './move-offsets';
import { applyVisualInputs, visualInputFields } from './visual-object';
import { materializeVisualCompositions } from './visual-composition';
import { actionSchema, type BlueprintNode, type LineCueAction, type Project, type StageAction, type VariableValue } from './model';
import { blueprintInputValue, blueprintPinsCompatible, blueprintScreens } from './blueprint';
import { sceneOwnedClickPlan } from './blueprint-interaction';
import { uiStoryPlaybackTarget } from './ui-story-playback-target';
import { resolveStoryEntry, storyEntryTarget, storyEntryTransition } from './story-entry';
import { newGameNodeOptions, newGameProblems } from './new-game';
import type { NewGameOptions } from './new-game-schema';
import { isUiObjectBlueprintNode, uiObjectBlueprintWireProblem } from './blueprint-ui-object-nodes';
import type { PreviewUiObjectReferences } from './blueprint-ui-object-preview';
import { expandStageAction, textCommandAction } from './text-script';
import { validPlayerPreference, playerPreferences, type PlayerPreference } from './preferences';
import { gameRuntimeBindingValue } from './game-runtime';
import { gameRuntimePreviewSettings, validGameRuntimeValue } from './game-runtime-preview';
import { rawSavedBlueprintAction, speakerExpression } from './blueprint-authoring';
import { performanceTiming } from './performance-timing';
import { portraitPlacement } from './portrait';
import { characterDisplayPreset, characterFramingPreset, resolveShowAction, resolveShowTarget } from './character-presets';
import { actorKey, parseActorInstance, type ShowActor } from './actor-instance';
import { uiPageReason, type UiPageCompletion, type UiPageReason } from './ui-page-session';
import { openingInputFromModal, resolveUiPageOpening, uiPageOpeningProblem, type UiPageOpening } from './ui-page-opening';
import { blueprintUiPropertyDefinition, type BlueprintUiPropertyAssignment } from './blueprint-ui-property-batch';
import { uiPageComponents } from './ui-logic';
import { uiRepeatRow, uiRepeatSiblings } from './ui-repeat';
import type { ComponentValue } from './component-v2-schema';
import type { ScriptHost } from './behavior-script';
import { componentDefinitionV2 } from './component-v2-contract';
import { previewStageObjectData, previewStageObjectOperation, type StagePreviewHost } from './stage-object-preview';
import { stageObjectNodeTypes } from './stage-object-schema';
import { explicitlyShowsExpression, noteImplicitActorExpression } from './character-appearance';
import { lineStoryCueProblem } from './line-story-cue';
import { isGlobalGameDataKey } from './game-data-keys';
import { gameDataEntry } from './game-data';

export type PreviewNumericHandler = (input: (pin: string) => unknown, mode?: unknown) => BlueprintNumericResult;
/** The validated functions here are the functions actually invoked by preview-flow. */
export const previewFlowNumericBindings = createValidatedNumericProfileBindings<PreviewNumericHandler>('preview-flow', numericNodeDefinitions, numericNodeDefinitions.map(definition => ({
  storedType: definition.storedType, definitionId: definition.id, contractVersion: definition.contractVersion, semanticVersion: definition.semanticVersion,
  handler: (input, mode) => evaluateBlueprintNumeric(definition.storedType, input, mode),
})));

export interface PreviewActionOrigin { nodeId: string; lineId: string; actionIndex: number; direct: boolean; sceneId?: string; blueprintId?: string; blueprintNodeId?: string; visualTimeScales?: Record<string, number> }
export interface PreviewActionContext {
  occupiedExit?: string;
  storyObjects?: ReturnType<typeof createStoryObjectPreview>;
  gameData?: (key: import('./game-data-keys').GlobalGameDataKey) => VariableValue | undefined;
  uiObjectReferences?: PreviewUiObjectReferences;
  componentEntryAllowed?: (graphId: string) => boolean;
  componentOperationAllowed?: (nodeType: string) => boolean;
  stageObjects?: StagePreviewHost;
  minigame?: { get: (key: string, fallback: VariableValue | undefined) => VariableValue | undefined; set: (key: string, value: unknown) => boolean };
  componentRuntime?: { getState: (name: string) => ComponentValue | undefined; setState: (name: string, value: ComponentValue) => boolean; sendMessage: (name: string, value?: ComponentValue) => boolean; eventValue: (name: string) => ComponentValue | undefined; input: (graphId: string, name: string) => ComponentValue | undefined; callBlueprint?: ScriptHost['callBlueprint']; scriptHost?: (graphId: string, inputs: Record<string, ComponentValue>) => ScriptHost; applyJournal?: (graphId: string, inputs: Record<string, ComponentValue>, journal: import('./behavior-script').ScriptJournal) => boolean; variableAllowed?: (id: string, access: 'read' | 'write') => boolean; functionAllowed?: (id: string) => boolean; getVariable?: (fieldId: string) => VariableValue | undefined; setVariable?: (fieldId: string, value: VariableValue) => boolean; startTask?: (submission: PreviewTaskSubmission, inputs: Record<string, ComponentValue>) => ReturnType<BlueprintTaskPreviewHost['start']>; taskOutputs?: (handle: string) => Record<string, ComponentValue> | undefined };
  executionAlive?: () => boolean;
  audioSource?: (id: string, operation: AudioSourceOperation, value?: boolean, assetId?: string) => boolean;
  setPreference?: (key: PlayerPreference, value: VariableValue, character?: string) => boolean;
  getPreference?: (key: PlayerPreference, character?: string) => VariableValue | undefined;
  componentTargetAllowed?: (id: unknown, access?: 'read' | 'write') => boolean;
  /** Duration sampling may prepare only fixed call dependencies; resources remain available. */
  samplingGraphIds?: ReadonlySet<string>;
  /** Explicit global writes let an interactive host transfer parameter animation ownership. */
  setParameter?: (parameterId: string, value: VariableValue) => boolean;
  setParameters?: (changes: Record<string, VariableValue>) => boolean;
  pageInterface?: { phase: () => string | undefined; get: (pageId: string, direction: 'inputs' | 'outputs', parameterId: string) => BlueprintValue | undefined; setOutput: (pageId: string, parameterId: string, value: BlueprintValue) => boolean; preventClose: (pageId: string) => boolean }; tasks?: BlueprintTaskPreviewHost; time?: () => number; trace?: BlueprintTraceRecorder; pageState?: { throttle?: (pageId: string, graphId: string, nodeId: string, entry: string, seconds: unknown) => ReturnType<typeof transitionBlueprintThrottle>; control?: (pageId: string, graphId: string, node: BlueprintNode, entry: string) => ReturnType<typeof transitionBlueprintFlowControl>; instance?: (pageId: string) => number | undefined; get: (pageId: string, variableId: string) => VariableValue | undefined; set: (pageId: string, variableId: string, value: VariableValue) => boolean };
  /** Resolve one authored call before expanding its child. */
  captureBlueprintCall?: { graphId: string; nodeId: string; inputs?: Record<string, BlueprintValue> };
  /** Internal duration sampling, before row layout exists. */ samplingTimelineNode?: boolean; yieldStageActions?:boolean; preferences?: Partial<Record<PlayerPreference,VariableValue>>; characterVolumes?: Record<string,number>; ui?: {playSpine?:(id:string,animation:unknown,loop:unknown,restart:unknown)=>boolean;pauseSpine?:(id:string,paused:unknown)=>boolean;video?:(id:string,operation:UiVideoOperation,value?:boolean)=>boolean;getOption?:(id:string,index:unknown,valueType:unknown)=>UiControlOptionResult|undefined;editOptions?:(id:string,operation:unknown,input:UiControlOptionEdit)=>boolean;requestFocus?:(id:string,focused:boolean)=>boolean|undefined;setRange?:(id:string,range:UiControlRange)=>boolean;resetRange?:(id:string)=>boolean;get:(id:string,property:string)=>VariableValue|undefined;getDefault?:(id:string,property:string)=>VariableValue|undefined;resetProperty?:(id:string,property:string)=>boolean;set:(id:string,property:string,value:VariableValue|undefined,writeMode?:string)=>boolean;setMany?:(id:string,assignments:readonly BlueprintUiPropertyAssignment[])=>boolean;reset:(id:string)=>boolean;stopAnimation?:(id:string,property:string,finish:boolean)=>boolean;stopPlayback?:(id:string,finish:boolean)=>boolean}; actionOrigins?: Map<StageAction, PreviewActionOrigin>; visualTimeScales?: Map<string, number>; variables: Record<string, VariableValue>; incomplete: boolean; speakerId?: string; actors: Map<string, ShowActor> }
export const previewActionContext = (project: Project): PreviewActionContext => ({ variables: Object.fromEntries(project.variables.map(v => [v.id, v.initial])), incomplete: false, actors: new Map() });

export function storyPreviewContext(project: Project): PreviewActionContext {
  const storyObjects = createStoryObjectPreview(project);
  return { ...previewActionContext(project), preferences: {}, characterVolumes: {}, ...(storyObjects ? { storyObjects } : {}) };
}

export function copyStoryPreferences(context: PreviewActionContext) {
  return { preferences: context.preferences && { ...context.preferences }, characterVolumes: context.characterVolumes && { ...context.characterVolumes } };
}

export type PreviewUiAnimationRequest = { kind:'animateUi'; componentId:string; property:string; value:VariableValue|undefined; duration:VariableValue|undefined; easing:string; wait:VariableValue|undefined };
type PreviewUiPresetRequest = { kind: 'playUiPreset'; componentId: string; presetId: string; duration: VariableValue | undefined; speed: VariableValue | undefined; wait: VariableValue | undefined };
type PreviewInteractionRequest = {kind:'startGame'; options:NewGameOptions} | UiStoryPlayRequest | UiStoryBeat | PreviewPlanOperation | {kind:'dataDialog'; pageId:string; inputs:Record<string,BlueprintValue>}
  | {kind:'finishDialog'; pageId:string; actionId:string; outputs:Record<string,BlueprintValue>}
  | {kind:'clickPlan'; planId:string; inputs:Record<string,ComponentValue>; scenePageId?:string};
export type PreviewUiRequest = {kind:'taskCheckpoint'} | {kind:'awaitTask';handle:string;graphId?:string} | {kind:"stage";action:StageAction} | PreviewUiAnimationRequest | PreviewUiPresetRequest | PreviewInteractionRequest | {kind:'playUiClip';animationId:string;playMode:VariableValue|undefined;loops:VariableValue|undefined;speed:VariableValue|undefined;fromCurrent:VariableValue|undefined;wait:VariableValue|undefined} | { kind: 'openPage'; pageId: string; wait: boolean; modal?: boolean; opening?: UiPageOpening; inputs?: Record<string, BlueprintValue>; saveMode?: 'save' | 'load' } | { kind: 'closePage'; pageId: string; result: string; reason: UiPageReason; outputs?: Record<string, BlueprintValue> } | { kind: 'confirm'; pageId: string; message: string; inputs: Record<string, BlueprintValue> } | { kind: 'menu'; screen: string };
export interface PreviewInteractionCompletion extends UiPageCompletion { actionId?:string; clickPlan?:{status:'completed'|'aborted'; outputs:Record<string,ComponentValue>} }
export type PreviewUiResult = string | boolean | PreviewInteractionCompletion | undefined;
export type PreviewActionIterator = Generator<PreviewUiRequest, void, PreviewUiResult>;

interface PreviewPlayback { project: Project; unsupportedTimelines: Set<string>; samplingLineCue?: boolean; staticPreview?: boolean; lineSource?: PreviewLineSource }
type PreviewOrigins = (Omit<PreviewActionOrigin, 'direct'> | undefined)[];
// A generated timeline join waits for existing clips. Keep this distinction
// outside StageAction so authoring data and ordinary pauses stay unchanged.
const timelineWaitActions = new WeakMap<StageAction, readonly StageAction[]>();
export const previewTimelineWaitActions = (action: StageAction) => timelineWaitActions.get(action);
const deferredLineSheets = new WeakSet<StageAction>();
const interruptedPreviewSequences = new WeakSet<StageAction[]>();
export { previewLineCueExpansion };
export const previewLineSheetDeferred = (action: StageAction) => deferredLineSheets.has(action);
export const previewSequenceInterrupted = (actions: StageAction[]) => interruptedPreviewSequences.has(actions);

function createPreviewPlayback(project: Project, reuseDisplayedLayout = false) {
  const scopeFor = createTimelinePlaybackScope(project);
  const layout = createTimelinePlaybackLayout(project, reuseDisplayedLayout);
  const unchanged: PreviewPlayback = { project, unsupportedTimelines: new Set() };
  const recent = new Map<string, PreviewPlayback>();
  return (source: readonly StageAction[]): PreviewPlayback => {
    const scope = scopeFor(source);
    if (scope?.size === 0) return unchanged;
    const key = JSON.stringify(scope ? [...scope].sort() : null);
    let playback = recent.get(key);
    if (playback) recent.delete(key);
    else {
      const unsupportedTimelines = new Set<string>();
      playback = { project: interleaveProjectTimelines(layout(scope), graph => unsupportedTimelines.add(graph.id), scope), unsupportedTimelines };
    }
    recent.set(key, playback);
    if (recent.size > 4) recent.delete(recent.keys().next().value!);
    return playback;
  };
}

/** A single route/stage traversal shares its private timeline preparation.
 * Keep this scoped to the traversal: authoring callers can mutate projects in place.
 * Variables, speakers, actors and call arguments are still evaluated for every line. */
export function createPreviewActionExpander(project: Project, reuseDisplayedLayout = false) {
  let playbackFor: ReturnType<typeof createPreviewPlayback> | undefined;
  return (source: StageAction[], context: PreviewActionContext, origins?: PreviewOrigins, lineSource?: PreviewLineSource): StageAction[] => {
    if (!source.length) return [];
    if (context.captureBlueprintCall || context.samplingTimelineNode) return expandPreviewActions(project, source, context, origins);
    playbackFor ??= createPreviewPlayback(project, reuseDisplayedLayout);
    return collectPreviewActions(previewActionRunner(project, source, context, origins, undefined, { ...playbackFor(source), staticPreview: true, lineSource }), context);
  };
}

/** Static callers stop at player input instead of applying the continuation early. */
export function expandPreviewActions(project: Project, source: StageAction[], context: PreviewActionContext, origins?: (Omit<PreviewActionOrigin, 'direct'> | undefined)[]): StageAction[] {
  const playback = context.captureBlueprintCall || context.samplingTimelineNode ? undefined : { ...createPreviewPlayback(project)(source), staticPreview: true };
  return collectPreviewActions(previewActionRunner(project, source, context, origins, undefined, playback), context);
}

function collectPreviewActions(runner: ReturnType<typeof previewActionRunner>, context: PreviewActionContext): StageAction[] {
  for (let step = runner.iterator.next(); !step.done; step = runner.iterator.next('')) {
    if (step.value.kind === 'stage') continue;
    context.incomplete = true;
    if (runner.actions.some(action => action.kind === 'linePerformance')) { runner.appendDeferredSheets(); runner.iterator.return(); break; }
    if (step.value.kind === 'startGame' || step.value.kind === 'playStory' || step.value.kind === 'storyBeat' || step.value.kind === 'awaitTask' || step.value.kind === 'taskCheckpoint' || step.value.kind === 'animateUi' || step.value.kind === 'playUiClip' || step.value.kind === 'playUiPreset' || step.value.kind === 'confirm' || step.value.kind === 'dataDialog' || step.value.kind === 'finishDialog' || step.value.kind === 'clickPlan' || step.value.kind === 'menu' || step.value.kind === 'openPage' && step.value.wait) { runner.appendDeferredSheets(); runner.iterator.return(); break; }
  }
  return runner.actions;
}

/** Shared interpreter; UI callers retain the iterator while waiting for a page result. */
export function previewActionRunner(project: Project, source: StageAction[], context: PreviewActionContext, origins?: (Omit<PreviewActionOrigin, 'direct'> | undefined)[], eventData?:{graphId:string;nodeId:string}&Record<string,ComponentValue>, playback?: PreviewPlayback, traceOrigin?: BlueprintTraceLocation & { parentStack?: BlueprintTraceFrame[] }, taskOptions?: { cooperative: boolean }) {
  const authoredProject = project;
  if (!playback && !context.captureBlueprintCall && !context.samplingTimelineNode) playback = createPreviewPlayback(project)(source);
  const unsupportedTimelines = playback?.unsupportedTimelines ?? new Set<string>();
  if (playback) project = playback.project;
  else if (!context.captureBlueprintCall && context.samplingTimelineNode) {
    project = interleaveProjectTimelines(project, graph => unsupportedTimelines.add(graph.id), context.samplingGraphIds);
  }
  const traceStack: BlueprintTraceFrame[] = [...traceOrigin?.parentStack ?? []];
  let storySettings: ReturnType<typeof gameRuntimePreviewSettings> | undefined;
  const runtimeSettings = () => project.gameRuntime ? storySettings ??= gameRuntimePreviewSettings(project) : undefined;
  const traceSources = context.trace ? createBlueprintPlaybackOrigins(authoredProject, project) : undefined;
  const traceNodes = new Map<number, string>();
  let cancelReason: string | undefined, failureReason: string | undefined, failures = 0, propertyBatchFailed = false;
  const observe = (data: BlueprintTraceData) => {
    if (!context.trace || !traceSources) return;
    const frame = traceStack.at(-1);
    context.trace.record(traceSources.stack(traceStack), traceSources.data({ nodeId: frame ? traceNodes.get(frame.id) : undefined, ...data }, frame?.graphId));
  };
  let lineClock: ReturnType<typeof createLineCuePreview> | undefined;
  const fail = (reason: string, nodeId?: string, code = 'executionFailed') => {
    if (lineClock || playback?.samplingLineCue) propertyBatchFailed = true;
    context.incomplete = true; failures++; failureReason ??= code;
    observe({ kind: 'stop', reason, ...(nodeId ? { nodeId } : {}) });
  };
  // A rejected v1 transaction propagates through this entire invocation, like
  // its native exception. Existing single-property failures keep their behavior.
  const rejectPropertyBatch = (reason: string, nodeId: string) => { propertyBatchFailed = true; fail(reason, nodeId); };
  const invalidReference = Symbol('invalidUiObjectReference');
  const rejectReference = (reason: string, nodeId: string): never => { rejectPropertyBatch(reason, nodeId); throw invalidReference; };
  const actions: StageAction[] = [];
  const beginLineClock = (owner: PreviewActionContext) => {
    if (!owner.storyObjects) {
      owner.storyObjects = createStoryObjectPreview(project, true)!;
      if (playback?.lineSource?.selected !== false) owner.storyObjects.beginCapture(owner);
      if (actions.length) owner.storyObjects.advanceTo(owner, performanceTiming(actions).at);
    }
    return createLineCuePreview(project, owner, owner.storyObjects, actions.length, (entry, branch) =>
      previewActionRunner(project, [entry], branch, undefined, undefined, { project, unsupportedTimelines, samplingLineCue: true }), playback?.lineSource);
  };
  if (playback?.staticPreview && source.some(action => action.kind === 'linePerformance')) lineClock = beginLineClock(context);
  const rootOutputs: Record<string, Record<string, ComponentValue>> = {};
  const pageValues = (values: Record<string, ComponentValue>): Record<string, BlueprintValue> => Object.fromEntries(Object.entries(values).filter((entry): entry is [string, BlueprintValue] => !Array.isArray(entry[1])));
  const reportedValues = (values: Record<string, ComponentValue>): Record<string, BlueprintValue> => Object.fromEntries(Object.entries(pageValues(values)).map(([key, result]) => [key, context.uiObjectReferences?.id(result) ?? result]));
  const actorOverrides: NonNullable<Extract<StageAction, { kind: 'show' }>['actorTransitions']>[] = [];
  const activeGraphs = new Set<string>();
  let budget = taskOptions?.cooperative ? 100000 : 1024;
  const checkpoint = function* (nodeId: string): Generator<PreviewUiRequest, boolean, PreviewUiResult> {
    if (lineClock?.stopped() || context.executionAlive?.() === false) return false;
    if (taskOptions?.cooperative) yield { kind: 'taskCheckpoint' };
    if (--budget < 0) { fail(taskOptions?.cooperative ? '任务达到 100000 个执行步骤的上限，已失败；未执行剩余节点。' : '当前静态预演达到执行步数上限；请使用按时间预演或实际游戏。', nodeId, 'stepLimit'); return false; }
    return true;
  };
  let origin: Omit<PreviewActionOrigin, 'direct'> | undefined, originalKind: StageAction['kind'] | undefined, sourceIndex = -1;
  const prepareActor = (action: StageAction) => {
    if (action.kind !== 'show' && action.kind !== 'hide' && action.kind !== 'playActorMotion') return;
    const overrides = actorOverrides.length ? Object.assign({}, ...actorOverrides) : undefined;
    const { rules } = resolvePreviewActorMotions(project, action, overrides);
    if (action.kind === 'show' && rules) action.actorTransitions = rules;
  };
  const prepareLineCue = (source: LineCueAction): LineCueAction => {
    let action = source;
    if (action.kind === 'show') {
      const resolved = action.characterId && action.expressionId ? action : resolveShowTarget(project, action, context.speakerId);
      if (resolved) action = resolved;
      if (action.presetId) {
        const preset = characterDisplayPreset(project, action.characterId, String(action.presetId));
        if (preset) action = { ...action, presetId: preset.id };
      }
    }
    if (action.kind === 'visual') action = applyVisualInputs(materializeVisualCompositions(project, action), {});
    if (action.kind === 'show') action = resolveShowAction(project, { ...action });
    prepareActor(action);
    if (source.kind === 'show' && action.kind === 'show' && !explicitlyShowsExpression(source)) noteImplicitActorExpression(action);
    return action;
  };
  const emit = function* (action: unknown, timelineActions?: readonly StageAction[], hideOthers = false):PreviewActionIterator {
    if (propertyBatchFailed || lineClock?.stopped()) return;
    let implicitExpression = false;
    if (action && typeof action === 'object' && 'kind' in action && action.kind === 'show') {
      const show = action as Extract<StageAction, { kind: 'show' }>;
      implicitExpression = !explicitlyShowsExpression(show);
      const resolved = show.characterId && show.expressionId ? show : resolveShowTarget(project, show, context.speakerId);
      if (!resolved) { if (show.characterId || show.expressionId && speakerExpression(project, context.speakerId)) fail('该节点的输入、目标或预览能力不可用。'); return; }
      if (!show.characterId && context.actors.get(actorKey(resolved))?.lifetime === 'persistent') resolved.lifetime = 'persistent';
      if (resolved.framingId) {
        const frame = characterFramingPreset(project, resolved.characterId, resolved.framingId);
        if (!frame) { fail(`立绘构图不存在：${resolved.framingId}`); return; }
        action = { ...resolved, framingId: /^(默认|default|角色默认)$/.test(resolved.framingId) ? 'default' : frame.id };
      } else action = resolved;
    }
    if (action && typeof action === 'object' && 'kind' in action && action.kind === 'show' && 'presetId' in action && action.presetId) {
      const show = action as Extract<StageAction, { kind: 'show' }>;
      const reference = String(show.presetId), preset = characterDisplayPreset(project, show.characterId, reference);
      if (!preset) { fail('该节点的输入、目标或预览能力不可用。'); return; }
      action = { ...show, presetId: /^(default|默认|角色默认)$/.test(reference) ? 'default' : preset.id };
    }
    const parsed = actionSchema.safeParse(action);
    if (!parsed.success) { fail('该节点的输入、目标或预览能力不可用。'); return; }
    try {
      const action = parsed.data.kind === 'show' ? resolveShowAction(project, parsed.data) : parsed.data;
      if (implicitExpression && action.kind === 'show') noteImplicitActorExpression(action);
      if (action.kind === 'linePerformance') {
        if (playback?.samplingLineCue) { rejectPropertyBatch('本句时间轴中的蓝图不能再嵌套本句演出。', action.id); return; }
        preparePreviewCues(project, action, prepareLineCue);
        if (playback?.staticPreview) lineClock ??= beginLineClock(context);
        else if (!context.samplingTimelineNode && action.cues.some(cue => previewLineCueExpansion(cue)?.actions.some(entry => entry.kind === 'blueprint'))) {
          const isolated = beginLineClock({ ...context, ...copyStoryPreferences(context), storyObjects: context.storyObjects?.fork(), variables: { ...context.variables }, actors: new Map(context.actors) });
          isolated.action(action);
          isolated.finish(false);
        }
      }
      if (action.kind === 'show' && !action.lifetime) action.lifetime = context.actors.get(actorKey(action))?.lifetime;
      const priorActor = lineClock && previewLineActor(context, action);
      prepareActor(action);
      if (hideOthers && action.kind === 'show') {
        const keep = actorKey(action);
        const others = [...context.actors].filter(([id, actor]) => id !== keep && actor.lifetime !== 'persistent');
        notePreviewFocus(action, context.actors.get(keep), others.map(([, actor]) => actor));
        for (const [id] of others) context.actors.delete(id);
      }
      actions.push(action);
      if (timelineActions) timelineWaitActions.set(action, timelineActions);
      if (origin) context.actionOrigins?.set(action, { ...origin, direct: activeGraphs.size === 0 && originalKind === action.kind });
      if (action.kind === 'show') context.actors.set(actorKey(action), action);
      if (action.kind === 'hide') context.actors.delete(actorKey(action));
      if (action.kind === 'background') for (const [id, actor] of context.actors) if (actor.lifetime !== 'persistent') context.actors.delete(id);
      if (lineClock) lineClock.action(action, priorActor);
      else if (!context.samplingTimelineNode) context.storyObjects?.action(context, action, previewLineCueExpansion);
      if(context.yieldStageActions)yield {kind:'stage',action};
    }
    catch { fail('该节点的输入、目标或预览能力不可用。'); }
  };
  const receive = (bindings: Record<string, string>, results: Record<string, ComponentValue>) => {
    const changes: Record<string, VariableValue> = {};
    for (const [outputId, variableId] of Object.entries(bindings)) {
      if (!Object.hasOwn(results, outputId)) continue;
      const variable = project.variables.find(item => item.id === variableId);
      const value = results[outputId];
      if (!variable || !validBlueprintStateValue(variable.type, value) || context.componentRuntime?.variableAllowed?.(variableId, 'write') === false) return false;
      const slot = runtimeSettings()?.parameters.get(variableId);
      if (slot && !validGameRuntimeValue(slot.key, value)) return false;
      changes[variableId] = value;
    }
    const writes = Object.entries(changes);
    if (!writes.length) return true;
    if (context.setParameters) return context.setParameters(changes);
    if (context.setParameter) return writes.length === 1 && context.setParameter(writes[0][0], writes[0][1]);
    Object.assign(context.variables, changes);
    context.storyObjects?.record(changes);
    return true;
  };
  const expand = function* (source: StageAction[], locations?: typeof origins): PreviewActionIterator {
    for (const [index, raw] of source.entries()) {
      if (!activeGraphs.size) sourceIndex = index;
      if (propertyBatchFailed || lineClock?.stopped()) return;
      if (locations) { origin = locations[index]; originalKind = raw.kind; }
      for (const action of expandStageAction(project, raw)) {
        if (propertyBatchFailed || lineClock?.stopped()) return;
        if (action.kind === 'blueprint') {
          const bindings = action.outputs;
          let inputs = action.inputs;
          if (playback?.samplingLineCue && (hasBoundBlueprintInputs(action) || Object.keys(bindings ?? {}).length)) {
            fail('时间轴蓝图只支持固定输入，不能绑定主指令参数或接收结果。'); return;
          }
          if (bindings || hasBoundBlueprintInputs(action)) {
            const graph = projectGraphs(project).find(item => item.id === action.blueprintId);
            if (!graph) { fail('调用的蓝图已不存在。'); return; }
            const issue = blueprintInputBindingProblem(project, graph, inputs, action.inputBindings) ?? blueprintOutputProblem(project, graph, bindings);
            if (issue || raw !== action) { fail(issue ?? '请在本句主指令中绑定蓝图参数。'); return; }
            if (action.inputBindings) {
              inputs = { ...inputs };
              for (const [pinId, variableId] of Object.entries(action.inputBindings)) {
                const pin = graph.exposedInputs.find(item => item.id === pinId);
                const value = context.variables[variableId];
                if (!pin || typeof value !== pin.dataType || typeof value === 'number' && !Number.isFinite(value)
                  || !Object.hasOwn(context.variables, variableId) || context.componentRuntime?.variableAllowed?.(variableId, 'read') === false) {
                  fail('无法读取蓝图输入「' + (pin?.name ?? pinId) + '」的故事参数。'); return;
                }
                inputs[pinId] = value;
              }
            }
          }
          const before = failures;
          if (action.actorTransitions) actorOverrides.push(action.actorTransitions);
          const results = yield* run(action.blueprintId, inputs);
          if (action.actorTransitions) actorOverrides.pop();
          rootOutputs[action.blueprintId] = results;
          if (bindings && !lineClock?.stopped() && !cancelReason && failures === before && !receive(bindings, results)) {
            fail('蓝图结果无法写入故事参数，原值已保留。'); return;
          }
        } else if (action.kind === 'visual') yield* emit(applyVisualInputs(materializeVisualCompositions(project, action), {}));
        else yield* emit(action);
      }
    }
  };
  const run = function* (id: string, args: Record<string, ComponentValue> = {}, launch = false, layerBase = 10, callNodeId?: string): Generator<PreviewUiRequest, Record<string, ComponentValue>, PreviewUiResult> {
    const output: Record<string, ComponentValue> = {};
    const graph = projectGraphs(project)?.find(g => g.id === id);
    if (!graph || unsupportedTimelines.has(id) || activeGraphs.has(id) || activeGraphs.size >= 16 || budget <= 0) {
      fail(!graph ? '调用的蓝图已不存在。' : unsupportedTimelines.has(id) ? '该时间轴尚不能在当前预览中执行，请使用实际试玩。' : activeGraphs.has(id) ? '递归调用已停止，避免无限执行。' : budget <= 0 ? '任务或静态预演达到执行步数上限，未进入后续模块。' : '已达到预演调用深度上限。', callNodeId, budget <= 0 ? 'stepLimit' : 'executionFailed');
      return output;
    }
    if (componentDefinitionV2(graph) && (callNodeId || context.componentEntryAllowed?.(id) !== true)) {
      rejectPropertyBatch('第二版组件只能由挂载实例触发；可复用函数请使用独立函数定义。', callNodeId ?? graph.nodes[0]?.id ?? id);
      return output;
    }
    if (!componentDefinitionV2(graph) && context.componentRuntime?.functionAllowed?.(id) === false) {
      rejectPropertyBatch('组件未声明此函数调用能力，已停止展开的效果或回调。', callNodeId ?? graph.nodes[0]?.id ?? id);
      return output;
    }
    activeGraphs.add(id);
    const callLease = context.tasks?.enterCall(graph.id);
    for (const pin of graph.exposedOutputs) if (pin.defaultValue !== undefined && pin.id !== graph.actionModule?.passOutputId) output[pin.id] = pin.defaultValue;
    const frame = context.trace?.frame(id, traceStack, traceOrigin, callNodeId);
    if (frame) traceStack.push(frame);
    observe({ kind: 'enter', graphId: id, nodeId: undefined, reason: callNodeId ? '进入调用模块' : traceOrigin?.trigger ?? '开始执行' });
    let completed = false;
    const failureStart = failures;
    try {
    if (graph.native) {
      propertyBatchFailed = true;
      fail('高级代码入口“' + graph.name + '”仅支持 Windows 真实试玩；编辑器预演不能执行，后续路线已停止。', callNodeId);
      return output;
    }
    if (graph.script) {
      try {
        const problem = behaviorScriptProblem(graph);
        if (problem) throw new Error(problem);
        const permitted = (componentId: string, access: 'read' | 'write') => { const peers = traceOrigin?.pageId ? uiPageComponents(project, traceOrigin.pageId) : uiRepeatSiblings(project, componentId); return context.pageInterface?.phase() !== 'closed' && context.componentTargetAllowed?.(componentId, access) !== false && peers.some(component => component.id === componentId && !uiRepeatRow(peers, component)); };
        const argumentsById: Record<string, ComponentValue> = {};
        for (const pin of graph.exposedInputs) {
          const value = args[pin.id] ?? context.componentRuntime?.input(graph.id, pin.id) ?? componentDefinitionV2(graph)?.fields?.[pin.id]?.defaultValue ?? pin.defaultValue;
          if (value !== undefined) argumentsById[pin.id] = value;
        }
        const program = compileBehaviorScript(graph.script.source, { version: graph.script.version });
        if (program.version === 2) {
          const result = evaluateBehaviorScriptTransaction(program, argumentsById as Record<string, ScriptValue>, { ...context.componentRuntime?.scriptHost?.(graph.id, argumentsById), callBlueprint: context.componentRuntime?.callBlueprint, step: () => --budget >= 0 });
          const changed = Object.values(result.journal).some(writes => writes.length);
          if (changed && !context.componentRuntime?.applyJournal?.(graph.id, argumentsById, result.journal)) throw new Error('组件脚本事务缺少能力宿主或目标不可写，全部写入已取消。');
          if (result.value !== undefined) output.result = result.value;
          completed = true;
          return output;
        }
        if (Object.values(argumentsById).some(value => typeof value === 'object')) throw new Error('第一版脚本函数不接受界面变换或列表类型的输入。');
        const inputs = argumentsById as Record<string, VariableValue>;
        const result = evaluateBehaviorScript(program, inputs, { get: (componentId, property) => permitted(componentId, 'read') ? context.ui?.get(componentId, property) : undefined, step: () => --budget >= 0, instance: traceOrigin?.pageInstance === undefined ? undefined : String(traceOrigin.pageInstance) });
        const batch = behaviorScriptWriteBatch(result.writes);
        if (batch && (!permitted(batch.componentId, 'write') || !context.ui?.setMany?.(batch.componentId, batch.assignments))) throw new Error('脚本函数的目标组件或属性不可写，所有写入已取消。');
        if (result.value !== undefined) output.result = result.value;
        completed = true;
      } catch (error) { propertyBatchFailed = true; fail('脚本函数“' + graph.name + '”：' + (error instanceof Error ? error.message : String(error)), callNodeId); }
      return output;
    }
    const actionStart = actions.length;
    const nodes = new Map(graph.nodes.map(n => [n.id, n]));
    const results = new Map<string, Record<string, ComponentValue>>();
    const locals: Record<string, VariableValue> = Object.fromEntries((graph.localVariables ?? []).map(variable => [variable.id, variable.initial]));
    const controls = new Map<string, boolean>();
    const cooldowns = new Map<string, number>();
    const loopIndices = new Map<string, number>();
    const reading = new Set<string>();
    const permittedInput = (node: BlueprintNode, pin: string, result: ComponentValue | undefined) => {
      if (typeof result === 'string' && context.uiObjectReferences?.id(result) !== undefined) {
        const port = node.pins.find(input => input.id === pin && input.direction === 'input');
        if (!port || !context.uiObjectReferences.port(port.dataType, result)) return rejectReference('此输入不接受界面对象或组件引用。', node.id);
        if (pin === 'componentId') {
          try { result = context.uiObjectReferences.consume(result, node.type); }
          catch (error) { return rejectReference(error instanceof Error ? error.message : String(error), node.id); }
        }
      }
      const access = ['getUiProperty', 'getUiDefault', 'getUiControlOption'].includes(node.type) ? 'read' : 'write';
      if (pin !== 'componentId' || !context.componentTargetAllowed || context.componentTargetAllowed(result, access)) return result;
      rejectPropertyBatch('组件未声明目标读写能力，或目标属于其他页面／重复记录行。', node.id);
      return undefined;
    };
    const value = (node: BlueprintNode, pin: string): VariableValue | undefined => {
      const input = dataValue(node, pin);
      if (typeof input === 'string') return context.uiObjectReferences?.id(input) ?? input;
      if (typeof input !== 'object') return input;
      fail('结构化值只能连接到对应类型的引脚。', node.id);
    };
    const pageValue = (node: BlueprintNode, pin: string): BlueprintValue | undefined => {
      const result = dataValue(node, pin);
      if (typeof result === 'string') return context.uiObjectReferences?.id(result) ?? result;
      if (!Array.isArray(result)) return result;
      fail('列表不能传入页面参数或普通存档值。', node.id);
    };
    const dataValue = (node: BlueprintNode, pin: string): ComponentValue | undefined => {
      const link = graph.links.find(l => l.toNodeId === node.id && l.toPinId === pin);
      if (!link) {
        if (node.type === 'getUiObjectComponent' && pin === 'object') return rejectReference('获取对象组件必须连接所属对象，不会使用静态默认值。', node.id);
        const result = permittedInput(node, pin, blueprintInputValue(node, pin));
        observe({ kind: 'input', nodeId: node.id, pinId: pin, value: typeof result === 'object' ? JSON.stringify(result) : result, available: result !== undefined });
        return result;
      }
      const key = `${link.fromNodeId}/${link.fromPinId}`;
      const from = nodes.get(link.fromNodeId);
      if (!from || reading.has(key)) { fail('该节点的输入、目标或预览能力不可用。'); return undefined; }
      if (isUiObjectBlueprintNode(from.type) || node.type === 'getUiObjectComponent' && pin === 'object') {
        const sourcePin = from.pins.find(port => port.id === link.fromPinId), inputPin = node.pins.find(port => port.id === pin);
        if (!sourcePin || !inputPin || !blueprintPinsCompatible(sourcePin, inputPin) || uiObjectBlueprintWireProblem(from, sourcePin, node, inputPin)) {
          return rejectReference('界面对象引用与当前连线的引脚类型不符。', node.id);
        }
      }
      if (context.pageInterface?.phase() === 'closed') { const problem = uiPageClosedOperationProblem(from); if (problem) { fail(problem, from.id); return undefined; } }
      reading.add(key);
      let resolved: ComponentValue | undefined;
      let state: Partial<BlueprintTraceData> = {};
      const a = () => value(from, 'a'), b = () => value(from, 'b');
      if (isBlueprintNumericType(from.type)) {
        try {
          const definition = numericNodeDefinition(from.type)!;
          const binding = previewFlowNumericBindings.require(from.type, definition.semanticVersion);
          const result = binding.handler(inputPin => value(from, inputPin), from.properties.mode ?? definition.propertyDefaults.mode);
          if (result.ok) resolved = result.value; else fail(result.message, from.id);
        } catch (error) { if (error === invalidReference) throw error; fail(error instanceof Error ? error.message : String(error), from.id); }
      } else switch (from.type) {
        case 'getUiObject': case 'getUiObjectComponent': {
          const member = from.type === 'getUiObjectComponent';
          if (link.fromPinId !== (member ? 'component' : 'object')) return rejectReference('对象引用的输出端口不存在。', from.id);
          const rootId = member ? dataValue(from, 'object') : from.properties.objectId;
          resolved = context.uiObjectReferences?.read(graph, from, rootId);
          if (resolved === undefined) return rejectReference(member ? '来源对象或其直接组件已失效，不能使用其他对象或页面的同名组件。' : '当前事件图和页面实例中没有可用的目标对象。', from.id);
          break;
        }
        case 'event': case 'eventPage': case 'eventValueChanged': case 'eventTextCommitted': case 'eventImage': case 'eventVideo': case 'eventSpine': resolved=context.componentRuntime?.eventValue(link.fromPinId) ?? (eventData?.graphId===graph.id&&eventData.nodeId===from.id?eventData[link.fromPinId]:from.pins.find(p=>p.id===link.fromPinId)?.defaultValue); break;
        case 'literal': resolved = from.properties.value; break;
        case 'getPageInput': case 'getPageOutput': {
          const pageId = pageTarget(from, uiPageNodePageId(graph, from)), direction = from.type === 'getPageInput' ? 'inputs' : 'outputs';
          const expected = uiPageInterface(project, uiPageNodeContractId(graph, from))?.[direction].find(parameter => parameter.id === from.properties.parameterId);
          const actual = pageId ? uiPageInterface(project, pageId)?.[direction].find(parameter => parameter.id === from.properties.parameterId) : undefined;
          resolved = pageId && expected && actual?.dataType === expected.dataType ? context.pageInterface?.get(pageId, direction, actual.id) : undefined;
          if (!expected || !validUiPageParameterValue(expected.dataType, resolved)) { fail('页面参数、实例或类型契约不可用。', from.id); resolved = undefined; }
          break;
        }
        case 'getGameData': {
          const key = from.properties.field;
          if (!isGlobalGameDataKey(key)) { fail('游戏数据字段不存在。', from.id); break; }
          resolved = context.gameData?.(key);
          if (playback?.samplingLineCue && resolved === undefined) { fail('无法确定该触发时刻的游戏数据。', from.id); break; }
          if (resolved === undefined) resolved = gameDataEntry(key).type === 'boolean' ? false : '';
          break;
        }
        case 'getVariable': {
          const variable = blueprintStateVariable(project, graph, from), scope = blueprintStateScope(project, from);
          if (!variable) { fail('该节点的输入、目标或预览能力不可用。'); break; }
          if (playback?.samplingLineCue && 'source' in variable && variable.source
            && (!isGlobalGameDataKey(variable.source) || context.gameData?.(variable.source) === undefined)) { fail('无法确定该触发时刻的只读参数。', from.id); break; }
          if ((scope === 'project' || scope === 'player') && context.componentRuntime?.variableAllowed?.(variable.id, 'read') === false) { rejectPropertyBatch('组件未声明作品变量读取能力。', from.id); break; }
          const targetPageId = scope === 'page' ? pageTarget(from, blueprintStatePageId(graph, from)) : undefined;
          if (scope === 'page' && targetPageId === undefined) { fail('页面输入没有可用的页面标识，不会回退到声明页面。', from.id); break; }
          state = { scope, variableId: variable.id, targetPageId, targetPageInstance: targetPageId ? context.pageState?.instance?.(targetPageId) : undefined };
          resolved = scope === 'call' ? locals[variable.id] : targetPageId !== undefined ? context.pageState?.get(targetPageId, variable.id) : context.variables[variable.id];
          if (!validBlueprintStateValue(variable.type, resolved)) { fail('该节点的输入、目标或预览能力不可用。'); resolved = undefined; }
          break;
        }
        case 'getInput': resolved = args[String(from.properties.inputId)] ?? context.componentRuntime?.input(graph.id, String(from.properties.inputId)) ?? graph.exposedInputs.find(p => p.id === from.properties.inputId)?.defaultValue; break;
        case 'forLoop': resolved = loopIndices.get(from.id); break;
        case 'openDataDialog': case 'runClickPlan': {
          resolved = results.get(from.id)?.[link.fromPinId];
          if (resolved === undefined) fail('当前执行路径没有这个步骤或弹窗的结果。', from.id);
          break;
        }
        case 'showUiPage': case 'confirmMessage': resolved = results.get(from.id)?.[link.fromPinId] ?? from.pins.find(pin => pin.id === link.fromPinId)?.defaultValue ?? (from.type === 'showUiPage' && link.fromPinId === 'result' ? '' : undefined); break;
        case 'makeUiTransform': {
          const fields = blueprintTransformFields(from).map(field => [field, value(from, field)] as const);
          const candidate = Object.fromEntries(fields.filter(([, field]) => field !== undefined));
          if (isUiTransform(candidate)) resolved = candidate; else fail('界面变换字段超出有效范围。', from.id);
          break;
        }
        case 'startTask': case 'debounce': resolved = results.get(from.id)?.handle ?? ''; break;
        case 'cancelTask': resolved = results.get(from.id)?.cancelled ?? false; break;
        case 'focusUiComponent': resolved = results.get(from.id)?.accepted ?? false; break;
        case 'waitTask': resolved = results.get(from.id)?.[link.fromPinId.replace(/^out_/, '')] ?? (link.fromPinId === 'reason' ? '' : from.pins.find(pin => pin.id === link.fromPinId)?.defaultValue); break;
        case 'taskStatus': { const handle = value(from, 'handle'); if (typeof handle !== 'string' || !context.tasks) fail('读取任务需要有效标识和按时间预演。', from.id); else { const result = context.tasks.result(handle); resolved = link.fromPinId === 'reason' ? result.reason : result.status; } break; }
        case 'callFunction': case 'callMacro': resolved = results.get(from.id)?.[link.fromPinId.replace(/^out_/, '')]; break;
        case 'selectByKey': {
          const result = evaluateBlueprintChoice(from, pin => value(from, pin));
          if (result.ok) resolved = result.value; else fail(result.message, from.id);
          break;
        }
        case 'select': { const condition = value(from, 'condition'); resolved = typeof condition === 'boolean' ? dataValue(from, condition ? 'true_value' : 'false_value') : undefined; break; }
        case 'random': {
          const min = value(from, 'min'), max = value(from, 'max');
          if (min !== max && (playback?.samplingLineCue || lineClock)) return rejectReference('本句演出的随机结果无法静态推断。', from.id);
          if (typeof min === 'number' && typeof max === 'number' && Number.isFinite(min) && Number.isFinite(max)) resolved = min === max ? min : min + (max - min) * Math.random();
          break;
        }
        case 'not': case 'and': case 'or': case 'xor': {
          resolved = evaluateBlueprintLogic(from.type, pin => value(from, pin));
          if (resolved === undefined) fail('该节点的输入、目标或预览能力不可用。');
          break;
        }
        case 'compare': {
          const left = a(), right = b();
          if (left === undefined || right === undefined) break;
          resolved = from.properties.operator === 'ne' ? left !== right : from.properties.operator === 'gt' ? Number(left) > Number(right) : from.properties.operator === 'gte' ? Number(left) >= Number(right) : from.properties.operator === 'lt' ? Number(left) < Number(right) : from.properties.operator === 'lte' ? Number(left) <= Number(right) : left === right;
          break;
        }
        case 'math': {
          const left = Number(a()), right = Number(b());
          const operation = String(from.properties.operation ?? from.properties.operator ?? 'add');
          const result = ['subtract', 'sub', '-'].includes(operation) ? left - right : ['multiply', 'mul', '*'].includes(operation) ? left * right : ['divide', 'div', '/'].includes(operation) ? left / right : ['modulo', 'mod', '%'].includes(operation) ? left % right : operation === 'min' ? Math.min(left, right) : operation === 'max' ? Math.max(left, right) : left + right;
          if (Number.isFinite(result)) resolved = result;
          break;
        }
        case 'formatText': { const input=value(from,'value'); if(input===undefined){fail('该节点的输入、目标或预览能力不可用。');break;} const text=typeof input==='boolean'?(input?'True':'False'):String(input); resolved=String(value(from,'format')??'{value}').replaceAll('{value}',text); break; }
        case 'getUiControlOption': {
          try {
            if (!uiControlOptionsKnown(from)) throw new Error('选项节点版本不受支持。');
            const option = context.ui?.getOption?.(String(value(from, 'componentId') ?? ''), value(from, 'index'), from.properties.valueType ?? 'string');
            if (!option || !['found', 'label', 'value'].includes(link.fromPinId)) fail('目标不是可用的选择控件。', from.id);
            else resolved = option[link.fromPinId as keyof UiControlOptionResult];
          } catch (error) { if (error === invalidReference) throw error; fail(error instanceof Error ? error.message : String(error), from.id); }
          break;
        }
        case 'getUiDefault': resolved = context.ui?.getDefault?.(String(value(from,'componentId')??''),String(from.properties.property??'visible')); if(resolved===undefined)fail('该节点的输入、目标或预览能力不可用。'); break;
        case 'getUiProperty': resolved = context.ui?.get(String(value(from,'componentId')??''),String(from.properties.property??'visible')); if(resolved===undefined)fail('该节点的输入、目标或预览能力不可用。'); break;
        case 'getStageObject': case 'getCurrentStageObject': case 'getStageObjectProperty': resolved = previewStageObjectData(context.stageObjects, from, pin => dataValue(from, pin)); break;
        case 'getMinigameValue': resolved = context.minigame?.get(String(from.properties.key ?? 'value'), typeof from.properties.defaultValue === 'object' ? undefined : from.properties.defaultValue); if (!context.minigame) fail('小游戏状态需要在已选择舞台玩法的预演中读取。', from.id); break;
        case 'getPlayerPreference': {
          const preference = String(from.properties.preference) as PlayerPreference, character = String(value(from, 'characterId') ?? '');
          if (preference === 'characterVolume' && character && !project.characters.some(item => item.id === character)) { fail('该节点的输入、目标或预览能力不可用。'); break; }
          if (context.getPreference) {
            resolved = context.getPreference(preference, character);
            if (resolved === undefined) fail('组件不能读取未声明的系统设置参数。', from.id);
          } else {
            const binding = runtimeSettings()?.binding(preference, character, context.variables);
            if (project.gameRuntime && context.componentRuntime && (binding?.source !== 'parameter' || context.componentRuntime.variableAllowed?.(binding.parameterId, 'read') !== true)) fail('组件不能读取未声明的系统设置参数。', from.id);
            else resolved = (binding && gameRuntimeBindingValue(project, binding, context.variables)) ?? (preference === 'characterVolume' ? context.characterVolumes?.[character] : context.preferences?.[preference]) ?? project.playerDefaults?.[preference] ?? playerPreferences[preference]?.initial;
          }
          break;
        }
      }
      if (String(from.type) === 'getComponentState') resolved = context.componentRuntime?.getState(String(from.properties.stateId ?? ''));
      if (String(from.type) === 'getComponentEventValue') resolved = context.componentRuntime?.eventValue(String(from.properties.key ?? ''));
      if (String(from.type) === 'getComponentVariable') resolved = context.componentRuntime?.getVariable?.(String(from.properties.fieldId ?? ''));
      if (String(from.type) === 'eventComponentMessage') resolved = context.componentRuntime?.eventValue(link.fromPinId) ?? (eventData?.graphId === graph.id && eventData.nodeId === from.id ? eventData[link.fromPinId] : undefined);
      reading.delete(key);
      resolved = permittedInput(node, pin, resolved);
      const traced = context.uiObjectReferences?.id(resolved) ?? (typeof resolved === 'object' ? JSON.stringify(resolved) : resolved);
      observe({ kind: 'output', nodeId: from.id, pinId: link.fromPinId, value: traced, available: resolved !== undefined, ...state });
      observe({ kind: 'input', nodeId: node.id, pinId: pin, value: traced, available: resolved !== undefined, sourceNodeId: from.id, sourcePinId: link.fromPinId });
      if (resolved === undefined) fail('数据输入没有可用结果：目标缺失、来源尚未执行或该数据节点尚不支持预演。', from.id);
      return resolved;
    };
    const pageTarget = (node: BlueprintNode, fallback: string): string | undefined => {
      const input = value(node, 'pageId');
      const target = input === undefined && !graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'pageId') ? fallback : input;
      return typeof target === 'string' ? target : undefined;
    };
    const walk = function* (target: string | { toNodeId: string; toPinId: string } | undefined): Generator<PreviewUiRequest, boolean, PreviewUiResult> {
      if (propertyBatchFailed) return true;
      const id = typeof target === 'string' ? target : target?.toNodeId;
      const entry = typeof target === 'object' ? target.toPinId : 'exec_in';
      if (!id) return false;
      if (!(yield* checkpoint(id))) return true;
      const node = nodes.get(id); if (!node) { fail('执行连线的目标节点已不存在。'); return false; }
      if (context.componentOperationAllowed?.(node.type) === false) { fail('组件的页面关闭事件只允许同步工作；等待、导航和新异步任务已停止。', node.id); return true; }
      if (context.pageInterface?.phase() === 'closed') { const problem = uiPageClosedOperationProblem(node); if (problem) { fail(problem, node.id); return true; } }
      if (frame) traceNodes.set(frame.id, node.id);
      observe({ kind: 'node', nodeId: node.id });
      const next = (pin = node.type === 'editUiControlOptions' ? uiControlOptionExecutionPin(node) : 'exec_out') => graph.links.find(l => l.fromNodeId === id && l.fromPinId === pin);
      const layer = typeof node.properties.__timelineLayerOffset === 'number' ? layerBase + node.properties.__timelineLayerOffset : undefined;
      const v = (key: string, fallback?: VariableValue) => key === 'layer' && layer !== undefined ? layer : value(node, key) ?? fallback;
      const n = (key: string, fallback = 0) => Number(v(key, fallback));
      const timelineOverrides = (node.type === 'showCharacter' || node.type === 'savedAction') ? parseActorTransitions(node.properties.__timelineActorTransitions) : undefined;
      if (timelineOverrides) actorOverrides.push(timelineOverrides);
      try {
      if (String(node.type) === 'setComponentState') {
        const result = dataValue(node, 'value');
        if (result === undefined || !context.componentRuntime?.setState(String(node.properties.stateId ?? ''), result)) { rejectPropertyBatch('组件私有状态不存在或类型不匹配。', node.id); return true; }
        return yield* walk(next());
      }
      if (String(node.type) === 'setComponentVariable') {
        const result = value(node, 'value');
        if (result === undefined || !context.componentRuntime?.setVariable?.(String(node.properties.fieldId ?? ''), result)) { rejectPropertyBatch('组件变量字段不可写或类型不匹配。', node.id); return true; }
        return yield* walk(next());
      }
      if (String(node.type) === 'sendComponentMessage') {
        const supplied = graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'value') || Object.hasOwn(node.properties, 'value');
        if (!context.componentRuntime?.sendMessage(String(node.properties.message ?? ''), supplied ? dataValue(node, 'value') : undefined)) { rejectPropertyBatch('组件消息能力或载荷无效。', node.id); return true; }
        return yield* walk(next());
      }
      if (node.type === 'setStageObjectProperty' || node.type === 'animateStageObject' || node.type === 'hideStageObject') {
        if (!context.stageObjects) { fail('舞台对象节点需要在已选择舞台玩法的预演中运行。', node.id); return true; }
        try { previewStageObjectOperation(context.stageObjects, node, pin => dataValue(node, pin)); }
        catch (error) { fail(error instanceof Error ? error.message : String(error), node.id); return true; }
        return yield* walk(next());
      }
      switch (node.type) {
        case 'event': return yield* walk(next('exec'));
        case 'return': observe({ kind: 'return', nodeId: node.id, reason: '显式返回' }); return true;
        case 'setMinigameValue': {
          if (!context.minigame?.set(String(node.properties.key ?? 'value'), dataValue(node, 'value'))) { fail('小游戏状态需要有效的数值、文字或开关，以及活动的玩法预演。', node.id); return true; }
          return yield* walk(next());
        }
        case 'finishMinigame': {
          observe({ kind: 'return', nodeId: node.id, reason: '小游戏结束' });
          if (context.stageObjects) {
            try { previewStageObjectOperation(context.stageObjects, node, pin => dataValue(node, pin)); }
            catch (error) { fail(error instanceof Error ? error.message : String(error), node.id); }
          }
          return true;
        }
        case 'throttle': {
          if (node.properties.taskVersion !== blueprintTaskVersion || !['call','page'].includes(String(node.properties.scope)) || !context.time) { fail('节流定义无效或当前预览没有时间轴。', node.id); return true; }
          const scope = blueprintTaskScope(node), pageId = scope === 'page' ? pageTarget(node, blueprintTaskPageId(graph, node)) : undefined;
          const result = scope === 'page' ? pageId ? context.pageState?.throttle?.(pageId, graph.id, node.id, entry, value(node, 'seconds')) : undefined : transitionBlueprintThrottle(entry, cooldowns.get(node.id), context.time(), value(node, 'seconds'));
          if (!result) { fail('节流秒数无效或所属页面实例已关闭。', node.id); return true; }
          if (scope === 'call') { if (result.until === undefined) cooldowns.delete(node.id); else cooldowns.set(node.id, result.until); }
          observe({ kind: 'branch', nodeId: node.id, pinId: result.output, scope, reason: '节流入口：' + entry });
          return yield* walk(next(result.output));
        }
        case 'startTask': case 'debounce': {
          const seconds = value(node, 'seconds'), target = projectGraphs(project).find(item => item.id === node.properties.graphId);
          if (target && context.componentRuntime?.functionAllowed?.(target.id) === false) { rejectPropertyBatch('组件未声明后台函数调用能力。', node.id); return true; }
          const conflict = node.type === 'debounce' ? 'replace' : node.properties.conflict;
          if (node.properties.taskVersion !== blueprintTaskVersion || !['call','page'].includes(String(node.properties.scope)) || !['parallel','replace','ignore'].includes(String(conflict)) || typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0 || !target || blueprintTaskProblems(project, target.id).length || !context.tasks || !callLease) { fail('任务模块、输入或生命周期无效；后台任务需要按时间预演。', node.id); return true; }
          const inputs: Record<string, ComponentValue> = {};
          for (const pin of target.exposedInputs) { const input = dataValue(node, 'arg_' + pin.id) ?? pin.defaultValue; if (input !== undefined) inputs[pin.id] = input; }
          const scope = blueprintTaskScope(node), pageId = scope === 'page' ? pageTarget(node, blueprintTaskPageId(graph, node)) : undefined;
          const submission: PreviewTaskSubmission = { scope, pageId, sourceGraphId: graph.id, nodeId: node.id, graphId: target.id, inputs: pageValues(inputs), seconds, conflict: conflict as 'parallel' | 'replace' | 'ignore', call: callLease };
          const submitted = context.componentRuntime?.startTask ? context.componentRuntime.startTask(submission, inputs) : context.tasks.start(submission);
          if (!submitted) { fail('任务所属页面实例已失效，未启动任务。', node.id); return true; }
          results.set(node.id, { handle: submitted.handle }); observe({ kind: 'output', nodeId: node.id, pinId: 'handle', value: submitted.handle, available: true, reason: node.type === 'debounce' ? '替换旧任务，等待安静期。' : '安排独立任务。' });
          return yield* walk(next(submitted.output));
        }
        case 'cancelTask': {
          const handle = value(node, 'handle'); if (typeof handle !== 'string' || !context.tasks) { fail('取消任务需要文字标识和按时间预演。', node.id); return true; }
          results.set(node.id, { cancelled: context.tasks.cancel(handle) }); break;
        }
        case 'waitTask': {
          const handle = value(node, 'handle'), graphId = String(node.properties.graphId ?? '');
          if (typeof handle !== 'string' || !context.tasks) { fail('等待任务需要文字标识和按时间预演。', node.id); return true; }
          let result = context.tasks.result(handle, graphId);
          while (!blueprintTaskFinished(result.status)) { yield { kind: 'awaitTask', handle, graphId }; result = context.tasks.result(handle, graphId); }
          const output: Record<string, ComponentValue> = { reason: result.reason }, taskOutputs = context.componentRuntime?.taskOutputs?.(handle) ?? result.outputs;
          for (const pin of projectGraphs(project).find(item => item.id === graphId)?.exposedOutputs ?? []) { const value = result.status === 'completed' ? taskOutputs[pin.id] ?? pin.defaultValue : pin.defaultValue; if (value !== undefined) output[pin.id] = value; }
          results.set(node.id, output); observe({ kind: 'branch', nodeId: node.id, pinId: result.status, reason: result.reason });
          return yield* walk(next(result.status));
        }
        case 'doOnce': case 'gate': {
          if (node.properties.scope !== undefined && !['call', 'page'].includes(String(node.properties.scope)) || node.properties.initiallyClosed !== undefined && typeof node.properties.initiallyClosed !== 'boolean') { fail('状态型节点的作用域或初始值无效。', node.id); return true; }
          const scope = blueprintFlowControlScope(node), initiallyClosed = blueprintFlowControlInitial(node);
          const pageId = scope === 'page' ? pageTarget(node, blueprintFlowControlPageId(graph, node)) : undefined;
          const result = scope === 'page' ? typeof pageId === 'string' ? context.pageState?.control?.(pageId, graph.id, node, entry) : undefined : transitionBlueprintFlowControl(node.type, entry, controls.get(node.id), initiallyClosed);
          if (!result) { fail('状态型节点的入口无效，或指定的页面实例已关闭。', node.id); return true; }
          if (scope === 'call') controls.set(node.id, result.closed);
          observe({ kind: 'branch', nodeId: node.id, pinId: result.output, scope, value: result.closed, available: true, reason: '入口：' + entry + (result.closed ? '；当前关闭/已执行。' : '；当前可通过。'), targetPageId: typeof pageId === 'string' ? pageId : undefined, targetPageInstance: typeof pageId === 'string' ? context.pageState?.instance?.(pageId) : undefined });
          return yield* walk(next(result.output));
        }
        case 'switchValue': {
          const result = selectBlueprintChoice(node, value(node, 'key'));
          if (!result.ok) { fail(result.message, node.id); return true; }
          observe({ kind: 'branch', nodeId: node.id, pinId: result.pinId, reason: result.caseId ? '命中枚举分支。' : '未匹配，执行其他情况。' });
          return yield* walk(next(result.pinId));
        }
        case 'branch': { const condition = value(node, 'condition'); if (typeof condition !== 'boolean') { fail('该节点的输入、目标或预览能力不可用。'); return true; } observe({ kind: 'branch', nodeId: node.id, pinId: condition ? 'true' : 'false', value: condition, available: true }); return yield* walk(next(condition ? 'true' : 'false')); }
        case 'sequence': for (const pin of node.pins.filter(p => p.direction === 'output' && p.dataType === 'exec')) if (yield* walk(next(pin.id))) return true; return false;
        case 'forLoop': {
          const first = v('first_index', 0), last = v('last_index', 3);
          if (typeof first !== 'number' || typeof last !== 'number' || !Number.isInteger(first) || !Number.isInteger(last) || Math.abs(first) > 100000 || Math.abs(last) > 100000 || (taskOptions?.cooperative ? last - first >= 100000 : last - first >= 256)) { fail(taskOptions?.cooperative ? '计数循环需要范围内的整数，单次最多 100000 次；整个任务另有总执行步数限制。' : '当前静态预演的计数循环需要范围内的整数，最多演示 256 次；请使用按时间预演或实际游戏。', node.id); return true; }
          loopIndices.set(node.id, first);
          while (loopIndices.get(node.id)! <= last) {
            if (yield* walk(next('loop_body'))) return true;
            // The native continuation revisits __next even for an empty body.
            // Charge and yield before advancing so cancellation/return never
            // manufactures a completed index or bypasses the task budget.
            if (!(yield* checkpoint(node.id))) return true;
            loopIndices.set(node.id, loopIndices.get(node.id)! + 1);
            if (frame) traceNodes.set(frame.id, node.id);
            observe({ kind: 'node', nodeId: node.id, reason: '计数循环检查下一轮' });
          }
          return yield* walk(next('completed'));
        }
        case 'setPlayerPreference': {
          const key=String(node.properties.preference) as PlayerPreference,result=value(node,'value'),character=String(value(node,'characterId')??'');
          if(context.setPreference && result!==undefined){ if(!context.setPreference(key,result,character)) fail('此设置值不可用。'); }
          else if (project.gameRuntime && (runtimeSettings()?.binding(key, character, context.variables) || context.componentRuntime)) {
            const binding = runtimeSettings()?.binding(key, character, context.variables);
            const variable = binding?.source === 'parameter' && project.variables.find(item => item.id === binding.parameterId);
            if (!variable || variable.source || result === undefined || typeof variable.initial !== typeof result || !validGameRuntimeValue(key, result) || key === 'characterVolume' && character && !project.characters.some(item => item.id === character) || context.componentRuntime && context.componentRuntime.variableAllowed?.(variable.id, 'write') !== true) { fail('此设置值不可用。', node.id); return true; }
            if (context.setParameter) { if (!context.setParameter(variable.id, result)) { fail('此设置值不可用。', node.id); return true; } }
            else {
              context.variables[variable.id] = result;
              context.storyObjects?.record({ [variable.id]: result });
            }
          }
          else if(context.preferences&&result!==undefined&&validPlayerPreference(key,result)&&!(key==='characterVolume'&&character&&!project.characters.some(c=>c.id===character))){
            if(key==='characterVolume'&&context.characterVolumes)context.characterVolumes[character]=Number(result);else context.preferences[key]=result;
          }else fail('该节点的输入、目标或预览能力不可用。');break;
        }
        case 'setUiProperty': {
          const definition = blueprintUiPropertyDefinition(node);
          if (definition.legacy) {
            if (!context.ui?.set(String(v('componentId', '')), String(node.properties.property ?? 'visible'), value(node, 'value'), String(node.properties.writeMode ?? 'override'))) fail('该节点的输入、目标或预览能力不可用。', node.id);
            break;
          }
          if (!definition.rows || definition.problems.length) { rejectPropertyBatch(definition.problems.join('；') || '组件属性列表无效。', node.id); return true; }
          const inputFailures = failures, componentId = value(node, 'componentId');
          // Resolve every input before invoking the host. Linked reads therefore
          // see the same state even when this batch swaps two properties.
          const resolved = definition.rows.map(row => ({ property: row.property, value: value(node, row.id), writeMode: row.writeMode }));
          if (failures !== inputFailures || typeof componentId !== 'string' || resolved.some(row => row.value === undefined)) { rejectPropertyBatch('组件属性列表存在不可用的输入，未修改任何属性。', node.id); return true; }
          if (!context.ui?.setMany?.(componentId, resolved as BlueprintUiPropertyAssignment[])) { rejectPropertyBatch('组件属性列表的目标、来源或数值无效，未修改任何属性。', node.id); return true; }
          break;
        }
        case 'playUiAnimationPreset': {
          const before = failures, componentId = value(node, 'componentId'), duration = v('duration', -1), speed = v('speed', 1), wait = v('wait', true);
          if (failures !== before || typeof componentId !== 'string' || !componentId) { rejectPropertyBatch('动画预设的目标或输入不可用，原播放保持不变。', node.id); return true; }
          yield { kind: 'playUiPreset', componentId, presetId: String(node.properties.presetId ?? ''), duration, speed, wait };
          break;
        }
        case 'playUiAnimation': {
          const playMode = node.properties.playMode ?? 'forward';
          if (typeof playMode !== 'string' || !Object.hasOwn(uiAnimationPlayModes, playMode)) { fail('界面动画播放方向无效。', node.id); return true; }
          if (project.ui.animations?.find(animation => animation.id === node.properties.animationId)?.tracks.some(track => context.componentTargetAllowed?.(track.componentId, 'write') === false)) { rejectPropertyBatch('组件未声明动画全部目标的写入能力，整段动画未启动。', node.id); return true; }
          yield {kind:'playUiClip',animationId:String(node.properties.animationId??''),playMode,loops:v('loops',1),speed:v('speed',1),fromCurrent:v('fromCurrent',false),wait:v('wait',true)};
          break;
        }
        case 'stopUiAnimationPlayback': {
          if (project.ui.animations?.find(animation => animation.id === node.properties.animationId)?.tracks.some(track => context.componentTargetAllowed?.(track.componentId, 'write') === false)) { rejectPropertyBatch('组件未声明动画全部目标的写入能力，整段动画保持原状态。', node.id); return true; }
          const finish=v('finish',false);if(typeof finish!=='boolean'||!context.ui?.stopPlayback?.(String(node.properties.animationId??''),finish))fail('该节点的输入、目标或预览能力不可用。');break;
        }
        case 'animateUiProperty': yield {kind:'animateUi',componentId:String(v('componentId','')),property:String(node.properties.property??'opacity'),value:value(node,'value'),duration:v('duration',.3),easing:String(node.properties.easing??'ease'),wait:v('wait',true)}; break;
        case 'stopUiAnimation': { const finish=v('finish',false);if(typeof finish!=='boolean'||!context.ui?.stopAnimation?.(String(v('componentId','')),String(node.properties.property??'all'),finish))fail('该节点的输入、目标或预览能力不可用。');break; }
        case 'editUiControlOptions': {
          try {
            if (!uiControlOptionsKnown(node)) throw new Error('选项节点版本不受支持。');
            const input: UiControlOptionEdit = { valueType: node.properties.valueType ?? 'string' };
            for (const key of uiControlOptionEditInputs(node)) input[key as keyof UiControlOptionEdit] = value(node, key);
            if (!context.ui?.editOptions?.(String(value(node, 'componentId') ?? ''), node.properties.operation ?? 'insert', input)) fail('目标不是可用的选择控件。');
          } catch (error) { fail(error instanceof Error ? error.message : String(error)); }
          break;
        }
        case 'focusUiComponent': {
          const focused = value(node, 'focused');
          if (typeof focused !== 'boolean' || !context.ui?.requestFocus) { fail('焦点操作需要有效的文字输入控件和开关值。'); break; }
          const accepted = context.ui.requestFocus(String(v('componentId', '')), focused);
          if (accepted === undefined) { fail('目标不是可用的文字输入控件。'); break; }
          results.set(node.id, { accepted }); break;
        }
        case 'setUiControlRange': if(!context.ui?.setRange?.(String(v('componentId','')), { min: value(node,'minimum') as number, max: value(node,'maximum') as number, step: value(node,'step') as number }))fail('控件范围无效，或目标不是可用的数值控件。'); break;
        case 'resetUiControlRange': if(!context.ui?.resetRange?.(String(v('componentId',''))))fail('该控件没有可重置的数值范围。'); break;
        case 'resetUiProperty': if(!context.ui?.resetProperty?.(String(v('componentId','')),String(node.properties.property??'visible')))fail('该节点的输入、目标或预览能力不可用。'); break;
        case 'playSpine': case 'pauseSpine': case 'setSpineSpeed': {
          try {
            const id = String(v('componentId', ''));
            const accepted = node.type === 'playSpine' ? context.ui?.playSpine?.(id, v('animation', ''), v('loop', true), v('restart', true))
              : node.type === 'pauseSpine' ? context.ui?.pauseSpine?.(id, v('paused', true)) : context.ui?.set(id, 'spineSpeed', v('speed', 1));
            if (!accepted) fail('骨骼控件、播放参数或当前页面实例不可用。');
          } catch (error) { fail(error instanceof Error ? error.message : String(error)); }
          break;
        }
        case 'playAudio': case 'pauseAudio': case 'stopAudio': {
          const flag = node.type === 'playAudio' ? v('restart', false) : v('paused', true);
          try {
            if (typeof flag !== 'boolean' || !context.audioSource?.(String(v('componentId', '')), node.type, flag, String(v('assetId', '')))) fail('音频组件、播放参数或当前实例不可用。');
          } catch (error) { fail(error instanceof Error ? error.message : String(error)); }
          break;
        }
        case 'playUiVideo': case 'pauseUiVideo': case 'stopUiVideo': {
          const operation = node.type === 'playUiVideo' ? 'play' : node.type === 'pauseUiVideo' ? 'pause' : 'stop';
          const flag = operation === 'play' ? v('restart', false) : operation === 'pause' ? v('paused', true) : undefined;
          if (flag !== undefined && typeof flag !== 'boolean' || !context.ui?.video?.(String(v('componentId', '')), operation, flag as boolean | undefined)) fail('视频控件、播放参数或当前页面实例不可用。');
          break;
        }
        case 'resetUiComponent': if(!context.ui?.reset(String(v('componentId',''))))fail('该节点的输入、目标或预览能力不可用。'); break;
        case 'setVariable': {
          const result = value(node, 'value'), variable = blueprintStateVariable(project, graph, node), scope = blueprintStateScope(project, node);
          if (propertyBatchFailed) return true;
          if (!variable || !validBlueprintStateValue(variable.type, result)) { fail('该节点的输入、目标或预览能力不可用。'); return true; }
          if ((playback?.samplingLineCue || lineClock) && (scope === 'project' || scope === 'player')) {
            const problem = lineStoryCueProblem(project, { kind: 'storyCue', command: { operation: 'set', mode: 'set', variableId: variable.id, value: result } });
            if (problem) { fail(problem, node.id); return true; }
          }
          if ((scope === 'project' || scope === 'player') && context.componentRuntime?.variableAllowed?.(variable.id, 'write') === false) { rejectPropertyBatch('组件未声明作品变量写入能力。', node.id); return true; }
          const targetPageId = scope === 'page' ? pageTarget(node, blueprintStatePageId(graph, node)) : undefined;
          if (scope === 'page' && targetPageId === undefined) { fail('页面输入没有可用的页面标识，不会回退到声明页面。', node.id); return true; }
          if (scope === 'call') locals[variable.id] = result;
          else if (targetPageId !== undefined) { if (!context.pageState?.set(targetPageId, variable.id, result)) { fail('目标页面未打开、状态已失效或类型不匹配。', node.id); return true; } }
          else if (context.setParameter) { if (!context.setParameter(variable.id, result)) { fail('参数赋值不适用于当前关联属性，原值已保留。', node.id); return true; } }
          else {
            const slot = runtimeSettings()?.parameters.get(variable.id);
            if (slot && !validGameRuntimeValue(slot.key, result)) { fail('参数赋值不适用于当前关联设置，原值已保留。', node.id); return true; }
            context.variables[variable.id] = result;
            context.storyObjects?.record({ [variable.id]: result });
          }
          observe({ kind: 'write', nodeId: node.id, variableId: variable.id, scope, value: result, available: true, targetPageId, targetPageInstance: targetPageId ? context.pageState?.instance?.(targetPageId) : undefined });
          break;
        }
        case 'setOutput': { const result = dataValue(node, 'value'); const definition = graph.exposedOutputs.find(pin => pin.id === node.properties.outputId); if (taskOptions?.cooperative && (!definition || !(context.uiObjectReferences?.port(definition.dataType, result) ?? validBlueprintTaskValue(definition.dataType, result)))) { fail('任务模块的输出类型与接口不匹配。', node.id); return true; } if (result !== undefined) output[String(node.properties.outputId)] = result; observe({ kind: 'output', nodeId: node.id, pinId: String(node.properties.outputId), value: context.uiObjectReferences?.id(result) ?? (typeof result === 'object' ? JSON.stringify(result) : result), available: result !== undefined }); break; }
        case 'callFunction': case 'callMacro': {
          const target = projectGraphs(project)?.find(g => g.id === node.properties.graphId);
          if (!target) { fail('该节点的输入、目标或预览能力不可用。'); break; }
          if (context.componentRuntime?.functionAllowed?.(target.id) === false) { rejectPropertyBatch('组件未声明函数调用能力。', node.id); return true; }
          const input: Record<string, ComponentValue> = {};
          for (const pin of target.exposedInputs) { const argument = dataValue(node, `arg_${pin.id}`) ?? pin.defaultValue; if (argument !== undefined) input[pin.id] = argument; }
          if (context.captureBlueprintCall?.graphId === graph.id && context.captureBlueprintCall.nodeId === node.id) {
            context.captureBlueprintCall.inputs = reportedValues(input);
            return true;
          }
          const overrides = parseActorTransitions(node.properties.actorTransitions);
          if (overrides) actorOverrides.push(overrides);
          results.set(node.id, yield* run(target.id, input, node.properties.wait === false && canLaunchTimeline(project, target), layer ?? 10, node.id));
          if (overrides) actorOverrides.pop();
          break;
        }
        case 'startDialogue': yield* emit({ kind: 'startDialogue' }); break;
        case 'playMusic': if (v('assetId')) yield* emit({ kind: 'music', assetId: v('assetId'), loop: v('loop', true), fade: n('fade', 0.3), ...(node.properties.track !== undefined ? { track: node.properties.track } : {}) }); break;
        case 'playSound': if (v('assetId') && v('channel', 'sound') === 'sound') yield* emit({ kind: 'sound', assetId: v('assetId') }); break;
        case 'stopMusic': if (v('channel', 'music') === 'music') yield* emit({ kind: 'stopMusic', fade: n('fade', 0.3), ...(node.properties.track !== undefined ? { track: node.properties.track } : {}) }); break;
        case 'setMusicVolume': yield* emit({ kind: 'musicVolume', volume: n('volume', 1), fade: n('fade', 0), ...(node.properties.track !== undefined ? { track: node.properties.track } : {}) }); break;
        case 'showBackground': yield* emit({ kind: 'background', assetId: v('assetId'), transition: v('transition', 'dissolve'), duration: n('duration', v('transition') === 'fade' ? 1 : .5), wait: v('wait', true) }); break;
        case 'showCharacter': {
          const first = actions.length;
          const characterId = String(v('characterId') || context.speakerId || '');
          let instanceId: string | undefined;
          try { instanceId = parseActorInstance(v('instanceId', '')); }
          catch (error) { fail(error instanceof Error ? error.message : String(error), node.id); break; }
          const existing = context.actors.get(actorKey({ characterId, instanceId }));
          const expressionInput = v('expressionId');
          const expression = speakerExpression(project, characterId, expressionInput);
          const framingId = v('framingId', '');
          const rotation = v('rotation', 0);
          if (expression) yield* emit({ kind: 'show', actorTransitions: parseActorTransitions(node.properties.actorTransitions), actorMotion: parseActorMotionSelection(node.properties.actorMotion), actorExitMotion: parseActorMotionSelection(node.properties.actorExitMotion), ...(node.properties.moveOffsets ? { moveOffsets: nodeMoveOffsets(node) } : {}), ...(node.properties.afterOffsets ? { afterOffsets: nodeAfterOffsets(node) } : {}), characterId, expressionId: expressionInput ? expression.id : '', instanceId, lifetime: !v('characterId') && existing?.lifetime === 'persistent' ? 'persistent' : v('lifetime', '') || undefined, x: n('x', 0.5), y: n('y', 1), scale: n('scale', 1), ...(rotation !== 0 || graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'rotation') ? { rotation } : {}), presetId: v('presetId', '') || undefined, ...(framingId ? { framingId } : {}), ...(!framingId && !v('presetId', '') && v('useDefaultFraming', false) ? portraitPlacement(project, characterId, expression.id, n('x', .5), n('y', 1), n('scale', 1)) : {}), layer: n('layer', 10), transition: v('transition', 'dissolve'), duration: n('duration', v('transition') === 'fade' ? 1 : .5), wait: v('wait', true) }, undefined, v('hideOthers', false) === true);
          else if (v('characterId') || v('expressionId') && speakerExpression(project, context.speakerId)) fail('该节点的输入、目标或预览能力不可用。');
          if (origin && actions.length === first + 1) context.actionOrigins?.set(actions[first], { ...origin, direct: false, blueprintId: graph.id, blueprintNodeId: node.id });
          break;
        }
        case 'showChapter': yield* emit({ kind: 'chapter', title: v('title', '第一章'), subtitle: v('subtitle', ''), duration: n('duration', 4.2), backgroundId: v('backgroundId') || undefined, titleImageId: v('titleImageId') || undefined, soundId: v('soundId') || undefined, effect: v('effect') || undefined, wait: v('wait', true), ...(layer === undefined ? {} : { layer }) }); break;
        case 'camera': {
          const first = actions.length;
          yield* emit({ kind: 'camera', x: n('x'), y: n('y'), zoom: n('zoom', 1), rotation: n('rotation'), duration: n('duration', 0.5), easing: v('easing', 'ease'), wait: v('wait', true) });
          if (origin && actions.length === first + 1) context.actionOrigins?.set(actions[first], { ...origin, direct: false, blueprintId: graph.id, blueprintNodeId: node.id });
          break;
        }
        case 'shake': yield* emit({ kind: 'shake', direction: v('direction', 'vertical'), duration: n('duration', 0.6), amplitude: n('amplitude', 20), wait: v('wait', true) }); break;
        case 'effect': yield* expand([{ kind: 'effect', effectId: String(v('effectId')) }]); break;
        case 'savedAction': {
          let action = rawSavedBlueprintAction(node);
          if (action?.kind === 'visual') action = materializeVisualCompositions(project, action);
          if (layer !== undefined && (action?.kind === 'visual' || action?.kind === 'show' || action?.kind === 'chapter')) action = { ...action, layer };
          if (action?.kind === 'audioClip') action = applyAudioClipInputs(action, Object.fromEntries(audioClipFields(action).map(field => [field.key, v('clip_' + field.key, field.value)])));
          const scales = new Map<string, number>();
          if (action?.kind === 'visual') {
            action = applyVisualInputs(action, Object.fromEntries(visualInputFields(action).map(field => [field.key, v('object_' + field.key, field.value)])), scales);
            for (const [id, scale] of scales) context.visualTimeScales?.set(id, scale);
          }
          if (action) {
            const first = actions.length;
            if (action.kind === 'visual') yield* emit(action);
            else yield* expand([action]);
            if (['show', 'animate', 'camera', 'visual'].includes(action.kind) && origin && actions.length === first + 1) context.actionOrigins?.set(actions[first], { ...origin, direct: false, blueprintId: graph.id, blueprintNodeId: node.id, ...(action.kind === 'visual' ? { visualTimeScales: Object.fromEntries(scales) } : {}) });
          } else fail('该节点的输入、目标或预览能力不可用。');
          break;
        }
        case 'hideCharacter': {
          let instanceId: string | undefined;
          try { instanceId = parseActorInstance(v('instanceId', '')); }
          catch (error) { fail(error instanceof Error ? error.message : String(error), node.id); break; }
          yield* emit({ kind: 'hide', characterId: v('characterId'), instanceId, actorMotion: parseActorMotionSelection(node.properties.actorMotion), transition: v('transition', 'dissolve'), duration: n('duration', v('transition') === 'fade' ? 1 : .5), wait: v('wait', true) }); break;
        }
        case 'delay': {
          if (launch && node.id === graph.timeline?.tailNodeId) break;
          const timelineActions = node.id === graph.timeline?.tailNodeId ? actions.slice(actionStart) : undefined;
          const timing = timelineActions && performanceTiming(timelineActions);
          const duration = timing ? Math.max(0, timing.until - timing.at) : v('seconds', 1);
          if ((lineClock || playback?.samplingLineCue) && (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0)) {
            fail('本句演出的等待时长无效。', node.id); return true;
          }
          yield* emit({ kind: 'pause', seconds: Number(duration) }, timelineActions); break;
        }
        case 'sceneAction': { const action = textCommandAction(project, String(v('command', ''))); if (action) yield* expand([action]); else fail('该节点的输入、目标或预览能力不可用。'); break; }
        case 'showUiPage': {
          const pageId = String(v('pageId', ''));
          if (!uiPage(project, pageId)) { fail('该节点的输入、目标或预览能力不可用。'); return true; }
          const modal = v('modalMode', 'page');
          if (!['page', 'modal', 'modeless', 'passthrough'].includes(String(modal))) { fail('该节点的输入、目标或预览能力不可用。'); return true; }
          const wait = Object.hasOwn(node.properties, 'wait') || graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'wait') ? v('wait', true) : resolveUiPageOpening(project, pageId, node.pageOpening).wait, saveMode = v('saveMode', 'load');
          if (typeof wait !== 'boolean' || uiPageOpenProblem(project, pageId, wait, String(modal)) || pageId === 'ui:save' && !['save', 'load'].includes(String(saveMode))) { fail('该节点的输入、目标或预览能力不可用。'); return true; }
          const contractProblem = uiPageContractProblem(project, pageId, uiPageNodeContractId(graph, node));
          if (contractProblem) { fail(contractProblem, node.id); return true; }
          const supplied: Record<string, BlueprintValue> = {};
          for (const pin of node.pins.filter(pin => pin.direction === 'input' && pin.id.startsWith('arg_'))) { const input = pageValue(node, pin.id); if (input !== undefined) supplied[pin.id.slice(4)] = input; }
          let inputs: Record<string, BlueprintValue>;
          try { inputs = uiPageInputValues(project, pageId, supplied); } catch (error) { fail(error instanceof Error ? error.message : String(error), node.id); return true; }
          const input = openingInputFromModal(modal);
          const opening = resolveUiPageOpening(project, pageId, { ...node.pageOpening, wait, ...(input ? { input } : {}) });
          const openingProblem = uiPageOpeningProblem(project, pageId, opening);
          if (openingProblem) { fail(openingProblem, node.id); return true; }
          const result = yield { kind: 'openPage', pageId, wait, inputs, opening, modal: opening.input === 'block', ...(pageId === 'ui:save' ? { saveMode: saveMode as 'save' | 'load' } : {}) };
          results.set(node.id, result && typeof result === 'object' ? { result: result.result, reason: result.reason, ...Object.fromEntries(Object.entries(result.outputs ?? {}).map(([id, value]) => ['out_' + id, value])) } : { result: String(result ?? ''), reason: 'completed' }); break;
        }
        case 'closeUiPage': {
          const pageId = String(v('pageId', ''));
          if (!uiPage(project, pageId) || pageId !== defaultConfirmationPageId && uiPage(project, pageId)?.template && !uiPage(project, pageId)?.menuScreen) { fail('该节点的输入、目标或预览能力不可用。'); return true; }
          const problem = uiPageContractProblem(project, pageId, uiPageNodeContractId(graph, node));
          if (problem) { fail(problem, node.id); return true; }
          const outputs: Record<string, BlueprintValue> = {};
          for (const pin of node.pins.filter(pin => pin.direction === 'input' && pin.id.startsWith('out_'))) if (Object.hasOwn(node.properties, pin.id) || graph.links.some(link => link.toNodeId === node.id && link.toPinId === pin.id)) { const output = pageValue(node, pin.id); if (output !== undefined) outputs[pin.id.slice(4)] = output; }
          yield { kind: 'closePage', pageId, result: String(v('result', '完成')), reason: uiPageReason(v('reason', 'completed')), outputs }; break;
        }
        case 'setPageOutput': {
          const pageId = pageTarget(node, uiPageNodePageId(graph, node)), parameterId = String(node.properties.parameterId ?? '');
          const expected = uiPageInterface(project, uiPageNodeContractId(graph, node))?.outputs.find(parameter => parameter.id === parameterId);
          const actual = pageId ? uiPageInterface(project, pageId)?.outputs.find(parameter => parameter.id === parameterId) : undefined, result = pageValue(node, 'value');
          if (!pageId || !expected || actual?.dataType !== expected.dataType || !validUiPageParameterValue(expected.dataType, result) || !context.pageInterface?.setOutput(pageId, parameterId, result)) { fail('页面结果参数、实例或类型不兼容。', node.id); return true; }
          break;
        }
        case 'preventPageClose': { const pageId = pageTarget(node, uiPageNodePageId(graph, node)); if (!pageId || !context.pageInterface) { fail('页面关闭请求上下文不可用。', node.id); return true; } context.pageInterface.preventClose(pageId); break; }
        case 'openDataDialog': case 'finishDataDialog': case 'runClickPlan': {
          const startFailures = failures, finish = node.type === 'finishDataDialog', plan = node.type === 'runClickPlan', prefix = finish ? 'out_' : 'arg_';
          const argumentsById: Record<string, ComponentValue> = {};
          for (const pin of node.pins.filter(pin => pin.direction === 'input' && pin.id.startsWith(prefix))) {
            if (!Object.hasOwn(node.properties, pin.id) && !graph.links.some(link => link.toNodeId === node.id && link.toPinId === pin.id)) continue;
            const value = plan ? dataValue(node, pin.id) : pageValue(node, pin.id);
            if (value === undefined) { fail('步骤或弹窗实参缺少可用的值。', node.id); return true; }
            argumentsById[pin.id.slice(prefix.length)] = value;
          }
          if (failures !== startFailures) return true;
          const pageId = uiPageNodePageId(graph, node);
          if (finish) { yield { kind:'finishDialog', pageId, actionId:String(node.properties.actionId ?? ''), outputs:pageValues(argumentsById) }; break; }
          if (plan) {
            const reply = yield { kind:'clickPlan', planId:String(node.properties.planId ?? ''), inputs:argumentsById, scenePageId:sceneOwnedClickPlan(project, graph, node) ? graph.uiPageId : undefined };
            const outcome = typeof reply === 'object' ? reply.clickPlan : undefined;
            if (!outcome) { fail('按钮步骤没有返回有效的执行结果。', node.id); return true; }
            results.set(node.id, Object.fromEntries(Object.entries(outcome.outputs).map(([key, value]) => ['out_' + key, value])));
            return yield* walk(next(outcome.status === 'completed' ? 'exec_out' : 'aborted'));
          }
          const reply = yield { kind:'dataDialog', pageId, inputs:pageValues(argumentsById) };
          if (typeof reply !== 'object' || !['completed','cancelled'].includes(reply.reason)) return true;
          results.set(node.id, { actionId:reply.actionId ?? '', reason:reply.reason, ...Object.fromEntries(Object.entries(reply.outputs ?? {}).map(([key, value]) => ['out_' + key, value])) });
          break;
        }
        case 'confirmMessage': {
          const pageId = uiPageNodePageId(graph, node), problem = confirmationPageProblem(project, pageId);
          if (problem) { fail(problem, node.id); return true; }
          const definition = confirmationPageInterface(project, pageId), messageId = confirmationMessageInputId(project, pageId);
          const supplied: Record<string, BlueprintValue> = {}, startFailures = failures;
          for (const parameter of definition.inputs) {
            const pin = confirmationInputPinId(parameter.id, definition);
            if (parameter.id !== messageId && !Object.hasOwn(node.properties, pin) && !graph.links.some(link => link.toNodeId === node.id && link.toPinId === pin)) continue;
            const argument = pageValue(node, pin);
            if (argument !== undefined) supplied[parameter.id] = argument;
          }
          if (failures !== startFailures) return true;
          if (messageId) supplied[messageId] ??= '确认继续吗？';
          let inputs: Record<string, BlueprintValue>;
          try { inputs = uiPageInputValues(project, pageId, supplied, false, true); } catch (error) { fail(error instanceof Error ? error.message : String(error), node.id); return true; }
          const result = yield { kind: 'confirm', pageId, message: String(messageId ? inputs[messageId] : node.properties.message ?? '确认继续吗？'), inputs };
          const confirmed = typeof result === 'object' ? result.reason === 'completed' && (!result.actionId || result.actionId === dialogRoleActionId(project, pageId, 'accept')) : result === true;
          const outputs = Object.fromEntries(Object.entries(typeof result === 'object' ? result.outputs ?? {} : {}).map(([id, value]) => ['out_' + id, value]));
          const resultId = confirmationResultOutputId(project, pageId);
          if (!usesAuthoredDialogInterface(definition) || resultId && definition.outputs.some(parameter => parameter.id === resultId && parameter.dataType === 'boolean')) outputs['out_' + (resultId ?? 'confirmed')] = confirmed;
          results.set(node.id, outputs);
          return yield* walk(next(confirmed ? 'yes' : 'no'));
        }
        case 'uiAction': {
          const screen = String(v('screen', 'pause_menu'));
          if (project.ui.customPages.some(page => page.id === screen)) yield { kind: 'openPage', pageId: screen, wait: true };
          else if (uiPage(project, screen)?.menuScreen && !uiPageOpenProblem(project, screen, true)) yield { kind: 'menu', screen: uiPage(project, screen)!.menuScreen! };
          else if (Object.hasOwn(blueprintScreens, screen)) yield { kind: 'menu', screen };
          else { fail('该节点的输入、目标或预览能力不可用。'); return true; }
          break;
        }
        case 'playStory': {
          const mode = node.properties.mode === 'jump' ? 'jump' : 'call';
          const entry = storyEntryTarget({ ...node.properties, nodeId: v('nodeId', '') });
          const target = entry ? resolveStoryEntry(project, entry).node : uiStoryPlaybackTarget(project, v('nodeId', ''));
          if (!target) { fail('剧情目标段落或播放方式无效。', node.id); return true; }
          const resumed = yield { kind: 'playStory', nodeId: target.id, dialoguePageId: typeof node.properties.dialoguePageId === 'string' ? node.properties.dialoguePageId : undefined, mode, unified: node.properties.targetKind !== undefined, transition: storyEntryTransition(node.properties) };
          if (mode === 'jump' || resumed !== true) return true;
          break;
        }
        case 'startGame': {
          const options = newGameNodeOptions(node), initializer = projectGraphs(project).find(graph => graph.id === options.graphId);
          const inputs: Record<string, BlueprintValue> = {};
          for (const pin of initializer?.exposedInputs ?? []) {
            const value = dataValue(node, 'arg_' + pin.id) ?? pin.defaultValue;
            if (value === undefined) continue;
            const parsed = blueprintValueSchema.safeParse(value);
            if (!parsed.success) { fail(`初始化输入「${pin.name}」包含不能跨新游戏保留的数据。`, node.id); return true; }
            inputs[pin.id] = parsed.data;
          }
          options.inputs = inputs;
          const problem = newGameProblems(project, options)[0];
          if (problem) { fail(problem, node.id); return true; }
          yield { kind: 'startGame', options };
          return true;
        }
        case 'switchScene': fail('切换剧情场景需要实际试玩，页面预览在此停止。', node.id); return true;
        default: fail('此节点尚不支持页面预览，请使用实际试玩验证。', node.id);
      }
      } finally {
        if (timelineOverrides) actorOverrides.pop();
      }
      return yield* walk(next());
    };
    const entry = graph.nodes.find(n => n.type === 'event');
    if (!entry) fail('该蓝图没有可执行的事件入口。');
    else yield* walk(entry.id);
    completed = true;
    return output;
    } catch (error) {
      if (error !== invalidReference) throw error;
      return {};
    } finally {
      const failed = failures !== failureStart;
      observe({ kind: completed && !failed ? 'return' : 'stop', reason: cancelReason ?? (failed ? '本次调用包含未支持的行为或无效输入。' : completed ? '调用执行结束。' : '调用已取消，未继续后续节点。') });
      if (callLease) context.tasks?.leaveCall(callLease);
      activeGraphs.delete(id);
      if (frame) { traceNodes.delete(frame.id); traceStack.pop(); }
    }
  };
  const iterator = (function* (): PreviewActionIterator {
  try { yield* expand(source, origins); } finally {
  if (lineClock && failures) interruptedPreviewSequences.add(actions);
  lineClock?.finish(interruptedPreviewSequences.has(actions));
  if(context.actionOrigins)for(const action of actions){const origin=context.actionOrigins.get(action);if(!origin?.blueprintNodeId)continue;const node=projectGraphs(project).find(g=>g.id===origin.blueprintId)?.nodes.find(n=>n.id===origin.blueprintNodeId);if(node?.properties.__timelineGraph&&node.properties.__timelineNode)context.actionOrigins.set(action,{...origin,blueprintId:String(node.properties.__timelineGraph),blueprintNodeId:String(node.properties.__timelineNode)});}
  }
  })();
  return { actions, iterator, observe, appendDeferredSheets: () => {
    interruptedPreviewSequences.add(actions);
    for (const raw of source.slice(sourceIndex + 1)) for (const entry of expandStageAction(project, raw)) if (entry.kind === 'linePerformance') {
      const deferred = { ...entry };
      actions.push(deferred);
      deferredLineSheets.add(deferred);
    }
  }, outputs: (id: string) => reportedValues(rootOutputs[id] ?? {}), componentOutputs: (id: string) => ({ ...rootOutputs[id] }), failed: () => failures > 0, failureReason: () => failureReason, fail: (reason: string) => fail(reason), traceStack: () => traceSources?.stack(traceStack) ?? traceStack.map(frame => ({ ...frame })), cancel: (reason: string) => { cancelReason = reason; } };
}
