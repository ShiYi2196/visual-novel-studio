import { actorKey } from '../core/actor-instance';
import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Image, Plus, MousePointer2, Expand, SquareDashedMousePointer, Trash2, Scan } from "lucide-react";
import { effectiveCharacter, makeId, type InteractionHotspot, type Project } from "../core/model";
import { interactionReferencePassage } from '../core/interaction-entrances';
import type { Commit } from "./editor";
import { finishPreviewLine, linePreviewSnapshot, type PreviewCamera } from '../core/line-preview';
import { IconButton, TargetSelect } from "./components";
import { addStageHotspot, bindStageHotspot, changeInteractionRequirement, connectStageHotspot, hotspotLimit, removeStageHotspot, renameStageHotspot, type HotspotRect, type InteractionNode } from '../core/interaction-stage-edit';
import { interactionObjectFor, interactionObjectLabel, interactionPreviewObjects, type InteractionObject } from '../core/interaction-object-preview';
import { sceneInteractionTargetProblem } from '../core/interaction-objects';
import { InteractionBlueprintAction } from './InteractionBlueprintAction';
import { InteractionReplyFields } from './InteractionReplyFields';
import { StageInteractionConditions } from './InteractionConditions';
import type { ModuleStageOptions } from './ModuleStageActions';
import { VisualObjectPreview } from './VisualObjectPreview';
import { SceneObjectPreview } from './SceneObjectPreview';
import { EditorPageTextInput } from './EditorPageTextInput';
import { sameHotspotRect } from './interaction-stage-geometry';
import { useInteractionStageGestures } from './useInteractionStageGestures';
import { StageViewportPreview } from './StageViewportPreview';
import './story-authoring-controls.css';
import './interaction-stage.css';
import { CharacterActorImage } from './CharacterActorImage';
import { previewActorLook } from '../core/character-appearance';

