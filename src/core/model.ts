import { cloneData } from "./clone-data";
import { BLUEPRINT_NUMERIC_TYPES } from './blueprints/contracts';
import { blueprintPinTypes } from './blueprints/pin-contracts';
import { stageNodeTypes } from './blueprints/stage-contracts';
import { z } from 'zod';
import { KNOWN_PROJECT_FEATURES, projectFeatureVersionProblem } from './format/feature-catalog';
import { newGameOptionsSchema } from './new-game-schema';
import { animationEasingIds, visualEasingIds } from './animation-easing';
import { uiHierarchyProblems, uiSubtreeIds } from './ui-hierarchy';
import { playerPreferenceKeys, playerPreferences, validPlayerPreference } from './preferences';
import { exportSettingsSchema } from './export-settings';
import { gameFlowSchema } from './game-flow-schema';
import { blueprintInputBindingsSchema, maxBlueprintInputs } from './blueprint-input-binding-schema';
import { gamePresetInputSchema, gamePresetOutputSchema, gamePresetSchema } from './game-preset-schema';
import { editorPageLibrarySchema } from './editor-page-schema';
import { gameRuntimeSchema } from './game-runtime-schema';
import { checkStoryObjectIdentities, interactionObjectTargetSchema, storyObjectsSchema } from './story-object-schema';
import { sceneObjectsSchema, scenePrefabsSchema, sceneWorldProblems } from './scene-world';
import { sceneMovementSchema } from './scene-movement';
import { convertPlayerSettingsToGameRuntime } from './game-runtime';
import { headingParametersSchema } from './story-heading-parameters';
import { storyGroupSchema, storyGroupProblems } from './story-groups-schema';
import { uiPageOpeningSchema } from './ui-page-opening-schema';
import { mergeUiPageCancellation, uiPageCancellationSchema } from './ui-page-cancellation-schema';
import { uiAnimationPresetLibrarySchema } from './ui-animation-preset-schema';
import { uiActionModuleSchema, uiClickPlanLibrarySchema, uiClickStepsBuiltinType, uiDialogActionsSchema, uiInteractionConfirmationSchema, uiInteractionNodeTypes, uiPageCallableSchema } from './ui-interaction-stack-schema';
import { uiValueSourceAtoms, uiValueStackSchema } from './ui-value-stack-schema';
import { flowTransitionsSchema } from './flow-transition-schema';
import { actorInstanceError, actorInstanceProblem, parseActorInstance } from './actor-instance-identity';
import { playerFlowContentSchema } from './player-flow-content-schema';
import { uiComponentPageProblems } from './ui-component-page';
import { canStoreUiTemplates, iconScaleFormat, iconScaleVersionMessage, pageAndBindingFormat, projectContentVersionProblem, projectFormatVersion, requireProjectFormat, uiConfirmationProjectFormat, uiTemplateVersionMessage } from './project-format';
import { projectExtensionsSchema } from './extension-state';
import { behaviorScriptSchema, uiBehaviorDefinitionSchema, uiComponentKinds, uiScriptBehaviorSchema } from './behavior-script-schema';
import { nativeBlueprintSchema, runtimeExtensionManifestSchema } from './runtime-extension-schema';
import { uiTextFormatSchema } from './ui-text-format';
import { uiActions, uiControllerOwnerProblem, uiControllerSchema, uiTextBindings } from './ui-controller-schema';
import { uiStageDisplayAttachmentProblem, uiStageDisplaySchema } from './ui-stage-display';
import { uiDialogueIndicatorSchema, uiPageMediaAttachmentProblem } from './ui-page-media-schema';
import { audioSourceSchema, audioSourceNodeTypes } from './audio-source-schema';
import { installDefaultBackgroundSource } from './audio-source-defaults';
import { systemRowData, systemRowLists, systemRowPageSizeLimit } from './ui-system-list-schema';
import { dataTableSchema, dataTableNodeTypes, tablePageSizeLimit } from './data-table-schema';
import { blueprintValueSchema } from './ui-transform-value';
import { baseConfirmationInterface, confirmationComponentProblem, confirmBeforeClickSchema, defaultConfirmationPageId, dialogMotionSchema, transformInputSchema } from './ui-confirmation-schema';
import { buildUiConfirmationLayout } from './ui-confirmation-layout';
import { applyBlankSystemPrefabs } from './ui-system-prefabs';
import { stageObjectMountsSchema } from './stage-object-schema';
import { validUiPrefabFieldPath } from './ui-prefab-field-path';

export { blueprintValueSchema, uiTransformSchema, type BlueprintValue, type PageValue, type UiTransform } from './ui-transform-value';
export type { ConfirmBeforeClick, UiDialogMotion, UiTransformInput, SystemConfirmationKey } from './ui-confirmation-schema';
export type { UiActionModule, UiClickLeafStep, UiClickPlan, UiClickPlanInput, UiClickPlanOutput, UiClickStep, UiDialogAction, UiInteractionConfirmation as UiConfirmation } from './ui-interaction-stack-schema';
export type { UiStackInputs, UiValueAtom, UiValueItemType, UiValueModifier, UiValueSource, UiValueStack, UiValueType } from './ui-value-stack-schema';
export type { ComponentValue, ComponentField, ComponentEvent, ComponentState, ComponentMessage, ComponentCapabilities, BuiltinComponent } from './component-v2-schema';
export type { UiBehaviorDefinition, UiBehaviorDefinitionV2 } from './behavior-script-schema';
export type { StageObjectMount, StageObjectTarget, StageObjectHotspot } from './stage-object-schema';
export type { SceneEntity, ScenePrefab, SceneTraits, ResolvedSceneEntity } from './scene-world';
export type { UiPageCancellation } from './ui-page-cancellation-schema';
export type { UiAnimationPreset, UiAnimationPresetTrack, UiAnimationPresetKey, UiAnimationPresetProperty } from './ui-animation-preset-schema';

const id = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const actorInstanceId = z.string().refine(value => actorInstanceProblem(value) === undefined, actorInstanceError).transform(parseActorInstance).optional();
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const uiColor = z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/);
const value = z.union([z.string(), z.number().finite(), z.boolean()]);
export type VariableValue = z.infer<typeof value>;
export type Condition =
  | { kind: 'compare'; variableId: string; operator: 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte'; value: VariableValue }
  | { kind: 'all' | 'any'; conditions: Condition[] }
  | { kind: 'not'; condition: Condition };

export const conditionSchema: z.ZodType<Condition> = z.lazy(() => z.union([
  z.object({ kind: z.literal('compare'), variableId: id, operator: z.enum(['eq', 'ne', 'gt', 'gte', 'lt', 'lte']), value }),
  z.object({ kind: z.enum(['all', 'any']), conditions: z.array(conditionSchema) }),
  z.object({ kind: z.literal('not'), condition: conditionSchema }),
]));

const transition = z.enum(['none', 'dissolve', 'fade', 'move']).default('none');
const appearanceTiming = { duration: z.number().nonnegative().optional(), wait: z.boolean().optional() };
export const actorTransitionRuleSchema = z.object({ mode: z.enum(['none', 'dissolve', 'fade', 'move']), duration: z.number().finite().nonnegative() });
export const actorTransitionsSchema = z.object({ enter: actorTransitionRuleSchema.optional(), exit: actorTransitionRuleSchema.optional(), expression: actorTransitionRuleSchema.optional() });
export type ActorTransitions = z.infer<typeof actorTransitionsSchema>;
export type ActorTransitionRule = z.infer<typeof actorTransitionRuleSchema>;
export const visualTransitionsSchema = z.object({ enter: actorTransitionRuleSchema.optional(), exit: actorTransitionRuleSchema.optional(), replace: actorTransitionRuleSchema.optional() });
export type VisualTransitions = z.infer<typeof visualTransitionsSchema>;
export const sceneTransitionSchema = z.object({
  mode: z.enum(['none', 'dissolve', 'fade']).default('none'),
  duration: z.number().nonnegative().default(0.5),
  color: color.default('#000000'),
  fromSceneId: id.optional(),
  toSceneId: id.optional(),
  parameters: z.record(z.string(), value).optional(),
});
export type SceneTransition = z.infer<typeof sceneTransitionSchema>;
const easing = z.enum(animationEasingIds);
export const keyframeSchema = z.object({
  x: z.number().finite(), y: z.number().finite(), scale: z.number().finite(),
  scaleX: z.number().finite().optional(), scaleY: z.number().finite().optional(),
  rotation: z.number().finite(), opacity: z.number().min(0).max(1),
  duration: z.number().nonnegative(), easing,
});
export type AnimationKeyframe = z.infer<typeof keyframeSchema>;
export const visualCurveKeySchema = z.object({ at: z.number().nonnegative(), value: z.number().finite(), easing: z.enum(visualEasingIds) });
export const visualVariableModeSchema = z.enum(['add', 'fixed']);
export type VisualVariableMode = z.infer<typeof visualVariableModeSchema>;
export const visualCurveKeyframeSchema = visualCurveKeySchema.extend({ mode: visualVariableModeSchema.optional() });
export type VisualCurveKeyframe = z.infer<typeof visualCurveKeyframeSchema>;
export const actorCurvesSchema = z.partialRecord(z.enum(['x', 'y', 'scale', 'rotation', 'opacity']), z.array(visualCurveKeySchema).min(1).max(64));
export const moveOffsetsSchema = actorCurvesSchema.refine(curves => Object.values(curves).every(frames => frames?.every(frame => frame.at <= 1)), '移动偏移关键帧需位于 0～1 的进度内');
export const actorMotionCurvesSchema = z.partialRecord(z.enum(['x', 'y', 'scale', 'rotation', 'opacity']), z.array(visualCurveKeySchema.extend({ at: z.number().min(0).max(1), mode: z.enum(['add', 'fixed']).optional() })).min(1).max(64));
const actorMotionParameters = { duration: z.number().finite().nonnegative().optional(), amount: z.number().finite().optional(), blend: z.enum(['skip', 'after', 'parallel']).optional() };
export const actorMotionCallSchema = z.object({ id, ...actorMotionParameters });
export type ActorMotionCall = z.infer<typeof actorMotionCallSchema>;
const actorMotionSelection = z.union([actorMotionCallSchema, z.literal(false)]).optional();
export const cameraCurvesSchema = z.partialRecord(z.enum(['x', 'y', 'zoom', 'rotation']), z.array(visualCurveKeySchema).min(1).max(64));
export const particleLifeCurvesSchema = z.partialRecord(z.enum(['size', 'opacity', 'forceX', 'forceY', 'speed', 'red', 'green', 'blue']), z.array(visualCurveKeySchema.extend({ at: z.number().min(0).max(1) })).min(1).max(64));
const particleEmissionRectSchema = z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().positive(), height: z.number().positive() });
export type ParticleEmissionRect = z.infer<typeof particleEmissionRectSchema>;
export const textEffectsSchema = z.object({
  outlineWidth: z.number().nonnegative().optional(), outlineColor: color.optional(), outlineOpacity: z.number().min(0).max(1).optional(),
  shadowX: z.number().finite().optional(), shadowY: z.number().finite().optional(), shadowBlur: z.number().nonnegative().optional(),
  shadowSpread: z.number().nonnegative().optional(), shadowColor: color.optional(), shadowOpacity: z.number().min(0).max(1).optional(),
});
const safeVisualParameterKey = (key: string | number) => key !== '__proto__' && key !== 'prototype' && key !== 'constructor';
export const visualObjectSchema = z.object({
  kind: z.literal('visual'), instanceId: id, name: z.string().max(120),
  content: z.enum(['image', 'text', 'particles', 'group', 'solid', 'video']), assetId: id.optional(),
  // Image clips created from the character library keep their source identity
  // for editing, while playback still treats them as ordinary visual objects.
  characterId: id.optional(), expressionId: id.optional(), text: z.string().max(10000).default(''),
  startAt: z.number().nonnegative().optional(),
  compositionId: id.optional(),
  parameters: z.array(z.object({
    id: id.refine(safeVisualParameterKey, '视觉参数 ID 包含禁止的原型键。'), name: z.string().min(1).max(120), dataType: z.enum(['number', 'string', 'boolean', 'asset']),
    defaultValue: value,
    targets: z.array(z.object({ instanceId: id, path: z.array(z.union([z.string(), z.number().int().nonnegative()])).min(1).max(12).refine(path => path.every(safeVisualParameterKey), '视觉参数路径包含禁止的原型键。') })).min(1).max(128),
  })).max(128).optional(),
  parameterValues: z.record(id, value).optional(),
  /** Numeric timeline inputs may opt into additive or absolute sampling. */
  variableModes: z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_/]{0,127}$/), visualVariableModeSchema).optional(),
  variableFields: z.array(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/)).max(128).optional(),
  get children(): z.ZodOptional<z.ZodArray<typeof visualObjectSchema>> { return z.array(visualObjectSchema).max(128).optional(); },
  width: z.number().positive(), height: z.number().positive(), layer: z.number().int(),
  color: color.default('#ffffff'), fontSize: z.number().int().positive().default(60), fontAssetId: id.optional(),
  textClip: z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().nonnegative(), height: z.number().nonnegative() }).optional(),
  textEffects: textEffectsSchema.optional(),
  /** Character-by-character reveal, animation and exit, shared with dialogue text. */
  textMotion: z.lazy(() => textMotionSchema).optional(),
  textAlign: z.enum(['left', 'center', 'right']).optional(), textVerticalAlign: z.enum(['top', 'center', 'bottom']).optional(), textItalic: z.boolean().optional(),
  duration: z.number().nonnegative(), wait: z.boolean().default(false),
  persistent: z.boolean().optional(), loop: z.boolean().optional(),
  lifetime: z.enum(['line']).optional(),
  visualTransitions: visualTransitionsSchema.optional(), transitionWait: z.boolean().optional(),
  /** Media timing is used by video visual objects. Audio clips keep the same
   * concepts on their dedicated action shape. */
  sourceDuration: z.number().finite().nonnegative().optional(), mediaOffset: z.number().finite().nonnegative().optional(),
  volume: z.number().min(0).max(1).optional(), fadeIn: z.number().finite().nonnegative().optional(), fadeOut: z.number().finite().nonnegative().optional(), muted: z.boolean().optional(),
  retimeOnDuration: z.boolean().optional(),
  chapterPresentation: z.boolean().optional(),
  retimeBasisDuration: z.number().positive().optional(),
  keyframes: z.array(keyframeSchema).min(1).max(32),
  maskAssetId: id.optional(),
  imageFit: z.enum(['stretch', 'contain', 'cover']).optional(),
  imageAlign: z.enum(['top', 'center', 'bottom']).optional(),
  glyphParticles: z.object({
    source: z.enum(['image', 'text']).optional(), assetId: id.optional(), count: z.number().int().min(1),
    seed: z.number().int().min(0).max(1000000).optional(),
    lifeCurves: z.partialRecord(z.enum(['size', 'opacity', 'forceX', 'forceY', 'red', 'green', 'blue']), z.array(visualCurveKeySchema.extend({ at: z.number().min(0).max(1) })).min(1).max(64)).optional(),
    emissionStart: z.number().nonnegative(), timeScale: z.number().positive(), sizeScale: z.number().positive(), motionScale: z.number().nonnegative(),
    rect: particleEmissionRectSchema,
  }).optional(),
  ripple: z.object({ strength: z.number().min(0).max(1), speed: z.number().finite() }).optional(),
  dissolve: z.object({ start: z.number().nonnegative(), end: z.number().nonnegative(), from: z.number().min(-1).max(1), to: z.number().min(-1).max(1) }).optional(),
  curves: z.partialRecord(z.enum(['x', 'y', 'scale', 'scaleX', 'scaleY', 'rotation', 'opacity', 'dissolveStrength', 'rippleStrength', 'rippleSpeed']), z.array(visualCurveKeyframeSchema).min(1).max(64)).optional(),
  particles: z.object({ count: z.number().int().min(1), seed: z.number().int().min(0).max(1000000), lifetime: z.number().positive(), speed: z.number().nonnegative(), direction: z.number().finite(), spread: z.number().min(0).max(360), size: z.number().positive(), endSize: z.number().nonnegative(), lifeCurves: particleLifeCurvesSchema.optional(), rect: particleEmissionRectSchema.optional() }).optional(),
});
export type VisualObject = z.infer<typeof visualObjectSchema>;
export { maxBlueprintInputs };
export const maxBlueprintOutputs = 32;
const objectEventFields = {
  afterBlueprintId: id.optional(),
  afterBlueprintInputs: z.record(id, blueprintValueSchema).refine(inputs => Object.keys(inputs).length <= maxBlueprintInputs, '对象事件的参数数量超过上限。').optional(),
};
export const lineCueActionSchema = z.discriminatedUnion('kind', [
  visualObjectSchema.extend(objectEventFields),
  z.object({ kind: z.literal('hideVisual'), ...objectEventFields, instanceId: id, exitTransition: actorTransitionRuleSchema.optional(), wait: z.boolean().optional() }),
  z.object({ kind: z.literal('background'), assetId: id, transition, ...appearanceTiming }),
  z.object({ kind: z.literal('show'), ...objectEventFields, actorTransitions: actorTransitionsSchema.optional(), actorMotion: actorMotionSelection, actorExitMotion: actorMotionSelection, moveOffsets: moveOffsetsSchema.optional(), afterOffsets: actorCurvesSchema.optional(), characterId: z.union([id, z.literal('')]).default(''), expressionId: z.string().max(240).default(''), instanceId: actorInstanceId, lifetime: z.enum(['line', 'persistent']).optional(), presetId: id.optional(), framingId: id.optional(), x: z.number().finite(), y: z.number().finite(), scale: z.number().finite(), rotation: z.number().finite().optional(), layer: z.number().int(), transition, ...appearanceTiming }),
  z.object({ kind: z.literal('hide'), ...objectEventFields, characterId: id, instanceId: actorInstanceId, actorMotion: actorMotionSelection, transition, ...appearanceTiming }),
  z.object({ kind: z.literal('music'), assetId: id, loop: z.boolean().default(true), fade: z.number().nonnegative().default(0), track: z.number().int().positive().optional() }),
  z.object({ kind: z.literal('sound'), assetId: id }),
  z.object({ kind: z.literal('unlock'), assetId: id }),
  z.object({ kind: z.literal('audioClip'), instanceId: id, name: z.string().default('音频'), assetId: id, duration: z.number().finite().nonnegative(), sourceDuration: z.number().finite().nonnegative().optional(), offset: z.number().finite().nonnegative().default(0), volume: z.number().min(0).max(1).default(1), fadeIn: z.number().finite().nonnegative().default(0), fadeOut: z.number().finite().nonnegative().default(0), bus: z.enum(['music', 'sound', 'voice']).default('sound'), wait: z.boolean().default(false) }),
  z.object({ kind: z.literal('stopMusic'), fade: z.number().nonnegative().default(0), track: z.number().int().positive().optional() }),
  z.object({ kind: z.literal('musicVolume'), track: z.number().int().positive().optional(), volume: z.number().min(0).max(1), fade: z.number().nonnegative().default(0) }),
  z.object({ kind: z.literal('pause'), seconds: z.number().nonnegative() }),
  z.object({ kind: z.literal('hideInterface') }),
  z.object({ kind: z.literal('showInterface') }),
  z.object({ kind: z.literal('startDialogue') }),
  z.object({ kind: z.literal('lineText') }),
  z.object({ kind: z.literal('lineVoice') }),
  z.object({ kind: z.literal('storyCue'), command: z.discriminatedUnion('operation', [
    z.object({ operation: z.literal('route'), targetId: id }),
    z.object({ operation: z.literal('set'), variableId: id, mode: z.enum(['set', 'add', 'subtract']), value }),
  ]) }),
  z.object({ kind: z.literal('playActorMotion'), ...objectEventFields, characterId: id, instanceId: actorInstanceId, motion: z.discriminatedUnion('source', [z.object({ source: z.literal('preset'), id, duration: z.number().finite().nonnegative().optional(), amount: z.number().finite().optional() }), z.object({ source: z.literal('inline'), duration: z.number().finite().nonnegative(), curves: actorMotionCurvesSchema, amount: z.number().finite().optional() })]), wait: z.boolean().default(false) }),
  z.object({ kind: z.literal('animate'), ...objectEventFields, characterId: id, instanceId: actorInstanceId, keyframes: z.array(keyframeSchema).min(1).max(32), curves: actorCurvesSchema.optional(), wait: z.boolean().default(false), repeat: z.boolean().default(false) }),
  z.object({ kind: z.literal('camera'), x: z.number().finite(), y: z.number().finite(), zoom: z.number().finite(), rotation: z.number().finite(), duration: z.number().nonnegative(), easing, wait: z.boolean().default(false), curves: cameraCurvesSchema.optional() }),
  z.object({ kind: z.literal('shake'), direction: z.enum(['horizontal', 'vertical']), duration: z.number().nonnegative().optional(), amplitude: z.number().finite().optional(), wait: z.boolean().optional() }),
  z.object({ kind: z.literal('effect'), effectId: id }),
  z.object({ kind: z.literal('blueprint'), blueprintId: id, inputs: z.record(id, blueprintValueSchema).optional(), actorTransitions: actorTransitionsSchema.optional(),
    inputBindings: blueprintInputBindingsSchema.optional(),
    outputs: z.record(id, id).refine(outputs => Object.keys(outputs).length <= maxBlueprintOutputs, '蓝图接收的结果数量超过上限。').optional() }),
  z.object({ kind: z.literal('chapter'), title: z.string(), subtitle: z.string().default(''), duration: z.number().nonnegative().default(2.5), effect: z.enum(['none', 'fade', 'ink']).optional(), backgroundId: id.optional(), titleImageId: id.optional(), soundId: id.optional(), wait: z.boolean().optional(), layer: z.number().int().optional() }),
  z.object({ kind: z.literal('characterFeature'), characterId: id, featureId: id }),
]);
export type LineCueAction = z.infer<typeof lineCueActionSchema>;
const linePerformanceTrackSchema = z.object({
  id, name: z.string().trim().min(1).max(120), kind: z.enum(['actor', 'image', 'sound', 'command', 'dialogue', 'voice']),
  characterId: id.optional(), instanceId: actorInstanceId,
});
export type LinePerformanceTrack = z.infer<typeof linePerformanceTrackSchema>;
const linePerformanceCueSchema = z.object({ id, trackId: id, at: z.number().finite().nonnegative(), action: lineCueActionSchema
  .refine(action => !('afterBlueprintId' in action && action.afterBlueprintId || 'afterBlueprintInputs' in action && action.afterBlueprintInputs), '请在本句主指令中设置对象事件。')
  .refine(action => action.kind !== 'blueprint' || !Object.keys(action.inputBindings ?? {}).length, '请在本句主指令中绑定蓝图输入。')
  .refine(action => action.kind !== 'blueprint' || !Object.keys(action.outputs ?? {}).length, '请在本句主指令中接收蓝图结果。') });
