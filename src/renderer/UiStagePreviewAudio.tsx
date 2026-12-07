import { useContext, useEffect, useRef, useState } from 'react';
import { CompositionEditingContext } from './CompositionEditingContext';
import { previewAudioAt, previewAudioKey, previewAudioGain, previewClipGain, previewMusicGain, type PreviewAudioEvent } from '../core/preview-audio';
import { createPreviewAudioClock } from '../core/preview-audio-clock';
import type { previewUiLogic, UiPreviewEvent } from '../core/ui-logic-preview';
import type { AssetUrl } from './StageEditor';

interface PreviewTrack {
 audio: HTMLAudioElement;
 signature: string;
 source: PreviewAudioEvent;
 finished: boolean;
 starting: boolean;
 reportedStart: boolean;
 clock: ReturnType<typeof createPreviewAudioClock>;
 release: () => void;
 report: (status: 'started' | 'completed' | 'failed') => void;
}

interface AudioCheckpoint {
 sourceId: string;
 owner: string;
 playbackRevision: number;
 assetId: string;
 position: number;
 elapsed: number;
}

export function UiStagePreviewAudio({preview,playing,assetUrl,onEvent}:{preview:ReturnType<typeof previewUiLogic>;playing:boolean;assetUrl:AssetUrl;onEvent?:(event:UiPreviewEvent)=>void}){
 const editing=useContext(CompositionEditingContext);
 const tracks=useRef(new Map<string,PreviewTrack>()),pending=useRef(new Map<string,PreviewTrack>()),container=useRef<HTMLDivElement>(null);
 const checkpoints=useRef(new Map<string,AudioCheckpoint>());
 const latest=useRef({preview,playing,assetUrl,editing,onEvent});latest.current={preview,playing,assetUrl,editing,onEvent};
 const [error,setError]=useState('');
 useEffect(()=>()=>{for(const track of [...tracks.current.values(),...pending.current.values()])track.release();tracks.current.clear();pending.current.clear();checkpoints.current.clear();},[]);
 useEffect(()=>{
  const wanted=previewAudioAt(preview.stage.audio,preview.elapsed*1000),keys=new Set(wanted.map(item=>previewAudioKey(item.source)));
  for(const [key,saved] of checkpoints.current){
   const request=preview.audioRequests[saved.sourceId];
   if(!request||request.ended||request.owner!==saved.owner||request.playbackRevision!==saved.playbackRevision||request.assetId!==saved.assetId)checkpoints.current.delete(key);
  }
  const sync=(track:PreviewTrack,key:string)=>{
   if(tracks.current.get(key)!==track||track.finished)return;
   const {preview,playing}=latest.current,transportTime=preview.elapsed*1000;
   const active=previewAudioAt(preview.stage.audio,transportTime).find(event=>previewAudioKey(event.source)===key);
   if(!active||!playing){track.clock.pause(performance.now());track.audio.pause();return;}
   const replacing=pending.current.has(key),source=replacing?track.source:active.source;
   const stop=replacing?undefined:active.stop,stopGain=replacing?undefined:active.stopGain,audio=track.audio;
   const time=source.audioSource?source.at+track.clock.sample(performance.now()):transportTime;
   const channel=source.mixer==='ambient'?'ambientVolume':source.channel==='music'?'musicVolume':source.channel==='voice'?'voiceVolume':'soundVolume';
   const gain=(preview.muted||latest.current.editing?.audioEnabled?.(key,source.id)===false?0:1)*Number(preview.preferences.masterVolume)*Number(preview.preferences[channel])*(source.volume??1);
   const envelope=stop?previewAudioGain(transportTime,source.at,source.fade??0,stop.at,stop.fade??0,stopGain,source.fadeElapsed):previewAudioGain(time,source.at,source.fade??0,undefined,0,undefined,source.audioSource?0:source.fadeElapsed);
   audio.volume=Math.max(0,Math.min(1,gain*envelope*previewClipGain(time,source)*previewMusicGain(preview.stage.audio,transportTime,source)));
   if(audio.readyState<1)return;
   if(!source.audioSource){
    let position=Math.max(0,(time-source.at+(source.offset??0))/1000);
    if(Number.isFinite(audio.duration)&&audio.duration>0){if(audio.loop)position%=audio.duration;else if(position>=audio.duration){audio.pause();track.report('completed');return;}}
    if(Math.abs(audio.currentTime-position)>.25||audio.paused)audio.currentTime=position;
   }
   if(audio.paused)void audio.play().then(()=>track.report('started'),problem=>{if(problem?.name!=='AbortError')track.report('failed');});
  };
  for(const {source} of wanted){
   const key=previewAudioKey(source),url=assetUrl(source.id);
   const signature=JSON.stringify([source.id,source.audioSource??[source.at,source.offset],source.duration,url]);
   const current=tracks.current.get(key),loading=pending.current.get(key);
   const previous=current?.source.audioSource,identity=source.audioSource;
   const continuing=current&&!current.finished&&previous&&identity&&previous.owner===identity.owner&&previous.sourceId===identity.sourceId&&previous.playbackRevision===identity.playbackRevision&&current.source.id===source.id&&current.audio.getAttribute('src')===url;
   if(current&&(current.signature===signature||continuing)){
    if(loading){pending.current.delete(key);loading.release();}
    if(current.signature!==signature){current.signature=signature;current.reportedStart=false;}
    current.source=source;sync(current,key);if(!current.audio.paused)current.report('started');continue;
   }
   if(loading?.signature===signature){if(current)sync(current,key);continue;}
   loading?.release();
   const saved=checkpoints.current.get(key);
   const checkpoint=saved&&source.audioSource?.sourceId===saved.sourceId&&source.audioSource.owner===saved.owner&&source.audioSource.playbackRevision===saved.playbackRevision&&source.id===saved.assetId?saved:undefined;
   const audio=document.createElement('audio');audio.setAttribute('aria-label','演出音频 '+source.id);audio.dataset.stageAudio=key;audio.preload='auto';audio.loop=source.loop??false;audio.muted=true;audio.volume=0;container.current?.append(audio);
   const timer=window.setTimeout(()=>created.report('failed'),15000);
   const created:PreviewTrack={audio,signature,source,finished:false,starting:false,reportedStart:false,clock:createPreviewAudioClock(checkpoint?.elapsed??source.fadeElapsed),release:()=>{window.clearTimeout(timer);audio.oncanplay=null;audio.onerror=null;audio.onended=null;audio.onplaying=null;audio.onpause=null;audio.onwaiting=null;audio.pause();audio.removeAttribute('src');audio.load();audio.remove();},report:status=>{
    if(created.finished||tracks.current.get(key)!==created&&pending.current.get(key)!==created)return;
    if(status==='started'){if(created.reportedStart)return;created.reportedStart=true;}
    if(status!=='started'){created.finished=true;window.clearTimeout(timer);audio.pause();}
    if(status==='failed'){setError('无法播放演出音频，原播放保持不变。');if(pending.current.get(key)===created)created.release();}
    const currentSource=created.source;
    if(currentSource.audioSource&&currentSource.id)latest.current.onEvent?.({kind:'audioReport',...currentSource.audioSource,assetId:currentSource.id,status});
   }};
   pending.current.set(key,created);
   const accept=()=>{
    if(created.finished||pending.current.get(key)!==created)return;
    window.clearTimeout(timer);pending.current.delete(key);checkpoints.current.delete(key);tracks.current.get(key)?.release();tracks.current.set(key,created);audio.muted=false;setError('');if(!audio.paused)created.report('started');sync(created,key);
   };
   audio.oncanplay=()=>{
    if(created.starting||created.finished||pending.current.get(key)!==created)return;
    created.starting=true;
    if(source.audioSource){
     let position=Math.max(0,checkpoint?.position??(source.offset??0)/1000);
     if(Number.isFinite(audio.duration)&&audio.duration>0)position=audio.loop?position%audio.duration:Math.min(position,audio.duration);
     audio.currentTime=position;
    }
    if(latest.current.playing)void audio.play().then(accept,problem=>{if(problem?.name!=='AbortError')created.report('failed');});
    else accept();
   };
   audio.onplaying=()=>created.clock.play(performance.now());
   audio.onpause=audio.onwaiting=()=>created.clock.pause(performance.now());
   audio.onended=()=>{created.clock.pause(performance.now());created.report('completed');};audio.onerror=()=>created.report('failed');
   if(url)audio.src=url;else created.report('failed');
   if(current)sync(current,key);
  }
  for(const collection of [tracks.current,pending.current])for(const [key,track] of collection)if(!keys.has(key)){
   const identity=track.source.audioSource,request=identity&&preview.audioRequests[identity.sourceId];
   if(collection===tracks.current&&identity&&request?.paused&&!request.ended&&request.owner===identity.owner&&request.playbackRevision===identity.playbackRevision&&track.source.id){
    checkpoints.current.set(key,{sourceId:identity.sourceId,owner:identity.owner,playbackRevision:identity.playbackRevision,assetId:track.source.id,position:track.audio.currentTime,elapsed:track.clock.sample(performance.now())});
   }
   collection.delete(key);track.release();
  }
  let frame=0;
  const update=()=>{for(const [key,track] of tracks.current)if(track.source.audioSource)sync(track,key);frame=requestAnimationFrame(update);};
  if(playing&&wanted.some(item=>item.source.audioSource))frame=requestAnimationFrame(update);
  return()=>cancelAnimationFrame(frame);
 },[preview,playing,assetUrl,editing]);
 return <><div hidden ref={container}/>{error&&<p role="status">{error}</p>}</>;
}
