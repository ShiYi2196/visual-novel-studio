/**
 * Where a project stores the identity of another resource.
 *
 * Usage search, copying content between projects, packaging a page with what it
 * needs and checking whether something can be removed all rest on the same
 * knowledge: which fields hold an identity, and of what. The shapes below are
 * that knowledge in one place. `tests/project-references.test.ts` compares them
 * with the project schema, so an identity field added to the model without a
 * shape fails the suite.
 */
import { by, collectReferences, define, json, lazy, list, maybe, none, object, ownedIdentity, pageAddress, record, rewriteReferences, storyTargetAddress, use, visitReferences, visitShape, withReferenceContext, writes, type CollectedReference, type ReferenceContext, type ReferenceOwner, type ReferencePath, type ReferenceShape } from './reference-shapes';
import { blueprintNodeShape, graphInputValueShape, pageInputValueShape, pinShape } from './blueprint-node-references';
import { themeSettingShape } from './extension-theme';
import { defaultConfirmationPageId } from './ui-confirmation-schema';
import { projectAssetRootId } from './asset-library';
import { behaviorScriptBlueprintCalls, compileBehaviorScript, remapBehaviorScriptBlueprintCalls } from './behavior-script';
import { uiAttachedBuiltinDescription } from './ui-builtin-description';
import { componentIdentitySchema } from './component-v2-schema';
import type { ManagedListControl, ManagedListSlot } from './ui-managed-list-schema';
import type { DataTable } from './data-table-schema';
import { graphOwners, inPageScope, interactionLinkShape, interactionReferenceContext, pageOwners, uiActionModuleShape, uiClickPlanBaselineShape, uiClickPlanShape, uiConfirmationRouteShape, uiDialogActionShape, uiValueStackShape, withGraphReferenceScope } from './ui-interaction-references';

export * from './reference-shapes';
export { uiClickPlanShape, uiClickPlanBaselineShape, uiValueStackShape } from './ui-interaction-references';

export const referenceKindNames = {
  dataTable: '数据表',
  project: '作品', asset: '素材', character: '角色', expression: '表情', characterFeature: '角色功能', displayPreset: '站位预设', framingPreset: '立绘构图', actorMotion: '角色动画',
  variable: '参数', parameterSet: '参数集', effect: '演出效果', textPreset: '文字预设', minigame: '小游戏', gamePreset: '玩法预设', editorPage: '编辑页', gameRuntime: '游戏运行时常驻对象', gameObject: '常驻对象', storyObject: '在场对象', folder: '资源文件夹',
  chapter: '章节', scene: '小章节', node: '剧情节点', line: '台词', port: '剧情出口', storyGroup: '剧情组', flowGroup: '剧情图分组',
  sceneObject: '场景对象', scenePrefab: '场景预制体',
  graph: '蓝图', graphNode: '蓝图节点', graphLink: '蓝图连线', graphInput: '蓝图输入', graphOutput: '蓝图输出', graphVariable: '蓝图变量', timelineTrack: '时间轴轨道',
  component: '界面控件', uiScheme: '界面方案', uiPrefab: '预制体', uiPrefabInstance: '预制体实例', uiScriptBehavior: '组件挂载实例', customPage: '自定义页面', builtinPage: '系统页面', pageInput: '页面输入', pageOutput: '页面输出', pageVariable: '页面变量',
  flowStyle: '节点外观预设', uiAnimation: '界面动画', uiAnimationPreset: '界面动画预设', builtinUiAnimationPreset: '官方界面动画预设', uiAnimationTrack: '动画轨道', uiAnimationKey: '动画关键帧', galleryGroup: '图鉴分组',
  gameFlowStep: '游戏流程步骤', visualInstance: '画面对象', visualParameter: '组合变量', audioInstance: '音频片段',
  linePerformance: '本句演出', lineTrack: '本句轨道', lineCue: '指令触发点',
  uiClickPlan: '按钮步骤计划', uiClickStep: '计划内步骤', uiClickPlanInput: '步骤计划输入', uiClickPlanOutput: '步骤计划结果', uiDialogAction: '弹窗结果', componentEvent: '组件事件',
} as const;
export type ReferenceKind = keyof typeof referenceKindNames;

/**
 * `project` identities are unique across the work and can be named from
 * anywhere. `owner` identities only mean something inside the resource that
 * defines them. `contract` identities are names callers rely on, so copying
 * content keeps them as written. `engine` identities come with the editor.
 */
export type ReferenceScope = 'project' | 'owner' | 'contract' | 'engine';
export const referenceScopes: Record<ReferenceKind, ReferenceScope> = {
  dataTable: 'project',
  project: 'project', asset: 'project', character: 'project', variable: 'project', parameterSet: 'project', effect: 'project', textPreset: 'project',
  minigame: 'project', gamePreset: 'project', editorPage: 'project', folder: 'project', chapter: 'project', scene: 'project', node: 'project', storyGroup: 'project', graph: 'project',
  sceneObject: 'project', scenePrefab: 'project',
  component: 'project', uiScheme: 'project', uiPrefab: 'project', uiPrefabInstance: 'project', customPage: 'project', flowStyle: 'project', uiAnimation: 'project', uiAnimationPreset: 'project',
  expression: 'owner', characterFeature: 'owner', displayPreset: 'owner', framingPreset: 'owner', actorMotion: 'owner', line: 'owner', port: 'owner', flowGroup: 'owner', graphNode: 'owner', graphLink: 'owner',
  graphVariable: 'owner', timelineTrack: 'owner', pageVariable: 'owner', uiAnimationTrack: 'owner', uiAnimationKey: 'owner', galleryGroup: 'owner', uiScriptBehavior: 'owner',
  gameFlowStep: 'owner', visualInstance: 'owner', visualParameter: 'owner', audioInstance: 'owner',
  linePerformance: 'owner', lineTrack: 'owner', lineCue: 'owner',
  graphInput: 'contract', graphOutput: 'contract', pageInput: 'contract', pageOutput: 'contract',
  builtinPage: 'engine', builtinUiAnimationPreset: 'engine', gameRuntime: 'engine', gameObject: 'project', storyObject: 'project',
  uiClickPlan: 'project', uiClickStep: 'owner', uiClickPlanInput: 'contract', uiClickPlanOutput: 'contract', uiDialogAction: 'contract', componentEvent: 'contract',
};

/** Values typed by the thing they are passed to: an asset, a character, a scene, a control or a page. */
export const passedValue = maybe('asset', 'character', 'scene', 'component', 'customPage', 'graph', 'variable');

import { newGameShape } from './new-game-references';

const asset = use('asset'), variable = use('variable'), graph = use('graph'), character = use('character'), component = use('component');
const storyNode = use('node'), scene = use('scene');
const componentLiteral = none('组件契约中的文字或有限值，不是工程标识');
const graphInput = ownedIdentity('graphInput', graphOwners);
const inTargetGraph = (shape: ReferenceShape, key: 'graphId' | 'blueprintId' | 'afterBlueprintId') => withReferenceContext(shape, (value, _path, context) => {
  const id = value && typeof value === 'object' && (value as Record<string, unknown>)[key];
  return { ...context, interactionScope: { ...context.interactionScope, graphId: typeof id === 'string' ? id : undefined } };
});
const graphPassedValue: ReferenceShape = { t: 'custom', shape: passedValue, manual: true, visit(value, path, walk, replace) {
  const graphId = walk.context.interactionScope?.graphId;
  const type = graphId && walk.context.graphInputType?.(graphId, String(path.at(-1)));
  const reference = type === undefined ? passedValue : graphInputValueShape(type) ?? none('蓝图调用中的普通参数值');
  visitShape(reference, value, path, walk, replace);
} };
const pagePassedValue: ReferenceShape = { t: 'custom', shape: passedValue, manual: true, visit(value, path, walk, replace) {
  const pageId = walk.context.interactionScope?.pages?.[0];
  const type = pageId && walk.context.pageInputType?.(pageId, String(path.at(-1)));
  visitShape(type === 'story' ? storyTargetAddress : passedValue, value, path, walk, replace);
} };
const componentLiteralValue: ReferenceShape = { t: 'custom', shape: componentLiteral, manual: true, visit(value, path, walk, replace) {
  visitShape(Array.isArray(value) ? list(componentLiteral) : componentLiteral, value, path, walk, replace);
} };