export type LinePerformanceCue = z.infer<typeof linePerformanceCueSchema>;
export const linePerformanceSchema = z.object({
  kind: z.literal('linePerformance'), id, name: z.string().trim().min(1).max(120), waitForEnd: z.boolean(),
  tracks: z.array(linePerformanceTrackSchema).max(128), cues: z.array(linePerformanceCueSchema).max(1024),
}).superRefine((sheet, context) => {
  const tracks = new Set<string>(), cues = new Set<string>();
  sheet.tracks.forEach((track, index) => {
    if (tracks.has(track.id)) context.addIssue({ code: 'custom', path: ['tracks', index, 'id'], message: '本句演出的轨道标识不能重复。' });
    tracks.add(track.id);
  });
  sheet.cues.forEach((cue, index) => {
    if (!tracks.has(cue.trackId)) context.addIssue({ code: 'custom', path: ['cues', index, 'trackId'], message: '此触发点的轨道不存在。' });
    if (cues.has(cue.id)) context.addIssue({ code: 'custom', path: ['cues', index, 'id'], message: '本句演出的触发点标识不能重复。' });
    cues.add(cue.id);
  });
});
export type LinePerformance = z.infer<typeof linePerformanceSchema>;
export const actorMotionCompositionSchema = z.object({ ownerTrackId: id, sheet: linePerformanceSchema, timingBasis: z.number().finite().positive().optional() }).superRefine(({ ownerTrackId, sheet }, context) => {
  const tracks = new Map(sheet.tracks.map(track => [track.id, track]));
  if (tracks.get(ownerTrackId)?.kind !== 'actor') context.addIssue({ code: 'custom', path: ['ownerTrackId'], message: '角色动画必须保留调用者角色轨道。' });
  for (const [index, track] of sheet.tracks.entries()) if (!['actor', 'image', 'sound'].includes(track.kind) || track.kind === 'actor' && track.id !== ownerTrackId && !track.characterId) context.addIssue({ code: 'custom', path: ['sheet', 'tracks', index], message: '角色动画只支持明确的角色、图像／视频及音效轨道。' });
  for (const [index, cue] of sheet.cues.entries()) {
    const track = tracks.get(cue.trackId), action = cue.action;
    const valid = track?.kind === 'actor' ? action.kind === 'playActorMotion' || action.kind === 'animate' && !action.repeat || track.id !== ownerTrackId && (action.kind === 'show' || action.kind === 'hide')
      : track?.kind === 'image' ? action.kind === 'visual' && (action.content === 'image' || action.content === 'video') || action.kind === 'hideVisual'
        : track?.kind === 'sound' && (action.kind === 'sound' || action.kind === 'audioClip' && action.bus === 'sound');
    if (!valid) context.addIssue({ code: 'custom', path: ['sheet', 'cues', index], message: '此指令不能在角色动画的当前轨道上执行。' });
    if (track?.kind === 'actor' && track.id !== ownerTrackId && 'characterId' in action && (track.characterId !== action.characterId || track.instanceId !== ('instanceId' in action ? action.instanceId : undefined))) context.addIssue({ code: 'custom', path: ['sheet', 'cues', index], message: '角色动画片段必须指向轨道指定的角色实例。' });
  }
});
export const actorMotionDefinitionSchema = z.object({ id, name: z.string().trim().min(1).max(80), phase: z.enum(['enter', 'exit', 'any']), duration: z.number().finite().nonnegative(), amount: z.number().finite(), curves: actorMotionCurvesSchema, composition: actorMotionCompositionSchema.optional() });
export type ActorMotionDefinition = z.infer<typeof actorMotionDefinitionSchema>;
export const actionSchema = z.discriminatedUnion('kind', [...lineCueActionSchema.options, linePerformanceSchema])
  .refine(action => !('afterBlueprintInputs' in action && action.afterBlueprintInputs) || !!action.afterBlueprintId, { path: ['afterBlueprintInputs'], message: '请先为对象事件绑定蓝图，再设置本次参数。' });
export type StageAction = z.infer<typeof actionSchema>;
export const effectDefinitionSchema = z.object({ id, name: z.string().min(1).max(120), commands: z.array(z.string().max(500)).max(64).default([]), actions: z.array(actionSchema).max(64).optional() });
export type EffectDefinition = z.infer<typeof effectDefinitionSchema>;
export const performancePlaybackSchema = z.object({
  clickSkip: z.boolean().optional(),
  onComplete: z.enum(['next', 'title']).optional(),
  transition: z.object({
    mode: z.enum(['none', 'dissolve', 'color']),
    outDuration: z.number().finite().nonnegative().default(.5),
    hold: z.number().finite().nonnegative().default(0),
    inDuration: z.number().finite().nonnegative().default(.5),
    color: color.default('#000000'),
  }).optional(),
});
export type PerformancePlayback = z.infer<typeof performancePlaybackSchema>;
export const textEntranceEffects = ['none', 'fade', 'zoom', 'slam', 'flip', 'drop', 'rise'] as const;
export const textLoopEffects = ['none', 'shake', 'wave', 'pulse'] as const;
export const textEasings = ['linear', 'easeOut', 'easeIn', 'easeInOut', 'back', 'bounce', 'elastic', 'step'] as const;
export const textOrders = ['forward', 'reverse', 'center', 'edges', 'random'] as const;
/** Adjustments to a named entrance or exit: the state a character moves from or to, how it moves, and in what order. */
export const textAnimationSchema = z.object({
  x: z.number().finite().optional(), y: z.number().finite().optional(), scale: z.number().finite().optional(), flip: z.boolean().optional(), rotation: z.number().finite().optional(),
  opacity: z.number().min(0).max(1).optional(), easing: z.enum(textEasings).optional(), order: z.enum(textOrders).optional(),
});
export type TextAnimation = z.infer<typeof textAnimationSchema>;
/** How dialogue text looks and reveals. Every field is optional: an empty field
 * inherits from the speaker's settings, then from the dialogue theme. Sizes are
 * relative to the dialogue font so a look works with any theme or resolution. */
