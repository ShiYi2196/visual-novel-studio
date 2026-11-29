import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Copy, Diamond, Film, Pause, Play, Plus, RotateCcw, Save, Trash2, X } from 'lucide-react';
import type { Project } from '../core/model';
import { cloneData } from '../core/project-mutation';
import { sameProjectValue } from '../core/project-history';
import { uiAnimationEasings } from '../core/ui-animation';
import { builtinUiAnimationPresets, findUiAnimationPreset, isBuiltinUiAnimationPresetId, sampleUiAnimationPreset, uiAnimationPresetProperties, type UiAnimationPreset, type UiAnimationPresetKey, type UiAnimationPresetProperty } from '../core/ui-animation-presets';
import { addUiPresetKey, addUiPresetTrack, newUiAnimationPresetDraft, presetPropertyLabels, removeUiAnimationPreset, resizeUiPresetDuration, saveUiAnimationPresetDraft, uiAnimationPresetDraftProblem } from '../core/ui-animation-preset-authoring';
import { NumberInput } from './NumberInput';
import { WorkbenchDialog } from './WorkbenchDialog';
import type { Commit } from './editor';
import './ui-animation-preset-editor.css';

interface Props { project: Project; commit: Commit; onClose(): void; disabled?: boolean; initialPresetId?: string }

const decimal = (value: number) => Number(value.toFixed(4));

