import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type ReactNode, type RefObject } from 'react';
import { textLineColor } from '../core/text-colors';
import { scanTextComments } from '../core/text-comments';
import type { TextCommandLink } from '../core/text-command-navigation';
import { useTextPalette, speakerTextColor } from './text-palette';
import { readableColor } from './editor-theme';
import './text-code.css';
import { ChevronRight } from 'lucide-react';
import { wrappedLineOffsets } from './text-wrap-layout';
import { isStoryAssetDrag } from './story-asset-transfer';
import { TextDiagnosticHover } from './TextDiagnosticHover';

function tokens(line: string): ReactNode {
  if (/^\s*(?:(?:}\s*)?(?:if|else|switch|case|default|break)\b|[{}]\s*$)/.test(line)) return <>{line.split(/(\b(?:if|else|switch|case|default|break|true|false)\b|[{}]|&&|\|\||===?|!==?|>=|<=|(?<![\w])[-+]?\d+(?:\.\d+)?)/g).map((part, index) => <span key={index} className={/^[-+]?\d/.test(part) ? 'code-token-number' : /^(?:if|else|switch|case|default|break|true|false|[{}]|&&|\|\||===?|!==?|>=|<=)$/.test(part) ? 'code-token-command' : undefined}>{part}</span>)}</>;
  const prefix = line.match(/^(\s*#{1,3}\s*[^:：]+[:：]?|\s*[@／/][^\s:：]+\s*[:：]?|[^:：]{1,40}[:：])/);
  if (!prefix) return line || '\u200b';
  const kind = /^\s*#/.test(prefix[0]) ? 'heading' : /^\s*[@／/]/.test(prefix[0]) ? 'command' : 'speaker';
  const tail = line.slice(prefix[0].length);
  return <><span className={`code-token-${kind}`}>{prefix[0]}</span>{tail.split(/(->|→|【[^】]*】|(?<![\w])[-+]?\d+(?:\.\d+)?)/g).map((part, index) => <span key={index} className={/^(->|→)$/.test(part) ? 'code-token-command' : /^[-+]?\d/.test(part) ? 'code-token-number' : undefined}>{part}</span>)}</>;
}

function intersectingRanges<Range extends { start: number; end: number }>(ranges: readonly Range[] | undefined, start: number, end: number): Range[] {
  if (!ranges?.length) return [];
  let lower = 0, upper = ranges.length;
  while (lower < upper) {
    const middle = (lower + upper) >>> 1;
    if (ranges[middle].end <= start) lower = middle + 1;
    else upper = middle;
  }
  const matching: Range[] = [];
  while (lower < ranges.length && ranges[lower].start < end) matching.push(ranges[lower++]);
  return matching;
}

/** A virtualized paint layer keeps native text selection, IME and clipboard. */
export function TextCodeSurface({ source, inputRef, cursorLine, issues, onLine, children, folds, onFold, colorful = false, softWrap = false, assetDrop, renderLine, editorTheme = false, links, onNavigate }: {
  source: string; inputRef: RefObject<HTMLTextAreaElement | null>; cursorLine: number;
  issues: Map<number, string>; onLine: (line: number) => void; children: ReactNode;
  folds?: Map<number, { key: string; name: string; collapsed: boolean }>; onFold?: (key: string) => void;
  colorful?: boolean;
  softWrap?: boolean;
  assetDrop?: { canDrop: (line: number) => boolean; drop: (event: DragEvent, line: number | undefined) => void };
  renderLine?: (line: string) => ReactNode;
  editorTheme?: boolean;
  links?: TextCommandLink[];
  onNavigate?: (link: TextCommandLink) => void;
}) {
  const [viewport, setViewport] = useState({ top: 0, left: 0, height: 720, width: 0 });
  const [dropLine, setDropLine] = useState<number>();
  const surface = useRef<HTMLDivElement>(null);
  const [activeLink, setActiveLink] = useState<number>();
  const pointer = useRef<{ x: number; y: number } | undefined>(undefined);
  const pressed = useRef<{ x: number; y: number } | undefined>(undefined);
  const controlHeld = useRef(false);
  const comments = useMemo(() => renderLine ? undefined : scanTextComments(source), [source, renderLine]);
  const linkByStart = useMemo(() => new Map(links?.map(link => [link.start, link])), [links]);
  const lineStarts = useMemo(() => {
    const starts = [0];
    for (let index = source.indexOf('\n'); index >= 0; index = source.indexOf('\n', index + 1)) starts.push(index + 1);
    return starts;
  }, [source]);
  const linkAt = (x: number, y: number) => {
    const input = inputRef.current;
    if (!input || !surface.current || !links?.length) return;
    const bounds = input.getBoundingClientRect();
    if (x < bounds.left || x >= bounds.left + input.clientWidth || y < bounds.top || y >= bounds.top + input.clientHeight) return;
    for (const element of surface.current.querySelectorAll<HTMLElement>('[data-text-link-start]')) {
      if ([...element.getClientRects()].some(rect => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom)) return linkByStart.get(Number(element.dataset.textLinkStart));
    }
  };
  useEffect(() => {
    if (!links?.length) { setActiveLink(undefined); return; }
    const key = (event: KeyboardEvent) => {
      controlHeld.current = (event.ctrlKey || event.metaKey) && !event.altKey;
      const point = pointer.current;
      setActiveLink(controlHeld.current && point ? linkAt(point.x, point.y)?.start : undefined);
    };
    const clear = () => { controlHeld.current = false; pointer.current = undefined; setActiveLink(undefined); };
    window.addEventListener('keydown', key); window.addEventListener('keyup', key); window.addEventListener('blur', clear);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('keyup', key); window.removeEventListener('blur', clear); };
  }, [links, inputRef]);
  useLayoutEffect(() => {
    const point = pointer.current;
    setActiveLink(controlHeld.current && point ? linkAt(point.x, point.y)?.start : undefined);
  }, [viewport, links, source]);
  const paintLine = (line: string, start: number) => {
    if (renderLine) return renderLine(line);
    const end = start + line.length;
    const marks = [
      ...intersectingRanges(comments?.ranges, start, end).map(range => ({ start: Math.max(start, range.start), end: Math.min(end, range.end), kind: 'comment' as const })),
      ...intersectingRanges(links, start, end).map(link => ({ ...link, kind: 'link' as const })),
    ].sort((left, right) => left.start - right.start);
    const result: ReactNode[] = [];
    let offset = start;
    for (const mark of marks) {
      if (mark.start < offset) continue;
      const before = line.slice(offset - start, mark.start - start);
      if (before) result.push(<span key={'before-' + offset}>{colorful ? tokens(before) : before}</span>);
      result.push(mark.kind === 'comment' ? <span key={mark.start} className="text-comment-token">{line.slice(mark.start - start, mark.end - start)}</span>
        : <span key={mark.start} data-text-link-start={mark.start} className={'text-command-link' + (activeLink === mark.start ? ' active' : '')}>{line.slice(mark.start - start, mark.end - start)}</span>);
      offset = mark.end;
    }
    const tail = line.slice(offset - start);
    if (tail || !result.length) result.push(<span key={'tail-' + offset}>{colorful ? tokens(tail) : tail || '\u200b'}</span>);
    return result;
  };
  const [fontSize, setFontSize] = useState(() => { try { return Math.min(32, Math.max(10, Number(localStorage.getItem('vns.text.fontSize')) || 13)); } catch { return 13; } });
  const lineHeight = Math.round(fontSize * 22 / 13);
  const latestFont = useRef(fontSize); latestFont.current = fontSize;
  const zoomAnchor = useRef<{ line: number; fraction: number; y: number; left: number; font: number } | undefined>(undefined);
  const [measured, setMeasured] = useState<{source:string;width:number;fontSize:number;offsets:number[]}>();
  const { settings, palette } = useTextPalette();
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const sync = () => setViewport(previous => {
      const next = { top: input.scrollTop, left: input.scrollLeft, height: input.clientHeight, width: input.clientWidth };
      return previous.top === next.top && previous.left === next.left && previous.height === next.height && previous.width === next.width ? previous : next;
    });
    sync();
    input.addEventListener('scroll', sync);
    const observer = new ResizeObserver(sync); observer.observe(input);
    return () => { input.removeEventListener('scroll', sync); observer.disconnect(); };
  }, [inputRef]);
  const lines = useMemo(() => source.split('\n'), [source]);
  useLayoutEffect(() => {
    const element = surface.current, input = inputRef.current; if (!element || !input) return;
    const zoom = (next: number, clientY: number) => {
      const current = latestFont.current, value = Math.min(32, Math.max(10, next)); if (value === current) return;
      const offsets = wrappedLineOffsets(input, input.value.split('\n')), y = clientY - input.getBoundingClientRect().top, top = input.scrollTop + y - 14;
      let line = 0; while (line + 1 < offsets.length - 1 && offsets[line + 1] <= top) line++;
      zoomAnchor.current = { line, fraction: Math.max(0, (top - offsets[line]) / (offsets[line + 1] - offsets[line])), y, left: input.scrollLeft, font: current };
      latestFont.current = value; setFontSize(value);
    };
    const wheel = (event: WheelEvent) => { if (!event.ctrlKey || !event.deltaY) return; event.preventDefault(); event.stopPropagation(); zoom(latestFont.current + (event.deltaY < 0 ? 1 : -1), event.clientY); };
    const key = (event: KeyboardEvent) => { if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key === '0') { event.preventDefault(); event.stopPropagation(); zoom(13, input.getBoundingClientRect().top + input.clientHeight / 2); } };
    element.addEventListener('wheel', wheel, { passive: false }); element.addEventListener('keydown', key);
    return () => { element.removeEventListener('wheel', wheel); element.removeEventListener('keydown', key); };
  }, [inputRef]);
  useLayoutEffect(() => {
    const input = inputRef.current, anchor = zoomAnchor.current;
    if (input && anchor) {
      const offsets = wrappedLineOffsets(input, source.split('\n')), line = Math.min(anchor.line, offsets.length - 2);
      input.scrollTop = Math.max(0, 14 + offsets[line] + anchor.fraction * (offsets[line + 1] - offsets[line]) - anchor.y);
      input.scrollLeft = anchor.left * fontSize / anchor.font; zoomAnchor.current = undefined;
      input.dispatchEvent(new Event('scroll'));
    }
    try { localStorage.setItem('vns.text.fontSize', String(fontSize)); } catch { /* View preferences are optional. */ }
  }, [fontSize]);
  useLayoutEffect(()=>{const input=inputRef.current;if(softWrap&&input)setMeasured({source,width:input.clientWidth,fontSize,offsets:wrappedLineOffsets(input,source.split('\n'))});},[source,softWrap,viewport.width,inputRef,fontSize]);
  const offsets = useMemo(() => softWrap && measured?.source === source && measured.width === viewport.width && measured.fontSize === fontSize
    ? measured.offsets : lines.map((_, index) => index * lineHeight).concat(lines.length * lineHeight), [softWrap, measured, source, viewport.width, fontSize, lines, lineHeight]);
  const lineAt=(top:number)=>{let low=0,high=lines.length;while(low<high){const mid=(low+high)>>>1;if(offsets[mid]<=top)low=mid+1;else high=mid;}return Math.max(0,low-1);};
  const first = Math.max(0, lineAt(viewport.top) - 10);
  const last = Math.min(lines.length, lineAt(viewport.top+viewport.height) + 12);
  const shown = lines.slice(first, last);
  const assetLineAt = (event: DragEvent) => {
    const input = inputRef.current;
    if (!input) return;
    const rect = input.getBoundingClientRect(), top = event.clientY - rect.top;
    const offset = input.scrollTop + top - parseFloat(getComputedStyle(input).paddingTop);
    if (top < 0 || top >= input.clientHeight || offset < 0 || offset >= offsets[lines.length] || event.clientX >= rect.left + input.clientWidth) return;
    return lineAt(offset) + 1;
  };
  return <div ref={surface} data-text-font-size={fontSize} data-story-asset-drop-line={dropLine} data-navigation-active={activeLink !== undefined || undefined} title={activeLink === undefined ? undefined : 'Ctrl + 单击，转到：' + links?.find(link => link.start === activeLink)?.label} className={'text-code-surface' + (colorful ? ' colorful-text' : '') + (softWrap ? ' soft-wrap' : '')} style={{ '--text-font-size': fontSize + 'px', '--text-line-height': lineHeight + 'px', '--text-gutter-font-size': Math.max(10, fontSize - 2) + 'px', '--text-background': editorTheme ? 'var(--editor-input)' : palette.background, '--text-foreground': editorTheme ? 'var(--editor-input-text)' : palette.text, '--text-selection': editorTheme ? 'var(--editor-selection)' : palette.selection, '--text-selection-foreground': editorTheme ? 'var(--editor-selection-text)' : readableColor(palette.text, palette.selection), '--text-heading': palette.heading, '--text-command': palette.command, '--text-comment': palette.comment } as CSSProperties}
    onPointerMove={event => {
      pointer.current = { x: event.clientX, y: event.clientY };
      controlHeld.current = (event.ctrlKey || event.metaKey) && !event.altKey;
      setActiveLink(controlHeld.current ? linkAt(event.clientX, event.clientY)?.start : undefined);
    }}
    onPointerLeave={() => { pointer.current = undefined; setActiveLink(undefined); }}
    onPointerDownCapture={event => { pressed.current = event.button === 0 ? { x: event.clientX, y: event.clientY } : undefined; }}
    onClickCapture={event => {
      const down = pressed.current; pressed.current = undefined;
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.button !== 0 || !down || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) return;
      const link = linkAt(event.clientX, event.clientY);
      if (link && onNavigate) { event.preventDefault(); event.stopPropagation(); setActiveLink(undefined); onNavigate(link); }
    }}
    onKeyDownCapture={event => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key !== 'Enter' || event.nativeEvent.isComposing) return;
      const input = inputRef.current;
      const link = input && links?.find(candidate => candidate.start <= input.selectionStart && candidate.end >= input.selectionEnd);
      if (link && onNavigate) { event.preventDefault(); event.stopPropagation(); onNavigate(link); }
    }}
    onDragOver={event => {
      if (!assetDrop || !isStoryAssetDrag(event.dataTransfer)) return;
      event.preventDefault(); event.stopPropagation();
      const line = assetLineAt(event);
      setDropLine(line !== undefined && assetDrop.canDrop(line) ? line : undefined);
      event.dataTransfer.dropEffect = 'copy';
    }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropLine(undefined); }}
    onDrop={event => {
      if (!assetDrop || !isStoryAssetDrag(event.dataTransfer)) return;
      event.preventDefault(); event.stopPropagation(); setDropLine(undefined);
      assetDrop.drop(event, assetLineAt(event));
    }}>
    <div className="text-code-gutter" aria-label="文本行号"><div style={{ paddingTop: 14 + offsets[first], transform: `translateY(${-viewport.top}px)` }}>
      {shown.map((_, index) => { const line = first + index + 1, fold = folds?.get(line); return <div className="text-gutter-row" data-text-gutter-line={line} key={line} style={{height:offsets[line]-offsets[line-1]}}><button type="button" className={`${line === cursorLine ? 'active' : ''} ${issues.has(line) ? 'has-issue' : ''} ${line === dropLine ? 'asset-drop-target' : ''}`} title={issues.has(line) ? undefined : `转到第 ${line} 行`} aria-description={issues.get(line)} aria-label={`转到第 ${line} 行`} onMouseDown={event => event.preventDefault()} onClick={() => onLine(line)}>{line}</button>{fold && <button type="button" className="text-fold-toggle" aria-label={`${fold.collapsed ? '展开' : '折叠'}${fold.name}`} aria-expanded={!fold.collapsed} onMouseDown={event => event.preventDefault()} onClick={() => onFold?.(fold.key)}><ChevronRight size={12} style={{ transform: fold.collapsed ? undefined : 'rotate(90deg)' }} /></button>}</div>; })}
    </div></div>
    <div className="text-code-body">
      <pre className="text-code-highlight" aria-hidden="true" style={{ paddingTop: 14 + offsets[first], width:softWrap?viewport.width:undefined, transform: `translate(${-viewport.left}px, ${-viewport.top}px)` }}>{shown.map((line, index) => {
        const color = colorful ? textLineColor(line) : undefined;
        const number = first + index + 1;
        return <span key={first + index} data-text-row={number} data-text-kind={color?.kind} data-speaker={color?.speaker} style={color?.speaker ? { '--text-speaker': speakerTextColor(color.speaker, settings, palette) } as CSSProperties : undefined} className={`text-code-line ${number === cursorLine ? 'active' : ''} ${issues.has(number) ? 'has-issue' : ''} ${number === dropLine ? 'asset-drop-target' : ''}`}>{paintLine(line, lineStarts[first + index])}</span>;
      })}</pre>
      {children}
    </div>
    <TextDiagnosticHover surfaceRef={surface} inputRef={inputRef} source={source} issues={issues} offsets={offsets} layoutKey={`${viewport.top}/${viewport.left}/${viewport.width}/${viewport.height}/${fontSize}/${softWrap}`} />
  </div>;
}