function withParameterValue(shape: ReferenceShape): ReferenceShape {
  return { t: 'custom', shape, before: true, visit(value, path, walk) {
    if (!value || typeof value !== 'object' || !('variableId' in value) || !('value' in value) || !walk.context.isAssetParameter?.(String(value.variableId))) return;
    visitShape(asset, value.value, [...path, 'value'], walk, next => { value.value = next; });
  } };
}
export const conditionShape: ReferenceShape = lazy(() => withParameterValue(object({ variableId: variable, conditions: list(conditionShape), condition: conditionShape })));
const skin = object({ idle: asset, hover: asset, pressed: asset, selected: asset, disabled: asset });
const textStyleFields = { fontAssetId: asset, typeSoundId: asset };
const textPresentation = object({ ...textStyleFields, presetId: use('textPreset') });
const positions = record(maybe('node', 'flowGroup'));

/** An interface parameter is a pin with an identity callers rely on; its default is typed like any pin's. */
const interfaceParameters = (kind: 'graphInput' | 'graphOutput' | 'pageInput' | 'pageOutput'): ReferenceShape => list({ t: 'custom', shape: object({ id: ownedIdentity(kind, kind === 'pageInput' || kind === 'pageOutput' ? pageOwners : graphOwners, 'define') }), visit: (value, path, walk, replace) => visitShape(pinShape, value, path, walk, replace) });
export const pageInterfaceShape = object({ inputs: interfaceParameters('pageInput'), outputs: interfaceParameters('pageOutput'), dialogActions: list(uiDialogActionShape),
  confirmationAdapter: object({ messageInputId: ownedIdentity('pageInput', pageOwners), confirmedOutputId: ownedIdentity('pageOutput', pageOwners) }) });

const playerFlowContent = object({
  scriptViews: record(undefined, positions),
  custom: object({
    entries: list(object({ nodeId: storyNode, styleId: use('flowStyle'),
      owner: by('kind', { chapter: object({ id: use('chapter') }), scene: object({ id: scene }), node: object({ id: storyNode }) }) })),
    positions, views: record(undefined, positions),
    groups: list(object({ id: define('flowGroup'), nodeIds: list(storyNode), positions })),
  }),
});

const uiStyle = object({ fontAssetId: asset, captionParts: list(object({ fontAssetId: asset })) });
const controllerSources = {
  action: object({ kind: componentLiteral, action: componentLiteral, preference: componentLiteral, preferenceValue: componentLiteral, blueprintId: graph, characterId: character }),
  preference: object({ kind: componentLiteral, preference: componentLiteral, characterId: character }),
  text: object({ kind: componentLiteral, binding: componentLiteral }), view: object({ kind: componentLiteral, view: componentLiteral }),
  stage: object({ kind: componentLiteral }), stageDisplay: object({ kind: componentLiteral }),
  input: object({ kind: componentLiteral, parameterId: writes('variable') }), display: object({ kind: componentLiteral, property: componentLiteral, parameterId: variable }),
  pageInput: inPageScope(object({ kind: componentLiteral, property: componentLiteral, pageId: pageAddress, parameterId: ownedIdentity('pageInput', pageOwners) }), stored => String(stored.pageId || '')),
  pageOutput: inPageScope(object({ kind: componentLiteral, pageId: pageAddress, parameterId: ownedIdentity('pageOutput', pageOwners, 'use', true) }), stored => String(stored.pageId || '')),
};
const confirmBeforeClick: ReferenceShape = {
  t: 'custom', shape: inPageScope(object({ pageId: pageAddress, inputs: record(ownedIdentity('pageInput', pageOwners)) }), stored => String(stored.pageId || defaultConfirmationPageId)), before: true,
  visit(value, path, walk) {
    if (!value || typeof value !== 'object' || !('inputs' in value)) return;
    const inputs = value.inputs;
    if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) return;
    const pageId = 'pageId' in value && typeof value.pageId === 'string' && value.pageId || defaultConfirmationPageId;
    const values = inputs as Record<string, unknown>;
    for (const [id, supplied] of Object.entries(values)) {
      const shape = pageInputValueShape(walk.context.pageInputType?.(pageId, id));
      if (shape) visitShape(shape, supplied, [...path, 'inputs', id], walk, next => { values[id] = next; });
    }
  },
};
const variableReference = (field: string, many = false): ReferenceShape => ({
  t: 'custom', shape: object({ [field]: many ? list(variable) : variable }), manual: true,
  visit(value, path, walk) {
    if (!value || typeof value !== 'object') return;
    const stored = value as Record<string, unknown>, reference = stored.access === 'readWrite' ? writes('variable') : variable;
    visitShape(many ? list(reference) : reference, stored[field], [...path, field], walk, replacement => { stored[field] = replacement; });
  },
});
const managedListRowShape = object({ rootId: component, parts: record(component, component) });
const managedListSlotsShape = object({ label: component, slider: component, image: component, activate: component } satisfies Record<ManagedListSlot, ReferenceShape>);
const managedListChromeShape = object({ previousPage: component, nextPage: component, pageLabel: component, viewerRoot: component, viewerImage: component, previousImage: component, nextImage: component, close: component, zoom: component, stop: component } satisfies Record<ManagedListControl, ReferenceShape>);
const managedListShape = object({ templateRootId: component, viewportId: component, slots: managedListSlotsShape, chrome: managedListChromeShape, lockedAssetId: asset, legacyWidgetId: component,
  cells: list(managedListRowShape), items: list(object({ id: none('所属列表内稳定的条目键'), characterId: character, assetId: asset, sampleAssetId: asset,
    thumbnailAssetId: asset, variants: list(asset), row: managedListRowShape })) });
export const builtinComponentShape: ReferenceShape = { t: 'custom', shape: object({ type: componentLiteral, fields: record(none('内置组件描述的字段名称')), list: managedListShape }), visit(value, path, walk) {
  if (!value || typeof value !== 'object' || !('type' in value) || typeof value.type !== 'string' || !('fields' in value) || !value.fields || typeof value.fields !== 'object' || Array.isArray(value.fields)) return;
  const description = uiAttachedBuiltinDescription(value.type), fields = value.fields as Record<string, unknown>;
  if (value.type === 'clickSteps') {
    visitShape(use('uiClickPlan'), fields.plan, [...path, 'fields', 'plan'], walk, replacement => { fields.plan = replacement; });
    return;
  }
  for (const [fieldId, field] of Object.entries(description?.fields ?? {})) {
    const type = field.type === 'list' ? field.itemType : field.type;
    const reference = type === 'asset' ? asset : type === 'variable' ? field.access === 'readWrite' ? writes('variable') : variable : type === 'component' || type === 'object' ? component : undefined;
    visitShape(reference ? field.type === 'list' ? list(reference) : reference : componentLiteralValue, fields[fieldId], [...path, 'fields', fieldId], walk, replacement => { fields[fieldId] = replacement; });
  }
} };
export const uiScriptBehaviorShape = inTargetGraph(object({ id: define('uiScriptBehavior'), graphId: graph, sourceId: component, enabled: none('组件启用开关'),
  eventSources: record(ownedIdentity('componentEvent', graphOwners), component),
  builtin: builtinComponentShape,
  inputs: record(graphInput, by('source', {
    source: object({ source: none('本次事件的触发对象') }), messageName: object({ source: none('本次事件的消息名称') }),
    component: object({ componentId: component }), object: object({ objectId: component }), asset: object({ assetId: asset }),
    parameter: object({ parameterId: variable }), variable: variableReference('variableId'),
    pageInput: inPageScope(object({ pageId: pageAddress, parameterId: ownedIdentity('pageInput', pageOwners) }), stored => String(stored.pageId || '')),
    list: by('itemType', { asset: object({ values: list(asset) }), component: object({ values: list(component) }), object: object({ values: list(component) }),
      variable: variableReference('values', true), string: object({ values: componentLiteralValue }), number: object({ values: componentLiteralValue }), boolean: object({ values: componentLiteralValue }), uiTransform: object({ values: componentLiteralValue }) }),
    constant: object({ value: componentLiteralValue }),
  })) }), 'graphId');