export function UiAnimationPresetEditor({ project, commit, onClose, disabled, initialPresetId }: Props) {
  const initial = () => findUiAnimationPreset(project.ui, initialPresetId ?? '') ?? builtinUiAnimationPresets[0];
  const [draft, setDraft] = useState(() => cloneData(initial()));
  const [original, setOriginal] = useState<UiAnimationPreset | undefined>(initial);
  const [property, setProperty] = useState<UiAnimationPresetProperty>(draft.tracks[0].property);
  const [keyIndex, setKeyIndex] = useState(0), [time, setTime] = useState(0), [playing, setPlaying] = useState(false);
  const [notice, setNotice] = useState(''), [pending, setPending] = useState<{ text: string; label: string; proceed(): void }>();
  const editor = useRef<HTMLDivElement>(null);
  const playbackStart = useRef(0);
  const official = isBuiltinUiAnimationPresetId(draft.id), readOnly = official || !!disabled;
  const dirty = !official && (!original || !sameProjectValue(draft, original));
  const track = draft.tracks.find(item => item.property === property) ?? draft.tracks[0];
  const key = track.keys[keyIndex] ?? track.keys[0];
  const playhead = Math.min(time, draft.duration), sampled = sampleUiAnimationPreset(draft, playhead);
  const validation = useMemo(() => official ? undefined : uiAnimationPresetDraftProblem(project, draft), [official, project, draft]);
  const authorPresets = project.ui.animationPresets ?? [], libraryFull = authorPresets.length >= 256;
  const remainingProperties = uiAnimationPresetProperties.filter(prop => !draft.tracks.some(item => item.property === prop));
  const plot = useMemo(() => {
    const values = Array.from({ length: 101 }, (_, index) => sampleUiAnimationPreset(draft, draft.duration * index / 100)[track.property]!);
    const min = Math.min(...values), max = Math.max(...values);
    return values.map((value, index) => `${index},${max === min ? 20 : 36 - 32 * (value - min) / (max - min)}`).join(' ');
  }, [draft, track.property]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const begin = performance.now(), from = playbackStart.current;
    const tick = (now: number) => {
      const next = Math.min(draft.duration, from + (now - begin) / 1000);
      setTime(next);
      if (next >= draft.duration) setPlaying(false); else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, draft.duration]);

  const load = (next: UiAnimationPreset, existing?: UiAnimationPreset) => {
    setOriginal(existing); setDraft(cloneData(next)); setProperty(next.tracks[0].property); setKeyIndex(0);
    setPlaying(false); setTime(0); setNotice(''); setPending(undefined);
  };
  const navigate = (proceed: () => void) => {
    if (dirty) setPending({ text: '当前动画预设有未保存的修改。', label: '放弃修改', proceed });
    else proceed();
  };
  const update = (change: (next: UiAnimationPreset) => void) => {
    if (readOnly) return;
    try { const next = cloneData(draft); change(next); setDraft(next); setPlaying(false); setNotice(''); }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const uncommittedNumber = () => Array.from(editor.current?.querySelectorAll<HTMLInputElement>('input[data-preset-number]') ?? []).find(field => field.validity.badInput || !field.value.trim() || !Number.isFinite(field.valueAsNumber) || field.valueAsNumber !== Number(field.dataset.presetNumber));
  const save = () => {
    if (readOnly || pending) return;
    const invalid = uncommittedNumber();
    if (invalid) { setNotice(`未保存：「${invalid.getAttribute('aria-label')}」的当前数值未能应用，请修正。`); invalid.focus(); return; }
    if (validation) { setNotice(validation); return; }
    if (!dirty) return;
    try {
      let saved: UiAnimationPreset | undefined;
      const result = commit('保存通用界面动画预设', project => { saved = saveUiAnimationPresetDraft(project, draft, original); }, { separate: true });
      if (!saved || result === false) throw new Error('预设没有保存，请先处理工程提示。');
      setDraft(cloneData(saved)); setOriginal(saved); setNotice('预设已保存。');
    } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const remove = () => {
    if (!original || readOnly) return;
    setPending({ text: `删除作品中的「${original.name}」？`, label: '删除预设', proceed: () => {
      try {
        if (commit('删除通用界面动画预设', project => removeUiAnimationPreset(project, original), { separate: true }) === false) throw new Error('预设没有删除，当前草稿已保留。请先处理工程提示。');
        load(builtinUiAnimationPresets[0], builtinUiAnimationPresets[0]);
      }
      catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
    } });
  };
  const seek = (value: number) => { setPlaying(false); setTime(value); };
  const editKey = (changes: Partial<UiAnimationPresetKey>) => update(next => {
    const keys = next.tracks.find(item => item.property === track.property)!.keys;
    const index = Math.min(keyIndex, keys.length - 1);
    if (changes.time !== undefined && (changes.time < 0 || changes.time > next.duration || keys.some((item, other) => other !== index && item.time === changes.time))) throw new Error('同轨关键帧时间不能重复，且须在预设时长内。');
    const updated = Object.assign(keys[index], changes);
    keys.sort((left, right) => left.time - right.time);
    setKeyIndex(keys.indexOf(updated)); setTime(updated.time);
  });
  const changeTrack = (prop: UiAnimationPresetProperty) => { setProperty(prop); setKeyIndex(0); seek(draft.tracks.find(item => item.property === prop)!.keys[0].time); };
  const catalog = (title: string, items: readonly UiAnimationPreset[]) => <section className="ui-preset-catalog-section" aria-label={title}><h4>{title}<small>{items.length}</small></h4>{items.map(item => <button type="button" key={item.id} data-ui-animation-preset={item.id} aria-pressed={item.id === draft.id} onClick={() => { if (item.id !== draft.id) navigate(() => load(item, item)); }}><span>{item.name}</span><small>{decimal(item.duration)}s</small></button>)}</section>;

  return <WorkbenchDialog label="界面动画预设库" onCancel={() => pending ? setPending(undefined) : navigate(onClose)} onSaveShortcut={save}>
    <div ref={editor} className="dialog ui-preset-editor">
      <header className="ui-preset-header"><Film size={18}/><h2>界面动画预设库</h2><button className="icon-button" type="button" aria-label="关闭动画预设库" title="关闭动画预设库" onClick={() => navigate(onClose)}><X size={16}/></button></header>
      <div className="ui-preset-body"><nav className="ui-preset-catalog" aria-label="动画预设目录"><button className="small-button" type="button" data-dialog-initial disabled={disabled || libraryFull} onClick={() => navigate(() => load(newUiAnimationPresetDraft(project)))}><Plus size={14}/>新建预设</button>
        {catalog('官方预设', builtinUiAnimationPresets)}{catalog('我的预设', authorPresets)}{!original && <span className="ui-preset-unsaved">{draft.name || '新预设'} · 未保存</span>}
      </nav><main className="ui-preset-details">
        <div className="ui-preset-meta"><label>预设名称<input aria-label="动画预设名称" value={draft.name} readOnly={readOnly} maxLength={120} onChange={event => update(next => { next.name = event.target.value; })}/></label><label>时长（秒）<NumberInput aria-label="动画预设时长" value={draft.duration} data-preset-number={draft.duration} readOnly={readOnly} min={0} step={.01} onChange={event => update(next => resizeUiPresetDuration(next, event.target.valueAsNumber))}/></label>
          <button className="small-button" disabled={disabled || libraryFull} onClick={() => { const copy = newUiAnimationPresetDraft(project, draft); navigate(() => load(copy)); }}><Copy size={13}/>{official ? '另存为我的预设' : '制作副本'}</button></div>
        <div className="ui-preset-stage" aria-label="对象动画预演"><i aria-hidden="true"/><div className="ui-preset-sample" data-ui-preset-sample style={{ left:`${50 + (sampled.x ?? 0) * 100}%`, top:`${50 + (sampled.y ?? 0) * 100}%`, opacity:sampled.opacity ?? 1, transform:`translate(-50%, -50%) rotate(${sampled.layoutRotation ?? 0}deg) scale(${sampled.scaleX ?? 1}, ${sampled.scaleY ?? 1})` }}><Film size={19}/>示例对象</div></div>
        <div className="ui-preset-transport"><button className="icon-button" aria-label={playing ? '暂停预设预演' : '播放预设预演'} title={playing ? '暂停' : '播放'} disabled={!draft.duration} onClick={() => { if (playing) setPlaying(false); else { playbackStart.current = playhead >= draft.duration ? 0 : playhead; setTime(playbackStart.current); setPlaying(true); } }}>{playing ? <Pause size={15}/> : <Play size={15}/>}</button>
          <button className="icon-button" aria-label="预设回到起点" title="回到起点" onClick={() => seek(0)}><RotateCcw size={14}/></button><input aria-label="预设预演播放头" type="range" min={0} max={draft.duration || 1} disabled={!draft.duration} step="any" value={playhead} onChange={event => seek(Number(event.target.value))}/><output>{decimal(playhead)} s</output></div>
        <div className="ui-preset-track-tools"><label>属性轨道<select aria-label="当前预设轨道" value={track.property} onChange={event => changeTrack(event.target.value as UiAnimationPresetProperty)}>{draft.tracks.map(item => <option key={item.property} value={item.property}>{presetPropertyLabels[item.property]}</option>)}</select></label>
          {!readOnly && <><select aria-label="添加预设属性轨道" value="" disabled={!remainingProperties.length} onChange={event => { const prop = event.target.value as UiAnimationPresetProperty; update(next => { if (addUiPresetTrack(next, prop)) { setProperty(prop); setKeyIndex(0); setTime(0); } }); }}><option value="">＋ 添加属性轨道</option>{remainingProperties.map(prop => <option key={prop} value={prop}>{presetPropertyLabels[prop]}</option>)}</select>
          <button type="button" className="icon-button" title="删除当前轨道" aria-label="删除当前预设轨道" disabled={draft.tracks.length < 2} onClick={() => update(next => { next.tracks = next.tracks.filter(item => item.property !== track.property); setProperty(next.tracks[0].property); setKeyIndex(0); })}><Trash2 size={14}/></button></>}
        </div>
        <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={`${presetPropertyLabels[track.property]}相对曲线`} className="ui-preset-curve"><polyline points={plot} vectorEffect="non-scaling-stroke"/><line x1={draft.duration ? playhead / draft.duration * 100 : 0} x2={draft.duration ? playhead / draft.duration * 100 : 0} y1="0" y2="40" vectorEffect="non-scaling-stroke"/></svg>
        <div className="ui-preset-key-strip" aria-label="预设关键帧">{track.keys.map((item, index) => <button type="button" key={index} aria-pressed={item === key} aria-label={`选择 ${decimal(item.time)} 秒关键帧`} onClick={() => { setKeyIndex(index); seek(item.time); }}><Diamond size={10}/>{decimal(item.time)} s</button>)}{!readOnly && <button className="small-button" type="button" aria-label="在预设播放头添加关键帧" disabled={track.keys.length >= 1024 || track.keys.some(item => item.time === playhead)} onClick={() => update(next => { if (addUiPresetKey(next, track.property, playhead)) setKeyIndex(next.tracks.find(item => item.property === track.property)!.keys.findIndex(item => item.time === playhead)); })}><Plus size={13}/>在播放头加帧</button>}</div>
        <div className="ui-preset-key-fields"><label>时间（秒）<NumberInput aria-label="预设关键帧时间" min={0} max={draft.duration} readOnly={readOnly} step={.01} value={key.time} data-preset-number={key.time} onChange={event => editKey({ time:event.target.valueAsNumber })}/></label>
          <label>{presetPropertyLabels[track.property]}<NumberInput aria-label="预设关键帧数值" readOnly={readOnly} min={track.property === 'opacity' ? 0 : undefined} max={track.property === 'opacity' ? 1 : undefined} step={.01} value={key.value} data-preset-number={key.value} onChange={event => editKey({ value:event.target.valueAsNumber })}/></label>
          <label>到达此帧的曲线<select aria-label="预设关键帧缓动" disabled={readOnly} value={key.easing} onChange={event => editKey({ easing:event.target.value as UiAnimationPresetKey['easing'] })}>{Object.entries(uiAnimationEasings).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          {!readOnly && <button className="icon-button" aria-label="删除所选预设关键帧" title="删除所选关键帧" disabled={track.keys.length <= 1} onClick={() => update(next => { const keys = next.tracks.find(item => item.property === track.property)!.keys; keys.splice(track.keys.indexOf(key), 1); setKeyIndex(0); setTime(keys[0].time); })}><Trash2 size={14}/></button>}
        </div>
      </main></div>
      {(validation || notice) && <p className="ui-preset-notice" role="status">{notice || validation}</p>}
      {pending ? <footer className="ui-preset-footer" role="alert"><span>{pending.text}</span><button type="button" className="small-button" onClick={() => setPending(undefined)}>返回编辑</button><button type="button" className="small-button" onClick={() => { const action = pending; setPending(undefined); action.proceed(); }}>{pending.label}</button></footer> : <footer className="ui-preset-footer"><span><Activity size={13}/>{official ? '官方 · 只读' : dirty ? '未保存的草稿' : '作品预设'} · {draft.tracks.length} 条轨道</span>{!official && original && <button className="icon-button" type="button" disabled={disabled} aria-label="删除动画预设" title="删除动画预设" onClick={remove}><Trash2 size={14}/></button>}{!official && <button className="small-button primary" type="button" disabled={readOnly || !dirty || !!validation} onMouseDown={event => { if (event.button === 0 && uncommittedNumber()) event.preventDefault(); }} onClick={save}><Save size={14}/>保存预设</button>}</footer>}
    </div>
  </WorkbenchDialog>;
}
