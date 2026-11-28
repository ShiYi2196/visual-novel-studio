import { Film, Image, Music2, Plus, UserRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { assetCategoryNames } from '../core/asset-library';
import type { Asset } from '../core/model';
import { formatScrubTime } from '../core/timeline-scrub';
import { readAudioDuration } from './audio-metadata';
import { filmstripBitmapHeight, filmstripBitmapWidth, requestFilmstrip } from './timeline-filmstrip';

const audioDurations = new WeakMap<Asset, { src: string; seconds: number }>();
const firstFrame = [{ index: 0, left: 0, width: 1, elapsed: 0 }];

export function LibraryImage({ src, portrait = false }: { src?: string; portrait?: boolean }) {
  const [failed, setFailed] = useState<string>();
  if (!src || failed === src) return portrait ? <UserRound size={21} aria-hidden="true" /> : <Image size={21} aria-hidden="true" />;
  return <img alt="" loading="lazy" decoding="async" draggable={false} src={src} onError={() => setFailed(src)} />;
}

export function TimelineLibraryMedia({ asset, src, onAdd }: { asset: Asset; src?: string; onAdd: () => void }) {
  const button = useRef<HTMLButtonElement>(null), poster = useRef<HTMLCanvasElement>(null);
  const [duration, setDuration] = useState<{ src: string; seconds: number }>();
  useEffect(() => {
    const element = button.current, canvas = poster.current;
    if (!element || !src || (asset.kind !== 'audio' && asset.kind !== 'video')) return;
    if (canvas) delete canvas.dataset.sourceTime;
    const cached = asset.kind === 'audio' ? audioDurations.get(asset) : undefined;
    if (cached?.src === src) { setDuration(cached); return; }
    let cancel: (() => void) | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) { cancel?.(); cancel = undefined; return; }
      if (cancel) return;
      if (canvas) {
        cancel = requestFilmstrip(src, 0, 1, false, firstFrame, (_index, time, seconds, bitmap) => {
          const context = canvas.getContext('2d');
          if (!context) return;
          context.drawImage(bitmap, 0, 0); canvas.dataset.sourceTime = String(time);
          setDuration({ src, seconds }); observer.disconnect();
        });
      } else {
        const controller = new AbortController();
        cancel = () => controller.abort();
        void readAudioDuration(src, controller.signal).then(seconds => {
          if (controller.signal.aborted) return;
          const value = { src, seconds }; audioDurations.set(asset, value);
          setDuration(value); observer.disconnect();
        }).catch(() => {});
      }
    }, { root: element.closest('.performance-library-items') });
    observer.observe(element);
    return () => { observer.disconnect(); cancel?.(); };
  }, [asset, src]);
  const seconds = duration && duration.src === src ? duration.seconds : undefined;
  const isAudio = asset.kind === 'audio', isVideo = asset.kind === 'video';
  const format = /\.([a-z0-9]{1,8})$/i.exec(asset.path)?.[1].toUpperCase();
  const info = [format, isAudio && asset.category && asset.category !== 'other' ? assetCategoryNames[asset.category]
    : asset.width && asset.height ? `${asset.width} × ${asset.height}` : undefined].filter(Boolean).join(' · ');
  const badge = seconds === undefined ? null : <time className="library-media-duration" dateTime={`PT${seconds}S`} title={`原素材 ${Number(seconds.toFixed(2))} 秒`}>{seconds < 1 ? `${Number(seconds.toFixed(2))} 秒` : formatScrubTime(seconds).split('.')[0]}</time>;
  return <button type="button" ref={button} className={'performance-library-item ' + (isAudio ? 'library-list-card' : 'library-poster-card')} data-library-kind={asset.kind}
    draggable aria-label={'添加素材 ' + asset.name} title={`${asset.name} · 点击添加到播放头，或拖入轨道`}
    onDragStart={event => { event.dataTransfer.setData('application/vns-asset', asset.id); event.dataTransfer.effectAllowed = 'copy'; }} onClick={onAdd}>
    <span className="library-art" aria-hidden="true">{isAudio ? <Music2 size={19} /> : isVideo ? <>
      <Film size={21} />{src && <canvas ref={poster} width={filmstripBitmapWidth} height={filmstripBitmapHeight} />}
      {badge}</> : <LibraryImage src={src} />}</span>
    <span className="library-card-copy"><strong>{asset.name}</strong><small>{info || (isAudio ? '音频' : isVideo ? '视频' : '图片')}</small></span>
    {isAudio && badge}<Plus className="library-card-add" size={13} aria-hidden="true" />
  </button>;
}
