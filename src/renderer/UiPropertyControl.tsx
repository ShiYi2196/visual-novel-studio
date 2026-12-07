import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, Link2 } from 'lucide-react';
import { blueprintInputValue } from '../core/blueprint';
import type { GameDataKey, ParameterDefaults, Project, UiComponent, UiPropertyControl, UiTransformInput, VariableValue } from '../core/model';
import { gameDataEntry, gameDataGroups, gameDataStack } from '../core/game-data';
import { addParameter, parameterDisplayValue, parameterKindNames, parameterNameProblem, parameterSetDefaults, parameterSetFor, parameterSets, storyParametersId, type ParameterKind } from '../core/parameter-sets';
import { projectGraphs } from '../core/project-resources';
import { uiEventInActiveInstance } from '../core/ui-logic';
import { listUiParameterBindings } from '../core/ui-parameter-links';
import { uiProperties, uiPropertyApplies, uiPropertyDefault, type UiProperty } from '../core/ui-properties';
import { isUiControlValueProperty } from '../core/ui-control-properties';
import { uiControlBindingName } from '../core/ui-control-authoring';
import { readUiPropertyValueStack, setUiPropertyControl, uiPropertyControlCandidates, uiPropertyControlChange, uiPropertyControlFor, uiPropertyControlKey, uiPropertyControlModes, uiPropertyControlProblem, uiPropertyControlProblems, uiPropertyControlSourceName, uiPropertyGameDataOffers, uiPropertyValueStackType } from '../core/ui-property-control';
import { playerPreferenceKeys, preferenceInfo, type PlayerPreference } from '../core/preferences';
import type { UiTextFormat } from '../core/ui-text-format';
import { UiTextFormatFields } from './UiTextFormatFields';
import { uiPropertyControlDesignSnapshot, type UiPropertyControlSnapshot } from '../core/ui-property-control-snapshot';
import { uiRepeatSource } from '../core/ui-repeat';
import { setUiTransformInput } from '../core/ui-transform-binding';
import type { UiValueAtom, UiValueStack } from '../core/ui-value-stack-schema';
import { UiValueSourceUnavailableError } from '../core/ui-value-source';
import { assertUnlocked, templatePage } from '../core/ui-component-templates';
import { NumberInput } from './NumberInput';
import { SpineSpeedValueInput } from './SpineSpeedInput';
import { NumericEditContext } from './NumericEditContext';
import { bindingNames, componentName } from './UiNames';
import { UiPropertyGroup } from './UiPropertyGroup';
import { useUiInspectorGroupActive } from './UiInspectorContext';
import { ParameterBehaviorFields } from './ParameterBehaviorFields';
import { AssetReferenceInput } from './AssetReferenceInput';
import { UiLayoutTransformSource } from './UiLayoutTransformSource';
import { UiValueSourceEditor, uiValueSourceCommand, uiValueSourceOptions, uiValueStackSourceLabel } from './UiValueSourceEditor';
import { uiDesignColorPreviewKey } from './UiDesignColorPreview';
import type { Commit } from './editor';
import './ui-property-control.css';

type Mode = keyof typeof uiPropertyControlModes;
type GraphReference = { graphId: string; graphName: string; nodeId?: string; property: UiProperty; managed: boolean; reason?: string };
type FocusReturn = { returnFocus?: HTMLElement; returnFallback?: HTMLElement };
type DialogRequest = FocusReturn & { property?: string; label?: string; fieldId?: string };
type MenuRequest = DialogRequest & { label: string; x: number; y: number };
type NewParameter = { name: string; initial: VariableValue; setId: string; kind: ParameterKind; behavior: ParameterDefaults };
const gameDataChoice = 'gamedata:';
const preferenceChoice = 'preference:';
type DisplayOptions = Pick<UiPropertyControl, 'preference' | 'preferenceCharacterId' | 'format'>;
type ControlContext = {
  project: Project; component: UiComponent; pageId: string; disabled: boolean; properties: UiProperty[];
  stackProperties: UiProperty[];
  externallyDriven: ReadonlySet<UiProperty>;
  preview: UiPropertyControlSnapshot;
  references: () => GraphReference[];
  openMenu: (request: MenuRequest) => void; openDialog: (request: DialogRequest) => void;
  stackTarget?: DialogRequest;
  openStack: (request: DialogRequest) => void;
  closeStack: (restore?: boolean) => void;
  applyStack: (property: UiProperty, stack: UiValueStack | undefined) => boolean;
  applyTransform: (binding?: UiTransformInput) => boolean;
  apply: (property: string, mode: Mode, parameterId: string, create?: NewParameter, display?: DisplayOptions) => boolean;
  onOpenGraph?: (id: string, nodeId?: string) => void; onParameter?: (id: string) => void;
};
const Context = createContext<ControlContext | null>(null);
const isProperty = (property: string): property is UiProperty => Object.hasOwn(uiProperties, property);
const propertyName = (property: string) => isProperty(property) ? uiProperties[property].name : `未识别属性：${property}`;
const parameterKindFor = (property: UiProperty): ParameterKind | undefined => {
  const info = uiProperties[property];
  return info.resource ? ['image', 'audio', 'video'].includes(info.resource) ? info.resource as ParameterKind : undefined : info.type;
};
const modeDescription: Record<Mode, string> = {
  default: '使用这里填写的默认值；蓝图在运行时仍可以临时修改它。',
  follow: '始终显示所选参数的值，蓝图不会直接改写这一项；要改变它请修改来源参数。',
  sync: '参数变化会更新这里；玩家操作或蓝图修改这里时，也会把最新值写回参数。',
};
const modeDisplayLabel: Record<Mode, string> = {
  default: '默认设置',
  follow: '跟随参数',
  sync: '与参数互相更新',
};
function restoreFocus(element?: HTMLElement, fallback?: HTMLElement) {
  const target = [element, fallback].find(item => item?.isConnected && !item.matches(':disabled')
    && !item.closest('[hidden], [inert], fieldset:disabled') && item.getClientRects().length && getComputedStyle(item).visibility !== 'hidden');
  target?.focus({ preventScroll: true });
}
function restorePropertyFocus(request?: DialogRequest) {
  const host = request?.fieldId ? document.querySelector<HTMLElement>(`[data-ui-property-host="${CSS.escape(request.fieldId)}"]`) : request?.returnFallback;
  const fallback = host?.querySelector<HTMLElement>('button[data-ui-property-source-badge]:not(:disabled)') ?? host?.querySelector<HTMLElement>('.field-label, .ui-design-field-heading > label');
  restoreFocus(request?.returnFocus, fallback ?? request?.returnFallback);
}

