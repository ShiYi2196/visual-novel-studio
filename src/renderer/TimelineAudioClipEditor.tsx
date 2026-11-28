import { Fragment, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { Project } from '../core/model';
import { audioBusNames, type AudioClip, type audioClipFields } from '../core/audio-clip';
import { AssetReferenceInput } from './AssetReferenceInput';
import { NumberInput } from './NumberInput';
import { readAudioDuration } from './audio-metadata';
import type { AssetUrl } from './StageEditor';
import { TimelineVariableTarget } from './TimelineVariableLabel';

export function TimelineAudioClipEditor({ project, clip, linked = new Set(), onExpose, assetUrl, onChange, timelinePlacement }: { project: Project; clip: AudioClip; linked?: ReadonlySet<string>; onExpose?: (pinId: string) => void; assetUrl?: AssetUrl; onChange: (patch: Partial<AudioClip>) => void; timelinePlacement?: { at: number; onStartChange: (at: number) => void; trackControl: ReactNode } }) {
  const pending = useRef<AbortController | undefined>(undefined);
  const current = useRef({ clip, linked }); current.current = { clip, linked };
  const [notice, setNotice] = useState('');
  useEffect(() => () => pending.current?.abort(), []);
  const changeSource = async (assetId: string) => {
    pending.current?.abort(); const controller = new AbortController(); pending.current = controller;
    try {
      if (!assetUrl) { onChange({ assetId, sourceDuration: undefined }); return; }
      setNotice('正在读取音频时长…');
      const duration = await readAudioDuration(assetUrl(assetId) ?? "", controller.signal);
      if (current.current.clip !== clip || ['assetId', 'offset', 'duration'].some(key => current.current.linked.has('clip_' + key) !== linked.has('clip_' + key))) { setNotice('片段已修改，请重新选择素材。'); return; }
      onChange({ assetId, sourceDuration: duration, offset: 0, duration: Math.min(clip.duration, duration) }); setNotice('');
    } catch (error) { if (!controller.signal.aborted) setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const variableField = (key: ReturnType<typeof audioClipFields>[number]['key'], name: string, control: ReactElement) => {
    const row = <label><span>{name}</span>{control}</label>;
    if (!onExpose) return row;
    const pinId = 'clip_' + key;
    const disabled = linked.has(pinId);
    return <TimelineVariableTarget fieldKey={pinId} action={{ scope: 'timeline', run: () => onExpose(pinId), disabled, label: disabled ? '此属性已关联变量或蓝图连线' : undefined }}>{row}</TimelineVariableTarget>;
  };
  const durationField = variableField('duration', '时长（秒）', <NumberInput aria-label="音频片段时长" disabled={linked.has('clip_duration')} min={.05} step={.1} value={clip.duration} onChange={e => onChange({ duration: Math.max(.05, Number(e.target.value)) })} />);
  const offsetField = variableField('offset', '截取起点（秒）', <NumberInput aria-label="音频截取起点" disabled={linked.has('clip_offset')} min={0} step={.1} value={clip.offset} onChange={e => onChange({ offset: Math.max(0, Math.min(clip.sourceDuration === undefined ? Infinity : Math.max(0, clip.sourceDuration - .05), Number(e.target.value))) })} />);
  return <div className="timeline-clip-basics timeline-audio-properties">
    {!timelinePlacement && <label className="timeline-clip-identity">名称<input aria-label="音频片段名称" value={clip.name} onChange={e => onChange({ name: e.target.value })} /></label>}
    {timelinePlacement && <><div className="timeline-timing-fields"><label>开始（秒）<NumberInput aria-label="片段开始秒数" min={0} step={.05} value={timelinePlacement.at} onChange={event => timelinePlacement.onStartChange(event.target.valueAsNumber)} /></label>{durationField}</div>{timelinePlacement.trackControl}</>}
    <fieldset disabled={linked.has('clip_assetId')}>{variableField('assetId', '音频素材', <AssetReferenceInput project={project} kind="audio" compact label="片段音频素材" value={clip.assetId} empty="选择音频" onChange={id => void changeSource(id ?? "")} />)}</fieldset>
    {notice && <p role="status">{notice}</p>}
    {timelinePlacement ? offsetField : <div className="timeline-audio-pair">{durationField}{offsetField}</div>}
    {clip.sourceDuration !== undefined && <p className="timeline-audio-source-info">原素材 {clip.sourceDuration.toFixed(2)} 秒 · 使用 {clip.offset.toFixed(2)}–{Math.min(clip.sourceDuration, clip.offset + clip.duration).toFixed(2)} 秒</p>}
    {variableField('volume', '音量 %', <NumberInput aria-label="音频片段音量" disabled={linked.has('clip_volume')} min={0} max={100} step={1} value={clip.volume * 100} onChange={e => onChange({ volume: Math.max(0, Math.min(1, Number(e.target.value) / 100)) })} />)}
    <div className="timeline-audio-pair">{(['fadeIn', 'fadeOut'] as const).map(key => <Fragment key={key}>{variableField(key, key === 'fadeIn' ? '淡入（秒）' : '淡出（秒）', <NumberInput aria-label={key === 'fadeIn' ? '音频淡入秒数' : '音频淡出秒数'} disabled={linked.has('clip_' + key)} min={0} max={clip.duration} step={.1} value={clip[key]} onChange={e => onChange({ [key]: Math.max(0, Math.min(clip.duration, Number(e.target.value))) })} />)}</Fragment>)}</div>
    {[...linked].some(key => key.startsWith('clip_')) && <p className="muted">灰色属性的值由变量或蓝图连线提供。</p>}
    <details className="timeline-audio-advanced"><summary>游戏音量：{audioBusNames[clip.bus]}</summary>{variableField('bus', '音量分类', <select aria-label="音频音量分类" value={clip.bus} disabled={linked.has('clip_bus')} onChange={e => onChange({ bus: e.target.value as AudioClip['bus'] })}>{Object.entries(audioBusNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select>)}
    <p className="muted">由游戏设置中对应的音量控制。片段到末尾自动停止，不同轨道可同时播放。</p></details>
  </div>;
}
