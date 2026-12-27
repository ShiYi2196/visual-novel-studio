import { useEffect, useRef, useState } from 'react';
import { Scissors } from 'lucide-react';
import { audioClipDurationLimit, type AudioClip } from '../core/audio-clip';
import { errorMessage } from '../core/error-message';
import type { PassageAudioChange } from '../core/passage-audio';
import { AssetAudioPreview } from './AssetPicker';
import { readAudioDuration } from './audio-metadata';
import { NumberInput } from './NumberInput';

interface SoundProps {
  src?: string;
  busy: boolean;
  apply: (label: string, change: PassageAudioChange) => void;
}

export function TrimSoundButton({ assetId, src, busy, apply }: SoundProps & { assetId: string }) {
  const pending = useRef<AbortController | undefined>(undefined);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const current = useRef({ busy, apply });
  current.current = { busy, apply };
  useEffect(() => {
    setReading(false); setError('');
    return () => pending.current?.abort();
  }, [assetId, src]);
  const trim = async () => {
    if (!src || busy || reading) return;
    const controller = new AbortController();
    pending.current = controller;
    setReading(true); setError('');
    try {
      const duration = await readAudioDuration(src, controller.signal);
      if (controller.signal.aborted) return;
      if (current.current.busy) { setError('工程正在处理其他操作，请稍后重试。'); return; }
      current.current.apply('截取音效片段', { kind: 'trimSound', assetId, duration });
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause));
    } finally {
      if (!controller.signal.aborted) setReading(false);
    }
  };
  return <>
    <button type="button" className="small-button" title="只截取这句要播放的部分，保留原素材" disabled={!src || busy || reading} onClick={trim}>
      <Scissors size={13} />{reading ? '正在读取…' : '截取片段'}
    </button>
    {error && <p role="alert">{error}</p>}
  </>;
}

export function PassageSoundClip({ clip, name, src, busy, apply }: SoundProps & { clip: AudioClip; name?: string }) {
  const { instanceId, sourceDuration } = clip;
  const minimum = Math.min(.01, sourceDuration ?? .01);
  const timing = (key: 'offset' | 'duration' | 'fadeIn' | 'fadeOut', label: string, max?: number) => <label>
    {label}<NumberInput aria-label={`音效${label}秒数`} disabled={busy} min={key === 'duration' ? minimum : 0}
      max={max} value={Number(clip[key].toFixed(6))} step={.05}
      onChange={event => apply(`调整音效${label}`, { kind: 'clip', instanceId, patch: { [key]: event.target.valueAsNumber } })} />秒
  </label>;
  return <>
    <div className="passage-audio-field">
      <span className="passage-audio-name" title={name}>{name ?? '音频已丢失'}</span>
      {name && <AssetAudioPreview compact assetId={clip.assetId} src={src} clip={clip} label={`试听音效片段：${name}`} disabled={busy} />}
      <button type="button" className="small-button" disabled={busy} title="清除这句的片段设置，改为从头播放原音效" onClick={() => apply('恢复整段音效', { kind: 'wholeSound', instanceId })}>恢复整段</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => apply('移除音效片段', { kind: 'sound' })}>移除音效</button>
    </div>
    <div className="passage-clip-options">
      {timing('offset', '截取起点', sourceDuration === undefined ? undefined : sourceDuration - minimum)}
      {timing('duration', '时长', audioClipDurationLimit(clip))}
      <label>音量<NumberInput aria-label="音效音量百分比" min={0} max={100} step={1} value={Number((clip.volume * 100).toFixed(4))} disabled={busy}
        onChange={event => apply('调整音效音量', { kind: 'clip', instanceId, patch: { volume: event.target.valueAsNumber / 100 } })} />%</label>
      {timing('fadeIn', '淡入', clip.duration)}
      {timing('fadeOut', '淡出', clip.duration)}
      <label><input type="checkbox" disabled={busy} checked={clip.wait} onChange={event => apply('调整音效等待', { kind: 'clip', instanceId, patch: { wait: event.target.checked } })} />等待片段结束</label>
    </div>
    <p>{sourceDuration !== undefined && `原音效 ${sourceDuration.toFixed(2)} 秒 · `}播放 {clip.offset.toFixed(2)} 至 {(clip.offset + clip.duration).toFixed(2)} 秒，不改动原素材。</p>
  </>;
}
