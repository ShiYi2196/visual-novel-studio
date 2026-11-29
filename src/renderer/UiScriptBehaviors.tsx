import { useMemo, useState } from 'react';
import { Boxes, Code2, Trash2 } from 'lucide-react';
import type { BlueprintGraph, BlueprintPin, Project, UiComponent } from '../core/model';
import { blueprintTypeNames } from '../core/blueprint';
import type { UiScriptBehavior, UiScriptInput } from '../core/behavior-script-schema';
import { uiScriptBehaviorProblems, uiScriptEventNames, uiScriptEvents } from '../core/ui-script-behaviors';
import { projectGraphs } from '../core/project-resources';
import { uiBehaviorDefinitions, uiBehaviorIsRouteOnly } from '../core/ui-behavior-definition';
import { uiBehaviorInstanceDisplay } from '../core/ui-object-inventory';
import { behaviorScriptTextWriteInputs } from '../core/behavior-script-authoring';
import { editTarget, templatePage } from '../core/ui-component-templates';
import { uiControlValueType } from '../core/ui-control-events';
import { parameterSuits } from '../core/game-data';
import { requireProjectFormat, uiConfirmationProjectFormat } from '../core/project-format';
import { UiActiveCheckbox, uiInspectorInactiveSource } from './UiActiveCheckbox';
import { useShowComponentSwitches } from './UiComponentSwitches';
import { UiPropertyGroup } from './UiPropertyGroup';
import { Field, IconButton } from './components';
import { NumberInput } from './NumberInput';
import { uiControllerSourceLabel } from './UiControllerSourceSelect';
import { behaviorImplementation, behaviorTargetName, reconnectUiBehavior, uiBehaviorInputTargets, uiBehaviorPageContext, uiStoredInputCaption } from './ui-behavior-authoring';
import { uiBuiltinDescription, uiBuiltinFieldProblem } from '../core/ui-builtin-components';
import { UiBuiltinFieldCard } from './UiBuiltinFieldCard';
import { componentDefinitionV2, uiComponentEvents } from '../core/component-v2-contract';
import { ComponentInstanceEventSources, ComponentInstanceFields } from './ComponentInstanceFields';
import type { Commit } from './editor';
import './behavior-script.css';

export { addUiScriptBehavior, uiScriptBehaviorOptions } from './ui-behavior-authoring';
const allEvents = Object.keys(uiScriptEventNames) as UiScriptBehavior['event'][];
type Sources = ReturnType<typeof uiBehaviorPageContext>;
type EditBehavior = (behaviorId: string, label: string, change: (instance: UiScriptBehavior, draft: Project) => void) => void;

function initialInstanceConstant(pin: BlueprintPin): Extract<UiScriptInput, { source: 'constant' }> | undefined {
  const value = pin.defaultValue;
  switch (pin.dataType) {
    case 'number': return { source: 'constant', value: typeof value === 'number' && Number.isFinite(value) ? value : 0 };
    case 'boolean': return { source: 'constant', value: typeof value === 'boolean' ? value : false };
    case 'string': return { source: 'constant', value: typeof value === 'string' && value.length <= 32768 ? value : '' };
  }
}

