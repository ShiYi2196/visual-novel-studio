import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { UiImageReport, UiImageRequest } from '../core/ui-image';
import { UiImageDecodeCache, UiImageHandoff, uiImagePresentationReport, type UiImageFrame, type UiImagePresentation, type UiImageTarget, type UiStateImageUrls } from './ui-image-presentation';

export interface UiImageFeedback { request: UiImageRequest; onReport: (report: UiImageReport) => void }
export const uiHiddenImageLayer = { position: 'absolute', inset: 0, width: '100%', height: '100%', visibility: 'hidden', pointerEvents: 'none' } as const;
type Draw = (frame: UiImageFrame, visible: boolean, settle: (ready: boolean) => void) => ReactNode;
const cache = new UiImageDecodeCache();
export function useUiImageDimensions(url: string) {
  const [result, setResult] = useState<{ url: string; width?: number; height?: number }>();
  useLayoutEffect(() => {
    if (!url) return;
    return cache.watch(url, image => setResult({ url, width: image?.width, height: image?.height }));
  }, [url]);
  return result?.url === url ? result : undefined;
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  const clear = (event: PageTransitionEvent) => { if (!event.persisted) cache.clear(); };
  window.addEventListener('pagehide', clear);
  import.meta.hot?.dispose(() => { window.removeEventListener('pagehide', clear); cache.clear(); });
}

function Frame({ draw, frame, visible, current, handoff }: { draw: Draw; frame: UiImageFrame; visible: boolean; current: boolean; handoff: UiImageHandoff }) {
  // Keep the committed frame's crop, tint and brightness until its replacement can take over.
  const lastDraw = useRef(draw);
  useLayoutEffect(() => { if (current) lastDraw.current = draw; }, [current, draw]);
  return (current ? draw : lastDraw.current)(frame, visible, ready => handoff.settle(frame, ready));
}

function PreloadVisibleStates({ states }: { states: UiStateImageUrls }) {
  const marker = useRef<HTMLTemplateElement>(null), visible = useRef(false);
  const [preload] = useState(() => cache.createPreloader());
  const sources = useRef(states);
  const [idle, hover, pressed, selected, disabled] = states;
  useLayoutEffect(() => {
    sources.current = [idle, hover, pressed, selected, disabled];
    if (visible.current) preload(sources.current);
  }, [idle, hover, pressed, selected, disabled, preload]);
  useLayoutEffect(() => {
    const surface = marker.current?.parentElement;
    if (!surface || typeof IntersectionObserver === 'undefined') return;
    let attached = true, intersects = false;
    const check = () => {
      if (!attached) return;
      const shown = intersects && (!surface.checkVisibility || surface.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }));
      if (visible.current === shown) return;
      visible.current = shown; preload(shown ? sources.current : []);
    };
    const observer = new IntersectionObserver(entries => {
      const entry = entries[entries.length - 1];
      intersects = entry.isIntersecting && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0;
      check();
    });
    const style = new MutationObserver(check);
    style.observe(surface.closest('.ui-component') ?? surface, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
    observer.observe(surface);
    return () => { attached = false; observer.disconnect(); style.disconnect(); visible.current = false; preload([]); };
  }, [preload]);
  return <template ref={marker} />;
}

export function UiImageFrames({ assetId, url, states, feedback, children: draw }: { assetId: string; url: string; states?: UiStateImageUrls; feedback?: UiImageFeedback; children: Draw }) {
  const pageInstance = feedback?.request.pageInstance, sequence = feedback?.request.sequence;
  const target = useMemo(() => ({ assetId, url, pageInstance, sequence }), [assetId, url, pageInstance, sequence]);
  const [view, setView] = useState<UiImagePresentation>({ status: 'empty' });
  const [handoff] = useState(() => new UiImageHandoff(cache, setView));
  const reported = useRef<UiImageTarget | undefined>(undefined);
  useLayoutEffect(() => handoff.request(target), [handoff, target]);
  useLayoutEffect(() => {
    if (feedback?.request.status !== 'loading') { reported.current = undefined; return; }
    const report = uiImagePresentationReport(target, view, feedback.request);
    if (!report || reported.current === target) return;
    reported.current = target; feedback.onReport(report);
  }, [target, view, feedback]);
  const frames = [view.displayed, view.target === target ? view.staging : undefined];
  return <>{states && <PreloadVisibleStates states={states} />}{assetId ? frames.map(frame => frame && <Frame key={frame.url} frame={frame} visible={view.displayed === frame} current={frame.url === url && frame.assetId === assetId} draw={draw} handoff={handoff} />) : null}</>;
}
