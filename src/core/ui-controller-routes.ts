import { gameDataEntry, gameListEntry } from './game-data';
import type { BlueprintGraph, Project, UiComponent, Variable } from './model';
import { formatNumber, playerPreferenceKeys, playerPreferenceOptions, playerPreferences, preferenceInfo, preferenceSliderSlot, replacesPreferenceSlider, replacesVoiceSlider, validPlayerPreference } from './preferences';
import { blueprintResources, isTimelineResource, projectGraphs } from './project-resources';
import { uiActionInfo } from './ui-action-authoring';
import { uiActionAvailable, uiActionHostProblem } from './ui-availability';
import { uiComponentCatalog, uiContentBindings } from './ui-component-catalog';
import { uiActions, uiControllerDisplayProperties, uiControllerOwnerProblem, uiControllerViews, uiControllerWritesContent, uiTextBindings, type UiControllerRoute } from './ui-controller-schema';
import { resolveUiLayout, uiLayoutProblem, uiLayoutPropertyFields, uiLayoutValues } from './ui-layout';
import { componentName, uiStageDisplayName } from './ui-names';
import { confirmationSlot } from './ui-native-confirmation';
import { confirmationPageInterface, isConfirmationPage } from './ui-confirmation';
import { uiObjectComponentHasInput } from './ui-object-projection';
import { uiProperties, type UiProperty } from './ui-properties';
import { uiPageInterface, uiPageInterfaceKnown, uiPageParameterDefault, validUiPageParameterValue } from './ui-page-interface';
import { uiControllerPageDisplayProperties, uiControllerPageOutput, uiControllerPageOutputType, withUiControllerPageInput, withUiControllerPageOutput } from './ui-controller-page-ports';
import { uiStageDisplayAttachmentProblem, withUiStageDisplayActive } from './ui-stage-display';
import { areUiRoutesProjected, collectUiBehaviorRoutes, hasUiBehaviorRoutes, withUiRoutesProjected, type UiBehaviorRouteLocation } from './ui-behavior-routes';
import { withUiBehaviorAuthoredTargetKind } from './ui-behavior-definition';
import { resolveUiComponentStates, uiComponentStateParentId, uiHierarchyDepthLimit } from './ui-component-state';
import { uiPageHasSystemRole } from './ui-system-presenters';

type RouteChoice<Route extends UiControllerRoute = UiControllerRoute> = Route extends UiControllerRoute ? Omit<Route, 'targetId'> : never;
type RouteLike = RouteChoice | UiControllerRoute;
type ActionRoute = Extract<RouteChoice, { kind: 'action' }>;
type View = Extract<UiControllerRoute, { kind: 'view' }>['view'];
type DisplayProperty = Extract<UiControllerRoute, { kind: 'display' }>['property'];

export interface UiControllerChoice { key: string; label: string; group: string; route: RouteChoice }
export interface UiControllerProblem { ownerId: string; routeIndex?: number; behavior?: UiBehaviorRouteLocation; message: string }
export interface UiResolvedBehaviorRoute { owner: UiComponent; route: UiControllerRoute; behavior: UiBehaviorRouteLocation }
export interface UiControllerPage { components: UiComponent[]; problems: UiControllerProblem[]; stageObjectId?: string; stageOwner?: UiComponent; actionTargets?: ReadonlySet<string>; behaviorRoutes?: UiResolvedBehaviorRoute[] }

export interface UiControllerRouteGuard { ownerId: string; behaviorId?: string; route: UiControllerRoute; displaced?: boolean }
export interface UiControllerResolveOptions { deferActive?: boolean; active?: (component: UiComponent) => boolean | undefined }
const controllerRouteState = Symbol('controllerRouteState');
type GuardedComponent = UiComponent & { [controllerRouteState]?: { guards: readonly UiControllerRouteGuard[]; base: UiComponent } };
const noRouteGuards: readonly UiControllerRouteGuard[] = [];

export function uiControllerRouteGuards(component?: UiComponent): readonly UiControllerRouteGuard[] {
  return (component as GuardedComponent | undefined)?.[controllerRouteState]?.guards ?? noRouteGuards;
}

export function uiControllerRouteBase(component: UiComponent): UiComponent {
  return (component as GuardedComponent)[controllerRouteState]?.base ?? component;
}

function withRouteGuards(component: UiComponent, base: UiComponent, guards: readonly UiControllerRouteGuard[]): UiComponent {
  const projected: GuardedComponent = { ...component, [controllerRouteState]: { guards, base } };
  return projected;
}

const nativeText = new Set<UiComponent['binding']>(['title', 'speaker', 'dialogue', 'confirmation']);
const inputKinds = new Set<UiComponent['kind']>(['preference', 'preferenceChoice']);
const inputValueProperties = new Set(['numberValue', 'stringValue', 'booleanValue', 'normalizedValue', 'optionIndex']);
const stageProperties = new Set(['x', 'y', 'width', 'height', ...Object.keys(uiLayoutPropertyFields)]);
const displayNames: Record<DisplayProperty, string> = { text: '文字', value: '进度', visible: '显示', asset: '素材' };
const viewLists: Partial<Record<View, NonNullable<UiComponent['repeat']>['source']>> = { choiceList: 'choices', historyList: 'history', saveSlots: 'saveSlots', galleryGrid: 'galleryEntries' };

export function uiControllerRouteKey(route: RouteLike): string {
  switch (route.kind) {
    case 'text': return `text:${route.binding}`;
    case 'action': return route.action === 'blueprint' ? `action:blueprint:${route.blueprintId ?? ''}`
      : route.action === 'setPlayerPreference' ? `action:setPlayerPreference:${JSON.stringify([route.preference, route.characterId, route.preferenceValue])}`
        : `action:${route.action}`;
    case 'view': return `view:${route.view}`;
    case 'input': return `input:${route.parameterId}`;
    case 'preference': return `preference:${route.preference}${route.characterId ? ':' + route.characterId : ''}`;
    case 'display': return `display:${route.property}:${route.parameterId}`;
    case 'pageInput': return `pageInput:${JSON.stringify([route.pageId, route.parameterId, route.property])}`;
    case 'pageOutput': return `pageOutput:${JSON.stringify([route.pageId, route.parameterId])}`;
    case 'stage': return 'stage';
    case 'stageDisplay': return 'stageDisplay';
  }
}

