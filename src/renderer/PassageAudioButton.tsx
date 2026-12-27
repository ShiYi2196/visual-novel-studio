import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AudioLines, Mic, Music2, Volume2, X } from 'lucide-react';
import { errorMessage } from '../core/error-message';
import type { PreviewSelection, PreviewStage } from '../core/line-preview';
import type { Project, StoryLine } from '../core/model';
import { changePassageAudio, passageAudio, passageMusicTracks, type PassageAudioChange } from '../core/passage-audio';
import { AssetAudioPreview, UiAssetSelect } from './AssetPicker';
import { NumberInput } from './NumberInput';
import { PassageSoundClip, TrimSoundButton } from './PassageSoundClip';
import { WorkbenchDialog } from './WorkbenchDialog';
import type { AssetUrl } from './StageEditor';
import type { Commit } from './editor';
import './passage-audio.css';

interface Props {
  project: Project; line: StoryLine; selection: PreviewSelection; assetUrl: AssetUrl; busy: boolean; commit: Commit; stage: PreviewStage;
}

export function PassageAudioButton(props: Props) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="small-button passage-audio-button" aria-label="本句声音" title="设置背景音乐、音效和配音" disabled={props.busy}
      aria-haspopup="dialog" onClick={event => {
        event.currentTarget.closest('.story-preview-content')?.querySelectorAll('audio').forEach(player => player.pause());
        setOpen(true);
      }}><AudioLines size={14} />声音</button>
    {open && createPortal(<PassageAudioDialog {...props} close={() => setOpen(false)} />, document.body)}
  </>;
}