function BehaviorInput({ project, pin, graph, instance, host, source, context, textTargets, edit }: {
  project: Project; pin: BlueprintPin; graph: BlueprintGraph; instance: UiScriptBehavior; host: UiComponent; source?: UiComponent; context: Sources; textTargets?: ReadonlySet<string>; edit: EditBehavior;
}) {
  const stored = Object.hasOwn(instance.inputs, pin.id) ? instance.inputs[pin.id] : undefined, field = pin.name, isTarget = pin.dataType === 'component';
  const [choosingVariable, setChoosingVariable] = useState(false);
  const filter = instance.definition && graph.componentDefinition?.targets?.[pin.id], route = instance.definition && graph.componentDefinition?.routes?.[pin.id], writes = behaviorScriptTextWriteInputs(graph).has(pin.id);
  const eventValue = instance.event === 'valueChanged' && source && uiControlValueType(project, source) === pin.dataType || instance.event === 'textCommitted' && pin.dataType === 'string' && source && uiScriptEvents(project, source).includes('textCommitted');
  const candidates = useMemo(() => isTarget ? uiBehaviorInputTargets(graph, pin.id, context, textTargets, !!instance.definition) : [], [isTarget, graph, pin.id, context, textTargets, instance.definition]);
  const constant = initialInstanceConstant(pin);
  if (!isTarget && !constant) return <div className="ui-script-input" data-ui-behavior-pin={pin.id} role="status">
    <strong>{field}</strong><small>组件实例不支持「{blueprintTypeNames[pin.dataType]}」字段，请修改组件定义。</small>
    {stored && <small>已保留原来源：{uiStoredInputCaption(stored)}</small>}
  </div>;
  const variables = isTarget ? [] : project.variables.filter(item => parameterSuits(item) && item.type === pin.dataType);
  const supportsSelf = !route && candidates.some(item => item.component.id === host.id);
  const set = (next?: UiScriptInput) => edit(instance.id, `修改组件字段“${field}”`, target => { if (next) target.inputs[pin.id] = next; else delete target.inputs[pin.id]; });
  const defaultTargetId = isTarget && !instance.definition && typeof pin.defaultValue === 'string' ? pin.defaultValue : '';
  const options: { id: string; name: string }[] = isTarget ? [{ id: 'component', name: '同页组件' }, ...(supportsSelf ? [{ id: 'self', name: '挂载此实例的对象或组件' }] : [])]
    : [{ id: 'default', name: '沿用定义默认值' }, { id: 'constant', name: '实例固定值' }, { id: 'parameter', name: '作品变量' }, ...(eventValue ? [{ id: 'value', name: '本次值' }, ...(instance.event === 'valueChanged' ? [{ id: 'previous', name: '上次值' }] : [])] : [])];
  const selected = choosingVariable ? 'parameter' : stored?.source ?? (isTarget ? 'component' : 'default');
  const componentId = stored?.source === 'component' ? stored.componentId : '';
  const parameterId = stored?.source === 'parameter' ? stored.parameterId : '';
  const fixed = selected === 'constant' && stored?.source === 'constant' ? stored.value : selected === 'default' ? pin.defaultValue : undefined;
  const routeProblems = context.routeProblems.filter(item => item.ownerId === host.id && item.behavior?.behaviorId === instance.id && item.behavior.pinId === pin.id);
  return <div className="ui-script-input" data-ui-behavior-pin={pin.id}>
    {route && <small>页面功能：{uiControllerSourceLabel(project, route)}</small>}
    {(!route || selected !== 'component') && <Field label={`${field} 来源`}><select aria-label={`${field} 来源`} value={selected} onChange={event => {
      const next = event.currentTarget.value;
      setChoosingVariable(next === 'parameter' && stored?.source !== 'parameter');
      if (next === 'constant' && constant) set(constant);
      else if (next === 'component') set(undefined);
      else if (next === 'self' || next === 'previous' || next === 'value') set({ source: next });
      else if (next === 'default') set(undefined);
    }}>{!options.some(item => item.id === selected) && <option value={selected} disabled>原来源不适用 · {uiStoredInputCaption(stored!)}</option>}{options.map(item => <option key={item.id} value={item.id} disabled={item.id === 'parameter' && !variables.length}>{item.name}</option>)}</select></Field>}
    {selected === 'component' && <Field label={`${field} 组件`}><select aria-label={`${field} 组件`} value={componentId} onChange={event => { const id = event.currentTarget.value; set(id ? { source: 'component', componentId: id } : undefined); }}>
      <option value="">{defaultTargetId ? `沿用定义默认目标：${context.candidates.find(item => item.component.id === defaultTargetId)?.label ?? defaultTargetId}` : !candidates.length ? writes ? '同页没有可写文字组件' : '同页没有符合能力的目标' : writes ? '请选择可写文字组件' : filter ? `选择${behaviorTargetName(filter)}组件…` : '未连接 · 选择同页组件…'}</option>
      {componentId && !candidates.some(item => item.component.id === componentId) && <option value={componentId} disabled>{context.candidates.find(item => item.component.id === componentId)?.label ?? componentId}（{!context.projectedById.has(componentId) ? '原目标缺失或不在本页' : writes && !textTargets?.has(componentId) ? '原目标当前不可写文字' : '原目标已不符合字段要求'}）</option>}
      {candidates.map(({ component, label }) => <option key={component.id} value={component.id}>{label}</option>)}
    </select></Field>}
    {selected === 'parameter' && <Field label={`${field} 变量`}><select aria-label={`${field} 变量`} value={parameterId} onChange={event => { set({ source: 'parameter', parameterId: event.currentTarget.value }); setChoosingVariable(false); }}>
      {!parameterId && <option value="" disabled>请选择作品变量…</option>}{parameterId && !variables.some(item => item.id === parameterId) && <option value={parameterId} disabled>{parameterId}（原变量不适用或缺失）</option>}{variables.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></Field>}
    {fixed !== undefined && (typeof fixed !== pin.dataType ? <div role="note" className="ui-inspector-notice">原值类型不再适用：{JSON.stringify(fixed)}{constant && <button type="button" className="text-button" onClick={() => set(constant)}>改为当前字段类型</button>}</div> : <Field label={`${field} 值`}>{pin.dataType === 'number' ? <NumberInput aria-label={`${field} 值`} value={Number(fixed)} onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) set({ source: 'constant', value }); }} /> : pin.dataType === 'boolean' ? <input aria-label={`${field} 值`} type="checkbox" checked={fixed === true} onChange={event => set({ source: 'constant', value: event.target.checked })} /> : <input aria-label={`${field} 值`} value={String(fixed)} maxLength={32768} onChange={event => set({ source: 'constant', value: event.target.value })} />}</Field>)}
    {selected === 'default' && fixed === undefined && <small>{pin.required ? '必填 · 尚未赋值' : '未设置默认值'}</small>}
    {routeProblems.map(problem => <small key={problem.message} role="status" className="ui-inspector-notice">{problem.message}</small>)}
  </div>;
}

