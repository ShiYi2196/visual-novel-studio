/**
 * What a package offers a work. A package is an ordinary project plus a
 * manifest naming the pages and blueprints it provides; everything those use
 * (images, fonts, sounds, called blueprints) comes with them. A page also
 * brings what it does: its own event graphs, the page variables those use and
 * its animations.
 */
import { assetFiles, createProject, effectiveUiComponents, effectiveUiTheme, uiPrefabInternalIds, type Asset, type BlueprintGraph, type FlowStyle, type GameDataKey, type Project, type UiComponent, type UiPageInterface, type UiPageParameter, type UiPrefab, type Variable } from './model';
import type { ExtensionBinding, ExtensionGamePage, ExtensionManifest, ExtensionOrigin, ExtensionPageContent, ExtensionPageLogic, ExtensionPageSlot } from './extension-state';
import { gamePresetProblem, type GamePreset } from './game-presets';
import { dataTableProblems, type DataTable } from './data-table';
import { sceneOwnedClickPlan } from './blueprint-interaction';
import { editorPageProblem, type EditorPage } from './editor-pages';
import { extensionOriginKey, packageResourceOrigins } from './extension-provenance';
import { activeLogic, keepParameterLink, pageName, pageSettings, pageVariableUses, scopedLogic } from './extension-pages';
import { gameDataEntry, gameDataParameterProblem } from './game-data';
import { parameterKind, parameterKindNames } from './parameter-sets';
import { uiRepeatDataProblem } from './ui-repeat';
import { isTimelineResource, projectGraphs } from './project-resources';
import {
  collectReferences, componentShape, flowStyleShape, graphShape, list, pageInterfaceShape, pageSettingsShape, pageVariableShape, projectIdentities, referenceContext, referenceKindNames, referenceScopes,
  rewriteReferences, uiAnimationShape, undescribedIdentities, type CollectedReference, type ReferenceKind,
  customPageShape, dataTableShape, editorPageShape, gamePresetShape, uiPrefabShape, uiPrefabSnapshotShape,
} from './project-references';
import { uiEventInActiveInstance } from './ui-logic';
import { uiPageTheme } from './ui-page-settings';
import { uiBehaviorDefinitionProblem } from './ui-behavior-definition';
import { builtinUiPages } from './ui-page-catalog';
import { uiParameterBindingMarker } from './ui-parameter-links';
import { isUiPageInterfaceNode, uiPageInterface, uiPageInterfaceKnown, uiPageNodeContractId, uiPageNodePageId, uiPageNodePins, uiPageParameterTypes, validUiPageParameterValue } from './ui-page-interface';
import { blueprintInputValue, blueprintScreens, blueprintTypeNames, type BlueprintDataType } from './blueprint';
import { uiObjectBlueprintShapeProblem } from './blueprint-ui-object-nodes';
import { componentBlueprintPins } from './component-v2-blueprint';
import { blueprintStaticInput, unknownBlueprintValue, type StaticValueContext } from './blueprint-static-values';
import { extensionThemeNames, isMediaThemeSlot, matchesThemeAsset, readThemeSetting, themeSettingShape, validThemeNumber, type ExtensionThemeSlot, type ExtensionThemeValue } from './extension-theme';
import { uiPrefabContext, uiPrefabPartReference, uiPrefabProblems } from './ui-prefab';
import { behaviorScriptProblem } from './behavior-script';
import { uiStageDisplayTransferProblems } from './ui-stage-display-transfer';
import { confirmationPageInterface, confirmationPageProblem, defaultConfirmationPageId } from './ui-confirmation';
import { confirmationCallProblem, dialogMotionWindowProblem, uiTransformInputProblem } from './ui-confirmation-validation';
import { customUiAnimationPresetSchema, isBuiltinUiAnimationPresetId, type UiAnimationPreset } from './ui-animation-preset-schema';
import { uiClickPlanLibrarySchema, uiClickPlanSchema, type UiClickPlan } from './ui-interaction-stack-schema';
import { uiClickPlanShape } from './ui-interaction-references';
import { uiClickPlanProblems } from './ui-click-steps-validation';
import { uiClickPlanRows } from './ui-click-steps';
import { uiActionModuleProblem } from './ui-action-module';
import { clickPlanNodeTransferProblem, dataDialogTransferContract, dataDialogTransferPageId, dataDialogTransferProblem, dataDialogNodeTransferProblem, isDataDialogTransferNode } from './ui-interaction-transfer';
import { confirmationAdapterProblem } from './ui-dialog-contract';

export interface ExtensionSource { manifest: ExtensionManifest; project: Project }
export type PackageResource = (
  | { kind: 'page'; id: string; name: string; slot: ExtensionPageSlot; content: ExtensionPageContent }
  | { kind: 'theme'; id: string; name: string; slot: ExtensionThemeSlot; content: ExtensionThemeValue }
  | { kind: 'flowStyle'; id: string; name: string; content: FlowStyle }
  | { kind: 'animationPreset'; id: string; name: string; content: UiAnimationPreset }
  | { kind: 'clickPlan'; id: string; name: string; content: UiClickPlan }
  | { kind: 'gamePreset'; id: string; name: string; content: GamePreset }
  | { kind: 'dataTable'; id: string; name: string; content: DataTable }
  | { kind: 'editorPage'; id: string; name: string; content: EditorPage }
  | { kind: 'gamePage'; id: string; name: string; content: ExtensionGamePage }
  | { kind: 'prefab'; id: string; name: string; content: UiPrefab }
  | { kind: 'blueprint'; id: string; name: string; graph: BlueprintGraph }
  | { kind: 'asset'; id: string; name: string; asset: Asset }) & { sources?: ExtensionOrigin[] };
export interface PackageContents {
  resources: PackageResource[];
  bindings: ExtensionBinding[];
  /** Parameters of the package's project that read a value the game supplies. A work has its own for each, so none is asked for. */
  gameData: { id: string; source: GameDataKey }[];
  problems: string[];
}

export const extensionMediaDirectory = 'vns-extension-media';
const mediaPath = /^vns-extension-media\/([a-f0-9]{64})\.[a-z0-9]{1,8}$/;
/** Files a work received from a package are stored under the SHA-256 of their content. */
export const isExtensionMediaPath = (relative: string) => mediaPath.test(relative);
export const extensionMediaDigest = (relative: string) => mediaPath.exec(relative)?.[1];
export function extensionMediaPath(sha256: string, file: string): string {
  return `${extensionMediaDirectory}/${sha256}${file.slice(file.lastIndexOf('.')).toLowerCase()}`;
}
const portable = (file: string) => file.replaceAll('\\', '/');

export function packagePageInterface(project: Project, slot: ExtensionPageSlot): UiPageInterface | undefined {
  const pageId = 'ui:' + slot, authored = project.ui.pageInterfaces?.[pageId];
  const usesFixedPorts = slot === 'messageBox' && effectiveUiComponents(project.ui).some(component => component.page === slot
    && ([...(component.controller?.routes ?? []), ...(component.controller?.openSlots ?? [])].some(route =>
      (route.kind === 'pageInput' || route.kind === 'pageOutput') && route.pageId === pageId)
      || Object.values(component.propertyControls ?? {}).some(control => control.stack?.base.kind === 'pageInput' && control.stack.base.pageId === pageId)));
  const definition = authored || usesFixedPorts ? uiPageInterface(project, pageId) : undefined;
  return definition && (definition.inputs.length || definition.outputs.length || definition.dialogActions !== undefined || definition.confirmationAdapter !== undefined || !uiPageInterfaceKnown(definition) || definition.recovery !== undefined) ? definition : undefined;
}

const engineTheme = createProject().ui;
/**
 * A page with the look its project gives it written into it. Where the project
 * keeps a new project's theme the page says nothing, and follows the theme of
 * the work it is added to. What the page does comes with it, written as
 * belonging to the base interface whichever scheme it was taken from.
 */
export function selfContainedPage(project: Project, scheme: string | undefined, slot: ExtensionPageSlot): ExtensionPageContent {
  const ui = { ...project.ui, activeInstanceId: scheme }, theme = effectiveUiTheme(ui);
  const own = pageSettings(theme.pages?.[slot]), look = uiPageTheme({ ...project, ui }, 'ui:' + slot);
  const chosen = <K extends 'accent' | 'textColor' | 'fontSize'>(key: K) => own.appearance?.[key] ?? (look[key] !== engineTheme[key] ? look[key] : undefined);
  // An empty identity on the page itself means "none", which the page keeps saying.
  const asset = (key: 'fontAssetId' | 'hoverSoundId' | 'clickSoundId') => own.appearance?.[key] ?? look[key];
  const logic = scopedLogic(activeLogic(project, scheme ?? 'base', slot), 'base');
  const pageInterface = packagePageInterface({ ...project, ui }, slot);
  const prefabInstances = project.ui.prefabInstances?.filter(instance => instance.pageId === 'ui:' + slot && (instance.uiInstanceId ?? 'base') === (scheme ?? 'base')).map(instance => ({ ...structuredClone(instance), uiInstanceId: 'base' }));
  return {
    ...(prefabInstances?.length ? { prefabInstances } : {}),
    components: structuredClone(effectiveUiComponents(ui).filter(component => component.page === slot)),
    settings: pageSettings({ ...own,
      ...(own.layout !== 'custom' && (pageInterface || slot === 'say' && own.stageViewport) ? { layout: 'native' as const } : {}),
      appearance: { accent: chosen('accent'), textColor: chosen('textColor'), fontSize: chosen('fontSize'), fontAssetId: asset('fontAssetId'), hoverSoundId: asset('hoverSoundId'), clickSoundId: asset('clickSoundId') },
      // Pages drawn over the story have no backdrop of their own.
      ...(builtinUiPages[slot].overStage || own.background || theme.background === engineTheme.background ? {} : { background: theme.background }),
    }),
    ...(pageInterface ? { pageInterface: structuredClone(pageInterface) } : {}),
    ...(logic.graphs.length || logic.variables.length || logic.animations.length ? { logic } : {}),
  };
}

export function selfContainedGamePage(project: Project, pageId: string): ExtensionGamePage | undefined {
  const page = project.ui.customPages.find(item => item.id === pageId);
  if (!page) return;
  const graphs = projectGraphs(project).filter(graph => graph.uiPageId === pageId);
  const variables = project.ui.pageVariables?.[pageId] ?? [];
  const animations = project.ui.animations?.filter(clip => clip.pageId === pageId) ?? [];
  const pageInterface = project.ui.pageInterfaces?.[pageId];
  const prefabInstances = project.ui.prefabInstances?.filter(instance => instance.pageId === pageId);
  return structuredClone({ page, ...(graphs.length || variables.length || animations.length ? { logic: { graphs, variables, animations } } : {}),
    ...(pageInterface ? { pageInterface } : {}), ...(prefabInstances?.length ? { prefabInstances } : {}) });
}

