import { useMemo, useState, type ReactNode } from 'react';
import { Boxes, Code2, Trash2 } from 'lucide-react';
import type { Project, UiComponent } from '../core/model';
import type { UiScriptBehavior } from '../core/behavior-script-schema';
import { uiScriptBehaviorProblems } from '../core/ui-script-behaviors';
import { projectGraphs } from '../core/project-resources';
import { uiBehaviorDefinitions, uiBehaviorIsRouteOnly } from '../core/ui-behavior-definition';
import { uiBehaviorInstanceDisplay } from '../core/ui-object-inventory';
import { behaviorScriptTextWriteInputs } from '../core/behavior-script-authoring';
import { editTarget, templatePage } from '../core/ui-component-templates';
import { requireProjectFormat, uiConfirmationProjectFormat } from '../core/project-format';
import { uiBuiltinDescription, uiBuiltinFieldProblem } from '../core/ui-builtin-components';
import { removeManagedUiList } from '../core/ui-managed-list-authoring';
import { componentDefinitionV2, uiComponentEvents } from '../core/component-v2-contract';
import { isDialogueDisplayDefinition } from '../core/ui-dialogue-display';
import { adoptExistingDialogueTargets, existingDialogueTargets } from '../core/ui-dialogue-display-adoption';
import { localComponentRoutesProblem, moveRoutesToComponents } from '../core/ui-local-component-routes';
import { UiActiveCheckbox, uiInspectorInactiveSource } from './UiActiveCheckbox';
import { useShowComponentSwitches } from './UiComponentSwitches';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiComponentCardList, type UiInspectorCard } from './UiComponentCardList';
import { Field, IconButton } from './components';
import { behaviorImplementation, reconnectUiBehavior, uiBehaviorPageContext, uiStoredInputCaption } from './ui-behavior-authoring';
import { UiBuiltinFieldCard } from './UiBuiltinFieldCard';
import { UiManagedListCard } from './UiManagedListCard';
import { ComponentInstanceEventSources, ComponentInstanceFields } from './ComponentInstanceFields';
import { OfficialBaseLink } from './OfficialBaseContext';
import { ComponentDefinitionMenu } from './ComponentDefinitionMenu';
import type { Commit } from './editor';
import './behavior-script.css';

export { addUiScriptBehavior, uiScriptBehaviorOptions } from './ui-behavior-authoring';
type EditBehavior = (behaviorId: string, label: string, change: (instance: UiScriptBehavior, draft: Project) => void) => void;

