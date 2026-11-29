import type { BlueprintGraph, BlueprintPin, Project, UiComponent } from '../core/model';
import type { UiScriptBehavior, UiScriptInput } from '../core/behavior-script-schema';
import { componentBlueprintEventNames } from '../core/component-v2-blueprint';
import { componentDefinitionV2, componentFieldForPin, componentFieldPinType, componentFieldVisible, componentInputDefault, componentReferenceValueProblem, uiComponentArguments, uiComponentEvents } from '../core/component-v2-contract';
import type { ComponentEvent, ComponentField, ComponentValue } from '../core/component-v2-schema';
import { parameterSuits } from '../core/game-data';
import { uiControlValueType } from '../core/ui-control-events';
import { uiPageInterface } from '../core/ui-page-interface';
import { uiScriptEvents } from '../core/ui-script-behaviors';
import { ComponentFieldValueEditor, componentFieldInitialValue } from './ComponentFieldValueEditor';
import { Field } from './components';
import { uiControllerSourceLabel } from './UiControllerSourceSelect';
import { uiBehaviorInputTargets, uiBehaviorPageContext } from './ui-behavior-authoring';
import './component-v2-authoring.css';

type Context = ReturnType<typeof uiBehaviorPageContext>;
type EditBehavior = (id: string, label: string, change: (target: UiScriptBehavior) => void) => void;
interface Props {
  project: Project; graph: BlueprintGraph; instance: UiScriptBehavior; host: UiComponent; context: Context;
  textTargets?: ReadonlySet<string>; edit: EditBehavior;
}

const usesInputControl = (event: ComponentEvent) => event.event === 'click' || event.event === 'valueChanged' || event.event === 'textCommitted';

function eventSource({ instance, host, context }: Props, event: ComponentEvent, choice = instance.eventSources?.[event.id] ?? instance.sourceId ?? '') {
  return context.eventSource(host, { ...instance, event: event.event }, choice);
}

const payloadSources = ['value', 'previous', 'message', 'count', 'elapsed', 'self', 'source', 'messageName'] as const;
type PayloadSource = typeof payloadSources[number];
const isPayloadSource = (source: string): source is PayloadSource => payloadSources.some(kind => kind === source);

function eventProvides(props: Props, event: ComponentEvent, source: PayloadSource, field: ComponentField): boolean {
  const type = componentFieldPinType(field);
  if (field.type === 'variable') return false;
  if (source === 'self') return (field.type === 'object' || field.type === 'component') && !componentReferenceValueProblem(props.project, props.context.peers, field, props.host.id, props.host);
  if (source === 'source') {
    const actualSource = eventSource(props, event);
    return (field.type === 'object' || field.type === 'component') && !!actualSource && !componentReferenceValueProblem(props.project, props.context.peers, field, actualSource.id, props.host);
  }
  if (source === 'messageName') return event.event === 'message' && field.type === 'string' && typeof event.message === 'string';
  if (source === 'count' || source === 'elapsed') return event.event === 'timer' && type === 'number';
  if (source === 'message') return event.event === 'message' && componentDefinitionV2(props.graph)?.messages?.some(message => message.name === event.message && message.payloadType === type) === true;
  if (source === 'previous' && event.event !== 'valueChanged') return false;
  if (event.event === 'textCommitted') return type === 'string' && !!eventSource(props, event);
  const control = eventSource(props, event);
  return event.event === 'valueChanged' && !!control && uiControlValueType(props.project, control) === type;
}

function encodeFixed(field: ComponentField, value: ComponentValue | undefined): UiScriptInput | undefined {
  if (value === undefined) return;
  if (field.type === 'list') return field.itemType && Array.isArray(value) ? { source: 'list', itemType: field.itemType, values: value, ...(field.itemType === 'variable' ? { access: field.access ?? 'read' } : {}) } : undefined;
  if (field.type === 'variable') return typeof value === 'string' && value ? { source: 'variable', variableId: value, access: field.access ?? 'read' } : undefined;
  if (field.type === 'component') return typeof value === 'string' && value ? { source: 'component', componentId: value } : undefined;
  if (field.type === 'object') return typeof value === 'string' && value ? { source: 'object', objectId: value } : undefined;
  if (field.type === 'asset') return typeof value === 'string' && value ? { source: 'asset', assetId: value } : undefined;
  return { source: 'constant', value };
}