/** Identities that would point at nothing, or at the wrong thing, if copied unnoticed. */
const guardedKinds = (Object.keys(referenceScopes) as ReferenceKind[]).filter(kind => kind === 'graphNode' || referenceScopes[kind] === 'project' && kind !== 'project');
/** Kinds whose uses stay inside the resource that declares them, or name something the editor provides. */
const selfContained = new Set<ReferenceKind>(['builtinPage', 'builtinUiAnimationPreset', 'graphInput', 'graphOutput', 'graphNode', 'graphLink', 'graphVariable', 'timelineTrack', 'visualInstance', 'visualParameter', 'audioInstance', 'galleryGroup']);
const controlEvents = new Set(['eventClick', 'eventButton', 'eventValueChanged', 'eventTextCommitted', 'eventImage', 'eventVideo', 'eventSpine']);
const pageEvents = new Set(['eventKey', 'eventTimer', 'eventPage', 'eventComponentMessage']);
const parameterNodes = new Set(['getPageInput', 'getPageOutput', 'setPageOutput']);
const pagePort = (id: string) => id.startsWith('arg_') || id.startsWith('out_');
const confirmationInputKey = (found: CollectedReference, index = 0) => found.kind === 'pageInput' && found.key && found.path[index] === 'confirmBeforeClick' && found.path[index + 1] === 'inputs';
const ids = (items?: readonly { id: string }[]) => new Set(items?.map(item => item.id));
/** What a page's logic declares; its graphs may name these, and nothing else may. */
const declaredBy = (logic?: ExtensionPageLogic) => ({ graphs: ids(logic?.graphs), variables: ids(logic?.variables), animations: ids(logic?.animations) });

/**
 * Resolves what a package provides, with whatever that content uses. Problems
 * name what the package cannot carry; a package with problems is not installed
 * in part. `authoring` is set while a package is being made from a work whose
 * files are not laid out as a package yet.
 */