export function UiScriptBehaviors({ project, component, peers, pageId, commit, disabled, onOpenGraph }: { project: Project; component: UiComponent; peers: UiComponent[]; pageId: string; commit: Commit; disabled?: boolean; onOpenGraph?: (graphId: string) => void }) {
  const showSwitches = useShowComponentSwitches();
  const [message, setMessage] = useState('');
  const attached = component.scriptBehaviors ?? [];
  const inactiveOwner = useMemo(() => uiInspectorInactiveSource(project, component, peers), [project, component, peers]);
  const definitions = useMemo(() => uiBehaviorDefinitions(project), [project]);
  const graphs = useMemo(() => new Map(projectGraphs(project).map(item => [item.id, item])), [project]);
  const instances = attached.filter(instance => instance.builtin ? uiBuiltinDescription(instance.builtin.type)?.editor.route !== 'buttonSteps' : instance.definition).map(instance => ({ instance, ...uiBehaviorInstanceDisplay(instance, graphs.get(instance.graphId)) }));
  const context = useMemo(() => uiBehaviorPageContext(project, peers, pageId), [project, peers, pageId]);
  const textTargets = useMemo(() => attached.some(item => { const graph = graphs.get(item.graphId); return graph && behaviorScriptTextWriteInputs(graph).size; }) ? context.textTargets() : undefined, [attached, context, graphs]);
  const problems = useMemo(() => uiScriptBehaviorProblems(project, component, peers), [project, component, peers]);
  const update = (label: string, change: (target: UiComponent, draft: Project) => void) => {
    if (disabled) return;
    try { if (commit(label, draft => { const page = templatePage(draft, pageId), found = page?.components.find(item => item.id === component.id); if (draft.id !== project.id || !page || !found) throw new Error('挂载对象或页面已变化。'); change(editTarget(draft, page, found), draft); }, { separate: true }) !== false) setMessage(''); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const edit: EditBehavior = (id, label, change) => update(label, (target, draft) => { const behavior = target.scriptBehaviors?.find(item => item.id === id); if (!behavior) throw new Error('组件实例已不在此对象上。'); change(behavior, draft); });
  if (!instances.length) return null;
  return <fieldset disabled={disabled} className="ui-custom-component-instances">
    {instances.map(({ instance, legacy, graph, resourceName, name }) => {
      if (instance.builtin) {
        const description = uiBuiltinDescription(instance.builtin.type);
        const title = description?.name ?? `未知内置组件：${instance.builtin.type}`;
        const problem = uiBuiltinFieldProblem(project, component, instance.builtin, peers);
        return <div key={instance.id} className="ui-card-shell ui-logic-activity-shell" data-ui-builtin-instance={instance.id}>
          {showSwitches && <div className="ui-logic-active-control"><UiActiveCheckbox label={`启用${title}`} checked={instance.enabled !== false} disabled={disabled}
            description="停用会停止此组件的效果，保留它及其字段设置" onChange={enabled => edit(instance.id, enabled ? `启用${title}` : `停用${title}`, (target, draft) => {
              if (enabled) delete target.enabled;
              else {
                target.enabled = false;
                requireProjectFormat(draft, description?.minimumProjectFormat ?? uiConfirmationProjectFormat);
              }
            })} /></div>}
          <UiPropertyGroup id={`builtin-component-${instance.id}`} title={title} icon={<Boxes size={15} />} defaultOpen summary={instance.enabled === false ? '已停用' : inactiveOwner ? `随对象停用 · ${inactiveOwner}` : '内置组件'} searchKeywords={[title, description?.description ?? '', ...Object.values(description?.fields ?? {}).map(field => field.name)]}>
            <article className="ui-script-behavior" data-ui-builtin-type={instance.builtin.type}>
              {description && <p className="ui-object-help">{description.description}</p>}
              <UiBuiltinFieldCard project={project} host={component} peers={peers} type={instance.builtin.type} values={instance.builtin.fields} disabled={disabled}
                onChange={(fieldId, value) => edit(instance.id, `修改${title}字段`, target => {
                  if (!target.builtin) throw new Error('内置组件实例已变化。');
                  if (value === undefined) delete target.builtin.fields[fieldId];
                  else target.builtin.fields[fieldId] = value;
                })} />
              {problem && <p className="ui-inspector-notice" role="alert">{problem}</p>}
              <div className="ui-component-instance-meta-actions"><small>{instance.enabled === false ? '已停用' : description ? `版本 ${instance.builtin.version}` : '描述缺失'}</small><IconButton title={`移除${title}`} onClick={() => update(`移除${title}`, target => { target.scriptBehaviors = target.scriptBehaviors?.filter(item => item.id !== instance.id); if (!target.scriptBehaviors?.length) delete target.scriptBehaviors; })}><Trash2 size={14} /></IconButton></div>
            </article>
          </UiPropertyGroup>
        </div>;
      }
      const alias = !legacy && instance.name?.trim(), routeOnly = !legacy && graph && uiBehaviorIsRouteOnly(graph);
      const version2 = !!componentDefinitionV2(graph), v2Props = version2 && graph ? { project, graph, instance, host: component, context, textTargets, edit } : undefined;
      const siblings = instances.filter(item => item.name === name);
      const title = siblings.length > 1 ? `${name} #${siblings.findIndex(item => item.instance.id === instance.id) + 1}` : name;
      const own = context.eventSource(component, instance, component.id), sourceId = instance.sourceId ?? component.id, source = context.eventSource(component, instance);
      const supported = own ? uiScriptEvents(project, own) : [], events = legacy ? supported : allEvents;
      const eventSources = legacy || routeOnly || instance.event === 'show' ? [] : context.candidates.filter(({ component: target }) => { const view = context.eventSource(component, instance, target.id); return view && uiScriptEvents(project, view).includes(instance.event); });
      const sourceSupported = eventSources.some(item => item.component.id === sourceId);
      const preserved = Object.entries(instance.inputs).filter(([id]) => !graph?.exposedInputs.some(pin => pin.id === id));
      const fields = v2Props ? <ComponentInstanceFields {...v2Props} /> : graph?.exposedInputs.map(pin => <BehaviorInput key={`${graph.id}/${pin.id}/${pin.dataType}`} project={project} pin={pin} graph={graph} host={component} source={source} instance={instance} context={context} textTargets={textTargets} edit={edit} />);
      return <div key={instance.id} className="ui-card-shell ui-logic-activity-shell">
        {showSwitches && <div className="ui-logic-active-control"><UiActiveCheckbox label={`启用${title}实例`} checked={instance.enabled !== false} disabled={disabled}
          description="停用会停止此实例的工作，保留触发方式和参数" onChange={enabled => edit(instance.id, enabled ? '启用自定义组件' : '停用自定义组件', (target, draft) => {
            if (enabled) delete target.enabled;
            else { target.enabled = false; requireProjectFormat(draft, uiConfirmationProjectFormat); }
          })} /></div>}
        <UiPropertyGroup id={`script-behavior-${instance.id}`} title={title} icon={graph?.script ? <Code2 size={15} /> : <Boxes size={15} />} defaultOpen summary={instance.enabled === false ? '已停用' : inactiveOwner ? `随对象停用 · ${inactiveOwner}` : `${alias && resourceName !== alias ? resourceName + ' · ' : ''}${routeOnly ? '页面联动' : v2Props ? `${uiComponentEvents(v2Props.graph, instance).length} 个事件` : uiScriptEventNames[instance.event]}`} searchKeywords={[resourceName, title, '自定义组件 启用 停用 蓝图 脚本 实例名称 组件定义 同页组件 目标 重新连接', routeOnly ? '页面联动' : '事件来源 触发事件', ...(graph?.exposedInputs.map(pin => pin.name) ?? []), ...preserved.map(([id]) => id)]}>
        <article className="ui-script-behavior" data-ui-behavior-instance={instance.id}>
          {fields}
          {!!preserved.length && <div className="ui-behavior-preserved"><strong>保留的原字段</strong><dl>{preserved.map(([key, input]) => <div key={key}><dt>{key}</dt><dd>{uiStoredInputCaption(input)}</dd>{graph && <IconButton title={`清除旧字段：${key}`} onClick={() => edit(instance.id, '清除已失效的组件字段', target => { delete target.inputs[key]; })}><Trash2 size={12} /></IconButton>}</div>)}</dl></div>}
          <UiPropertyGroup id={`script-behavior-settings-${instance.id}`} title="定义与触发设置" searchKeywords={['实例名称', '组件定义', '打开定义', '触发事件', '事件来源', '移除实例', resourceName]} lazy={false}>
          <div className="ui-component-instance-meta-actions"><small>{legacy ? '旧脚本挂载' : graph ? behaviorImplementation(graph) : '定义不可用'}</small>{graph && onOpenGraph && <button type="button" className="text-button" onClick={() => onOpenGraph(graph.id)}>打开定义</button>}<IconButton title={`移除${title}实例`} onClick={() => update('移除自定义组件实例', target => { target.scriptBehaviors = target.scriptBehaviors?.filter(item => item.id !== instance.id); if (!target.scriptBehaviors?.length) delete target.scriptBehaviors; })}><Trash2 size={14} /></IconButton></div>
          {!legacy && <Field label="实例名称"><input aria-label="实例名称" maxLength={120} value={instance.name ?? ''} placeholder={resourceName} onChange={event => { const value = event.currentTarget.value; edit(instance.id, '修改组件实例名称', item => { if (value.trim()) item.name = value; else delete item.name; }); }} /></Field>}
          <Field label="组件定义"><select aria-label="组件定义" value={instance.graphId} onChange={event => { const value = event.currentTarget.value; edit(instance.id, '重新连接组件定义', (target, draft) => reconnectUiBehavior(draft, target, value)); }}>
            {!definitions.some(item => item.id === instance.graphId) && <option value={instance.graphId} disabled>{graph ? `${resourceName}（${legacy ? '旧脚本' : '定义待修复'}）` : `定义缺失 · ${instance.graphId}`}</option>}
            {definitions.map(item => <option key={item.id} value={item.id}>{item.name} · {behaviorImplementation(item)}</option>)}
          </select></Field>
          {v2Props && !routeOnly && <ComponentInstanceEventSources {...v2Props} />}
          {!version2 && !routeOnly && <Field label="触发事件"><select aria-label="触发事件" value={instance.event} onChange={event => { const next = event.currentTarget.value as UiScriptBehavior['event']; edit(instance.id, '修改组件触发事件', target => { target.event = next; }); }}>{!events.includes(instance.event) && <option value={instance.event} disabled>{uiScriptEventNames[instance.event]}（原事件不可用）</option>}{events.map(event => <option key={event} value={event}>{uiScriptEventNames[event]}</option>)}</select></Field>}
          {!version2 && !legacy && !routeOnly && instance.event === 'show' && <small>页面显示时由挂载对象触发。{instance.sourceId ? `其他事件的来源已保留：${context.candidates.find(item => item.component.id === instance.sourceId)?.label ?? instance.sourceId}` : ''}</small>}
          {!version2 && !legacy && !routeOnly && instance.event !== 'show' && <Field label="事件来源"><select aria-label="事件来源" value={instance.sourceId ?? ''} onChange={event => { const next = event.currentTarget.value; edit(instance.id, '修改组件事件来源', target => { if (next) target.sourceId = next; else delete target.sourceId; }); }}>
            <option value="" disabled={!supported.includes(instance.event)}>{supported.includes(instance.event) ? own?.id !== component.id ? `挂载对象的输入：${context.candidates.find(item => item.component.id === own?.id)?.label ?? own?.id}` : '挂载此实例的对象或组件' : '请选择支持此事件的同页对象或组件'}</option>
            {instance.sourceId && !sourceSupported && <option value={instance.sourceId} disabled>{context.candidates.find(item => item.component.id === sourceId)?.label ?? sourceId}（原来源不适用或缺失）</option>}
            {eventSources.filter(item => item.component.id !== component.id || instance.sourceId === component.id).map(item => <option key={item.component.id} value={item.component.id}>{item.label}</option>)}
          </select></Field>}
          </UiPropertyGroup>
        </article>
        </UiPropertyGroup>
      </div>;
    })}
    {!!(message || problems.length) && <p role="status" className="field-hint">{message || problems.join('；')}</p>}
  </fieldset>;
}