function textOnPage(binding: NonNullable<UiComponent['binding']>): boolean {
  return Object.hasOwn(uiContentBindings, binding);
}

function actionOnPage(project: Project, action: NonNullable<UiComponent['action']>, page: UiComponent['page'], pageId?: string): boolean {
  return uiActionAvailable(project.ui, action) && !uiActionHostProblem(action, page);
}

function buttonBlueprintProblem(project: Project, graph?: BlueprintGraph): string | undefined {
  if (!graph) return '控制器要执行的蓝图已不存在，请重新选择。';
  if (isTimelineResource(graph)) return '按钮不能直接执行时间轴预设，请从蓝图中调用。';
  if (graph.native) {
    const { packageId, entryId } = graph.native;
    if (!project.runtimeExtensions?.some(extension => extension.id === packageId && extension.entries.some(entry => entry.id === entryId))) return '控制器要执行的高级代码入口未安装，请重新添加扩展或选择其他蓝图。';
  } else if (!graph.script && !graph.nodes.some(node => node.type === 'event')) return '蓝图没有通用的事件开始节点，不能直接由按钮执行。';
  if (graph.exposedInputs.some(pin => pin.required && pin.defaultValue === undefined)) return '此蓝图有未配置默认值的必填输入；按钮不能提供实参，请先配置默认值或用另一张蓝图调用。';
}

export function uiControllerActionLabel(project: Project, route: ActionRoute): string {
  const name = uiActionInfo[route.action].name;
  if (route.action === 'blueprint') return `${name} · ${projectGraphs(project).find(graph => graph.id === route.blueprintId)?.name ?? '蓝图已不存在'}`;
  if (route.action !== 'setPlayerPreference' || !route.preference) return name;
  const preference = preferenceInfo(project, route.preference);
  const scope = route.preference !== 'characterVolume' ? '' : ` · ${route.characterId ? project.characters.find(character => character.id === route.characterId)?.name ?? '角色已不存在' : '旁白及其他'}`;
  const value = route.preferenceValue;
  const valueLabel = typeof value === 'number' ? formatNumber(value, preference) : typeof value === 'boolean' ? (value ? '开启' : '关闭') : value?.replace('x', ' × ') ?? '未设置';
  return `${name} · ${preference.name}${scope} → ${valueLabel}`;
}

function controllerPageContract(project: Project, pageId: string) {
  return isConfirmationPage(project, pageId) ? confirmationPageInterface(project, pageId) : uiPageInterface(project, pageId);
}

function variableCanDisplay(variable: Variable, property: DisplayProperty): boolean {
  if (property === 'asset') return variable.type === 'asset' && ['image', 'video'].includes(variable.assetKind ?? 'image') && !variable.source;
  return property === 'text' ? variable.type !== 'asset' : variable.type === (property === 'value' ? 'number' : 'boolean');
}

export function uiControllerChoices(project: Project, page: UiComponent['page'], pageId = page === 'custom' ? '' : 'ui:' + page): UiControllerChoice[] {
  const choices: UiControllerChoice[] = [];
  const add = (route: RouteChoice, label: string, group: string) => choices.push({ key: uiControllerRouteKey(route), label, group, route });
  for (const binding of uiTextBindings) if (textOnPage(binding)) add({ kind: 'text', binding }, uiContentBindings[binding].name, '系统文字');
  for (const action of uiActions) if (actionOnPage(project, action, page, pageId) && action !== 'blueprint' && action !== 'setPlayerPreference') {
    add({ kind: 'action', action }, uiActionInfo[action].name, '按钮操作');
  }
  if (actionOnPage(project, 'blueprint', page)) for (const graph of blueprintResources(project)) {
    if (!buttonBlueprintProblem(project, graph)) add({ kind: 'action', action: 'blueprint', blueprintId: graph.id }, `${uiActionInfo.blueprint.name} · ${graph.name}`, '执行蓝图');
  }
  if (actionOnPage(project, 'setPlayerPreference', page)) for (const preference of playerPreferenceKeys) {
    const characters = preference === 'characterVolume' ? [undefined, ...project.characters.map(character => character.id)] : [undefined];
    for (const characterId of characters) for (const option of playerPreferenceOptions(preference, project)) {
      const route: ActionRoute = { kind: 'action', action: 'setPlayerPreference', preference, preferenceValue: option.value, ...(characterId ? { characterId } : {}) };
      if (validPlayerPreference(preference, option.value)) add(route, uiControllerActionLabel(project, route), '按钮设置固定值');
    }
  }
  for (const view of uiControllerViews) {
    if (view !== 'messageBox') add({ kind: 'view', view }, uiComponentCatalog[view].name, '系统区域');
  }
  for (const preference of playerPreferenceKeys) {
    const name = preferenceInfo(project, preference).name;
    add({ kind: 'preference', preference }, preference === 'characterVolume' ? `${name} · 旁白及其他` : name, '玩家设置');
    if (preference === 'characterVolume') for (const character of project.characters) {
      add({ kind: 'preference', preference, characterId: character.id }, `${name} · ${character.name}`, '玩家设置');
    }
  }
  for (const variable of project.variables) {
    if (!variable.source && variable.type !== 'asset') add({ kind: 'input', parameterId: variable.id }, variable.name, '变量输入');
    for (const property of uiControllerDisplayProperties) if (variableCanDisplay(variable, property)) {
      add({ kind: 'display', property, parameterId: variable.id }, `${variable.name} → ${displayNames[property]}`, '变量显示');
    }
  }
  const contract = controllerPageContract(project, pageId);
  if (contract && uiPageInterfaceKnown(contract)) {
    for (const parameter of contract.inputs) for (const property of uiControllerPageDisplayProperties(parameter.dataType)) {
      add({ kind: 'pageInput', pageId, parameterId: parameter.id, property }, `${parameter.name} → ${displayNames[property]}`, '本次页面输入');
    }
    for (const parameter of contract.outputs) if (uiControllerPageOutputType(parameter.dataType)) {
      add({ kind: 'pageOutput', pageId, parameterId: parameter.id }, parameter.name, '本次页面返回值');
    }
  }
  if (page === 'say') add({ kind: 'stage' }, '演出区域', '系统区域');
  add({ kind: 'stageDisplay' }, uiStageDisplayName, '系统区域');
  return choices;
}

