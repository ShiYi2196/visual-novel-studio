import { useEffect, useRef, useState } from 'react';
import { Pause, Play, Redo2, RotateCcw, Save, Square, Undo2 } from 'lucide-react';
import { changeAudioEdits, initialAudioEdits, type AudioEdits, type renderAudioCopy } from '../core/asset-audio-edit';
import { loadEditableAudio, type EditableAudioSource } from './asset-audio-source';
import { releaseAssetAudioPreview } from './asset-audio-preview-owner';
import { createAssetAudioPlayback } from './asset-audio-playback';
import { AssetAudioWaveform } from './AssetAudioWaveform';
import { NumberInput } from './NumberInput';
import { NumericEditContext } from './NumericEditContext';
import './asset-audio-editor.css';

type AudioCopy = ReturnType<typeof renderAudioCopy>;
const equalEdits = (first: AudioEdits, second: AudioEdits) => JSON.stringify(first) === JSON.stringify(second);
const seconds = (value: number) => Number(value.toFixed(3));

export function AssetAudioEditor({ url, name, onCancel, onSaved, onBusy }: { url: string; name: string; onCancel: () => void; onSaved: (file: string) => void; onBusy: (busy: boolean) => void }) {
  const [source, setSource] = useState<EditableAudioSource>();
  const [edits, setEdits] = useState(initialAudioEdits(0)), current = useRef(edits);
  const [mode, setMode] = useState<'effect' | 'original'>('effect');
  const [position, setPosition] = useState(0), positionRef = useRef(0);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [playing, setPlaying] = useState(false);
  const [peak, setPeak] = useState<{ peak: number; clipped: number }>();
  const [, refresh] = useState(0);
  const audio = useRef<HTMLAudioElement>(null), active = useRef(false), working = useRef(false);
  const past = useRef<AudioEdits[]>([]), future = useRef<AudioEdits[]>([]), before = useRef<AudioEdits | undefined>(undefined);
  const cache = useRef<{ key: string; result: AudioCopy } | undefined>(undefined);
  const playback = useRef<ReturnType<typeof createAssetAudioPlayback> | undefined>(undefined);
  const movePosition = (next: number) => { positionRef.current = next; setPosition(next); };
  const stop = (reset = false) => {
    if (reset) playback.current?.reset();
    else playback.current?.pause();
    setPlaying(false);
  };
  useEffect(() => {
    const request = new AbortController(); active.current = true;
    const session = createAssetAudioPlayback(audio.current!);
    playback.current = session;
    void loadEditableAudio(url, request.signal).then(loaded => {
      if (request.signal.aborted) return;
      const next = initialAudioEdits(loaded.waveform.duration);
      current.current = next; setEdits(next); setSource(loaded);
    }).catch(reason => { if (!request.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => {
      active.current = false; request.abort(); cache.current = undefined;
      session.dispose();
      playback.current = undefined;
    };
  }, [url]);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => { const position = playback.current?.position(); if (position !== undefined) movePosition(position); frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick); return () => cancelAnimationFrame(frame);
  }, [playing]);
  const apply = (next: AudioEdits) => {
    if (equalEdits(current.current, next)) return;
    stop(true); cache.current = undefined; setPeak(undefined); setError('');
    current.current = next; setEdits(next); movePosition(Math.max(next.start, Math.min(next.end, positionRef.current)));
  };
  const begin = () => { before.current ??= { ...current.current }; };
  const finish = (cancel = false) => {
    const previous = before.current; before.current = undefined;
    if (!previous) return;
    if (cancel) apply(previous);
    else if (!equalEdits(previous, current.current)) { past.current = [...past.current.slice(-49), previous]; future.current = []; }
    refresh(value => value + 1);
  };
  const change = (patch: Partial<AudioEdits>) => { if (source && !working.current) apply(changeAudioEdits(current.current, patch, source.waveform.duration)); };
  const atomic = (patch: Partial<AudioEdits>) => { finish(); begin(); change(patch); finish(); };
  const undo = (redo = false) => {
    if (working.current) return;
    finish(); const from = redo ? future : past, to = redo ? past : future, next = from.current.pop();
    if (next) { to.current.push(current.current); apply(next); refresh(value => value + 1); }
  };
  const getResult = async (original: boolean) => {
    const chosen = current.current;
    const settings = original ? { ...initialAudioEdits(source!.waveform.duration), start: chosen.start, end: chosen.end } : chosen;
    const key = JSON.stringify(settings);
    if (cache.current?.key === key) return cache.current;
    const result = await source!.render(settings);
    if (!active.current) throw new DOMException('音频编辑已关闭', 'AbortError');
    cache.current = { key, result };
    if (!original) setPeak({ peak: result.peak, clipped: result.clipped });
    return cache.current;
  };
  const operation = async (run: () => Promise<void>) => {
    if (!source || working.current) return;
    finish(); working.current = true; setBusy(true); onBusy(true); setError('');
    try { await run(); }
    catch (reason) { if (active.current) setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { working.current = false; if (active.current) { setBusy(false); onBusy(false); } }
  };
  const play = () => {
    if (playing) { stop(); return; }
    void operation(async () => {
      const rendered = await getResult(mode === 'original');
      await playback.current?.play(rendered, current.current.start, positionRef.current);
    });
  };
  const seek = (time: number) => { movePosition(time); playback.current?.seek(time); };
  const save = () => { stop(); void operation(async () => {
    const { result } = await getResult(false);
    if (window.studio) {
      if (!window.studio.saveAudioCopy) throw new Error('当前编辑器未提供音频副本保存接口。');
      const file = await window.studio.saveAudioCopy(name, new Uint8Array(result.bytes));
      if (file && active.current) onSaved(file);
    } else {
      const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([result.bytes], { type: 'audio/wav' })); link.download = `${name.replace(/\.[^.]+$/, '')}-剪辑.wav`;
      link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000); onSaved(link.download);
    }
  }); };
  return <div className="asset-audio-editor" onKeyDown={event => {
    if (event.nativeEvent.isComposing) return;
    if ((event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase())) { event.preventDefault(); event.stopPropagation(); undo(event.shiftKey || event.key.toLowerCase() === 'y'); }
    if (event.code === 'Space' && !(event.target as HTMLElement).closest('input,select,button,textarea')) { event.preventDefault(); event.stopPropagation(); play(); }
  }}>
    <audio ref={audio} aria-label="音频编辑试听" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); if (audio.current) releaseAssetAudioPreview(audio.current); movePosition(current.current.end); }} />
    {source ? <NumericEditContext.Provider value={{ begin, finish }}><div className="asset-audio-workspace">
      <div className="asset-audio-heading"><span>{seconds(source.waveform.duration)} 秒 · {source.channels === 1 ? '单声道' : '立体声'} · 48 kHz</span><div>
        <button type="button" className="icon-button" aria-label="撤销音频编辑" title="撤销" disabled={busy || !past.current.length} onClick={() => undo()}><Undo2 size={16} /></button>
        <button type="button" className="icon-button" aria-label="重做音频编辑" title="重做" disabled={busy || !future.current.length} onClick={() => undo(true)}><Redo2 size={16} /></button>
        <button type="button" className="icon-button" aria-label="恢复原音频" title="恢复原音频" disabled={busy || equalEdits(edits, initialAudioEdits(source.waveform.duration))} onClick={() => atomic(initialAudioEdits(source.waveform.duration))}><RotateCcw size={16} /></button>
      </div></div>
      <AssetAudioWaveform data={source.waveform} edits={edits} position={position} disabled={busy} onChange={change} onSeek={seek} begin={begin} finish={finish} />
      <fieldset disabled={busy} className="asset-audio-fields">
        <div className="asset-audio-range">{(['start', 'end'] as const).map(field => <label key={field}><span>{field === 'start' ? '起点' : '终点'}（秒）</span><NumberInput aria-label={field === 'start' ? '剪辑起点（秒）' : '剪辑终点（秒）'} value={seconds(edits[field])} min={0} max={source.waveform.duration} step={.01} undoWithProject onChange={event => change({ [field]: event.target.valueAsNumber })} /></label>)}<span className="asset-audio-length">保留 {seconds(edits.end - edits.start)} 秒</span></div>
        <div className="asset-audio-adjustments">{([
          ['gainDb', '音量（dB）', -48, 24, .1], ['fadeIn', '淡入（秒）', 0, edits.end - edits.start, .01], ['fadeOut', '淡出（秒）', 0, edits.end - edits.start, .01],
        ] as const).map(([field, label, minimum, maximum, step]) => <label key={field}><span>{label}</span><NumberInput aria-label={label} value={seconds(edits[field])} min={minimum} max={maximum} step={step} undoWithProject onChange={event => change({ [field]: event.target.valueAsNumber })} /></label>)}</div>
        <div className="asset-audio-options"><label><input type="checkbox" checked={edits.normalize} onChange={event => atomic({ normalize: event.target.checked })} />峰值标准化至 −1 dB</label><label><input type="checkbox" checked={edits.mono} onChange={event => atomic({ mono: event.target.checked })} />转为单声道</label></div>
      </fieldset>
      <div className="asset-audio-transport"><select aria-label="试听内容" value={mode} disabled={busy} onChange={event => { stop(true); setMode(event.target.value as typeof mode); movePosition(current.current.start); }}><option value="effect">处理效果</option><option value="original">原始片段</option></select>
        <button type="button" className="icon-button" disabled={busy} aria-label={playing ? '暂停试听' : '播放试听'} title={playing ? '暂停试听' : '播放试听'} onClick={play}>{playing ? <Pause size={18} /> : <Play size={18} />}</button>
        <button type="button" className="icon-button" disabled={busy} aria-label="停止试听" title="停止试听" onClick={() => { stop(); seek(current.current.start); }}><Square size={15} /></button>
        <output aria-label="试听位置">{seconds(position)} / {seconds(edits.end)} 秒</output>
        {busy && <span role="status">正在处理…</span>}
      </div>
      {peak && <p className={peak.clipped ? 'asset-audio-warning' : 'asset-audio-meter'} role="status">{peak.clipped ? '有削波，建议降低音量。' : `处理后峰值 ${peak.peak ? (20 * Math.log10(peak.peak)).toFixed(1) + ' dB' : '静音'}`}</p>}
    </div></NumericEditContext.Provider> : !error && <p className="asset-audio-loading" role="status">正在读取音频和波形…</p>}
    {error && <p role="alert" className="asset-image-error">{error}</p>}
    <div className="asset-audio-actions"><span>WAV · 48 kHz · 16 位</span><button type="button" className="small-button" disabled={busy} onClick={onCancel}>取消编辑</button><button type="button" className="small-button primary" disabled={!source || busy} onClick={save}><Save size={14} />另存 WAV 副本…</button></div>
  </div>;
}
