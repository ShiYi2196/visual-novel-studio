import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronRight, Film, GitBranch, MousePointer2, Plus, Search } from 'lucide-react';
import type { BlueprintGraph, BlueprintValue, Project, UiAnimationClip, UiComponent } from '../core/model';
import { audioMixerNames } from '../core/audio-source-schema';
import type { BlueprintNodeType } from '../core/blueprint';
import { completionScore } from '../core/text-completion';
import { uiComponentCatalog, type UiComponentEventDefinition } from '../core/ui-component-catalog';
import { uiAnimationActions, uiObjectAnimations, uiPlaybackActions, uiPlaybackMemberKind } from '../core/blueprint-ui-playback';
import { uiPlaybackPlacementHint, uiPlaybackRowProblem } from '../core/ui-player-capabilities';
import { projectUiInputEventComponents, uiControlValueType, uiTextInput } from '../core/ui-control-events';
import { uiControlDefinition } from '../core/ui-control-properties';
import { uiControlValue } from '../core/ui-control-value';
import { findUiControlEvent, ownsUiEventGraph, uiClickHandlers } from '../core/ui-logic';
import { uiAnimationMatchesGraph, uiPageAnimations } from '../core/ui-animation-clips';
import { uiOffersDisplayState } from '../core/ui-author-state';
import { projectGraphs } from '../core/project-resources';
import { UiLibraryHeading, useUiLibrarySections } from './UiLibraryHeading';
import { UiEventDetail, useUiEventSidebar } from './UiEventSidebar';
import { UiGraphVariables } from './UiGraphVariables';
import { BlueprintGameData } from './BlueprintGameData';
import './blueprint-game-data.css';
import { UiPageDataPanel } from './UiPageDataPanel';
import { UiParameterBindings } from './UiParameterBindings';
import { uiComponentTargetLabels } from '../core/ui-component-targets';
import { componentName } from './UiNames';
import { buildUiObjectInventory, uiInstalledComponentType, uiInventoryMatches, uiInventorySearchTerms, type UiObjectInventory } from '../core/ui-object-inventory';
import type { UiEventObject, UiEventObjectDirectory } from '../core/ui-event-objects';
import { UI_EVENT_OBJECT_MIME, uiEventObjectDragReference } from '../core/ui-event-object-drag';
import { resolveUiBlueprintObject, uiBlueprintObjectPage } from '../core/ui-blueprint-object-reference';
import { uiBuiltinDescription } from '../core/ui-builtin-components';
import { uiComponentEvents, uiScriptEventNames } from '../core/ui-script-behaviors';
import { uiClickExecutionSteps, type UiClickExecutionStep } from '../core/ui-component-click-order';
import type { Commit } from './editor';

export type UiDirectoryEventTrigger = UiComponentEventDefinition['trigger'];
interface Props {
  project: Project; components: UiComponent[]; component?: UiComponent; directory: UiEventObjectDirectory;
  pageId: string; graph?: BlueprintGraph; commit: Commit; saving: boolean;
  pageActions?: ReactNode; modules?: ReactNode;
  add(type: BlueprintNodeType, properties?: Record<string, BlueprintValue>): void;
  selectComponent(id?: string): void;
  locateComponent?(id: string): void;
  locate(graphId: string, nodeId?: string): void;
  openDefinition?(graphId: string, nodeId?: string): void;
  design?(): void;
  clickEvent(componentId: string): void; newClickEvent(componentId: string): void;
  controlEvent(componentId: string, type: BlueprintNodeType, trigger?: UiDirectoryEventTrigger, independent?: boolean): void;
  createAnimation(): void; openPageAnimation(id: string): void;
  openAnimationPresets?(): void;
  notice(message: string): void;
}