export const textPresentationStyleSchema = z.object({
  fontAssetId: id.optional(), sizeScale: z.number().finite().positive().optional(), color: color.optional(),
  bold: z.boolean().optional(), italic: z.boolean().optional(), align: z.enum(['left', 'center', 'right']).optional(),
  textEffects: textEffectsSchema.optional(),
  // Reveal speed: the player's preference, a whole-line duration in seconds, characters per second, or all at once.
  speed: z.enum(['player', 'duration', 'cps', 'instant']).optional(), duration: z.number().finite().positive().optional(), cps: z.number().finite().positive().optional(),
  // Screen placement hides the dialogue window; x and y place the text centre as screen fractions.
  placement: z.enum(['dialogue', 'screen']).optional(), x: z.number().finite().optional(), y: z.number().finite().optional(), width: z.number().finite().positive().optional(),
  entrance: z.enum(textEntranceEffects).optional(), entranceTime: z.number().finite().nonnegative().optional(), entranceAnimation: textAnimationSchema.optional(),
  loop: z.enum(textLoopEffects).optional(), loopStrength: z.number().finite().nonnegative().optional(), loopSpeed: z.number().finite().positive().optional(),
  // Plays after the player advances: exitTotal seconds in all, exitTime for each character.
  exit: z.enum(textEntranceEffects).optional(), exitTotal: z.number().finite().positive().optional(), exitTime: z.number().finite().nonnegative().optional(), exitAnimation: textAnimationSchema.optional(),
  // A sound while the words reveal: every N sounding characters, at a share of the sound volume; zero silences one line.
  typeSoundId: id.optional(), typeSoundEvery: z.number().int().positive().optional(), typeSoundVolume: z.number().min(0).max(1).optional(),
});
export type TextPresentationStyle = z.infer<typeof textPresentationStyleSchema>;
export const textPresentationSchema = textPresentationStyleSchema.extend({ presetId: id.optional() });
export type TextPresentation = z.infer<typeof textPresentationSchema>;
export const textMotionSchema = textPresentationStyleSchema.pick({ speed: true, duration: true, cps: true, entrance: true, entranceTime: true, entranceAnimation: true, loop: true, loopStrength: true, loopSpeed: true, exit: true, exitTotal: true, exitTime: true, exitAnimation: true });
export type TextMotion = z.infer<typeof textMotionSchema>;
export const textPresetSchema = z.object({ id, name: z.string().trim().min(1).max(80), style: textPresentationStyleSchema });
export type TextPreset = z.infer<typeof textPresetSchema>;
/** A part of one line's words with its own look. Speed multiplies the line's reveal speed. */
export const textSpanStyleSchema = z.object({
  color: color.optional(), sizeScale: z.number().finite().positive().optional(), bold: z.literal(true).optional(), italic: z.literal(true).optional(), fontAssetId: id.optional(),
  speed: z.number().finite().positive().optional(),
  // Unset follows the whole line; 'none' turns the line's effect off for these words.
  entrance: z.enum(textEntranceEffects).optional(), entranceTime: z.number().finite().nonnegative().optional(),
  loop: z.enum(textLoopEffects).optional(), loopStrength: z.number().finite().nonnegative().optional(), loopSpeed: z.number().finite().positive().optional(),
});
export type TextSpanStyle = z.infer<typeof textSpanStyleSchema>;
// Offsets count characters (code points) of the line's text, line breaks included.
export const textSpanSchema = z.object({ start: z.number().int().nonnegative(), end: z.number().int().positive(), style: textSpanStyleSchema }).refine(span => span.end > span.start, '文字范围不能为空');
export type TextSpan = z.infer<typeof textSpanSchema>;
/** A wait before the character at `at`, during the line's reveal. */
export const textPauseSchema = z.object({ at: z.number().int().nonnegative(), seconds: z.number().finite().positive() });
export type TextPause = z.infer<typeof textPauseSchema>;
export const lineSchema = z.object({ id, speakerId: id.optional(), text: z.string(), silent: z.boolean().optional(), voiceId: id.optional(), actions: z.array(actionSchema).default([]), playback: performancePlaybackSchema.optional(), textPresentation: textPresentationSchema.optional(), textSpans: z.array(textSpanSchema).max(512).optional(), textPauses: z.array(textPauseSchema).max(512).optional() });
export type StoryLine = z.infer<typeof lineSchema>;

const flowchartSchema = z.object({ visible: z.boolean().optional(), name: z.string().max(120).optional(), styleId: id.optional() });
export const storyCallScopeSchema = z.object({ kind: z.enum(['passage', 'scene', 'chapter']), id }).strict();
export const storyTextBlockSchema = z.object({ kind: z.enum(['if', 'switch']), syntax: z.enum(['chinese', 'code']), endId: id, branches: z.array(z.object({ entryId: id, tailId: id, conditionId: id.optional() }).strict()).min(1).max(128) }).strict();
const base = { headingParameters: headingParametersSchema.optional(), flowchart: flowchartSchema.optional(), transitions: flowTransitionsSchema.optional(), id, name: z.string(), sceneId: id, x: z.number().finite(), y: z.number().finite(), textHeading: z.boolean().optional(), storyOwnerId: id.optional() };
const next = id.optional();
export const hotspotSchema = z.object({
  id, name: z.string(), x: z.number().finite(), y: z.number().finite(),
  width: z.number().nonnegative(), height: z.number().nonnegative(),
  objectTarget: interactionObjectTargetSchema.optional(), characterId: id.optional(), condition: conditionSchema.optional(), target: next,
});
export type InteractionHotspot = z.infer<typeof hotspotSchema>;
export const externalScriptSchema = z.object({

  assetId: id,
  entry: id,
  args: z.record(id, value).default({}),
});
export type ExternalScript = z.infer<typeof externalScriptSchema>;
export const minigameDefinitionSchema = z.object({
  id, name: z.string().min(1).max(120),
  mode: z.enum(['blueprint', 'script']),
  blueprintId: id.optional(),
  script: externalScriptSchema.optional(),
  /** The authored UI page used as the interaction surface. */
  uiPageId: id,
  stageObjects: stageObjectMountsSchema.optional(),
}).superRefine((definition, context) => {
  if (definition.mode === 'blueprint' && !definition.blueprintId) context.addIssue({ code: 'custom', path: ['blueprintId'], message: '蓝图小游戏必须绑定蓝图。' });
  if (definition.mode === 'script' && !definition.script) context.addIssue({ code: 'custom', path: ['script'], message: '脚本小游戏必须填写脚本入口。' });
});
export type MinigameDefinition = z.infer<typeof minigameDefinitionSchema>;

export const explorationExitLimit = 32;
export const nodeSchema = z.discriminatedUnion('kind', [
  z.object({ ...base, kind: z.literal('start'), next }),
  z.object({ ...base, kind: z.literal('passage'), lines: z.array(lineSchema), next }),
  z.object({ ...base, kind: z.literal('exploration'), exits: z.array(z.strictObject({ id, name: z.string().max(120), objectId: id, target: next })).max(explorationExitLimit) }),
  z.object({ ...base, kind: z.literal('choice'), prompt: z.string(), choices: z.array(z.object({ id, text: z.string(), target: next, condition: conditionSchema.optional() })) }),
  z.object({ ...base, kind: z.literal('condition'), condition: conditionSchema, yes: next, no: next, textBlock: storyTextBlockSchema.optional() }),
  z.object({ ...base, kind: z.literal('set'), variableId: id, operation: z.enum(['set', 'add']), value, when: conditionSchema.optional(), next }),
  z.object({ ...base, kind: z.literal('jump'), target: next, sceneTransition: sceneTransitionSchema.optional() }),
  z.object({ ...base, kind: z.literal('call'), target: next, next, callScope: storyCallScopeSchema.optional() }),
  z.object({ ...base, kind: z.literal('return') }),
  z.object({ ...base, kind: z.literal('end') }),
  z.object({ ...base, kind: z.literal('chapterTitle'), title: z.string(), subtitle: z.string().default(''), duration: z.number().nonnegative().default(2.5),
    effect: z.enum(['none', 'fade', 'ink']).optional(), backgroundId: id.optional(), titleImageId: id.optional(), soundId: id.optional(), playback: performancePlaybackSchema.optional(), next }),
  z.object({ ...base, kind: z.literal('interaction'), prompt: z.string(), showHints: z.boolean().default(true), hotspots: z.array(hotspotSchema).min(1).max(64), timeoutSeconds: z.number().nonnegative().default(0), timeout: next, cancel: next }),
  z.object({ ...base, kind: z.literal('minigame'), template: z.enum(['password', 'timedClicks', 'custom', 'preset']), title: z.string(), prompt: z.string(), password: z.string().max(128).default('1234'), caseSensitive: z.boolean().default(false), attempts: z.number().int().min(1).default(3), targetClicks: z.number().int().min(1).default(5), timeLimit: z.number().int().min(1).default(10), minigameId: id.optional(), presetId: id.optional(), presetInputs: gamePresetInputSchema.optional(), presetOutputs: gamePresetOutputSchema.optional(), success: next, failure: next, cancel: next }),
]);
export type StoryNode = z.infer<typeof nodeSchema>;
export type NodeKind = StoryNode['kind'];
export type PassageNode = Extract<StoryNode, { kind: 'passage' }>;
export type ExplorationNode = Extract<StoryNode, { kind: 'exploration' }>;

export const sceneSchema = z.object({
  id, name: z.string(), chapterId: id, flowchart: flowchartSchema.optional(), headingParameters: headingParametersSchema.optional(),
  // A scene can inherit a reusable scene blueprint and override named parameters.
  baseSceneId: id.optional(),
  blueprintId: id.optional(),
  parameters: z.record(z.string(), value).optional(),
  entryActions: z.array(actionSchema).max(64).optional(),
  objects: sceneObjectsSchema.optional(),
  movement: sceneMovementSchema.optional(),
});
export type Scene = z.infer<typeof sceneSchema>;

/** Resolve a scene instance chain without mutating authored scene data. */
export function effectiveScene(project: Project, sceneId: string, seen = new Set<string>()): Scene | undefined {
  const scene = project.scenes.find(item => item.id === sceneId);
  if (!scene || seen.has(scene.id) || !scene.baseSceneId) return scene;
  const base = effectiveScene(project, scene.baseSceneId, new Set(seen).add(scene.id));
  if (!base) return scene;
  const { objects: _baseObjects, ...inherited } = base;
  return {
    ...inherited,
    ...scene,
    blueprintId: scene.blueprintId ?? base.blueprintId,
    parameters: { ...(base.parameters ?? {}), ...(scene.parameters ?? {}) },
    entryActions: scene.entryActions ?? base.entryActions,
  };
}

export const spineAssetSchema = z.object({
  version: z.string(), atlasPath: z.string(),
  pages: z.array(z.object({ name: z.string(), path: z.string(), width: z.number().positive(), height: z.number().positive(), sourcePremultipliedAlpha: z.boolean().optional() })).min(1).max(64),
  animations: z.array(z.object({ name: z.string(), duration: z.number().min(0) })).max(2048),
  skins: z.array(z.string()).max(2048),
  bounds: z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().positive(), height: z.number().positive() }),
});
export const assetCategorySchema = z.enum(['scene', 'portrait', 'ui', 'bgm', 'voice', 'sound', 'video', 'font', 'spine', 'script', 'other']);
export type AssetCategory = z.infer<typeof assetCategorySchema>;
const emissionMeshSchema = z.object({ vertices: z.array(z.tuple([z.number().finite(), z.number().finite()])).min(3).max(100000), triangles: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative(), z.number().int().nonnegative()])).min(1).max(100000) }).refine(mesh => mesh.triangles.every(triangle => triangle.every(index => index < mesh.vertices.length)), '网格索引超出顶点范围');
export const assetSchema = z.object({ emissionMesh: emissionMeshSchema.optional(), id, name: z.string(), kind: z.enum(['image', 'audio', 'font', 'video', 'spine', 'script']), path: z.string(), category: assetCategorySchema.optional(), sourcePath: z.string().optional(), externalPath: z.string().optional(), externalFiles: z.record(z.string(), z.string()).optional(), width: z.number().optional(), height: z.number().optional(), visibleBounds: z.object({ x: z.number().nonnegative(), y: z.number().nonnegative(), width: z.number().positive(), height: z.number().positive() }).optional(), spine: spineAssetSchema.optional() });
export type Asset = z.infer<typeof assetSchema>;
/** Every file needed to save-as, serve, and export a grouped asset. */
export function assetFiles(asset: Asset): string[] {
  return [...new Set([asset.path, ...(asset.spine ? [asset.spine.atlasPath, ...asset.spine.pages.map(page => page.path)] : [])])];
}
export const characterFeatureSchema = z.object({ id, name: z.string(), actions: z.array(actionSchema).max(64).optional() });
export const characterDisplayPresetSchema = z.object({
  id, name: z.string().trim().min(1).max(80),
  x: z.number().finite(), y: z.number().finite(), scale: z.number().finite().positive(),
  useDefaultFraming: z.boolean().default(true),
});
export type CharacterDisplayPreset = z.infer<typeof characterDisplayPresetSchema>;
export const characterFramingPresetSchema = z.object({ id, name: z.string().trim().min(1).max(80), top: z.number().finite(), bottom: z.number().finite() }).refine(value => value.bottom > value.top, '立绘底部须低于顶部。');
export type CharacterFramingPreset = z.infer<typeof characterFramingPresetSchema>;
export const characterNonSpeakerAppearanceSchema = z.object({
  mode: z.enum(['none', 'expression', 'color']).default('none'),
  expressionId: id.optional(), tint: uiColor.optional(), opacity: z.number().min(0).max(1).optional(),
}).superRefine((appearance, context) => {
  if (appearance.mode === 'expression' && !appearance.expressionId) context.addIssue({ code: 'custom', path: ['expressionId'], message: '非发言表情模式需要选择表情。' });
  if (appearance.mode !== 'expression' && appearance.expressionId !== undefined) context.addIssue({ code: 'custom', path: ['expressionId'], message: '只有切换表情模式可以指定表情。' });
  if (appearance.mode !== 'color' && (appearance.tint !== undefined || appearance.opacity !== undefined)) context.addIssue({ code: 'custom', path: ['mode'], message: '只有变色模式可以指定乘色和透明度。' });
});
export type CharacterNonSpeakerAppearance = z.infer<typeof characterNonSpeakerAppearanceSchema>;
export const characterSchema = z.object({
  id, name: z.string(), color, expressions: z.array(z.object({ id, name: z.string(), assetId: id })),
  // Characters may inherit expressions and reusable blueprint features.
  baseCharacterId: id.optional(),
  defaultExpressionId: id.optional(),
  actorTransitions: actorTransitionsSchema.optional(),
  actorMotions: z.array(actorMotionDefinitionSchema).max(64).optional(),
  defaultActorMotions: z.object({ enter: actorMotionSelection, exit: actorMotionSelection }).optional(),
  portraitFraming: z.object({ x: z.number().finite().default(0.5), top: z.number().min(-1).max(0.9).default(0.16), visibleFraction: z.number().min(0.1).max(1).default(0.64) }).optional(),
  displayPresets: z.array(characterDisplayPresetSchema).max(64).optional(),
  defaultDisplayPresetId: id.optional(),
  nonSpeakerAppearance: characterNonSpeakerAppearanceSchema.optional(),
  framingPresets: z.array(characterFramingPresetSchema).max(64).optional(),
  defaultFramingId: id.optional(),
  blueprintId: id.optional(),
  // Disable an old automatic blueprint call without erasing its local/inherited binding.
  blueprintDisabled: z.literal(true).optional(),
  features: z.array(characterFeatureSchema).max(64).optional(),
  textPresentation: textPresentationSchema.optional(),
});
export type Character = z.infer<typeof characterSchema>;
export const parameterDefaultsSchema = z.object({ persistent: z.boolean(), resetWithSettings: z.boolean() });
export type ParameterDefaults = z.infer<typeof parameterDefaultsSchema>;
export const parameterSetSchema = z.object({ id, name: z.string().min(1).max(120), description: z.string().max(1000).optional(),
  // Legacy kind is retained only to resolve defaults in existing projects.
  kind: z.enum(['story', 'settings']), defaults: parameterDefaultsSchema.optional(),
});
export type ParameterSet = z.infer<typeof parameterSetSchema>;
/** Asset parameters hold an asset id (or '' for none) of one media kind. */
export const parameterAssetKinds = ['image', 'audio', 'video'] as const;
export type ParameterAssetKind = typeof parameterAssetKinds[number];
/** How a number reads to authors and players: plain with an optional unit, or a 0–1 ratio shown as a percentage. */
export const numberDisplayShape = { display: z.enum(['number', 'percent']).optional(), unit: z.string().max(12).optional() };
/**
 * What the running game itself knows and offers to pages and blueprints. A
 * parameter with a `source` reads one of these and is never stored or written;
 * its `initial` is only the sample shown while designing. See game-data.ts.
 */
