import type { Project, StageAction, UiComponent, VisualObject } from './model';
import { initialPreviewStage, linePlaybackAudio, linePlaybackPlan, linePreviewSnapshot, sampleLinePlayback, type PreviewSelection, type PreviewStage } from './line-preview';
import { uiPreviewStoryLine } from './ui-preview-game-data';
import { isUiStageDisplayActive } from './ui-stage-display';
export interface UiStageEvent {at:number;action:StageAction;cancelledAt?:number}

function silenceStoryMedia(object: VisualObject): VisualObject {
 if (object.content === 'video') return {...object, muted:true};
 if (object.children?.length) return {...object, children:object.children.map(silenceStoryMedia)};
 return object;
}

export function uiStageStorySample(project: Project, selection?: PreviewSelection): PreviewStage {
 const first = !selection && uiPreviewStoryLine(project);
 const snapshot = linePreviewSnapshot(project, selection ?? (first ? {nodeId:first.nodeId,lineId:first.line.id} : undefined)).after;
 const visuals = new Map([...snapshot.visuals].map(([id, visual]) => [id, {...visual, object:silenceStoryMedia(visual.object)}]));
 return {...snapshot, visuals, audio:[], musicId:undefined};
}

export function createUiStageSampleCache() {
 const samples = new WeakMap<Project, PreviewStage>();
 return (project: Project) => {
  const cached = samples.get(project);
  if (cached) return cached;
  const sample = uiStageStorySample(project);
  samples.set(project, sample);
  return sample;
 };
}

export function uiStagePreviewOutlet(layers: readonly { instance: number; hidden: boolean; components: readonly { component: UiComponent }[] }[]) {
 for (let index = layers.length - 1; index >= 0; index--) {
  const layer = layers[index];
  if (layer.hidden) continue;
  const row = layer.components.find(({component}) => isUiStageDisplayActive(component));
  if (row) return {instance:layer.instance,componentId:row.component.id};
 }
}

/** Merge independently resumed events onto the UI clock without adding their waits twice. */
function timedActions(events:UiStageEvent[]) {
 const actions:StageAction[]=[];let at=0;
 for(const event of events){
  if(event.at>at)actions.push({kind:'pause',seconds:event.at-at});at=event.at;
  let action=event.action;
  if(event.cancelledAt!==undefined){
   const duration=Math.max(0,event.cancelledAt-event.at);
   // Cancellation ends the owned media at the close time, without undoing
   // completed state changes or stopping an independently authored BGM.
   if(action.kind==='visual')action={...action,persistent:false,duration:Math.min(action.duration,duration)};
   else if(action.kind==='audioClip')action={...action,duration:Math.min(action.duration,duration),fadeOut:0};
   else if(action.kind==='chapter')action={...action,duration:Math.min(action.duration??4.2,duration)};
  }
  switch(action.kind){
   case 'pause':break;
   case 'background':case 'show':case 'hide':case 'chapter':case 'shake':case 'animate':case 'playActorMotion':case 'camera':case 'visual':case 'audioClip':actions.push({...action,wait:false});break;
   default:actions.push(action);
  }
 }
 return actions;
}

export function uiStagePlan(events:UiStageEvent[],elapsed:number,before=initialPreviewStage(),visibleEvents=events){
 const plan=linePlaybackPlan(before,timedActions(visibleEvents));
 const audioPlan=visibleEvents===events?plan:linePlaybackPlan(before,timedActions(events.filter(({action})=>['music','sound','stopMusic','musicVolume','audioClip','chapter'].includes(action.kind))));
 return {sample:sampleLinePlayback(before,plan,elapsed*1000),audio:linePlaybackAudio(before,audioPlan),events};
}