function propertyFieldOrigin(event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>): Element | undefined {
  const target = event.target;
  // Resource browsers use React portals, and nested fields may have their own
  // menus. Only the field physically owning this value may handle the event.
  if (event.defaultPrevented || !(target instanceof Element) || !event.currentTarget.contains(target)
    || target.closest('[data-ui-property-stack]') || target.closest('.field, .ui-design-color-field') !== event.currentTarget) return;
  const action = target.closest('.field-help, a, summary, button:not(.ui-asset-thumbnail, .ui-property-source-badge, .shared-color-trigger), [role="button"]:not(.ui-asset-thumbnail, .ui-property-source-badge, .shared-color-trigger)');
  if (action && event.currentTarget.contains(action)) return;
  return target;
}

function designSource(project: Project, component: UiComponent, property: UiProperty): string | undefined {
  if (property === 'text' && component.binding) return `系统文字：${bindingNames[component.binding]}`;
  if (property === 'visible' && component.visibleWhen) return '原显示条件';
  if (property === 'enabled' && component.enabledWhen) return '原启用状态与启用条件';
  if (property === 'selected' && component.selectedWhen) return '原选中条件';
  if (isUiControlValueProperty(property)) return uiControlBindingName(project, component);
  if (['image', 'video'].includes(property) && component.assetParameterId) return `素材参数：${project.variables.find(item => item.id === component.assetParameterId)?.name ?? '参数已删除'}，参数为空时使用原素材`;
}

/** Indexed lazily: ordinary typing in an inspector never scans every blueprint. */
function graphReferences(project: Project, component: UiComponent, pageId: string): GraphReference[] {
  const bindings = listUiParameterBindings(project, component.id, pageId);
  const result: GraphReference[] = [];
  const append = (reference: GraphReference) => {
    if (!result.some(item => item.graphId === reference.graphId && item.property === reference.property)) result.push(reference);
  };
  for (const binding of bindings) append({ ...binding, property: uiPropertyControlKey(project, component, binding.property) });
  for (const graph of projectGraphs(project)) {
    if (graph.uiPageId && graph.uiPageId !== pageId || !uiEventInActiveInstance(project, { properties: { uiInstanceId: graph.uiInstanceId ?? '' } })) continue;
    const dynamicTargets = new Set(graph.links.filter(link => link.toPinId === 'componentId').map(link => link.toNodeId));
    for (const node of graph.nodes) {
      const property = node.properties.property;
      if (['animateUiProperty', 'resetUiProperty'].includes(node.type) && !dynamicTargets.has(node.id) && blueprintInputValue(node, 'componentId') === component.id && typeof property === 'string' && isProperty(property)) {
        append({ graphId: graph.id, graphName: graph.name, nodeId: node.id, property: uiPropertyControlKey(project, component, property), managed: false });
      }
      if (node.type !== 'playUiAnimation') continue;
      const animation = project.ui.animations?.find(item => item.id === node.properties.animationId && item.pageId === pageId
        && (!pageId.startsWith('ui:') || uiEventInActiveInstance(project, { properties: { uiInstanceId: item.uiInstanceId ?? 'base' } })));
      for (const track of animation?.tracks ?? []) if (track.componentId === component.id) append({
        graphId: graph.id, graphName: graph.name, nodeId: node.id, property: uiPropertyControlKey(project, component, track.property), managed: false,
      });
    }
  }
  return result;
}

/** A root-control scope only. Collection parts intentionally live outside this provider. */
export function UiPropertyControlProvider({ project, component, pageId, commit, disabled = false, onOpenGraph, onParameter, children, externallyDriven: drivenProperties }: {
  project: Project; component: UiComponent; pageId: string; commit: Commit; disabled?: boolean;
  onOpenGraph?: (id: string, nodeId?: string) => void; onParameter?: (id: string) => void; children: ReactNode;
  externallyDriven?: readonly UiProperty[];
}) {
  const [menu, setMenu] = useState<MenuRequest>(), [dialog, setDialog] = useState<DialogRequest>(), [notice, setNotice] = useState('');
  const [stackTarget, setStackTarget] = useState<DialogRequest>();
  const identity = JSON.stringify([project.id, project.ui.activeInstanceId, pageId, component.id, component.kind]);
  const current = useRef({ identity, disabled }); current.current = { identity, disabled };
  const externallyDriven = useMemo(() => new Set(drivenProperties?.map(property => uiPropertyControlKey(project, component, property))), [drivenProperties, project, component]);
  const latestDriven = useRef(externallyDriven); latestDriven.current = externallyDriven;
  const references = useMemo(() => {
    let cached: GraphReference[] | undefined;
    return () => cached ??= graphReferences(project, component, pageId);
  }, [project, component, pageId]);
  const stackProperties = useMemo(() => [...new Set((Object.keys(uiProperties) as UiProperty[]).filter(property => {
    const info = uiProperties[property];
    const key = uiPropertyControlKey(project, component, property);
    return !externallyDriven.has(property) && !externallyDriven.has(key) && info.writable && info.bindable && uiPropertyApplies(component, property, project) && uiPropertyApplies(component, key, project);
  }).map(property => uiPropertyControlKey(project, component, property)))], [project, component, externallyDriven]);
  const properties = useMemo(() => stackProperties.filter(property => !!parameterKindFor(property)), [stackProperties]);
  const preview = useMemo(() => uiPropertyControlDesignSnapshot(project, component), [project, component]);
  useEffect(() => { setMenu(undefined); setDialog(undefined); setStackTarget(undefined); setNotice(''); }, [identity]);
  useEffect(() => { if (disabled) { setMenu(undefined); setDialog(undefined); setStackTarget(undefined); } }, [disabled]);
  const canWrite = () => current.current.identity === identity && !current.current.disabled;
  const driven = (property?: string) => !!property && isProperty(property) && latestDriven.current.has(uiPropertyControlKey(project, component, property));
  const openDialog = (request: DialogRequest) => { if (canWrite() && !driven(request.property)) { setMenu(undefined); setStackTarget(undefined); setDialog(request); setNotice(''); } };
  const openStack = (request: DialogRequest) => {
    if (!canWrite() || driven(request.property)) return;
    setMenu(undefined); setDialog(undefined); setStackTarget(request); setNotice('');
    if (request.fieldId) requestAnimationFrame(() => {
      const field = document.getElementById(request.fieldId ?? '');
      (field?.querySelector<HTMLElement>('[data-ui-value-base]') ?? field?.querySelector<HTMLElement>('button:not(:disabled)'))?.focus({ preventScroll: true });
    });
  };
  const closeStack = (focus = true) => {
    setStackTarget(undefined);
    if (focus) requestAnimationFrame(() => restorePropertyFocus(stackTarget));
  };
  const applyStack: ControlContext['applyStack'] = (property, stack) => {
    if (!canWrite() || driven(property)) return false;
    let applied = false;
    const result = commit(stack ? '设置属性来源与叠加' : '恢复属性默认控制', draft => {
      if (!canWrite() || driven(property) || draft.id !== project.id || draft.ui.activeInstanceId !== project.ui.activeInstanceId) return;
      const page = templatePage(draft, pageId), target = page?.components.find(item => item.id === component.id);
      if (!page || !target) return;
      assertUnlocked(page, target);
      setUiPropertyControl(draft, component.id, pageId, property, stack ? { mode: 'follow', stack } : undefined);
      applied = true;
    }, { separate: true });
    return result !== false && applied;
  };
  const applyTransform: ControlContext['applyTransform'] = binding => {
    if (!canWrite() || !component.objectRoot) return false;
    let applied = false;
    const result = commit(binding ? '设置界面变换来源与叠加' : '恢复界面变换设计值', draft => {
      if (!canWrite() || draft.id !== project.id || draft.ui.activeInstanceId !== project.ui.activeInstanceId) return;
      setUiTransformInput(draft, pageId, component.id, binding);
      applied = true;
    }, { separate: true });
    return result !== false && applied;
  };
  const apply: ControlContext['apply'] = (property, mode, parameterId, create, display) => {
    if (!canWrite() || driven(property)) return false;
    let applied = false;
    const result: unknown = commit(create ? '新建参数与属性关联' : mode === 'default' ? '恢复属性默认控制' : '更改属性控制来源', draft => {
      if (!canWrite() || driven(property) || draft.id !== project.id || draft.ui.activeInstanceId !== project.ui.activeInstanceId) return;
      let source = parameterId;
      if (mode !== 'default' && create) {
        {
          const problem = parameterNameProblem(draft, create.name);
          if (problem) throw new Error(problem);
          source = addParameter(draft, create.setId, create.kind, create.behavior);
          const parameter = draft.variables.find(item => item.id === source)!;
          parameter.name = create.name.trim(); parameter.initial = create.initial;
        }
      }
      setUiPropertyControl(draft, component.id, pageId, property as UiProperty, mode === 'default' ? undefined : { mode, ...(display?.preference ? { preference: display.preference, preferenceCharacterId: display.preferenceCharacterId } : { parameterId: source }), ...(display?.format ? { format: display.format } : {}) });
      applied = true;
    }, { separate: true });
    if (result === false) applied = false;
    if (applied) setNotice(mode === 'default' ? '已恢复默认设置，原设计值与内容来源保留。' : '已更新此属性的控制来源。');
    return applied;
  };
  const context: ControlContext = { project, component, pageId, disabled, properties, stackProperties, externallyDriven, preview, references, apply, applyStack, applyTransform, openDialog, openStack, closeStack, stackTarget, onOpenGraph, onParameter,
    openMenu: request => { if (canWrite() && !driven(request.property)) { setMenu(request); setDialog(undefined); } },
  };
  const closeMenu = (focus = false) => {
    setMenu(undefined);
    if (focus) requestAnimationFrame(() => restorePropertyFocus(menu));
  };
  return <Context.Provider value={context}>
    {children}
    {!disabled && notice && <p className="ui-property-control-notice" role="status">{notice}</p>}
    {!disabled && menu && !driven(menu.property) && <PropertyMenu context={context} request={menu} close={closeMenu} onFailure={error => setNotice(error instanceof Error ? error.message : String(error))} />}
    {!disabled && dialog && !driven(dialog.property) && <PropertyDialog key={`${identity}/${dialog.property ?? 'choose'}`} context={context} request={dialog} close={() => setDialog(undefined)} />}
    {!disabled && stackTarget && !stackTarget.fieldId && <PropertyStackDialog key={identity} context={context} request={stackTarget} />}
  </Context.Provider>;
}

