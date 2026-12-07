import { useState } from 'react';
import { characterDisplayPreset, characterDisplayPresets } from '../core/character-presets';
import { characterStationPose } from '../core/character-station-import';
import type { Project } from '../core/model';
import './character-station-import.css';

export function CharacterStationImport({ project, characterId, expressionId, framingId, scale, disabled, onImport }: {
  project: Project; characterId: string; expressionId?: string; framingId?: string; scale: number; disabled?: boolean;
  onImport: (pose: { x: number; y: number }) => void;
}) {
  const [error, setError] = useState('');
  return <div className="character-station-import">
    <select aria-label="导入角色站位" title="将站位写入当前关键帧，保留构图、缩放、旋转和不透明度" value="" disabled={disabled || !characterId} onChange={event => {
      try { onImport(characterStationPose(project, characterId, event.target.value, scale, expressionId, framingId)); setError(''); }
      catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    }}><option value="">导入角色站位…</option><option value="default">角色默认（{characterDisplayPreset(project, characterId)?.name ?? '默认站位'}）</option>{characterDisplayPresets(project, characterId).map(station => <option key={station.id} value={station.id}>{station.name}</option>)}</select>
    {error && <p role="alert">{error}</p>}
  </div>;
}
