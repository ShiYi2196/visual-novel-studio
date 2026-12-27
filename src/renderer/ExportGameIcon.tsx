import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ExportCheck, StudioBridge } from '../core/bridge';
import { gameIconOptions, isGameIconAsset, maxGameIconSide, type ExportSettings, type IconAppearance } from '../core/export-settings';
import { prepareIconSource, renderIconPixels, type PreparedIconSource } from '../core/icon-layout';
import type { Project } from '../core/model';
import { UiAssetSelect } from './AssetPicker';
import { Field } from './components';
import type { Commit } from './editor';
import { NumberInput } from './NumberInput';
import { NumericEditContext, useLiveParameterEdit } from './NumericEditContext';
import { SharedColorInput } from './SharedColorPicker';
import './export-game-icon.css';

const controls = [
  { key: 'iconScale', label: '缩放', hint: '输入正百分比。100% 时整张图片放入图标。' },
  { key: 'iconX', label: '水平位置', hint: '从 −100% 到 100%，正值向右。' },
  { key: 'iconY', label: '垂直位置', hint: '从 −100% 到 100%，正值向下。' },
] as const;

function percent(value: number) {
  const amount = value * 100;
  const rounded = Number(amount.toPrecision(15));
  return Number.isFinite(rounded) ? rounded : amount;
}

function IconPreview({ url, appearance, ready }: { url: string; appearance: IconAppearance; ready: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [source, setSource] = useState<PreparedIconSource>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (source || !ready) return;
    setFailed(false);
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      const width = image.naturalWidth, height = image.naturalHeight;
      if (!width || !height || width > maxGameIconSide || height > maxGameIconSide) { setFailed(true); return; }
      const buffer = document.createElement('canvas');
      try {
        buffer.width = width;
        buffer.height = height;
        const context = buffer.getContext('2d');
        if (!context) { setFailed(true); return; }
        context.drawImage(image, 0, 0);
        setSource(prepareIconSource(context.getImageData(0, 0, width, height)));
      } catch { setFailed(true); }
      finally { buffer.width = buffer.height = 0; }
    };
    image.onerror = () => setFailed(true);
    image.src = url;
    return () => { image.onload = image.onerror = null; };
  }, [url, ready, source]);
  useLayoutEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context || !source) return;
    const frame = context.createImageData(256, 256);
    renderIconPixels(source, frame, 256, 0, gameIconOptions(appearance));
    context.putImageData(frame, 0, 0);
  }, [appearance, source]);
  if (failed) return <small role="status">图标预览失败</small>;
  if (!source) return <small>{ready ? '加载中' : '等待检查'}</small>;
  return <canvas ref={canvas} role="img" aria-label="游戏图标预览" width={256} height={256} />;
}

export function ExportGameIcon({ project, settings, commit, bridge, assetUrl, check, revision, onSelect, onAppearance }: {
  project: Project; settings: ExportSettings; commit: Commit; bridge: StudioBridge; assetUrl?: (id?: string) => string | undefined;
  check?: ExportCheck['checks'][number]; revision: number; onSelect: (assetId?: string) => void;
  onAppearance: (label: string, patch: Partial<IconAppearance>) => void;
}) {
  const allowedIds = useMemo(() => project.assets.filter(isGameIconAsset).map(asset => asset.id), [project.assets]);
  const live = useLiveParameterEdit(project, commit);
  const target = settings.platform === 'android' ? 'android' : 'windows';
  const appearance = live.project.exportSettings?.[target] ?? settings[target];
  const selected = project.assets.find(asset => asset.id === settings.iconAssetId);
  const resolve = (id?: string) => {
    const asset = project.assets.find(item => item.id === id);
    return asset ? assetUrl?.(id) ?? bridge.assetUrl(asset.path) : undefined;
  };
  const url = selected && (!check || check.status === 'ready') ? resolve(selected.id) : undefined;
  return <div className="export-game-icon" role="group" aria-label="游戏图标设置">
    <div className="export-icon-choice">
      <span>游戏图标</span>
      <UiAssetSelect project={project} kind="image" category="all" label="游戏图标" empty="默认图标" buttonOnly
        buttonLabel={settings.iconAssetId ? selected?.name ?? '图标已丢失' : '选择 PNG 图片…'}
        buttonTitle={settings.iconAssetId ? undefined : '使用默认图标。可选择宽高各不超过 ' + maxGameIconSide + ' 像素、大小不超过 32 MB 的 PNG 图片。'}
        value={settings.iconAssetId} assetUrl={resolve} onChange={onSelect} allowedIds={allowedIds} importExtensions={['png']} />
      {settings.iconAssetId && <button type="button" className="small-button" onClick={() => onSelect()}>恢复默认图标</button>}
    </div>
    {selected && isGameIconAsset(selected) && <div className="export-icon-editor">
      <div className="export-icon-preview">
        {url ? <IconPreview key={JSON.stringify([project.id, selected.id, url, revision])} url={url} appearance={appearance} ready={check?.status === 'ready'} />
          : <small>{check?.status === 'info' ? '导出时读取' : check ? '图标不可用' : '等待检查'}</small>}
      </div>
      <div className="export-icon-controls">
        <NumericEditContext.Provider value={live.controls}>
          <div className="export-icon-transform">
            {controls.map(({ key, label, hint }) => <Field key={key} label={label} title={hint} numeric={{ unit: '%' }} layout="stacked">
              <NumberInput value={percent(appearance[key])} undoWithProject step={1}
                min={key === 'iconScale' ? undefined : -100} max={key === 'iconScale' ? undefined : 100}
                dragMin={key === 'iconScale' ? 0.01 : undefined} onChange={event => {
                  const value = event.target.valueAsNumber / 100;
                  if (key === 'iconScale' && !(value > 0)) return;
                  live.commit?.('图标' + label, draft => { if (draft.exportSettings) draft.exportSettings[target][key] = value; });
                }} />
            </Field>)}
          </div>
        </NumericEditContext.Provider>
        <div className="export-icon-background" onKeyDown={event => {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && event.target instanceof HTMLInputElement) event.target.blur();
        }}>
          <Field label="图标背景">
            <select value={appearance.iconBackgroundMode} onChange={event => onAppearance('图标背景', {
              iconBackgroundMode: event.target.value === 'solid' ? 'solid' : 'transparent',
            })}>
              <option value="transparent">透明</option><option value="solid">纯色</option>
            </select>
          </Field>
          {appearance.iconBackgroundMode === 'solid' && <SharedColorInput label="图标背景" hexLabel="图标背景颜色" allowAlpha={false}
            value={appearance.iconBackground} onChange={iconBackground => onAppearance('图标背景颜色', { iconBackground })} />}
          <button type="button" className="small-button" onClick={() => onAppearance('重置图标大小与位置', {
            iconScale: 1, iconX: 0, iconY: 0,
          })}>重置大小与位置</button>
        </div>
      </div>
    </div>}
  </div>;
}
