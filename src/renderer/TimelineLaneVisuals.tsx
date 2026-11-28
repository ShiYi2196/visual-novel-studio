import { AudioLines, Clapperboard, Film, Image, Layers, MessagesSquare, Rows3, ScanLine, Sparkles, Square, Type, UserRound, Waypoints, Zap, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import type { BlueprintNode, StageAction, VisualObject } from '../core/model';
import './timeline-lanes.css';

export const laneTypes = {
  image: ['图片', Image], video: ['视频', Film], text: ['文字', Type], particles: ['粒子', Sparkles], group: ['组合', Layers], solid: ['色块', Square],
  actor: ['角色', UserRound], audio: ['音频', AudioLines], camera: ['镜头', ScanLine], dialogue: ['对话', MessagesSquare],
  sequence: ['子时间轴', Clapperboard], animation: ['动画', Waypoints], command: ['指令', Zap],
} as const;
export type LaneKind = keyof typeof laneTypes;

export function visualLaneKind(object: VisualObject): LaneKind {
  return object.content === 'image' && object.characterId ? 'actor' : object.content;
}

export function timelineLaneKind(node: BlueprintNode, action?: StageAction): LaneKind {
  if (node.type === 'callFunction') return 'sequence';
  if (action?.kind === 'visual') return visualLaneKind(action);
  switch (node.type) {
    case 'showCharacter': case 'hideCharacter': return 'actor';
    case 'camera': case 'shake': return 'camera';
    case 'startDialogue': return 'dialogue';
    case 'showChapter': return 'text';
    case 'showBackground': return 'image';
    case 'playSound': case 'playMusic': case 'stopMusic': case 'setMusicVolume': return 'audio';
    default:
      switch (action?.kind) {
        case 'audioClip': return 'audio';
        case 'animate': return 'animation';
        case 'show': case 'hide': return 'actor';
        case 'camera': return 'camera';
        default: return 'command';
      }
  }
}

export function laneClipSize(width: number) { return width < 36 ? 'mark' : width < 128 ? 'title' : 'full'; }

export function LaneClipCaption({ kind, name, duration, members, outside, size }: { kind: LaneKind; name: string; duration: number; members?: number; outside?: boolean; size: ReturnType<typeof laneClipSize> }) {
  const [, Icon] = laneTypes[kind];
  return <span className="lane-caption" aria-hidden="true"><Icon className={'lane-caption-icon' + (kind === 'audio' ? ' timeline-audio-icon' : '')} size={13} />{size !== 'mark' && <strong>{name}</strong>}
    {size === 'full' && (outside ? <small>超出组合</small> : members !== undefined ? <small className="lane-member-count">{members} 层</small> : duration > 0 && <small className="lane-duration">{Number(duration.toFixed(2))} 秒</small>)}</span>;
}

export function TimelineToolToggle({ icon: Icon, label, name, checked, onChange, title }: { icon: LucideIcon; label: string; name: string; checked: boolean; onChange: (checked: boolean) => void; title: string }) {
  return <label className="timeline-tool-toggle" data-active={checked} title={`${label}：${title}`}>
    <input type="checkbox" aria-label={name} checked={checked} onChange={event => onChange(event.target.checked)} /><Icon size={16} aria-hidden="true" />
  </label>;
}

const densityKey = 'vns:timeline-track-density';
export function useLaneDensity() {
  const [compact, setCompact] = useState(() => { try { return localStorage.getItem(densityKey) === 'compact'; } catch { return false; } });
  const toggle = () => {
    const next = !compact; setCompact(next);
    try { localStorage.setItem(densityKey, next ? 'compact' : 'standard'); } catch { /* Still applies to this window. */ }
  };
  return { compact, toggle };
}

export function LaneDensityButton({ compact, toggle }: ReturnType<typeof useLaneDensity>) {
  return <button type="button" className="small-button lane-density-button" aria-label="紧凑轨道" aria-pressed={compact} title={compact ? '恢复标准轨道高度' : '紧凑轨道：在同一窗口显示更多轨道'} onClick={toggle}><Rows3 size={15} aria-hidden="true" /></button>;
}
