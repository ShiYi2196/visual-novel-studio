import { z } from 'zod';
import { isDataTableNode, type DataTable } from './data-table-schema';
import type { ExportSettings } from './export-settings';
import type { ProjectExtensions } from './extension-state';
import type { BlueprintGraph, BlueprintNode, Character, EffectDefinition, MinigameDefinition, Scene, StageAction, StoryNode, TextPreset, UiAnimationClip, UiComponent, UiPageInterface, UiPageSettings, UiPrefab, UiPrefabInstance, UiTheme, Variable } from './model';
import type { GameFlow } from './game-flow-schema';
import { defaultConfirmationPageId } from './ui-confirmation-schema';
import { uiClickStepValues, uiClickStepsBuiltinType, uiInteractionNodeTypes, type UiClickPlan } from './ui-interaction-stack-schema';
import { uiValueSourceAtoms, uiValueStackUsesContent, type UiValueStack } from './ui-value-stack-schema';
import type { UiPageCancellation } from './ui-page-cancellation-schema';
import { actionHasActorMotion, characterHasActorMotion, nodeHasActorMotion, actionUsesUniversalMotion, characterUsesUniversalMotion, commandUsesUniversalMotion, nodeUsesUniversalMotion } from './actor-motion-format';
import { visualVariableFormatUsedInAction } from './composition-variable';
import type { GamePreset } from './game-preset-schema';
import type { EditorPage } from './editor-page-schema';
import type { GameRuntime } from './game-runtime-schema';
import type { StoryObject } from './story-object-schema';
import type { ScenePrefab, SceneTraits } from './scene-world';
import { usesExtendedGamePresetLayout } from './game-preset-layout';
import { usesExtendedMusicAction, usesExtendedMusicCommand, usesExtendedMusicNode } from './music-tracks';
import { extraPreferenceSlot } from './preferences';
import { systemRowData, systemRowLists } from './ui-system-list-schema';
import { isUiObjectBlueprintNode } from './blueprint-ui-object-nodes';
import { storedTextUsesStepEasing, usesStepEasing } from './step-easing-format';
import { uiClickMountPlanId, uiClickPlanRows } from './ui-click-plan-structure';
import { commandSignature } from './command-parameters';
import { argumentText, argumentValue, bindArguments } from './text-arguments';
import { actorTransformFields, parseTransformText } from './stage-transform-text';
import { isManagedListType } from './ui-managed-list-schema';
import { uiScrollbarType } from './ui-scrollbar';
import { textUsesHeadingParameters, type HeadingParameters } from './story-heading-parameters';
import { scanTextComments } from './text-comments';
import { uiComponentUsesCrossPageContext } from './ui-component-context';
import { componentSystemRoles } from './ui-system-role-declarations';
import { deepFreezeCatalog, evaluateProjectFormatRules, matchZodFormatIssue, projectFormatRuleMessage, type ProjectFormatRule, type ZodFormatIssueRule } from './format/feature-catalog';

// New formats are opt-in. Older readers reject the version before trying recovery copies.
export const uiControllerProjectFormat = 14;
export const uiControllerReuseProjectFormat = 15;
export const uiStageDisplayProjectFormat = 16;
export const uiCaptionProjectFormat = 17;
export const uiBehaviorProjectFormat = 18;
export const authorWorkflowProjectFormat = 19;
export const uiPageMediaProjectFormat = 20;
export const uiPolishProjectFormat = 21;
export const uiConfirmationProjectFormat = 22;
export const componentV2ProjectFormat = 23;
export const uiAnimationPresetProjectFormat = 24;
export const uiInteractionProjectFormat = 25;
export const creatorWorkflowProjectFormat = 26;
export const systemPagesProjectFormat = 28;
export const lineAuthoringProjectFormat = 29;
export const actorMotionCompositionFormat = 30;
export const actorShowRotationFormat = 31;
export const managedUiListFormat = 32;
export const uiComponentRegionFormat = 33;
export const flowInvestigationAuthoringFormat = 34;
export const editorPageProjectFormat = 35;
export const sceneInteractionProjectFormat = 36;
export const headingParametersProjectFormat = 37;
export const gameRuntimeProjectFormat = 38;
export const persistentUiProjectFormat = 39;
export const characterVolumeListProjectFormat = 40;
export const structuredStoryProjectFormat = 41;
export const localComponentSourcesProjectFormat = 42;
export const uiComponentContextProjectFormat = 43;
export const editableDialogProjectFormat = 44;
export const storyEntryProjectFormat = 45;
export const uiActionSlotsProjectFormat = 46;
export const pageCallableProjectFormat = 47;
export const audioSourceProjectFormat = 48;
export const directGameDataProjectFormat = 49;
export const interactionObjectProjectFormat = 50;
export const objectActionEventProjectFormat = 51;
export const objectEventInputsProjectFormat = 52;
export const storyObjectsProjectFormat = 53;
export const startupBlueprintOutputsProjectFormat = 54;
export const storyBlueprintOutputsProjectFormat = 55;
export const blueprintInputBindingsProjectFormat = 56;
export const sceneWorldProjectFormat = 57;
export const sceneBehaviorProjectFormat = 58;
export const explorationProjectFormat = 59;
export const dataTableProjectFormat = 60;
export const sceneInteractionObjectProjectFormat = 61;
export const tableRowReferenceProjectFormat = 62;
export const tableListProjectFormat = 63;
export const latestProjectFormat = tableListProjectFormat;
export const projectFormatVersion = z.literal([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, uiControllerProjectFormat, uiControllerReuseProjectFormat, uiStageDisplayProjectFormat, uiCaptionProjectFormat, uiBehaviorProjectFormat, authorWorkflowProjectFormat, uiPageMediaProjectFormat, uiPolishProjectFormat, uiConfirmationProjectFormat, componentV2ProjectFormat, uiAnimationPresetProjectFormat, uiInteractionProjectFormat, creatorWorkflowProjectFormat, systemPagesProjectFormat, lineAuthoringProjectFormat, actorMotionCompositionFormat, actorShowRotationFormat, managedUiListFormat, uiComponentRegionFormat, flowInvestigationAuthoringFormat, editorPageProjectFormat, sceneInteractionProjectFormat, headingParametersProjectFormat, gameRuntimeProjectFormat, persistentUiProjectFormat, characterVolumeListProjectFormat, structuredStoryProjectFormat, localComponentSourcesProjectFormat, uiComponentContextProjectFormat, editableDialogProjectFormat, storyEntryProjectFormat, uiActionSlotsProjectFormat, pageCallableProjectFormat, audioSourceProjectFormat, directGameDataProjectFormat, interactionObjectProjectFormat, objectActionEventProjectFormat, objectEventInputsProjectFormat, storyObjectsProjectFormat, startupBlueprintOutputsProjectFormat, storyBlueprintOutputsProjectFormat, blueprintInputBindingsProjectFormat, sceneWorldProjectFormat, sceneBehaviorProjectFormat, explorationProjectFormat, dataTableProjectFormat, sceneInteractionObjectProjectFormat, tableRowReferenceProjectFormat, tableListProjectFormat]);
export type ProjectFormatVersion = z.infer<typeof projectFormatVersion>;
export const uiTemplateVersionMessage = '此工程使用了组件属性或默认字号，需要工程格式 2。请在支持该格式的编辑器中保存。';
export const iconScaleVersionMessage = '此工程的游戏图标缩放超出 10%～200%，需要工程格式 3。请在支持该格式的编辑器中保存。';
export const stageBindingVersionMessage = '此作品使用了演出区域或新版扩展参数绑定，需要工程格式 5。请使用支持该格式的编辑器。';
export const extensionInterfaceVersionMessage = '此作品保存了扩展页面的输入与结果，需要工程格式 6。请使用支持该格式的编辑器。';
export const extensionProvenanceVersionMessage = '此作品保存了扩展来源与许可记录，需要工程格式 9。请使用支持该格式的编辑器。';
export const localGeneralizationVersionMessage = '此作品使用了文字显示格式、交互列表、新组件或高级代码扩展，需要工程格式 12。请使用支持该格式的编辑器。';
export const uiControllerVersionMessage = '此作品使用了页面控制器或未绑定输入组件，需要工程格式 14。请使用支持该格式的编辑器。';
export const uiControllerReuseVersionMessage = '此作品使用了待接控制器槽位、页面传值、继续对白操作或自定义系统列表，需要工程格式 15。请使用支持该格式的编辑器。';
export const uiStageDisplayVersionMessage = '此作品使用了演出显示组件或联动槽位，需要工程格式 16。请使用支持该格式的编辑器。';

type ProjectContent = {
  dataTables?: readonly DataTable[];
  ui: Pick<UiTheme, 'pages' | 'instances' | 'prefabs' | 'prefabInstances' | 'animationPresets' | 'clickPlans' | 'systemPageDefaults' | 'systemPageNames'> & Partial<Pick<UiTheme, 'components' | 'customPages' | 'confirmation' | 'animations' | 'pageInterfaces'>>;
  gameFlow?: GameFlow;
  extensions?: ProjectExtensions;
  blueprints?: BlueprintGraph[];
  timelinePresets?: BlueprintGraph[];
  variables?: Pick<Variable, 'id' | 'type' | 'source'>[];
  runtimeExtensions?: readonly unknown[];
  gamePresets?: readonly GamePreset[];
  editorPages?: readonly EditorPage[];
  gameRuntime?: GameRuntime;
  storyObjects?: readonly StoryObject[];
  scenePrefabs?: readonly ScenePrefab[];
  characters?: readonly Character[];
  chapters?: readonly { headingParameters?: HeadingParameters }[];
  nodes?: readonly StoryNode[];
  scenes?: readonly Scene[];
  effects?: readonly EffectDefinition[];
  minigames?: readonly MinigameDefinition[];
  textPresets?: readonly TextPreset[];
  scriptText?: {content: string};
};

