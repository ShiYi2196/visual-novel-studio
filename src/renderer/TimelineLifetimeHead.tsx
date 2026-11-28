import type { CSSProperties } from 'react';
import { ChevronRight, CornerDownRight, Layers2, UserRound } from 'lucide-react';
import type { TimelineLifetimeLane } from '../core/timeline-lifetime-lanes';
import './timeline-lifetime-head.css';

export function TimelineLifetimeHead({ lane, expanded, onToggle, onOpenDetails }: { lane: TimelineLifetimeLane; expanded: boolean; onToggle: () => void; onOpenDetails: () => void }) {
  const { row } = lane;
  const title = (expanded ? '收起子区间 ' : '展开子区间 ') + row.name;
  const Icon = row.depth ? CornerDownRight : row.kind === 'actor' ? UserRound : Layers2;
  return <div className="lifetime-label timeline-lifetime-head" style={{ '--lifetime-indent': `${Math.min(row.depth ?? 0, 6) * 8}px` } as CSSProperties}>
    {lane.children.length ? <button type="button" className="timeline-lifetime-toggle" title={title} aria-label={title} aria-expanded={expanded} onClick={onToggle}><ChevronRight size={14} aria-hidden="true" /></button> : <span className="timeline-lifetime-glyph" aria-hidden="true"><Icon size={13} /></span>}
    <button type="button" className="timeline-lifetime-name" data-node-id={row.nodeId} title={row.name + ' · 详细编辑'} aria-label={'详细编辑 ' + row.name} onClick={onOpenDetails}>{row.name}</button>
  </div>;
}
