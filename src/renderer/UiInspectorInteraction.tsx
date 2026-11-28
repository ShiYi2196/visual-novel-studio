import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Condition, Project, UiComponent, Variable } from '../core/model';
import { setUiAuthorState } from '../core/ui-author-state';
import { blueprintResources, projectGraphs } from '../core/project-resources';
import { uiActionGroups, uiActionInfo } from '../core/ui-action-authoring';
import { uiClickHandlers, findUiControlEvent, ownsUiEventGraph, uiPageGraphs } from '../core/ui-logic';
import { uiControlValueType } from '../core/ui-control-events';
import { uiPropertyControlFor } from '../core/ui-property-control';
import { uiRepeatDataProblem, uiRepeatSiblings, uiRepeatSource } from '../core/ui-repeat';
import { gameListEntry } from '../core/game-data';
import { requireProjectFormat, uiConfirmationProjectFormat } from '../core/project-format';
import { ensureUiInspectorEvent, uiConditionDescription, uiInspectorControlEvents, uiInspectorPageId, type UiInspectorControlEvent } from '../core/ui-inspector-interaction';
import { uiPageFlowEvents } from '../core/ui-page-flow';
import { preferenceInfo } from '../core/preferences';
import { uiHasInteractionSounds } from '../core/ui-sound';
import { UiInteractionSoundGroup } from './UiButtonBehaviorFields';
import { ConditionEditor, Field } from './components';
import { UiPreferenceFields } from './PlayerPreferences';
import { UiPropertyGroup } from './UiPropertyGroup';
import { UiConfirmBeforeClick } from './UiConfirmBeforeClick';
import { useShowComponentSwitches } from './UiComponentSwitches';
import type { Commit, EditUiComponent as EditComponent } from './editor';
import type { AssetUrl } from './StageEditor';
import type { UiPageControllerLink } from './UiPageControllerInspector';
import './ui-control-authoring.css';

export { uiInspectorInteractionSummary } from '../core/ui-inspector-interaction';

type OpenGraph = (graphId: string, nodeId?: string) => void;
const flowExitChoices = '按钮流程图出口 自动判断 公开为流程图出口 只在页面内部使用';
const flowExitName = '按钮流程图出口名称';