export function UiScriptBehaviors({ project, component, peers, pageId, commit, disabled, onOpenGraph, renderCards }: { project: Project; component: UiComponent; peers: UiComponent[]; pageId: string; commit: Commit; disabled?: boolean; onOpenGraph?: (graphId: string) => void; renderCards?: (cards: UiInspectorCard[]) => ReactNode }) {
  const showSwitches = useShowComponentSwitches();
  const [message, setMessage] = useState('');
  const attached = component.scriptBehaviors ?? [];
  const inactiveOwner = useMemo(() => uiInspectorInactiveSource(project, component, peers), [project, component, peers]);
  const definitions = useMemo(() => uiBehaviorDefinitions(project), [project]);
  const graphs = useMemo(() => new Map(projectGraphs(project).map(item => [item.id, item])), [project]);
  const instances = attached.filter(instance => !instance.builtin || uiBuiltinDescription(instance.builtin.type)?.editor.route !== 'buttonSteps').map(instance => ({ instance, ...uiBehaviorInstanceDisplay(instance, graphs.get(instance.graphId)) }));
  const context = useMemo(() => uiBehaviorPageContext(project, peers, pageId), [project, peers, pageId]);
  const textTargets = useMemo(() => attached.some(item => { const graph = graphs.get(item.graphId); return graph && behaviorScriptTextWriteInputs(graph).size; }) ? context.textTargets() : undefined, [attached, context, graphs]);
  const problems = useMemo(() => uiScriptBehaviorProblems(project, component, peers), [project, component, peers]);
  const update = (label: string, change: (target: UiComponent, draft: Project) => void) => {
    if (disabled) return;
    try { if (commit(label, draft => { const page = templatePage(draft, pageId), found = page?.components.find(item => item.id === component.id); if (draft.id !== project.id || !page || !found) throw new Error('挂载对象或页面已变化。'); change(editTarget(draft, page, found), draft); }, { separate: true }) !== false) setMessage(''); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
  };
  const edit: EditBehavior = (id, label, change) => update(label, (target, draft) => { const behavior = target.scriptBehaviors?.find(item => item.id === id); if (!behavior) throw new Error('组件实例已不在此对象上。'); change(behavior, draft); });
  if (!instances.length) return renderCards?.([]) ?? null;
  const cards = instances.map<UiInspectorCard>(({ instance, graph, resourceName, name }) => {
    const builtin = instance.builtin;
    if (builtin) {
      const description = uiBuiltinDescription(builtin.type);
      const title = description?.name ?? `未知内置组件：${builtin.type}`;
      const problem = uiBuiltinFieldProblem(project, component, builtin, peers);
      return { id: `mount:${instance.id}`, title, render: handle => <div className="ui-card-shell ui-definition-card"><fieldset disabled={disabled} className="ui-custom-component-instances ui-logic-activity-shell" data-ui-builtin-instance={instance.id}>
        {showSwitches && <div className="ui-logic-active-control"><UiActiveCheckbox label={`启用${title}`} checked={instance.enabled !== false} disabled={disabled}
          description="停用会停止此组件的效果，保留它及其字段设置" onChange={enabled => edit(instance.id, enabled ? `启用${title}` : `停用${title}`, (target, draft) => {
            if (enabled) delete target.enabled;
            else { target.enabled = false; requireProjectFormat(draft, description?.minimumProjectFormat ?? uiConfirmationProjectFormat); }
          })} /></div>}
        <UiPropertyGroup id={`builtin-component-${instance.id}`} title={title} icon={handle ?? <Boxes size={15} />} defaultOpen summary={instance.enabled === false ? '已停用' : inactiveOwner ? `随对象停用 · ${inactiveOwner}` : '内置组件'} searchKeywords={[title, description?.description ?? '', ...Object.values(description?.fields ?? {}).map(field => field.name)]}>
          <article className="ui-script-behavior" data-ui-builtin-type={builtin.type}>
            {description && <p className="ui-object-help">{description.description}</p>}
            <OfficialBaseLink capability={builtin.type} label="查看引擎能力与内置资源" />
            {builtin.list && <fieldset className="ui-managed-list-fieldset" disabled={disabled}><UiManagedListCard project={project} host={component} peers={peers} pageId={pageId} mountId={instance.id} list={builtin.list} commit={commit}/></fieldset>}
            <UiBuiltinFieldCard project={project} host={component} peers={peers} type={builtin.type} values={builtin.fields} disabled={disabled}
              onChange={(fieldId, value) => edit(instance.id, `修改${title}字段`, target => {
                if (!target.builtin) throw new Error('内置组件实例已变化。');
                if (value === undefined) delete target.builtin.fields[fieldId]; else target.builtin.fields[fieldId] = value;
              })} />
            {problem && <p className="ui-inspector-notice" role="alert">{problem}</p>}
            <div className="ui-component-instance-meta-actions"><small>{instance.enabled === false ? '已停用' : description ? `版本 ${builtin.version}` : '描述缺失'}</small><IconButton title={`移除${title}`} onClick={() => update(`移除${title}`, (target, draft) => { if (builtin.list) return removeManagedUiList(draft, pageId, target.id, instance.id); target.scriptBehaviors = target.scriptBehaviors?.filter(item => item.id !== instance.id); if (!target.scriptBehaviors?.length) delete target.scriptBehaviors; })}><Trash2 size={14} /></IconButton></div>
          </article>
        </UiPropertyGroup>
      </fieldset><div className="ui-card-header-menu"><ComponentDefinitionMenu project={project} title={title} /></div></div> };
    }
    const alias = instance.name?.trim(), routeOnly = graph && uiBehaviorIsRouteOnly(graph);
    const fieldsProps = componentDefinitionV2(graph) && graph ? { project, graph, instance, host: component, context, textTargets, edit } : undefined;
    const siblings = instances.filter(item => item.name === name);
    const title = siblings.length > 1 ? `${name} #${siblings.findIndex(item => item.instance.id === instance.id) + 1}` : name;
    const preserved = Object.entries(instance.inputs).filter(([id]) => !graph?.exposedInputs.some(pin => pin.id === id));
    const adoption = graph && !Object.keys(instance.inputs).length && isDialogueDisplayDefinition(graph) ? existingDialogueTargets(project, pageId, component.id, instance.id) : undefined;
    return { id: `mount:${instance.id}`, title, render: handle => <div className="ui-card-shell ui-definition-card"><fieldset disabled={disabled} className="ui-custom-component-instances ui-logic-activity-shell">
      {showSwitches && <div className="ui-logic-active-control"><UiActiveCheckbox label={`启用${title}实例`} checked={instance.enabled !== false} disabled={disabled}
        description="停用会停止此实例的工作，保留触发方式和参数" onChange={enabled => edit(instance.id, enabled ? '启用自定义组件' : '停用自定义组件', (target, draft) => {
          if (enabled) delete target.enabled; else { target.enabled = false; requireProjectFormat(draft, uiConfirmationProjectFormat); }
        })} /></div>}
      <UiPropertyGroup id={`script-behavior-${instance.id}`} title={title} icon={handle ?? (graph?.script ? <Code2 size={15} /> : <Boxes size={15} />)} defaultOpen summary={instance.enabled === false ? '已停用' : inactiveOwner ? `随对象停用 · ${inactiveOwner}` : `${alias && resourceName !== alias ? resourceName + ' · ' : ''}${routeOnly ? '' : fieldsProps ? `${uiComponentEvents(fieldsProps.graph, instance).length} 个事件` : '定义不可用'}`} searchKeywords={[resourceName, title, '自定义组件 启用 停用 蓝图 脚本 实例名称 组件定义 同页组件 目标 重新连接', routeOnly ? '整理到各组件' : '事件来源 触发事件', ...(graph?.exposedInputs.map(pin => pin.name) ?? []), ...preserved.map(([id]) => id)]}>
        <article className="ui-script-behavior" data-ui-behavior-instance={instance.id}>
          {fieldsProps && <ComponentInstanceFields {...fieldsProps} />}
          {adoption && <button type="button" className="text-button" title={`保留${adoption.targets.map(({ owner }) => `「${owner.name || '文字对象'}」`).join('、')}，将原接线移到此组件。可撤销。`} onClick={() => {
            try { commit('接入现有对白文字', draft => adoptExistingDialogueTargets(draft, pageId, component.id, instance.id), { separate: true }); }
            catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
          }}>接入现有对白文字</button>}
          {!!preserved.length && <div className="ui-behavior-preserved"><strong>未对应的字段</strong><dl>{preserved.map(([key, input]) => <div key={key}><dt>{key}</dt><dd>{uiStoredInputCaption(input)}</dd>{fieldsProps && <IconButton title={`清除失效字段：${key}`} onClick={() => edit(instance.id, '清除已失效的组件字段', target => { delete target.inputs[key]; })}><Trash2 size={12} /></IconButton>}</div>)}</dl></div>}
          {!fieldsProps && instance.sourceId && <p className="field-hint">其他事件的来源已保留：{instance.sourceId}</p>}
          <UiPropertyGroup id={`script-behavior-settings-${instance.id}`} title="定义与触发设置" searchKeywords={['实例名称', '组件定义', '打开定义', '触发事件', '事件来源', '移除实例', resourceName]} lazy={false}>
            <div className="ui-component-instance-meta-actions"><small>{graph ? behaviorImplementation(graph) : '定义不可用'}</small>{graph && onOpenGraph && <button type="button" className="text-button" onClick={() => onOpenGraph(graph.id)}>打开定义</button>}<IconButton title={`移除${title}实例`} onClick={() => update('移除自定义组件实例', target => { target.scriptBehaviors = target.scriptBehaviors?.filter(item => item.id !== instance.id); if (!target.scriptBehaviors?.length) delete target.scriptBehaviors; })}><Trash2 size={14} /></IconButton></div>
            <Field label="实例名称"><input aria-label="实例名称" maxLength={120} value={instance.name ?? ''} placeholder={resourceName} onChange={event => { const value = event.currentTarget.value; edit(instance.id, '修改组件实例名称', item => { if (value.trim()) item.name = value; else delete item.name; }); }} /></Field>
            <Field label="组件定义"><select aria-label="组件定义" value={instance.graphId} onChange={event => { const value = event.currentTarget.value; edit(instance.id, '重新连接组件定义', (target, draft) => reconnectUiBehavior(draft, target, value)); }}>
              {!definitions.some(item => item.id === instance.graphId) && <option value={instance.graphId} disabled>{graph ? `${resourceName}（定义待修复）` : `定义缺失 · ${instance.graphId}`}</option>}
              {definitions.map(item => <option key={item.id} value={item.id}>{item.name} · {behaviorImplementation(item)}</option>)}
            </select></Field>
            {fieldsProps && !routeOnly && <ComponentInstanceEventSources {...fieldsProps} />}
          </UiPropertyGroup>
        </article>
      </UiPropertyGroup>
    </fieldset><div className="ui-card-header-menu"><ComponentDefinitionMenu project={project} graph={graph} graphId={instance.graphId} title={title} sourceActions={routeOnly && graph && !isDialogueDisplayDefinition(graph) ? () => {
      const reason = disabled ? '当前对象不可编辑。' : localComponentRoutesProblem(project, pageId, component.id, instance.id);
      return [{ key: 'local-routes', label: '整理到各组件', disabled: !!reason, disabledReason: reason,
        title: reason ?? '把文字来源、点击操作等移到目标组件自身，移除这份接线挂载。可撤销。', onSelect: () => {
          try { if (commit('整理组件接线', draft => moveRoutesToComponents(draft, pageId, component.id, instance.id), { separate: true }) !== false) setMessage(''); }
          catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
        } }];
    } : undefined} /></div></div> };
  });
  return <>
    {renderCards ? renderCards(cards) : <UiComponentCardList project={project} pageId={pageId} host={component} cards={cards} disabled={disabled} />}
    {!!(message || problems.length) && <p role="status" className="field-hint">{message || problems.join('；')}</p>}
  </>;
}
