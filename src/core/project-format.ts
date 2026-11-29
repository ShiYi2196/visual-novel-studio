import { z } from 'zod';
import type { ExportSettings } from './export-settings';
import type { ProjectExtensions } from './extension-state';
import type { BlueprintGraph, BlueprintNode, Character, EffectDefinition, MinigameDefinition, Scene, StageAction, StoryNode, UiAnimationClip, UiComponent, UiPageInterface, UiPageSettings, UiPrefab, UiPrefabInstance, UiTheme, Variable } from './model';
import type { GameFlow } from './game-flow-schema';
import { defaultConfirmationPageId } from './ui-confirmation-schema';
import { uiClickStepsBuiltinType, uiInteractionNodeTypes } from './ui-interaction-stack-schema';
import type { UiPageCancellation } from './ui-page-cancellation-schema';
import { actionHasActorMotion, characterHasActorMotion, nodeHasActorMotion } from './actor-motion-format';
import type { GamePreset } from './game-preset-schema';
import { usesExtendedGamePresetLayout } from './game-preset-layout';
import { usesExtendedMusicAction, usesExtendedMusicCommand, usesExtendedMusicNode } from './music-tracks';
import { extraPreferenceSlot } from './preferences';
import { systemRowData, systemRowLists } from './ui-system-list-schema';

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
export const latestProjectFormat = uiInteractionProjectFormat;
export const projectFormatVersion = z.literal([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, uiControllerProjectFormat, uiControllerReuseProjectFormat, uiStageDisplayProjectFormat, uiCaptionProjectFormat, uiBehaviorProjectFormat, authorWorkflowProjectFormat, uiPageMediaProjectFormat, uiPolishProjectFormat, uiConfirmationProjectFormat, componentV2ProjectFormat, uiAnimationPresetProjectFormat, uiInteractionProjectFormat]);
export type ProjectFormatVersion = z.infer<typeof projectFormatVersion>;
export const uiTemplateVersionMessage = '此工程使用了控件模板或可装卸组件，需要工程格式 2。请在支持该格式的编辑器中保存。';
export const iconScaleVersionMessage = '此工程的游戏图标缩放超出 10%～200%，需要工程格式 3。请在支持该格式的编辑器中保存。';
export const stageBindingVersionMessage = '此作品使用了演出区域或新版扩展参数绑定，需要工程格式 5。请使用支持该格式的编辑器。';
export const extensionInterfaceVersionMessage = '此作品保存了扩展页面的输入与结果，需要工程格式 6。请使用支持该格式的编辑器。';
export const extensionProvenanceVersionMessage = '此作品保存了扩展来源与许可记录，需要工程格式 9。请使用支持该格式的编辑器。';
export const localGeneralizationVersionMessage = '此作品使用了文字显示格式、交互列表、新组件或高级代码扩展，需要工程格式 12。请使用支持该格式的编辑器。';
export const uiControllerVersionMessage = '此作品使用了页面控制器或未绑定输入组件，需要工程格式 14。请使用支持该格式的编辑器。';
export const uiControllerReuseVersionMessage = '此作品使用了待接控制器槽位、页面传值、继续对白操作或自定义系统列表，需要工程格式 15。请使用支持该格式的编辑器。';
export const uiStageDisplayVersionMessage = '此作品使用了演出显示组件或联动槽位，需要工程格式 16。请使用支持该格式的编辑器。';

type ProjectContent = {
  ui: Pick<UiTheme, 'pages' | 'instances' | 'prefabs' | 'prefabInstances' | 'animationPresets' | 'clickPlans'> & Partial<Pick<UiTheme, 'components' | 'customPages' | 'confirmation' | 'animations' | 'pageInterfaces'>>;
  gameFlow?: GameFlow;
  extensions?: ProjectExtensions;
  blueprints?: BlueprintGraph[];
  timelinePresets?: BlueprintGraph[];
  variables?: Pick<Variable, 'id' | 'type' | 'source'>[];
  runtimeExtensions?: readonly unknown[];
  gamePresets?: readonly GamePreset[];
  characters?: readonly Character[];
  nodes?: readonly StoryNode[];
  scenes?: readonly Scene[];
  effects?: readonly EffectDefinition[];
  minigames?: readonly MinigameDefinition[];
};

