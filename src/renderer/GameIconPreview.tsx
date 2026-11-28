import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { androidIconLayout, prepareIconSource, renderIconPixels, type PreparedIconSource } from '../core/icon-layout';
import type { ExportSettings } from '../core/export-settings';

function IconCanvases({ pixels, appearance, android = false }: {
  pixels?: PreparedIconSource; appearance: ExportSettings['windows'] | ExportSettings['android']; android?: boolean;
}) {
  const first = useRef<HTMLCanvasElement>(null), second = useRef<HTMLCanvasElement>(null);
  const buffer = useRef<ImageData>(undefined);
  const { iconScale: scale, iconX: x, iconY: y, iconBackgroundMode, iconBackground } = appearance;
  const background = iconBackgroundMode === 'solid' ? iconBackground : undefined;
  const layout = androidIconLayout(android ? scale : 1);
  const size = android ? layout.canvas : 256, viewSize = android ? layout.mask : size, inset = android ? layout.inset : 0;
  useLayoutEffect(() => {
    const ctx = first.current?.getContext('2d');
    if (!ctx || !pixels) return;
    const previous = buffer.current;
    const frame = previous?.width === viewSize ? previous : (buffer.current = ctx.createImageData(viewSize, viewSize));
    renderIconPixels(pixels, frame, size, inset, { scale: android ? 1 : scale, x, y, offsetExtent: viewSize, background, viewSize });
    ctx.putImageData(frame, 0, 0);
    second.current?.getContext('2d')?.putImageData(frame, 0, 0);
  }, [pixels, android, size, viewSize, inset, scale, x, y, background]);

  return (android ? ['Android 圆角', 'Android 圆形'] : ['Windows']).map((label, index) => <div key={label} style={{ display: 'grid', justifyItems: 'center', gap: 8 }}>
    <div className="icon-preview-frame" style={{ position: 'relative', width: 88, height: 88, borderRadius: android ? index ? '50%' : '26%' : 4, overflow: 'hidden' }}>
      <canvas ref={index ? second : first} width={viewSize} height={viewSize} role="img" aria-label={label + '图标预览'} style={{ display: 'block', width: '100%', height: '100%' }} />
      {android && <div aria-label="图案安全区域" style={{ position: 'absolute', inset: `${(1 - layout.safeDiameter / layout.mask) * 50}%`, border: '1px dashed #fff8', borderRadius: '50%', pointerEvents: 'none' }} />}
    </div><small>{label}</small>
  </div>);
}

function LoadedIconPreview({ source, settings }: { source: string; settings: ExportSettings }) {
  const [pixels, setPixels] = useState<PreparedIconSource>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const image = new Image(); image.crossOrigin = 'anonymous';
    image.onload = () => {
      const canvas = document.createElement('canvas');
      try {
        canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) { setFailed(true); return; }
        ctx.drawImage(image, 0, 0); setPixels(prepareIconSource(ctx.getImageData(0, 0, canvas.width, canvas.height)));
      } catch { setFailed(true); }
      finally { canvas.width = canvas.height = 0; }
    };
    image.onerror = () => setFailed(true); image.src = source;
    return () => { image.onload = null; image.onerror = null; };
  }, [source]);
  if (failed) return <p className="muted" role="status">图片无法预览。</p>;
  return <div aria-label="游戏图标裁切预览" style={{ display: 'flex', gap: 24, padding: '12px 0', flexWrap: 'wrap' }}>
    <IconCanvases pixels={pixels} appearance={settings.windows} />
    <IconCanvases pixels={pixels} appearance={settings.android} android />
  </div>;
}

export function GameIconPreview({ source, settings }: { source?: string; settings: ExportSettings }) {
  return source ? <LoadedIconPreview key={source} source={source} settings={settings} /> : null;
}
