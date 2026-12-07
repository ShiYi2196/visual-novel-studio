import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { FlipHorizontal2, FlipVertical2, RotateCcw, RotateCw, Save } from 'lucide-react';
import { applyCropRatio, checkImageCopySize, cropBetween, cropOutputSize, editCropField, fullImageCrop, moveImageCrop, resizeImageCrop, type CropHandle, type CropPoint, type CropRatio, type PixelCrop } from '../core/asset-image-crop';

interface ImageEdits { turns: number; flipX: boolean; flipY: boolean }
const initialEdits: ImageEdits = { turns: 0, flipX: false, flipY: false };
const cropLabels = { x: '左', y: '上', width: '宽', height: '高' };
const handleLabels: Record<CropHandle, string> = { nw: '左上角', n: '上边', ne: '右上角', e: '右边', se: '右下角', s: '下边', sw: '左下角', w: '左边' };

function renderCrop(canvas: HTMLCanvasElement, image: ImageBitmap, crop: PixelCrop, edits: ImageEdits, maximumSide?: number) {
  const size = cropOutputSize(crop, edits.turns);
  const factor = maximumSide ? Math.min(1, maximumSide / Math.max(size.width, size.height)) : 1;
  canvas.width = Math.max(1, Math.round(size.width * factor)); canvas.height = Math.max(1, Math.round(size.height * factor));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法创建图片画布。');
  context.translate(canvas.width / 2, canvas.height / 2);
  context.scale((edits.flipX ? -1 : 1) * canvas.width / size.width, (edits.flipY ? -1 : 1) * canvas.height / size.height);
  context.rotate(edits.turns * Math.PI / 2);
  context.drawImage(image, crop.x, crop.y, crop.width, crop.height, -crop.width / 2, -crop.height / 2, crop.width, crop.height);
}