function pageComponentsById(components: readonly UiComponent[]): ReadonlyMap<string, UiComponent> {
  return new Map(components.map(component => [component.id, component]));
}

function lineage(component: UiComponent, byId: ReadonlyMap<string, UiComponent>): UiComponent[] | undefined {
  const chain = [component], seen = new Set([component.id]);
  let parentId = uiComponentStateParentId(component);
  while (parentId) {
    const parent = byId.get(parentId);
    if (!parent || parent.page !== component.page || parent.objectId || seen.has(parentId) || chain.length - Number(!!component.objectId) >= uiHierarchyDepthLimit) return;
    chain.push(parent);
    seen.add(parentId);
    parentId = uiComponentStateParentId(parent);
  }
  return chain;
}

function stageTargetProblem(chain: readonly UiComponent[]): string | undefined {
  for (const [index, component] of chain.entries()) {
    const layout = uiLayoutValues(component);
    if (uiLayoutProblem(component) || Math.abs(layout.rotation % 360) > 1e-8 || index > 0 && layout.scroll !== 'none') return '演出区域不能使用旋转、无效布局或滚动容器中的对象。请调整对象及其父级的布局。';
    if (Object.keys(component.propertyControls ?? {}).some(property => stageProperties.has(property))) return '演出区域不能跟随动态布局，请将目标及其父级的位置和尺寸恢复为静态设置。';
    if (!(component.width > 0) || !(component.height > 0) || layout.scaleX === 0 || layout.scaleY === 0) return '演出区域的宽度和高度必须大于零。';
  }
}

function isStageObject(component: UiComponent, project?: Project, pageId?: string): boolean {
  const sayPage = component.page === 'say' || !!project && !!pageId && uiPageHasSystemRole(project, component.page, pageId, 'say');
  return sayPage && !!component.objectRoot && component.kind === 'panel' && !component.objectId;
}

function stageTargetRouteProblem(component: UiComponent, chain: readonly UiComponent[], project?: Project, pageId?: string): string | undefined {
  if (!isStageObject(component, project, pageId)) return '演出区域需要对话页或对白呈现页的空对象，不是对象上的组件。';
  return stageTargetProblem(chain);
}

function stageDisplayTargetProblem(component: UiComponent, chain?: readonly UiComponent[], project?: Project, pageId?: string): string | undefined {
  if (!component.stageDisplay) return '请选择挂在同页空对象上的演出显示组件。';
  const attachmentProblem = uiStageDisplayAttachmentProblem(component);
  if (attachmentProblem) return attachmentProblem;
  if (!chain?.[1]?.objectRoot || chain[1].kind !== 'panel') return '演出显示的所属空对象或层级已失效。';
  if (chain.some(item => item.repeat)) return '演出显示不能放在按数据重复的列表行内。';
}

function displayRuntimeProperty(component: UiComponent, property: DisplayProperty): 'text' | 'value' | 'visible' | 'image' | 'video' {
  return property === 'asset' ? component.kind === 'video' ? 'video' : 'image' : property;
}

function controllerPageId(project: Project, page: UiComponent['page'], components: readonly UiComponent[]): string | undefined {
  if (page !== 'custom') return 'ui:' + page;
  const ids = new Set(components.map(component => component.id));
  const matches = project.ui.customPages.filter(item => item.components.some(component => ids.has(component.id)));
  return matches.length === 1 ? matches[0].id : undefined;
}