export const componentShape = object({
  id: define('component'), parentId: component, objectId: component, assetId: asset, posterId: asset, skin,
  tableRepeat: object({ tableId: use('dataTable'), filterFieldId: none('列表筛选所用的表内列标识') }),
  tableControl: object({ ownerId: component, role: none('列表操作或文字用途') }), tableFieldId: none('重复行所用数据表内部的列标识'),
  active: none('对象或组件的启用开关'), visible: none('对象或组件的显隐开关'),
  audioSource: object({ assetId: asset }), dialogueIndicator: object({ assetId: asset, parameterId: variable, targetId: component }),
  controller: object({ enabled: none('控制器启用开关'), routes: list(by('kind', controllerSources, object({ targetId: component }))), openSlots: list(by('kind', controllerSources)) }),
  scriptBehaviors: list(uiScriptBehaviorShape),
  // A property that follows a parameter reads it; one kept in sync also writes the player's change back.
  propertyControls: record(undefined, by('mode', { follow: object({ parameterId: variable, stack: uiValueStackShape }), sync: object({ parameterId: writes('variable') }) }, object({ preferenceCharacterId: character }))),
  visibleWhen: conditionShape, enabledWhen: conditionShape, selectedWhen: conditionShape,
  list: object({
    pageSkin: skin, slotActionSkin: skin, slotSaveSkin: skin, autoSlotSkin: skin, numberSkin: skin, flowEndSkin: skin, flowChapterSkin: skin,
    voiceReplaySkin: skin, voiceFavoriteSkin: skin,
    textStyles: record(undefined, object({ fontAssetId: asset })),
    thumbnailFrame: object({ assetId: asset }), emptyAssetId: asset, hoverOverlayId: asset, lockedAssetId: asset, assetIds: list(asset),
    galleryGroups: list(object({ id: define('galleryGroup'), thumbnailAssetId: asset, assetIds: list(asset), unlockWhen: conditionShape, variantUnlockWhen: record(asset, conditionShape) })),
    galleryUnlockWhen: record(asset, conditionShape),
    pageFontAssetId: asset, flowLineAssetId: asset, flowVerticalLineAssetId: asset, flowCurrentMarker: object({ assetId: asset }),
    flowPositions: positions, flowContent: playerFlowContent,
    flowScrollbar: object({ trackId: asset, thumb: skin }), historyScrollbar: object({ trackId: asset, thumb: skin }),
  }),
  // A control bound to a parameter stores what the player enters into it.
  blueprintId: graph, newGame: newGameShape, parameterId: writes('variable'), assetParameterId: variable,
  events: object({ beforeClick: graph, onClick: graph, onShow: graph }),
  transformInput: inPageScope(object({ pageId: pageAddress, parameterId: ownedIdentity('pageInput', pageOwners), stack: uiValueStackShape }), stored => String(stored.pageId || '')), confirmBeforeClick,
  hoverSoundId: asset, clickSoundId: asset, preferenceCharacterId: character,
  slider: object({ trackId: asset, fillId: asset, thumb: skin }),
  selector: object({ popupBackgroundId: asset, arrowId: asset, itemSkin: skin }),
  style: uiStyle,
});

const actorMotionCall = object({ id: use('actorMotion') });
const eventActionShape = (fields: Record<string, ReferenceShape>) => inTargetGraph(object({
  ...fields, afterBlueprintId: graph, afterBlueprintInputs: record(graphInput, graphPassedValue),
}), 'afterBlueprintId');
export const actionShape: ReferenceShape = lazy(() => by('kind', {
  storyCue: object({ command: by('operation', { route: object({ targetId: storyNode }), set: withParameterValue(object({ variableId: writes('variable') })) }) }),
  linePerformance: object({ id: define('linePerformance'), tracks: list(object({ id: define('lineTrack'), characterId: character, instanceId: none('角色实例位，在角色内保持不变') })), cues: list(object({ id: define('lineCue'), trackId: use('lineTrack'), action: actionShape })) }),
  playActorMotion: eventActionShape({ characterId: character, instanceId: none('角色实例位，在角色内保持不变'), motion: by('source', { preset: actorMotionCall }) }),
  visual: eventActionShape({
    instanceId: define('visualInstance'), assetId: asset, characterId: character, expressionId: use('expression'), compositionId: graph,
    parameters: list(by('dataType', { asset: object({ defaultValue: asset }) }, object({ id: define('visualParameter'), targets: list(object({ instanceId: use('visualInstance') })) }))),
    parameterValues: record(use('visualParameter'), passedValue),
    variableModes: record(none('数值属性路径，不是工程标识')),
    children: list(actionShape), fontAssetId: asset, maskAssetId: asset, glyphParticles: object({ assetId: asset }),
  }),
  hideVisual: eventActionShape({ instanceId: use('visualInstance') }),
  background: object({ assetId: asset }),
  // Older lines may name an expression instead of storing its identity.
  show: eventActionShape({ characterId: character, expressionId: maybe('expression'), presetId: use('displayPreset'), framingId: maybe('framingPreset'), actorMotion: actorMotionCall, actorExitMotion: actorMotionCall }),
  hide: eventActionShape({ characterId: character, actorMotion: actorMotionCall }),
  music: object({ assetId: asset }), sound: object({ assetId: asset }), unlock: object({ assetId: asset }),
  audioClip: object({ instanceId: define('audioInstance'), assetId: asset }),
  animate: eventActionShape({ characterId: character }),
  effect: object({ effectId: use('effect') }),
  blueprint: inTargetGraph(object({ blueprintId: graph, inputs: record(graphInput, graphPassedValue), inputBindings: record(graphInput, variable), outputs: record(ownedIdentity('graphOutput', graphOwners), writes('variable')) }), 'blueprintId'),
  chapter: object({ backgroundId: asset, titleImageId: asset, soundId: asset }),
  characterFeature: object({ characterId: character, featureId: use('characterFeature') }),
}));

const componentScriptShape: ReferenceShape = {
  t: 'custom',
  visit(value, path, walk) {
    if (!value || typeof value !== 'object' || !('source' in value) || typeof value.source !== 'string' || !('version' in value) || value.version !== 2) return;
    const source = value.source, remap = new Map<string, string>();
    let calls: string[];
    try { calls = behaviorScriptBlueprintCalls(compileBehaviorScript(source, { version: 2 })); } catch { return; }
    for (const id of calls) visitShape(graph, id, [...path, 'source'], walk, replacement => {
      if (typeof replacement !== 'string') return;
      remap.set(id, replacement);
      value.source = remapBehaviorScriptBlueprintCalls(source, remap);
    });
  },
};