export function useUiPropertyControlPreview(component: UiComponent) {
  const context = useContext(Context);
  return context?.component === component ? context.preview.component : component;
}

export function useUiLayoutTransformApply(component: UiComponent) {
  const context = useContext(Context);
  return context?.component === component && component.objectRoot && !context.disabled ? context.applyTransform : undefined;
}

export function useUiPropertySourceCardCommand() {
  const context = useContext(Context);
  if (!context || !context.stackProperties.length && !context.component.objectRoot) return undefined;
  return {
    key: 'property-sources', label: uiValueSourceCommand, disabled: context.disabled,
    onSelect: () => context.openStack({ returnFocus: document.activeElement instanceof HTMLElement ? document.activeElement : undefined }),
  };
}

/** Fields opt in with a registry key, never by their translated label. */
export function useUiPropertyControlField(property?: UiProperty, label?: string, readOnly = false, inline = true): {
  enabled: boolean; bound: boolean; disabled: boolean; replacement: ReactNode | null; layer: ReactNode | null; fieldId?: string;
  onContextMenu: (event: MouseEvent<HTMLElement>) => void; onFieldKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  labelTabIndex: 0 | undefined; sourceDescription: string | undefined;
  colorPreviewTarget?: string;
} {
  const context = useContext(Context);
  const fieldId = useId();
  const disabled = readOnly || !!context?.disabled;
  const externallyDriven = !!context && !!property && context.externallyDriven.has(uiPropertyControlKey(context.project, context.component, property));
  const entry = context && property && !externallyDriven ? uiPropertyControlFor(context.project, context.component, property) : undefined;
  const key = property && context ? uiPropertyControlKey(context.project, context.component, property) : undefined;
  const enabled = !externallyDriven && !!context && !!property && (!!entry || uiProperties[property].writable && uiPropertyApplies(context.component, property, context.project));
  const name = label ?? (property ? propertyName(property) : '属性');
  const problem = context && entry ? uiPropertyControlProblem(context.project, context.component, entry.property, entry.control) : undefined;
  const parameter = entry ? context?.project.variables.find(item => item.id === entry.control.parameterId) : undefined;
  const preview = entry && context ? context.preview.values[entry.property] : undefined;
  const previewText = parameter && context && preview !== undefined ? `预览值：${parameterDisplayValue(context.project, parameter, preview)}${entry && uiProperties[entry.property].unit ? `（${uiProperties[entry.property].unit}）` : ''}${preview !== parameter.initial ? `；参数初始值：${parameterDisplayValue(context.project, parameter)}` : ''}` : '';
  const sourceDescription = entry ? problem ?? [entry.control.stack ? '单向读取基础来源，再按顺序应用修改器。' : modeDescription[entry.control.mode], previewText].filter(Boolean).join('\n') : undefined;
  const expanded = !!context && context.stackTarget?.fieldId === fieldId && !!key;
  const openMenu = (host: HTMLElement, origin: Element, point?: { x: number; y: number }) => {
    if (!context || !property || !enabled || disabled) return;
    const label = host.querySelector<HTMLElement>('.field-label, .ui-design-field-heading > label') ?? host;
    const control = origin.closest<HTMLElement>('input, textarea, select, button, [contenteditable]:not([contenteditable="false"]), [tabindex]');
    const anchor = control && host.contains(control) ? control : label;
    const rect = anchor.getBoundingClientRect();
    context.openMenu({ property, fieldId: inline ? fieldId : undefined, label: name, x: point?.x ?? rect.left, y: point?.y ?? rect.bottom, returnFocus: anchor, returnFallback: label });
  };
  return {
    enabled, bound: !!entry, disabled, fieldId: enabled && inline ? fieldId : undefined, labelTabIndex: enabled && !disabled ? 0 : undefined, sourceDescription,
    colorPreviewTarget: context && property && uiProperties[property].color && !externallyDriven && !entry ? uiDesignColorPreviewKey(context.project, context.component.id) : undefined,
    replacement: entry && context ? <PropertyStackBadge context={context} control={entry.control} name={name} description={sourceDescription} problem={problem} fieldId={inline ? fieldId : undefined} property={property!} expanded={expanded} disabled={disabled} compact={!inline} /> : null,
    layer: expanded && context && key && !disabled ? <div id={fieldId} className="ui-property-stack-layer" data-ui-property-stack={key} onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.preventDefault(); event.stopPropagation(); context.closeStack();
    }}><PropertyStackFields context={context} property={key} name={name} />
      <button type="button" className="text-button ui-property-stack-close" onClick={() => context.closeStack()}>收起</button>
    </div> : null,
    onContextMenu: event => {
      if (!enabled || disabled) return;
      const target = propertyFieldOrigin(event); if (!target) return;
      event.preventDefault(); event.stopPropagation();
      openMenu(event.currentTarget, target, { x: event.clientX, y: event.clientY });
    },
    onFieldKeyDown: event => {
      if (!enabled || disabled || event.nativeEvent.isComposing || event.keyCode === 229 || !(event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) return;
      const target = propertyFieldOrigin(event); if (!target) return;
      event.preventDefault(); event.stopPropagation();
      openMenu(event.currentTarget, target);
    },
  };
}