function targetProblem(project: Project, route: RouteLike, component: UiComponent, byId: ReadonlyMap<string, UiComponent>, variables?: ReadonlyMap<string, Variable>, pageId?: string): string | undefined {
  const inPage = byId.get(component.id);
  if (!inPage || inPage.page !== component.page) return '请选择当前页面中的目标。';
  const chain = lineage(component, byId);
  if (!chain) return '目标的对象层级无效，请调整所属对象或父级。';
  if (component.objectId && (!chain[1]?.objectRoot || chain[1]?.kind !== 'panel')) return '目标组件的所属对象已失效。';
  const row = chain.find(item => item.repeat);
  if (row && route.kind !== 'display') return '目标位于按数据重复的列表内；请使用行内数据和本行操作，或选择行外的目标。';
  const parameter = 'parameterId' in route ? (variables ? variables.get(route.parameterId) : project.variables.find(variable => variable.id === route.parameterId)) : undefined;
  switch (route.kind) {
    case 'pageInput': case 'pageOutput': {
      if (!pageId || route.pageId !== pageId) return '该端口属于其他页面；请为当前页面明确选择接口字段。';
      const contract = controllerPageContract(project, pageId);
      if (!contract || !uiPageInterfaceKnown(contract)) return '当前页面没有可用的接口声明。';
      const field = (route.kind === 'pageInput' ? contract.inputs : contract.outputs).find(item => item.id === route.parameterId);
      if (!field) return '页面接口字段已不存在；请按编号重新选择。';
      if (field.defaultValue !== undefined && !validUiPageParameterValue(field.dataType, field.defaultValue)) return '页面接口的默认值与声明类型不匹配。';
      if (route.kind === 'pageOutput') {
        if (!uiControllerPageOutputType(field.dataType)) return '页面结果编辑只支持数值、开关和文字。';
        if (!inputKinds.has(component.kind) || component.objectRoot || (component.kind === 'preference' && field.dataType !== 'number')) return '请选择可编辑该类型的组件：滑条仅支持数值，输入组件支持文字、开关和数值。';
        if (component.controlRange && field.dataType !== 'number') return '请选择没有数值范围的组件，或改用数值结果。';
        if (component.selector?.options.length && (field.dataType !== 'string' || component.selector.options.some(option => typeof option.value !== 'string'))) return '目标已有不兼容的选项；请先清除选项或连接文字结果。';
      } else {
        if (!uiControllerPageDisplayProperties(field.dataType).includes(route.property)) return '页面输入类型与接收属性不匹配。';
        if (route.property === 'text' && (component.objectRoot || component.kind !== 'text' && (component.kind !== 'button' || component.skin?.hideText))) return '请选择可显示文字的文字或按钮组件。';
        if (route.property === 'value' && (component.objectRoot || component.kind !== 'progress')) return '此页面输入需要进度条组件。';
        if (route.property === 'asset') {
          if (component.objectRoot || component.kind !== 'image' && component.kind !== 'video') return '请选择图片或视频组件。';
          if (field.defaultValue && !project.assets.some(asset => asset.id === field.defaultValue && asset.kind === component.kind)) return '声明的默认素材与接收组件的素材类型不匹配。';
        }
      }
      break;
    }
    case 'text':
      if (!textOnPage(route.binding)) return '请选择有效的系统文字来源。';
      if (component.kind !== 'text' || component.objectRoot) return '该联动需要文字组件。';
      break;
    case 'action':
      if (!actionOnPage(project, route.action, component.page, pageId)) return uiActionHostProblem(route.action, component.page, false) ?? '该操作缺少所需的页面上下文，或打开的页面已停用。';
      if (component.kind !== 'button' || component.objectRoot) return '该联动需要接收点击的按钮组件。';
      if (route.action === 'blueprint') return buttonBlueprintProblem(project, projectGraphs(project).find(graph => graph.id === route.blueprintId));
      if (route.action === 'setPlayerPreference') {
        if (!route.preference || !validPlayerPreference(route.preference, route.preferenceValue)) return '请在控制器上选择有效的玩家设置和固定值。';
        if (route.characterId && (route.preference !== 'characterVolume' || !project.characters.some(character => character.id === route.characterId))) return '控制器的角色音量目标已不存在或不适用，请重新选择。';
      }
      break;
    case 'view':
      if (route.view === 'messageBox') return '确认对话框请分别连接确认提示文字、确认按钮和取消按钮；不支持将整个对话框绑定给面板。';
      const viewCatalog = route.view ? uiComponentCatalog[route.view] : undefined;
      if (!viewCatalog || viewCatalog.palette !== 'system') return '请选择有效的系统区域。';
      if (component.stageDisplay || component.objectRoot || component.kind !== 'panel' && component.kind !== route.view) return '请选择普通面板组件，或此页面已有的同类专用组件。';
      break;
    case 'input':
      if (!parameter || parameter.source || parameter.type === 'asset') return '请选择尚存在且可写的数值、文字或开关变量。';
      if (!inputKinds.has(component.kind) || component.objectRoot) return '该联动需要变量输入组件、滑条或设置下拉菜单。';
      break;
    case 'preference':
      if (!Object.hasOwn(playerPreferences, route.preference)) return '玩家设置已不存在，请重新选择。';
      if (!inputKinds.has(component.kind) || component.objectRoot) return '请选择设置滑条或设置下拉菜单。';
      if (component.kind === 'preference' && playerPreferences[route.preference].type !== 'number') return '滑条只适用于数值型玩家设置，请改用设置下拉菜单。';
      if (route.characterId && (route.preference !== 'characterVolume' || !project.characters.some(character => character.id === route.characterId))) return '请选择有效的角色音量目标。';
      break;
    case 'display': {
      if (!parameter || !variableCanDisplay(parameter, route.property)) return '来源变量不存在，或其类型与显示属性不匹配。';
      if (route.property === 'text' && (component.kind !== 'text' && (component.kind !== 'button' || component.skin?.hideText) || component.objectRoot)) return '请选择可显示文字的文字组件或按钮。';
      if (route.property === 'value' && (component.kind !== 'progress' || component.objectRoot)) return '该联动需要进度条组件。';
      if (route.property === 'asset' && (component.objectRoot || component.kind !== (parameter.assetKind ?? 'image'))) return '请选择与素材变量同类型的图片或视频组件。';
      const list = parameter.source && gameDataEntry(parameter.source).list;
      if (list && row?.repeat?.source !== list) return `该变量是「${gameListEntry(list).name}」的行数据，请选择对应重复列表行内的目标。`;
      break;
    }
    case 'stage':
      return stageTargetRouteProblem(component, chain, project, pageId);
    case 'stageDisplay':
      return stageDisplayTargetProblem(component, chain, project, pageId);
  }
}

export function uiControllerTargetMatches(project: Project, route: RouteLike, component: UiComponent, components: readonly UiComponent[], pageId = controllerPageId(project, component.page, components)): boolean {
  if ((component.tableFieldId || component.tableControl) && uiControllerWritesContent(route, component)) return false;
  if (component.tableControl && route.kind === 'action') return false;
  return !targetProblem(project, route, component, pageComponentsById(components), undefined, pageId);
}