const componentFieldsShape: ReferenceShape = {
  t: 'custom',
  shape: record(graphInput, by('type', {
    string: object({ defaultValue: componentLiteralValue }), number: object({ defaultValue: componentLiteralValue }), boolean: object({ defaultValue: componentLiteralValue }),
    enum: object({ defaultValue: componentLiteralValue }), color: object({ defaultValue: componentLiteralValue }), uiTransform: object({ defaultValue: componentLiteralValue }),
    asset: object({ defaultValue: asset }), component: object({ defaultValue: component }), object: object({ defaultValue: component }),
    variable: variableReference('defaultValue'),
    list: by('itemType', { asset: object({ defaultValue: list(asset) }), component: object({ defaultValue: list(component) }), object: object({ defaultValue: list(component) }), variable: variableReference('defaultValue', true),
      string: object({ defaultValue: componentLiteralValue }), number: object({ defaultValue: componentLiteralValue }), boolean: object({ defaultValue: componentLiteralValue }), uiTransform: object({ defaultValue: componentLiteralValue }) }),
  }, object({ type: componentLiteral, description: componentLiteral, group: componentLiteral, width: componentLiteral,
    assetKind: componentLiteral, variableType: componentLiteral, access: componentLiteral, targetKind: componentLiteral, itemType: componentLiteral,
    options: list(object({ value: componentLiteral, label: componentLiteral })), visibleWhen: object({ fieldId: graphInput }) }))),
  visit(value, path, walk) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const fields = value as Record<string, { type?: string; visibleWhen?: { fieldId: string; equals: unknown } }>;
    for (const [id, field] of Object.entries(fields)) {
      const condition = field?.visibleWhen;
      if (!condition) continue;
      const type = fields[condition.fieldId]?.type;
      const reference = type === 'asset' ? asset : type === 'variable' ? variable : type === 'component' || type === 'object' ? component
        : type && ['string', 'number', 'boolean', 'enum', 'color', 'list', 'uiTransform'].includes(type) ? componentLiteral : undefined;
      if (reference) visitShape(reference, condition.equals, [...path, id, 'visibleWhen', 'equals'], walk, replacement => { condition.equals = replacement; });
    }
  },
};

export const graphShape: ReferenceShape = withGraphReferenceScope({ t: 'custom', shape: object({
  // `'base'` means the base interface rather than a scheme.
  id: define('graph'), uiPageId: pageAddress, uiInstanceId: maybe('uiScheme'),
  native: object({ entryId: none('高级代码包的公开入口标识') }),
  script: componentScriptShape, actionModule: uiActionModuleShape,
  componentDefinition: object({ targets: record(graphInput, none('组件目标的固定种类，不是工程标识')),
    routes: record(graphInput, by('kind', controllerSources)),
    fields: componentFieldsShape,
    events: list(object({ id: ownedIdentity('componentEvent', graphOwners, 'define'), event: componentLiteral, entryNodeId: use('graphNode'), scriptFunction: none('受限脚本内的函数名称'), message: componentLiteral })),
    state: list(object({ id: none('组件实例状态的局部名称'), name: componentLiteral, description: componentLiteral, type: componentLiteral, itemType: componentLiteral, initial: componentLiteralValue })),
    messages: list(object({ name: componentLiteral, description: componentLiteral, payloadType: componentLiteral })),
    capabilities: object({ variables: list(object({ fieldId: graphInput, access: componentLiteral })), objects: list(object({ fieldId: graphInput, access: componentLiteral })), functions: list(graph), emits: list(componentLiteral), receives: list(componentLiteral) }),
  }),
  localVariables: list(object({ id: define('graphVariable') })),
  nodes: list(lazy(() => blueprintNodeShape({ action: actionShape, controllerRoute: by('kind', controllerSources) }))),
  // Pin names belong to the node or to the called graph's contract and are kept as written.
  links: list(interactionLinkShape),
  exposedInputs: interfaceParameters('graphInput'), exposedOutputs: interfaceParameters('graphOutput'),
  timeline: object({ tracks: list(object({ id: define('timelineTrack') })), clips: list(object({ nodeId: use('graphNode'), trackId: use('timelineTrack') })), tailNodeId: use('graphNode') }),
}), visit(value, path, walk) {
  if (!value || typeof value !== 'object' || !('componentDefinition' in value)) return;
  const stored = value as { componentDefinition?: { version?: number; fields?: Record<string, { type?: string }> }; exposedInputs?: { id: string; dataType: string; defaultValue?: unknown }[] };
  if (stored.componentDefinition?.version !== 2) return;
  for (const [index, pin] of (stored.exposedInputs ?? []).entries()) {
    const type = stored.componentDefinition.fields?.[pin.id]?.type ?? pin.dataType;
    if (['string', 'number', 'boolean', 'enum', 'color', 'uiTransform'].includes(type)) visitShape(componentLiteralValue, pin.defaultValue, [...path, 'exposedInputs', index, 'defaultValue'], walk);
  }
} });

export const assetShape = object({ id: define('asset') });
const pageAppearance = object({ fontAssetId: asset, hoverSoundId: asset, clickSoundId: asset });
const dialogMotion = object({ windowId: component, preset: none('进出场动效类型'), duration: none('进出场动效时长') });
const cancellation = object({ escape: none('页面自己的快捷取消开关'), backdrop: none('页面自己的遮罩取消开关') });
export const pageSettingsShape = object({ appearance: pageAppearance, backgroundId: asset, stageViewport: object({ objectId: component }), dialogMotion, cancellation });
const pages = record(undefined, pageSettingsShape);
export const flowStyleShape = object({ id: define('flowStyle'), skin, style: uiStyle });
export const customPageShape = object({ id: define('customPage'), appearance: pageAppearance, components: list(componentShape), backgroundId: asset, onShowBlueprintId: graph, dialogMotion, cancellation });
const uiPresetCurveFields = { name: none('预设的显示名称'), duration: none('预设秒数'), tracks: list(object({ property: none('目标无关的相对变换维度'), keys: list(object({ time: none('预设内秒数'), value: none('相对数值'), easing: none('曲线') })) })) };
export const uiAnimationPresetShape = object({ id: define('uiAnimationPreset'), ...uiPresetCurveFields });
export const textPresetShape = object({ id: define('textPreset'), style: object(textStyleFields) });

const flowchart = object({ styleId: use('flowStyle') });
const lineShape = object({ id: define('line'), speakerId: character, voiceId: asset, actions: list(actionShape), textPresentation,
  textSpans: list(object({ style: object({ fontAssetId: asset }) })) });