/** Lists the game keeps; a panel can show itself once for each of their records. */
export { gameListKeys, gameDataKeys, type GameListKey, type GameDataKey } from './game-data-keys';
import { gameListKeys, gameDataKeys, type GameListKey, type GameDataKey } from './game-data-keys';
export const variableSchema = z.object({ id, name: z.string(), type: z.enum(['number', 'boolean', 'string', 'asset']), assetKind: z.enum(parameterAssetKinds).optional(), initial: value, persistent: z.boolean().default(false), parameterSetId: id.optional(),
  source: z.enum(gameDataKeys).optional(),
  // Absence preserves the old group's reset rule without rewriting on load.
  resetWithSettings: z.boolean().optional(),
  setting: z.object({ visible: z.boolean().optional(), min: z.number().finite().optional(), max: z.number().finite().optional(), step: z.number().positive().optional(), options: z.array(z.string().max(200)).max(64).optional(), ...numberDisplayShape }).optional(),
});
export type Variable = z.infer<typeof variableSchema>;
/** The runtime value type: asset parameters store asset ids as text. */
export function variableValueType(variable: Pick<Variable, 'type'>): 'number' | 'boolean' | 'string' {
  return variable.type === 'asset' ? 'string' : variable.type;
}
export function variableAssetKind(variable: Pick<Variable, 'type' | 'assetKind'>): ParameterAssetKind | undefined {
  return variable.type === 'asset' ? variable.assetKind ?? 'image' : undefined;
}

/** Author-defined scalar state; scope is supplied by its graph or page owner. */
export const blueprintVariableSchema = z.object({
  id, name: z.string().trim().min(1).max(120), description: z.string().max(2000).optional(),
  type: z.enum(['number', 'boolean', 'string']), initial: value,
}).superRefine((variable, context) => {
  if (typeof variable.initial !== variable.type) context.addIssue({ code: 'custom', path: ['initial'], message: '初始值与变量类型不匹配。' });
});
export type BlueprintVariable = z.infer<typeof blueprintVariableSchema>;

// UE-style authoring graphs are kept separate from the story-flow graph. They
// describe typed execution/data pins and can be used as reusable functions,
// macros, effects, scene entry logic, or UI interactions.
export const blueprintPinSchema = z.object({
  description: z.string().max(2000).optional(),
  // Node-local pins also use property names (assetId, characterId). A call
  // signature adds a four-character prefix to a project interface id.
  id: z.string().regex(/^[a-z][a-zA-Z0-9_]{0,67}$/),
  name: z.string().min(1).max(120),
  direction: z.enum(['input', 'output']),
  dataType: z.enum(blueprintPinTypes),
  required: z.boolean().default(false),
  defaultValue: blueprintValueSchema.optional(),
});
export type BlueprintPin = z.infer<typeof blueprintPinSchema>;
export const blueprintNodeSchema = z.object({
  id,
  type: z.enum(['getUiObject', 'getUiObjectComponent', 'event', 'eventClick', 'eventButton', 'eventValueChanged', 'eventTextCommitted', 'eventImage', 'eventVideo', 'eventSpine', 'eventKey', 'eventTimer', 'eventPage', 'getPageInput', 'getPageOutput', 'setPageOutput', 'preventPageClose', 'showUiPage', 'closeUiPage', 'uiComponentRoute', 'makeUiTransform', 'getComponentState', 'setComponentState', 'getComponentEventValue', 'sendComponentMessage', 'eventComponentMessage', 'getComponentVariable', 'setComponentVariable', 'random', 'formatText', 'sequence', 'branch', 'doOnce', 'gate', 'throttle', 'debounce', 'startTask', 'cancelTask', 'waitTask', 'taskStatus', 'compare', 'select', 'selectByKey', 'switchValue', 'not', 'and', 'or', 'xor', ...BLUEPRINT_NUMERIC_TYPES, 'setVariable', 'getVariable', 'getInput', 'literal', 'math', 'delay', 'forLoop', 'callFunction', 'callMacro', 'sceneAction', 'switchScene', 'playStory',
    ...dataTableNodeTypes, 'getGameData', 'startGame', ...stageNodeTypes.background, 'showCharacter', 'startDialogue', 'showChapter', 'camera', 'shake', 'savedAction', 'hideCharacter', 'getStageObject', 'getCurrentStageObject', 'getStageObjectProperty', 'setStageObjectProperty', 'animateStageObject', 'hideStageObject', ...stageNodeTypes.playback, ...stageNodeTypes.controls, ...audioSourceNodeTypes, 'uiAction', 'editUiControlOptions', 'getUiControlOption', 'focusUiComponent', 'setUiControlRange', 'resetUiControlRange', 'setUiProperty', 'getUiProperty', 'getUiDefault', 'resetUiProperty', 'animateUiProperty', 'stopUiAnimation', 'playUiAnimation', 'playUiAnimationPreset', 'stopUiAnimationPlayback', 'resetUiComponent', 'playUiVideo', 'pauseUiVideo', 'stopUiVideo', 'playSpine', 'pauseSpine', 'setSpineSpeed', 'setPlayerPreference', 'getPlayerPreference', 'setMinigameValue', 'getMinigameValue', 'finishMinigame', 'confirmMessage', ...uiInteractionNodeTypes, 'effect', 'setOutput', 'return', 'comment']),
  name: z.string().min(1).max(120),
  x: z.number().finite(),
  y: z.number().finite(),
  pins: z.array(blueprintPinSchema).max(4096).default([]),
  properties: z.record(z.string(), blueprintValueSchema).default({}),
  pageOpening: uiPageOpeningSchema.optional(),
  collapsed: z.boolean().default(false),
});
export type BlueprintNode = z.infer<typeof blueprintNodeSchema>;
export const blueprintLinkSchema = z.object({
  id,
  fromNodeId: id,
  fromPinId: blueprintPinSchema.shape.id,
  toNodeId: id,
  toPinId: blueprintPinSchema.shape.id,
});
export type BlueprintLink = z.infer<typeof blueprintLinkSchema>;
export const blueprintGraphSchema = z.object({
  native: nativeBlueprintSchema.optional(),
  script: behaviorScriptSchema.optional(),
  componentDefinition: uiBehaviorDefinitionSchema.optional(),
  actionModule: uiActionModuleSchema.optional(),
  localVariables: z.array(blueprintVariableSchema).max(128).optional(),
  description: z.string().max(4000).optional(),
  id,
  name: z.string().min(1).max(120),
  callName: z.string().min(1).max(120).optional(),
  performanceKind: z.enum(['dialogue', 'standalone']).optional(),
  playback: performancePlaybackSchema.optional(),
  timelineComponent: z.boolean().optional(),
  visualComposition: z.boolean().optional(),
  compositionContainer: z.boolean().optional(),
  chapterVariant: z.enum(['text', 'image']).optional(),
  chapterPresetRevision: z.number().int().min(1).optional(),
  uiPageId: z.union([id, z.string().regex(/^ui:[a-zA-Z]+$/)]).optional(),
  uiInstanceId: id.optional(),
  requiredCapabilities: z.array(z.enum(['page', 'stage', 'dialogue', 'minigame'])).max(4).optional(),
  kind: z.enum(['function', 'macro', 'effect', 'scene', 'character', 'ui', 'minigame']),
  nodes: z.array(blueprintNodeSchema).max(512).default([]),
  links: z.array(blueprintLinkSchema).max(2048).default([]),
  exposedInputs: z.array(blueprintPinSchema.extend({ id })).max(maxBlueprintInputs).default([]),
  exposedOutputs: z.array(blueprintPinSchema.extend({ id })).max(maxBlueprintOutputs).default([]),
  timeline: z.object({ tracks: z.array(z.object({ id, name: z.string().min(1).max(120) })).max(64), clips: z.array(z.object({ nodeId: id, trackId: id })).max(256), tailNodeId: id.optional() }).optional(),
}).superRefine((graph, context) => {
  if (!graph.actionModule) return;
  const { eventId, passOutputId } = graph.actionModule;
  if (graph.componentDefinition?.version !== 2 || graph.native || graph.script && graph.script.version !== 2) context.addIssue({ code: 'custom', path: ['actionModule'], message: '按钮动作模块需要由第二版组件蓝图或受限脚本实现。' });
  if (eventId && !(graph.componentDefinition?.version === 2 && graph.componentDefinition.events?.some(event => event.id === eventId))) context.addIssue({ code: 'custom', path: ['actionModule', 'eventId'], message: '动作模块入口不在本组件的事件契约中。' });
  if (passOutputId && !graph.exposedOutputs.some(port => port.id === passOutputId && port.dataType === 'boolean')) context.addIssue({ code: 'custom', path: ['actionModule', 'passOutputId'], message: '动作模块放行结果必须是本组件声明的开关输出。' });
});
export type BlueprintGraph = z.infer<typeof blueprintGraphSchema>;

