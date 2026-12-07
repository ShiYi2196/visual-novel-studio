import { useLayoutEffect, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { animationEasingLabels, type AnimationEasing } from '../core/animation-easing';
import { ParameterContextMenu, type ParameterMenuAction } from './ParameterContextMenu';
import { timelineContextShortcut } from './TimelineKeyboard';
import './keyframe-context-menu.css';

export const keyframeTransitions = animationEasingLabels;
export type KeyframeTransition = AnimationEasing;
export interface KeyframeMenuTarget {
  label: string;
  easing: string;
  onEasing?: (easing: KeyframeTransition) => void;
  extraActions?: ParameterMenuAction[];
  onDuplicate?: () => void;
  onDelete?: () => void;
}

interface KeyframeMenuState {
  revision: unknown; x: number; y: number; anchor: HTMLElement; targets: readonly KeyframeMenuTarget[]; selected?: number;
}

export function focusEditedKeyframe(lane: HTMLElement | null, selector: string, at?: number) {
  const fallback = lane?.closest<HTMLElement>('.timeline-scroll, .timeline-inspector, [role="tabpanel"]');
  requestAnimationFrame(() => {
    if (!document.hasFocus() || !lane) return;
    const markers = [...lane.querySelectorAll<HTMLElement>(selector)];
    const target = at === undefined ? undefined : markers.find(marker => Number(marker.dataset.time) === at) ?? markers.find(marker => Math.abs(Number(marker.dataset.time) - at) <= 1e-8);
    const active = document.activeElement;
    if (active && active !== document.body && !lane.contains(active) && !active.closest('.parameter-context-menu')) return;
    (lane.isConnected ? target ?? markers[0] ?? lane : fallback?.isConnected ? fallback : undefined)?.focus({ preventScroll: true });
  });
}

export function useKeyframeContextMenu(revision: unknown) {
  const [state, setState] = useState<KeyframeMenuState>();
  const current = state?.revision === revision ? state : undefined;
  useLayoutEffect(() => { if (state && !current) setState(undefined); }, [state, current]);
  const close = () => { setState(undefined); if (current?.anchor.isConnected) current.anchor.focus({ preventScroll: true }); };
  const open = (anchor: HTMLElement, targets: readonly KeyframeMenuTarget[], x: number, y: number) => {
    if (!targets.length) return;
    anchor.focus({ preventScroll: true });
    setState({ revision, anchor, x, y, targets, selected: targets.length === 1 ? 0 : undefined });
  };
  const onContextMenu = (event: MouseEvent<HTMLElement>, targets: readonly KeyframeMenuTarget[]) => {
    event.preventDefault(); event.stopPropagation(); open(event.currentTarget, targets, event.clientX, event.clientY);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>, targets: () => readonly KeyframeMenuTarget[]) => {
    if (!timelineContextShortcut(event) || event.nativeEvent.isComposing) return false;
    event.preventDefault(); event.stopPropagation();
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!event.repeat) open(event.currentTarget, targets(), bounds.left, bounds.bottom);
    return true;
  };
  const target = current?.selected !== undefined ? current.targets[current.selected] : undefined;
  const actions: ParameterMenuAction[] = target ? [
    ...Object.entries(keyframeTransitions).map(([value, label]) => ({ label, shortcut: target.easing === value ? '✓' : undefined, disabled: !target.onEasing, run: () => { if (target.easing !== value) target.onEasing?.(value as KeyframeTransition); } })),
    ...(target.extraActions ?? []),
    { label: '复制关键帧', separator: true, disabled: !target.onDuplicate, run: () => target.onDuplicate?.() },
    { label: '删除关键帧', danger: true, disabled: !target.onDelete, run: () => target.onDelete?.() },
  ] : current?.targets.map((item, selected) => ({ label: item.label, shortcut: '›', run: () => setState({ ...current, selected }) })) ?? [];
  const menu = current && <span onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}><ParameterContextMenu key={current.selected ?? 'sources'} className="keyframe-context-menu" x={current.x} y={current.y} actions={actions} close={close} label={target ? `关键帧操作：${target.label}` : '选择同刻关键帧'} /></span>;
  return { onContextMenu, onKeyDown, menu };
}