export function UiEventDirectory(props: Props) {
  const { project, directory, pageId, graph, commit, saving, pageActions, modules, add,
    selectComponent, locate, createAnimation, openPageAnimation, notice } = props;
  const { components, ownerByComponentId } = directory;
  const sidebar = useUiEventSidebar()!;
  const section = useUiLibrarySections();
  const matches = (name: string, extra: string[] = []) => completionScore(name, sidebar.search, extra) > 0;
  const projected = useMemo(() => new Map(projectUiInputEventComponents(project, components).map(control => [control.id, control])), [project, components]);
  const objects = useMemo(() => uiComponentTargetLabels([...directory.rows.values()].map(row => row.object), { showKind: false }).reverse(), [directory]);
  const canReferenceObjects = !!graph && graph.kind === 'ui' && !graph.componentDefinition && ownsUiEventGraph(project, graph, pageId);
  const referenceIds = useMemo(() => new Set(canReferenceObjects ? objects.map(item => item.component.id).filter(id => resolveUiBlueprintObject(components, id)) : []), [canReferenceObjects, components, objects]);
  const inventory = useMemo(() => buildUiObjectInventory(project, pageId, directory), [project, pageId, directory]);
  const activeId = sidebar.active.startsWith('component:') ? sidebar.active.slice('component:'.length) : undefined;
  const activeObject = activeId ? ownerByComponentId.get(activeId) : undefined;
  const selectedObject = props.component && ownerByComponentId.get(props.component.id), detailsObject = activeObject ?? selectedObject;
  const component = selectedObject ? props.component : undefined;
  const detailLabel = detailsObject && objects.find(item => item.component.id === detailsObject.object.id)?.label;
  const selectObject = (id: string) => { if (selectedObject?.object.id !== id) selectComponent(id); sidebar.select('component:' + id, true); };
  const searchTerms = uiInventorySearchTerms(sidebar.search);
  const events = graph?.nodes.filter(node => ['event', 'eventClick', 'eventButton', 'eventValueChanged', 'eventTextCommitted', 'eventImage', 'eventVideo', 'eventSpine', 'eventKey', 'eventTimer', 'eventPage'].includes(node.type)) ?? [];
  const animations = useMemo(() => uiPageAnimations(project, pageId), [project, pageId]);
  const graphKey = 'graph:' + (graph?.id ?? 'none');
  const collapse = (id: string) => sidebar.search.trim() ? { ...section(id), collapsed: false } : section(id);
  useLayoutEffect(() => {
    if (activeObject && activeId !== activeObject.object.id) sidebar.select('component:' + activeObject.object.id);
  }, [activeId, activeObject, sidebar.select]);
  return <aside className="ui-event-library ui-event-directory-content" aria-label="我的界面">
    <div className="search ui-event-directory-search"><Search size={13}/><input aria-label="搜索我的界面" placeholder="搜索对象、组件、事件…" value={sidebar.search} onChange={event => sidebar.setSearch(event.target.value)}/>{sidebar.search && <button type="button" className="text-button" aria-label="清除目录搜索" onClick={() => sidebar.setSearch('')}>×</button>}</div>
    <nav className="ui-event-directory-links" aria-label="事件图设置">
      <button type="button" className="small-button" aria-pressed={sidebar.active === graphKey} onClick={() => sidebar.select(graphKey)}>本图设置</button>
      <button type="button" className="small-button" aria-pressed={sidebar.active === 'bindings'} onClick={() => sidebar.select('bindings')}>属性关联</button>
      {pageActions && <button type="button" className="small-button" aria-pressed={sidebar.active === 'page-settings'} onClick={() => sidebar.select('page-settings')}>页面设置</button>}
    </nav>
    <section data-collapsed={collapse('components').collapsed || undefined}>
      <UiLibraryHeading title="对象" icon={<MousePointer2 size={14}/>} count={objects.length} collapse={collapse('components')}/>
      <div className="ui-event-components" aria-label="当前页面对象">{objects.filter(({ component: object, label }) => {
        const record = inventory.get(object.id);
        return (record && uiInventoryMatches(record, searchTerms)) || matches(label, ['界面对象', record?.detail ?? '', ...(directory.rows.get(object.id)?.members.map(componentName) ?? [])]);
      }).map(({ component: object, label }) => {
        const selected = activeObject?.object.id === object.id;
        const draggable = !saving && referenceIds.has(object.id);
        return <button key={object.id} type="button" data-ui-component-id={object.id} data-ui-event-object-id={object.id} draggable={draggable} title={draggable ? '拖入画布获取界面对象' : undefined} aria-pressed={selected} className={selected ? 'active' : ''}
          onClick={() => selectObject(object.id)} onDragStart={event => {
            if (!draggable) { event.preventDefault(); return; }
            event.dataTransfer.setData(UI_EVENT_OBJECT_MIME, JSON.stringify(uiEventObjectDragReference(project, pageId, object.id)));
            event.dataTransfer.effectAllowed = 'copy';
          }}><span title={label}>{label}</span><small>界面对象</small></button>;
      })}</div>
      {!objects.length && <p>先在设计中创建对象、安装组件，再连接它们的事件。</p>}
    </section>
    <section data-collapsed={collapse('events').collapsed || undefined}>
      <UiLibraryHeading title="事件" icon={<GitBranch size={14}/>} count={events.length} collapse={collapse('events')}><button type="button" className="text-button" aria-label="新增页面事件" disabled={!graph} onClick={() => sidebar.select('new-event')}><Plus size={13}/></button></UiLibraryHeading>
      {events.filter(node => matches(node.type === 'event' ? '页面显示时' : node.name)).map(node => <button type="button" key={node.id} className="ui-event-entry" data-event-node-id={node.id} aria-pressed={sidebar.active === 'node:' + graph!.id + ':' + node.id} onClick={() => locate(graph!.id, node.id)}>{node.type === 'event' && graph?.uiPageId ? '页面显示时' : node.name}</button>)}
      {!events.length && <p>选择对象，给它的组件添加事件，或创建页面事件。</p>}
    </section>
    <section className="ui-animation-list" data-collapsed={collapse('animations').collapsed || undefined}>
      <UiLibraryHeading title="动画" icon={<Film size={14}/>} count={animations.length} collapse={collapse('animations')}><button type="button" className="text-button" aria-label="新建动画" title="新建动画" disabled={saving || (project.ui.animations?.length ?? 0) >= 256} onClick={createAnimation}><Plus size={14}/></button></UiLibraryHeading>
      <div className="ui-event-preset-actions">{props.openAnimationPresets && <button type="button" className="small-button" onClick={props.openAnimationPresets}><Film size={13}/>在设计器浏览预设</button>}<button type="button" className="text-button" disabled={!graph || saving} onClick={() => add('playUiAnimationPreset')}>＋ 播放预设节点</button></div>
      {animations.filter(animation => matches(animation.name)).map(animation => <div key={animation.id} data-ui-animation-id={animation.id}><button type="button" className="text-button" aria-pressed={sidebar.active === 'animation:' + animation.id} title="双击在设计器编辑关键帧；可拖入事件图播放" draggable onDragStart={event => { event.dataTransfer.setData('application/vns-ui-animation', animation.id); event.dataTransfer.effectAllowed = 'copy'; }} onClick={() => sidebar.select('animation:' + animation.id)} onDoubleClick={() => openPageAnimation(animation.id)}>{animation.name}</button></div>)}
    </section>
    <UiPageDataPanel key={pageId} project={project} graph={graph} pageId={pageId} commit={commit} add={add} onNotice={notice} disabled={saving} />
    <UiGraphVariables key={'call/' + (graph?.id ?? 'none') + '/' + pageId} project={project} graph={graph} pageId={pageId} commit={commit} canAddNode={!!graph} add={add} onNotice={notice} disabled={saving} source="call" collapse={collapse('state')}/>
    <UiGraphVariables key={'parameters/' + (graph?.id ?? 'none') + '/' + pageId} project={project} graph={graph} pageId={pageId} commit={commit} canAddNode={!!graph} add={add} onNotice={notice} disabled={saving} source="parameters" collapse={collapse('parameters')}/>
    <BlueprintGameData projectId={project.id} search={sidebar.search} disabled={saving || !graph} add={add} collapse={collapse('gameData')} />
    {modules}
    {detailsObject && <UiEventDetail key={detailsObject.object.id} id={'component:' + detailsObject.object.id} title={detailLabel ?? componentName(detailsObject.object)} kind="界面对象"><ObjectDetails {...props} row={detailsObject} animations={animations} inventory={inventory.get(detailsObject.object.id)} projected={projected} focusedId={component?.id} referenceAllowed={referenceIds.has(detailsObject.object.id)}/></UiEventDetail>}
    {activeId && !activeObject && <UiEventDetail key={sidebar.active} id={sidebar.active} title="对象不可用"><div role="status"><p>当前对象已不存在，或不属于这张事件图。</p><button type="button" className="small-button" onClick={() => sidebar.select(graphKey)}>查看本图设置</button></div></UiEventDetail>}
    <UiEventDetail id="new-event" title="新增页面事件" kind="事件"><p>选择触发时机，再在画布连接要执行的动作。</p><div className="ui-event-detail-actions"><button type="button" className="small-button" disabled={!graph} onClick={() => add('eventKey')}>按键事件</button><button type="button" className="small-button" disabled={!graph} onClick={() => add('eventTimer')}>定时事件</button>{pageId !== project.gameRuntime?.pageId && <button type="button" className="small-button" disabled={!graph} onClick={() => add('eventPage', { pageId, phase: 'closeRequested' })}>生命周期事件</button>}{graph && !graph.nodes.some(node => node.type === 'event') && <button type="button" className="small-button" onClick={() => add('event')}>页面显示事件</button>}</div></UiEventDetail>
    {animations.map(animation => <UiEventDetail key={animation.id} id={'animation:' + animation.id} title={animation.name} kind="页面动画">
      <p>{animation.duration} 秒 · {animation.tracks.length} 条属性轨道</p>
      <button type="button" className="small-button" onClick={() => openPageAnimation(animation.id)}>在设计器编辑关键帧</button>
      <h4>添加播放节点</h4>
      <ClipActions {...{ animation, graph, saving, add }} />
      <p className="ui-field-help">要让其他操作和动画同时开始，请选「立即继续」。</p>
    </UiEventDetail>)}
    <UiEventDetail id="bindings" title="属性关联" kind="组件与参数"><UiParameterBindings embedded disabled={saving} project={project} components={components} pageId={pageId} commit={commit} selectedComponentId={component?.id} onComponentSelect={selectComponent} onGraphChange={id => locate(id)}/></UiEventDetail>
    {pageActions && <UiEventDetail id="page-settings" title="页面设置" kind="当前界面">{pageActions}</UiEventDetail>}
  </aside>;
}

