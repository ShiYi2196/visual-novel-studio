import { useMemo } from 'react';
import type { Project, StageAction } from '../core/model';
import type { KeyframeEdit } from '../core/timeline-keyframe-edit';
import { focusEditedKeyframe, useKeyframeContextMenu, type KeyframeMenuTarget } from './KeyframeContextMenu';
import { performanceKeyframeGroups, type PerformanceKey } from './performance-keyframe-authoring';

export function PerformanceKeyframeMarkers({ project, action, entranceDuration, duration, displayDuration, start, zoom, busy, select, seek, edit }: {
  project: Project; action: StageAction; entranceDuration: number; duration: number; displayDuration: number; start: number; zoom: number;
  busy: () => boolean; select: () => void; seek: (at: number) => void; edit: (key: PerformanceKey, operation: KeyframeEdit) => { at?: number } | undefined;
}) {
  const menu = useKeyframeContextMenu(project);
  const groups = useMemo(() => performanceKeyframeGroups(action, entranceDuration), [action, entranceDuration]);
  const targets = (anchor: HTMLElement, keys: PerformanceKey[], at: number): KeyframeMenuTarget[] => {
    if (busy()) return [];
    select(); seek(start + at);
    const clip = anchor.closest<HTMLElement>('.timeline-clip');
    return keys.map(key => {
      const apply = (operation: KeyframeEdit) => {
        const result = edit(key, operation);
        if (!result) return;
        if (result.at !== undefined && operation.kind !== 'easing') seek(start + result.at);
        focusEditedKeyframe(clip, '.timeline-keyframe-marker', result.at);
      };
      return { label: key.label, easing: key.easing, onEasing: easing => apply({ kind: 'easing', easing }), onDuplicate: key.canDuplicate ? () => apply({ kind: 'duplicate' }) : undefined, onDelete: key.canDelete ? () => apply({ kind: 'delete' }) : undefined };
    });
  };
  return <>{groups.map(([at, keys], index) => {
    const offset = duration ? at * displayDuration / duration : 0;
    return <button type="button" key={at} className="timeline-keyframe-marker" aria-label={'定位关键帧 ' + (index + 1)} aria-description={keys.map(key => key.label).join('、')} aria-haspopup="menu" aria-keyshortcuts="Shift+F10 ContextMenu" data-time={at} data-key-count={keys.length} title={`${keys.map(key => key.label).join('、')} · ${(start + offset).toFixed(2)} 秒`} style={{ left: `clamp(min(7px, 50%), ${offset * zoom}px, calc(100% - 7px))` }}
      onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
      onContextMenu={event => menu.onContextMenu(event, targets(event.currentTarget, keys, at))}
      onKeyDown={event => { menu.onKeyDown(event, () => targets(event.currentTarget, keys, at)); event.stopPropagation(); }}
      onClick={event => { event.stopPropagation(); select(); seek(start + offset); }}>◆</button>;
  })}{menu.menu}</>;
}
