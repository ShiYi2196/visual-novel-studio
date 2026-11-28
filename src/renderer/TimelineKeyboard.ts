import type { KeyboardEvent } from 'react';

export function timelineSpaceShortcut(event: KeyboardEvent<HTMLElement>) {
  return event.code === 'Space' && !event.defaultPrevented && !event.nativeEvent.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey &&
    !(event.target as Element).closest('button, summary, a[href], input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], .timeline-clip, .composition-track-clip');
}

export function timelineContextShortcut(event: KeyboardEvent<HTMLElement>) {
  return !event.nativeEvent.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10');
}