export function packageContents(source: ExtensionSource, authoring = false): PackageContents {
  const { manifest, project } = source;
  const problems = new Set<string>(), resources: PackageResource[] = [], byId = new Map<string, PackageResource>(), gameData = new Map<string, GameDataKey>();
  const identities = projectIdentities(project), context = referenceContext(identities, project.variables, project);
  const guarded = new Set(guardedKinds.flatMap(kind => [...identities.get(kind) ?? []]));
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const missingComponentDefinitions = (components: readonly UiComponent[], local: readonly BlueprintGraph[] = []) => {
    const available = new Map(graphs);
    for (const graph of local) available.set(graph.id, graph);
    return components.flatMap(component => (component.scriptBehaviors ?? []).flatMap(behavior =>
      behavior.definition && !available.get(behavior.graphId)?.componentDefinition ? [behavior.name || behavior.graphId] : []));
  };
  const assets = new Map(project.assets.map(asset => [asset.id, asset]));
  const flowStyles = new Map(project.ui.flowStyles?.map(style => [style.id, style]));
  const animationPresets = new Map(project.ui.animationPresets?.map(preset => [preset.id, preset]));
  const clickPlans = new Map(project.ui.clickPlans?.map(plan => [plan.id, plan]));
  const gamePresets = new Map(project.gamePresets?.map(preset => [preset.id, preset]));
  const dataTables = new Map(project.dataTables?.map(table => [table.id, table]));
  const editorPages = new Map(project.editorPages?.map(page => [page.id, page]));
  const variables = new Map(project.variables.map(variable => [variable.id, variable]));
  const actualAccess = new Map<string, ExtensionBinding['access']>();
  const files = new Map(manifest.files.map(file => [file.path, file.sha256]));
  const title = (kind: ReferenceKind, id: string) => {
    const named: { id: string; name?: string }[] | undefined = kind === 'asset' ? project.assets : kind === 'graph' ? projectGraphs(project) : kind === 'variable' ? project.variables
      : kind === 'character' ? project.characters : kind === 'scene' ? project.scenes : kind === 'node' ? project.nodes : kind === 'customPage' ? project.ui.customPages
      : kind === 'uiScheme' ? project.ui.instances : kind === 'effect' ? project.effects : kind === 'textPreset' ? project.textPresets : kind === 'minigame' ? project.minigames
      : kind === 'flowStyle' ? project.ui.flowStyles : kind === 'uiAnimation' ? project.ui.animations : kind === 'uiAnimationPreset' ? project.ui.animationPresets
      : kind === 'uiClickPlan' ? project.ui.clickPlans : kind === 'chapter' ? project.chapters : kind === 'gamePreset' ? project.gamePresets : kind === 'editorPage' ? project.editorPages
      : kind === 'dataTable' ? project.dataTables : undefined;
    return `${referenceKindNames[kind]}“${named?.find(item => item.id === id)?.name || id}”`;
  };
  const add = (resource: PackageResource) => {
    if (byId.has(resource.id)) { problems.add(`扩展内有两项内容使用了相同的编号“${resource.id}”。`); return false; }
    byId.set(resource.id, resource); resources.push(resource);
    return true;
  };
  const includeAnimationPreset = (id: string, missing: string, offeredName?: string) => {
    const preset = animationPresets.get(id);
    if (!preset) { problems.add(missing); return; }
    const checked = customUiAnimationPresetSchema.safeParse(preset);
    if (!checked.success) { problems.add(`界面动画预设“${preset.name}”无效：${checked.error.issues[0].message}`); return; }
    if (!authoring && offeredName !== undefined && checked.data.name !== offeredName) {
      problems.add(`清单里的界面动画预设名称“${offeredName}”与扩展内的“${checked.data.name}”不一致。`); return;
    }
    add({ kind: 'animationPreset', id, name: checked.data.name, content: checked.data });
  };
  const includeClickPlan = (id: string, missing: string, offeredName?: string) => {
    const plan = clickPlans.get(id);
    if (!plan) { problems.add(missing); return; }
    const checked = uiClickPlanSchema.safeParse(plan);
    if (!checked.success) { problems.add(`点击步骤“${plan.name}”不兼容：${checked.error.issues[0].message}。`); return; }
    if (offeredName !== undefined && !checked.data.reusable) { problems.add(`点击步骤“${plan.name}”需要先另存为可复用预设，才能单独提供。`); return; }
    if (!authoring && offeredName !== undefined && checked.data.name !== offeredName) {
      problems.add(`清单里的点击步骤预设名称“${offeredName}”与扩展内的“${checked.data.name}”不一致。`); return;
    }
    add({ kind: 'clickPlan', id, name: checked.data.name, content: checked.data });
  };
  const includeDataTable = (id: string, missing: string, offeredName?: string) => {
    const table = dataTables.get(id);
    if (!table) { problems.add(missing); return; }
    if (!authoring && offeredName !== undefined && table.name !== offeredName) {
      problems.add(`清单里的数据表名称“${offeredName}”与扩展内的“${table.name}”不一致。`); return;
    }
    add({ kind: 'dataTable', id, name: table.name, content: structuredClone(table) });
  };
  const includeGamePreset = (id: string, missing: string, offeredName?: string) => {
    const preset = gamePresets.get(id);
    if (!preset) { problems.add(missing); return; }
    if (!authoring && offeredName !== undefined && preset.name !== offeredName) { problems.add(`清单里的玩法预设名称“${offeredName}”与扩展内的“${preset.name}”不一致。`); return; }
    if (offeredName === undefined && byId.get(id)?.kind === 'gamePreset') return;
    const problem = gamePresetProblem(project, preset), content = selfContainedGamePage(project, preset.pageId);
    if (problem || !content) { problems.add(`玩法预设“${preset.name}”：${problem ?? '游戏页面不存在。'}`); return; }
    add({ kind: 'gamePreset', id: preset.id, name: preset.name, content: structuredClone(preset) });
    if (byId.get(preset.pageId)?.kind !== 'gamePage') add({ kind: 'gamePage', id: preset.pageId, name: content.page.name, content });
  };
  const includeEditorPage = (id: string, missing: string, offeredName?: string) => {
    const page = editorPages.get(id);
    if (!page) { problems.add(missing); return; }
    if (!authoring && offeredName !== undefined && page.name !== offeredName) { problems.add(`清单里的编辑页名称“${offeredName}”与扩展内的“${page.name}”不一致。`); return; }
    if (offeredName === undefined && byId.get(id)?.kind === 'editorPage') return;
    const problem = editorPageProblem(project, page);
    if (problem) { problems.add(problem); return; }
    add({ kind: 'editorPage', id, name: page.name, content: structuredClone(page) });
  };

  for (const binding of manifest.bindings) {
    const variable = variables.get(binding.id);
    if (!variable) problems.add(`清单要求使用作品提供“${binding.name}”，但扩展里没有对应的参数。`);
    else if (variable.source) problems.add(`“${binding.name}”是游戏数据，由游戏提供，不需要也不能交给作品提供。`);
    else if (parameterKind(variable) !== binding.type) problems.add(`“${binding.name}”需要是${parameterKindNames[binding.type]}参数。`);
  }
  const bound = new Map(manifest.bindings.map(binding => [binding.id, binding]));

  const pageControls = new Map<string, Set<string>>();
  for (const offered of manifest.provides) {
    if (offered.kind === 'theme') {
      const { slot } = offered, label = extensionThemeNames[slot], setting = readThemeSetting(project.ui, slot);
      if (!isMediaThemeSlot(slot)) {
        if (!validThemeNumber(slot, setting.value)) { problems.add(`${label}必须${slot === 'dialogueHeight' ? '大于 0 且不超过 1' : '在 0 到 1 之间'}。`); continue; }
        add({ kind: 'theme', id: offered.id, name: offered.name, slot, content: setting });
        continue;
      }
      if (!setting.assetId) { problems.add(`基础主题未设置${label}素材，不能分享这一项。请先在主题设置中选择素材。`); continue; }
      const asset = assets.get(setting.assetId), media = '图片';
      if (!asset) { problems.add(`${label}引用的素材“${setting.assetId}”不存在。`); continue; }
      if (!matchesThemeAsset(slot, asset)) { problems.add(`${label}需要${media}素材，“${asset.name}”的类型或文件格式不符。`); continue; }
      if (!validThemeNumber(slot, setting.value)) { problems.add(`${label}的图标宽度必须是正数。`); continue; }
      add({ kind: 'theme', id: offered.id, name: offered.name, slot, content: { ...setting, assetId: setting.assetId } });
      continue;
    }
    if (offered.kind !== 'page') continue;
    const label = `页面“${offered.name}”`;
    if (offered.scheme && !project.ui.instances?.some(scheme => scheme.id === offered.scheme)) { problems.add(`${label}所在的界面方案不存在。`); continue; }
    const content = selfContainedPage(project, offered.scheme, offered.slot), address = 'ui:' + offered.slot;
    const stageOnly = offered.slot === 'say' && !!content.settings.stageViewport && !content.components.length;
    const nativeInterface = content.settings.layout === 'native' && !content.components.length && !!(content.pageInterface?.inputs.length || content.pageInterface?.outputs.length || content.pageInterface?.dialogActions?.length);
    if (content.settings.layout !== 'custom' && !stageOnly && !nativeInterface) problems.add(`${label}还在使用${pageName(offered.slot)}的原生布局；请先在界面里把它转为自定义布局。`);
    if (!content.components.length && !stageOnly && !nativeInterface) problems.add(`${label}没有控件。`);
    const controls = new Set(content.components.map(component => component.id));
    const shown = { ...project, ui: { ...project.ui, activeInstanceId: offered.scheme } };
    // What the page does is written for one scheme when it travels, so every event of it must fire in the scheme it is taken from.
    for (const graph of activeLogic(project, offered.scheme ?? 'base', offered.slot).graphs) for (const node of graph.nodes) {
      if (node.properties.uiInstanceId && !uiEventInActiveInstance(shown, node)) problems.add(`${label}的事件蓝图“${graph.name}”里，“${node.name}”只在另一个界面方案中触发，无法随这一页带走。请把它的作用范围改为当前界面方案。`);
    }
    // Events written before pages had graphs of their own sit in a blueprint of the work, and would be left behind.
    // A blueprint that only acts on a control from elsewhere is the work's own logic and stays with the work.
    for (const graph of graphs.values()) {
      if (graph.uiPageId) continue;
      const listens = graph.nodes.some(node => (controlEvents.has(node.type) && controls.has(String(node.properties.componentId ?? '')) || pageEvents.has(node.type) && node.properties.pageId === address) && uiEventInActiveInstance(shown, node));
      if (listens) problems.add(`${label}的事件写在蓝图“${graph.name}”里，这张蓝图不属于这一页，无法随页面带走。请在界面工作区打开这一页的事件图，把这些事件重新搭在那里。`);
    }
    if (add({ kind: 'page', id: offered.id, name: offered.name, slot: offered.slot, content })) pageControls.set(offered.id, controls);
  }
  for (const offered of manifest.provides) {
    if (offered.kind === 'dataTable') {
      includeDataTable(offered.id, `扩展里找不到清单提供的数据表“${offered.name}”（${offered.id}）。`, offered.name);
      continue;
    }
    if (offered.kind === 'gamePreset') {
      includeGamePreset(offered.id, `扩展里找不到清单提供的玩法预设“${offered.name}”。`, offered.name);
      continue;
    }
    if (offered.kind === 'editorPage') {
      includeEditorPage(offered.id, `扩展里找不到清单提供的编辑页“${offered.name}”。`, offered.name);
      continue;
    }
    if (offered.kind === 'prefab') {
      const prefab = project.ui.prefabs?.find(prefab => prefab.id === offered.id);
      if (!prefab) problems.add(`扩展里找不到清单提供的预制体“${offered.name}”。`);
      else if (!authoring && prefab.name !== offered.name) problems.add(`清单里的预制体名称“${offered.name}”与扩展内的“${prefab.name}”不一致。`);
      else add({ kind: 'prefab', id: prefab.id, name: prefab.name, content: structuredClone(prefab) });
      continue;
    }
    if (offered.kind === 'flowStyle') {
      const style = flowStyles.get(offered.id);
      if (!style) problems.add(`扩展里找不到清单提供的节点外观预设“${offered.name}”。`);
      else if (!authoring && style.name !== offered.name) problems.add(`清单里的节点外观预设名称“${offered.name}”与扩展内的“${style.name}”不一致。`);
      else add({ kind: 'flowStyle', id: style.id, name: style.name, content: structuredClone(style) });
      continue;
    }
    if (offered.kind === 'animationPreset') {
      includeAnimationPreset(offered.id, `扩展里找不到清单提供的自定义界面动画预设“${offered.name}”。`, offered.name);
      continue;
    }
    if (offered.kind === 'clickPlan') {
      includeClickPlan(offered.id, `扩展里找不到清单提供的点击步骤预设“${offered.name}”。`, offered.name);
      continue;
    }
    if (offered.kind !== 'blueprint' && offered.kind !== 'component') continue;
    const graph = graphs.get(offered.id);
    const label = offered.kind === 'component' ? '组件' : '蓝图';
    if (!graph) problems.add(`扩展里找不到清单提供的${label}“${offered.name}”。`);
    else if (offered.kind === 'component' && !graph.componentDefinition) problems.add(`清单把“${offered.name}”标为组件，但扩展内没有对应的组件定义。`);
    else if (offered.kind === 'component' && graph.componentDefinition?.version === 2 && uiBehaviorDefinitionProblem(graph)) problems.add(`组件“${graph.name}”定义无效：${uiBehaviorDefinitionProblem(graph)}。`);
    else if (!authoring && graph.name !== offered.name) problems.add(`清单里的${label}名称“${offered.name}”与扩展内的“${graph.name}”不一致。`);
    else add({ kind: 'blueprint', id: graph.id, name: graph.name, graph: structuredClone(graph) });
  }

  const includeConfirmationPage = (owner: string, pageId: string) => {
    const problem = confirmationPageProblem(project, pageId);
    if (problem) { problems.add(`${owner}：${problem}`); return false; }
    if (pageId === defaultConfirmationPageId || byId.get(pageId)?.kind === 'gamePage') return true;
    const content = selfContainedGamePage(project, pageId)!;
    return add({ kind: 'gamePage', id: pageId, name: content.page.name, content });
  };
  const includeGamePage = (owner: string, pageId: string) => {
    if (byId.get(pageId)?.kind === 'gamePage') return true;
    const content = selfContainedGamePage(project, pageId);
    if (!content) { problems.add(`${owner}使用的${title('customPage', pageId)}不存在。`); return false; }
    return add({ kind: 'gamePage', id: pageId, name: content.page.name, content });
  };
  const includeDataDialog = (owner: string, pageId: string, ownPage?: string) => {
    const problem = dataDialogTransferProblem(project, pageId);
    if (problem) { problems.add(`${owner}：${problem}`); return false; }
    if (pageId !== defaultConfirmationPageId) return includeGamePage(owner, pageId);
    if (ownPage === pageId) return true;
    const contract = dataDialogTransferContract(project, pageId);
    if (contract && (contract.inputs.some(port => port.id !== 'message') || contract.outputs.some(port => port.id !== 'confirmed')
      || project.ui.pageInterfaces?.[pageId]?.dialogActions?.length || contract.confirmationAdapter)) {
      problems.add(`${owner}使用了系统确认框的自定义端口或动作；请改用可随扩展带走的自定义叠加弹窗，或把调用放在系统确认框的页面事件中。`);
      return false;
    }
    return true;
  };

  const confirmationComponentOwner = (pageId: string, componentId: string) => {
    const target = byId.get(pageId);
    return target?.kind === 'gamePage' && target.content.page.components.some(component => component.id === componentId);
  };

  const loosePageProblem = (owner: string, pageId: string) => `${owner}用到了${title('customPage', pageId)}，扩展暂时不能携带自定义页面作为普通蓝图依赖。游戏页请通过玩法预设调用，确认弹窗请使用“显示确认框”。`;

  const include = (owner: string, found: CollectedReference, row?: { components: UiComponent[]; control: UiComponent }) => {
    if (found.role !== 'use' || selfContained.has(found.kind)) return;
    const target = title(found.kind, found.id);
    if (found.kind === 'variable') {
      const variable = variables.get(found.id);
      if (!variable) problems.add(`${owner}使用的${target}不存在。`);
      else if (variable.source) {
        // The game supplies these to every work alike, so the content reads the adopting work's own.
        const problem = gameDataParameterProblem(variable);
        if (problem) problems.add(problem);
        else if (found.writes) problems.add(`${owner}会改写${target}；游戏数据由游戏提供，只能读取。`);
        else if (gameDataEntry(variable.source).list && (!row || uiRepeatDataProblem(project, row.components, row.control, variable.id))) problems.add(`${owner}读取的${target}只在对应列表的重复行内可用。`);
        else gameData.set(variable.id, variable.source);
      } else {
        actualAccess.set(found.id, found.writes ? 'readWrite' : actualAccess.get(found.id) ?? 'read');
        const binding = bound.get(found.id);
        if (!authoring && !binding) problems.add(`${owner}使用了${target}。请在清单里声明它由使用扩展的作品提供。`);
        else if (!authoring && found.writes && binding?.access !== 'readWrite') problems.add(`${owner}会改写${target}；清单只允许读取这个参数。`);
      }
      return;
    }
    // A page's variables and animations are named by the page's own graphs, which travel with it.
    if (found.kind === 'pageVariable') { problems.add(`${owner}读写了页面变量；只有页面自己的事件蓝图可以使用页面变量。请把这部分逻辑放进那一页的事件图。`); return; }
    if (found.kind === 'uiAnimation') { problems.add(`${owner}播放或停止了${target}；界面动画只能由它所在页面的事件蓝图控制。请把这部分逻辑放进那一页的事件图。`); return; }
    if (found.kind === 'uiAnimationPreset') {
      if (!isBuiltinUiAnimationPresetId(found.id) && byId.get(found.id)?.kind !== 'animationPreset') includeAnimationPreset(found.id, `${owner}使用的${target}不存在。`);
      return;
    }
    if (found.kind === 'uiClickPlan') {
      if (byId.get(found.id)?.kind !== 'clickPlan') includeClickPlan(found.id, `${owner}使用的${target}不存在。`);
      return;
    }
    if (found.kind === 'dataTable') {
      if (byId.get(found.id)?.kind !== 'dataTable') includeDataTable(found.id, `${owner}使用的${target}不存在（${found.path.join('.')}）。`);
      return;
    }
    if (found.kind === 'customPage' && byId.get(found.id)?.kind === 'gamePage') return;
    if (found.kind !== 'asset' && found.kind !== 'graph' && found.kind !== 'flowStyle' && found.kind !== 'uiPrefab') { problems.add(`${owner}用到了${target}，扩展暂时不能携带${referenceKindNames[found.kind]}。`); return; }
    if (byId.get(found.id)?.kind === (found.kind === 'graph' ? 'blueprint' : found.kind === 'uiPrefab' ? 'prefab' : found.kind)) return;
    if (found.kind === 'uiPrefab') {
      const prefab = project.ui.prefabs?.find(prefab => prefab.id === found.id);
      if (!prefab) problems.add(`${owner}使用的预制体“${found.id}”不存在。`);
      else add({ kind: 'prefab', id: prefab.id, name: prefab.name, content: structuredClone(prefab) });
      return;
    }
    if (found.kind === 'flowStyle') {
      const style = flowStyles.get(found.id);
      if (!style) problems.add(`${owner}使用的${target}不存在。`);
      else add({ kind: 'flowStyle', id: style.id, name: style.name, content: structuredClone(style) });
      return;
    }
    if (found.kind === 'graph') {
      const graph = graphs.get(found.id);
      if (!graph) problems.add(`${owner}调用的${target}不存在。`);
      else if (graph.uiPageId) problems.add(`${owner}调用了页面的事件蓝图“${graph.name}”；事件蓝图只随它自己的页面和界面方案一起做成扩展。`);
      else if (graph.componentDefinition?.version === 2 && uiBehaviorDefinitionProblem(graph)) problems.add(`${owner}使用的组件“${graph.name}”：${uiBehaviorDefinitionProblem(graph)}。`);
      else add({ kind: 'blueprint', id: graph.id, name: graph.name, graph: structuredClone(graph) });
      return;
    }
    const asset = assets.get(found.id);
    if (!asset) { problems.add(`${owner}使用的${target}不存在。`); return; }
    if (asset.kind === 'script') { problems.add(`${owner}使用了脚本${target}；扩展不能携带脚本。`); return; }
    if (!authoring) {
      if (asset.externalPath || asset.externalFiles) problems.add(`${target}引用了扩展文件夹之外的文件。`);
      for (const file of assetFiles(asset)) if (!files.has(portable(file))) problems.add(`清单缺少${target}的文件校验值：${portable(file)}。`);
    }
    add({ kind: 'asset', id: asset.id, name: asset.name, asset: structuredClone(asset) });
  };
  const scopedPort = (owner: string, found: CollectedReference, host?: string, localGraphs?: readonly BlueprintGraph[]) => {
    if (found.role !== 'use' || !['pageInput', 'pageOutput', 'pageVariable', 'uiDialogAction', 'uiClickPlanInput', 'uiClickPlanOutput', 'graphInput', 'graphOutput', 'componentEvent'].includes(found.kind)) return false;
    const addresses = found.owner ? [found.owner] : found.possibleOwners;
    if (!addresses?.length) {
      const needsOwner = found.kind === 'uiDialogAction' || found.kind === 'componentEvent';
      if (needsOwner) problems.add(`${owner}使用了${referenceKindNames[found.kind]}“${found.id}”，但没有可证明的所属${found.kind === 'componentEvent' ? '蓝图' : '页面'}。`);
      return needsOwner;
    }
    for (const address of addresses) {
      const page = address.kind === 'page' ? address.id : undefined;
      let exists = false;
      if (page) {
        if (!page.startsWith('ui:')) includeGamePage(owner, page);
        const definition = uiPageInterface(project, page);
        if (found.kind === 'pageVariable') exists = !!project.ui.pageVariables?.[page]?.some(port => port.id === found.id);
        if (found.kind === 'pageInput' || found.kind === 'pageOutput') exists = !!definition?.[found.kind === 'pageInput' ? 'inputs' : 'outputs'].some(port => port.id === found.id);
        if (found.kind === 'uiDialogAction') exists = !!dataDialogTransferContract(project, page)?.actions.some(action => action.id === found.id);
        if (page.startsWith('ui:') && page !== host && !resources.some(resource => resource.kind === 'page' && 'ui:' + resource.slot === page)
          && !(page === defaultConfirmationPageId && (!definition?.confirmationAdapter && (found.kind === 'pageInput' && found.id === 'message' || found.kind === 'pageOutput' && found.id === 'confirmed')
            || found.kind === 'uiDialogAction' && ['confirm', 'cancel'].includes(found.id)))) exists = false;
      } else if (address.kind === 'uiClickPlan') {
        const plan = clickPlans.get(address.id);
        exists = !!(found.kind === 'uiClickPlanInput' ? plan?.inputs : plan?.outputs)?.some(port => port.id === found.id);
      } else if (address.kind === 'graph') {
        const graph = localGraphs?.find(item => item.id === address.id) ?? graphs.get(address.id);
        exists = found.kind === 'componentEvent'
          ? graph?.componentDefinition?.version === 2 && (!!graph.componentDefinition.events?.some(event => event.id === found.id)
            || !graph.componentDefinition.events?.length && found.id === 'default' && found.path.includes('eventSources'))
          : !!(found.kind === 'graphInput' ? graph?.exposedInputs : graph?.exposedOutputs)?.some(port => port.id === found.id);
      }
      if (!exists) problems.add(`${owner}引用的${referenceKindNames[found.kind]}“${found.id}”在所属资源“${address.id}”中不存在或不能一起分享。`);
    }
    return true;
  };
  const pageParameterType = (type: BlueprintDataType): type is UiPageParameter['dataType'] => Object.hasOwn(uiPageParameterTypes, type);
  const pageValueProblem = (owner: string, dataType: BlueprintDataType, value: unknown) => {
    if (!pageParameterType(dataType)) { problems.add(`${owner}使用的“${blueprintTypeNames[dataType]}”不是页面接口支持的类型。`); return; }
    if (value === undefined) return;
    if (!validUiPageParameterValue(dataType, value)) problems.add(`${owner}的值与声明的${uiPageParameterTypes[dataType]}类型不符。`);
    else if (dataType === 'ui' && typeof value === 'string' && value && !Object.hasOwn(blueprintScreens, value) && !(value.startsWith('ui:') && Object.hasOwn(builtinUiPages, value.slice(3))) && !context.defines?.('customPage', value)) problems.add(`${owner}指向不存在的页面“${value}”。`);
  };
  const confirmNodeTarget = (graph: BlueprintGraph, found: CollectedReference) => {
    if (found.path[0] !== 'nodes' || typeof found.path[1] !== 'number') return;
    const node = graph.nodes[found.path[1]];
    if (node?.type !== 'confirmMessage') return;
    const pin = found.path[2] === 'pins' && typeof found.path[3] === 'number' ? node.pins[found.path[3]]?.id : found.path[3];
    if (typeof pin === 'string' && (pagePort(pin) || pin === 'pageId')) return uiPageNodePageId(graph, node);
  };
  const checkPageCalls = (owner: string, graph: BlueprintGraph, address?: string) => {
    if (graph.native) problems.add(`${owner}使用高级代码入口；请通过独立的高级代码包分享，普通界面扩展不能携带或隐式执行代码。`);
    for (const pin of [...graph.exposedInputs, ...graph.exposedOutputs]) if (pin.dataType === 'uiObject') problems.add(`${owner}的“${pin.name}”是页面实例引用，不能用作公开接口。`);
    const staticValues: StaticValueContext = { project, graph, inputs: new Map(), results: new Map(), onRead: () => undefined, uiValue: () => unknownBlueprintValue };
    for (const node of graph.nodes) {
      const objectProblem = uiObjectBlueprintShapeProblem(node);
      if (objectProblem) { problems.add(`${owner}的节点“${node.name}”：${objectProblem}`); continue; }
      if (node.type === 'runClickPlan') {
        const owned = sceneOwnedClickPlan(project, graph, node);
        if (owned) {
          const owner = project.gamePresets?.find(preset => preset.pageId === graph.uiPageId && preset.scene?.bindings.graphId === graph.id && preset.scene.bindings.points.some(point => point.operationsNodeId === node.id));
          if (owner) includeGamePreset(owner.id, '互动点所属的场景已不存在。');
        }
        const issue = clickPlanNodeTransferProblem(clickPlans.get(String(node.properties.planId ?? '')), node, graph.links, !!owned);
        if (issue) problems.add(`${owner}的节点“${node.name}”：${issue}`);
        continue;
      }
      if (isDataDialogTransferNode(node)) {
        const from = `${owner}的节点“${node.name}”`, pageId = dataDialogTransferPageId(node, graph.uiPageId ?? address);
        const issue = dataDialogNodeTransferProblem(project, graph, node, graph.links, address);
        if (issue) problems.add(`${from}：${issue}`);
        else if (node.type === 'openDataDialog') includeDataDialog(from, pageId, address);
        continue;
      }
      if (!isUiPageInterfaceNode(node.type) || node.type === 'preventPageClose') continue;
      const confirmation = node.type === 'confirmMessage', access = parameterNodes.has(node.type), contractId = uiPageNodeContractId(graph, node);
      const definition = confirmation ? confirmationPageInterface(project, contractId) : uiPageInterface(project, contractId);
      const wires = graph.links.flatMap(link => [
        ...(link.fromNodeId === node.id && pagePort(link.fromPinId) ? [{ id: link.fromPinId, direction: 'output' }] : []),
        ...(link.toNodeId === node.id && pagePort(link.toPinId) ? [{ id: link.toPinId, direction: 'input' }] : []),
      ]);
      const saved = Object.keys(node.properties).filter(pagePort);
      const ports = node.pins.filter(pin => pagePort(pin.id) || access && pin.id === 'value');
      const linked = graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'pageId');
      const target = linked ? blueprintStaticInput(staticValues, node, 'pageId') : node.type === 'eventPage' ? uiPageNodePageId(graph, node) : blueprintInputValue(node, 'pageId') ?? uiPageNodePageId(graph, node);
      if (node.type === 'showUiPage' && typeof target === 'string' && target !== address && context.defines?.('customPage', target)) { problems.add(loosePageProblem(owner, target)); continue; }
      const declared = (contract?: UiPageInterface) => !!contract && (!uiPageInterfaceKnown(contract) || contract.recovery !== undefined || contract.confirmationAdapter !== undefined || contract.outputs.length > 0 || node.type !== 'eventPage' && contract.inputs.length > 0);
      if (!access && !wires.length && !saved.length && !ports.length && !declared(definition) && !(typeof target === 'string' && declared(project.ui.pageInterfaces?.[target]))) continue;
      const from = `${owner}的节点“${node.name}”`;
      const engineOnly = confirmation && contractId === defaultConfirmationPageId && address !== contractId;
      if (confirmation) {
        if (linked) { problems.add(`${from}的确认框页面需静态选择，不能带入页面连线。`); continue; }
        if (!includeConfirmationPage(from, contractId)) continue;
        if (engineOnly && (definition?.confirmationAdapter || [...ports.map(pin => pin.id), ...wires.map(wire => wire.id), ...saved].some(id => id !== 'out_confirmed'))) {
          problems.add(`${from}使用了系统确认框的自定义接口；接收作品不一定采用该内置页面。请将此节点放在确认框的页面事件中，或改用自定义叠加弹窗。`); continue;
        }
      } else {
        if (!address) { problems.add(`${owner}读写了页面输入或输出（节点“${node.name}”）；独立蓝图不能依赖某一页已被采用。请在该页的事件蓝图中读写，或通过蓝图的输入和输出传值。`); continue; }
        if (target === unknownBlueprintValue) { problems.add(`${from}动态选择页面，不能确认输入或结果属于这一页；请明确选择本页。`); continue; }
        if (contractId !== address || target !== address) { problems.add(`${from}使用了其他页面的输入或结果；接收作品可以单独采用每一页，请改为读写这一页自己的接口。`); continue; }
      }
      if (!uiPageInterfaceKnown(definition)) continue;
      if (access && !(node.type === 'getPageInput' ? definition?.inputs : definition?.outputs)?.some(parameter => parameter.id === node.properties.parameterId)) {
        problems.add(`${from}使用的页面${node.type === 'getPageInput' ? '输入' : '结果'}“${node.properties.parameterId || '未选择'}”不存在或方向不符，请重新选择。`); continue;
      }
      const expected = (uiPageNodePins(project, graph, node) ?? []).filter(pin => (pagePort(pin.id) || access && pin.id === 'value') && (!engineOnly || pin.id === 'out_confirmed'));
      const missing = expected.some(pin => !(confirmation && pin.id === 'out_confirmed' && contractId === defaultConfirmationPageId && !wires.some(wire => wire.id === pin.id)) && !ports.some(actual => actual.id === pin.id && actual.direction === pin.direction && actual.dataType === pin.dataType));
      if (missing || ports.some(pin => !expected.some(item => item.id === pin.id && item.direction === pin.direction && item.dataType === pin.dataType)) ||
          saved.some(id => !expected.some(pin => pin.id === id && pin.direction === 'input')) || wires.some(wire => !expected.some(pin => pin.id === wire.id && pin.direction === wire.direction))) {
        problems.add(`${from}保存的参数或连线与页面接口不同步，请在事件图重新选择页面或参数。`); continue;
      }
      if (confirmation) for (const pin of expected) {
        if (pin.direction === 'input' && pin.required && pin.defaultValue === undefined && !saved.includes(pin.id) && !wires.some(wire => wire.id === pin.id && wire.direction === 'input')) problems.add(`${from}缺少确认框输入“${pin.name}”。`);
      }
      for (const pin of ports) {
        if (pin.dataType === 'exec' || pin.dataType === 'any') continue;
        pageValueProblem(`${from}连接点“${pin.name}”`, pin.dataType, pin.defaultValue);
        if (Object.hasOwn(node.properties, pin.id)) pageValueProblem(`${from}参数“${pin.name}”`, pin.dataType, node.properties[pin.id]);
      }
    }
  };
  const unknown = (owner: string, graph: BlueprintGraph, known: ReadonlySet<string>, stamped = false) => {
    for (const gap of undescribedIdentities(graph, graphShape, known, context)) {
      if (!gap.key && gap.path.length === 1 && gap.path[0] === 'name') continue;
      if (graph.componentDefinition && !gap.key && gap.path.length === 3 && (gap.path[0] === 'exposedInputs' || gap.path[0] === 'exposedOutputs')
        && ['name', 'description'].includes(String(gap.path[2]))) continue;
      if (!gap.key && gap.path[0] === 'componentDefinition' && gap.path[1] === 'targets' && gap.path.length === 3 && graph.componentDefinition?.targets?.[String(gap.path[2])] === gap.id) continue;
      if (!gap.key && gap.path[0] === 'componentDefinition' && gap.path[1] === 'routes' && gap.path.length === 4
        && ['kind', 'action', 'binding', 'view', 'preference', 'preferenceValue', 'property'].includes(String(gap.path[3]))) continue;
      const node = gap.path[0] === 'nodes' && typeof gap.path[1] === 'number' ? graph.nodes[gap.path[1]] : undefined;
      // The stamp of a parameter link repeats the graph's own identities and is written again where the graph arrives.
      if (stamped && node && gap.path[2] === 'properties' && gap.path[3] === uiParameterBindingMarker) continue;
      if (node && (isUiPageInterfaceNode(node.type) || isDataDialogTransferNode(node) || node.type === 'runClickPlan')) {
        const pin = gap.path[2] === 'properties' ? node.pins.find(pin => pin.id === gap.path[3]) : gap.path[2] === 'pins' && typeof gap.path[3] === 'number' ? node.pins[gap.path[3]] : undefined;
        if (pin && (pagePort(pin.id) || parameterNodes.has(node.type) && pin.id === 'value' || node.type === 'confirmMessage' && pin.id === 'message')) {
          if (gap.path[2] === 'pins' && ['id', 'name', 'description'].includes(String(gap.path[4]))) continue;
          if (pin.dataType === 'string' && (gap.path[2] === 'properties' || gap.path[4] === 'defaultValue')) continue;
        }
      }
      problems.add(`${owner}${node ? `的节点“${node.name}”` : ''}里有当前版本认不出的引用（${gap.path.slice(node ? 2 : 0).join('.')}：${gap.id}）。为避免加入后失效，已停止。`);
    }
  };
  const planReferences = new Map<string, CollectedReference[]>();
  const pageOwner = (id: string) => resources.filter(resource => resource.kind === 'page'
    ? resource.content.components.some(component => component.id === id)
    : resource.kind === 'gamePage' && resource.content.page.components.some(component => component.id === id));
  // Resources added while walking are walked in turn.
  for (let index = 0; index < resources.length; index++) {
    const resource = resources[index];
    if (resource.kind === 'clickPlan') {
      const owner = `点击步骤“${resource.name}”`;
      const references = collectReferences(resource.content, uiClickPlanShape, context).filter(found => found.role === 'use');
      planReferences.set(resource.id, references);
      const ownerPages = context.clickPlanPages?.(resource.id) ?? [];
      for (const pageId of ownerPages.length ? ownerPages : [undefined]) {
        const scope = resources.find(item => item.kind === 'page' && 'ui:' + item.slot === pageId);
        const scheme = scope && manifest.provides.find(item => item.kind === 'page' && item.id === scope.id);
        const source = scheme?.kind === 'page' ? { ...project, ui: { ...project.ui, activeInstanceId: scheme.scheme } } : project;
        const issue = uiClickPlanProblems(source, resource.content, pageId ? { pageId } : {})[0];
        if (issue) problems.add(`${owner}无法安全分享：${issue.message}`);
      }
      for (const step of uiClickPlanRows(resource.content)) if (step.kind === 'dialog') includeDataDialog(owner, step.pageId);
      if (ownerPages.length === 1 && ownerPages[0].startsWith('ui:') && !resources.some(item => item.kind === 'page' && 'ui:' + item.slot === ownerPages[0])
        && [...uiClickPlanRows(resource.content)].some(step => step.kind === 'finishDialog')) problems.add(`${owner}会完成所属系统弹窗，必须同时分享该系统页面。`);
      for (const found of references) {
        if (scopedPort(owner, found)) continue;
        if (found.kind === 'customPage') includeGamePage(owner, found.id);
        else if (referenceScopes[found.kind] === 'project' && found.kind !== 'component') include(owner, found);
      }
    } else if (resource.kind === 'dataTable') {
      const issues = dataTableProblems(project, [resource.content]);
      if (issues.length) {
        for (const issue of issues) problems.add(issue.message);
        continue;
      }
      for (const found of collectReferences(resource.content, dataTableShape, context)) {
        if (found.role === 'use' && (found.kind === 'asset' || found.kind === 'dataTable')) include(`数据表“${resource.name}”`, found);
      }
    } else if (resource.kind === 'editorPage') {
      for (const id of resource.content.presetIds) includeGamePreset(id, `编辑页“${resource.name}”引用的玩法预设“${id}”不存在。`);
    } else if (resource.kind === 'gamePreset') {
      const owner = `玩法预设“${resource.name}”`;
      if (resource.content.editorPageId) includeEditorPage(resource.content.editorPageId, `${owner}归属的编辑页不存在。`);
      for (const found of collectReferences(resource.content, gamePresetShape, context)) {
        if (found.role !== 'use' || found.path[0] !== 'inputs') continue;
        if (found.kind === 'asset' || found.kind === 'variable') include(owner, found);
        if (['scene', 'character'].includes(found.kind) || found.kind === 'customPage' && found.id !== resource.content.pageId) problems.add(`${owner}的默认值依赖${title(found.kind, found.id)}，请改由剧情调用时传入。`);
      }
    } else if (resource.kind === 'page' || resource.kind === 'gamePage') {
      const gamePage = resource.kind === 'gamePage' ? resource.content.page : undefined;
      const owner = `页面“${resource.name}”`, controls = pageControls.get(resource.id) ?? new Set(gamePage?.components.map(item => item.id)), logic = resource.content.logic, own = declaredBy(logic), address = resource.kind === 'page' ? 'ui:' + resource.slot : resource.id;
      // The page's own graphs are part of it; any other graph it names is a blueprint that comes along.
      const carry = (from: string, found: CollectedReference, row?: { components: UiComponent[]; control: UiComponent }, localGraphs = logic?.graphs) => {
        if (scopedPort(from, found, address, localGraphs)) return;
        if ((found.kind !== 'graph' || !own.graphs.has(found.id)) && (found.kind !== 'customPage' || found.id !== address)) include(from, found, row);
      };
      const components = resource.kind === 'page' ? resource.content.components : resource.content.page.components;
      if (gamePage) {
        if (logic?.graphs.some(graph => graph.uiInstanceId || graph.nodes.some(node => !!node.properties.uiInstanceId)) || logic?.animations.some(clip => clip.uiInstanceId && clip.uiInstanceId !== 'base')) problems.add(`${owner}使用了特定界面方案的事件或动画；游戏页需使用独立的页面作用域。`);
        for (const graph of graphs.values()) if (!graph.uiPageId && graph.nodes.some(node => controlEvents.has(node.type) && controls.has(String(node.properties.componentId ?? '')) || pageEvents.has(node.type) && node.properties.pageId === address)) problems.add(`${owner}在非页面事件蓝图“${graph.name}”中注册了事件，请移到游戏页的事件图。`);
      }
      const controlsById = new Map(components.map(component => [component.id, component]));
      for (const name of missingComponentDefinitions(components, logic?.graphs)) problems.add(`${owner}使用的自定义组件“${name}”缺少定义。请恢复对应扩展或先解除挂载，再制作扩展。`);
      for (const problem of uiStageDisplayTransferProblems(project, address, components)) problems.add(`${owner}：${problem}`);
      const motionProblem = dialogMotionWindowProblem(resource.kind === 'page' ? resource.content.settings.dialogMotion : resource.content.page.dialogMotion, components);
      if (motionProblem) problems.add(`${owner}：${motionProblem}`);
      for (const instance of resource.content.prefabInstances ?? []) {
        if (!controls.has(instance.rootId) || instance.baseline.components.some(component => !controls.has(instance.ids[component.id]))) problems.add(`${owner}没有包含预制体实例的完整子对象。`);
        include(owner, { kind: 'uiPrefab', id: instance.prefabId, role: 'use', path: [] });
        for (const name of missingComponentDefinitions(instance.baseline.components, instance.baseline.graphs)) problems.add(`${owner}的预制体还原记录使用的自定义组件“${name}”缺少定义。请恢复对应扩展后再制作。`);
        for (const component of instance.baseline.components) {
          const target = component.confirmBeforeClick?.pageId;
          if (target) includeConfirmationPage(`${owner}的预制体还原记录`, target);
        }
        for (const found of collectReferences(instance.baseline, uiPrefabSnapshotShape, context)) {
          if (found.kind === 'uiPrefab' || found.path[0] === 'components' && confirmationInputKey(found, 2)) continue;
          const ids = new Set(uiPrefabInternalIds(instance.baseline));
          if (ids.has(found.id) && ['component', 'graph', 'uiAnimation'].includes(found.kind)) continue;
          carry(owner, found, undefined, instance.baseline.graphs);
        }
      }
      for (const control of components) {
        const button = control.confirmBeforeClick, confirmation = button ? button.pageId ?? defaultConfirmationPageId : undefined;
        if (confirmation) {
          const from = `${owner}按钮“${control.name || control.id}”的二次确认`;
          const problem = confirmationCallProblem(project, confirmation, button?.inputs);
          if (problem) problems.add(`${from}：${problem}`);
          else includeConfirmationPage(from, confirmation);
          if (confirmation === defaultConfirmationPageId && address !== confirmation && (project.ui.pageInterfaces?.[confirmation]?.confirmationAdapter || Object.keys(button?.inputs ?? {}).some(input => input !== 'message'))) problems.add(`${from}依赖系统确认框的自定义输入或确认调用映射；请选择可随扩展带走的自定义叠加弹窗。`);
        }
        if (control.transformInput) {
          const problem = uiTransformInputProblem(project, address, control.transformInput, control, components);
          if (problem) problems.add(`${owner}的“${control.name || control.id}”：${problem}`);
        }
        for (const found of collectReferences(control, componentShape, context)) {
          const slotIndex = found.path[0] === 'controller' && typeof found.path[2] === 'number' ? found.path[2] : undefined;
          const controllerRoute = slotIndex !== undefined && found.path[1] === 'routes' ? control.controller?.routes[slotIndex] : undefined;
          const controllerSlot = controllerRoute ?? (slotIndex !== undefined && found.path[1] === 'openSlots' ? control.controller?.openSlots?.[slotIndex] : undefined);
          const target = controllerRoute && controlsById.get(controllerRoute.targetId);
          const from = found.path[0] === 'controller' ? `${owner}的页面控制器“${control.name || control.id}”` : owner;
          if (controllerSlot && (controllerSlot.kind === 'pageInput' || controllerSlot.kind === 'pageOutput')) {
            if (found.kind === 'pageInput' || found.kind === 'pageOutput') {
              const definition = address === defaultConfirmationPageId ? confirmationPageInterface(project, address) : resource.content.pageInterface;
              const fields = definition?.[found.kind === 'pageInput' ? 'inputs' : 'outputs'];
              if (controllerSlot.pageId !== address || !fields?.some(field => field.id === found.id)) problems.add(`${from}引用的页面接口字段不属于本页或已不存在，不能安全分享。`);
            }
            if (found.kind === 'pageInput' || found.kind === 'pageOutput' || found.kind === 'builtinPage' || found.kind === 'customPage') continue;
          }
          if (found.path[0] === 'transformInput' && found.path[1] !== 'stack' || confirmationInputKey(found)) continue;
          if (found.path[0] === 'propertyControls' && found.path.includes('stack') && found.kind === 'customPage' && found.id !== address) {
            includeGamePage(from, found.id);
            continue;
          }
          if (found.kind !== 'component') carry(from, found, { components, control: target || control });
          else if (found.role === 'use' && !controls.has(found.id) && !(confirmation && found.path[0] === 'confirmBeforeClick' && confirmationComponentOwner(confirmation, found.id))) problems.add(controllerRoute ? `${from}指向不在这一页的对象或组件“${found.id}”。`
            : found.path[0] === 'scriptBehaviors' ? `${owner}挂载的组件或旧版脚本引用了不在这一页的触发来源或目标“${found.id}”。`
              : found.path[0] === 'confirmBeforeClick' ? `${owner}里的二次确认引用了不随扩展携带的控件“${found.id}”。`
                : `${owner}里有控件的上级对象不在这一页。`);
        }
      }
      const pageSettingsReferences = resource.kind === 'page' ? collectReferences(resource.content.settings, pageSettingsShape, context) : collectReferences({ ...resource.content.page, components: [] }, customPageShape, context);
      for (const found of pageSettingsReferences) {
        if (found.kind === 'component') {
          if (found.role === 'use' && !controls.has(found.id) && found.path[0] !== 'dialogMotion') problems.add(`${owner}的演出区域引用了不在这一页的对象，请将目标对象一起包含在页面中。`);
        } else carry(owner, found);
      }
      const definition = resource.content.pageInterface;
      if (definition) {
        if (!uiPageInterfaceKnown(definition)) problems.add(`${owner}的接口版本 ${definition.version} 不受支持，请先检查并恢复页面接口。`);
        if (definition.recovery !== undefined) problems.add(`${owner}的接口带有旧定义的恢复快照，不能安全分享。原页和快照保留；请选择没有恢复记录的页面，或从正常备份制作。`);
        const adapterProblem = confirmationAdapterProblem(definition);
        if (adapterProblem) problems.add(`${owner}的确认调用映射无效：${adapterProblem}`);
        if ([definition.confirmationAdapter?.messageInputId, definition.confirmationAdapter?.confirmedOutputId].some(id => id === 'constructor' || id === 'prototype' || id === '__proto__')) problems.add(`${owner}的确认调用映射包含保留的参数标识，不能安全分享。`);
        if (definition.dialogActions?.length) {
          const issue = dataDialogTransferProblem(project, address);
          if (issue) problems.add(`${owner}：${issue}`);
        }
        const seenIds = new Set<string>();
        for (const direction of ['inputs', 'outputs'] as const) {
          const seenNames = new Set<string>();
          for (const parameter of definition[direction]) {
            const input = direction === 'inputs', from = `${owner}的${input ? '输入' : '结果'}“${parameter.name}”`;
            if (seenIds.has(parameter.id)) problems.add(`${from}的标识“${parameter.id}”重复；同一页的每个输入和结果都需要独立标识。`);
            if (seenNames.has(parameter.name)) problems.add(`${from}的名称重复。`);
            if (parameter.direction !== (input ? 'input' : 'output')) problems.add(`${from}的方向与页面接口不符。`);
            if (!gamePage && input && parameter.required && parameter.defaultValue === undefined) problems.add(`${from}是必填参数；系统打开模板页时不能传值，请为它设置默认值。`);
            if (!input && parameter.required) problems.add(`${from}不能设为必填；只有打开页面时的输入可以要求传值。`);
            pageValueProblem(from, parameter.dataType, parameter.defaultValue);
            seenIds.add(parameter.id); seenNames.add(parameter.name);
          }
        }
        for (const found of collectReferences(definition, pageInterfaceShape, context)) {
          const [direction, index] = found.path;
          if (found.role !== 'use' || direction !== 'inputs' && direction !== 'outputs' || typeof index !== 'number') continue;
          const from = `${owner}的${direction === 'inputs' ? '输入' : '结果'}“${definition[direction][index].name}”的默认值`;
          if (found.kind === 'component') { if (!controls.has(found.id)) problems.add(`${from}指向不在这一页的控件“${found.id}”，请清空默认值或选择同页控件。`); }
          else if (found.kind === 'character' || found.kind === 'scene' || found.kind === 'customPage' && found.id !== address) problems.add(`${from}指向作品里的${title(found.kind, found.id)}，不能随包带走。可以保留参数类型并清空默认值，由使用它的作品传值。`);
          else carry(from, found);
        }
      }
      for (const graph of logic?.graphs ?? []) {
        const from = `${owner}的事件蓝图“${graph.name}”`;
        checkPageCalls(from, graph, address);
        if (graph.nodes.some(node => node.type === 'sceneAction')) problems.add(`${from}含有文字指令节点，其中按名称引用的内容无法随扩展改写。`);
        for (const use of pageVariableUses(graph)) {
          if (use.pageId !== address) problems.add(`${from}读写了其他页面的页面变量；页面的事件蓝图只能使用这一页自己的页面变量。`);
          else if (!own.variables.has(use.id)) problems.add(`${from}使用的页面变量已不存在。`);
        }
        for (const found of collectReferences(graph, graphShape, context)) {
          if (found.role !== 'use' || scopedPort(from, found, address, logic?.graphs) || found.kind === 'pageVariable' || found.kind === 'pageInput' || found.kind === 'pageOutput') continue;
          const node = found.path[0] === 'nodes' && typeof found.path[1] === 'number' ? graph.nodes[found.path[1]] : undefined;
          const dialog = node?.type === 'openDataDialog' ? dataDialogTransferPageId(node) : confirmNodeTarget(graph, found);
          if (found.kind === 'component') { if (!controls.has(found.id) && !confirmationComponentOwner(dialog ?? '', found.id)) problems.add(`${from}操作了不在这一页的控件；请让控件与其所属页面一起分享。`); }
          else if (node?.type === 'openDataDialog' && found.kind === 'customPage') includeGamePage(from, found.id);
          else if (found.kind === 'uiAnimation') { if (!own.animations.has(found.id)) problems.add(`${from}用到的${title('uiAnimation', found.id)}不属于这一页的当前界面方案，无法随页面带走。`); }
          else carry(from, found);
        }
        unknown(from, graph, new Set([...guarded, ...own.variables]), true);
      }
      for (const clip of logic?.animations ?? []) {
        if (collectReferences(clip, uiAnimationShape, context).some(found => found.kind === 'component' && found.role === 'use' && !controls.has(found.id))) problems.add(`${owner}的界面动画“${clip.name}”有轨道指向不在这一页的控件。`);
      }
    } else if (resource.kind === 'prefab') {
      const owner = `预制体“${resource.name}”`, prefab = resource.content, own = new Set(uiPrefabInternalIds(prefab));
      for (const problem of uiPrefabProblems(project, prefab)) problems.add(`${owner}：${problem}`);
      for (const component of prefab.components) if (component.confirmBeforeClick) {
        const call = component.confirmBeforeClick, pageId = call.pageId ?? defaultConfirmationPageId;
        const from = `${owner}按钮“${component.name || component.id}”的二次确认`;
        const problem = confirmationCallProblem(project, pageId, call.inputs);
        if (problem) problems.add(`${from}：${problem}`);
        else includeConfirmationPage(from, pageId);
        if (pageId === defaultConfirmationPageId && Object.keys(call.inputs ?? {}).some(input => input !== 'message')) problems.add(`${from}传入了系统确认框的自定义输入；请选择可随扩展带走的自定义叠加弹窗。`);
      }
      for (const graph of prefab.graphs) checkPageCalls(`${owner}的蓝图“${graph.name}”`, graph);
      for (const found of collectReferences(prefab, uiPrefabShape, uiPrefabContext(project, prefab))) {
        if (found.role !== 'use' || found.path[0] === 'bindings' || own.has(found.id) && uiPrefabPartReference(found.kind)) continue;
        const control = found.path[0] === 'components' && typeof found.path[1] === 'number' ? prefab.components[found.path[1]] : undefined;
        if (control && confirmationInputKey(found, 2)) continue;
        if (scopedPort(owner, found, undefined, prefab.graphs)) continue;
        if (found.kind === 'customPage' && found.path.includes('stack')) includeGamePage(owner, found.id);
        else include(owner, found, control ? { components: prefab.components, control } : undefined);
      }
      for (const graph of prefab.graphs) {
        if (graph.nodes.some(node => node.type === 'sceneAction')) problems.add(`${owner}的蓝图“${graph.name}”包含按名称引用内容的文字指令，无法安全携带。`);
        unknown(`${owner}的蓝图“${graph.name}”`, graph, new Set([...guarded, ...own]), true);
      }
    } else if (resource.kind === 'theme') {
      for (const found of collectReferences(resource.content, themeSettingShape, context)) include(extensionThemeNames[resource.slot], found);
    } else if (resource.kind === 'flowStyle') {
      for (const found of collectReferences(resource.content, flowStyleShape, context)) {
        const owner = `节点外观预设“${resource.name}”`;
        include(owner, found);
        if (found.kind !== 'asset' || found.role !== 'use') continue;
        const asset = assets.get(found.id), expected = found.path[0] === 'skin' ? 'image' : 'font';
        if (asset && asset.kind !== expected) problems.add(`${owner}的${found.path.join('.')}需要${expected === 'image' ? '图片' : '字体'}素材，“${asset.name}”的类型不符。`);
      }
    } else if (resource.kind === 'blueprint') {
      const graph = resource.graph, component = !!graph.componentDefinition;
      const owner = `${component ? '组件' : '蓝图'}“${resource.name}”`;
      const scriptProblem = graph.componentDefinition ? uiBehaviorDefinitionProblem(graph) : behaviorScriptProblem(graph);
      if (scriptProblem) problems.add(`${owner}：${scriptProblem}`);
      const moduleProblem = graph.actionModule && uiActionModuleProblem(graph);
      if (moduleProblem) problems.add(`${owner}的动作模块配置无效：${moduleProblem}`);
      if (graph.componentDefinition?.version === 2) {
        for (const node of graph.nodes) if (node.type === 'event') {
          const expected = componentBlueprintPins(project, graph, node);
          if (!expected || expected.length !== node.pins.length || expected.some(pin => !node.pins.some(existing => pin.id === existing.id && pin.direction === existing.direction && pin.dataType === existing.dataType))) {
            problems.add(`“${graph.name} / ${node.name}”：组件事件入口的输出连接点与事件定义不一致，请同步事件定义。`);
          }
        }
        const functions = new Set(graph.componentDefinition.capabilities?.functions);
        for (const functionId of functions) {
          const helper = graphs.get(functionId);
          if (!helper || helper.kind !== 'function' || helper.native || helper.uiPageId || helper.uiInstanceId || isTimelineResource(helper)) problems.add(`${owner}声明调用的共享蓝图“${functionId}”不存在或不是独立的普通蓝图函数。`);
        }
        for (const node of graph.nodes) if (node.type === 'callFunction' && !functions.has(String(node.properties.graphId ?? ''))) {
          problems.add(`${owner}的“${node.name}”节点调用了未声明的蓝图函数。请先在组件能力中声明。`);
        }
      }
      if (Object.values(graph.componentDefinition?.routes ?? {}).some(route => route.kind === 'pageInput' || route.kind === 'pageOutput')) {
        problems.add(`${owner}的自定义组件引用了特定页面的输入或返回值，不能在其他作品安全绑定；请改用作品参数，或把联动写在页面中。`);
      }
      checkPageCalls(owner, graph);
      if (graph.uiPageId) problems.add(`${owner}是页面的事件蓝图，只随它自己的页面一起做成扩展，不能单独提供。`);
      if (graph.nodes.some(node => node.type === 'sceneAction')) problems.add(`${owner}含有文字指令节点，其中按名称引用的内容无法随扩展改写。`);
      for (const found of collectReferences(graph, graphShape, context)) {
        if (found.kind === 'pageVariable') { include(owner, found); continue; }
        if (scopedPort(owner, found) || found.kind === 'pageInput' || found.kind === 'pageOutput') continue;
        const node = found.path[0] === 'nodes' && typeof found.path[1] === 'number' ? graph.nodes[found.path[1]] : undefined;
        const dialog = node?.type === 'openDataDialog' ? dataDialogTransferPageId(node) : confirmNodeTarget(graph, found);
        if (node?.type === 'openDataDialog' && found.kind === 'customPage' && found.role === 'use') includeGamePage(owner, found.id);
        else if (found.kind === 'customPage' && found.role === 'use' && !dialog) problems.add(loosePageProblem(owner, found.id));
        else if (found.kind === 'component') { if (found.role === 'use' && !confirmationComponentOwner(dialog ?? '', found.id)) problems.add(`${owner}会操作界面控件；这类蓝图暂时不能做成扩展。`); }
        else include(owner, found);
      }
      unknown(owner, graph, guarded);
    }
  }
  const plans = resources.flatMap(resource => resource.kind === 'clickPlan' ? [resource.content] : []);
  const validPlans = uiClickPlanLibrarySchema.safeParse(plans);
  if (!validPlans.success) problems.add(`扩展里的点击步骤预设无法安全展开：${validPlans.error.issues[0].message}`);
  for (const plan of plans) for (const found of planReferences.get(plan.id) ?? []) {
    if (found.kind !== 'component') continue;
    const owners = pageOwner(found.id);
    const page = owners[0]?.kind === 'gamePage' ? owners[0].id : owners[0]?.kind === 'page' ? 'ui:' + owners[0].slot : undefined;
    const hosts = context.clickPlanPages?.(plan.id) ?? [];
    if (owners.length !== 1 || !hosts.length || hosts.some(host => host !== page)) problems.add(`点击步骤“${plan.name}”固定引用了控件“${found.id}”，其页面未一起分享或无法证明与所有调用点同页。请改用点击对象或明确的输入。`);
  }
  const bindings = project.variables.flatMap(variable => {
    const access = actualAccess.get(variable.id);
    return access ? [{ id: variable.id, name: variable.name || variable.id, type: parameterKind(variable), access }] : [];
  });
  if (!authoring) for (const binding of manifest.bindings) {
    if (binding.access === 'readWrite' && actualAccess.get(binding.id) !== 'readWrite') problems.add(`清单申请了“${binding.name}”的写入权限，但扩展内容没有写入这个参数。请按实际用途声明权限。`);
  }
  for (const resource of resources) {
    const offered = manifest.provides.find(item => item.id === resource.id);
    const sources = packageResourceOrigins(project, resource, offered?.kind === 'page' ? offered.scheme : undefined);
    if (sources.length) resource.sources = sources;
  }
  return { resources, bindings, gameData: [...gameData].map(([id, key]) => ({ id, source: key })), problems: [...problems] };
}

