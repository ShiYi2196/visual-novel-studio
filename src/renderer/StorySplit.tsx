import { useState } from 'react';
import { usePanelSplit } from './usePanelSplit';

export function useStorySplit(options?: { storageKey: string; defaultRatio: number; label: string }) {
  const storageKey = options?.storageKey ?? 'vns:story-split', initial = (options?.defaultRatio ?? .51) * 100;
  const [percent, setPercent] = useState(() => {
    try {
      const stored = localStorage.getItem(storageKey), parsed = Number(stored) * 100;
      return stored?.trim() && Number.isFinite(parsed) ? Math.max(25, Math.min(75, parsed)) : initial;
    } catch { return initial; }
  });
  const { root, preview, divider } = usePanelSplit(storageKey);
  const ratio = (preview?.value ?? percent) / 100;
  return { root, style: { gridTemplateColumns: `minmax(0, ${ratio}fr) 6px minmax(0, ${1 - ratio}fr)` }, divider: divider({
    axis: 'left', label: options?.label ?? '调整文本与预览宽度', className: 'story-split-divider', value: percent, initial, limits: [25, 75], gutter: 6,
    onCommit: next => { setPercent(next); try { localStorage.setItem(storageKey, String(next / 100)); } catch { /* Optional layout preference. */ } },
  }) };
}
