import { Maximize, ZoomIn, ZoomOut } from 'lucide-react';
import type { CSSProperties } from 'react';
import './timeline-zoom-tools.css';

const presets = [40, 60, 100, 160, 240];

export function TimelineZoomTools({ scope, zoom, autoFit, onFit, onZoom }: {
  scope: 'root' | 'composition'; zoom: number; autoFit: boolean; onFit: () => void; onZoom: (zoom: number) => void;
}) {
  const min = Math.min(10, zoom), max = Math.max(300, zoom);
  const percent = `${zoom < 10 ? Number(zoom.toPrecision(3)) : Math.round(zoom)}%`;
  const description = autoFit ? `${percent}（适合窗口）` : percent;
  const scaleBy = (factor: number) => onZoom(Math.max(.001, Math.min(500, Number((zoom * factor).toPrecision(3)))));
  return <div role="group" aria-label="时间轴缩放工具" className="timeline-zoom-tools">
    <button type="button" className="timeline-zoom-fit" aria-label="适合窗口" aria-pressed={autoFit} title="适合窗口：完整显示时间轴" onClick={onFit}><Maximize size={15} aria-hidden="true" /></button>
    <span className="timeline-zoom-stepper">
      <button type="button" aria-label="缩小时间轴" title="缩小时间轴" disabled={zoom <= .001} onClick={() => scaleBy(1 / 1.25)}><ZoomOut size={16} aria-hidden="true" /></button>
      <input type="range" aria-label={scope === 'root' ? '时间轴连续缩放' : '组合轨道缩放'} aria-valuetext={description} title={`时间轴缩放：${description}`} min={min} max={max} step={Number.isInteger(zoom) ? 1 : 'any'} value={zoom}
        style={{ '--zoom-fill': `${(zoom - min) / (max - min) * 100}%` } as CSSProperties} onChange={event => {
          const value = event.currentTarget.valueAsNumber;
          onZoom(value === min || value === max ? value : Math.min(max, Math.max(min, Math.round(value))));
        }} />
      <button type="button" aria-label="放大时间轴" title="放大时间轴" disabled={zoom >= 500} onClick={() => scaleBy(1.25)}><ZoomIn size={16} aria-hidden="true" /></button>
    </span>
    {scope === 'root' ? <select aria-label="轨道缩放" title={`选择缩放比例，当前 ${description}`} value={presets.includes(zoom) ? zoom : 'custom'} onChange={event => { if (event.currentTarget.value !== 'custom') onZoom(Number(event.currentTarget.value)); }}>
      {!presets.includes(zoom) && <option value="custom">{percent}</option>}{presets.map(value => <option key={value} value={value}>{value}%</option>)}
    </select> : <output aria-label="组合缩放比例" title={description}>{percent}</output>}
  </div>;
}
