import { ChevronDown, ChevronRight, type LucideIcon } from 'lucide-react';
import './timeline-object-heading.css';

export function TimelineObjectHeading({ name, icon: Icon, expanded, expandable, onToggle, onSelect, selected = false, count }: {
  name: string; icon: LucideIcon; expanded: boolean; expandable: boolean; onToggle: () => void; onSelect: () => void; selected?: boolean; count?: number;
}) {
  const open = expandable && expanded;
  return <div className="timeline-object-heading" data-selected={selected}>
    <button type="button" className="timeline-object-disclosure" aria-label={`${open ? '收起' : '展开'}${name}关键帧`} aria-expanded={open} disabled={!expandable} title={expandable ? `${open ? '收起' : '展开'}已设置关键帧的属性` : '暂无关键帧'} onClick={onToggle}>{open ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}</button>
    <button type="button" className="timeline-object-select" aria-pressed={selected} title={name} onClick={onSelect}><Icon size={13}/><span>{name}</span>{count !== undefined && count > 0 && <small title={`${count} 项属性有关键帧`}>{count}</small>}</button>
  </div>;
}