export const uiPageSchema = z.enum(['main', 'say', 'choice', 'save', 'preferences', 'voiceSettings', 'pause', 'history', 'gallery', 'musicRoom', 'voiceCollection', 'chapterSelect', 'chapterTitle', 'messageBox', 'staff', 'keyboard', 'custom', 'flowchart', 'gameOver']);
export const uiComponentLimit = 4096;
export const uiSkinSchema = z.object({
  idle: id.optional(), hover: id.optional(), pressed: id.optional(), selected: id.optional(), disabled: id.optional(),
  fit: z.enum(['stretch', 'contain', 'cover', 'nineSlice']).optional(),
  borders: z.object({ left: z.number().nonnegative(), top: z.number().nonnegative(), right: z.number().nonnegative(), bottom: z.number().nonnegative() }).optional(),
  hideText: z.boolean().optional(),
  brightness: z.object({ idle: z.number().min(0).max(1).optional(), hover: z.number().min(0).max(1).optional(), pressed: z.number().min(0).max(1).optional(), selected: z.number().min(0).max(1).optional(), disabled: z.number().min(0).max(1).optional() }).optional(),
});
export type UiSkin = z.infer<typeof uiSkinSchema>;
export type UiButtonState = 'idle' | 'hover' | 'pressed' | 'selected' | 'disabled';
export const uiPageAppearanceSchema = z.object({
  accent: color.optional(), textColor: color.optional(),
  fontSize: z.number().int().positive().optional(),
  fontAssetId: z.union([id, z.literal('')]).optional(),
  hoverSoundId: z.union([id, z.literal('')]).optional(),
  clickSoundId: z.union([id, z.literal('')]).optional(),
});
export type UiPageAppearance = z.infer<typeof uiPageAppearanceSchema>;
export const stageViewportSchema = z.strictObject({
  objectId: id.optional(),
  x: z.number().finite(), y: z.number().finite(),
  width: z.number().finite().positive(), height: z.number().finite().positive(),
  fit: z.enum(['contain', 'cover']),
});
export type StageViewport = z.infer<typeof stageViewportSchema>;
export const uiPageSettingsSchema = z.object({
  appearance: uiPageAppearanceSchema.optional(),
  cancellation: uiPageCancellationSchema.optional(),
  dialogMotion: dialogMotionSchema.optional(),
  layout: z.enum(['native', 'custom']).optional(),
  backgroundId: id.optional(), background: color.optional(),
  backgroundOpacity: z.number().min(0).max(1).optional(),
  showQuickMenu: z.boolean().optional(),
  stageViewport: stageViewportSchema.nullable().optional(),
});
export type UiPageSettings = z.infer<typeof uiPageSettingsSchema>;
export const uiPagesSchema = z.partialRecord(uiPageSchema, uiPageSettingsSchema).superRefine((pages, context) => {
  for (const [slot, settings] of Object.entries(pages)) if (slot !== 'say' && settings?.stageViewport !== undefined) {
    context.addIssue({ code: 'custom', path: [slot, 'stageViewport'], message: '请在对话页设置整部作品的演出区域。' });
  }
});
export const uiRelativeRectSchema = z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().nonnegative(), height: z.number().nonnegative() });
export const spinePlaybackSchema = z.object({
  animation: z.string().optional(), skin: z.string().optional(),
  autoplay: z.boolean().optional(), loop: z.boolean().optional(), speed: z.number().nonnegative().optional(),
  fit: z.enum(['contain', 'manual']).optional(), scale: z.number().finite().optional(),
  originX: z.number().finite().optional(), originY: z.number().finite().optional(),
  flipX: z.boolean().optional(), flipY: z.boolean().optional(), rotation: z.number().finite().optional(),
});
export type SpinePlayback = z.infer<typeof spinePlaybackSchema>;
export const galleryGroupSchema = z.object({
  id, name: z.string().max(120), thumbnailAssetId: id.optional(), assetIds: z.array(id).max(2048),
  unlockWhen: conditionSchema.optional(),
  variantUnlockWhen: z.record(id, conditionSchema).optional(),
});
export type GalleryGroup = z.infer<typeof galleryGroupSchema>;
export const uiImageEffectsSchema = z.object({
  cropX: z.number().finite().min(0).max(1).optional(), cropY: z.number().finite().min(0).max(1).optional(),
  cropWidth: z.number().finite().min(0).max(1).optional(), cropHeight: z.number().finite().min(0).max(1).optional(),
  flipX: z.boolean().optional(), flipY: z.boolean().optional(), tint: uiColor.optional(),
});
export type UiImageEffects = z.infer<typeof uiImageEffectsSchema>;
/** Optional versioned layout. Missing data is the historical identity layout. */
export const uiLayoutSchema = z.object({
  version: z.number().int().min(1).default(1),
  anchorX: z.number().finite().min(0).max(1).optional(), anchorY: z.number().finite().min(0).max(1).optional(),
  pivotX: z.number().finite().min(0).max(1).optional(), pivotY: z.number().finite().min(0).max(1).optional(),
  rotation: z.number().finite().optional(),
  scaleX: z.number().finite().optional(), scaleY: z.number().finite().optional(),
  flow: z.enum(['absolute', 'horizontal', 'vertical']).optional(), order: z.number().finite().optional(),
  gap: z.number().finite().nonnegative().optional(),
  paddingLeft: z.number().finite().nonnegative().optional(), paddingTop: z.number().finite().nonnegative().optional(),
  paddingRight: z.number().finite().nonnegative().optional(), paddingBottom: z.number().finite().nonnegative().optional(),
  clip: z.boolean().optional(), scroll: z.enum(['none', 'horizontal', 'vertical', 'both']).optional(),
  scrollX: z.number().finite().optional(), scrollY: z.number().finite().optional(),
  recovery: z.string().optional(),
}).passthrough();
export type UiLayout = z.infer<typeof uiLayoutSchema>;
/** The original design value stays on the component when its live value comes from a parameter. */
export const uiPropertyControlSchema = z.object({
  mode: z.enum(['follow', 'sync']), parameterId: id.optional(), preference: z.enum(playerPreferenceKeys).optional(),
  preferenceCharacterId: id.optional(), format: uiTextFormatSchema.optional(),
  stack: uiValueStackSchema.optional(),
}).superRefine((control, context) => {
  if (control.stack) {
    if (control.mode !== 'follow' || control.parameterId !== undefined || control.preference !== undefined || control.preferenceCharacterId !== undefined || control.format !== undefined) context.addIssue({ code: 'custom', path: ['stack'], message: '属性来源堆栈只能单向读取，不能与直连参数、玩家设置或旧文字格式同时存在。' });
    if (uiValueSourceAtoms(control.stack.base).some(atom => atom.kind === 'stepOutput' || atom.kind === 'planInput')) context.addIssue({ code: 'custom', path: ['stack', 'base'], message: '属性没有点击步骤上下文，请改用页面输入或状态。' });
    return;
  }
  if (!!control.parameterId === !!control.preference) context.addIssue({ code: 'custom', message: '属性必须选择一个参数或玩家设置作为来源。' });
  if (control.preference && control.mode !== 'follow') context.addIssue({ code: 'custom', message: '文字显示只能单向读取玩家设置。' });
  if (control.preferenceCharacterId && control.preference !== 'characterVolume') context.addIssue({ code: 'custom', message: '只有角色单独音量需要选择角色。' });
  if (control.format && control.mode !== 'follow') context.addIssue({ code: 'custom', message: '格式化文字只能单向显示，不能写回来源。' });
});
export type UiPropertyControl = z.infer<typeof uiPropertyControlSchema>;
const retiredUiPart = z.never({ error: '旧控件模板已停用，请先转换为对象和组件。' }).optional();
const uiTemplateTextStyle = z.object({ fontSize: z.number().int().positive() }).passthrough();
const uiComponentObjectSchema = z.object({
  pageAudio: z.never({ error: '页面音乐已退役，请手动改用音频播放组件。' }).optional(),
  pageSound: z.never({ error: '页面音效已退役，请在按钮上设置交互音效。' }).optional(),
  id, page: uiPageSchema,
  objectRoot: z.literal(true).optional(),
  objectId: id.optional(),
  region: uiRelativeRectSchema.extend({ mode: z.enum(['owner', 'custom']) }).optional(),
  active: z.boolean().optional(), visible: z.boolean().optional(),
  transformInput: transformInputSchema.optional(),
  confirmBeforeClick: confirmBeforeClickSchema.optional(),
  scriptBehaviors: z.array(uiScriptBehaviorSchema).max(16).optional(),
  parentId: id.optional(),
  template: retiredUiPart, templatePart: retiredUiPart, templateFontSize: retiredUiPart,
  /** Missing entries use the behavior of buttons saved before components were detachable. */
  buttonBehaviors: z.object({ sound: z.boolean().optional(), tooltip: z.boolean().optional(), shortcut: z.boolean().optional(),
    /** Keep a legacy caption fallback independent from later title visibility edits. */
    tooltipFromText: z.boolean().optional(),
  }).passthrough().optional(),
  childLayer: z.enum(['background', 'foreground']).optional(),
  inheritState: z.boolean().optional(),
  /** A panel shown once for every record of a list the game keeps (core/ui-repeat.ts);
   * the panel around it is the area the rows scroll in. */
  repeat: z.object({
    source: z.enum(gameListKeys),
    /** Pixels between two rows. */
    gap: z.number().finite().nonnegative().optional(),
    /** Only the latest records; all of them when absent. */
    limit: z.number().int().positive().optional(),
    pageSize: z.number().int().min(1).max(systemRowPageSizeLimit).optional(),
    scrollbar: z.boolean().optional(),
  }).optional(),
  recordAction: z.literal('activate').optional(),
  tableRepeat: z.strictObject({
    tableId: id, gap: z.number().finite().min(0).max(4096).optional(),
    pageSize: z.number().int().min(1).max(tablePageSizeLimit).optional(), filterFieldId: id.optional(),
  }).optional(),
  tableControl: z.strictObject({ ownerId: id, role: z.enum(['previous', 'next', 'filter', 'range', 'filterLabel', 'empty']) }).optional(),
  tableFieldId: id.optional(),
  recordImage: z.literal('thumbnail').optional(),
  name: z.string().max(120).optional(),
  editor: z.object({ hidden: z.boolean().optional(), locked: z.boolean().optional(), listOrder: z.number().finite().optional() }).optional(),
  kind: z.enum(uiComponentKinds),
  text: z.string().default(''), assetId: id.optional(), posterId: id.optional(), loop: z.boolean().optional(), value: z.number().min(0).max(1).optional(),
  tooltip: z.string().max(200).optional(), shortcut: z.string().max(64).optional(),
  skin: uiSkinSchema.optional(),
  imageMode: z.enum(['image', 'color']).optional(),
  imageEffects: uiImageEffectsSchema.optional(),
  layout: uiLayoutSchema.optional(),
  // String keys deliberately preserve unavailable property IDs for diagnostics and repair.
  propertyControls: z.record(z.string().min(1).max(120), uiPropertyControlSchema).optional(),
  disabled: z.boolean().optional(), visibleWhen: conditionSchema.optional(), enabledWhen: conditionSchema.optional(), selectedWhen: conditionSchema.optional(), saveMode: z.enum(['save', 'load']).optional(),
  spine: spinePlaybackSchema.optional(),
  layer: z.number().finite().optional(),
  list: z.object({
    layout: z.enum(['grid', 'staggered', 'flow']).optional(), staggerX: z.number().nonnegative().optional(),
    columns: z.number().int().min(1).optional(), rows: z.number().int().min(1).optional(),
    gapX: z.number().nonnegative().optional(), gapY: z.number().nonnegative().optional(),
    itemWidth: z.number().positive().optional(), itemHeight: z.number().positive().optional(),
    navigation: z.enum(['top', 'bottom']).optional(),
    thumbnail: uiRelativeRectSchema.optional(), caption: uiRelativeRectSchema.optional(), number: uiRelativeRectSchema.optional(),
    thumbnailFit: z.enum(['contain', 'cover', 'stretch']).optional(), lockedRect: uiRelativeRectSchema.optional(), navigationRect: uiRelativeRectSchema.optional(), pageSkin: uiSkinSchema.optional(),
    thumbnailBrightness: uiSkinSchema.shape.brightness,
    pageTextColor: color.optional(), pageSelectedTextColor: color.optional(),
    captionMode: z.enum(['time', 'story']).optional(),
    fixedAutoSlot: z.boolean().optional(), pageCount: z.number().int().min(1).optional(),
    chapter: uiRelativeRectSchema.optional(), date: uiRelativeRectSchema.optional(), slotAction: uiRelativeRectSchema.optional(),
    slotActionSkin: uiSkinSchema.optional(), slotSaveSkin: uiSkinSchema.optional(), autoSlotSkin: uiSkinSchema.optional(), numberSkin: uiSkinSchema.optional(), numberTextColor: color.optional(),
    summaryFontSize: z.number().int().positive().optional(),
    textStyles: z.partialRecord(z.enum(['chapter', 'caption', 'date', 'number', 'navigation', 'historyName', 'historyText']), z.object({
      fontAssetId: id.optional(), fontSize: z.number().int().positive().optional(), textColor: uiColor.optional(),
      align: z.enum(['left', 'center', 'right']).optional(),
    })).optional(),
    thumbnailFrame: uiRelativeRectSchema.extend({ assetId: id }).optional(),
    emptyAssetId: id.optional(), hoverOverlayId: id.optional(),
    showLabels: z.boolean().optional(), showDelete: z.boolean().optional(),
    lockedAssetId: id.optional(), assetIds: z.array(id).max(2048).optional(),
    galleryGroups: z.array(galleryGroupSchema).max(2048).optional(),
    galleryUnlockWhen: z.record(id, conditionSchema).optional(),
    galleryFit: z.enum(['contain', 'cover', 'stretch']).optional(),
    galleryEndAction: z.enum(['close', 'loop']).optional(), galleryShowControls: z.boolean().optional(),
    galleryPageButtonLimit: z.number().int().min(1).optional(),
    pageButtonWidth: z.number().positive().optional(), pageButtonHeight: z.number().positive().optional(), pageGap: z.number().nonnegative().optional(),
    pageFontSize: z.number().int().positive().optional(), pageFontAssetId: id.optional(), pageBold: z.boolean().optional(),
    lockUnread: z.boolean().optional(), showProgress: z.boolean().optional(), confirmJump: z.boolean().optional(),
    flowLineAssetId: id.optional(), flowVerticalLineAssetId: id.optional(), flowLineWidth: z.number().positive().optional(), flowLineColor: color.optional(), flowEndSkin: uiSkinSchema.optional(), flowChapterSkin: uiSkinSchema.optional(),
    flowCurrentMarker: z.object({ assetId: id, rect: uiRelativeRectSchema }).optional(),
    // Author layout of the branch map; nodes without a saved position keep the automatic one.
    flowDirection: z.enum(['horizontal', 'vertical']).optional(), flowPositions: z.record(z.string(), z.object({ x: z.number().finite(), y: z.number().finite() })).optional(),
    flowContent: playerFlowContentSchema.optional(),
    flowLineStyle: z.enum(['elbow', 'straight', 'curve']).optional(), flowLockedLine: z.enum(['show', 'dim', 'hide']).optional(), flowLockedNode: z.enum(['show', 'hide']).optional(), flowLockedCaption: z.string().max(40).optional(),
    flowViewport: uiRelativeRectSchema.optional(), flowShowControls: z.boolean().optional(), flowShowVerticalScrollbar: z.boolean().optional(),
    // Position is independent from appearance; omitted rect keeps the rail in the automatic layout.
    flowScrollbar: z.object({ rect: uiRelativeRectSchema.optional(), trackId: id.optional(), thumb: uiSkinSchema.optional(), trackHeight: z.number().positive().optional(), thumbHeight: z.number().positive().optional() }).optional(),
    // Absent on older projects: a custom navigationRect meant numeric page buttons.
    flowPaginationStyle: z.enum(['numbers', 'previousNext']).optional(),
    favoritesOnly: z.boolean().optional(),
    voiceOrder: z.enum(['source', 'favorites']).optional(),
    voiceRemoveConfirm: z.boolean().optional(), voiceRemoveMessage: z.string().min(1).max(2000).optional(),
    showVoiceControls: z.boolean().optional(), voiceSingleLine: z.boolean().optional(),
    voiceCaptionMode: z.enum(['speaker', 'text']).optional(), voiceFavoriteRect: uiRelativeRectSchema.optional(),
    historyLayout: z.enum(['stacked', 'columns']).optional(), historyNameWidth: z.number().positive().optional(),
    historyNameFontSize: z.number().positive().optional(), historyRowHeight: z.number().nonnegative().optional(),
    historyPaddingY: z.number().nonnegative().optional(),
    historyBold: z.boolean().optional(), historyLetterSpacing: z.number().optional(),
    historyScrollbar: z.object({ rect: uiRelativeRectSchema, trackId: id.optional(), trackWidth: z.number().positive().optional(), thumb: uiSkinSchema.optional() }).optional(),
    voiceButtonSize: z.number().positive().optional(), voiceReplaySkin: uiSkinSchema.optional(), voiceFavoriteSkin: uiSkinSchema.optional(),
  }).optional(),
  action: z.enum(uiActions).optional(),
  newGame: newGameOptionsSchema.optional(),
  blueprintId: id.optional(),
  binding: z.enum(uiTextBindings).optional(),
  controller: uiControllerSchema.optional(),
  stageDisplay: uiStageDisplaySchema.optional(),
  audioSource: audioSourceSchema.optional(),
  dialogueIndicator: uiDialogueIndicatorSchema.optional(),
  clickMode: z.enum(['append', 'replace']).optional(),
  flowEvent: z.object({ visible: z.boolean().optional(), name: z.string().max(120).optional() }).optional(),
  /** Stable origin of an authored replacement; changing its action must not restore the native button. */
  nativeSlot: z.string().max(120).optional(),
  parameterId: id.optional(),
  /** Image/video components: show the asset held by this image or video parameter. */
  assetParameterId: id.optional(),
  readOnly: z.boolean().optional(),
  input: z.object({ placeholder: z.string().max(2000).optional(), maxLength: z.number().int().nonnegative().optional() }).optional(),
  controlRange: z.object({ min: z.number().finite(), max: z.number().finite(), step: z.number().finite().positive() }).optional(),
  events: z.object({ beforeClick: id.optional(), onClick: id.optional(), onShow: id.optional() }).optional(),
  hoverSoundId: id.nullable().optional(), clickSoundId: id.nullable().optional(),
  preference: z.enum(playerPreferenceKeys).optional(), preferenceValue: value.optional(), preferenceCharacterId: id.optional(),
  slider: z.object({ trackColor: uiColor.optional(), fillColor: uiColor.optional(), thumbColor: uiColor.optional(), trackId: id.optional(), fillId: id.optional(), thumb: uiSkinSchema.optional(), trackHeight: z.number().positive().optional(), thumbWidth: z.number().positive().optional(), thumbHeight: z.number().positive().optional(), showLabel: z.boolean().optional(), showPercentage: z.boolean().optional(), reverse: z.boolean().optional() }).optional(),
  selector: z.object({ options: z.array(z.object({ label: z.string().min(1), value })).min(1).max(64), optionsSource: z.enum(['parameter', 'component']).optional(), popupBackgroundId: id.optional(), arrowId: id.optional(), itemSkin: uiSkinSchema.optional(), itemHeight: z.number().positive().optional(), itemTextColor: uiColor.optional(), itemFontSize: z.number().positive().optional() }).optional(),
  style: z.object({
    fontSize: z.number().int().positive().optional(), fontAssetId: id.optional(), textColor: uiColor.optional(), letterSpacing: z.number().finite().optional(),
    hoverTextColor: uiColor.optional(), selectedTextColor: uiColor.optional(), disabledTextColor: uiColor.optional(),
    background: uiColor.optional(), hoverBackground: uiColor.optional(), pressedBackground: uiColor.optional(), selectedBackground: uiColor.optional(), disabledBackground: uiColor.optional(),
    imageFit: z.enum(['contain', 'cover', 'stretch', 'nineSlice']).optional(),
    borderColor: uiColor.optional(), borderWidth: z.number().nonnegative().optional(), radius: z.number().nonnegative().optional(),
    opacity: z.number().min(0).max(1).optional(),
    playerOpacity: z.boolean().optional(),
    outlineWidth: z.number().nonnegative().optional(), outlineColor: uiColor.optional(), outlineOpacity: z.number().min(0).max(1).optional(),
    shadowX: z.number().optional(), shadowY: z.number().optional(), shadowBlur: z.number().nonnegative().optional(), shadowSpread: z.number().nonnegative().optional(),
    // A flow node's text split by ｜ takes these in order, so one caption can mix fonts and sizes.
    captionParts: z.array(z.object({ fontAssetId: id.optional(), fontSize: z.number().positive().optional(), color: uiColor.optional(), gap: z.number().nonnegative().optional(), letterSpacing: z.number().finite().optional() })).max(8).optional(),
    shadowColor: uiColor.optional(), shadowOpacity: z.number().min(0).max(1).optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
    textBox: z.literal('caption').optional(),
  }).optional(),
  x: z.number().finite(), y: z.number().finite(),
  width: z.number().nonnegative(), height: z.number().nonnegative(),
});
const refineUiComponent = (component: z.infer<typeof uiComponentObjectSchema>, context: z.RefinementCtx) => {
  const clickPlans = component.scriptBehaviors?.filter(behavior => behavior.builtin?.type === uiClickStepsBuiltinType);
  if (clickPlans?.length && (component.kind !== 'button' || clickPlans.length !== 1)) context.addIssue({ code: 'custom', path: ['scriptBehaviors'], message: '一个按钮的点击交互最多挂载一份步骤。' });
  for (const mount of clickPlans ?? []) {
    const builtin = mount.builtin!;
    if (mount.event !== 'click' || builtin.version !== 1 || Object.keys(builtin.fields).length !== 1 || !id.safeParse(builtin.fields.plan).success || builtin.fields.plan === 'constructor' || builtin.fields.plan === 'prototype') context.addIssue({ code: 'custom', path: ['scriptBehaviors', component.scriptBehaviors!.indexOf(mount), 'builtin'], message: '点击步骤必须引用一份有效的步骤资源。' });
  }
  const confirmationProblem = confirmationComponentProblem(component);
  if (confirmationProblem) context.addIssue({ code: 'custom', path: [confirmationProblem.field], message: confirmationProblem.message });
  const controllerProblem = uiControllerOwnerProblem(component);
  if (controllerProblem) context.addIssue({ code: 'custom', path: ['controller'], message: controllerProblem });
  if (component.scriptBehaviors?.some(mount => mount.builtin?.type === 'systemPresenter') && (component.page !== 'custom' || component.kind !== 'panel' || !component.objectRoot || component.objectId || component.repeat)) context.addIssue({ code: 'custom', path: ['scriptBehaviors'], message: '系统呈现只能挂在自定义页面的独立对象上，不能挂在重复行上。' });
  const stageDisplayProblem = uiStageDisplayAttachmentProblem(component);
  if (stageDisplayProblem) context.addIssue({ code: 'custom', path: ['stageDisplay'], message: stageDisplayProblem });
  const pageMediaProblem = uiPageMediaAttachmentProblem(component);
  if (component.audioSource && (component.kind !== 'panel' || !component.objectId || component.objectRoot || component.repeat || component.stageDisplay || component.dialogueIndicator || component.region)) context.addIssue({ code: 'custom', path: ['audioSource'], message: '音频播放需要独立挂在普通对象上，不占用视觉区域。' });
  if (pageMediaProblem) context.addIssue({ code: 'custom', path: ['dialogueIndicator'], message: pageMediaProblem });
  if (component.objectRoot && (component.kind !== 'panel' || component.objectId)) context.addIssue({ code: 'custom', path: ['objectRoot'], message: '空对象必须是独立的布局容器，不能同时作为其他对象的组件。' });
  if (component.region && (!component.objectId || component.objectRoot || component.audioSource || component.dialogueIndicator)) context.addIssue({ code: 'custom', path: ['region'], message: '只有附属于对象且具有区域的组件可设置自定义区域。' });
  if (component.objectId && (component.parentId || component.layout || component.x !== 0 || component.y !== 0 || component.width !== 1 || component.height !== 1)) context.addIssue({ code: 'custom', path: ['objectId'], message: '同一对象上的组件共用对象的布局；需要独立位置时请创建子对象。' });
  const groupIds = new Set<string>();
  for (const [index, group] of (component.list?.galleryGroups ?? []).entries()) {
    if (groupIds.has(group.id)) context.addIssue({ code: 'custom', path: ['list', 'galleryGroups', index, 'id'], message: '图鉴分组 ID 不能重复。' });
    groupIds.add(group.id);
    if (new Set(group.assetIds).size !== group.assetIds.length) context.addIssue({ code: 'custom', path: ['list', 'galleryGroups', index, 'assetIds'], message: '同组分镜不能重复。' });
  }
  for (const problem of uiComponentPageProblems(component)) {
    context.addIssue({ code: 'custom', path: [problem.path], message: problem.message });
  }
  if (component.kind === 'preference' || component.kind === 'preferenceChoice') {
    if (!component.preference && !component.parameterId) {
      if (!component.objectId) context.addIssue({ code: 'custom', path: ['preference'], message: '请选择玩家设置或参数。' });
    } else if (!component.parameterId && component.kind === 'preference' && playerPreferences[component.preference!].type !== 'number') context.addIssue({ code: 'custom', path: ['preference'], message: '滑条只能控制数值设置。' });
    else if (!component.parameterId && component.kind === 'preferenceChoice') for (const [index, option] of (component.selector?.options ?? []).entries()) {
      if (!validPlayerPreference(component.preference!, option.value)) context.addIssue({ code: 'custom', path: ['selector', 'options', index, 'value'], message: '选项值与所选设置不匹配。' });
    }
  }
  if (component.action === 'setPlayerPreference' && (!component.preference || !validPlayerPreference(component.preference, component.preferenceValue))) context.addIssue({ code: 'custom', path: ['preferenceValue'], message: '请选择玩家设置并填写有效的值。' });
  if (component.action === 'blueprint' && !component.blueprintId) context.addIssue({ code: 'custom', path: ['blueprintId'], message: '界面按钮调用的蓝图不存在。' });
};
export const uiComponentSchema = uiComponentObjectSchema.superRefine((component, context) => refineUiComponent(component, context));
export const uiCustomComponentSchema = uiComponentObjectSchema.superRefine((component, context) => refineUiComponent(component, context));
export type UiComponent = z.infer<typeof uiComponentSchema>;
export const flowStyleSchema = z.object({
  id, name: z.string().trim().min(1).max(120),
  skin: uiSkinSchema.optional(), style: uiComponentSchema.shape.style,
});
export type FlowStyle = z.infer<typeof flowStyleSchema>;
/**
 * Creator-added pages use the same component, event and instance-state
 * contracts as built-in page templates. This separate storage key is retained
 * for project compatibility; it is not a separate kind of author logic.
 */
