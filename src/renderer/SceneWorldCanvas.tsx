import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { MoveDiagonal2, RotateCw } from 'lucide-react';
import type { Project } from '../core/model';
import { sceneLocalPoint, type ResolvedSceneEntity } from '../core/scene-world';
import { sceneObjectStyle } from './SceneObjectPreview';
import { sceneWorldSample } from './scene-world-canvas';
import { dragTransform, sceneGripPositions, sceneTransformPreview, stepTransform, type SceneAdjustment, type SceneGrip } from './scene-transform-gesture';
import type { AssetUrl } from './StageEditor';
import { useGodotStoryCanvas } from './useGodotStoryCanvas';
import { useStoryCanvasDraft } from './useStoryCanvasDraft';
import { releaseTimelinePointer, useTimelineGestureCancellation, type TimelinePointerCapture } from './useTimelineGestureCancellation';

export type SceneWorldRow = { object: ResolvedSceneEntity; label: string; ancestors: string[]; order: number };
export const scenePrefabTransfer = 'application/x-vns-scene-prefab';
export const sceneObjectTransfer = 'application/x-vns-scene-object';

type Props = {
  project: Project;
  rows: SceneWorldRow[];
  selectedId?: string;
  backgroundId?: string;
  assetUrl: AssetUrl;
  disabled: boolean;
  select: (id: string) => void;
  move: (id: string, horizontal: number, vertical: number, separate: boolean) => void;
  transform: (id: string, adjustment: SceneAdjustment) => void;
  place: (horizontal: number, vertical: number, prefabId?: string) => void;
};

type Drag = TimelinePointerCapture & { object: ResolvedSceneEntity; startX: number; startY: number; bounds: DOMRect; grip?: SceneGrip };
type Offset = { id: string; dx: number; dy: number };

function offsetFor(drag: Drag, event: PointerEvent, project: Project): Offset {
  const { object, startX, startY, bounds } = drag;
  const dx = Math.round((event.clientX - startX) * project.width / bounds.width);
  const dy = Math.round((event.clientY - startY) * project.height / bounds.height);
  return {
    id: object.id,
    dx: Math.max(Math.min(0, -object.worldX), Math.min(dx, Math.max(0, project.width - object.worldX))),
    dy: Math.max(Math.min(0, -object.worldY), Math.min(dy, Math.max(0, project.height - object.worldY))),
  };
}

