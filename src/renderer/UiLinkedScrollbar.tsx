import { useLayoutEffect, useRef, useState } from 'react';
import type { Project, UiButtonState, UiComponent } from '../core/model';
import type { UiLayoutGeometry } from '../core/ui-layout';
import type { ComponentValue } from '../core/component-v2-schema';
import { uiScrollbarAppearance } from '../core/ui-scrollbar';
import { FlowScrollbar } from './UiFlowPreview';
import type { AssetUrl } from './StageEditor';

const empty = { value: 0, page: 1, range: 0 };

export function UiLinkedScrollbar({ project, host, fields, geometry, scale, state, assetUrl }: {
  project: Project; host: UiComponent; fields: Readonly<Record<string, ComponentValue>>;
  geometry?: UiLayoutGeometry; scale: number; state: UiButtonState; assetUrl: AssetUrl;
}) {
  const anchor = useRef<HTMLDivElement>(null), viewport = useRef<HTMLElement | null>(null);
  const [scroll, setScroll] = useState(empty);
  const vertical = fields.orientation !== 'horizontal', target = typeof fields.target === 'string' ? fields.target : undefined;
  const { trackId, skin, colors, trackThickness } = uiScrollbarAppearance(fields);
  const width = geometry?.width ?? host.width * project.width, height = geometry?.height ?? host.height * project.height;

  useLayoutEffect(() => {
    const scope = anchor.current?.closest<HTMLElement>('[data-preview-page], .ui-canvas');
    if (!scope || !target) { setScroll(empty); return; }
    const selector = `[data-ui-scroll-viewport="${CSS.escape(target)}"]`;
    let content: Element | null = null;
    const measure = () => {
      const element = viewport.current;
      if (!element) { setScroll(empty); return; }
      const viewSize = vertical ? element.clientHeight : element.clientWidth;
      const contentSize = vertical ? element.scrollHeight : element.scrollWidth;
      const page = viewSize / scale, range = Math.max(0, contentSize - viewSize) / scale;
      const value = (vertical ? element.scrollTop : element.scrollLeft) / scale;
      setScroll(previous => previous.page === page && previous.range === range && previous.value === value ? previous : { page, range, value });
    };
    const size = new ResizeObserver(measure);
    const connect = () => {
      const element = scope.querySelector<HTMLElement>(selector);
      if (element === viewport.current && (element?.firstElementChild ?? null) === content) return;
      viewport.current?.removeEventListener('scroll', measure);
      viewport.current = element;
      content = element?.firstElementChild ?? null;
      size.disconnect();
      if (element) {
        element.addEventListener('scroll', measure, { passive: true });
        size.observe(element);
        if (content) size.observe(content);
      }
      measure();
    };
    const children = new MutationObserver(connect);
    children.observe(scope, { childList: true, subtree: true });
    connect();
    return () => {
      size.disconnect();
      children.disconnect();
      viewport.current?.removeEventListener('scroll', measure);
      viewport.current = null;
    };
  }, [target, vertical, scale]);

  return <div ref={anchor} data-ui-linked-scrollbar={host.id} style={{ position: 'absolute', inset: 0, pointerEvents: 'auto' }}>
    <FlowScrollbar rect={{ x: 0, y: 0, width, height }} geometry={geometry} ownerId={host.id} {...scroll}
      onChange={value => { const element = viewport.current; if (element) element.scrollTo(vertical ? { top: value * scale } : { left: value * scale }); }}
      scale={scale} state={state} vertical={vertical} assetUrl={assetUrl} trackId={trackId} skin={skin} colors={colors}
      trackWidth={Math.min(width, trackThickness)} trackHeight={trackThickness} thumbHeight={height} label={host.name || '滚动条'} />
  </div>;
}
