import { actorKey } from '../core/actor-instance';
import { useEffect, useMemo, useRef, useState } from "react";
import { Image, Plus, MousePointer2, Expand, Trash2 } from "lucide-react";
import { effectiveCharacter, makeId, targets, type InteractionHotspot, type Project, type StoryNode } from "../core/model";
import type { Commit } from "./editor";
import { finishPreviewLine, linePreviewSnapshot, type PreviewCamera } from '../core/line-preview';
import { IconButton } from "./components";
import { setStoryTransition } from '../core/flow-transitions';
import { StageViewportPreview } from './StageViewportPreview';
import './story-authoring-controls.css';
import { CharacterActorImage } from './CharacterActorImage';
import { previewActorLook } from '../core/character-appearance';

export type AssetUrl = (id?: string) => string | undefined;
function precedingPassage(nodes: Project['nodes'], nodeId: string) {
  const incomingById = new Map<string, { node: StoryNode; index: number }[]>();
  nodes.forEach((node, index) => {
    for (const { target } of targets(node)) if (target) {
      const predecessors = incomingById.get(target) ?? [];
      predecessors.push({ node, index }); incomingById.set(target, predecessors);
    }
  });
  const visited = new Set([nodeId]);
  let incoming = [nodeId];
  while (incoming.length) {
    const next: string[] = [];
    let passage: Extract<StoryNode, { kind: 'passage' }> | undefined;
    let order = Infinity;
    for (const id of incoming) for (const { node, index } of incomingById.get(id) ?? []) {
      if (visited.has(node.id)) continue;
      visited.add(node.id); next.push(node.id);
      if (node.kind === 'passage' && index < order) { passage = node; order = index; }
    }
    if (passage) return passage;
    incoming = next;
  }
}

