import { useMemo } from 'react';
import type { AnimationKeyframe } from '../core/model';
import { editPoseKeyframe, keyframeCopyTime, poseKeyframeTimes, type KeyframeEdit } from '../core/timeline-keyframe-edit';
import { focusEditedKeyframe, useKeyframeContextMenu, type KeyframeMenuTarget } from './KeyframeContextMenu';

export function PoseKeyframeHeading({ frames, index, start, label, maxTime = Infinity, context, change, seek }: {
  frames: AnimationKeyframe[]; index: number; start: number; label: string; maxTime?: number; context: unknown; change: (frames: AnimationKeyframe[]) => void; seek?: (at: number) => void;
}) {
  const times = useMemo(() => poseKeyframeTimes(frames), [frames]);
  const revision = useMemo(() => ({}), [frames, context, maxTime, start]);
  const menu = useKeyframeContextMenu(revision);
  const targets = (element: HTMLElement): KeyframeMenuTarget[] => {
    const list = element.closest<HTMLElement>('[data-pose-keyframe-list]');
    const apply = (operation: KeyframeEdit) => {
      const result = editPoseKeyframe(frames, index, operation, maxTime);
      if (!result) return;
      change(result.frames);
      if (operation.kind !== 'easing') seek?.(start + result.focusAt);
      focusEditedKeyframe(list, '[data-pose-keyframe]', result.focusAt);
    };
    seek?.(start + times[index]);
    return [{ label, easing: frames[index].easing, onEasing: easing => apply({ kind: 'easing', easing }),
      onDuplicate: frames.length < 32 && keyframeCopyTime(times, index, maxTime) !== undefined ? () => apply({ kind: 'duplicate' }) : undefined,
      onDelete: frames.length > 1 ? () => apply({ kind: 'delete' }) : undefined }];
  };
  return <><summary data-pose-keyframe="" data-time={times[index]} aria-haspopup="menu" aria-keyshortcuts="Shift+F10 ContextMenu" onContextMenu={event => menu.onContextMenu(event, targets(event.currentTarget))} onKeyDown={event => menu.onKeyDown(event, () => targets(event.currentTarget))}>{label} · {(start + times[index]).toFixed(2)} 秒</summary>{menu.menu}</>;
}