function PropertyStackBadge({ context, control, name, description, problem, fieldId, property, expanded, disabled, compact }: {
  context: ControlContext; control: UiPropertyControl; name: string; description?: string; problem?: string;
  fieldId?: string; property: UiProperty; expanded: boolean; disabled: boolean; compact?: boolean;
}) {
  const rowOptions = useMemo(() => control.stack ? uiValueSourceOptions({ project: context.project, pageId: context.pageId, rowList: uiRepeatSource(context.project, context.component) }) : [], [context.project, context.pageId, context.component, control.stack]);
  const count = control.stack?.modifiers?.length ?? 0;
  const label = control.stack ? uiValueStackSourceLabel(context.project, control.stack, rowOptions)
    : `${control.mode === 'sync' ? '同步' : '跟随'}：${uiPropertyControlSourceName(context.project, control)}`;
  return <span className={`ui-property-control-value${compact ? ' ui-property-control-compact' : ''}${problem ? ' has-problem' : ''}`} role="note" aria-label={`${name}控制来源`} title={[label, description].filter(Boolean).join('\n')} tabIndex={disabled ? undefined : -1}>
    <button type="button" className="ui-property-source-badge" data-ui-property-source-badge aria-label={`${name}来源与叠加${compact ? `：${label}${count ? `，${count} 项修改器` : ''}` : ''}`} aria-haspopup={compact ? 'dialog' : undefined} aria-expanded={compact ? undefined : expanded} aria-controls={expanded ? fieldId : undefined} disabled={disabled}
      onClick={event => {
        event.preventDefault(); event.stopPropagation();
        if (expanded) { context.closeStack(false); return; }
        const button = event.currentTarget;
        const fallback = button.closest('[data-ui-property]')?.querySelector<HTMLElement>('.field-label, .ui-design-field-heading > label') ?? undefined;
        context.openStack({ property, fieldId, label: name, returnFocus: button, returnFallback: fallback });
      }}>{compact ? <Link2 size={12} aria-hidden="true" /> : <><span>{label}</span>{count > 0 && <small>＋{count}</small>}</>}</button>
  </span>;
}

function legacyStack(context: ControlContext, property: UiProperty, control: UiPropertyControl): UiValueStack | undefined {
  if (control.mode !== 'follow' || control.stack) return control.stack;
  const parameter = context.project.variables.find(item => item.id === control.parameterId);
  const preference = control.preference && playerPreferenceKeys.includes(control.preference) ? control.preference : undefined;
  const info = preference ? preferenceInfo(context.project, preference) : parameter;
  const base: UiValueAtom | undefined = preference ? { kind: 'preference', key: preference, ...(control.preferenceCharacterId ? { characterId: control.preferenceCharacterId } : {}) }
    : parameter ? { kind: 'variable', variableId: parameter.id } : undefined;
  if (!base) return undefined;
  const format = property === 'text' && (control.format || info?.type === 'number' || info?.type === 'boolean') ? control.format ?? { version: 1 as const } : undefined;
  return { version: 1, type: uiPropertyValueStackType(property), base, ...(format ? { modifiers: [{ id: 'legacy_format', kind: 'format', format }] } : {}) };
}

function PropertyStackFields({ context, property, name, request }: { context: ControlContext; property: UiProperty; name: string; request?: DialogRequest }) {
  const { project, component, pageId } = context;
  const old = uiPropertyControlFor(project, component, property)?.control;
  const openDirect = () => context.openDialog({ ...(request ?? context.stackTarget), property, label: name });
  const rowList = useMemo(() => uiRepeatSource(project, component), [project, component]);
  const oldProblem = old && !old.stack ? uiPropertyControlProblem(project, component, property, old) : undefined;
  if (old?.mode === 'sync') return <div className="ui-property-stack-direct">
    {oldProblem && <p className="ui-value-source-problem" role="status">原关联需要修复：{oldProblem}</p>}
    <p>与「{uiPropertyControlSourceName(project, old)}」双向同步。双向同步需要直连可写参数，不叠加修改器。</p>
    <button type="button" className="text-button" onClick={openDirect}>编辑双向同步…</button>
  </div>;
  const info = uiProperties[property], stack = old && legacyStack(context, property, old);
  const design = uiPropertyDefault(project, component, property);
  const choices = info.options && Object.entries(info.options).map(([id, label]) => ({ id, label }));
  return <>
    {old && !old.stack && <div className="ui-property-stack-direct">
      {oldProblem ? <p className="ui-value-source-problem" role="status">原关联需要修复：{oldProblem}</p> : <p>原关联继续生效；调整来源或添加修改器后才采用新堆栈。</p>}
      <button type="button" className="text-button" onClick={openDirect}>编辑原关联…</button>
    </div>}
    <UiValueSourceEditor inline project={project} pageId={pageId} rowList={rowList} label={name} type={uiPropertyValueStackType(property)} value={stack} staticValue={design} assetKind={info.resource} choices={choices}
      allowDesign disabled={context.disabled} onChange={next => context.applyStack(property, next)} preview={value => {
        const control = { mode: 'follow' as const, stack: value };
        const edited = uiPropertyControlChange(project, component, property, control);
        if (edited.problem) return { value: design, problem: edited.problem };
        const candidate = { ...component, propertyControls: edited.controls };
        try {
          return { value: uiPropertyControlDesignSnapshot(project, candidate).values[property] ?? readUiPropertyValueStack(project, candidate, property, value) };
        } catch (error) {
          return { value: design, problem: error instanceof UiValueSourceUnavailableError ? '当前缺少运行时实参，预览沿用设计值。' : error instanceof Error ? error.message : String(error) };
        }
      }} />
  </>;
}