function claimsFor(route: UiControllerRoute): string[] {
  const target = 'target:' + route.targetId + ':';
  switch (route.kind) {
    case 'stage': return ['role:stage'];
    case 'stageDisplay': return ['role:stage'];
    case 'text': return [target + 'text', ...(nativeText.has(route.binding) ? ['role:' + uiControllerRouteKey(route)] : [])];
    case 'view': return [target + 'view', 'role:' + uiControllerRouteKey(route)];
    case 'action': return [target + 'action'];
    case 'display': return [target + route.property];
    case 'pageInput': return [target + route.property];
    case 'pageOutput': return [target + 'input'];
    case 'input': case 'preference': return [target + 'input'];
  }
}

function controllerInputProblem(route: Extract<UiControllerRoute, { kind: 'input' | 'preference' }>, component: UiComponent): string | undefined {
  if (Object.keys(component.propertyControls ?? {}).some(property => inputValueProperties.has(property))) return '目标的当前值已有直接属性关联；请先恢复当前值的默认控制。';
  if (component.parameterId && (route.kind !== 'input' || component.parameterId !== route.parameterId)) return '目标已有直接变量绑定；请先解除它，或选择绑定相同变量的联动。';
  if (component.preference && (route.kind !== 'preference' || component.preference !== route.preference || component.preferenceCharacterId !== route.characterId)) {
    return '目标已有直接玩家设置绑定；请先解除它，或选择绑定相同设置的联动。';
  }
}

function directBindingProblem(variables: ReadonlyMap<string, Variable>, route: UiControllerRoute, target: UiComponent): string | undefined {
  switch (route.kind) {
    case 'pageInput':
      if (target.propertyControls?.[displayRuntimeProperty(target, route.property)] || route.property === 'text' && target.binding || route.property === 'visible' && target.visibleWhen || route.property === 'asset' && target.assetParameterId) return `目标的${displayNames[route.property]}已有直接绑定或条件；请先解除它。`;
      break;
    case 'pageOutput':
      if (target.parameterId || target.preference || Object.keys(target.propertyControls ?? {}).some(property => inputValueProperties.has(property))) return '目标已有其他值来源，请改用独立输入组件。';
      break;
    case 'text':
      if (target.propertyControls?.text || target.binding && target.binding !== route.binding) return '目标的文字已有直接绑定；请先解除该绑定。';
      break;
    case 'action':
      if (target.recordAction) return '目标已有本行操作，不能同时挂接普通按钮操作。';
      if (target.action === 'blueprint' && target.blueprintId && (route.action !== 'blueprint' || target.blueprintId !== route.blueprintId)
        || target.action === 'setPlayerPreference' && target.preference && (route.action !== 'setPlayerPreference' || target.preference !== route.preference || target.preferenceValue !== route.preferenceValue || target.preferenceCharacterId !== route.characterId)) {
        return '目标已有不同的带参数点击操作；请先解除该操作，或选择同样的设置。';
      }
      break;
    case 'display':
      if (target.propertyControls?.[displayRuntimeProperty(target, route.property)] || route.property === 'text' && target.binding || route.property === 'visible' && target.visibleWhen || route.property === 'asset' && target.assetParameterId) return `目标的${displayNames[route.property]}已有直接绑定或条件；请先解除它。`;
      if (route.property === 'value') {
        const initial = variables.get(route.parameterId)?.initial;
        if (typeof initial !== 'number' || !Number.isFinite(initial) || initial < 0 || initial > 1) return '进度条只接受 0 到 1 之间的初始值；请选择范围合适的变量。';
      }
      break;
    case 'view':
      if (target.kind !== route.view && target.propertyControls && Object.keys(target.propertyControls).some(property => !Object.hasOwn(uiLayoutPropertyFields, property) && !['x', 'y', 'width', 'height', 'layer', 'visible', 'active', 'opacity'].includes(property))) return '作为系统区域的面板不能保留其专有属性关联，请先解除这些关联。';
      if (target.action || target.recordAction || target.blueprintId || target.events?.beforeClick || target.events?.onClick || target.scriptBehaviors?.some(behavior => behavior.event === 'click')) return '该面板已有按钮行为；请先移除点击行为，或选择其他面板。';
      break;
    case 'input': case 'preference': return controllerInputProblem(route, target);
  }
}