function withGamePresetInputs(shape: ReferenceShape, key: 'inputs' | 'presetInputs'): ReferenceShape {
  return { t: 'custom', shape, before: true, visit(value, path, walk) {
    if (!value || typeof value !== 'object' || !(key in value)) return;
    const owner = value as { id?: string; pageId?: string; presetId?: string; inputs?: Record<string, unknown>; presetInputs?: Record<string, unknown>; template?: string };
    if (key === 'presetInputs' && owner.template !== 'preset') return;
    const presetId = key === 'inputs' ? owner.id : owner.presetId;
    const pageId = key === 'inputs' ? owner.pageId : owner.presetId && walk.context.gamePresetPage?.(owner.presetId), values = owner[key];
    if (!pageId || !values || typeof values !== 'object') return;
    for (const [id, supplied] of Object.entries(values)) {
      const type = walk.context.pageInputType?.(pageId, id);
      let reference: ReferenceShape | undefined = type === 'asset' ? asset : type === 'scene' ? scene : type === 'story' ? storyTargetAddress : type === 'character' ? character : type === 'ui' ? pageAddress : type === 'component' ? component : undefined;
      if (!reference && type === 'string' && presetId) {
        const field = walk.context.gamePresetField?.(presetId, id);
        if (field?.widget === 'variable') reference = maybe('variable');
        else if (field?.widget === 'table' && field.columns?.length) {
          const columnShapes: Record<string, ReferenceShape> = {};
          for (const column of field.columns) {
            if (column.type === 'asset') columnShapes[column.key] = asset;
            else if (column.type === 'character') columnShapes[column.key] = character;
          }
          if (Object.keys(columnShapes).length) reference = json(list(object(columnShapes)));
        }
      }
      if (reference) visitShape(reference, supplied, [...path, key, id], walk, next => { values[id] = next; });
    }
  } };
}
const stageObjectTargetShape = by('kind', {
  actor: object({ characterId: character, instanceId: none('角色实例位，在角色内保持不变') }),
  visual: object({ instanceId: use('visualInstance') }),
}, object({ kind: none('舞台对象类型') }));
const storyObjectTargetShape = by('kind', { scene: object({ sceneId: scene, entityId: use('sceneObject') }) }, stageObjectTargetShape);
export const storyObjectsShape = list(object({ id: define('storyObject'),
  target: storyObjectTargetShape, components: list(uiScriptBehaviorShape),
}));
const storyNodeShape = withGamePresetInputs(withParameterValue(object({
  id: define('node'), sceneId: scene, flowchart, headingParameters: none('目录自定义参数是普通值，不是资源引用'), transitions: record(use('port')), next: storyNode, lines: list(lineShape),
  storyOwnerId: storyNode,
  callScope: by('kind', { passage: object({ id: storyNode }), scene: object({ id: scene }), chapter: object({ id: use('chapter') }) }),
  textBlock: object({ endId: storyNode, branches: list(object({ entryId: storyNode, tailId: storyNode, conditionId: storyNode })) }),
  choices: list(object({ id: define('port'), target: storyNode, condition: conditionShape })),
  exits: list(object({ id: define('port'), objectId: use('sceneObject'), target: storyNode })),
  // A "set" node changes the variable it names; a condition only reads one.
  condition: conditionShape, yes: storyNode, no: storyNode, variableId: writes('variable'), when: conditionShape, target: storyNode,
  sceneTransition: object({ fromSceneId: scene, toSceneId: scene }),
  backgroundId: asset, titleImageId: asset, soundId: asset,
  hotspots: list(object({ id: define('port'), objectTarget: storyObjectTargetShape, characterId: character, condition: conditionShape, target: storyNode })),
  timeout: storyNode, cancel: storyNode, minigameId: use('minigame'), success: storyNode, failure: storyNode,
  presetId: use('gamePreset'), presetInputs: record(use('pageInput')), presetOutputs: record(use('pageOutput'), writes('variable')),
})), 'presetInputs');
const motionLocalKinds = new Set<ReferenceKind>(['linePerformance', 'lineTrack', 'lineCue', 'visualInstance', 'audioInstance', 'visualParameter']);
const motionSheetShape: ReferenceShape = { t: 'custom', shape: actionShape, manual: true, visit(value, path, walk, replace) {
  visitShape(actionShape, value, path, { ...walk, visit: found => motionLocalKinds.has(found.kind) ? walk.literal?.(found.path, found.key) : walk.visit(found) }, replace);
} };
const characterShape = object({
  id: define('character'), baseCharacterId: character, blueprintId: graph, textPresentation,
  expressions: list(object({ id: define('expression'), assetId: asset })), defaultExpressionId: use('expression'),
  nonSpeakerAppearance: object({ expressionId: use('expression') }),
  displayPresets: list(object({ id: define('displayPreset') })), defaultDisplayPresetId: use('displayPreset'),
  framingPresets: list(object({ id: define('framingPreset') })), defaultFramingId: maybe('framingPreset'),
  actorMotions: list(object({ id: define('actorMotion'), composition: object({ ownerTrackId: none('仅绑定这份动画内的角色轨道'), sheet: motionSheetShape }) })), defaultActorMotions: object({ enter: actorMotionCall, exit: actorMotionCall }),
  features: list(object({ id: define('characterFeature'), actions: list(actionShape) })),
});
const gameFlowStep = by('kind', {
  page: inPageScope(object({ pageId: pageAddress, inputs: record(ownedIdentity('pageInput', pageOwners), pagePassedValue) }), stored => String(stored.pageId || '')),
  blueprint: inTargetGraph(object({ graphId: graph, inputs: record(graphInput, graphPassedValue), inputBindings: record(graphInput, variable), outputs: record(ownedIdentity('graphOutput', graphOwners), writes('variable')) }), 'graphId'),
  video: object({ assetId: asset }),
}, object({ id: define('gameFlowStep') }));
const flowKey = maybe('gameFlowStep');

/** Resource library keys join the kind of content with its identity, such as `asset:<id>`. */
const contentKey: ReferenceShape = { t: 'custom', visit(value, path, walk, replace) {
  if (typeof value !== 'string') return;
  const at = value.indexOf(':');
  if (at < 0) return;
  const prefix = value.slice(0, at), id = value.slice(at + 1);
  const kind: ReferenceKind | undefined = prefix === 'asset' ? 'asset' : prefix === 'character' ? 'character' : prefix === 'prefab' ? 'uiPrefab' : prefix === 'blueprint' || prefix === 'timeline' ? 'graph' : prefix === 'variable' ? 'variable' : prefix === 'clickPlan' ? 'uiClickPlan' : prefix === 'editorPage' || prefix === 'dataTable' ? prefix : undefined;
  if (kind && id) walk.visit({ kind, id, role: 'use', path, replace: next => replace(prefix + ':' + next) });
} };

/** A scheme's theme overrides are plain values; these four name assets. */
const schemeParameters = object({ menuBackgroundId: asset, fontAssetId: asset, continueIndicatorId: asset });

export const themeShape = object({
  systemPageNames: record(use('builtinPage'), none('作品内页面显示名称')),
  systemPageDefaults: record(use('builtinPage'), use('customPage')),
  prefabs: list(lazy(() => storedUiPrefabShape)), prefabInstances: list(lazy(() => uiPrefabInstanceShape)),
  pageInterfaces: record(pageAddress, inPageScope(pageInterfaceShape, (_value, path) => String(path.at(-1)))),
  pageVariables: record(pageAddress, inPageScope(list(object({ id: ownedIdentity('pageVariable', pageOwners, 'define') })), (_value, path) => String(path.at(-1)))),
  flowStyles: list(flowStyleShape),
  confirmation: object({ routes: record(undefined, uiConfirmationRouteShape),
    cancelOnEscape: none('快捷取消开关'), cancelOnBackdrop: none('遮罩取消开关') }),
  hoverSoundId: asset, clickSoundId: asset, menuBackgroundId: asset, fontAssetId: asset, continueIndicatorId: asset,
  chapterTransition: object({ overlayId: asset, maskId: asset, dissolveId: asset }),
  pages, components: list(componentShape),
  instances: list(object({ id: define('uiScheme'), baseUiId: use('uiScheme'), blueprintId: graph, components: list(componentShape),
    hiddenComponentIds: list(component), parameters: schemeParameters, pages })),
  activeInstanceId: use('uiScheme'),
  customPages: list(customPageShape),
  animationPresets: list(uiAnimationPresetShape), clickPlans: list(uiClickPlanShape),
  animations: list(object({ id: define('uiAnimation'), pageId: pageAddress, uiInstanceId: maybe('uiScheme'),
    tracks: list(object({ id: define('uiAnimationTrack'), componentId: component, keys: list(object({ id: define('uiAnimationKey') })) })) })),
});

