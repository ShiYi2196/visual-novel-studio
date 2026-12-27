import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Project, UiButtonState, UiComponent, VariableValue } from '../core/model';
import { gameListEntry } from '../core/game-data';
import { indexUiRepeatPreviewRecord, uiRepeatPreviewRows, type UiRepeatPage, type UiRepeatPreviewRecord } from '../core/ui-repeat-preview';
import { uiComponentFontSize } from '../core/ui';
import { uiImagePaintsPicture } from '../core/ui-image';
import type { UiLayoutGeometry } from '../core/ui-layout';
import type { UiValueSourceContext } from '../core/ui-value-source';
import type { UiHierarchyRow } from '../core/ui-hierarchy';
import { uiLayoutStyle } from './ui-layout-style';
import { renderUiComponentRows, UiComponentContent, uiComponentPreviewStyle } from './UiComponentVisual';
import { uiFontFamily } from './UiAppearance';
import type { AssetUrl } from './StageEditor';

export function UiRepeatPreview({ project, components, row, geometry, areaGeometry, records, values, assetUrl, scale, instance, generation, onActivate, pagination, saveMode, valueContext }: {
  project: Project; components: UiComponent[]; row: UiComponent; geometry: UiLayoutGeometry; areaGeometry: UiLayoutGeometry;
  records: UiRepeatPreviewRecord[]; values: Record<string, VariableValue>; assetUrl: AssetUrl; scale: number; instance: number; generation: number;
  onActivate: (componentId: string, recordKey: string) => void;
  pagination?: { page: UiRepeatPage; pageCount?: number; manualPage?: number; disabled?: boolean; onPage: (page: UiRepeatPage) => void };
  saveMode?: 'save' | 'load'; valueContext?: UiValueSourceContext;
}) {
  const list = gameListEntry(row.repeat!.source), scroll = useRef<HTMLDivElement>(null);
  const position = useRef({ initialized: false, end: true }), [scrollTop, setScrollTop] = useState(0);
  const area = areaGeometry.content, gutter = row.repeat?.scrollbar ? Math.min(18, Math.max(0, area.width - 1)) : 0;
  const header = pagination ? Math.min(36, Math.max(1, Math.floor(area.height * .25))) : 0;
  const manualPage = useRef(0), activePage = pagination?.page;
  if (typeof activePage === 'number') manualPage.current = activePage;
  const manual = pagination?.manualPage ?? manualPage.current;
  const previousPage = Math.max(0, manual - 1), nextPage = Math.min((pagination?.pageCount ?? 10000) - 1, manual + 1);
  const width = Math.max(1, area.width - gutter), x = geometry.localMatrix[4] - area.x, y = Math.max(0, geometry.localMatrix[5] - area.y);
  const plan = useMemo(() => {
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
    const measure = (component: UiComponent, available: number, height: number) => {
      if (!context) return height;
      const fontSize = uiComponentFontSize({ ...component, height: 1 }, project.ui, project.width, project.height);
      context.font = `${fontSize}px ${uiFontFamily(component.style?.fontAssetId ?? project.ui.fontAssetId)}`;
      const maximum = Math.max(1, available - (component.kind === 'button' ? 16 : 0));
      let lines = 1, used = 0;
      for (const character of Array.from(component.text)) {
        if (character === '\n') { lines++; used = 0; continue; }
        const measured = context.measureText(character).width;
        if (used && used + measured > maximum) { lines++; used = 0; }
        used += measured;
      }
      const metrics = context.measureText('国Mg');
      const line = Math.max(fontSize, (metrics.fontBoundingBoxAscent ?? fontSize) + (metrics.fontBoundingBoxDescent ?? 0));
      return Math.ceil(lines * line) + (component.kind === 'button' ? 8 : 0);
    };
    return uiRepeatPreviewRows(project, components, row, records, values, width, geometry.width * width / Math.max(1, area.width), geometry.height, measure, saveMode, valueContext);
  }, [project, components, row, records, values, width, geometry.width, geometry.height, area.width, saveMode, valueContext]);
  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element) return;
    if (!position.current.initialized || list.startsAtEnd && position.current.end) element.scrollTop = list.startsAtEnd ? element.scrollHeight : 0;
    position.current.initialized = true;
    setScrollTop(element.scrollTop / scale);
  }, [plan.height, list.startsAtEnd, scale]);
  useLayoutEffect(() => {
    if (!pagination || !scroll.current) return;
    scroll.current.scrollTop = 0;
    setScrollTop(0);
  }, [activePage]);
  return <div data-ui-repeat-preview={row.id} style={{ position: 'absolute', ...uiLayoutStyle(areaGeometry, scale), width: areaGeometry.width * scale, height: areaGeometry.height * scale, pointerEvents: 'none' }}>
    {pagination && <div role="group" aria-label={`${list.name}分页`} style={{ position: 'absolute', display: 'flex', gap: 3 * scale, left: area.x * scale, top: area.y * scale, width: area.width * scale, height: header * scale, pointerEvents: 'auto', fontSize: 14 * scale, overflow: 'hidden' }}>
      {list.key === 'saveSlots' && <><button type="button" disabled={pagination.disabled || activePage === 'auto'} onClick={() => pagination.onPage('auto')}>自动</button><button type="button" disabled={pagination.disabled || activePage === 'quick'} onClick={() => pagination.onPage('quick')}>快速</button></>}
      <button type="button" disabled={pagination.disabled || previousPage === activePage} onClick={() => pagination.onPage(previousPage)}>上一页</button>
      <button type="button" disabled={pagination.disabled || manual === activePage} onClick={() => pagination.onPage(manual)}>{manual + 1}{pagination.pageCount ? ` / ${pagination.pageCount}` : ''}</button>
      <button type="button" disabled={pagination.disabled || nextPage === activePage} onClick={() => pagination.onPage(nextPage)}>下一页</button>
    </div>}
    <div ref={scroll} data-ui-scroll-viewport={row.id} role="list" aria-label={list.name} tabIndex={0} onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()} onScroll={event => { const target = event.currentTarget; position.current.end = target.scrollTop >= target.scrollHeight - target.clientHeight - 1; setScrollTop(target.scrollTop / scale); }} style={{ position: 'absolute', left: area.x * scale, top: (area.y + header) * scale, width: area.width * scale, height: Math.max(1, area.height - header) * scale, overflowY: 'auto', overflowX: 'hidden', pointerEvents: 'auto', overscrollBehavior: 'contain', scrollbarWidth: row.repeat?.scrollbar ? 'thin' : 'none', scrollbarGutter: row.repeat?.scrollbar ? 'stable' : undefined }}>
      <div style={{ position: 'relative', width: width * scale, height: (plan.height + y) * scale }}>
        {plan.rows.filter(item => item.top + item.height >= scrollTop - area.height && item.top <= scrollTop + area.height * 2).map(item => <div key={`${instance}:${generation}:${item.record.key}`} role="listitem" data-ui-repeat-record={item.record.key} style={{ position: 'absolute', left: x * scale, top: (y + item.top) * scale, width: width * scale, height: item.height * scale }}>
          <UiRepeatRecord project={project} parts={item.components} assetUrl={assetUrl} scale={scale} saveSample={item.record.saveSample} onActivate={componentId => onActivate(componentId, item.record.key)} />
        </div>)}
        {!plan.rows.length && list.key === 'galleryEntries' && <span>暂无图片</span>}
      </div>
    </div>
  </div>;
}