function projectRoute(project: Project, variables: ReadonlyMap<string, Variable>, route: UiControllerRoute, target: UiComponent): UiComponent {
  switch (route.kind) {
    case 'pageInput': {
      const field = controllerPageContract(project, route.pageId)!.inputs.find(item => item.id === route.parameterId)!;
      const initial = uiPageParameterDefault(field);
      return typeof initial === 'object' ? target : withUiControllerPageInput(target, displayRuntimeProperty(target, route.property), { pageId: route.pageId, parameterId: field.id, type: field.dataType, initial });
    }
    case 'pageOutput': {
      const field = controllerPageContract(project, route.pageId)!.outputs.find(item => item.id === route.parameterId)!;
      const initial = uiPageParameterDefault(field);
      return uiControllerPageOutputType(field.dataType) && typeof initial !== 'object' ? withUiControllerPageOutput(target, { pageId: route.pageId, parameterId: field.id, type: field.dataType, name: field.name, initial }) : target;
    }
    case 'text': return { ...target, binding: route.binding, ...(route.binding === 'confirmation' ? { nativeSlot: confirmationSlot.confirmation } : {}) };
    case 'action': {
      const next = { ...target, action: route.action };
      if (target.page === 'messageBox' && (route.action === 'confirmYes' || route.action === 'confirmNo')) next.nativeSlot = confirmationSlot[route.action];
      if (route.action === 'blueprint') next.blueprintId = route.blueprintId;
      else delete next.blueprintId;
      if (route.action === 'setPlayerPreference') {
        next.preference = route.preference;
        next.preferenceValue = route.preferenceValue;
        if (route.characterId) next.preferenceCharacterId = route.characterId;
        else delete next.preferenceCharacterId;
      } else {
        delete next.preference;
        delete next.preferenceValue;
        delete next.preferenceCharacterId;
      }
      return next;
    }
    case 'view': return target.kind === route.view ? target : { ...target, kind: route.view };
    case 'display': return route.property === 'asset' ? { ...target, assetParameterId: route.parameterId }
      : { ...target, propertyControls: { ...target.propertyControls, [route.property]: { mode: 'follow', parameterId: route.parameterId } } };
    case 'input': case 'preference': {
      const next: UiComponent = route.kind === 'input' ? { ...target, parameterId: route.parameterId, preference: undefined, preferenceCharacterId: undefined, preferenceValue: undefined, nativeSlot: undefined }
        : { ...target, parameterId: undefined, preference: route.preference, preferenceCharacterId: route.characterId, preferenceValue: undefined,
          nativeSlot: target.page === 'preferences' && target.kind === 'preference' ? preferenceSliderSlot(route.preference) : undefined };
      if (next.controlRange) {
        const type = route.kind === 'input' ? variables.get(route.parameterId)?.type : playerPreferences[route.preference].type;
        const limit = route.kind === 'preference' ? playerPreferences[route.preference].limit : undefined;
        if (type !== 'number' || limit && (next.controlRange.min < limit.min || limit.max !== undefined && next.controlRange.max > limit.max)) delete next.controlRange;
      }
      if (route.kind === 'preference' && next.kind === 'preferenceChoice' && next.selector && !next.selector.options.every(option => validPlayerPreference(route.preference, option.value))) {
        next.selector = { ...next.selector, options: playerPreferenceOptions(route.preference, project) };
      }
      return next;
    }
    case 'stage': return target;
    case 'stageDisplay': return withUiStageDisplayActive(target);
  }
}

type RouteLocation = { routeIndex: number; behavior?: undefined } | { routeIndex?: undefined; behavior: UiBehaviorRouteLocation };
type Candidate = RouteLocation & { owner: UiComponent; route: UiControllerRoute; target: UiComponent };

function duplicateComponentIds(components: readonly UiComponent[]): Set<string> {
  const duplicates = new Set<string>(), seen = new Set<string>();
  for (const component of components) {
    if (seen.has(component.id)) duplicates.add(component.id);
    seen.add(component.id);
  }
  return duplicates;
}

export function uiControllerStageAssignment(components: readonly UiComponent[], viewport?: { width: number; height: number }): { owner: UiComponent; targetId: string } | undefined {
  if (!components.some(component => component.page === 'say' && component.controller?.routes.some(route => route.kind === 'stage'))) return;
  const byId = pageComponentsById(components), duplicates = duplicateComponentIds(components);
  const states = resolveUiComponentStates(components);
  let assignment: { owner: UiComponent; targetId: string } | undefined;
  for (const owner of components) {
    if (!isStageObject(owner) || owner.controller?.version !== 1 || owner.controller.enabled === false || !states.get(owner.id)?.active || duplicates.has(owner.id)) continue;
    const ownerChain = lineage(owner, byId);
    if (!ownerChain || ownerChain.some(component => component.repeat)) continue;
    for (const route of owner.controller.routes) {
      if ((route.kind !== 'stage' && route.kind !== 'stageDisplay') || route.targetId === owner.id || duplicates.has(route.targetId)) continue;
      const target = byId.get(route.targetId), targetChain = target && lineage(target, byId);
      if (!target || target.page !== owner.page || !states.get(target.id)?.active || !targetChain || targetChain.some(component => component.repeat)) continue;
      if (route.kind === 'stageDisplay') {
        if (!stageDisplayTargetProblem(target, targetChain)) return;
        continue;
      }
      if (stageTargetRouteProblem(target, targetChain)) continue;
      if (assignment) return;
      assignment = { owner, targetId: route.targetId };
    }
  }
  if (assignment && stageGeometryValid(components, assignment.targetId, viewport)) return assignment;
}