/** A page's own logic as a package carries it, in the shapes the theme keeps it in for a page in use. */
export const pageVariableShape = object({ id: ownedIdentity('pageVariable', pageOwners, 'define') });
export const uiAnimationShape = object({ id: define('uiAnimation'), pageId: pageAddress, uiInstanceId: maybe('uiScheme'),
  tracks: list(object({ id: define('uiAnimationTrack'), componentId: component, keys: list(object({ id: define('uiAnimationKey') })) })) });
export const uiPrefabShape = object({
  id: define('uiPrefab'), rootId: component, components: list(componentShape), graphs: list(graphShape), animations: list(uiAnimationShape),
  bindings: list(object({ id: variable })), exposed: list(object({ id: none('预制体公开字段的稳定名称'), componentId: component })),
});
function prefabStorageShape(snapshot: boolean): ReferenceShape {
  return { t: 'custom', shape: uiPrefabShape, manual: true, visit(value, path, walk, replace) {
    const address = (found: CollectedReference) => JSON.stringify([found.kind, found.id, found.owner?.kind, found.owner?.id]);
    const internal = new Set(collectReferences(value, uiPrefabShape, walk.context).filter(found => found.role === 'define' && found.kind !== 'uiPrefab').map(address));
    visitShape(uiPrefabShape, value, path, { ...walk, visit(found) {
      if (internal.has(address(found))) { walk.literal?.(found.path, found.key); return; }
      walk.visit(snapshot && found.kind === 'uiPrefab' && found.role === 'define' ? { ...found, role: 'use' } : found);
    } }, replace);
  } };
}
export const storedUiPrefabShape = prefabStorageShape(false);
export const uiPrefabSnapshotShape = prefabStorageShape(true);
export const uiPrefabInstanceShape = inPageScope(object({
  id: define('uiPrefabInstance'), prefabId: use('uiPrefab'), rootId: component, pageId: pageAddress, uiInstanceId: maybe('uiScheme'),
  ids: record(none('预制体内部标识'), maybe('component', 'graph', 'graphNode', 'graphLink', 'graphVariable', 'timelineTrack', 'galleryGroup', 'uiScriptBehavior', 'uiAnimation', 'uiAnimationTrack', 'uiAnimationKey')),
  bindings: record(none('预制体变量入口'), variable), baseline: uiPrefabSnapshotShape,
}), stored => typeof stored.pageId === 'string' ? stored.pageId : undefined);
const pageLogicShape = object({ graphs: list(graphShape), variables: list(pageVariableShape), animations: list(uiAnimationShape) });
const investigationGraphNode = ownedIdentity('graphNode', graphOwners);
const investigationBindings = inTargetGraph(object({
  graphId: graph, backgroundId: component, backgroundImageId: component, titleId: component, descriptionId: component,
  detailId: component, completeId: component, cancelId: component,
  points: list(object({ id: none('调查现场返回的互动点编号'), objectId: component, imageId: component, textId: component, buttonId: component,
    eventId: investigationGraphNode, detailNodeId: investigationGraphNode, clueNodeId: investigationGraphNode,
    pointNodeId: investigationGraphNode, closeNodeId: investigationGraphNode, waitingNodeId: investigationGraphNode, operationsNodeId: investigationGraphNode })),
}), 'graphId');
export const gamePresetShape = withGamePresetInputs(object({
  id: define('gamePreset'),
  pageId: use('customPage'),
  editorPageId: use('editorPage'),
  inputs: record(use('pageInput')),
  scene: object({ bindings: investigationBindings }),
  editorLayout: object({
    sections: list(object({
      fields: list(object({
        inputId: use('pageInput'),
        visibleWhen: object({ inputId: use('pageInput') }),
        columns: list(object({ key: none('填写页表格列的稳定编号') })),
      })),
      canvas: object({
        backgroundInputId: use('pageInput'),
        hotspots: list(object({
          id: none('填写页画布标点的稳定编号'),
          labelInputId: use('pageInput'),
          xInputId: use('pageInput'),
          yInputId: use('pageInput'),
          widthInputId: use('pageInput'),
          heightInputId: use('pageInput'),
        })),
      }),
    })),
  }),
}), 'inputs');
const editorPageFields = { presetIds: list(use('gamePreset')), description: none('编辑页的说明文字') };
export const editorPageShape = object({ id: define('editorPage'), ...editorPageFields });

// 表、图片是工程资源。结构、列、行和枚举项标识都由表持有，行引用仅重映射目标表。
const tableLocal = none('数据表内的标识或普通值');
const tableStructure = object({ id: tableLocal, name: tableLocal, columns: list(by('type', {
  tableRow: object({ targetTableId: use('dataTable'), defaultValue: tableLocal }),
  asset: object({ defaultValue: asset }), string: object({ defaultValue: tableLocal }), enum: object({ defaultValue: tableLocal }),
}, object({ id: tableLocal, name: tableLocal, type: tableLocal,
  enumeration: object({ id: tableLocal, name: tableLocal, options: list(object({ id: tableLocal, name: tableLocal })) }),
}))) });
function tableShape(id: ReferenceShape): ReferenceShape {
  return { t: 'custom', shape: object({ id, name: tableLocal, description: tableLocal, structure: tableStructure,
    rows: list(object({ id: tableLocal, cells: record(tableLocal) })),
  }), visit(value, path, walk) {
    const table = value as DataTable;
    const media = new Set(table.structure?.columns?.filter(column => column.type === 'asset').map(column => column.id));
    table.rows?.forEach(({ cells }, index) => {
      for (const key of Object.keys(cells)) {
        visitShape(media.has(key) ? asset : tableLocal, cells[key], [...path, 'rows', index, 'cells', key], walk, next => { cells[key] = String(next); });
      }
    });
  } };
}
export const dataTableShape = tableShape(define('dataTable'));
export const gameRuntimeShape = object({ id: define('gameRuntime'), pageId: use('customPage'), objects: list(object({ id: define('gameObject'), uiObjectId: use('component'), components: list(object({
  id: define('uiScriptBehavior'), behavior: uiScriptBehaviorShape,
  builtin: object({ characterId: character, fields: record(undefined, by('source', { parameter: object({ parameterId: writes('variable') }), constant: object({ value: none('引擎设置的固定值') }) })),
    entries: list(object({ id: none('角色音量组件内稳定的条目键'), characterId: character, binding: by('source', { parameter: object({ parameterId: writes('variable') }), constant: object({ value: none('角色音量固定值') }) }) })) }),
})) })) });
export const gamePageShape = inPageScope(object({ page: customPageShape, logic: pageLogicShape, pageInterface: pageInterfaceShape, prefabInstances: list(uiPrefabInstanceShape) }), stored => {
  const page = stored.page;
  return page && typeof page === 'object' && 'id' in page && typeof page.id === 'string' ? page.id : undefined;
});

/**
 * Records kept for installed extensions hold copies of the same resources.
 * What the package itself calls things stays as the package wrote it.
 */
