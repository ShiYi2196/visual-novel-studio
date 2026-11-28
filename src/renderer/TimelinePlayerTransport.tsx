import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { Maximize, Minimize, Pause, Play, Square } from 'lucide-react';
import { formatScrubTime } from '../core/timeline-scrub';
import './timeline-player.css';

function stageRatio(width: number, height: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return `${width} × ${height}`;
  let divisor = width, rest = height;
  while (rest) [divisor, rest] = [rest, divisor % rest];
  return `${width / divisor}:${height / divisor}`;
}

export function TimelinePlayerTransport({ monitor, current, duration, playing, disabled, width, height, onPlayback, onStop, onSeek, onNotice, actions }: {
  monitor: RefObject<HTMLDivElement | null>; current: number; duration: number; playing: boolean; disabled: boolean; width: number; height: number;
  onPlayback: () => void; onStop: () => void; onSeek: (seconds: number) => void; onNotice?: (message: string) => void; actions?: ReactNode;
}) {
  const [enlarged, setEnlarged] = useState(false);
  useEffect(() => {
    const sync = () => setEnlarged(!!monitor.current && document.fullscreenElement === monitor.current);
    sync(); document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [monitor]);
  const toggleSize = async () => {
    const element = monitor.current;
    if (!element) return;
    try {
      if (document.fullscreenElement === element) await document.exitFullscreen();
      else await element.requestFullscreen();
    } catch { onNotice?.('未能切换预览大小。'); }
  };
  const playbackLabel = playing ? '暂停预览' : '播放预览';
  const sizeLabel = enlarged ? '还原预览' : '放大预览';
  const currentCode = formatScrubTime(current);
  const finite = Number.isFinite(duration);
  return <div className="timeline-player-transport" role="group" aria-label="预览播放控制" onKeyDown={event => {
    if (event.defaultPrevented || disabled || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || !(event.target as Element).closest('.timeline-player-playback')) return;
    if (event.key !== 'Home' && (event.key !== 'End' || !finite)) return;
    event.preventDefault(); event.stopPropagation(); if (!event.repeat) onSeek(event.key === 'Home' ? 0 : duration);
  }}>
    {enlarged && Number.isFinite(duration) && duration > 0 && <input type="range" className="timeline-player-scrub" aria-label="全屏预览进度" aria-valuetext={currentCode} min={0} max={duration} step={.01} value={Math.min(duration, current)} disabled={disabled}
      onPointerDown={event => { if (playing && event.isPrimary && event.button === 0) onPlayback(); }} onChange={event => onSeek(event.currentTarget.valueAsNumber)}
      onKeyDown={event => { if (event.code === 'Space' && !event.nativeEvent.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey) { event.preventDefault(); event.stopPropagation(); if (!event.repeat) onPlayback(); } }} />}
    <div className="timeline-player-clock" title="整段演出的当前时间 / 预览总时长">
      <output aria-label="当前预览时间" aria-live="off">{currentCode}</output><span aria-hidden="true">/</span><output aria-label="预览总时长" aria-live="off">{Number.isFinite(duration) ? formatScrubTime(duration) : '持续播放'}</output>
    </div>
    <div className="timeline-player-playback">
      <button type="button" className={`line-preview-play${playing ? ' active' : ''}`} aria-label={playbackLabel} title={`${playbackLabel}（空格）；Home 起点${finite ? '，End 终点' : ''}`} aria-keyshortcuts={finite ? 'Space Enter Home End' : 'Space Enter Home'} disabled={disabled} onClick={onPlayback}>{playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}</button>
      <button type="button" aria-label="停止预览" title="停止预览并返回起点" disabled={disabled || (!playing && current === 0)} onClick={onStop}><Square size={11} /></button>
    </div>
    <div className="timeline-player-options">
      <output className="timeline-player-aspect" aria-label="项目画幅" aria-live="off" title={`项目画幅：${width} × ${height} 像素`}>{stageRatio(width, height)}</output>
      {document.fullscreenEnabled && <button type="button" aria-label={sizeLabel} aria-pressed={enlarged} title={enlarged ? '还原预览（Esc）' : '放大预览'} onClick={() => void toggleSize()}>{enlarged ? <Minimize size={15} /> : <Maximize size={15} />}</button>}
      {actions}
    </div>
  </div>;
}