export const customUiPageSchema = z.object({
  id, name: z.string().min(1).max(120),
  opening: uiPageOpeningSchema.optional(),
  cancellation: uiPageCancellationSchema.optional(),
  dialogMotion: dialogMotionSchema.optional(),
  appearance: uiPageAppearanceSchema.optional(),
  components: z.array(uiCustomComponentSchema).max(uiComponentLimit).default([]),
  backgroundId: id.optional(), background: uiColor.optional(), modal: z.boolean().default(true),
  onShowBlueprintId: id.optional(),
});
export type CustomUiPage = z.infer<typeof customUiPageSchema>;
export const uiInstanceSchema = z.object({
  id, name: z.string().min(1).max(120), baseUiId: id.optional(), blueprintId: id.optional(),
  components: z.array(uiComponentSchema).max(uiComponentLimit).default([]),
  hiddenComponentIds: z.array(id).max(uiComponentLimit).optional(),
  parameters: z.record(z.string(), value).optional(),
  pages: uiPagesSchema.optional(),
});
export type UiInstance = z.infer<typeof uiInstanceSchema>;
export const uiAnimationKeySchema = z.object({
  id, time: z.number().nonnegative(), value: z.number(),
  easing: easing.default('linear'),
});
export const uiAnimationTrackSchema = z.object({
  id, componentId: id, property: z.enum(['x', 'y', 'width', 'height', 'opacity', 'value', 'scaleX', 'scaleY', 'layoutRotation']),
  keys: z.array(uiAnimationKeySchema).min(1).max(1024),
});
export const uiAnimationClipSchema = z.object({
  id, name: z.string().trim().min(1).max(120), pageId: z.string().min(1).max(80), uiInstanceId: id.optional(),
  duration: z.number().nonnegative(), tracks: z.array(uiAnimationTrackSchema).max(128),
});
export type UiAnimationKey = z.infer<typeof uiAnimationKeySchema>;
export type UiAnimationTrack = z.infer<typeof uiAnimationTrackSchema>;
export type UiAnimationClip = z.infer<typeof uiAnimationClipSchema>;
export const uiPrefabSchema = z.strictObject({
  version: z.literal(1), id, name: z.string().trim().min(1).max(120), revision: z.number().int().positive(), rootId: id,
  controllerOnly: z.literal(true).optional(),
  components: z.array(uiComponentSchema).min(1).max(uiComponentLimit),
  graphs: z.array(blueprintGraphSchema).max(256), animations: z.array(uiAnimationClipSchema).max(256),
  bindings: z.array(z.strictObject({ id, name: z.string().min(1).max(120), type: z.enum(['boolean', 'number', 'string', 'image', 'audio', 'video']), access: z.enum(['read', 'readWrite']) })).max(256),
  exposed: z.array(z.strictObject({ id, name: z.string().trim().min(1).max(120), componentId: id, path: z.string().min(1).max(200).refine(validUiPrefabFieldPath, '属性路径无效。') })).max(256),
}).superRefine((prefab, context) => {
  const controls = new Set(prefab.components.map(component => component.id));
  if (prefab.controllerOnly) {
    const root = prefab.components[0];
    const allowed = new Set(['id', 'name', 'kind', 'page', 'text', 'objectRoot', 'controller', 'active', 'visible', 'x', 'y', 'width', 'height']);
    if (!root?.objectRoot || !root.controller || root.controller.routes.length || root.text || prefab.components.length !== 1 || prefab.graphs.length || prefab.animations.length || prefab.exposed.length
      || Object.entries(root).some(([key, value]) => value !== undefined && !allowed.has(key))) context.addIssue({ code: 'custom', path: ['controllerOnly'], message: '控制器逻辑预制体只能保存一个无外观的空对象和未接线的槽位，不能包含目标、子对象、外观或附属逻辑。' });
  }
  const internal = uiPrefabInternalIds(prefab);
  if (new Set(internal).size !== internal.length || new Set(prefab.bindings.map(binding => binding.id)).size !== prefab.bindings.length || new Set(prefab.exposed.map(field => field.id)).size !== prefab.exposed.length) context.addIssue({ code: 'custom', message: '预制体的内部标识、变量或公开字段重复。' });
  if (!controls.has(prefab.rootId) || prefab.components.some(component => {
    const ownerId = component.parentId ?? component.objectId;
    return component.id === prefab.rootId ? !!ownerId : !ownerId || !controls.has(ownerId);
  })) context.addIssue({ code: 'custom', path: ['rootId'], message: '预制体必须有唯一根对象，所有组件和子对象必须属于它。' });
  for (const problem of uiHierarchyProblems(prefab.components)) context.addIssue({ code: 'custom', path: ['components'], message: problem.message });
  if (prefab.exposed.some(field => !controls.has(field.componentId) || ['id', 'parentId', 'objectId', 'objectRoot', 'page', 'template', 'templatePart', 'editor', 'controller'].includes(field.path.split('.')[0]) || field.path.split('.').some(part => ['__proto__', 'prototype', 'constructor'].includes(part)))) context.addIssue({ code: 'custom', path: ['exposed'], message: '公开字段必须指向预制体中可编辑的控件属性。' });
  if (prefab.animations.some(animation => animation.tracks.some(track => !controls.has(track.componentId)))) context.addIssue({ code: 'custom', path: ['animations'], message: '预制体动画不能操作外部控件。' });
});
export type UiPrefab = z.infer<typeof uiPrefabSchema>;
export function uiPrefabInternalIds(prefab: { components: UiComponent[]; graphs: BlueprintGraph[]; animations: UiAnimationClip[] }): string[] {
  return [...prefab.components.flatMap(component => [component.id, ...(component.list?.galleryGroups?.map(group => group.id) ?? []), ...(component.scriptBehaviors?.map(behavior => behavior.id) ?? [])]),
    ...prefab.graphs.flatMap(graph => [graph.id, ...graph.nodes.map(node => node.id), ...graph.links.map(link => link.id), ...(graph.localVariables?.map(variable => variable.id) ?? []), ...(graph.timeline?.tracks.map(track => track.id) ?? [])]),
    ...prefab.animations.flatMap(animation => [animation.id, ...animation.tracks.flatMap(track => [track.id, ...track.keys.map(key => key.id)])])];
}
export const uiPrefabInstanceSchema = z.strictObject({
  id, prefabId: id, pageId: z.string().min(1).max(80), uiInstanceId: id.optional(), rootId: id,
  ids: z.record(id, id), bindings: z.record(id, id), baseline: uiPrefabSchema,
}).superRefine((instance, context) => {
  const internal = uiPrefabInternalIds(instance.baseline), targets = Object.values(instance.ids);
  if (instance.prefabId !== instance.baseline.id || instance.rootId !== instance.ids[instance.baseline.rootId] || internal.some(id => !Object.hasOwn(instance.ids, id)) || targets.length !== internal.length || new Set(targets).size !== targets.length) context.addIssue({ code: 'custom', path: ['ids'], message: '预制体实例的内部标识映射不完整或重复，不能安全恢复。' });
  if (instance.baseline.bindings.some(binding => !Object.hasOwn(instance.bindings, binding.id)) || Object.keys(instance.bindings).some(id => !instance.baseline.bindings.some(binding => binding.id === id))) context.addIssue({ code: 'custom', path: ['bindings'], message: '预制体实例的变量绑定不完整或包含失效条目。' });
});
export type UiPrefabInstance = z.infer<typeof uiPrefabInstanceSchema>;
/** One typed contract for every page address, including engine-backed templates. */
export const uiPageParameterSchema = blueprintPinSchema.extend({
  id,
  dataType: z.enum(['boolean', 'number', 'string', 'asset', 'scene', 'character', 'story', 'ui', 'component', 'uiTransform']),
}).refine(parameter => parameter.defaultValue === undefined || (parameter.dataType === 'uiTransform') === (typeof parameter.defaultValue === 'object'), { path: ['defaultValue'], message: '只有界面变换参数可以使用变换字典作为默认值。' });
export type UiPageParameter = z.infer<typeof uiPageParameterSchema>;
export const uiPageInterfaceVersion = 1;
export const uiPageInterfaceSchema = z.object({
  // Unknown versions are retained, diagnosed, and recovered only by explicit author action.
  version: z.number().int().min(1),
  inputs: z.array(uiPageParameterSchema).max(maxBlueprintInputs).default([]),
  outputs: z.array(uiPageParameterSchema).max(maxBlueprintOutputs).default([]),
  dialogActions: uiDialogActionsSchema.optional(),
  callable: uiPageCallableSchema.optional(),
  confirmationAdapter: z.strictObject({ version: z.literal(1), messageInputId: id.optional(), confirmedOutputId: id.optional() }).optional(),
  recovery: z.string().optional(),
});
export type UiPageInterface = z.infer<typeof uiPageInterfaceSchema>;
export const themeSchema = z.object({
  systemPageNames: z.partialRecord(uiPageSchema.exclude(['custom']), z.string().trim().min(1).max(120)).optional(),
  systemPageDefaults: z.partialRecord(uiPageSchema.exclude(['custom']), id).optional(),
  confirmation: uiInteractionConfirmationSchema.optional(),
  clickPlans: uiClickPlanLibrarySchema.optional(),
  prefabs: z.array(uiPrefabSchema).max(256).optional(),
  prefabInstances: z.array(uiPrefabInstanceSchema).max(1024).optional(),
  componentTemplates: z.object({ imageButton: uiTemplateTextStyle.optional(), volumeRow: uiTemplateTextStyle.optional() }).passthrough().optional(),
  pageInterfaces: z.record(z.string().min(1).max(80), uiPageInterfaceSchema).optional(),
  /** Definitions are shared by UI schemes; values belong to a live page instance. */
  pageVariables: z.record(z.string().min(1).max(80), z.array(blueprintVariableSchema).max(128)).optional(),
  flowStyles: z.array(flowStyleSchema).max(128).optional(),
  disabledPages: z.array(uiPageSchema).optional(),
  accent: color, background: color, textColor: color, fontSize: z.number().int().positive(),
  dialogueHeight: z.number().gt(0).max(1), dialogueOpacity: z.number().min(0).max(1),
  menuMusicId: z.never({ error: '标题音乐旧配置已退役，请在标题事件图中播放常驻音源。' }).optional(), menuMusicFade: z.never().optional(),
  hoverSoundId: id.optional(), clickSoundId: id.optional(),
  menuShortcutPage: z.enum(['save', 'load', 'preferences', 'pause']).optional(),
  chapterTransition: z.object({ effect: z.enum(['none', 'fade', 'ink']).optional(), overlayId: id.optional(), maskId: id.optional(), dissolveId: id.optional(), backgroundOffsetX: z.number().min(-1).max(1).optional(), backgroundOffsetY: z.number().min(-1).max(1).optional(), particles: z.boolean().optional(), particleColor: color.optional(), ripple: z.boolean().optional(), rippleStrength: z.number().nonnegative().optional(), rippleSpeed: z.number().min(0).max(1).optional() }).optional(),
  menuBackgroundId: id.optional(), fontAssetId: id.optional(), continueIndicatorId: id.optional(), continueIndicatorWidth: z.number().positive().optional(), pages: uiPagesSchema.optional(), components: z.array(uiComponentSchema).max(uiComponentLimit).default([]),
  instances: z.array(uiInstanceSchema).max(64).optional(), activeInstanceId: id.optional(),
  customPages: z.array(customUiPageSchema).max(64).default([]),
  animations: z.array(uiAnimationClipSchema).max(256).optional(),
  animationPresets: uiAnimationPresetLibrarySchema.optional(),
});
export type UiTheme = z.infer<typeof themeSchema>;

