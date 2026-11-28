import { useMemo } from 'react';
import type { Project } from '../core/model';
import { immutableAuthoringIndex } from './authoring-index';
import { AssetAudioPreview, UiAssetSelect, type UiAssetPickerPreset } from './AssetPicker';
import { useUiInspectorGroupActive } from './UiInspectorContext';
import type { AssetUrl } from './StageEditor';
import './ui-sound-asset-field.css';

interface Props {
  project: Project; assetUrl: AssetUrl; label: string; value: string | null | undefined;
  onChange: (value: string | null | undefined) => void;
  inherit?: { label: string; assetId?: string }; disabled?: boolean;
}

/** The caller owns the Field and property permissions; this control only chooses
 * an explicit sound, inheritance, or silence after the browser is confirmed. */
export function UiSoundAssetField({ project, assetUrl, label, value, onChange, inherit, disabled = false }: Props) {
  const index = immutableAuthoringIndex.assets(project);
  const active = useUiInspectorGroupActive();
  const unavailable = disabled || !active;
  const mode = typeof value === 'string' ? 'asset' : value === undefined && inherit ? 'inherit' : 'silent';
  const effectiveId = typeof value === 'string' ? value : mode === 'inherit' ? inherit?.assetId : undefined;
  const candidate = index.byId.get(effectiveId ?? '');
  const effective = candidate?.kind === 'audio' ? candidate : undefined;
  const effectiveName = effective?.name ?? (effectiveId ? '音频已删除或类型不符' : '不播放');
  const buttonLabel = mode === 'inherit' ? inherit!.label : mode === 'silent' ? '不播放' : effective?.name ?? '音频已删除或类型不符';
  const presets = useMemo<readonly UiAssetPickerPreset[]>(() => [
    ...(inherit ? [{ id: 'inherit', label: inherit.label, assetId: inherit.assetId, description: `当前：${effectiveNameFor(index.byId.get(inherit.assetId ?? ''), inherit.assetId)}` }] : []),
    { id: 'silent', label: '不播放' },
  ], [index, inherit?.label, inherit?.assetId]);
  const change = (next: string | null | undefined) => { if (!unavailable) onChange(next); };
  return <span className="ui-sound-asset-field" data-ui-sound-field={label} data-ui-sound-mode={mode} data-ui-sound-asset={effective?.id}>
    <span className="ui-sound-asset-row">
      <UiAssetSelect key={project.id} project={project} assetUrl={assetUrl} kind="audio" category="sound" buttonOnly label={label} empty="不播放" value={typeof value === 'string' ? value : undefined}
        buttonLabel={buttonLabel} buttonTitle={`${buttonLabel}${mode === 'inherit' ? `\n当前：${effectiveName}` : ''}${effective ? `\n${effective.sourcePath ?? effective.path}` : ''}\n点击搜索或按文件夹选择音频`}
        presets={presets} selectedPreset={mode === 'asset' ? undefined : mode} onPresetChange={id => change(id === 'inherit' ? undefined : null)} onChange={id => { if (id) change(id); }}
        allowEmpty={false} allowImport={false} confirmSelection disabled={unavailable} />
      {effective && <AssetAudioPreview key={`${project.id}:${mode}:${effective.id}`} assetId={effective.id} src={assetUrl(effective.id)} label={`试听${label}`} compact disabled={unavailable} />}
    </span>
    {mode === 'inherit' && <small className="ui-sound-asset-status" role="status">当前：{effectiveName}</small>}
    {mode === 'asset' && !effective && <small className="ui-sound-asset-status" role="status">所选音频已删除或类型不符。</small>}
  </span>;
}

function effectiveNameFor(asset: Project['assets'][number] | undefined, id?: string) {
  return asset?.kind === 'audio' ? asset.name : id ? '音频已删除或类型不符' : '不播放';
}
