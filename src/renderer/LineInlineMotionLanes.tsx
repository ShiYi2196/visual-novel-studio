import { useMemo } from 'react';
import type { ActorMotionPose } from '../core/actor-motion';
import { lineActorLabels, type LineActorProperty } from '../core/line-actor-keys';
import { editLineMotionFrame, type LineFrameEdit } from '../core/line-inline-motion-frame';
import { editLineObjectFrames, lineCueKeyframeLanes, type LineKeyframeLane } from '../core/line-keyframe-lanes';
import type { LinePerformanceCue, Project } from '../core/model';
import type { CurveEdit, CurveFrames } from '../core/timeline-keyframe-edit';
import { PropertyFrameTimeline } from './PropertyFrameTimeline';
import './line-inline-motion-lanes.css';

export function LineInlineMotionLanes({ project, cues, zoom, labelWidth, startInset, seek, edit, base, select, readOnly = false, amountMultiplier = 1 }: {
  project: Project; cues: LinePerformanceCue[]; zoom: number; labelWidth: number; startInset: number; seek: (seconds: number) => void;
  edit: (cueId: string, label: string, change: (cue: LinePerformanceCue) => void) => void;
  base: (cue: LinePerformanceCue) => ActorMotionPose | undefined; select: (cue: LinePerformanceCue) => void;
  readOnly?: boolean; amountMultiplier?: number;
}) {
  const rows = useMemo(() => {
    const result = new Map<string, { label: string; entries: { cue: LinePerformanceCue; lane: LineKeyframeLane }[] }>();
    for (const cue of cues) for (const original of lineCueKeyframeLanes(project, cue)) {
      const lane = readOnly ? { ...original, readOnly: true } : original;
      const row = result.get(lane.key) ?? { label: lane.label, entries: [] };
      row.entries.push({ cue, lane }); result.set(lane.key, row);
    }
    return [...result.entries()];
  }, [project, cues, readOnly]);
  const origin = labelWidth + startInset;
  const changeMotion = (cue: LinePerformanceCue, property: LineActorProperty, index: number, operation: LineFrameEdit) => {
    if (cue.action.kind !== 'playActorMotion' || cue.action.motion.source !== 'inline') return false;
    const frames = editLineMotionFrame(cue.action.motion, property, index, operation, base(cue), amountMultiplier);
    if (!frames) return false;
    edit(cue.id, `编辑本句${lineActorLabels[property]}关键帧`, current => {
      if (JSON.stringify(current) !== JSON.stringify(cue) || current.action.kind !== 'playActorMotion' || current.action.motion.source !== 'inline') return;
      if (frames.length) current.action.motion.curves[property] = frames;
      else delete current.action.motion.curves[property];
    });
    return true;
  };
  const change = (cue: LinePerformanceCue, lane: LineKeyframeLane, frames: CurveFrames, operation: CurveEdit, index: number, seconds?: number) => {
    if (lane.kind === 'motion') return operation.kind === 'move' || operation.kind === 'duplicate'
      ? seconds !== undefined && changeMotion(cue, lane.property as LineActorProperty, index, { kind: operation.kind, seconds })
      : changeMotion(cue, lane.property as LineActorProperty, index, operation);
    const draft = structuredClone(cue);
    if (!editLineObjectFrames(draft, lane, frames, operation, index)) return false;
    edit(cue.id, `编辑本句${lane.label}关键帧`, current => { if (JSON.stringify(current) === JSON.stringify(cue)) current.action = draft.action; });
    return true;
  };
  return <div className="line-motion-lanes" role="group" aria-label="对象关键帧子轨">
    {rows.map(([property, row]) => <div key={property} className="line-motion-property" data-motion-property={property}>
      <span className="line-motion-label" style={{ width: labelWidth }}>{row.label}</span>
      {row.entries.map(({ cue, lane }) => <div className="line-motion-segment" data-motion-cue={cue.id} data-readonly={lane.readOnly} key={cue.id}>
        <i className="line-motion-extent" aria-hidden="true" style={{ left: origin + cue.at * zoom, width: Math.max(1, lane.duration * zoom) }}/>
        <PropertyFrameTimeline frames={lane.frames} label={row.label} labelWidth={origin} zoom={zoom} start={cue.at} duration={lane.duration} maxTime={lane.duration} fineTiming readOnly={lane.readOnly}
          context={JSON.stringify([cue, lane.kind === 'motion' ? base(cue) : undefined, amountMultiplier])} onSelect={() => select(cue)} onSeek={time => { select(cue); seek(time); }} onChange={(frames, operation, index, seconds) => change(cue, lane, frames, operation, index, seconds)}
          extraActions={lane.kind === 'motion' && !lane.readOnly ? index => [
            { label: '二次缓出', shortcut: lane.frames[index].easing === 'outquad' ? '✓' : undefined, run: () => { changeMotion(cue, lane.property as LineActorProperty, index, { kind: 'easing', easing: 'outquad' }); } },
            ...(['add', 'fixed'] as const).map(mode => {
              const active = (lane.frames[index].mode ?? 'add') === mode;
              const possible = cue.action.kind === 'playActorMotion' && cue.action.motion.source === 'inline' && editLineMotionFrame(cue.action.motion, lane.property as LineActorProperty, index, { kind: 'mode', mode }, base(cue), amountMultiplier);
              return { label: mode === 'fixed' ? '固定帧' : '叠加帧', separator: mode === 'add', shortcut: active ? '✓' : undefined, disabled: active || !possible, run: () => { changeMotion(cue, lane.property as LineActorProperty, index, { kind: 'mode', mode }); } };
            }),
          ] : undefined}/>
      </div>)}
    </div>)}
  </div>;
}

export default LineInlineMotionLanes;
