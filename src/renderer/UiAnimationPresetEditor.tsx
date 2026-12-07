import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Eye, Pencil, Trash2 } from 'lucide-react';
import type { Project } from '../core/model';
import { sameProjectValue } from '../core/project-history';
import { cloneData } from '../core/project-mutation';
import { uiAnimationEasings, type UiAnimationProperty } from '../core/ui-animation';
import { uiAnimationInitial, uiClipComponents } from '../core/ui-animation-clips';
import { addUiPresetTrack, presetPropertyLabels, removeUiAnimationPreset, resizeUiPresetDuration, saveUiAnimationPresetDraft } from '../core/ui-animation-preset-authoring';
import { findUiAnimationPreset, isBuiltinUiAnimationPresetId, uiAnimationPresetNeutral, uiAnimationPresetProperties, type UiAnimationPreset, type UiAnimationPresetProperty } from '../core/ui-animation-presets';
import { duplicateUiMotionKey, editUiMotionKey, prepareUiMotionSampler, recordUiPresetKey, type UiMotionKey } from '../core/ui-animation-timeline';
import { uiOffersDisplayState } from '../core/ui-author-state';
import { resolveUiComponentStates } from '../core/ui-component-state';
import { uiAncestors } from '../core/ui-hierarchy';
import { isUiPageMedia } from '../core/ui-page-media-kind';
import type { Commit } from './editor';
import { NumberInput } from './NumberInput';
import type { AssetUrl } from './StageEditor';
import { UiAnimationMonitor, useUiAnimationClock } from './UiAnimationClock';
import { UiDesignerMotionParts } from './UiDesignerMotionSlots';
import { useUiMotionPageContent } from './UiMotionComponentContent';
import { UiMotionDragPreviewProvider } from './UiMotionDragPreview';
import { UiMotionPageCanvas } from './UiMotionPageCanvas';
import { UiMotionTimeline, type MotionTimelineTrack } from './UiMotionTimeline';
import { componentName } from './UiNames';
import { checkUiPresetCanvasGeometry, presetCanvasProperties, recordUiPresetCanvasPose, uiPresetOpeningTime, uiPresetPreviewClip } from './ui-preset-page-preview';
import { useStableCallbacks } from './useStableCallbacks';
import './ui-animation-preset-editor.css';

interface Props {
  project: Project; pageId: string; selectedComponentId?: string; assetUrl: AssetUrl; commit: Commit;
  presetId: string; editable: boolean; disabled?: boolean; onComponentSelect(id: string): void; onClose(): void;
}

const saveShortcut = (event: KeyboardEvent) => !event.nativeEvent.isComposing && event.keyCode !== 229 && !event.altKey && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's';

function PresetNameField({ name, readOnly, rename }: { name: string; readOnly: boolean; rename(value: string): boolean }) {
  const [input, setInput] = useState(name), published = useRef(name);
  useLayoutEffect(() => { published.current = name; setInput(name); }, [name, readOnly]);
  const apply = () => {
    const next = input.trim();
    if (next !== published.current && !rename(next)) return false;
    published.current = next; setInput(next); return true;
  };
  return <label>预设名称<input aria-label="动画预设名称" readOnly={readOnly} maxLength={120} value={input} data-project-history={input === name}
    onChange={event => setInput(event.currentTarget.value)} onBlur={() => { if (!readOnly && !apply()) setInput(name); }}
    onKeyDown={event => {
      if (readOnly || event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setInput(name); }
      else if (event.key === 'Enter') { event.preventDefault(); apply(); }
      else if (saveShortcut(event) && !apply()) { event.preventDefault(); event.stopPropagation(); }
    }}/></label>;
}

export function UiAnimationPresetEditor(props: Props) {
  const preset = findUiAnimationPreset(props.project.ui, props.presetId);
  if (!preset) return <UiDesignerMotionParts canvas={null} timeline={null} inspector={<div className="ui-motion-inspector ui-preset-inspector"><p role="status">这个共享预设已不存在。</p></div>}/>;
  return <UiMotionDragPreviewProvider key={JSON.stringify([props.project.id, props.pageId, props.project.ui.activeInstanceId, preset.id])}><PresetMotion {...props} preset={preset}/></UiMotionDragPreviewProvider>;
}