const managedPage = object({ components: list(componentShape), settings: pageSettingsShape, logic: pageLogicShape, pageInterface: pageInterfaceShape, prefabInstances: list(uiPrefabInstanceShape) });
const packageName = none('扩展自己的工程里的编号');
const packageManifestShape = object({ bindings: list(object({ id: packageName })), provides: list(object({ id: packageName, scheme: packageName })) });
const extensionStateShape = object({
  installed: list(withReferenceContext(object({
    manifest: packageManifestShape,
    development: object({ release: packageManifestShape }),
    idMap: record(undefined, maybe('asset', 'graph', 'component', 'graphNode', 'uiScheme', 'uiScriptBehavior', 'uiAnimation', 'uiAnimationPreset', 'uiClickPlan', 'pageVariable', 'uiAnimationTrack', 'uiAnimationKey', 'flowStyle', 'uiPrefab', 'customPage', 'gamePreset', 'editorPage', 'dataTable')),
    bindings: record(packageName, variable),
    // Game values the content reads, by the work's parameter that supplies each.
    gameData: object({ parameters: record(packageName, variable), added: list(variable) }),
    resources: list(by('kind', {
      // A page's own identity names nothing in the work; its controls and logic do.
      page: inPageScope(object({ projectId: none('页面记录自身的编号'), baseline: managedPage, local: managedPage }), stored => typeof stored.slot === 'string' ? 'ui:' + stored.slot : undefined),
      theme: object({ projectId: none('主题记录自身的编号'), baseline: themeSettingShape, local: themeSettingShape, previous: themeSettingShape }),
      blueprint: object({ projectId: graph, baseline: graphShape }),
      prefab: object({ projectId: use('uiPrefab'), baseline: uiPrefabSnapshotShape }),
      flowStyle: object({ projectId: use('flowStyle'), baseline: flowStyleShape }),
      animationPreset: object({ projectId: use('uiAnimationPreset'), baseline: object({ id: use('uiAnimationPreset'), ...uiPresetCurveFields }) }),
      clickPlan: object({ projectId: use('uiClickPlan'), baseline: uiClickPlanBaselineShape }),
      gamePreset: object({ projectId: use('gamePreset'), baseline: gamePresetShape }),
      editorPage: object({ projectId: use('editorPage'), baseline: object({ id: use('editorPage'), ...editorPageFields }) }),
      dataTable: object({ projectId: use('dataTable'), baseline: tableShape(use('dataTable')) }),
      gamePage: object({ projectId: use('customPage'), baseline: gamePageShape }),
      asset: object({ projectId: asset, baseline: assetShape }),
    }, object({ sources: list(object({ id: none('来源包的编号') })) }))),
  }), (value, _path, context) => context.installationContext?.(value, context) ?? context)),
  // `'base'` means the base interface rather than a scheme.
  adoptions: list(inPageScope(object({ schemeId: maybe('uiScheme'),
    interfaceChanges: object({ inputs: list(ownedIdentity('pageInput', pageOwners)), outputs: list(ownedIdentity('pageOutput', pageOwners)) }),
    previous: object({ components: list(componentShape), maskedIds: list(component), settings: pageSettingsShape, effective: managedPage, logic: pageLogicShape, prefabInstances: list(uiPrefabInstanceShape) }) }), stored => typeof stored.slot === 'string' ? 'ui:' + stored.slot : undefined)),
  credits: list(object({ id: none('来源包的编号'), resourceIds: list(maybe('asset', 'graph', 'component', 'uiAnimation', 'uiAnimationPreset', 'uiClickPlan', 'flowStyle', 'uiPrefab', 'customPage', 'gamePreset', 'editorPage', 'dataTable')),
    pages: list(object({ schemeId: maybe('uiScheme'), slot: none('页面槽位') })), themes: list(none('基础主题项')) })),
});

const sceneTraitsShape = object({ assetId: asset, triggerVariableId: writes('variable'), enterBlueprintId: graph, leaveBlueprintId: graph });
export const scenePrefabsShape = list(object({ id: define('scenePrefab'), traits: sceneTraitsShape }));
export const sceneObjectsShape = list(object({
  id: define('sceneObject'), parentId: use('sceneObject'), prefabId: use('scenePrefab'), overrides: sceneTraitsShape,
}));

export const projectShape = object({
  id: define('project'), entryId: storyNode,
  runtimeExtensions: list(object({ entries: list(object({ id: none('高级代码包的公开入口标识'),
    inputs: list(object({ id: none('高级代码入口的输入名称') })), outputs: list(object({ id: none('高级代码入口的输出名称') })) })) })),
  parameterSets: list(object({ id: define('parameterSet') })),
  gameFlow: object({ beforeTitle: object({ steps: list(gameFlowStep) }), beforeNewGame: list(gameFlowStep),
    connections: record(flowKey, flowKey), transitions: record(flowKey), positions: record(flowKey) }),
  storyGroups: list(object({ id: define('storyGroup'), sceneId: scene, parentId: use('storyGroup'), nodeIds: list(storyNode) })),
  assets: list(assetShape), characters: list(characterShape),
  // An asset parameter starts out holding the asset it shows.
  variables: list(by('type', { asset: object({ initial: asset }) }, object({ id: define('variable'), parameterSetId: use('parameterSet') }))),
  effects: list(object({ id: define('effect'), actions: list(actionShape) })),
  blueprints: list(graphShape), timelinePresets: list(graphShape), textPresets: list(textPresetShape),
  minigames: list(object({ id: define('minigame'), blueprintId: graph, uiPageId: use('customPage'),
    stageObjects: list(object({ target: stageObjectTargetShape, components: list(uiScriptBehaviorShape) })),
    script: object({ assetId: asset, entry: none('外接脚本里的入口名称'), args: record(none('外接脚本的参数名称')) }) })),
  gamePresets: list(gamePresetShape),
  dataTables: list(dataTableShape),
  editorPages: list(editorPageShape),
  gameRuntime: gameRuntimeShape,
  storyObjects: storyObjectsShape,
  scenePrefabs: scenePrefabsShape,
  contentBrowser: object({ folders: list(object({ id: define('folder'), parentId: use('folder') })), assignments: record(contentKey, {
    t: 'custom', shape: use('folder'), manual: true, visit(value, path, walk, replace) {
      if (value !== projectAssetRootId) visitShape(use('folder'), value, path, walk, replace);
    },
  }), favorites: list(contentKey) }),
  chapters: list(object({ id: define('chapter'), flowchart, headingParameters: none('目录自定义参数是普通值，不是资源引用') })),
  scenes: list(object({ id: define('scene'), chapterId: use('chapter'), flowchart, headingParameters: none('目录自定义参数是普通值，不是资源引用'), baseSceneId: scene, blueprintId: graph, entryActions: list(actionShape),
    objects: sceneObjectsShape,
    // Values a scene passes to its blueprint.
    parameters: record(undefined, passedValue) })),
  nodes: list(storyNodeShape), ui: themeShape,
  exportSettings: object({ iconAssetId: asset }),
  extensions: extensionStateShape,
});

/** Every identity a project declares, by kind. */
export function projectIdentities(project: unknown): Map<ReferenceKind, Set<string>> {
  const identities = new Map<ReferenceKind, Set<string>>();
  visitReferences(project, projectShape, found => {
    if (found.role !== 'define') return;
    let ids = identities.get(found.kind);
    if (!ids) identities.set(found.kind, ids = new Set());
    ids.add(found.id);
  });
  return identities;
}

