import { useMemo, useRef } from 'react';
import type { ActorMotionPose } from '../core/actor-motion';
import { lineActorLabels, type LineActorProperty } from '../core/line-actor-keys';
import { editLineMotionFrame, type LineFrameEdit } from '../core/line-inline-motion-frame';
import { editLineObjectFrames, lineCueKeyframeLanes, type LineKeyframeLane } from '../core/line-keyframe-lanes';
import type { LinePerformanceCue, Project } from '../core/model';
import { groupSummaryKeyframes, type SummaryKeyframeGroup } from '../core/summary-keyframes';
import { editCurveKeyframe, editPoseKeyframe, keyframeCopyTime, type KeyframeEdit } from '../core/timeline-keyframe-edit';
import { focusEditedKeyframe, useKeyframeContextMenu, type KeyframeMenuTarget } from './KeyframeContextMenu';
import './line-cue-summary-keys.css';

interface SummaryLaneEntry {
  lane: LineKeyframeLane;
  index: number;
}

export function LineCueSummaryKeys({ project, cue, zoom, select, seek, edit, base, readOnly = false, amountMultiplier = 1 }: {
  project: Project;
  cue: LinePerformanceCue;
  zoom: number;
  select: (cue: LinePerformanceCue) => void;
  seek: (seconds: number) => void;
  edit: (cueId: string, label: string, change: (cue: LinePerformanceCue) => void) => void;
  base?: ActorMotionPose;
  readOnly?: boolean;
  amountMultiplier?: number;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const lanes = useMemo(() => lineCueKeyframeLanes(project, cue).map(lane => readOnly ? { ...lane, readOnly: true } : lane), [project, cue, readOnly]);
  const groups = useMemo<SummaryKeyframeGroup<SummaryLaneEntry>[]>(() => groupSummaryKeyframes(
    lanes.flatMap(lane => lane.frames.map((frame, index) => ({ at: frame.at, entry: { lane, index } }))),
  ), [lanes]);
  const contextKey = useMemo(() => JSON.stringify([cue, base, readOnly, amountMultiplier]), [cue, base, readOnly, amountMultiplier]);
  const revision = useMemo(() => ({}), [project, contextKey, zoom]);
  const menu = useKeyframeContextMenu(revision);
  if (!groups.length) return null;

  const changeMotion = (property: LineActorProperty, index: number, operation: LineFrameEdit, focusAt?: number) => {
    if (readOnly || cue.action.kind !== 'playActorMotion' || cue.action.motion.source !== 'inline') return false;
    const frames = editLineMotionFrame(cue.action.motion, property, index, operation, base, amountMultiplier);
    if (!frames) return false;
    const owner = host.current;
    edit(cue.id, `编辑本句${lineActorLabels[property]}关键帧`, current => {
      if (JSON.stringify(current) !== JSON.stringify(cue) || current.action.kind !== 'playActorMotion' || current.action.motion.source !== 'inline') return;
      if (frames.length) current.action.motion.curves[property] = frames;
      else delete current.action.motion.curves[property];
    });
    if (operation.kind === 'duplicate' || operation.kind === 'delete') {
      if (focusAt !== undefined) seek(cue.at + focusAt);
      focusEditedKeyframe(owner, '.line-cue-summary-key', focusAt);
    }
    return true;
  };

  const changeObject = (lane: LineKeyframeLane, index: number, operation: KeyframeEdit, fallbackFocusAt?: number) => {
    if (readOnly || lane.readOnly) return false;
    const curveResult = lane.kind === 'curve' ? editCurveKeyframe(lane.frames, index, operation, lane.duration, .1) : undefined;
    if (lane.kind === 'curve' && !curveResult) return false;
    const poseResult = lane.kind === 'pose' && (cue.action.kind === 'visual' || cue.action.kind === 'animate')
      ? editPoseKeyframe(cue.action.keyframes, index, operation, lane.duration)
      : undefined;
    if (lane.kind === 'pose' && !poseResult) return false;
    const draft = structuredClone(cue);
    if (!editLineObjectFrames(draft, lane, curveResult?.frames ?? lane.frames, operation, index)) return false;
    const owner = host.current;
    const nextFocus = operation.kind === 'duplicate'
      ? (lane.kind === 'curve' ? curveResult?.focusAt : poseResult?.focusAt)
      : operation.kind === 'delete'
        ? fallbackFocusAt
        : undefined;
    edit(cue.id, `编辑本句${lane.label}关键帧`, current => {
      if (JSON.stringify(current) === JSON.stringify(cue)) current.action = draft.action;
    });
    if (operation.kind === 'duplicate' || operation.kind === 'delete') {
      if (nextFocus !== undefined) seek(cue.at + nextFocus);
      focusEditedKeyframe(owner, '.line-cue-summary-key', nextFocus);
    }
    return true;
  };

  const targets = (group: SummaryKeyframeGroup<SummaryLaneEntry>, groupIndex: number): KeyframeMenuTarget[] => {
    select(cue);
    seek(cue.at + group.at);
    const deleteFocusAt = group.entries.length > 1 ? group.at : (groups[groupIndex + 1] ?? groups[groupIndex - 1])?.at;
    return group.entries.map(({ lane, index }) => {
      const frame = lane.frames[index];
      const locked = readOnly || lane.readOnly;
      const label = `${lane.label} · 帧 ${index + 1}`;
      if (lane.kind === 'motion') {
        const property = lane.property as LineActorProperty;
        const inlineMotion = cue.action.kind === 'playActorMotion' && cue.action.motion.source === 'inline' ? cue.action.motion : undefined;
        const copyAt = !locked && inlineMotion && lane.frames.length < 64
          ? keyframeCopyTime(lane.frames.map(item => item.at), index, lane.duration, .1)
          : undefined;
        const canDuplicate = copyAt !== undefined && !!inlineMotion && !!editLineMotionFrame(inlineMotion, property, index, { kind: 'duplicate', seconds: copyAt }, base, amountMultiplier);
        return {
          label,
          easing: frame.easing,
          onEasing: locked ? undefined : easing => { changeMotion(property, index, { kind: 'easing', easing }); },
          extraActions: locked || !inlineMotion ? undefined : [
            { label: '二次缓出', shortcut: frame.easing === 'outquad' ? '✓' : undefined, run: () => { changeMotion(property, index, { kind: 'easing', easing: 'outquad' }); } },
            ...(['add', 'fixed'] as const).map(mode => {
              const active = (frame.mode ?? 'add') === mode;
              const possible = editLineMotionFrame(inlineMotion, property, index, { kind: 'mode', mode }, base, amountMultiplier);
              return {
                label: mode === 'fixed' ? '固定帧' : '叠加帧',
                separator: mode === 'add',
                shortcut: active ? '✓' : undefined,
                disabled: active || !possible,
                run: () => { changeMotion(property, index, { kind: 'mode', mode }); },
              };
            }),
          ],
          onDuplicate: canDuplicate && copyAt !== undefined ? () => { changeMotion(property, index, { kind: 'duplicate', seconds: copyAt }, copyAt); } : undefined,
          onDelete: locked ? undefined : () => { changeMotion(property, index, { kind: 'delete' }, deleteFocusAt); },
        };
      }
      const canDuplicate = !locked && (
        lane.kind === 'curve'
          ? !!editCurveKeyframe(lane.frames, index, { kind: 'duplicate' }, lane.duration, .1)
          : (cue.action.kind === 'visual' || cue.action.kind === 'animate') && !!editPoseKeyframe(cue.action.keyframes, index, { kind: 'duplicate' }, lane.duration)
      );
      const canDelete = !locked && (lane.kind === 'curve' || lane.frames.length > 1);
      return {
        label,
        easing: frame.easing,
        onEasing: locked ? undefined : easing => { changeObject(lane, index, { kind: 'easing', easing }); },
        onDuplicate: canDuplicate ? () => { changeObject(lane, index, { kind: 'duplicate' }); } : undefined,
        onDelete: canDelete ? () => { changeObject(lane, index, { kind: 'delete' }, deleteFocusAt); } : undefined,
      };
    });
  };

  return <>
    <span ref={host} className="line-cue-summary-keys">
      {groups.map((group, groupIndex) => {
        const absolute = cue.at + group.at;
        const summaryNames = group.entries.map(entry => entry.lane.label).join('、');
        const allReadOnly = readOnly || group.entries.every(entry => entry.lane.readOnly);
        return <button
          key={group.at}
          type="button"
          className="line-cue-summary-key"
          aria-label={`关键时刻 ${Number(absolute.toFixed(3))} 秒`}
          aria-description={summaryNames}
          aria-haspopup="menu"
          aria-keyshortcuts="Shift+F10 ContextMenu"
          data-cue-id={cue.id}
          data-time={group.at}
          data-absolute-time={absolute}
          data-key-count={group.entries.length}
          data-readonly={allReadOnly}
          title={`${summaryNames} · ${absolute.toFixed(2)} 秒${allReadOnly ? '（只读）' : '；右键编辑关键帧'}`}
          style={{ left: group.at * zoom }}
          onPointerDown={event => event.stopPropagation()}
          onDoubleClick={event => event.stopPropagation()}
          onContextMenu={event => menu.onContextMenu(event, targets(group, groupIndex))}
          onKeyDown={event => {
            if (menu.onKeyDown(event, () => targets(group, groupIndex))) return;
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              event.stopPropagation();
              if (!event.repeat) { select(cue); seek(absolute); }
            }
          }}
          onClick={event => { event.stopPropagation(); select(cue); seek(absolute); }}
        >◆</button>;
      })}
    </span>
    {menu.menu}
  </>;
}

export default LineCueSummaryKeys;