function decodeFixed(input: UiScriptInput | undefined): ComponentValue | undefined {
  if (!input) return;
  switch (input.source) {
    case 'constant': return input.value;
    case 'list': return input.values;
    case 'component': return input.componentId;
    case 'object': return input.objectId;
    case 'asset': return input.assetId;
    case 'variable': return input.variableId;
  }
}

function ComponentInstanceInput(props: Props & { pin: BlueprintPin; field: ComponentField; events: ComponentEvent[] }) {
  const { project, graph, host, instance, context, textTargets, edit, pin, field, events } = props;
  const stored = instance.inputs[pin.id], name = pin.name, route = graph.componentDefinition?.routes?.[pin.id];
  const valueType = field.type === 'list' ? field.itemType : field.type;
  const isRef = field.type === 'variable' || field.type === 'component' || field.type === 'object';
  const targets = uiBehaviorInputTargets(graph, pin.id, context, textTargets).filter(({ component }) => {
    if (valueType !== 'component' && valueType !== 'object') return false;
    return !componentReferenceValueProblem(project, context.peers, { ...field, type: valueType }, component.id, host);
  });
  const variables = project.variables.filter(variable => parameterSuits(variable) && variable.type === componentFieldPinType(field));
  const pageInputs = uiPageInterface(project, context.pageId)?.inputs.filter(input => input.dataType === componentFieldPinType(field)) ?? [];
  const choices = valueType === 'variable' ? project.variables.filter(variable => (!field.variableType || field.variableType === variable.type) && (field.access !== 'readWrite' || !variable.source)).map(variable => ({ id: variable.id, name: variable.name }))
    : valueType === 'asset' ? project.assets.filter(asset => !field.assetKind || field.assetKind === asset.kind).map(asset => ({ id: asset.id, name: asset.name }))
    : targets.map(({ component, label }) => ({ id: component.id, name: label }));
  const initial = componentFieldInitialValue(field) ?? choices[0]?.id ?? (field.type === 'asset' ? project.assets.find(asset => !field.assetKind || asset.kind === field.assetKind)?.id : undefined);
  const fallback = componentInputDefault(graph, pin, field);
  const value = decodeFixed(stored);
  const source = !stored ? 'default' : stored.source === 'constant' ? 'fixed' : stored.source;
  const relevant = (kind: PayloadSource) => events.filter(event => eventProvides(props, event, kind, field));
  const modes = [
    { id: 'default', label: '沿用定义默认值' },
    { id: 'fixed', label: '此实例的固定值', disabled: initial === undefined },
    ...(!isRef && variables.length ? [{ id: 'parameter', label: '作品变量的当前值' }] : []),
    ...(field.type !== 'variable' && pageInputs.length ? [{ id: 'pageInput', label: '本页输入' }] : []),
    ...(field.type === 'asset' && choices.length ? [{ id: 'asset', label: '作品素材引用' }] : []),
    ...(field.type === 'variable' && choices.length ? [{ id: 'variable', label: '作品变量引用' }] : []),
    ...(field.type === 'object' && choices.length ? [{ id: 'object', label: '界面对象引用' }] : []),
    ...(field.type === 'component' && choices.length ? [{ id: 'component', label: '界面组件引用' }] : []),
    ...(field.type === 'list' ? [{ id: 'list', label: '列表项' }] : []),
    ...(relevant('self').length ? [{ id: 'self', label: '挂载对象' }] : []),
    ...(['value', 'previous', 'message', 'source', 'messageName'] as const).flatMap(kind => relevant(kind).length && (!pin.required || relevant(kind).length === events.length) ? [{ id: kind, label: kind === 'value' ? '本次事件值' : kind === 'previous' ? '上次事件值' : kind === 'message' ? '消息内容' : kind === 'source' ? '实际事件来源' : '消息名称' }] : []),
    ...(['count', 'elapsed'] as const).flatMap(kind => relevant(kind).length && (!pin.required || relevant(kind).length === events.length) ? [{ id: kind, label: kind === 'count' ? '定时累计次数' : '定时累计秒数' }] : []),
  ];
  const set = (next?: UiScriptInput) => edit(instance.id, `修改组件字段“${name}”`, target => { if (next) target.inputs[pin.id] = next; else delete target.inputs[pin.id]; });
  const unavailable = isPayloadSource(source) && relevant(source).length < events.length;
  return <div className="ui-script-input component-v2-instance-field" data-ui-behavior-pin={pin.id} data-field-width={field.width ?? 'full'}>
    {route && <small>页面功能：{uiControllerSourceLabel(project, route)}</small>}
    <Field label={`${name} 来源`} hint={field.description}><select aria-label={`${name} 来源`} value={source} onChange={event => {
      const selected = event.currentTarget.value;
      if (selected === 'fixed') set(encodeFixed(field, initial));
      else if (selected === 'asset' && choices[0]) set({ source: 'asset', assetId: choices[0].id });
      else if (selected === 'variable' && choices[0]) set({ source: 'variable', variableId: choices[0].id, access: field.access ?? 'read' });
      else if (selected === 'object' && choices[0]) set({ source: 'object', objectId: choices[0].id });
      else if (selected === 'component' && choices[0]) set({ source: 'component', componentId: choices[0].id });
      else if (selected === 'list') set({ source: 'list', itemType: field.itemType ?? 'string', values: [], ...(field.itemType === 'variable' ? { access: field.access ?? 'read' } : {}) });
      else if (selected === 'parameter' && variables[0]) set({ source: 'parameter', parameterId: variables[0].id });
      else if (selected === 'pageInput' && pageInputs[0]) set({ source: 'pageInput', pageId: context.pageId, parameterId: pageInputs[0].id });
      else if (isPayloadSource(selected)) set({ source: selected });
      else if (selected === 'default') set();
    }}>{!modes.some(mode => mode.id === source) && <option value={source} disabled>原来源已不适用</option>}{modes.map(mode => <option key={mode.id} value={mode.id} disabled={'disabled' in mode && mode.disabled === true}>{mode.label}</option>)}</select></Field>
    {(source === 'fixed' || source === 'default') && <Field label={name} hint={pin.required && value === undefined && fallback === undefined ? '必填' : undefined}><ComponentFieldValueEditor project={project} field={field} label={`${name} 值`} value={value ?? fallback} choices={choices} onChange={next => set(encodeFixed(field, next))} /></Field>}
    {stored?.source === 'parameter' && <Field label={`${name} 变量`}><select aria-label={`${name} 变量`} value={stored.parameterId} onChange={event => set({ source: 'parameter', parameterId: event.currentTarget.value })}>{!variables.some(variable => variable.id === stored.parameterId) && <option value={stored.parameterId} disabled>原变量不适用</option>}{variables.map(variable => <option key={variable.id} value={variable.id}>{variable.name}</option>)}</select></Field>}
    {stored?.source === 'pageInput' && <Field label={`${name} 页面输入`}><select aria-label={`${name} 页面输入`} value={stored.parameterId} onChange={event => set({ source: 'pageInput', pageId: context.pageId, parameterId: event.currentTarget.value })}>{!pageInputs.some(input => input.id === stored.parameterId) && <option value={stored.parameterId} disabled>原页面输入不适用</option>}{pageInputs.map(input => <option key={input.id} value={input.id}>{input.name}</option>)}</select></Field>}
    {stored?.source === 'asset' && <ComponentFieldValueEditor project={project} field={field} label={`${name} 素材`} value={stored.assetId} choices={choices} onChange={next => set(encodeFixed(field, next))} />}
    {stored?.source === 'variable' && <Field label={`${name} 作品变量`}><select aria-label={`${name} 作品变量`} value={stored.variableId} onChange={event => set({ source: 'variable', variableId: event.currentTarget.value, access: field.access ?? 'read' })}>{!choices.some(choice => choice.id === stored.variableId) && <option value={stored.variableId} disabled>原变量不适用</option>}{choices.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}</select></Field>}
    {(stored?.source === 'object' || stored?.source === 'component') && <Field label={`${name} 引用`}><select aria-label={`${name} 引用`} value={stored.source === 'object' ? stored.objectId : stored.componentId} onChange={event => set(stored.source === 'object' ? { source: 'object', objectId: event.currentTarget.value } : { source: 'component', componentId: event.currentTarget.value })}>{!choices.some(choice => choice.id === (stored.source === 'object' ? stored.objectId : stored.componentId)) && <option value={stored.source === 'object' ? stored.objectId : stored.componentId} disabled>原引用已失效</option>}{choices.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}</select></Field>}
    {stored?.source === 'list' && <ComponentFieldValueEditor project={project} field={field} label={`${name} 列表`} value={stored.values} choices={choices} onChange={next => set(Array.isArray(next) ? { source: 'list', itemType: field.itemType ?? 'string', values: next, ...(field.itemType === 'variable' ? { access: field.access ?? 'read' } : {}) } : undefined)} />}
    {unavailable && <small role="status">{pin.required ? '并非每个事件都提供同类型数据；必填字段请改用固定值或其他来源。' : '没有同类型数据时沿用字段默认值；未设默认时使用类型默认值，引用留空。'}</small>}
    {context.routeProblems.filter(item => item.ownerId === host.id && item.behavior?.behaviorId === instance.id && item.behavior.pinId === pin.id).map(problem => <small key={problem.message} role="status" className="ui-inspector-notice">{problem.message}</small>)}
  </div>;
}