export type AssetUrl = (id?: string) => string | undefined;
const automaticReference = ':automatic';
const defaultRect = { x: .35, y: .3, width: .3, height: .4 };
const rectStyle = (rect: HotspotRect) => ({ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` });
const sizeText = (rect: HotspotRect) => `${Math.round(rect.width * 100)}% × ${Math.round(rect.height * 100)}%`;

export function useInteractionReference(project: Project, node: InteractionNode | undefined, snapshot: ReturnType<typeof linePreviewSnapshot>) {
  const [referenceId, setReferenceId] = useState(automaticReference);
  useEffect(() => setReferenceId(automaticReference), [project.id, node?.id]);
  const auto = useMemo(() => node && interactionReferencePassage(project, node), [project, node]);
  const manual = node && referenceId !== automaticReference && referenceId ? project.nodes.find(item => item.id === referenceId && item.kind === 'passage') : undefined;
  const reference = referenceId === automaticReference ? auto : manual?.kind === 'passage' ? manual : undefined;
  const stage = useMemo(() => {
    if (!node || referenceId === automaticReference && (!snapshot.context.incomplete || !reference || snapshot.after.backgroundId || snapshot.after.actors.size || snapshot.after.visuals.size || snapshot.after.audio?.length)) return snapshot.after;
    const lineId = reference?.lines.at(-1)?.id;
    const state = linePreviewSnapshot(project, reference && lineId ? { nodeId: reference.id, lineId } : undefined).after;
    finishPreviewLine(state);
    return state;
  }, [project, node, reference, referenceId, snapshot]);
  const autoLabel = snapshot.routeDecisions.some(decision => decision.options.length > 1) ? '自动参考所选分支' : auto ? `自动参考：${auto.name}` : '自动参考前一段';
  const variables = referenceId === automaticReference && !snapshot.context.incomplete ? snapshot.context.variables : undefined;
  return { stage, reference, referenceId, setReferenceId, autoLabel, automatic: referenceId === automaticReference, variables };
}

export function InteractionStage({ project, node, preview, commit, assetUrl, moduleStage, canvas, editable = true }: {
  project: Project; node: InteractionNode; preview: ReturnType<typeof useInteractionReference>; commit: Commit; assetUrl: AssetUrl; editable?: boolean;
  moduleStage?: ModuleStageOptions;
  canvas?: { ready: boolean; surface: ReactNode };
}) {
  const hintId = useId();
  const areaSelect = useRef<HTMLSelectElement>(null);
  const objectSelect = useRef<HTMLSelectElement>(null);
  const reveal = moduleStage?.revealInteraction;
  const [selectedId, setSelectedId] = useState(node.hotspots[0]?.id);
  const { stage, reference, referenceId, setReferenceId, autoLabel } = preview;
  const passages = useMemo(() => editable ? project.nodes.filter(item => item.kind === 'passage') : [], [editable, project.nodes]);
  const sceneNames = useMemo(() => new Map(project.scenes.map(scene => [scene.id, scene.name])), [project.scenes]);
  const nodeNames = useMemo(() => new Map(project.nodes.map(item => [item.id, item.name])), [project.nodes]);
  const selected = node.hotspots.find(hotspot => hotspot.id === selectedId) ?? node.hotspots[0];
  useEffect(() => {
    if (!reveal || reveal.nodeId !== node.id || !editable || moduleStage?.busy) return;
    if (selected?.id !== reveal.hotspotId) {
      if (node.hotspots.some(item => item.id === reveal.hotspotId)) setSelectedId(reveal.hotspotId);
      else reveal.consumed();
      return;
    }
    if (reveal.field === 'condition') return;
    const field = reveal.field === 'object' ? objectSelect.current : areaSelect.current;
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: 'center' });
    reveal.consumed();
  }, [reveal, node, selected?.id, editable, moduleStage?.busy]);
  const objects = useMemo(() => interactionPreviewObjects(project, stage, node.sceneId), [project, stage, node.sceneId]);
  const [picking, setPicking] = useState(false);
  const bound = selected?.objectTarget && interactionObjectFor(objects, selected.objectTarget);
  const sceneBindingProblem = selected?.objectTarget?.kind === 'scene' && sceneInteractionTargetProblem(project, node.sceneId, selected.objectTarget);
  const canPick = editable && objects.some(object => object.rect);
  useEffect(() => setPicking(false), [node, referenceId, editable, selected?.id]);
  useEffect(() => {
    if (!picking) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setPicking(false);
    };
    window.addEventListener('keydown', cancel, true);
    return () => window.removeEventListener('keydown', cancel, true);
  }, [picking]);
  const edit = (label: string, change: (changed: Project, target: InteractionNode) => void) => {
    if (!editable) return false;
    return commit(label, changed => {
      if (changed.id !== project.id) return;
      const target = changed.nodes.find(item => item.id === node.id);
      if (target?.kind === 'interaction') change(changed, target);
    }, { separate: true });
  };
  const add = (rect: HotspotRect) => {
    if (!editable || node.hotspots.length >= hotspotLimit) return;
    const id = makeId('hotspot');
    const accepted = edit('添加互动区域', (_changed, target) => addStageHotspot(target, id, rect));
    if (accepted !== false) setSelectedId(id);
  };
  const update = (before: InteractionHotspot, rect: HotspotRect) => {
    if (sameHotspotRect(before, rect)) return;
    edit('互动区域布局', (_changed, target) => {
      const current = target.hotspots.find(item => item.id === before.id);
      if (current && !current.objectTarget && sameHotspotRect(current, before)) Object.assign(current, rect);
    });
  };
  const bind = (object?: InteractionObject) => {
    setPicking(false);
    if (selected) edit(object ? '跟随场景对象' : '恢复手绘区域', (changed, target) => bindStageHotspot(changed, target, selected, object?.target));
  };
  const gestures = useInteractionStageGestures({ project, node, referenceId: reference?.id, editable, select: setSelectedId, add, update });
  const { draft, armed, canAdd } = gestures;
  const drawing = draft && !draft.id ? draft.rect : undefined;
  const geometry = (hotspot: InteractionHotspot) => hotspot.objectTarget ? interactionObjectFor(objects, hotspot.objectTarget)?.rect : draft?.id === hotspot.id ? draft.rect : hotspot;
  const selectedGeometry = selected && geometry(selected);
  return <div className={`stage-workspace preview-interaction-stage ${editable ? "editing" : ""}`}>
    <div className="workspace-toolbar"><span><MousePointer2 size={16} />{node.name}</span><div className="spacer" /><span className="muted">{node.hotspots.length} 个互动区域</span></div>
    {editable && <div className="stage-controls">
      <label title="只影响当前编辑预览，不修改游戏"><Image size={15} /><select aria-label="参考演出" value={referenceId === automaticReference ? automaticReference : reference?.id ?? ''} onChange={event => setReferenceId(event.target.value)}><option value={automaticReference}>{autoLabel}</option><option value="">无参考演出</option>{passages.map(passage => <option key={passage.id} value={passage.id}>{sceneNames.get(passage.sceneId)} / {passage.name}</option>)}</select></label>
      <select ref={areaSelect} aria-label="选择互动区域" value={selected?.id ?? ""} onChange={event => { gestures.cancel(); setSelectedId(event.target.value); }}>{node.hotspots.map(hotspot => <option key={hotspot.id} value={hotspot.id}>{hotspot.name}</option>)}</select>
      <div className="interaction-tools">
        <button type="button" className="small-button" aria-pressed={picking} aria-describedby={hintId} disabled={!canPick} title={canPick ? '在画面中为当前区域选择跟随的对象' : '请先让对象出现在画面中'} onClick={() => { gestures.cancel(); setPicking(current => !current); }}><Scan size={15} />点选对象</button>
        <button type="button" className="small-button" aria-pressed={armed} aria-describedby={hintId} disabled={!canAdd} onClick={() => { setPicking(false); gestures.toggleDrawing(); }}><SquareDashedMousePointer size={15} />拖框新增</button>
        <IconButton title="添加互动区域" disabled={!canAdd} onClick={() => add(defaultRect)}><Plus size={16} /></IconButton>
        <IconButton title="删除当前互动区域" disabled={!selected || node.hotspots.length <= 1} onClick={() => edit('删除互动区域', (changed, target) => removeStageHotspot(changed, target, selected.id))}><Trash2 size={16} /></IconButton>
      </div>
      <div className="spacer" /><span className="resolution">{project.width} × {project.height}</span>
    </div>}
    {editable && <p className="story-stage-edit-hint" id={hintId}>
      {picking ? `点击画面中的对象，让「${selected.name}」跟随它。对象重叠时可用下方列表选择。按 Esc 取消。`
        : armed ? '在画面任意位置拖框，松开新增区域，可与已有区域重叠。按 Esc 取消。'
        : selected?.objectTarget ? '区域跟随对象，离场后不可点击。选择「手绘区域」可恢复原来的位置和尺寸。'
        : <>{canAdd ? '在空白处拖框新增。' : `已达 ${hotspotLimit} 个区域上限。`}拖动或用方向键移动，拖右下角或按 Ctrl + 方向键调整大小。按 Esc 取消。</>}
    </p>}
    <div className="stage-scroll">
      <div className="stage-canvas" style={{ aspectRatio: `${project.width} / ${project.height}`, background: project.ui.background }}>
        {canvas?.surface}
        <StageViewportPreview project={project}>
        {!canvas?.ready && <div className="stage-master" style={{ position: "absolute", inset: 0, transform: cameraTransform(stage.camera), transformOrigin: "center", pointerEvents: "none" }}>
        {stage.backgroundId && <img className="stage-background" src={assetUrl(stage.backgroundId)} alt="互动场景背景" draggable={false} />}
        <SceneObjectPreview project={project} sceneId={node.sceneId} assetUrl={assetUrl} />
        {[...stage.visuals.values()].map(frame => <VisualObjectPreview key={frame.object.instanceId} object={frame.object} elapsed={frame.elapsed} frame={frame} project={project} assetUrl={assetUrl} />)}
        {[...stage.actors.values()].sort((left, right) => left.layer - right.layer).map(actor => {
          const character = effectiveCharacter(project, actor.characterId);
          const look = previewActorLook(actor, stage.lineActorAppearance);
          const expression = character?.expressions.find(item => item.id === look.expressionId);
          const asset = project.assets.find(asset => asset.id === expression?.assetId);
          return expression ? <div className="text-stage-actor" key={actorKey(actor)} style={{ left: `${actor.x * 100}%`, top: `${actor.y * 100}%`, height: `${((asset?.height ?? project.height * .88) / project.height) * 100}%`, width: asset?.width ? `${asset.width / project.width * 100}%` : undefined, transform: `translate(-50%, -100%) scale(${actor.scale}) rotate(${actor.rotation}deg)`, transformOrigin: "50% 100%", opacity: look.opacity, zIndex: actor.layer, pointerEvents: "none" }}><CharacterActorImage src={assetUrl(expression.assetId)} alt={character?.name ?? ''} tint={look.tint} /></div> : null;
        })}
        </div>}
        {picking && editable ? <div className="interaction-surface" role="group" aria-label="点选场景对象">
          {objects.map(object => object.rect && <button type="button" className="interaction-object" key={object.id} aria-label={`跟随 ${object.label}`} data-caption-above={object.rect.y >= .12} onClick={() => bind(object)} style={rectStyle(object.rect)}>
            <span className="interaction-caption">{object.label}</span>
          </button>)}
        </div> : <div className="interaction-surface" role="group" aria-label="互动区域画布" tabIndex={-1} aria-describedby={editable ? hintId : undefined}
          data-can-draw={canAdd} data-drawing={armed || !!drawing} {...gestures.surfaceProps}>
          {node.hotspots.map((hotspot, index) => {
            const current = geometry(hotspot);
            if (!current) return null;
            const active = selected?.id === hotspot.id;
            return <div key={hotspot.id} className="interaction-hotspot" data-hotspot-id={hotspot.id} data-bound={!!hotspot.objectTarget} data-caption-above={!!hotspot.objectTarget && current.y >= .12} role="button"
              tabIndex={editable ? 0 : -1} aria-disabled={!editable} aria-label={`互动区域 ${hotspot.name}`} aria-pressed={active}
              aria-describedby={editable ? hintId : undefined} style={{ ...rectStyle(current), zIndex: active ? hotspotLimit + 1 : index }}
              onFocus={() => { if (editable) setSelectedId(hotspot.id); }}
              onClick={event => { if (editable && event.detail === 0) setSelectedId(hotspot.id); }}
              onKeyDown={event => gestures.onHotspotKey(event, hotspot)}>
              <span className="interaction-caption" title={hotspot.name}>{hotspot.name}</span>
              {editable && active && !hotspot.objectTarget && <span data-resize="true" title="调整区域尺寸" aria-hidden="true"><Expand size={14} /></span>}
            </div>;
          })}
          {drawing && <div className="interaction-draft" style={rectStyle(drawing)} aria-hidden="true"><span className="interaction-caption">{sizeText(drawing)}</span></div>}
        </div>}
        </StageViewportPreview>
      </div>
      {selected && <Fragment key={selected.id}>
        {editable && <div className="interaction-fields" role="group" aria-label="当前互动区域">
          <label>区域名称<EditorPageTextInput label="区域名称" value={selected.name} onChange={name => edit('互动区域名称', (changed, target) => renameStageHotspot(changed, target, selected, name))} /></label>
          <label>点击对象<select ref={objectSelect} aria-label="点击对象" value={bound?.id ?? (selected.objectTarget ? ':absent' : '')} onChange={event => {
            const value = event.target.value, object = objects.find(item => item.id === value);
            if (!value || object) bind(object);
          }}>
            <option value="">手绘区域</option>
            {selected.objectTarget && !bound && <option disabled value=":absent">{interactionObjectLabel(project, selected.objectTarget)} · 未在场</option>}
            {objects.map(object => <option key={object.id} value={object.id}>{object.label}{object.rect ? '' : ' · 当前不可见'}</option>)}
          </select></label>
          <label>点击后前往<TargetSelect label="点击后前往" project={project} value={selected.target} onChange={destination => edit('互动区域连接', (changed, target) => connectStageHotspot(changed, target, selected, destination))} /></label>
        </div>}
        {editable && <StageInteractionConditions project={project} hotspot={selected} reference={preview.variables} busy={moduleStage?.busy}
          reveal={reveal?.field === 'condition' && reveal.nodeId === node.id && reveal.hotspotId === selected.id ? reveal.consumed : undefined}
          onCharacter={characterId => edit('互动角色', (_changed, target) => changeInteractionRequirement(target, selected, { characterId }))}
          onCondition={condition => edit('互动区域条件', (_changed, target) => changeInteractionRequirement(target, selected, { condition }))} />}
        {editable && moduleStage && <InteractionBlueprintAction project={project} nodeId={node.id} hotspot={selected} assetUrl={assetUrl} commit={moduleStage.commit} selectNode={moduleStage.selectNode} openBlueprint={moduleStage.openBlueprint} busy={moduleStage.busy} />}
        {editable && moduleStage && <InteractionReplyFields project={project} nodeId={node.id} hotspot={selected} commit={moduleStage.commit} selectNode={moduleStage.selectNode} busy={moduleStage.busy} />}
        <div className="actor-toolbar">
          {!editable && <span><MousePointer2 size={15} />{selected.name}</span>}
          {selectedGeometry ? <><span>位置 {Math.round(selectedGeometry.x * 100)}%, {Math.round(selectedGeometry.y * 100)}%</span>
          <span>尺寸 {sizeText(selectedGeometry)}</span></> : <span role="status">{sceneBindingProblem || '对象在这幅参考画面中不可见，当前区域无法点击。'}</span>}
          {!editable && <span>{selected.target ? nodeNames.get(selected.target) ?? '未连接' : '未连接'}</span>}
        </div>
      </Fragment>}
      <div className="stage-line-list" role="group" aria-label="互动区域列表">{node.hotspots.map((hotspot, index) => {
        const object = hotspot.objectTarget && interactionObjectFor(objects, hotspot.objectTarget);
        const label = hotspot.objectTarget ? object?.rect ? object.label : '对象不可见' : hotspot.characterId ? project.characters.find(character => character.id === hotspot.characterId)?.name ?? '角色缺失' : '手绘区域';
        return <button type="button" key={hotspot.id} className={selected?.id === hotspot.id ? 'active' : ''} aria-pressed={selected?.id === hotspot.id} onClick={() => { gestures.cancel(); setSelectedId(hotspot.id); }}><span>{index + 1}</span><strong>{hotspot.name}</strong><span title={label}>{label}</span><small>{hotspot.target ? nodeNames.get(hotspot.target) ?? '未连接' : '未连接'}</small></button>;
      })}</div>
    </div>
  </div>;
}

function cameraTransform(camera: PreviewCamera) {
  return `translate(${camera.x * 100}%, ${camera.y * 100}%) rotate(${camera.rotation}deg) scale(${camera.zoom})`;
}

export { hexOpacity } from '../core/ui';
