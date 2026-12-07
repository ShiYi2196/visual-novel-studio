import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { Condition, Project, UiComponent, Variable } from '../core/model';
import { setUiAuthorState } from '../core/ui-author-state';
import { blueprintResources, projectGraphs } from '../core/project-resources';
import { uiActionGroups, uiActionInfo } from '../core/ui-action-authoring';
import { localButtonActionCandidate, moveActionToButton } from '../core/ui-local-button-action';
import { findUiControlEvent, ownsUiEventGraph, uiPageGraphs } from '../core/ui-logic';
import { uiControlValueType } from '../core/ui-control-events';
import { uiPropertyControlFor } from '../core/ui-property-control';
import { uiRepeatDataProblem, uiRepeatSiblings, uiRepeatSource } from '../core/ui-repeat';
import { gameListEntry } from '../core/game-data';
import { requireProjectFormat, uiConfirmationProjectFormat } from '../core/project-format';
import { ensureUiInspectorEvent, uiClickHandlerHasContent, uiConditionDescription, uiInspectorControlEvents, uiInspectorInteractionSummary as legacyInteractionSummary, uiInspectorPageId, type UiInspectorControlEvent } from '../core/ui-inspector-interaction';
import { uiPageFlowEvents } from '../core/ui-page-flow';
import { preferenceInfo } from '../core/preferences';
import { uiHasInteractionSounds } from '../core/ui-sound';
import { uiClickExecutionSteps, type UiClickExecutionStep } from '../core/ui-component-click-order';
import { findUiClickPlan, uiButtonClickPlan, uiClickStepLabel } from '../core/ui-click-steps';
import { UiClickSteps } from './UiClickSteps';
import { NewGameFields } from './NewGameFields';
import { UiInteractionSoundGroup } from './UiButtonBehaviorFields';
import { ConditionEditor, Field } from './components';
import { UiPreferenceFields } from './PlayerPreferences';
import { UiPropertyGroup } from './UiPropertyGroup';
import { useShowComponentSwitches } from './UiComponentSwitches';
import type { Commit, EditUiComponent as EditComponent } from './editor';
import type { AssetUrl } from './StageEditor';
import { UiPageControllerLinkNotice, type UiInspectorSelectSource, type UiPageControllerLink } from './UiPageControllerInspector';
import './ui-control-authoring.css';

export function uiInspectorInteractionSummary(project: Project, component: UiComponent, pageId?: string, includeVisibility = true) {
  const stack = component.kind === 'button' && uiButtonClickPlan(project.ui, component);
  if (!stack) return legacyInteractionSummary(project, component, pageId, includeVisibility);
  if (stack.mount.enabled === false) return '旧点击操作已停用';
  if (!stack.plan) return '点击操作引用失效';
  const steps = stack.plan.steps;
  if (!steps.length) return '无操作';
  if (steps.length > 1) return `${steps.length} 项点击操作`;
  const step = steps[0];
  return step.kind === 'builtin' ? uiActionInfo[step.action].name : step.kind === 'plan' ? findUiClickPlan(project.ui, step.planId)?.name ?? '旧步骤调用' : uiClickStepLabel(project, step);
}

export function uiInspectorClickExecutionSteps(project: Project, pageId: string, component: UiComponent) {
  const clickPlan = uiButtonClickPlan(project.ui, component);
  const hasPlanOperations = clickPlan?.mount.enabled !== false && clickPlan?.plan?.steps.some(step => step.enabled !== false);
  return uiClickExecutionSteps(project, pageId, component.id).filter(step => (step.source !== 'clickPlan' || hasPlanOperations)
    && (step.source !== 'event' || !step.graphId || uiClickHandlerHasContent(project, { ...step, source: 'event', graphId: step.graphId })));
}

type OpenGraph = (graphId: string, nodeId?: string) => void;
const clickSourceNames: Record<UiClickExecutionStep['source'], string> = { component: '自定义组件', beforeClick: '页面接入', event: '点击事件图', callback: '绑定事件', action: '主操作', pageLogic: '页面逻辑', clickPlan: '点击操作' };
const flowExitChoices = '按钮流程图出口 自动判断 公开为流程图出口 只在页面内部使用';
const flowExitName = '按钮流程图出口名称';

