import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import type { GamePresetCanvas, GamePresetCanvasHotspot } from '../core/game-preset-layout';
import type { Project, VariableValue } from '../core/model';
import { gamePresetHotspotRect } from '../core/game-presets';
import type { AssetUrl } from './StageEditor';

type Rect = { x: number; y: number; width: number; height: number };
const clamp = (value: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, value));
const rounded = (value: number) => Math.round(value * 1000) / 1000;

export function GamePresetHotspotCanvas({ project, canvas, values, assetUrl, onChange }: {
  project: Project; canvas: GamePresetCanvas; values: Record<string, VariableValue>; assetUrl: AssetUrl;
  onChange: (patch: Record<string, VariableValue>) => void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; hotspot: GamePresetCanvasHotspot; resize: boolean; clientX: number; clientY: number; rect: Rect } | undefined>(undefined);
  const [selectedId, select] = useState(canvas.hotspots[0]?.id);
  const [failedUrl, setFailedUrl] = useState<string>();
  const pending = useRef<Record<string, VariableValue> | undefined>(undefined), frame = useRef<number | undefined>(undefined);
  const currentChange = useRef(onChange); currentChange.current = onChange;
  useEffect(() => () => { if (frame.current !== undefined) cancelAnimationFrame(frame.current); }, []);
  const flush = () => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
    const patch = pending.current; pending.current = undefined;
    if (patch) currentChange.current(patch);
  };
  const rectMode = canvas.mode === 'rect';
  const bounds = (rect: Rect): Rect => {
    const width = rectMode ? rounded(clamp(rect.width, .04, 1)) : 0;
    const height = rectMode ? rounded(clamp(rect.height, .04, 1)) : 0;
    return { x: rounded(clamp(rect.x, 0, 1 - width)), y: rounded(clamp(rect.y, 0, 1 - height)), width, height };
  };
  const rectangle = (hotspot: GamePresetCanvasHotspot) => gamePresetHotspotRect(hotspot, rectMode ? 'rect' : 'point', values);
  const label = (hotspot: GamePresetCanvasHotspot) => {
    const current = hotspot.labelInputId && values[hotspot.labelInputId];
    return typeof current === 'string' && current.trim() ? current : hotspot.label;
  };
  const write = (hotspot: GamePresetCanvasHotspot, next: Rect, batch = false) => {
    const safe = bounds(next), patch: Record<string, VariableValue> = { [hotspot.xInputId]: safe.x, [hotspot.yInputId]: safe.y };
    if (rectMode && hotspot.widthInputId && hotspot.heightInputId) Object.assign(patch, { [hotspot.widthInputId]: safe.width, [hotspot.heightInputId]: safe.height });
    if (!batch) { flush(); onChange(patch); return; }
    pending.current = patch;
    if (frame.current === undefined) frame.current = requestAnimationFrame(flush);
  };
  const begin = (event: PointerEvent<HTMLButtonElement>, hotspot: GamePresetCanvasHotspot, resize: boolean) => {
    if (event.button !== 0 || !surface.current || drag.current || !hotspot.xInputId || !hotspot.yInputId || rectMode && (!hotspot.widthInputId || !hotspot.heightInputId)) return;
    event.preventDefault(); event.stopPropagation(); event.currentTarget.focus();
    select(hotspot.id);
    drag.current = { pointerId: event.pointerId, hotspot, resize, clientX: event.clientX, clientY: event.clientY, rect: rectangle(hotspot) };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const active = drag.current, box = surface.current?.getBoundingClientRect();
    if (!active || active.pointerId !== event.pointerId || !box?.width || !box.height) return;
    const deltaX = (event.clientX - active.clientX) / box.width, deltaY = (event.clientY - active.clientY) / box.height;
    const next = active.resize ? { ...active.rect, width: clamp(active.rect.width + deltaX, .04, 1 - active.rect.x), height: clamp(active.rect.height + deltaY, .04, 1 - active.rect.y) }
      : { ...active.rect, x: active.rect.x + deltaX, y: active.rect.y + deltaY };
    write(active.hotspot, next, true);
  };
  const finish = (event: PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    if (event.type === 'pointerup') move(event);
    flush();
    drag.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const keyMove = (event: KeyboardEvent<HTMLButtonElement>, hotspot: GamePresetCanvasHotspot, resize: boolean) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    if (!hotspot.xInputId || !hotspot.yInputId || rectMode && (!hotspot.widthInputId || !hotspot.heightInputId)) return;
    event.preventDefault(); event.stopPropagation(); select(hotspot.id);
    const step = event.shiftKey ? .01 : .001, next = rectangle(hotspot);
    const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
    const delta = (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1) * step;
    if (resize) {
      if (horizontal) next.width = clamp(next.width + delta, .04, 1 - next.x);
      else next.height = clamp(next.height + delta, .04, 1 - next.y);
    } else if (horizontal) next.x += delta;
    else next.y += delta;
    write(hotspot, next);
  };
  const backgroundId = canvas.backgroundInputId && values[canvas.backgroundInputId];
  const background = typeof backgroundId === 'string' && project.assets.find(asset => asset.id === backgroundId && asset.kind === 'image');
  const backgroundUrl = background ? assetUrl(background.id) : undefined;
  const chosen = canvas.hotspots.find(hotspot => hotspot.id === selectedId) ?? canvas.hotspots[0];
  const chosenRect = chosen && rectangle(chosen);
  const ratio = canvas.aspectRatio ?? (project.width > 0 && project.height > 0 ? project.width / project.height : 16 / 9);
  return <div className="game-preset-canvas" aria-label={canvas.title || '底图标点画布'}>
    <div className="game-preset-canvas-heading"><strong>{canvas.title || '底图标点画布'}</strong><span>{rectMode ? '拖动区域 · 右下角调整大小' : '拖动标点定位'}</span></div>
    {canvas.description && <p className="muted">{canvas.description}</p>}
    <div ref={surface} className="game-preset-canvas-surface" style={{ aspectRatio: ratio }}>
      {backgroundUrl && failedUrl !== backgroundUrl ? <img className="game-preset-canvas-background" src={backgroundUrl} alt={background ? background.name : '场景底图'} draggable={false} onError={() => setFailedUrl(backgroundUrl)} />
        : <span className="game-preset-canvas-placeholder">{backgroundUrl ? '底图暂时无法显示，可继续调整标点' : '选择场景底图后可直接对照标点'}</span>}
      {canvas.hotspots.map(hotspot => {
        const rect = rectangle(hotspot), active = chosen?.id === hotspot.id;
        return <div key={hotspot.id} className={`game-preset-hotspot ${rectMode ? 'is-rect' : 'is-point'}${active ? ' is-selected' : ''}`} style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, ...(rectMode ? { width: `${rect.width * 100}%`, height: `${rect.height * 100}%` } : {}), '--hotspot-color': hotspot.color ?? '#64d6bd' } as CSSProperties}>
          <button type="button" className="game-preset-hotspot-target" data-hotspot-id={hotspot.id} aria-label={`拖动调查点：${label(hotspot)}`} aria-pressed={active} onFocus={() => select(hotspot.id)} onClick={() => select(hotspot.id)} onPointerDown={event => begin(event, hotspot, false)} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={() => { drag.current = undefined; flush(); }} onKeyDown={event => keyMove(event, hotspot, false)}><span>{label(hotspot)}</span></button>
          {rectMode && <button type="button" className="game-preset-hotspot-resize" data-hotspot-resize-id={hotspot.id} data-hotspot-handle="resize" aria-label={`调整调查区大小：${label(hotspot)}`} onFocus={() => select(hotspot.id)} onPointerDown={event => begin(event, hotspot, true)} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={() => { drag.current = undefined; flush(); }} onKeyDown={event => keyMove(event, hotspot, true)} />}
        </div>;
      })}
    </div>
    {chosen && chosenRect && <div className="game-preset-canvas-readout"><strong>{label(chosen)}</strong><output aria-label="选中调查点坐标">X {(chosenRect.x * 100).toFixed(1)}% · Y {(chosenRect.y * 100).toFixed(1)}%{rectMode && ` · W ${(chosenRect.width * 100).toFixed(1)}% · H ${(chosenRect.height * 100).toFixed(1)}%`}</output><small>方向键微调 0.1%，按住 Shift 微调 1%；也可填写下方坐标。</small></div>}
  </div>;
}