export function AssetImageEditor({ url, name, onCancel, onSaved, onBusy }: { url: string; name: string; onCancel: () => void; onSaved: (file: string) => void; onBusy: (busy: boolean) => void }) {
  const [source, setSource] = useState<ImageBitmap>();
  const [crop, setCrop] = useState<PixelCrop>();
  const [ratio, setRatio] = useState<CropRatio>('free');
  const [edits, setEdits] = useState(initialEdits);
  const [error, setError] = useState(''), [saving, setSaving] = useState(false);
  const sourceCanvas = useRef<HTMLCanvasElement>(null), resultCanvas = useRef<HTMLCanvasElement>(null);
  const plane = useRef<HTMLDivElement>(null);
  const active = useRef(false), writing = useRef(false);
  const gesture = useRef<{ pointer: number; start: CropPoint; before: PixelCrop; mode: 'draw' | 'move' | CropHandle } | null>(null);
  const cancelGesture = useCallback(() => {
    const current = gesture.current;
    if (!current) return;
    gesture.current = null; setCrop(current.before);
    if (plane.current?.hasPointerCapture(current.pointer)) plane.current.releasePointerCapture(current.pointer);
  }, []);
  useEffect(() => {
    window.addEventListener('blur', cancelGesture);
    return () => window.removeEventListener('blur', cancelGesture);
  }, [cancelGesture]);
  useEffect(() => {
    const request = new AbortController(); let image: ImageBitmap | undefined; active.current = true;
    void (async () => {
      const response = await fetch(url, { signal: request.signal });
      if (!response.ok) throw new Error('无法读取原图，请检查素材文件。');
      const bitmap = await createImageBitmap(await response.blob());
      if (request.signal.aborted) { bitmap.close(); return; }
      image = bitmap; setSource(bitmap); setCrop(fullImageCrop(bitmap));
    })().catch(reason => { if (!request.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { active.current = false; request.abort(); image?.close(); };
  }, [url]);
  useLayoutEffect(() => {
    if (source && sourceCanvas.current) renderCrop(sourceCanvas.current, source, fullImageCrop(source), initialEdits, 1600);
  }, [source]);
  useLayoutEffect(() => {
    if (resultCanvas.current && source && crop) renderCrop(resultCanvas.current, source, crop, edits, 360);
  }, [source, crop, edits]);
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - bounds.left) / bounds.width * source!.width, y: (event.clientY - bounds.top) / bounds.height * source!.height };
  };
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    const current = gesture.current;
    if (!current || current.pointer !== event.pointerId || !source) return;
    const position = point(event), delta = { x: position.x - current.start.x, y: position.y - current.start.y };
    setCrop(current.mode === 'draw' ? cropBetween(current.start, position, source, ratio) ?? current.before
      : current.mode === 'move' ? moveImageCrop(current.before, delta, source)
      : resizeImageCrop(current.before, current.mode, delta, source, ratio));
  };
  const save = async () => {
    const output = document.createElement('canvas');
    if (!crop || !source || writing.current) return;
    writing.current = true; setSaving(true); onBusy(true); setError('');
    try {
      checkImageCopySize(crop);
      renderCrop(output, source, crop, edits);
      const blob = await new Promise<Blob>((resolve, reject) => output.toBlob(value => value ? resolve(value) : reject(new Error('无法生成 PNG 副本，请缩小裁剪范围。')), 'image/png'));
      if (!active.current) return;
      if (window.studio) {
        if (!window.studio.saveImageCopy) throw new Error('当前编辑器未提供图片副本保存接口。');
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (!active.current) return;
        const file = await window.studio.saveImageCopy(name, bytes);
        if (file && active.current) onSaved(file);
      } else {
        const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `${name.replace(/\.[^.]+$/, '')}-副本.png`;
        link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000); onSaved(link.download);
      }
    } catch (reason) { if (active.current) setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { output.width = 0; writing.current = false; if (active.current) { setSaving(false); onBusy(false); } }
  };
  const selectionStyle = source && crop ? { left: `${crop.x / source.width * 100}%`, top: `${crop.y / source.height * 100}%`, width: `${crop.width / source.width * 100}%`, height: `${crop.height / source.height * 100}%` } : undefined;
  return <div className="asset-image-editor">
    {source && crop ? <div className="asset-crop-workspace">
      <div className="asset-crop-viewport"><div ref={plane} className="asset-crop-plane" style={{ '--crop-aspect': source.width / source.height } as CSSProperties}
        role="group" aria-label="原图裁剪选区" tabIndex={0}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape' && gesture.current) { event.preventDefault(); event.stopPropagation(); cancelGesture(); return; }
          if (writing.current || gesture.current || event.ctrlKey || event.metaKey || event.altKey) return;
          const distance = event.shiftKey ? 10 : 1;
          const delta = { x: event.key === 'ArrowLeft' ? -distance : event.key === 'ArrowRight' ? distance : 0, y: event.key === 'ArrowUp' ? -distance : event.key === 'ArrowDown' ? distance : 0 };
          if (!delta.x && !delta.y) return;
          event.preventDefault(); event.stopPropagation();
          const handle = (event.target as HTMLElement).closest<HTMLElement>('[data-crop-handle]')?.dataset.cropHandle as CropHandle | undefined;
          setCrop(handle ? resizeImageCrop(crop, handle, delta, source, ratio) : moveImageCrop(crop, delta, source));
        }}
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary || gesture.current || writing.current) return;
          event.preventDefault();
          const handle = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-crop-handle]');
          (handle ?? event.currentTarget).focus({ preventScroll: true });
          event.currentTarget.setPointerCapture(event.pointerId);
          const mode = handle?.dataset.cropHandle as CropHandle | undefined ?? ((event.target as HTMLElement).closest('.asset-crop-selection') ? 'move' : 'draw');
          gesture.current = { pointer: event.pointerId, start: point(event), before: crop, mode };
        }}
        onPointerMove={drag} onPointerUp={event => { if (gesture.current?.pointer === event.pointerId) { drag(event); gesture.current = null; event.currentTarget.releasePointerCapture(event.pointerId); } }} onPointerCancel={cancelGesture} onLostPointerCapture={cancelGesture}>
        <div className="asset-crop-surface"><canvas ref={sourceCanvas} aria-label="裁剪原图" /><div className="asset-crop-shade" style={selectionStyle} /></div>
        <div className="asset-crop-selection" style={selectionStyle} title="拖动移动裁剪框；方向键微调，Shift 加大步长">
          {(Object.keys(handleLabels) as CropHandle[]).map(handle => <button key={handle} type="button" className={`asset-crop-handle crop-${handle}`} data-crop-handle={handle} aria-label={`调整裁剪框${handleLabels[handle]}`} title={`拖动${handleLabels[handle]}调整裁剪范围`} disabled={saving} />)}
        </div>
      </div></div>
      <fieldset className="asset-crop-tools" disabled={saving}>
        <label>裁剪比例<select aria-label="裁剪比例" value={ratio} onChange={event => { const next = event.target.value as CropRatio; setRatio(next); setCrop(applyCropRatio(crop, source, next)); }}><option value="free">自由</option><option value="original">原图比例</option><option value="square">正方形 1:1</option></select></label>
        <div className="asset-crop-fields">{(Object.keys(cropLabels) as (keyof PixelCrop)[]).map(field => <label key={field}>{cropLabels[field]}<input type="number" aria-label={`裁剪${cropLabels[field]}（像素）`} key={crop[field]} defaultValue={crop[field]} min={field === 'x' || field === 'y' ? 0 : 1} step={1}
          onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} onBlur={event => { const next = editCropField(crop, field, event.target.valueAsNumber, source, ratio); event.target.value = String(next[field]); setCrop(next); }} /></label>)}</div>
        <div className="asset-crop-transform">{[
          { label: '向右旋转 90°', icon: RotateCw, click: () => setEdits({ ...edits, turns: (edits.turns + 1) % 4 }) },
          { label: '水平翻转', icon: FlipHorizontal2, pressed: edits.flipX, click: () => setEdits({ ...edits, flipX: !edits.flipX }) },
          { label: '垂直翻转', icon: FlipVertical2, pressed: edits.flipY, click: () => setEdits({ ...edits, flipY: !edits.flipY }) },
          { label: '恢复原图', icon: RotateCcw, click: () => { setCrop(fullImageCrop(source)); setRatio('free'); setEdits(initialEdits); } },
        ].map(tool => <button key={tool.label} type="button" className="icon-button" title={tool.label} aria-label={tool.label} aria-pressed={tool.pressed} onClick={tool.click}><tool.icon size={16} /></button>)}</div>
        <figure><figcaption>副本预览</figcaption><canvas aria-label="图片副本预览" ref={resultCanvas} /><span>{cropOutputSize(crop, edits.turns).width} × {cropOutputSize(crop, edits.turns).height} · 单帧 PNG</span></figure>
      </fieldset>
    </div> : !error && <p role="status">正在读取原图…</p>}
    {error && <p role="alert" className="asset-image-error">{error}</p>}
    <div className="asset-crop-actions"><button type="button" className="small-button" disabled={saving} onClick={onCancel}>取消编辑</button><button type="button" className="small-button primary" disabled={!crop || saving} onClick={() => void save()}><Save size={14} />{saving ? '正在另存…' : '另存 PNG 副本…'}</button></div>
  </div>;
}