function stageGeometryValid(components: readonly UiComponent[], targetId: string, viewport?: { width: number; height: number }) {
  if (viewport && (!Number.isFinite(viewport.width) || !Number.isFinite(viewport.height) || viewport.width <= 0 || viewport.height <= 0)) return;
  const geometry = resolveUiLayout(components, viewport).get(targetId);
  if (!geometry || Math.abs(geometry.matrix[1]) > 1e-8 || Math.abs(geometry.matrix[2]) > 1e-8) return;
  const { x, y, width, height } = geometry.bounds;
  return [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0;
}

function inactiveInput(component: UiComponent): boolean {
  return !!component.objectId && inputKinds.has(component.kind) && !component.parameterId && !component.preference && !uiControllerPageOutput(component);
}

function inactiveInputPanel(component: UiComponent): UiComponent {
  const next: UiComponent = { ...component, kind: 'panel', text: '', nativeSlot: undefined, style: { background: '#00000000' } };
  delete next.controlRange;
  delete next.selector;
  delete next.slider;
  delete next.input;
  delete next.readOnly;
  if (next.propertyControls) {
    const kept = Object.entries(next.propertyControls).filter(([property]) => !Object.hasOwn(uiProperties, property) || uiProperties[property as UiProperty].kinds?.includes('panel') !== false);
    if (kept.length) next.propertyControls = Object.fromEntries(kept);
    else delete next.propertyControls;
  }
  return next;
}

export function createUiControllerPlaybackResolver(project: Project) {
  const variables = new Map(project.variables.map(variable => [variable.id, variable]));
  return (component: UiComponent, active: (id: string) => boolean): UiComponent => {
    const guards = uiControllerRouteGuards(component);
    if (!guards.length) return component;
    const enabled = guards.map(guard => active(guard.ownerId) && active(guard.route.targetId));
    if (enabled.every(Boolean)) return component;
    const base = uiControllerRouteBase(component);
    let result = base;
    for (const [index, guard] of guards.entries()) if (enabled[index]) {
      result = guard.displaced ? { ...result, binding: undefined } : projectRoute(project, variables, guard.route, result);
    }
    return inactiveInput(result) ? inactiveInputPanel(result) : result;
  };
}

export function resolveUiControllerPage(project: Project, components: readonly UiComponent[], pageId = components[0] && controllerPageId(project, components[0].page, components), options: UiControllerResolveOptions = {}): UiControllerPage {
  components = projectManagedVoiceSliders(project, components);
  const mountedRoutes = hasUiBehaviorRoutes(project, components);
  const owners = components.filter(component => !areUiRoutesProjected(component) && (component.controller || mountedRoutes && component.scriptBehaviors?.some(behavior => behavior.definition)));
  if (!owners.length && !components.some(component => component.stageDisplay || inactiveInput(component))) return { components: [...components], problems: [] };
  const hasDefinedBehaviors = mountedRoutes || components.some(component => component.scriptBehaviors?.some(behavior => behavior.definition));
  const byId = pageComponentsById(components), variables = new Map(project.variables.map(variable => [variable.id, variable]));
  const duplicateIds = duplicateComponentIds(components);
  const states = options.deferActive ? undefined : resolveUiComponentStates(components, { active: options.active });
  const problems: UiControllerProblem[] = [], candidates: Candidate[] = [];
  const add = (owner: UiComponent, message: string, location?: RouteLocation) => problems.push({ ownerId: owner.id,
    ...(location?.behavior ? { behavior: location.behavior } : location?.routeIndex !== undefined ? { routeIndex: location.routeIndex } : {}), message });
  const graphs = mountedRoutes
    ? new Map(projectGraphs(project).map(graph => [graph.id, graph])) : new Map<string, BlueprintGraph>();
  const claims = new Map<string, Candidate[]>();
  const inputPeers = new Map<string, UiComponent[]>();
  const nativeHosts = new Map<UiComponent['kind'], UiComponent[]>(), repeated = new Map<NonNullable<UiComponent['repeat']>['source'], UiComponent>(), repeatAreas = new Map<string, UiComponent>();
  for (const component of components) {
    if (component.stageDisplay) {
      const problem = stageDisplayTargetProblem(component, lineage(component, byId), project, pageId);
      if (problem) add(component, problem);
      else if (component.stageDisplay.source === 'story') {
        const candidate: Candidate = { owner: component, target: component, route: { kind: 'stageDisplay', targetId: component.id }, routeIndex: 0 };
        candidates.push(candidate);
        const group = claims.get('role:stage') ?? [];
        group.push(candidate);
        claims.set('role:stage', group);
      }
    }
    if (component.objectId && !inactiveInput(component) && uiObjectComponentHasInput(component)) {
      const peers = inputPeers.get(component.objectId) ?? [];
      peers.push(component);
      inputPeers.set(component.objectId, peers);
    }
    if (component.repeat) {
      repeated.set(component.repeat.source, component);
      if (component.parentId) repeatAreas.set(component.parentId, component);
    }
    if (uiComponentCatalog[component.kind].requiredPage) {
      const hosts = nativeHosts.get(component.kind) ?? [];
      hosts.push(component);
      nativeHosts.set(component.kind, hosts);
    }
  }
  for (const owner of owners) {
    const chain = lineage(owner, byId);
    const invalidChain = !chain || chain.some(item => item.repeat);
    const routes: ({ route: UiControllerRoute } & RouteLocation)[] = [];
    if (owner.controller) {
      const ownerProblem = uiControllerOwnerProblem(owner) ?? (duplicateIds.has(owner.id) ? '页面控制器的对象编号重复，请先修复对象编号。'
        : owner.controller.version !== 1 ? '该页面控制器的版本不受支持。'
          : invalidChain ? '页面控制器不能放在按数据重复的范围内或无效的对象层级中。' : undefined);
      if (ownerProblem) add(owner, ownerProblem);
      else owner.controller.routes.forEach((route, routeIndex) => routes.push({ route, routeIndex }));
    }
    const mounted = collectUiBehaviorRoutes(graphs, owner, byId);
    const disabledBehaviors = new Set(owner.scriptBehaviors?.filter(behavior => behavior.enabled === false).map(behavior => behavior.id));
    for (const { message, ...behavior } of mounted.problems) add(owner, message, { behavior });
    for (const { route, ...behavior } of mounted.routes) {
      const ownerProblem = duplicateIds.has(owner.id) ? '挂载组件的对象编号重复，请先修复对象编号。'
        : invalidChain ? '声明式联动不能挂在按数据重复的范围内或无效的对象层级中。' : undefined;
      if (ownerProblem) add(owner, ownerProblem, { behavior });
      else routes.push({ route, behavior });
    }
    for (const { route, ...location } of routes) {
      const target = byId.get(route.targetId);
      if (!target || target.page !== owner.page) { add(owner, '联动目标不存在或不在当前页面。请选择当前页面中的目标。', location); continue; }
      if (duplicateIds.has(target.id)) { add(owner, '联动目标编号重复。请先修复重复的对象或组件编号。', location); continue; }
      if (target.id === owner.id && !location.behavior) { add(owner, '页面控制器不能将自身所在的空对象作为目标；请选择同页组件或符合条件的其他对象。', location); continue; }
      const problem = targetProblem(project, route, target, byId, variables, pageId) ?? directBindingProblem(variables, route, target);
      if (problem) { add(owner, problem, location); continue; }
      if (route.kind === 'view') {
        const existing = nativeHosts.get(route.view)?.find(component => component !== target && component.page === target.page);
        const source = viewLists[route.view], repeat = source && repeated.get(source);
        if (existing) { add(owner, `当前页面已有“${componentName(existing)}”作为该系统区域。请选择它作为联动目标，或先移除原区域。`, location); continue; }
        if (repeat && repeat.page === target.page) { add(owner, `当前页面已有“${componentName(repeat)}”按相同数据重复。请先取消其重复，避免出现两个列表。`, location); continue; }
        const area = repeatAreas.get(target.id);
        if (area) { add(owner, `目标面板是重复行“${componentName(area)}”的容器，不能同时改为系统区域；请另建面板或移出重复行。`, location); continue; }
      }
      if (route.kind === 'preference' && target.kind === 'preference') {
        const existing = components.find(component => component !== target && component.page === target.page && (target.page === 'preferences' ? replacesPreferenceSlider(component, route.preference, project)
          : route.preference === 'characterVolume' && replacesVoiceSlider(component, route.characterId, project)));
        if (existing) { add(owner, `当前页面已有“${componentName(existing)}”接管该玩家设置。请选择它作为目标，或先解除原绑定。`, location); continue; }
      }
      if (location.behavior ? disabledBehaviors.has(location.behavior.behaviorId) : owner.controller?.enabled === false) continue;
      const candidate: Candidate = { owner, route, target, ...location };
      const keys = claimsFor(route);
      if (target.objectId && (route.kind === 'input' || route.kind === 'preference' || route.kind === 'pageOutput' || route.kind === 'view' && uiObjectComponentHasInput({ ...target, kind: route.view }))) {
        const existing = inputPeers.get(target.objectId)?.find(component => component.id !== target.id);
        if (existing) { add(owner, `目标所属对象已有接收输入的组件“${componentName(existing)}”；请改用其他对象。`, location); continue; }
        keys.push('input-object:' + target.objectId);
      }
      if (route.kind === 'preference' && target.kind === 'preference') keys.push('role:' + uiControllerRouteKey(route));
      candidates.push(candidate);
      for (const key of keys) {
        const claiming = claims.get(key) ?? [];
        claiming.push(candidate);
        claims.set(key, claiming);
      }
    }
  }

  const conflicted = new Set<Candidate>();
  for (const [key, group] of claims) if (group.length > 1) for (const candidate of group) if (!conflicted.has(candidate)) {
    conflicted.add(candidate);
    add(candidate.owner, key === 'role:stage' && group.some(item => item.route.kind === 'stageDisplay')
      ? '当前页面只支持一个演出显示，不能同时使用旧演出区域或另一个演出显示组件。请只保留一个目标。'
      : key.startsWith('role:') ? '当前页面有多条联动请求同一系统角色，请只保留一个目标。'
      : key.startsWith('input-object:') ? '多条联动使同一对象接收多份输入。请保留一个输入组件，或移至不同对象。'
        : '多条控制器联动指向同一个目标属性。请只保留一条。', candidate);
  }

  const patches = new Map<string, UiComponent>(), actionTargets = new Set<string>(), behaviorRoutes: UiResolvedBehaviorRoute[] = [];
  const activeText = new Map<NonNullable<UiComponent['binding']>, UiControllerRouteGuard>();
  const guards = new Map<string, UiControllerRouteGuard[]>();
  const guardTarget = (id: string, guard: UiControllerRouteGuard) => {
    if (!options.deferActive) return;
    const group = guards.get(id);
    if (group) group.push(guard); else guards.set(id, [guard]);
  };
  let stageObjectId: string | undefined, stageOwner: UiComponent | undefined;
  for (const candidate of candidates) {
    if (conflicted.has(candidate)) continue;
    const { route, target, owner } = candidate;
    if (states && (!states.get(owner.id)?.active || !states.get(target.id)?.active)) continue;
    const guard: UiControllerRouteGuard = { ownerId: owner.id, route, ...(candidate.behavior ? { behaviorId: candidate.behavior.behaviorId } : {}) };
    if (route.kind === 'stage') {
      if (stageGeometryValid(components, target.id, { width: project.width, height: project.height })) {
        stageObjectId = target.id; stageOwner = owner;
        guardTarget(target.id, guard);
        if (candidate.behavior) behaviorRoutes.push({ route, owner, behavior: candidate.behavior });
      }
      else add(owner, '无法计算演出区域的有效尺寸；请检查目标及其父级布局。', candidate);
      continue;
    }
    if (candidate.behavior) behaviorRoutes.push({ route, owner, behavior: candidate.behavior });
    guardTarget(target.id, guard);
    patches.set(target.id, projectRoute(project, variables, route, patches.get(target.id) ?? target));
    if (route.kind === 'action') actionTargets.add(target.id);
    if (route.kind === 'text' && nativeText.has(route.binding)) activeText.set(route.binding, guard);
  }
  const projected = components.map(original => {
    const result = patches.get(original.id) ?? original;
    const component = mountedRoutes && (original.controller || original.scriptBehaviors?.some(behavior => behavior.definition && graphs.get(behavior.graphId)?.componentDefinition?.routes))
      ? withUiRoutesProjected(result) : result;
    const displacement = component.binding && activeText.get(component.binding);
    const displaced = displacement && displacement.route.targetId !== component.id;
    if (displaced) guardTarget(component.id, { ...displacement, displaced: true });
    const playback = displaced ? { ...component, binding: undefined } : inactiveInput(component) ? inactiveInputPanel(component) : component;
    const typed = hasDefinedBehaviors ? withUiBehaviorAuthoredTargetKind(playback, original) : playback;
    const targetGuards = guards.get(component.id);
    return targetGuards ? withRouteGuards(typed, original, targetGuards) : typed;
  });
  return { components: projected, problems, ...(stageObjectId ? { stageObjectId, stageOwner } : {}), ...(actionTargets.size ? { actionTargets } : {}), ...(behaviorRoutes.length ? { behaviorRoutes } : {}) };
}
import { projectManagedVoiceSliders } from './ui-managed-list';