function PresetMotion({ project, pageId, selectedComponentId, assetUrl, commit, editable, disabled, onComponentSelect, onClose, preset }: Props & { preset: UiAnimationPreset }) {
  const [openingTime] = useState(() => uiPresetOpeningTime(preset));
  const player = useUiAnimationClock(preset.duration, preset, openingTime);
  const official = isBuiltinUiAnimationPresetId(preset.id), sharedEditing = editable && !official, readOnly = !sharedEditing || !!disabled;
  const [property, setProperty] = useState(preset.tracks[0].property), [keyTime, setKeyTime] = useState<number | undefined>(() => preset.tracks[0].keys.find(key => key.time === openingTime)?.time);
  const [notice, setNotice] = useState(''), [confirmDelete, setConfirmDelete] = useState(false);
  const uiInstanceId = pageId.startsWith('ui:') ? project.ui.activeInstanceId ?? 'base' : undefined;
  const components = useMemo(() => uiClipComponents(project, { pageId, uiInstanceId }), [project, pageId, uiInstanceId]);
  const page = useUiMotionPageContent(project, pageId, uiInstanceId, components);
  const targets = useMemo(() => {
    const visual = uiOffersDisplayState(page.pageProject, page.components);
    const states = resolveUiComponentStates(page.components, { design: true, visible: item => item.visible !== false && page.options.visible(item) });
    return page.components.filter(item => !item.objectId && !isUiPageMedia(item) && visual(item) && states.get(item.id)?.paintable);
  }, [page]);
  const selected = selectedComponentId ? page.snapshots.get(selectedComponentId)?.component : undefined;
  const target = selected && targets.find(item => item.id === (selected.objectId ?? selected.id));
  const locked = !!target && [target, ...uiAncestors(page.components, target.id)].some(component => component.editor?.locked);
  const preview = useMemo(() => {
    try {
      if (target) checkUiPresetCanvasGeometry(preset, target, page.components, project);
      return { clip: uiPresetPreviewClip(pageId, preset, target, uiInstanceId) };
    } catch (error) {
      return { clip: uiPresetPreviewClip(pageId, preset, undefined, uiInstanceId), problem: error instanceof Error ? error.message : String(error) };
    }
  }, [project, pageId, uiInstanceId, preset, target, page]);
  const canvasProperties = useMemo(() => presetCanvasProperties.filter(axis => target && !locked && (uiAnimationPresetNeutral(axis) !== 1 || uiAnimationInitial(target, axis) !== 0)), [target, locked]);
  const track = preset.tracks.find(item => item.property === property) ?? preset.tracks[0];
  const key = track.property === property ? track.keys.find(item => item.time === keyTime) : undefined;
  const available = uiAnimationPresetProperties.filter(axis => !preset.tracks.some(item => item.property === axis));
  const rows = useMemo<MotionTimelineTrack[]>(() => preset.tracks.map(item => ({
    id: item.property, group: 'preset', owner: target ? componentName(target) : preset.name, label: presetPropertyLabels[item.property],
    property: item.property, componentId: target?.id, presetCanvasBase: target && uiAnimationInitial(target, item.property),
    keys: item.keys.map(frame => ({ ...frame, id: String(frame.time) })), sample: prepareUiMotionSampler(item.keys, uiAnimationPresetNeutral(item.property)),
    ...(item.property === 'opacity' ? { min: 0, max: 1 } : {}),
  })), [preset.tracks, preset.name, target]);
  useLayoutEffect(() => { player.pause(); setNotice(''); setConfirmDelete(false); }, [selectedComponentId, readOnly, player.pause]);

  const update = (label: string, change: (next: UiAnimationPreset) => void, separate = true) => {
    if (readOnly) return false;
    try {
      const next = cloneData(preset); change(next);
      if (!sameProjectValue(next, preset) && commit(label, draft => { saveUiAnimationPresetDraft(draft, next, preset); }, { separate }) === false) throw new Error('预设修改未提交，请先处理工程提示。');
      player.pause(); setNotice(''); setConfirmDelete(false); return true;
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); return false; }
  };
  const select = (id: string, keyId?: string) => { setProperty(id as UiAnimationPresetProperty); setKeyTime(keyId === undefined ? undefined : Number(keyId)); };
  const { selectObject, recordCanvasPose } = useStableCallbacks({
    selectObject: (id: string) => { player.pause(); onComponentSelect(id); },
    recordCanvasPose: (id: string, pose: Partial<Record<UiAnimationProperty, number>>, at: number) => {
      if (readOnly || preview.problem || locked || !target || id !== target.id) return;
      let edits: ReturnType<typeof recordUiPresetCanvasPose> = [];
      if (!update('记录共享预设姿态', next => { edits = recordUiPresetCanvasPose(next, target, pose, at); }) || !edits.length) return;
      const frame = edits.find(entry => entry.property === property) ?? edits[0];
      select(frame.property, String(frame.time)); player.seek(frame.time);
    },
  });
  const record = (id: string, at: number, value?: number) => {
    let time = at;
    if (!update('记录共享预设关键帧', next => { time = recordUiPresetKey(next, id as UiAnimationPresetProperty, at, value).time; }, value === undefined)) return false;
    select(id, String(time)); player.seek(time); return true;
  };
  const edit = (id: string, keyId: string, patch: Partial<UiMotionKey>, separate = true) => {
    const at = Number(keyId);
    if (!update('修改共享预设关键帧', next => {
      const keys = next.tracks.find(row => row.property === id)?.keys;
      if (!keys) throw new Error('所选轨道已不存在。');
      editUiMotionKey(keys, keys.find(frame => frame.time === at), patch, next.duration);
    }, separate)) return false;
    select(id, String(patch.time ?? at)); if (patch.time !== undefined) player.seek(patch.time); return true;
  };
  const duplicate = (id: string, keyId: string) => {
    let time = 0;
    if (!update('复制共享预设关键帧', next => {
      const keys = next.tracks.find(row => row.property === id)?.keys;
      if (!keys) throw new Error('所选轨道已不存在。');
      time = duplicateUiMotionKey(keys, keys.findIndex(frame => String(frame.time) === keyId), next.duration).time;
    })) return false;
    select(id, String(time)); player.seek(time); return true;
  };
  const remove = (id: string, keyId: string) => {
    const row = preset.tracks.find(item => item.property === id);
    if (!row || row.keys.length <= 1 || !row.keys.some(frame => String(frame.time) === keyId)) return false;
    if (!update('删除共享预设关键帧', next => { const track = next.tracks.find(item => item.property === id)!; track.keys = track.keys.filter(frame => String(frame.time) !== keyId); })) return false;
    select(id); return true;
  };
  const removePreset = () => {
    if (readOnly || !confirmDelete) return;
    setConfirmDelete(false);
    try {
      if (commit('删除通用界面动画预设', draft => removeUiAnimationPreset(draft, preset), { separate: true }) === false) throw new Error('预设没有删除，请先处理工程提示。');
      onClose();
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const guardNumberSave = (event: KeyboardEvent) => {
    const input = event.target;
    if (!saveShortcut(event) || !(input instanceof HTMLInputElement) || input.readOnly || input.disabled || input.dataset.presetNumber === undefined) return;
    if (!input.value.trim() || !Number.isFinite(input.valueAsNumber) || input.valueAsNumber !== Number(input.dataset.presetNumber)) {
      event.preventDefault(); event.stopPropagation(); setNotice(`「${input.getAttribute('aria-label')}」的数值尚未应用，请修正后再保存工程。`);
    }
  };
  const mode = official ? '官方预设 · 只读' : sharedEditing ? '编辑共享预设' : '预设预览 · 只读';
  const targetNote = !targets.length ? '本页没有可预览的可见对象。' : !target ? selectedComponentId ? '当前选择不能预览动画，请选择本页可见对象。' : '尚未选择预览对象。' : locked ? '对象或其上级已锁定，不能在画布上记录姿态。' : undefined;
  const tools = <div className="ui-preset-mode" aria-label="预设编辑模式" data-preset-mode={sharedEditing ? 'edit' : 'preview'}>
    <div>{sharedEditing ? <Pencil size={14}/> : <Eye size={14}/>}<strong>{mode}</strong></div>
    {sharedEditing && <p>修改将影响所有引用此预设的对象。</p>}
  </div>;
  const inspector = <div className="ui-motion-inspector ui-preset-inspector" data-ui-preset-inspector={preset.id} onKeyDown={guardNumberSave}>
    {notice && <p role="status" className="ui-preset-notice">{notice}</p>}
    <label>预览对象<select aria-label="预设预览对象" value={target?.id ?? ''} disabled={!targets.length} onChange={event => selectObject(event.currentTarget.value)}>
      <option value="" disabled>{targets.length ? '未选择对象' : '本页无可预览对象'}</option>{targets.map(item => <option key={item.id} value={item.id}>{componentName(item)}</option>)}
    </select></label>
    {selected?.objectId && target && <small>「{componentName(selected)}」使用所属对象的变换。</small>}
    {targetNote && <p role="status">{targetNote}</p>}{preview.problem && <p role="status" className="ui-preset-notice">{preview.problem}</p>}
    <PresetNameField name={preset.name} readOnly={readOnly} rename={name => update('重命名共享动画预设', next => { next.name = name; })}/>
    <label>时长（秒）<NumberInput aria-label="动画预设时长" value={preset.duration} readOnly={readOnly} data-project-history="true" undoWithProject min={0} step={.01} data-preset-number={preset.duration} onChange={event => {
      const seconds = event.currentTarget.valueAsNumber;
      if (update('修改共享预设时长', next => resizeUiPresetDuration(next, seconds), false) && key) setKeyTime(preset.duration ? key.time / preset.duration * seconds : 0);
    }}/></label>
    <label>属性轨道<select aria-label="当前预设轨道" value={track.property} onChange={event => { const row = preset.tracks.find(item => item.property === event.currentTarget.value)!; select(row.property, String(row.keys[0].time)); player.seek(row.keys[0].time); }}>
      {preset.tracks.map(row => <option key={row.property} value={row.property}>{presetPropertyLabels[row.property]}</option>)}
    </select></label>
    {sharedEditing && <><select aria-label="添加预设属性轨道" value="" disabled={readOnly || !available.length} onChange={event => {
      const axis = event.currentTarget.value as UiAnimationPresetProperty;
      if (available.includes(axis) && update('添加共享预设轨道', next => { addUiPresetTrack(next, axis); })) { select(axis, '0'); player.seek(0); }
    }}><option value="">＋ 添加属性轨道</option>{available.map(axis => <option key={axis} value={axis}>{presetPropertyLabels[axis]}</option>)}</select>
    <button type="button" className="text-button" aria-label="删除当前预设轨道" disabled={readOnly || preset.tracks.length <= 1} onClick={() => {
      const remaining = preset.tracks.filter(item => item.property !== track.property);
      if (remaining.length && update('删除共享预设轨道', next => { next.tracks = next.tracks.filter(item => item.property !== track.property); })) select(remaining[0].property, String(remaining[0].keys[0].time));
    }}>删除所选轨道</button></>}
    {key && <fieldset key={track.property}><legend>关键帧</legend>
      <label>时间（秒）<NumberInput aria-label="预设关键帧时间" min={0} max={preset.duration} step={.01} readOnly={readOnly} data-preset-number={key.time} data-project-history="true" undoWithProject value={key.time} onChange={event => edit(track.property, String(key.time), { time: event.currentTarget.valueAsNumber }, false)}/></label>
      <label>{presetPropertyLabels[track.property]}<NumberInput aria-label="预设关键帧数值" readOnly={readOnly} min={track.property === 'opacity' ? 0 : undefined} max={track.property === 'opacity' ? 1 : undefined} step={.01} value={key.value} data-preset-number={key.value} data-project-history="true" undoWithProject onChange={event => edit(track.property, String(key.time), { value: event.currentTarget.valueAsNumber }, false)}/></label>
      <label>到达此帧<select aria-label="预设关键帧缓动" disabled={readOnly} value={key.easing} onChange={event => edit(track.property, String(key.time), { easing: event.currentTarget.value as UiMotionKey['easing'] })}>{Object.entries(uiAnimationEasings).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      {sharedEditing && <button type="button" className="text-button" aria-label="删除所选预设关键帧" disabled={readOnly || track.keys.length <= 1} onClick={() => remove(track.property, String(key.time))}>删除关键帧</button>}
    </fieldset>}
    {sharedEditing && (confirmDelete ? <div className="ui-preset-delete" role="group" aria-label="确认删除共享预设"><p>删除共享预设「{preset.name}」？</p><button type="button" className="small-button" onClick={() => setConfirmDelete(false)}>取消</button><button type="button" className="small-button" disabled={readOnly} onClick={removePreset}>确认删除</button></div>
      : <button type="button" className="text-button" aria-label="删除动画预设" disabled={readOnly} onClick={() => setConfirmDelete(true)}><Trash2 size={13}/>删除共享预设</button>)}
  </div>;
  return <UiDesignerMotionParts tools={tools} inspector={inspector} canvas={<UiAnimationMonitor player={player} width={project.width} height={project.height} onNotice={setNotice}>
    <UiMotionPageCanvas project={project} components={components} prepared={page} selected={target?.id} clip={preview.clip} clock={player.clock} assetUrl={assetUrl} onSelect={selectObject}
      editing={{ enabled: !readOnly && !!target && !locked && !preview.problem, properties: canvasProperties, onPose: recordCanvasPose, onPause: player.pause }}/>
  </UiAnimationMonitor>} timeline={<div className="ui-preset-timeline" onKeyDown={guardNumberSave}><UiMotionTimeline scope="preset" player={player} tracks={rows} selectedTrack={track.property} selectedKey={key ? String(key.time) : undefined} readOnly={readOnly} select={select} record={record} edit={edit} remove={remove} duplicate={duplicate}/></div>}/>;
}
