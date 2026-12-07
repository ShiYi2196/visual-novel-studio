import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { textDiagnosticLineAt, textDiagnosticPosition } from './text-diagnostic-position';

type HoverDiagnostic = { line: number; message: string; x: number; y: number };

export function TextDiagnosticHover({ surfaceRef, inputRef, source, issues, offsets, layoutKey }: {
  surfaceRef: RefObject<HTMLDivElement | null>;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  source: string;
  issues: Map<number, string>;
  offsets: readonly number[];
  layoutKey: string;
}) {
  const [shown, setShown] = useState<HoverDiagnostic>();
  const [position, setPosition] = useState({ left: 8, top: 8 });
  const tooltip = useRef<HTMLDivElement>(null);
  const latestIssues = useRef(issues);
  const refresh = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    latestIssues.current = issues;
    refresh.current?.();
  }, [issues]);
  useLayoutEffect(() => {
    const surface = surfaceRef.current, input = inputRef.current;
    setShown(undefined);
    if (!surface || !input) return;
    const paddingTop = parseFloat(getComputedStyle(input).paddingTop) || 0;
    let hovered: Omit<HoverDiagnostic, 'message'> | undefined;
    let pending: HoverDiagnostic | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let composing = false;
    const cancel = () => {
      clearTimeout(timer); timer = undefined; pending = undefined; setShown(undefined);
    };
    const clear = () => { hovered = undefined; cancel(); };
    const synchronize = () => {
      const message = hovered && latestIssues.current.get(hovered.line);
      if (!hovered || !message) { cancel(); return; }
      const next = { ...hovered, message };
      if (pending?.line === next.line && pending.message === message) { pending = next; return; }
      cancel(); pending = next;
      timer = setTimeout(() => {
        timer = undefined;
        if (pending && latestIssues.current.get(pending.line) === pending.message) setShown(pending);
        else synchronize();
      }, 450);
    };
    refresh.current = synchronize;
    const move = (event: PointerEvent) => {
      if (composing || event.buttons || event.ctrlKey || event.metaKey || event.pointerType === 'touch') { clear(); return; }
      const target = event.target instanceof Element ? event.target : undefined;
      if (target && tooltip.current?.contains(target)) return;
      const gutter = target?.closest<HTMLElement>('[data-text-gutter-line]');
      const bounds = input.getBoundingClientRect();
      const insideInput = event.clientX >= bounds.left && event.clientX < bounds.left + input.clientWidth
        && event.clientY >= bounds.top && event.clientY < bounds.top + input.clientHeight;
      const line = gutter && !target?.closest('.text-fold-toggle') ? Number(gutter.dataset.textGutterLine)
        : target === input && insideInput ? textDiagnosticLineAt(offsets, input.scrollTop + event.clientY - bounds.top - paddingTop) : undefined;
      if (line === undefined) { clear(); return; }
      const surfaceBounds = surface.getBoundingClientRect();
      hovered = { line, x: event.clientX - surfaceBounds.left, y: event.clientY - surfaceBounds.top };
      synchronize();
    };
    const down = (event: PointerEvent) => { if (!(event.target instanceof Node) || !tooltip.current?.contains(event.target)) clear(); };
    const compositionStart = () => { composing = true; clear(); };
    const compositionEnd = () => { composing = false; };
    surface.addEventListener('pointermove', move);
    surface.addEventListener('pointerleave', clear);
    surface.addEventListener('pointerdown', down, true);
    input.addEventListener('scroll', clear);
    input.addEventListener('input', clear);
    input.addEventListener('compositionstart', compositionStart);
    input.addEventListener('compositionend', compositionEnd);
    window.addEventListener('keydown', clear, true);
    window.addEventListener('blur', clear);
    return () => {
      clearTimeout(timer);
      refresh.current = undefined;
      surface.removeEventListener('pointermove', move);
      surface.removeEventListener('pointerleave', clear);
      surface.removeEventListener('pointerdown', down, true);
      input.removeEventListener('scroll', clear);
      input.removeEventListener('input', clear);
      input.removeEventListener('compositionstart', compositionStart);
      input.removeEventListener('compositionend', compositionEnd);
      window.removeEventListener('keydown', clear, true);
      window.removeEventListener('blur', clear);
    };
  }, [surfaceRef, inputRef, source, offsets, layoutKey]);
  useLayoutEffect(() => {
    const surface = surfaceRef.current, element = tooltip.current;
    if (!shown || !surface || !element) return;
    setPosition(textDiagnosticPosition(shown, element.getBoundingClientRect(), { width: surface.clientWidth, height: surface.clientHeight }));
  }, [shown, surfaceRef]);
  return shown && <div ref={tooltip} role="tooltip" aria-label="文本问题" className="text-diagnostic-hover" style={position}>
    <strong>第 {shown.line} 行</strong>
    <div>{shown.message}</div>
  </div>;
}
