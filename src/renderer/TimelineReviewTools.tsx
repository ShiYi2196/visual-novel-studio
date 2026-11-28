import { Repeat2, SkipBack, SkipForward } from 'lucide-react';
import { UiToolbarPopover } from './UiToolbarPopover';
import type { useTimelineReviewRange } from './useTimelineReviewRange';
import './timeline-review.css';

type Review = ReturnType<typeof useTimelineReviewRange>;

function timeLabel(value?: number) {
  return value === undefined ? '未设置' : value.toFixed(2) + ' 秒';
}

export function TimelineReviewTools({ review }: { review: Review }) {
  return <div className="timeline-review-tools" role="group" aria-label="剪辑定位和区间预览" data-looping={review.looping} onKeyDown={review.onKeyDown}>
    <button type="button" className="icon-button" aria-label="上一个剪辑点" aria-keyshortcuts="[" title="上一个剪辑点（[）" disabled={!review.previous} onClick={() => review.jump(-1)}><SkipBack size={14} /></button>
    <button type="button" className="icon-button" aria-label="下一个剪辑点" aria-keyshortcuts="]" title="下一个剪辑点（]）" disabled={!review.next} onClick={() => review.jump(1)}><SkipForward size={14} /></button>
    <UiToolbarPopover label="预览区间" title={review.looping ? '预览区间（正在循环）' : '预览区间'} icon={<Repeat2 size={16} />}>
      <div className="timeline-review-panel">
        <div className="timeline-review-endpoints">
          <div><button type="button" className="small-button" aria-keyshortcuts="I" title="在播放头处设置入点（I）" onClick={() => review.command('in')} disabled={review.limit <= 0}>设置入点</button><output aria-label="入点时间">{timeLabel(review.start)}</output></div>
          <div><button type="button" className="small-button" aria-keyshortcuts="O" title="在播放头处设置出点（O）" onClick={() => review.command('out')} disabled={review.limit <= 0}>设置出点</button><output aria-label="出点时间">{timeLabel(review.end)}</output></div>
        </div>
        <div className="timeline-review-actions">
          <button type="button" className="small-button" onClick={() => review.command('selection')} disabled={!review.selection}>使用选中片段</button>
          <button type="button" className="small-button" onClick={() => review.command('clear')} disabled={review.start === undefined && review.end === undefined}>清除预览区间</button>
        </div>
        <label className="ui-inline-check timeline-review-loop" title="循环播放区间（L）"><input type="checkbox" aria-keyshortcuts="L" checked={review.looping} disabled={!review.range} onChange={() => review.command('toggle')} />循环播放区间</label>
      </div>
    </UiToolbarPopover>
  </div>;
}

export function TimelineReviewMarkers({ review, labelWidth, zoom }: { review: Review; labelWidth: number; zoom: number }) {
  return <>
    {review.range && <div className="timeline-review-band" aria-hidden="true" data-looping={review.looping} style={{ left: labelWidth + review.range.start * zoom, width: (review.range.end - review.range.start) * zoom }} />}
    {review.start !== undefined && <div className="timeline-review-boundary" aria-hidden="true" data-boundary="in" style={{ left: labelWidth + review.start * zoom }} />}
    {review.end !== undefined && <div className="timeline-review-boundary" aria-hidden="true" data-boundary="out" style={{ left: labelWidth + review.end * zoom }} />}
  </>;
}