export function referenceContext(identities: ReadonlyMap<ReferenceKind, ReadonlySet<string>>, variables?: readonly { id: string; type: string }[], project?: {
  gamePresets?: readonly { id: string; pageId: string; editorLayout?: { sections?: readonly { fields?: readonly { inputId: string; widget?: string; columns?: readonly { key: string; type: string }[] }[] }[] } }[];
  blueprints?: readonly { id: string; exposedInputs?: readonly { id: string; dataType: string }[] }[];
  timelinePresets?: readonly { id: string; exposedInputs?: readonly { id: string; dataType: string }[] }[];
  ui?: { [field: string]: unknown; pageInterfaces?: Readonly<Record<string, { version?: number; confirmationAdapter?: { version: 1; messageInputId?: string; confirmedOutputId?: string }; inputs: readonly { id: string; dataType: string }[]; outputs?: readonly { id: string; dataType: string }[] }>> };
}): ReferenceContext {
  const assetParameters = new Set(variables?.filter(variable => variable.type === 'asset').map(variable => variable.id));
  const presets = new Map(project?.gamePresets?.map(preset => [preset.id, preset.pageId]));
  const graphPorts = new Map([...(project?.blueprints ?? []), ...(project?.timelinePresets ?? [])].flatMap(graph => {
    const ports = new Map((graph.exposedInputs ?? []).map(pin => [pin.id, pin.dataType]));
    return ports.size ? [[graph.id, ports] as const] : [];
  }));
  const presetFields = new Map<string, Map<string, { widget?: string; columns?: readonly { key: string; type: string }[] }>>();
  for (const preset of project?.gamePresets ?? []) {
    const fields = new Map<string, { widget?: string; columns?: readonly { key: string; type: string }[] }>();
    for (const section of preset.editorLayout?.sections ?? []) {
      for (const field of section.fields ?? []) fields.set(field.inputId, field);
    }
    presetFields.set(preset.id, fields);
  }
  const pagePorts = new Map<string, Map<string, string>>();
  for (const [page, definition] of Object.entries(project?.ui?.pageInterfaces ?? {})) {
    if (definition.version !== undefined && definition.version !== 1) continue;
    const ports = new Map<string, string>();
    for (const direction of ['inputs', 'outputs'] as const) for (const port of definition[direction] ?? []) ports.set(direction + ':' + port.id, port.dataType);
    pagePorts.set(page, ports);
  }
  const pagePortType = (pageId: string, direction: 'inputs' | 'outputs', id: string) => {
    if (pageId === defaultConfirmationPageId && !project?.ui?.pageInterfaces?.[pageId]?.confirmationAdapter && id === (direction === 'inputs' ? 'message' : 'confirmed')) return direction === 'inputs' ? 'string' : 'boolean';
    return pagePorts.get(pageId)?.get(direction + ':' + id);
  };
  return {
    ...interactionReferenceContext(project),
    defines: (kind, id) => (kind !== 'uiScheme' || id !== 'base') && (identities.get(kind)?.has(id) ?? false),
    isAssetParameter: id => assetParameters.has(id),
    gamePresetPage: id => presets.get(id),
    graphInputType: (graphId, id) => graphPorts.get(graphId)?.get(id),
    pageInputType: (pageId, id) => pagePortType(pageId, 'inputs', id),
    pageOutputType: (pageId, id) => pagePortType(pageId, 'outputs', id),
    gamePresetField: (presetId, inputId) => presetFields.get(presetId)?.get(inputId),
  };
}

/** Everything a project declares or uses, including values typed by what they are passed to. */
export function projectReferences(project: { variables: readonly { id: string; type: string }[] } & NonNullable<Parameters<typeof referenceContext>[2]>): CollectedReference[] {
  return collectReferences(project, projectShape, referenceContext(projectIdentities(project), project.variables, project));
}

type ReferenceProject = Parameters<typeof projectReferences>[0];
const snapshotProjectShape = withReferenceContext(projectShape, (value, _path, context) => {
  if (!value || typeof value !== 'object' || !('variables' in value) || !Array.isArray(value.variables)) return context;
  const project = value as ReferenceProject;
  return referenceContext(projectIdentities(project), project.variables, project);
});
export const projectRecoverySnapshotShape = object({ project: snapshotProjectShape });

export interface ScopedReferenceTarget { kind: ReferenceKind; id: string; owner?: ReferenceOwner }
const sameOwner = (first?: ReferenceOwner, second?: ReferenceOwner) => first?.kind === second?.kind && first?.id === second?.id;
export function referenceNamesTarget(found: CollectedReference, target: ScopedReferenceTarget): boolean {
  if (found.kind !== target.kind || found.id !== target.id) return false;
  if (target.owner) return sameOwner(found.owner, target.owner) || !!found.possibleOwners?.some(owner => sameOwner(owner, target.owner));
  return !found.owner && !found.possibleOwners?.length;
}
export function scopedReferenceUses(project: ReferenceProject, target: ScopedReferenceTarget): CollectedReference[] {
  return projectReferences(project).filter(found => found.role === 'use' && referenceNamesTarget(found, target));
}
export function rewriteScopedProjectIdentity<T extends ReferenceProject>(project: T, target: ScopedReferenceTarget, nextId: string): T {
  if (target.id === nextId) return project;
  if (!componentIdentitySchema.safeParse(nextId).success || referenceScopes[target.kind] === 'engine') throw new Error('不能使用此标识。');
  if (target.owner?.kind === 'page' && target.owner.id === defaultConfirmationPageId && !project.ui?.pageInterfaces?.[target.owner.id]?.confirmationAdapter && (target.kind === 'pageInput' && target.id === 'message' || target.kind === 'pageOutput' && target.id === 'confirmed')) throw new Error('系统确认框固定的输入和结果标识不能重命名。');
  if (['pageInput', 'pageOutput', 'pageVariable', 'graphInput', 'graphOutput', 'componentEvent', 'uiDialogAction', 'uiClickPlanInput', 'uiClickPlanOutput', 'uiClickStep'].includes(target.kind) && !target.owner) throw new Error('请先指定该标识所属的页面、蓝图或按钮步骤。');
  const references = projectReferences(project), existing = references.filter(found => referenceNamesTarget(found, target));
  if (!existing.some(found => found.role === 'define') || references.some(found => found.role === 'define' && referenceNamesTarget(found, { ...target, id: nextId }))) throw new Error('原标识已不存在，或新标识已被同一作用域使用。');
  const isSceneIdentity = (kind: ReferenceKind) => kind === 'sceneObject' || kind === 'scenePrefab';
  if (referenceScopes[target.kind] === 'project' && references.some(found => found.role === 'define' && found.id === nextId
    && referenceScopes[found.kind] === 'project' && (isSceneIdentity(target.kind) || isSceneIdentity(found.kind)))) {
    throw new Error('场景对象和场景预制体必须使用独立的作品标识。');
  }
  if (existing.some(found => found.possibleOwners?.length)) throw new Error('这份按钮步骤由多个页面共享，不能只重写其中一页的结果。请先分离所用步骤。');
  const context = referenceContext(projectIdentities(project), project.variables, project);
  return rewriteReferences(project, projectShape, found => referenceNamesTarget(found, target) ? nextId : undefined, context);
}

export interface UndescribedIdentity { path: ReferencePath; id: string; key?: true }
/**
 * Stored text equal to one of `identities` at a place the shapes do not account
 * for. Blueprint node settings are free-form, so this is how content with a
 * reference this version cannot follow is told apart from content it can copy.
 * Encoded settings are opened the way the walk opens them.
 */
export function undescribedIdentities(value: unknown, shape: ReferenceShape, identities: ReadonlySet<string>, context: ReferenceContext = {}): UndescribedIdentity[] {
  const described = new Set<string>(), literals = new Set<string>();
  visitShape(shape, value, [], { context, visit: found => { described.add(JSON.stringify([found.path, !!found.key])); }, literal: (path, key) => {
    described.add(JSON.stringify([path, !!key]));
    if (!key) literals.add(JSON.stringify(path));
  } });
  const gaps: UndescribedIdentity[] = [];
  const check = (text: string, path: ReferencePath, key: boolean) => {
    if (identities.has(text) && !described.has(JSON.stringify([path, key]))) gaps.push({ path, id: text, ...(key ? { key: true as const } : {}) });
  };
  (function scan(item: unknown, path: ReferencePath) {
    if (typeof item === 'string') {
      if (literals.has(JSON.stringify(path))) return;
      check(item, path, false);
      if (/^\s*[[{]/.test(item)) { try { scan(JSON.parse(item), path); } catch { /* ordinary text */ } }
    } else if (Array.isArray(item)) item.forEach((child, index) => scan(child, [...path, index]));
    else if (item && typeof item === 'object') for (const [key, child] of Object.entries(item)) { check(key, [...path, key], true); scan(child, [...path, key]); }
  })(value, []);
  return gaps;
}
