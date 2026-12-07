import { UiEventDirectory, type UiDirectoryEventTrigger } from './UiEventDirectory';
import { UiEventSidebarProvider, WithoutUiEventSidebar, useUiEventSidebar, type UiPageSectionFocus } from './UiEventSidebar';
import { uiSpineEvents, type UiSpineEvent } from '../core/ui-spine';
import { uiVideoEvents, type UiVideoEvent } from '../core/ui-video';
import { uiImageEvents, type UiImageEvent } from '../core/ui-image';
import type { BlueprintUsage } from '../core/blueprint-usages';
import { projectGraphs } from '../core/project-resources';
import type { BlueprintSelection } from '../core/ai-selection';
import { isUiButtonEvent, uiButtonEvents } from '../core/ui-button-events';
import { createUiAnimationClip } from '../core/ui-animation-clips';
import { materializeUiBehaviorRouteNodes, needsUiBehaviorRouteProjection } from '../core/ui-behavior-graph';
import { Activity, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { rememberedUiGraphFocus, uiGraphDetailToRemember, uiGraphEntryDetail, uiGraphEntryFocus, type UiAuthoringSession } from './ui-authoring-session';
import type { BlueprintCanvasLocation } from './blueprint-navigation';
import { UiEventTimeline } from './UiEventTimeline';
import { findTimelinePath, validTimelineVisits, type TimelineVisit } from '../core/timeline-navigation';
import type { BlueprintFocus } from './BlueprintGraphEditor';
import { BlueprintGraphEditor } from './lazy-graph-editors';
import type { OpenBlueprintGraph } from './blueprint-navigation';
import { draftUiEventGraph, uiEventAuthoringGraph, ownsUiEventGraph, findUiControlEvent, ensureUiClickEvent, ensureUiButtonEvent, ensureUiValueChangedEvent, ensureUiTextCommittedEvent, ensureUiImageEvent, ensureUiVideoEvent, ensureUiSpineEvent, uiPageGraphs, uiClickHandlers } from '../core/ui-logic';
import { editWithUiEventDraft, hasOwnedUiAuthoringGraph, projectWithUiEventDraft } from '../core/ui-event-graph-draft';
import { isUiParameterBindingGraph } from '../core/ui-parameter-links';
import type { BlueprintNodeType } from '../core/blueprint';
import { uiPage } from '../core/ui-pages';
import type { BlueprintGraph, BlueprintValue, Project, UiComponent } from '../core/model';
import { uiEventObjectDirectory } from '../core/ui-event-objects';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import type { UiFocus } from './UiEditor';

type UiLogicEditorProps = {session:UiAuthoringSession;pageActions?:ReactNode;pageSectionFocus?:UiPageSectionFocus;componentFocus?:UiFocus;onOpenPageAnimation:(id:string,nodeId?:string)=>void;onOpenAnimationPresets?:()=>void;onLocateUsage?:(usage:BlueprintUsage)=>void;openBlueprint?:OpenBlueprintGraph;blueprintFocus?:BlueprintFocus;project:Project;components:UiComponent[];pageId:string;commit:Commit;assetUrl:AssetUrl;selectedComponentId?:string;onComponentSelect:(id?:string)=>void;onLocateComponent?:(id:string)=>void;onDesign?:()=>void;onActiveBlueprint?:(selection?:BlueprintSelection)=>void;saving?:boolean};

export function UiLogicEditor(props: UiLogicEditorProps) {
 const pending=useMemo(()=>{
  if(hasOwnedUiAuthoringGraph(props.project,props.pageId))return;
  return props.session.eventGraphDraft??=draftUiEventGraph(props.project,props.pageId,uiPage(props.project,props.pageId)?.name??'界面');
 },[props.project,props.pageId,props.session]);
 const project=useMemo(()=>pending?projectWithUiEventDraft(props.project,pending):props.project,[props.project,pending]);
 const commit=useCallback<Commit>((label,edit,options)=>props.commit(label,draft=>pending?editWithUiEventDraft(draft,pending,edit):edit(draft),options),[props.commit,pending]);
 const related=uiPageGraphs(project,props.pageId);
 const initial=related.find(g=>g.id===props.session.graphId)??related.find(g=>ownsUiEventGraph(project,g,props.pageId)&&!isUiParameterBindingGraph(project,g))??related[0];
 const directory=useMemo(()=>uiEventObjectDirectory(props.components),[props.components]);
 const owner=props.selectedComponentId ? directory.ownerByComponentId.get(props.selectedComponentId) : undefined;
 const initialActive=owner && (!props.session.sidebar.active || props.session.sidebar.selectedComponentId!==props.selectedComponentId) ? 'component:'+owner.object.id : undefined;
 useLayoutEffect(()=>{props.session.sidebar.selectedComponentId=props.selectedComponentId;},[props.session,props.selectedComponentId]);
 return <UiEventSidebarProvider session={props.session} initialActive={initialActive} fallback={"graph:"+(initial?.id??"none")}><UiLogicEditorContent {...props} project={project} commit={commit} directory={directory}/></UiEventSidebarProvider>;
}

function UiLogicEditorContent({session,pageActions,pageSectionFocus,componentFocus,onOpenPageAnimation,onOpenAnimationPresets,onLocateUsage,openBlueprint,blueprintFocus,project,components,pageId,commit,assetUrl,selectedComponentId,onComponentSelect,onLocateComponent,onActiveBlueprint,onDesign,saving=false,directory}: UiLogicEditorProps & {directory:ReturnType<typeof uiEventObjectDirectory>}) {
 const [selectedGraph,setSelectedGraph]=useState(session.graphId),[target,setTarget]=useState<BlueprintFocus|undefined>(()=>rememberedUiGraphFocus(session,session.timelineVisits.at(-1)?.graphId??session.graphId)),[notice,setNotice]=useState('');
 const sidebar=useUiEventSidebar()!;
 const [timelineVisits,setTimelineVisits]=useState<TimelineVisit[]>(session.timelineVisits);
 const related=uiPageGraphs(project,pageId),graph=related.find(g=>g.id===selectedGraph)??related.find(g=>ownsUiEventGraph(project,g,pageId)&&!isUiParameterBindingGraph(project,g))??related.find(g=>g.uiPageId===pageId)??related[0];
 const graphKey='graph:'+(graph?.id??'none');
 const createAnimation=()=>{
  if(saving||(project.ui.animations?.length??0)>=256)return;
  let id='';
  if(commit('创建界面动画',draft=>{id=createUiAnimationClip(draft,pageId).id;},{separate:true})===false||!id)return;
  const detail='animation:'+id;
  session.sidebar.active=detail;if(graph)session.sidebar.graphDetails.set(graph.id,detail);
  sidebar.select(detail);onOpenPageAnimation(id);
 };
 const component=components.find(c=>c.id===selectedComponentId);
 const pageName=uiPage(project,pageId)?.name??'界面';
 const focus=useMemo(()=>graph?target?.graphId===graph.id?target:{graphId:graph.id,request:0}:undefined,[graph?.id, target]);
 const locate=(graphId:string,nodeId?:string)=>{sidebar.select(nodeId?'node:'+graphId+':'+nodeId:session.sidebar.graphDetails.get(graphId)??'graph:'+graphId);setTimelineVisits([]);setSelectedGraph(graphId);setTarget(t=>nodeId?{graphId,nodeId,request:(t?.request??0)+1}:rememberedUiGraphFocus(session,graphId,(t?.request??0)+1));};
 const visits=validTimelineVisits(project,graph?.id,timelineVisits);
 useEffect(()=>{if(visits.length!==timelineVisits.length)setTimelineVisits(visits);},[project, graph?.id, timelineVisits]);
 const timeline=projectGraphs(project).find(g=>g.id===visits.at(-1)?.graphId);
 useLayoutEffect(()=>{
  if(!componentFocus||componentFocus===session.handledComponentFocus)return;
  const target=componentFocus.target, requestedPage=target.page==='custom'?target.customPageId:'ui:'+target.page;
  if(requestedPage!==pageId||target.page!=='custom'&&(target.instanceId??'base')!==(project.ui.activeInstanceId??'base'))return;
  session.handledComponentFocus=componentFocus;
  if(pageSectionFocus&&pageSectionFocus!==session.handledPageSectionRequest||blueprintFocus&&blueprintFocus!==session.handledFocus)return;
  if(componentFocus.pageView==='events'){
   setTimelineVisits([]);setTarget(rememberedUiGraphFocus(session,graph?.id));sidebar.setSearch('');sidebar.select(graphKey);return;
  }
  const owner=target.componentId && directory.ownerByComponentId.get(target.componentId);
  if(!owner)return;
  setTimelineVisits([]);sidebar.setSearch('');sidebar.select('component:'+owner.object.id,true);
 },[componentFocus,pageSectionFocus,blueprintFocus,pageId,project.ui.activeInstanceId,directory,session,graph?.id,graphKey,sidebar.setSearch,sidebar.select]);
 useLayoutEffect(()=>{
  if(!pageSectionFocus||pageSectionFocus.pageId!==pageId||session.handledPageSectionRequest===pageSectionFocus)return;
  session.handledPageSectionRequest=pageSectionFocus;session.handledFocus=blueprintFocus;
  setTimelineVisits([]);sidebar.setSearch('');sidebar.setSectionFocus(pageSectionFocus);
 },[pageSectionFocus,pageId,session,blueprintFocus,sidebar.setSearch,sidebar.setSectionFocus]);
 useEffect(()=>{
  if(!blueprintFocus || blueprintFocus === session.handledFocus || blueprintFocus.selection && !blueprintFocus.selection.active())return;
  const requestedGraph=projectGraphs(project).find(item=>item.id===blueprintFocus.graphId);
  if(!requestedGraph || blueprintFocus.nodeId && !requestedGraph.nodes.some(node=>node.id===blueprintFocus.nodeId))return;
  if(visits.some(v=>v.graphId===blueprintFocus.graphId)){
   const index=visits.findIndex(v=>v.graphId===blueprintFocus.graphId);setTimelineVisits(visits.slice(0,index+1));
  }else if(related.some(g=>g.id===blueprintFocus.graphId)){
   setTimelineVisits([]);setSelectedGraph(blueprintFocus.graphId);
  }else{
   const path=findTimelinePath(project,graph?.id,blueprintFocus.graphId);if(!path)return;setTimelineVisits(path);
  }
  session.handledFocus = blueprintFocus;
  if(blueprintFocus.nodeId||related.some(g=>g.id===blueprintFocus.graphId))sidebar.select(uiGraphEntryDetail(session,blueprintFocus,graph?.id,sidebar.active));
  else if(!session.sidebar.active)sidebar.select('graph:'+blueprintFocus.graphId);
  setTarget(uiGraphEntryFocus(session,blueprintFocus));
 },[blueprintFocus, pageId, session, project, graph?.id, timelineVisits]);
 const openTimeline=(id:string,ownerId:string,callNodeId?:string)=>{

  if(id===graph?.id||visits.some(v=>v.graphId===id)){setNotice('该时间轴已经在当前路径中，不能循环进入。');return;}
  const nodeId=callNodeId??projectGraphs(project).find(g=>g.id===ownerId)?.nodes.find(n=>n.type==='callFunction'&&n.properties.graphId===id)?.id;
  if(!nodeId)return;
  setTimelineVisits([...visits,{graphId:id,callNodeId:nodeId}]);setTarget(t=>({graphId:id,request:(t?.request??0)+1}));
 };
 const backTimeline=()=>{
  const last=visits.at(-1);if(!last||!graph)return;
  const ownerId=visits.at(-2)?.graphId??graph.id;
  setTimelineVisits(visits.slice(0,-1));setTarget(t=>({graphId:ownerId,nodeId:last.callNodeId,request:(t?.request??0)+1}));
 };
 const addControlEvent=(componentId:string,label:string,ensure:(draft:Project,owner:BlueprintGraph)=>string)=>{
  if(saving||!directory.ownerByComponentId.has(componentId))return false;
  try{
   let graphId='',nodeId='';
   if(commit(label,draft=>{const owner=uiEventAuthoringGraph(draft,pageId,pageName,graph?.id);graphId=owner.id;nodeId=ensure(draft,owner);})===false)return false;
   onComponentSelect(componentId);locate(graphId,nodeId);return true;
  }catch(error){setNotice(String(error));return false;}
 };
 const newClickEvent=(componentId:string)=>{
  if(addControlEvent(componentId,'添加组件点击事件',(draft,owner)=>ensureUiClickEvent(draft,owner,componentId,pageId).id))setNotice('点击事件已就绪。可选择要控制的对象或组件，添加节点并连接白色执行引脚。');
 };
 const clickEvent=(componentId:string)=>{
  const handlers=uiClickHandlers(project,pageId,componentId),graphs=projectGraphs(project);
  const existing=handlers.find(handler=>graphs.some(owner=>owner.id===handler.graphId&&ownsUiEventGraph(project,owner,pageId)))??handlers.find(handler=>graphs.some(owner=>owner.id===handler.graphId));
  if(existing){const owner=graphs.find(owner=>owner.id===existing.graphId)!;onComponentSelect(componentId);locate(owner.id,existing.nodeId??owner.nodes.find(node=>node.type==='event')?.id);return;}
  if(handlers.length){setNotice('这个按钮引用的蓝图已不存在。请在设计属性中重新选择绑定，或添加独立点击事件。');return;}
  newClickEvent(componentId);
 };
 const controlEvent=(componentId:string,type:BlueprintNodeType,trigger?:UiDirectoryEventTrigger,independent=false)=>{
  const existing=!independent&&findUiControlEvent(project,pageId,componentId,type,trigger);
  if(existing){onComponentSelect(componentId);locate(existing.g.id,existing.n.id);return;}
  if(type==='eventValueChanged')addControlEvent(componentId,'添加组件值改变事件',(draft,owner)=>ensureUiValueChangedEvent(draft,owner,componentId,pageId).id);
  else if(type==='eventTextCommitted')addControlEvent(componentId,'添加文字提交事件',(draft,owner)=>ensureUiTextCommittedEvent(draft,owner,componentId,pageId).id);
  else if(type==='eventButton'&&trigger&&isUiButtonEvent(trigger))addControlEvent(componentId,'添加按钮'+uiButtonEvents[trigger].name+'事件',(draft,owner)=>ensureUiButtonEvent(draft,owner,componentId,pageId,trigger).id);
  else if(type==='eventImage'&&trigger&&Object.hasOwn(uiImageEvents,trigger))addControlEvent(componentId,'添加'+uiImageEvents[trigger as UiImageEvent],(draft,owner)=>ensureUiImageEvent(draft,owner,componentId,pageId,trigger as UiImageEvent).id);
  else if(type==='eventVideo'&&trigger&&Object.hasOwn(uiVideoEvents,trigger))addControlEvent(componentId,'添加'+uiVideoEvents[trigger as UiVideoEvent],(draft,owner)=>ensureUiVideoEvent(draft,owner,componentId,pageId,trigger as UiVideoEvent).id);
  else if(type==='eventSpine'&&trigger&&Object.hasOwn(uiSpineEvents,trigger))addControlEvent(componentId,'添加'+uiSpineEvents[trigger as UiSpineEvent],(draft,owner)=>ensureUiSpineEvent(draft,owner,componentId,pageId,trigger as UiSpineEvent).id);
 };
 const eventScope=pageId.startsWith('ui:')?'当前方案':'当前页面';
 const graphOrigin=graph&&!ownsUiEventGraph(project,graph,pageId)?graph.uiInstanceId&&graph.uiInstanceId!=='base'?'方案「'+(project.ui.instances?.find(i=>i.id===graph.uiInstanceId)?.name??graph.uiInstanceId)+'」':graph.uiInstanceId==='base'?'基础界面':'共用蓝图':undefined;
 useLayoutEffect(()=>{session.graphId=graph?.id;session.timelineVisits=visits;sidebar.setFallback(graphKey);},[session,graph?.id,graphKey,visits,sidebar.setFallback]);
 useLayoutEffect(()=>{
  const active=sidebar.active;
  if(timeline||!active.startsWith('node:'))return;
  if(graph){
   const prefix=`node:${graph.id}:`, nodeId=active.startsWith(prefix)?active.slice(prefix.length):undefined;
   if(nodeId&&(graph.nodes.some(node=>node.id===nodeId)||needsUiBehaviorRouteProjection(graph)&&materializeUiBehaviorRouteNodes(graph).nodes.some(node=>node.id===nodeId)))return;
  }
  sidebar.select(graphKey);
 },[timeline,graph,graphKey,sidebar.active,sidebar.select]);
 const previousDetail=useRef({graphId:graph?.id,active:sidebar.active});
 useLayoutEffect(()=>{
  // A graph change can render before its sidebar selection settles. Do not
  // overwrite the destination's remembered detail with the previous graph's.
  const detail=uiGraphDetailToRemember(previousDetail.current,graph?.id,sidebar.active);
  if(graph&&detail!==undefined)session.sidebar.graphDetails.set(graph.id,detail);
  previousDetail.current={graphId:graph?.id,active:sidebar.active};
 },[session,graph?.id,sidebar.active]);
 const rememberView=useCallback((view:BlueprintCanvasLocation)=>{session.graphs.set(view.graphId,view);},[session]);
 const library=(add:(type:BlueprintNodeType,properties?:Record<string,BlueprintValue>)=>void,modules?:ReactNode)=><UiEventDirectory project={project} components={components} directory={directory} component={component} pageId={pageId} graph={graph} commit={commit} saving={saving} pageActions={pageActions} modules={modules} add={add} selectComponent={onComponentSelect} locateComponent={onLocateComponent} locate={locate} openDefinition={openBlueprint} design={onDesign} clickEvent={clickEvent} newClickEvent={newClickEvent} controlEvent={controlEvent} createAnimation={createAnimation} openPageAnimation={onOpenPageAnimation} openAnimationPresets={onOpenAnimationPresets} notice={setNotice}/>;
 return <div className="ui-logic-editor ui-event-editor" data-ui-event-graph-id={graph?.id}>{graphOrigin&&!timeline&&<div className="ui-event-notice" role="status">当前正在编辑{graphOrigin}的事件图，修改会影响使用它的其他页面或方案。新增组件事件会保存到{eventScope}。</div>}{notice&&<div className="ui-event-notice" role="status">{notice}<button onClick={()=>setNotice('')} aria-label="关闭事件图提示">×</button></div>}
  {timeline && <WithoutUiEventSidebar><UiEventTimeline onOpenGraph={openBlueprint} key={timeline.id} project={project} graph={timeline} commit={commit} assetUrl={assetUrl} focus={target} onOpenTimeline={openTimeline} onNotice={setNotice} onActiveSelection={onActiveBlueprint} navigation={<><button className="small-button" onClick={backTimeline}>{visits.length>1?'返回上层时间轴':'返回事件图'}</button><span className="ui-event-timeline-path">{pageName} / {graph?.name}{visits.slice(0,-1).map(v=>' / '+(projectGraphs(project).find(g=>g.id===v.graphId)?.name??''))} /</span></>}/></WithoutUiEventSidebar>}<Activity mode={timeline ? "hidden" : "visible"}>{graph&&<BlueprintGraphEditor onRememberView={rememberView} onLocateUsage={onLocateUsage} onOpenGraph={openBlueprint} onOpenUiAnimation={onOpenPageAnimation} onOpenTimeline={openTimeline} project={project} commit={commit} focus={focus} onActiveSelection={onActiveBlueprint} uiWorkspace={{pageId,selectedComponentId,onLocateComponent,preferences:session.preferences,moduleLibrary:session.moduleLibrary,session:session.sidebar,library,toolbar:related.length>1?<select className="blueprint-graph-picker" aria-label="当前页面事件图" title={graph.name} value={graph.id} onChange={e=>locate(e.target.value)}>{related.map(g=><option key={g.id} value={g.id}>{g.name}{!g.uiPageId?' · 已有绑定':g.uiPageId!==pageId?' · 调用其他页面':!ownsUiEventGraph(project,g,pageId)?' · 继承':''}</option>)}</select>:<strong className="ui-event-graph-title" title={graph.name}>{graph.name}</strong>}}/>}</Activity>
 </div>;
}
