import { useContext } from 'react';
import type { GamePresetLayoutField } from '../core/game-preset-layout';
import type { Project } from '../core/model';
import { AssetAudioPreview, UiAssetSelect } from './AssetPicker';
import { AssetPathContext } from './AssetPathContext';
import { browserBridge } from './browserBridge';
import type { AssetUrl } from './StageEditor';
import './game-preset-asset.css';

export function useGamePresetAssetUrl(project: Project): AssetUrl {
  const resolvePath = useContext(AssetPathContext);
  return assetId => {
    const asset = project.assets.find(item => item.id === assetId);
    return asset ? (resolvePath ?? (window.studio ?? browserBridge).assetUrl)(asset.path) : undefined;
  };
}

export function GamePresetAssetField({ project, label, value, kind, assetUrl, onChange }: {
  project: Project; label: string; value: string; kind?: GamePresetLayoutField['assetKind']; assetUrl: AssetUrl; onChange: (value: string) => void;
}) {
  const asset = project.assets.find(item => item.id === value && (!kind || item.kind === kind));
  const url = asset && assetUrl(asset.id);
  return <div className="game-preset-asset"><UiAssetSelect project={project} kind={kind ?? 'all'} category="all" value={value} onChange={next => onChange(next ?? '')} assetUrl={assetUrl} label={label} empty="选择素材" />
    {asset?.kind === 'image' && url && <img src={url} alt={asset.name} loading="lazy" />}
    {asset?.kind === 'audio' && url && <AssetAudioPreview assetId={asset.id} src={url} label={`试听 ${asset.name}`} compact />}
  </div>;
}