function UiRepeatRecord({ project, parts, assetUrl, scale, saveSample, onActivate }: { project: Project; parts: UiHierarchyRow[]; assetUrl: AssetUrl; scale: number; saveSample?: boolean; onActivate: (componentId: string) => void }) {
  const [states, setStates] = useState<Record<string, UiButtonState>>({});
  const { buttonLabels, appearance } = useMemo(() => indexUiRepeatPreviewRecord(parts), [parts]);
  const stateFor = appearance(states);
  return <>{renderUiComponentRows(parts.filter(part => part.visible), { project, assetUrl, scale }, (part, deferBadge) => <UiRepeatPart key={part.component.id} project={project} component={part.component} buttonLabel={buttonLabels.get(part.component.id)} geometry={part.geometry} state={stateFor(part.component)} assetUrl={assetUrl} scale={scale} deferBadge={deferBadge} saveSample={saveSample} onState={state => setStates(previous => {
    if (state === 'idle' || state === 'disabled') { if (!Object.hasOwn(previous, part.component.id)) return previous; const next = { ...previous }; delete next[part.component.id]; return next; }
    return previous[part.component.id] === state ? previous : { ...previous, [part.component.id]: state };
  })} onActivate={() => onActivate(part.component.id)} />)}</>;
}

function UiRepeatPart({ project, component, buttonLabel, geometry, state, assetUrl, scale, deferBadge, saveSample, onState, onActivate }: { project: Project; component: UiComponent; buttonLabel?: string; geometry?: UiLayoutGeometry; state: UiButtonState; assetUrl: AssetUrl; scale: number; deferBadge: boolean; saveSample?: boolean; onState: (state: UiButtonState) => void; onActivate: () => void }) {
  const pointer = useRef({ hovered: false, held: false, focused: false });
  const button = component.kind === 'button', disabled = state === 'disabled' || !!geometry?.clippedOut;
  const update = () => { if (button) onState(disabled ? 'disabled' : pointer.current.held && pointer.current.hovered ? 'pressed' : pointer.current.hovered || pointer.current.focused ? 'hover' : 'idle'); };
  const within = (event: React.PointerEvent<HTMLDivElement>) => { const bounds = event.currentTarget.getBoundingClientRect(); return event.clientX >= bounds.left && event.clientX < bounds.right && event.clientY >= bounds.top && event.clientY < bounds.bottom; };
  return <div data-repeat-component={component.id} data-repeat-state={state} className={'ui-component ' + component.kind} role={button ? 'button' : undefined} aria-label={buttonLabel} aria-disabled={button ? disabled : undefined} tabIndex={button && !disabled ? 0 : undefined}
    onPointerEnter={() => { pointer.current.hovered = true; update(); }} onPointerLeave={() => { pointer.current.hovered = false; update(); }} onFocus={() => { pointer.current.focused = true; update(); }} onBlur={() => { pointer.current.focused = false; pointer.current.held = false; update(); }}
    onPointerDown={event => { if (!button || disabled || event.button !== 0) return; event.stopPropagation(); pointer.current.held = pointer.current.hovered = true; event.currentTarget.setPointerCapture(event.pointerId); event.currentTarget.focus({ preventScroll: true }); update(); }}
    onPointerMove={event => { if (pointer.current.held) { pointer.current.hovered = within(event); update(); } }}
    onPointerUp={event => { if (!pointer.current.held || event.button !== 0) return; event.stopPropagation(); pointer.current.held = false; pointer.current.hovered = within(event); if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); update(); if (button && !disabled && pointer.current.hovered) onActivate(); }}
    onLostPointerCapture={() => { pointer.current.held = false; update(); }} onPointerCancel={() => { pointer.current.held = false; update(); }}
    onClick={event => { event.stopPropagation(); if (button && !disabled && event.detail === 0) onActivate(); }}
    onKeyDown={event => { if (button && !disabled && ['Enter', ' '].includes(event.key)) { event.preventDefault(); event.stopPropagation(); if (!event.repeat) onActivate(); } }}
    style={{ ...uiComponentPreviewStyle(project, component, scale, state, component, geometry), pointerEvents: button && !geometry?.clippedOut ? 'auto' : 'none' }}>
    {component.recordImage && saveSample && uiImagePaintsPicture(component) ? <div aria-label="存档截图示例" style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', background: '#344453', fontSize: 13 * scale }}>存档截图示例</div> : <UiComponentContent project={project} component={component} state={state} assetUrl={assetUrl} scale={scale} deferBadge={deferBadge} />}
  </div>;
}