export interface PackagePlacement {
  /** The identity in the work for something the package names `key`. Stable across reinstalling and updating. */
  idFor(key: string): string;
  variables: ReadonlyMap<string, Pick<Variable, 'id' | 'persistent'>>;
}
export type PlacedResource = (
  | { kind: 'page'; id: string; name: string; projectId: string; slot: ExtensionPageSlot; baseline: ExtensionPageContent }
  | { kind: 'theme'; id: string; name: string; projectId: string; slot: ExtensionThemeSlot; baseline: ExtensionThemeValue }
  | { kind: 'flowStyle'; id: string; name: string; projectId: string; baseline: FlowStyle }
  | { kind: 'animationPreset'; id: string; name: string; projectId: string; baseline: UiAnimationPreset }
  | { kind: 'clickPlan'; id: string; name: string; projectId: string; baseline: UiClickPlan }
  | { kind: 'gamePreset'; id: string; name: string; projectId: string; baseline: GamePreset }
  | { kind: 'dataTable'; id: string; name: string; projectId: string; baseline: DataTable }
  | { kind: 'editorPage'; id: string; name: string; projectId: string; baseline: EditorPage }
  | { kind: 'gamePage'; id: string; name: string; projectId: string; baseline: ExtensionGamePage }
  | { kind: 'prefab'; id: string; name: string; projectId: string; baseline: UiPrefab }
  | { kind: 'blueprint'; id: string; name: string; projectId: string; baseline: BlueprintGraph }
  | { kind: 'asset'; id: string; name: string; projectId: string; baseline: Asset }) & { sources?: ExtensionOrigin[] };

