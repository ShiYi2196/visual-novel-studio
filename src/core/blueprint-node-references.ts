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
import { by, define, json, list, maybe, none, object, pageAddress, pageValue, stageObjectAddress, use, visitShape, writes, type ReferenceShape } from './reference-shapes';
import { defaultConfirmationPageId } from './ui-confirmation-schema';
import { builtinUiPageId } from './ui-page-catalog';

const component = use('component'), graph = use('graph'), nodeIdentity = define('graphNode');
/** `''` means every scheme and `'base'` the base interface; neither is a scheme. */
const scheme = maybe('uiScheme');
/** What a pin of each data type holds. Other types hold plain values. */
const typedValue: Readonly<Record<string, ReferenceShape>> = { asset: use('asset'), scene: use('scene'), character: use('character'), component, ui: pageValue, stageObject: stageObjectAddress };
const confirmationPageValue: ReferenceShape = { t: 'custom', shape: pageAddress, manual: true, visit(value, path, walk, replace) {
  if (typeof value !== 'string' || !value || !value.startsWith('ui:') && builtinUiPageId(value) && !walk.context.defines?.('customPage', value)) return;
  visitShape(pageAddress, value, path, walk, replace);
} };
export const pageInputValueShape = (dataType: string | undefined): ReferenceShape | undefined => dataType === 'ui' ? confirmationPageValue : dataType && Object.hasOwn(typedValue, dataType) ? typedValue[dataType] : undefined;
export const pinShape = by('dataType', Object.fromEntries(Object.entries(typedValue).map(([type, shape]) => [type, object({ defaultValue: shape })])));

const pageSettings = { pageId: pageValue, interfacePageId: pageValue };
const controlEvent = { componentId: component };
const call = { graphId: graph };
const actorMotion = json(object({ id: use('actorMotion') }));
const fixed: Readonly<Record<string, Readonly<Record<string, ReferenceShape>>>> = {
  eventClick: controlEvent, eventButton: controlEvent, eventValueChanged: controlEvent, eventTextCommitted: controlEvent, eventImage: controlEvent, eventVideo: controlEvent, eventSpine: controlEvent,
  eventKey: pageSettings, eventTimer: pageSettings, eventPage: pageSettings, preventPageClose: pageSettings, showUiPage: pageSettings, closeUiPage: pageSettings,
  confirmMessage: { pageId: pageAddress },
  getStageObject: { stageObjectId: stageObjectAddress },
  getComponentState: { stateId: none('组件定义中的私有状态名称') }, setComponentState: { stateId: none('组件定义中的私有状态名称') },
  getComponentVariable: { fieldId: use('graphInput') }, setComponentVariable: { fieldId: use('graphInput') },
  eventComponentMessage: pageSettings,
  uiComponentRoute: pageSettings,
  getPageInput: { ...pageSettings, parameterId: use('pageInput') },
  getPageOutput: { ...pageSettings, parameterId: use('pageOutput') }, setPageOutput: { ...pageSettings, parameterId: use('pageOutput') },
  // State kept per page names the page it belongs to.
  throttle: pageSettings, doOnce: pageSettings, gate: pageSettings,
  startTask: { ...pageSettings, ...call }, debounce: { ...pageSettings, ...call }, waitTask: call, callFunction: call, callMacro: call,
  getInput: { inputId: use('graphInput') }, setOutput: { outputId: use('graphOutput') },
  effect: { effectId: use('effect') },
  playUiAnimation: { animationId: use('uiAnimation') }, stopUiAnimationPlayback: { animationId: use('uiAnimation') },
  // A fixed character's expression and position may be stored by identity or by name.
  showCharacter: { expressionId: maybe('expression'), presetId: maybe('displayPreset'), actorMotion, actorExitMotion: actorMotion },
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
      const confirmationPageId = type === 'confirmMessage' && isRecord(properties) ? String(properties.pageId || defaultConfirmationPageId) : undefined;
      const contractType = (id: string) => confirmationPageId === undefined ? undefined
        : id === 'message' ? 'string'
          : id.startsWith('arg_') ? walk.context.pageInputType?.(confirmationPageId, id.slice(4))
            : id.startsWith('out_') ? walk.context.pageOutputType?.(confirmationPageId, id.slice(4)) : undefined;
      const settings = new Map<string, ReferenceShape>();
      pins.forEach((pin, index) => {
        if (!isRecord(pin) || typeof pin.id !== 'string') return;
        const declared = contractType(pin.id), dataType = String(pin.dataType);
        const shape = declared !== undefined || confirmationPageId !== undefined && /^(arg_|out_)/.test(pin.id) ? pageInputValueShape(declared ?? dataType)
          : Object.hasOwn(typedValue, dataType) ? typedValue[dataType] : undefined;
        if (!shape) return;
        settings.set(pin.id, shape);
        visitShape(shape, pin.defaultValue, [...path, 'pins', index, 'defaultValue'], walk, next => { pin.defaultValue = next; });
      });
      if (!isRecord(properties)) return;
      // A fixed meaning wins over what the pin's type alone would say.
      settings.set('uiInstanceId', scheme);
      for (const [key, shape] of Object.entries(fixed[type] ?? {})) settings.set(key, shape);
      if (variableNodes.has(type)) { settings.set('variableId', variable(type, properties.scope)); settings.set('pageId', pageValue); }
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
      for (const [key, shape] of settings) {
        if (Object.hasOwn(properties, key)) visitShape(shape, properties[key], [...path, 'properties', key], walk, next => { properties[key] = next; });
      }
    },
  };
}
