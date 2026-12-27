import { musicTrackChannel } from './music-tracks';

interface PreviewAudioEnvelope { fadeElapsed?: number }

export interface PreviewAudioEvent extends PreviewAudioEnvelope { id?: string; channel: 'music'|'sound'|'voice'; at: number; loop?: boolean; fade?: number; stopGain?: number; key?: string; duration?: number; offset?: number; volume?: number; fadeOut?: number; musicTrack?: number; volumeChange?: { to: number; from?: number }; mixer?: 'music'|'sound'|'ambient'|'voice'; audioSource?: { sourceId: string; owner: string; revision: number; playbackRevision: number } }
/** BGM is auditioned by the author's manual player, independent of stage transport. */
export function performancePreviewAudio(events: PreviewAudioEvent[], withMusic = false): PreviewAudioEvent[] {
 return events.filter(event => event.channel !== 'music' || event.key?.startsWith('clip:') || withMusic && !event.key);
}
/** Reconstruct only the current source and its pending fade, without replaying earlier sounds. */
export function previewAudioAt(events: PreviewAudioEvent[], time: number) {
 const channels = new Map<string,{source:PreviewAudioEvent;stop?:PreviewAudioEvent;stopGain?:number}>();
 for(const event of events) {
  if(event.at>time || event.volumeChange)continue;
  if(event.id)channels.set(previewAudioKey(event),{source:event});
  else {const active=channels.get(previewAudioKey(event));if(active) {
   active.stopGain=event.stopGain??previewAudioGain(event.at,active.source.at,active.source.fade??0,active.stop?.at,active.stop?.fade??0,active.stopGain,active.source.fadeElapsed);
   active.stop=event;
  }}
 }
 return [...channels.values()].filter(({source,stop,stopGain})=>(source.duration===undefined||time<source.at+source.duration)&&(!stop||((stopGain??1)>0&&time<stop.at+(stop.fade??0))));
}
export function previewAudioGain(time:number,at:number,fade:number,stopAt?:number,stopFade=0,stopGain?:number,fadeElapsed=0) {
 const entered=(t:number)=>fade?Math.min(1,Math.max(0,(t-at+fadeElapsed)/fade)):1;
 if(stopAt===undefined)return entered(time);
 return (stopGain??entered(stopAt))*(stopFade?Math.max(0,1-(time-stopAt)/stopFade):0);
}

/** Carry the latest channels into a new local clock, preserving elapsed time and fades. */
export function carryPreviewAudio(events:PreviewAudioEvent[],milliseconds:number):PreviewAudioEvent[] {
 const active = previewAudioAt(events,milliseconds).flatMap(({source,stop,stopGain})=>[
  {...source,at:source.at-milliseconds},
  ...(stop?[{...stop,at:stop.at-milliseconds,stopGain}]:[]),
 ]);
 for (const event of previewMusicVolumeChanges(events, milliseconds).values()) active.push({ ...event, at: event.at - milliseconds });
 return active;
}

export const previewAudioKey = (event: PreviewAudioEvent) => event.key ?? (event.channel === 'music' ? musicTrackChannel(event.musicTrack) : event.channel);

function volumeAt(event: PreviewAudioEvent, time: number) {
 const { to, from = 1 } = event.volumeChange!;
 const progress = event.fade ? Math.min(1, Math.max(0, (time - event.at) / event.fade)) : 1;
 return from + (to - from) * progress;
}

function previewMusicVolumeChanges(events: PreviewAudioEvent[], time: number) {
 const byChannel = new Map<string, PreviewAudioEvent>();
 for (const event of events) {
  if (!event.volumeChange || event.at > time) continue;
  const key = previewAudioKey(event), previous = byChannel.get(key);
  byChannel.set(key, { ...event, volumeChange: { ...event.volumeChange, from: event.volumeChange.from ?? (previous ? volumeAt(previous, event.at) : 1) } });
 }
 return byChannel;
}

export function previewMusicGain(events: PreviewAudioEvent[], time: number, source: PreviewAudioEvent): number {
 if (source.channel !== 'music' || source.key !== undefined && source.key !== 'music') return 1;
 const event = previewMusicVolumeChanges(events, time).get(previewAudioKey(source));
 return event ? volumeAt(event, time) : 1;
}
export function previewClipGain(time: number, event: Pick<PreviewAudioEvent, 'at' | 'duration' | 'fade' | 'fadeOut'>) {
 if (event.duration === undefined) return 1;
 const elapsed = time - event.at;
 if (elapsed < 0 || elapsed >= event.duration) return 0;
 return event.fadeOut ? Math.min(1, (event.duration - elapsed) / Math.min(event.duration, event.fadeOut)) : 1;
}
