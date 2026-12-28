/**
 * Blueprint nodes keep their settings as plain values keyed by name, so the
 * project schema cannot say which of them are identities. This table does.
 *
 * Two rules cover most nodes. A value typed by a pin (an asset, a character, a
 * scene, a control or a page) is stored under the pin's name, both as the pin's
 * default and in `properties`. The remaining settings are fixed per node type.
 *
 * Not described, and reported as unknown by `undescribedIdentities`:
 * `sceneAction.command` (names in command text), `event.uiParameterBinding`
 * (a checksum of the graph that owns it) and the `*Recovery` snapshots.
 */
import { by, define, json, list, maybe, none, object, ownedIdentity, pageAddress, pageValue, record, stageObjectAddress, storyTargetAddress, uiAnimationPresetAddress, use, visitShape, writes, type ReferenceShape } from './reference-shapes';
import { defaultConfirmationPageId } from './ui-confirmation-schema';
import { builtinUiPageId } from './ui-page-catalog';
import { graphOwners, interactionNodeContract, interactionPinShape, interactionValueShape, pageOwners } from './ui-interaction-references';
import { storyEntryTransitionShape, storyDirectoryAddress } from './new-game-references';

const component = use('component'), graph = use('graph'), nodeIdentity = define('graphNode');
/** `''` means every scheme and `'base'` the base interface; neither is a scheme. */
const scheme = maybe('uiScheme');
/** What a pin of each data type holds. Other types hold plain values. */
const typedValue: Readonly<Record<string, ReferenceShape>> = { asset: use('asset'), scene: use('scene'), character: use('character'), story: storyTargetAddress, component, ui: pageValue, stageObject: stageObjectAddress };
const confirmationPageValue: ReferenceShape = { t: 'custom', shape: pageAddress, manual: true, visit(value, path, walk, replace) {
  if (typeof value !== 'string' || !value || !value.startsWith('ui:') && builtinUiPageId(value) && !walk.context.defines?.('customPage', value)) return;
  visitShape(pageAddress, value, path, walk, replace);
} };
export const graphInputValueShape = (dataType: string | undefined): ReferenceShape | undefined => dataType && Object.hasOwn(typedValue, dataType) ? typedValue[dataType] : undefined;
export const pageInputValueShape = (dataType: string | undefined): ReferenceShape | undefined => dataType === 'ui' ? confirmationPageValue : graphInputValueShape(dataType);
export const pinShape = by('dataType', Object.fromEntries(Object.entries(typedValue).map(([type, shape]) => [type, object({ defaultValue: shape })])));

