import { useContext, useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import type { AssetUrl } from './StageEditor';
import { NumericEditContext } from './NumericEditContext';

export interface InvestigationCanvasPoint {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  appearance: 'label' | 'image' | 'hidden';
  assetId?: string;
}
type Rectangle = Pick<InvestigationCanvasPoint, 'x' | 'y' | 'width' | 'height'>;
const limit = (value: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, value));
const rounded = (value: number) => Math.round(value * 10000) / 10000;

export function InvestigationSceneCanvas({ title, description, backgroundAssetId, points, selectedId, aspectRatio, assetUrl, testing = false, blocked = false, detail, onSelect, onChange, onActivate, onAdd, onComplete, onCancel }: {
  title: string; description: string; backgroundAssetId?: string; points: readonly InvestigationCanvasPoint[]; selectedId?: string;
  aspectRatio: number; assetUrl: AssetUrl; testing?: boolean; blocked?: boolean; detail?: string;
  onSelect: (id: string) => void; onChange: (id: string, rect: Rectangle) => void;
  onActivate: (id: string) => void; onAdd?: (x: number, y: number) => void;
  onComplete?: () => void; onCancel?: () => void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const numericEdit = useContext(NumericEditContext);
  const gesture = useRef<{ id: string; pointer: number; x: number; y: number; rect: Rectangle; resize: boolean; target: HTMLButtonElement } | undefined>(undefined);
  const latest = useRef(onChange); latest.current = onChange;
  const stop = (cancel = false) => {
    const current = gesture.current; gesture.current = undefined;
    if (!current) return;
    if (cancel) latest.current(current.id, current.rect);
    numericEdit?.finish(cancel);
    if (current.target.hasPointerCapture(current.pointer)) current.target.releasePointerCapture(current.pointer);
  };
  useEffect(() => {
    const blur = () => stop(true);
    window.addEventListener('blur', blur);
    return () => { window.removeEventListener('blur', blur); if (gesture.current) numericEdit?.finish(true); gesture.current = undefined; };
  }, []);
  useEffect(() => { if (testing) stop(true); }, [testing]);
  const start = (event: PointerEvent<HTMLButtonElement>, point: InvestigationCanvasPoint, resize: boolean) => {
    if (testing || event.button !== 0 || gesture.current) return;
    event.preventDefault(); event.stopPropagation(); onSelect(point.id); event.currentTarget.focus();
    numericEdit?.begin();
    gesture.current = { id: point.id, pointer: event.pointerId, x: event.clientX, y: event.clientY, rect: { x: point.x, y: point.y, width: point.width, height: point.height }, resize, target: event.currentTarget };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const current = gesture.current, bounds = surface.current?.getBoundingClientRect();
    if (!current || current.pointer !== event.pointerId || !bounds?.width || !bounds.height) return;
    const horizontal = (event.clientX - current.x) / bounds.width, vertical = (event.clientY - current.y) / bounds.height;
    const next = current.resize
      ? { ...current.rect, width: rounded(limit(current.rect.width + horizontal, .01, 1 - current.rect.x)), height: rounded(limit(current.rect.height + vertical, .01, 1 - current.rect.y)) }
      : { ...current.rect, x: rounded(limit(current.rect.x + horizontal, 0, 1 - current.rect.width)), y: rounded(limit(current.rect.y + vertical, 0, 1 - current.rect.height)) };
    onChange(current.id, next);
  };
  const keyboard = (event: KeyboardEvent<HTMLButtonElement>, point: InvestigationCanvasPoint, resize: boolean) => {
    if (testing || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && gesture.current) { event.preventDefault(); event.stopPropagation(); stop(true); return; }
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const amount = (event.shiftKey ? .01 : .001) * (event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1);
    const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight';
    const next = { x: point.x, y: point.y, width: point.width, height: point.height };
    if (resize) {
      if (horizontal) next.width = rounded(limit(next.width + amount, .01, 1 - next.x));
      else next.height = rounded(limit(next.height + amount, .01, 1 - next.y));
    } else if (horizontal) next.x = rounded(limit(next.x + amount, 0, 1 - next.width));
    else next.y = rounded(limit(next.y + amount, 0, 1 - next.height));
    onChange(point.id, next);
  };
  const background = backgroundAssetId ? assetUrl(backgroundAssetId) : undefined;
  return <div className={`investigation-scene-canvas${testing ? ' is-testing' : ''}`} ref={surface} style={{ aspectRatio }} aria-label={testing ? '场景互动预览' : '场景交互画布'} onDoubleClick={event => {
    if (testing || !onAdd || (event.target as Element).closest('button')) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    onAdd(limit((event.clientX - bounds.left) / bounds.width - .07, 0, .86), limit((event.clientY - bounds.top) / bounds.height - .06, 0, .88));
  }}>
    {background && <img className="investigation-scene-background" src={background} alt="场景底图" draggable={false} />}
    <div className="investigation-scene-caption"><strong>{title || '互动场景'}</strong>{description && <span>{description}</span>}</div>
    {points.map(point => {
      const image = point.assetId ? assetUrl(point.assetId) : undefined;
      return <div key={point.id} className={`investigation-scene-point is-${point.appearance}${selectedId === point.id ? ' is-selected' : ''}`} data-investigation-point={point.id} style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%`, width: `${point.width * 100}%`, height: `${point.height * 100}%` }}>
        <button type="button" disabled={testing && blocked} aria-label={testing ? `互动：${point.name}` : `选择互动点：${point.name}`} aria-pressed={!testing ? selectedId === point.id : undefined} onClick={() => testing ? onActivate(point.id) : onSelect(point.id)} onPointerDown={event => start(event, point, false)} onPointerMove={move} onPointerUp={event => { if (gesture.current?.pointer === event.pointerId) { move(event); stop(); } }} onPointerCancel={() => stop(true)} onLostPointerCapture={() => stop(true)} onKeyDown={event => keyboard(event, point, false)}>
          {point.appearance === 'image' && image ? <img src={image} alt={point.name} draggable={false} /> : point.appearance === 'label' ? <span>{point.name}</span> : !testing && <span className="investigation-hidden-label">{point.name} · 隐藏热区</span>}
        </button>
        {!testing && selectedId === point.id && <button type="button" className="investigation-scene-resize" aria-label={`调整互动点大小：${point.name}`} onPointerDown={event => start(event, point, true)} onPointerMove={move} onPointerUp={event => { if (gesture.current?.pointer === event.pointerId) { move(event); stop(); } }} onPointerCancel={() => stop(true)} onLostPointerCapture={() => stop(true)} onKeyDown={event => keyboard(event, point, true)} />}
      </div>;
    })}
    <div className="investigation-scene-detail">{detail}</div>
    <div className="investigation-scene-footer"><button type="button" disabled={!testing || blocked} onClick={onCancel}>取消互动</button><button type="button" disabled={!testing || blocked} onClick={onComplete}>完成互动</button></div>
    {!points.length && <span className="investigation-scene-empty">添加互动点，或双击画布放置</span>}
  </div>;
}
