import { cloneElement, useCallback, useState, type HTMLAttributes, type ReactElement } from 'react';
import type { timelineVariableActions } from '../core/timeline-parameter-browser';
import { ParameterContextMenu, type ParameterMenuAction } from './ParameterContextMenu';

export type TimelineVariableAction = { scope: keyof typeof timelineVariableActions; run: () => void; label?: string; disabled?: boolean };
export type TimelineVariableActionFor = (fieldKey: string) => TimelineVariableAction | undefined;

type Editor = HTMLInputElement | HTMLTextAreaElement;
type MenuPoint = { x: number; y: number; editor?: Editor; focused?: HTMLElement };
type TargetProps = HTMLAttributes<HTMLElement> & { 'data-timeline-field'?: string; 'data-variable-action'?: string };

function editActions(editor: Editor, notify: (message: string) => void): ParameterMenuAction[] {
  const edit = (command: 'cut' | 'copy' | 'paste', shortcut: string) => async () => {
    if (!editor.isConnected || editor.matches(':disabled')) return;
    editor.focus({ preventScroll: true });
    try {
      if (document.execCommand(command)) return;
      if (command === 'paste') {
        const before = editor.value, start = editor.selectionStart, end = editor.selectionEnd;
        const text = await navigator.clipboard.readText();
        if (!editor.isConnected || document.activeElement !== editor || editor.value !== before || start !== editor.selectionStart || end !== editor.selectionEnd) return;
        if (document.execCommand('insertText', false, text)) return;
      }
    } catch { /* Clipboard access may be unavailable in a browser. */ }
    notify(`无法使用剪贴板，请用 ${shortcut}。`);
  };
  return [
    { label: '剪切', shortcut: 'Ctrl+X', separator: true, disabled: editor.readOnly, run: edit('cut', 'Ctrl+X') },
    { label: '复制', shortcut: 'Ctrl+C', run: edit('copy', 'Ctrl+C') },
    { label: '粘贴', shortcut: 'Ctrl+V', disabled: editor.readOnly, run: edit('paste', 'Ctrl+V') },
    { label: '全选', shortcut: 'Ctrl+A', run: () => { editor.focus({ preventScroll: true }); editor.select(); } },
  ];
}

export function TimelineVariableTarget({ fieldKey, action, children }: { fieldKey: string; action?: TimelineVariableAction; children: ReactElement<TargetProps> }) {
  const [point, setPoint] = useState<MenuPoint>();
  const [notice, setNotice] = useState('');
  const close = useCallback(() => {
    setPoint(undefined);
    const focused = point?.focused;
    if (focused) requestAnimationFrame(() => {
      if (document.hasFocus() && document.activeElement === document.body && focused.isConnected && !focused.matches(':disabled') && focused.getClientRects().length) focused.focus({ preventScroll: true });
    });
  }, [point]);
  const open = (host: HTMLElement, origin: EventTarget, location?: { x: number; y: number }) => {
    if (!action || !(origin instanceof HTMLElement) && !(origin instanceof SVGElement) || !host.contains(origin) || origin.closest('[role="dialog"],dialog') !== host.closest('[role="dialog"],dialog')) return false;
    const target = origin.closest('input,textarea');
    const editor = target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement && ['text', 'number', 'search', 'url', 'tel', 'email'].includes(target.type) ? target : undefined;
    const focused = document.activeElement;
    const bounds = (origin instanceof HTMLElement ? origin : host).getBoundingClientRect();
    setNotice('');
    setPoint({ ...(location ?? { x: bounds.left, y: bounds.bottom }), editor, focused: focused instanceof HTMLElement && focused !== document.body ? focused : undefined });
    return true;
  };
  const label = action?.label ?? '设为变量';
  const row = cloneElement(children, { 'data-timeline-field': fieldKey, 'data-variable-action': action ? label : undefined,
    title: children.props.title ?? (action ? `右键：${label}` : undefined),
    onContextMenu: event => {
      children.props.onContextMenu?.(event);
      if (!event.defaultPrevented && open(event.currentTarget, event.target, { x: event.clientX, y: event.clientY })) { event.preventDefault(); event.stopPropagation(); }
    },
    onKeyDown: event => {
      children.props.onKeyDown?.(event);
      if (!event.defaultPrevented && (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) && open(event.currentTarget, event.target)) { event.preventDefault(); event.stopPropagation(); }
    },
  });
  return <>{row}{point && action && <ParameterContextMenu x={point.x} y={point.y} label="属性操作" retainEditor={point.editor} actions={[{ label, disabled: action.disabled, run: action.run }, ...(point.editor ? editActions(point.editor, setNotice) : [])]} close={close} />}{notice && <small className="muted" role="status">{notice}</small>}</>;
}