const pageSettings = { pageId: pageValue, interfacePageId: pageValue };
const controlEvent = { componentId: component };
const call = { graphId: graph };
const table = { tableId: use('dataTable'), mode: none('数据表行选择方式'), columnType: none('数据表列类型') };
const tableMember = none('数据表内部的行或列标识');
const tableField = { ...table, rowId: tableMember, columnId: tableMember };
const actorMotion = json(object({ id: use('actorMotion') }));
const fixed: Readonly<Record<string, Readonly<Record<string, ReferenceShape>>>> = {
  getGameData: { field: none('引擎只读数据字段，不是工程参数或资源标识') },
  tableRows: table, tableRow: { ...table, rowId: tableMember }, tableField, setTableField: { ...tableField, targetTableId: use('dataTable') },
  purchaseItem: { ...table, rowId: tableMember, priceId: tableMember, quantityId: tableMember, variableId: writes('variable') },
  eventClick: controlEvent, eventButton: controlEvent, eventValueChanged: controlEvent, eventTextCommitted: controlEvent, eventImage: controlEvent, eventVideo: controlEvent, eventSpine: controlEvent,
  eventKey: pageSettings, eventTimer: pageSettings, eventPage: pageSettings, preventPageClose: pageSettings, showUiPage: pageSettings, closeUiPage: pageSettings,
  confirmMessage: { pageId: pageAddress },
  playStory: { nodeId: use('node'), sceneId: storyDirectoryAddress('scene'), chapterId: storyDirectoryAddress('chapter'), targetKind: none('剧情目标类型'), dialoguePageId: pageAddress, entryTransition: json(storyEntryTransitionShape) },
  startGame: { graphId: graph, nodeId: use('node'), sceneId: storyDirectoryAddress('scene'), chapterId: storyDirectoryAddress('chapter'), targetKind: none('剧情目标类型'), resetParameters: none('新游戏参数重置选项'), entryTransition: json(storyEntryTransitionShape) },
  openDataDialog: { pageId: pageAddress }, finishDataDialog: { pageId: pageAddress, actionId: ownedIdentity('uiDialogAction', pageOwners) }, runClickPlan: { planId: use('uiClickPlan') },
  getStageObject: { stageObjectId: stageObjectAddress },
  getUiObject: { pageId: pageAddress, objectId: component },
  getUiObjectComponent: { pageId: pageAddress, memberId: component, memberKind: none('直接挂载组件的种类') },
  getComponentState: { stateId: none('组件定义中的私有状态名称') }, setComponentState: { stateId: none('组件定义中的私有状态名称') },
  getComponentVariable: { fieldId: ownedIdentity('graphInput', graphOwners) }, setComponentVariable: { fieldId: ownedIdentity('graphInput', graphOwners) },
  eventComponentMessage: pageSettings,
  uiComponentRoute: pageSettings,
  getPageInput: { ...pageSettings, parameterId: use('pageInput') },
  getPageOutput: { ...pageSettings, parameterId: use('pageOutput') }, setPageOutput: { ...pageSettings, parameterId: use('pageOutput') },
  // State kept per page names the page it belongs to.
  throttle: pageSettings, doOnce: pageSettings, gate: pageSettings,
  startTask: { ...pageSettings, ...call }, debounce: { ...pageSettings, ...call }, waitTask: call, callFunction: call, callMacro: call,
  getInput: { inputId: ownedIdentity('graphInput', graphOwners) }, setOutput: { outputId: ownedIdentity('graphOutput', graphOwners, 'use', true) },
  effect: { effectId: use('effect') },
  playUiAnimation: { animationId: use('uiAnimation') }, stopUiAnimationPlayback: { animationId: use('uiAnimation') },
  playUiAnimationPreset: { presetId: uiAnimationPresetAddress, componentId: component },
  // A fixed character's expression and position may be stored by identity or by name.
  showCharacter: { expressionId: maybe('expression'), presetId: maybe('displayPreset'), framingId: maybe('framingPreset'), actorMotion, actorExitMotion: actorMotion },
  hideCharacter: { actorMotion },
};
/** `scope` says whose variable a node reads or sets: the call's own, the page's, or the work's. */
const variableNodes = new Set(['getVariable', 'setVariable', 'branch']);
const variable = (type: string, scope: unknown): ReferenceShape =>
  type === 'branch' ? use('variable') : scope === 'call' ? use('graphVariable') : scope === 'page' ? use('pageVariable') : type === 'setVariable' ? writes('variable') : use('variable');

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