export const projectFeatureIdSchema = z.enum(KNOWN_PROJECT_FEATURES);

export const projectSchema = z.object({
  dataTables: z.array(dataTableSchema).max(256).optional(),
  schemaVersion: projectFormatVersion, id, name: z.string().min(1).max(200), version: z.string().regex(/^\d+\.\d+\.\d+$/),
  requiredFeatures: z.array(projectFeatureIdSchema).max(128).transform(value => value.length ? value : undefined).optional(),
  extensions: z.lazy(() => projectExtensionsSchema).optional(),
  runtimeExtensions: z.array(runtimeExtensionManifestSchema).max(128).optional(),
  playerDefaults: z.partialRecord(z.enum(playerPreferenceKeys), value).optional(),
  /** Author adjustments to the built-in player settings: menu name, slider range, visibility and display. */
  playerPreferenceSettings: z.partialRecord(z.enum(playerPreferenceKeys), z.object({ name: z.string().trim().min(1).max(40).optional(), min: z.number().finite().optional(), max: z.number().finite().optional(), step: z.number().finite().positive().optional(), visible: z.boolean().optional(), ...numberDisplayShape })).optional(),
  parameterSets: z.array(parameterSetSchema).max(128).optional(),
  exportSettings: exportSettingsSchema.optional(),
  gameFlow: gameFlowSchema.optional(),
  storyGroups: z.array(storyGroupSchema).optional(),
  resourceSettings: z.object({ importMode: z.enum(['copy', 'reference']).default('copy'), syncFolders: z.boolean().optional(), directory: z.string().trim().min(1).max(120).refine(directory => !/^[\\/]|^[a-z]:|[:\x00]/i.test(directory) && directory.replaceAll('\\', '/').split('/').every(part => part && part !== '.' && part !== '..'), '资源文件夹必须是项目内的相对目录').default('assets') }).optional(),
  width: z.number().int().positive(), height: z.number().int().positive(),
  assets: z.array(assetSchema), characters: z.array(characterSchema), variables: z.array(variableSchema), effects: z.array(effectDefinitionSchema).default([]),
  blueprints: z.array(blueprintGraphSchema).max(256).default([]),
  timelinePresets: z.array(blueprintGraphSchema).max(256).optional(),
  textPresets: z.array(textPresetSchema).max(128).optional(),
  minigames: z.array(minigameDefinitionSchema).max(128).default([]),
  gamePresets: z.array(gamePresetSchema).max(128).optional(),
  editorPages: editorPageLibrarySchema.optional(),
  gameRuntime: gameRuntimeSchema.optional(),
  storyObjects: storyObjectsSchema.optional(),
  scenePrefabs: scenePrefabsSchema.optional(),
  contentBrowser: z.object({
    folders: z.array(z.object({ id, name: z.string().trim().min(1).max(80), parentId: id.optional(), category: assetCategorySchema.optional() })).max(512).default([]),
    assignments: z.record(z.string(), id).default({}),
    favorites: z.array(z.string()).default([]),
  }).optional(),
  scriptText: z.object({ format: z.literal('vns-text-1'), content: z.string(), sourceName: z.string().optional(), standaloneSyntax: z.literal('module-names').optional(), performanceSyntax: z.literal('explicit').optional(), playbackSyntax: z.literal('inline').optional() }).optional(),
  chapters: z.array(z.object({ id, name: z.string(), flowchart: flowchartSchema.optional(), headingParameters: headingParametersSchema.optional() })),
  scenes: z.array(sceneSchema),
  nodes: z.array(nodeSchema), entryId: id, ui: themeSchema,
}).superRefine((project, context) => {
  checkStoryObjectIdentities(project, context);
  const tables = new Set<string>();
  project.dataTables?.forEach((table, index) => {
    if (tables.has(table.id)) context.addIssue({ code: 'custom', path: ['dataTables', index, 'id'], message: '数据表标识重复：' + table.id });
    tables.add(table.id);
  });
  for (const problem of sceneWorldProblems(project)) context.addIssue({ code: 'custom', ...problem });
  if (project.storyObjects?.some(({ target }) => target.kind === 'scene' && target.entityId)) {
    const scenes = new Map(project.scenes.map(scene => [scene.id, scene]));
    project.storyObjects.forEach(({ target }, index) => {
      if (target.kind !== 'scene' || !target.entityId) return;
      if (!scenes.get(target.sceneId)?.objects?.some(object => object.id === target.entityId)) {
        context.addIssue({ code: 'custom', path: ['storyObjects', index, 'target', 'entityId'], message: '在场组件引用的对象已不存在或属于其他场景。' });
      }
    });
  }
  if (project.requiredFeatures) {
    const duplicate = project.requiredFeatures.find((feature, index) => project.requiredFeatures!.indexOf(feature) !== index);
    if (duplicate) context.addIssue({ code: 'custom', path: ['requiredFeatures'], message: '工程能力声明不能重复。' });
    const problem = projectFeatureVersionProblem(project);
    if (problem) context.addIssue({ code: 'custom', path: ['requiredFeatures'], message: problem });
  }
  const versionProblem = projectContentVersionProblem(project);
  if (versionProblem) context.addIssue({ code: 'custom', path: ['schemaVersion'], message: versionProblem });
  if (!canStoreUiTemplates(project)) context.addIssue({ code: 'custom', path: ['schemaVersion'], message: uiTemplateVersionMessage });
  if (project.schemaVersion < iconScaleFormat(project.exportSettings)) context.addIssue({ code: 'custom', path: ['schemaVersion'], message: iconScaleVersionMessage });
  for (const problem of storyGroupProblems(project)) context.addIssue({ code: 'custom', path: ['storyGroups', project.storyGroups!.findIndex(group => group.id === problem.groupId)], message: problem.message });
  const check = (components: UiComponent[], path: (string | number)[]) => {
    for (const problem of uiHierarchyProblems(components)) {
      const index = components.findIndex(component => component.id === problem.id);
      context.addIssue({ code: 'custom', path: [...path, index, components[index]?.objectId ? 'objectId' : 'parentId'], message: problem.message });
    }
  };
  check(project.ui.components, ['ui', 'components']);
  project.ui.customPages.forEach((page, i) => check(page.components, ['ui', 'customPages', i, 'components']));
  project.ui.instances?.forEach((instance, i) => check(effectiveUiComponents({ ...project.ui, activeInstanceId: instance.id }), ['ui', 'instances', i, 'components']));
  const styleNames = new Set<string>(), styleIds = new Set<string>();
  const prefabIds = new Set<string>(), instanceIds = new Set<string>(), mappedIds = new Set<string>();
  project.ui.prefabs?.forEach((prefab, index) => {
    if (prefabIds.has(prefab.id)) context.addIssue({ code: 'custom', path: ['ui', 'prefabs', index], message: '预制体标识重复。' });
    prefabIds.add(prefab.id);
  });
  project.ui.prefabInstances?.forEach((instance, index) => {
    if (instanceIds.has(instance.id) || Object.values(instance.ids).some(id => mappedIds.has(id))) context.addIssue({ code: 'custom', path: ['ui', 'prefabInstances', index], message: '多个预制体实例复用了内部标识，无法保证各自独立。' });
    instanceIds.add(instance.id); Object.values(instance.ids).forEach(id => mappedIds.add(id));
  });
  project.ui.flowStyles?.forEach((style, i) => {
    if (styleNames.has(style.name) || styleIds.has(style.id)) context.addIssue({ code: 'custom', path: ['ui', 'flowStyles', i], message: '流程图样式名称和标识不能重复。' });
    styleNames.add(style.name); styleIds.add(style.id);
  });
});
export type Project = z.infer<typeof projectSchema>;
export interface Diagnostic {
  dataTable?: { tableId: string; rowId?: string; columnId?: string };
  storyObjectId?: string;
  severity: 'error' | 'warning'; message: string;
  nodeId?: string; lineId?: string; assetId?: string; sourceLine?: number;
  code?: string; help?: string; setting?: 'entry';
  gameFlow?: { phase: 'beforeTitle' | 'beforeNewGame'; stepId?: string };
  ui?: { page: UiComponent['page']; componentId?: string; instanceId?: string; customPageId?: string };
}

/** Resolve inherited character data without mutating authored project data. */
export function effectiveCharacter(project: Project, characterId: string, seen = new Set<string>()): Character | undefined {
  const character = project.characters.find(item => item.id === characterId);
  if (!character) return undefined;
  const local = () => character.blueprintDisabled ? { ...character, blueprintId: undefined } : character;
  if (seen.has(character.id) || !character.baseCharacterId) return local();
  const base = effectiveCharacter(project, character.baseCharacterId, new Set(seen).add(character.id));
  if (!base) return local();
  const expressions = [...base.expressions, ...character.expressions];
  const expressionMap = new Map(expressions.map(item => [item.id, item]));
  const features = [...(base.features ?? []), ...(character.features ?? [])];
  const featureMap = new Map(features.map(item => [item.id, item]));
  const displayPresets = [...new Map([...(base.displayPresets ?? []), ...(character.displayPresets ?? [])].map(item => [item.id, item])).values()];
  const framingPresets = [...new Map([...(base.framingPresets ?? []), ...(character.framingPresets ?? [])].map(item => [item.id, item])).values()];
  const actorMotions = [...new Map([...(base.actorMotions ?? []), ...(character.actorMotions ?? [])].map(item => [item.id, item])).values()];
  const defaultActorMotions = { ...base.defaultActorMotions, ...character.defaultActorMotions };
  return { ...base, ...character, ...(framingPresets.length ? { framingPresets } : {}), ...(base.actorTransitions || character.actorTransitions ? { actorTransitions: { ...base.actorTransitions, ...character.actorTransitions } } : {}), ...(actorMotions.length ? { actorMotions } : {}), ...(Object.keys(defaultActorMotions).length ? { defaultActorMotions } : {}), blueprintId: character.blueprintDisabled ? undefined : character.blueprintId ?? base.blueprintId, blueprintDisabled: character.blueprintDisabled ?? (character.blueprintId ? undefined : base.blueprintDisabled), expressions: [...expressionMap.values()], features: [...featureMap.values()], displayPresets, ...(base.textPresentation || character.textPresentation ? { textPresentation: { ...base.textPresentation, ...character.textPresentation, ...(base.textPresentation?.textEffects || character.textPresentation?.textEffects ? { textEffects: { ...base.textPresentation?.textEffects, ...character.textPresentation?.textEffects } } : {}) } } : {}) };
}