export function UiInspectorInteraction({ project, component, pageId, edit, commit, assetUrl, onOpenGraph, onOpenDefinition, onSelectComponent, onParameter, includeVisibility = true, controllerLinks = [], controlledInput, compact = false, extraSecondary }: {
  project: Project; component: UiComponent; pageId?: string; edit: EditComponent; commit: Commit; assetUrl: AssetUrl; onOpenGraph?: OpenGraph; onParameter?: (id: string) => void;
  onOpenDefinition?: OpenGraph;
  includeVisibility?: boolean;
  onSelectComponent?: UiInspectorSelectSource;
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
  const events = uiInspectorControlEvents(project, eventComponent, owner).map(event => {
    const existing = owner ? findUiControlEvent(project, owner, component.id, event.type, event.trigger) : undefined;
    return { ...event, existing, command: `${existing ? '编辑' : '添加'}${event.label}事件` };
  });
  const primaryEvents = events.filter(event => event.type !== 'eventButton');
  const extraEvents = events.filter(event => event.type === 'eventButton');
  const actionGroups = uiActionGroups(project, component, owner), actions = actionGroups.flatMap(group => group.actions);
  const actionInfo = component.action && uiActionInfo[component.action];
  const clickAttachment = button ? uiButtonClickPlan(project.ui, component) : undefined;
  const clickOrder = useMemo(() => owner && button ? uiInspectorClickExecutionSteps(project, owner, component) : [], [project, owner, button, component]);
  const clickEvent = primaryEvents.find(event => event.type === 'eventClick');
  const openEvent = (event: UiInspectorControlEvent, independent = false) => {
    if (!owner || !onOpenGraph) return false;
    try {
      const existing = !independent && findUiControlEvent(project, owner, component.id, event.type, event.trigger);
      if (existing) { onOpenGraph(existing.g.id, existing.n.id); return true; }
      let graphId = '', nodeId = '';
      const result = commit('添加控件' + event.label + '事件', draft => { ({ graphId, nodeId } = ensureUiInspectorEvent(draft, component, event.id, owner, independent)); }, { separate: true });
      if (graphId && result !== false) { onOpenGraph(graphId, nodeId); return true; }
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
    return false;
  };
  const eventRow = (event: (typeof events)[number], inClickList = false) => {
    const existing = event.existing;
    const inherited = existing && owner && !ownsUiEventGraph(project, existing.g, owner);
    return <div key={event.id} className={inClickList ? 'ui-click-steps-external-row' : 'ui-inspector-event-row'} title={compact || inClickList ? event.description : undefined}>
      <span>{event.label}</span><button type="button" className={inClickList ? 'icon-button' : 'small-button'} disabled={!owner || !onOpenGraph || event.type === 'eventClick' && component.clickMode === 'replace' && !existing} onClick={() => openEvent(event)} aria-label={event.command} title={inClickList ? event.command : undefined}>{inClickList ? <ArrowUpRight size={13} aria-hidden="true" /> : existing ? '编辑事件' : '添加事件'}</button>
      {!compact && !inClickList && event.description && <small className="ui-inspector-event-description">{event.description}</small>}
      {inherited && <div className="ui-inspector-event-inherited"><span>来自{existing.g.uiInstanceId === 'base' ? '基础界面' : existing.g.uiInstanceId ? '上级方案' : '共用蓝图'}；编辑会影响使用它的内容。</span><button type="button" className="text-button" disabled={!onOpenGraph} onClick={() => openEvent(event, true)}>为{owner!.startsWith('ui:') ? '当前方案' : '当前页面'}添加事件</button></div>}
    </div>;
  };
  const graphForSource = (step: UiClickExecutionStep) => step.instanceId ? onOpenDefinition ?? onOpenGraph : onOpenGraph;
  const openClickSource = (step: UiClickExecutionStep) => {
    if (step.source === 'pageLogic' && step.ownerId && onSelectComponent) onSelectComponent(step.ownerId, step.instanceId ? `script-behavior-${step.instanceId}` : 'page-controller', drivenAction?.route);
    else if (step.graphId) graphForSource(step)?.(step.graphId, step.nodeId);
    else if (step.ownerId) onSelectComponent?.(step.ownerId);
  };
  const canOpenClickSource = (step: UiClickExecutionStep) => !!(step.source === 'pageLogic' && step.ownerId && onSelectComponent) || (step.graphId ? !!graphForSource(step) : !!step.ownerId && !!onSelectComponent);
  const external = clickOrder.filter(step => step.source !== 'action' && step.source !== 'clickPlan');
  const routedStep = external.find(step => step.source === 'pageLogic');
  const onlyRoute = !!routedStep && clickOrder.length === 1 && !component.confirmBeforeClick;
  const localAction = useMemo(() => onlyRoute && owner && drivenAction && drivenAction.owner.id === component.objectId
    ? localButtonActionCandidate(project, owner, component.id)?.action : undefined, [onlyRoute, owner, drivenAction, project, component]);
  const addClickEvent = clickEvent && !clickEvent.existing && onOpenGraph && component.clickMode !== 'replace' ? () => openEvent(clickEvent) : undefined;
  const openClickEvent = clickEvent && onOpenGraph && (clickEvent.existing || component.clickMode !== 'replace') ? () => openEvent(clickEvent) : undefined;
  const routeRow = (step: UiClickExecutionStep) => {
    const label = step.inactive ? step.fallback ?? '无操作' : step.label;
    return <div className="ui-click-route">
      {onlyRoute && <span className="ui-click-route-trigger">点击时</span>}
      <strong>{label}</strong>
      {canOpenClickSource(step) && <button type="button" className="text-button" aria-label={`查看${step.label}的来源`} title={`查看${step.ownerName ?? step.label}的配置`} onClick={() => openClickSource(step)}><span><span className="ui-click-route-verb">查看</span>来源</span><ArrowUpRight size={12} aria-hidden="true" /></button>}
      {localAction && owner && <button type="button" className="text-button" title="保留相同动作，移除本对象只连接此按钮的旧接线。可撤销。" onClick={() => {
        try { commit('改为按钮自身操作', draft => moveActionToButton(draft, owner, component.id, localAction), { separate: true }); }
        catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
      }}>改为按钮自身操作</button>}
      {step.inactive ? <small>「{step.label}」暂停 · {step.inactive}</small> : drivenAction?.inactive && <small>{drivenAction.inactive}</small>}
    </div>;
  };
  const clickEntries = external.length > 0 ? external.map(step => <li key={step.id} data-ui-click-external={step.source}>
    {step.source === 'pageLogic' ? routeRow(step) : <div className="ui-click-source-row">
      <span>{clickSourceNames[step.source]}</span><button type="button" className="ui-click-source-link" disabled={!canOpenClickSource(step)} aria-label={`打开${clickSourceNames[step.source]}：${step.label}`} title={step.inactive ?? `${step.label}，在下方动作之前执行`} onClick={() => openClickSource(step)}><span>{step.label}</span><ArrowUpRight size={13} aria-hidden="true" /></button>
      {step.inactive && <small role="status">{step.inactive}</small>}
      {step.source === 'event' && step.graphId && owner && (() => {
        const graph = projectGraphs(project).find(graph => graph.id === step.graphId);
        return graph && !ownsUiEventGraph(project, graph, owner) && <small>来自{graph.uiInstanceId === 'base' ? '基础界面' : graph.uiInstanceId ? '上级方案' : '共用蓝图'}，编辑会影响其他使用者。{clickEvent && <button type="button" className="text-button" disabled={!onOpenGraph} onClick={() => openEvent(clickEvent, true)}>为{owner.startsWith('ui:') ? '当前方案' : '当前页面'}添加事件</button>}</small>;
      })()}
    </div>}
  </li>) : undefined;
  const actionEditor = !actionDriven && !clickAttachment && (!clickEntries || !!component.action) && <>
    <Field label="点击时" title={actionInfo ? actions.includes(component.action!) ? actionInfo.description : '原动作已保留，当前页面不可用。' : undefined}><select aria-label="点击动作" data-popup-result={component.action === 'confirmYes' || component.action === 'confirmNo' || undefined} value={component.action ?? ''} onChange={event => edit(target => {
      target.action = event.target.value as UiComponent['action'] || undefined;
      if (target.action !== 'start') delete target.newGame;
      if (target.action === 'setPlayerPreference') { target.preference ??= 'musicVolume'; target.preferenceValue ??= preferenceInfo(project, target.preference).initial; delete target.parameterId; }
    }, { separate: true })}>
      <option value="" data-option-description="不执行内置动作；保留已有点击事件的设置。">无操作</option>
      {component.action && !actions.includes(component.action) && <option value={component.action} data-option-description="原动作保留，当前页面不可用；可重新选择其他动作。" disabled>{actionInfo && actionInfo.name}（当前页面不可用）</option>}
      {actionGroups.map(group => <optgroup key={group.name} label={group.name}>{group.actions.map(action => <option value={action} key={action} data-option-description={uiActionInfo[action].description}>{uiActionInfo[action].name}</option>)}</optgroup>)}
    </select></Field>
    {component.action === 'blueprint' && <UiBoundGraphField label="调用蓝图" project={project} value={component.blueprintId} onChange={value => edit(target => { target.blueprintId = value; })} onOpenGraph={onOpenGraph} empty="选择蓝图" />}
    {component.action === 'start' && <details open={component.newGame ? true : undefined}><summary>新游戏选项</summary><NewGameFields project={project} value={component.newGame} onChange={value => edit(target => { if (value) target.newGame = value; else delete target.newGame; }, { separate: true })} /></details>}
    {component.action === 'setPlayerPreference' && <UiPreferenceFields project={project} component={component} edit={edit} assetUrl={assetUrl} section="interaction" onParameter={onParameter} />}
  </>;
  const inactiveEvents = owner ? uiPageGraphs(project, owner).flatMap(graph => graph.nodes.filter(node => [...(recordList ? ['eventClick'] : []), 'eventValueChanged', 'eventTextCommitted', 'eventButton', 'eventImage', 'eventVideo', 'eventSpine'].includes(node.type) && node.properties.componentId === component.id && !events.some(event => event.type === node.type && (event.trigger === undefined || event.trigger === node.properties.trigger))).map(node => ({ graph, node }))) : [];
  const flowAndInactiveEvents = (!recordList && button || inactiveEvents.length > 0) && <UiPropertyGroup id="interaction-existing-graphs" title={button ? '流程出口与事件诊断' : '当前绑定不适用的事件'} searchKeywords={[
    button && owner ? `${flowExitChoices} ${flowExitName} 在页面流程图中显示此出口` : '', ...(inactiveEvents.length ? ['当前绑定不适用的事件', ...inactiveEvents.map(({ node }) => node.name)] : []),
  ]}>
    {button && component.clickMode === 'replace' && <p className="muted ui-field-help">此旧配置停用原点击事件，保留页面接入与主操作；自定义组件的点击事件仍先执行。</p>}
    {inactiveEvents.length > 0 && <div className="ui-inspector-inactive-events">{button && <strong>当前绑定不适用的事件</strong>}{inactiveEvents.map(({ graph, node }) => <button key={node.id} type="button" className="text-button" disabled={!onOpenGraph} onClick={() => onOpenGraph?.(graph.id, node.id)}>{node.name}</button>)}<p className="muted ui-field-help">事件保留在原蓝图中；更换组件来源后可能重新适用。</p></div>}
    {button && !recordList && owner && <UiFlowExitFields project={project} component={component} pageId={owner} edit={edit} />}
    {button && component.nativeSlot && <p className="muted ui-field-help">此组件替代原系统按钮。修改点击行为后，系统按钮的位置仍由此组件占用。</p>}
  </UiPropertyGroup>;
  return <div className="ui-inspector-interaction">
    {notice && <p role="alert" className="ui-field-help">{notice}</p>}
    {button && <>
      <UiPageControllerLinkNotice links={controllerLinks.filter(link => link.route.kind === 'action' && (recordList || !routedStep || link !== drivenAction))} title="页面控制器" onSelect={onSelectComponent} />
      {recordList ? <div className="ui-inspector-click" role="group" aria-label="本行操作">
        <Field label="点击本行"><select aria-label="本行操作" value={component.recordAction ?? ''} onChange={event => edit((target, draft) => { target.recordAction = event.target.value === 'activate' ? 'activate' : undefined; if (target.recordAction) requireProjectFormat(draft, 12); }, { separate: true })}>
          <option value="">不执行操作</option>
          {recordList.action && <option value={recordList.action.id}>{recordList.action.name}</option>}
        </select></Field>
        <p className="ui-click-action-description">{recordList.action?.description ?? '此列表暂不提供记录操作。'} 行内按钮独立处理悬停、按压与键盘选择。</p>
        {(component.action || component.blueprintId || component.events?.beforeClick || component.events?.onClick || component.events?.onShow || component.scriptBehaviors?.length || component.shortcut) && <p role="alert">本行按钮仍有普通动作或蓝图，请先移除这些旧绑定；它们不能作为每行独立操作执行。</p>}
        {(component.action || component.blueprintId || component.events || component.scriptBehaviors?.length || component.shortcut) && <button type="button" className="small-button" onClick={() => edit(target => { delete target.action; delete target.blueprintId; delete target.events; delete target.scriptBehaviors; delete target.shortcut; }, { separate: true })}>清除本行按钮的普通动作与挂载</button>}
      </div> : <div className="ui-inspector-click">
      {owner ? <UiClickSteps key={JSON.stringify([project.id, project.ui.activeInstanceId, owner, component.id])} project={project} component={component} pageId={owner} commit={commit} attachment={clickAttachment}
        blocked={actionDriven} singleRoute={onlyRoute} primary={actionEditor} prefix={clickEntries} onOpenDefinition={onOpenDefinition ?? onOpenGraph} onOpenEventGraph={onOpenGraph}
        onAddEvent={actionDriven ? undefined : addClickEvent} onOpenClickEvent={openClickEvent} /> : actionEditor}
      </div>}
      {!compact && sounds}
    </>}
    {!button && <UiPreferenceFields project={project} component={eventComponent} edit={edit} assetUrl={assetUrl} section="interaction" onParameter={onParameter} controllerDriven={!!controlledInput} />}
    {!button && primaryEvents.length > 0 && <div className="ui-inspector-events" aria-label="控件事件">{primaryEvents.map(event => eventRow(event))}</div>}
    {!compact && extraEvents.length > 0 && <UiPropertyGroup id="interaction-button-events" title="其他触发时机" searchKeywords={['鼠标 更多按钮事件', ...extraEvents.map(event => `${event.label} ${event.command}`)]}>{extraEvents.map(event => eventRow(event))}<p className="muted ui-field-help">按钮接受 Enter／空格确认时，也依次触发按下、松开、点击；快捷键组件的按键只触发点击。</p></UiPropertyGroup>}
    {!button && !compact && uiControlValueType(project, eventComponent) && <p className="muted ui-field-help">值改变事件由玩家输入触发；蓝图赋值不会伪造玩家操作。</p>}
    {(button || uiControlValueType(project, eventComponent)) && <Field label="允许玩家操作" uiProperty="enabled"><input aria-label="允许玩家操作" type="checkbox" checked={!component.disabled} onChange={event => edit(target => { target.disabled = !event.target.checked; })} /></Field>}
    {includeVisibility && <UiInspectorVisibilityRule project={project} component={component} edit={edit} />}
    {compact && <UiPropertyGroup id={`interaction-more-${component.id}`} title="更多交互设置" searchKeywords={['点击事件图 音效、提示、快捷键与更多 声音反馈 点击音效 悬停音效 悬停提示 快捷键 鼠标 其他触发时机 可操作条件 选中状态条件 已有蓝图 流程图出口 在页面流程图中显示此出口', ...extraEvents.map(event => `${event.label} ${event.command}`)]}>
      {actionDriven && openClickEvent && <button type="button" className="text-button" onClick={openClickEvent}>编辑点击事件图</button>}
      {compact && <>
      {sounds}
      {extraSecondary}
      {extraEvents.length > 0 && <UiPropertyGroup id="interaction-button-events" title="其他触发时机" searchKeywords={['鼠标 更多按钮事件', ...extraEvents.map(event => `${event.label} ${event.command}`)]}>{extraEvents.map(event => eventRow(event))}</UiPropertyGroup>}
      {(button || uiControlValueType(project, eventComponent)) && <UiConditionRule project={project} component={component} field="enabledWhen" edit={edit} />}
      {button && <UiConditionRule project={project} component={component} field="selectedWhen" edit={edit} />}
      {!button && recordList && component.events?.onShow && <p role="alert">行模板不能绑定显示事件蓝图。<button type="button" className="text-button" onClick={() => edit(target => { if (target.events) delete target.events.onShow; }, { separate: true })}>移除行模板的显示事件</button></p>}
      {flowAndInactiveEvents}
      </>}
    </UiPropertyGroup>}
    {!compact && <>
      {actionDriven && openClickEvent && <button type="button" className="text-button" onClick={openClickEvent}>编辑点击事件图</button>}
      {(button || uiControlValueType(project, eventComponent)) && <UiConditionRule project={project} component={component} field="enabledWhen" edit={edit} />}
      {button && <UiConditionRule project={project} component={component} field="selectedWhen" edit={edit} />}
      {!button && sounds}
      {!button && recordList && component.events?.onShow && <p role="alert">行模板不能绑定显示事件蓝图。<button type="button" className="text-button" onClick={() => edit(target => { if (target.events) delete target.events.onShow; }, { separate: true })}>移除行模板的显示事件</button></p>}
      {flowAndInactiveEvents}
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
