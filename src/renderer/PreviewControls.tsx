import type { PreviewMode } from '../core/bridge';
import { previewModes } from '../core/preview-engines';

export const previewDisplays: Record<PreviewMode, { name: string; label: string; embedded: boolean }> = {
  embedded: { name: '编辑器内', label: '编辑器内试玩', embedded: true },
  window: { name: '独立窗口', label: '独立游戏窗口', embedded: false },
};

export function PreviewModeSelect({ label, preferred, onChange }: {
  label: string; preferred: PreviewMode; onChange: (mode: PreviewMode) => void;
}) {
  return <select aria-label={label} value={preferred}
    onChange={event => { const mode = previewModes.find(item => item === event.target.value); if (mode) onChange(mode); }}>
    {previewModes.map(mode => <option key={mode} value={mode}>{previewDisplays[mode].label}</option>)}
  </select>;
}