export function SceneWorldCanvas({ project, rows, selectedId, backgroundId, assetUrl, disabled, select, move, transform, place }: Props) {
  const canvas = useRef<HTMLDivElement>(null);
  const gesture = useRef<Drag | undefined>(undefined);
  const [offset, setOffset] = useState<Offset>();
  const [viewport, setViewport] = useState<DOMRectReadOnly>();
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setViewport(entry.contentRect));
    observer.observe(canvas.current!);
    return () => observer.disconnect();
  }, []);
  const [adjustment, setAdjustment] = useState<SceneAdjustment>();
  const preview = useMemo(() => adjustment && selectedId ? sceneTransformPreview(rows, selectedId, adjustment) : undefined, [rows, selectedId, adjustment]);
  const ordered = useMemo(() => [...rows].sort((first, second) => first.object.layer - second.object.layer || first.order - second.order), [rows]);
  const sample = useMemo(() => sceneWorldSample(project, ordered.map(row => row.object), backgroundId), [project, ordered, backgroundId]);
  const godot = useGodotStoryCanvas(sample);
  const colliders = ordered.filter(({ object }) => object.speed > 0 || object.collision !== 'none');
  const selected = rows.find(row => row.object.id === selectedId);
  const moving = offset ? rows.find(row => row.object.id === offset.id)?.object : selectedId && preview?.get(selectedId);
  useStoryCanvasDraft(moving ? {
    kind: 'scene', id: moving.id, rotation: moving.worldRotation, scale: moving.worldScale,
    x: moving.worldX + (offset?.dx ?? 0), y: moving.worldY + (offset?.dy ?? 0),
    children: rows.filter(row => row.ancestors.includes(moving.id)).map(row => row.object.id),
  } : undefined, godot.preview);
  const grips = selected && viewport && !offset && sceneGripPositions(preview?.get(selected.object.id) ?? selected.object, project, viewport);
  const cancel = () => {
    const drag = gesture.current;
    gesture.current = undefined;
    setOffset(undefined);
    setAdjustment(undefined);
    releaseTimelinePointer(drag);
  };
  useTimelineGestureCancellation(cancel, () => [gesture.current], [project, disabled]);

  const adjust = (object: ResolvedSceneEntity, change: SceneAdjustment) => {
    if ('scale' in change ? change.scale !== (object.scale ?? 1) : change.rotation !== (object.rotation ?? 0)) transform(object.id, change);
  };

  const moveCenter = (object: ResolvedSceneEntity, worldX: number, worldY: number, separate: boolean) => {
    const parent = object.parentId ? rows.find(row => row.object.id === object.parentId)?.object : undefined;
    const local = sceneLocalPoint(parent, worldX, worldY);
    move(object.id, local.x, local.y, separate);
  };
  const start = (event: PointerEvent<HTMLButtonElement>, object: ResolvedSceneEntity, grip?: SceneGrip) => {
    if (disabled || event.button !== 0 || !event.isPrimary || gesture.current || !canvas.current) return;
    const bounds = canvas.current.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    event.preventDefault();
    const element = event.currentTarget;
    element.focus({ preventScroll: true });
    select(object.id);
    element.setPointerCapture(event.pointerId);
    gesture.current = { object, element, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, bounds, grip };
  };
  const dragObject = (event: PointerEvent, finish = false) => {
    const drag = gesture.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (drag.grip) {
      const centerX = drag.bounds.left + drag.object.worldX * drag.bounds.width / project.width;
      const centerY = drag.bounds.top + drag.object.worldY * drag.bounds.height / project.height;
      const change = dragTransform(drag.object, drag.grip, { x: drag.startX - centerX, y: drag.startY - centerY },
        { x: event.clientX - centerX, y: event.clientY - centerY }, event.shiftKey);
      if (!finish) { setAdjustment(change); return; }
      cancel();
      if (change) adjust(drag.object, change);
      return;
    }
    const delta = offsetFor(drag, event, project);
    if (!finish) { setOffset(delta); return; }
    cancel();
    if (delta.dx || delta.dy) moveCenter(drag.object, drag.object.worldX + delta.dx, drag.object.worldY + delta.dy, true);
  };
  const position = ({ object: original, ancestors }: SceneWorldRow, circle = false) => {
    const object = preview?.get(original.id) ?? original;
    const delta = offset && (object.id === offset.id || ancestors.includes(offset.id)) ? offset : undefined;
    if (!circle) return sceneObjectStyle(project, object, delta);
    const diameter = Math.min(object.width, object.height);
    return sceneObjectStyle(project, { ...object, width: diameter, height: diameter, worldRotation: 0 }, delta);
  };
  const location = (clientX: number, clientY: number) => {
    const bounds = canvas.current!.getBoundingClientRect();
    return {
      horizontal: Math.round((clientX - bounds.left) * project.width / bounds.width),
      vertical: Math.round((clientY - bounds.top) * project.height / bounds.height),
    };
  };
  return <section className="scene-world-stage" aria-label="场景画布">
    <div className="scene-world-viewport">
      <div className="scene-world-canvas" ref={canvas} style={{ '--scene-aspect': project.width / project.height } as CSSProperties}
        data-godot-active={godot.ready || undefined}
        onPointerMove={dragObject} onPointerUp={event => dragObject(event, true)}
        onDoubleClick={event => {
          if (disabled || event.target !== event.currentTarget) return;
          const point = location(event.clientX, event.clientY);
          place(point.horizontal, point.vertical);
        }}
        onDragOver={event => {
          if (disabled) return;
          const types = event.dataTransfer.types;
          if (!types.includes(scenePrefabTransfer) && !types.includes(sceneObjectTransfer)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = types.includes(scenePrefabTransfer) ? 'copy' : 'move';
        }}
        onDrop={event => {
          if (disabled) return;
          const prefabId = event.dataTransfer.getData(scenePrefabTransfer);
          const objectId = event.dataTransfer.getData(sceneObjectTransfer);
          if (!prefabId && !objectId) return;
          event.preventDefault();
          const point = location(event.clientX, event.clientY);
          if (prefabId) { place(point.horizontal, point.vertical, prefabId); return; }
          const object = rows.find(row => row.object.id === objectId)?.object;
          if (object) moveCenter(object, point.horizontal, point.vertical, true);
        }}>
        {backgroundId && <img className="scene-world-background" alt="" src={assetUrl(backgroundId)} draggable={false} />}
        {godot.surface}
        {ordered.map(row => {
          const { object } = row;
          return <button type="button" key={object.id} className="scene-world-tile" disabled={disabled}
            tabIndex={object.id === (selectedId ?? ordered[0]?.object.id) ? 0 : -1}
            data-scene-canvas-object={object.id} aria-label={'移动' + row.label} aria-pressed={object.id === selectedId}
            title={row.label + ' · 图层 ' + object.layer} style={{ ...position(row), backgroundColor: godot.ready || object.assetId ? 'transparent' : object.color }}
            onPointerDown={event => start(event, object)} onClick={event => { if (!event.detail) select(object.id); }}
            onKeyDown={event => {
              if (gesture.current || event.altKey || event.ctrlKey || event.metaKey) return;
              const dx = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
              const dy = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
              if (!dx && !dy) return;
              event.preventDefault(); event.stopPropagation();
              const step = event.shiftKey ? 10 : 1;
              moveCenter(object, object.worldX + dx * step, object.worldY + dy * step, false);
            }}>
            {object.assetId && <img alt="" draggable={false} src={assetUrl(object.assetId)} />}
          </button>;
        })}
        {colliders.map(row => <span key={row.object.id} className="scene-world-collider" aria-hidden="true"
          data-scene-collider={row.object.id} data-shape={row.object.shape ?? 'box'} style={position(row, row.object.shape === 'circle')} />)}
        {selected && <span className="scene-world-outline" aria-hidden="true" style={position(selected)} />}
        {selected && grips && (['rotation', 'scale'] as const).map(grip => {
          const rotate = grip === 'rotation';
          const object = selected.object;
          return <button type="button" key={grip} disabled={disabled} className={'scene-transform-handle ' + grip}
            style={{ left: grips[grip].x, top: grips[grip].y }}
            aria-label={(rotate ? '旋转' : '等比缩放') + selected.label}
            title={rotate ? '拖动旋转，按住 Shift 每 15° 吸附。方向键微调。' : '拖动等比缩放，按住 Shift 每 10% 吸附。方向键微调。'}
            onPointerDown={event => start(event, object, grip)}
            onKeyDown={event => {
              if (gesture.current || event.altKey || event.ctrlKey || event.metaKey) return;
              const sign = ['ArrowRight', 'ArrowUp'].includes(event.key) ? 1 : ['ArrowLeft', 'ArrowDown'].includes(event.key) ? -1 : 0;
              if (!sign) return;
              event.preventDefault(); event.stopPropagation();
              const value = rotate ? (object.rotation ?? 0) + sign * (event.shiftKey ? 15 : 1)
                : (Math.round((object.scale ?? 1) * 100) + sign * (event.shiftKey ? 10 : 1)) / 100;
              adjust(object, stepTransform(object, grip, value));
            }}>
            {rotate ? <RotateCw aria-hidden="true" size={12} /> : <MoveDiagonal2 aria-hidden="true" size={12} />}
          </button>;
        })}
      </div>
    </div>
    <div className="scene-world-caption">
      <span>{project.width} × {project.height} 像素</span>
      {godot.retry}
      {colliders.length > 0 && <span className="scene-world-collider-key">碰撞范围</span>}
      {adjustment ? <span>{'rotation' in adjustment ? '旋转 ' + adjustment.rotation + '°' : '缩放 ' + Math.round(adjustment.scale * 100) + '%'}</span>
        : selected && <span>中心 ({Number((selected.object.worldX + (offset?.dx ?? 0)).toFixed(2))}, {Number((selected.object.worldY + (offset?.dy ?? 0)).toFixed(2))})</span>}
    </div>
    <p>{adjustment ? '松开应用，按 Esc 取消。按住 Shift 可按固定间隔调整。' : rows.length ? '拖动对象移动，拖圆点旋转、方点缩放。方向键微调，Shift 加大步长。' : '双击画布添加对象，也可以从左侧拖入预制体。'}</p>
  </section>;
}
