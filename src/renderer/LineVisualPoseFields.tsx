import { useLayoutEffect, type MutableRefObject } from 'react';
import { lineVisualCueAt, lineVisualLabels, recordLineVisualPose, type LineVisualPatch, type LineVisualProperty } from '../core/line-visual-keys';
import type { LinePerformanceCue } from '../core/model';
import { visualPose } from '../core/visual-object';
import { NumberField } from './Inspector';

export type LineVisualWrite = (instanceId: string, patch: LineVisualPatch) => void;

export function LineVisualPoseFields({ cues, cueId, local, edit, visualWrite, readOnly, onError }: {
  cues: LinePerformanceCue[]; cueId?: string; local?: number; readOnly?: boolean;
  edit: (id: string, label: string, change: (cue: LinePerformanceCue) => void) => void;
  visualWrite?: MutableRefObject<LineVisualWrite | undefined>; onError: (message: string) => void;
}) {
  const cue = local === undefined ? undefined : lineVisualCueAt(cues, local, cueId);
  const action = cue?.action.kind === 'visual' ? cue.action : undefined;
  const elapsed = cue && local !== undefined ? local - cue.at : 0;
  const pose = action && visualPose(action, elapsed);
  const write: LineVisualWrite = (id, patch) => {
    if (readOnly || local === undefined) return;
    const target = lineVisualCueAt(cues.filter(item => item.action.kind === 'visual' && item.action.instanceId === id), local, cueId);
    if (!target || target.action.kind !== 'visual') return;
    try {
      const changed = recordLineVisualPose(target.action, local - target.at, patch);
      edit(target.id, '图片当前姿态打帧', next => { next.action = changed; });
      onError('');
    } catch (failure) { onError(failure instanceof Error ? failure.message : String(failure)); }
  };
  useLayoutEffect(() => {
    if (!visualWrite) return;
    visualWrite.current = write;
    return () => { visualWrite.current = undefined; };
  });
  if (!action || !pose) return null;
  return <div className="line-sheet-visual-fields" role="group" aria-label="图片当前姿态">
    <strong>当前姿态</strong>
    {(Object.keys(lineVisualLabels) as LineVisualProperty[]).map(property => <NumberField key={property} label={lineVisualLabels[property] + (property === 'rotation' ? '（°）' : '（%）')} value={(pose[property] ?? 1) * (property === 'rotation' ? 1 : 100)} disabled={readOnly} step={1} onChange={value => write(action.instanceId, { [property]: value / (property === 'rotation' ? 1 : 100) })}/>)}
  </div>;
}
