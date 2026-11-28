import type { ReactNode } from 'react';
import { Clapperboard, Files, Pencil, Unlink } from 'lucide-react';
import { laneTypes, type LaneKind } from './TimelineLaneVisuals';
import './timeline-inspector-panel.css';

export type TimelineInspectorKind = LaneKind | 'multiple' | 'timeline' | 'unavailable';

export function TimelineInspectorHeading({ kind, title, name, children }: {
  kind: TimelineInspectorKind; title: string;
  name?: { label: string; value: string; maxLength?: number; onChange: (value: string) => void };
  children?: ReactNode;
}) {
  const Icon = kind === 'multiple' ? Files : kind === 'timeline' ? Clapperboard : kind === 'unavailable' ? Unlink : laneTypes[kind][1];
  return <header className="timeline-inspector-heading">
    <span className="timeline-inspector-symbol" aria-hidden="true"><Icon size={17} /></span>
    {name ? <label className="timeline-inspector-identity" title={`${name.label}：${name.value}`}>
      <small>{title}</small>
      <span><input aria-label={name.label} maxLength={name.maxLength} value={name.value} onChange={event => name.onChange(event.target.value)} /><Pencil size={11} aria-hidden="true" /></span>
    </label> : <strong>{title}</strong>}
    {children}
  </header>;
}
