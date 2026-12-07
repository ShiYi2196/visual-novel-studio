import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import type { UiHierarchyRow } from '../core/ui-hierarchy';
import { uiComponentRegionGuides } from '../core/ui-component-region-guide';
import { componentName } from './UiNames';
import './ui-component-region-guide.css';

export const UiComponentRegionGuideContext = createContext<{ show: (id: string) => void; clear: (id: string) => void } | undefined>(undefined);
export const useUiComponentRegionGuide = () => useContext(UiComponentRegionGuideContext);

export function UiComponentRegionGuide({ rows, selectedIds, activeId, width, height, scale }: {
  rows: readonly UiHierarchyRow[]; selectedIds: readonly string[]; activeId?: string; width: number; height: number; scale: number;
}) {
  const overlay = useRef<HTMLDivElement>(null);
  const guides = uiComponentRegionGuides(rows, selectedIds, activeId);
  useLayoutEffect(() => {
    const element = overlay.current;
    if (!element) return;
    const bounds = element.getBoundingClientRect();
    const occupied = Array.from(element.parentElement?.querySelectorAll(':scope > .ui-transform-overlay .ui-transform-size') ?? []).map(label => {
      const box = label.getBoundingClientRect();
      return { left: box.left - bounds.left, right: box.right - bounds.left, top: box.top - bounds.top, bottom: box.bottom - bounds.top };
    });
    for (const label of element.querySelectorAll<HTMLElement>('.ui-region-guide-label')) {
      const box = label.getBoundingClientRect(), preferred = Number(label.dataset.guideTop);
      const left = Math.max(3, Math.min(Number(label.dataset.guideLeft), bounds.width - box.width - 3));
      const limit = Math.max(3, bounds.height - box.height - 3);
      const candidates = [preferred, 3, limit, ...occupied.flatMap(item => [item.bottom + 4, item.top - box.height - 4])]
        .map(value => Math.max(3, Math.min(value, limit))).sort((first, second) => Math.abs(first - preferred) - Math.abs(second - preferred));
      const top = candidates.find(value => occupied.every(item => left + box.width + 4 <= item.left || left >= item.right + 4 || value + box.height + 4 <= item.top || value >= item.bottom + 4)) ?? preferred;
      label.style.left = `${left}px`; label.style.top = `${top}px`;
      occupied.push({ left, right: left + box.width, top, bottom: top + box.height });
    }
  });
  if (!guides.length) return null;
  const labels: { left: number; top: number }[] = [];
  return <div ref={overlay} className="ui-component-region-guide" data-ui-region-guides="true" aria-hidden="true">
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
      {guides.map(guide => <g key={guide.component.id} data-ui-region-guide={guide.component.id} data-region-kind={guide.input ? 'input' : 'display'} data-region-active={guide.active}>
        <polygon className="ui-region-guide-shadow" points={guide.outline.map(point => `${point.x},${point.y}`).join(' ')} vectorEffect="non-scaling-stroke" />
        <polygon className="ui-region-guide-outline" points={guide.outline.map(point => `${point.x},${point.y}`).join(' ')} vectorEffect="non-scaling-stroke" />
        {!guide.clipped && <polygon className="ui-region-guide-visible" points={guide.visibleOutline.map(point => `${point.x},${point.y}`).join(' ')} vectorEffect="non-scaling-stroke" />}
      </g>)}
    </svg>
    {guides.map(guide => {
      const points = guide.clipped ? guide.outline : guide.visibleOutline;
      const label = { left: Math.max(3, Math.min(Math.min(...points.map(point => point.x)) * scale, width * scale - 250)), top: Math.max(3, Math.min(Math.min(...points.map(point => point.y)) * scale + 7, height * scale - 24)) };
      while (labels.some(previous => Math.abs(previous.left - label.left) < 250 && Math.abs(previous.top - label.top) < 24) && label.top + 48 < height * scale) label.top += 24;
      labels.push(label);
      return <span key={guide.component.id} className="ui-region-guide-label" data-guide-left={label.left} data-guide-top={label.top} data-region-kind={guide.input ? 'input' : 'display'} data-region-active={guide.active} style={label}>
        {componentName(guide.component)} · {guide.input ? '点击范围' : '显示范围'} <small>{Math.round(guide.width)} × {Math.round(guide.height)}{guide.clipped ? ' · 不可见' : ''}</small>
      </span>;
    })}
  </div>;
}