export function characterFeatureActions(project: Project, characterId: string, featureId: string): StageAction[] {
  const feature = effectiveCharacter(project, characterId)?.features?.find(item => item.id === featureId);
  const lineage = new Set<string>();
  let current: string | undefined = characterId;
  while (current && !lineage.has(current)) {
    lineage.add(current);
    current = project.characters.find(item => item.id === current)?.baseCharacterId;
  }
  return (feature?.actions ?? []).map(action => action.kind !== 'visual' && 'characterId' in action && typeof action.characterId === 'string' && lineage.has(action.characterId) ? { ...action, characterId } : action);
}

/** Resolve the active UI instance chain, retaining local components as overrides. */
export function effectiveUiComponents(theme: UiTheme): UiComponent[] {
  const instances = theme.instances ?? [];
  const byId = new Map(instances.map(instance => [instance.id, instance]));
  const chain: UiInstance[] = [];
  const seen = new Set<string>();
  let current = theme.activeInstanceId ? byId.get(theme.activeInstanceId) : undefined;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.unshift(current);
    current = current.baseUiId ? byId.get(current.baseUiId) : undefined;
  }
  const components = new Map(theme.components.map(component => [component.id, component]));
  const hiddenIds = new Set<string>();
  for (const instance of chain) {
    for (const component of instance.components) { components.set(component.id, component); hiddenIds.delete(component.id); }
    for (const id of instance.hiddenComponentIds ?? []) for (const childId of uiSubtreeIds([...components.values()], id)) { components.delete(childId); hiddenIds.add(childId); }
  }
  // Descendants added in a derived instance stay hidden while their parent is hidden.
  for (const id of hiddenIds) for (const childId of uiSubtreeIds([...components.values()], id)) components.delete(childId);
  return [...components.values()];
}

/** Components addressable from a Blueprint, including reusable interaction UI. */
export function allUiComponents(project: Project): UiComponent[] {
  return [...effectiveUiComponents(project.ui), ...(project.ui.customPages ?? []).flatMap(page => page.components)];
}

/** All authored identities remain valid when another UI scheme is selected.
 * Effective overrides win for identities shared through inheritance. */
export function declaredUiComponents(project: Project): UiComponent[] {
  const components = new Map(allUiComponents(project).map(component => [component.id, component]));
  for (const component of [...project.ui.components, ...(project.ui.instances ?? []).flatMap(instance => instance.components)]) {
    if (!components.has(component.id)) components.set(component.id, component);
  }
  return [...components.values()];
}

export function customUiPage(project: Project, pageId: string): CustomUiPage | undefined {
  return (project.ui.customPages ?? []).find(page => page.id === pageId);
}

/** Resolve components for one authored custom page. */
export function customUiComponents(project: Project, pageId: string): UiComponent[] {
  return customUiPage(project, pageId)?.components ?? [];
}

/** Find a custom-page component without exposing the mutable page array. */
export function findCustomUiComponent(project: Project, componentId: string): UiComponent | undefined {
  for (const page of project.ui.customPages ?? []) {
    const component = page.components.find(item => item.id === componentId);
    if (component) return component;
  }
  return undefined;
}

/** Mutably resolve a custom-page component while editing a project draft. */
export function editableCustomUiComponent(project: Project, componentId: string): UiComponent | undefined {
  return findCustomUiComponent(project, componentId);
}

export function orderedUiComponents(theme: UiTheme): UiComponent[] {
  return sortUiComponents(effectiveUiComponents(theme));
}

export function sortUiComponents(components: UiComponent[]): UiComponent[] {
  return components.map((component, index) => ({ component, index }))
    .sort((a, b) => (a.component.layer ?? a.index) - (b.component.layer ?? b.index) || a.index - b.index)
    .map(entry => entry.component);
}

/** Resolve theme-level parameter overrides from the active UI instance chain. */
export function effectiveUiTheme(theme: UiTheme): UiTheme {
  const instances = theme.instances ?? [];
  const byId = new Map(instances.map(instance => [instance.id, instance]));
  const chain: UiInstance[] = [];
  const seen = new Set<string>();
  let current = theme.activeInstanceId ? byId.get(theme.activeInstanceId) : undefined;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.unshift(current);
    current = current.baseUiId ? byId.get(current.baseUiId) : undefined;
  }
  const parameters = Object.assign({}, ...chain.map(instance => instance.parameters ?? {}));
  const resolved = { ...theme };
  resolved.pages = { ...theme.pages };
  for (const instance of chain) {
    for (const [page, settings] of Object.entries(instance.pages ?? {})) {
      const key = page as keyof NonNullable<UiTheme['pages']>;
      const inherited = resolved.pages[key];
      resolved.pages[key] = { ...inherited, ...settings,
        ...(inherited?.appearance || settings.appearance ? { appearance: { ...inherited?.appearance, ...settings.appearance } } : {}),
        ...(inherited?.cancellation || settings.cancellation ? { cancellation: mergeUiPageCancellation(inherited?.cancellation, settings.cancellation) } : {}),
      };
    }
  }
  if (typeof parameters.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(parameters.accent)) resolved.accent = parameters.accent;
  if (typeof parameters.background === 'string' && /^#[0-9a-fA-F]{6}$/.test(parameters.background)) resolved.background = parameters.background;
  if (typeof parameters.textColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(parameters.textColor)) resolved.textColor = parameters.textColor;
  if (typeof parameters.fontSize === 'number') resolved.fontSize = Math.max(1, Math.round(parameters.fontSize));
  if (typeof parameters.dialogueHeight === 'number') resolved.dialogueHeight = Math.max(0.01, Math.min(1, parameters.dialogueHeight));
  if (typeof parameters.dialogueOpacity === 'number') resolved.dialogueOpacity = Math.max(0, Math.min(1, parameters.dialogueOpacity));
  if (typeof parameters.menuBackgroundId === 'string') resolved.menuBackgroundId = parameters.menuBackgroundId;
  if (typeof parameters.fontAssetId === 'string') resolved.fontAssetId = parameters.fontAssetId;
  if (typeof parameters.continueIndicatorId === 'string') resolved.continueIndicatorId = parameters.continueIndicatorId;
  return resolved;
}

export function localUiComponents(theme: UiTheme): UiComponent[] {
  return theme.instances?.find(instance => instance.id === theme.activeInstanceId)?.components ?? theme.components;
}

export function editableUiComponent(theme: UiTheme, id: string): UiComponent | undefined {
  const local = localUiComponents(theme);
  const existing = local.find(component => component.id === id);
  if (existing) return existing;
  const inherited = effectiveUiComponents(theme).find(component => component.id === id);
  if (!inherited || local.length >= uiComponentLimit) return;
  const override = cloneData(inherited);
  local.push(override);
  return override;
}

export function inheritanceReaches<T extends { id: string }>(items: T[], from: string | undefined, target: string, parent: (item: T) => string | undefined): boolean {
  const seen = new Set<string>();
  while (from && !seen.has(from)) {
    if (from === target) return true;
    seen.add(from);
    const item = items.find(item => item.id === from);
    from = item ? parent(item) : undefined;
  }
  return false;
}

export function makeId(prefix = 'n'): string { return `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`; }
/** Minimal data seed for imports, packages and old-format fixtures; use createAuthoringProject for a new author workspace. */
export function createProject(name = '未命名作品', options: { confirmationLayout?: boolean } = {}): Project {
  const chapterId = makeId('chapter');
  const sceneId = makeId('scene');
  const startId = makeId();
  const passageId = makeId();
  const endId = makeId();
  const project: Project = {
    schemaVersion: 1, id: makeId('project'), name, version: '1.0.0', width: 1280, height: 720,
    resourceSettings: { importMode: 'copy', directory: 'assets', syncFolders: true },
    assets: [], characters: [], variables: [], effects: [], blueprints: [], timelinePresets: [], minigames: [], chapters: [{ id: chapterId, name: '第一章' }],
    scenes: [{ id: sceneId, chapterId, name: '开场' }], entryId: startId,
    nodes: [
      { kind: 'start', id: startId, sceneId, name: '开始', x: 40, y: 120, next: passageId },
      { kind: 'passage', id: passageId, sceneId, name: '第一段', x: 300, y: 120, lines: [{ id: makeId('line'), text: '', actions: [] }], next: endId },
      { kind: 'end', id: endId, sceneId, name: '返回标题界面', x: 580, y: 120 },
    ],
    ui: { accent: '#1b8a78', background: '#141819', textColor: '#f5f7f7', fontSize: 28, dialogueHeight: 0.27, dialogueOpacity: 0.88, components: [], customPages: [] },
  };
  if (options.confirmationLayout) {
    const layout = buildUiConfirmationLayout({ pageId: defaultConfirmationPageId, colors: project.ui, makeId: role => makeId('confirm_' + role) });
    project.ui.components = layout.components;
    project.ui.pages = { messageBox: { layout: 'custom' } };
    project.ui.pageInterfaces = { [defaultConfirmationPageId]: baseConfirmationInterface() };
    project.schemaVersion = pageAndBindingFormat(project);
  }
  return project;
}

export function createAuthoringProject(name?: string): Project {
  const project = createProject(name);
  convertPlayerSettingsToGameRuntime(project, makeId);
  applyBlankSystemPrefabs(project, makeId);
  installDefaultBackgroundSource(project, makeId);
  requireProjectFormat(project, uiConfirmationProjectFormat);
  return project;
}

export function targets(node: StoryNode): { port: string; target?: string }[] {
  switch (node.kind) {
    case 'choice': return node.choices.map(c => ({ port: c.id, target: c.target }));
    case 'exploration': return node.exits.map(exit => ({ port: exit.id, target: exit.target }));
    case 'interaction': return [...node.hotspots.map(hotspot => ({ port: hotspot.id, target: hotspot.target })), { port: 'timeout', target: node.timeout }, { port: 'cancel', target: node.cancel }];
    case 'minigame': return [{ port: 'success', target: node.success }, { port: 'failure', target: node.failure }, { port: 'cancel', target: node.cancel }];
    case 'condition': return [{ port: 'yes', target: node.yes }, { port: 'no', target: node.no }];
    case 'jump': return [{ port: 'target', target: node.target }];
    case 'call': return [{ port: 'target', target: node.target }, { port: 'next', target: node.next }];
    case 'end': case 'return': return [];
    case 'passage': return node.lines.some(line => line.silent && line.playback?.onComplete === 'title') ? [] : [{ port: 'next', target: node.next }];
    case 'chapterTitle': return node.playback?.onComplete === 'title' ? [] : [{ port: 'next', target: node.next }];
    default: return [{ port: 'next', target: node.next }];
  }
}

export function connectNode(node: StoryNode, port: string, target?: string, targetOwnerId?: string): StoryNode {
  if (node.kind === 'choice') return { ...node, choices: node.choices.map(c => c.id === port ? { ...c, target } : c) };
  if (node.kind === 'exploration') return { ...node, exits: node.exits.map(exit => exit.id === port ? { ...exit, target } : exit) };
  if (node.kind === 'interaction') {
    if (port === 'timeout' || port === 'cancel') return { ...node, [port]: target };
    return { ...node, hotspots: node.hotspots.map(hotspot => hotspot.id === port ? { ...hotspot, target } : hotspot) };
  }
  if (node.kind === 'minigame' && (port === 'success' || port === 'failure' || port === 'cancel')) return { ...node, [port]: target };
  if (node.kind === 'condition' && (port === 'yes' || port === 'no')) return { ...node, [port]: target };
  if (node.kind === 'jump' && port === 'target') return { ...node, target, sceneTransition: node.sceneTransition ? { ...node.sceneTransition, toSceneId: undefined } : undefined };
  if (node.kind === 'call' && port === 'target') return { ...node, target, ...(node.callScope?.kind === 'passage' ? { callScope: { kind: 'passage' as const, id: targetOwnerId ?? target ?? node.id } } : {}) };
  if ('next' in node || ['start', 'passage', 'set', 'call'].includes(node.kind)) return { ...node, next: target } as StoryNode;
  return node;
}

export function newNode(kind: NodeKind, sceneId: string, variableId?: string): StoryNode {
  const base = { id: makeId(), sceneId, x: 300, y: 300 };
  switch (kind) {
    case 'passage': return { ...base, kind, name: '新段落', lines: [{ id: makeId('line'), text: '', actions: [] }] };
    case 'exploration': return { ...base, kind, name: '自由探索', exits: [] };
    case 'choice': return { ...base, kind, name: '选择', prompt: '', choices: [{ id: makeId('option'), text: '选项一' }, { id: makeId('option'), text: '选项二' }] };
    case 'condition': return { ...base, kind, name: '条件', condition: variableId ? { kind: 'compare', variableId, operator: 'gte', value: 1 } : { kind: 'all', conditions: [] } };
    case 'set': return { ...base, kind, name: '修改状态', variableId: variableId ?? 'missing', operation: 'set', value: 0 };
    case 'end': return { ...base, kind, name: '返回标题界面' };
    case 'chapterTitle': return { ...base, kind, name: '章节标题', title: '第一章', subtitle: '', duration: 2.5 };
    case 'start': return { ...base, kind, name: '开始' };
    case 'jump': return { ...base, kind, name: '剧本跳转' };
    case 'call': return { ...base, kind, name: '剧本调用', callScope: { kind: 'passage', id: base.id } };
    case 'return': return { ...base, kind, name: '剧本调用返回' };
    case 'interaction': return { ...base, kind, name: '点击互动', prompt: '你想查看哪里？', showHints: true, hotspots: [{ id: makeId('hotspot'), name: '互动区域', x: 0.35, y: 0.3, width: 0.3, height: 0.4 }], timeoutSeconds: 0 };
    case 'minigame': return { ...base, kind, name: '自定义小游戏', template: 'custom', title: '自定义小游戏', prompt: '通过控件蓝图或外接脚本实现玩法', password: '', caseSensitive: false, attempts: 3, targetClicks: 5, timeLimit: 10 };
  }
}
