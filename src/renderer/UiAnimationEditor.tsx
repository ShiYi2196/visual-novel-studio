import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { CircleDot, DiamondPlus, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { isDraft, original } from 'immer';
import type { Project, UiAnimationClip } from '../core/model';
import { aiSelectedUiAnimation, type UiAnimationSelection } from '../core/ai-selection';
import { addUiAnimationTrack, uiAnimationClipProblems, uiAnimationInitial, uiClipComponents } from '../core/ui-animation-clips';
import { uiAnimationEasings, uiAnimationPropertyNames, type UiAnimationProperty } from '../core/ui-animation';
import { animationEditTime, duplicateUiMotionKey, editUiMotionKey, prepareUiMotionSampler, recordUiPageKey, type UiMotionKey } from '../core/ui-animation-timeline';
import { uiPagePoseFields } from '../core/ui-animation-page-pose';
import { uiProperties, uiPropertyValueProblem } from '../core/ui-properties';
import { cloneData } from '../core/project-mutation';
import { sameProjectValue } from '../core/project-history';
import { scopedReferenceUses } from '../core/project-references';
import { componentName } from './UiNames';
import { NumberInput } from './NumberInput';
import { useUiAnimationClock, UiAnimationMonitor } from './UiAnimationClock';
import { UiMotionTimeline, type MotionTimelineTrack } from './UiMotionTimeline';
import { useUiMotionPageContent } from './UiMotionComponentContent';
import { UiMotionPageCanvas } from './UiMotionPageCanvas';
import { UiDesignerMotionParts, useUiDesignerMotionSlots } from './UiDesignerMotionSlots';
import { UiMotionDragPreviewProvider } from './UiMotionDragPreview';
import { UiMotionPoseFields } from './UiMotionPoseFields';
import { useUiPagePoseAuthoring } from './useUiPagePoseAuthoring';
import { NumericEditContext } from './NumericEditContext';
import type { UiAnimationFocus } from './ui-animation-editor-focus';
import type { AssetUrl } from './StageEditor';
import type { Commit } from './editor';

type PageTrackSelection = UiAnimationSelection & { componentId?: string };
type PageKeyActions = Pick<ComponentProps<typeof UiMotionTimeline>, 'edit' | 'duplicate' | 'remove'>;

export function UiAnimationEditor({ focus, project, clip, commit, assetUrl, onBack, disabled = false, onActiveAnimation, selectedComponentId, onComponentSelect }: { focus?: UiAnimationFocus; project: Project; clip: UiAnimationClip; commit: Commit; assetUrl: AssetUrl; onBack(): void; disabled?: boolean; onActiveAnimation?(selection?: UiAnimationSelection): void; selectedComponentId?: string; onComponentSelect(id?: string): void }) {
  const slots = useUiDesignerMotionSlots(), player = useUiAnimationClock(clip.duration, clip);
  const components = useMemo(() => uiClipComponents(project, clip), [project, clip.pageId, clip.uiInstanceId]);
  const byId = useMemo(() => new Map(components.map(component => [component.id, component])), [components]);
  const component = byId.get(selectedComponentId ?? '');
  const selectedOwner = component?.objectId ? byId.get(component.objectId) : component;
  const [selection, setSelection] = useState<PageTrackSelection>(), [property, setProperty] = useState<UiAnimationProperty>('opacity'), [notice, setNotice] = useState('');
  const page = useUiMotionPageContent(project, clip.pageId, clip.uiInstanceId, components);
  const fields = useMemo(() => {
    const list = uiPagePoseFields(page.pageProject, clip, components, component?.id, page.components);
    return disabled ? list.map(field => ({ ...field, blocked: field.blocked ?? '当前为只读状态。' })) : list;
  }, [page, clip, components, component, disabled]);
  const scoped = selection?.animationId === clip.id && selection.componentId === component?.id ? selection : undefined;
  const track = component && (scoped ? clip.tracks.find(row => row.id === scoped.trackId && (row.componentId === component.id || fields.some(field => field.track?.id === row.id))) : clip.tracks.find(row => row.componentId === component.id));
  const key = track?.keys.find(item => item.id === scoped?.keyId), trackId = track?.id, keyId = key?.id;
  useLayoutEffect(() => {
    setSelection(previous => previous?.animationId === clip.id && previous.componentId === component?.id && previous.trackId === trackId && previous.keyId === keyId ? previous : { animationId: clip.id, componentId: component?.id, trackId, keyId });
  }, [clip.id, component?.id, trackId, keyId]);
  const editContext = useMemo(() => ({ project, clip, selectedComponentId, disabled }), [project, clip, selectedComponentId, disabled]);
  const activeContext = useRef<typeof editContext | undefined>(undefined);
  useLayoutEffect(() => { activeContext.current = editContext; return () => { activeContext.current = undefined; }; }, [editContext]);
  const canEdit = () => !disabled && activeContext.current === editContext;
  const guardedCommit: Commit = (label, edit, options) => {
    if (!canEdit()) return false;
    let applied = false;
    const result = commit(label, draft => {
      const current = draft.ui.animations?.find(item => item.id === clip.id);
      if (!canEdit() || !current || !sameProjectValue(isDraft(current) ? original(current) : current, clip)) throw new Error('此动画已更改，请重新选择后编辑。');
      edit(draft); applied = true;
    }, options);
    return applied ? result : false;
  };
  const selectForComponent = (componentId?: string, trackId?: string, keyId?: string) => setSelection({ animationId: clip.id, componentId, trackId, keyId });
  const pose = useUiPagePoseAuthoring(project, clip, component, fields, player, guardedCommit, (row, frame) => selectForComponent(component?.id, row, frame), setNotice);
  useLayoutEffect(() => { if (disabled) pose.clear(); }, [disabled, pose.clear]);
  const baseRows = useMemo<MotionTimelineTrack[]>(() => clip.tracks.map(item => { const target = page.snapshots.get(item.componentId)?.component, owner = (target?.objectId && byId.get(target.objectId)) || target, definition = uiProperties[item.property];
    const sample = prepareUiMotionSampler(item.keys, target ? uiAnimationInitial(target, item.property) : 0);
    return { ...item, group: owner?.id ?? item.componentId, owner: owner ? componentName(owner) : '缺失控件', label: (target && owner?.id !== target.id ? componentName(target) + ' · ' : '') + uiAnimationPropertyNames[item.property], sample, min: definition.min, max: definition.max }; }), [page, byId, clip.tracks]);
  const rows = useMemo(() => !pose.values ? baseRows : baseRows.map(row => {
    const field = fields.find(item => item.track?.id === row.id), staged = field && pose.values?.[field.property];
    return staged === undefined ? row : { ...row, sample: () => staged };
  }), [baseRows, fields, pose.values]);
  const targetField = fields.find(field => field.property === property) ?? fields.find(field => field.property === 'opacity') ?? fields[0];
  const canEditTrack = (id: string) => {
    if (!canEdit() || !component) return false;
    const field = fields.find(item => item.track?.id === id);
    return !!field && !field.blocked;
  };
  const selectedField = track && fields.find(field => field.track?.id === track.id);
  const trackReadOnly = disabled || !!track && (!selectedField || !!selectedField.blocked);
  const objectSelection = useRef({ selectedComponentId, onComponentSelect });
  useLayoutEffect(() => { objectSelection.current = { selectedComponentId, onComponentSelect }; }, [selectedComponentId, onComponentSelect]);
  useEffect(() => { onActiveAnimation?.({ animationId: clip.id, trackId, keyId }); }, [onActiveAnimation, clip.id, trackId, keyId]);
  useEffect(() => () => onActiveAnimation?.(undefined), [onActiveAnimation]);
  const timelineMount = slots?.timeline;
  useEffect(() => {
    if (!focus?.active() || focus.animationId !== clip.id || !timelineMount) return;
    const selected = aiSelectedUiAnimation(project, focus);
    const target = selected?.componentId ? byId.get(selected.componentId) : undefined;
    if (!selected || selected.selectionUnavailable || selected.componentId && !target) { focus.finish({ status: 'failed', message: '动画选择已失效，请重新读取当前工程。' }); return; }
    const tree = objectSelection.current;
    setSelection({ animationId: clip.id, componentId: target?.id ?? tree.selectedComponentId, trackId: focus.trackId, keyId: focus.keyId });
    if (target && tree.selectedComponentId !== target.id) tree.onComponentSelect(target.id);
    player.seek(selected.key?.time ?? 0);
    const row = focus.trackId && `[data-animation-track="${CSS.escape(focus.trackId)}"].selected`;
    const selector = row ? row + (focus.keyId ? ` [data-animation-key="${CSS.escape(focus.keyId)}"][aria-pressed="true"]` : '') : '[data-ui-motion-timeline="page"]';
    let request: number;
    const locate = () => {
      if (!focus.active()) return;
      const element = timelineMount.querySelector(selector);
      if (element) { element.scrollIntoView({ block: 'nearest', inline: 'nearest' }); focus.finish({ status: 'completed', message: '已定位控件动画：' + focus.label }); return; }
      if (target) timelineMount.querySelector<HTMLButtonElement>(`[data-motion-group="${CSS.escape(target.objectId ?? target.id)}"] .ui-motion-group-heading button[aria-expanded="false"]`)?.click();
      request = requestAnimationFrame(locate);
    };
    request = requestAnimationFrame(locate);
    return () => cancelAnimationFrame(request);
  }, [focus, project, clip.id, player.seek, timelineMount, byId]);
  const mountedFocus = useRef<UiAnimationFocus | undefined>(undefined);
  useEffect(() => {
    if (!focus || focus.animationId !== clip.id) return;
    mountedFocus.current = focus;
    return () => {
      mountedFocus.current = undefined;
      queueMicrotask(() => { if (mountedFocus.current !== focus && focus.active()) focus.finish({ status: 'cancelled', message: '已离开动画编辑器，定位已取消。' }); });
    };
  }, [focus, clip.id]);
  const update = (label: string, change: (next: UiAnimationClip) => void, separate = false) => {
    if (!canEdit()) return false;
    try {
      const next = cloneData(clip); change(next); const errors = uiAnimationClipProblems(project, next); if (errors.length) throw new Error(errors.join(' '));
      if (guardedCommit(label, draft => { const clips = draft.ui.animations!; clips[clips.findIndex(item => item.id === clip.id)] = next; }, { separate }) === false) throw new Error('修改未提交。');
      player.pause(); setNotice(''); return true;
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); return false; }
  };
  const select = (id: string, nextKey?: string) => {
    const row = clip.tracks.find(item => item.id === id); if (!row || !byId.has(row.componentId)) return;
    setProperty(row.property); selectForComponent(row.componentId, id, nextKey);
    if (component?.id !== row.componentId) { pose.clear(); onComponentSelect(row.componentId); }
  };
  const selectObject = (id: string) => { if (!byId.has(id)) return; player.pause(); if (component?.id !== id) { pose.clear(); onComponentSelect(id); } };
  const record = (id: string, at: number, value?: number) => {
    const target = clip.tracks.find(item => item.id === id), owner = target && page.snapshots.get(target.componentId)?.component; if (!target || !owner || !canEditTrack(id)) return false;
    const field = fields.find(item => item.track?.id === id);
    if (field && at === animationEditTime(player.clock.getTime(), clip.duration, target.keys)) {
      if (value !== undefined) { pose.onValue(field.property, value); return true; }
      return pose.onKey(field.property);
    }
    const existing = target.keys.find(item => item.time === at);
    if (existing && (value === undefined || existing.value === value)) { selectForComponent(component?.id, id, existing.id); player.seek(existing.time); return true; }
    let nextKey = '', position = at;
    if (!update('在播放头记录动画关键帧', next => { const key = recordUiPageKey(next.tracks.find(item => item.id === id)!, at, next.duration, uiAnimationInitial(owner, target.property), value); nextKey = key.id; position = key.time; }, !target.keys.some(item => item.time === at))) return false;
    selectForComponent(component?.id, id, nextKey); player.seek(position); return true;
  };
  const edit = (id: string, keyId: string, patch: Partial<UiMotionKey>) => {
    if (!canEditTrack(id)) return false;
    if (patch.value !== undefined) { const row = clip.tracks.find(item => item.id === id), problem = row && uiPropertyValueProblem(project, row.property, patch.value); if (problem) { setNotice(problem); return false; } }
    if (!update('修改动画关键帧', next => { const keys = next.tracks.find(item => item.id === id)!.keys; editUiMotionKey(keys, keys.find(item => item.id === keyId)!, patch, next.duration); }, patch.time !== undefined || patch.easing !== undefined)) return false;
    selectForComponent(component?.id, id, keyId); if (patch.time !== undefined) player.seek(patch.time); return true;
  };
  const duplicate = (id: string, keyId: string) => {
    if (!canEditTrack(id)) return false;
    let copyId = '', at = 0;
    if (!update('复制动画关键帧', next => { const keys = next.tracks.find(item => item.id === id)!.keys, copy = duplicateUiMotionKey(keys, keys.findIndex(item => item.id === keyId), next.duration); copyId = copy.id; at = copy.time; }, true)) return false;
    selectForComponent(component?.id, id, copyId); player.seek(at); return true;
  };
  const remove = (id: string, keyId: string) => {
    const row = clip.tracks.find(item => item.id === id);
    if (!canEditTrack(id) || !row || row.keys.length < 2 || !row.keys.some(item => item.id === keyId)) return false;
    if (!update('删除动画关键帧', next => { const row = next.tracks.find(item => item.id === id)!; row.keys = row.keys.filter(item => item.id !== keyId); }, true)) return false;
    selectForComponent(component?.id, id); return true;
  };
  const keyActions = useRef<(PageKeyActions & { project: Project; clip: UiAnimationClip; trackId?: string; keyId?: string }) | undefined>(undefined);
  useLayoutEffect(() => {
    keyActions.current = { project, clip, trackId, keyId, edit, remove, duplicate };
    return () => { keyActions.current = undefined; };
  });
  const actionsForKey = (row: string, frame: string) => {
    const live = keyActions.current;
    if (disabled || live?.project !== project || live.clip !== clip) return;
    if (canEdit() || live.trackId === row && live.keyId === frame) return live;
  };
  const add = () => {
    if (!canEdit() || !component || !targetField || targetField.blocked) return;
    if (targetField.track) { selectForComponent(component.id, targetField.track.id); return; }
    let created = '';
    if (update('添加控件动画轨道', next => { created = addUiAnimationTrack(next, page.snapshots.get(targetField.target.id)?.component ?? targetField.target, targetField.property).id; }, true)) selectForComponent(component.id, created);
  };
  const deleteClip = () => {
    if (!canEdit()) return;
    try {
      if (guardedCommit('删除界面动画', draft => {
        const references = scopedReferenceUses(isDraft(draft) ? original(draft)! : draft, { kind: 'uiAnimation', id: clip.id }).filter(ref => !(ref.path[0] === 'extensions' && ref.path[1] === 'credits'));
        if (references.length) throw new Error(`「${clip.name}」仍有 ${references.length} 处引用，请先解除引用。`);
        draft.ui.animations = draft.ui.animations!.filter(item => item.id !== clip.id);
      }, { separate: true }) === false) throw new Error('动画未删除。');
      onBack();
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const writablePose = fields.some(field => !field.blocked);
  const tools = <>{notice && <div className="ui-event-notice" role="status">{notice}<button type="button" aria-label="关闭动画提示" onClick={() => setNotice('')}>×</button></div>}
    <div className="ui-motion-library ui-animation-library"><label>动画属性<select aria-label="添加轨道属性" disabled={!fields.length} value={targetField?.property ?? ''} onChange={event => setProperty(event.target.value as UiAnimationProperty)}>
      {fields.map(field => <option key={field.property} value={field.property}>{uiAnimationPropertyNames[field.property]}</option>)}</select></label>
      <button type="button" className="small-button" disabled={!targetField || !!targetField.blocked || !targetField.track && clip.tracks.length >= 128} onClick={add}><Plus size={13}/>添加属性轨道</button></div></>;
  const inspector = <div className="ui-motion-inspector ui-animation-inspector" data-page-animation={clip.id}>
    {component ? <UiMotionPoseFields key={`${component.id}:${disabled}`} player={player} selection={componentName(component)} owner={component.objectId && byId.has(component.objectId) ? componentName(byId.get(component.objectId)!) : undefined} fields={fields} trackCount={clip.tracks.length} values={pose.values} controls={pose.controls} onValue={(property, value) => { if (canEdit()) pose.onValue(property, value); }} onKey={property => { if (canEdit()) pose.onKey(property); }}/>
      : <p className="ui-motion-empty">未选择对象</p>}
    <label>动画名称<input aria-label="界面动画名称" value={clip.name} disabled={disabled} maxLength={120} onChange={event => { const name = event.currentTarget.value; if (name.trim()) update('重命名界面动画', next => { next.name = name; }); }}/></label>
    <label>总时长（秒）<NumberInput key={String(disabled)} aria-label="界面动画总时长" data-project-history="true" undoWithProject disabled={disabled} value={clip.duration} min={0} step={.1} onChange={event => update('修改界面动画时长', next => { next.duration = event.target.valueAsNumber; })}/></label>
    {track && key && <fieldset key={`${key.id}:${trackReadOnly}`} disabled={trackReadOnly}><legend>关键帧</legend>
      <label>时间（秒）<NumberInput aria-label="关键帧时间" data-project-history="true" undoWithProject disabled={trackReadOnly} value={key.time} step={.01} min={0} max={clip.duration} onChange={event => edit(track.id, key.id, { time: event.target.valueAsNumber })}/></label>
      <label>{uiAnimationPropertyNames[track.property]}<NumberInput aria-label="关键帧数值" data-project-history="true" undoWithProject disabled={trackReadOnly} value={key.value} step={.01} min={uiProperties[track.property].min} max={uiProperties[track.property].max} onChange={event => edit(track.id, key.id, { value: event.target.valueAsNumber })}/></label>
      <label>到达此帧<select aria-label="到达此帧的缓动" value={key.easing} onChange={event => edit(track.id, key.id, { easing: event.target.value as UiMotionKey['easing'] })}>{Object.entries(uiAnimationEasings).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <button type="button" className="text-button" disabled={track.keys.length <= 1} onClick={() => remove(track.id, key.id)}>删除关键帧</button></fieldset>}
    {track && <button type="button" className="text-button" disabled={trackReadOnly} onClick={() => { if (canEditTrack(track.id) && update('删除动画轨道', next => { next.tracks = next.tracks.filter(item => item.id !== track.id); }, true)) selectForComponent(component?.id); }}>删除所选轨道</button>}
    <button type="button" className="text-button" disabled={disabled} onClick={deleteClip}><Trash2 size={13}/>删除此动画</button></div>;
  const canvas = <UiAnimationMonitor player={player} width={project.width} height={project.height} onNotice={setNotice}>
    <div className="ui-motion-authoring-tools"><button type="button" className="small-button ui-pose-auto" aria-label="自动关键帧" aria-pressed={pose.auto} disabled={!writablePose} title={pose.auto ? '松手或确认数值后自动记录变化的属性' : '保留临时姿态，点菱形记录'} onClick={pose.toggle}><CircleDot size={14}/>自动关键帧</button>
      {!pose.auto && <><button type="button" className="small-button" aria-label="记录当前姿态" disabled={!writablePose || !pose.values} onClick={() => { if (canEdit()) pose.onApply(); }}><DiamondPlus size={14}/>记录当前姿态</button><button type="button" className="icon-button" disabled={!pose.values} aria-label="丢弃临时姿态" title="丢弃临时姿态" onClick={pose.clear}><RotateCcw size={14}/></button></>}</div>
    <UiMotionPageCanvas project={project} clip={pose.canvas.clip} clock={player.clock} components={components} prepared={page} assetUrl={assetUrl} selected={pose.targetId} onSelect={selectObject} editing={{ enabled: writablePose, properties: fields.filter(field => !field.blocked && field.target.id === pose.targetId).map(field => field.property), pose: pose.canvas.pose, onPose: (id, values, time) => { if (canEdit()) pose.onCanvas(id, values, time); }, onPause: player.pause }}/>
  </UiAnimationMonitor>;
  const timeline = <NumericEditContext.Provider value={pose.controls}><UiMotionTimeline scope="page" player={player} tracks={rows} selectedTrack={trackId} selectedKey={keyId} selectedOwner={selectedOwner?.id} ownerName={selectedOwner && componentName(selectedOwner)} readOnly={trackReadOnly} select={select} record={record}
    edit={(id, frame, patch) => actionsForKey(id, frame)?.edit(id, frame, patch) ?? false} remove={(id, frame) => actionsForKey(id, frame)?.remove(id, frame) ?? false} duplicate={(id, frame) => actionsForKey(id, frame)?.duplicate(id, frame) ?? false}/></NumericEditContext.Provider>;
  return <UiMotionDragPreviewProvider><UiDesignerMotionParts tools={tools} canvas={canvas} timeline={timeline} inspector={inspector}/></UiMotionDragPreviewProvider>;
}