/** The package's content as it will be stored in a work: renamed to the work's identities and pointing at its copies of the files. */
export function placePackage(source: ExtensionSource, contents: PackageContents, placement: PackagePlacement): PlacedResource[] {
  const { idFor, variables } = placement, context = referenceContext(projectIdentities(source.project), source.project.variables, source.project);
  const carried = new Map(contents.resources.map(resource => [resource.id, resource.kind]));
  const hashes = new Map(source.manifest.files.map(file => [file.path, file.sha256]));
  const controls = new Map<string, Set<string>>(), gamePageOwners = new Map<string, string>(), allControlOwners = new Map<string, string>();
  const pageResources = new Map<string, { id: string; logic?: ExtensionPageLogic }>();
  for (const resource of contents.resources) {
    if (resource.kind === 'page') {
      const ids = new Set(resource.content.components.map(component => component.id));
      controls.set(resource.id, ids);
      for (const id of ids) allControlOwners.set(id, resource.id);
      pageResources.set('ui:' + resource.slot, { id: resource.id, logic: resource.content.logic });
    }
    if (resource.kind === 'gamePage') {
      const ids = new Set(resource.content.page.components.map(component => component.id));
      controls.set(resource.id, ids);
      for (const id of ids) { gamePageOwners.set(id, resource.id); allControlOwners.set(id, resource.id); }
      pageResources.set(resource.id, { id: resource.id, logic: resource.content.logic });
    }
  }
  const rename = (scope: { page?: string; graph?: string }) => (found: CollectedReference): string | undefined => {
    if (found.kind === 'uiClickPlan') return carried.get(found.id) === 'clickPlan' ? idFor(found.id) : undefined;
    if (found.kind === 'uiAnimationPreset') return carried.get(found.id) === 'animationPreset' ? idFor(found.id) : undefined;
    if (found.kind === 'uiPrefab') return carried.get(found.id) === 'prefab' ? idFor(found.id) : undefined;
    if (found.kind === 'asset') return carried.get(found.id) === 'asset' ? idFor(found.id) : undefined;
    if (found.kind === 'graph') return carried.get(found.id) === 'blueprint' ? idFor(found.id) : undefined;
    if (found.kind === 'flowStyle') return carried.get(found.id) === 'flowStyle' ? idFor(found.id) : undefined;
    if (found.kind === 'customPage') return carried.get(found.id) === 'gamePage' ? idFor(found.id) : undefined;
    if (found.kind === 'gamePreset') return carried.get(found.id) === 'gamePreset' ? idFor(found.id) : undefined;
    if (found.kind === 'dataTable') return carried.get(found.id) === 'dataTable' ? idFor(found.id) : undefined;
    if (found.kind === 'editorPage') return carried.get(found.id) === 'editorPage' ? idFor(found.id) : undefined;
    if (found.kind === 'graphNode') return scope.graph ? idFor(`${scope.graph}/node/${found.id}`) : undefined;
    if (found.kind === 'pageVariable' && found.owner?.kind === 'page') {
      const page = pageResources.get(found.owner.id);
      return page?.logic?.variables.some(variable => variable.id === found.id) ? idFor(`${page.id}/variable/${found.id}`) : undefined;
    }
    if (found.kind === 'component') {
      const page = scope.page && controls.get(scope.page)?.has(found.id) ? scope.page : gamePageOwners.get(found.id) ?? scope.page ?? allControlOwners.get(found.id);
      return page ? idFor(`${page}/control/${found.id}`) : undefined;
    }
    if (found.kind === 'uiScriptBehavior') return scope.page ? idFor(`${scope.page}/behavior/${found.id}`) : undefined;
    if (found.kind === 'variable') return variables.get(found.id)?.id;
  };
  const graphWithBindings = (graph: BlueprintGraph, rewrite: (found: CollectedReference) => string | undefined) => {
    const renamed = rewriteReferences(graph, graphShape, rewrite, context);
    for (const [index, node] of graph.nodes.entries()) {
      if (!['getVariable', 'setVariable'].includes(node.type) || !['project', 'player'].includes(String(node.properties.scope))) continue;
      const target = variables.get(String(node.properties.variableId));
      if (target) renamed.nodes[index].properties.scope = target.persistent ? 'player' : 'project';
    }
    keepParameterLink(graph, renamed);
    return renamed;
  };
  const stored = (file: string) => {
    const digest = hashes.get(portable(file));
    if (!digest) throw new Error(`扩展清单缺少文件校验值：${portable(file)}。`);
    return extensionMediaPath(digest, file);
  };
  return contents.resources.map((resource): PlacedResource => {
    const sources = resource.sources?.filter(origin => extensionOriginKey(origin) !== extensionOriginKey(source.manifest));
    const common = { id: resource.id, name: resource.name, projectId: idFor(resource.id), ...(sources?.length ? { sources: structuredClone(sources) } : {}) };
    if (resource.kind === 'prefab') {
      const own = new Set(uiPrefabInternalIds(resource.content)), outside = rename({});
      const rewrite = (found: CollectedReference) => found.kind === 'uiPrefab' ? idFor(resource.id) : own.has(found.id) && uiPrefabPartReference(found.kind) ? idFor(`${resource.id}/part/${found.id}`) : outside(found);
      const baseline = rewriteReferences(resource.content, uiPrefabShape, rewrite, uiPrefabContext(source.project, resource.content));
      baseline.graphs = resource.content.graphs.map(graph => graphWithBindings(graph, rewrite));
      return { ...common, kind: 'prefab', baseline };
    }
    if (resource.kind === 'page' || resource.kind === 'gamePage') {
      const page = resource.id, logic = resource.content.logic, own = declaredBy(logic), outside = rename({ page });
      // What a page declares is keyed under the page, so two pages of a package never share an identity in the work.
      const within = (inner: { graph?: string; clip?: string } = {}) => (found: CollectedReference): string | undefined => {
        if (found.kind === 'graph' && own.graphs.has(found.id)) return idFor(`${page}/graph/${found.id}`);
        if (found.kind === 'graphNode') return inner.graph ? idFor(`${page}/graph/${inner.graph}/node/${found.id}`) : undefined;
        if (found.kind === 'pageVariable') {
          const ownAddress = resource.kind === 'gamePage' ? resource.id : 'ui:' + resource.slot;
          if (found.owner?.kind === 'page' && found.owner.id !== ownAddress) return outside(found);
          return own.variables.has(found.id) ? idFor(`${page}/variable/${found.id}`) : undefined;
        }
        if (found.kind === 'uiAnimation') return own.animations.has(found.id) ? idFor(`${page}/animation/${found.id}`) : undefined;
        if (found.kind === 'uiAnimationTrack') return inner.clip ? idFor(`${page}/animation/${inner.clip}/track/${found.id}`) : undefined;
        if (found.kind === 'uiAnimationKey') return inner.clip ? idFor(`${page}/animation/${inner.clip}/key/${found.id}`) : undefined;
        return outside(found);
      };
      const placed: ExtensionPageLogic | undefined = logic && {
        graphs: logic.graphs.map(graph => graphWithBindings(graph, within({ graph: graph.id }))),
        variables: logic.variables.map(variable => rewriteReferences(variable, pageVariableShape, within(), context)),
        animations: logic.animations.map(clip => rewriteReferences(clip, uiAnimationShape, within({ clip: clip.id }), context)),
      };
      const prefabInstances = resource.content.prefabInstances?.map(instance => {
        const prefab = instance.prefabId, internal = new Set(uiPrefabInternalIds(instance.baseline));
        const baselineRewrite = (found: CollectedReference) => found.kind === 'uiPrefab' ? idFor(prefab) : internal.has(found.id) && uiPrefabPartReference(found.kind) ? idFor(`${prefab}/part/${found.id}`) : rename({})(found);
        const baseline = rewriteReferences(instance.baseline, uiPrefabShape, baselineRewrite, uiPrefabContext(source.project, instance.baseline));
        baseline.graphs = instance.baseline.graphs.map(graph => graphWithBindings(graph, baselineRewrite));
        const local = new Map<string, string>();
        for (const component of instance.baseline.components) {
          local.set(instance.ids[component.id], idFor(`${page}/control/${instance.ids[component.id]}`));
          for (const behavior of component.scriptBehaviors ?? []) local.set(instance.ids[behavior.id], idFor(`${page}/behavior/${instance.ids[behavior.id]}`));
        }
        for (const graph of instance.baseline.graphs) {
          const graphId = instance.ids[graph.id]; local.set(graphId, idFor(`${page}/graph/${graphId}`));
          for (const node of graph.nodes) local.set(instance.ids[node.id], idFor(`${page}/graph/${graphId}/node/${instance.ids[node.id]}`));
          for (const item of [...graph.links, ...(graph.localVariables ?? []), ...(graph.timeline?.tracks ?? [])]) local.set(instance.ids[item.id], instance.ids[item.id]);
        }
        for (const animation of instance.baseline.animations) {
          const clipId = instance.ids[animation.id]; local.set(clipId, idFor(`${page}/animation/${clipId}`));
          for (const track of animation.tracks) {
            local.set(instance.ids[track.id], idFor(`${page}/animation/${clipId}/track/${instance.ids[track.id]}`));
            for (const key of track.keys) local.set(instance.ids[key.id], idFor(`${page}/animation/${clipId}/key/${instance.ids[key.id]}`));
          }
        }
        return { ...instance, id: idFor(`${page}/instance/${instance.id}`), prefabId: idFor(prefab), rootId: local.get(instance.rootId)!, baseline,
          ids: Object.fromEntries(Object.entries(instance.ids).map(([key, value]) => [idFor(`${prefab}/part/${key}`), local.get(value) ?? value])),
          bindings: Object.fromEntries(Object.entries(instance.bindings).map(([key, value]) => [variables.get(key)?.id ?? key, variables.get(value)?.id ?? value])) };
      });
      if (resource.kind === 'gamePage') return { ...common, kind: 'gamePage', baseline: {
        page: rewriteReferences(resource.content.page, customPageShape, within(), context),
        ...(resource.content.pageInterface ? { pageInterface: rewriteReferences(resource.content.pageInterface, pageInterfaceShape, within(), context) } : {}),
        ...(placed ? { logic: placed } : {}),
        ...(prefabInstances?.length ? { prefabInstances: prefabInstances.map(instance => ({ ...instance, pageId: common.projectId })) } : {}),
      } };
      return { ...common, kind: 'page', slot: resource.slot, baseline: {
        components: rewriteReferences(resource.content.components, list(componentShape), within(), context) as UiComponent[],
        settings: rewriteReferences(resource.content.settings, pageSettingsShape, within(), context),
        ...(resource.content.pageInterface ? { pageInterface: rewriteReferences(resource.content.pageInterface, pageInterfaceShape, within(), context) } : {}),
        ...(placed ? { logic: placed } : {}),
        ...(prefabInstances?.length ? { prefabInstances } : {}),
      } };
    }
    if (resource.kind === 'theme') return { ...common, kind: 'theme', slot: resource.slot, baseline: rewriteReferences(resource.content, themeSettingShape, rename({}), context) };
    if (resource.kind === 'flowStyle') return { ...common, kind: 'flowStyle', baseline: rewriteReferences(resource.content, flowStyleShape, rename({}), context) };
    if (resource.kind === 'animationPreset') return { ...common, kind: 'animationPreset', baseline: { ...structuredClone(resource.content), id: common.projectId } };
    if (resource.kind === 'clickPlan') return { ...common, kind: 'clickPlan', baseline: rewriteReferences(resource.content, uiClickPlanShape, rename({}), context) };
    if (resource.kind === 'editorPage') return { ...common, kind: 'editorPage', baseline: rewriteReferences(resource.content, editorPageShape, rename({}), context) };
    if (resource.kind === 'dataTable') return { ...common, kind: 'dataTable', baseline: rewriteReferences(resource.content, dataTableShape, rename({}), context) };
    if (resource.kind === 'gamePreset') {
      const { pageId, scene } = resource.content;
      const outside = rename({ page: pageId });
      const graphId = scene?.bindings.graphId;
      const pageGraph = graphId ? pageResources.get(pageId)?.logic?.graphs.find(graph => graph.id === graphId) : undefined;
      if (graphId && (!pageGraph || pageGraph.uiPageId !== pageId)) throw new Error(`玩法预设“${resource.name}”缺少场景专属事件图。`);
      const nodeIds = new Set(pageGraph?.nodes.map(node => node.id));
      const rewrite = (found: CollectedReference): string | undefined => {
        if (!graphId || found.path[0] !== 'scene') return outside(found);
        if (found.kind === 'graph' && found.id === graphId) return idFor(`${pageId}/graph/${graphId}`);
        if (found.kind === 'graphNode' && found.owner?.id === graphId) {
          if (!nodeIds.has(found.id)) throw new Error(`玩法预设“${resource.name}”的调查事件已不存在。`);
          return idFor(`${pageId}/graph/${graphId}/node/${found.id}`);
        }
        if (found.kind === 'component' && !controls.get(pageId)?.has(found.id)) throw new Error(`玩法预设“${resource.name}”引用了调查页面外的组件。`);
        return outside(found);
      };
      const baseline = rewriteReferences(resource.content, gamePresetShape, rewrite, context);
      return { ...common, kind: 'gamePreset', baseline };
    }
    if (resource.kind === 'blueprint') return { ...common, kind: 'blueprint', baseline: graphWithBindings(resource.graph, rename({ graph: resource.id })) };
    const { sourcePath: _source, externalPath: _external, externalFiles: _files, ...asset } = resource.asset;
    return { ...common, kind: 'asset', baseline: { ...asset, id: common.projectId, path: stored(asset.path),
      ...(asset.spine ? { spine: { ...asset.spine, atlasPath: stored(asset.spine.atlasPath), pages: asset.spine.pages.map(page => ({ ...page, path: stored(page.path) })) } } : {}) } };
  });
}

/** Every file of the package the provided content needs, as the package names it. */
export function packageFiles(contents: PackageContents): string[] {
  return [...new Set(contents.resources.flatMap(resource => resource.kind === 'asset' ? assetFiles(resource.asset).map(portable) : []))];
}