function ClipActions({ animation, graph, saving, add }: Pick<Props, 'graph' | 'saving' | 'add'> & { animation: UiAnimationClip }) {
  if (!graph || !uiAnimationMatchesGraph(animation, graph)) return <p className="ui-field-help">请切换到动画所属页面和方案的事件图。</p>;
  return <div className="ui-event-detail-actions" role="group" aria-label={'关联动画 · ' + animation.name}>
    {uiAnimationActions(animation.id).map(action => <button type="button" key={action.id} className="small-button" disabled={saving}
      title={action.name} aria-label={action.name} onClick={() => add(action.type, action.properties)}>{action.shortName}</button>)}
  </div>;
}

function ObjectDetails(props: Props & { row: UiEventObject; animations: UiAnimationClip[]; inventory?: UiObjectInventory; projected: ReadonlyMap<string, UiComponent>; focusedId?: string; referenceAllowed: boolean }) {
  const { row: { object, members }, projected, inventory, focusedId, project, locateComponent, openDefinition, referenceAllowed, add, pageId, saving } = props;
  const defaultMember = members.find(member => member.kind === 'button' || uiControlValueType(project, projected.get(member.id) ?? member)) ?? members[0];
  const openId = members.find(member => member.id === focusedId)?.id ?? defaultMember?.id ?? object.id;
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const related = useMemo(() => uiObjectAnimations(props.animations, props.row), [props.animations, props.row]);
  return <div className="ui-event-object-details">
    {(locateComponent || referenceAllowed) && <div className="ui-event-detail-actions">
      {locateComponent && <button type="button" className="small-button" onClick={() => locateComponent(object.id)}>在设计中定位对象</button>}
      {referenceAllowed && <button type="button" className="small-button" disabled={saving} onClick={() => add('getUiObject', { pageId, objectId: object.id })}>添加对象引用</button>}
    </div>}
    {members.map(member => {
      const entry = inventory?.entries.find(item => item.kind === 'component' && item.hostId === object.id && item.id === member.id);
      return <ComponentGroup key={member.id} title={entry?.name ?? componentName(member)} kind={entry?.type ?? uiInstalledComponentType(member)} dataId={member.id} openOnFocus={member.id === openId}>
        <ControlDetails {...props} component={member} input={projected.get(member.id) ?? member}/>
      </ComponentGroup>;
    })}
    <ComponentGroup title="对象属性" dataId={object.id} openOnFocus={openId === object.id}>
      <ControlDetails {...props} component={object} input={projected.get(object.id) ?? object}/>
    </ComponentGroup>
    {related.length > 0 && <div className="ui-event-linked-clips">
      <h4>关联动画 · 添加播放节点</h4>
      <small>控制整段动画，包含其他对象的轨道。</small>
      {related.map(animation => <div key={animation.id}>
        <button type="button" className="text-button" title="在设计器编辑关键帧" onClick={() => props.openPageAnimation(animation.id)}>
          <Film size={13}/>{animation.name} · {animation.duration} 秒
        </button>
        <ClipActions animation={animation} graph={props.graph} saving={saving} add={add} />
      </div>)}
    </div>}
    {[...members, object].flatMap(host => {
      const controller = inventory?.entries.find(entry => entry.kind === 'controller' && entry.hostId === host.id);
      return [host.controller && <ComponentGroup key={host.id + ':controller'} title={controller?.name ?? '页面控制器'} dataId={host.id} role="controller">
        <div className="ui-event-control-details"><p className="ui-field-help">此对象保留了页面接线。在设计中打开对象的「⋯ → 编辑页面接线」可修改。</p>{locateComponent && <button type="button" className="small-button" onClick={() => locateComponent(host.id)}>在设计中定位控制器</button>}</div>
      </ComponentGroup>, ...(host.scriptBehaviors ?? []).map(behavior => {
        const entry = inventory?.entries.find(item => item.id === behavior.id && item.hostId === host.id);
        const definition = graphs.get(behavior.graphId), builtin = behavior.builtin && uiBuiltinDescription(behavior.builtin.type);
        const eventNames = builtin ? builtin.events.map(event => event.label) : definition ? uiComponentEvents(definition, behavior).map(event => uiScriptEventNames[event.event]) : [];
        return <ComponentGroup key={host.id + ':behavior:' + behavior.id} title={entry?.name ?? builtin?.name ?? definition?.name ?? '缺失的组件'} kind={entry?.type} dataId={behavior.id} role="behavior">
          <div className="ui-event-control-details">
            {eventNames.length > 0 && <p className="ui-field-help">{[...new Set(eventNames)].join('、')}</p>}
            {behavior.enabled === false && <p className="ui-field-help">已停用</p>}
            <div className="ui-event-detail-actions">{locateComponent && <button type="button" className="small-button" onClick={() => locateComponent(host.id)}>在设计中定位挂载</button>}{!behavior.builtin && definition && openDefinition && <button type="button" className="small-button" onClick={() => openDefinition(definition.id)}>打开组件定义</button>}</div>
          </div>
        </ComponentGroup>;
      })];
    })}
  </div>;
}