export function ComponentInstanceFields(props: Props) {
  const { project, graph, instance, host, context } = props;
  const events = uiComponentEvents(graph, instance);
  const values = uiComponentArguments(graph, instance, host.id, {}, { parameter: id => project.variables.find(item => item.id === id)?.initial, pageInput: (_page, id) => uiPageInterface(project, context.pageId)?.inputs.find(item => item.id === id)?.defaultValue });
  const groups = new Map<string, { pin: BlueprintPin; field: ComponentField }[]>();
  for (const pin of graph.exposedInputs) {
    const field = componentFieldForPin(graph, pin);
    if (!field || !componentFieldVisible(field, values)) continue;
    const group = field.group ?? '';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push({ pin, field });
  }
  return <>{[...groups].map(([name, items]) => <section className="component-v2-instance-group" key={name} aria-label={name || '组件字段'}>
    {name && <strong>{name}</strong>}<div className="component-v2-instance-grid">{items.map(({ pin, field }) => <ComponentInstanceInput key={pin.id} {...props} pin={pin} field={field} events={events} />)}</div>
  </section>)}</>;
}

export function ComponentInstanceEventSources(props: Props) {
  const { project, graph, host, context, instance, edit } = props;
  const events = uiComponentEvents(graph, instance);
  return <div className="component-v2-instance-events" aria-label="逐事件来源">{events.map(event => {
    const label = `${componentBlueprintEventNames[event.event]} · ${event.id}`;
    if (!usesInputControl(event)) return <small key={event.id}>{label}{event.event === 'timer' ? ` · 每 ${event.intervalSeconds ?? 1} 秒` : event.message ? ` · ${event.message}` : ''}（由挂载对象处理）</small>;
    const choices = context.candidates.filter(({ component }) => { const source = eventSource(props, event, component.id); return !!source && uiScriptEvents(project, source).includes(event.event); });
    const value = instance.eventSources?.[event.id] ?? instance.sourceId ?? '';
    const own = choices.find(item => item.component.id === host.id);
    return <Field label={label} key={event.id}><select aria-label={`${label}事件来源`} value={value === host.id ? '' : value} onChange={input => {
      const selected = input.currentTarget.value;
      edit(instance.id, '修改组件事件来源', target => {
        if (selected || target.sourceId) (target.eventSources ??= {})[event.id] = selected || host.id;
        else if (target.eventSources) { delete target.eventSources[event.id]; if (!Object.keys(target.eventSources).length) delete target.eventSources; }
      });
    }}><option value="" disabled={!own}>{own ? '挂载对象（默认）' : '请选择支持此事件的同页对象'}</option>{value && value !== host.id && !choices.some(item => item.component.id === value) && <option disabled value={value}>原来源已失效 · {value}</option>}{choices.filter(item => item.component.id !== host.id).map(item => <option key={item.component.id} value={item.component.id}>{item.label}</option>)}</select></Field>;
  })}</div>;
}
