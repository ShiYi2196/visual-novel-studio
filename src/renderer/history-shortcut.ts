export type HistoryCommand = 'undo' | 'redo';

export function historyShortcut(event: KeyboardEvent): HistoryCommand | undefined {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || !(event.ctrlKey || event.metaKey)) return;
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && !event.shiftKey) return 'redo';
}