export function UiInspectorInteraction({ project, component, pageId, edit, commit, assetUrl, onOpenGraph, onParameter, includeVisibility = true, controllerLinks = [], controlledInput, compact = false, extraSecondary }: {
  project: Project; component: UiComponent; pageId?: string; edit: EditComponent; commit: Commit; assetUrl: AssetUrl; onOpenGraph?: OpenGraph; onParameter?: (id: string) => void;
  includeVisibility?: boolean;
  controllerLinks?: readonly UiPageControllerLink[]; controlledInput?: UiComponent;
  compact?: boolean; extraSecondary?: ReactNode;
}) {
  const [notice, setNotice] = useState('');
  useEffect(() => setNotice(''), [component.id, pageId]);
  const owner = uiInspectorPageId(project, component, pageId);
  const sounds = uiHasInteractionSounds(component) && <UiInteractionSoundGroup key={JSON.stringify([project.id, project.ui.activeInstanceId, owner, component.id])} project={project} component={component} edit={edit} assetUrl={assetUrl} />;
  const button = component.kind === 'button';
  const drivenAction = controllerLinks.find(({ route }) => route.kind === 'action');
  const actionDriven = !!drivenAction;
  const eventComponent = controlledInput ?? component;
  const recordSource = uiRepeatSource(project, component), recordList = recordSource && gameListEntry(recordSource);
  const handlers = owner && button ? uiClickHandlers(project, owner, component.id).filter(handler => !actionDriven || handler.source !== 'action') : [];
  const events = uiInspectorControlEvents(project, eventComponent, owner).map(event => {
    const existing = owner ? findUiControlEvent(project, owner, component.id, event.type, event.trigger) : undefined;
    return { ...event, existing, command: `${existing ? '编辑' : '添加'}${event.label}事件` };
  });
  const primaryEvents = events.filter(event => event.type !== 'eventButton');
  const extraEvents = events.filter(event => event.type === 'eventButton');
  const actionGroups = uiActionGroups(project, component, owner), actions = actionGroups.flatMap(group => group.actions);
  const actionInfo = component.action && uiActionInfo[component.action];
  const clickSteps = handlers.length + (actionDriven || component.action && component.action !== 'blueprint' ? 1 : 0);
  const openEvent = (event: UiInspectorControlEvent, independent = false) => {
    if (!owner || !onOpenGraph) return;
    try {
      const existing = !independent && findUiControlEvent(project, owner, component.id, event.type, event.trigger);
      if (existing) { onOpenGraph(existing.g.id, existing.n.id); return; }
      let graphId = '', nodeId = '';
      commit('添加控件' + event.label + '事件', draft => { ({ graphId, nodeId } = ensureUiInspectorEvent(draft, component, event.id, owner, independent)); }, { separate: true });
      if (graphId) onOpenGraph(graphId, nodeId);
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const eventRow = (event: (typeof events)[number]) => {
    const existing = event.existing;
    const inherited = existing && owner && !ownsUiEventGraph(project, existing.g, owner);
    return <div key={event.id} className="ui-inspector-event-row" title={compact ? event.description : undefined}>
      <span>{event.label}</span><button type="button" className="small-button" disabled={!owner || !onOpenGraph || event.type === 'eventClick' && component.clickMode === 'replace' && !existing} onClick={() => openEvent(event)} aria-label={event.command}>{existing ? '编辑事件' : '添加事件'}</button>
      {!compact && event.description && <small className="ui-inspector-event-description">{event.description}</small>}
      {inherited && <div className="ui-inspector-event-inherited"><span>来自{existing.g.uiInstanceId === 'base' ? '基础界面' : existing.g.uiInstanceId ? '上级方案' : '共用蓝图'}；编辑会影响使用它的内容。</span><button type="button" className="text-button" disabled={!onOpenGraph} onClick={() => openEvent(event, true)}>为{owner!.startsWith('ui:') ? '当前方案' : '当前页面'}添加事件</button></div>}
    </div>;
  };
  const inactiveEvents = owner ? uiPageGraphs(project, owner).flatMap(graph => graph.nodes.filter(node => [...(recordList ? ['eventClick'] : []), 'eventValueChanged', 'eventTextCommitted', 'eventButton', 'eventImage', 'eventVideo', 'eventSpine'].includes(node.type) && node.properties.componentId === component.id && !events.some(event => event.type === node.type && (event.trigger === undefined || event.trigger === node.properties.trigger))).map(node => ({ graph, node }))) : [];
  const showEvent = <UiBoundGraphField label="显示事件蓝图" hint="控件所在页面显示时执行一次；不随显示条件反复触发。" project={project} value={component.events?.onShow} onChange={value => edit(target => { target.events = { ...target.events, onShow: value }; })} onOpenGraph={onOpenGraph} />;
  return <div className="ui-inspector-interaction">
    {notice && <p role="alert" className="ui-field-help">{notice}</p>}
    {button && <>
      {recordList ? <div className="ui-inspector-click" role="group" aria-label="本行操作">
        <Field label="点击本行"><select aria-label="本行操作" value={component.recordAction ?? ''} onChange={event => edit((target, draft) => { target.recordAction = event.target.value === 'activate' ? 'activate' : undefined; if (target.recordAction) requireProjectFormat(draft, 12); }, { separate: true })}>
          <option value="">不执行操作</option>
          {recordList.action && <option value={recordList.action.id}>{recordList.action.name}</option>}
        </select></Field>
        <p className="ui-click-action-description">{recordList.action?.description ?? '此列表暂不提供记录操作。'} 行内按钮独立处理悬停、按压与键盘选择。</p>
        {(component.action || component.blueprintId || component.events?.beforeClick || component.events?.onClick || component.events?.onShow || component.scriptBehaviors?.length || component.shortcut) && <p role="alert">本行按钮仍有普通动作或蓝图，请先移除这些旧绑定；它们不能作为每行独立操作执行。</p>}
        {(component.action || component.blueprintId || component.events || component.scriptBehaviors?.length || component.shortcut) && <button type="button" className="small-button" onClick={() => edit(target => { delete target.action; delete target.blueprintId; delete target.events; delete target.scriptBehaviors; delete target.shortcut; }, { separate: true })}>清除本行按钮的普通动作与挂载</button>}
      </div> : <div className="ui-inspector-click" role="group" aria-label="点击操作">
      {!actionDriven && <><Field label="点击动作" hint={actionInfo ? actions.includes(component.action!) ? actionInfo.description : '原动作已保留，当前页面不可用。请选择其他动作，或恢复相应页面。' : '选择内置动作，或添加下方的点击事件执行自定义蓝图。'}><select aria-label="点击动作" value={component.action ?? ''} onChange={event => edit(target => {
        target.action = event.target.value as UiComponent['action'] || undefined;
        if (target.action === 'setPlayerPreference') { target.preference ??= 'musicVolume'; target.preferenceValue ??= preferenceInfo(project, target.preference).initial; delete target.parameterId; }
      }, { separate: true })}>
        <option value="" data-option-description="不执行内置动作；保留已有点击事件的设置。">不执行内置动作</option>
        {component.action && !actions.includes(component.action) && <option value={component.action} data-option-description="原动作保留，当前页面不可用；可重新选择其他动作。" disabled>{actionInfo && actionInfo.name}（当前页面不可用）</option>}
        {actionGroups.map(group => <optgroup key={group.name} label={group.name}>{group.actions.map(action => <option value={action} key={action} data-option-description={uiActionInfo[action].description}>{uiActionInfo[action].name}</option>)}</optgroup>)}
      </select></Field>
      {!compact && <p className="ui-click-action-description">{actionInfo ? actions.includes(component.action!) ? actionInfo.description : '原动作已保留，当前页面不可用。请选择其他动作，或恢复相应页面。' : '可直接选择内置动作；自定义逻辑可添加下方的点击事件。'}</p>}
      {component.action === 'blueprint' && <UiBoundGraphField label="调用蓝图" project={project} value={component.blueprintId} onChange={value => edit(target => { target.blueprintId = value; })} onOpenGraph={onOpenGraph} empty="选择蓝图" />}
      <UiPreferenceFields project={project} component={component} edit={edit} assetUrl={assetUrl} section="interaction" onParameter={onParameter} />
      </>}
      {primaryEvents.length > 0 && <div className="ui-inspector-events" aria-label="控件事件">{primaryEvents.map(eventRow)}</div>}
      {clickSteps > 1 && <UiPropertyGroup id="interaction-click-order" className="ui-inspector-click-order" title="点击执行顺序" summary={clickSteps + ' 项'} searchKeywords="按钮执行顺序 点击事件 绑定事件 主操作 页面接入">
        <ol aria-label="按钮执行顺序">{handlers.map((handler, index) => {
          const graph = projectGraphs(project).find(item => item.id === handler.graphId), node = graph?.nodes.find(item => item.id === handler.nodeId);
          return <li key={handler.graphId + ':' + (handler.nodeId ?? index)}><span>{{ beforeClick: '页面接入', event: '点击事件', callback: '绑定事件', action: '主操作' }[handler.source]}：</span><button type="button" className="text-button" disabled={!graph || !onOpenGraph} onClick={() => graph && onOpenGraph?.(graph.id, node?.id)}>{graph ? node?.name ?? graph.name : '蓝图已删除'}</button></li>;
        })}{drivenAction ? <li>主操作：{drivenAction.label}（页面控制器）</li> : component.action && component.action !== 'blueprint' && <li>主操作：{uiActionInfo[component.action].name}</li>}</ol>
        <p className="muted ui-field-help">按顺序开始执行；含等待或打开页面的事件仍遵守其原有流程。</p>
      </UiPropertyGroup>}
      {!actionDriven && clickSteps > 1 && handlers.some(handler => handler.source === 'event' || handler.source === 'callback') && component.action && actions.includes(component.action) && <p className="ui-click-action-description">点击事件先执行，再执行上方动作；事件关闭页面或中断流程时，后续动作不再执行。可展开“点击执行顺序”查看。</p>}
      {component.clickMode === 'replace' && <p className="muted ui-field-help">原点击事件已停用；页面接入入口和主操作仍会执行。可在下方“已有蓝图与流程出口”恢复。</p>}
      </div>}
      <UiConfirmBeforeClick key={component.id} project={project} component={component} edit={edit} />
      {!compact && sounds}
    </>}
    {!button && <UiPreferenceFields project={project} component={eventComponent} edit={edit} assetUrl={assetUrl} section="interaction" onParameter={onParameter} controllerDriven={!!controlledInput} />}
    {!button && primaryEvents.length > 0 && <div className="ui-inspector-events" aria-label="控件事件">{primaryEvents.map(eventRow)}</div>}
    {!compact && extraEvents.length > 0 && <UiPropertyGroup id="interaction-button-events" title="其他触发时机" searchKeywords={['鼠标 更多按钮事件', ...extraEvents.map(event => `${event.label} ${event.command}`)]}>{extraEvents.map(eventRow)}<p className="muted ui-field-help">按钮接受 Enter／空格确认时，也依次触发按下、松开、点击；快捷键组件的按键只触发点击。</p></UiPropertyGroup>}
    {!button && !compact && uiControlValueType(project, eventComponent) && <p className="muted ui-field-help">值改变事件由玩家输入触发；蓝图赋值不会伪造玩家操作。</p>}
    {(button || uiControlValueType(project, eventComponent)) && <Field label="允许玩家操作" uiProperty="enabled"><input aria-label="允许玩家操作" type="checkbox" checked={!component.disabled} onChange={event => edit(target => { target.disabled = !event.target.checked; })} /></Field>}
    {includeVisibility && <UiInspectorVisibilityRule project={project} component={component} edit={edit} />}
    {compact ? <UiPropertyGroup id={`interaction-more-${component.id}`} title="音效、提示、快捷键与更多" searchKeywords={['声音反馈 点击音效 悬停音效 悬停提示 快捷键 鼠标 其他触发时机 可操作条件 选中状态条件 已有蓝图 流程图出口 在页面流程图中显示此出口', ...extraEvents.map(event => `${event.label} ${event.command}`)]}>
      {sounds}
      {extraSecondary}
      {extraEvents.length > 0 && <UiPropertyGroup id="interaction-button-events" title="其他触发时机" searchKeywords={['鼠标 更多按钮事件', ...extraEvents.map(event => `${event.label} ${event.command}`)]}>{extraEvents.map(eventRow)}</UiPropertyGroup>}
      {(button || uiControlValueType(project, eventComponent)) && <UiConditionRule project={project} component={component} field="enabledWhen" edit={edit} />}
      {button && <UiConditionRule project={project} component={component} field="selectedWhen" edit={edit} />}
      {!button && !recordList && showEvent}
      {!button && recordList && component.events?.onShow && <p role="alert">行模板不能绑定显示事件蓝图。<button type="button" className="text-button" onClick={() => edit(target => { if (target.events) delete target.events.onShow; }, { separate: true })}>移除行模板的显示事件</button></p>}
      {(!recordList && button || inactiveEvents.length > 0) && <UiPropertyGroup id="interaction-existing-graphs" title={button ? '已有蓝图与流程出口' : '当前绑定不适用的事件'} summary={button && (component.events?.beforeClick || component.events?.onClick || component.events?.onShow) ? '已绑定' : undefined} searchKeywords={[
        button ? '已有蓝图绑定 高级事件 按钮页面接入入口 原点击事件模式 停用原点击事件 点击事件蓝图 显示事件蓝图' : '',
        button && owner ? `${flowExitChoices} ${flowExitName} 在页面流程图中显示此出口` : '', ...(inactiveEvents.length ? ['当前绑定不适用的事件', ...inactiveEvents.map(({ node }) => node.name)] : []),
      ]}>
        {button && !recordList && <>
          <UiBoundGraphField label="页面接入入口" ariaLabel="按钮页面接入入口" hint="先执行此入口，再执行点击事件和主操作。" project={project} value={component.events?.beforeClick} onChange={value => edit(target => { target.events = { ...target.events, beforeClick: value }; })} onOpenGraph={onOpenGraph} />
          <Field label="原点击事件"><select aria-label="原点击事件模式" value={component.clickMode ?? 'append'} onChange={event => edit(target => { target.clickMode = event.target.value as 'append' | 'replace'; })}><option value="append">执行点击事件，再执行主操作</option><option value="replace">停用原点击事件，保留接入与主操作</option></select></Field>
          <UiBoundGraphField label="点击事件蓝图" hint={component.clickMode === 'replace' ? '引用保留，当前停用。切回执行点击事件后恢复。' : '在页面点击事件之后、主操作之前执行。'} disabled={component.clickMode === 'replace'} project={project} value={component.events?.onClick} onChange={value => edit(target => { target.events = { ...target.events, onClick: value }; })} onOpenGraph={onOpenGraph} />
        </>}
        {button && !recordList && showEvent}
        {inactiveEvents.length > 0 && <div className="ui-inspector-inactive-events">{button && <strong>当前绑定不适用的事件</strong>}{inactiveEvents.map(({ graph, node }) => <button key={node.id} type="button" className="text-button" disabled={!onOpenGraph} onClick={() => onOpenGraph?.(graph.id, node.id)}>{node.name}</button>)}<p className="muted ui-field-help">事件保留在原蓝图中；更换控件来源后可能重新适用。</p></div>}
        {button && !recordList && owner && <UiFlowExitFields project={project} component={component} pageId={owner} edit={edit} />}
        {button && component.nativeSlot && <p className="muted ui-field-help">此控件替代原系统按钮。修改点击行为后，系统按钮的位置仍由此控件占用。</p>}
      </UiPropertyGroup>}
    </UiPropertyGroup> : <>
      {(button || uiControlValueType(project, eventComponent)) && <UiConditionRule project={project} component={component} field="enabledWhen" edit={edit} />}
      {button && <UiConditionRule project={project} component={component} field="selectedWhen" edit={edit} />}
      {!button && sounds}
      {!button && !recordList && showEvent}
      {!button && recordList && component.events?.onShow && <p role="alert">行模板不能绑定显示事件蓝图。<button type="button" className="text-button" onClick={() => edit(target => { if (target.events) delete target.events.onShow; }, { separate: true })}>移除行模板的显示事件</button></p>}
      {(!recordList && button || inactiveEvents.length > 0) && <UiPropertyGroup id="interaction-existing-graphs" title={button ? '已有蓝图与流程出口' : '当前绑定不适用的事件'} summary={button && (component.events?.beforeClick || component.events?.onClick || component.events?.onShow) ? '已绑定' : undefined} searchKeywords={[
      button ? '已有蓝图绑定 高级事件 按钮页面接入入口 原点击事件模式 停用原点击事件 点击事件蓝图 显示事件蓝图' : '',
      button && owner ? `${flowExitChoices} ${flowExitName} 在页面流程图中显示此出口` : '', ...(inactiveEvents.length ? ['当前绑定不适用的事件', ...inactiveEvents.map(({ node }) => node.name)] : []),
    ]}>
      {button && !recordList && <>
        <UiBoundGraphField label="页面接入入口" ariaLabel="按钮页面接入入口" hint="先执行此入口，再执行点击事件和主操作。" project={project} value={component.events?.beforeClick} onChange={value => edit(target => { target.events = { ...target.events, beforeClick: value }; })} onOpenGraph={onOpenGraph} />
        <Field label="原点击事件"><select aria-label="原点击事件模式" value={component.clickMode ?? 'append'} onChange={event => edit(target => { target.clickMode = event.target.value as 'append' | 'replace'; })}><option value="append">执行点击事件，再执行主操作</option><option value="replace">停用原点击事件，保留接入与主操作</option></select></Field>
        <UiBoundGraphField label="点击事件蓝图" hint={component.clickMode === 'replace' ? '引用保留，当前停用。切回执行点击事件后恢复。' : '在页面点击事件之后、主操作之前执行。'} disabled={component.clickMode === 'replace'} project={project} value={component.events?.onClick} onChange={value => edit(target => { target.events = { ...target.events, onClick: value }; })} onOpenGraph={onOpenGraph} />
      </>}
      {button && !recordList && showEvent}
      {inactiveEvents.length > 0 && <div className="ui-inspector-inactive-events">{button && <strong>当前绑定不适用的事件</strong>}{inactiveEvents.map(({ graph, node }) => <button key={node.id} type="button" className="text-button" disabled={!onOpenGraph} onClick={() => onOpenGraph?.(graph.id, node.id)}>{node.name}</button>)}<p className="muted ui-field-help">事件保留在原蓝图中；更换控件来源后可能重新适用。</p></div>}
      {button && !recordList && owner && <UiFlowExitFields project={project} component={component} pageId={owner} edit={edit} />}
      {button && component.nativeSlot && <p className="muted ui-field-help">此控件替代原系统按钮。修改点击行为后，系统按钮的位置仍由此控件占用。</p>}
    </UiPropertyGroup>}
    </>}
  </div>;
}

function UiBoundGraphField({ project, label, ariaLabel = label, hint, value, onChange, onOpenGraph, disabled, empty = '不执行' }: { project: Project; label: string; ariaLabel?: string; hint?: string; value?: string; onChange: (id?: string) => void; onOpenGraph?: OpenGraph; disabled?: boolean; empty?: string }) {
  const graphs = blueprintResources(project), existing = projectGraphs(project).find(graph => graph.id === value);
  return <Field label={label} hint={hint}><div className="ui-inspector-graph-field"><select aria-label={ariaLabel} value={value ?? ''} disabled={disabled} onChange={event => onChange(event.target.value || undefined)}>
    <option value="">{empty}</option>{value && !graphs.some(graph => graph.id === value) && <option value={value} disabled>{existing ? existing.name + '（当前引用）' : '蓝图已删除'}</option>}{graphs.map(graph => <option key={graph.id} value={graph.id}>{graph.name}</option>)}
  </select>{existing && onOpenGraph && <button type="button" className="small-button" aria-label={'打开' + label} onClick={() => onOpenGraph(existing.id)}>打开</button>}</div></Field>;
}

/** The same condition editor can live in the common display group without
 * duplicating a rule or changing its draft/apply/undo behavior. */
export function UiInspectorVisibilityRule({ project, component, edit, includeToggle }: { project: Project; component: UiComponent; edit: EditComponent; includeToggle?: boolean }) {
  const showSwitches = useShowComponentSwitches();
  return <>
    {(includeToggle ?? showSwitches) && <Field label="游戏中显示" uiProperty="visible" hint="控制游戏中的默认显示状态。关闭显示不会停用对象的逻辑；可关联参数或设置显示条件。">
      <input aria-label="游戏中显示" type="checkbox" checked={component.visible !== false} onChange={event => {
        const visible = event.currentTarget.checked;
        edit((target, draft) => {
          if (target.propertyControls?.visible) return;
          if (setUiAuthorState(target, 'visible', visible) && !visible) requireProjectFormat(draft, uiConfirmationProjectFormat);
        }, { separate: true });
      }} />
    </Field>}
    <UiConditionRule project={project} component={component} field="visibleWhen" edit={edit} />
  </>;
}

function UiConditionRule({ project, component, field, edit }: { project: Project; component: UiComponent; field: 'visibleWhen' | 'enabledWhen' | 'selectedWhen'; edit: EditComponent }) {
  const [draft, setDraft] = useState<Condition>();
  useEffect(() => setDraft(undefined), [component.id]);
  const condition = component[field], value = condition ?? draft;
  const label = { visibleWhen: '显示', enabledWhen: '可操作', selectedWhen: '选中状态' }[field];
  const inherited = field === 'visibleWhen' ? component.visible === false ? '默认隐藏' : '始终显示' : field === 'enabledWhen' ? component.disabled ? '已手动禁用' : '允许时可操作' : '跟随按钮功能';
  const description = condition ? uiConditionDescription(project, condition) : inherited;
  const property = ({ visibleWhen: 'visible', enabledWhen: 'enabled', selectedWhen: 'selected' } as const)[field];
  const propertyControl = uiPropertyControlFor(project, component, property)?.control;
  const parameter = propertyControl && project.variables.find(variable => variable.id === propertyControl.parameterId);
  const summary = propertyControl ? `${propertyControl.mode === 'sync' ? '同步' : '跟随'}：${parameter?.name ?? '参数已删除'}` : description;
  // A record's value is offered only to the controls of a row of its list.
  const siblings = useMemo(() => uiRepeatSiblings(project, component.id), [project, component.id]);
  const readable = (variable: Variable) => !uiRepeatDataProblem(project, siblings, component, variable.id);
  const first = project.variables.find(readable);
  return <UiPropertyGroup id={'interaction-condition-' + field} className="ui-inspector-condition" title={label + '条件'} summary={summary} searchKeywords={[
    field, property, '参数 规则', field === 'visibleWhen' ? '显示状态' : field === 'enabledWhen' ? '启用 禁用' : '选中条件',
    `${condition ? '清除' : draft ? '应用' : '添加'}${label}条件`, value ? '条件组合方式 状态比较 全部满足 任一满足 不满足' : '', draft && !condition ? '取消' : '',
  ]}>
    {field === 'selectedWhen' && <Field label="选中状态" uiProperty={property} hint="默认由下方条件或控件功能决定；也可右键指定参数。"><span>{description}</span></Field>}
    {propertyControl && <p className="muted ui-field-help">当前{label}状态由关联参数决定；下面的默认条件已保留，恢复默认设置后生效。</p>}
    {value ? <>
      {condition && field === 'enabledWhen' && <p className="muted ui-field-help">{description}{component.disabled ? '；默认设置中，此控件仍处于手动禁用状态。' : ''}</p>}
      {condition && field === 'selectedWhen' && !propertyControl && <p className="muted ui-field-help">此条件会替代按钮功能自身的选中规则。</p>}
      <ConditionEditor project={project} condition={value} groupBySet readable={readable} onChange={next => condition ? edit(target => { target[field] = next; }) : setDraft(next)} />
      {condition ? <button type="button" className="text-button" onClick={() => { edit(target => { delete target[field]; }, { separate: true }); setDraft(undefined); }}>清除{label}条件</button> : <div className="button-row"><button type="button" className="small-button" onClick={() => { edit(target => { target[field] = value; }, { separate: true }); setDraft(undefined); }}>应用{label}条件</button><button type="button" className="text-button" onClick={() => setDraft(undefined)}>取消</button></div>}
    </> : <><p className="muted ui-field-help">{field === 'enabledWhen' ? inherited + '。' : ''}{field === 'selectedWhen' ? '只有需要自定义选中规则时才添加条件。' : '需要满足特定参数状态时，可以添加条件。'}</p><button type="button" className="small-button" disabled={!first} onClick={() => first && setDraft({ kind: 'compare', variableId: first.id, operator: 'eq', value: first.initial })}>添加{label}条件</button>{!first && <p className="muted ui-field-help">先在参数集中添加参数。</p>}</>}
  </UiPropertyGroup>;
}

function UiFlowExitFields({ project, component, pageId, edit }: { project: Project; component: UiComponent; pageId: string; edit: EditComponent }) {
  const actual = uiPageFlowEvents(project, pageId).find(event => event.componentId === component.id);
  const hasName = !!(actual || component.flowEvent?.name);
  return <UiPropertyGroup id="interaction-flow-exit" title="在页面流程图中显示此出口" summary={actual ? '已显示' : '未显示'} searchKeywords={[flowExitChoices, '在页面流程图中显示此出口', hasName ? flowExitName : '']}>
    <Field label="在页面流程图中显示此出口" hint="自动根据真实导航行为决定；手动禁用的按钮默认不显示。"><select aria-label="按钮流程图出口" value={component.flowEvent?.visible === undefined ? 'auto' : component.flowEvent.visible ? 'show' : 'hide'} onChange={event => edit(target => { target.flowEvent = { ...target.flowEvent, visible: event.target.value === 'auto' ? undefined : event.target.value === 'show' }; })}><option value="auto">自动判断</option><option value="show">公开为流程图出口</option><option value="hide">只在页面内部使用</option></select></Field>
    {hasName && <Field label="出口名称"><input aria-label={flowExitName} maxLength={120} placeholder={component.name || component.text || '沿用按钮名称'} value={component.flowEvent?.name ?? ''} onChange={event => edit(target => { target.flowEvent = { ...target.flowEvent, name: event.target.value || undefined }; })} /></Field>}
    {actual?.problem && <p className="muted ui-field-help">{actual.problem}</p>}
  </UiPropertyGroup>;
}