function PropertyStackDialog({ context, request }: { context: ControlContext; request: DialogRequest }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const composing = useRef(false);
  const [picked, setPicked] = useState(request.property);
  const properties = context.stackProperties;
  const canTransform = context.component.objectRoot;
  const transform = !!canTransform && (picked === 'transformInput' || !properties.length);
  const property = picked && isProperty(picked) && properties.includes(picked) ? picked : properties[0];
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return createPortal(<dialog ref={dialog} className="dialog ui-property-control-dialog" aria-label="设置属性来源与叠加" onCancel={event => {
    event.preventDefault(); event.stopPropagation(); if (!composing.current) context.closeStack();
  }} onCompositionStartCapture={() => { composing.current = true; }} onCompositionEndCapture={() => { composing.current = false; }} onKeyDown={event => {
    event.stopPropagation();
    if (!event.nativeEvent.isComposing && event.keyCode !== 229 && ['F5', 'F6'].includes(event.key)) event.preventDefault();
  }}>
    <h2>属性来源与叠加</h2><p className="ui-property-control-owner">{componentName(context.component)}</p>
    {property || transform ? <>
      <label className="ui-property-control-form-row">属性<select autoFocus aria-label="选择来源属性" value={transform ? 'transformInput' : property} onChange={event => setPicked(event.currentTarget.value)}>
        {properties.map(item => <option key={item} value={item}>{propertyName(item)}</option>)}
        {canTransform && <option value="transformInput">位置与大小（整卡）</option>}
      </select></label>
      {transform ? <UiLayoutTransformSource {...{ project: context.project, component: context.component, pageId: context.pageId, disabled: context.disabled }} apply={context.applyTransform} />
        : property && <PropertyStackFields key={property} context={context} property={property} name={propertyName(property)} request={request} />}
    </> : <p className="ui-property-control-notice">当前组件没有可配置来源的属性。</p>}
    <footer><button type="button" className="primary" onClick={() => context.closeStack()}>完成</button></footer>
  </dialog>, document.body);
}