export function usesLocalGeneralization(project: ProjectContent): boolean {
  const graphsUseNative = (graphs?: readonly BlueprintGraph[]) => graphs?.some(graph => graph.native !== undefined) ?? false;
  const numerical = new Set(project.variables?.filter(variable => variable.type === 'number' || variable.type === 'boolean').map(variable => variable.id));
  const componentsUseNewContent = (components?: readonly UiComponent[]) => components?.some(component =>
    component.repeat?.source === 'choices' || component.recordAction !== undefined
    || component.templatePart !== undefined && ['progress', 'video', 'spine', 'parameterControl'].includes(component.templatePart)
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
  if (project.schemaVersion < uiInteractionProjectFormat && project !== before && usesUiInteractionFeatures(project, before)) return { ...project, schemaVersion: uiInteractionProjectFormat };
  if (project.schemaVersion < uiAnimationPresetProjectFormat && project !== before && usesUiAnimationPresetFeatures(project, before)) return { ...project, schemaVersion: uiAnimationPresetProjectFormat };
  if (project.schemaVersion < componentV2ProjectFormat && project !== before && usesComponentV2Features(project)) return { ...project, schemaVersion: componentV2ProjectFormat };
  if (project.schemaVersion < uiConfirmationProjectFormat && project !== before) {
    const changed = <Key extends keyof ProjectContent>(key: Key): ProjectContent[Key] | undefined => project[key] !== before?.[key] ? project[key] : undefined;
    if (usesUiConfirmationFeatures({ ui: changed('ui') ?? {}, blueprints: changed('blueprints'), timelinePresets: changed('timelinePresets'), extensions: changed('extensions'), gameFlow: changed('gameFlow'),
      nodes: changed('nodes'), scenes: changed('scenes'), effects: changed('effects'), characters: changed('characters') }, project.ui.pageInterfaces)) return { ...project, schemaVersion: uiConfirmationProjectFormat };
  }
  return project.schemaVersion < authorWorkflowProjectFormat && usesAuthorWorkflows(project, before) ? { ...project, schemaVersion: authorWorkflowProjectFormat } : project;
}

export function withStoredTextFormat<T extends { schemaVersion: ProjectFormatVersion; scriptText?: { content: string } }>(project: T): T {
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
  if (uiContentMatches(project, component => component.pageSound !== undefined, {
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

export function pageAndBindingFormat(project: ProjectContent): ProjectFormatVersion {
  if (usesUiInteractionFeatures(project)) return uiInteractionProjectFormat;
  if (usesUiAnimationPresetFeatures(project)) return uiAnimationPresetProjectFormat;
  if (usesComponentV2Features(project)) return componentV2ProjectFormat;
  if (usesUiConfirmationFeatures(project)) return uiConfirmationProjectFormat;
  if (usesUiPolishFeatures(project)) return uiPolishProjectFormat;
  if (uiContentMatches(project, component => component.pageAudio !== undefined || component.dialogueIndicator !== undefined)) return uiPageMediaProjectFormat;
  if (usesAuthorWorkflows(project)) return authorWorkflowProjectFormat;
  if (uiContentMatches(project, component => !!component.scriptBehaviors?.some(instance => instance.definition || instance.sourceId !== undefined || instance.name !== undefined), { graph: graph => !!graph.componentDefinition })) return uiBehaviorProjectFormat;
  if (uiContentMatches(project, component => component.style?.textBox === 'caption')) return uiCaptionProjectFormat;
  if (uiContentMatches(project, component => component.stageDisplay !== undefined || !!component.controller?.routes.some(route => route.kind === 'stageDisplay')
    || !!component.controller?.openSlots?.some(slot => slot.kind === 'stageDisplay'))) return uiStageDisplayProjectFormat;
  if (project.variables?.some(variable => systemRowData.some(key => key === variable.source))
    || uiContentMatches(project, component => component.controller?.openSlots !== undefined || component.action === 'advanceDialogue'
      || component.recordImage !== undefined || component.repeat?.pageSize !== undefined || systemRowLists.some(key => key === component.repeat?.source)
      || !!component.controller?.routes.some(route => route.kind === 'pageInput' || route.kind === 'pageOutput' || route.kind === 'action' && route.action === 'advanceDialogue'), { prefab: prefab => !!prefab.controllerOnly })) return uiControllerReuseProjectFormat;
  if (uiContentMatches(project, component => component.controller !== undefined
    || !!component.objectId && (component.kind === 'preference' || component.kind === 'preferenceChoice') && !component.parameterId && !component.preference)) return uiControllerProjectFormat;
  if (project.ui.pages?.say?.stageViewport?.objectId || project.ui.instances?.some(instance => instance.pages?.say?.stageViewport?.objectId)
    || uiContentMatches(project, component => !!(component.objectRoot || component.objectId), { includeStage: true })) return 13;
  if (usesLocalGeneralization(project)) return 12;
  const { ui, extensions } = project;
  const extendedPage = (page?: { components?: UiComponent[]; logic?: { graphs: BlueprintGraph[] }; prefabInstances?: unknown[] }) => page?.prefabInstances?.length || page?.components?.some(component => component.scriptBehaviors?.length) || page?.logic?.graphs.some(graph => graph.script);
  if ([...(project.blueprints ?? []), ...(project.timelinePresets ?? [])].some(graph => graph.script)
    || [...(ui.components ?? []), ...(ui.instances ?? []).flatMap(instance => instance.components), ...(ui.customPages ?? []).flatMap(page => page.components)].some(component => component.scriptBehaviors?.length)
    || extensions?.installed.some(item => item.development || item.resources.some(resource => resource.kind === 'blueprint' && resource.baseline.script || resource.kind === 'page' && [resource.baseline, resource.local].some(extendedPage)))
    || extensions?.adoptions.some(item => extendedPage(item.previous) || extendedPage(item.previous.effective))) return 11;
  if (ui.prefabs?.length || ui.prefabInstances?.length || extensions?.installed.some(item => item.resources.some(resource => resource.kind === 'prefab'))) return 11;
  if (extensions && (extensions.installed.some(item => item.resources.some(resource => 'sources' in resource))
    || extensions.credits?.some(credit => 'pages' in credit || 'themes' in credit))) return 9;
  if (extensions?.installed.some(item => item.resources.some(resource => resource.kind === 'flowStyle' || resource.kind === 'theme' && (resource.slot === 'dialogueHeight' || resource.slot === 'dialogueOpacity')))) return 8;
  if (extensions?.installed.some(item => item.resources.some(resource => resource.kind === 'theme'))) return 7;
  if (extensions && (extensions.installed.some(item => item.resources.some(resource => resource.kind === 'page' && (resource.baseline.pageInterface || resource.local?.pageInterface)))
    || extensions.adoptions.some(item => item.interfaceChanges || item.previous.effective?.pageInterface))) return 6;
  if (usesStageViewport(ui)) return 5;
  if (!extensions) return 1;
  for (const item of extensions.installed) {
    if (item.manifest.bindings.some(binding => binding.access === 'readWrite' || ['image', 'audio', 'video'].includes(binding.type))) return 5;
    if (item.resources.some(resource => resource.kind === 'page' && (resource.baseline.settings.stageViewport !== undefined || resource.local?.settings.stageViewport !== undefined))) return 5;
  }
  if (extensions.adoptions.some(({ previous }) => previous.settings?.stageViewport !== undefined || previous.effective?.settings.stageViewport !== undefined)) return 5;
  return 4;
}

export function projectContentVersionProblem(project: ProjectContent & { schemaVersion: ProjectFormatVersion }): string | undefined {
  const minimum = pageAndBindingFormat(project);
  if (project.schemaVersion >= minimum) return;
  if (minimum === uiInteractionProjectFormat) return '此作品使用了按钮步骤、动态属性来源、动作模块或多结果弹窗，需要工程格式 25。请使用支持该格式的编辑器。';
  if (minimum === uiAnimationPresetProjectFormat) return '此作品使用了通用界面动画预设或页面取消方式覆盖，需要工程格式 24。请使用支持该格式的编辑器。';
  if (minimum === componentV2ProjectFormat) return '此作品使用了第二版组件、多事件、实例状态或舞台对象试点，需要工程格式 23。请使用支持该格式的编辑器。';
  if (minimum === uiConfirmationProjectFormat) return '此作品使用了自定义确认框、界面变换或组件显隐与启停，需要工程格式 22。请使用支持该格式的编辑器。';
  if (minimum === uiPolishProjectFormat) return '此作品使用了页面交互音效、可视化页面接线节点或扩展玩法填写页，需要工程格式 21。请使用支持该格式的编辑器。';
  if (minimum === uiPageMediaProjectFormat) return '此作品使用了页面音乐或对白继续提示组件，需要工程格式 20。请使用支持该格式的编辑器。';
  if (minimum === authorWorkflowProjectFormat) return '此作品使用了玩法预设、角色动画或独立音乐轨，需要工程格式 19。请使用支持该格式的编辑器。';
  if (minimum === uiBehaviorProjectFormat) return '此作品使用了可挂载的组件（脚本实现或蓝图实现），需要工程格式 18。请使用支持该格式的编辑器。';
  if (minimum === uiCaptionProjectFormat) return '此作品使用了文字组件的标题排版，需要工程格式 17。请使用支持该格式的编辑器。';
  if (minimum === uiStageDisplayProjectFormat) return uiStageDisplayVersionMessage;
  if (minimum === uiControllerReuseProjectFormat) return uiControllerReuseVersionMessage;
  if (minimum === uiControllerProjectFormat) return uiControllerVersionMessage;
  if (minimum === 13) return '此作品使用了空对象与同对象组件，需要工程格式 13。请使用支持该格式的编辑器。';
  if (minimum === 12) return localGeneralizationVersionMessage;
  if (minimum === 11) return '此作品使用了通用预制体、组件的脚本实现或开发包，需要工程格式 11。请使用支持该格式的编辑器。';
  if (minimum === 9) return extensionProvenanceVersionMessage;
  if (minimum === 8) return '此作品保存了扩展的对白框外观或节点外观预设，需要工程格式 8。请使用支持该格式的编辑器。';
  if (minimum === 7) return '此作品保存了扩展主题的音乐或图标设置，需要工程格式 7。请使用支持该格式的编辑器。';
  if (minimum === 6) return extensionInterfaceVersionMessage;
  if (minimum === 5) return stageBindingVersionMessage;
  return '此作品使用了项目扩展，需要工程格式 4。';
}

export function requireProjectFormat(project: { schemaVersion: ProjectFormatVersion }, minimum: ProjectFormatVersion) {
  if (project.schemaVersion < minimum) project.schemaVersion = minimum;
}

export function iconScaleFormat(settings?: ExportSettings): ProjectFormatVersion {
  const extended = (scale?: number) => scale !== undefined && (scale < .1 || scale > 2);
  return extended(settings?.windows?.iconScale) || extended(settings?.android?.iconScale) ? 3 : 1;
}

export function uiComponentRequiresFormat2(component: UiComponent): boolean {
  return component.template !== undefined || component.templatePart !== undefined || component.templateFontSize !== undefined || component.buttonBehaviors !== undefined || component.slider?.showPercentage !== undefined || component.nativeSlot === extraPreferenceSlot;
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

export function checkProjectFormatError(error: unknown) {
  if (error instanceof UnsupportedProjectFormatError) throw error;
  if (!(error instanceof z.ZodError)) return;
  for (const issue of error.issues) {
    const path = issue.path;
    if (path.some(key => ['clickPlans', 'stack', 'dialogActions', 'actionModule', 'acceptActionId'].includes(String(key))) || path.includes('confirmation') && path.some(key => key === 'inputs' || key === 'when')) throw new UnsupportedProjectFormatError(`按钮步骤、属性来源或弹窗接口无效或暂不支持（${path.join('.')}），原文件和备份保持不变。`);
    if (path.some(key => key === 'animationPresets' || key === 'cancellation')) throw new UnsupportedProjectFormatError(`通用界面动画预设或页面取消配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。`);
    if (path.some(key => ['confirmBeforeClick', 'confirmation', 'dialogMotion', 'transformInput'].includes(String(key))) || path.includes('pageInterfaces') && path.includes('defaultValue') || path.includes('components') && ['active', 'visible'].includes(String(path.at(-1))) && typeof path.at(-2) === 'number') throw new UnsupportedProjectFormatError(`确认框、界面变换或组件状态配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。`);
    if (path.includes('pageAudio') || path.includes('dialogueIndicator') || path.includes('pageSound')) throw new UnsupportedProjectFormatError(`页面媒体组件配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。`);
    if (path.some(key => ['gamePresets', 'presetInputs', 'presetOutputs', 'actorMotion', 'actorExitMotion', 'actorMotions', 'defaultActorMotions'].includes(String(key)))) throw new UnsupportedProjectFormatError(`玩法预设或角色动画记录无效或暂不兼容（${path.join('.')}），原文件和备份保持不变。`);
    if (path.includes('componentDefinition')) throw new UnsupportedProjectFormatError(`自定义组件定义无效或暂不支持（${path.join('.')}），原文件和备份保持不变。`);
    if (path.at(-1) === 'textBox') throw new UnsupportedProjectFormatError(`文字排版配置暂不支持（${path.join('.')}），原文件和备份保持不变。`);
    if (path.includes('controller')) throw new UnsupportedProjectFormatError(`页面控制器配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。`);
    if (path.includes('stageDisplay')) throw new UnsupportedProjectFormatError(`演出显示组件配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。`);
    if (path.includes('objectRoot') || path.includes('objectId')) throw new UnsupportedProjectFormatError(`界面对象与组件配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。`);
    if (path.includes('components') && path.at(-1) === 'action') throw new UnsupportedProjectFormatError(`界面操作无效或暂不支持（${path.join('.')}），原文件和备份保持不变。`);
    if (path.includes('runtimeExtensions') || path.includes('native') || path.includes('recordAction') || path.includes('recordImage') || path.includes('propertyControls')
      || path.includes('repeat') && (path.at(-1) === 'source' || path.at(-1) === 'pageSize')
      || path.includes('variables') && path.at(-1) === 'source') throw new UnsupportedProjectFormatError(`本地扩展、显示绑定或列表配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。`);
    if (path.includes('prefabs') || path.includes('prefabInstances') || path.includes('script') || path.includes('scriptBehaviors')) throw new UnsupportedProjectFormatError(`预制体或组件的脚本实现记录无效或版本暂不支持（${path.join('.')}），原文件和备份保持不变。`);
    if (path[0] === 'extensions' || path[0] === 'uiDraft' && path[1] === 'extensions') throw new UnsupportedProjectFormatError(`项目扩展记录不完整或暂不支持（${path.join('.')}），原文件保持不变，不会自动用旧备份替换。`);
    if (path.includes('stageViewport')) throw new UnsupportedProjectFormatError(`此演出区域配置无效或暂不支持（${path.join('.')}），原文件和备份保持不变。`);
    if (path.at(-1) === 'schemaVersion' && (path.length === 1 || path.length === 2 && path[0] === 'uiDraft')) {
      throw new UnsupportedProjectFormatError(issue.code === 'custom' ? issue.message : '此工程格式不兼容，请使用支持该格式的编辑器。');
    }
    if (issue.code === 'invalid_value' && path.includes('components') && (path.at(-1) === 'templatePart' || path.at(-2) === 'template' && path.at(-1) === 'kind')) {
      throw new UnsupportedProjectFormatError(`此工程包含暂不支持的控件模板或部件（${path.join('.')}）。请使用支持该模板的编辑器，原文件保持不变。`);
    }
  }
}