const automaticReference = ':automatic';
type HotspotDrag = {
  element: HTMLDivElement; pointerId: number; mode: 'move' | 'resize'; clientX: number; clientY: number;
  initial: InteractionHotspot; current: InteractionHotspot; width: number; height: number;
};
const sameGeometry = (left: InteractionHotspot, right: InteractionHotspot) => left.x === right.x && left.y === right.y && left.width === right.width && left.height === right.height;
const hotspotMovement: Partial<Record<string, readonly [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export function InteractionStage({ project, node, commit, assetUrl, editable = true }: {
  project: Project; node: Extract<StoryNode, { kind: "interaction" }>; commit: Commit; assetUrl: AssetUrl; editable?: boolean;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState(node.hotspots[0]?.id);
  const [referenceId, setReferenceId] = useState(automaticReference);
  const drag = useRef<HotspotDrag>(undefined);
  const [draft, setDraft] = useState<InteractionHotspot>();
  const passages = useMemo(() => editable ? project.nodes.filter(item => item.kind === 'passage') : [], [editable, project.nodes]);
  const auto = useMemo(() => precedingPassage(project.nodes, node.id), [project.nodes, node.id]);
  const manual = referenceId !== automaticReference && referenceId ? project.nodes.find(item => item.id === referenceId && item.kind === 'passage') : undefined;
  const reference = referenceId === automaticReference ? auto : manual?.kind === 'passage' ? manual : undefined;
  const sceneNames = useMemo(() => new Map(project.scenes.map(scene => [scene.id, scene.name])), [project.scenes]);
  const nodeNames = useMemo(() => new Map(project.nodes.map(item => [item.id, item.name])), [project.nodes]);
  const stage = useMemo(() => {
    const lineId = reference?.lines.at(-1)?.id;
    const state = linePreviewSnapshot(project, reference && lineId ? { nodeId: reference.id, lineId } : undefined).after;
    finishPreviewLine(state);
    return state;
  }, [project, reference]);
  const release = () => {
    const current = drag.current;
    drag.current = undefined;
    if (current?.element.hasPointerCapture(current.pointerId)) current.element.releasePointerCapture(current.pointerId);
  };
  const cancel = () => { release(); setDraft(undefined); };
  useEffect(() => { cancel(); return release; }, [project, node, editable, reference?.id]);
  useEffect(() => {
    if (!editable) return;
    window.addEventListener('blur', cancel);
    return () => window.removeEventListener('blur', cancel);
  }, [editable]);
  const selected = node.hotspots.find(hotspot => hotspot.id === selectedId) ?? node.hotspots[0];
  const selectedGeometry = draft?.id === selected?.id ? draft : selected;
  const update = (before: InteractionHotspot, hotspot: InteractionHotspot) => {
    if (sameGeometry(before, hotspot)) return;
    commit("互动区域布局", changed => {
      const target = changed.nodes.find(item => item.id === node.id);
      const current = target?.kind === 'interaction' ? target.hotspots.find(item => item.id === hotspot.id) : undefined;
      if (current && sameGeometry(current, before)) Object.assign(current, { x: hotspot.x, y: hotspot.y, width: hotspot.width, height: hotspot.height });
    }, { separate: true });
  };
  return <div className={`stage-workspace preview-interaction-stage ${editable ? "editing" : ""}`}>
    <div className="workspace-toolbar"><span><MousePointer2 size={16} />{node.name}</span><div className="spacer" /><span className="muted">{node.hotspots.length} 个互动区域</span></div>
    {editable && <div className="stage-controls">
      <label title="只影响当前编辑预览，不修改游戏"><Image size={15} /><select aria-label="参考演出" value={referenceId === automaticReference ? automaticReference : reference?.id ?? ''} onChange={event => setReferenceId(event.target.value)}><option value={automaticReference}>{auto ? `自动参考：${auto.name}` : '自动参考前一段'}</option><option value="">无参考演出</option>{passages.map(passage => <option key={passage.id} value={passage.id}>{sceneNames.get(passage.sceneId)} / {passage.name}</option>)}</select></label>
      <select aria-label="选择互动区域" value={selected?.id ?? ""} onChange={event => setSelectedId(event.target.value)}>{node.hotspots.map(hotspot => <option key={hotspot.id} value={hotspot.id}>{hotspot.name}</option>)}</select>
      <IconButton title="添加互动区域" disabled={node.hotspots.length >= 64} onClick={() => {
        const id = makeId("hotspot");
        commit("添加互动区域", changed => { const target = changed.nodes.find(item => item.id === node.id); if (target?.kind === "interaction") target.hotspots.push({ id, name: `互动区域 ${target.hotspots.length + 1}`, x: 0.35, y: 0.3, width: 0.3, height: 0.4 }); });
        setSelectedId(id);
      }}><Plus size={16} /></IconButton>
      <IconButton title="删除当前互动区域" disabled={!selected || node.hotspots.length <= 1} onClick={() => commit("删除互动区域", changed => { const target = changed.nodes.find(item => item.id === node.id); if (target?.kind === "interaction" && selected) { setStoryTransition(changed, target.id, selected.id, undefined); target.hotspots = target.hotspots.filter(hotspot => hotspot.id !== selected.id); } })}><Trash2 size={16} /></IconButton>
      <div className="spacer" /><span className="resolution">{project.width} × {project.height}</span>
    </div>}
    {editable && <p className="story-stage-edit-hint">拖动区域移动，拖右下角调整大小；按 Esc 取消本次拖动。</p>}
    <div className="stage-scroll">
      <div className="stage-canvas" style={{ aspectRatio: `${project.width} / ${project.height}`, background: project.ui.background }}>
        <StageViewportPreview project={project} surfaceRef={stageRef}>
        <div className="stage-master" style={{ position: "absolute", inset: 0, transform: cameraTransform(stage.camera), transformOrigin: "center", pointerEvents: "none" }}>
        {stage.backgroundId && <img className="stage-background" src={assetUrl(stage.backgroundId)} alt="互动场景背景" draggable={false} />}
        {[...stage.actors.values()].sort((left, right) => left.layer - right.layer).map(actor => {
          const character = effectiveCharacter(project, actor.characterId);
          const look = previewActorLook(actor, stage.lineActorAppearance);
          const expression = character?.expressions.find(item => item.id === look.expressionId);
          const asset = project.assets.find(asset => asset.id === expression?.assetId);
          return expression ? <div className="text-stage-actor" key={actorKey(actor)} style={{ left: `${actor.x * 100}%`, top: `${actor.y * 100}%`, height: `${((asset?.height ?? project.height * .88) / project.height) * 100}%`, width: asset?.width ? `${asset.width / project.width * 100}%` : undefined, transform: `translate(-50%, -100%) scale(${actor.scale}) rotate(${actor.rotation}deg)`, transformOrigin: "50% 100%", opacity: look.opacity, zIndex: actor.layer, pointerEvents: "none" }}><CharacterActorImage src={assetUrl(expression.assetId)} alt={character?.name ?? ''} tint={look.tint} /></div> : null;
        })}
        </div>
        {node.hotspots.map((hotspot, index) => {
          const current = draft?.id === hotspot.id ? draft : hotspot;
          const active = selected?.id === hotspot.id;
          return <div key={hotspot.id} role="button" tabIndex={editable ? 0 : -1} aria-label={`互动区域 ${hotspot.name}`} aria-pressed={active}
            style={{ position: "absolute", left: `${current.x * 100}%`, top: `${current.y * 100}%`, width: `${current.width * 100}%`, height: `${current.height * 100}%`, border: `2px solid ${active ? "#e9b773" : "#67bac7"}`, background: active ? "#e9b77326" : "#67bac718", zIndex: 110 + index, touchAction: "none", cursor: editable ? "move" : "default", minWidth: 0, outlineOffset: 2 }}
            onFocus={() => { if (editable) setSelectedId(hotspot.id); }}
            onPointerDown={event => {
              if (!editable || event.button !== 0 || !event.isPrimary || drag.current) return;
              const bounds = stageRef.current?.getBoundingClientRect();
              if (!bounds?.width || !bounds.height) return;
              event.preventDefault(); event.stopPropagation(); setSelectedId(hotspot.id);
              const mode = (event.target as HTMLElement).closest('[data-resize]') ? "resize" : "move";
              event.currentTarget.focus({ preventScroll: true }); event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = { element: event.currentTarget, pointerId: event.pointerId, mode, clientX: event.clientX, clientY: event.clientY, initial: hotspot, current: hotspot, width: bounds.width, height: bounds.height };
            }}
            onPointerMove={event => {
              const current = drag.current;
              if (!editable || current?.pointerId !== event.pointerId || current.initial.id !== hotspot.id) return;
              const dx = (event.clientX - current.clientX) / current.width;
              const dy = (event.clientY - current.clientY) / current.height;
              const initial = current.initial;
              current.current = current.mode === "move"
                ? { ...initial, x: Math.min(1 - initial.width, Math.max(0, initial.x + dx)), y: Math.min(1 - initial.height, Math.max(0, initial.y + dy)) }
                : { ...initial, width: Math.min(1 - initial.x, Math.max(0.01, initial.width + dx)), height: Math.min(1 - initial.y, Math.max(0.01, initial.height + dy)) };
              setDraft(current.current);
            }}
            onPointerUp={event => {
              const current = drag.current;
              if (current?.pointerId !== event.pointerId) return;
              cancel();
              if (editable) update(current.initial, current.current);
            }}
            onPointerCancel={event => { if (drag.current?.pointerId === event.pointerId) cancel(); }}
            onLostPointerCapture={event => { if (drag.current?.pointerId === event.pointerId) cancel(); }}
            onKeyDown={event => {
              if (!editable) return;
              if (event.key === 'Escape' && drag.current) { event.preventDefault(); event.stopPropagation(); cancel(); return; }
              const movement = hotspotMovement[event.key];
              if (!movement || drag.current) return;
              event.preventDefault(); event.stopPropagation(); const amount = event.shiftKey ? 0.05 : 0.01;
              update(hotspot, { ...hotspot, x: Math.min(1 - hotspot.width, Math.max(0, hotspot.x + movement[0] * amount)), y: Math.min(1 - hotspot.height, Math.max(0, hotspot.y + movement[1] * amount)) });
            }}>
            <span title={hotspot.name} style={{ display: "block", fontSize: 12, padding: "2px 5px", color: "#ffffff", background: "#172027dd", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%", pointerEvents: "none" }}>{hotspot.name}</span>
            {editable && active && <span data-resize="true" title="调整区域尺寸" style={{ position: "absolute", right: 0, bottom: 0, width: 22, height: 22, display: "grid", placeItems: "center", color: "#172027", background: "#e9b773", cursor: "nwse-resize" }}><Expand size={14} /></span>}
          </div>;
        })}
        </StageViewportPreview>
      </div>
      {selectedGeometry && <div className="actor-toolbar"><span><MousePointer2 size={15} />{selectedGeometry.name}</span><span>{Math.round(selectedGeometry.x * 100)}%, {Math.round(selectedGeometry.y * 100)}%</span><span>{Math.round(selectedGeometry.width * 100)}% × {Math.round(selectedGeometry.height * 100)}%</span><div className="spacer" /><span>{selectedGeometry.target ? nodeNames.get(selectedGeometry.target) ?? '未连接' : '未连接'}</span></div>}
      <div className="stage-line-list">{node.hotspots.map((hotspot, index) => <button key={hotspot.id} className={selected?.id === hotspot.id ? "active" : ""} aria-pressed={selected?.id === hotspot.id} onClick={() => setSelectedId(hotspot.id)}><span>{index + 1}</span><strong>{hotspot.name}</strong><span>{hotspot.characterId ? project.characters.find(character => character.id === hotspot.characterId)?.name ?? "角色缺失" : "场景区域"}</span><small>{hotspot.target ? nodeNames.get(hotspot.target) ?? '未连接' : '未连接'}</small></button>)}</div>
    </div>
  </div>;
}

function cameraTransform(camera: PreviewCamera) {
  return `translate(${camera.x * 100}%, ${camera.y * 100}%) rotate(${camera.rotation}deg) scale(${camera.zoom})`;
}

export function hexOpacity(hex: string, opacity: number) {
  return `${hex}${Math.round(opacity * 255)
    .toString(16)
    .padStart(2, "0")}`;
}