function PropertyMenu({ context, request, close, onFailure }: { context: ControlContext; request: MenuRequest; close: (focus?: boolean) => void; onFailure: (error: unknown) => void }) {
  const menu = useRef<HTMLDivElement>(null);
  const scrollPositions = useRef(new Map<Element, { left: number; top: number }>());
  const property = request.property;
  const key = property && isProperty(property) ? uiPropertyControlKey(context.project, context.component, property) : undefined;
  const entry = key ? uiPropertyControlFor(context.project, context.component, key) : undefined;
  const canAssociate = key ? context.properties.includes(key) || !!entry : !property && context.properties.length > 0;
  const canStack = key ? context.stackProperties.includes(key) : !property && context.stackProperties.length > 0;
  const references = context.references().filter(item => item.property === key);
  const graphs = [...new Map(references.map(reference => [reference.graphId, reference])).values()];
  useLayoutEffect(() => {
    const element = menu.current; if (!element) return;
    const positions = new Map<Element, { left: number; top: number }>();
    for (let ancestor = request.returnFocus; ancestor; ancestor = ancestor.parentElement ?? undefined) {
      positions.set(ancestor, { left: ancestor.scrollLeft, top: ancestor.scrollTop });
    }
    if (document.scrollingElement) positions.set(document.scrollingElement, { left: document.scrollingElement.scrollLeft, top: document.scrollingElement.scrollTop });
    scrollPositions.current = positions;
    const rect = element.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(request.x, window.innerWidth - rect.width - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(request.y, window.innerHeight - rect.height - 8))}px`;
    element.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [request]);
  useEffect(() => {
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !menu.current?.contains(event.target)) close(); };
    const scrolled = (event: Event) => {
      const target = event.target === document ? document.scrollingElement : event.target;
      if (!(target instanceof Element)) return;
      const initial = scrollPositions.current.get(target);
      // A scroll that positioned the clicked field can be delivered after the
      // menu opens. Dismiss only when an ancestor has actually moved since then.
      if (initial && (target.scrollLeft !== initial.left || target.scrollTop !== initial.top)) close();
    };
    const resized = () => close();
    document.addEventListener('pointerdown', outside, true); document.addEventListener('scroll', scrolled, true); window.addEventListener('resize', resized);
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('scroll', scrolled, true); window.removeEventListener('resize', resized); };
  }, [close]);
  return createPortal(<div ref={menu} className="ui-property-control-menu" role="menu" aria-label="属性控制菜单" style={{ left: request.x, top: request.y }}
    onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }} onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); close(true); return; }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }}>
    <span className="ui-property-control-menu-title">{request.label}</span>
    {property && <button type="button" role="menuitem" title="解除此项关联，保留原设计值" onClick={() => { try { if (context.apply(property, 'default', '')) close(true); } catch (error) { onFailure(error); close(true); } }}><span className="ui-property-control-menu-icon">{!entry && key && <Check size={13} />}</span>默认设置</button>}
    <button type="button" role="menuitem" disabled={!canAssociate} title={!canAssociate ? '此属性目前不支持参数关联。' : undefined} onClick={() => context.openDialog(request)}><span className="ui-property-control-menu-icon"><Link2 size={13} /></span>{property ? '关联参数…' : '关联其他属性…'}</button>
    {canStack && <button type="button" role="menuitem" onClick={() => context.openStack(request)}><span className="ui-property-control-menu-icon" />{uiValueSourceCommand}</button>}
    {context.onOpenGraph && graphs.length > 0 && <div className="ui-property-control-menu-graphs" role="group" aria-label="关联蓝图">
      {graphs.map(graph => <button key={graph.graphId} type="button" role="menuitem" onClick={() => { close(); context.onOpenGraph?.(graph.graphId, graph.nodeId); }}>{graphs.length === 1 ? '查看关联蓝图' : `查看关联蓝图：${graph.graphName}`}</button>)}
    </div>}
  </div>, document.body);
}

function PropertyDialog({ context, request, close }: { context: ControlContext; request: DialogRequest; close: () => void }) {
  const { project, component } = context;
  const [property, setProperty] = useState(request.property ?? context.properties[0] ?? 'visible');
  const entry = isProperty(property) ? uiPropertyControlFor(project, component, property) : undefined;
  const saved = entry?.control ?? component.propertyControls?.[property];
  const directData = saved?.stack?.base.kind === 'gameData' || saved?.stack?.base.kind === 'row' ? saved.stack.base.field : undefined;
  const [mode, setMode] = useState<Mode>(directData ? 'follow' : !saved?.stack && (saved?.mode === 'sync' || saved?.mode === 'follow') ? saved.mode : 'default');
  const [parameterId, setParameterId] = useState(directData ? gameDataChoice + directData : saved?.preference ? preferenceChoice + saved.preference : saved?.parameterId ?? '');
  const [format, setFormat] = useState<UiTextFormat | undefined>(saved?.format ?? saved?.stack?.modifiers?.find(row => row.kind === 'format')?.format);
  const [preferenceCharacterId, setPreferenceCharacterId] = useState(saved?.preferenceCharacterId ?? '');
  const [creating, setCreating] = useState(false), [name, setName] = useState(''), [initial, setInitial] = useState<VariableValue>(''), [setId, setSetId] = useState(storyParametersId), [error, setError] = useState('');
  const [behavior, setBehavior] = useState<ParameterDefaults>({ persistent: false, resetWithSettings: false });
  const dialog = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef({ ...request, returnFallback: request.returnFallback ?? request.returnFocus?.closest('[data-ui-property]')?.querySelector<HTMLElement>('.field-label, .ui-design-field-heading > label') ?? undefined });
  const shouldRestoreFocus = useRef(true);
  const key = isProperty(property) ? uiPropertyControlKey(project, component, property) : undefined;
  const info = key ? uiProperties[key] : undefined, kind = key ? parameterKindFor(key) : undefined;
  const applicable = !!key && context.properties.includes(key);
  const candidates = key ? uiPropertyControlCandidates(project, component, key).filter(variable => !variable.source || variable.id === saved?.parameterId) : [];
  const offers = key ? uiPropertyGameDataOffers(project, component, key) : [];
  const offered = offers.find(entry => gameDataChoice + entry.key === parameterId);
  const chosen = project.variables.find(item => item.id === parameterId);
  const preference = key === 'text' && parameterId.startsWith(preferenceChoice) ? parameterId.slice(preferenceChoice.length) as PlayerPreference : undefined;
  const preferenceData = preference && playerPreferenceKeys.includes(preference) ? preferenceInfo(project, preference) : undefined;
  const displayType = creating ? kind : preferenceData?.type ?? offered?.type ?? chosen?.type;
  const displaySample = creating ? initial : preferenceData?.initial ?? offered?.sample ?? chosen?.initial;
  const gameValue = offered ?? (chosen?.source ? gameDataEntry(chosen.source) : undefined);
  const references = context.references().filter(item => item.property === key);
  const nameProblem = creating && mode !== 'default' ? parameterNameProblem(project, name) : undefined;
  const sets = parameterSets(project), selectedSet = sets.find(set => set.id === setId);
  const setProblem = creating && mode !== 'default' && !selectedSet ? '参数集已删除，请重新选择分组。' : undefined;
  let previewParameterId = 'var_property_control_preview';
  while (project.variables.some(item => item.id === previewParameterId)) previewParameterId += '_';
  const display: DisplayOptions = { ...(preference && !creating ? { preference, ...(preference === 'characterVolume' ? { preferenceCharacterId } : {}) } : {}), ...(key === 'text' && mode === 'follow' && format ? { format } : {}) };
  const directStack = offered && !creating ? gameDataStack(offered.key, key === 'text') : undefined;
  if (directStack && key === 'text' && format) directStack.modifiers = [{ id: 'game_data_text', kind: 'format', format }];
  const proposed: UiPropertyControl | undefined = mode !== 'default' ? directStack ? { mode, stack: directStack } : { mode, ...(!display.preference ? { parameterId: creating ? previewParameterId : parameterId } : {}), ...display } : undefined;
  const candidateProject = creating && kind ? { ...project, variables: [...project.variables, { id: previewParameterId, name, type: info!.resource ? 'asset' as const : info!.type, assetKind: info!.resource as 'image' | 'audio' | 'video' | undefined, initial, ...behavior, parameterSetId: setId }] }
    : project;
  const problem = proposed && (!applicable || !key) ? '这项属性目前不能关联参数。可以恢复默认设置，原有关联记录会被解除。'
    : uiPropertyControlChange(candidateProject, component, mode === 'default' ? property : key ?? property, proposed).problem;
  const savedProblem = saved ? uiPropertyControlProblem(project, component, property, saved) : undefined;
  const defaultValue = key ? uiPropertyDefault(project, component, key) : undefined;
  const defaultText = typeof defaultValue === 'boolean' ? defaultValue ? '开启' : '关闭' : info?.resource && defaultValue ? project.assets.find(asset => asset.id === defaultValue)?.name ?? '素材已移除' : String(defaultValue ?? '') || '空';
  const originalSource = key ? designSource(project, component, key) : undefined;
  const pickProperty = (next: string) => {
    const control = isProperty(next) ? uiPropertyControlFor(project, component, next)?.control : undefined;
    const field = control?.stack?.base.kind === 'gameData' || control?.stack?.base.kind === 'row' ? control.stack.base.field : undefined;
    setProperty(next); setMode(field ? 'follow' : !control?.stack ? control?.mode ?? 'default' : 'default'); setParameterId(field ? gameDataChoice + field : control?.preference ? preferenceChoice + control.preference : control?.parameterId ?? ''); setFormat(control?.format ?? control?.stack?.modifiers?.find(row => row.kind === 'format')?.format); setPreferenceCharacterId(control?.preferenceCharacterId ?? ''); setCreating(false); setError('');
  };
  useEffect(() => {
    const element = dialog.current; element?.showModal();
    return () => { element?.close(); requestAnimationFrame(() => {
      if (shouldRestoreFocus.current) restorePropertyFocus(returnFocus.current);
    }); };
  }, []);
  const startCreating = () => {
    if (!key || !kind) return;
    setName(`${componentName(component)} · ${propertyName(key)}`.slice(0, 120)); setInitial(uiPropertyDefault(project, component, key)); setSetId(storyParametersId); setBehavior({ persistent: false, resetWithSettings: false }); setCreating(true); setError('');
    if (mode === 'default') setMode('follow');
  };
  const apply = () => {
    if (problem || nameProblem || setProblem) return;
    try {
      if (directStack && mode === 'follow' && key) {
        if (context.applyStack(key, directStack)) close();
      } else if (context.apply(mode === 'default' ? property : key ?? property, mode, parameterId, creating && mode !== 'default' && kind ? { name, initial, setId, kind, behavior } : undefined, display)) close();
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };
  return createPortal(<dialog ref={dialog} className="dialog ui-property-control-dialog" aria-label="属性控制设置"
    onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); event.stopPropagation(); close(); }} onClick={event => {
      event.stopPropagation();
      if (event.target !== event.currentTarget) return; const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
    }} onKeyDown={event => {
      event.stopPropagation();
      if (event.nativeEvent.isComposing || event.keyCode === 229) { if (event.key === 'Enter') event.preventDefault(); return; }
      if (['F5', 'F6'].includes(event.key) || (event.ctrlKey || event.metaKey) && ['s', 'z', 'y'].includes(event.key.toLowerCase())) event.preventDefault();
    }}>
    <NumericEditContext.Provider value={undefined}><form onSubmit={event => { event.preventDefault(); apply(); }}>
      <h2>值的来源设置</h2><p className="ui-property-control-owner">{componentName(component)} · {request.label ?? propertyName(property)}</p>
      {savedProblem && <p className="ui-property-control-error" role="note">原关联需要修复：{savedProblem}</p>}
      {!request.property && <label className="ui-property-control-form-row">属性<select aria-label="关联属性" value={property} onChange={event => pickProperty(event.target.value)}>{context.properties.map(item => <option key={item} value={item}>{propertyName(item)}</option>)}</select></label>}
      <label className="ui-property-control-form-row">值的来源<select autoFocus aria-label="控制方式" value={mode} onChange={event => { setMode(event.target.value as Mode); setError(''); }}>{(Object.keys(uiPropertyControlModes) as Mode[]).map(value => <option key={value} value={value} disabled={value !== 'default' && !applicable || value === 'sync' && !!offered && !creating}>{value === 'follow' && offered && !creating ? '跟随游戏数据' : modeDisplayLabel[value]}</option>)}</select></label>
      <p className="ui-property-control-explanation">{mode === 'follow' && offered && !creating ? '显示所选游戏数据的当前值。数据由游戏提供，只能读取，不能写回。' : modeDescription[mode]}</p>
      {mode !== 'default' && !creating && <>
        <label className="ui-property-control-form-row">数据来源<select aria-label="来源参数" value={parameterId} onChange={event => { setParameterId(event.target.value); setError(''); }}>
          <option value="">{candidates.length || offers.length ? '选择数据来源' : '暂无类型匹配的数据来源'}</option>
          {parameterId && !offered && !preferenceData && !candidates.some(item => item.id === parameterId) && <option value={parameterId}>参数已删除或类型不符</option>}
          {parameterSets(project).map(set => <optgroup key={set.id} label={set.name}>{candidates.filter(item => parameterSetFor(project, item).id === set.id).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>)}
          {gameDataGroups(offers).map(group => <optgroup key={group.name} label={'游戏数据 · ' + group.name}>{group.entries.map(entry => <option key={entry.key} value={gameDataChoice + entry.key}>{entry.name}</option>)}</optgroup>)}
          {key === 'text' && <optgroup label="玩家设置">{playerPreferenceKeys.map(preference => <option key={preference} value={preferenceChoice + preference}>{preferenceInfo(project, preference).name}</option>)}</optgroup>}
        </select></label>
        {preference === 'characterVolume' && <label className="ui-property-control-form-row">角色<select aria-label="显示音量的角色" value={preferenceCharacterId} onChange={event => setPreferenceCharacterId(event.target.value)}><option value="">选择角色</option>{project.characters.map(character => <option key={character.id} value={character.id}>{character.name}</option>)}</select></label>}
        {preferenceData && <p className="ui-field-help">读取玩家当前的{preferenceData.name}，调整设置后自动更新文字。{preferenceData.help}</p>}
        {gameValue && <p className="ui-field-help" data-game-data={gameValue.key}>游戏数据：{gameValue.description}设计时显示示例值，游戏中显示实际内容；只能单向跟随。</p>}
        <div className="ui-property-control-actions">{kind && applicable && <button type="button" className="text-button" onClick={startCreating}>新建参数并关联</button>}{chosen && context.onParameter && <button type="button" className="text-button" onClick={() => { shouldRestoreFocus.current = false; close(); context.onParameter?.(chosen.id); }}>查看来源参数</button>}</div>
      </>}
      {mode === 'default' && applicable && !creating && <button type="button" className="text-button" onClick={startCreating}>新建参数并关联</button>}
      {creating && mode !== 'default' && info && kind && <fieldset className="ui-property-control-create"><legend>新建{parameterKindNames[kind]}参数</legend>
        <label className="ui-property-control-form-row">名称<input aria-label="新参数名称" maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
        <label className="ui-property-control-form-row">初始值{info.resource ? <AssetReferenceInput preview project={project} kind={info.resource} label="新参数初始值" value={String(initial) || undefined} empty="空素材" disabled={context.disabled} onChange={assetId => setInitial(assetId ?? '')} />
          : info.type === 'boolean' ? <select aria-label="新参数初始值" value={String(initial)} onChange={event => setInitial(event.target.value === 'true')}><option value="true">开启</option><option value="false">关闭</option></select>
          : key === 'spineSpeed' ? <SpineSpeedValueInput value={initial} onChange={setInitial} label="新参数初始值" />
          : info.type === 'number' ? <NumberInput aria-label="新参数初始值" min={info.min} max={info.max} step={info.integer ? 1 : 'any'} value={Number(initial)} onChange={event => setInitial(Number(event.target.value))} />
          : info.options ? <select aria-label="新参数初始值" value={String(initial)} onChange={event => setInitial(event.target.value)}>{Object.entries(info.options).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          : <input aria-label="新参数初始值" value={String(initial)} onChange={event => setInitial(event.target.value)} />}</label>
        {info.unit && <small>单位：{info.unit}</small>}{info.color && <small>颜色使用 #RRGGBB 或 #RRGGBBAA。</small>}
        <label className="ui-property-control-form-row">参数集<select aria-label="新参数所属参数集" value={setId} onChange={event => setSetId(event.target.value)}>{!selectedSet && <option value={setId} disabled>参数集已删除</option>}{sets.map(set => <option key={set.id} value={set.id}>{set.name}</option>)}</select></label>
        <ParameterBehaviorFields compact labelPrefix="新参数" value={behavior} onChange={setBehavior} />
        <p className="ui-field-help">分组仅用于分类，更换分组保留这里的保存与恢复选择。</p>
        {selectedSet && <button type="button" className="text-button ui-parameter-creation-defaults" aria-label="采用分组新建默认" onClick={() => setBehavior(parameterSetDefaults(selectedSet))}>采用分组新建默认（{parameterSetDefaults(selectedSet).persistent ? '保存在本机' : '随存档保存'}，{parameterSetDefaults(selectedSet).resetWithSettings ? '参与' : '不参与'}恢复）</button>}
        <button type="button" className="text-button" onClick={() => setCreating(false)}>改用已有参数</button>
      </fieldset>}
      {key === 'text' && mode === 'follow' && displayType && <UiTextFormatFields value={format} onChange={setFormat} type={displayType} sample={displaySample} />}
      {key && <p className="ui-property-control-default">{originalSource ? `保留的默认来源：${originalSource}` : <>保留的默认值：<span title={defaultText}>{defaultText.length > 160 ? `${defaultText.slice(0, 160)}…` : defaultText}</span>{info?.unit ? `（${info.unit}）` : ''}</>}。解除关联后恢复原设置。</p>}
      {!!references.length && <details className="ui-property-control-references"><summary>已有蓝图控制 · {references.length} 项</summary>
        {references.some(item => item.managed) && <p>应用新设置会替换这一项的旧自动联动。自定义和共享蓝图保留。</p>}
        {references.some(item => !item.managed) && <p>{mode === 'follow' ? '单向跟随时，蓝图不能写入此属性，请在蓝图中改写来源参数。' : mode === 'sync' ? '这些蓝图对本属性的有效改值也会写回参数。' : '已有蓝图仍可临时修改此属性。'}</p>}
        {references.map(reference => <button type="button" className="text-button" key={`${reference.graphId}/${reference.property}`} disabled={!context.onOpenGraph} title={reference.reason} onClick={() => { shouldRestoreFocus.current = false; close(); context.onOpenGraph?.(reference.graphId, reference.nodeId); }}>{reference.managed ? '旧自动联动：' : '蓝图：'}{reference.graphName}</button>)}
      </details>}
      {(problem || nameProblem || setProblem || error) && <p className="ui-property-control-error" role="alert">{error || nameProblem || setProblem || problem}</p>}
      <footer><button type="button" onClick={close}>取消</button><button type="submit" className="primary" disabled={context.disabled || !!problem || !!nameProblem || !!setProblem}>应用设置</button></footer>
    </form></NumericEditContext.Provider>
  </dialog>, document.body);
}

/** Compact, secondary entry for uncommon fields and retained invalid references. */
export function UiPropertyControlSummary({ searchKeywords = [] }: { searchKeywords?: string | readonly string[] }) {
  const context = useContext(Context);
  if (!context) return null;
  const count = Object.keys(context.component.propertyControls ?? {}).length;
  return <UiPropertyGroup id="property-binding" title="已关联属性" summary={count ? `${count} 项` : '按需关联'} searchKeywords={['控制来源', '默认设置', '单向跟随参数', '与参数双向同步', '右键', ...(typeof searchKeywords === 'string' ? [searchKeywords] : searchKeywords)]}>
    <PropertySummaryRows context={context} />
  </UiPropertyGroup>;
}

function summaryContextActions(context: ControlContext, property?: string) {
  const disabled = context.disabled || !!property && isProperty(property) && context.externallyDriven.has(uiPropertyControlKey(context.project, context.component, property));
  const open = (event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>) => {
    const target = event.target, host = event.currentTarget;
    if (disabled || event.defaultPrevented || !(target instanceof Element) || !host.contains(target)) return;
    const nested = target.closest('[data-linked-property], details, button, a');
    if (!property && nested && host.contains(nested)) return;
    event.preventDefault(); event.stopPropagation();
    const rect = host.getBoundingClientRect();
    context.openMenu({ property, label: property ? propertyName(property) : '已关联属性', x: 'clientX' in event ? event.clientX : rect.left, y: 'clientY' in event ? event.clientY : rect.bottom, returnFocus: host, returnFallback: host.closest('.ui-group-body')?.parentElement?.querySelector<HTMLElement>(':scope > summary') ?? undefined });
  };
  return { tabIndex: disabled ? undefined : 0, onContextMenu: open, onKeyDown: (event: KeyboardEvent<HTMLElement>) => { if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') open(event); } };
}

export function UiPropertyControlRepairs() {
  const context = useContext(Context);
  const project = context?.project, component = context?.component;
  const repairs = useMemo(() => project && component ? uiPropertyControlProblems(project, component) : [], [project, component]);
  if (!context || !component?.propertyControls || !repairs.length) return null;
  const controls = component.propertyControls;
  return <div className="ui-property-control-repairs" role="group" aria-label="待修复关联" data-ui-property-repairs={component.id}>
    <strong>待修复关联</strong>
    {repairs.map(({ property, message }) => <PropertySourceRow key={property} context={context} property={property} control={controls[property]} problem={message} />)}
  </div>;
}

function PropertySourceRow({ context, property, control, problem = uiPropertyControlProblem(context.project, context.component, property, control) }: { context: ControlContext; property: string; control: UiPropertyControl; problem?: string }) {
  return <div className="ui-property-control-inline-row" data-linked-property={property}>
    <span className={`ui-property-control-value${problem ? ' has-problem' : ''}`} role="note" aria-label={`${propertyName(property)}控制来源`} {...summaryContextActions(context, property)}>
      <strong>{propertyName(property)}</strong><span>{control.mode === 'sync' ? '双向' : '跟随'}：{uiPropertyControlSourceName(context.project, control)}</span>
    </span>
    {problem && <p className="ui-property-control-error" role="alert">{problem}</p>}
  </div>;
}
function PropertySummaryRows({ context }: { context: ControlContext }) {
  const active = useUiInspectorGroupActive();
  const entries = Object.entries(context.component.propertyControls ?? {}), references = active ? context.references() : [];
  return <div className="ui-property-control-summary" role="group" aria-label="已关联属性" {...summaryContextActions(context)}>
    {entries.map(([property, control]) => <PropertySourceRow key={property} context={context} property={property} control={control} />)}
    {!entries.length && <p>右键属性名称或输入框可关联参数；默认设置仍允许蓝图临时控制。</p>}
    {references.length > 0 && <details className="ui-property-control-references"><summary>已有蓝图控制 · {references.length} 项</summary><p>旧联动按原逻辑运行；选择新的控制方式后才会替换可独立管理的联动。</p>{references.map(reference => <div key={`${reference.graphId}/${reference.property}`}>
      <button type="button" className="text-button" disabled={!context.onOpenGraph} onClick={() => context.onOpenGraph?.(reference.graphId, reference.nodeId)}><span>{propertyName(reference.property)} · {reference.managed ? '旧自动联动' : '蓝图'}</span><small>{reference.graphName}</small></button>
      {reference.managed && <span className="ui-property-control-value" role="note" aria-label={`${propertyName(reference.property)}旧自动联动`} {...summaryContextActions(context, reference.property)}>旧自动联动：{propertyName(reference.property)}</span>}
    </div>)}</details>}
  </div>;
}