function ComponentGroup({ title, kind, dataId, role = 'component', openOnFocus = false, children }: { title: string; kind?: string; dataId: string; role?: 'component' | 'controller' | 'behavior'; openOnFocus?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(openOnFocus);
  useLayoutEffect(() => { if (openOnFocus) setOpen(true); }, [openOnFocus]);
  return <details className="ui-event-component-group" data-ui-event-component={role === 'component' ? dataId : undefined} data-ui-event-controller={role === 'controller' ? dataId : undefined} data-ui-event-behavior={role === 'behavior' ? dataId : undefined} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="ui-event-component-heading"><ChevronRight size={13} aria-hidden="true"/><strong title={title}>{title}</strong>{kind && title !== kind && <small title={kind}>{kind}</small>}</summary>
    {open && children}
  </details>;
}

const clickSources: Record<UiClickExecutionStep['source'], string> = { component: '自定义组件', beforeClick: '页面接入', event: '点击事件', callback: '绑定事件', action: '主操作', pageLogic: '页面逻辑', clickPlan: '点击操作' };

function ControlDetails({ project, component, components, input, pageId, graph, add, locate, locateComponent, openDefinition, design, controlEvent, clickEvent, newClickEvent, selectComponent, saving }: Props & { component: UiComponent; input: UiComponent }) {
  const sidebar = useUiEventSidebar()!;
  const button = component.kind === 'button';
  const handlers = button ? uiClickHandlers(project, pageId, component.id) : [];
  const clickOrder = useMemo(() => button ? uiClickExecutionSteps(project, pageId, component.id) : [], [button, project, pageId, component.id]);
  const info = uiControlDefinition(project, input), value = uiControlValue(project, input);
  const locateDesign = locateComponent ? () => locateComponent(component.id) : design;
  const scope = pageId.startsWith('ui:') ? '当前方案' : '当前页面';
  const kind = uiPlaybackMemberKind(component), playback = !!kind;
  const rowProblem = playback && uiPlaybackRowProblem(project, components, component);
  const target = !playback || !graph || graph.uiPageId !== pageId ? undefined : ownsUiEventGraph(project, graph, pageId)
    ? component : uiBlueprintObjectPage(project, graph).find(item => item.id === component.id && uiPlaybackMemberKind(item) === kind);
  const playbackHint = playback && (rowProblem || (!target ? '当前事件图中没有此组件，请切换到本页事件图'
    : uiPlaybackPlacementHint(project, component.page, pageId)));
  const audio = component.audioSource;
  const canAnimate = useMemo(() => uiOffersDisplayState(project, components)(component), [project, components, component]);
  const loops = kind === 'video' ? component.loop !== false : kind === 'spine' && component.spine?.loop !== false;
  const events: UiComponentEventDefinition[] = [...uiComponentCatalog[component.kind].events];
  if (uiTextInput(project, input)) events.push({ id: 'textCommit', label: '文字提交时', type: 'eventTextCommitted' });
  if (uiControlValueType(project, input)) events.push({ id: 'valueChanged', label: '值改变时', type: 'eventValueChanged' });
  const withExisting = events.map(event => ({ ...event, existing: event.type === 'eventClick' ? undefined : findUiControlEvent(project, pageId, component.id, event.type, event.trigger) }));
  const inherited = withExisting.filter(event => event.existing && !ownsUiEventGraph(project, event.existing.g, pageId));
  const primaryEvent = (event: typeof withExisting[number]) => playback || !!event.existing || event.type === 'eventClick' || event.type === 'eventValueChanged' || event.type === 'eventTextCommitted';
  const otherEvents = withExisting.filter(event => !primaryEvent(event));
  const eventRow = (event: typeof withExisting[number]) => {
    const click = event.type === 'eventClick', existing = click ? handlers.length > 0 : !!event.existing;
    return <div key={event.id} className="ui-event-event-row"><span>{event.label}</span><button type="button" className="small-button" aria-label={event.label} disabled={(saving || !!rowProblem) && !existing} onClick={() => click ? clickEvent(component.id) : controlEvent(component.id, event.type, event.trigger)}>{existing ? '定位 →' : '＋ 添加'}</button>{event.description && <small>{event.description}</small>}</div>;
  };
  const properties = <>
    {canAnimate && <button type="button" className="small-button" disabled={!graph || saving} onClick={() => add('playUiAnimationPreset', { componentId: component.id })}><Film size={13}/>播放动画预设</button>}
    <div className="ui-event-detail-actions">
      <button type="button" className="small-button" disabled={!graph || saving} onClick={() => add('getUiProperty', { componentId: component.id, ...(audio && { property: 'audioVolume' }) })}>读取属性</button>
      <button type="button" className="small-button" disabled={!graph || saving} onClick={() => add('setUiProperty', { componentId: component.id, ...(audio && { property: 'audioVolume', value: audio.volume }) })}>设置属性</button>
      {canAnimate && <><button type="button" className="small-button" disabled={!graph || saving} onClick={() => add('animateUiProperty', { componentId: component.id })}>属性动画</button><button type="button" className="small-button" disabled={!graph || saving} onClick={() => add('stopUiAnimation', { componentId: component.id })}>停止动画</button></>}
    </div>
    {component.kind === 'spine' && <button type="button" className="small-button" disabled={!graph} onClick={() => add('setUiProperty', { componentId: component.id, property: 'spineSkin', value: '' })}>切换骨骼皮肤</button>}
  </>;
  return <div className="ui-event-control-details">
    <div className="ui-event-detail-actions">{component.objectId && locateDesign && <button type="button" className="small-button" onClick={locateDesign}>在设计中定位</button>}<button type="button" className="small-button" onClick={() => { selectComponent(component.id); sidebar.select('bindings'); }}>属性关联</button></div>
    {audio && <p className="ui-field-help">{audioMixerNames[audio.mixer]} · {audio.assetId ? project.assets.find(asset => asset.id === audio.assetId)?.name ?? '素材已失效' : '请在组件或播放节点中指定音频'}</p>}
    {component.objectId && !audio && <h4>组件事件</h4>}
    {playbackHint ? <p role="note" className="ui-field-help">{playbackHint}。</p> : playback && loops && <p className="ui-field-help">关闭循环后，播完才会触发{component.kind === 'video' ? '结束' : '完成'}事件。</p>}
    {withExisting.filter(primaryEvent).map(eventRow)}
    {otherEvents.length > 0 && <details className="ui-event-detail-help"><summary>更多事件</summary>{otherEvents.map(eventRow)}</details>}
    {component.objectId && !playback && !withExisting.length && <p className="ui-field-help">此组件没有独立事件，可通过下方属性节点控制。</p>}
    {(clickOrder.length > 0 || handlers.length > 0) && <details className="ui-event-detail-help"><summary>点击后的执行顺序</summary>
      <ol aria-label="按钮执行顺序">{clickOrder.map(step => {
        const openGraph = step.instanceId ? openDefinition : locate;
        const { graphId, ownerId } = step;
        const openStep = graphId && openGraph ? () => openGraph(graphId, step.nodeId) : ownerId && locateComponent ? () => locateComponent(ownerId) : locateDesign;
        return <li key={step.id}>{clickSources[step.source]}：{openStep ? <button type="button" className="text-button" onClick={openStep}>{step.label}</button> : step.label}{step.inactive && <small>（{step.inactive}）</small>}</li>;
      })}</ol>
      {locateDesign && <button type="button" className="text-button" onClick={locateDesign}>编辑按钮行为</button>}{handlers.length > 0 && <button type="button" className="text-button" disabled={saving} onClick={() => newClickEvent(component.id)}>＋ 添加独立点击事件</button>}
    </details>}
    {inherited.length > 0 && !rowProblem && <details className="ui-event-detail-help"><summary>继承或共用的事件</summary><p>新增独立事件只作用于{scope}，原有事件仍会执行。</p>{inherited.map(event => <button type="button" key={event.id} className="text-button" disabled={saving} onClick={() => controlEvent(component.id, event.type, event.trigger, true)}>另加{event.label}事件</button>)}</details>}
    {playback ? <>
      <h4>添加播放节点</h4>
      <div className="ui-event-detail-actions" role="group" aria-label="添加播放节点">
        {uiPlaybackActions(project, target ?? component).map(action => <button key={action.id} type="button" className="small-button"
          disabled={saving || !graph || !target || !!rowProblem} title={action.name} aria-label={action.name}
          onClick={() => add(action.type, { componentId: component.id, ...action.properties })}>{action.shortName}</button>)}
      </div>
      <details className="ui-event-detail-help"><summary>{audio ? '音源属性' : '属性与界面动画'}</summary>{audio && <p className="ui-field-help">动态读写音源属性仅用于编辑预演。试玩时请用播放、暂停和停止节点。</p>}{properties}</details>
    </> : <><h4>添加控制节点</h4>{properties}</>}
    {value && <details className="ui-event-detail-help" aria-label="控件值绑定" open={!!value.error}>
      <summary>控件值与绑定源</summary>
      {value.shortcuts ? <>
        <p>当前来源：{value.label}</p>
        <div className="ui-event-detail-actions">{value.shortcuts.map(({ id, name, hint, node }) =>
          <button key={id} type="button" className="small-button" title={hint} disabled={!graph} onClick={() => add(node.type, node.properties)}>{name}</button>)}</div>
        <p>{value.guidance}</p>
      </> : <><p role="alert">{value.error}</p>{locateDesign && <button type="button" className="text-button" onClick={locateDesign}>编辑控件绑定</button>}</>}
    </details>}
    {(info?.textInput || info?.choice || info?.range) && <details className="ui-event-detail-help"><summary>更多控制</summary><div className="ui-event-detail-actions">
      {info?.textInput && <><button type="button" className="small-button" disabled={!graph} onClick={() => add('focusUiComponent', { componentId: component.id, focused: true })}>请求输入焦点</button><button type="button" className="small-button" disabled={!graph} onClick={() => add('focusUiComponent', { componentId: component.id, focused: false })}>释放输入焦点</button></>}
      {info?.choice && <><button type="button" className="small-button" disabled={!graph} onClick={() => add('getUiControlOption', { componentId: component.id, valueType: info.type, index: 0 })}>读取控件选项</button><button type="button" className="small-button" disabled={!graph} onClick={() => add('editUiControlOptions', { componentId: component.id, valueType: info.type, index: info.options.length, label: '选项', value: info.initial })}>编辑控件选项</button></>}
      {info?.range && <><button type="button" className="small-button" disabled={!graph} onClick={() => add('setUiControlRange', { componentId: component.id, minimum: info.range!.min, maximum: info.range!.max, step: info.range!.step })}>设置控件范围</button><button type="button" className="small-button" disabled={!graph} onClick={() => add('resetUiControlRange', { componentId: component.id })}>重置控件范围</button></>}
    </div></details>}
  </div>;
}