function PassageAudioDialog({ project, line, selection, assetUrl, busy, commit, stage, close }: Props & { close: () => void }) {
  const [error, setError] = useState('');
  const [track, setTrack] = useState(1);
  const [audition, setAudition] = useState<number>();
  const dragging = useRef(false);
  const tracks = passageMusicTracks(line, stage);
  const { music, volume, sound, musicLocked, volumeLocked, soundLocked, voiceId } = passageAudio(line, track);
  const playingId = tracks.get(track)?.assetId;
  const gain = audition ?? volume?.volume ?? tracks.get(track)?.volume ?? 1;
  const percent = Math.round(gain * 10000) / 100;
  const nameOf = (id: string) => project.assets.find(asset => asset.id === id)?.name ?? '音频已丢失';
  let available = 1;
  while (tracks.has(available)) available++;
  if (!tracks.has(track)) tracks.set(track, {});
  const apply = (label: string, change: PassageAudioChange) => {
    try {
      const merge = change.kind === 'musicVolume' && change.volume !== undefined || change.kind === 'clip' && change.patch.wait === undefined;
      setError(commit(label, draft => changePassageAudio(draft, selection, change), { separate: !merge }) === false ? '没有应用修改，请检查工程是否允许编辑。' : '');
    } catch (cause) { setError(errorMessage(cause)); }
  };
  const setVolume = (value: number, fade?: number) => apply(`调整音乐轨 ${track} 音量`, { kind: 'musicVolume', track, volume: value, fade });
  const finishAudition = () => {
    if (!dragging.current) return;
    dragging.current = false;
    if (audition !== undefined) setVolume(audition);
    setAudition(undefined);
  };
  const field = (label: string, kind: 'music' | 'voice' | 'sound', value?: string) => {
    const audible = kind === 'music' && !music ? playingId : value;
    const asset = audible && project.assets.find(item => item.id === audible && item.kind === 'audio');
    return <div className="passage-audio-field">
      <UiAssetSelect project={project} kind="audio" category={kind === 'music' ? 'bgm' : kind} label={label} assetUrl={assetUrl}
        buttonOnly buttonLabel={value ? '更换' : '选择或导入'} value={value} allowEmpty={false} disabled={busy}
        onChange={assetId => { if (assetId) apply(`设置${label}`, kind === 'music' ? { kind, assetId, track } : { kind, assetId }); }} />
      {asset && <><span className="passage-audio-name" title={asset.name}>{asset.name}</span><AssetAudioPreview key={kind === 'music' ? track : kind} assetId={asset.id} src={assetUrl(asset.id)} label={`试听${label}：${asset.name}`} volume={kind === 'music' ? gain : undefined} compact /></>}
      {!asset && value && <span>音频已丢失</span>}
      {asset && kind === 'sound' && <TrimSoundButton assetId={asset.id} src={assetUrl(asset.id)} busy={busy} apply={apply} />}
      {value && kind !== 'music' && <button type="button" disabled={busy} className="text-button" onClick={() => apply(`移除${label}`, { kind })}>移除{label}</button>}
    </div>;
  };
  const locked = <p>有多条指令或组合演出，请在对白上方逐条调整。</p>;
  const fades = [0, .5, 1, 2];
  if (music && !fades.includes(music.fade)) fades.push(music.fade);
  return <WorkbenchDialog label="本句声音" onCancel={close} busy={busy} isolateEscape>
    <section className="dialog passage-audio-dialog" onKeyDown={event => { if (!event.currentTarget.contains(event.target as Node)) event.stopPropagation(); }}>
      <div className="dialog-header"><AudioLines size={18} /><h2>本句声音</h2>
        <button className="icon-button" aria-label="关闭" disabled={busy} onClick={close}><X size={17} /></button>
      </div>
      <section>
        <div className="passage-music-heading"><strong><Music2 size={15} />背景音乐</strong>
          <select aria-label="背景音乐轨道" disabled={busy} value={track} onChange={event => { setTrack(Number(event.target.value)); setAudition(undefined); setError(''); }}>
            {[...tracks].sort(([left], [right]) => left - right).map(([number, info]) => <option key={number} value={number}>第 {number} 轨{info.assetId ? ` · ${nameOf(info.assetId)}` : ''}</option>)}
            {available !== track && <option value={available}>＋ 新音轨（第 {available} 轨）</option>}
          </select>
        </div>
        {musicLocked ? locked : <>
          <p>{music?.kind === 'music' ? '从这句开始播放，后文沿用。' : music ? '从这句开始停止这条音轨。' : playingId ? `沿用前文：${nameOf(playingId)}` : '这条音轨还没有音乐。'}{track > 1 && '其他音轨可同时播放。'}</p>
          {field('背景音乐', 'music', music?.kind === 'music' ? music.assetId : undefined)}
          <div className="passage-audio-options">
            {music?.kind === 'music' && <label><input type="checkbox" checked={music.loop} disabled={busy} onChange={event => apply('调整音乐循环', { kind: 'loop', track, value: event.target.checked })} />循环</label>}
            {music && <label>{music.kind === 'music' ? '淡入' : '淡出'}<select disabled={busy} value={music.fade} onChange={event => apply('调整音乐渐变', { kind: 'fade', track, seconds: Number(event.target.value) })}>
              {fades.map(seconds => <option key={seconds} value={seconds}>{seconds} 秒</option>)}
            </select></label>}
            {music?.kind !== 'stopMusic' && <button type="button" disabled={busy} className="small-button" onClick={() => apply('从本句停止音乐', { kind: 'stopMusic', track })}>从本句停止</button>}
            {music && <button type="button" disabled={busy} className="text-button" title="只移除这条音轨本句的播放或停止指令" onClick={() => apply('沿用前文音乐', { kind: 'music', track })}>沿用前文</button>}
          </div>
          {volumeLocked ? <p>这条音轨有多次音量变化，请在对白上方逐条调整。</p> : <div className="passage-track-volume" key={track}>
            <label>音量<input type="range" aria-label="音乐音量" aria-valuetext={`${percent}%`} min={0} max={100} step={1} value={percent} disabled={busy}
              onPointerDown={event => { if (event.button === 0) dragging.current = true; }}
              onChange={event => { const value = event.target.valueAsNumber / 100; if (dragging.current) setAudition(value); else setVolume(value); }}
              onPointerUp={finishAudition} onLostPointerCapture={finishAudition} onBlur={finishAudition}
              onPointerCancel={() => { dragging.current = false; setAudition(undefined); }} /></label>
            <label><NumberInput aria-label="音乐音量百分比" min={0} max={100} step={1} value={percent} disabled={busy} onChange={event => setVolume(event.target.valueAsNumber / 100)} />%</label>
            <label>渐变<NumberInput aria-label="音量渐变秒数" min={0} step={.1} value={volume?.fade ?? 0} disabled={busy} onChange={event => setVolume(gain, event.target.valueAsNumber)} />秒</label>
            {volume ? <button type="button" className="text-button" disabled={busy} onClick={() => apply('沿用前文音量', { kind: 'musicVolume', track })}>沿用前文音量</button> : <small>沿用前文音量</small>}
          </div>}
        </>}
      </section>
      <section><strong><Volume2 size={15} />音效</strong>{soundLocked ? locked : sound?.kind === 'audioClip'
        ? <PassageSoundClip key={sound.instanceId} clip={sound} name={project.assets.find(asset => asset.id === sound.assetId && asset.kind === 'audio')?.name} src={assetUrl(sound.assetId)} busy={busy} apply={apply} />
        : field('音效', 'sound', sound?.assetId)}</section>
      <section><strong><Mic size={15} />配音</strong>{field('配音', 'voice', voiceId)}</section>
      {error && <p role="alert">{error}</p>}
      <footer><p>修改即时生效，可在剧本中撤销。</p><button type="button" className="primary" onClick={close} disabled={busy}>完成</button></footer>
    </section>
  </WorkbenchDialog>;
}