export function blueprintNodeShape(shapes: { action: ReferenceShape; controllerRoute?: ReferenceShape }): ReferenceShape {
  const saved = json(shapes.action);
  const controllerRoute = shapes.controllerRoute ? json(shapes.controllerRoute) : undefined;
  return {
    t: 'custom', shape: object({ id: nodeIdentity, pins: list(pinShape) }), manual: true,
    visit(node, path, walk) {
      if (!isRecord(node)) return;
      visitShape(nodeIdentity, node.id, [...path, 'id'], walk, next => { node.id = next; });
      const properties = node.properties, type = String(node.type), pins = Array.isArray(node.pins) ? node.pins : [];
      const target = interactionNodeContract(node, walk.context.interactionScope?.pages?.[0]), pinAddress = target && interactionPinShape(target);
      const port = (id: string) => {
        if (!target || !id.startsWith('arg_') && !id.startsWith('out_')) return;
        const direction = id.startsWith('arg_') ? 'inputs' : 'outputs', key = id.slice(4);
        if (target.owner.kind === 'uiClickPlan') {
          const declared = walk.context.clickPlanPort?.(target.owner.id, direction, key);
          return declared && { ...declared, variableWrite: direction === 'inputs' && !!walk.context.interactionVariableWrite?.('planInput', target.owner.id, key) };
        }
        if (target.owner.kind === 'graph') {
          const type = walk.context.graphInputType?.(target.owner.id, key);
          return type ? { type, itemType: undefined, variableWrite: false } : undefined;
        }
        const type = (direction === 'inputs' ? walk.context.pageInputType : walk.context.pageOutputType)?.(target.owner.id, key);
        return type ? { type, itemType: undefined, variableWrite: false } : undefined;
      };
      const confirmationPageId = type === 'confirmMessage' && isRecord(properties) ? String(properties.pageId || defaultConfirmationPageId) : undefined;
      const contractType = (id: string) => confirmationPageId === undefined ? undefined
        : id === 'message' ? 'string'
          : id.startsWith('arg_') ? walk.context.pageInputType?.(confirmationPageId, id.slice(4))
            : id.startsWith('out_') ? walk.context.pageOutputType?.(confirmationPageId, id.slice(4)) : undefined;
      const settings = new Map<string, ReferenceShape>();
      pins.forEach((pin, index) => {
        if (!isRecord(pin) || typeof pin.id !== 'string') return;
        const pinId = pin.id, declared = contractType(pinId), parameter = port(pinId), dataType = String(pin.dataType);
        const shape = target && /^(arg_|out_)/.test(pinId) ? interactionValueShape(parameter?.type ?? dataType, parameter?.itemType, parameter?.variableWrite)
          : declared !== undefined || confirmationPageId !== undefined && /^(arg_|out_)/.test(pinId) ? pageInputValueShape(declared ?? dataType)
          : Object.hasOwn(typedValue, dataType) ? typedValue[dataType] : undefined;
        if (pinAddress) visitShape(pinAddress, pinId, [...path, 'pins', index, 'id'], walk, next => { pin.id = next; });
        if (!shape) return;
        settings.set(pinId, shape);
        visitShape(shape, pin.defaultValue, [...path, 'pins', index, 'defaultValue'], walk, next => { pin.defaultValue = next; });
      });
      if (!isRecord(properties)) return;
      // A fixed meaning wins over what the pin's type alone would say.
      settings.set('uiInstanceId', scheme);
      for (const [key, shape] of Object.entries(fixed[type] ?? {})) settings.set(key, shape);
      if (type === 'setTableField' && properties.columnType === 'tableRow') settings.set('value', tableMember);
      const pages = typeof properties.pageId === 'string' && properties.pageId ? [{ kind: 'page' as const, id: properties.pageId }] : pageOwners(walk.context);
      if (type === 'finishDataDialog' && target) settings.set('actionId', ownedIdentity('uiDialogAction', () => [target.owner]));
      if (type === 'getPageInput' || type === 'getPageOutput' || type === 'setPageOutput') {
        const declared = typeof properties.interfacePageId === 'string' && properties.interfacePageId ? [{ kind: 'page' as const, id: properties.interfacePageId }] : pages;
        settings.set('parameterId', ownedIdentity(type === 'getPageInput' ? 'pageInput' : 'pageOutput', () => declared, 'use', type === 'setPageOutput'));
      }
      if (variableNodes.has(type)) { settings.set('variableId', variable(type, properties.scope)); settings.set('pageId', pageValue); }
      if (variableNodes.has(type) && properties.scope === 'page' && type !== 'branch') settings.set('variableId', ownedIdentity('pageVariable', () => pages, 'use', type === 'setVariable'));
      if ((type === 'branch' || type === 'setVariable' && !['call', 'page'].includes(String(properties.scope))) && walk.context.isAssetParameter?.(String(properties.variableId))) settings.set('value', use('asset'));
      if (type === 'savedAction') settings.set('action', saved);
      if (type === 'uiComponentRoute' && controllerRoute) settings.set('route', controllerRoute);
      if (confirmationPageId !== undefined) {
        for (const key of Object.keys(properties)) if (key.startsWith('arg_')) {
          const dataType = contractType(key), shape = pageInputValueShape(dataType);
          if (shape) settings.set(key, shape);
          else if (dataType) settings.delete(key);
        }
      }
      if (target) for (const key of Object.keys(properties)) {
        const parameter = port(key);
        if (parameter) settings.set(key, interactionValueShape(parameter.type, parameter.itemType, parameter.variableWrite));
      }
      for (const [key, shape] of settings) {
        if (Object.hasOwn(properties, key)) visitShape(shape, properties[key], [...path, 'properties', key], walk, next => { properties[key] = next; });
      }
      if (pinAddress) visitShape(record(pinAddress), properties, [...path, 'properties'], walk);
    },
  };
}