export function textUsesStructuredStory(source: string): boolean {
  const masked = scanTextComments(source).masked;
  if (/^\s*(?:if\s*[(（]|(?:@\s*)?switch\s*[(（]|[@／/]\s*(?:条件|分支|匹配)\s*[:：].*\{|[@／/]\s*(?:满足|不满足)\s*[:：]\s*(?:[@／/]|\{))/im.test(masked)) return true;
  return masked.split('\n').some(line => {
    const command = line.match(/^\s*[@／/]\s*(剧本调用|调用|call)(?:\s*[:：]\s*|\s+|$)(.*)$/i);
    if (!command) return false;
    try {
      const automatic = bindArguments(command[2], commandSignature('剧本调用')!.parameters, true).values[1];
      return automatic?.trim() ? argumentValue(automatic) !== false : command[1] !== '调用';
    } catch { return command[1] !== '调用'; }
  });
}

export function usesStructuredStory(project: Pick<ProjectContent, 'nodes' | 'scriptText'>): boolean {
  return !!project.nodes?.some(node => node.storyOwnerId !== undefined || node.kind === 'call' && node.callScope !== undefined || node.kind === 'condition' && node.textBlock !== undefined)
    || !!project.scriptText && textUsesStructuredStory(project.scriptText.content);
}

export function usesLocalGeneralization(project: ProjectContent): boolean {
  const graphsUseNative = (graphs?: readonly BlueprintGraph[]) => graphs?.some(graph => graph.native !== undefined) ?? false;
  const numerical = new Set(project.variables?.filter(variable => variable.type === 'number' || variable.type === 'boolean').map(variable => variable.id));
  const componentsUseNewContent = (components?: readonly UiComponent[]) => components?.some(component =>
    component.repeat?.source === 'choices' || component.recordAction !== undefined
    || Object.entries(component.propertyControls ?? {}).some(([property, control]) => control.format !== undefined || control.preference !== undefined
      || property === 'text' && control.mode === 'follow' && !!control.parameterId && numerical.has(control.parameterId))) ?? false;
  const prefabsUseNewContent = (instances?: readonly UiPrefabInstance[]) => instances?.some(instance =>
    componentsUseNewContent(instance.baseline.components) || graphsUseNative(instance.baseline.graphs)) ?? false;
  const pageUsesNewContent = (page?: { components?: UiComponent[]; logic?: { graphs: BlueprintGraph[] }; prefabInstances?: UiPrefabInstance[] }) => !!page
    && (componentsUseNewContent(page.components) || graphsUseNative(page.logic?.graphs) || prefabsUseNewContent(page.prefabInstances));
  const { ui, extensions } = project;
  if (project.runtimeExtensions !== undefined || graphsUseNative(project.blueprints) || graphsUseNative(project.timelinePresets)
    || project.variables?.some(variable => variable.source !== undefined && ['choiceText', 'choiceEnabled', 'choiceSelected'].includes(variable.source))) return true;
  if (componentsUseNewContent(ui.components) || ui.instances?.some(instance => componentsUseNewContent(instance.components))
    || ui.customPages?.some(page => componentsUseNewContent(page.components))
    || ui.prefabs?.some(prefab => componentsUseNewContent(prefab.components) || graphsUseNative(prefab.graphs)) || prefabsUseNewContent(ui.prefabInstances)) return true;
  return !!extensions && (extensions.installed.some(item => item.resources.some(resource =>
    resource.kind === 'page' && [resource.baseline, resource.local].some(pageUsesNewContent)
    || resource.kind === 'prefab' && (componentsUseNewContent(resource.baseline.components) || graphsUseNative(resource.baseline.graphs))
    || resource.kind === 'blueprint' && resource.baseline.native !== undefined))
    || extensions.adoptions.some(item => pageUsesNewContent(item.previous) || pageUsesNewContent(item.previous.effective)));
}

export function usesStageViewport(ui: Pick<UiTheme, 'pages' | 'instances'>): boolean {
  return ui?.pages?.say?.stageViewport !== undefined || Array.isArray(ui?.instances) && ui.instances.some(instance => instance?.pages?.say?.stageViewport !== undefined);
}

export function uiContentMatches(project: ProjectContent, matches: (component: UiComponent) => boolean, options?: { includeStage?: boolean; prefab?: (prefab: UiPrefab) => boolean; graph?: (graph: BlueprintGraph) => boolean }): boolean {
  const componentsMatch = (components?: readonly UiComponent[]) => components?.some(matches) ?? false;
  const graphsMatch = (graphs?: readonly BlueprintGraph[]) => !!options?.graph && !!graphs?.some(options.graph);
  const prefabMatches = (prefab: UiPrefab) => options?.prefab?.(prefab) || componentsMatch(prefab.components) || graphsMatch(prefab.graphs);
  const pageMatches = (page?: { components?: UiComponent[]; logic?: { graphs: BlueprintGraph[] }; prefabInstances?: UiPrefabInstance[]; settings?: { stageViewport?: { objectId?: string } | null } }) => !!page
    && (!!(options?.includeStage && page.settings?.stageViewport?.objectId) || componentsMatch(page.components) || graphsMatch(page.logic?.graphs) || !!page.prefabInstances?.some(instance => prefabMatches(instance.baseline)));
  const { ui, extensions } = project;
  return graphsMatch(project.blueprints) || graphsMatch(project.timelinePresets) || componentsMatch(ui.components) || !!ui.instances?.some(instance => componentsMatch(instance.components))
    || !!ui.customPages?.some(pageMatches) || !!ui.prefabs?.some(prefabMatches)
    || !!ui.prefabInstances?.some(instance => prefabMatches(instance.baseline))
    || !!extensions?.installed.some(item => item.resources.some(resource => resource.kind === 'page' && [resource.baseline, resource.local].some(pageMatches) || resource.kind === 'gamePage' && (pageMatches(resource.baseline.page) || graphsMatch(resource.baseline.logic?.graphs) || resource.baseline.prefabInstances?.some(instance => prefabMatches(instance.baseline))) || resource.kind === 'prefab' && prefabMatches(resource.baseline) || resource.kind === 'blueprint' && options?.graph?.(resource.baseline)))
    || !!extensions?.adoptions.some(item => pageMatches(item.previous) || pageMatches(item.previous.effective));
}

const workflowAction = (action: StageAction) => usesExtendedMusicAction(action) || actionHasActorMotion(action);

export function usesAuthorWorkflows(project: ProjectContent, before?: ProjectContent): boolean {
  if (project.gamePresets?.length) return true;
  if (project.nodes !== before?.nodes && project.nodes?.some(node => node.kind === 'minigame' && node.template === 'preset' || node.kind === 'passage' && node.lines.some(line => line.actions.some(workflowAction)))) return true;
  if (project.characters !== before?.characters && project.characters?.some(actor => characterHasActorMotion(actor) || actor.features?.some(feature => feature.actions?.some(workflowAction)))) return true;
  if (project.scenes !== before?.scenes && project.scenes?.some(scene => scene.entryActions?.some(workflowAction))) return true;
  if (project.effects !== before?.effects && project.effects?.some(effect => effect.actions?.some(workflowAction) || effect.commands.some(command => usesExtendedMusicCommand(command) || nodeHasActorMotion({ type: 'sceneAction', properties: { command } })))) return true;
  if (project.extensions !== before?.extensions && project.extensions?.installed.some(item => item.resources.some(resource => resource.kind === 'gamePage' || resource.kind === 'gamePreset'))) return true;
  if (project.blueprints === before?.blueprints && project.timelinePresets === before?.timelinePresets && project.ui === before?.ui && project.extensions === before?.extensions) return false;
  return uiContentMatches(project, () => false, { graph: graph => graph.nodes.some(node => usesExtendedMusicNode(node) || nodeHasActorMotion(node)) });
}

export function withAuthorWorkflowFormat<T extends ProjectContent & { schemaVersion: ProjectFormatVersion }>(project: T, before?: T): T {
  const minimum = evaluateProjectFormatRules(PROJECT_FORMAT_RULES, project, project.schemaVersion, {
    before,
    currentFormat: project.schemaVersion,
    workflowOnly: true,
  });
  return minimum > project.schemaVersion ? { ...project, schemaVersion: minimum } : project;
}

export function withStoredTextFormat<T extends { schemaVersion: ProjectFormatVersion; scriptText?: { content: string } }>(project: T): T {
  if (project.schemaVersion < structuredStoryProjectFormat && project.scriptText && textUsesStructuredStory(project.scriptText.content)) return { ...project, schemaVersion: structuredStoryProjectFormat };
  if (project.schemaVersion < headingParametersProjectFormat && project.scriptText && textUsesHeadingParameters(project.scriptText.content)) return { ...project, schemaVersion: headingParametersProjectFormat };
  if (project.schemaVersion < actorShowRotationFormat && project.scriptText && textUsesActorShowRotation(project.scriptText.content)) return { ...project, schemaVersion: actorShowRotationFormat };
  if (project.schemaVersion < lineAuthoringProjectFormat && project.scriptText && textUsesLineAuthoring(project.scriptText.content)) return { ...project, schemaVersion: lineAuthoringProjectFormat };
  if (project.schemaVersion < creatorWorkflowProjectFormat && project.scriptText && storedTextUsesStepEasing(project.scriptText.content)) return { ...project, schemaVersion: creatorWorkflowProjectFormat };
  if (project.schemaVersion >= authorWorkflowProjectFormat || !project.scriptText) return project;
  for (const [line] of project.scriptText.content.matchAll(/^[^\S\r\n]*[@／/][^\r\n]*/gmu)) {
    const command = line.trim().replace(/^[@／/]\s*动作\s*[:：]\s*/, '');
    if (/^[@／/]\s*玩法(?:预设|结果|成功|失败|取消)(?=\s|[:：]|$)/u.test(command)
      || usesExtendedMusicCommand(command) || nodeHasActorMotion({ type: 'sceneAction', properties: { command } })) {
      return { ...project, schemaVersion: authorWorkflowProjectFormat };
    }
  }
  return project;
}

function hasLongPresetString(inputs?: Readonly<Record<string, unknown>>): boolean {
  return !!inputs && Object.values(inputs).some(value => typeof value === 'string' && value.length > 4096);
}

function usesUiPolishFeatures(project: ProjectContent): boolean {
  if (uiContentMatches(project, () => false, {
    graph: graph => graph.nodes.some(node => node.type === 'uiComponentRoute'),
  })) return true;
  if (project.gamePresets?.some(preset => usesExtendedGamePresetLayout(preset.editorLayout) || hasLongPresetString(preset.inputs))) return true;
  if (project.nodes?.some(node => node.kind === 'minigame' && node.template === 'preset' && hasLongPresetString(node.presetInputs))) return true;
  return !!project.extensions?.installed.some(item => item.resources.some(resource =>
    resource.kind === 'gamePreset' && (usesExtendedGamePresetLayout(resource.baseline.editorLayout) || hasLongPresetString(resource.baseline.inputs))));
}

const newAnimationProperties = new Set(['scaleX', 'scaleY', 'layoutRotation']);
const containsTransformValue = (values?: Readonly<Record<string, unknown>>) => !!values && Object.values(values).some(value => value !== null && typeof value === 'object');
const newAnimation = (clip: UiAnimationClip) => clip.tracks.some(track => newAnimationProperties.has(track.property));
const transformInterface = (definition?: UiPageInterface) => !!definition && (definition.inputs.some(pin => pin.dataType === 'uiTransform') || definition.outputs.some(pin => pin.dataType === 'uiTransform'));
const newPageSettings = (pages?: UiTheme['pages']) => !!pages && Object.values(pages).some(settings => settings?.dialogMotion !== undefined);
const newStoryAction = (action: StageAction) => action.kind === 'blueprint' && containsTransformValue(action.inputs);

function implicitConfirmationPort(definition: UiPageInterface | undefined, kind: 'pageInput' | 'pageOutput', parameterId: unknown) {
  return (!definition || definition.version === 1) && (kind === 'pageInput'
    ? parameterId === 'message' && !definition?.inputs.some(port => port.id === parameterId)
    : parameterId === 'confirmed' && !definition?.outputs.some(port => port.id === parameterId));
}

function implicitConfirmationRoutes(components: readonly UiComponent[] | undefined, definition?: UiPageInterface) {
  return !!components?.some(component => component.page === 'messageBox' && component.controller && [...component.controller.routes, ...(component.controller.openSlots ?? [])]
    .some(route => (route.kind === 'pageInput' || route.kind === 'pageOutput') && route.pageId === defaultConfirmationPageId && implicitConfirmationPort(definition, route.kind, route.parameterId)));
}

export function blueprintNodeUsesActiveProperty({ type, properties }: BlueprintNode): boolean {
  if (type !== 'setUiProperty') return (type === 'getUiProperty' || type === 'getUiDefault' || type === 'resetUiProperty') && properties.property === 'active';
  if (properties.propertyBatchVersion === undefined && properties.propertyWrites === undefined) return properties.property === 'active';
  if (properties.propertyBatchVersion !== 1 || typeof properties.propertyWrites !== 'string') return false;
  try {
    const rows: unknown = JSON.parse(properties.propertyWrites);
    return Array.isArray(rows) && rows.some(row => row?.property === 'active');
  } catch { return false; }
}

function confirmationGraph(graph: BlueprintGraph, definition?: UiPageInterface): boolean {
  const newPin = (pin: BlueprintGraph['exposedInputs'][number]) => pin.dataType === 'uiTransform' || typeof pin.defaultValue === 'object';
  if (graph.exposedInputs.some(newPin) || graph.exposedOutputs.some(newPin)) return true;
  return graph.nodes.some(node => node.type === 'makeUiTransform' || blueprintNodeUsesActiveProperty(node) || node.pins.some(newPin) || containsTransformValue(node.properties)
    || node.type === 'animateUiProperty' && newAnimationProperties.has(String(node.properties.property))
    || (node.type === 'getPageInput' || node.type === 'getPageOutput' || node.type === 'setPageOutput') && (node.properties.interfacePageId || node.properties.pageId || graph.uiPageId) === defaultConfirmationPageId
      && implicitConfirmationPort(definition, node.type === 'getPageInput' ? 'pageInput' : 'pageOutput', node.properties.parameterId)
    || node.type === 'confirmMessage' && (!!node.properties.pageId && node.properties.pageId !== defaultConfirmationPageId
      || Object.keys(node.properties).some(key => key.startsWith('arg_'))
      || graph.links.some(link => link.fromNodeId === node.id && link.fromPinId.startsWith('out_') || link.toNodeId === node.id && link.toPinId.startsWith('arg_'))));
}

export function usesUiConfirmationFeatures(project: ProjectContent, pageInterfaces = project.ui.pageInterfaces): boolean {
  const { ui, extensions } = project;
  const systemInterface = pageInterfaces?.[defaultConfirmationPageId];
  if (ui.confirmation !== undefined || Object.values(ui.pageInterfaces ?? {}).some(transformInterface) || ui.animations?.some(newAnimation)
    || newPageSettings(ui.pages) || implicitConfirmationRoutes(ui.components, systemInterface) || ui.instances?.some(instance => newPageSettings(instance.pages) || implicitConfirmationRoutes(instance.components, systemInterface))
    || ui.customPages?.some(page => page.dialogMotion !== undefined)) return true;
  const componentUses = (component: UiComponent) => !!(component.confirmBeforeClick || component.transformInput)
    || component.active !== undefined || component.visible !== undefined || component.propertyControls?.active !== undefined
    || component.controller?.enabled !== undefined || !!component.scriptBehaviors?.some(behavior => behavior.enabled !== undefined)
    || component.page === 'custom' && (component.action === 'confirmYes' || component.action === 'confirmNo'
      || [...(component.controller?.routes ?? []), ...(component.controller?.openSlots ?? [])].some(route => route.kind === 'action' && (route.action === 'confirmYes' || route.action === 'confirmNo')));
  if (uiContentMatches(project, componentUses, { graph: graph => confirmationGraph(graph, systemInterface), prefab: prefab => prefab.animations.some(newAnimation) })) return true;
  const extendedPage = (page?: { pageInterface?: UiPageInterface; components?: UiComponent[]; logic?: { animations: UiAnimationClip[] }; settings?: UiPageSettings }) =>
    !!page && (transformInterface(page.pageInterface) || implicitConfirmationRoutes(page.components, page.pageInterface) || page.logic?.animations.some(newAnimation) || page.settings?.dialogMotion !== undefined);
  if (extensions?.installed.some(item => item.resources.some(resource => resource.kind === 'page' && (extendedPage(resource.baseline) || extendedPage(resource.local))
    || resource.kind === 'gamePage' && (extendedPage(resource.baseline) || resource.baseline.page.dialogMotion !== undefined || resource.baseline.page.components.some(componentUses)
      || resource.baseline.logic?.graphs.some(graph => confirmationGraph(graph, systemInterface)) || resource.baseline.prefabInstances?.some(({ baseline }) => baseline.components.some(componentUses) || baseline.animations.some(newAnimation) || baseline.graphs.some(graph => confirmationGraph(graph, systemInterface))))))
    || extensions?.adoptions.some(item => extendedPage(item.previous) || extendedPage(item.previous.effective))) return true;
  const flow = project.gameFlow;
  return !!(flow && [...flow.beforeTitle.steps, ...flow.beforeNewGame].some(step => step.kind !== 'video' && containsTransformValue(step.inputs))
    || project.nodes?.some(node => node.kind === 'passage' && node.lines.some(line => line.actions.some(newStoryAction)))
    || project.scenes?.some(scene => scene.entryActions?.some(newStoryAction)) || project.effects?.some(effect => effect.actions?.some(newStoryAction))
    || project.characters?.some(character => character.features?.some(feature => feature.actions?.some(newStoryAction))));
}

export function usesComponentV2Features(project: ProjectContent): boolean {
  if (project.minigames?.some(minigame => minigame.stageObjects?.length)) return true;
  const graphUses = (graph: BlueprintGraph) => graph.componentDefinition?.version === 2 || graph.script?.version === 2
    || graph.exposedInputs.some(pin => pin.dataType === 'list' || pin.dataType === 'stageObject')
    || graph.exposedOutputs.some(pin => pin.dataType === 'list' || pin.dataType === 'stageObject')
    || graph.nodes.some(node => ['getComponentState', 'setComponentState', 'getComponentEventValue', 'sendComponentMessage', 'eventComponentMessage', 'getComponentVariable', 'setComponentVariable', 'getStageObject', 'getCurrentStageObject', 'getStageObjectProperty', 'setStageObjectProperty', 'animateStageObject', 'hideStageObject'].includes(node.type)
      || node.pins.some(pin => pin.dataType === 'list' || pin.dataType === 'stageObject'));
  return uiContentMatches(project, component => !!component.scriptBehaviors?.some(behavior => behavior.version === 2 || behavior.builtin !== undefined || behavior.eventSources !== undefined
    || ['hide', 'timer', 'message'].includes(behavior.event)
    || Object.values(behavior.inputs).some(input => !['constant', 'component', 'parameter', 'value', 'previous', 'self'].includes(input.source)
      || input.source === 'constant' && typeof input.value === 'object')), { graph: graphUses });
}

const hasCancellation = (page?: { cancellation?: UiPageCancellation }) => page?.cancellation?.escape !== undefined || page?.cancellation?.backdrop !== undefined;
const hasPresetGraph = (graph: BlueprintGraph) => graph.nodes.some(node => node.type === 'playUiAnimationPreset');
const hasPresetPrefab = (prefab: UiPrefab) => prefab.graphs.some(hasPresetGraph);
const hasPresetSnapshot = (page?: { settings?: UiPageSettings; logic?: { graphs: BlueprintGraph[] }; prefabInstances?: UiPrefabInstance[] }) =>
  !!page && (hasCancellation(page.settings) || !!page.logic?.graphs.some(hasPresetGraph) || !!page.prefabInstances?.some(instance => hasPresetPrefab(instance.baseline)));

export function usesUiAnimationPresetFeatures(project: ProjectContent, before?: ProjectContent): boolean {
  if (project.blueprints !== before?.blueprints && project.blueprints?.some(hasPresetGraph) || project.timelinePresets !== before?.timelinePresets && project.timelinePresets?.some(hasPresetGraph)) return true;
  const { ui, extensions } = project;
  const priorUi = before?.ui;
  if (ui !== priorUi && (ui.animationPresets?.length || ui.pages !== priorUi?.pages && Object.values(ui.pages ?? {}).some(hasCancellation)
    || ui.instances !== priorUi?.instances && ui.instances?.some(instance => Object.values(instance.pages ?? {}).some(hasCancellation))
    || ui.customPages !== priorUi?.customPages && ui.customPages?.some(hasCancellation)
    || ui.prefabs !== priorUi?.prefabs && ui.prefabs?.some(hasPresetPrefab)
    || ui.prefabInstances !== priorUi?.prefabInstances && ui.prefabInstances?.some(instance => hasPresetPrefab(instance.baseline)))) return true;
  if (!extensions || extensions === before?.extensions) return false;
  return extensions.installed.some(item => item.development?.release.provides.some(resource => resource.kind === 'animationPreset') || item.resources.some(resource => resource.kind === 'animationPreset' || resource.kind === 'blueprint' && hasPresetGraph(resource.baseline)
    || resource.kind === 'page' && (hasPresetSnapshot(resource.baseline) || hasPresetSnapshot(resource.local))
    || resource.kind === 'gamePage' && (hasPresetSnapshot(resource.baseline) || hasCancellation(resource.baseline.page))
    || resource.kind === 'prefab' && hasPresetPrefab(resource.baseline)))
    || extensions.adoptions.some(item => hasPresetSnapshot(item.previous) || hasPresetSnapshot(item.previous.effective));
}

const interactionNodes = new Set<string>(uiInteractionNodeTypes);
const hasInteractionGraph = (graph: BlueprintGraph) => !!graph.actionModule || graph.nodes.some(node => interactionNodes.has(node.type));
const hasInteractionComponent = (component: UiComponent) => !!component.scriptBehaviors?.some(mount => mount.builtin?.type === uiClickStepsBuiltinType)
  || !!component.propertyControls && Object.values(component.propertyControls).some(control => !!control.stack);
const hasDialogActions = (definition?: UiPageInterface) => !!definition?.dialogActions?.length;
const isClickPlanResource = (resource: { kind: string }) => resource.kind === 'clickPlan';

function usesObjectReference(graph: BlueprintGraph): boolean {
  return graph.exposedInputs.some(pin => pin.dataType === 'uiObject') || graph.exposedOutputs.some(pin => pin.dataType === 'uiObject')
    || graph.nodes.some(node => isUiObjectBlueprintNode(node.type) || node.pins.some(pin => pin.dataType === 'uiObject'));
}

export function usesCreatorWorkflow(project: ProjectContent, before?: ProjectContent): boolean {
  if (usesStepEasing(project, before)) return true;
  const { ui } = project, previous = before?.ui;
  if (ui === previous && project.blueprints === before?.blueprints && project.timelinePresets === before?.timelinePresets && project.extensions === before?.extensions) return false;
  return uiContentMatches({
    ui: {
      components: ui.components !== previous?.components ? ui.components : undefined, instances: ui.instances !== previous?.instances ? ui.instances : undefined,
      customPages: ui.customPages !== previous?.customPages ? ui.customPages : undefined, prefabs: ui.prefabs !== previous?.prefabs ? ui.prefabs : undefined,
      prefabInstances: ui.prefabInstances !== previous?.prefabInstances ? ui.prefabInstances : undefined,
    },
    blueprints: project.blueprints !== before?.blueprints ? project.blueprints : undefined,
    timelinePresets: project.timelinePresets !== before?.timelinePresets ? project.timelinePresets : undefined,
    extensions: project.extensions !== before?.extensions ? project.extensions : undefined,
  }, component => !!component.transformInput?.stack, { graph: usesObjectReference });
}

export function usesUiInteractionFeatures(project: ProjectContent, before?: ProjectContent): boolean {
  const { ui, extensions } = project, prior = before?.ui;
  if (ui.clickPlans !== prior?.clickPlans && ui.clickPlans?.length || ui.pageInterfaces !== prior?.pageInterfaces && Object.values(ui.pageInterfaces ?? {}).some(hasDialogActions)
    || ui.confirmation !== prior?.confirmation && Object.values(ui.confirmation?.routes ?? {}).some(route => route?.when || route?.acceptActionId || route?.inputs && Object.keys(route.inputs).length)) return true;
  const changedExtensions = extensions !== before?.extensions ? extensions : undefined;
  if (changedExtensions && (changedExtensions.installed.some(item => item.manifest.provides.some(isClickPlanResource) || item.development?.release.provides.some(isClickPlanResource)
    || item.resources.some(resource => isClickPlanResource(resource) || resource.kind === 'page' && (hasDialogActions(resource.baseline.pageInterface) || hasDialogActions(resource.local?.pageInterface))
      || resource.kind === 'gamePage' && hasDialogActions(resource.baseline.pageInterface))) || changedExtensions.adoptions.some(item => hasDialogActions(item.previous.effective?.pageInterface)))) return true;
  if (ui === prior && project.blueprints === before?.blueprints && project.timelinePresets === before?.timelinePresets && !changedExtensions) return false;
  return uiContentMatches({
    ui: {
      components: ui.components !== prior?.components ? ui.components : undefined, customPages: ui.customPages !== prior?.customPages ? ui.customPages : undefined,
      instances: ui.instances !== prior?.instances ? ui.instances : undefined, prefabs: ui.prefabs !== prior?.prefabs ? ui.prefabs : undefined,
      prefabInstances: ui.prefabInstances !== prior?.prefabInstances ? ui.prefabInstances : undefined,
    },
    extensions: changedExtensions, blueprints: project.blueprints !== before?.blueprints ? project.blueprints : undefined,
    timelinePresets: project.timelinePresets !== before?.timelinePresets ? project.timelinePresets : undefined,
  }, hasInteractionComponent, { graph: hasInteractionGraph });
}

export function usesSystemPageFeatures(project: ProjectContent, before?: ProjectContent): boolean {
  const { ui } = project, previous = before?.ui;
  if (ui === previous && project.blueprints === before?.blueprints && project.timelinePresets === before?.timelinePresets && project.extensions === before?.extensions) return false;
  if (ui.systemPageNames !== previous?.systemPageNames && Object.keys(ui.systemPageNames ?? {}).length || ui.systemPageDefaults !== previous?.systemPageDefaults && Object.keys(ui.systemPageDefaults ?? {}).length) return true;
  const usesStoryStep = (plan: NonNullable<UiTheme['clickPlans']>[number]) => {
    for (const step of uiClickPlanRows(plan)) if (step.kind === 'playStory') return true;
    return false;
  };
  const extensions = project.extensions !== before?.extensions ? project.extensions : undefined;
  if (ui.clickPlans !== previous?.clickPlans && ui.clickPlans?.some(usesStoryStep) || extensions?.installed.some(pack => pack.resources.some(resource => resource.kind === 'clickPlan' && usesStoryStep(resource.baseline)))) return true;
  return uiContentMatches({ ui: {
    components: ui.components !== previous?.components ? ui.components : undefined, instances: ui.instances !== previous?.instances ? ui.instances : undefined,
    prefabs: ui.prefabs !== previous?.prefabs ? ui.prefabs : undefined, prefabInstances: ui.prefabInstances !== previous?.prefabInstances ? ui.prefabInstances : undefined,
    customPages: ui.customPages !== previous?.customPages ? ui.customPages : undefined,
  }, blueprints: project.blueprints !== before?.blueprints ? project.blueprints : undefined, timelinePresets: project.timelinePresets !== before?.timelinePresets ? project.timelinePresets : undefined, extensions },
  component => !!component.scriptBehaviors?.some(mount => mount.builtin?.type === 'systemPresenter'), { graph: graph => graph.nodes.some(node => node.type === 'playStory') });
}

function lineAuthoringCommand(raw: string) {
  const command = raw.trim().replace(/^[@／/]?动作\s*[:：]\s*/, '');
  return /^[@／/]?本句演出(?:\s|[:：]|$)/u.test(command) || commandUsesUniversalMotion(command) || /^[@／/]?(?:显示角色|显示视频)(?:\s|[:：])/u.test(command) && /(?:^|[，,；;：:\s])(?:立绘构图|构图|framingId|变换)\s*[=＝]/u.test(command);
}

function textUsesLineAuthoring(text: string) {
  if (!/本句演出|播放角色动画|动画关系|立绘构图|构图|framingId|变换/.test(text)) return false;
  for (const [row] of text.matchAll(/^[^\S\r\n]*[@／/][^\r\n]*/gmu)) if (lineAuthoringCommand(row)) return true;
  return false;
}

function lineAuthoringAction(action: StageAction): boolean {
  return action.kind === 'linePerformance' || action.kind === 'lineVoice' || action.kind === 'lineText' || action.kind === 'storyCue' || action.kind === 'show' && !!action.framingId || actionUsesUniversalMotion(action)
    || visualVariableFormatUsedInAction(action);
}

function lineAuthoringGraph(graph: BlueprintGraph) {
  const framingInputs = new Set(graph.links.filter(link => link.toPinId === 'framingId').map(link => link.toNodeId));
  return graph.nodes.some(node => {
    if (node.type === 'showCharacter' && (node.properties.framingId || node.pins.some(pin => pin.id === 'framingId' && pin.defaultValue) || framingInputs.has(node.id))) return true;
    if (node.type === 'sceneAction' && lineAuthoringCommand(String(node.properties.command ?? ''))) return true;
    if (node.type === 'savedAction' && typeof node.properties.action === 'string') {
      if (!/"(?:linePerformance|playActorMotion|lineVoice|lineText|storyCue|framingId|blend|variableModes|mode)"/.test(node.properties.action)) return false;
      try { return lineAuthoringAction(JSON.parse(node.properties.action)); } catch { return false; }
    }
    return nodeUsesUniversalMotion(node);
  });
}

export function usesLineAuthoring(project: ProjectContent, before?: ProjectContent): boolean {
  if (project.characters !== before?.characters && project.characters?.some(character => character.nonSpeakerAppearance !== undefined || character.framingPresets !== undefined || !!character.defaultFramingId || characterUsesUniversalMotion(character) || character.features?.some(feature => feature.actions?.some(lineAuthoringAction)))) return true;
  if (project.nodes !== before?.nodes && project.nodes?.some(node => node.kind === 'passage' && node.lines.some(line => line.actions.some(lineAuthoringAction)))) return true;
  if (project.scenes !== before?.scenes && project.scenes?.some(scene => scene.entryActions?.some(lineAuthoringAction)) || project.effects !== before?.effects && project.effects?.some(effect => effect.actions?.some(lineAuthoringAction) || effect.commands.some(lineAuthoringCommand))) return true;
  if (project.scriptText !== before?.scriptText && project.scriptText && textUsesLineAuthoring(project.scriptText.content)) return true;
  if (project.ui === before?.ui && project.blueprints === before?.blueprints && project.timelinePresets === before?.timelinePresets && project.extensions === before?.extensions) return false;
  return uiContentMatches({ui:project.ui !== before?.ui ? project.ui : {}, blueprints:project.blueprints !== before?.blueprints ? project.blueprints : undefined, timelinePresets:project.timelinePresets !== before?.timelinePresets ? project.timelinePresets : undefined, extensions:project.extensions !== before?.extensions ? project.extensions : undefined}, () => false, {graph:lineAuthoringGraph});
}

export function usesActorMotionComposition(project: ProjectContent): boolean {
  return !!project.characters?.some(character => character.actorMotions?.some(motion => motion.composition !== undefined));
}

function commandUsesActorShowRotation(source: string) {
  if (!/"(?:旋转|rotation)"/u.test(source)) return false;
  const command = source.trim().replace(/^[@／/]?\s*动作\s*[:：]\s*/, '');
  const match = /^[@／/]?\s*([^:：]+)[:：](.*)$/u.exec(command);
  if (!match) return false;
  const signature = commandSignature(match[1].trim());
  if (signature?.name !== '显示角色') return false;
  try {
    const transform = argumentText(bindArguments(match[2], signature.parameters).values[signature.parameters.findIndex(field => field.name === '变换')]);
    return !!transform && parseTransformText(transform, actorTransformFields).rotation !== undefined;
  } catch { return false; }
}

function textUsesActorShowRotation(source: string) {
  return /"(?:旋转|rotation)"/u.test(source) && source.split(/\r?\n/u).some(line => /^\s*[@／/]/u.test(line) && commandUsesActorShowRotation(line));
}

function actionUsesActorShowRotation(action: StageAction | undefined): boolean {
  return action?.kind === 'show' ? typeof action.rotation === 'number' && Number.isFinite(action.rotation)
    : action?.kind === 'linePerformance' && Array.isArray(action.cues) && action.cues.some(cue => actionUsesActorShowRotation(cue.action));
}

function graphUsesActorShowRotation(graph: BlueprintGraph) {
  const inputs = new Set(graph.links.filter(link => link.toPinId === 'rotation').map(link => link.toNodeId));
  return graph.nodes.some(node => {
    if (node.type === 'showCharacter') return !!(node.properties.rotation ?? node.pins.find(pin => pin.id === 'rotation')?.defaultValue) || inputs.has(node.id);
    if (node.type === 'sceneAction') return commandUsesActorShowRotation(String(node.properties.command ?? ''));
    if (node.type !== 'savedAction' || typeof node.properties.action !== 'string' || !node.properties.action.includes('"rotation"')) return false;
    try { return actionUsesActorShowRotation(JSON.parse(node.properties.action)); } catch { return false; }
  });
}

function usesActorShowRotation(project: ProjectContent, before?: ProjectContent) {
  if (project.nodes !== before?.nodes && project.nodes?.some(node => node.kind === 'passage' && node.lines.some(line => line.actions.some(actionUsesActorShowRotation)))) return true;
  if (project.scenes !== before?.scenes && project.scenes?.some(scene => scene.entryActions?.some(actionUsesActorShowRotation))) return true;
  if (project.characters !== before?.characters && project.characters?.some(character => character.features?.some(feature => feature.actions?.some(actionUsesActorShowRotation)) || character.actorMotions?.some(motion => motion.composition?.sheet.cues.some(cue => actionUsesActorShowRotation(cue.action))))) return true;
  if (project.effects !== before?.effects && project.effects?.some(effect => effect.actions?.some(actionUsesActorShowRotation) || effect.commands.some(commandUsesActorShowRotation))) return true;
  if (project.scriptText !== before?.scriptText && project.scriptText && textUsesActorShowRotation(project.scriptText.content)) return true;
  if (project.ui === before?.ui && project.blueprints === before?.blueprints && project.timelinePresets === before?.timelinePresets && project.extensions === before?.extensions) return false;
  return uiContentMatches({ ui: project.ui !== before?.ui ? project.ui : {}, blueprints: project.blueprints !== before?.blueprints ? project.blueprints : undefined, timelinePresets: project.timelinePresets !== before?.timelinePresets ? project.timelinePresets : undefined, extensions: project.extensions !== before?.extensions ? project.extensions : undefined }, () => false, { graph: graphUsesActorShowRotation });
}

function usesManagedListsOrImageMode(project: ProjectContent) {
  return uiContentMatches(project, component => component.imageMode !== undefined || component.selector?.itemTextColor !== undefined || component.selector?.itemFontSize !== undefined || !!component.scriptBehaviors?.some(behavior => behavior.builtin && isManagedListType(behavior.builtin.type)));
}

function usesFlowInvestigationAuthoring(project: ProjectContent): boolean {
  return !!project.gamePresets?.some(preset => preset.scene !== undefined)
    || !!project.extensions?.installed.some(extension => extension.resources.some(resource => resource.kind === 'gamePreset' && resource.baseline.scene !== undefined))
    || uiContentMatches(project, component => !!component.scriptBehaviors?.some(mount => mount.builtin?.type === uiScrollbarType));
}

function usesSceneInteractionCalls(project: ProjectContent): boolean {
  const storyType = (value: Pick<UiValueStack, 'type' | 'itemType'> | undefined) => value?.type === 'story' || value?.itemType === 'story';
  const definition = (value?: UiPageInterface) => value && [...value.inputs, ...value.outputs].some(port => port.dataType === 'story');
  const plan = (value: UiClickPlan) => value.inputs?.some(storyType) || value.outputs?.some(storyType)
    || [...uiClickPlanRows(value)].some(step => uiClickStepValues(step).some(([, stack]) => storyType(stack)));
  const preset = (value: GamePreset) => value.scene?.version === 2;
  const { ui, extensions } = project;
  return !!project.gamePresets?.some(preset) || Object.values(ui.pageInterfaces ?? {}).some(definition)
    || !!ui.clickPlans?.some(plan) || Object.values(ui.confirmation?.routes ?? {}).some(route => Object.values(route?.inputs ?? {}).some(storyType))
    || !!extensions?.installed.some(installation => installation.resources.some(resource => resource.kind === 'gamePreset' && preset(resource.baseline)
      || resource.kind === 'clickPlan' && plan(resource.baseline) || resource.kind === 'gamePage' && definition(resource.baseline.pageInterface)
      || resource.kind === 'page' && (definition(resource.baseline.pageInterface) || definition(resource.local?.pageInterface))))
    || !!extensions?.adoptions.some(adoption => definition(adoption.previous.effective?.pageInterface))
    || uiContentMatches(project, component => Object.values(component.propertyControls ?? {}).some(control => storyType(control.stack)), {
      graph: graph => [...graph.exposedInputs, ...graph.exposedOutputs].some(pin => pin.dataType === 'story')
        || graph.nodes.some(node => node.pins.some(pin => pin.dataType === 'story')),
    });
}

function usesGameRuntime(project: ProjectContent): boolean {
  return project.gameRuntime !== undefined || uiContentMatches(project, component => component.dialogueIndicator?.parameterId !== undefined || component.selector?.optionsSource !== undefined);
}

function usesPersistentUi(project: ProjectContent): boolean {
  return project.gameRuntime?.pageId !== undefined || project.gameRuntime?.objects.some(object => object.uiObjectId !== undefined) === true;
}

function usesCharacterVolumeList(project: ProjectContent): boolean {
  return project.gameRuntime?.objects.some(object => object.components.some(component => component.builtin?.type === 'characterVolumeList')) === true;
}

function usesHeadingParameters(project: ProjectContent): boolean {
  return [project.chapters, project.scenes, project.nodes].some(owners => owners?.some(owner => owner.headingParameters !== undefined))
    || !!project.scriptText && textUsesHeadingParameters(project.scriptText.content);
}

export function usesLocalComponentSources(project: ProjectContent): boolean {
  const plan = (value: UiClickPlan) => value.outputs?.some(port => uiValueStackUsesContent(port.value))
    || [...uiClickPlanRows(value)].some(step => uiClickStepValues(step).some(([, stack]) => uiValueStackUsesContent(stack)));
  return !!project.ui.clickPlans?.some(plan)
    || Object.values(project.ui.confirmation?.routes ?? {}).some(route => uiValueStackUsesContent(route?.when) || Object.values(route?.inputs ?? {}).some(stack => uiValueStackUsesContent(stack)))
    || !!project.extensions?.installed.some(installation => installation.resources.some(resource => resource.kind === 'clickPlan' && plan(resource.baseline)))
    || uiContentMatches(project, component => component.stageDisplay?.source === 'story' || uiValueStackUsesContent(component.transformInput?.stack)
      || Object.values(component.propertyControls ?? {}).some(control => uiValueStackUsesContent(control.stack)));
}

export function usesUiComponentContexts(project: ProjectContent): boolean {
  const graphDefinitions = new Map([...(project.blueprints ?? []), ...(project.timelinePresets ?? [])].map(graph => [graph.id, graph]));
  const plans = new Map(project.ui.clickPlans?.map(plan => [plan.id, plan]));
  const componentsUse = (components: readonly UiComponent[] | undefined, localGraphs: readonly BlueprintGraph[] = [], confirmation = false) => {
    if (!components?.length) return false;
    const definitions = localGraphs.length ? new Map([...graphDefinitions, ...localGraphs.map(graph => [graph.id, graph] as const)]) : graphDefinitions;
    const roles = new Set(componentSystemRoles(components, true));
    return components.some(component => uiComponentUsesCrossPageContext(component, roles)
      || !confirmation && component.page !== 'messageBox' && !roles.has('messageBox') && Object.values(component.propertyControls ?? {}).some(control => uiValueStackUsesContent(control.stack, 'confirmation'))
      || component.scriptBehaviors?.some(mount => {
      const planId = uiClickMountPlanId(mount), plan = planId && plans.get(planId);
      if (plan && [...uiClickPlanRows(plan)].some(step => step.kind === 'builtin' && uiComponentUsesCrossPageContext({ ...component, action: step.action }, roles))) return true;
      const routes = mount.definition && definitions.get(mount.graphId)?.componentDefinition?.routes;
      return !!routes && Object.entries(routes).some(([field, route]) => !!mount.inputs?.[field]
        && uiComponentUsesCrossPageContext({ ...component, controller: { version: 1, routes: [{ ...route, targetId: component.id }] } }, roles));
    }));
  };
  const prefabUses = (prefab: UiPrefab) => componentsUse(prefab.components, prefab.graphs);
  const pageUses = (page?: { components?: UiComponent[]; logic?: { graphs: BlueprintGraph[] }; prefabInstances?: UiPrefabInstance[]; modal?: boolean; opening?: { presentation?: string; wait?: boolean; input?: string } }) => !!page
    && (componentsUse(page.components, page.logic?.graphs, page.opening?.presentation === 'overlay' && page.opening.wait !== false && (page.opening.input ?? (page.modal === false ? 'controls' : 'block')) === 'block') || page.prefabInstances?.some(instance => prefabUses(instance.baseline)));
  const { ui, extensions } = project;
  const crossDialogue = (pageId: unknown) => typeof pageId === 'string' && !pageId.startsWith('ui:')
    && !!ui.customPages?.some(page => page.id === pageId && !componentSystemRoles(page.components, true).includes('say'));
  return [...graphDefinitions.values()].some(graph => graph.nodes.some(node => node.type === 'playStory' && crossDialogue(node.properties.dialoguePageId)))
    || !!ui.clickPlans?.some(plan => [...uiClickPlanRows(plan)].some(step => step.kind === 'playStory' && crossDialogue(step.dialoguePageId)))
    || componentsUse(ui.components) || !!ui.instances?.some(pageUses) || !!ui.customPages?.some(pageUses)
    || !!ui.prefabs?.some(prefabUses) || !!ui.prefabInstances?.some(instance => prefabUses(instance.baseline))
    || !!extensions?.installed.some(installation => installation.resources.some(resource =>
      resource.kind === 'page' && (pageUses(resource.baseline) || pageUses(resource.local))
      || resource.kind === 'gamePage' && (pageUses(resource.baseline.page) || resource.baseline.prefabInstances?.some(instance => prefabUses(instance.baseline)))
      || resource.kind === 'prefab' && prefabUses(resource.baseline)))
    || !!extensions?.adoptions.some(adoption => pageUses(adoption.previous) || pageUses(adoption.previous.effective));
}

export function usesEditableDialogs(project: ProjectContent): boolean {
  const uses = (definition?: UiPageInterface) => definition?.confirmationAdapter !== undefined;
  const pageUses = (page?: { pageInterface?: UiPageInterface }) => uses(page?.pageInterface);
  return Object.values(project.ui.pageInterfaces ?? {}).some(uses)
    || !!project.extensions?.installed.some(extension => extension.resources.some(resource => resource.kind === 'page' && (pageUses(resource.baseline) || pageUses(resource.local)) || resource.kind === 'gamePage' && pageUses(resource.baseline)))
    || !!project.extensions?.adoptions.some(adoption => pageUses(adoption.previous.effective));
}

export function usesStoryEntry(project: ProjectContent): boolean {
  return uiContentMatches(project, component => component.newGame !== undefined, { graph: graph => graph.nodes.some(node => node.type === 'startGame' || node.type === 'playStory' && (node.properties.targetKind !== undefined || node.properties.entryTransition !== undefined)) })
    || !!project.ui.clickPlans?.some(plan => [...uiClickPlanRows(plan)].some(step => step.kind === 'builtin' && step.newGame !== undefined || step.kind === 'playStory' && (step.entry !== undefined || step.transition !== undefined)));
}

export function usesUiActionSlots(project: ProjectContent): boolean {
  const usesPlan = (plan: UiClickPlan) => [...uiClickPlanRows(plan)].some(step => step.kind === 'sequence' || step.kind === 'noop'
    || step.kind === 'dialog' && !!step.confirms || step.kind === 'builtin' && step.newGame?.resetParameters === false
    || (step.kind === 'condition' || step.kind === 'dialog') && step.branches?.some(branch => branch.steps.some(child => (child.kind === 'condition' || child.kind === 'dialog') && child.branches?.length)));
  return uiContentMatches(project, component => component.newGame?.resetParameters === false, { graph: graph => graph.nodes.some(node => node.type === 'startGame' && node.properties.resetParameters === false) })
    || !!project.ui.clickPlans?.some(usesPlan)
    || !!project.extensions?.installed.some(installation => installation.resources.some(resource => resource.kind === 'clickPlan' && usesPlan(resource.baseline)));
}

export function usesPageCallableMetadata(project: ProjectContent): boolean {
  const pageUses = (page?: { pageInterface?: UiPageInterface }) => page?.pageInterface?.callable !== undefined;
  return Object.values(project.ui.pageInterfaces ?? {}).some(definition => definition.callable !== undefined)
    || uiContentMatches(project, () => false, { graph: graph => graph.actionModule?.category !== undefined })
    || !!project.extensions?.installed.some(extension => extension.resources.some(resource =>
      resource.kind === 'page' && (pageUses(resource.baseline) || pageUses(resource.local)) || resource.kind === 'gamePage' && pageUses(resource.baseline)))
    || !!project.extensions?.adoptions.some(adoption => pageUses(adoption.previous.effective));
}

export function usesAudioSources(project: ProjectContent): boolean {
  return uiContentMatches(project, component => component.audioSource !== undefined, { graph: graph => graph.nodes.some(node => ['playAudio', 'pauseAudio', 'stopAudio'].includes(node.type)) });
}

export function usesDirectGameData(project: ProjectContent): boolean {
  const reads = (stack?: UiValueStack) => !!stack && uiValueSourceAtoms(stack.base).some(atom => atom.kind === 'gameData');
  const plan = (value: UiClickPlan) => value.outputs?.some(port => reads(port.value))
    || [...uiClickPlanRows(value)].some(step => uiClickStepValues(step).some(([, stack]) => reads(stack)));
  return !!project.ui.clickPlans?.some(plan)
    || Object.values(project.ui.confirmation?.routes ?? {}).some(route => reads(route?.when) || Object.values(route?.inputs ?? {}).some(reads))
    || !!project.extensions?.installed.some(item => item.resources.some(resource => resource.kind === 'clickPlan' && plan(resource.baseline)))
    || uiContentMatches(project, component => reads(component.transformInput?.stack) || Object.values(component.propertyControls ?? {}).some(control => reads(control.stack)), {
      graph: graph => graph.nodes.some(node => node.type === 'getGameData'),
    });
}

function usesEditorPages(project: ProjectContent): boolean {
  return !!(project.editorPages?.length || project.gamePresets?.some(preset => preset.editorPageId)
    || project.extensions?.installed.some(extension => extension.resources.some(resource => resource.kind === 'editorPage' || resource.kind === 'gamePreset' && resource.baseline.editorPageId)));
}

function usesUiConfirmationIncremental(project: ProjectContent, before?: ProjectContent): boolean {
  if (!before) return usesUiConfirmationFeatures(project);
  const changed = <Key extends keyof ProjectContent>(key: Key): ProjectContent[Key] | undefined => project[key] !== before[key] ? project[key] : undefined;
  return usesUiConfirmationFeatures({
    ui: changed('ui') ?? {},
    blueprints: changed('blueprints'),
    timelinePresets: changed('timelinePresets'),
    extensions: changed('extensions'),
    gameFlow: changed('gameFlow'),
    nodes: changed('nodes'),
    scenes: changed('scenes'),
    effects: changed('effects'),
    characters: changed('characters'),
  }, project.ui.pageInterfaces);
}

function usesFormat11(project: ProjectContent): boolean {
  const { ui, extensions } = project;
  const extendedPage = (page?: { components?: UiComponent[]; logic?: { graphs: BlueprintGraph[] }; prefabInstances?: unknown[] }) =>
    !!(page?.prefabInstances?.length || page?.components?.some(component => component.scriptBehaviors?.length) || page?.logic?.graphs.some(graph => graph.script));
  return [...(project.blueprints ?? []), ...(project.timelinePresets ?? [])].some(graph => !!graph.script)
    || [...(ui.components ?? []), ...(ui.instances ?? []).flatMap(instance => instance.components), ...(ui.customPages ?? []).flatMap(page => page.components)].some(component => !!component.scriptBehaviors?.length)
    || !!extensions?.installed.some(item => !!item.development || item.resources.some(resource => resource.kind === 'blueprint' && !!resource.baseline.script || resource.kind === 'page' && [resource.baseline, resource.local].some(extendedPage)))
    || !!extensions?.adoptions.some(item => extendedPage(item.previous) || extendedPage(item.previous.effective))
    || !!(ui.prefabs?.length || ui.prefabInstances?.length || extensions?.installed.some(item => item.resources.some(resource => resource.kind === 'prefab')));
}

function usesFormat5(project: ProjectContent): boolean {
  if (usesStageViewport(project.ui)) return true;
  const { extensions } = project;
  if (!extensions) return false;
  for (const item of extensions.installed) {
    if (item.manifest.bindings.some(binding => binding.access === 'readWrite' || ['image', 'audio', 'video'].includes(binding.type))) return true;
    if (item.resources.some(resource => resource.kind === 'page' && (resource.baseline.settings.stageViewport !== undefined || resource.local?.settings.stageViewport !== undefined))) return true;
  }
  return extensions.adoptions.some(({ previous }) => previous.settings?.stageViewport !== undefined || previous.effective?.settings.stageViewport !== undefined);
}

function usesStageAction(project: ProjectContent, bound: (action: StageAction) => boolean): boolean {
  return !!(project.nodes?.some(node => node.kind === 'passage' && node.lines.some(line => line.actions.some(bound)))
    || project.effects?.some(effect => effect.actions?.some(bound)) || project.scenes?.some(scene => scene.entryActions?.some(bound))
    || project.characters?.some(character => character.features?.some(feature => feature.actions?.some(bound))));
}

function usesObjectActionEvents(project: ProjectContent, field: 'afterBlueprintId' | 'afterBlueprintInputs'): boolean {
  return usesStageAction(project, action => 'afterBlueprintId' in action && action[field] !== undefined);
}

function usesSceneBehavior(traits: Partial<SceneTraits>) {
  return traits.rotation !== undefined || traits.scale !== undefined || traits.shape !== undefined || traits.control !== undefined
    || traits.enterBlueprintId !== undefined || traits.leaveBlueprintId !== undefined;
}

export function sceneWorldFormat(project: Pick<ProjectContent, 'scenePrefabs' | 'scenes'>) {
  const prefabs = new Map(project.scenePrefabs?.map(prefab => [prefab.id, prefab.traits]));
  for (const traits of prefabs.values()) if (usesSceneBehavior(traits)) return sceneBehaviorProjectFormat;
  for (const scene of project.scenes ?? []) {
    let movers = 0;
    for (const object of scene.objects ?? []) {
      if (usesSceneBehavior(object.overrides)) return sceneBehaviorProjectFormat;
      const speed = object.overrides.speed ?? (object.prefabId ? prefabs.get(object.prefabId)?.speed : undefined);
      if (speed && speed > 0 && ++movers > 1) return sceneBehaviorProjectFormat;
    }
  }
  return sceneWorldProjectFormat;
}

export const PROJECT_FORMAT_RULES: readonly ProjectFormatRule<ProjectContent, ProjectFormatVersion>[] = deepFreezeCatalog([
  { id: 'format.63.tableList', format: tableListProjectFormat, includeInWorkflow: true, branches: ['ui', 'extensions'],
    detects: project => uiContentMatches(project, component => !!(component.tableControl || component.tableRepeat?.pageSize || component.tableRepeat?.filterFieldId)),
    message: '此作品使用了数据表分页列表，需要工程格式 63。请使用支持该格式的编辑器。' },
  { id: 'format.62.tableRowReference', format: tableRowReferenceProjectFormat, includeInWorkflow: true, branches: ['dataTables', 'blueprints', 'timelinePresets', 'extensions', 'ui'],
    detects: project => !!project.dataTables?.some(table => table.structure.columns.some(column => column.type === 'tableRow'))
      || uiContentMatches(project, () => false, { graph: graph => graph.nodes.some(node => isDataTableNode(node.type) && node.properties.columnType === 'tableRow') }),
    message: '此作品使用了数据表行引用，需要工程格式 62。请使用支持该格式的编辑器。' },
  { id: 'format.61.sceneInteractionObject', format: sceneInteractionObjectProjectFormat, includeInWorkflow: true, branches: ['nodes'],
    detects: project => !!project.nodes?.some(node => node.kind === 'interaction' && node.hotspots.some(hotspot => hotspot.objectTarget?.kind === 'scene')),
    message: '此作品使用了互动区域的场景对象绑定，需要工程格式 61。请使用支持该格式的编辑器。' },
  { id: 'format.60.dataTables', format: dataTableProjectFormat, includeInWorkflow: true, branches: ['dataTables', 'ui', 'blueprints', 'timelinePresets', 'extensions'],
    detects: project => !!project.dataTables?.length || uiContentMatches(project, component => !!component.tableRepeat || !!component.tableFieldId,
      { graph: graph => graph.nodes.some(node => isDataTableNode(node.type)) }),
    message: '此作品使用玩法数据表，需要工程格式 60。请使用支持该格式的编辑器。' },
  { id: 'format.59.exploration', format: explorationProjectFormat, includeInWorkflow: true, branches: ['nodes'],
    detects: project => !!project.nodes?.some(node => node.kind === 'exploration'),
    message: '此作品使用自由探索节点，需要工程格式 59。请使用支持该格式的编辑器。' },
  { id: 'format.58.sceneBehavior', format: sceneBehaviorProjectFormat, includeInWorkflow: true, branches: ['scenes', 'scenePrefabs'],
    detects: project => sceneWorldFormat(project) === sceneBehaviorProjectFormat,
    message: '此作品使用场景变换、碰撞形状、多对象移动或触发蓝图，需要工程格式 58。请使用支持该格式的编辑器。' },
  { id: 'format.57.sceneWorld', format: sceneWorldProjectFormat, includeInWorkflow: true, branches: [],
    detects: (project, before) => !!project.scenePrefabs?.length
      || project.scenes !== before?.scenes && !!project.scenes?.some(scene => scene.objects?.length || scene.movement)
      || project.storyObjects !== before?.storyObjects && !!project.storyObjects?.some(({ target }) => target.kind === 'scene' && target.entityId !== undefined),
    message: '此作品使用场景对象或场景预制体，需要工程格式 57。请使用支持该格式的编辑器。' },
  { id: 'format.56.blueprintInputBindings', format: blueprintInputBindingsProjectFormat, includeInWorkflow: true, branches: ['nodes', 'effects', 'scenes', 'characters', 'gameFlow'],
    detects: project => usesStageAction(project, action => action.kind === 'blueprint' && !!Object.keys(action.inputBindings ?? {}).length)
      || !!project.gameFlow && [...project.gameFlow.beforeTitle.steps, ...project.gameFlow.beforeNewGame].some(step => step.kind === 'blueprint' && Object.keys(step.inputBindings ?? {}).length > 0),
    message: '此作品使用故事参数作为蓝图输入，需要工程格式 56。请使用支持该格式的编辑器。' },
  { id: 'format.55.storyBlueprintOutputs', format: storyBlueprintOutputsProjectFormat, includeInWorkflow: true, branches: ['nodes', 'effects', 'scenes', 'characters'], detects: project => usesStageAction(project, action => action.kind === 'blueprint' && !!Object.keys(action.outputs ?? {}).length), message: '此作品在剧情演出中接收蓝图结果，需要工程格式 55。请使用支持该格式的编辑器。' },
  { id: 'format.54.startupBlueprintOutputs', format: startupBlueprintOutputsProjectFormat, includeInWorkflow: true, branches: ['gameFlow'], detects: project => !!project.gameFlow && [...project.gameFlow.beforeTitle.steps, ...project.gameFlow.beforeNewGame].some(step => step.kind === 'blueprint' && Object.keys(step.outputs ?? {}).length > 0), message: '此作品在开场流程中接收蓝图结果，需要工程格式 54。请使用支持该格式的编辑器。' },
  { id: 'format.53.storyObjects', format: storyObjectsProjectFormat, includeInWorkflow: true, branches: ['storyObjects'], detects: project => !!project.storyObjects?.length, message: '此作品为场景、角色或道具添加了在场组件，需要工程格式 53。请使用支持该格式的编辑器。' },
  { id: 'format.52.objectEventInputs', format: objectEventInputsProjectFormat, includeInWorkflow: true, branches: ['nodes', 'effects', 'scenes', 'characters'], detects: project => usesObjectActionEvents(project, 'afterBlueprintInputs'), message: '此作品为对象事件单独设置了蓝图参数，需要工程格式 52。请使用支持该格式的编辑器。' },
  { id: 'format.51.objectActionEvent', format: objectActionEventProjectFormat, includeInWorkflow: true, branches: ['nodes', 'effects', 'scenes', 'characters'], detects: project => usesObjectActionEvents(project, 'afterBlueprintId'), message: '此作品使用了对象指令后的自动蓝图，需要工程格式 51。请使用支持该格式的编辑器。' },
  { id: 'format.50.interactionObject', format: interactionObjectProjectFormat, includeInWorkflow: true, branches: ['nodes'], detects: project => !!project.nodes?.some(node => node.kind === 'interaction' && node.hotspots.some(hotspot => hotspot.objectTarget !== undefined)), message: '此作品使用了互动区域的舞台对象绑定，需要工程格式 50。请使用支持该格式的编辑器。' },
  { id: 'format.49.directGameData', format: directGameDataProjectFormat, includeInWorkflow: true, branches: ['ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesDirectGameData, message: '此作品直接读取游戏运行数据，需要工程格式49。请使用支持该格式的编辑器。' },
  { id: 'format.48.audioSources', format: audioSourceProjectFormat, includeInWorkflow: true, branches: ['ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesAudioSources, message: '此作品使用了通用音频播放组件，需要工程格式48。请使用支持该格式的编辑器。' },
  { id: 'format.47.pageCallable', format: pageCallableProjectFormat, includeInWorkflow: true, branches: ['ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesPageCallableMetadata, message: '此作品使用了界面调用信息或动作分类，需要工程格式47。请使用支持该格式的编辑器。' },
  { id: 'format.46.uiActionSlots', format: uiActionSlotsProjectFormat, includeInWorkflow: true, branches: ['ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesUiActionSlots, message: '此作品使用了嵌套点击动作、单次操作确认或保留本局参数的新游戏，需要工程格式46。请使用支持该格式的编辑器。' },
  { id: 'format.45.storyEntry', format: storyEntryProjectFormat, includeInWorkflow: true, branches: ['ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesStoryEntry, message: '此作品使用了统一剧情入口或可配置的新游戏初始化，需要工程格式45。请使用支持该格式的编辑器。' },
  { id: 'format.44.editableDialogs', format: editableDialogProjectFormat, includeInWorkflow: true, branches: ['ui', 'extensions'], detects: usesEditableDialogs, message: '此作品使用了可编辑弹窗接口与确认调用映射，需要工程格式44。请使用支持该格式的编辑器。' },
  { id: 'format.43.uiComponentContext', format: uiComponentContextProjectFormat, includeInWorkflow: true, branches: ['ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesUiComponentContexts, message: '此作品使用了可跨页面组合的界面组件，需要工程格式43。请使用支持该格式的编辑器。' },
  { id: 'format.42.localComponentSources', format: localComponentSourcesProjectFormat, includeInWorkflow: true, branches: ['ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesLocalComponentSources, message: '此作品使用了组件自身的动态文字或演出来源，需要工程格式42。请使用支持该格式的编辑器。' },
  { id: 'format.41.structuredStory', format: structuredStoryProjectFormat, includeInWorkflow: true, branches: ['nodes', 'scriptText'], detects: usesStructuredStory, message: '此作品使用了有范围的剧本调用或结构化分支，需要工程格式41。请使用支持该格式的编辑器。' },
  { id: 'format.40.characterVolumeList', format: characterVolumeListProjectFormat, includeInWorkflow: true, branches: ['gameRuntime'], detects: usesCharacterVolumeList, message: '此作品使用了角色音量管理列表，需要工程格式40。请使用支持该格式的编辑器。' },
  { id: 'format.39.persistentUi', format: persistentUiProjectFormat, includeInWorkflow: true, branches: ['gameRuntime'], detects: usesPersistentUi, message: '此作品使用了常驻界面对象，需要工程格式39。请使用支持该格式的编辑器。' },
  { id: 'format.38.gameRuntime', format: gameRuntimeProjectFormat, includeInWorkflow: true, branches: ['gameRuntime', 'ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesGameRuntime, message: '此作品使用了游戏运行组件或参数化对白提示，需要工程格式38。请使用支持该格式的编辑器。' },
  { id: 'format.37.headingParameters', format: headingParametersProjectFormat, includeInWorkflow: true, branches: ['chapters', 'scenes', 'nodes', 'scriptText'], detects: usesHeadingParameters, message: '此作品使用了目录自定义参数，需要工程格式37。请使用支持该格式的编辑器。' },
  { id: 'format.36.sceneInteraction', format: sceneInteractionProjectFormat, includeInWorkflow: true, branches: ['gamePresets', 'ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesSceneInteractionCalls, message: '此作品使用了场景交互操作或剧情位置参数，需要工程格式 36。请使用支持该格式的编辑器。' },
  { id: 'format.35.editorPages', format: editorPageProjectFormat, includeInWorkflow: false, branches: ['editorPages', 'gamePresets', 'extensions'], detects: usesEditorPages, message: '此作品使用了具名编辑页，需要工程格式 35。请使用支持该格式的编辑器。' },
  { id: 'format.34.flowInvestigation', format: flowInvestigationAuthoringFormat, includeInWorkflow: true, branches: ['gamePresets', 'ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesFlowInvestigationAuthoring, message: '此作品使用了调查场景编辑或独立滚动条组件，需要工程格式 34。请使用支持该格式的编辑器。' },
  { id: 'format.33.uiComponentRegion', format: uiComponentRegionFormat, includeInWorkflow: true, branches: ['ui', 'extensions'], detects: project => uiContentMatches(project, component => component.region !== undefined), message: '此作品使用了组件自定义区域，需要工程格式 33。请使用支持该格式的编辑器。' },
  { id: 'format.32.managedUiList', format: managedUiListFormat, includeInWorkflow: true, branches: ['ui', 'extensions'], detects: usesManagedListsOrImageMode, message: '此作品使用了列表功能组件、新版图像配置或下拉选项外观，需要工程格式 32。请使用支持该格式的编辑器。' },
  { id: 'format.31.actorShowRotation', format: actorShowRotationFormat, includeInWorkflow: true, branches: ['nodes', 'scenes', 'characters', 'effects', 'scriptText', 'ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesActorShowRotation, message: '此作品使用了显示角色的旋转，需要工程格式 31。请使用支持该格式的编辑器。' },
  { id: 'format.30.actorMotionComposition', format: actorMotionCompositionFormat, includeInWorkflow: true, branches: ['characters'], detects: usesActorMotionComposition, message: '此作品使用了角色动画的多对象编排，需要工程格式 30。请使用支持该格式的编辑器。' },
  { id: 'format.29.lineAuthoring', format: lineAuthoringProjectFormat, includeInWorkflow: true, branches: ['characters', 'nodes', 'scenes', 'effects', 'scriptText', 'ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesLineAuthoring, message: '此作品使用了本句演出、角色构图、非发言外观或新版动画绑定，需要工程格式 29。请使用支持该格式的编辑器。' },
  { id: 'format.28.systemPages', format: systemPagesProjectFormat, includeInWorkflow: true, branches: ['ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesSystemPageFeatures, message: '此作品使用了系统界面名称、默认页面、系统呈现组件或播放剧情，需要工程格式 28。请使用支持该格式的编辑器。' },
  { id: 'format.26.creatorWorkflow', format: creatorWorkflowProjectFormat, includeInWorkflow: true, branches: ['ui', 'nodes', 'scenes', 'characters', 'effects', 'textPresets', 'blueprints', 'timelinePresets', 'extensions'], detects: usesCreatorWorkflow, message: '此作品使用了对象的组件引用、动态整组界面变换或瞬切关键帧，需要工程格式 26。请使用支持该格式的编辑器。' },
  { id: 'format.25.uiInteraction', format: uiInteractionProjectFormat, includeInWorkflow: true, branches: ['ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesUiInteractionFeatures, message: '此作品使用了按钮步骤、动态属性来源、动作模块或多结果弹窗，需要工程格式 25。请使用支持该格式的编辑器。' },
  { id: 'format.24.uiAnimationPreset', format: uiAnimationPresetProjectFormat, includeInWorkflow: true, branches: ['ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesUiAnimationPresetFeatures, message: '此作品使用了通用界面动画预设或页面取消方式覆盖，需要工程格式 24。请使用支持该格式的编辑器。' },
  { id: 'format.23.componentV2', format: componentV2ProjectFormat, includeInWorkflow: true, branches: ['minigames', 'ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesComponentV2Features, message: '此作品使用了第二版组件、多事件、实例状态或舞台对象试点，需要工程格式 23。请使用支持该格式的编辑器。' },
  { id: 'format.22.uiConfirmation', format: uiConfirmationProjectFormat, includeInWorkflow: true, branches: ['ui', 'blueprints', 'timelinePresets', 'extensions', 'gameFlow', 'nodes', 'scenes', 'effects', 'characters'], detects: usesUiConfirmationIncremental, message: '此作品使用了自定义确认框、界面变换或组件显隐与启停，需要工程格式 22。请使用支持该格式的编辑器。' },
  { id: 'format.21.uiPolish', format: uiPolishProjectFormat, includeInWorkflow: false, branches: ['gamePresets', 'nodes', 'ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesUiPolishFeatures, message: '此作品使用了可视化页面接线节点或扩展玩法填写页，需要工程格式 21。请使用支持该格式的编辑器。' },
  { id: 'format.20.uiPageMedia', format: uiPageMediaProjectFormat, includeInWorkflow: false, branches: ['ui', 'extensions'], detects: project => uiContentMatches(project, component => component.dialogueIndicator !== undefined), message: '此作品使用了页面音乐或对白继续提示组件，需要工程格式 20。请使用支持该格式的编辑器。' },
  { id: 'format.19.authorWorkflow', format: authorWorkflowProjectFormat, includeInWorkflow: true, branches: ['gamePresets', 'nodes', 'characters', 'scenes', 'effects', 'extensions', 'blueprints', 'timelinePresets', 'ui'], detects: usesAuthorWorkflows, message: '此作品使用了玩法预设、角色动画或独立音乐轨，需要工程格式 19。请使用支持该格式的编辑器。' },
  { id: 'format.18.uiBehavior', format: uiBehaviorProjectFormat, includeInWorkflow: false, branches: ['ui', 'blueprints', 'timelinePresets', 'extensions'], detects: project => uiContentMatches(project, component => !!component.scriptBehaviors?.some(instance => instance.definition || instance.sourceId !== undefined || instance.name !== undefined), { graph: graph => !!graph.componentDefinition }), message: '此作品使用了可挂载的组件（脚本实现或蓝图实现），需要工程格式 18。请使用支持该格式的编辑器。' },
  { id: 'format.17.uiCaption', format: uiCaptionProjectFormat, includeInWorkflow: false, branches: ['ui', 'extensions'], detects: project => uiContentMatches(project, component => component.style?.textBox === 'caption'), message: '此作品使用了文字组件的标题排版，需要工程格式 17。请使用支持该格式的编辑器。' },
  { id: 'format.16.uiStageDisplay', format: uiStageDisplayProjectFormat, includeInWorkflow: false, branches: ['ui', 'extensions'], detects: project => uiContentMatches(project, component => component.stageDisplay !== undefined || !!component.controller?.routes.some(route => route.kind === 'stageDisplay') || !!component.controller?.openSlots?.some(slot => slot.kind === 'stageDisplay')), message: uiStageDisplayVersionMessage },
  { id: 'format.15.uiControllerReuse', format: uiControllerReuseProjectFormat, includeInWorkflow: false, branches: ['variables', 'ui', 'extensions'], detects: project => !!project.variables?.some(variable => systemRowData.some(key => key === variable.source)) || uiContentMatches(project, component => component.controller?.openSlots !== undefined || component.action === 'advanceDialogue' || component.recordImage !== undefined || component.repeat?.pageSize !== undefined || systemRowLists.some(key => key === component.repeat?.source) || !!component.controller?.routes.some(route => route.kind === 'pageInput' || route.kind === 'pageOutput' || route.kind === 'action' && route.action === 'advanceDialogue'), { prefab: prefab => !!prefab.controllerOnly }), message: uiControllerReuseVersionMessage },
  { id: 'format.14.uiController', format: uiControllerProjectFormat, includeInWorkflow: false, branches: ['ui', 'extensions'], detects: project => uiContentMatches(project, component => component.controller !== undefined || !!component.objectId && (component.kind === 'preference' || component.kind === 'preferenceChoice') && !component.parameterId && !component.preference), message: uiControllerVersionMessage },
  { id: 'format.13.uiObjects', format: 13, includeInWorkflow: false, branches: ['ui', 'extensions'], detects: project => !!(project.ui.pages?.say?.stageViewport?.objectId || project.ui.instances?.some(instance => instance.pages?.say?.stageViewport?.objectId) || uiContentMatches(project, component => !!(component.objectRoot || component.objectId), { includeStage: true })), message: '此作品使用了空对象与同对象组件，需要工程格式 13。请使用支持该格式的编辑器。' },
  { id: 'format.12.localGeneralization', format: 12, includeInWorkflow: false, branches: ['variables', 'ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesLocalGeneralization, message: localGeneralizationVersionMessage },
  { id: 'format.11.prefabsAndScripts', format: 11, includeInWorkflow: false, branches: ['ui', 'blueprints', 'timelinePresets', 'extensions'], detects: usesFormat11, message: '此作品使用了通用预制体、组件的脚本实现或开发包，需要工程格式 11。请使用支持该格式的编辑器。' },
  { id: 'format.9.extensionProvenance', format: 9, includeInWorkflow: false, branches: ['extensions'], detects: project => !!project.extensions && (project.extensions.installed.some(item => item.resources.some(resource => 'sources' in resource)) || !!project.extensions.credits?.some(credit => 'pages' in credit || 'themes' in credit)), message: extensionProvenanceVersionMessage },
  { id: 'format.8.extensionFlowStyle', format: 8, includeInWorkflow: false, branches: ['extensions'], detects: project => !!project.extensions?.installed.some(item => item.resources.some(resource => resource.kind === 'flowStyle' || resource.kind === 'theme' && (resource.slot === 'dialogueHeight' || resource.slot === 'dialogueOpacity'))), message: '此作品保存了扩展的对白框外观或节点外观预设，需要工程格式 8。请使用支持该格式的编辑器。' },
  { id: 'format.7.extensionTheme', format: 7, includeInWorkflow: false, branches: ['extensions'], detects: project => !!project.extensions?.installed.some(item => item.resources.some(resource => resource.kind === 'theme')), message: '此作品保存了扩展主题的音乐或图标设置，需要工程格式 7。请使用支持该格式的编辑器。' },
  { id: 'format.6.extensionInterface', format: 6, includeInWorkflow: false, branches: ['extensions'], detects: project => !!project.extensions && (project.extensions.installed.some(item => item.resources.some(resource => resource.kind === 'page' && !!(resource.baseline.pageInterface || resource.local?.pageInterface))) || project.extensions.adoptions.some(item => !!(item.interfaceChanges || item.previous.effective?.pageInterface))), message: extensionInterfaceVersionMessage },
  { id: 'format.5.stageBinding', format: 5, includeInWorkflow: false, branches: ['ui', 'extensions'], detects: usesFormat5, message: stageBindingVersionMessage },
  { id: 'format.4.extensions', format: 4, includeInWorkflow: false, branches: ['extensions'], detects: project => project.extensions !== undefined, message: '此作品使用了项目扩展，需要工程格式 4。' },
]);

export function pageAndBindingFormat(project: ProjectContent): ProjectFormatVersion {
  return evaluateProjectFormatRules(PROJECT_FORMAT_RULES, project, 1);
}

export function projectContentVersionProblem(project: ProjectContent & { schemaVersion: ProjectFormatVersion }): string | undefined {
  const minimum = pageAndBindingFormat(project);
  if (project.schemaVersion >= minimum) return;
  return projectFormatRuleMessage(PROJECT_FORMAT_RULES, minimum) ?? '此作品使用了项目扩展，需要工程格式 4。';
}

export function requireProjectFormat(project: { schemaVersion: ProjectFormatVersion }, minimum: ProjectFormatVersion) {
  if (project.schemaVersion < minimum) project.schemaVersion = minimum;
}

export function iconScaleFormat(settings?: ExportSettings): ProjectFormatVersion {
  const extended = (scale?: number) => scale !== undefined && (scale < .1 || scale > 2);
  return extended(settings?.windows?.iconScale) || extended(settings?.android?.iconScale) ? 3 : 1;
}

export function uiComponentRequiresFormat2(component: UiComponent): boolean {
  return component.buttonBehaviors !== undefined || component.slider?.showPercentage !== undefined || component.nativeSlot === extraPreferenceSlot;
}

export function canStoreUiTemplates(project: { schemaVersion: number; ui: UiTheme }): boolean {
  if (project.schemaVersion >= 2) return true;
  const containsTemplate = (components: UiComponent[]) => components.some(uiComponentRequiresFormat2);
  return project.ui.componentTemplates === undefined && !containsTemplate(project.ui.components)
    && !project.ui.instances?.some(instance => containsTemplate(instance.components))
    && !project.ui.customPages.some(page => containsTemplate(page.components));
}

/** An unsupported document is not a crashed write. Never replace it with an older recovery copy. */
export class UnsupportedProjectFormatError extends Error {
  constructor(message: string) { super(message); this.name = 'UnsupportedProjectFormatError'; }
}

const ZOD_FORMAT_ISSUE_RULES: readonly ZodFormatIssueRule[] = deepFreezeCatalog([
  { id: 'issue.exploration', matches: path => path[0] === 'nodes' && path[2] === 'exits',
    message: path => `自由探索出口配置无效（${path.join('.')}），请检查后重新打开。` },
  { id: 'issue.sceneWorld', matches: path => path[0] === 'scenePrefabs' || path[0] === 'scenes' && (path[2] === 'objects' || path[2] === 'movement'),
    message: (path, issue) => issue.code === 'custom' ? issue.message : `场景对象或预制体的字段无效（${path.join('.')}），请检查后重新打开。` },
  { id: 'issue.storyObjects', keywords: ['storyObjects'], message: path => `在场组件的目标、定义或参数无效（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.objectEventInputs', keywords: ['afterBlueprintInputs'], message: path => `对象事件的本次参数无效（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.objectActionEvent', keywords: ['afterBlueprintId'], message: path => `对象事件的蓝图引用无效（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.requiredFeatures', keywords: ['requiredFeatures'], message: path => `工程能力声明无效或与正文不匹配（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.interactionObject', matches: path => path[0] === 'nodes' && path[2] === 'hotspots' && path[4] === 'objectTarget', message: path => `互动区域的舞台对象绑定无效或暂不支持（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.editorPages', keywords: ['editorPages', 'editorPageId'], message: path => `编辑页配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.lineAuthoring', keywords: ['cues', 'framingPresets', 'defaultFramingId', 'framingId', 'nonSpeakerAppearance', 'variableModes'], message: path => `本句演出、角色或时间轴配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.uiInteraction', matches: path => path.some(key => ['clickPlans', 'stack', 'dialogActions', 'actionModule', 'acceptActionId'].includes(String(key))) || path.includes('confirmation') && path.some(key => key === 'inputs' || key === 'when'), message: path => `按钮步骤、属性来源或弹窗接口无效或暂不支持（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.uiAnimationPreset', keywords: ['animationPresets', 'cancellation'], message: path => `通用界面动画预设或页面取消配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.uiConfirmation', matches: path => path.some(key => ['confirmBeforeClick', 'confirmation', 'dialogMotion', 'transformInput'].includes(String(key))) || path.includes('pageInterfaces') && path.includes('defaultValue') || path.includes('components') && ['active', 'visible'].includes(String(path.at(-1))) && typeof path.at(-2) === 'number', message: path => `确认框、界面变换或组件状态配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.uiPageMedia', keywords: ['pageAudio', 'dialogueIndicator', 'pageSound'], message: path => `页面媒体组件配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.authorWorkflow', keywords: ['gamePresets', 'presetInputs', 'presetOutputs', 'actorMotion', 'actorExitMotion', 'actorMotions', 'defaultActorMotions'], message: path => `玩法预设或角色动画记录无效或暂不兼容（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.componentDefinition', keywords: ['componentDefinition'], message: path => `自定义组件定义无效或暂不支持（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.uiCaption', matches: path => path.at(-1) === 'textBox', message: path => `文字排版配置暂不支持（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.uiController', keywords: ['controller'], message: path => `页面控制器配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.uiStageDisplay', keywords: ['stageDisplay'], message: path => `演出显示组件配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.uiObjects', keywords: ['objectRoot', 'objectId'], message: path => `界面对象与组件配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.uiAction', matches: path => path.includes('components') && path.at(-1) === 'action', message: path => `界面操作无效或暂不支持（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.localGeneralization', matches: path => path.includes('runtimeExtensions') || path.includes('native') || path.includes('recordAction') || path.includes('recordImage') || path.includes('propertyControls') || path.includes('repeat') && (path.at(-1) === 'source' || path.at(-1) === 'pageSize') || path.includes('variables') && path.at(-1) === 'source', message: path => `本地扩展、显示绑定或列表配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.prefabsAndScripts', keywords: ['prefabs', 'prefabInstances', 'script', 'scriptBehaviors'], message: path => `预制体或组件的脚本实现记录无效或版本暂不支持（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.extensions', matches: path => path[0] === 'extensions', message: path => `项目扩展记录不完整或暂不支持（${path.join('.')}），原文件保持不变，不会自动用旧备份替换。` },
  { id: 'issue.stageViewport', keywords: ['stageViewport'], message: path => `此演出区域配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。` },
  { id: 'issue.schemaVersion', matches: path => path.at(-1) === 'schemaVersion' && path.length === 1, message: (_path, issue) => issue.code === 'custom' ? issue.message : '此工程格式不兼容，请使用支持该格式的编辑器。' },
  { id: 'issue.templatePart', matches: path => path.includes('components') && ['template', 'templatePart', 'templateFontSize'].includes(String(path.at(-1))), message: path => `旧控件模板已停用（${path.join('.')}）。请先转换为对象和组件，原文件和备份保持不变。` },
]);

export function checkProjectFormatError(error: unknown) {
  if (error instanceof UnsupportedProjectFormatError) throw error;
  if (!(error instanceof z.ZodError)) return;
  for (const issue of error.issues) {
    const message = matchZodFormatIssue(ZOD_FORMAT_ISSUE_RULES, issue);
    if (message) throw new UnsupportedProjectFormatError(message);
  }
}
